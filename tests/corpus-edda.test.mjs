// The Norse Edda corpora (poetic-edda + prose-edda): parser unit tests over pinned
// authentic excerpts of the two Gutenberg editions (tests/fixtures/edda/*, verbatim
// lines from PG #73533 Bellows 1923 and PG #18947 Anderson 1880), the shared address
// grammar, the apparatus-derived entity/kinship/place layers, and the full
// registry-integration path through CorpusService, SearchService, GraphService, and
// AtlasService with an in-memory resource store (the corpus-registry.test.mjs
// pattern). Gated end-to-end coverage against a real installed edda-editions resource
// lives at the bottom, skipped unless MEMEX_STUDY_AUTHENTIC_DATA_ROOT points at a data
// home where the resource is actually installed.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  POETIC_BOOKS,
  PROSE_BOOKS,
  attestNames,
  eddaStructure,
  foldEddaName,
  parsePoeticEdda,
  parseProseEdda,
} from '../server/corpus/edda.mjs'
import * as poeticAdapter from '../server/corpus/poetic-edda-adapter.mjs'
import * as proseAdapter from '../server/corpus/prose-edda-adapter.mjs'
import { deriveEddaGraph } from '../server/graph/edda-entities.mjs'
import { EDDA_PLACE_CLAIMS, buildEddaPlaceIndex } from '../server/atlas/edda-places.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { resolveReferenceAnchors } from '../server/graph/reference-anchors.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { validateResource } from '../server/validators.mjs'

const poeticFixture = readFileSync(new URL('./fixtures/edda/poetic-excerpt.txt', import.meta.url), 'utf8')
const proseFixture = readFileSync(new URL('./fixtures/edda/prose-excerpt.txt', import.meta.url), 'utf8')

const poetic = parsePoeticEdda(poeticFixture)
const prose = parseProseEdda(proseFixture)

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

test('the poetic excerpt parses every one of the 35 poems in Bellows order', () => {
  assert.deepEqual(poetic.books.map((book) => book.slug), POETIC_BOOKS.map((book) => book.slug))
  const thrym = poetic.books.find((book) => book.slug === 'thrymskvitha')
  // The full Thrymskvitha: 33 numbered stanzas exactly as printed.
  assert.equal(thrym.units.filter((unit) => unit.kind === 'stanza').length, 33)
  assert.equal(
    thrym.units[0].text,
    'Wild was Vingthor | when he awoke,\nAnd when his mighty | hammer he missed;\nHe shook his beard, | his hair was bristling,\nAs the son of Jorth | about him sought.',
  )
})

test('verse keeps its lines without moving a single offset', () => {
  const thrym = poetic.books.find((book) => book.slug === 'thrymskvitha')
  const stanza = thrym.units[0]
  // A line end stands where one space stood, so saved highlights still fall on the same words.
  assert.equal(stanza.text.replaceAll('\n', ' ').length, stanza.text.length)
  for (const span of stanza.spans ?? []) assert.equal(stanza.text.slice(span.start, span.end).toLowerCase().slice(0, 2), span.label.toLowerCase().slice(0, 2))
})

test('Bellows’s introduction and notes stay out of the text and on their units', () => {
  const thrym = poetic.books.find((book) => book.slug === 'thrymskvitha')
  const [introduction] = thrym.units[0].footnotes
  assert.match(introduction, /^The Thrymskvitha/)
  assert.ok(thrym.units.every((unit) => !/Codex Regius/.test(unit.text)), 'no commentary in the reading text')
  const noted = thrym.units.filter((unit) => unit.footnotes?.length > 0)
  assert.ok(noted.length > 1, 'numbered notes reach their stanzas')
  assert.ok(poetic.books.every((book) => book.units.every((unit) => unit.text !== '')))
})

test('a note on prose reaches the passage, and division headings stay out of notes', () => {
  const notes = poetic.books.flatMap((book) => book.units).flatMap((unit) => unit.footnotes ?? [])
  assert.ok(notes.every((note) => !/THE POETIC EDDA|LAYS OF THE HEROES/.test(note)))
  assert.ok(notes.every((note) => !/^Prose[ .:(]/.test(note)))
})

test('an address saved to a former speech line opens the stanza it now leads', () => {
  const book = poetic.books.find((candidate) => candidate.slug === 'baldrs-draumar')
  const [unit] = poeticAdapter.passageUnits(book, poeticAdapter.parseAddress('poetic-edda:stanza:baldrs-draumar.p1'))
  assert.equal(unit.address, 'poetic-edda:stanza:baldrs-draumar.2')
})

test('a wider gap inside an introductory note does not start the poem', () => {
  const widened = poeticFixture.replace(/(INTRODUCTORY NOTE\n\n[^\n]+(?:\n[^\n]+)*)\n\n/, '$1\n\n\n\n')
  assert.notEqual(widened, poeticFixture)
  const before = parsePoeticEdda(poeticFixture).books[0].units[0]
  assert.equal(parsePoeticEdda(widened).books[0].units[0].text, before.text)
})

test('Anderson’s footnotes follow their section and verse quotations keep their lines', () => {
  const notes = prose.books.flatMap((book) => book.units).flatMap((unit) => unit.footnotes ?? [])
  assert.ok(notes.length > 0)
  assert.ok(notes.every((note) => !note.startsWith('[') && !/^Footnote/.test(note)))
  assert.ok(prose.books.some((book) => book.units.some((unit) => unit.text.includes('\n'))))
})

test('speech attributions merge into their stanzas and all-prose poems parse to prose units', () => {
  const baldrs = poetic.books.find((book) => book.slug === 'baldrs-draumar')
  const spoken = baldrs.units.filter((unit) => unit.text.includes('spake:'))
  assert.ok(spoken.length > 0, 'Baldrs Draumar carries Bellows’s “spake” attributions inside stanza units')
  assert.ok(baldrs.units.every((unit) => unit.text !== '' && !/^[A-Z][\w ]* spake:$/.test(unit.text)), 'no attribution stands alone as a unit')

  const sinfjotli = poetic.books.find((book) => book.slug === 'fra-dautha-sinfjotla')
  assert.equal(sinfjotli.units.length, 1)
  assert.equal(sinfjotli.units[0].unit, 'p0')
  assert.match(sinfjotli.units[0].text, /Sinfjotli/)
})

test('the prose excerpt parses every reading part with Anderson’s own section numbers', () => {
  assert.deepEqual(prose.books.map((book) => book.slug), PROSE_BOOKS.map((book) => book.slug))
  const gylfe = prose.books.find((book) => book.slug === 'gylfe')
  assert.equal(gylfe.units[0].n, 1)
  assert.match(gylfe.units[0].text, /^King Gylfe ruled the lands/)
  // The embedded verse quotation ("Gefjun glad | Drew from Gylfe...") stays inside
  // section 1's text instead of becoming a unit of its own.
  assert.match(gylfe.units[0].text, /Gefjun glad/)
  // Footnote apparatus is stripped from reading text.
  assert.ok(!gylfe.units.some((unit) => /\[Footnote|\[\d+\]/.test(unit.text)))
})

test('apparatus entities parse with honest classification and the shared-name ambiguity policy', () => {
  const balder = prose.entities.find((entity) => entity.label === 'Balder')
  assert.equal(balder.description, 'Son of Odin and Frigg, slain by Hoder')
  assert.equal(balder.kind, 'person')

  const jotunheim = prose.entities.find((entity) => entity.label === 'Jotunheim')
  assert.equal(jotunheim.kind, 'place')

  // Bellows indexes three different Agnars; the shared name is kept as ONE honest
  // directory entry and excluded from text matching entirely.
  const agnar = poetic.entities.find((entity) => entity.label === 'Agnar')
  assert.equal(agnar.ambiguous, true)
  assert.equal(agnar.attestations.length, 0)
  assert.match(agnar.description, /also:/)
})

test('attestation matching requires the capitalized printed name form', () => {
  const attested = attestNames(prose, ['Odin', 'Gefjun'])
  assert.ok(attested.get(foldEddaName('Odin')).length > 0)
  assert.deepEqual(attested.get(foldEddaName('Gefjun'))[0], { book: 'gylfe', unit: '1' })
  // A lowercase word never counts as a name: "asas" appears constantly in the text,
  // but the group name ASAS is only attested where it is printed capitalized.
  const asas = attestNames(prose, ['Asas']).get(foldEddaName('Asas'))
  const gylfe = prose.books.find((book) => book.slug === 'gylfe')
  assert.ok(gylfe.units.some((unit) => unit.text.includes(' asas ')), 'the lowercase word occurs in the text')
  assert.equal(asas.some((occurrence) => occurrence.book === 'gylfe'), false)
})

// ---------------------------------------------------------------------------
// Address grammar
// ---------------------------------------------------------------------------

test('canonical addresses round-trip through parseAddress/toCanonicalAddress with document ordering', () => {
  for (const address of [
    'poetic-edda:stanza:voluspo',
    'poetic-edda:stanza:voluspo.32',
    'poetic-edda:stanza:reginsmol.p9',
    'poetic-edda:stanza:voluspo.1-voluspo.10',
  ]) {
    const scope = poeticAdapter.parseAddress(address)
    assert.ok(scope, `${address} parses`)
    assert.equal(poeticAdapter.toCanonicalAddress(scope), address)
  }

  // Prose passages come before the stanza they follow in Bellows's numbering: p0
  // (opening prose) sorts before stanza 1, p9 after stanza 9 and before stanza 10.
  const key = (address) => poeticAdapter.addressSortKey(address)
  assert.ok(key('poetic-edda:stanza:reginsmol.p0')[1] < key('poetic-edda:stanza:reginsmol.1')[1])
  assert.ok(key('poetic-edda:stanza:reginsmol.9')[1] < key('poetic-edda:stanza:reginsmol.p9')[1])
  assert.ok(key('poetic-edda:stanza:reginsmol.p9')[1] < key('poetic-edda:stanza:reginsmol.10')[1])
  assert.ok(key('poetic-edda:stanza:voluspo.1')[0] < key('poetic-edda:stanza:hovamol.1')[0])

  assert.equal(poeticAdapter.parseAddress('poetic-edda:stanza:voluspo.10-voluspo.2'), null, 'reversed ranges rejected')
  assert.equal(poeticAdapter.parseAddress('poetic-edda:stanza:nosuchpoem.1'), null, 'unknown books rejected')
  assert.equal(poeticAdapter.parseAddress('prose-edda:section:gylfe.1'), null, 'the other corpus’s prefix rejected')
  assert.equal(poeticAdapter.describeScope({ book: 'voluspo', unitStart: '1', unitEnd: '10' }), 'Voluspo 1–10')
  assert.equal(poeticAdapter.describeScope({ book: 'reginsmol', unitStart: 'p9', unitEnd: 'p9' }), 'Reginsmol, prose after 9')
})

test('free-text resolution accepts printed titles, modern spellings, and unit ranges', () => {
  assert.deepEqual(poeticAdapter.resolveQuery('Voluspo 32'), {
    ok: true, address: 'poetic-edda:stanza:voluspo.32', displayAddress: 'Voluspo 32', scope: 'unit',
  })
  assert.equal(poeticAdapter.resolveQuery('völuspá 3-5').address, 'poetic-edda:stanza:voluspo.3-voluspo.5')
  assert.equal(poeticAdapter.resolveQuery('havamal 76').address, 'poetic-edda:stanza:hovamol.76')
  assert.equal(proseAdapter.resolveQuery('Gylfaginning 45').address, 'prose-edda:section:gylfe.45')
  assert.equal(proseAdapter.resolveQuery('rolf krake').scope, 'book')
  assert.equal(poeticAdapter.resolveQuery('John 3:16').ok, false)
  assert.equal(poeticAdapter.resolveQuery('9.105').ok, false)
})

// ---------------------------------------------------------------------------
// Apparatus-derived graph content
// ---------------------------------------------------------------------------

test('kinship edges are read from the vocabulary’s own descriptions, never invented', () => {
  const graph = deriveEddaGraph(prose, {
    corpusId: 'prose-edda',
    editionId: 'anderson-1880',
    unitAddress: proseAdapter.unitAddress,
    unitDisplayAddress: proseAdapter.unitDisplayAddress,
    source: { id: 'anderson-vocabulary', label: 'Vocabulary', kind: 'edition apparatus (Anderson, 1880)' },
  })
  const kinship = graph.edges.filter((edge) => edge.family === 'kinship-household')
  const asPairs = kinship.map((edge) => `${edge.from} ${edge.kind} ${edge.to}`)
  assert.ok(asPairs.includes('prose-edda:person:balder child-of prose-edda:person:odin'), 'BALDER. Son of Odin...')
  assert.ok(asPairs.includes('prose-edda:person:balder child-of prose-edda:person:frigg'))
  assert.ok(asPairs.includes('prose-edda:person:frigg partner-of prose-edda:person:odin'), 'FRIGG. Wife of Odin...')
  for (const edge of kinship) {
    assert.equal(edge.evidence[0].source.id, 'anderson-vocabulary')
    assert.match(edge.evidence[0].citation, /Vocabulary/)
  }
  // Category groups carry their memberships from the same descriptions.
  const gods = graph.groups.find((group) => group.id === 'prose-edda:group:gods')
  assert.ok(gods, 'the Gods group exists')
  assert.ok(graph.edges.some((edge) => edge.kind === 'member-of' && edge.to === 'prose-edda:group:gods'))
  // Every node cites only real attested passages.
  for (const node of graph.nodes) {
    if (node.kind === 'group') continue
    assert.ok(node.corpusRefs.length > 0, `${node.label} carries attestations`)
    assert.match(node.corpusRefs[0].start, /^prose-edda:section:/)
  }
})

test('place claims are pinned with rights, coordinates in range, and honest confidence', () => {
  assert.ok(EDDA_PLACE_CLAIMS.length >= 10)
  const keys = new Set()
  for (const claim of EDDA_PLACE_CLAIMS) {
    assert.ok(!keys.has(claim.key), `duplicate claim key ${claim.key}`)
    keys.add(claim.key)
    assert.match(claim.qid, /^Q\d+$/)
    assert.ok(claim.matchNames.length > 0)
    const [longitude, latitude] = claim.point
    assert.ok(longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90)
    assert.ok(['low', 'medium', 'high'].includes(claim.confidence))
    assert.ok(claim.note.length > 0)
  }
})

test('the place index locates curated real places and keeps story places unlocated', () => {
  const { index, places } = buildEddaPlaceIndex(prose, proseAdapter, 'anderson-1880')
  const troy = places.find((place) => place.label === 'Troy')
  assert.ok(troy, 'Troy is attested in Snorri’s Foreword')
  assert.equal(troy.geometry.kind, 'point')
  assert.equal(troy.geometry.source.rights, 'CC0')
  assert.ok(index.get('prose-edda:section:foreword.4').some((place) => place.id === troy.id))

  const asgard = places.find((place) => place.label === 'Asgard')
  assert.ok(asgard, 'Asgard is a story place from the vocabulary')
  assert.equal(asgard.geometry, null)
  assert.match(asgard.unavailableReason, /story place/)
  // No place record exists without at least one real attested passage.
  for (const place of places) assert.ok(place.corpusRefs.length > 0)
})

// ---------------------------------------------------------------------------
// Registry integration: the fixture editions read through every service
// ---------------------------------------------------------------------------

const fixtureStore = {
  async getResource(resourceId) {
    return resourceId === 'edda-editions' ? { resource: { id: 'edda-editions' }, state: { activeVersion: 'fixture-1' } } : null
  },
  async readActiveManifest(resourceId) {
    return resourceId === 'edda-editions' ? { resourceId, sourceVersion: 'fixture-1', directory: '/edda-fixture' } : null
  },
  async readInstalledAsset(resourceId, assetId) {
    if (resourceId === 'edda-editions' && assetId === 'poetic') return { bytes: Buffer.from(poeticFixture, 'utf8'), assetName: 'pg73533.txt', sourceVersion: 'fixture-1' }
    if (resourceId === 'edda-editions' && assetId === 'prose') return { bytes: Buffer.from(proseFixture, 'utf8'), assetName: 'pg18947.txt', sourceVersion: 'fixture-1' }
    const error = new Error(`${resourceId} is not installed.`)
    error.resourceFailure = { code: 'not-installed', message: error.message, details: {} }
    throw error
  },
}

test('both Edda corpora list, read, expand, and align through CorpusService', async () => {
  const corpusService = new CorpusService(fixtureStore)
  const corpora = await corpusService.listCorpora()
  assert.deepEqual(corpora.map((corpus) => corpus.id), ['bible', 'odyssey', 'poetic-edda', 'prose-edda', 'historical-literature'])
  const poeticCorpus = corpora.find((corpus) => corpus.id === 'poetic-edda')
  assert.equal(poeticCorpus.label, 'Poetic Edda')
  assert.deepEqual(poeticCorpus.editions.map((edition) => ({ id: edition.id, installed: edition.installed })), [
    { id: 'bellows-1923', installed: true },
    { id: 'gjessing-1899', installed: false },
    { id: 'mortensson-egnund-1928', installed: false },
  ])

  const toc = await corpusService.tableOfContents('poetic-edda', 'bellows-1923')
  assert.equal(toc.scheme, 'stanza')
  assert.equal(toc.books.length, 35)
  assert.equal(toc.books[0].title, 'Voluspo')
  assert.equal(toc.books[0].readingAddress, 'poetic-edda:stanza:voluspo')

  const passage = await corpusService.passage('prose-edda', ['anderson-1880'], 'prose-edda:section:gylfe.1-gylfe.2')
  assert.equal(passage.displayAddress, 'The Fooling of Gylfe 1–2')
  assert.deepEqual(passage.editions[0].units.map((unit) => unit.displayAddress), ['1', '2'])

  // expand=container widens a stanza to its whole poem and reports the focus.
  const expanded = await corpusService.passage('poetic-edda', ['bellows-1923'], 'poetic-edda:stanza:thrymskvitha.5', undefined, 'container')
  assert.equal(expanded.address, 'poetic-edda:stanza:thrymskvitha')
  assert.ok(expanded.editions[0].units.length >= 33)
  assert.deepEqual(expanded.focus, {
    start: 'poetic-edda:stanza:thrymskvitha.5',
    end: 'poetic-edda:stanza:thrymskvitha.5',
  })

  await assert.rejects(
    corpusService.passage('poetic-edda', ['bellows-1923'], 'poetic-edda:stanza:thrymskvitha.999'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )

  const alignment = await corpusService.alignment('poetic-edda', 'bellows-1923', ['bellows-1923'], 'poetic-edda:stanza:thrymskvitha.5')
  assert.deepEqual(alignment.map((link) => link.kind), ['unavailable'])

  const resolved = await corpusService.resolve('prose-edda', 'gylfaginning 2')
  assert.deepEqual(resolved, { ok: true, address: 'prose-edda:section:gylfe.2', displayAddress: 'The Fooling of Gylfe 2', scope: 'unit' })
})

test('search indexes both Edda editions and suggests Edda references', async () => {
  const corpusService = new CorpusService(fixtureStore)
  const searchService = new SearchService(corpusService, { listLists: async () => [] })

  const results = await searchService.search({ q: 'hammer' })
  assert.ok(results.total > 0)
  assert.ok(results.results.some((result) => result.corpusId === 'poetic-edda'), 'Thrymskvitha’s hammer is found')

  const { suggestions } = await searchService.suggest('thrymskvitha 5')
  const reference = suggestions.find((suggestion) => suggestion.kind === 'reference')
  assert.deepEqual(reference, { kind: 'reference', value: 'Thrymskvitha 5', label: 'Thrymskvitha 5', detail: 'Poetic Edda' })
})

test('graph queries answer from the apparatus-derived graph for both corpora', async () => {
  const graphService = new GraphService(fixtureStore)

  const odin = await graphService.listEntities('prose-edda', { query: 'Odin' })
  assert.ok(odin.entities.length > 0)
  assert.equal(odin.entities[0].label, 'Odin')

  const at = await graphService.entitiesAtAddress('prose-edda', 'prose-edda:section:gylfe.1')
  assert.ok(at.some((entity) => entity.label === 'Gefjun'), 'Gefjun is attested at Gylfe 1')

  const scope = await graphService.nodesAndEdgesForReference('prose-edda', 'prose-edda:section:gylfe.22')
  assert.ok(scope.nodes.length > 0)

  const passages = await graphService.entityPassages(odin.entities[0].id)
  assert.ok(passages.counts.references > 0)
  assert.deepEqual(passages.datedEvents, [], 'no Edda date is ever invented')

  const groups = await graphService.groupsForCorpus('prose-edda')
  assert.ok(groups.some((group) => group.label === 'Gods'))

  // The graph-less empty contract still holds for an uninstalled corpus id, and an
  // unregistered corpus still rejects.
  await assert.rejects(graphService.listEntities('saga'), (error) => error.resourceFailure?.code === 'unknown-corpus')
})

test('atlas places and reference anchors answer for Edda references', async () => {
  const graphService = new GraphService(fixtureStore)
  const atlasService = new AtlasService(fixtureStore)

  const located = await atlasService.placesForReference('prose-edda', 'prose-edda:section:foreword.4')
  assert.ok(located.some((place) => place.label === 'Troy' && place.geometry))

  const anchors = await resolveReferenceAnchors({ graphService, atlasService }, 'prose-edda', [
    'prose-edda:section:foreword.4',
    'prose-edda:section:gylfe.3',
  ])
  assert.equal(anchors[0].placeCount, 1)
  assert.equal(anchors[0].event, undefined, 'no dated event is invented')
  assert.equal(anchors[1].placeCount, 0)

  const context = await atlasService.allPlaces()
  assert.ok(context.some((place) => place.corpusId === 'prose-edda' && place.label === 'Troy'))
})

// ---------------------------------------------------------------------------
// Gated end-to-end coverage over a real installed edda-editions resource
// ---------------------------------------------------------------------------

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

async function installedEddaStore() {
  if (!authenticRoot) return null
  const store = new ResourceStore(authenticRoot)
  const record = await store.getResource('edda-editions').catch(() => null)
  return record?.state?.activeVersion ? store : null
}

test('the installed Norse Eddas resource revalidates and reads completely', { skip: !authenticRoot }, async (t) => {
  const store = await installedEddaStore()
  if (!store) return t.skip('edda-editions is not installed in this data home')

  // The installed assets reproduce the reviewed structural counts.
  const definition = findResourceDefinition('edda-editions')
  const manifest = await store.readActiveManifest('edda-editions')
  const assetPaths = new Map(definition.assets.map((asset) => [asset.id, join(manifest.directory, asset.name)]))
  const { scope } = await validateResource(definition, assetPaths)
  assert.equal(scope.editions.length, 2)

  const corpusService = new CorpusService(store)
  for (const [corpusId, editionId, books] of [['poetic-edda', 'bellows-1923', 35], ['prose-edda', 'anderson-1880', 15]]) {
    const toc = await corpusService.tableOfContents(corpusId, editionId)
    assert.equal(toc.books.length, books, `${corpusId} carries every book`)
    for (const book of toc.books) {
      const reading = await corpusService.passage(corpusId, [editionId], book.readingAddress)
      const units = reading.editions[0].units
      assert.equal(units.length, book.units, `${corpusId} ${book.book} reads all its units`)
      assert.ok(units.every((unit) => unit.text.trim().length > 0), `${corpusId} ${book.book} has readable text`)
    }
  }

  const structure = eddaStructure(poeticAdapter.parseEdition((await store.readInstalledAsset('edda-editions', 'poetic')).bytes))
  assert.equal(structure.units, definition.validator.editions[0].units)
})

test('search, names, and places answer over the real installed Eddas', { skip: !authenticRoot }, async (t) => {
  const store = await installedEddaStore()
  if (!store) return t.skip('edda-editions is not installed in this data home')

  const graphService = new GraphService(store)
  const corpusService = new CorpusService(store, graphService.corpusReadingLookups())
  const searchService = new SearchService(corpusService, { listLists: async () => [] })
  const atlasService = new AtlasService(store)

  const results = await searchService.search({ q: 'Yggdrasil' })
  assert.ok(results.results.some((result) => result.corpusId === 'poetic-edda'), 'Yggdrasil is findable in the poems')

  const loki = await graphService.listEntities('poetic-edda', { query: 'Loki' })
  assert.equal(loki.entities[0]?.label, 'Loki')
  const passages = await graphService.entityPassages(loki.entities[0].id)
  assert.ok(passages.counts.references >= 10, 'Loki appears throughout the poems')

  // Reading spans join to graph nodes for tap-through.
  const reading = await corpusService.passage('poetic-edda', ['bellows-1923'], 'poetic-edda:stanza:voluspo.18')
  const spans = reading.editions[0].units[0].entities ?? []
  assert.ok(spans.some((span) => span.nodeId), 'at least one reading span resolves to a graph node')

  const places = await atlasService.placesForReference('prose-edda', 'prose-edda:section:foreword.4')
  assert.ok(places.some((place) => place.label === 'Troy' && place.geometry), 'Troy locates in Snorri’s Foreword')
  const story = await atlasService.placesForReference('poetic-edda', 'poetic-edda:stanza:voluspo.19')
  assert.ok(story.some((place) => place.label === 'Yggdrasil' && place.geometry === null), 'Yggdrasil stays a story location')
})
