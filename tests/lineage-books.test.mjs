// How Lineage reads the people the books name: kin from a book's own graph, Wikidata items only
// where a source gives one, the home's counts, and finding rulers by name. Small pinned records
// shaped like the Bible's (TIPNR) and Heimskringla's graphs.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import {
  REVIEWED_BOOK_PERSON_CORRECTIONS,
  REVIEWED_BOOK_PERSON_ITEMS,
  bookFamilies,
  bookFamily,
  bookPeopleOfItem,
  bookPerson,
  indexBookPeople,
} from '../server/lineage/lineage-people.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { findPeople } from '../server/lineage/lineage-pack.mjs'
import { bookTreePeople, bookTreeRecord, bookTreeRelatives } from '../server/lineage/lineage-book-tree.mjs'
import { placeGraph } from '../src/domain/lineage-graph.ts'
import { parseAppRoute, serializeAppRoute } from '../src/screens/app-routes.ts'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LINEAGE_PACK_PATH = join(REPO_ROOT, 'reviewed-sources', 'lineage', 'wikidata-lineage-2026-12-31.json.gz')

const person = (id, label, extra = {}) => ({ id, kind: 'person', label, corpusId: 'bible', ...extra })
const edge = (kind, from, to) => ({ kind, from, to })

const bible = {
  nodes: [
    person('bible:tipnr:Isaac', 'Isaac'),
    person('bible:tipnr:Rebekah', 'Rebekah'),
    person('bible:tipnr:Esau', 'Esau'),
    person('bible:tipnr:Israel', 'Israel'),
    person('bible:tipnr:Rachel', 'Rachel'),
    person('bible:tipnr:Joseph', 'Joseph'),
    person('bible:tipnr:Joseph2', 'Joseph'),
    { id: 'bible:tipnr:Canaan', kind: 'place', label: 'Canaan', corpusId: 'bible' },
  ],
  edges: [
    edge('parent-of', 'bible:tipnr:Isaac', 'bible:tipnr:Israel'),
    edge('child-of', 'bible:tipnr:Israel', 'bible:tipnr:Rebekah'),
    edge('sibling-of', 'bible:tipnr:Israel', 'bible:tipnr:Esau'),
    edge('partner-of', 'bible:tipnr:Israel', 'bible:tipnr:Rachel'),
    edge('parent-of', 'bible:tipnr:Israel', 'bible:tipnr:Joseph'),
    edge('parent-of', 'bible:tipnr:Rachel', 'bible:tipnr:Joseph'),
    edge('parent-of', 'bible:tipnr:Isaac', 'bible:tipnr:Canaan'),
    edge('mentions', 'bible:tipnr:Israel', 'bible:tipnr:Canaan'),
  ],
}
const saga = {
  nodes: [
    person('heimskringla:person:harald-fairhair', 'Harald Fairhair', { corpusId: 'historical-literature', workId: 'heimskringla', authorityIds: ['wikidata:Q206123'] }),
    person('heimskringla:person:eirik-bloodaxe', 'Eirik Bloodaxe', { corpusId: 'historical-literature', workId: 'heimskringla', authorityIds: ['wikidata:Q1', 'wikidata:Q2'] }),
    person('heimskringla:person:thorolf', 'Thorolf', { corpusId: 'historical-literature', workId: 'heimskringla' }),
  ],
  edges: [edge('parent-of', 'heimskringla:person:harald-fairhair', 'heimskringla:person:eirik-bloodaxe')],
}
const index = indexBookPeople([{ corpusId: 'bible', graph: bible }, { corpusId: 'historical-literature', graph: saga }])

test('a book person has the kin their own book records, each person once, places left out', () => {
  const israel = bookPerson(index, 'bible:tipnr:Israel')
  assert.deepEqual(israel.parents.map((relative) => relative.label), ['Isaac', 'Rebekah'])
  assert.deepEqual(israel.siblings.map((relative) => relative.label), ['Esau'])
  assert.deepEqual(israel.partners.map((relative) => relative.label), ['Rachel'])
  assert.deepEqual(israel.children.map((relative) => relative.id), ['bible:tipnr:Joseph'])
  assert.equal(bookPerson(index, 'bible:tipnr:Canaan'), null)
  assert.equal(bookPerson(index, 'bible:tipnr:Nobody'), null)
})

test('a book person is tied to Wikidata only by an item their source gives, and one item only', () => {
  assert.equal(bookPerson(index, 'heimskringla:person:harald-fairhair').item, 'Q206123')
  assert.deepEqual(bookPeopleOfItem(index, 'Q206123').map((found) => found.label), ['Harald Fairhair'])
  // Two different items on one record: neither is claimed.
  assert.equal(bookPerson(index, 'heimskringla:person:eirik-bloodaxe').item, undefined)
  assert.deepEqual(bookPeopleOfItem(index, 'Q1'), [])
  // Two people named Joseph stay two people, and neither takes a Wikidata item from the name.
  assert.equal(bookPerson(index, 'bible:tipnr:Joseph').item, undefined)
  assert.equal(bookPerson(index, 'bible:tipnr:Joseph2').item, undefined)
})

test('a family tree holds the line a person is in, with partners, and nothing joins by name', () => {
  const tree = bookFamily(index, 'bible:tipnr:Israel', 2)
  assert.deepEqual(tree.people.map((found) => found.id).sort(), ['bible:tipnr:Esau', 'bible:tipnr:Isaac', 'bible:tipnr:Israel', 'bible:tipnr:Joseph', 'bible:tipnr:Rachel', 'bible:tipnr:Rebekah'])
  assert.ok(tree.edges.some((found) => found.kind === 'parent-of' && found.subject === 'bible:tipnr:Isaac' && found.object === 'bible:tipnr:Israel'))
  assert.equal(tree.edges.filter((found) => found.kind === 'partner-of').length, 1)
  assert.ok(tree.edges.every((found) => found.kind === 'parent-of' || found.kind === 'partner-of'))
  assert.equal(tree.truncated, false)
  assert.equal(bookFamily(index, 'bible:tipnr:Nobody'), null)
})

test('the home counts each book: people named, with family, and tied to Wikidata', () => {
  const books = bookFamilies(index)
  const bibleBook = books.find((book) => book.workId === 'bible')
  assert.equal(bibleBook.named, 7)
  assert.equal(bibleBook.linked, 0)
  assert.equal(bibleBook.top[0].label, 'Israel')
  const sagaBook = books.find((book) => book.workId === 'heimskringla')
  assert.deepEqual([sagaBook.named, sagaBook.people, sagaBook.linked], [3, 2, 1])
  // A name filter keeps the books it matches, and the people in them.
  assert.deepEqual(bookFamilies(index, { query: 'harald' }).map((book) => book.workId), ['heimskringla'])
  assert.deepEqual(bookFamilies(index, { query: 'zzz' }), [])
})

const date = (year) => ({ year, precision: 9 })
const pack = {
  people: {
    Q1: { label: 'Harald Fairhair', houses: [] },
    Q2: { label: 'Harald Klak', houses: [] },
    Q3: { label: 'A Harald of no office', houses: [] },
    Q4: { label: 'Zoë Palaiologina', houses: [] },
  },
  houses: {},
  offices: { O1: { label: 'Monarch of Norway', realms: { R1: 'head of state' } }, O2: { label: 'Duke of Somewhere', subordinate: true, realms: { R1: 'office' } } },
  tenures: [
    { person: 'Q1', office: 'O2', start: date(900) },
    { person: 'Q1', office: 'O1', start: date(872), end: date(930) },
    { person: 'Q2', office: 'O1', start: date(820) },
  ],
  edges: [],
}

test('rulers are found by name: exact first, rulers before others, every word, accents folded', () => {
  assert.deepEqual(findPeople(pack, 'harald').map((found) => found.label), ['Harald Fairhair', 'Harald Klak', 'A Harald of no office'])
  assert.deepEqual(findPeople(pack, 'harald fairhair').map((found) => found.id), ['Q1'])
  assert.deepEqual(findPeople(pack, 'zoe palaiologina').map((found) => found.id), ['Q4'])
  assert.deepEqual(findPeople(pack, 'fairhair harald').map((found) => found.id), ['Q1'])
  assert.deepEqual(findPeople(pack, 'h'), [])
  assert.deepEqual(findPeople(pack, 'tutankhamun'), [])
  // The office that names them first is the realm's own, not a subordinate one.
  assert.equal(findPeople(pack, 'fairhair')[0].offices[0].label, 'Monarch of Norway')
})

test('the route carries a book person as it carries a Wikidata one', () => {
  const route = { view: 'lineage', lineagePerson: 'bible:tipnr:Israel@Gen.25.26-Rev' }
  assert.deepEqual(parseAppRoute(serializeAppRoute(route)), route)
})

test('a relation the source calls debated stays debated on the person', () => {
  const debated = indexBookPeople([{ corpusId: 'bible', graph: { nodes: [person('a', 'A'), person('b', 'B')], edges: [{ kind: 'parent-of', from: 'a', to: 'b', disputed: true }] } }])
  assert.equal(bookPerson(debated, 'b').parents[0].disputed, true)
  assert.equal(bookPerson(index, 'bible:tipnr:Israel').parents[0].disputed, undefined)
})

test('a book person in the graph carries their siblings, and their debated ties, so a graph can reach them', () => {
  const esau = bookTreeRecord(index, 'bible:tipnr:Esau')
  assert.deepEqual(esau.siblings, ['bible:tipnr:Israel'])
  assert.deepEqual([esau.parents, esau.children, esau.partners], [[], [], []])
  // Esau's only kin is a sibling: the graph still offers a way to him.
  assert.equal(placeGraph(new Map([[esau.id, esau]])).people[0].remaining.siblings, 1)
  assert.deepEqual(bookTreeRelatives(index, 'bible:tipnr:Esau', 'siblings', 0, 10).people.map((found) => found.id), ['bible:tipnr:Israel'])
  assert.equal(bookTreeRelatives(index, 'bible:tipnr:Esau', 'disputed', 0, 10), null)
  assert.equal(esau.disputed, undefined)
  const debated = indexBookPeople([{ corpusId: 'bible', graph: { nodes: [person('a', 'A'), person('b', 'B'), person('c', 'C')], edges: [{ kind: 'sibling-of', from: 'a', to: 'b', disputed: true }, { kind: 'parent-of', from: 'c', to: 'a' }] } }])
  assert.deepEqual(bookTreeRecord(debated, 'b').disputed, ['a'])
  assert.deepEqual(bookTreeRecord(debated, 'a').disputed, ['b'])
  assert.deepEqual(bookTreePeople(debated, ['a', 'nobody']).map((found) => found.id), ['a'])
})

test('a tenure of an office the pack does not hold does not stop a search', () => {
  const broken = { ...pack, tenures: [...pack.tenures, { person: 'Q3', office: 'O9' }] }
  assert.equal(findPeople(broken, 'no office')[0].offices[0].label, 'Office')
})

const refs = (prefix, count) => Array.from({ length: count }, (_, idx) => ({ address: `${prefix}:${idx + 1}` }))

test('Egil’s Saga Harold resolves to Harald Fairhair (Q206123) with full Line & family and Monarch of Norway reign', async () => {
  const bytes = readFileSync(LINEAGE_PACK_PATH)
  const sagaGraph = {
    nodes: [
      person('heimskringla:person:harald-fairhair', 'Harald Fairhair', {
        corpusId: 'historical-literature',
        workId: 'heimskringla',
        authorityIds: ['wikidata:Q206123'],
        corpusRefs: refs('heimskringla', 52),
      }),
      person('egils-saga:person:harold', 'Harold', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-harold', 48),
      }),
      person('egils-saga:person:harold-fairhair', 'Harold Fairhair', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-harold-fairhair', 4),
      }),
      person('egils-saga:person:harold-fair-hair', 'Harold Fair-hair', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-harold-fair-hair', 1),
      }),
      person('egils-saga:person:harold-shockhead', 'Harold Shockhead', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-harold-shockhead', 3),
      }),
      person('egils-saga:person:halfdan-swarthy', 'Halfdan Swarthy', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-halfdan', 3),
      }),
      person('egils-saga:person:eric', 'Eric', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-eric', 58),
      }),
      person('egils-saga:person:eric-england-s-warder', 'Eric England’s warder', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-king-eric', 16),
      }),
      person('egils-saga:person:eric-bloodaxe', 'Eric Bloodaxe', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        authorityIds: ['wikidata:Q213791'],
        corpusRefs: refs('egils-eric-bloodaxe', 4),
      }),
      person('egils-saga:person:hacon', 'Hacon', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-hacon', 17),
      }),
      person('egils-saga:person:hacon-athelstan', 'Hacon Athelstan', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('egils-hacon-athelstan', 2),
      }),
      person('egils-saga:person:edmund', 'Edmund', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        authorityIds: ['wikidata:Q381815'],
        corpusRefs: refs('egils-edmund', 1),
      }),
      person('eyrbyggja-saga:person:king-harald', 'King Harald', {
        corpusId: 'historical-literature',
        workId: 'eyrbyggja-saga',
        corpusRefs: refs('eyrbyggja-harald', 4),
      }),
      person('eyrbyggja-saga:person:harald', 'Harald', {
        corpusId: 'historical-literature',
        workId: 'eyrbyggja-saga',
        corpusRefs: refs('eyrbyggja-harald-bare', 2),
      }),
      person('faereyinga-saga:person:harold-fairhair', 'Harold Fairhair', {
        corpusId: 'historical-literature',
        workId: 'faereyinga-saga',
        corpusRefs: refs('faereyinga-harald', 1),
      }),
    ],
    edges: [],
  }

  const service = new LineageService(
    {
      readActiveManifest: async () => ({ sourceVersion: '2026-12-28.2' }),
      readInstalledAsset: async () => ({ bytes }),
    },
    {
      corpusGraph: async (corpusId) => (corpusId === 'historical-literature' ? sagaGraph : { nodes: [], edges: [] }),
    },
  )

  const harold = await service.bookPerson('egils-saga:person:harold')
  assert.ok(harold)
  assert.equal(harold.item, 'Q206123')
  assert.equal(harold.inPack, true)
  assert.equal(harold.hasTree, true)
  assert.equal(harold.treePerson, 'Q206123')
  assert.equal(harold.primaryHouse, 'Fairhair dynasty')
  assert.equal(harold.primaryOffice?.id, 'Q1294765')
  assert.equal(harold.primaryOffice?.label, 'Monarch of Norway')
  assert.ok(harold.wikidataKin.parents.some((p) => p.id === 'Q504932' && p.bookEntityId === 'egils-saga:person:halfdan-swarthy'))
  assert.ok(harold.wikidataKin.children.some((c) => c.id === 'Q213791' && c.bookEntityId === 'egils-saga:person:eric'))
  assert.ok(harold.wikidataKin.children.some((c) => c.id === 'Q314477' && c.bookEntityId === 'egils-saga:person:hacon'))
  assert.ok(harold.wikidataKin.partners.length > 0)

  // Every alias in Egil’s Saga still resolves individually when opened in Reading.
  for (const aliasId of ['egils-saga:person:harold-fairhair', 'egils-saga:person:harold-fair-hair', 'egils-saga:person:harold-shockhead']) {
    const alias = await service.bookPerson(aliasId)
    assert.equal(alias?.item, 'Q206123', `${aliasId} resolves to Harald Fairhair`)
    assert.equal(alias?.inPack, true)
  }

  // Mislinked Edmund in Egil’s Saga (Ch. 70: Athelstan’s brother Edmund I) overrides Q381815 -> Q190166.
  const edmund = await service.bookPerson('egils-saga:person:edmund')
  assert.equal(edmund?.item, 'Q190166')
  assert.equal(edmund?.inPack, true)
  assert.equal(edmund?.primaryHouse, 'House of Wessex')

  // Opening Harald Fairhair (Q206123) in Lineage & Reign Mode lists Heimskringla, Egil’s Saga,
  // Eyrbyggja Saga, and Færeyinga Saga — strictly ONE primary entry per work (no alias clutter!).
  const personView = await service.person('Q206123')
  assert.deepEqual(personView?.books, [
    { id: 'heimskringla:person:harald-fairhair', label: 'Harald Fairhair', workId: 'heimskringla', passages: 52 },
    { id: 'egils-saga:person:harold', label: 'Harold', workId: 'egils-saga', passages: 48 },
    { id: 'eyrbyggja-saga:person:king-harald', label: 'King Harald', workId: 'eyrbyggja-saga', passages: 4 },
    { id: 'faereyinga-saga:person:harold-fairhair', label: 'Harold Fairhair', workId: 'faereyinga-saga', passages: 1 },
  ])

  const reign = await service.reign({ personId: 'Q206123' })
  assert.ok(reign)
  assert.deepEqual(reign.books.map((book) => book.workId), ['heimskringla', 'egils-saga', 'eyrbyggja-saga', 'faereyinga-saga'])
  assert.equal(reign.books.find((book) => book.workId === 'egils-saga')?.id, 'egils-saga:person:harold')

  // Eric Bloodaxe deduplicates `eric` (58), `eric-england-s-warder` (16), and `eric-bloodaxe` (4) to `eric` (58).
  const ericBooks = await service.bookPeopleOf('Q213791')
  assert.deepEqual(ericBooks, [
    { id: 'egils-saga:person:eric', label: 'Eric', workId: 'egils-saga', passages: 58 },
  ])
})

test('bookPeopleOfItem keeps multi-item conflicts unclaimed and deduplicates same-work aliases cleanly', () => {
  const graph = {
    nodes: [
      // Conflicting authorityIds stay unclaimed even if node id is in reviewed links.
      person('egils-saga:person:harold', 'Harold', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        authorityIds: ['wikidata:Q206123', 'wikidata:Q182680'],
        corpusRefs: refs('h', 48),
      }),
      person('egils-saga:person:harold-fairhair', 'Harold Fairhair', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('hf', 4),
      }),
      person('egils-saga:person:harold-shockhead', 'Harold Shockhead', {
        corpusId: 'historical-literature',
        workId: 'egils-saga',
        corpusRefs: refs('hs', 3),
      }),
      person('early-lives-of-charlemagne:person:charles', 'Charles', {
        corpusId: 'historical-literature',
        workId: 'early-lives-of-charlemagne',
        corpusRefs: refs('c', 108),
      }),
      person('early-lives-of-charlemagne:person:great-charles', 'Great Charles', {
        corpusId: 'historical-literature',
        workId: 'early-lives-of-charlemagne',
        corpusRefs: refs('gc', 1),
      }),
      person('bandamanna-saga:person:harald-sigurdson', 'Harald Sigurdson', {
        corpusId: 'historical-literature',
        workId: 'bandamanna-saga',
        corpusRefs: refs('hsig', 1),
      }),
    ],
    edges: [],
  }
  const idx = indexBookPeople([{ corpusId: 'historical-literature', graph }])
  assert.equal(bookPerson(idx, 'egils-saga:person:harold')?.item, undefined)
  assert.deepEqual(bookPeopleOfItem(idx, 'Q206123'), [
    { id: 'egils-saga:person:harold-fairhair', label: 'Harold Fairhair', workId: 'egils-saga', passages: 4 },
  ])
  assert.deepEqual(bookPeopleOfItem(idx, 'Q3044'), [
    { id: 'early-lives-of-charlemagne:person:charles', label: 'Charles', workId: 'early-lives-of-charlemagne', passages: 108 },
  ])
  assert.equal(bookPerson(idx, 'bandamanna-saga:person:harald-sigurdson')?.item, 'Q203647')
})

test('every reviewed book-person Wikidata link exists in both the pinned work-names pack and the lineage pack', () => {
  const lineagePack = JSON.parse(gunzipSync(readFileSync(LINEAGE_PACK_PATH)).toString('utf8'))
  const workCache = new Map()
  const allEntries = [
    ...Object.entries(REVIEWED_BOOK_PERSON_ITEMS),
    ...Object.entries(REVIEWED_BOOK_PERSON_CORRECTIONS),
  ]
  assert.ok(allEntries.length >= 40)
  for (const [entityId, qid] of allEntries) {
    assert.ok(Object.hasOwn(lineagePack.people, qid), `QID ${qid} for ${entityId} must exist in wikidata-lineage pack`)
    const [workId, kind, key] = entityId.split(':')
    assert.equal(kind, 'person', `${entityId} must be a person entity`)
    if (!workCache.has(workId)) {
      const filePath = join(REPO_ROOT, 'reviewed-sources', 'work-names', `${workId}.names.json`)
      const workPack = JSON.parse(readFileSync(filePath, 'utf8'))
      workCache.set(workId, new Set(workPack.people.map((entry) => entry.key)))
    }
    assert.ok(workCache.get(workId).has(key), `entity ${entityId} must exist in reviewed-sources/work-names/${workId}.names.json`)
  }
})
