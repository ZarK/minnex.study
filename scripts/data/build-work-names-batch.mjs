#!/usr/bin/env node
// Resumable, prioritized batch runner for building `minnex.work-names/3` packs across the non-Bible
// `chaptered-prose` corpus using `scripts/data/build-work-names.mjs`.
//
// Books run in strict language + historical age priority order (via `enrich-work-relations.mjs`):
//   1. Norwegian (no/nb/nn/nor/nob/nno) and English (en/eng) works FIRST, oldest historical setting first.
//   2. All other languages, oldest historical setting first.
//
// Examples:
//   node scripts/data/build-work-names-batch.mjs --list-order --group no-en-missing --limit 25
//   node scripts/data/build-work-names-batch.mjs --group no-en-missing --dry-run --out /tmp/v3-stage
//   node scripts/data/build-work-names-batch.mjs --group no-en-missing --auto-fetch \
//     --url http://127.0.0.1:8080/v1 --model gemma-4-26b-a4b-it --concurrency 4 \
//     --out /tmp/v3-stage --cache "$HOME/.cache/minnex-work-names-v3" --shard 1/2

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FALLBACK_WORK_SETTINGS } from './build-work-names.mjs'
import { formatHistoricalYear, prioritizeWorks, workPriorityMetadata } from './enrich-work-relations.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../../server/corpus/historical-literature-works.mjs'
import { NAME_PACK_FORMAT_V3, validatePack } from '../../server/corpus/work-names.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUILD_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'build-work-names.mjs')

export const DEFAULT_REVIEWED_DIR = join(root, 'reviewed-sources', 'work-names')
export const DEFAULT_CACHE_DIR = join(homedir(), '.cache', 'minnex-work-names-v3')
export const DEFAULT_PACKS_DIR = join(DEFAULT_CACHE_DIR, 'packs')
export const DEFAULT_STORE_DIR = join(DEFAULT_CACHE_DIR, 'resource-store')
export const BATCH_GROUPS = Object.freeze(['no-en-missing', 'missing', 'all-books'])

/** Whether a catalog resource is a non-Bible `chaptered-prose` book with a `workId`. */
export function isChapteredBookResource(resource) {
  return resource?.validator?.kind === 'chaptered-prose' && Boolean(resource?.validator?.workId)
}

/**
 * Discovers all unique non-Bible `chaptered-prose` books in `catalog`, deduplicated by `workId`
 * (using the primary edition/resource entry) and sorted in NO/EN oldest-first -> other languages
 * oldest-first priority order.
 */
export function discoverCatalogBooks({
  reviewedDir = DEFAULT_REVIEWED_DIR,
  catalog = releaseResourceCatalog,
  works = HISTORICAL_LITERATURE_WORKS,
} = {}) {
  const byWorkId = new Map()
  for (const resource of catalog) {
    if (!isChapteredBookResource(resource)) continue
    const workId = resource.validator.workId
    if (byWorkId.has(workId)) continue
    byWorkId.set(workId, resource)
  }
  const discovered = []
  for (const [workId, resource] of byWorkId.entries()) {
    const hasCatalogShelf = Number.isInteger(resource?.shelf?.startYear) && Number.isInteger(resource?.shelf?.endYear)
    const fallbackSetting = !hasCatalogShelf ? (FALLBACK_WORK_SETTINGS[workId] ?? null) : null
    const meta = workPriorityMetadata(workId, {
      pack: fallbackSetting ? { setting: { startYear: fallbackSetting.startYear, endYear: fallbackSetting.endYear } } : null,
      works,
      catalog,
    })
    const hasReviewedPack = Boolean(reviewedDir) && existsSync(join(reviewedDir, `${workId}.names.json`))
    discovered.push({
      ...meta,
      resourceId: resource.id,
      editionId: resource.validator.editionId,
      hasReviewedPack,
      hasCatalogShelf,
      fallbackSetting,
    })
  }
  return prioritizeWorks(discovered)
}

/** Parses a 1-based shard spec `<i/n>` (e.g. `1/2`, `2/2`). */
export function parseShard(spec) {
  const match = /^(\d+)\/(\d+)$/u.exec(String(spec ?? '').trim())
  if (!match) throw new Error(`Invalid --shard "${spec}" (expected <1..N>/<N>, e.g. 1/2).`)
  const index = Number(match[1])
  const total = Number(match[2])
  if (total < 1 || index < 1 || index > total) {
    throw new Error(`Invalid --shard "${spec}": index must be between 1 and ${total}.`)
  }
  return { index, total, spec: `${index}/${total}` }
}

/** Partitions `items` deterministically across shards by interleaved index (`idx % total === index - 1`). */
export function applyShard(items, shardSpec) {
  if (!shardSpec) return [...items]
  const { index, total } = typeof shardSpec === 'string' ? parseShard(shardSpec) : shardSpec
  return items.filter((_, idx) => (idx % total) === (index - 1))
}

/**
 * Selects prioritized works for a batch run according to `group`, optional `workIds`, `shard`, and `limit`.
 * - `no-en-missing`: NO/EN (`tier === 0`) books without a pack in `reviewedDir`.
 * - `missing`: ALL non-Bible books without a pack in `reviewedDir`.
 * - `all-books`: ALL non-Bible books.
 * When `workIds` is non-empty, selects those exact workIds (still in priority order) and throws if any are unknown.
 */
export function selectBatchWorks({
  group = 'no-en-missing',
  workIds = [],
  shard = null,
  limit = null,
  reviewedDir = DEFAULT_REVIEWED_DIR,
  catalog = releaseResourceCatalog,
  works = HISTORICAL_LITERATURE_WORKS,
} = {}) {
  if (!BATCH_GROUPS.includes(group)) {
    throw new Error(`Unknown --group "${group}" (expected one of: ${BATCH_GROUPS.join(', ')}).`)
  }
  const allBooks = discoverCatalogBooks({ reviewedDir, catalog, works })
  let selected
  if (Array.isArray(workIds) && workIds.length > 0) {
    const requested = new Set(workIds)
    const known = new Set(allBooks.map((item) => item.workId))
    const unknown = [...requested].filter((id) => !known.has(id))
    if (unknown.length > 0) {
      throw new Error(`Unknown chaptered-prose workId(s): ${unknown.join(', ')}.`)
    }
    selected = allBooks.filter((item) => requested.has(item.workId))
  } else if (group === 'no-en-missing') {
    selected = allBooks.filter((item) => item.tier === 0 && !item.hasReviewedPack)
  } else if (group === 'missing') {
    selected = allBooks.filter((item) => !item.hasReviewedPack)
  } else {
    selected = allBooks
  }
  if (shard) selected = applyShard(selected, shard)
  if (Number.isInteger(limit) && limit > 0) selected = selected.slice(0, limit)
  return selected
}

/**
 * Checks whether `<filePath>` already exists and is a valid `minnex.work-names/3` pack
 * passing `validatePack`. Used for millisecond-fast resumable skipping.
 */
export function isExistingValidV3Pack(filePath, expectedWorkId = null) {
  if (!existsSync(filePath)) return { valid: false, reason: 'missing' }
  let pack
  try {
    pack = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    return { valid: false, reason: `invalid JSON: ${error.message}` }
  }
  if (pack?.format !== NAME_PACK_FORMAT_V3) {
    return { valid: false, reason: `format is ${pack?.format ?? 'unknown'}, expected ${NAME_PACK_FORMAT_V3}` }
  }
  if (expectedWorkId && pack.workId !== expectedWorkId) {
    return { valid: false, reason: `workId mismatch (${pack.workId} !== ${expectedWorkId})` }
  }
  const problems = validatePack(pack)
  if (problems.length > 0) {
    return { valid: false, reason: `validation failed: ${problems.slice(0, 3).join('; ')}` }
  }
  return { valid: true, pack }
}

/** Resolves the status JSON path for a batch run: shard-specific when sharded so concurrent shards never collide. */
export function statusFilePath(cacheDir, shard = null) {
  if (!shard) return join(cacheDir, 'batch-status.json')
  const { index, total } = typeof shard === 'string' ? parseShard(shard) : shard
  return join(cacheDir, `batch-status-shard-${index}of${total}.json`)
}

/** Reads previously failed `workId`s from one or more prior batch status JSON file(s). */
export function readFailedWorkIdsFromStatusFiles(files = []) {
  const failed = new Set()
  const list = Array.isArray(files) ? files : (files ? [files] : [])
  for (const file of list) {
    if (!file || !existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      for (const work of parsed?.works ?? []) {
        if (work?.status === 'failed' && typeof work.workId === 'string' && work.workId) {
          failed.add(work.workId)
        }
      }
    } catch { /* ignore unreadable or partial status files */ }
  }
  return failed
}

/** Builds CLI arguments passed to `scripts/data/build-work-names.mjs` for one book. */
export function buildChildArgs(item, options) {
  const workId = typeof item === 'string' ? item : item.workId
  const childArgs = [
    workId,
    '--packs', options.packsDir,
    '--url', options.url,
    '--model', options.model,
    '--cache', options.cacheDir,
    '--out', options.outDir,
  ]
  if (options.wikidataCache) childArgs.push('--wikidata-cache', options.wikidataCache)
  if (options.appsDir) childArgs.push('--apps', options.appsDir)
  if (options.checkModel) childArgs.push('--check-model', options.checkModel)
  if (options.concurrency !== null && options.concurrency !== undefined) childArgs.push('--concurrency', String(options.concurrency))
  if (options.batchSize !== null && options.batchSize !== undefined) childArgs.push('--batch-size', String(options.batchSize))
  if (options.gpuLock) childArgs.push('--gpu-lock', options.gpuLock)
  if (options.api) childArgs.push('--api', options.api)
  if (options.cookie) childArgs.push('--cookie', options.cookie)
  if (typeof item === 'object' && item?.fallbackSetting) {
    childArgs.push('--setting', `${item.fallbackSetting.startYear}:${item.fallbackSetting.endYear}`)
  }
  if (options.noWikidata) childArgs.push('--no-wikidata')
  if (options.noRelations) childArgs.push('--no-relations')
  if (options.noPin) childArgs.push('--no-pin')
  return childArgs
}

/** Formats a duration in seconds as a concise human string (`42s`, `3m 12s`, `1h 24m`). */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return 'n/a'
  const rounded = Math.round(seconds)
  if (rounded < 60) return `${rounded}s`
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor((rounded % 3600) / 60)
  const secs = rounded % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m ${secs}s`
}

let atomicWriteSeq = 0

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  atomicWriteSeq += 1
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${atomicWriteSeq}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(tmpPath, filePath)
}

function spawnBuildChild(childArgs, { onChild = null } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [BUILD_SCRIPT, ...childArgs], {
      cwd: root,
      stdio: 'inherit',
    })
    if (onChild) onChild(child)
    child.on('error', (error) => {
      resolvePromise({ ok: false, exitCode: 1, signal: null, error: error.message })
    })
    child.on('close', (code, signal) => {
      if (code === 0) resolvePromise({ ok: true, exitCode: 0, signal: null })
      else resolvePromise({ ok: false, exitCode: code ?? 1, signal: signal ?? null, error: signal ? `killed by ${signal}` : `exited with code ${code}` })
    })
  })
}

/** Prints a prioritized batch queue to stdout (optionally annotating existing valid v3 packs in `outDir`). */
export function printBatchQueue(queue, { group, workIds = [], shard, outDir = null, force = false } = {}) {
  const scopeLabel = workIds.length > 0 ? `work=${workIds.join(',')}` : `group=${group}`
  const shardLabel = shard ? `, shard ${shard}` : ''
  console.log(`Prioritized build queue (${queue.length} works, ${scopeLabel}${shardLabel} — NO/EN oldest-first, then other languages oldest-first):`)
  for (const [index, item] of queue.entries()) {
    const tierLabel = item.tier === 0 ? 'NO/EN' : 'OTHER'
    const era = `${formatHistoricalYear(item.startYear)}–${formatHistoricalYear(item.endYear)}`
    let statusTag = ''
    if (outDir) {
      const check = isExistingValidV3Pack(join(outDir, `${item.workId}.names.json`), item.workId)
      statusTag = check.valid && !force ? ' [skip: valid v3]' : ' [build]'
    }
    const fallbackNote = item.fallbackSetting ? ' (fallback setting)' : ''
    console.log(`  ${String(index + 1).padStart(3, ' ')}. [${tierLabel}] ${item.language.padEnd(4)} ${era.padEnd(20)} ${item.workId}${statusTag}${fallbackNote}`)
  }
}

/**
 * Executes a resumable batch build over `queue`, writing `<cacheDir>/batch-status.json` (or
 * `<cacheDir>/batch-status-shard-<i-of-n>.json` when sharded) after each book.
 * Accepts optional `spawnWork` and `fetchWork` overrides for deterministic testing without real LLMs.
 */
export async function runBatch(queue, options) {
  const {
    group = 'no-en-missing',
    shard = null,
    force = false,
    packsDir = DEFAULT_PACKS_DIR,
    outDir = DEFAULT_REVIEWED_DIR,
    cacheDir = DEFAULT_CACHE_DIR,
    wikidataCache = null,
    storeDir = DEFAULT_STORE_DIR,
    seedPacksDir = undefined,
    noSeed = false,
    autoFetch = false,
    skipFailedStatus = [],
    continueOnError = true,
    url = null,
    model = null,
    checkModel = null,
    concurrency = null,
    batchSize = null,
    spawnWork = spawnBuildChild,
    fetchWork = null,
    log = console.log,
    logError = console.error,
  } = options

  mkdirSync(outDir, { recursive: true })
  mkdirSync(cacheDir, { recursive: true })

  let ensureWorkPackFetched = fetchWork
  if (autoFetch && !ensureWorkPackFetched) {
    const fetcher = await import('./fetch-work-packs.mjs')
    ensureWorkPackFetched = fetcher.ensureWorkPackFetched
  }

  const startedAtMs = Date.now()
  const startedAt = new Date(startedAtMs).toISOString()
  const parsedShard = shard ? parseShard(shard) : null
  const statusFile = statusFilePath(cacheDir, parsedShard)
  const skipFailedWorkIds = !force ? readFailedWorkIdsFromStatusFiles(skipFailedStatus) : new Set()

  const records = []
  const builtDurations = []
  let builtCount = 0
  let skippedCount = 0
  let failedCount = 0
  let state = 'running'
  let currentWorkId = null
  let activeChild = null

  const writeStatus = () => {
    const elapsedSeconds = Math.round(((Date.now() - startedAtMs) / 1000) * 10) / 10
    const completed = records.length
    const remaining = Math.max(0, queue.length - completed)
    const averageBuiltSeconds = builtDurations.length > 0
      ? Math.round((builtDurations.reduce((sum, s) => sum + s, 0) / builtDurations.length) * 10) / 10
      : null
    const etaSeconds = averageBuiltSeconds !== null ? Math.round(averageBuiltSeconds * remaining) : null
    const snapshot = {
      updatedAt: new Date().toISOString(),
      startedAt,
      state,
      group,
      shard: parsedShard ? parsedShard.spec : null,
      outDir,
      packsDir,
      cacheDir,
      ...(wikidataCache ? { wikidataCache } : {}),
      model,
      checkModel: checkModel ?? model,
      concurrency,
      batchSize,
      total: queue.length,
      completed,
      counts: {
        built: builtCount,
        skipped: skippedCount,
        failed: failedCount,
        remaining,
      },
      elapsedSeconds,
      averageBuiltSeconds,
      etaSeconds,
      currentWorkId,
      works: records,
    }
    writeJsonAtomic(statusFile, snapshot)
    return snapshot
  }

  const onSignal = (signal) => {
    state = 'interrupted'
    if (activeChild && !activeChild.killed) {
      try { activeChild.kill(signal) } catch { /* ignore */ }
    }
    writeStatus()
    process.exit(130)
  }
  const shouldHookSignals = spawnWork === spawnBuildChild
  if (shouldHookSignals) {
    process.on('SIGINT', onSignal)
    process.on('SIGTERM', onSignal)
  }

  writeStatus()

  try {
    for (let idx = 0; idx < queue.length; idx += 1) {
      const item = queue[idx]
      const { workId, language, startYear, endYear } = item
      const era = `${formatHistoricalYear(startYear)}–${formatHistoricalYear(endYear)}`
      const targetFile = join(outDir, `${workId}.names.json`)
      const workStartMs = Date.now()
      currentWorkId = workId

      // Resumability check: skip existing valid minnex.work-names/3 packs in milliseconds unless --force.
      if (!force) {
        const existing = isExistingValidV3Pack(targetFile, workId)
        if (existing.valid) {
          const elapsedSec = Math.round(((Date.now() - workStartMs) / 1000) * 1000) / 1000
          skippedCount += 1
          records.push({
            index: idx + 1,
            workId,
            status: 'skipped-existing',
            elapsedSeconds: elapsedSec,
            finishedAt: new Date().toISOString(),
          })
          currentWorkId = null
          const snapshot = writeStatus()
          log(`[${idx + 1}/${queue.length}] ${workId} (${language}, ${era}) — skipped existing valid v3 pack (${Math.round(elapsedSec * 1000)} ms; built=${builtCount}, skipped=${skippedCount}, failed=${failedCount}, remaining=${snapshot.counts.remaining})`)
          continue
        }
        if (skipFailedWorkIds.has(workId)) {
          const elapsedSec = Math.round(((Date.now() - workStartMs) / 1000) * 1000) / 1000
          skippedCount += 1
          records.push({
            index: idx + 1,
            workId,
            status: 'skipped-prior-failure',
            elapsedSeconds: elapsedSec,
            finishedAt: new Date().toISOString(),
          })
          currentWorkId = null
          const snapshot = writeStatus()
          log(`[${idx + 1}/${queue.length}] ${workId} (${language}, ${era}) — skipped prior failure from --skip-failed-status (built=${builtCount}, skipped=${skippedCount}, failed=${failedCount}, remaining=${snapshot.counts.remaining})`)
          continue
        }
      }

      const elapsedBefore = (Date.now() - startedAtMs) / 1000
      const remainingBefore = queue.length - idx
      const avgBefore = builtDurations.length > 0
        ? builtDurations.reduce((sum, s) => sum + s, 0) / builtDurations.length
        : null
      const etaBefore = avgBefore !== null ? formatDuration(avgBefore * remainingBefore) : 'calculating'
      log(`\n=== [${idx + 1}/${queue.length}] ${workId} (${language}, ${era}) — starting (elapsed ${formatDuration(elapsedBefore)}, ETA ~${etaBefore}) ===`)
      writeStatus()

      // Optional --auto-fetch: ensure book edition text is installed into packsDir before building.
      let fetchStatus = null
      if (autoFetch && ensureWorkPackFetched) {
        try {
          const fetchOpts = {
            packsDir,
            storeDir,
            ...(noSeed ? { seedPacksDir: null } : seedPacksDir !== undefined ? { seedPacksDir } : {}),
          }
          const fetched = await ensureWorkPackFetched(workId, fetchOpts)
          fetchStatus = fetched?.status ?? 'fetched'
          if (fetched?.status === 'failed') {
            throw new Error(fetched.error || 'fetch failed')
          }
          log(`[${idx + 1}/${queue.length}] ${workId}: pack ready (${fetchStatus})`)
        } catch (error) {
          const elapsedSec = Math.round(((Date.now() - workStartMs) / 1000) * 10) / 10
          failedCount += 1
          records.push({
            index: idx + 1,
            workId,
            status: 'failed',
            stage: 'fetch',
            error: error.message,
            elapsedSeconds: elapsedSec,
            finishedAt: new Date().toISOString(),
          })
          currentWorkId = null
          const snapshot = writeStatus()
          logError(`=== [${idx + 1}/${queue.length}] ${workId} — FAILED during auto-fetch in ${formatDuration(elapsedSec)}: ${error.message} (remaining=${snapshot.counts.remaining}) ===`)
          if (!continueOnError) {
            state = 'failed'
            return writeStatus()
          }
          continue
        }
      }

      const childArgs = buildChildArgs(item, {
        ...options,
        packsDir,
        outDir,
        cacheDir,
        wikidataCache,
        url,
        model,
        checkModel,
        concurrency,
        batchSize,
      })
      const result = await spawnWork(childArgs, {
        item,
        onChild: (child) => { activeChild = child },
      })
      activeChild = null
      const elapsedSec = Math.round(((Date.now() - workStartMs) / 1000) * 10) / 10
      builtDurations.push(elapsedSec)

      if (result.ok) {
        const verified = isExistingValidV3Pack(targetFile, workId)
        if (!verified.valid) {
          failedCount += 1
          records.push({
            index: idx + 1,
            workId,
            status: 'failed',
            stage: 'verify',
            fetchStatus,
            error: `output pack invalid after build (${verified.reason})`,
            elapsedSeconds: elapsedSec,
            finishedAt: new Date().toISOString(),
          })
          currentWorkId = null
          const snapshot = writeStatus()
          logError(`=== [${idx + 1}/${queue.length}] ${workId} — FAILED post-build validation in ${formatDuration(elapsedSec)}: ${verified.reason} ===`)
          if (!continueOnError) {
            state = 'failed'
            return writeStatus()
          }
          continue
        }
        builtCount += 1
        records.push({
          index: idx + 1,
          workId,
          status: 'built',
          fetchStatus,
          counts: verified.pack.counts,
          coverage: verified.pack.quality?.coverage ?? null,
          correctness: verified.pack.quality?.correctness ?? null,
          elapsedSeconds: elapsedSec,
          finishedAt: new Date().toISOString(),
        })
        currentWorkId = null
        const snapshot = writeStatus()
        const etaAfter = snapshot.etaSeconds !== null ? formatDuration(snapshot.etaSeconds) : 'n/a'
        log(`=== [${idx + 1}/${queue.length}] ${workId} — BUILT in ${formatDuration(elapsedSec)} (built=${builtCount}, skipped=${skippedCount}, failed=${failedCount}, remaining=${snapshot.counts.remaining}, ETA=${etaAfter}) ===`)
      } else {
        failedCount += 1
        records.push({
          index: idx + 1,
          workId,
          status: 'failed',
          stage: 'build',
          fetchStatus,
          exitCode: result.exitCode ?? 1,
          error: result.error ?? `exited with code ${result.exitCode ?? 1}`,
          elapsedSeconds: elapsedSec,
          finishedAt: new Date().toISOString(),
        })
        currentWorkId = null
        const snapshot = writeStatus()
        const etaAfter = snapshot.etaSeconds !== null ? formatDuration(snapshot.etaSeconds) : 'n/a'
        logError(`=== [${idx + 1}/${queue.length}] ${workId} — FAILED in ${formatDuration(elapsedSec)} (${result.error ?? `exit ${result.exitCode}`}; built=${builtCount}, skipped=${skippedCount}, failed=${failedCount}, remaining=${snapshot.counts.remaining}, ETA=${etaAfter}) ===`)
        if (!continueOnError) {
          state = 'failed'
          return writeStatus()
        }
      }
    }

    state = failedCount > 0 ? 'completed-with-errors' : 'completed'
    currentWorkId = null
    const finalStatus = writeStatus()
    log(`\nBatch finished (${state}) in ${formatDuration(finalStatus.elapsedSeconds)}: built=${builtCount}, skipped=${skippedCount}, failed=${failedCount}, total=${queue.length}. Status written to ${statusFile}.`)
    return finalStatus
  } finally {
    if (shouldHookSignals) {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
    }
  }
}

function parseCliArgs(argv) {
  const options = new Map()
  const workIds = []
  const skipFailedStatus = []
  const flags = new Set()
  let continueOnError = true

  const valueOptions = new Set([
    'group', 'work', 'shard', 'limit', 'packs', 'out', 'cache', 'wikidata-cache', 'url', 'apps',
    'model', 'check-model', 'concurrency', 'batch-size', 'gpu-lock', 'api', 'cookie',
    'store-dir', 'seed-packs', 'skip-failed-status',
  ])

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      flags.add('help')
      continue
    }
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    const inlineVal = eq >= 0 ? arg.slice(eq + 1) : null

    if (name === 'continue-on-error') {
      if (inlineVal !== null) {
        continueOnError = inlineVal !== 'false' && inlineVal !== '0'
      } else if (argv[i + 1] === 'false' || argv[i + 1] === 'true') {
        continueOnError = argv[i + 1] === 'true'
        i += 1
      } else {
        continueOnError = true
      }
      continue
    }
    if (name === 'no-continue-on-error' || name === 'fail-fast') {
      continueOnError = false
      continue
    }

    if (valueOptions.has(name)) {
      const value = inlineVal !== null ? inlineVal : argv[i + 1]
      if (inlineVal === null && value !== undefined && !value.startsWith('--')) i += 1
      if (name === 'work') {
        for (const piece of String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean)) workIds.push(piece)
      } else if (name === 'skip-failed-status') {
        for (const piece of String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean)) skipFailedStatus.push(piece)
      } else if (value !== undefined) {
        options.set(name, value)
      }
      continue
    }

    flags.add(name)
  }

  return {
    option: (name) => options.get(name),
    flag: (name) => flags.has(name),
    workIds,
    skipFailedStatus,
    continueOnError,
  }
}

function usageText() {
  return [
    'Usage: build-work-names-batch.mjs [options]',
    '',
    'Selection:',
    '  --group no-en-missing | missing | all-books   Queue group (default: no-en-missing)',
    '  --work <id[,id...]>                           Build specific work(s) (repeatable)',
    '  --shard <i/n>                                 Interleaved multi-GPU shard (1-based, e.g. 1/2)',
    '  --limit <N>                                   Cap number of works after sharding',
    '  --list-order                                  Print prioritized queue and exit',
    '  --dry-run                                     Show skip/build plan without executing',
    '  --force                                       Rebuild even if valid v3 pack exists in --out',
    '',
    'Paths & fetching:',
    `  --packs <dir>                                 Installed edition packs dir (default: ${DEFAULT_PACKS_DIR})`,
    `  --out <dir>                                   Output dir for .names.json (default: ${DEFAULT_REVIEWED_DIR})`,
    `  --cache <dir>                                 Cache & batch-status*.json dir (default: ${DEFAULT_CACHE_DIR})`,
    '  --wikidata-cache <file>                       Optional shared Wikidata JSONL cache path (forwarded to builder)',
    '  --skip-failed-status <file[,file...]>         Skip works recorded as failed in prior status JSON file(s)',
    '  --auto-fetch                                  Fetch missing edition texts via fetch-work-packs.mjs',
    `  --store-dir <dir>                             ResourceStore cache for --auto-fetch (default: ${DEFAULT_STORE_DIR})`,
    '  --seed-packs <dir>                            Read-only seed packs dir for --auto-fetch',
    '  --no-seed                                     Disable read-only seeding during --auto-fetch',
    '',
    'LLM & builder options (forwarded to build-work-names.mjs):',
    '  --url <url>                                   OpenAI-compatible backend URL (required unless --list-order/--dry-run)',
    '  --model <id>                                  Primary model id (required unless --list-order/--dry-run)',
    '  --check-model <id>                            Optional quality-check model (defaults to --model)',
    '  --apps <dir>                                  Optional Minnex/Memex Node apps dir (omit for direct HTTP)',
    '  --concurrency <N>                             Bounded concurrent LLM requests per book',
    '  --batch-size <N>                              Stage 5 relation batch size',
    '  --gpu-lock <dir>                              Optional shared GPU lock folder',
    '  --api <url> --cookie <file>                   Optional Study world-map search API',
    '  --no-wikidata                                 Skip Wikidata lookup',
    '  --no-relations                                Skip Stage 5 person-place relations',
    '  --no-pin                                      Skip catalog re-pinning',
    '  --continue-on-error | --no-continue-on-error  Continue past failed works (default: true)',
  ].join('\n')
}

async function main() {
  const { option, flag, workIds, skipFailedStatus, continueOnError } = parseCliArgs(process.argv.slice(2))
  if (flag('help')) {
    console.log(usageText())
    return
  }

  const group = option('group') ?? 'no-en-missing'
  const listOrder = flag('list-order')
  const dryRun = flag('dry-run')
  const force = flag('force')
  const shard = option('shard') ?? null
  const limitRaw = option('limit')
  const limit = limitRaw !== undefined ? Math.max(1, Math.floor(Number(limitRaw))) : null
  if (limitRaw !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    console.error(`Invalid --limit "${limitRaw}" (expected a positive integer).`)
    process.exit(2)
  }

  let parsedShard = null
  if (shard) {
    try {
      parsedShard = parseShard(shard)
    } catch (error) {
      console.error(error.message)
      process.exit(2)
    }
  }
  const packsDir = option('packs') ? resolve(option('packs')) : DEFAULT_PACKS_DIR
  const outDir = option('out') ? resolve(option('out')) : DEFAULT_REVIEWED_DIR
  const cacheDir = option('cache') ? resolve(option('cache')) : DEFAULT_CACHE_DIR
  const wikidataCache = option('wikidata-cache') ? resolve(option('wikidata-cache')) : null
  const baseStoreDir = option('store-dir') ? resolve(option('store-dir')) : DEFAULT_STORE_DIR
  // Isolate per-shard ResourceStore staging roots so concurrent --auto-fetch shards never interfere
  // during orphan staging sweeps while publishing disjoint workId packs into packsDir.
  const storeDir = parsedShard
    ? join(baseStoreDir, `shard-${parsedShard.index}of${parsedShard.total}`)
    : baseStoreDir
  const seedPacksDir = option('seed-packs') ? resolve(option('seed-packs')) : undefined
  const noSeed = flag('no-seed')
  const appsDir = option('apps') ? resolve(option('apps')) : null
  const url = option('url') ?? null
  const model = option('model') ?? null
  const checkModel = option('check-model') ?? null
  const concurrency = option('concurrency') !== undefined ? Math.max(1, Math.floor(Number(option('concurrency')) || 1)) : null
  const batchSize = option('batch-size') !== undefined ? Math.max(1, Math.floor(Number(option('batch-size')) || 16)) : null
  const gpuLock = option('gpu-lock') ? resolve(option('gpu-lock')) : null
  const api = option('api') ?? null
  const cookie = option('cookie') ? resolve(option('cookie')) : null
  const noWikidata = flag('no-wikidata')
  const noRelations = flag('no-relations')
  const noPin = flag('no-pin')
  const autoFetch = flag('auto-fetch')
  const resolvedSkipFailedStatus = skipFailedStatus.map((file) => resolve(file))

  let queue
  try {
    queue = selectBatchWorks({ group, workIds, shard, limit })
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }

  if (listOrder) {
    printBatchQueue(queue, { group, workIds, shard })
    return
  }

  if (dryRun) {
    printBatchQueue(queue, { group, workIds, shard, outDir, force })
    let wouldSkip = 0
    let wouldBuild = 0
    for (const item of queue) {
      const existing = !force && isExistingValidV3Pack(join(outDir, `${item.workId}.names.json`), item.workId).valid
      if (existing) wouldSkip += 1
      else wouldBuild += 1
    }
    console.log(`\n[dry-run] Summary: total=${queue.length}, wouldBuild=${wouldBuild}, wouldSkip=${wouldSkip}, packs=${packsDir}, out=${outDir}, cache=${cacheDir}, autoFetch=${autoFetch}`)
    return
  }

  if (!url || !model) {
    console.error('Batch execution requires --url <url> and --model <id> (or pass --list-order / --dry-run).\n')
    console.error(usageText())
    process.exit(2)
  }

  const finalStatus = await runBatch(queue, {
    group,
    shard,
    force,
    packsDir,
    outDir,
    cacheDir,
    wikidataCache,
    storeDir,
    seedPacksDir,
    noSeed,
    appsDir,
    url,
    model,
    checkModel,
    concurrency,
    batchSize,
    gpuLock,
    api,
    cookie,
    noWikidata,
    noRelations,
    noPin,
    autoFetch,
    skipFailedStatus: resolvedSkipFailedStatus,
    continueOnError,
  })

  if (finalStatus.state === 'failed' || (finalStatus.counts.failed > 0 && !continueOnError)) {
    process.exit(1)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
