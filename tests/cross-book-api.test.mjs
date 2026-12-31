// Integration & contract tests for cross-book person lookup across GraphService,
// GET /api/graph/entity-cross-book, the client graph API & hook, and the Person Inspector UI.
// Exercises dynamic install/uninstall transitions, markResourcesDirty cache invalidation,
// anomalous QID stripping, HTTP route validation, and base-path/UI contracts with zero network
// dependence.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

import { registerCorpus, unregisterCorpus } from '../server/corpus/corpus-registry.mjs'
import { CROSS_BOOK_PEOPLE_FORMAT, clearCrossBookPeopleCache } from '../server/graph/cross-book-people.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

function makeRefs(workId, count) {
  return Array.from({ length: count }, (_, index) => ({
    corpusId: 'cross-book-test',
    editionId: `${workId}-ed`,
    start: `${workId}:p.${index + 1}`,
    end: `${workId}:p.${index + 1}`,
    displayAddress: `Paragraph ${index + 1}`,
  }))
}

function makePersonNode(id, workId, label, passageCount, extra = {}) {
  return {
    id,
    kind: 'person',
    label,
    corpusId: 'cross-book-test',
    workId,
    corpusRefs: makeRefs(workId, passageCount),
    groupIds: [],
    provenance: [{ id: 'test-pack', label: 'Test pack', kind: 'test' }],
    alternatives: [],
    ...extra,
  }
}

// A lightweight dynamic test corpus whose graph reflects whichever real catalog resources are
// currently active in the mock resourceStore.
const TEST_CORPUS_ID = 'cross-book-test'
const TEST_RESOURCE_IDS = [
  'early-lives-of-charlemagne',
  'vicomte-de-bragelonne',
  'asser-life-of-alfred',
  'noli-me-tangere',
  'el-filibusterismo',
]

const noopAdapter = {
  editionsMetadata: () => [],
  parseEdition: () => ({}),
  tableOfContents: () => [],
  parseAddress: () => null,
  toCanonicalAddress: () => '',
  describeScope: () => '',
  expandScope: (scope) => ({ scope, focus: null }),
  navigationContext: () => null,
  readAllUnits: () => [],
  resolveQuery: () => ({ ok: false }),
}

registerCorpus({
  id: TEST_CORPUS_ID,
  label: 'Cross-book test corpus',
  scheme: 'cross-test',
  adapter: noopAdapter,
  collectUnits: () => ({ units: [] }),
  align: async () => [],
  graph: {
    resourceIds: TEST_RESOURCE_IDS,
    build: async (resourceStore) => {
      const nodes = []
      for (const resourceId of TEST_RESOURCE_IDS) {
        const manifest = await resourceStore.readActiveManifest(resourceId).catch(() => null)
        if (!manifest) continue
        const resourceNodes = resourceStore.nodesByResource?.get(resourceId) ?? []
        nodes.push(...resourceNodes)
      }
      return { nodes, edges: [], groups: [], memberships: [], events: [], warnings: [] }
    },
  },
})
after(() => {
  unregisterCorpus(TEST_CORPUS_ID)
  clearCrossBookPeopleCache()
})

function buildSyntheticPack() {
  return {
    format: CROSS_BOOK_PEOPLE_FORMAT,
    generatedAt: '2026-12-27T12:00:00Z',
    sources: { workNamesCount: 5, hasBible: false, hasLineage: true, hasOdyssey: false },
    stats: {
      clusters: 2,
      members: 7,
      byBasis: { wikidata: 1, 'bible-wikidata': 0, cycle: 1, 'verified-name': 0 },
      anomaliesFlagged: 1,
    },
    clusters: [
      {
        id: 'cross:wikidata:Q3044',
        label: 'Charlemagne',
        qid: 'Q3044',
        basis: 'wikidata',
        members: [
          {
            entityId: 'early-lives-of-charlemagne:person:charlemagne',
            corpusId: TEST_CORPUS_ID,
            workId: 'early-lives-of-charlemagne',
            resourceId: 'early-lives-of-charlemagne',
            label: 'Charlemagne',
            matchMethod: 'qid',
          },
          {
            entityId: 'early-lives-of-charlemagne:person:charles-the-great',
            corpusId: TEST_CORPUS_ID,
            workId: 'early-lives-of-charlemagne',
            resourceId: 'early-lives-of-charlemagne',
            label: 'Charles the Great',
            matchMethod: 'qid',
          },
          {
            entityId: 'vicomte-de-bragelonne:person:charlemagne',
            corpusId: TEST_CORPUS_ID,
            workId: 'vicomte-de-bragelonne',
            resourceId: 'vicomte-de-bragelonne',
            label: 'Charlemagne',
            matchMethod: 'qid',
          },
          {
            entityId: 'asser-life-of-alfred:person:charlemagne',
            corpusId: TEST_CORPUS_ID,
            workId: 'asser-life-of-alfred',
            resourceId: 'asser-life-of-alfred',
            label: 'Charlemagne',
            matchMethod: 'qid',
          },
          {
            entityId: 'asser-life-of-alfred:person:king-charles',
            corpusId: TEST_CORPUS_ID,
            workId: 'asser-life-of-alfred',
            resourceId: 'asser-life-of-alfred',
            label: 'King Charles',
            matchMethod: 'verified-name-era',
          },
        ],
      },
      {
        id: 'cross:cycle:rizal-novels:crisostomo-ibarra-simoun',
        label: 'Crisóstomo Ibarra / Simoun',
        basis: 'cycle',
        cycleId: 'rizal-novels',
        members: [
          {
            entityId: 'noli-me-tangere:person:crisostomo-ibarra',
            corpusId: TEST_CORPUS_ID,
            workId: 'noli-me-tangere',
            resourceId: 'noli-me-tangere',
            label: 'Crisostomo Ibarra',
            matchMethod: 'cycle-alias',
          },
          {
            entityId: 'el-filibusterismo:person:simoun',
            corpusId: TEST_CORPUS_ID,
            workId: 'el-filibusterismo',
            resourceId: 'el-filibusterismo',
            label: 'Simoun',
            matchMethod: 'cycle-alias',
          },
        ],
      },
    ],
    anomalies: [
      {
        entityId: 'early-lives-of-charlemagne:person:bad-stub',
        workId: 'early-lives-of-charlemagne',
        label: 'Bad Stub',
        qid: 'Q115921725',
        reason: 'unverified-wikidata-stub',
        detail: 'Wikidata item Q115921725 has 0 sitelinks and no lifespan dates',
      },
    ],
  }
}

test('GraphService.entityCrossBook updates dynamically across install, uninstall, and markResourcesDirty transitions', async (context) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-cross-book-api-'))
  context.after(async () => {
    clearCrossBookPeopleCache()
    await rm(tempDir, { recursive: true, force: true })
  })

  const packPath = join(tempDir, 'cross-book-people.json')
  await writeFile(packPath, JSON.stringify(buildSyntheticPack()), 'utf8')

  let versionCounter = 1
  const installedVersions = new Map([['early-lives-of-charlemagne', `v${versionCounter}`]])
  const nodesByResource = new Map([
    ['early-lives-of-charlemagne', [
      makePersonNode('early-lives-of-charlemagne:person:charlemagne', 'early-lives-of-charlemagne', 'Charlemagne', 24),
      makePersonNode('early-lives-of-charlemagne:person:charles-the-great', 'early-lives-of-charlemagne', 'Charles the Great', 5),
      makePersonNode('early-lives-of-charlemagne:person:bad-stub', 'early-lives-of-charlemagne', 'Bad Stub', 3, {
        authorityIds: ['wikidata:Q115921725'],
      }),
    ]],
    ['vicomte-de-bragelonne', [
      makePersonNode('vicomte-de-bragelonne:person:charlemagne', 'vicomte-de-bragelonne', 'Charlemagne', 48),
    ]],
    ['asser-life-of-alfred', [
      makePersonNode('asser-life-of-alfred:person:charlemagne', 'asser-life-of-alfred', 'Charlemagne', 120),
      makePersonNode('asser-life-of-alfred:person:king-charles', 'asser-life-of-alfred', 'King Charles', 4),
    ]],
    ['noli-me-tangere', [
      makePersonNode('noli-me-tangere:person:crisostomo-ibarra', 'noli-me-tangere', 'Crisostomo Ibarra', 95),
    ]],
    ['el-filibusterismo', [
      makePersonNode('el-filibusterismo:person:simoun', 'el-filibusterismo', 'Simoun', 215),
    ]],
  ])

  const dynamicStore = {
    nodesByResource,
    async readActiveManifest(resourceId) {
      const sourceVersion = installedVersions.get(resourceId)
      return sourceVersion ? { resourceId, sourceVersion } : null
    },
  }

  const graphService = new GraphService(dynamicStore, { crossBookPeoplePath: packPath })

  // 1. ONLY 1 book installed -> installed: [], available: [Asser, Vicomte] (zero ghost links, zero same-work echo)
  const oneBook = await graphService.entityCrossBook('early-lives-of-charlemagne:person:charlemagne')
  assert.deepEqual(oneBook.cluster, {
    id: 'cross:wikidata:Q3044',
    label: 'Charlemagne',
    basis: 'wikidata',
    qid: 'Q3044',
  })
  assert.deepEqual(oneBook.installed, [])
  assert.equal(oneBook.available.length, 2)
  assert.deepEqual(oneBook.available.map((entry) => ({
    workId: entry.workId,
    workTitle: entry.workTitle,
    resourceId: entry.resourceId,
    label: entry.label,
    hasPassageCount: 'passageCount' in entry,
  })), [
    {
      workId: 'asser-life-of-alfred',
      workTitle: 'Asser’s Life of King Alfred',
      resourceId: 'asser-life-of-alfred',
      label: 'Charlemagne',
      hasPassageCount: false,
    },
    {
      workId: 'vicomte-de-bragelonne',
      workTitle: 'The Vicomte de Bragelonne',
      resourceId: 'vicomte-de-bragelonne',
      label: 'Charlemagne',
      hasPassageCount: false,
    },
  ])

  // 2. Install 2nd book (`vicomte-de-bragelonne`) + markResourcesDirty -> installed populates with live passageCount, available shrinks by 1
  versionCounter += 1
  installedVersions.set('vicomte-de-bragelonne', `v${versionCounter}`)
  graphService.markResourcesDirty()

  const twoBooks = await graphService.entityCrossBook('early-lives-of-charlemagne:person:charlemagne')
  assert.deepEqual(twoBooks.installed, [
    {
      entityId: 'vicomte-de-bragelonne:person:charlemagne',
      corpusId: TEST_CORPUS_ID,
      workId: 'vicomte-de-bragelonne',
      workTitle: 'The Vicomte de Bragelonne',
      label: 'Charlemagne',
      passageCount: 48,
      matchMethod: 'qid',
    },
  ])
  assert.deepEqual(twoBooks.available.map((entry) => entry.resourceId), ['asser-life-of-alfred'])

  // 3. Install 3rd book (`asser-life-of-alfred`, 2 alias nodes with 120 vs 4 passages) -> sorted by passageCount desc, primary node chosen
  versionCounter += 1
  installedVersions.set('asser-life-of-alfred', `v${versionCounter}`)
  graphService.markResourcesDirty()

  const threeBooks = await graphService.entityCrossBook('early-lives-of-charlemagne:person:charlemagne')
  assert.deepEqual(threeBooks.installed.map((entry) => ({
    entityId: entry.entityId,
    workTitle: entry.workTitle,
    passageCount: entry.passageCount,
  })), [
    {
      entityId: 'asser-life-of-alfred:person:charlemagne',
      workTitle: 'Asser’s Life of King Alfred',
      passageCount: 120,
    },
    {
      entityId: 'vicomte-de-bragelonne:person:charlemagne',
      workTitle: 'The Vicomte de Bragelonne',
      passageCount: 48,
    },
  ])
  assert.deepEqual(threeBooks.available, [])

  // 4. Uninstall `vicomte-de-bragelonne` + markResourcesDirty -> immediately drops back from installed to available
  installedVersions.delete('vicomte-de-bragelonne')
  graphService.markResourcesDirty()

  const afterUninstall = await graphService.entityCrossBook('early-lives-of-charlemagne:person:charlemagne')
  assert.deepEqual(afterUninstall.installed.map((entry) => entry.workId), ['asser-life-of-alfred'])
  assert.deepEqual(afterUninstall.available.map((entry) => entry.resourceId), ['vicomte-de-bragelonne'])

  // 5. Resource installed on disk, but the exact entityId is absent from its loaded graph -> zero ghost link AND not falsely listed as available
  versionCounter += 1
  installedVersions.set('vicomte-de-bragelonne', `v${versionCounter}`)
  nodesByResource.set('vicomte-de-bragelonne', [])
  graphService.markResourcesDirty()

  const missingNode = await graphService.entityCrossBook('early-lives-of-charlemagne:person:charlemagne')
  assert.deepEqual(missingNode.installed.map((entry) => entry.workId), ['asser-life-of-alfred'])
  assert.deepEqual(missingNode.available, [])

  // 6. Cross-book cycle alias (`Crisostomo Ibarra` -> `Simoun`)
  versionCounter += 1
  installedVersions.set('noli-me-tangere', `v${versionCounter}`)
  installedVersions.set('el-filibusterismo', `v${versionCounter}`)
  graphService.markResourcesDirty()

  const rizal = await graphService.entityCrossBook('noli-me-tangere:person:crisostomo-ibarra')
  assert.equal(rizal.cluster?.basis, 'cycle')
  assert.equal(rizal.cluster?.cycleId, 'rizal-novels')
  assert.deepEqual(rizal.installed, [
    {
      entityId: 'el-filibusterismo:person:simoun',
      corpusId: TEST_CORPUS_ID,
      workId: 'el-filibusterismo',
      workTitle: 'El Filibusterismo',
      label: 'Simoun',
      passageCount: 215,
      matchMethod: 'cycle-alias',
    },
  ])
  assert.deepEqual(rizal.available, [])

  // 7. Known-anomalous QID is surfaced on entityCrossBook AND stripped from node.authorityIds in graph scopes
  const anomalousCrossBook = await graphService.entityCrossBook('early-lives-of-charlemagne:person:bad-stub')
  assert.equal(anomalousCrossBook.cluster, null)
  assert.deepEqual(anomalousCrossBook.installed, [])
  assert.deepEqual(anomalousCrossBook.available, [])
  assert.equal(anomalousCrossBook.anomalousQid?.qid, 'Q115921725')
  assert.equal(anomalousCrossBook.anomalousQid?.reason, 'unverified-wikidata-stub')

  const badStubScope = await graphService.nodesAndEdgesForNode('early-lives-of-charlemagne:person:bad-stub')
  assert.equal(badStubScope.nodes.length, 1)
  assert.equal(badStubScope.nodes[0].authorityIds, undefined, 'anomalous QID stub must be stripped from returned node metadata')
})

test('GraphService.entityCrossBook degrades gracefully when crossBookPeoplePath is absent and reads real pack cleanly', async () => {
  const emptyStore = { readActiveManifest: async () => null }
  const missingPackService = new GraphService(emptyStore, {
    crossBookPeoplePath: join(tmpdir(), 'minnex-does-not-exist-cross-book.json'),
  })
  assert.deepEqual(await missingPackService.entityCrossBook('early-lives-of-charlemagne:person:great-charles'), {
    cluster: null,
    installed: [],
    available: [],
  })

  // Default path loads reviewed-sources/cross-book-people.json cleanly.
  const realPackService = new GraphService(emptyStore)
  const charlemagne = await realPackService.entityCrossBook('early-lives-of-charlemagne:person:great-charles')
  assert.equal(charlemagne.cluster?.id, 'cross:wikidata:Q3044')
  assert.equal(charlemagne.cluster?.label, 'Charlemagne')
  assert.deepEqual(charlemagne.installed, [])
  assert.ok(charlemagne.available.length >= 6)
  for (let i = 1; i < charlemagne.available.length; i += 1) {
    assert.ok(
      charlemagne.available[i - 1].workTitle.toLowerCase() <= charlemagne.available[i].workTitle.toLowerCase(),
      `available works must be sorted alphabetically: ${charlemagne.available[i - 1].workTitle} vs ${charlemagne.available[i].workTitle}`,
    )
  }
  assert.ok(charlemagne.available.every((entry) => !('passageCount' in entry) && typeof entry.resourceId === 'string'))
})

test('GET /api/graph/entity-cross-book validates id (400), enforces session/method, and serves 200 JSON through study-server', async (context) => {
  const port = await availablePort()
  const applicationData = await mkdtemp(join(tmpdir(), 'minnex-cross-book-http-'))
  const env = studyEnv(applicationData, { MINNEX_STUDY_HOME: applicationData, PORT: String(port) })
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolveExit) => {
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch { /* ignore */ }
          resolveExit()
        }, 5_000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolveExit()
        })
        try { child.kill() } catch { resolveExit() }
      })
    }
    child.stdout?.destroy()
    child.stderr?.destroy()
    await rm(applicationData, { recursive: true, force: true })
  })
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  await waitForServer(child, port, errors)

  const cookie = await studyCookie(`http://127.0.0.1:${port}`, env)

  // Missing session -> 401
  const unauthed = await fetch(`http://127.0.0.1:${port}/api/graph/entity-cross-book?id=early-lives-of-charlemagne:person:great-charles`)
  assert.equal(unauthed.status, 401)

  // Missing or blank id -> 400 invalid-shape
  const missingId = await fetch(`http://127.0.0.1:${port}/api/graph/entity-cross-book`, { headers: { cookie } })
  assert.equal(missingId.status, 400)
  assert.equal((await missingId.json()).error.code, 'invalid-shape')

  const blankId = await fetch(`http://127.0.0.1:${port}/api/graph/entity-cross-book?id=%20%20`, { headers: { cookie } })
  assert.equal(blankId.status, 400)
  assert.equal((await blankId.json()).error.code, 'invalid-shape')

  // Non-GET -> 405
  const badMethod = await fetch(`http://127.0.0.1:${port}/api/graph/entity-cross-book?id=foo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: `http://127.0.0.1:${port}` },
    body: '{}',
  })
  assert.equal(badMethod.status, 405)

  // Known cross-book entity -> 200 with verified cluster, empty installed (fresh store), and sorted Library available works
  const known = await fetch(
    `http://127.0.0.1:${port}/api/graph/entity-cross-book?id=${encodeURIComponent('early-lives-of-charlemagne:person:great-charles')}`,
    { headers: { cookie } },
  )
  assert.equal(known.status, 200)
  const payload = await known.json()
  assert.equal(payload.cluster?.id, 'cross:wikidata:Q3044')
  assert.equal(payload.cluster?.label, 'Charlemagne')
  assert.deepEqual(payload.installed, [])
  assert.ok(Array.isArray(payload.available) && payload.available.length >= 6)
  assert.ok(payload.available.every((entry) => typeof entry.resourceId === 'string' && !('passageCount' in entry)))

  // Also reachable under the /study/ gateway prefix
  const prefixed = await fetch(
    `http://127.0.0.1:${port}/study/api/graph/entity-cross-book?id=${encodeURIComponent('three-musketeers:person:d-artagnan')}`,
    { headers: { cookie } },
  )
  assert.equal(prefixed.status, 200)
  const prefixedPayload = await prefixed.json()
  assert.equal(prefixedPayload.cluster?.basis, 'cycle')
  assert.ok(prefixedPayload.available.some((entry) => entry.resourceId === 'vicomte-de-bragelonne'))

  // Unknown entity -> 200 honest empty shape
  const unknown = await fetch(`http://127.0.0.1:${port}/api/graph/entity-cross-book?id=unknown:person:nobody`, { headers: { cookie } })
  assert.equal(unknown.status, 200)
  assert.deepEqual(await unknown.json(), { cluster: null, installed: [], available: [] })
})

test('UI & client API contract: apiUrl prefixing, useEntityCrossBook gating, and honest installed vs Library separation', async () => {
  const graphApi = await readFile(join(REPO_ROOT, 'src/resources/graph-api.ts'), 'utf8')
  const hookSource = await readFile(join(REPO_ROOT, 'src/components/objects/use-entity-object.ts'), 'utf8')
  const panelSource = await readFile(join(REPO_ROOT, 'src/components/objects/EntityObjectPanel.tsx'), 'utf8')

  // Client API exports typed cross-book types + fetchEntityCrossBook routed through getJson -> apiUrl (never bare fetch('/api/...))
  assert.match(graphApi, /export interface EntityCrossBookResponse\b/)
  assert.match(graphApi, /export interface CrossBookInstalledAppearance\b/)
  assert.match(graphApi, /export interface CrossBookAvailableAppearance\b/)
  assert.match(graphApi, /export function fetchEntityCrossBook\b/)
  assert.match(graphApi, /getJson\(`\/api\/graph\/entity-cross-book\?\$\{params\.toString\(\)\}`/)
  assert.match(graphApi, /fetch\(apiUrl\(path\)/)
  assert.doesNotMatch(graphApi, /\bfetch\(\s*['"`]\/api\//)

  // Hook gates on enabled, cancels via AbortController, and fails silently to empty
  assert.match(hookSource, /export function useEntityCrossBook\(entityId:\s*string,\s*enabled:\s*boolean\)/)
  assert.match(hookSource, /fetchEntityCrossBook\(entityId,\s*\{\s*signal:\s*controller\.signal\s*\}\)/)
  assert.match(hookSource, /\.catch\(\(\)\s*=>\s*\{[\s\S]*EMPTY_ENTITY_CROSS_BOOK/)

  // Person Inspector UI: enabled only for person, omits section when empty, separates installed vs Library cleanly, zero bare /api/ fetches
  assert.match(panelSource, /useEntityCrossBook\(entityId,\s*node\.kind === 'person'\)/)
  assert.match(panelSource, /crossBook\.installed\.length > 0 \|\| crossBook\.available\.length > 0/)
  assert.match(panelSource, /heading="Also appears in"/)
  assert.match(panelSource, /openEntity\(appearance\.entityId\)/)
  assert.match(panelSource, /countLabel\(appearance\.passageCount,\s*'passage'\)/)
  assert.match(panelSource, /as \{appearance\.label\}/)
  assert.match(panelSource, /Available in the Library/)
  assert.match(panelSource, /crossBook\.available\.length > 3/)
  assert.match(panelSource, /<Disclosure[\s\S]*more books in the Library/)
  assert.match(panelSource, /shell\.openRoute\(\{\s*view:\s*'library',\s*libraryItem:\s*appearance\.resourceId\s*\}\)/)
  assert.doesNotMatch(panelSource, /\bfetch\(\s*['"`]\/api\//)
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
      // Server is still booting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}
