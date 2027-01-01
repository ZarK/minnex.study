import { timingSafeEqual } from 'node:crypto'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'

// Trust model for Study's own pages and their local API (contracts/surfaces.md). The server binds to loopback
// only. Every UI route needs the page cookie minnex_study_token, which only the desktop shell (in its window
// session) and /auth?code= hand out; a code comes from POST /api/v1/auth/code with the launch token, which is in
// a token file that only this account can read. When mounted behind the local Minnex.Node gateway over loopback
// with X-Forwarded-Prefix: /study and Authorization: Bearer <launchToken>, gateway-forwarded requests also pass
// the page boundary while paired remote viewers (X-Minnex-Gateway-Device) remain blocked from host-admin actions.
// Mutations also need a loopback Host, the matching Origin and an allowed content type, which defeats DNS
// rebinding and cross-site requests from a page the reader has open.
export const PAGE_COOKIE = 'minnex_study_token'
export const STUDY_GATEWAY_PREFIX = '/study'
export const HOST_ADMIN_FORBIDDEN = Object.freeze({
  status: 403,
  code: 'device-scope-forbidden',
  message: 'Host management settings must be changed on the host computer.',
})

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const INVALID_FORWARDED_HOST_RE = /[\s/\\?#@,\x00-\x1f\x7f]/u

export function isLoopbackRemoteAddress(address) {
  if (typeof address !== 'string') return false
  return LOOPBACK_ADDRESSES.has(address.trim().toLowerCase())
}

export function validateForwardedPrefix(request, {
  app = 'study',
  remoteAddress = request.socket?.remoteAddress ?? request.remoteAddress,
} = {}) {
  const headers = request.headers ?? {}
  let headerCount = 0
  let rawValue
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'x-forwarded-prefix' && value !== undefined) {
      headerCount += 1
      rawValue = value
    }
  }
  let rawHeaderCount = 0
  if (Array.isArray(request.rawHeaders)) {
    for (let index = 0; index < request.rawHeaders.length; index += 2) {
      if (String(request.rawHeaders[index] ?? '').toLowerCase() === 'x-forwarded-prefix') {
        rawHeaderCount += 1
      }
    }
  }

  if (headerCount === 0 && rawHeaderCount === 0) {
    return { ok: true, present: false, prefix: '' }
  }

  if (remoteAddress !== undefined && !isLoopbackRemoteAddress(String(remoteAddress))) {
    return {
      ok: false,
      problem: {
        status: 403,
        code: 'invalid-forwarded-prefix',
        message: 'Forwarded prefixes are accepted only from this computer.',
      },
    }
  }

  const expectedPrefix = `/${app}`
  if (
    headerCount > 1
    || rawHeaderCount > 1
    || typeof rawValue !== 'string'
    || rawValue !== expectedPrefix
  ) {
    return {
      ok: false,
      problem: {
        status: 400,
        code: 'invalid-forwarded-prefix',
        message: `X-Forwarded-Prefix must be ${expectedPrefix}.`,
      },
    }
  }

  return { ok: true, present: true, prefix: expectedPrefix }
}

export function stripPrefixPath(pathname, prefix) {
  if (!prefix) return pathname
  if (pathname === prefix) return '/'
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length)
  return pathname
}

export function hasBearerToken(authorizationHeader, expectedToken) {
  if (!expectedToken || typeof expectedToken !== 'string') return false
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(authorizationHeader ?? ''))
  if (!match) return false
  const observed = Buffer.from(match[1])
  const expected = Buffer.from(expectedToken)
  return observed.length === expected.length && timingSafeEqual(observed, expected)
}

export function resolveForwardedOrigin(request) {
  const headers = request.headers ?? {}
  const rawHost = headers['x-forwarded-host']
  if (rawHost === undefined) {
    return { present: false, origin: null, valid: true }
  }
  if (Array.isArray(rawHost)) {
    return { present: true, origin: null, valid: false }
  }
  const forwardedHost = String(rawHost).trim()
  if (!forwardedHost) {
    return { present: false, origin: null, valid: true }
  }
  if (INVALID_FORWARDED_HOST_RE.test(forwardedHost)) {
    return { present: true, origin: null, valid: false }
  }
  const rawProto = Array.isArray(headers['x-forwarded-proto'])
    ? String(headers['x-forwarded-proto'][0] ?? '')
    : String(headers['x-forwarded-proto'] ?? '')
  const proto = rawProto.trim().toLowerCase() === 'http' ? 'http' : 'https'
  return { present: true, origin: `${proto}://${forwardedHost}`, valid: true }
}

export function resolveGatewayContext(request, {
  app = 'study',
  launchToken = null,
  remoteAddress = request.socket?.remoteAddress ?? request.remoteAddress,
} = {}) {
  const prefixResult = validateForwardedPrefix(request, { app, remoteAddress })
  if (!prefixResult.ok) return prefixResult

  const loopback = remoteAddress === undefined ? true : isLoopbackRemoteAddress(String(remoteAddress))
  const gatewayForwarded = Boolean(
    loopback
    && prefixResult.present
    && launchToken
    && hasBearerToken(request.headers?.authorization, launchToken),
  )
  const rawDevice = request.headers?.['x-minnex-gateway-device']
  const deviceId = typeof rawDevice === 'string'
    ? rawDevice.trim()
    : Array.isArray(rawDevice)
      ? String(rawDevice[0] ?? '').trim()
      : ''
  const remoteViewer = Boolean(gatewayForwarded && deviceId.length > 0)
  const forwardedOriginInfo = gatewayForwarded
    ? resolveForwardedOrigin(request)
    : { present: false, origin: null, valid: true }

  return {
    ok: true,
    prefix: prefixResult.prefix,
    basePath: prefixResult.present ? `${prefixResult.prefix}/` : '/',
    viaGateway: gatewayForwarded,
    gatewayForwarded,
    remoteViewer,
    deviceId: remoteViewer ? deviceId : null,
    forwardedOrigin: forwardedOriginInfo.origin,
    forwardedOriginMalformed: forwardedOriginInfo.present && !forwardedOriginInfo.valid,
  }
}

export function isHostAdminMutation(method, pathname) {
  const upper = String(method ?? 'GET').toUpperCase()
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false
  if (pathname === '/api/network/settings') return true
  if (pathname === '/api/network/computer-name') return true
  if (pathname === '/api/network/pair') return true
  if (pathname.startsWith('/api/network/devices/')) return true
  if (pathname === '/api/storage/clear-tile-cache') return true
  if (pathname === '/api/storage/delete-migration-backups') return true
  if (pathname === '/api/storage/locations') return true
  if (pathname === '/api/app-updates' || pathname.startsWith('/api/app-updates/')) return true
  if (/^\/api\/apps\/[^/]+\/open$/u.test(pathname)) return true
  return false
}

export function injectBasePathHtml(html, basePath) {
  if (!basePath || basePath === '/') return html
  const injected = `\n    <base href="${basePath}">\n    <meta name="minnex-base-path" content="${basePath}">`
  return html.replace(/<head(\s[^>]*)?>/iu, (match) => `${match}${injected}`)
}

export function validateLocalRequest(request, port, {
  apiRequest = false,
  sessionToken = null,
  allowedMediaTypes = ['application/json'],
  gatewayForwarded = false,
  expectedOrigin = null,
  forwardedOriginMalformed = false,
} = {}) {
  const host = String(request.headers.host ?? '').toLowerCase()
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  if (!allowedHosts.has(host)) {
    return { status: 421, code: 'invalid-host', message: 'The local server only accepts loopback Host headers.' }
  }

  if (!apiRequest) return null
  // Every mutating method (POST/PUT/DELETE/PATCH), not just POST, must pass the same-origin
  // and session checks; the library routes added for reading use PUT and DELETE, and would
  // otherwise bypass CSRF protection entirely.
  if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) return null

  if (gatewayForwarded && forwardedOriginMalformed) {
    return { status: 403, code: 'invalid-origin', message: 'Resource mutations require the matching gateway origin.' }
  }

  const origin = String(request.headers.origin ?? '').toLowerCase()
  const targetOrigin = (gatewayForwarded && expectedOrigin ? expectedOrigin : `http://${host}`).toLowerCase()
  if (origin !== targetOrigin) {
    return {
      status: 403,
      code: 'invalid-origin',
      message: gatewayForwarded && expectedOrigin
        ? 'Resource mutations require the matching gateway origin.'
        : 'Resource mutations require the same loopback origin.',
    }
  }
  if (!gatewayForwarded && sessionToken && !hasPageCookie(request.headers.cookie, sessionToken)) {
    return { status: 403, code: 'invalid-session', message: 'Resource mutations require the current local application session.' }
  }
  // Body-bearing methods must declare an allowed content type; DELETE and empty-body mutations
  // without a Content-Type header are exempt, while any declared Content-Type must be allowed.
  // Publisher-file offers use application/octet-stream; every other mutation stays JSON.
  if (request.method !== 'DELETE') {
    const rawContentType = request.headers['content-type']
    const hasBody = request.headers['transfer-encoding'] !== undefined
      || (request.headers['content-length'] !== undefined && String(request.headers['content-length']).trim() !== '0')
    if (rawContentType !== undefined || hasBody) {
      const contentType = String(rawContentType ?? '').toLowerCase().split(';', 1)[0].trim()
      if (!allowedMediaTypes.includes(contentType)) {
        return {
          status: 415,
          code: 'unsupported-media-type',
          message: allowedMediaTypes.length === 1 && allowedMediaTypes[0] === 'application/json'
            ? 'Resource mutations require application/json.'
            : 'Resource mutations require an allowed content type.',
        }
      }
    }
  }
  return null
}

export function applyLocalSecurityHeaders(response, { developmentMode = false } = {}) {
  // The shipped local server serves a pre-built bundle under a strict script-src. The Vite
  // dev server injects an inline React-Refresh preamble and evaluates modules over HMR, which
  // requires 'unsafe-inline'/'unsafe-eval'; this relaxation applies only when --dev is passed
  // and is never used by the production server.
  const scriptSrc = developmentMode ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'"
  // The atlas fetches the live OpenHistoricalMap vector tiles (TileJSON + .pbf) directly from
  // vtiles.openhistoricalmap.org via fetch(), which connect-src governs; this single tile host is
  // the only cross-origin endpoint the app talks to, and only when OHM is reachable and online.
  // The MapLibre renderer uses its CSP distribution with a same-origin worker asset, so
  // worker-src is exactly 'self' -- blob: workers stay disallowed.
  // base-uri 'self' permits <base href="/study/"> when mounted behind the local Minnex Node gateway.
  response.setHeader('content-security-policy', `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; worker-src 'self'; connect-src 'self' https://vtiles.openhistoricalmap.org ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`)
  response.setHeader('x-frame-options', 'DENY')
  response.setHeader('x-content-type-options', 'nosniff')
  response.setHeader('referrer-policy', 'no-referrer')
  response.setHeader('cross-origin-resource-policy', 'same-origin')
  response.setHeader('cross-origin-opener-policy', 'same-origin')
}

export function validateOfferFolderBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body must contain a JSON object.' }
  }
  if (Object.keys(value).some((key) => key !== 'folder')) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body contains an unsupported field or value type.' }
  }
  if (value.folder !== undefined && (typeof value.folder !== 'string' || value.folder.length === 0 || value.folder.length > 4_096)) {
    return { status: 400, code: 'invalid-json-shape', message: 'The folder must be a path string.' }
  }
  return null
}

export function validateMutationBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body must contain a JSON object.' }
  }
  if (Object.entries(value).some(([key, field]) => !['acceptPublishedVersion', 'confirmDependencies'].includes(key) || typeof field !== 'boolean')) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body contains an unsupported field or value type.' }
  }
  return null
}

// A live-service check made in the browser: the TileJSON it read and what each sample tile
// returned. The resource store validates both against the reviewed service contract.
export function validateBrowserCheckBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body must contain a JSON object.' }
  }
  if (Object.keys(value).some((key) => key !== 'metadata' && key !== 'tileChecks')
    || !value.metadata || typeof value.metadata !== 'object' || Array.isArray(value.metadata)
    || !Array.isArray(value.tileChecks) || value.tileChecks.length > 16) {
    return { status: 400, code: 'invalid-json-shape', message: 'Request body must carry the TileJSON and the sample tile checks.' }
  }
  return null
}

// Library mutation bodies carry richer, endpoint-specific shapes (reading state, list
// entries, notes) than the resource-mutation whitelist, so they use a separate gate that
// only rejects non-object bodies here. The LibraryStore performs the deep per-field
// validation and returns/throws structured errors, keeping the resource-mutation attack
// surface unchanged.
export function validateLibraryBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 400, code: 'invalid-json-shape', message: 'Library request body must contain a JSON object.' }
  }
  return null
}

export function hasPageCookie(cookieHeader, expectedToken) {
  const prefix = `${PAGE_COOKIE}=`
  const observedToken = String(cookieHeader ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length)
  if (!observedToken) return false
  const observed = Buffer.from(observedToken)
  const expected = Buffer.from(expectedToken)
  return observed.length === expected.length && timingSafeEqual(observed, expected)
}

export const COMPRESSION_MIN_BYTES = 1024
export const COMPRESSIBLE_CONTENT_TYPES = Object.freeze(new Set([
  'application/json',
  'application/geo+json',
  'application/vnd.mapbox-vector-tile',
  'application/x-protobuf',
  'text/html',
  'text/css',
  'text/plain',
  'application/javascript',
  'text/javascript',
  'image/svg+xml',
]))

export function isCompressibleContentType(contentTypeValue) {
  if (typeof contentTypeValue !== 'string') return false
  const mediaType = contentTypeValue.split(';', 1)[0].trim().toLowerCase()
  return COMPRESSIBLE_CONTENT_TYPES.has(mediaType)
}

export function negotiateEncoding(acceptEncodingHeader) {
  if (typeof acceptEncodingHeader !== 'string' || !acceptEncodingHeader.trim()) return null
  let brQuality = 0
  let gzipQuality = 0
  for (const rawPart of acceptEncodingHeader.split(',')) {
    const part = rawPart.trim()
    if (!part) continue
    const [encodingRaw, ...params] = part.split(';')
    const encoding = encodingRaw.trim().toLowerCase()
    if (encoding !== 'br' && encoding !== 'gzip') continue
    let quality = 1
    for (const param of params) {
      const [key, value] = param.split('=')
      if (key?.trim().toLowerCase() === 'q') {
        const parsed = Number(value?.trim())
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) quality = parsed
        else quality = 0
      }
    }
    if (encoding === 'br') brQuality = Math.max(brQuality, quality)
    else if (encoding === 'gzip') gzipQuality = Math.max(gzipQuality, quality)
  }
  if (brQuality <= 0 && gzipQuality <= 0) return null
  if (brQuality >= gzipQuality && brQuality > 0) return 'br'
  return 'gzip'
}

export function appendVaryHeader(response, token) {
  const existing = response.getHeader('vary')
  const parts = (Array.isArray(existing) ? existing.join(',') : String(existing ?? ''))
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (!parts.some((entry) => entry.toLowerCase() === token.toLowerCase())) {
    parts.push(token)
    response.setHeader('vary', parts.join(', '))
  }
}

export function sendBufferedResponse(request, response, status, bodyInput, contentTypeValue, extraHeaders = {}) {
  const rawBuffer = Buffer.isBuffer(bodyInput) ? bodyInput : Buffer.from(bodyInput)
  response.statusCode = status
  response.setHeader('content-type', contentTypeValue)
  for (const [header, value] of Object.entries(extraHeaders)) {
    if (value !== undefined) response.setHeader(header, value)
  }

  let payload = rawBuffer
  const alreadyEncoded = Boolean(response.getHeader('content-encoding'))
  if (!alreadyEncoded && isCompressibleContentType(contentTypeValue)) {
    appendVaryHeader(response, 'Accept-Encoding')
    if (rawBuffer.length >= COMPRESSION_MIN_BYTES) {
      const encoding = negotiateEncoding(request?.headers?.['accept-encoding'])
      if (encoding === 'br') {
        payload = brotliCompressSync(rawBuffer, {
          params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
        })
        response.setHeader('content-encoding', 'br')
      } else if (encoding === 'gzip') {
        payload = gzipSync(rawBuffer, { level: 4 })
        response.setHeader('content-encoding', 'gzip')
      }
    }
  }

  response.setHeader('content-length', payload.length)
  if (request?.method === 'HEAD') {
    response.end()
    return
  }
  response.end(payload)
}
