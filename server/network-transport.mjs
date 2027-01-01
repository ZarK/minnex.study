// Network transport for reviewed HTTPS resource acquisition:
// - Honors HTTPS_PROXY / HTTP_PROXY / ALL_PROXY and NO_PROXY via explicit HTTP(S) CONNECT
//   tunneling with full TLS hostname verification (`servername`).
// - For direct connections, resolves DNS cleanly across dual-stack Linux VMs, filters out
//   link-local/ULA entries when valid reachable addresses are present, allows TUN Fake-IP
//   (198.18.0.0/15) and CGNAT virtual DNS (100.64.0.0/10) for TLS+SHA-256-pinned assets,
//   blocks private LAN / loopback / link-local metadata SSRF targets (10/8, 127/8, 169.254/16,
//   172.16/12, 192.168/16, ::1, fe80::), and tries multiple resolved addresses with IPv4
//   preference and failover when IPv6/secondary addresses are unreachable.

import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { connect as tlsConnect } from 'node:tls'

export const STUDY_USER_AGENT = 'Minnex.Study/0.9 (local-first study application; pinned resource acquisition)'
export const STUDY_SHORT_USER_AGENT = 'Minnex.Study/0.9'

const RETRYABLE_CONNECT_CODES = new Set([
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EAFNOSUPPORT',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'EAI_AGAIN',
  'EPIPE',
  'ENOTFOUND',
  'ERR_SOCKET_CONNECTION_TIMEOUT',
])

const FAILOVER_CONNECT_TIMEOUT_MS = 8_000

function transportError(code, message, details = {}) {
  const error = new Error(message)
  error.resourceFailure = { code, message, details }
  return error
}

export function assertApprovedHttpsUrl(value) {
  let url
  try {
    url = value instanceof URL ? value : new URL(value)
  } catch {
    throw transportError('incompatible', 'The reviewed source URL is not a valid HTTPS address.', { url: String(value) })
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443') || isIP(url.hostname)) {
    throw transportError('incompatible', 'The reviewed source URL is not an approved HTTPS hostname.', { url: url.href })
  }
  return url
}

export function isNoProxyMatch(hostname, port = 443, noProxyValue = '') {
  if (typeof noProxyValue !== 'string' || !noProxyValue.trim()) return false
  const normalizedHost = String(hostname ?? '').replace(/^\[|\]$/gu, '').toLowerCase()
  const normalizedPort = String(port || 443)
  if (!normalizedHost) return false

  for (const rawEntry of noProxyValue.split(',')) {
    const entry = rawEntry.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*') return true

    let patternHost = entry
    let patternPort = null
    if (entry.startsWith('[')) {
      const closing = entry.indexOf(']')
      if (closing > 0) {
        patternHost = entry.slice(1, closing)
        const rest = entry.slice(closing + 1)
        if (rest.startsWith(':')) patternPort = rest.slice(1)
      }
    } else {
      const lastColon = entry.lastIndexOf(':')
      if (lastColon > 0 && entry.indexOf(':') === lastColon) {
        patternHost = entry.slice(0, lastColon)
        patternPort = entry.slice(lastColon + 1)
      }
    }
    if (patternPort && patternPort !== normalizedPort) continue

    const bare = patternHost.startsWith('.') ? patternHost.slice(1) : patternHost
    if (!bare) continue
    if (normalizedHost === bare || normalizedHost.endsWith(`.${bare}`)) return true
  }
  return false
}

export function resolveProxyUrl(targetUrl, env = process.env) {
  if (!env || typeof env !== 'object') return null
  const parsedTarget = targetUrl instanceof URL ? targetUrl : new URL(targetUrl)
  const targetPort = Number(parsedTarget.port) || (parsedTarget.protocol === 'https:' ? 443 : 80)
  const noProxy = env.NO_PROXY ?? env.no_proxy ?? ''
  if (isNoProxyMatch(parsedTarget.hostname, targetPort, noProxy)) return null

  const candidateKeys = parsedTarget.protocol === 'https:'
    ? ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'HTTP_PROXY', 'http_proxy']
    : ['HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']

  let raw = ''
  for (const key of candidateKeys) {
    const value = env[key]
    if (typeof value === 'string' && value.trim()) {
      raw = value.trim()
      break
    }
  }
  if (!raw) return null

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//u.test(raw) ? raw : `http://${raw}`
  let proxyUrl
  try {
    proxyUrl = new URL(withScheme)
  } catch {
    return null
  }
  if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') {
    return null
  }
  if (!proxyUrl.hostname) return null
  return proxyUrl
}

function canonicalIpv6(address) {
  try {
    return new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase()
  } catch {
    return address.toLowerCase()
  }
}

function ipv6ToBytes(address) {
  const normalized = canonicalIpv6(address)
  if (isIP(normalized) !== 6) return null
  let core = normalized
  const dotted = core.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (dotted) {
    const quad = dotted[1].split('.').map(Number)
    if (quad.some((part) => part > 255)) return null
    core = `${core.slice(0, dotted.index)}${((quad[0] << 8) | quad[1]).toString(16)}:${((quad[2] << 8) | quad[3]).toString(16)}`
  }
  const compressed = core.includes('::')
  const [head, tail = ''] = compressed ? core.split('::') : [core, '']
  const headGroups = head ? head.split(':') : []
  const tailGroups = tail ? tail.split(':') : []
  const missing = 8 - headGroups.length - tailGroups.length
  if (compressed ? missing < 0 : missing !== 0) return null
  const groups = [...headGroups, ...Array(compressed ? missing : 0).fill('0'), ...tailGroups]
  if (groups.length !== 8) return null
  const bytes = []
  for (const group of groups) {
    const value = Number.parseInt(group || '0', 16)
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return null
    bytes.push(value >> 8, value & 0xff)
  }
  return bytes
}

function embeddedIpv4Address(address) {
  const bytes = ipv6ToBytes(address)
  if (!bytes) return null
  const dottedQuad = () => `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`
  const highZero = bytes.slice(0, 10).every((byte) => byte === 0)
  if (highZero && bytes[10] === 0xff && bytes[11] === 0xff) return dottedQuad()
  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    const quad = dottedQuad()
    return quad === '0.0.0.0' || quad === '0.0.0.1' ? null : quad
  }
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes.slice(4, 12).every((byte) => byte === 0)) return dottedQuad()
  return null
}

// Strict public-IP check (blocks RFC 1918 LAN, loopback, link-local, multicast, CGNAT, Fake-IP).
export function isPublicAddress(address) {
  if (isIP(address) === 4) {
    const [first, second, third] = address.split('.').map(Number)
    if (first === 0 || first === 10 || first === 127 || first >= 224) return false
    if (first === 100 && second >= 64 && second <= 127) return false
    if (first === 169 && second === 254) return false
    if (first === 172 && second >= 16 && second <= 31) return false
    if (first === 192 && (second === 0 || second === 168 || (second === 88 && third === 99))) return false
    if (first === 198 && (second === 18 || second === 19)) return false
    if (first === 198 && second === 51 && third === 100) return false
    if (first === 203 && second === 0 && third === 113) return false
    return true
  }
  if (isIP(address) === 6) {
    const normalized = canonicalIpv6(address)
    // Classify by the embedded IPv4 for every form that can carry one to a private or
    // loopback destination: IPv4-mapped (::ffff:), IPv4-compatible (::a.b.c.d, deprecated),
    // and the NAT64 well-known prefix (64:ff9b::/96).
    const embedded = embeddedIpv4Address(address)
    if (embedded) return isPublicAddress(embedded)
    if (normalized === '::' || normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || /^fe[89ab]/.test(normalized) || normalized.startsWith('ff')) return false
    if (normalized.startsWith('100:') || normalized.startsWith('2001:2:') || normalized.startsWith('2001:db8:')) return false
    return true
  }
  return false
}

// Permits strictly public addresses plus RFC 2544 TUN Fake-IP (198.18.0.0/15) and RFC 6598
// CGNAT / VM virtual DNS (100.64.0.0/10 — e.g. Crostini/SLIRP/Tailscale). Private RFC 1918 LAN
// (10/8, 172.16/12, 192.168/16), loopback (127/8, ::1), and link-local/cloud metadata
// (169.254/16, fe80::) remain strictly blocked. TLS hostname verification (`servername`) and
// SHA-256 + byte-length pins still hold end-to-end.
export function isAllowedNetworkAddress(address) {
  if (isPublicAddress(address)) return true
  if (isIP(address) === 4) {
    const [first, second] = address.split('.').map(Number)
    if (first === 198 && (second === 18 || second === 19)) return true
    if (first === 100 && second >= 64 && second <= 127) return true
    return false
  }
  if (isIP(address) === 6) {
    const embedded = embeddedIpv4Address(address)
    if (embedded) return isAllowedNetworkAddress(embedded)
  }
  return false
}

export async function resolveReviewedNetworkTarget(value, lookupImplementation, signal) {
  const url = assertApprovedHttpsUrl(value)
  let addresses
  try {
    const resolution = lookupImplementation(url.hostname, { all: true, verbatim: true })
    addresses = signal
      ? await Promise.race([
          resolution,
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason ?? new Error('DNS resolution aborted.')), { once: true })),
        ])
      : await resolution
  } catch (error) {
    throw transportError('source-unreachable', 'The reviewed source hostname could not be resolved.', { host: url.hostname, cause: String(error) })
  }
  const results = (Array.isArray(addresses) ? addresses : [addresses]).filter((item) => item && typeof item.address === 'string')
  const seen = new Set()
  const allowed = []
  for (const entry of results) {
    if (!isAllowedNetworkAddress(entry.address) || seen.has(entry.address)) continue
    seen.add(entry.address)
    allowed.push({ address: entry.address, family: entry.family ?? isIP(entry.address) })
  }
  if (allowed.length === 0) {
    throw transportError('incompatible', 'The reviewed source resolved to a non-public network address.', {
      host: url.hostname,
      addresses: results.map(({ address }) => address),
      reason: 'non-public-dns',
    })
  }
  // Prefer IPv4 candidates ahead of IPv6 when both are present so IPv4-only Linux VMs
  // connect immediately without stalling on an unreachable IPv6 route, while keeping every
  // remaining candidate (including IPv6) available for automatic failover.
  const ipv4 = allowed.filter((candidate) => candidate.family === 4)
  const other = allowed.filter((candidate) => candidate.family !== 4)
  const candidates = [...ipv4, ...other]
  return {
    address: candidates[0].address,
    family: candidates[0].family,
    candidates,
  }
}

function incomingToWebResponse(incoming, url, method) {
  const headers = new Headers()
  for (const [name, headerValue] of Object.entries(incoming.headers)) {
    for (const entry of Array.isArray(headerValue) ? headerValue : [headerValue]) {
      if (entry !== undefined) headers.append(name, entry)
    }
  }
  const body = method === 'HEAD' ? null : Readable.toWeb(incoming)
  const response = new Response(body, {
    status: incoming.statusCode ?? 500,
    statusText: incoming.statusMessage,
    headers,
  })
  Object.defineProperty(response, 'url', { value: url.href })
  return response
}

function singlePinnedHttpsFetch(url, options, candidate, { connectTimeoutMs = null, requestImpl = httpsRequest } = {}) {
  const requestHeaders = new Headers(options.headers)
  if (!requestHeaders.has('user-agent')) requestHeaders.set('user-agent', STUDY_SHORT_USER_AGENT)
  return new Promise((resolveRequest, rejectRequest) => {
    let settled = false
    let connectTimer = null
    const cleanup = () => {
      if (connectTimer !== null) {
        clearTimeout(connectTimer)
        connectTimer = null
      }
    }
    const finishResolve = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolveRequest(value)
    }
    const finishReject = (error) => {
      if (settled) return
      settled = true
      cleanup()
      rejectRequest(error)
    }

    const request = requestImpl(url, {
      method: options.method ?? 'GET',
      headers: Object.fromEntries(requestHeaders),
      signal: options.signal,
      servername: url.hostname,
      ...(options.tlsOptions ?? {}),
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions?.all) callback(null, [candidate])
        else callback(null, candidate.address, candidate.family)
      },
    }, (incoming) => {
      finishResolve(incomingToWebResponse(incoming, url, options.method ?? 'GET'))
    })

    if (connectTimeoutMs && connectTimeoutMs > 0) {
      connectTimer = setTimeout(() => {
        const timeoutError = Object.assign(new Error(`Connection to ${candidate.address} timed out.`), { code: 'ETIMEDOUT' })
        request.destroy(timeoutError)
      }, connectTimeoutMs)
      connectTimer.unref?.()
    }

    request.once('error', finishReject)
    request.end()
  })
}

export async function pinnedHttpsFetch(value, options, target, { requestImpl = httpsRequest, failoverTimeoutMs = FAILOVER_CONNECT_TIMEOUT_MS } = {}) {
  const url = value instanceof URL ? value : new URL(value)
  const candidates = Array.isArray(target?.candidates) && target.candidates.length > 0
    ? target.candidates
    : [{ address: target.address, family: target.family }]

  let lastError = null
  for (let index = 0; index < candidates.length; index += 1) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error('Request aborted.')
    }
    const candidate = candidates[index]
    const hasMoreCandidates = index < candidates.length - 1
    try {
      return await singlePinnedHttpsFetch(url, options, candidate, {
        connectTimeoutMs: hasMoreCandidates ? failoverTimeoutMs : null,
        requestImpl,
      })
    } catch (error) {
      lastError = error
      const code = String(error?.code ?? '')
      if (!hasMoreCandidates || options.signal?.aborted || !RETRYABLE_CONNECT_CODES.has(code)) {
        throw error
      }
    }
  }
  throw lastError
}

export async function proxiedHttpsFetch(value, options, proxyUrl) {
  const url = assertApprovedHttpsUrl(value)
  const targetPort = Number(url.port) || 443
  const authority = `${url.hostname}:${targetPort}`
  const proxy = proxyUrl instanceof URL ? proxyUrl : new URL(proxyUrl)
  const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80)
  const proxyHeaders = {
    Host: authority,
    'Proxy-Connection': 'Keep-Alive',
    'User-Agent': STUDY_SHORT_USER_AGENT,
  }
  if (proxy.username || proxy.password) {
    const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(credentials, 'utf8').toString('base64')}`
  }

  const requestHeaders = new Headers(options.headers)
  if (!requestHeaders.has('user-agent')) requestHeaders.set('user-agent', STUDY_SHORT_USER_AGENT)

  const tunnelSocket = await new Promise((resolveTunnel, rejectTunnel) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      proxyReq.destroy(options.signal?.reason ?? new Error('Proxy connection aborted.'))
      rejectTunnel(options.signal?.reason ?? new Error('Proxy connection aborted.'))
    }
    const done = (fn, arg) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      fn(arg)
    }
    if (options.signal?.aborted) {
      rejectTunnel(options.signal.reason ?? new Error('Proxy connection aborted.'))
      return
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const connector = proxy.protocol === 'https:' ? httpsRequest : httpRequest
    const proxyReq = connector({
      hostname: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: authority,
      headers: proxyHeaders,
      ...(proxy.protocol === 'https:' ? { servername: proxy.hostname, ...(options.proxyTlsOptions ?? {}) } : {}),
    })
    proxyReq.once('connect', (proxyRes, socket, head) => {
      if (proxyRes.statusCode !== 200) {
        socket.destroy()
        done(
          rejectTunnel,
          transportError(
            'source-unreachable',
            `Proxy refused connection to ${url.hostname} (HTTP ${proxyRes.statusCode}).`,
            { proxyHost: proxy.hostname, status: proxyRes.statusCode, host: url.hostname },
          ),
        )
        return
      }
      if (head && head.length > 0) socket.unshift(head)
      done(resolveTunnel, socket)
    })
    proxyReq.once('error', (error) => {
      done(
        rejectTunnel,
        transportError(
          'source-unreachable',
          `Could not connect through network proxy ${proxy.hostname}.`,
          { proxyHost: proxy.hostname, host: url.hostname, cause: String(error) },
        ),
      )
    })
    proxyReq.end()
  })

  const tlsSocket = await new Promise((resolveTls, rejectTls) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      socket.destroy()
      rejectTls(options.signal?.reason ?? new Error('Request aborted.'))
    }
    const done = (fn, arg) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      fn(arg)
    }
    if (options.signal?.aborted) {
      tunnelSocket.destroy()
      rejectTls(options.signal.reason ?? new Error('Request aborted.'))
      return
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    const socket = tlsConnect({
      socket: tunnelSocket,
      servername: url.hostname,
      ...(options.tlsOptions ?? {}),
    })
    socket.once('secureConnect', () => done(resolveTls, socket))
    socket.once('error', (error) => {
      socket.destroy()
      done(rejectTls, error)
    })
  })

  return new Promise((resolveRequest, rejectRequest) => {
    let settled = false
    const cleanupOnError = (error) => {
      if (settled) return
      settled = true
      tlsSocket.destroy()
      rejectRequest(error)
    }
    const onAbort = () => {
      cleanupOnError(options.signal?.reason ?? new Error('Request aborted.'))
    }
    if (options.signal?.aborted) {
      onAbort()
      return
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    // Attach our already-TLS-verified socket via a one-shot Agent so Node writes HTTP/1.1
    // directly onto the tunnel without ever doing a local DNS lookup for url.hostname.
    const tunnelAgent = new HttpAgent({ keepAlive: false })
    tunnelAgent.createConnection = () => tlsSocket
    const request = httpRequest({
      hostname: url.hostname,
      port: targetPort,
      path: `${url.pathname}${url.search}`,
      method: options.method ?? 'GET',
      headers: { host: url.host, connection: 'close', ...Object.fromEntries(requestHeaders) },
      signal: options.signal,
      agent: tunnelAgent,
    }, (incoming) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      resolveRequest(incomingToWebResponse(incoming, url, options.method ?? 'GET'))
    })
    tlsSocket.once('error', cleanupOnError)
    request.once('error', cleanupOnError)
    request.end()
  })
}
