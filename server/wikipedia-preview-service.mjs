const USER_AGENT = 'Minnex.Study/0.8 (https://minnex.app/study)'
const DEFAULT_TIMEOUT_MS = 8_000
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60_000
const DEFAULT_CACHE_ENTRIES = 256
const MAX_RESPONSE_BYTES = 128_000
const MAX_TITLE_CHARACTERS = 400
const MAX_SUMMARY_REDIRECTS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export class WikipediaPreviewService {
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
    const article = parseWikipediaArticleUrl(sourceUrl)
    const cached = this.#cache.get(article.articleUrl)
    if (cached && cached.expiresAt > Date.now()) return cached.preview
    if (cached) this.#cache.delete(article.articleUrl)

    const existing = this.#inflight.get(article.articleUrl)
    if (existing) return existing

    const request = this.#loadPreview(article).finally(() => {
      if (this.#inflight.get(article.articleUrl) === request) {
        this.#inflight.delete(article.articleUrl)
      }
    })
    this.#inflight.set(article.articleUrl, request)
    return request
  }

  async #loadPreview(article) {
    const primary = await this.#fetchActionApi(article)
    let preview = primary.preview

    if (!preview) {
      try {
        preview = await this.#fetchRestSummary(article)
      } catch (fallbackError) {
        if (
          primary.fallbackReason === 'empty'
          && primary.error
          && (fallbackError?.requestProblem?.code === 'wikipedia-not-found'
            || fallbackError?.requestProblem?.code === 'wikipedia-preview-empty')
        ) {
          throw primary.error
        }
        throw fallbackError
      }
    }

    this.#cache.set(article.articleUrl, { expiresAt: Date.now() + this.#cacheTtlMs, preview })
    while (this.#cache.size > this.#cacheEntries) {
      const oldestKey = this.#cache.keys().next().value
      if (typeof oldestKey !== 'string') break
      this.#cache.delete(oldestKey)
    }
    return preview
  }

  async #fetchActionApi(article) {
    const endpoint = new URL(`https://${article.hostname}/w/api.php`)
    endpoint.search = new URLSearchParams({
      action: 'query',
      exchars: '1200',
      exintro: '1',
      explaintext: '1',
      format: 'json',
      formatversion: '2',
      inprop: 'url',
      prop: 'extracts|info',
      redirects: '1',
      titles: article.title,
    }).toString()

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs)
    timer.unref?.()

    let payload
    try {
      const response = await this.#fetch(endpoint, {
        headers: {
          accept: 'application/json',
          'user-agent': USER_AGENT,
        },
        redirect: 'error',
        signal: controller.signal,
      })
      if (response.status === 429) {
        return {
          fallbackReason: 'http-status',
          error: previewError(503, 'wikipedia-busy', 'Wikipedia is busy right now. Try again in a moment.'),
        }
      }
      if (response.status === 403 || response.status >= 500) {
        return {
          fallbackReason: 'http-status',
          error: previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.'),
        }
      }
      if (!response.ok) {
        throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
        throw previewError(502, 'invalid-wikipedia-response', 'Wikipedia returned an unreadable preview.')
      }

      const text = await readBoundedText(response, MAX_RESPONSE_BYTES)
      try {
        payload = JSON.parse(text)
      } catch {
        throw previewError(502, 'invalid-wikipedia-response', 'Wikipedia returned an unreadable preview.')
      }
    } catch (error) {
      if (error?.requestProblem) throw error
      if (error?.name === 'AbortError') {
        throw previewError(504, 'wikipedia-timeout', 'Wikipedia took too long to answer. Try again in a moment.')
      }
      throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not be reached right now.')
    } finally {
      clearTimeout(timer)
    }

    const page = Array.isArray(payload?.query?.pages) ? payload.query.pages[0] : null
    if (!page || page.missing === true) {
      throw previewError(404, 'wikipedia-not-found', 'Wikipedia does not have this article anymore.')
    }
    const title = typeof page.title === 'string' ? cleanTitle(page.title) : ''
    const extract = typeof page.extract === 'string' ? cleanExtract(page.extract) : ''
    if (!title || !extract) {
      return {
        fallbackReason: 'empty',
        error: previewError(404, 'wikipedia-preview-empty', 'Wikipedia does not have a readable introduction for this article.'),
      }
    }

    const canonicalUrl = safeCanonicalUrl(page.fullurl, article.hostname) ?? article.articleUrl
    return {
      preview: { extract, language: article.language, title, url: canonicalUrl },
    }
  }

  async #fetchRestSummary(article) {
    let currentUrl = new URL(
      `https://${article.hostname}/api/rest_v1/page/summary/${encodeURIComponent(article.title.replaceAll(' ', '_'))}`,
    )

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs)
    timer.unref?.()

    let payload
    try {
      let response
      for (let redirects = 0; redirects <= MAX_SUMMARY_REDIRECTS; redirects += 1) {
        response = await this.#fetch(currentUrl, {
          headers: {
            accept: 'application/json',
            'user-agent': USER_AGENT,
          },
          redirect: 'manual',
          signal: controller.signal,
        })
        if (!REDIRECT_STATUSES.has(response.status)) break
        await response.body?.cancel().catch(() => {})
        if (redirects === MAX_SUMMARY_REDIRECTS) {
          throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
        }
        const location = response.headers.get('location')
        if (!location) {
          throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
        }
        let nextUrl
        try {
          nextUrl = new URL(location, currentUrl)
        } catch {
          throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
        }
        if (
          nextUrl.protocol !== 'https:'
          || nextUrl.username
          || nextUrl.password
          || nextUrl.port
          || nextUrl.hostname.toLowerCase() !== article.hostname
          || !nextUrl.pathname.startsWith('/api/rest_v1/page/summary/')
        ) {
          throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
        }
        currentUrl = nextUrl
      }

      if (response.status === 429) {
        throw previewError(503, 'wikipedia-busy', 'Wikipedia is busy right now. Try again in a moment.')
      }
      if (response.status === 404) {
        throw previewError(404, 'wikipedia-not-found', 'Wikipedia does not have this article anymore.')
      }
      if (!response.ok) {
        throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not provide this preview right now.')
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
        throw previewError(502, 'invalid-wikipedia-response', 'Wikipedia returned an unreadable preview.')
      }

      const text = await readBoundedText(response, MAX_RESPONSE_BYTES)
      try {
        payload = JSON.parse(text)
      } catch {
        throw previewError(502, 'invalid-wikipedia-response', 'Wikipedia returned an unreadable preview.')
      }
    } catch (error) {
      if (error?.requestProblem) throw error
      if (error?.name === 'AbortError') {
        throw previewError(504, 'wikipedia-timeout', 'Wikipedia took too long to answer. Try again in a moment.')
      }
      throw previewError(502, 'wikipedia-unavailable', 'Wikipedia could not be reached right now.')
    } finally {
      clearTimeout(timer)
    }

    if (payload?.type === 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found') {
      throw previewError(404, 'wikipedia-not-found', 'Wikipedia does not have this article anymore.')
    }
    const title = typeof payload?.title === 'string' ? cleanTitle(payload.title) : ''
    const extract = typeof payload?.extract === 'string' ? cleanExtract(payload.extract) : ''
    if (!title || !extract) {
      throw previewError(404, 'wikipedia-preview-empty', 'Wikipedia does not have a readable introduction for this article.')
    }

    const canonicalUrl = safeCanonicalUrl(payload?.content_urls?.desktop?.page, article.hostname) ?? article.articleUrl
    return { extract, language: article.language, title, url: canonicalUrl }
  }
}

export function parseWikipediaArticleUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw previewError(400, 'invalid-wikipedia-url', 'This is not a valid Wikipedia article link.')
  }
  const hostMatch = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.m)?\.wikipedia\.org$/i.exec(url.hostname)
  const language = hostMatch ? hostMatch[1].toLowerCase() : ''
  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.port
    || !hostMatch
    || language === 'm'
    || !url.pathname.startsWith('/wiki/')
  ) {
    throw previewError(400, 'invalid-wikipedia-url', 'This is not a valid Wikipedia article link.')
  }

  let title
  try {
    title = decodeURIComponent(url.pathname.slice('/wiki/'.length)).replaceAll('_', ' ').trim()
  } catch {
    throw previewError(400, 'invalid-wikipedia-url', 'This Wikipedia article link is malformed.')
  }
  if (!title || title.length > MAX_TITLE_CHARACTERS || /[\u0000-\u001f\u007f]/.test(title)) {
    throw previewError(400, 'invalid-wikipedia-url', 'This Wikipedia article link is malformed.')
  }

  const hostname = `${language}.wikipedia.org`
  return {
    articleUrl: `https://${hostname}${url.pathname}`,
    hostname,
    language,
    title,
  }
}

async function readBoundedText(response, maximumBytes) {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw previewError(502, 'wikipedia-response-too-large', 'Wikipedia returned more preview text than Minnex can safely open.')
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
        throw previewError(502, 'wikipedia-response-too-large', 'Wikipedia returned more preview text than Minnex can safely open.')
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks).toString('utf8')
}

function cleanTitle(value) {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARACTERS)
}

function cleanExtract(value) {
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 4_000)
}

function safeCanonicalUrl(value, expectedHostname) {
  if (typeof value !== 'string') return null
  try {
    const parsed = parseWikipediaArticleUrl(value)
    return parsed.hostname === expectedHostname ? parsed.articleUrl : null
  } catch {
    return null
  }
}

function previewError(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}
