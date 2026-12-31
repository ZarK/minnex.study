// Catalog updates without an app release, the quiet check after a start, and what the catalog holds
// back.

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { CATALOG_UPDATE_FORMAT, applyCatalogUpdate, isCatalogUpdate, loadCatalogUpdate, refreshCatalogUpdate } from '../server/catalog-updates.mjs'
import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { parseChapteredEdition } from '../server/corpus/chaptered-prose.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { checkForUpdatesOnce } from '../server/resource-update-check.mjs'

const raw = 'https://raw.githubusercontent.com/standardebooks/example/0123456789012345678901234567890123456789/src/epub'
const document = {
  format: CATALOG_UPDATE_FORMAT,
  revision: 2,
  withdrawn: [{ id: 'mhudi', reason: 'The transcription turned out to be incomplete.' }],
  works: [{
    work: { id: 'twenty-years-after', title: 'Twenty Years After', authors: ['Alexandre Dumas'], originalLanguage: 'fra' },
    edition: {
      id: 'estes-lauriat-standard-ebooks',
      label: 'Estes and Lauriat edition (Standard Ebooks)',
      language: 'eng',
      format: 'standard-ebooks',
      packageAssetId: 'package',
      divisionRules: [['chapter-{1}', 'c{1}']],
      spinePaths: ['c20'],
    },
    resource: {
      id: 'twenty-years-after',
      title: 'Twenty Years After',
      summary: 'The sequel to The Three Musketeers.',
      sourceName: 'Standard Ebooks',
      sourceUrl: 'https://standardebooks.org/',
      publishedVersion: '2026-11-01',
      rights: 'Public domain.',
      attribution: 'Standard Ebooks.',
      scope: 'One chapter.',
      validator: { kind: 'chaptered-prose', books: 1, firstBook: 'c20', lastBook: 'c20', units: 1, words: 1, footnotes: 0 },
      assets: [
        { id: 'package', name: 'content.opf', url: `${raw}/content.opf`, bytes: 10, sha256: 'a'.repeat(64) },
        { id: 'chapter-20', name: 'chapter-20.xhtml', url: `${raw}/text/chapter-20.xhtml`, bytes: 10, sha256: 'b'.repeat(64) },
      ],
    },
  }],
}

test('a new Work joins from data, and its files are placed by rules', () => {
  const works = []
  const catalog = [{ id: 'mhudi', title: 'Mhudi' }]
  assert.equal(isCatalogUpdate(document), true)
  applyCatalogUpdate(document, works, catalog)

  assert.deepEqual(works.map((work) => work.id), ['twenty-years-after'])
  const [edition] = works[0].editions
  assert.deepEqual(edition.textAssetIds, ['chapter-20'])
  assert.equal(edition.divisionPath('chapter-20'), 'c20')
  const added = catalog.find((resource) => resource.id === 'twenty-years-after')
  assert.equal(added.kind, 'corpus')
  assert.equal(added.assets[0].kind, 'download')
  assert.deepEqual([added.validator.workId, added.validator.editionId], ['twenty-years-after', 'estes-lauriat-standard-ebooks'])
  assert.equal(catalog.find((resource) => resource.id === 'mhudi').withdrawn, 'The transcription turned out to be incomplete.')
})

test('a new Work reads through the same parser as a shipped one', () => {
  const works = []
  applyCatalogUpdate(document, works, [])
  const page = '<html><head><title>XX</title></head><body><section><hgroup><h2>XX</h2><p epub:type="title">Reunion</p></hgroup><p>Paris again.</p></section></body></html>'
  const parsed = parseChapteredEdition(works[0].editions[0], new Map([
    ['package', Buffer.from('<package><dc:title id="t">Twenty Years After</dc:title></package>')],
    ['chapter-20', Buffer.from(page)],
  ]))
  assert.equal(parsed.books[0].slug, 'c20')
  assert.equal(parsed.books[0].units[0].text, 'Paris again.')
})

test('a Work added at start reads and sorts through the corpus adapter', () => {
  const works = []
  const adapter = buildChapteredProseAdapter({ corpusId: 'novels', label: 'Novels', works })
  applyCatalogUpdate(document, works, [])
  assert.deepEqual(adapter.workIds, ['twenty-years-after'])
  assert.deepEqual(adapter.addressSortKey('novels:prose:twenty-years-after/c20/u3'), [0, 0, 3])
  assert.deepEqual(adapter.editionsMetadata([{ id: 'twenty-years-after', rights: 'r', attribution: 'a', sourceName: 's' }]).map((edition) => edition.workId), ['twenty-years-after'])
})

test('a kept document that cannot apply never stops Study from opening', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'study-catalog-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'study-catalog.json')
  assert.equal(await loadCatalogUpdate(file), 0, 'nothing kept')
  await writeFile(file, 'not json')
  assert.equal(await loadCatalogUpdate(file), 0)
  await writeFile(file, JSON.stringify({ format: 'other' }))
  assert.equal(await loadCatalogUpdate(file), 0)
})

test('only the named fields of a document reach the catalog, and rules are templates', () => {
  const extra = structuredClone(document)
  Object.assign(extra.works[0].resource.assets[0], { allowedRedirectHosts: ['*.example.org'], mirrorUrls: ['https://example.org/x'], reviewedSource: 'x', acquisition: { kind: 'local-file' } })
  Object.assign(extra.works[0].resource, { delivery: 'live', starter: true, held: false })
  assert.equal(isCatalogUpdate(extra), true)
  const catalog = []
  applyCatalogUpdate(extra, [], catalog)
  assert.deepEqual(Object.keys(catalog[0].assets[0]).sort(), ['bytes', 'id', 'kind', 'name', 'sha256', 'url'])
  for (const field of ['delivery', 'starter', 'held']) assert.equal(field in catalog[0], false, field)

  const pattern = structuredClone(document)
  pattern.works[0].edition.divisionRules = [['^(a+)+$', 'c1']]
  assert.equal(isCatalogUpdate(pattern), false)

  const nested = structuredClone(document)
  nested.works[0].edition.divisionRules = [['chapter-{1}-{2}', 'b{1}/c{2}']]
  const works = []
  applyCatalogUpdate(nested, works, [])
  assert.equal(works[0].editions[0].divisionPath('chapter-2-7'), 'b2/c7')
})

test('a newer document that drops a Work is refused, since a copy may be on a device', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'study-catalog-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'study-catalog.json')
  await writeFile(file, JSON.stringify(document))
  const dropped = JSON.stringify({ ...document, revision: 3, works: [] })
  assert.equal(await refreshCatalogUpdate(file, 2, { fetchImplementation: async () => ({ ok: true, text: async () => dropped }), url: 'https://example.org/c' }), false)
  const tooLong = { ok: true, headers: { get: () => String(9 * 1024 * 1024) }, text: async () => { throw new Error('read') } }
  assert.equal(await refreshCatalogUpdate(file, 2, { fetchImplementation: async () => tooLong, url: 'https://example.org/c' }), false)
})

test('a document can neither replace a reviewed Work nor name another host', () => {
  const works = [{ id: 'twenty-years-after', title: 'Already here' }]
  const catalog = []
  applyCatalogUpdate(document, works, catalog)
  assert.equal(works.length, 1)
  assert.equal(works[0].title, 'Already here')
  assert.deepEqual(catalog, [])

  const withHost = (url) => {
    const copy = structuredClone(document)
    copy.works[0].resource.assets[0].url = url
    return copy
  }
  assert.equal(isCatalogUpdate(withHost('https://example.org/content.opf')), false)
  assert.equal(isCatalogUpdate(withHost('http://raw.githubusercontent.com/content.opf')), false)
  assert.equal(isCatalogUpdate({ ...document, format: 'other' }), false)
  const badHash = structuredClone(document)
  badHash.works[0].resource.assets[0].sha256 = 'nope'
  assert.equal(isCatalogUpdate(badHash), false)
})

test('a newer document is kept for the next start, and every failure is silent', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'study-catalog-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'nested', 'study-catalog.json')
  const answering = (body, ok = true) => async () => ({ ok, text: async () => body })

  assert.equal(await refreshCatalogUpdate(file, 0, { fetchImplementation: answering(JSON.stringify(document)), url: 'https://example.org/c' }), true)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).revision, 2)
  assert.equal(await refreshCatalogUpdate(file, 2, { fetchImplementation: answering(JSON.stringify(document)), url: 'https://example.org/c' }), false, 'not newer')
  assert.equal(await refreshCatalogUpdate(file, 0, { fetchImplementation: answering('not json'), url: 'https://example.org/c' }), false)
  assert.equal(await refreshCatalogUpdate(file, 0, { fetchImplementation: answering('', false), url: 'https://example.org/c' }), false)
  assert.equal(await refreshCatalogUpdate(file, 0, { fetchImplementation: async () => { throw new Error('offline') }, url: 'https://example.org/c' }), false)
})

test('catalog update polling is disabled by default when MINNEX_STUDY_CATALOG_URL is unset, and legacy format is still readable', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'study-catalog-disabled-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'study-catalog.json')
  let called = false
  const prev = process.env.MINNEX_STUDY_CATALOG_URL
  delete process.env.MINNEX_STUDY_CATALOG_URL
  try {
    assert.equal(await refreshCatalogUpdate(file, 0, {
      fetchImplementation: async () => { called = true; throw new Error('should not fetch') },
    }), false)
    assert.equal(called, false)
  } finally {
    if (prev !== undefined) process.env.MINNEX_STUDY_CATALOG_URL = prev
  }
  assert.equal(isCatalogUpdate({ ...document, format: 'memex.study.catalog/1' }), true)
})

function storeWith(available) {
  const calls = []
  return {
    calls,
    getResource: async (id) => ({ state: { status: available === 'removed' ? 'available' : available && calls.at(-1) === `compare ${id}` ? 'update-available' : 'installed', activeVersion: available === 'removed' ? null : '1' } }),
    listResources: async () => [
      { resource: { id: 'a', delivery: 'download' }, state: { status: 'installed' } },
      { resource: { id: 'b', delivery: 'download' }, state: { status: 'available' } },
      { resource: { id: 'c', delivery: 'live' }, state: { status: 'installed' } },
      { resource: { id: 'd', delivery: 'download' }, state: { status: 'installed' } },
    ],
    compareUpdate: async (id) => {
      calls.push(`compare ${id}`)
      if (id === 'd') throw new Error('offline')
      return { updateComparison: { available } }
    },
    stageUpdate: async (id) => calls.push(`stage ${id}`),
    acceptStagedUpdate: async (id) => calls.push(`accept ${id}`),
  }
}

test('the check after a start asks about what is installed, and an unreachable publisher is no problem', async () => {
  const store = storeWith(true)
  assert.equal(await checkForUpdatesOnce(store), 1)
  assert.deepEqual(store.calls, ['compare a', 'compare d'])
})

test('with Update automatically on, what the check finds goes through the verified update path', async () => {
  const store = storeWith(true)
  await checkForUpdatesOnce(store, { automatic: true })
  assert.deepEqual(store.calls, ['compare a', 'stage a', 'accept a', 'compare d'])
  const quiet = storeWith(false)
  await checkForUpdatesOnce(quiet, { automatic: true })
  assert.deepEqual(quiet.calls, ['compare a', 'compare d'])
})

test('what the reader removed after the list was read is left alone', async () => {
  const store = storeWith('removed')
  assert.equal(await checkForUpdatesOnce(store, { automatic: true }), 0)
  assert.deepEqual(store.calls, [])
})

test('automatic update check routes catalog-version, staged, and restageable updates through their verified paths', async () => {
  const calls = []
  const entries = [
    {
      resource: { id: 'catalog-book', delivery: 'download' },
      state: {
        status: 'update-available',
        activeVersion: 'v1, names 2026-12-15',
        updateComparison: { available: true, changedAssets: [], canStage: false },
      },
    },
    {
      resource: { id: 'staged-bible', delivery: 'download' },
      state: {
        status: 'update-available',
        activeVersion: '2026-06-12',
        updateComparison: { available: true, changedAssets: [{ assetId: 'usfm' }], canStage: true, staged: { attemptId: 'a' } },
      },
    },
    {
      resource: { id: 'drifted-bible', delivery: 'download' },
      state: { status: 'installed', activeVersion: '2026-06-12', updateComparison: null },
    },
  ]
  const stateById = new Map(entries.map((entry) => [entry.resource.id, entry.state]))
  const jobs = new Map()
  const store = {
    jobs,
    listResources: async () => entries,
    getResource: async (id) => ({ state: stateById.get(id) }),
    compareUpdate: async (id) => {
      calls.push(`compare ${id}`)
      const next = {
        status: 'update-available',
        activeVersion: '2026-06-12',
        updateComparison: { available: true, changedAssets: [{ assetId: 'usfm' }], canStage: true },
      }
      stateById.set(id, next)
      return next
    },
    stageUpdate: async (id) => {
      if (id === 'catalog-book') throw new Error('chaptered-prose cannot be staged')
      calls.push(`stage ${id}`)
    },
    acceptStagedUpdate: async (id) => {
      calls.push(`accept ${id}`)
    },
    retry: async (id, options) => {
      calls.push(`retry ${id} accept=${options?.acceptPublishedVersion === true}`)
      const job = Promise.resolve().then(() => {
        calls.push(`finish ${id}`)
        stateById.set(id, { status: 'installed', activeVersion: 'v1, names 2026-12-27', updateComparison: null })
      })
      jobs.set(id, job)
      return stateById.get(id)
    },
  }

  const found = await checkForUpdatesOnce(store, { automatic: true })
  assert.equal(found, 3)
  assert.deepEqual(calls, [
    'retry catalog-book accept=true',
    'finish catalog-book',
    'accept staged-bible',
    'compare drifted-bible',
    'stage drifted-bible',
    'accept drifted-bible',
  ])
})

test('checkForUpdatesOnce coalesces overlapping runs per store and skips resources with active jobs', async () => {
  const calls = []
  let releaseCompare
  let markCompareStarted
  const compareStarted = new Promise((resolve) => { markCompareStarted = resolve })
  const compareGate = new Promise((resolve) => { releaseCompare = resolve })
  const jobs = new Map([['busy-book', Promise.resolve()]])
  const store = {
    jobs,
    listResources: async () => {
      calls.push('list')
      return [
        { resource: { id: 'busy-book', delivery: 'download' }, state: { status: 'installed', activeVersion: '1' } },
        { resource: { id: 'idle-book', delivery: 'download' }, state: { status: 'installed', activeVersion: '1' } },
      ]
    },
    getResource: async () => ({
      state: { status: 'installed', activeVersion: '1' },
    }),
    compareUpdate: async (id) => {
      calls.push(`compare ${id}`)
      markCompareStarted()
      await compareGate
      return { updateComparison: { available: true } }
    },
    stageUpdate: async (id) => calls.push(`stage ${id}`),
    acceptStagedUpdate: async (id) => calls.push(`accept ${id}`),
  }

  const first = checkForUpdatesOnce(store)
  const second = checkForUpdatesOnce(store)
  await compareStarted
  releaseCompare()
  const [foundA, foundB] = await Promise.all([first, second])

  assert.equal(foundA, 1)
  assert.equal(foundB, 1)
  assert.deepEqual(calls, ['list', 'compare idle-book'])

  // Once the coalesced run finishes, a subsequent check runs cleanly.
  jobs.delete('busy-book')
  const third = await checkForUpdatesOnce(store)
  assert.equal(third, 2)
  assert.deepEqual(calls, ['list', 'compare idle-book', 'list', 'compare busy-book', 'compare idle-book'])
})

test('checkForUpdatesOnce reconciles missing installed-work companions when online and skips them when offlineOnly is true', async () => {
  let companionChecks = 0
  const store = {
    listResources: async () => [],
    ensureInstalledWorkCompanions: async () => {
      companionChecks += 1
      return ['odyssey-annotations']
    },
  }

  assert.equal(await checkForUpdatesOnce(store, { offlineOnly: true }), 0)
  assert.equal(companionChecks, 0)

  assert.equal(await checkForUpdatesOnce(store, { offlineOnly: false }), 0)
  assert.equal(companionChecks, 1)
})

test('held art packs and uncleared translations are not offered, and a copy on a device stays', async () => {
  const byId = new Map(releaseResourceCatalog.map((resource) => [resource.id, resource]))
  for (const id of ['world-map-art', 'ebible-mya', 'ebible-engbbe', 'ebible-hat']) assert.equal(byId.get(id)?.held, true, id)
  assert.equal(byId.get('world-settlement-art')?.held, undefined)

  const installedHere = (id) => ({ getResource: async (resourceId) => ({ state: { activeVersion: resourceId === id ? '1' : null } }) })
  const editions = async (store) => (await new CorpusService(store).listCorpora()).find((corpus) => corpus.id === 'bible').editions.map((edition) => edition.id)
  assert.equal((await editions(installedHere('none'))).includes('ebible-hat'), false)
  assert.equal((await editions(installedHere('ebible-hat'))).includes('ebible-hat'), true)
})

test('the starter set includes the eleven starter book/evidence packs and the nine core world atlas packs', () => {
  const starter = releaseResourceCatalog.filter((resource) => resource.starter)
  assert.deepEqual(starter.map((resource) => resource.id).sort(), [
    'arrian-anabasis-of-alexander',
    'beowulf',
    'beowulf-ang',
    'bible-evidence',
    'ebible-eng-kjv',
    'ebible-engbsb',
    'eiriks-saga-rauda',
    'eiriks-saga-rauda-nob',
    'eiriks-saga-rauda-non',
    'historical-map',
    'lineage',
    'three-musketeers',
    'travels-of-marco-polo-yule',
    'wikidata-realms',
    'world-atlas-index',
    'world-history-atlas',
    'world-landmarks',
    'world-settlement-art',
    'world-settlements',
    'world-terrain-relief',
  ])
  const totalBytes = starter.reduce((total, resource) => total + resource.estimatedDownloadBytes, 0)
  assert.ok(totalBytes > 1_100_000_000 && totalBytes < 1_160_000_000, `expected ~1.12 GB total starter download, got ${totalBytes}`)
})
