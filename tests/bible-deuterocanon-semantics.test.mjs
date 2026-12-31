import assert from 'node:assert/strict'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { buildBibleGraph } from '../server/graph/bible-graph.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import {
  BIBLE_DEUTEROCANON_IDENTITIES,
  bibleDeuterocanonExactAddressEntries,
  buildBibleDeuterocanonPlaceIndex,
  buildBibleDeuterocanonSemanticLayer,
  buildInstalledBibleDeuterocanonSemantics,
  decorateBibleDeuterocanonUnits,
  matchDeuterocanonEntitySpans,
  mergeBibleDeuterocanonLayer,
  mergeBibleDeuterocanonPlaceIndex,
  readInstalledBibleDeuterocanonEditions,
} from '../server/graph/bible-deuterocanon-semantics.mjs'
import { readAllUnits } from '../server/corpus/bible-adapter.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const authenticGate = { skip: !authenticRoot, timeout: 60_000 }

const JERUSALEM_ID = 'bible:tipnr:Jerusalem@Gen.14.18-Rev'

function parsedEdition(id, verses) {
  const books = new Map()
  for (const [book, chapter, verse, text] of verses) {
    const parsedBook = books.get(book) ?? { book, title: book, chapters: [] }
    let parsedChapter = parsedBook.chapters.find((candidate) => candidate.chapter === chapter)
    if (!parsedChapter) {
      parsedChapter = { chapter, verses: [] }
      parsedBook.chapters.push(parsedChapter)
    }
    parsedChapter.verses.push({ verse, text, paragraphs: [], footnotes: [] })
    books.set(book, parsedBook)
  }
  return {
    descriptor: {
      id,
      resourceId: id,
      label: id,
      rights: 'Public domain.',
    },
    resource: { id, title: id, sourceUrl: `https://example.invalid/${id}`, rights: 'Public domain.' },
    parsed: [...books.values()],
  }
}

const fixtureEditions = [
  parsedEdition('web-updated', [
    ['TOB', 1, 1, 'Tobit sent Tobias from Jerusalem to Rages.'],
    ['TOB', 1, 2, 'Tobias returned to Jerusalem.'],
  ]),
  parsedEdition('ebible-eng-kjv', [
    ['TOB', 1, 1, 'Tobit sent Tobias from Jerusalem to Rages.'],
    ['TOB', 1, 2, 'Tobias returned to Jerusalem.'],
  ]),
  parsedEdition('ebible-engdra', [
    // In Douay-Rheims, Tobias names both father and son. The module must not guess either one.
    ['TOB', 1, 1, 'Tobias departed from Jerusalem toward Rages.'],
    ['TOB', 1, 2, 'Tobias returned to Jerusalem.'],
  ]),
]

const baseGraph = {
  nodes: [{
    id: JERUSALEM_ID,
    kind: 'place',
    label: 'Jerusalem',
    corpusId: 'bible',
    corpusRefs: [{
      corpusId: 'bible', editionId: 'osis', start: 'bible:osis:GEN.14.18',
      end: 'bible:osis:GEN.14.18', displayAddress: 'Genesis 14:18',
    }],
    groupIds: [],
    provenance: [{ id: 'step', label: 'STEP', kind: 'name authority' }],
    alternatives: [],
  }],
  edges: [], groups: [], memberships: [], events: [], warnings: [], entityIndex: new Map(),
}

test('reviewed extra-book matcher is exact, book-scoped, and refuses ambiguous Douay Tobias', () => {
  const source = fixtureEditions[0].parsed[0].chapters[0].verses[0].text
  assert.deepEqual(
    matchDeuterocanonEntitySpans(source, 'TOB', 'web-updated').map((span) => span.label),
    ['Tobit', 'Tobias', 'Jerusalem', 'Rages'],
  )
  assert.deepEqual(
    matchDeuterocanonEntitySpans('Tobias departed.', 'TOB', 'ebible-engdra'),
    [],
    'the same printed Douay form belongs to two people and is not assigned',
  )
  assert.deepEqual(matchDeuterocanonEntitySpans('Tobit visited Rages.', 'GEN', 'web-updated'), [])
  assert.deepEqual(matchDeuterocanonEntitySpans('He had wisdom and judgment.', 'WIS', 'web-updated'), [])
})

test('semantic layer retains exact per-edition spans and a strict shared-address intersection', () => {
  const graph = buildBibleDeuterocanonSemanticLayer(fixtureEditions, baseGraph)
  assert.deepEqual(graph.events, [])
  assert.equal(graph.stats.editions, 3)
  assert.equal(graph.stats.datedEvents, 0)

  const address = 'bible:osis:TOB.1.1'
  const webEntries = bibleDeuterocanonExactAddressEntries(graph, address, 'web-updated')
  const draEntries = bibleDeuterocanonExactAddressEntries(graph, address, 'ebible-engdra')
  const conservative = bibleDeuterocanonExactAddressEntries(graph, address)
  assert.ok(webEntries.some((entry) => entry.key === 'bible:deuterocanon:person:tobit'))
  assert.ok(webEntries.some((entry) => entry.key === 'bible:deuterocanon:person:tobias'))
  assert.equal(draEntries.some((entry) => entry.key.includes('tobias')), false)
  assert.deepEqual(new Set(conservative.map((entry) => entry.key)), new Set([
    JERUSALEM_ID,
    'bible:deuterocanon:place:rages',
  ]))

  for (const edition of fixtureEditions) {
    const units = readAllUnits(edition.parsed)
    const decorated = decorateBibleDeuterocanonUnits(units, graph, edition.descriptor.id)
    for (const unit of decorated) {
      for (const entity of unit.entities ?? []) {
        assert.equal(unit.text.slice(entity.start, entity.end), entity.label)
      }
    }
  }
})

test('map bridge uses only the exact existing place identity and keeps edition-aware addresses', () => {
  const graph = buildBibleDeuterocanonSemanticLayer(fixtureEditions, baseGraph)
  const openBiblePlaces = [{
    id: 'openbible:jerusalem',
    label: 'Jerusalem',
    kind: 'settlement',
    entityIds: [JERUSALEM_ID],
    corpusRefs: [],
    geometry: { kind: 'point', coordinates: [35.2137, 31.7683], crs: 'wgs84' },
    provenance: [{ id: 'openbible', label: 'OpenBible', kind: 'gazetteer' }],
    alternatives: [],
  }]
  const places = buildBibleDeuterocanonPlaceIndex(graph, openBiblePlaces)
  assert.deepEqual(places.places.map((place) => place.label), ['Jerusalem'])
  assert.equal(places.entityIndex.has('bible:deuterocanon:place:rages'), false)
  assert.deepEqual(places.index.get('bible:osis:TOB.1.1').map((place) => place.label), ['Jerusalem'])
  assert.deepEqual(
    places.indexByEdition.get('ebible-engdra').get('bible:osis:TOB.1.1').map((place) => place.label),
    ['Jerusalem'],
  )

  const merged = mergeBibleDeuterocanonPlaceIndex({
    places: openBiblePlaces,
    index: new Map([['bible:osis:GEN.14.18', openBiblePlaces]]),
    entityIndex: new Map([[JERUSALEM_ID, openBiblePlaces]]),
  }, places)
  assert.equal(merged.places.length, 1)
  assert.deepEqual(merged.index.get('bible:osis:GEN.14.18').map((place) => place.label), ['Jerusalem'])
  assert.deepEqual(merged.index.get('bible:osis:TOB.1.1').map((place) => place.label), ['Jerusalem'])
  assert.deepEqual(new Set(merged.places[0].corpusRefs.map((reference) => reference.editionId)), new Set([
    'web-updated', 'ebible-eng-kjv', 'ebible-engdra',
  ]))
})

test('pure graph merge preserves canonical references and adds extra-book source references', () => {
  const layer = buildBibleDeuterocanonSemanticLayer(fixtureEditions, baseGraph)
  const merged = mergeBibleDeuterocanonLayer(baseGraph, layer)
  const jerusalem = merged.nodes.find((node) => node.id === JERUSALEM_ID)
  assert.deepEqual(new Set(jerusalem.corpusRefs.map((reference) => reference.editionId)), new Set([
    'osis', 'web-updated', 'ebible-eng-kjv', 'ebible-engdra',
  ]))
  assert.ok(merged.entityIndex.get('bible:osis:TOB.1.1').some((entry) => entry.key === JERUSALEM_ID))
  assert.strictEqual(merged.deuterocanonEntityIndex, layer.entityIndex)
})

test('reviewed authority has unique ids and no absolute chronology fields', () => {
  assert.equal(new Set(BIBLE_DEUTEROCANON_IDENTITIES.map((entry) => entry.id)).size, BIBLE_DEUTEROCANON_IDENTITIES.length)
  assert.ok(BIBLE_DEUTEROCANON_IDENTITIES.every((entry) => entry.startYear === undefined && entry.endYear === undefined))
  assert.ok(BIBLE_DEUTEROCANON_IDENTITIES.every((entry) => ['person', 'place'].includes(entry.kind)))
})

test('all installed complete editions yield broad exact people and place coverage', authenticGate, async () => {
  const store = new ResourceStore(authenticRoot, {
    fetchImplementation: async () => { throw new Error('authentic semantic test is offline') },
  })
  const base = await buildBibleGraph(store)
  const editions = await readInstalledBibleDeuterocanonEditions(store, releaseResourceCatalog)
  assert.deepEqual(editions.map((edition) => edition.descriptor.id), [
    'web-updated', 'ebible-eng-kjv', 'ebible-engdra',
  ])
  const graph = await buildInstalledBibleDeuterocanonSemantics(store, releaseResourceCatalog, base)
  assert.equal(graph.stats.editions, 3)
  assert.ok(graph.stats.people >= 50, `people: ${graph.stats.people}`)
  assert.ok(graph.stats.places >= 35, `places: ${graph.stats.places}`)
  assert.ok(graph.stats.authorityLinkedPlaces >= 30, `authority-linked places: ${graph.stats.authorityLinkedPlaces}`)
  assert.ok(graph.stats.exactMentions >= 2_000, `exact mentions: ${graph.stats.exactMentions}`)
  assert.ok(graph.stats.addressedUnits >= 1_000, `addressed units: ${graph.stats.addressedUnits}`)
  assert.deepEqual(graph.events, [])

  const unitByEditionAddress = new Map(editions.flatMap((edition) => readAllUnits(edition.parsed).map((unit) => [
    `${edition.descriptor.id}\0${unit.address}`, unit,
  ])))
  let checked = 0
  for (const [address, entries] of graph.entityIndex) {
    for (const entry of entries) {
      for (const [editionId, spans] of entry.spansByEdition) {
        const unit = unitByEditionAddress.get(`${editionId}\0${address}`)
        assert.ok(unit, `${editionId} owns ${address}`)
        const forms = entry.formsByEdition.get(editionId)
        for (const span of spans) {
          assert.ok(forms.includes(unit.text.slice(span.start, span.end)), `${editionId} ${address} exact span`)
          checked += 1
        }
      }
    }
  }
  assert.equal(checked, graph.stats.exactMentions)

  const coveredBooks = new Set([...graph.entityIndex.keys()].map((address) => address.match(/^bible:osis:([A-Z0-9]+)/u)?.[1]))
  for (const book of ['TOB', 'JDT', 'ESG', 'WIS', 'SIR', 'BAR', 'S3Y', 'SUS', 'BEL', '1MA', '2MA', '1ES', 'MAN', '2ES', '3MA', '4MA', 'DAG']) {
    assert.ok(coveredBooks.has(book), `${book} has exact semantic entries in an installed edition`)
  }
  // Psalm 151 names David and Goliath only in a descriptive heading. The current reader exposes
  // its seven first-person verses, so no name is injected into a verse where it is not printed.
  assert.equal(coveredBooks.has('PS2'), false)

  for (const entries of graph.entityIndex.values()) {
    const tobias = entries.find((entry) => entry.key === 'bible:deuterocanon:person:tobias')
    assert.equal(tobias?.spansByEdition.has('ebible-engdra') ?? false, false)
  }
})

let authenticServicesPromise

function authenticServices() {
  if (!authenticServicesPromise) {
    authenticServicesPromise = Promise.resolve().then(() => {
      const store = new ResourceStore(authenticRoot, {
        fetchImplementation: async () => { throw new Error('authentic integration test is offline') },
      })
      const graph = new GraphService(store)
      return {
        store,
        graph,
        corpus: new CorpusService(store, graph.corpusReadingLookups()),
        atlas: new AtlasService(store),
      }
    })
  }
  return authenticServicesPromise
}

test('production graph and reader use the displayed extra-book edition without changing canonical lookup', authenticGate, async () => {
  const { graph, corpus } = await authenticServices()
  const web = await corpus.passage('bible', ['web-updated'], 'bible:osis:TOB.1.1')
  const kjv = await corpus.passage('bible', ['ebible-eng-kjv'], 'bible:osis:TOB.1.1')
  const dra = await corpus.passage('bible', ['ebible-engdra'], 'bible:osis:TOB.1.1')
  const webEntities = web.editions[0].units[0].entities
  const kjvEntities = kjv.editions[0].units[0].entities
  const draEntities = dra.editions[0].units[0].entities
  assert.ok(webEntities.some((entity) => entity.label === 'Tobit'))
  assert.ok(kjvEntities.some((entity) => entity.label === 'Tobit'))
  assert.equal(draEntities.some((entity) => entity.label === 'Tobias'), false)
  assert.ok(draEntities.some((entity) => entity.label === 'Galilee'))
  for (const [unit, entities] of [
    [web.editions[0].units[0], webEntities],
    [kjv.editions[0].units[0], kjvEntities],
    [dra.editions[0].units[0], draEntities],
  ]) {
    assert.ok(entities.every((entity) => unit.text.slice(entity.start, entity.end) === entity.label))
  }

  const webLookup = await graph.bibleEntityLookup('bible:osis:TOB.1.1', 'web-updated')
  const draLookup = await graph.bibleEntityLookup('bible:osis:TOB.1.1', 'ebible-engdra')
  assert.ok(webLookup.some((entry) => entry.key === 'bible:deuterocanon:person:tobit'))
  assert.equal(draLookup.some((entry) => entry.key === 'bible:deuterocanon:person:tobias'), false)

  const canonical = await graph.bibleEntityLookup('bible:osis:DEU.10.6', 'ebible-engdra')
  assert.ok(canonical.some((entry) => entry.key === 'bible:tipnr:Moserah@Deu.10.6'))
  assert.ok(canonical.some((entry) => entry.key === 'bible:tipnr-collective:people-of-israel'))
  const extraScope = await graph.nodesAndEdgesForReference('bible', 'bible:osis:TOB.1.6')
  assert.ok(extraScope.nodes.some((node) => node.id === JERUSALEM_ID))
})

test('production Bible atlas merges extra-book addresses and entity references with canonical places', authenticGate, async () => {
  const { atlas } = await authenticServices()
  assert.deepEqual(
    (await atlas.placesForReference('bible', 'bible:osis:TOB.1.6')).map((place) => place.label),
    ['Jerusalem'],
  )
  const jerusalem = await atlas.placesForEntity(JERUSALEM_ID)
  assert.ok(jerusalem.some((place) => place.corpusRefs.some((reference) => reference.start === 'bible:osis:TOB.1.6')))
  assert.deepEqual(
    await atlas.placesForEntity('bible:deuterocanon:place:rages'),
    [],
    'reviewed but unlocated extra-book places must not receive invented map coordinates',
  )
  assert.deepEqual(
    (await atlas.placesForReference('bible', 'bible:osis:DEU.10.6')).map((place) => place.label),
    ['Beeroth Bene-jaakan', 'Moseroth'],
  )
})
