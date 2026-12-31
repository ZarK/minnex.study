// Coverage for the reference-anchors batch endpoint (GET /api/graph/reference-anchors): the quiet
// per-row "appears on the map" / "has a date" badges on reference lists and Study Lists. Mirrors
// tests/graph-entity-passages.test.mjs: the pure pieces (coveringDatedEvents in graph-service.mjs,
// parseAnchorRefs + resolveReferenceAnchors in reference-anchors.mjs) are exercised synthetically
// with service-shaped fixtures, the integrated composition runs
// against the real installed resources gated on MEMEX_STUDY_AUTHENTIC_DATA_ROOT, and the route's
// request validation runs against a real spawned server process (no installed data needed).

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { coveringDatedEvents, GraphService } from '../server/graph/graph-service.mjs'
import { ANCHOR_REFS_CAP, parseAnchorRefs, resolveReferenceAnchors } from '../server/graph/reference-anchors.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }

// ---------------------------------------------------------------------------
// Synthetic coveringDatedEvents tests exercise direct event citations.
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
const moses = {
  id: 'bible:tipnr:Moses@Exo.2.10-Rev',
  kind: 'person',
  label: 'Moses',
  corpusRefs: [
    { start: 'bible:osis:EXO.2.10', displayAddress: 'Exo.2.10' },
    { start: 'bible:osis:EXO.19.20', displayAddress: 'Exo.19.20' },
  ],
}

test('coveringDatedEvents maps a directly cited address to its event and leaves uncovered addresses absent', () => {
  const events = [{
    id: 'historical-event-1', kind: 'event', label: 'Rameses', participantIds: [], placeIds: [],
    temporalClaim: historicalClaim(1),
    corpusRefs: [{ start: 'bible:osis:EXO.12.37', end: 'bible:osis:EXO.12.37', displayAddress: 'Exo.12.37' }],
  }]
  const covered = coveringDatedEvents(['bible:osis:EXO.12.37', 'bible:osis:GEN.5.6'], [moses], events)
  assert.deepEqual(covered.get('bible:osis:EXO.12.37'), {
    id: 'historical-event-1',
    label: 'Rameses',
    year: -1445,
    timeLabel: '15th-13th century BCE (dating disputed)',
  })
  assert.equal(covered.has('bible:osis:GEN.5.6'), false, 'a genealogy-only verse stays honestly uncovered')
})

test('coveringDatedEvents expands an Odyssey cited line range, so a mid-range line is covered', () => {
  const events = [{
    id: 'historical-range-event-1', kind: 'event', label: 'Ithaca', participantIds: [], placeIds: [],
    temporalClaim: { id: 'ow-time-1', kind: 'range', axis: 'historical', startYear: -1187, endYear: -1177, label: 'c. 1188 BCE (departure)', confidence: 'disputed' },
    corpusRefs: [{
      start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
      end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.28',
    }],
  }]
  const covered = coveringDatedEvents(['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21'], [], events)
  assert.deepEqual(covered.get('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21'), {
    id: 'historical-range-event-1',
    label: 'Ithaca',
    year: -1187,
    timeLabel: 'c. 1188 BCE (departure)',
  })
})

test('coveringDatedEvents uses the first directly cited event in stored order', () => {
  const cites = (id, label, ordinal) => ({
    id,
    kind: 'event',
    label,
    participantIds: [],
    placeIds: [],
    temporalClaim: historicalClaim(ordinal),
    corpusRefs: [{
      start: 'bible:osis:EXO.19.20',
      end: 'bible:osis:EXO.19.20',
      displayAddress: 'Exo.19.20',
    }],
  })
  const participantOnly = {
    id: 'participant-only',
    kind: 'event',
    label: 'Uncited',
    participantIds: [moses.id],
    placeIds: [],
    temporalClaim: historicalClaim(1),
    corpusRefs: [],
  }
  const covered = coveringDatedEvents(
    ['bible:osis:EXO.19.20'],
    [moses],
    [participantOnly, cites('historical-event-9', 'First citation', 9), cites('historical-event-10', 'Second citation', 10)],
  )
  assert.equal(covered.get('bible:osis:EXO.19.20')?.id, 'historical-event-9')
})

test('coveringDatedEvents never covers from an undated, non-historical, or yearless claim, and falls back to endYear for the year', () => {
  const reference = [{ start: 'bible:osis:EXO.12.37', end: 'bible:osis:EXO.12.37', displayAddress: 'Exo.12.37' }]
  const covered = coveringDatedEvents(['bible:osis:EXO.12.37'], [], [
    { id: 'undated', kind: 'event', label: 'Undated', participantIds: [], placeIds: [], temporalClaim: null, corpusRefs: reference },
    {
      id: 'narrative', kind: 'event', label: 'Narrative-only', participantIds: [], placeIds: [],
      temporalClaim: { id: 'n-1', kind: 'range', axis: 'narrative-order', startYear: 5, endYear: 5, label: 'fifth station', confidence: 'disputed' },
      corpusRefs: reference,
    },
    {
      id: 'yearless', kind: 'event', label: 'Yearless', participantIds: [], placeIds: [],
      temporalClaim: { id: 'y-1', kind: 'range', axis: 'historical', label: 'sometime', confidence: 'disputed' },
      corpusRefs: reference,
    },
    {
      id: 'end-only', kind: 'event', label: 'End only', participantIds: [], placeIds: [],
      temporalClaim: { id: 'e-1', kind: 'range', axis: 'historical', endYear: -1250, label: 'by the 13th century BCE', confidence: 'disputed' },
      corpusRefs: reference,
    },
  ])
  assert.deepEqual(covered.get('bible:osis:EXO.12.37'), {
    id: 'end-only',
    label: 'End only',
    year: -1250,
    timeLabel: 'by the 13th century BCE',
  })
})

test('coveringDatedEvents answers an empty address list with an empty map', () => {
  assert.equal(coveringDatedEvents([], [moses], []).size, 0)
})

// ---------------------------------------------------------------------------
// parseAnchorRefs: the refs query-parameter grammar.
// ---------------------------------------------------------------------------

test('parseAnchorRefs splits on commas, trims, drops empties, and de-duplicates preserving order', () => {
  const parsed = parseAnchorRefs(' bible:osis:LUK.4.16 ,, bible:osis:EXO.12.37,bible:osis:LUK.4.16 ')
  assert.deepEqual(parsed, { ok: true, addresses: ['bible:osis:LUK.4.16', 'bible:osis:EXO.12.37'] })
})

test('parseAnchorRefs rejects an empty list and a list beyond the cap, and accepts exactly the cap', () => {
  assert.equal(parseAnchorRefs(',,,').ok, false)
  assert.equal(parseAnchorRefs('').ok, false)
  const atCap = Array.from({ length: ANCHOR_REFS_CAP }, (_, index) => `bible:osis:GEN.1.${index + 1}`)
  assert.equal(parseAnchorRefs(atCap.join(',')).ok, true)
  const overCap = [...atCap, 'bible:osis:GEN.2.1']
  const rejected = parseAnchorRefs(overCap.join(','))
  assert.equal(rejected.ok, false)
  assert.match(rejected.message, /at most 200/)
  // Duplicates collapse BEFORE the cap: 250 raw entries naming 2 addresses are fine.
  const repeated = Array.from({ length: 250 }, (_, index) => `bible:osis:GEN.1.${(index % 2) + 1}`)
  assert.deepEqual(parseAnchorRefs(repeated.join(',')), { ok: true, addresses: ['bible:osis:GEN.1.1', 'bible:osis:GEN.1.2'] })
})

// ---------------------------------------------------------------------------
// resolveReferenceAnchors: the composition contract over stub services -- honest empties, located
// places only, request order preserved.
// ---------------------------------------------------------------------------

test('resolveReferenceAnchors composes places and events per address, counting only located places', async () => {
  const placesByAddress = new Map([
    ['bible:osis:LUK.4.16', [
      { id: 'openbible:nazareth', label: 'Nazareth', geometry: { kind: 'point', coordinates: [35.3, 32.7] } },
      // A literary/unlocated place never counts toward "appears on the map".
      { id: 'openbible:unlocated', label: 'Somewhere debated', geometry: null },
    ]],
  ])
  const eventByAddress = new Map([
    ['bible:osis:LUK.4.16', { id: 'jesus-journeys-event-1', label: 'Nazareth', year: 27, timeLabel: 'c. 27 CE (ministry begins)' }],
  ])
  const anchors = await resolveReferenceAnchors({
    graphService: { datedEventsCovering: async (corpusId, addresses) => {
      assert.equal(corpusId, 'bible')
      assert.deepEqual(addresses, ['bible:osis:GEN.5.6', 'bible:osis:LUK.4.16'])
      return eventByAddress
    } },
    atlasService: { placesForReference: async (corpusId, address) => placesByAddress.get(address) ?? [] },
  }, 'bible', ['bible:osis:GEN.5.6', 'bible:osis:LUK.4.16'])
  assert.deepEqual(anchors, [
    { address: 'bible:osis:GEN.5.6', placeCount: 0 },
    {
      address: 'bible:osis:LUK.4.16',
      placeCount: 1,
      placeIds: ['openbible:nazareth'],
      event: { id: 'jesus-journeys-event-1', label: 'Nazareth', year: 27, timeLabel: 'c. 27 CE (ministry begins)' },
    },
  ])
  // The honest empty carries no placeIds/event keys at all -- absent, never null.
  assert.equal('placeIds' in anchors[0], false)
  assert.equal('event' in anchors[0], false)
})

test('resolveReferenceAnchors propagates the graph service\'s unknown-corpus rejection', async () => {
  const graph = new GraphService({ readActiveManifest: async () => null })
  await assert.rejects(
    resolveReferenceAnchors({ graphService: graph, atlasService: { placesForReference: async () => [] } }, 'iliad', ['x:1']),
    (error) => error?.resourceFailure?.code === 'unknown-corpus',
  )
})

// ---------------------------------------------------------------------------
// Authentic-gated composition tests: the integrated GraphService + AtlasService over the real
// installed STEPBible/OpenBible/Recogito/Pleiades resources, pinned to the same measured facts
// the live endpoint answers (verified by hand against the running server).
// ---------------------------------------------------------------------------

let cached = null
async function services() {
  if (!cached) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Reference-anchor coverage tests must not use the network.') },
    })
    await store.initialize({ deferInstalledValidation: true })
    cached = { graphService: new GraphService(store), atlasService: new AtlasService(store) }
  }
  return cached
}

test('Bible passage anchors keep installed places without authored dates', gate, async () => {
  const anchors = await resolveReferenceAnchors(await services(), 'bible', [
    'bible:osis:LUK.4.16',
    'bible:osis:EXO.12.37',
    'bible:osis:GEN.5.6',
  ])
  assert.deepEqual(anchors[0], {
    address: 'bible:osis:LUK.4.16',
    placeCount: 1,
    placeIds: ['openbible:af5884f'],
  })
  // Exodus 12:37 names two located places without assigning the passage a journey date.
  assert.deepEqual(anchors[1], {
    address: 'bible:osis:EXO.12.37',
    placeCount: 2,
    placeIds: ['openbible:a079b21', 'openbible:aa28709'],
  })
  // Seth's genealogy verse names no place: the honest empty shape has no placeIds or event.
  assert.deepEqual(anchors[2], { address: 'bible:osis:GEN.5.6', placeCount: 0 })
})

test('an Odyssey line keeps its located Recogito place without an authored date', gate, async () => {
  const anchors = await resolveReferenceAnchors(await services(), 'odyssey', [
    'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21',
    'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.19',
  ])
  assert.equal(anchors[0].address, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.21')
  assert.equal(anchors[0].placeCount, 1)
  assert.deepEqual(anchors[0].placeIds, ['0575a84f-cc93-48fb-bddd-a676e16139cd'])
  assert.equal('event' in anchors[0], false)
  // 9.19 carries person annotations only and therefore has no map or time anchor.
  assert.equal(anchors[1].placeCount, 0)
  assert.equal('placeIds' in anchors[1], false)
  assert.equal('event' in anchors[1], false)
})

// ---------------------------------------------------------------------------
// Route validation over a real spawned server (no installed data required): parameter problems are
// 400 invalid-shape before any service work, an unknown corpus is the sibling routes' 404, and a
// known-but-uninstalled corpus answers the honest empty anchor per address.
// ---------------------------------------------------------------------------

test('GET /api/graph/reference-anchors validates corpus/refs, rejects unknown corpora, and answers honest empties uninstalled', async (context) => {
  const port = await availablePort()
  const applicationData = await mkdtemp(join(tmpdir(), 'memex-reference-anchors-test-'))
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

  const missingParams = await fetch(`http://127.0.0.1:${port}/api/graph/reference-anchors?corpus=bible`, { headers: { cookie } })
  assert.equal(missingParams.status, 400)
  assert.equal((await missingParams.json()).error.code, 'invalid-shape')

  const emptyRefs = await fetch(`http://127.0.0.1:${port}/api/graph/reference-anchors?corpus=bible&refs=${encodeURIComponent(',,,')}`, { headers: { cookie } })
  assert.equal(emptyRefs.status, 400)
  assert.equal((await emptyRefs.json()).error.code, 'invalid-shape')

  const overCap = Array.from({ length: 201 }, (_, index) => `bible:osis:GEN.1.${index + 1}`).join(',')
  const tooMany = await fetch(`http://127.0.0.1:${port}/api/graph/reference-anchors?corpus=bible&refs=${encodeURIComponent(overCap)}`, { headers: { cookie } })
  assert.equal(tooMany.status, 400)
  assert.equal((await tooMany.json()).error.code, 'invalid-shape')

  const unknownCorpus = await fetch(`http://127.0.0.1:${port}/api/graph/reference-anchors?corpus=iliad&refs=${encodeURIComponent('x:1')}`, { headers: { cookie } })
  assert.equal(unknownCorpus.status, 404)
  assert.equal((await unknownCorpus.json()).error.code, 'unknown-corpus')

  // A known corpus with nothing installed: every address is the honest empty anchor -- never an
  // error, never an invented anchor.
  const uninstalled = await fetch(`http://127.0.0.1:${port}/api/graph/reference-anchors?corpus=bible&refs=${encodeURIComponent('bible:osis:LUK.4.16')}`, { headers: { cookie } })
  assert.equal(uninstalled.status, 200)
  assert.deepEqual(await uninstalled.json(), { anchors: [{ address: 'bible:osis:LUK.4.16', placeCount: 0 }] })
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
