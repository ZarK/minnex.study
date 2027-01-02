import { timingSafeEqual } from 'node:crypto'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'
import {
  authorizeInboundRequest,
  defaultSecurityPolicy,
  isHostAdminPath,
} from '@tjalve/minnex-desktop/server'

// Trust model for Study's own pages and their local API (contracts/surfaces.md &
// M-zero-trust-capabilities-and-lifecycle §3.5).
// The server binds to loopback only. Every UI route needs the page cookie minnex_study_token, which only
// the desktop shell (in its window session) and /auth?code= hand out; a code comes from POST /api/v1/auth/code
// with the launch token. When mounted behind the local Minnex.Node gateway over loopback with
// X-Forwarded-Prefix: /study and Authorization: Bearer <launchToken>, gateway-forwarded requests with
// X-Minnex-Gateway-Device are treated as untrusted remote viewers and must pass dual-boundary zero-trust checks:
//   1. X-Forwarded-Proto: https (403 https_required otherwise)
//   2. Live Study sharing enabled (403 app_sharing_disabled otherwise, even though Host is loopback!)
//   3. Canonicalized host-admin route denial across /, //, .., #fragment, %61, %2561 (403 device_scope_forbidden)
//   4. Non-safe mutations require X-Minnex-Gateway-Grant-Mode: edit AND live allowEdits === true
// Host-local desktop sessions (!remoteViewer) stay completely independent (runLocal) even when sharing is off.
export const PAGE_COOKIE = 'minnex_study_token'
export const STUDY_GATEWAY_PREFIX = '/study'

export const HOST_ADMIN_FORBIDDEN = Object.freeze({
  status: 403,
  code: 'device_scope_forbidden',
  message: 'Host management settings must be changed on the host computer.',
})
export const APP_SHARING_DISABLED = Object.freeze({
  status: 403,
  code: 'app_sharing_disabled',
  message: 'Sharing is turned off for Minnex Study on this computer.',
})
export const HTTPS_REQUIRED = Object.freeze({
  status: 403,
  code: 'https_required',
  message: 'HTTPS is required for paired remote access.',
})
export const APP_EDIT_DISABLED = Object.freeze({
  status: 403,
  code: 'app_edit_disabled',
  message: 'Editing Minnex Study from paired devices is turned off on this computer.',
})
export const EDIT_GRANT_REQUIRED = Object.freeze({
  status: 403,
  code: 'edit_grant_required',
  message: 'This paired device only has view access to Minnex Study.',
})

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const INVALID_FORWARDED_HOST_RE = /[\s/\\?#@,\x00-\x1f\x7f]/u
const CONTROL_OR_BACKSLASH_RE = /[\x00-\x1f\x7f\\]/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const PERCENT_ESCAPE_RE = /%[0-9a-fA-F]{2}/
const PERCENT_ESCAPE_RUN_RE = /(?:%[0-9a-fA-F]{2})+/g
const MALFORMED_PERCENT_RE = /%(?![0-9a-fA-F]{2})/
const SYNTHETIC_VIEW_GRANT = Object.freeze({
  grantId: 'grt_0000000000000001',
  type: 'app:view',
  target: Object.freeze({ kind: 'app', app: 'study' }),
  generation: 1,
  grantedAt: '2027-01-01T00:00:00Z',
})
const SYNTHETIC_EDIT_GRANT = Object.freeze({
  grantId: 'grt_0000000000000002',
  type: 'app:edit',
  target: Object.freeze({ kind: 'app', app: 'study' }),
  generation: 1,
  grantedAt: '2027-01-01T00:00:00Z',
})

export function isLoopbackRemoteAddress(address) {
  if (typeof address !== 'string') return false
  return LOOPBACK_ADDRESSES.has(address.trim().toLowerCase())
}

function readSingleHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return { present: false, value: '', repeated: false }
  const target = name.toLowerCase()
  let count = 0
  let value = ''
  for (const [key, raw] of Object.entries(headers)) {
    if (key.toLowerCase() !== target || raw === undefined) continue
    if (Array.isArray(raw)) {
      count += raw.length
      value = String(raw[0] ?? '')
    } else {
      count += 1
      value = String(raw)
    }
  }
  return { present: count > 0, value: value.trim(), repeated: count > 1 }
}

function parsePositiveHeaderInt(raw) {
  if (!raw) return null
  if (!/^[1-9][0-9]*$/u.test(raw)) return Number.NaN
  const parsed = Number.parseInt(raw, 10)
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Number.NaN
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

/**
 * Strips a leading literal gateway prefix (e.g. `/study`) from `request.url` WITHOUT running
 * `decodeURIComponent` or URL normalization so encoded traversal/bypass sequences (`%61`, `%2561`,
 * `..`, `//`, `#fragment`, trailing `/`, `\`, `%00`) remain intact for strict canonicalization.
 */
export function extractRawSubPath(rawRequestUrl, prefix = '') {
  const raw = String(rawRequestUrl ?? '/')
  if (!prefix) return raw || '/'
  if (raw === prefix) return '/'
  if (raw.startsWith(`${prefix}/`)) return raw.slice(prefix.length)
  if (raw.startsWith(`${prefix}?`) || raw.startsWith(`${prefix}#`)) {
    return `/${raw.slice(prefix.length)}`
  }
  return raw || '/'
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
  const protoHeader = readSingleHeader(headers, 'x-forwarded-proto')
  if (protoHeader.repeated) {
    return { present: true, origin: null, valid: false }
  }
  const protoLower = protoHeader.value.toLowerCase()
  const proto = protoLower === 'http' ? 'http' : 'https'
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
  const deviceHeader = readSingleHeader(request.headers, 'x-minnex-gateway-device')
  const deviceId = !deviceHeader.repeated ? deviceHeader.value : ''
  const remoteViewer = Boolean(gatewayForwarded && deviceId.length > 0)

  const protoHeader = readSingleHeader(request.headers, 'x-forwarded-proto')
  const forwardedProto = !protoHeader.repeated ? protoHeader.value.toLowerCase() : ''

  const grantModeHeader = readSingleHeader(request.headers, 'x-minnex-gateway-grant-mode')
  const grantMode = grantModeHeader.present
    ? (grantModeHeader.repeated ? '__invalid__' : grantModeHeader.value.toLowerCase())
    : null

  const shareGenHeader = readSingleHeader(request.headers, 'x-minnex-gateway-share-generation')
  const shareGeneration = shareGenHeader.present
    ? (shareGenHeader.repeated ? Number.NaN : parsePositiveHeaderInt(shareGenHeader.value))
    : null

  const deviceGenHeader = readSingleHeader(request.headers, 'x-minnex-gateway-device-generation')
  const deviceGeneration = deviceGenHeader.present
    ? (deviceGenHeader.repeated ? Number.NaN : parsePositiveHeaderInt(deviceGenHeader.value))
    : null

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
    forwardedProto,
    grantMode,
    shareGeneration,
    deviceGeneration,
    forwardedOrigin: forwardedOriginInfo.origin,
    forwardedOriginMalformed: forwardedOriginInfo.present && !forwardedOriginInfo.valid,
  }
}

function canonicalizeStudySubPath(rawSubPath) {
  if (typeof rawSubPath !== 'string' || CONTROL_CHAR_RE.test(rawSubPath)) return null
  const trimmed = rawSubPath.trim()
  const hashIdx = trimmed.indexOf('#')
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const queryIdx = withoutHash.indexOf('?')
  const rawPath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash
  if (CONTROL_OR_BACKSLASH_RE.test(rawPath)) return null
  if (!rawPath) return '/'
  if (MALFORMED_PERCENT_RE.test(rawPath)) return null

  let decoded = rawPath
  if (PERCENT_ESCAPE_RE.test(decoded)) {
    try {
      decoded = decodeURIComponent(decoded)
    } catch {
      return null
    }
    if (CONTROL_OR_BACKSLASH_RE.test(decoded)) return null
  }
  for (let pass = 1; pass < 3; pass += 1) {
    if (!PERCENT_ESCAPE_RE.test(decoded)) break
    let failed = false
    const next = decoded.replace(PERCENT_ESCAPE_RUN_RE, (run) => {
      try {
        return decodeURIComponent(run)
      } catch {
        failed = true
        return run
      }
    })
    if (failed || CONTROL_OR_BACKSLASH_RE.test(next)) return null
    if (next === decoded) break
    decoded = next
  }
  if (PERCENT_ESCAPE_RE.test(decoded) || CONTROL_OR_BACKSLASH_RE.test(decoded)) return null

  const segments = []
  for (const segment of decoded.replace(/\/{2,}/g, '/').split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments.length === 0 ? '/' : `/${segments.join('/')}`
}

/**
 * Classifies whether `(method, rawPath)` targets a host-administration or host-local surface route
 * in Minnex Study that remote viewers must never reach:
 * - ALL HTTP methods on `/auth`, `/auth/*`, `/api/v1`, `/api/v1/*` (blocks `/api/v1/auth/code` token exfiltration
 *   and all host-local surface/MCP capabilities).
 * - Non-safe methods (`POST`, `PUT`, `PATCH`, `DELETE`) on `@tjalve/minnex-desktop/server`'s `isHostAdminPath('study', ...)`
 *   plus `/api/network/pair/*`, `/api/network/policy`, `/api/settings`, `/api/local-packs*`, `/api/catalogs*`,
 *   and `/api/resources*` (filesystem/pack/catalog admin mutations).
 * Fails closed across canonicalized paths (trailing `/`, `//`, `..`, `#fragment`, `%61`, `%2561`, malformed encodings).
 */
export function isHostAdminMutation(method, rawPath) {
  const canonical = canonicalizeStudySubPath(rawPath)
  if (canonical === null) return true
  const lower = canonical.toLowerCase()
  if (lower === '/auth' || lower.startsWith('/auth/')) return true
  if (lower === '/api/v1' || lower.startsWith('/api/v1/')) return true
  if (lower === '/api/local-packs/llm-backends' || lower.startsWith('/api/local-packs/llm-backends/')) return true
  if (isHostAdminPath('study', method, rawPath)) return true
  const upper = String(method ?? 'GET').toUpperCase()
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false
  if (lower === '/api/settings') return true
  if (lower === '/api/network/policy') return true
  if (lower === '/api/network/pair' || lower.startsWith('/api/network/pair/')) return true
  if (lower === '/api/local-packs' || lower.startsWith('/api/local-packs/')) return true
  if (lower === '/api/catalogs' || lower.startsWith('/api/catalogs/')) return true
  if (lower === '/api/resources' || lower.startsWith('/api/resources/')) return true
  return false
}

function mapAuthorizationDenyProblem(decision) {
  switch (decision.code) {
    case 'https_required':
      return HTTPS_REQUIRED
    case 'app_sharing_disabled':
    case 'library_sharing_disabled':
      return APP_SHARING_DISABLED
    case 'device_scope_forbidden':
      return HOST_ADMIN_FORBIDDEN
    case 'app_edit_disabled':
      return APP_EDIT_DISABLED
    case 'edit_grant_required':
      return EDIT_GRANT_REQUIRED
    case 'invalid_input':
      return {
        status: 400,
        code: 'invalid_input',
        message: 'The request path is not valid.',
      }
    case 'unauthorized':
      return {
        status: 401,
        code: 'unauthorized',
        message: 'This paired device session is no longer valid.',
      }
    default:
      return {
        status: decision.status ?? 403,
        code: decision.code ?? 'grant_missing',
        message: 'This paired device does not have permission for this request.',
      }
  }
}

/**
 * Evaluates Minnex Study's app-boundary zero-trust gate using `@tjalve/minnex-desktop/server`'s
 * `authorizeInboundRequest`.
 * - Host-local desktop/CLI sessions (`!gateway.remoteViewer`) pass via `runLocal` even when sharing is OFF.
 * - Remote viewers (`gateway.remoteViewer === true`) must satisfy HTTPS transport, live Study sharing,
 *   canonicalized host-admin blocks, and `edit` grant + live `allowEdits` on mutations.
 */
export function authorizeStudyBoundaryRequest(request, gateway, {
  shareState = { enabled: false, allowEdits: false, shareGeneration: 1 },
  hasLocalLaunchCredential = false,
  rawSubPath = null,
} = {}) {
  const method = String(request?.method ?? 'GET').toUpperCase()
  const subPath = rawSubPath ?? extractRawSubPath(request?.url ?? '/', gateway?.prefix || '')

  const hostPolicy = defaultSecurityPolicy()
  const liveGeneration = Number.isInteger(shareState?.shareGeneration) && shareState.shareGeneration >= 1
    ? shareState.shareGeneration
    : 1
  hostPolicy.capabilities.shareApps.study = {
    enabled: Boolean(shareState?.enabled),
    app: 'study',
    libraryId: null,
    allowEdits: Boolean(shareState?.allowEdits),
    shareGeneration: liveGeneration,
  }

  if (!gateway?.remoteViewer) {
    const decision = authorizeInboundRequest(
      {
        boundary: 'app',
        isLoopback: true,
        hasGatewayDeviceHeader: false,
        hasValidLocalLaunchCredential: Boolean(hasLocalLaunchCredential),
        method,
        app: 'study',
        subPath,
      },
      hostPolicy,
      null,
    )
    if (decision.allowed) return { ok: true, decision }
    return { ok: false, problem: mapAuthorizationDenyProblem(decision) }
  }

  // Step 1: Canonicalize subPath strictly BEFORE transport/share/admin/edit checks (400 invalid_input on malformed paths).
  const canonicalSubPath = canonicalizeStudySubPath(subPath)
  if (canonicalSubPath === null) {
    return {
      ok: false,
      problem: {
        status: 400,
        code: 'invalid_input',
        message: 'The request path is not valid.',
      },
    }
  }

  // Step 2: Mandatory HTTPS transport check (403 https_required).
  if ((gateway.forwardedProto ?? '').toLowerCase() !== 'https') {
    return { ok: false, problem: HTTPS_REQUIRED }
  }

  // Step 3: Live Study sharing & generation check (403 app_sharing_disabled, 401 on invalid deviceGeneration).
  if (gateway.deviceGeneration !== null && Number.isNaN(gateway.deviceGeneration)) {
    return {
      ok: false,
      problem: { status: 401, code: 'unauthorized', message: 'Invalid gateway device generation.' },
    }
  }
  if (!hostPolicy.capabilities.shareApps.study.enabled) {
    return { ok: false, problem: APP_SHARING_DISABLED }
  }
  if (gateway.shareGeneration !== null && (Number.isNaN(gateway.shareGeneration) || gateway.shareGeneration < liveGeneration)) {
    return { ok: false, problem: APP_SHARING_DISABLED }
  }

  // Step 4: Evaluate ALL Study host-admin and host-local surface paths BEFORE edit-grant checks so view-only
  // remote viewers hitting host-admin routes always receive 403 device_scope_forbidden (never app_edit_disabled).
  if (isHostAdminMutation(method, subPath)) {
    return { ok: false, problem: HOST_ADMIN_FORBIDDEN }
  }

  let grants
  if (gateway.grantMode === 'edit') {
    grants = [SYNTHETIC_VIEW_GRANT, SYNTHETIC_EDIT_GRANT]
  } else if (gateway.grantMode === 'view' || gateway.grantMode === null) {
    grants = [SYNTHETIC_VIEW_GRANT]
  } else {
    grants = []
  }

  const device = {
    id: gateway.deviceId ?? 'dev_0000000000000000',
    label: 'Remote viewer',
    kind: 'browser',
    generation: gateway.deviceGeneration ?? 1,
    migrationState: 'explicit',
    grants,
  }

  const decision = authorizeInboundRequest(
    {
      boundary: 'app',
      isLoopback: true,
      forwardedProto: gateway.forwardedProto ?? '',
      hasGatewayDeviceHeader: true,
      hasValidLocalLaunchCredential: false,
      expectedDeviceGeneration: gateway.deviceGeneration,
      method,
      app: 'study',
      subPath,
    },
    hostPolicy,
    device,
  )

  if (!decision.allowed) {
    return { ok: false, problem: mapAuthorizationDenyProblem(decision) }
  }

  return { ok: true, decision }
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
