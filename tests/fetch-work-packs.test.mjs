import assert from 'node:assert/strict'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_PACKS_DIR,
  DEFAULT_STORE_DIR,
  ensureWorkPackFetched,
  fetchWorkPacks,
  isBookResource,
  isWorkPackReadable,
  parseCliArgs,
  selectCatalogBooks,
  textOnlyResource,
} from '../scripts/data/fetch-work-packs.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'

const repository = fileURLToPath(new URL('..', import.meta.url))
const noliExcerptPath = join(repository, 'tests', 'fixtures', 'noli-me-tangere', 'excerpt.txt')

async function createMockNoliPack(packsRoot, versionFolder = 'mock-v1') {
  const versionDir = join(packsRoot, 'noli-me-tangere', versionFolder)
  await mkdir(versionDir, { recursive: true })
  await copyFile(noliExcerptPath, join(versionDir, 'text'))
  return versionDir
}

test('DEFAULT_PACKS_DIR and DEFAULT_STORE_DIR live under ~/.cache/minnex-work-names-v3', () => {
  assert.match(DEFAULT_PACKS_DIR, /\.cache[/\\]minnex-work-names-v3[/\\]packs$/u)
  assert.match(DEFAULT_STORE_DIR, /\.cache[/\\]minnex-work-names-v3[/\\]resource-store$/u)
})

test('isBookResource selects chaptered-prose books and excludes Bibles, Edda, Odyssey, and maps', () => {
  assert.equal(isBookResource(null), false)
  assert.equal(isBookResource(undefined), false)
  assert.equal(isBookResource({}), false)

  const threeMusketeers = findResourceDefinition('three-musketeers')
  const paaSki = findResourceDefinition('paa-ski-over-gronland')
  assert.equal(isBookResource(threeMusketeers), true)
  assert.equal(isBookResource(paaSki), true)

  for (const excludedId of ['web-updated', 'american-standard', 'ebible-eng-kjv', 'ebible-noblb', 'odyssey-editions', 'edda-editions', 'historical-map', 'world-history-atlas']) {
    const resource = findResourceDefinition(excludedId)
    assert.ok(resource, `expected catalog resource ${excludedId}`)
    assert.equal(isBookResource(resource), false, `${excludedId} must not be classified as a book resource`)
  }

  // Missing workId even with chaptered-prose kind must return false.
  assert.equal(isBookResource({ id: 'broken', validator: { kind: 'chaptered-prose' } }), false)
})

test('selectCatalogBooks groups, Bible exclusion, deduplication, and NO/EN oldest-first priority ordering', async () => {
  const reviewed = selectCatalogBooks({ group: 'reviewed' })
  const noEnMissing = selectCatalogBooks({ group: 'no-en-missing' })
  const missing = selectCatalogBooks({ group: 'missing' })
  const allBooks = selectCatalogBooks({ group: 'all-books' })
  const reviewedPackCount = (await readdir(join(repository, 'reviewed-sources', 'work-names')))
    .filter((file) => file.endsWith('.names.json'))
    .length

  assert.ok(reviewedPackCount >= 60, `expected >= 60 reviewed packs on disk, got ${reviewedPackCount}`)
  assert.equal(reviewed.length, reviewedPackCount, `expected all ${reviewedPackCount} reviewed books (deduplicated by workId)`)
  assert.equal(reviewed.length + missing.length, allBooks.length)
  assert.ok(noEnMissing.length <= missing.length)

  // Every selected entry must be a chaptered-prose book, never a Bible, and unique by workId.
  const seenIds = new Set()
  for (const entry of allBooks) {
    assert.equal(isBookResource(entry.resource), true)
    assert.ok(!entry.resourceId.startsWith('ebible-'), `Bible excluded: ${entry.resourceId}`)
    assert.ok(!seenIds.has(entry.workId), `duplicate workId: ${entry.workId}`)
    seenIds.add(entry.workId)
  }

  // Norwegian paa-ski-over-gronland must be included in reviewed and placed in tier 0.
  const paaSki = reviewed.find((entry) => entry.workId === 'paa-ski-over-gronland')
  assert.ok(paaSki, 'paa-ski-over-gronland must be in reviewed group')
  assert.equal(paaSki.tier, 0)
  assert.equal(paaSki.hasReviewedPack, true)

  // Every no-en-missing entry must be tier 0 and lack a reviewed pack.
  for (const entry of noEnMissing) {
    assert.equal(entry.tier, 0)
    assert.equal(entry.hasReviewedPack, false)
  }

  // Verify strict ordering: tier 0 before tier 1, and non-decreasing startYear within each tier.
  for (const list of [reviewed, noEnMissing, missing, allBooks]) {
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]
      const curr = list[i]
      assert.ok(prev.tier <= curr.tier, `tier order violated at ${prev.workId} -> ${curr.workId}`)
      if (prev.tier === curr.tier) {
        assert.ok(prev.startYear <= curr.startYear, `startYear order violated at ${prev.workId} (${prev.startYear}) -> ${curr.workId} (${curr.startYear})`)
      }
    }
  }
})

test('selectCatalogBooks supports synthetic catalog ordering (NO/EN oldest-first -> other languages) and workIds filter', async (context) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'fetch-work-packs-rev-')))
  context.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'no-modern.names.json'), '{}', 'utf8')
  await writeFile(join(dir, 'fr-ancient.names.json'), '{}', 'utf8')

  const syntheticCatalog = [
    { id: 'ebible-eng-kjv', validator: { kind: 'usfm-structural' }, language: 'eng', title: 'KJV Bible' },
    { id: 'fr-ancient', validator: { kind: 'chaptered-prose', workId: 'fr-ancient' }, language: 'fra', title: 'French Ancient', shelf: { startYear: -400, endYear: -350 } },
    { id: 'en-medieval', validator: { kind: 'chaptered-prose', workId: 'en-medieval' }, language: 'eng', title: 'English Medieval', shelf: { startYear: 1066, endYear: 1070 } },
    { id: 'no-modern', validator: { kind: 'chaptered-prose', workId: 'no-modern' }, language: 'nob', title: 'Norwegian Polar', shelf: { startYear: 1888, endYear: 1889 } },
    { id: 'en-ancient', validator: { kind: 'chaptered-prose', workId: 'en-ancient' }, language: 'eng', title: 'English Ancient', shelf: { startYear: -527, endYear: -520 } },
    { id: 'es-modern', validator: { kind: 'chaptered-prose', workId: 'es-modern' }, language: 'spa', title: 'Spanish Modern', shelf: { startYear: 1805, endYear: 1805 } },
  ]

  const all = selectCatalogBooks({ group: 'all-books', reviewedDir: dir, catalog: syntheticCatalog })
  assert.deepEqual(all.map((b) => b.workId), ['en-ancient', 'en-medieval', 'no-modern', 'fr-ancient', 'es-modern'])

  const reviewed = selectCatalogBooks({ group: 'reviewed', reviewedDir: dir, catalog: syntheticCatalog })
  assert.deepEqual(reviewed.map((b) => b.workId), ['no-modern', 'fr-ancient'])

  const noEnMissing = selectCatalogBooks({ group: 'no-en-missing', reviewedDir: dir, catalog: syntheticCatalog })
  assert.deepEqual(noEnMissing.map((b) => b.workId), ['en-ancient', 'en-medieval'])

  const missing = selectCatalogBooks({ group: 'missing', reviewedDir: dir, catalog: syntheticCatalog })
  assert.deepEqual(missing.map((b) => b.workId), ['en-ancient', 'en-medieval', 'es-modern'])

  // Explicit workIds selects those exact books in priority order even if not in default 'reviewed' group.
  const explicit = selectCatalogBooks({ workIds: ['es-modern', 'en-ancient'], reviewedDir: dir, catalog: syntheticCatalog })
  assert.deepEqual(explicit.map((b) => b.workId), ['en-ancient', 'es-modern'])
})

test('textOnlyResource strips the names asset and validator.names without mutating the catalog entry', () => {
  const original = findResourceDefinition('paa-ski-over-gronland')
  assert.ok(original.assets.some((asset) => asset.id === 'names'))
  assert.ok(original.validator.names)

  const stripped = textOnlyResource(original)
  assert.equal(stripped.assets.some((asset) => asset.id === 'names'), false)
  assert.equal(stripped.assets.length, original.assets.length - 1)
  assert.equal(stripped.validator.names, undefined)
  assert.notEqual(stripped.publishedVersion, original.publishedVersion)
  // Catalog resource remains untouched.
  assert.ok(original.assets.some((asset) => asset.id === 'names'))
  assert.ok(original.validator.names)
})

test('ensureWorkPackFetched seeds via read-only symlink without modifying seedPacksDir and skips when already readable', async (context) => {
  const rootDir = await realpath(await mkdtemp(join(tmpdir(), 'fetch-work-packs-seed-')))
  const seedPacksDir = join(rootDir, 'seed-packs')
  const packsDir = join(rootDir, 'packs')
  const storeDir = join(rootDir, 'store')

  const seedVersionDir = await createMockNoliPack(seedPacksDir, 'eBook-6737-test')
  const seedBookDir = join(seedPacksDir, 'noli-me-tangere')
  // Lock seed directory read-only to prove seeding never mutates it.
  await chmod(seedVersionDir, 0o555)
  await chmod(seedBookDir, 0o555)
  await chmod(seedPacksDir, 0o555)

  context.after(async () => {
    await chmod(seedPacksDir, 0o755).catch(() => undefined)
    await chmod(seedBookDir, 0o755).catch(() => undefined)
    await chmod(seedVersionDir, 0o755).catch(() => undefined)
    await rm(rootDir, { recursive: true, force: true })
  })

  const beforeSeedFiles = await readdir(seedVersionDir)

  let storeCalled = false
  const failingStore = {
    async acquire() {
      storeCalled = true
      throw new Error('acquire must not be called when seeded or cached')
    },
  }

  // First call: seeds via symlink from read-only seedPacksDir.
  const seeded = await ensureWorkPackFetched('noli-me-tangere', {
    packsDir,
    storeDir,
    seedPacksDir,
    store: failingStore,
  })
  assert.equal(seeded.status, 'seeded')
  assert.equal(seeded.workId, 'noli-me-tangere')
  assert.equal(seeded.editionId, 'derbyshire-social-cancer')
  assert.ok(seeded.bookCount > 0)
  assert.equal(storeCalled, false)

  const linkPath = join(packsDir, 'noli-me-tangere')
  const linkStat = await lstat(linkPath)
  assert.equal(linkStat.isSymbolicLink(), true, 'seeded pack should be a symlink')
  assert.equal(await readlink(linkPath), seedBookDir)

  // Seed directory contents are completely untouched.
  assert.deepEqual(await readdir(seedVersionDir), beforeSeedFiles)

  // Second call: already readable in packsDir -> returns 'cached' without re-seeding or fetching.
  const cached = await ensureWorkPackFetched('noli-me-tangere', {
    packsDir,
    storeDir,
    seedPacksDir: null,
    store: failingStore,
  })
  assert.equal(cached.status, 'cached')
  assert.equal(cached.editionId, 'derbyshire-social-cancer')
  assert.equal(storeCalled, false)
})

test('ensureWorkPackFetched skips fetch when pack is already installed directly in packsDir', async (context) => {
  const rootDir = await realpath(await mkdtemp(join(tmpdir(), 'fetch-work-packs-cached-')))
  context.after(() => rm(rootDir, { recursive: true, force: true }))
  const packsDir = join(rootDir, 'packs')
  const storeDir = join(rootDir, 'store')
  await createMockNoliPack(packsDir, 'already-present')

  const readability = await isWorkPackReadable('noli-me-tangere', packsDir)
  assert.equal(readability.ok, true)
  assert.equal(readability.editionId, 'derbyshire-social-cancer')
  assert.ok(readability.bookCount > 0)

  let storeInvoked = false
  const result = await ensureWorkPackFetched('noli-me-tangere', {
    packsDir,
    storeDir,
    seedPacksDir: null,
    store: {
      async acquire() {
        storeInvoked = true
        return { status: 'installed' }
      },
    },
  })
  assert.equal(result.status, 'cached')
  assert.equal(result.editionId, 'derbyshire-social-cancer')
  assert.equal(storeInvoked, false)
})

test('ensureWorkPackFetched invokes store.acquire with text-only resource when absent and verifies readability', async (context) => {
  const rootDir = await realpath(await mkdtemp(join(tmpdir(), 'fetch-work-packs-fetch-')))
  context.after(() => rm(rootDir, { recursive: true, force: true }))
  const packsDir = join(rootDir, 'packs')
  const storeDir = join(rootDir, 'store')

  let acquiredResource = null
  const mockStore = {
    async acquire(resource) {
      acquiredResource = resource
      await createMockNoliPack(packsDir, 'fetched-v1')
      return { status: 'installed' }
    },
  }

  const result = await ensureWorkPackFetched('noli-me-tangere', {
    packsDir,
    storeDir,
    seedPacksDir: null,
    store: mockStore,
  })
  assert.equal(result.status, 'fetched')
  assert.equal(result.editionId, 'derbyshire-social-cancer')
  assert.ok(acquiredResource)
  assert.equal(acquiredResource.assets.some((asset) => asset.id === 'names'), false, 'names asset should be stripped for text fetch')
  assert.equal(acquiredResource.validator.names, undefined)

  // Verify fetchWorkPacks batch wrapper reports counts accurately.
  const books = selectCatalogBooks({ workIds: ['noli-me-tangere'] })
  const batch = await fetchWorkPacks(books, { packsDir, storeDir, seedPacksDir: null, store: mockStore, concurrency: 2 })
  assert.equal(batch.counts.total, 1)
  assert.equal(batch.counts.cached, 1)
  assert.equal(batch.counts.failed, 0)
})

test('parseCliArgs parses repeated/comma-separated --work, --group, --concurrency, and --no-seed', () => {
  const parsed = parseCliArgs([
    '--group', 'no-en-missing',
    '--work', 'paa-ski-over-gronland,barnaby-rudge',
    '--work', 'tacitus-germania',
    '--concurrency', '4',
    '--limit', '10',
    '--no-seed',
    '--dry-run',
  ])
  assert.equal(parsed.group, 'no-en-missing')
  assert.deepEqual(parsed.workIds, ['paa-ski-over-gronland', 'barnaby-rudge', 'tacitus-germania'])
  assert.equal(parsed.concurrency, 4)
  assert.equal(parsed.limit, 10)
  assert.equal(parsed.noSeed, true)
  assert.equal(parsed.dryRun, true)
  assert.equal(parsed.continueOnError, true)

  assert.throws(() => parseCliArgs(['--group', 'bogus']), /Invalid --group/u)
  assert.throws(() => parseCliArgs(['--concurrency', '0']), /positive integer/u)
})
