// Local proxy to Minnex.Node's network gateway & SPAKE2 pairing endpoints
// (minnex.node NetworkEndpoints.cs: /v1/network/status, /settings, /computer-name, /pair, /devices).
// Discovers a running Minnex.Node via MINNEX_NODE_SOCKET or <apps>/node.json (never auto-spawning Node).
import { request as httpRequest } from 'node:http'
import { hostname as osHostname } from 'node:os'
import { processCanHaveWritten } from '@tjalve/minnex-storage'
import { readAppRecord, readTokenFile } from '@tjalve/minnex-surfaces'

export const NODE_UNAVAILABLE_MESSAGE = 'Minnex Node is not running on this computer.'

const DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/u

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

/** Appends app=study to a pairing URL so scanning or copying lands directly on Study. */
export function appendStudyAppParam(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  try {
    const parsed = new URL(rawUrl.trim())
    parsed.searchParams.set('app', 'study')
    return parsed.toString()
  } catch {
    const sep = rawUrl.includes('?') ? '&' : '?'
    return `${rawUrl}${sep}app=study`
  }
}

export function enrichAddressOption(option) {
  if (!option || typeof option !== 'object') return option
  const studyPairUrl = appendStudyAppParam(option.pairUrl)
  const studyViewerPairUrl = option.viewerPairUrl ? appendStudyAppParam(option.viewerPairUrl) : null
  return {
    ...option,
    ...(studyPairUrl ? { studyPairUrl } : {}),
    ...(studyViewerPairUrl ? { studyViewerPairUrl } : {}),
  }
}

export function enrichPairingSession(session) {
  if (!session || typeof session !== 'object') return session
  const studyPairUrl = appendStudyAppParam(session.pairUrl)
  const addresses = Array.isArray(session.addresses)
    ? session.addresses.map(enrichAddressOption)
    : undefined
  return {
    ...session,
    ...(studyPairUrl ? { studyPairUrl } : {}),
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

export class NodeNetworkService {
  constructor({
    appsDir,
    socketPath = null,
    timeoutMs = 5_000,
    isProcessAlive = processCanHaveWritten,
    hostname = osHostname,
    env = process.env,
  } = {}) {
    this.appsDir = appsDir
    this.socketPath = socketPath
    this.timeoutMs = timeoutMs
    this.isProcessAlive = isProcessAlive
    this.hostname = hostname
    this.env = env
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
      gatewayUrl: null,
      tlsMode: 'inactive',
      tlsProtocol: null,
      tlsKeyExchangeGroup: null,
      postQuantumTlsActive: false,
      pairingProtocol: null,
      trustedByDefault: false,
      tailscaleEnabled: false,
      tailscaleOnly: false,
      requireHttps: false,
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
    if (remoteViewer) {
      const computerName = (await this.getComputerName()) ?? this.hostname()
      return {
        available: true,
        remoteViewer: true,
        viaGateway: true,
        computerName,
        enabled: true,
        gatewayUrl: null,
        tlsMode: null,
        tlsProtocol: null,
        tlsKeyExchangeGroup: null,
        postQuantumTlsActive: false,
        pairingProtocol: null,
        trustedByDefault: false,
        tailscaleEnabled: false,
        tailscaleOnly: false,
        requireHttps: false,
        activePairing: null,
        addresses: [],
        devices: [],
      }
    }

    const endpoint = await this.resolveEndpoint()
    if (!endpoint) return this.unavailableStatus({ viaGateway })

    try {
      const [statusRes, pairRes, devicesRes] = await Promise.all([
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/status', timeoutMs: this.timeoutMs }),
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/pair', timeoutMs: this.timeoutMs }).catch(() => null),
        sendNodeRequest(endpoint, { method: 'GET', path: '/v1/network/devices', timeoutMs: this.timeoutMs }).catch(() => null),
      ])

      if (statusRes.status !== 200 || !statusRes.data || typeof statusRes.data !== 'object') {
        return this.unavailableStatus({ viaGateway })
      }

      const status = statusRes.data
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

      return {
        available: true,
        remoteViewer: false,
        viaGateway: Boolean(viaGateway),
        computerName: typeof status.computerName === 'string' && status.computerName.trim()
          ? status.computerName
          : this.hostname(),
        enabled: Boolean(status.enabled),
        listening: Boolean(status.listening),
        port: status.port ?? null,
        httpPort: status.httpPort ?? null,
        gatewayUrl: status.gatewayUrl ?? null,
        tlsMode: status.tlsMode ?? 'inactive',
        tlsProtocol: typeof status.tlsProtocol === 'string' && status.tlsProtocol.trim() ? status.tlsProtocol.trim() : null,
        tlsKeyExchangeGroup: typeof status.tlsKeyExchangeGroup === 'string' && status.tlsKeyExchangeGroup.trim() ? status.tlsKeyExchangeGroup.trim() : null,
        postQuantumTlsActive: Boolean(status.postQuantumTlsActive),
        pairingProtocol: typeof status.pairingProtocol === 'string' && status.pairingProtocol.trim() ? status.pairingProtocol.trim() : null,
        trustedByDefault: Boolean(status.trustedByDefault),
        tailscaleEnabled: Boolean(status.tailscaleEnabled),
        tailscaleOnly: Boolean(status.tailscaleOnly),
        requireHttps: Boolean(status.requireHttps),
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

  async updateSettings(payload, { viaGateway = false } = {}) {
    const data = await this.#forwardMutation({
      method: 'PUT',
      path: '/v1/network/settings',
      body: payload ?? {},
    })
    if (!data || typeof data !== 'object') return this.getStatus({ viaGateway })
    let activePairing = data.activePairing ? enrichPairingSession(data.activePairing) : null
    let addresses = Array.isArray(data.addresses) ? data.addresses.map(enrichAddressOption) : []
    if (data.enabled && addresses.length === 0) {
      const endpoint = await this.resolveEndpoint()
      if (endpoint) {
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
    }
    return {
      available: true,
      remoteViewer: false,
      viaGateway: Boolean(viaGateway),
      computerName: typeof data.computerName === 'string' ? data.computerName : this.hostname(),
      enabled: Boolean(data.enabled),
      listening: Boolean(data.listening),
      port: data.port ?? null,
      httpPort: data.httpPort ?? null,
      gatewayUrl: data.gatewayUrl ?? null,
      tlsMode: data.tlsMode ?? 'inactive',
      tlsProtocol: typeof data.tlsProtocol === 'string' && data.tlsProtocol.trim() ? data.tlsProtocol.trim() : null,
      tlsKeyExchangeGroup: typeof data.tlsKeyExchangeGroup === 'string' && data.tlsKeyExchangeGroup.trim() ? data.tlsKeyExchangeGroup.trim() : null,
      postQuantumTlsActive: Boolean(data.postQuantumTlsActive),
      pairingProtocol: typeof data.pairingProtocol === 'string' && data.pairingProtocol.trim() ? data.pairingProtocol.trim() : null,
      trustedByDefault: Boolean(data.trustedByDefault),
      tailscaleEnabled: Boolean(data.tailscaleEnabled),
      tailscaleOnly: Boolean(data.tailscaleOnly),
      requireHttps: Boolean(data.requireHttps),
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

  async openPairing(payload = {}) {
    const session = await this.#forwardMutation({
      method: 'POST',
      path: '/v1/network/pair',
      body: payload && typeof payload === 'object' ? payload : {},
    })
    return enrichPairingSession(session)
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
