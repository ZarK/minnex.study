// Mount-prefix-aware URL resolution for Study (contracts/surfaces.md).
// Works identically at root ("/") and behind the Minnex Node gateway ("/study/").
// Reads <meta name="minnex-base-path" content="/study/"> injected by the local server
// when X-Forwarded-Prefix: /study is present, falling back to document.baseURI or "/".

const PREFIX_META_NAME = 'minnex-base-path'

export function normalizeBasePath(raw?: string | null): string {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed || trimmed === '/') return '/'
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  const collapsed = withLeading.replace(/\/+/g, '/')
  return collapsed.endsWith('/') ? collapsed : `${collapsed}/`
}

export function detectBasePath(): string {
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    const meta = document.querySelector(`meta[name="${PREFIX_META_NAME}"]`)?.getAttribute('content')
    if (meta) return normalizeBasePath(meta)
    const baseHref = document.querySelector('base')?.getAttribute('href')
    if (baseHref) {
      const origin = (typeof window !== 'undefined' ? window.location?.origin : undefined) ?? 'http://127.0.0.1'
      try {
        return normalizeBasePath(new URL(baseHref, origin).pathname)
      } catch {
        return normalizeBasePath(baseHref)
      }
    }
  }
  if (typeof window !== 'undefined' && window.location?.pathname) {
    const pathname = window.location.pathname
    if (pathname === '/study' || pathname.startsWith('/study/')) return '/study/'
  }
  return '/'
}

const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/**
 * Resolves a Study-root-relative path (such as "/api/resources", "./assets/...", or "api/resources")
 * against the active mount prefix ("/" or "/study/"). Leaves absolute http(s)/data/blob/custom-scheme
 * URLs untouched and preserves template placeholders like {z}/{x}/{y} without percent-encoding.
 */
export function apiUrl(path: string, basePath?: string): string {
  if (URI_SCHEME.test(path)) return path
  const base = normalizeBasePath(basePath ?? detectBasePath())
  if (base !== '/' && (path === base.slice(0, -1) || path.startsWith(base))) {
    return path
  }
  const clean = path.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
  return `${base}${clean}`
}

/**
 * Resolves a Study-root-relative path to a full http(s) URL (required by MapLibre GL
 * for vector tile templates, sprites, glyphs, and CSP worker URLs).
 */
export function absoluteApiUrl(path: string, origin?: string, basePath?: string): string {
  if (URI_SCHEME.test(path)) return path
  const resolved = apiUrl(path, basePath)
  const resolvedOrigin = origin ?? (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1')
  return `${resolvedOrigin.replace(/\/+$/, '')}${resolved}`
}
