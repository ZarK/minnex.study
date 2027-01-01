// The backend that runs the capabilities inside the Study server: it calls the server's own local API with the
// session of this launch, the same routes that Study's pages use.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SurfaceError } from '@tjalve/minnex-surfaces'

import { studyError } from './helpers.mjs'

const IDEMPOTENCY_FORMAT = 'minnex.study.idempotency/1'
const ACCEPTED_IDEMPOTENCY_FORMATS = new Set([IDEMPOTENCY_FORMAT, 'memex.study.idempotency/1'])
const IDEMPOTENCY_LIMIT = 200

async function readBounded(response, maximumBytes) {
  let size = 0
  const chunks = []
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > maximumBytes) throw new SurfaceError('too_large', 'The answer is too large. Use a smaller page, passage or graph depth.')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    return text ? JSON.parse(text) : null
  } catch {
    throw new SurfaceError('internal', `Study answered with HTTP ${response.status} and a body that is not JSON.`)
  }
}

/**
 * base(): the URL of this server. cookie(): the session cookie of this launch. installAllowed(): whether this
 * server may start downloads (not a server started only for one CLI call). idempotencyFile: where the first
 * results of writes with an idempotencyKey are kept, in the state folder.
 */
export function createStudyBackend({ base, cookie, installAllowed = () => true, idempotencyFile, logFile = () => null }) {
  const origin = () => new URL(base()).origin
  async function request(method, path, { query, body, maximumBytes = 16 * 1024 * 1024 } = {}) {
    const url = new URL(path, base())
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value))
    const text = body === undefined ? undefined : JSON.stringify(body)
    const response = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
      headers: {
        cookie: cookie(),
        ...(method === 'GET'
          ? {}
          : { origin: origin(), ...(text !== undefined ? { 'content-type': 'application/json' } : {}) }),
      },
      body: text,
    })
    const value = await readBounded(response, maximumBytes)
    if (!response.ok) throw studyError(response.status, value)
    return value
  }

  let chain = Promise.resolve()
  async function readIdempotency() {
    try {
      const value = JSON.parse(await readFile(idempotencyFile, 'utf8'))
      return ACCEPTED_IDEMPOTENCY_FORMATS.has(value?.format) && Array.isArray(value.entries) ? value.entries : []
    } catch {
      return []
    }
  }
  async function writeIdempotency(entries) {
    await mkdir(dirname(idempotencyFile), { recursive: true })
    const partial = `${idempotencyFile}.${process.pid}-${randomBytes(4).toString('hex')}.partial`
    await writeFile(partial, JSON.stringify({ format: IDEMPOTENCY_FORMAT, entries }), 'utf8')
    await rename(partial, idempotencyFile)
  }

  return {
    get: (path, query, maximumBytes) => request('GET', path, { query, maximumBytes }),
    post: (path, body) => request('POST', path, { body }),
    put: (path, body) => request('PUT', path, { body }),
    patch: (path, body) => request('PATCH', path, { body }),
    del: (path) => request('DELETE', path),
    viewUrl(view, key, value) {
      const url = new URL(origin())
      url.hash = key ? `/${view}?${new URLSearchParams({ [key]: value })}` : `/${view}/${encodeURIComponent(value)}`
      return url.href
    },
    installAllowed,
    logFile,
    // A repeat of the same capability with the same key returns the first result and changes nothing. Writes run
    // one at a time.
    idempotent(capability, key, run) {
      if (!key) return run()
      const task = chain.then(async () => {
        const entries = await readIdempotency()
        const earlier = entries.find((entry) => entry.capability === capability && entry.key === key)
        if (earlier) return earlier.result
        const result = await run()
        await writeIdempotency([...entries, { capability, key, at: new Date().toISOString(), result }].slice(-IDEMPOTENCY_LIMIT))
        return result
      })
      chain = task.catch(() => undefined)
      return task
    },
  }
}
