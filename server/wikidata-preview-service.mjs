const USER_AGENT = 'Minnex.Study/0.8 (https://minnex.app/study)'
const DEFAULT_TIMEOUT_MS = 8_000
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60_000
const DEFAULT_CACHE_ENTRIES = 256
const MAX_RESPONSE_BYTES = 128_000

export class WikidataPreviewService {
  #cache = new Map()
  #cacheEntries
  #cacheTtlMs
  #fetch
  #inflight = new Map()
  #timeoutMs

  constructor({
    cacheEntries = DEFAULT_CACHE_ENTRIES,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}) {
    this.#cacheEntries = cacheEntries
    this.#cacheTtlMs = cacheTtlMs
    this.#fetch = fetchImpl
    this.#timeoutMs = timeoutMs
  }

  async preview(sourceUrl) {
    const item = parseWikidataItemUrl(sourceUrl)
    const cached = this.#cache.get(item.itemUrl)
    if (cached && cached.expiresAt > Date.now()) return cached.preview
    if (cached) this.#cache.delete(item.itemUrl)

    const existing = this.#inflight.get(item.itemUrl)
    if (existing) return existing

    const request = this.#loadPreview(item).finally(() => {
      if (this.#inflight.get(item.itemUrl) === request) {
        this.#inflight.delete(item.itemUrl)
      }
    })
    this.#inflight.set(item.itemUrl, request)
    return request
  }

  async #loadPreview(item) {
    const endpoint = new URL('https://www.wikidata.org/w/api.php')
    endpoint.search = new URLSearchParams({
      action: 'wbgetentities',
      format: 'json',
      ids: item.qid,
      languages: 'en',
      props: 'labels|descriptions|sitelinks',
    }).toString()

    const payload = await fetchJson(this.#fetch, endpoint, this.#timeoutMs, {
      busy: 'Wikidata is busy right now. Try again in a moment.',
      unavailable: 'Wikidata could not provide this preview right now.',
      invalid: 'Wikidata returned an unreadable preview.',
      timeout: 'Wikidata took too long to answer. Try again in a moment.',
      tooLarge: 'Wikidata returned more preview text than Minnex can safely open.',
      prefix: 'wikidata',
    })

    const entity = payload?.entities?.[item.qid]
    if (!entity || entity.missing) {
      throw previewError(404, 'wikidata-not-found', 'Wikidata does not have this item anymore.')
    }
    const title = cleanText(entity.labels?.en?.value ?? entity.id, 400)
    const extract = cleanText(entity.descriptions?.en?.value ?? '', 4_000)
    if (!title || !extract) {
      throw previewError(404, 'wikidata-preview-empty', 'Wikidata does not have a readable description for this item.')
    }

    const preview = { extract, language: 'en', title, url: item.itemUrl }
    this.#cache.set(item.itemUrl, { expiresAt: Date.now() + this.#cacheTtlMs, preview })
    while (this.#cache.size > this.#cacheEntries) {
      const oldestKey = this.#cache.keys().next().value
      if (typeof oldestKey !== 'string') break
      this.#cache.delete(oldestKey)
    }
    return preview
  }
}

export function parseWikidataItemUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw previewError(400, 'invalid-wikidata-url', 'This is not a valid Wikidata item link.')
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || url.username || url.password || url.port || (host !== 'www.wikidata.org' && host !== 'wikidata.org')) {
    throw previewError(400, 'invalid-wikidata-url', 'This is not a valid Wikidata item link.')
  }
  const match = /^\/wiki\/(Q\d+)$/i.exec(url.pathname)
  if (!match) throw previewError(400, 'invalid-wikidata-url', 'This is not a valid Wikidata item link.')
  const qid = match[1].toUpperCase()
  return { itemUrl: `https://www.wikidata.org/wiki/${qid}`, qid }
}

export async function fetchJson(fetchImpl, endpoint, timeoutMs, messages) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetchImpl(endpoint, {
      headers: {
        accept: 'application/json',
        'user-agent': USER_AGENT,
      },
      redirect: 'error',
      signal: controller.signal,
    })
    if (response.status === 429) throw previewError(503, `${messages.prefix}-busy`, messages.busy)
    if (!response.ok) throw previewError(502, `${messages.prefix}-unavailable`, messages.unavailable)
    const contentType = response.headers.get('content-type') ?? ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      throw previewError(502, `invalid-${messages.prefix}-response`, messages.invalid)
    }
    const text = await readBoundedText(response, MAX_RESPONSE_BYTES, messages)
    try {
      return JSON.parse(text)
    } catch {
      throw previewError(502, `invalid-${messages.prefix}-response`, messages.invalid)
    }
  } catch (error) {
    if (error?.requestProblem) throw error
    if (error?.name === 'AbortError') throw previewError(504, `${messages.prefix}-timeout`, messages.timeout)
    throw previewError(502, `${messages.prefix}-unavailable`, messages.unavailable)
  } finally {
    clearTimeout(timer)
  }
}

async function readBoundedText(response, maximumBytes, messages) {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw previewError(502, `${messages.prefix}-response-too-large`, messages.tooLarge)
  }
  if (!response.body) return ''
  const chunks = []
  let bytes = 0
  const reader = response.body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maximumBytes) {
        await reader.cancel()
        throw previewError(502, `${messages.prefix}-response-too-large`, messages.tooLarge)
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks).toString('utf8')
}

function cleanText(value, max) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function previewError(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}
