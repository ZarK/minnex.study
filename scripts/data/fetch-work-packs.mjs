#!/usr/bin/env node
// Automatic public-domain edition text fetcher for historical-literature chaptered-prose books.
//
// Populates an isolated packs cache (default ~/.cache/minnex-work-names-v3/packs) so offline
// name-pack builds and GPU relation enrichment have verified public-domain texts for every book,
// without ever mutating desktop Minnex/Memex storage.
//
// Examples:
//   node scripts/data/fetch-work-packs.mjs --group reviewed --list-order
//   node scripts/data/fetch-work-packs.mjs --group reviewed --dry-run
//   node scripts/data/fetch-work-packs.mjs --group reviewed --concurrency 3
//   node scripts/data/fetch-work-packs.mjs --work paa-ski-over-gronland,barnaby-rudge
//   node scripts/data/fetch-work-packs.mjs --group no-en-missing --limit 10

import { existsSync, readdirSync } from 'node:fs'
import { lstat, mkdir, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { formatHistoricalYear, prioritizeWorks, workPriorityMetadata } from './enrich-work-relations.mjs'
import { readInstalledEdition } from './work-text.mjs'
import { NAME_PACK_ASSET_ID } from '../../server/corpus/work-names.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'
import { ResourceStore } from '../../server/resource-store.mjs'
import { currentStudyPaths } from '../../server/study-paths.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_REVIEWED_SOURCES_DIR = join(root, 'reviewed-sources')
const DEFAULT_REVIEWED_NAMES_DIR = join(DEFAULT_REVIEWED_SOURCES_DIR, 'work-names')

export const DEFAULT_PACKS_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'packs')
export const DEFAULT_STORE_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'resource-store')
export const BOOK_GROUPS = Object.freeze(['reviewed', 'no-en-missing', 'missing', 'all-books'])

const PROTECTED_WRITE_ROOTS = Object.freeze([
  join(homedir(), 'Minnex'),
  join(homedir(), 'Memex'),
  join(homedir(), 'Library', 'Application Support', 'Minnex'),
  join(homedir(), 'Library', 'Application Support', 'Memex'),
  join(homedir(), 'Library', 'Application Support', 'Memex.Study'),
].map((path) => resolve(path)))

function assertSafeWritableDir(dirPath, label) {
  const target = resolve(dirPath)
  for (const protectedRoot of PROTECTED_WRITE_ROOTS) {
    if (target === protectedRoot || target.startsWith(`${protectedRoot}${sep}`)) {
      throw new Error(`Refusing to write ${label} inside protected application storage: ${target}`)
    }
  }
}

/**
 * Resolves the default read-only seed packs directory (`currentStudyPaths().packs`) when present.
 * Never written to or mutated by this module.
 */
export function defaultSeedPacksDir() {
  try {
    const candidate = currentStudyPaths()?.packs
    return candidate && existsSync(candidate) ? candidate : null
  } catch {
    return null
  }
}

/**
 * Returns `true` for non-Bible book corpus resources (chaptered prose carrying a `workId`).
 */
export function isBookResource(resource) {
  return resource?.validator?.kind === 'chaptered-prose' && Boolean(resource?.validator?.workId)
}

/**
 * Resolves the primary catalog resource for a book `workId` (preferring `resource.id === workId`,
 * matching `workEdition(workId)` when a work has multiple language editions).
 */
export function findPrimaryBookResource(workId, catalog = releaseResourceCatalog) {
  if (!workId) return null
  let fallback = null
  for (const resource of catalog) {
    if (!isBookResource(resource)) continue
    if (resource.validator.workId !== workId) continue
    if (resource.id === workId) return resource
    fallback ??= resource
  }
  return fallback
}

function readReviewedWorkIds(reviewedDir) {
  const reviewed = new Set()
  if (!reviewedDir || !existsSync(reviewedDir)) return reviewed
  for (const entry of readdirSync(reviewedDir)) {
    if (entry.endsWith('.names.json')) {
      reviewed.add(entry.slice(0, -'.names.json'.length))
    }
  }
  return reviewed
}

function resolveReviewedSourceRoot(reviewedSourcesDir) {
  if (!reviewedSourcesDir) return root
  const resolved = resolve(reviewedSourcesDir)
  return basename(resolved) === 'reviewed-sources' ? dirname(resolved) : resolved
}

/**
 * Builds a text-only copy of a chaptered-prose resource (omitting the optional `names` asset and
 * `validator.names`, with a predecessor `publishedVersion`) so `ResourceStore.acquire()` fetches
 * and validates the exact public-domain text files without waiting on GitHub release assets or
 * failing when a local names pack is upgraded ahead of catalog re-pinning.
 */
export function textOnlyResource(resource) {
  const hasNamesAsset = Array.isArray(resource?.assets) && resource.assets.some((asset) => asset.id === NAME_PACK_ASSET_ID)
  const hasNamesValidator = Boolean(resource?.validator?.names)
  if (!hasNamesAsset && !hasNamesValidator) return resource

  const assets = resource.assets.filter((asset) => asset.id !== NAME_PACK_ASSET_ID)
  const { names: _names, ...validator } = resource.validator ?? {}
  const strippedVersion = typeof resource.publishedVersion === 'string'
    ? resource.publishedVersion.replace(/,\s*names\s+[^,]+$/u, '')
    : ''
  const textVersion = strippedVersion && strippedVersion !== resource.publishedVersion
    ? strippedVersion
    : `${resource.publishedVersion ?? 'text'} (text-only)`
  const estimatedDownloadBytes = assets.every((asset) => Number.isSafeInteger(asset.bytes))
    ? assets.reduce((sum, asset) => sum + asset.bytes, 0)
    : resource.estimatedDownloadBytes
  return {
    ...resource,
    publishedVersion: textVersion,
    reviewedVersion: textVersion,
    estimatedDownloadBytes,
    assets,
    validator,
  }
}

/**
 * Selects and prioritizes chaptered-prose books from the resource catalog.
 * Priority order reuses `workPriorityMetadata` & `prioritizeWorks` from `enrich-work-relations.mjs`:
 * Norwegian & English (`tier === 0`) oldest historical setting first, then other languages oldest first.
 */
export function selectCatalogBooks({
  group = 'reviewed',
  workIds = [],
  reviewedDir = DEFAULT_REVIEWED_NAMES_DIR,
  catalog = releaseResourceCatalog,
} = {}) {
  if (!BOOK_GROUPS.includes(group)) {
    throw new Error(`Invalid book group "${group}". Expected one of: ${BOOK_GROUPS.join(', ')}.`)
  }

  const reviewedSet = readReviewedWorkIds(reviewedDir)
  const primaryByWorkId = new Map()
  for (const resource of catalog) {
    if (!isBookResource(resource)) continue
    const workId = resource.validator.workId
    const existing = primaryByWorkId.get(workId)
    if (!existing || (existing.id !== workId && resource.id === workId)) {
      primaryByWorkId.set(workId, resource)
    }
  }

  const entries = []
  for (const [workId, resource] of primaryByWorkId.entries()) {
    const meta = workPriorityMetadata(workId, { catalog })
    entries.push({
      workId,
      resourceId: resource.id,
      resource,
      title: meta.title,
      language: meta.language,
      tier: meta.tier,
      startYear: meta.startYear,
      endYear: meta.endYear,
      hasReviewedPack: reviewedSet.has(workId),
    })
  }

  const normalizedWorkIds = Array.isArray(workIds)
    ? workIds.map((id) => String(id).trim()).filter(Boolean)
    : []

  let filtered
  if (normalizedWorkIds.length > 0) {
    const requested = new Set(normalizedWorkIds)
    filtered = entries.filter((entry) => requested.has(entry.workId))
  } else if (group === 'reviewed') {
    filtered = entries.filter((entry) => entry.hasReviewedPack)
  } else if (group === 'no-en-missing') {
    filtered = entries.filter((entry) => !entry.hasReviewedPack && entry.tier === 0)
  } else if (group === 'missing') {
    filtered = entries.filter((entry) => !entry.hasReviewedPack)
  } else {
    filtered = entries
  }

  return prioritizeWorks(filtered)
}

/**
 * Verifies that `packsDir/<resourceId>` exists and parses cleanly via `readInstalledEdition`.
 */
export async function isWorkPackReadable(workId, packsDir, { catalog = releaseResourceCatalog } = {}) {
  const resource = findPrimaryBookResource(workId, catalog)
  if (!resource) {
    return { ok: false, error: `Unknown chaptered-prose workId: ${workId}` }
  }
  if (!packsDir) {
    return { ok: false, error: 'packsDir is required.' }
  }
  const resourceDir = join(packsDir, resource.id)
  if (!existsSync(resourceDir)) {
    return { ok: false, error: `Pack directory not found: ${resourceDir}` }
  }
  try {
    const versions = readdirSync(resourceDir)
    if (versions.length === 0) {
      return { ok: false, error: `Pack directory is empty: ${resourceDir}` }
    }
    const { parsed, edition } = await readInstalledEdition(root, workId, packsDir)
    const bookCount = Array.isArray(parsed?.books) ? parsed.books.length : 0
    if (bookCount <= 0) {
      return { ok: false, error: `Parsed edition for ${workId} contains no chapters.` }
    }
    return { ok: true, editionId: edition.id, bookCount }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Creates and initializes an isolated `ResourceStore` pointed at `storeDir` and `packsDir`.
 */
export async function createFetchStore({
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  reviewedSourcesDir = DEFAULT_REVIEWED_SOURCES_DIR,
  maxConcurrentAcquisitions = 3,
  fetchImplementation,
  lookupImplementation,
} = {}) {
  assertSafeWritableDir(packsDir, 'packsDir')
  assertSafeWritableDir(storeDir, 'storeDir')
  await mkdir(packsDir, { recursive: true })
  await mkdir(storeDir, { recursive: true })
  const store = new ResourceStore(storeDir, {
    packStoreRoot: packsDir,
    reviewedSourceRoot: resolveReviewedSourceRoot(reviewedSourcesDir),
    maxConcurrentAcquisitions,
    ...(fetchImplementation ? { fetchImplementation } : {}),
    ...(lookupImplementation ? { lookupImplementation } : {}),
  })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  return store
}

async function removeUnreadablePackEntry(targetPath) {
  let info
  try {
    info = await lstat(targetPath)
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  if (info.isSymbolicLink()) {
    await unlink(targetPath)
    return
  }
  await rm(targetPath, { recursive: true, force: true })
}

function formatFailure(failure) {
  if (!failure) return 'Unknown resource acquisition failure.'
  const code = failure.code ? `[${failure.code}] ` : ''
  const message = failure.message ?? 'Acquisition failed.'
  const cause = failure.details?.cause ? ` (${failure.details.cause})` : ''
  return `${code}${message}${cause}`
}

async function acquireResourceViaStore(store, targetResource) {
  if (typeof store.acquire === 'function') {
    return store.acquire(targetResource)
  }
  if (typeof store.start === 'function') {
    await store.start(targetResource.id, { acceptPublishedVersion: true })
    const job = store.jobs?.get?.(targetResource.id)
    if (job) await job
    return typeof store.readState === 'function' ? store.readState(targetResource.id) : null
  }
  throw new Error('Provided store does not implement acquire() or start().')
}

/**
 * Ensures the edition text pack for `workId` is readable under `packsDir`:
 * 1. Returns `cached` immediately if already readable in `packsDir`.
 * 2. Else if readable in `seedPacksDir`, symlinks read-only into `packsDir` (never mutating `seedPacksDir`).
 * 3. Else downloads and validates via an isolated `ResourceStore` into `storeDir` / `packsDir`.
 */
export async function ensureWorkPackFetched(workId, {
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  seedPacksDir = defaultSeedPacksDir(),
  reviewedSourcesDir = DEFAULT_REVIEWED_SOURCES_DIR,
  store = null,
  onProgress = null,
  catalog = releaseResourceCatalog,
  maxRetries = 2,
  retryDelayMs = 3_000,
} = {}) {
  assertSafeWritableDir(packsDir, 'packsDir')
  assertSafeWritableDir(storeDir, 'storeDir')

  const resource = findPrimaryBookResource(workId, catalog)
  if (!resource) {
    return { workId, status: 'failed', error: `Unknown chaptered-prose workId: ${workId}` }
  }
  const resourceId = resource.id

  // 1. Already readable in packsDir?
  const cached = await isWorkPackReadable(workId, packsDir, { catalog })
  if (cached.ok) {
    onProgress?.({ workId, resourceId, stage: 'cached', editionId: cached.editionId, bookCount: cached.bookCount })
    return { workId, resourceId, status: 'cached', editionId: cached.editionId, bookCount: cached.bookCount }
  }

  // 2. Seed read-only symlink from seedPacksDir if readable there.
  if (seedPacksDir && resolve(seedPacksDir) !== resolve(packsDir)) {
    const seedEntry = join(seedPacksDir, resourceId)
    if (existsSync(seedEntry)) {
      const seedCheck = await isWorkPackReadable(workId, seedPacksDir, { catalog })
      if (seedCheck.ok) {
        await mkdir(packsDir, { recursive: true })
        const targetLink = join(packsDir, resourceId)
        await removeUnreadablePackEntry(targetLink)
        await symlink(resolve(seedEntry), targetLink, 'dir')
        const linkedCheck = await isWorkPackReadable(workId, packsDir, { catalog })
        if (linkedCheck.ok) {
          onProgress?.({ workId, resourceId, stage: 'seeded', editionId: linkedCheck.editionId, bookCount: linkedCheck.bookCount })
          return { workId, resourceId, status: 'seeded', editionId: linkedCheck.editionId, bookCount: linkedCheck.bookCount }
        }
        await removeUnreadablePackEntry(targetLink).catch(() => undefined)
      }
    }
  }

  // 3. Download & validate through isolated ResourceStore.
  try {
    // Clear any broken symlink at packsDir/<resourceId> before publishing a fresh pack.
    const targetPath = join(packsDir, resourceId)
    try {
      const targetInfo = await lstat(targetPath)
      if (targetInfo.isSymbolicLink()) await unlink(targetPath)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }

    const activeStore = store ?? await createFetchStore({
      packsDir,
      storeDir,
      reviewedSourcesDir,
      maxConcurrentAcquisitions: 1,
    })

    const targetResource = textOnlyResource(resource)
    onProgress?.({
      workId,
      resourceId,
      stage: 'fetching',
      assets: targetResource.assets.length,
      estimatedBytes: targetResource.estimatedDownloadBytes ?? null,
    })

    let lastState = null
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (attempt > 0) {
        onProgress?.({
          workId,
          resourceId,
          stage: 'retrying',
          attempt,
          maxRetries,
          reason: formatFailure(lastState?.failure),
        })
        await new Promise((resolveWait) => setTimeout(resolveWait, retryDelayMs * attempt))
      }
      lastState = await acquireResourceViaStore(activeStore, targetResource)
      if (lastState?.status !== 'error') break
      if (lastState.failure?.code !== 'source-unreachable') break
    }

    if (lastState?.status === 'error') {
      const error = formatFailure(lastState.failure)
      onProgress?.({ workId, resourceId, stage: 'failed', error })
      return { workId, resourceId, status: 'failed', error }
    }

    const verified = await isWorkPackReadable(workId, packsDir, { catalog })
    if (!verified.ok) {
      const error = `Fetched pack did not pass readInstalledEdition verification: ${verified.error}`
      onProgress?.({ workId, resourceId, stage: 'failed', error })
      return { workId, resourceId, status: 'failed', error }
    }

    onProgress?.({ workId, resourceId, stage: 'fetched', editionId: verified.editionId, bookCount: verified.bookCount })
    return { workId, resourceId, status: 'fetched', editionId: verified.editionId, bookCount: verified.bookCount }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    onProgress?.({ workId, resourceId, stage: 'failed', error: message })
    return { workId, resourceId, status: 'failed', error: message }
  }
}

/**
 * Fetches a prioritized list of books with bounded concurrency using one shared `ResourceStore`.
 */
export async function fetchWorkPacks(books, {
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  seedPacksDir = defaultSeedPacksDir(),
  reviewedSourcesDir = DEFAULT_REVIEWED_SOURCES_DIR,
  concurrency = 3,
  continueOnError = true,
  store = null,
  onProgress = null,
  catalog = releaseResourceCatalog,
  maxRetries = 2,
  retryDelayMs = 3_000,
} = {}) {
  assertSafeWritableDir(packsDir, 'packsDir')
  assertSafeWritableDir(storeDir, 'storeDir')

  const startedAt = new Date()
  const workerCount = Math.max(1, Math.min(Number(concurrency) || 1, Math.max(1, books.length)))
  const results = new Array(books.length)
  let sharedStore = store
  let sharedStorePromise = null
  const getStore = async () => {
    if (sharedStore) return sharedStore
    sharedStorePromise ??= createFetchStore({
      packsDir,
      storeDir,
      reviewedSourcesDir,
      maxConcurrentAcquisitions: workerCount,
    }).then((initialized) => {
      sharedStore = initialized
      return initialized
    })
    return sharedStorePromise
  }

  let cursor = 0
  let stopLaunching = false

  const worker = async () => {
    while (true) {
      if (stopLaunching) return
      const index = cursor
      cursor += 1
      if (index >= books.length) return
      const book = books[index]
      const itemStart = Date.now()

      let result
      const cached = await isWorkPackReadable(book.workId, packsDir, { catalog })
      if (cached.ok) {
        result = { workId: book.workId, resourceId: book.resourceId, status: 'cached', editionId: cached.editionId, bookCount: cached.bookCount }
        onProgress?.({ ...result, stage: 'cached', index, total: books.length })
      } else if (
        seedPacksDir
        && resolve(seedPacksDir) !== resolve(packsDir)
        && existsSync(join(seedPacksDir, book.resourceId))
        && (await isWorkPackReadable(book.workId, seedPacksDir, { catalog })).ok
      ) {
        result = await ensureWorkPackFetched(book.workId, {
          packsDir,
          storeDir,
          seedPacksDir,
          reviewedSourcesDir,
          store: null,
          onProgress: (event) => onProgress?.({ ...event, index, total: books.length }),
          catalog,
          maxRetries,
          retryDelayMs,
        })
      } else {
        const activeStore = await getStore()
        result = await ensureWorkPackFetched(book.workId, {
          packsDir,
          storeDir,
          seedPacksDir: null,
          reviewedSourcesDir,
          store: activeStore,
          onProgress: (event) => onProgress?.({ ...event, index, total: books.length }),
          catalog,
          maxRetries,
          retryDelayMs,
        })
      }

      results[index] = {
        workId: book.workId,
        resourceId: book.resourceId,
        title: book.title,
        language: book.language,
        tier: book.tier,
        startYear: Number.isFinite(book.startYear) ? book.startYear : null,
        endYear: Number.isFinite(book.endYear) ? book.endYear : null,
        hasReviewedPack: book.hasReviewedPack,
        status: result.status,
        editionId: result.editionId ?? null,
        bookCount: result.bookCount ?? null,
        durationMs: Date.now() - itemStart,
        ...(result.error ? { error: result.error } : {}),
      }

      if (result.status === 'failed' && !continueOnError) {
        stopLaunching = true
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  const finishedResults = results.filter(Boolean)
  const counts = {
    total: books.length,
    processed: finishedResults.length,
    cached: finishedResults.filter((row) => row.status === 'cached').length,
    seeded: finishedResults.filter((row) => row.status === 'seeded').length,
    fetched: finishedResults.filter((row) => row.status === 'fetched').length,
    failed: finishedResults.filter((row) => row.status === 'failed').length,
  }
  const finishedAt = new Date()
  return {
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    counts,
    results: finishedResults,
  }
}

// ---- CLI ----------------------------------------------------------------------------------------------------

export function parseCliArgs(argv) {
  const options = {
    group: 'reviewed',
    workIds: [],
    packsDir: DEFAULT_PACKS_DIR,
    storeDir: DEFAULT_STORE_DIR,
    seedPacksDir: undefined,
    noSeed: false,
    concurrency: 3,
    limit: null,
    listOrder: false,
    dryRun: false,
    continueOnError: true,
    help: false,
  }

  const nextValue = (args, index, flagName) => {
    const value = args[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${flagName}.`)
    }
    return value
  }

  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index]
    const eqIndex = raw.indexOf('=')
    const flag = eqIndex >= 0 ? raw.slice(0, eqIndex) : raw
    const inlineValue = eqIndex >= 0 ? raw.slice(eqIndex + 1) : null
    const takeValue = () => {
      if (inlineValue !== null) return inlineValue
      const value = nextValue(argv, index, flag)
      index += 1
      return value
    }

    switch (flag) {
      case '--help':
      case '-h':
        options.help = true
        break
      case '--group':
        options.group = takeValue()
        break
      case '--work': {
        const value = takeValue()
        for (const item of value.split(',')) {
          const trimmed = item.trim()
          if (trimmed) options.workIds.push(trimmed)
        }
        break
      }
      case '--packs':
        options.packsDir = resolve(takeValue())
        break
      case '--store-dir':
        options.storeDir = resolve(takeValue())
        break
      case '--seed-packs':
        options.seedPacksDir = resolve(takeValue())
        break
      case '--no-seed':
        options.noSeed = true
        break
      case '--concurrency': {
        const parsed = Number.parseInt(takeValue(), 10)
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new Error('--concurrency must be a positive integer.')
        }
        options.concurrency = parsed
        break
      }
      case '--limit': {
        const parsed = Number.parseInt(takeValue(), 10)
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new Error('--limit must be a positive integer.')
        }
        options.limit = parsed
        break
      }
      case '--list-order':
        options.listOrder = true
        break
      case '--dry-run':
        options.dryRun = true
        break
      case '--continue-on-error':
        options.continueOnError = inlineValue === null ? true : !['false', '0', 'no'].includes(inlineValue.toLowerCase())
        break
      case '--no-continue-on-error':
      case '--fail-fast':
        options.continueOnError = false
        break
      default:
        throw new Error(`Unknown argument: ${raw}`)
    }
  }

  if (!BOOK_GROUPS.includes(options.group)) {
    throw new Error(`Invalid --group "${options.group}". Expected one of: ${BOOK_GROUPS.join(', ')}.`)
  }
  return options
}

function usageText() {
  return [
    'Usage: node scripts/data/fetch-work-packs.mjs [options]',
    '',
    'Options:',
    '  --group <reviewed|no-en-missing|missing|all-books>  Book set to fetch (default: reviewed)',
    '  --work <id[,id...]>                                 Specific workId(s); repeatable or comma-separated',
    `  --packs <dir>                                       Target packs cache (default: ${DEFAULT_PACKS_DIR})`,
    `  --store-dir <dir>                                   Isolated ResourceStore root (default: ${DEFAULT_STORE_DIR})`,
    '  --seed-packs <dir>                                  Read-only seed packs directory (default: Study packs if present)',
    '  --no-seed                                           Disable read-only symlink seeding',
    '  --concurrency <N>                                   Max concurrent book fetches (default: 3)',
    '  --limit <N>                                         Cap number of books processed',
    '  --list-order                                        Print prioritized work order and exit',
    '  --dry-run                                           Inspect cached/seedable/to-fetch plan without writing',
    '  --continue-on-error / --no-continue-on-error        Continue past failures (default: true)',
    '  -h, --help                                          Show this help',
  ].join('\n')
}

function formatYearRange(startYear, endYear) {
  if (!Number.isFinite(startYear)) return 'unknown'
  const start = formatHistoricalYear(startYear)
  if (!Number.isFinite(endYear) || endYear === startYear) return start
  return `${start}–${formatHistoricalYear(endYear)}`
}

function printSummaryTable(summary, summaryPath) {
  const { counts, results } = summary
  console.log('')
  console.log('Fetch summary:')
  console.log(`  Total:   ${counts.total} (processed ${counts.processed})`)
  console.log(`  Cached:  ${counts.cached}`)
  console.log(`  Seeded:  ${counts.seeded}`)
  console.log(`  Fetched: ${counts.fetched}`)
  console.log(`  Failed:  ${counts.failed}`)
  console.log(`  Elapsed: ${(summary.durationMs / 1000).toFixed(1)}s`)
  if (summaryPath) console.log(`  Report:  ${summaryPath}`)

  const failed = results.filter((row) => row.status === 'failed')
  if (failed.length > 0) {
    console.log('')
    console.log('Failed works:')
    for (const row of failed) {
      console.log(`  - ${row.workId} (${row.resourceId}): ${row.error}`)
    }
  }
}

async function main() {
  let options
  try {
    options = parseCliArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error('')
    console.error(usageText())
    process.exit(2)
  }

  if (options.help) {
    console.log(usageText())
    return
  }

  const seedPacksDir = options.noSeed
    ? null
    : (options.seedPacksDir !== undefined ? options.seedPacksDir : defaultSeedPacksDir())

  let books = selectCatalogBooks({
    group: options.group,
    workIds: options.workIds,
  })

  if (options.workIds.length > 0) {
    const found = new Set(books.map((book) => book.workId))
    const unknown = options.workIds.filter((workId) => !found.has(workId))
    if (unknown.length > 0) {
      console.error(`Unknown chaptered-prose workId(s): ${unknown.join(', ')}`)
      process.exit(2)
    }
  }

  if (options.limit !== null) {
    books = books.slice(0, options.limit)
  }

  if (options.listOrder) {
    console.log(`Selected ${books.length} books (group=${options.group}):`)
    for (const [index, book] of books.entries()) {
      const rank = String(index + 1).padStart(3)
      const tier = `T${book.tier}`
      const lang = book.language.padEnd(7)
      const years = formatYearRange(book.startYear, book.endYear).padEnd(22)
      const rev = book.hasReviewedPack ? 'reviewed' : 'missing '
      console.log(`${rank}. [${tier}] ${lang} ${years} ${rev} ${book.workId} — ${book.title}`)
    }
    return
  }

  if (options.dryRun) {
    let cached = 0
    let wouldSeed = 0
    let wouldFetch = 0
    console.log(`Dry run for ${books.length} books (packs=${options.packsDir}, seed=${seedPacksDir ?? 'disabled'}):`)
    for (const [index, book] of books.entries()) {
      let action = 'fetch'
      const inPacks = await isWorkPackReadable(book.workId, options.packsDir)
      if (inPacks.ok) {
        action = 'cached'
        cached += 1
      } else if (seedPacksDir && resolve(seedPacksDir) !== resolve(options.packsDir) && (await isWorkPackReadable(book.workId, seedPacksDir)).ok) {
        action = 'seed'
        wouldSeed += 1
      } else {
        wouldFetch += 1
      }
      const rank = String(index + 1).padStart(3)
      console.log(`${rank}. [${action.padEnd(6)}] ${book.language.padEnd(4)} ${formatYearRange(book.startYear, book.endYear).padEnd(22)} ${book.workId} (${book.resource.assets.length} assets)`)
    }
    console.log('')
    console.log(`Dry-run totals: total=${books.length} cached=${cached} would-seed=${wouldSeed} would-fetch=${wouldFetch}`)
    return
  }

  console.log(`Fetching ${books.length} books (group=${options.group}, concurrency=${options.concurrency})`)
  console.log(`  packs:      ${options.packsDir}`)
  console.log(`  store-dir:  ${options.storeDir}`)
  console.log(`  seed-packs: ${seedPacksDir ?? 'disabled'}`)

  const summary = await fetchWorkPacks(books, {
    packsDir: options.packsDir,
    storeDir: options.storeDir,
    seedPacksDir,
    concurrency: options.concurrency,
    continueOnError: options.continueOnError,
    onProgress: (event) => {
      const prefix = `[${String((event.index ?? 0) + 1).padStart(String(books.length).length)}/${books.length}]`
      if (event.stage === 'cached') {
        console.log(`${prefix} cached   ${event.workId} (${event.editionId}, ${event.bookCount} divisions)`)
      } else if (event.stage === 'seeded') {
        console.log(`${prefix} seeded   ${event.workId} (${event.editionId}, ${event.bookCount} divisions)`)
      } else if (event.stage === 'fetching') {
        const mb = Number.isFinite(event.estimatedBytes) ? `${(event.estimatedBytes / (1024 * 1024)).toFixed(2)} MB` : 'unknown size'
        console.log(`${prefix} fetching ${event.workId} (${event.assets} assets, ${mb})...`)
      } else if (event.stage === 'retrying') {
        console.log(`${prefix} retrying ${event.workId} (attempt ${event.attempt}/${event.maxRetries}: ${event.reason})`)
      } else if (event.stage === 'fetched') {
        console.log(`${prefix} fetched  ${event.workId} (${event.editionId}, ${event.bookCount} divisions)`)
      } else if (event.stage === 'failed') {
        console.error(`${prefix} FAILED   ${event.workId}: ${event.error}`)
      }
    },
  })

  await mkdir(options.storeDir, { recursive: true })
  const summaryPath = join(options.storeDir, 'fetch-summary.json')
  const report = {
    ...summary,
    options: {
      group: options.group,
      workIds: options.workIds,
      packsDir: options.packsDir,
      storeDir: options.storeDir,
      seedPacksDir,
      concurrency: options.concurrency,
      limit: options.limit,
      continueOnError: options.continueOnError,
    },
  }
  await writeFile(summaryPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  printSummaryTable(summary, summaryPath)

  if (summary.counts.failed > 0) {
    process.exitCode = 1
  }
}

const isMainModule = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMainModule) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error))
    process.exit(1)
  })
}
