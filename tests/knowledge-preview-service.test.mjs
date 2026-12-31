import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { KnowledgePreviewService, classifyKnowledgeUrl } from '../server/knowledge-preview-service.mjs'
import { parsePleiadesPlaceUrl } from '../server/pleiades-preview-service.mjs'
import { parseWikidataItemUrl } from '../server/wikidata-preview-service.mjs'

describe('knowledge preview URL classification', () => {
  test('accepts Wikipedia, mobile Wikipedia, Wikidata, Pleiades, and Seshat links', () => {
    assert.equal(classifyKnowledgeUrl('https://en.wikipedia.org/wiki/Hittites'), 'wikipedia')
    assert.equal(classifyKnowledgeUrl('https://en.m.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)'), 'wikipedia')
    assert.equal(classifyKnowledgeUrl('https://m.wikipedia.org/wiki/Hittites'), null)
    assert.equal(classifyKnowledgeUrl('https://www.wikidata.org/wiki/Q2796'), 'wikidata')
    assert.equal(classifyKnowledgeUrl('https://pleiades.stoa.org/places/845836'), 'pleiades')
    assert.equal(classifyKnowledgeUrl('https://seshat-db.com/core/polity/tr_hittite_emp'), 'seshat')
  })

  test('parses Wikidata and Pleiades identifiers', () => {
    assert.deepEqual(parseWikidataItemUrl('https://www.wikidata.org/wiki/Q181007'), {
      itemUrl: 'https://www.wikidata.org/wiki/Q181007',
      qid: 'Q181007',
    })
    assert.deepEqual(parsePleiadesPlaceUrl('https://pleiades.stoa.org/places/845836/'), {
      id: '845836',
      placeUrl: 'https://pleiades.stoa.org/places/845836',
    })
  })
})

test('Wikidata preview reads the English description from wbgetentities with compliant User-Agent and in-flight deduplication', async () => {
  let calls = 0
  let release
  const service = new KnowledgePreviewService({
    fetchImpl: async (url, options) => {
      calls += 1
      assert.equal(url.origin, 'https://www.wikidata.org')
      assert.equal(url.searchParams.get('ids'), 'Q2796')
      assert.match(options.headers['user-agent'], /^Minnex\.Study\/.*https:\/\/minnex\.app\/study/)
      await new Promise((resolve) => {
        release = resolve
      })
      return new Response(JSON.stringify({
        entities: {
          Q2796: {
            id: 'Q2796',
            labels: { en: { value: 'Hittites' } },
            descriptions: { en: { value: 'ancient Anatolian people' } },
          },
        },
      }), { headers: { 'content-type': 'application/json' } })
    },
  })
  const first = service.preview('https://www.wikidata.org/wiki/Q2796')
  const second = service.preview('https://wikidata.org/wiki/q2796')
  assert.equal(calls, 1)
  release()
  const [preview, deduped] = await Promise.all([first, second])
  assert.equal(calls, 1)
  assert.deepEqual(deduped, preview)
  assert.deepEqual(preview, {
    provider: 'wikidata',
    providerLabel: 'Wikidata',
    extract: 'ancient Anatolian people',
    language: 'en',
    title: 'Hittites',
    url: 'https://www.wikidata.org/wiki/Q2796',
  })
})

test('Seshat preview returns the description and coded facts from a polity page', async () => {
  const service = new KnowledgePreviewService({
    fetchImpl: async (url) => {
      assert.equal(String(url), 'https://seshat-db.com/core/polity/it_roman_principate')
      return new Response(`
        <h1>Roman Empire - Principate</h1>
        <h2>General Description</h2>
        <p>The Roman Principate is the first imperial period.</p>
        <a id="general_var">General Variables</a>
        <table>
          <tr><td>Capital</td><td>Rome Expert</td><td>31 BCE 284 CE</td></tr>
          <tr><td>Language</td><td>Latin Expert</td><td>31 BCE 284 CE</td></tr>
        </table>
      `, { headers: { 'content-type': 'text/html' }, url: 'https://seshat-db.com/core/polity/it_roman_principate' })
    },
  })
  const preview = await service.preview('https://seshat-db.com/core/polity/it_roman_principate')
  assert.equal(preview.provider, 'seshat')
  assert.equal(preview.title, 'Roman Empire - Principate')
  assert.match(preview.extract, /first imperial period/)
  assert.ok(preview.facts.some((fact) => fact.label === 'Capital' && fact.value.includes('Rome')))
})

test('Pleiades preview prefers the installed gazetteer when it is available', async () => {
  const service = new KnowledgePreviewService({
    atlasService: {
      async gazetteerPlaceDetail(id) {
        assert.equal(id, '530905')
        return {
          name: 'Ithaca',
          description: 'Homeric island.',
          links: { pleiades: 'https://pleiades.stoa.org/places/530905' },
        }
      },
    },
    fetchImpl: async () => {
      throw new Error('live Pleiades must not be called when the gazetteer is installed')
    },
  })
  const preview = await service.preview('https://pleiades.stoa.org/places/530905')
  assert.equal(preview.provider, 'pleiades')
  assert.equal(preview.title, 'Ithaca')
  assert.equal(preview.extract, 'Homeric island.')
})
