// Structured, timestamped diagnostic log written to <studyHome>/logs/study.log.
// Best-effort: logging failures never interrupt study operations or pack installs.

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024

function sanitizeValue(value) {
  if (value === undefined) return undefined
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return value.replace(/[\r\n]+/gu, ' ').slice(0, 2_000)
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message.replace(/[\r\n]+/gu, ' ').slice(0, 1_000),
      ...(value.code ? { code: String(value.code) } : {}),
    }
  }
  if (Array.isArray(value)) return value.slice(0, 25).map(sanitizeValue)
  if (typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      if (/pass|secret|token|authorization|cookie/iu.test(key)) {
        out[key] = '[redacted]'
      } else {
        out[key] = sanitizeValue(entry)
      }
    }
    return out
  }
  return String(value)
}

export function redactProxyUrl(rawProxy) {
  if (typeof rawProxy !== 'string' || !rawProxy.trim()) return null
  const trimmed = rawProxy.trim()
  try {
    const parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//u.test(trimmed) ? trimmed : `http://${trimmed}`)
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`
  } catch {
    return '[invalid-proxy-url]'
  }
}

export function describeProxyEnv(env = process.env) {
  const entries = {}
  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    if (typeof env?.[key] === 'string' && env[key].trim()) {
      entries[key] = redactProxyUrl(env[key])
    }
  }
  const noProxy = env?.NO_PROXY ?? env?.no_proxy
  if (typeof noProxy === 'string' && noProxy.trim()) {
    entries.NO_PROXY = noProxy.trim().slice(0, 500)
  }
  return entries
}

export function createStudyLogger({ logFile, maxBytes = DEFAULT_MAX_BYTES, mirrorErrorsToStderr = false } = {}) {
  let directoryReady = false

  const ensureDir = () => {
    if (directoryReady || !logFile) return
    mkdirSync(dirname(logFile), { recursive: true })
    directoryReady = true
  }

  const rotateIfNeeded = () => {
    if (!logFile) return
    try {
      const size = statSync(logFile).size
      if (size > maxBytes) {
        renameSync(logFile, join(dirname(logFile), 'study.1.log'))
      }
    } catch {
      // Missing file or unrotatable target: continue appending.
    }
  }

  const write = (level, scope, event, fields = {}) => {
    const timestamp = new Date().toISOString()
    const payload = sanitizeValue(fields)
    const serialized = payload && typeof payload === 'object' && Object.keys(payload).length > 0
      ? ` ${JSON.stringify(payload)}`
      : ''
    const line = `${timestamp} [${level}] [${scope}] ${event}${serialized}\n`
    if (logFile) {
      try {
        ensureDir()
        rotateIfNeeded()
        appendFileSync(logFile, line, 'utf8')
      } catch {
        // Logging must never break normal server or pack operation.
      }
    }
    if (mirrorErrorsToStderr && (level === 'ERROR' || level === 'WARN')) {
      try {
        process.stderr.write(line)
      } catch {
        // Ignore closed stderr.
      }
    }
    return line
  }

  return {
    file: logFile ?? null,
    info(scope, event, fields) {
      return write('INFO', scope, event, fields)
    },
    warn(scope, event, fields) {
      return write('WARN', scope, event, fields)
    },
    error(scope, event, fields) {
      return write('ERROR', scope, event, fields)
    },
  }
}

export const NOOP_STUDY_LOGGER = Object.freeze({
  file: null,
  info() {},
  warn() {},
  error() {},
})
