export const READY_PREFIX = 'MINNEX_STUDY_READY '
export const LEGACY_READY_PREFIX = 'MEMEX_STUDY_READY '
const READY_PREFIXES = [READY_PREFIX, LEGACY_READY_PREFIX]
const SERVER_LINE = /^(?:Minnex Study|Memex\.Study) (?:development|local) server: (http:\/\/127\.0\.0\.1:(\d+))$/
const TAIL_LIMIT = 40

export function parseReadyLine(line) {
  const trimmed = String(line ?? '').trim()
  const prefix = READY_PREFIXES.find((candidate) => trimmed.startsWith(candidate))
  if (!prefix) return null
  const rest = trimmed.slice(prefix.length)
  let payload
  try {
    payload = JSON.parse(rest)
  } catch {
    return null
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const port = payload.port
  const url = payload.url
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  if (typeof url !== 'string') return null
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null
  if (parsed.hostname !== '127.0.0.1') return null
  if (parsed.port !== String(port)) return null
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return null
  if (parsed.username || parsed.password) return null
  return { port, url: `http://127.0.0.1:${port}` }
}

export function isAllowedAppUrl(url, port) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return parsed.protocol === 'http:'
    && parsed.hostname === '127.0.0.1'
    && parsed.port === String(port)
    && !parsed.username
    && !parsed.password
}

export function isAllowedExternalUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || isLoopbackHost(host)) return false
  return true
}

function isLoopbackHost(host) {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '127.0.0.1' || /^127(?:\.\d{1,3}){3}$/.test(host)) return true
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true
  if (host === '0.0.0.0' || host === '::') return true
  const mapped = ipv4MappedHost(host)
  return mapped !== null && isLoopbackHost(mapped)
}

function ipv4MappedHost(host) {
  if (!host.startsWith('::ffff:')) return null
  const mapped = host.slice('::ffff:'.length)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(mapped)) return mapped
  const parts = mapped.split(':')
  if (parts.length !== 2 || !parts.every((part) => /^[0-9a-f]{1,4}$/.test(part))) return null
  const high = Number.parseInt(parts[0], 16)
  const low = Number.parseInt(parts[1], 16)
  return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`
}

export function parseServerLine(line) {
  const match = String(line ?? '').trim().match(SERVER_LINE)
  if (!match) return null
  return { port: Number(match[2]), url: match[1] }
}

export function createReadyLineReader({ onLine } = {}) {
  let buffer = ''
  let announced = null
  const kept = []
  const keep = (line) => {
    if (line.trim() === '') return
    kept.push(line.length > 500 ? `${line.slice(0, 500)}...` : line)
    if (kept.length > TAIL_LIMIT) kept.splice(0, kept.length - TAIL_LIMIT)
  }
  return {
    push(chunk) {
      buffer += String(chunk)
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const server = parseServerLine(line)
        if (server) announced = server
        const ready = parseReadyLine(line)
        if (ready && announced && ready.port === announced.port && ready.url === announced.url) {
          return ready
        }
        keep(line)
        onLine?.(line)
      }
      return null
    },
    tail() {
      return [...kept]
    },
  }
}
