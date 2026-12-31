import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { parseWikipediaArticleUrl, WikipediaPreviewService } from '../server/wikipedia-preview-service.mjs'

function wikipediaResponse(page, init = {}) {
  return new Response(JSON.stringify({ query: { pages: [page] } }), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', ...init.headers },
  })
}

function problemCode(error) {
  return error?.requestProblem?.code
}

describe('Wikipedia article link boundary', () => {
  test('accepts English, Scandinavian, and mobile article links and normalizes desktop hosts', () => {
    assert.deepEqual(parseWikipediaArticleUrl('https://en.wikipedia.org/wiki/Roman_Empire'), {
      articleUrl: 'https://en.wikipedia.org/wiki/Roman_Empire',
      hostname: 'en.wikipedia.org',
      language: 'en',
      title: 'Roman Empire',
    })
    assert.deepEqual(parseWikipediaArticleUrl('https://en.m.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)#Life'), {
      articleUrl: 'https://en.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)',
      hostname: 'en.wikipedia.org',
      language: 'en',
      title: 'Atossa (daughter of Artaxerxes II)',
    })
    assert.deepEqual(parseWikipediaArticleUrl('https://NO.M.WIKIPEDIA.ORG/wiki/H%C3%A5kon_den_gode?oldid=1'), {
      articleUrl: 'https://no.wikipedia.org/wiki/H%C3%A5kon_den_gode',
      hostname: 'no.wikipedia.org',
      language: 'no',
      title: 'Håkon den gode',
    })
    assert.equal(parseWikipediaArticleUrl('https://no.wikipedia.org/wiki/H%C3%A5kon_den_gode#Etterm%C3%A6le').title, 'Håkon den gode')
    assert.equal(parseWikipediaArticleUrl('https://nn.wikipedia.org/wiki/Noreg?oldid=1').language, 'nn')
  })

  test('rejects insecure, credentialed, non-article, and lookalike links', () => {
    const rejected = [
      'http://en.wikipedia.org/wiki/Roman_Empire',
      'http://en.m.wikipedia.org/wiki/Roman_Empire',
      'https://wikipedia.org/wiki/Roman_Empire',
      'https://m.wikipedia.org/wiki/Roman_Empire',
      'https://m.m.wikipedia.org/wiki/Roman_Empire',
      'https://en.m.m.wikipedia.org/wiki/Roman_Empire',
      'https://en.wikipedia.org.evil.example/wiki/Roman_Empire',
      'https://en.m.wikipedia.org.evil.example/wiki/Roman_Empire',
      'https://en.wikipedia.org@evil.example/wiki/Roman_Empire',
      'https://user:password@en.wikipedia.org/wiki/Roman_Empire',
      'https://user:password@en.m.wikipedia.org/wiki/Roman_Empire',
      'https://en.wikipedia.org/w/index.php?title=Roman_Empire',
      'https://en.m.wikipedia.org/w/index.php?title=Roman_Empire',
      'https://en.wikipedia.org/wiki/',
      'https://en.wikipedia.org/wiki/%ZZ',
    ]
    for (const value of rejected) {
      assert.throws(() => parseWikipediaArticleUrl(value), (error) => problemCode(error) === 'invalid-wikipedia-url', value)
    }
  })
})

describe('Wikipedia preview loading', () => {
  test('requests a bounded plain-text introduction and normalizes the result', async () => {
    let requestedUrl
    let requestedOptions
    const service = new WikipediaPreviewService({
      fetchImpl: async (url, options) => {
        requestedUrl = url
        requestedOptions = options
        return wikipediaResponse({
          title: 'Roman   Empire',
          extract: 'The Roman Empire was the post-Republican state.  \n\n\nIt ruled large parts of Europe.\r\n',
          fullurl: 'https://en.wikipedia.org/wiki/Roman_Empire',
        })
      },
    })

    const preview = await service.preview('https://en.wikipedia.org/wiki/Roman_Empire#History')
    assert.deepEqual(preview, {
      extract: 'The Roman Empire was the post-Republican state.\n\nIt ruled large parts of Europe.',
      language: 'en',
      title: 'Roman Empire',
      url: 'https://en.wikipedia.org/wiki/Roman_Empire',
    })
    assert.equal(requestedUrl.origin, 'https://en.wikipedia.org')
    assert.equal(requestedUrl.pathname, '/w/api.php')
    assert.equal(requestedUrl.searchParams.get('titles'), 'Roman Empire')
    assert.equal(requestedUrl.searchParams.get('prop'), 'extracts|info')
    assert.equal(requestedUrl.searchParams.get('exintro'), '1')
    assert.equal(requestedUrl.searchParams.get('explaintext'), '1')
    assert.equal(requestedUrl.searchParams.get('exchars'), '1200')
    assert.equal(requestedUrl.searchParams.get('formatversion'), '2')
    assert.equal(requestedOptions.redirect, 'error')
    assert.match(requestedOptions.headers['user-agent'], /^Minnex\.Study\//)
    assert.match(requestedOptions.headers['user-agent'], /https:\/\/minnex\.app\/study/)
  })

  test('falls back to REST v1 summary API on 429, 403, 5xx, and empty Action API extracts', async () => {
    const triggers = [
      { name: '429', primary: () => new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } }) },
      { name: '403', primary: () => new Response('{}', { status: 403, headers: { 'content-type': 'application/json' } }) },
      { name: '503', primary: () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }) },
      { name: 'empty-extract', primary: () => wikipediaResponse({ title: 'Atossa (daughter of Artaxerxes II)', extract: '' }) },
    ]

    for (const trigger of triggers) {
      const requests = []
      const service = new WikipediaPreviewService({
        fetchImpl: async (url, options) => {
          requests.push({ url, options })
          if (url.pathname === '/w/api.php') return trigger.primary()
          return new Response(JSON.stringify({
            title: 'Atossa (daughter of Artaxerxes II)',
            extract: 'Atossa was an Achaemenid princess and queen.',
            content_urls: {
              desktop: { page: 'https://en.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)' },
            },
          }), {
            headers: { 'content-type': 'application/json; charset=utf-8; profile="https://www.mediawiki.org/wiki/Specs/Summary/1.4.2"' },
          })
        },
      })

      const preview = await service.preview('https://en.m.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)')
      assert.deepEqual(preview, {
        extract: 'Atossa was an Achaemenid princess and queen.',
        language: 'en',
        title: 'Atossa (daughter of Artaxerxes II)',
        url: 'https://en.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)',
      }, trigger.name)
      assert.equal(requests.length, 2, trigger.name)
      assert.equal(requests[0].url.pathname, '/w/api.php')
      assert.equal(requests[1].url.href, 'https://en.wikipedia.org/api/rest_v1/page/summary/Atossa_(daughter_of_Artaxerxes_II)')
      assert.equal(requests[1].options.redirect, 'manual')
      assert.match(requests[1].options.headers['user-agent'], /^Minnex\.Study\/.*https:\/\/minnex\.app\/study/)
    }

    // Untrusted desktop URL in REST summary payload falls back to the normalized article URL.
    const untrustedUrlService = new WikipediaPreviewService({
      fetchImpl: async (url) => {
        if (url.pathname === '/w/api.php') return new Response('{}', { status: 429 })
        return new Response(JSON.stringify({
          title: 'Bahram I',
          extract: 'Bahram I was the fourth Sasanian King of Kings.',
          content_urls: { desktop: { page: 'https://evil.example/wiki/Bahram_I' } },
        }), { headers: { 'content-type': 'application/json' } })
      },
    })
    const untrustedPreview = await untrustedUrlService.preview('https://en.wikipedia.org/wiki/Bahram_I')
    assert.equal(untrustedPreview.url, 'https://en.wikipedia.org/wiki/Bahram_I')
  })

  test('follows up to 3 safe same-host REST summary redirects and rejects cross-host or unsafe redirects', async () => {
    const visited = []
    const redirectService = new WikipediaPreviewService({
      fetchImpl: async (url) => {
        visited.push(url.href)
        if (url.pathname === '/w/api.php') return new Response('{}', { status: 429 })
        if (url.pathname === '/api/rest_v1/page/summary/Bahram_1') {
          return new Response(null, { status: 301, headers: { location: '/api/rest_v1/page/summary/Bahram_I_alias' } })
        }
        if (url.pathname === '/api/rest_v1/page/summary/Bahram_I_alias') {
          return new Response(null, { status: 302, headers: { location: 'https://en.wikipedia.org/api/rest_v1/page/summary/Bahram_I_step2' } })
        }
        if (url.pathname === '/api/rest_v1/page/summary/Bahram_I_step2') {
          return new Response(null, { status: 308, headers: { location: './Bahram_I' } })
        }
        return new Response(JSON.stringify({
          title: 'Bahram I',
          extract: 'Bahram I ruled the Sasanian Empire from 271 to 274.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Bahram_I' } },
        }), { headers: { 'content-type': 'application/json' } })
      },
    })

    const preview = await redirectService.preview('https://en.wikipedia.org/wiki/Bahram_1')
    assert.equal(preview.title, 'Bahram I')
    assert.equal(preview.url, 'https://en.wikipedia.org/wiki/Bahram_I')
    assert.deepEqual(visited, [
      'https://en.wikipedia.org/w/api.php?action=query&exchars=1200&exintro=1&explaintext=1&format=json&formatversion=2&inprop=url&prop=extracts%7Cinfo&redirects=1&titles=Bahram+1',
      'https://en.wikipedia.org/api/rest_v1/page/summary/Bahram_1',
      'https://en.wikipedia.org/api/rest_v1/page/summary/Bahram_I_alias',
      'https://en.wikipedia.org/api/rest_v1/page/summary/Bahram_I_step2',
      'https://en.wikipedia.org/api/rest_v1/page/summary/Bahram_I',
    ])

    // More than 3 redirects is rejected.
    let hopCount = 0
    const tooManyRedirects = new WikipediaPreviewService({
      fetchImpl: async (url) => {
        if (url.pathname === '/w/api.php') return new Response('{}', { status: 503 })
        hopCount += 1
        return new Response(null, {
          status: 302,
          headers: { location: `/api/rest_v1/page/summary/Hop_${hopCount}` },
        })
      },
    })
    await assert.rejects(
      () => tooManyRedirects.preview('https://en.wikipedia.org/wiki/Hop_0'),
      (error) => problemCode(error) === 'wikipedia-unavailable',
    )
    assert.equal(hopCount, 4)

    // Cross-host, downgrade, credentialed, and non-summary redirects are rejected without fetching them.
    const unsafeLocations = [
      'https://evil.example/api/rest_v1/page/summary/Bahram_I',
      '//evil.example/api/rest_v1/page/summary/Bahram_I',
      'https://fr.wikipedia.org/api/rest_v1/page/summary/Bahram_I',
      'http://en.wikipedia.org/api/rest_v1/page/summary/Bahram_I',
      'https://en.wikipedia.org:8443/api/rest_v1/page/summary/Bahram_I',
      'https://user:pass@en.wikipedia.org/api/rest_v1/page/summary/Bahram_I',
      'https://en.wikipedia.org/wiki/Bahram_I',
      '/api/rest_v1/page/summary/../../other',
    ]
    for (const location of unsafeLocations) {
      const requested = []
      const service = new WikipediaPreviewService({
        fetchImpl: async (url) => {
          requested.push(url.href)
          if (url.pathname === '/w/api.php') return new Response('{}', { status: 429 })
          return new Response(null, { status: 302, headers: { location } })
        },
      })
      await assert.rejects(
        () => service.preview('https://en.wikipedia.org/wiki/Bahram_I'),
        (error) => problemCode(error) === 'wikipedia-unavailable',
        location,
      )
      assert.equal(requested.length, 2, `must never follow unsafe redirect ${location}`)
    }
  })

  test('deduplicates concurrent in-flight requests for the same canonical article and clears on failure', async () => {
    let calls = 0
    let resolveFetch
    const service = new WikipediaPreviewService({
      fetchImpl: () => {
        calls += 1
        return new Promise((resolve) => {
          resolveFetch = resolve
        })
      },
    })

    const first = service.preview('https://en.wikipedia.org/wiki/Bahram_I#Reign')
    const second = service.preview('https://en.m.wikipedia.org/wiki/Bahram_I')
    assert.equal(calls, 1)

    resolveFetch(wikipediaResponse({
      title: 'Bahram I',
      extract: 'Bahram I was a Sasanian king.',
      fullurl: 'https://en.wikipedia.org/wiki/Bahram_I',
    }))

    const [a, b] = await Promise.all([first, second])
    assert.deepEqual(a, b)
    assert.equal(calls, 1)

    // After a failed in-flight request, subsequent retry starts a fresh fetch.
    let retryCalls = 0
    const retryService = new WikipediaPreviewService({
      fetchImpl: async () => {
        retryCalls += 1
        if (retryCalls === 1) throw new TypeError('temporary drop')
        return wikipediaResponse({
          title: 'Bahram I',
          extract: 'Recovered preview.',
          fullurl: 'https://en.wikipedia.org/wiki/Bahram_I',
        })
      },
    })
    await assert.rejects(
      () => Promise.all([
        retryService.preview('https://en.wikipedia.org/wiki/Bahram_I'),
        retryService.preview('https://en.m.wikipedia.org/wiki/Bahram_I'),
      ]),
      (error) => problemCode(error) === 'wikipedia-unavailable',
    )
    assert.equal(retryCalls, 1)
    const recovered = await retryService.preview('https://en.wikipedia.org/wiki/Bahram_I')
    assert.equal(recovered.extract, 'Recovered preview.')
    assert.equal(retryCalls, 2)
  })

  test('keeps previews in a small cache instead of repeatedly calling Wikipedia', async () => {
    let calls = 0
    const service = new WikipediaPreviewService({
      fetchImpl: async () => {
        calls += 1
        return wikipediaResponse({ title: 'Noreg', extract: 'Noreg er eit land.', fullurl: 'https://nn.wikipedia.org/wiki/Noreg' })
      },
    })
    const first = await service.preview('https://nn.wikipedia.org/wiki/Noreg')
    const second = await service.preview('https://nn.wikipedia.org/wiki/Noreg')
    assert.deepEqual(second, first)
    assert.equal(calls, 1)
  })

  test('does not trust a canonical URL returned for another host', async () => {
    const service = new WikipediaPreviewService({
      fetchImpl: async () => wikipediaResponse({
        title: 'Håkon den gode',
        extract: 'Håkon var konge i Noreg.',
        fullurl: 'https://evil.example/wiki/H%C3%A5kon_den_gode',
      }),
    })
    const preview = await service.preview('https://no.wikipedia.org/wiki/H%C3%A5kon_den_gode')
    assert.equal(preview.url, 'https://no.wikipedia.org/wiki/H%C3%A5kon_den_gode')
  })

  test('reports missing, malformed, busy, and oversized responses with stable problem codes', async () => {
    const cases = [
      {
        code: 'wikipedia-not-found',
        response: wikipediaResponse({ title: 'Missing', missing: true }),
      },
      {
        code: 'invalid-wikipedia-response',
        response: new Response('<html>no</html>', { headers: { 'content-type': 'text/html' } }),
      },
      {
        code: 'wikipedia-busy',
        response: new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } }),
      },
      {
        code: 'wikipedia-response-too-large',
        response: new Response('{}', { headers: { 'content-length': '128001', 'content-type': 'application/json' } }),
      },
    ]
    for (const entry of cases) {
      const service = new WikipediaPreviewService({ fetchImpl: async () => entry.response })
      await assert.rejects(
        () => service.preview('https://en.wikipedia.org/wiki/Roman_Empire'),
        (error) => problemCode(error) === entry.code,
        entry.code,
      )
    }
  })

  test('turns network failure and timeout into friendly server problems', async () => {
    const unavailable = new WikipediaPreviewService({ fetchImpl: async () => { throw new TypeError('offline') } })
    await assert.rejects(
      () => unavailable.preview('https://en.wikipedia.org/wiki/Roman_Empire'),
      (error) => problemCode(error) === 'wikipedia-unavailable',
    )

    const timeout = new WikipediaPreviewService({
      timeoutMs: 5,
      fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      }),
    })
    await assert.rejects(
      () => timeout.preview('https://en.wikipedia.org/wiki/Roman_Empire'),
      (error) => problemCode(error) === 'wikipedia-timeout',
    )
  })
})
