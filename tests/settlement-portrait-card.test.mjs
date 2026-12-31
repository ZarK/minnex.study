// The drawing at the top of a city's card (src/components/atlas/world/settlement-portrait.ts and
// cards/SettlementPortraitFigure.tsx): what the caption and Sources & details say about it, and
// that the card, the server route and the reader of the server's answer stay wired together.
// The answers below have the shape the server gives for Rome in 100 and 101 CE with the reviewed
// pack installed.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  settlementArtEraLabel,
  settlementArtFamilyLabel,
  settlementPortraitCaption,
  settlementPortraitDetails,
  settlementPortraitNote,
} = await import('../src/components/atlas/world/settlement-portrait.ts')
const { readSettlementPortraitAnswer, settlementPortraitUrl } = await import('../src/resources/world-settlement-art.ts')

const BUILD = '1d7e64b65e6ed70be7aad3a0af9e72b9fdf2deb4830898c2cc2feaba00e130d5'
const imageUrl = (register, key) => `/api/atlas/world/settlement-art/images/${BUILD}/${register}/${key}`
const answer = (overrides) => ({
  available: true,
  buildFingerprint: BUILD,
  portrait: {
    assetKey: 'settlement-portrait.greco-roman.imperial.metropolis',
    family: 'greco-roman',
    era: 'imperial',
    sizeClass: 'metropolis',
    sizeBasis: 'population',
    population: 1_000_000,
    populationYear: 100,
    basis: 'realm',
    realm: { name: 'Roman Empire', wikidataId: 'Q2277' },
    note: 'A territory fallback is a broad product display interpretation.',
    sources: [
      { id: 'memex-settlement-art-program', name: 'Memex.Study settlement art program and S3 asset manifest', rights: 'GPL-3.0-only project source', attribution: null, url: null, licenseUrl: null },
      { id: 'wikidata-q2277-r2534497255', name: 'Wikidata: Roman Empire (Q2277), revision 2534497255', rights: 'CC0 1.0', attribution: 'Wikidata contributors', url: 'https://www.wikidata.org/wiki/Special:EntityPage/Q2277', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
    ],
    images: {
      inspector: { url: imageUrl('inspector', 'settlement-portrait.greco-roman.imperial.metropolis'), width: 1024, height: 1024 },
      region: { url: imageUrl('region', 'settlement-portrait.greco-roman.imperial.metropolis'), width: 384, height: 384 },
    },
    ...overrides,
  },
  reason: null,
})

test('the caption says briefly what the drawing is', () => {
  const { portrait } = readSettlementPortraitAnswer(answer({}))
  assert.equal(settlementPortraitCaption(portrait), 'Illustration of a metropolis in the Greco-Roman style of the imperial age')
  const steppe = { ...portrait, family: 'steppe', era: 'mongol', sizeClass: 'city' }
  assert.equal(settlementPortraitCaption(steppe), 'Illustration of a city in the steppe style of the Mongol age')
  assert.equal(settlementArtFamilyLabel('islamic-medina'), 'Islamic')
  assert.equal(settlementArtEraLabel('modern', 'contemporary'), 'present day')
  // A style a later pack adds still reads as words.
  assert.equal(settlementArtFamilyLabel('new-tradition'), 'new tradition')
  assert.equal(settlementArtEraLabel('new-tradition', 'late-period'), 'late period')
})

test('Sources & details say why this style and this size, in plain words', () => {
  const realm = readSettlementPortraitAnswer(answer({})).portrait
  assert.deepEqual(settlementPortraitDetails(realm, 'Roma', 101), [
    { label: 'Style', value: 'Greco-Roman, imperial age' },
    { label: 'Why this style', value: 'The art pack’s review gives Roma this style in another year, and it holds through the years of the Roman Empire, which Roma lies within in 101 CE.' },
    { label: 'Size drawn', value: 'Metropolis, from about 1,000,000 people in 100 CE' },
  ])
  // The review's own jargon note stays out for a realm's style; a place's own note is shown.
  assert.equal(settlementPortraitNote(realm), null)
  const place = readSettlementPortraitAnswer(answer({ basis: 'place', realm: null, sizeBasis: 'size-override', population: null, populationYear: null, note: 'This art family reflects the Ottoman monumental layer.' })).portrait
  assert.deepEqual(settlementPortraitDetails(place, 'Roma', 100).slice(1), [
    { label: 'Why this style', value: 'The art pack’s review gives Roma this style in 100 CE.' },
    { label: 'Size drawn', value: 'Metropolis, as the art pack’s review sets it for Roma in this year' },
  ])
  assert.equal(settlementPortraitNote(place), 'This art family reflects the Ottoman monumental layer.')
})

test('the answer is read strictly: no illustration rather than a broken or foreign image', () => {
  assert.deepEqual(readSettlementPortraitAnswer({ available: false, portrait: null }), { available: false, portrait: null })
  assert.deepEqual(readSettlementPortraitAnswer({ available: true, portrait: null, reason: 'no-style' }), { available: true, portrait: null })
  assert.equal(readSettlementPortraitAnswer(answer({ images: { inspector: { url: 'https://example.org/rome.png', width: 1024, height: 1024 } } })), null)
  assert.equal(readSettlementPortraitAnswer(answer({ sizeClass: 'megacity' })), null)
  assert.equal(readSettlementPortraitAnswer(null), null)
  // Credits keep only web addresses as links.
  const sources = readSettlementPortraitAnswer(answer({})).portrait.sources
  assert.deepEqual(sources.map((source) => source.url), [null, 'https://www.wikidata.org/wiki/Special:EntityPage/Q2277'])
  assert.equal(settlementPortraitUrl('settlement:rome', -26), '/api/atlas/world/settlement-art/portrait?feature=settlement%3Arome&year=-26')
})

test('the card opens with the drawing for a city and credits it in Sources & details; the map never draws it', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
  const [inspector, figure, server, worldMap] = await Promise.all([
    read('../src/components/atlas/world/WorldFeatureInspector.tsx'),
    read('../src/components/atlas/world/cards/SettlementPortraitFigure.tsx'),
    read('../server/study-server.mjs'),
    read('../src/components/atlas/world/WorldMap.tsx'),
  ])
  assert.match(inspector, /const settlementId = detail\.kind === 'settlement'/)
  assert.match(inspector, /<SettlementCardHead detail=\{detail\} name=\{name\} portrait=\{portrait \?\? null\} year=\{year\} \/>/)
  assert.match(inspector, /<DetailGroup heading="The illustration">/)
  // Lazy, sized, with the smaller copy for ordinary screens, and gone when it cannot be read.
  assert.match(figure, /loading="lazy"/)
  assert.match(figure, /srcSet=\{region \?/)
  assert.match(figure, /onError=\{\(\) => setState\('failed'\)\}/)
  assert.match(figure, /if \(state === 'failed'\) return null/)
  assert.match(figure, /<figcaption/)
  // The server serves the images by pack build, cached for good.
  assert.match(server, /sub\[0\] === 'settlement-art'/)
  assert.match(server, /'cache-control', 'private, max-age=31536000, immutable'/)
  assert.match(server, /worldSettlementArtService\.portrait\(url\.searchParams/)
  // No settlement portraits on the map: the map reads only the decorations' map register.
  assert.doesNotMatch(worldMap, /'inspector'|settlement-portrait/)
  assert.match(worldMap, /settlementArtImageUrl\(buildFingerprint, 'map', assetKey\)/)
})
