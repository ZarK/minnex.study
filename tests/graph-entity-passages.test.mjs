// Coverage for the entity-passages view (GraphService#entityPassages + the /api/graph/
// entity-passages route in server/study-server.mjs): tap a person or place in the reading text ->
// every passage that mentions them -> open them on the atlas. Mirrors tests/graph-service.test.mjs:
// the pure payload assembly (buildEntityPassages) is exercised synthetically, and the integrated
// service runs against the real installed
// resources gated on MEMEX_STUDY_AUTHENTIC_DATA_ROOT, and the route's request validation runs
// against a real spawned server process (tests/study-server.test.mjs's spawn pattern -- no
// installed data needed, since a missing id must 400 and an unknown id must 404 either way).

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { addressSortKey, buildBookOrderIndex } from '../server/corpus/bible-adapter.mjs'
import { buildEntityPassages, expandReferenceAddresses, GraphService } from '../server/graph/graph-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }
const bibleBookOrder = buildBookOrderIndex(releaseResourceCatalog)

function compareKeys(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index] === right[index]) continue
    return (left[index] ?? -Infinity) - (right[index] ?? -Infinity)
  }
  return 0
}

// ---------------------------------------------------------------------------
// Synthetic buildEntityPassages tests use the same node, reference, and event shapes as the service.
// ---------------------------------------------------------------------------

function historicalClaim(ordinal) {
  return {
    id: `exo-time-${ordinal}`,
    kind: 'range',
    axis: 'historical',
    startYear: -1445,
    endYear: -1249,
    narrativeIndex: ordinal,
    label: '15th-13th century BCE (dating disputed)',
    confidence: 'disputed',
  }
}

test('buildEntityPassages keeps the node\'s corpusRefs in stored order, de-duplicated by address, carrying each displayAddress', () => {
  const node = {
    id: 'bible:tipnr:God@Gen.1.1',
    kind: 'person',
    label: 'God',
    corpusId: 'bible',
    corpusRefs: [
      { start: 'bible:osis:GEN.1.1', displayAddress: 'Gen.1.1' },
      { start: 'bible:osis:GEN.1.3', displayAddress: 'Gen.1.3' },
      // TIPNR can attest one verse under split display forms (e.g. Exo.2.15a) -- one row, not two.
      { start: 'bible:osis:GEN.1.1', displayAddress: 'Gen.1.1b' },
      { start: 'bible:osis:GEN.1.4', displayAddress: 'Gen.1.4' },
    ],
  }
  const result = buildEntityPassages(node, 'bible', [])
  assert.deepEqual(result.references, [
    { address: 'bible:osis:GEN.1.1', displayAddress: 'Gen.1.1' },
    { address: 'bible:osis:GEN.1.3', displayAddress: 'Gen.1.3' },
    { address: 'bible:osis:GEN.1.4', displayAddress: 'Gen.1.4' },
  ])
  assert.deepEqual(result.counts, { references: 3, datedEvents: 0 })
})

test('buildEntityPassages dates only passages directly cited by a historical event', () => {
  const node = {
    id: 'bible:tipnr:Moses@Exo.2.10-Rev',
    kind: 'person',
    label: 'Moses',
    corpusId: 'bible',
    corpusRefs: [{ start: 'bible:osis:EXO.12.37', displayAddress: 'Exo.12.37' }],
  }
  const events = [
    {
      id: 'historical-event-with-participant',
      kind: 'event',
      label: 'Uncited event',
      participantIds: [node.id],
      placeIds: [],
      temporalClaim: historicalClaim(1),
      corpusRefs: [],
    },
    {
      id: 'historical-event-with-citation',
      kind: 'event',
      label: 'Cited event',
      participantIds: [],
      placeIds: ['openbible:succoth'],
      temporalClaim: historicalClaim(2),
      corpusRefs: [
        { start: 'bible:osis:EXO.12.37', displayAddress: 'Exo.12.37' },
        { start: 'bible:osis:EXO.12.37', displayAddress: 'Exo.12.37' },
      ],
    },
  ]
  const result = buildEntityPassages(node, 'bible', events)
  assert.deepEqual(result.datedEvents, [{
    id: 'historical-event-with-citation',
    label: 'Cited event',
    timeLabel: '15th-13th century BCE (dating disputed)',
    startYear: -1445,
    endYear: -1249,
    addresses: ['bible:osis:EXO.12.37'],
    placeIds: ['openbible:succoth'],
  }])
  assert.deepEqual(result.counts, { references: 1, datedEvents: 1 })
})

test('buildEntityPassages carries a machine-generated description flagged, and derives corpusId from the node (graph fallback)', () => {
  const flagged = buildEntityPassages({
    id: 'bible:tipnr:Moses@Exo.2.10-Rev', kind: 'person', label: 'Moses', corpusId: 'bible', corpusRefs: [],
    summary: 'Moses was a prophet whom God used to lead Israel out of slavery in Egypt and give them the law.',
    generatedBy: 'machine',
  }, 'bible', [])
  assert.equal(flagged.entity.description?.startsWith('Moses was a prophet'), true)
  assert.equal(flagged.entity.generatedBy, 'machine', 'a machine-generated description keeps its flag (spec 6.3)')

  // A curated group node carries no corpusId of its own -- the graph's corpus fills it in -- and
  // no summary, so description is omitted entirely, never null/undefined.
  const group = buildEntityPassages({ id: 'odyssey-suitors', kind: 'group', label: 'The suitors of Penelope', corpusRefs: [] }, 'odyssey', [])
  assert.deepEqual(group.entity, { id: 'odyssey-suitors', label: 'The suitors of Penelope', kind: 'group', corpusId: 'odyssey', workId: 'odyssey' })
  assert.equal('description' in group.entity, false)
})

test('expandReferenceAddresses enumerates a same-book cited line range and falls back to the start address alone for anything else', () => {
  // A single-unit reference (or one with no end) is itself.
  assert.deepEqual(expandReferenceAddresses({ start: 'bible:osis:EXO.12.37', end: 'bible:osis:EXO.12.37' }), ['bible:osis:EXO.12.37'])
  assert.deepEqual(expandReferenceAddresses({ start: 'bible:osis:EXO.12.37' }), ['bible:osis:EXO.12.37'])
  // An Odyssey book.line range expands to every cited line -- the citation covers them all.
  assert.deepEqual(
    expandReferenceAddresses({
      start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
      end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21',
    }),
    [
      'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
      'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.20',
      'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21',
    ],
  )
  // Cross-book, non-numeric, inverted, or absurdly long ranges never guess an expansion.
  assert.deepEqual(
    expandReferenceAddresses({
      start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
      end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:10.5',
    }),
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19'],
  )
  assert.deepEqual(
    expandReferenceAddresses({ start: 'bible:osis:EXO.14.21', end: 'bible:osis:EXO.14.22' }),
    ['bible:osis:EXO.14.21'],
    'the OSIS BOOK.C.V tail is not the bare numeric book.line grammar, so it is never expanded',
  )
  assert.deepEqual(
    expandReferenceAddresses({
      start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21',
      end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
    }),
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21'],
  )
  assert.deepEqual(expandReferenceAddresses({}), [])
})

test('GraphService.entityPassages resolves an unknown id to null (the route\'s 404), including when no corpus is installed', async () => {
  // A store with no active manifests: every corpus is honestly the empty graph, so no node can
  // match and the answer is null -- never an empty payload masquerading as a real entity.
  const graph = new GraphService({ readActiveManifest: async () => null })
  assert.equal(await graph.entityPassages('bible:tipnr:NotARealFigure@Gen.1.1'), null)
})

// ---------------------------------------------------------------------------
// Authentic-gated service tests: the integrated GraphService over the real installed STEPBible
// TIPNR and Recogito resources, pinned to the same measured facts the other graph tests use
// (Moses is 'bible:tipnr:Moses@Exo.2.10-Rev' per tests/graph-service.test.mjs's listEntities pin).
// ---------------------------------------------------------------------------

let cached = null
let cachedAtlas = null
async function graphService() {
  if (!cached) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Graph coverage tests must not use the network.') },
    })
    await store.initialize({ deferInstalledValidation: true })
    cached = new GraphService(store)
    cachedAtlas = new AtlasService(store)
  }
  return cached
}

test('Moses returns his full TIPNR reference list in stored order with no duplicate addresses', gate, async () => {
  const graph = await graphService()
  const result = await graph.entityPassages('bible:tipnr:Moses@Exo.2.10-Rev')
  assert.ok(result, 'the pinned Moses node resolves')
  assert.equal(result.entity.id, 'bible:tipnr:Moses@Exo.2.10-Rev')
  assert.equal(result.entity.label, 'Moses')
  assert.equal(result.entity.kind, 'person')
  assert.equal(result.entity.corpusId, 'bible')
  assert.equal(result.entity.generatedBy, 'machine', 'the TIPNR AI description stays flagged')

  // 786 TIPNR references plus 29 deuterocanonical ones contributed by the installed
  // collective editions (the graph layers per-edition references onto the node).
  assert.equal(result.counts.references, 815, 'every attested TIPNR verse reference is present')
  assert.equal(result.references.length, result.counts.references)
  assert.deepEqual(result.references[0], { address: 'bible:osis:EXO.2.10', displayAddress: 'Exodus 2:10' })
  assert.deepEqual(result.references.at(-1), { address: 'bible:osis:REV.15.3', displayAddress: 'Revelation 15:3' })
  const addresses = result.references.map((reference) => reference.address)
  assert.equal(new Set(addresses).size, addresses.length, 'no address appears twice')

  // Stored (canonical) order: the list matches the node's own corpusRefs, first occurrence wins.
  const scope = await graph.nodesAndEdgesForNode('bible:tipnr:Moses@Exo.2.10-Rev', { depth: 1, cap: 1 })
  const node = scope.nodes.find((candidate) => candidate.id === 'bible:tipnr:Moses@Exo.2.10-Rev')
  const canonical = []
  for (const reference of node.corpusRefs) {
    if (!canonical.includes(reference.start)) canonical.push(reference.start)
  }
  assert.deepEqual(addresses, canonical)
  for (let index = 1; index < addresses.length; index += 1) {
    assert.ok(compareKeys(
      addressSortKey(addresses[index - 1], bibleBookOrder),
      addressSortKey(addresses[index], bibleBookOrder),
    ) <= 0, `${addresses[index - 1]} must not follow ${addresses[index]}`)
  }
})

test('Abraham first appears in Genesis 11 and his passages and places follow reading order', gate, async () => {
  const graph = await graphService()
  const directory = await graph.listEntities('bible', { query: 'Abraham', kind: 'person', cap: 5 })
  assert.equal(directory.entities.find((entity) => entity.label === 'Abraham')?.anchor, 'Genesis 11:26')
  const result = await graph.entityPassages('bible:tipnr:Abraham@Gen.11.26-1Pe')
  assert.ok(result)
  assert.deepEqual(result.references[0], {
    address: 'bible:osis:GEN.11.26',
    displayAddress: 'Genesis 11:26',
  })

  const addresses = result.references.map((reference) => reference.address)
  for (let index = 1; index < addresses.length; index += 1) {
    assert.ok(compareKeys(
      addressSortKey(addresses[index - 1], bibleBookOrder),
      addressSortKey(addresses[index], bibleBookOrder),
    ) <= 0, `${addresses[index - 1]} must not follow ${addresses[index]}`)
  }

  const firstPlaceIndex = new Map()
  for (const [index, reference] of result.references.entries()) {
    const places = await cachedAtlas.placesForReference('bible', reference.address)
    for (const place of places) {
      if (/\bUr\b/iu.test(place.label) && !firstPlaceIndex.has('Ur')) firstPlaceIndex.set('Ur', index)
      if (/Sodom/iu.test(place.label) && !firstPlaceIndex.has('Sodom')) firstPlaceIndex.set('Sodom', index)
    }
    if (firstPlaceIndex.size === 2) break
  }
  assert.ok(firstPlaceIndex.get('Ur') < firstPlaceIndex.get('Sodom'))
})

test('Jesus, Moses, and Paul do not receive dates from their passages', gate, async () => {
  const graph = await graphService()
  for (const label of ['Jesus', 'Moses', 'Paul']) {
    const matches = await graph.listEntities('bible', { query: label, kind: 'person', cap: 20 })
    const entity = matches.entities.find((candidate) => candidate.label === label)
    assert.ok(entity, `${label} must resolve from the installed graph`)
    const passages = await graph.entityPassages(entity.id)
    assert.deepEqual(passages.datedEvents, [], `${label} must have no passage date`)
    assert.equal(passages.counts.datedEvents, 0)
  }
})

test('Odysseus returns his Recogito references without authored dates', gate, async () => {
  const graph = await graphService()
  const result = await graph.entityPassages('odyssey:person:odysseus')
  assert.ok(result, 'the Odysseus node resolves')
  assert.equal(result.entity.corpusId, 'odyssey')
  assert.equal(result.counts.references, 598, 'every annotated Odyssey line reference is present')
  assert.deepEqual(result.references[0], {
    address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.21',
    displayAddress: 'Book 1, line 21',
  })
  assert.deepEqual(result.datedEvents, [])
  assert.equal(result.counts.datedEvents, 0)
})

test('an unknown id resolves to null against the real installed store too', gate, async () => {
  const graph = await graphService()
  assert.equal(await graph.entityPassages('bible:tipnr:NotARealFigure@Gen.1.1'), null)
})

// ---------------------------------------------------------------------------
// Route validation over a real spawned server (no installed data required): a missing id is a 400
// invalid-shape before any service work, and an unknown id is a 404 not-found.
// ---------------------------------------------------------------------------

test('GET /api/graph/entity-passages validates id (400) and answers 404 for an unknown entity', async (context) => {
  const port = await availablePort()
  const applicationData = await mkdtemp(join(tmpdir(), 'memex-entity-passages-test-'))
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: resolve('.'),
    env: studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData, PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  await waitForServer(child, port, errors)
  const cookie = await studyCookie(`http://127.0.0.1:${port}`, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))

  const missingId = await fetch(`http://127.0.0.1:${port}/api/graph/entity-passages`, { headers: { cookie } })
  assert.equal(missingId.status, 400)
  assert.equal((await missingId.json()).error.code, 'invalid-shape')

  const unknown = await fetch(`http://127.0.0.1:${port}/api/graph/entity-passages?id=${encodeURIComponent('bible:tipnr:NotARealFigure@Gen.1.1')}`, { headers: { cookie } })
  assert.equal(unknown.status, 404)
  assert.equal((await unknown.json()).error.code, 'not-found')

  const events = await fetch(`http://127.0.0.1:${port}/api/graph/events?corpus=bible`, { headers: { cookie } })
  assert.equal(events.status, 200)
  assert.deepEqual(await events.json(), { events: [] })
})

async function availablePort() {
  const server = createServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolveClose) => server.close(resolveClose))
  return port
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}

test('buildEntityPassages carries the node\'s narrative era into the entity payload, and omits it when the node has none', () => {
  const era = { label: 'the New Testament era', startYear: -4, endYear: 100, timeLabel: 'c. 5 BCE-100 CE' }
  const withEra = buildEntityPassages({
    id: 'bible:tipnr:John@Mat.3.1-Act',
    kind: 'person',
    label: 'John',
    corpusId: 'bible',
    corpusRefs: [{ start: 'bible:osis:MAT.3.1', displayAddress: 'Mat.3.1' }],
    era,
  }, 'bible', [])
  assert.deepEqual(withEra.entity.era, era)
  const withoutEra = buildEntityPassages({
    id: 'bible:tipnr:Adam@Gen.2.19',
    kind: 'person',
    label: 'Adam',
    corpusId: 'bible',
    corpusRefs: [{ start: 'bible:osis:GEN.2.19', displayAddress: 'Gen.2.19' }],
  }, 'bible', [])
  assert.equal(withoutEra.entity.era, undefined)
})
