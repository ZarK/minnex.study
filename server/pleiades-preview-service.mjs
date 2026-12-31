import { cutOnSentenceBoundary } from './preview-text.mjs'
import { fetchJson, previewError } from './wikidata-preview-service.mjs'

const DEFAULT_TIMEOUT_MS = 6_000
const DEFAULT_CACHE_TTL_MS = 15 * 60_000
const DEFAULT_CACHE_ENTRIES = 32

export class PleiadesPreviewService {
  #atlasService
  #cache = new Map()
  #cacheEntries
  #cacheTtlMs
  #fetch
  #timeoutMs

  constructor({
    atlasService = null,
    cacheEntries = DEFAULT_CACHE_ENTRIES,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}) {
    this.#atlasService = atlasService
    this.#cacheEntries = cacheEntries
    this.#cacheTtlMs = cacheTtlMs
    this.#fetch = fetchImpl
    this.#timeoutMs = timeoutMs
  }

  async preview(sourceUrl) {
    const place = parsePleiadesPlaceUrl(sourceUrl)
    const local = await this.#atlasService?.gazetteerPlaceDetail(place.id)
    if (local) {
      return {
        extract: local.description,
        language: 'en',
        title: local.name,
        url: local.links?.pleiades ?? place.placeUrl,
      }
    }

    const cached = this.#cache.get(place.placeUrl)
    if (cached && cached.expiresAt > Date.now()) return cached.preview
    if (cached) this.#cache.delete(place.placeUrl)

    const endpoint = new URL(`https://pleiades.stoa.org/places/${place.id}/json`)
    const payload = await fetchJson(this.#fetch, endpoint, this.#timeoutMs, {
      busy: 'Pleiades is busy right now. Try again in a moment.',
      unavailable: 'Pleiades could not provide this preview right now.',
      invalid: 'Pleiades returned an unreadable preview.',
      timeout: 'Pleiades took too long to answer. Try again in a moment.',
      tooLarge: 'Pleiades returned more preview text than Minnex can safely open.',
      prefix: 'pleiades',
    })

    const title = cleanText(payload?.title ?? payload?.id ?? '', 400)
    // The cap cuts on a sentence boundary (issue #52): a capped extract must never end
    // mid-sentence the way the raw slice once ended one at "was built ca.".
    const extract = cutOnSentenceBoundary(cleanText(payload?.description ?? payload?.details ?? '', Infinity), 4_000)
    if (!title || !extract) {
      throw previewError(404, 'pleiades-preview-empty', 'Pleiades does not have a readable description for this place.')
    }
    const preview = {
      extract,
      language: 'en',
      title,
      url: typeof payload?.uri === 'string' ? payload.uri : place.placeUrl,
    }
    this.#cache.set(place.placeUrl, { expiresAt: Date.now() + this.#cacheTtlMs, preview })
    while (this.#cache.size > this.#cacheEntries) {
      const oldestKey = this.#cache.keys().next().value
      if (typeof oldestKey !== 'string') break
      this.#cache.delete(oldestKey)
    }
    return preview
  }
}

export function parsePleiadesPlaceUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw previewError(400, 'invalid-pleiades-url', 'This is not a valid Pleiades place link.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.toLowerCase() !== 'pleiades.stoa.org') {
    throw previewError(400, 'invalid-pleiades-url', 'This is not a valid Pleiades place link.')
  }
  const match = /^\/places\/(\d+)(?:\/|$)/.exec(url.pathname)
  if (!match) throw previewError(400, 'invalid-pleiades-url', 'This is not a valid Pleiades place link.')
  return { id: match[1], placeUrl: `https://pleiades.stoa.org/places/${match[1]}` }
}

function cleanText(value, max) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}
