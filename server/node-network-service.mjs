// Local proxy to Minnex.Node's zero-trust security policy, network gateway, and scoped pairing
// endpoints (M-zero-trust-capabilities-and-lifecycle Findings 1–3):
//   - PATCH/GET/PUT /v1/network/policy (with 409 retry on PUT fallback and scoped shareApps["study"] fallback to PUT /v1/network/settings)
//   - GET /v1/network/status, PUT /v1/network/computer-name
//   - GET/POST/DELETE /v1/network/pair, POST /v1/network/pair/{inviteId}/close
//   - GET/PATCH/DELETE /v1/network/devices
// Discovers a running Minnex.Node via MINNEX_NODE_SOCKET or <apps>/node.json (never auto-spawning Node,
// never emitting unreachable fallback QR codes, never downgrading to plaintext HTTP).
import { request as httpRequest } from 'node:http'
import { hostname as osHostname } from 'node:os'
import { isWildcardBindAddress } from '@tjalve/minnex-desktop/server'
import { processCanHaveWritten } from '@tjalve/minnex-storage'
import { readAppRecord, readTokenFile } from '@tjalve/minnex-surfaces'

export const NODE_UNAVAILABLE_MESSAGE = 'Minnex Node is not running on this computer.'

const DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/u
const INVITE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/u
const SECRET_QUERY_PARAMS = new Set(['code', 'token', 'secret', 'pairingcode', 'pairing_code'])
const VALID_USAGE_MODES = new Set(['single_use', 'multi_device_window'])

/** Validates a strict loopback HTTP URL (127.0.0.1 or localhost with an explicit port). */
export function normalizeLoopbackHttpOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase()
  if (host !== '127.0.0.1' && host !== 'localhost') return null
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null
  if (parsed.pathname && parsed.pathname !== '/') return null
  const port = Number(parsed.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return `${parsed.protocol}//${parsed.host}`
}

/**
 * Normalizes a pairing URL for Study:
 * - Enforces HTTPS exclusively (plaintext HTTP pairing links are retired).
 * - Places `app=study` in query parameters before `invite=...`.
 * - Preserves `#code=...` strictly in the RFC 3986 URL fragment (relocating any legacy `?code=`
 *   query secret into `#code=...` and stripping secret query parameters so zero `?code=` secrets
 *   ever appear in URLs, HTTP requests, or server logs).
 */
export function appendStudyAppParam(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null

  const existingHash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  const hashParams = new URLSearchParams(existingHash)
  let relocatedCode = null
  const keysToDelete = []
  for (const [key, value] of parsed.searchParams.entries()) {
    const lower = key.toLowerCase()
    if (SECRET_QUERY_PARAMS.has(lower)) {
      if (lower === 'code' && !relocatedCode && value.trim()) {
        relocatedCode = value.trim()
      }
      keysToDelete.push(key)
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key)
  }

  const preservedParams = []
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key === 'app') continue
    preservedParams.push([key, value])
  }
  parsed.search = ''
  parsed.searchParams.set('app', 'study')
  for (const [key, value] of preservedParams) {
    parsed.searchParams.append(key, value)
  }

  if (relocatedCode && !hashParams.get('code')) {
    hashParams.set('code', relocatedCode)
  }
  const nextHash = hashParams.toString()
  parsed.hash = nextHash ? `#${nextHash}` : ''
  return parsed.toString()
}

function sanitizeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  try {
    const parsed = new URL(rawUrl.trim())
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

export function enrichAddressOption(option) {
  if (!option || typeof option !== 'object') return option
  const {
    viewerUrl: _retiredViewerUrl,
    viewerPairUrl: _retiredViewerPairUrl,
    viewerQrSvg: _retiredViewerQrSvg,
    httpPort: _retiredHttpPort,
    ...rest
  } = option
  const safePairUrl = appendStudyAppParam(option.pairUrl)
  const safeGatewayUrl = sanitizeHttpsUrl(option.gatewayUrl)
  return {
    ...rest,
    ...(safeGatewayUrl ? { gatewayUrl: safeGatewayUrl } : {}),
    ...(safePairUrl ? { pairUrl: safePairUrl, studyPairUrl: safePairUrl } : {}),
  }
}

export function enrichPairingSession(session) {
  if (!session || typeof session !== 'object') return session
  const {
    httpPort: _retiredHttpPort,
    requireHttps: _rawRequireHttps,
    ...rest
  } = session
  const studyPairUrl = appendStudyAppParam(session.pairUrl)
  const safeGatewayUrl = sanitizeHttpsUrl(session.gatewayUrl)
  const addresses = Array.isArray(session.addresses)
    ? session.addresses.map(enrichAddressOption)
    : undefined
  return {
    ...rest,
    requireHttps: true,
    ...(safeGatewayUrl ? { gatewayUrl: safeGatewayUrl } : {}),
    ...(studyPairUrl ? { pairUrl: studyPairUrl, studyPairUrl } : {}),
    ...(addresses !== undefined ? { addresses } : {}),
  }
}

/** Sends one HTTP/1.1 request over a Unix socket / named pipe or loopback URL to Minnex.Node. */
export function sendNodeRequest(endpoint, {
  method = 'GET',
  path = '/',
  body = undefined,
  headers = {},
  timeoutMs = 5_000,
} = {}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = {
      accept: 'application/json',
      ...headers,
    }
    let payload
    if (body !== undefined) {
      payload = typeof body === 'string' || Buffer.isBuffer(body)
        ? Buffer.from(body)
        : Buffer.from(JSON.stringify(body), 'utf8')
      if (!reqHeaders['content-type']) reqHeaders['content-type'] = 'application/json'
      reqHeaders['content-length'] = String(payload.byteLength)
    }

    let target
    if ('socket' in endpoint) {
      // Pipe / Unix socket uses OS peer permissions and Host: localhost (node-api.md, Transport).
      reqHeaders.host = 'localhost'
      target = { socketPath: endpoint.socket, path }
    } else {
      const parsed = new URL(endpoint.url)
      reqHeaders.host = parsed.host
      if (endpoint.token) reqHeaders.authorization = `Bearer ${endpoint.token}`
      target = { host: parsed.hostname, port: Number(parsed.port), path }
    }

    const req = httpRequest({ ...target, method, headers: reqHeaders }, (res) => {
      req.setTimeout(0)
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks)
        let data = null
        if (raw.length > 0) {
          try {
            data = JSON.parse(raw.toString('utf8'))
          } catch {
            data = { rawText: raw.toString('utf8') }
          }
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, data })
      })
      res.on('error', reject)
    })

    if (timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => {
        const connected = req.socket !== undefined && req.socket !== null && !req.socket.connecting
        req.destroy(Object.assign(
          new Error(`No answer to ${method} ${path} in ${timeoutMs} ms.`),
          { code: connected ? 'ETIMEDOUT' : 'ECONNREFUSED' },
        ))
      })
    }

    req.on('error', reject)
    req.end(payload)
  })
}

function problem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function isTransportFailure(error) {
  const code = error?.code
  return [
    'ENOENT',
    'ECONNREFUSED',
    'ECONNRESET',
    'EPIPE',
    'ETIMEDOUT',
    'ENOTSOCK',
    'EACCES',
    'EPERM',
    'EHOSTUNREACH',
  ].includes(code)
}

function extractStudyShareEntry(policyDoc, statusDoc) {
  const fromPolicy = policyDoc?.capabilities?.shareApps?.study
  if (fromPolicy && typeof fromPolicy === 'object') {
    return {
      present: true,
      enabled: fromPolicy.enabled === true,
      allowEdits: fromPolicy.allowEdits === true,
      shareGeneration: Number.isInteger(fromPolicy.shareGeneration) && fromPolicy.shareGeneration >= 1
        ? fromPolicy.shareGeneration
        : 1,
    }
  }
  const fromStatusPolicy = statusDoc?.securityPolicy?.capabilities?.shareApps?.study
    ?? statusDoc?.capabilities?.shareApps?.study
    ?? statusDoc?.shareApps?.study
  if (fromStatusPolicy && typeof fromStatusPolicy === 'object') {
    return {
      present: true,
      enabled: fromStatusPolicy.enabled === true,
      allowEdits: fromStatusPolicy.allowEdits === true,
      shareGeneration: Number.isInteger(fromStatusPolicy.shareGeneration) && fromStatusPolicy.shareGeneration >= 1
        ? fromStatusPolicy.shareGeneration
        : 1,
    }
  }
  // If Node explicitly returned a `minnex.security-policy/1` document without a `study` entry in `shareApps`,
  // Study sharing is explicitly OFF!
  if (policyDoc?.capabilities && typeof policyDoc.capabilities.shareApps === 'object' && policyDoc.capabilities.shareApps !== null) {
    return {
      present: true,
      enabled: false,
      allowEdits: false,
      shareGeneration: 1,
    }
  }
  return { present: false, enabled: false, allowEdits: false, shareGeneration: 1 }
}

function normalizeExplicitBindAddress(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw problem(400, 'invalid-shape', 'bindAddress must be a string or null.')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed
}

export class NodeNetworkService {
  constructor({
    appsDir,
    socketPath = null,
    timeoutMs = 5_000,
    isProcessAlive = processCanHaveWritten,
    hostname = osHostname,
    env = process.env,
    getPersistedShareState = null,
    savePersistedShareState = null,
    log = () => {},
  } = {}) {
    this.appsDir = appsDir
    this.socketPath = socketPath
    this.timeoutMs = timeoutMs
    this.isProcessAlive = isProcessAlive
    this.hostname = hostname
    this.env = env
    this.getPersistedShareState = getPersistedShareState
    this.savePersistedShareState = savePersistedShareState
    this.log = log
    this.localShareState = {
      enabled: false,
      allowEdits: false,
      shareGeneration: 1,
    }
    this.hydrated = false
    this.liveShareInFlight = null
  }

  async hydrateShareState() {
    if (this.hydrated) return { ...this.localShareState }
    this.hydrated = true
    if (typeof this.getPersistedShareState === 'function') {
      try {
        const persisted = await this.getPersistedShareState()
        if (persisted && typeof persisted === 'object') {
          this.localShareState = {
            enabled: persisted.enabled === true,
            allowEdits: persisted.allowEdits === true,
            shareGeneration: Number.isInteger(persisted.shareGeneration) && persisted.shareGeneration >= 1
              ? persisted.shareGeneration
              : 1,
          }
        }
      } catch {
        // Keep fail-closed defaults on read error.
      }
    }
    return { ...this.localShareState }
  }

  async #syncLocalShareState(next, { persist = true } = {}) {
    const normalized = {
      enabled: next.enabled === true,
      allowEdits: next.allowEdits === true,
      shareGeneration: Number.isInteger(next.shareGeneration) && next.shareGeneration >= 1
        ? next.shareGeneration
        : this.localShareState.shareGeneration,
    }
    this.localShareState = normalized
    this.hydrated = true
    if (persist && typeof this.savePersistedShareState === 'function') {
      try {
        await this.savePersistedShareState(normalized)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.log(`Failed to persist Study share state: ${message}`)
        throw problem(500, 'share-state-persist-failed', `Could not save Study sharing state: ${message}`)
      }
    }
    return normalized
  }

  getCachedStudyShareState() {
    return { ...this.localShareState }
  }

  /**
   * Resolves the authoritative LIVE Study sharing state for app-boundary request enforcement.
   * Fails closed (`enabled: false`) whenever Minnex.Node is unreachable, Node reports
   * `shareApps["study"].enabled === false`, or Study sharing is turned off.
   */
  async getLiveStudyShareState() {
    if (this.liveShareInFlight) return this.liveShareInFlight
    const task = (async () => {
      await this.hydrateShareState()
      const endpoint = await this.resolveEndpoint()
      if (!endpoint) {
        return {
          enabled: false,
          allowEdits: false,
          shareGeneration: this.localShareState.shareGeneration,
        }
      }

      try {
        const policyRes = await sendNodeRequest(endpoint, {
          method: 'GET',
          path: '/v1/network/policy',
          timeoutMs: Math.min(this.timeoutMs, 1_500),
        })
        if (policyRes.status === 200 && policyRes.data && typeof policyRes.data === 'object') {
          const entry = extractStudyShareEntry(policyRes.data, null)
          if (entry.present) {
            return this.#syncLocalShareState(entry, { persist: false })
          }
        }
        if (policyRes.status === 404) {
          const statusRes = await sendNodeRequest(endpoint, {
            method: 'GET',
            path: '/v1/network/status',
            timeoutMs: Math.min(this.timeoutMs, 1_500),
          })
          if (statusRes.status !== 200 || !statusRes.data || typeof statusRes.data !== 'object') {
            return { enabled: false, allowEdits: false, shareGeneration: this.localShareState.shareGeneration }
          }
          const entry = extractStudyShareEntry(null, statusRes.data)
          if (entry.present) {
            return this.#syncLocalShareState(entry, { persist: false })
          }
          // Legacy Node without shareApps: require BOTH Node listening/enabled AND Study's own sharing toggle.
          if (statusRes.data.enabled !== true) {
            return { enabled: false, allowEdits: false, shareGeneration: this.localShareState.shareGeneration }
          }
          return { ...this.localShareState }
        }
        return { enabled: false, allowEdits: false, shareGeneration: this.localShareState.shareGeneration }
      } catch {
        return { enabled: false, allowEdits: false, shareGeneration: this.localShareState.shareGeneration }
      }
    })().finally(() => {
      if (this.liveShareInFlight === task) this.liveShareInFlight = null
    })
    this.liveShareInFlight = task
    return task
  }

  /** Resolves the running Minnex.Node endpoint without starting Node on demand. */
  async resolveEndpoint() {
    const explicit = String(this.socketPath ?? this.env?.MINNEX_NODE_SOCKET ?? '').trim()
    if (explicit) {
      if (/^http:\/\//iu.test(explicit)) {
        const origin = normalizeLoopbackHttpOrigin(explicit)
        if (!origin) return null
        const token = String(this.env?.MINNEX_NODE_TOKEN ?? '').trim()
        return { url: origin, token }
      }
      return { socket: explicit }
    }

    let record
    try {
      record = await readAppRecord('node', { apps: this.appsDir })
    } catch {
      return null
    }
    if (!record?.running) return null

    const alive = await this.isProcessAlive(record.running.pid, record.running.startedAt).catch(() => false)
    if (!alive) return null

    if (record.running.socket) {
      return { socket: record.running.socket }
    }
    if (record.running.url && record.running.tokenFile) {
      const origin = normalizeLoopbackHttpOrigin(record.running.url)
      if (!origin) return null
      try {
        const token = await readTokenFile(record.running.tokenFile)
        if (!token) return null
        return { url: origin, token }
      } catch {
        return null
      }
    }
    return null
  }

  unavailableStatus({ viaGateway = false, reason = NODE_UNAVAILABLE_MESSAGE } = {}) {
    return {
      available: false,
      remoteViewer: false,
      viaGateway: Boolean(viaGateway),
      computerName: this.hostname(),
      enabled: false,
      allowEdits: false,
      shareGeneration: this.localShareState.shareGeneration,
      gatewayUrl: null,
      tlsMode: 'inactive',
      tlsProtocol: null,
      tlsKeyExchangeGroup: null,
      postQuantumTlsActive: false,
      pairingProtocol: null,
      trustedByDefault: false,
      tailscaleEnabled: false,
      tailscaleOnly: false,
      requireHttps: true,
      activePairing: null,
      addresses: [],
      devices: [],
      reason,
    }
  }

  async getComputerName({ timeoutMs = 1_500 } = {}) {
    const endpoint = await this.resolveEndpoint()
    if (!endpoint) return undefined
    try {
      const res = await sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/status', timeoutMs })
      if (res.status === 200 && typeof res.data?.computerName === 'string' && res.data.computerName.trim()) {
        return res.data.computerName.trim()
      }
    } catch {
      // Best-effort lookup only.
    }
    return undefined
  }

  async getStatus({ viaGateway = false, remoteViewer = false } = {}) {
    await this.hydrateShareState()

    if (remoteViewer) {
      const computerName = (await this.getComputerName()) ?? this.hostname()
      const liveShare = await this.getLiveStudyShareState()
      return {
        available: true,
        remoteViewer: true,
        viaGateway: true,
        computerName,
        enabled: liveShare.enabled,
        allowEdits: liveShare.allowEdits,
        shareGeneration: liveShare.shareGeneration,
        gatewayUrl: null,
        tlsMode: null,
        tlsProtocol: null,
        tlsKeyExchangeGroup: null,
        postQuantumTlsActive: false,
        pairingProtocol: null,
        trustedByDefault: false,
        tailscaleEnabled: false,
        tailscaleOnly: false,
        requireHttps: true,
        activePairing: null,
        addresses: [],
        devices: [],
      }
    }

    const endpoint = await this.resolveEndpoint()
    if (!endpoint) return this.unavailableStatus({ viaGateway })

    try {
      const [statusRes, policyRes, pairRes, devicesRes] = await Promise.all([
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/status', timeoutMs: this.timeoutMs }),
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/policy', timeoutMs: this.timeoutMs }).catch(() => null),
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/pair', timeoutMs: this.timeoutMs }).catch(() => null),
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/devices', timeoutMs: this.timeoutMs }).catch(() => null),
      ])

      if (statusRes.status !== 200 || !statusRes.data || typeof statusRes.data !== 'object') {
        return this.unavailableStatus({ viaGateway })
      }

      const status = statusRes.data
      const policyDoc = policyRes?.status === 200 && policyRes.data && typeof policyRes.data === 'object'
        ? policyRes.data
        : null
      const studyShare = extractStudyShareEntry(policyDoc, status)
      const effectiveShare = studyShare.present
        ? await this.#syncLocalShareState(studyShare, { persist: false })
        : {
            enabled: Boolean(status.enabled && this.localShareState.enabled),
            allowEdits: this.localShareState.allowEdits,
            shareGeneration: this.localShareState.shareGeneration,
          }

      const activePairing = pairRes?.status === 200 && pairRes.data?.active && pairRes.data?.session
        ? enrichPairingSession(pairRes.data.session)
        : null
      const rawAddresses = Array.isArray(pairRes?.data?.addresses)
        ? pairRes.data.addresses
        : (Array.isArray(activePairing?.addresses) ? activePairing.addresses : [])
      const addresses = rawAddresses.map(enrichAddressOption)
      const devices = devicesRes?.status === 200 && Array.isArray(devicesRes.data?.devices)
        ? devicesRes.data.devices
        : (Array.isArray(status.devices) ? status.devices : [])

      const transport = policyDoc?.transport ?? {}
      const safeGatewayUrl = sanitizeHttpsUrl(status.gatewayUrl)

      return {
        available: true,
        remoteViewer: false,
        viaGateway: Boolean(viaGateway),
        computerName: typeof status.computerName === 'string' && status.computerName.trim()
          ? status.computerName
          : this.hostname(),
        enabled: effectiveShare.enabled,
        allowEdits: effectiveShare.allowEdits,
        shareGeneration: effectiveShare.shareGeneration,
        listening: Boolean(status.listening),
        port: status.port ?? null,
        gatewayUrl: safeGatewayUrl,
        tlsMode: status.tlsMode ?? 'inactive',
        tlsProtocol: typeof status.tlsProtocol === 'string' && status.tlsProtocol.trim() ? status.tlsProtocol.trim() : null,
        tlsKeyExchangeGroup: typeof status.tlsKeyExchangeGroup === 'string' && status.tlsKeyExchangeGroup.trim() ? status.tlsKeyExchangeGroup.trim() : null,
        postQuantumTlsActive: Boolean(status.postQuantumTlsActive),
        pairingProtocol: typeof status.pairingProtocol === 'string' && status.pairingProtocol.trim() ? status.pairingProtocol.trim() : null,
        trustedByDefault: Boolean(status.trustedByDefault),
        tailscaleEnabled: Boolean(transport.tailscaleEnabled ?? status.tailscaleEnabled),
        tailscaleOnly: Boolean(transport.tailscaleOnly ?? status.tailscaleOnly),
        requireHttps: true,
        activePairing,
        addresses,
        devices,
      }
    } catch (error) {
      if (isTransportFailure(error)) return this.unavailableStatus({ viaGateway })
      return this.unavailableStatus({ viaGateway })
    }
  }

  async #forwardMutation({ method, path, body }) {
    const endpoint = await this.resolveEndpoint()
    if (!endpoint) {
      throw problem(503, 'node-unavailable', NODE_UNAVAILABLE_MESSAGE)
    }
    let res
    try {
      res = await sendNodeRequest(endpoint, { method, path, body, timeoutMs: this.timeoutMs })
    } catch (error) {
      if (isTransportFailure(error)) {
        throw problem(503, 'node-unavailable', NODE_UNAVAILABLE_MESSAGE)
      }
      throw problem(502, 'node-error', error instanceof Error ? error.message : String(error))
    }
    if (res.status < 200 || res.status >= 300) {
      const nodeError = res.data?.error
      const code = typeof nodeError?.code === 'string' ? nodeError.code : 'node-error'
      const message = typeof nodeError?.message === 'string' && nodeError.message.trim()
        ? nodeError.message
        : `Minnex Node returned HTTP ${res.status}.`
      throw problem(res.status >= 400 ? res.status : 502, code, message)
    }
    return res.data
  }

  /**
   * Updates Study's sharing settings via an atomic, strictly scoped `PATCH /v1/network/policy`
   * mutating only `capabilities.shareApps["study"]` (plus explicit caller-provided transport fields
   * and optional `computerName`) so concurrent updates in sibling apps (such as Photos disabling
   * `shareApps["photos"]` or changing `acceptCompute`) are never overwritten by a stale snapshot.
   * Retains compatibility fallback to `GET`/`PUT /v1/network/policy` (with `409 policy_version_conflict`
   * retries) when `PATCH` returns `404`/`405`, and to `PUT /v1/network/settings` when `/v1/network/policy`
   * returns `404`. Always enforces `requireHttps: true` and never sends a wildcard `bindAddress`.
   */
  async updateSettings(payload = {}, { viaGateway = false } = {}) {
    await this.hydrateShareState()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw problem(400, 'invalid-shape', 'Network settings require a JSON object.')
    }
    if (payload.requireHttps === false) {
      throw problem(400, 'https_required', 'HTTPS is required and cannot be disabled.')
    }
    if (payload.enabled !== undefined && typeof payload.enabled !== 'boolean') {
      throw problem(400, 'invalid-shape', 'enabled must be a boolean.')
    }
    if (payload.allowEdits !== undefined && typeof payload.allowEdits !== 'boolean') {
      throw problem(400, 'invalid-shape', 'allowEdits must be a boolean.')
    }
    if (payload.tailscaleEnabled !== undefined && typeof payload.tailscaleEnabled !== 'boolean') {
      throw problem(400, 'invalid-shape', 'tailscaleEnabled must be a boolean.')
    }
    if (payload.tailscaleOnly !== undefined && typeof payload.tailscaleOnly !== 'boolean') {
      throw problem(400, 'invalid-shape', 'tailscaleOnly must be a boolean.')
    }

    const endpoint = await this.resolveEndpoint()
    if (!endpoint) {
      throw problem(503, 'node-unavailable', NODE_UNAVAILABLE_MESSAGE)
    }

    const explicitBindAddress = payload.bindAddress !== undefined
      ? normalizeExplicitBindAddress(payload.bindAddress)
      : undefined
    const trimmedComputerName = typeof payload.computerName === 'string' && payload.computerName.trim()
      ? payload.computerName.trim()
      : null

    const sendPolicyCall = async (options) => {
      try {
        return await sendNodeRequest(endpoint, { timeoutMs: this.timeoutMs, ...options })
      } catch (error) {
        if (isTransportFailure(error)) {
          throw problem(503, 'node-unavailable', NODE_UNAVAILABLE_MESSAGE)
        }
        throw problem(502, 'node-error', error instanceof Error ? error.message : String(error))
      }
    }

    const throwNodeResponseProblem = (res) => {
      const nodeError = res.data?.error
      const code = typeof nodeError?.code === 'string' ? nodeError.code : 'node-error'
      const message = typeof nodeError?.message === 'string' && nodeError.message.trim()
        ? nodeError.message
        : `Minnex Node returned HTTP ${res.status}.`
      throw problem(res.status >= 400 ? res.status : 502, code, message)
    }

    const computeStudyShareEntry = (prevStudy) => {
      const baseEnabled = prevStudy ? Boolean(prevStudy.enabled) : this.localShareState.enabled
      const baseAllowEdits = prevStudy ? Boolean(prevStudy.allowEdits) : this.localShareState.allowEdits
      const prevGen = Number.isInteger(prevStudy?.shareGeneration) && prevStudy.shareGeneration >= 1
        ? prevStudy.shareGeneration
        : this.localShareState.shareGeneration
      const nextEnabled = typeof payload.enabled === 'boolean' ? payload.enabled : baseEnabled
      const nextAllowEdits = typeof payload.allowEdits === 'boolean' ? payload.allowEdits : baseAllowEdits
      const changed = !prevStudy
        ? (nextEnabled !== this.localShareState.enabled || nextAllowEdits !== this.localShareState.allowEdits)
        : (prevStudy.enabled !== nextEnabled || prevStudy.allowEdits !== nextAllowEdits)
      return {
        enabled: nextEnabled,
        app: 'study',
        libraryId: null,
        allowEdits: nextAllowEdits,
        shareGeneration: changed ? prevGen + 1 : Math.max(1, prevGen),
      }
    }

    const syncFromReturnedPolicy = async (policyData, requestedStudyEntry) => {
      const returnedStudy = policyData?.capabilities?.shareApps?.study
      const returnedGen = Number.isInteger(returnedStudy?.shareGeneration) && returnedStudy.shareGeneration >= 1
        ? returnedStudy.shareGeneration
        : 0
      await this.#syncLocalShareState({
        enabled: requestedStudyEntry.enabled === true,
        allowEdits: requestedStudyEntry.allowEdits === true,
        shareGeneration: Math.max(requestedStudyEntry.shareGeneration, returnedGen),
      }, { persist: true })
    }

    // Read current Study defaults from GET `/v1/network/policy` ONLY when `enabled` or `allowEdits` is omitted.
    let prefetchedPolicyRes = null
    let prevStudyForPatch = null
    let policyEndpointUnsupported = false
    if (payload.enabled === undefined || payload.allowEdits === undefined) {
      prefetchedPolicyRes = await sendPolicyCall({ method: 'GET', path: '/v1/network/policy' })
      if (prefetchedPolicyRes.status === 200 && prefetchedPolicyRes.data?.capabilities) {
        const shareApps = prefetchedPolicyRes.data.capabilities.shareApps
        prevStudyForPatch = shareApps && typeof shareApps === 'object' && shareApps.study && typeof shareApps.study === 'object'
          ? shareApps.study
          : { enabled: false, allowEdits: false, shareGeneration: this.localShareState.shareGeneration }
      } else if (prefetchedPolicyRes.status === 404 || prefetchedPolicyRes.status === 405) {
        policyEndpointUnsupported = true
      } else if (prefetchedPolicyRes.status >= 400) {
        throwNodeResponseProblem(prefetchedPolicyRes)
      } else {
        policyEndpointUnsupported = true
      }
    }

    if (!policyEndpointUnsupported) {
      const patchStudyEntry = computeStudyShareEntry(prevStudyForPatch)
      const hasExplicitTransport =
        payload.tailscaleEnabled !== undefined
        || payload.tailscaleOnly !== undefined
        || payload.bindAddress !== undefined
        || payload.port !== undefined

      const patchBody = {
        capabilities: {
          shareApps: {
            study: patchStudyEntry,
          },
        },
      }
      if (hasExplicitTransport) {
        const transportPatch = { requireHttps: true }
        if (payload.tailscaleOnly !== undefined) {
          transportPatch.tailscaleOnly = payload.tailscaleOnly
        }
        if (payload.tailscaleEnabled !== undefined) {
          transportPatch.tailscaleEnabled = payload.tailscaleEnabled
        } else if (payload.tailscaleOnly === true) {
          transportPatch.tailscaleEnabled = true
        }
        if (explicitBindAddress !== undefined) {
          transportPatch.bindAddress = isWildcardBindAddress(explicitBindAddress) ? null : explicitBindAddress
        }
        if (payload.port !== undefined) {
          transportPatch.port = payload.port
        }
        patchBody.transport = transportPatch
      }
      if (trimmedComputerName) {
        patchBody.computerName = trimmedComputerName
      }

      const patchRes = await sendPolicyCall({
        method: 'PATCH',
        path: '/v1/network/policy',
        body: patchBody,
      })

      if (patchRes.status >= 200 && patchRes.status < 300) {
        await syncFromReturnedPolicy(patchRes.data, patchStudyEntry)
        return this.getStatus({ viaGateway })
      }

      if (patchRes.status !== 404 && patchRes.status !== 405) {
        throwNodeResponseProblem(patchRes)
      }

      // Compatibility fallback when `PATCH /v1/network/policy` returns 404/405:
      // run `GET /v1/network/policy` -> `PUT /v1/network/policy`, retrying up to 2 times on 409 `policy_version_conflict`.
      const maxPutRetries = 2
      for (let attempt = 0; attempt <= maxPutRetries; attempt += 1) {
        const policyRes = attempt === 0 && prefetchedPolicyRes
          ? prefetchedPolicyRes
          : await sendPolicyCall({ method: 'GET', path: '/v1/network/policy' })

        if (policyRes.status === 404 || policyRes.status === 405) {
          break
        }
        if (policyRes.status >= 400) {
          throwNodeResponseProblem(policyRes)
        }
        if (policyRes.status !== 200 || !policyRes.data?.capabilities) {
          break
        }

        const existing = policyRes.data
        const existingShareApps = existing.capabilities.shareApps && typeof existing.capabilities.shareApps === 'object'
          ? { ...existing.capabilities.shareApps }
          : {}
        const prevStudy = existingShareApps.study && typeof existingShareApps.study === 'object'
          ? existingShareApps.study
          : null
        const prevGen = Number.isInteger(prevStudy?.shareGeneration) && prevStudy.shareGeneration >= 1
          ? prevStudy.shareGeneration
          : this.localShareState.shareGeneration
        const nextEnabled = typeof payload.enabled === 'boolean'
          ? payload.enabled
          : Boolean(prevStudy?.enabled)
        const nextAllowEdits = typeof payload.allowEdits === 'boolean'
          ? payload.allowEdits
          : Boolean(prevStudy?.allowEdits)
        const changed = !prevStudy || prevStudy.enabled !== nextEnabled || prevStudy.allowEdits !== nextAllowEdits
        const nextStudyEntry = {
          enabled: nextEnabled,
          app: 'study',
          libraryId: null,
          allowEdits: nextAllowEdits,
          shareGeneration: changed ? prevGen + 1 : Math.max(1, prevGen),
        }
        existingShareApps.study = nextStudyEntry

        const prevTransport = existing.transport && typeof existing.transport === 'object' ? existing.transport : {}
        const nextTailscaleOnly = typeof payload.tailscaleOnly === 'boolean'
          ? payload.tailscaleOnly
          : Boolean(prevTransport.tailscaleOnly)
        const nextTailscaleEnabled = typeof payload.tailscaleEnabled === 'boolean'
          ? payload.tailscaleEnabled
          : (nextTailscaleOnly ? true : Boolean(prevTransport.tailscaleEnabled))

        // Never send a default wildcard `0.0.0.0` bindAddress; send `null` unless the user entered an explicit IP.
        let nextBindAddress
        if (explicitBindAddress !== undefined) {
          nextBindAddress = isWildcardBindAddress(explicitBindAddress) ? null : explicitBindAddress
        } else {
          nextBindAddress = prevTransport.bindAddress && !isWildcardBindAddress(prevTransport.bindAddress)
            ? prevTransport.bindAddress
            : null
        }

        const updatedPolicy = {
          ...existing,
          format: existing.format ?? 'minnex.security-policy/1',
          policyVersion: existing.policyVersion ?? 1,
          capabilities: {
            ...existing.capabilities,
            shareApps: existingShareApps,
          },
          transport: {
            ...prevTransport,
            requireHttps: true,
            tailscaleEnabled: nextTailscaleEnabled,
            tailscaleOnly: nextTailscaleOnly,
            bindAddress: nextBindAddress,
            ...(payload.port !== undefined ? { port: payload.port } : {}),
          },
        }

        const putRes = await sendPolicyCall({
          method: 'PUT',
          path: '/v1/network/policy',
          body: updatedPolicy,
        })

        if (putRes.status >= 200 && putRes.status < 300) {
          if (trimmedComputerName) {
            await this.setComputerName(trimmedComputerName)
          }
          await syncFromReturnedPolicy(putRes.data, nextStudyEntry)
          return this.getStatus({ viaGateway })
        }

        if (putRes.status === 409 && attempt < maxPutRetries) {
          continue
        }

        throwNodeResponseProblem(putRes)
      }
    }

    // Fallback for Node builds using `/v1/network/settings` with `shareApps` map:
    // Scope strictly to `shareApps["study"]` (never sending top-level `enabled: false` that would stop
    // `acceptCompute` or other shared apps), enforce `requireHttps: true`, and never send `"0.0.0.0"`.
    const nextEnabled = typeof payload.enabled === 'boolean'
      ? payload.enabled
      : this.localShareState.enabled
    const nextAllowEdits = typeof payload.allowEdits === 'boolean'
      ? payload.allowEdits
      : this.localShareState.allowEdits
    const changed = nextEnabled !== this.localShareState.enabled || nextAllowEdits !== this.localShareState.allowEdits
    const nextStudyEntry = {
      enabled: nextEnabled,
      app: 'study',
      libraryId: null,
      allowEdits: nextAllowEdits,
      shareGeneration: changed ? this.localShareState.shareGeneration + 1 : this.localShareState.shareGeneration,
    }

    const sanitizedBind = explicitBindAddress !== undefined
      ? (isWildcardBindAddress(explicitBindAddress) ? null : explicitBindAddress)
      : null

    const settingsBody = {
      shareApps: {
        study: nextStudyEntry,
      },
      requireHttps: true,
      bindAddress: sanitizedBind,
      ...(typeof payload.tailscaleEnabled === 'boolean' ? { tailscaleEnabled: payload.tailscaleEnabled } : {}),
      ...(typeof payload.tailscaleOnly === 'boolean' ? { tailscaleOnly: payload.tailscaleOnly } : {}),
      ...(payload.port !== undefined ? { port: payload.port } : {}),
      ...(typeof payload.computerName === 'string' && payload.computerName.trim()
        ? { computerName: payload.computerName.trim() }
        : {}),
    }

    const data = await this.#forwardMutation({
      method: 'PUT',
      path: '/v1/network/settings',
      body: settingsBody,
    })

    await this.#syncLocalShareState(nextStudyEntry, { persist: true })

    if (!data || typeof data !== 'object') return this.getStatus({ viaGateway })
    let activePairing = data.activePairing ? enrichPairingSession(data.activePairing) : null
    let addresses = Array.isArray(data.addresses) ? data.addresses.map(enrichAddressOption) : []
    if (nextStudyEntry.enabled && addresses.length === 0) {
      const pairRes = await sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/pair', timeoutMs: this.timeoutMs }).catch(() => null)
      if (pairRes?.status === 200 && pairRes.data) {
        if (!activePairing && pairRes.data.active && pairRes.data.session) {
          activePairing = enrichPairingSession(pairRes.data.session)
        }
        if (Array.isArray(pairRes.data.addresses)) {
          addresses = pairRes.data.addresses.map(enrichAddressOption)
        }
      }
    }
    return {
      available: true,
      remoteViewer: false,
      viaGateway: Boolean(viaGateway),
      computerName: typeof data.computerName === 'string' ? data.computerName : this.hostname(),
      enabled: nextStudyEntry.enabled,
      allowEdits: nextStudyEntry.allowEdits,
      shareGeneration: nextStudyEntry.shareGeneration,
      listening: Boolean(data.listening),
      port: data.port ?? null,
      gatewayUrl: sanitizeHttpsUrl(data.gatewayUrl),
      tlsMode: data.tlsMode ?? 'inactive',
      tlsProtocol: typeof data.tlsProtocol === 'string' && data.tlsProtocol.trim() ? data.tlsProtocol.trim() : null,
      tlsKeyExchangeGroup: typeof data.tlsKeyExchangeGroup === 'string' && data.tlsKeyExchangeGroup.trim() ? data.tlsKeyExchangeGroup.trim() : null,
      postQuantumTlsActive: Boolean(data.postQuantumTlsActive),
      pairingProtocol: typeof data.pairingProtocol === 'string' && data.pairingProtocol.trim() ? data.pairingProtocol.trim() : null,
      trustedByDefault: Boolean(data.trustedByDefault),
      tailscaleEnabled: Boolean(data.tailscaleEnabled),
      tailscaleOnly: Boolean(data.tailscaleOnly),
      requireHttps: true,
      activePairing,
      addresses,
      devices: Array.isArray(data.devices) ? data.devices : [],
    }
  }

  async setComputerName(computerName) {
    if (typeof computerName !== 'string' || !computerName.trim()) {
      throw problem(400, 'invalid-shape', 'computerName is required.')
    }
    return this.#forwardMutation({
      method: 'PUT',
      path: '/v1/network/computer-name',
      body: { computerName },
    })
  }

  /**
   * Opens a Study-scoped pairing invite via Minnex.Node (single authority; never generates fallback QR codes).
   * Mints `app:view` for `study` plus `app:edit` ONLY when Study `allowEdits` is enabled.
   */
  async openPairing(payload = {}) {
    await this.hydrateShareState()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw problem(400, 'invalid-shape', 'Pairing payload must be a JSON object.')
    }

    const usageMode = payload.usageMode ?? 'single_use'
    if (typeof usageMode !== 'string' || !VALID_USAGE_MODES.has(usageMode)) {
      throw problem(400, 'invalid-shape', 'usageMode must be "single_use" or "multi_device_window".')
    }

    const liveShare = await this.getLiveStudyShareState()
    const hostAllowsEdits = Boolean(liveShare.allowEdits || this.localShareState.allowEdits)
    const includeEditGrant = typeof payload.allowEdits === 'boolean'
      ? (payload.allowEdits && hostAllowsEdits)
      : hostAllowsEdits

    const approvedGrants = [
      { type: 'app:view', target: { kind: 'app', app: 'study' } },
    ]
    if (includeEditGrant) {
      approvedGrants.push({ type: 'app:edit', target: { kind: 'app', app: 'study' } })
    }

    const body = {
      ...(typeof payload.ttlSeconds === 'number' && Number.isFinite(payload.ttlSeconds)
        ? { ttlSeconds: payload.ttlSeconds }
        : {}),
      app: 'study',
      usageMode,
      approvedGrants,
    }

    const session = await this.#forwardMutation({
      method: 'POST',
      path: '/v1/network/pair',
      body,
    })

    // Sync local share state if opening a pairing session enabled Study sharing on Node.
    const refreshed = await this.getLiveStudyShareState()
    if (refreshed.enabled) {
      await this.#syncLocalShareState(refreshed, { persist: true })
    }

    return enrichPairingSession(session)
  }

  async closeInvite(inviteId) {
    if (typeof inviteId !== 'string' || !INVITE_ID_RE.test(inviteId)) {
      throw problem(400, 'invalid-shape', 'Invalid pairing invite id.')
    }
    return this.#forwardMutation({
      method: 'POST',
      path: `/v1/network/pair/${encodeURIComponent(inviteId)}/close`,
      body: {},
    })
  }

  async closePairing() {
    return this.#forwardMutation({
      method: 'DELETE',
      path: '/v1/network/pair',
    })
  }

  async renameDevice(id, label) {
    if (typeof id !== 'string' || !DEVICE_ID_RE.test(id)) {
      throw problem(400, 'invalid-shape', 'Invalid paired device id.')
    }
    if (typeof label !== 'string' || !label.trim()) {
      throw problem(400, 'invalid-shape', 'label is required.')
    }
    return this.#forwardMutation({
      method: 'PATCH',
      path: `/v1/network/devices/${encodeURIComponent(id)}`,
      body: { label },
    })
  }

  async revokeDevice(id) {
    if (typeof id !== 'string' || !DEVICE_ID_RE.test(id)) {
      throw problem(400, 'invalid-shape', 'Invalid paired device id.')
    }
    return this.#forwardMutation({
      method: 'DELETE',
      path: `/v1/network/devices/${encodeURIComponent(id)}`,
    })
  }
}
