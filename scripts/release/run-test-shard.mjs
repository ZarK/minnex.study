#!/usr/bin/env node
/**
 * Deterministic weighted test-shard runner for Minnex Study.
 *
 * Discovers every `tests/**\/*.test.mjs` file in strict POSIX-path order,
 * assigns deterministic weights (file byte size + per-file process overhead +
 * known slow-suite weights), and partitions the full suite across N shards via
 * Longest Processing Time first (LPT) bin packing so heavy suites land on
 * separate shards and the union of shards 1..N is always an exact disjoint
 * partition of the entire test suite.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')

/** Per-file process startup and module import overhead weight (byte-equivalent). */
export const PER_FILE_BASE_WEIGHT = 15_000

/**
 * Deterministic slow-suite weight overrides (keyed by POSIX relative path).
 * Keeps corpus/WASM/live-server suites balanced across separate shards.
 */
export const SLOW_SUITE_WEIGHTS = Object.freeze({
  'tests/work-names-standards.test.mjs': 10_000_000,
  'tests/work-names-standards-shard-2.test.mjs': 2_500_000,
  'tests/work-names-standards-shard-3.test.mjs': 2_500_000,
  'tests/work-names-standards-shard-4.test.mjs': 2_500_000,
  'tests/resource-acquisition.test.mjs': 1_500_000,
  'tests/study-surfaces.test.mjs': 1_500_000,
  'tests/lineage-reign-umbrella.test.mjs': 900_000,
  'tests/pack-cli-and-local-extract.test.mjs': 700_000,
  'tests/study-contracts-and-intake.test.mjs': 700_000,
  'tests/study-surfaces-v2.test.mjs': 500_000,
  'tests/study-list-api.test.mjs': 450_000,
  'tests/background-map-service.test.mjs': 350_000,
  'tests/world-atlas-service.test.mjs': 300_000,
  'tests/world-atlas-settlements.test.mjs': 250_000,
  'tests/world-atlas-tiles.test.mjs': 250_000,
  'tests/world-atlas-finds-zoom.test.mjs': 200_000,
  'tests/world-atlas-craft.test.mjs': 200_000,
})

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Recursively discovers all `*.test.mjs` files under `tests/` and returns
 * deterministic, OS-independent POSIX relative paths sorted lexicographically.
 */
export function discoverTestFiles(rootDir = REPO_ROOT) {
  const testsRoot = path.join(rootDir, 'tests')
  if (!fs.existsSync(testsRoot)) {
    throw new Error(`Tests directory does not exist: '${testsRoot}'.`)
  }

  const found = []
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    entries.sort((a, b) => compareAscii(a.name, b.name))
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
        const rel = path.relative(rootDir, fullPath).split(path.sep).join('/')
        found.push(rel)
      }
    }
  }

  walk(testsRoot)
  found.sort(compareAscii)
  return found
}

/** Computes the deterministic positive scheduling weight for one test file. */
export function computeFileWeight(relPath, { rootDir = REPO_ROOT, weights = SLOW_SUITE_WEIGHTS } = {}) {
  const normalized = relPath.split(path.sep).join('/')
  if (weights && Object.prototype.hasOwnProperty.call(weights, normalized)) {
    const override = weights[normalized]
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
      return Math.round(override)
    }
  }
  const fullPath = path.join(rootDir, normalized)
  const size = fs.existsSync(fullPath) ? fs.statSync(fullPath).size : 0
  return PER_FILE_BASE_WEIGHT + size
}

/**
 * Deterministically partitions `files` into `totalShards` disjoint shards using
 * LPT (Longest Processing Time first) bin packing.
 */
export function partitionTestFiles(
  files,
  totalShards,
  { rootDir = REPO_ROOT, weights = SLOW_SUITE_WEIGHTS } = {},
) {
  if (!Number.isInteger(totalShards) || totalShards < 1) {
    throw new Error(`Invalid total shard count '${totalShards}'. Expected an integer >= 1.`)
  }

  const uniqueFiles = [...new Set(files.map((file) => file.split(path.sep).join('/')))]
  if (uniqueFiles.length !== files.length) {
    throw new Error('Duplicate test file paths provided to partitionTestFiles.')
  }

  const weighted = uniqueFiles.map((file) => ({
    file,
    weight: computeFileWeight(file, { rootDir, weights }),
  }))

  weighted.sort((a, b) => (b.weight - a.weight) || compareAscii(a.file, b.file))

  const buckets = Array.from({ length: totalShards }, (_, index) => ({
    shard: index + 1,
    total: totalShards,
    files: [],
    weight: 0,
  }))

  for (const item of weighted) {
    let target = buckets[0]
    for (let i = 1; i < buckets.length; i += 1) {
      if (buckets[i].weight < target.weight) {
        target = buckets[i]
      }
    }
    target.files.push(item.file)
    target.weight += item.weight
  }

  for (const bucket of buckets) {
    bucket.files.sort(compareAscii)
  }

  return buckets
}

/** Selects one 1-indexed shard (`1..total`) from the deterministic partition. */
export function selectShard({
  shard,
  total,
  rootDir = REPO_ROOT,
  files = null,
  weights = SLOW_SUITE_WEIGHTS,
}) {
  if (!Number.isInteger(total) || total < 1) {
    throw new Error(`Invalid --total '${total}'. Expected an integer >= 1.`)
  }
  if (!Number.isInteger(shard) || shard < 1 || shard > total) {
    throw new Error(`Invalid --shard '${shard}'. Expected an integer between 1 and ${total}.`)
  }

  const allFiles = files ?? discoverTestFiles(rootDir)
  const shards = partitionTestFiles(allFiles, total, { rootDir, weights })
  const selected = shards[shard - 1]
  return {
    shard: selected.shard,
    total: selected.total,
    totalFiles: allFiles.length,
    files: selected.files,
    weight: selected.weight,
  }
}

export function parseShardCliArgs(argv) {
  let shard = null
  let total = null
  let rootDir = REPO_ROOT
  let dryRun = false
  let json = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--shard' && i + 1 < argv.length) {
      shard = Number.parseInt(argv[++i], 10)
    } else if (arg === '--total' && i + 1 < argv.length) {
      total = Number.parseInt(argv[++i], 10)
    } else if (arg === '--root' && i + 1 < argv.length) {
      rootDir = path.resolve(argv[++i])
    } else if (arg === '--dry-run' || arg === '--list') {
      dryRun = true
    } else if (arg === '--json') {
      json = true
    } else {
      throw new Error(
        `Unknown option '${arg}'. Usage: node scripts/release/run-test-shard.mjs --shard <1..N> --total <N> [--root <dir>] [--dry-run] [--json]`,
      )
    }
  }

  if (!Number.isInteger(total) || total < 1) {
    throw new Error('Missing or invalid --total <N> (integer >= 1).')
  }
  if (!Number.isInteger(shard) || shard < 1 || shard > total) {
    throw new Error(`Missing or invalid --shard <1..${total}>.`)
  }

  return { shard, total, rootDir, dryRun, json }
}

export function runTestShard({
  shard,
  total,
  rootDir = REPO_ROOT,
  files = null,
  weights = SLOW_SUITE_WEIGHTS,
}) {
  const plan = selectShard({ shard, total, rootDir, files, weights })
  console.log(
    `[test-shard ${plan.shard}/${plan.total}] Running ${plan.files.length} of ${plan.totalFiles} test files (weight=${plan.weight})`,
  )
  if (plan.files.length === 0) {
    console.log(`[test-shard ${plan.shard}/${plan.total}] No test files assigned; exiting 0.`)
    return 0
  }

  const child = spawnSync(
    process.execPath,
    ['--test', '--test-concurrency=1', '--import', './tests/scratch-homes.mjs', ...plan.files],
    {
      cwd: rootDir,
      stdio: 'inherit',
    },
  )
  if (child.error) {
    throw child.error
  }
  return child.status ?? (child.signal ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseShardCliArgs(process.argv.slice(2))
  if (opts.dryRun) {
    const plan = selectShard({ shard: opts.shard, total: opts.total, rootDir: opts.rootDir })
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2))
    } else {
      console.log(
        `[test-shard ${plan.shard}/${plan.total}] ${plan.files.length}/${plan.totalFiles} files (weight=${plan.weight}):`,
      )
      for (const file of plan.files) console.log(file)
    }
    process.exit(0)
  }

  const exitCode = runTestShard({ shard: opts.shard, total: opts.total, rootDir: opts.rootDir })
  process.exit(exitCode)
}
