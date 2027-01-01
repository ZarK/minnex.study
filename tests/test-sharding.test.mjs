import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  SLOW_SUITE_WEIGHTS,
  discoverTestFiles,
  parseShardCliArgs,
  partitionTestFiles,
  selectShard,
} from '../scripts/release/run-test-shard.mjs'
import { WORK_NAME_PINS } from '../server/corpus/work-name-pins.mjs'
import {
  STANDARDS_SHARD_COUNT,
  partitionWorkNamePins,
} from './helpers/work-names-standards-shard.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('discoverTestFiles finds every tests/**/*.test.mjs in deterministic sorted POSIX order', () => {
  const files = discoverTestFiles(REPO_ROOT)
  assert.ok(files.length >= 280, `Expected >= 280 test files, found ${files.length}`)
  for (const file of files) {
    assert.ok(file.startsWith('tests/'), `Expected POSIX path under tests/: ${file}`)
    assert.ok(file.endsWith('.test.mjs'), `Expected *.test.mjs suffix: ${file}`)
    assert.equal(file.includes('\\'), false, `Path must use POSIX separators: ${file}`)
  }
  assert.ok(files.includes('tests/work-names-standards.test.mjs'))
  assert.ok(files.includes('tests/desktop-smoke-and-release.test.mjs'))
  assert.ok(files.includes('tests/test-sharding.test.mjs'))

  const sorted = [...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  assert.deepEqual(files, sorted)
})

test('union of shards 1..4 equals the exact full test file set with zero missed or duplicate files', () => {
  const allFiles = discoverTestFiles(REPO_ROOT)
  for (const total of [1, 2, 3, 4, 6]) {
    const shards = partitionTestFiles(allFiles, total, { rootDir: REPO_ROOT })
    assert.equal(shards.length, total)

    const seen = new Set()
    const union = []
    for (let i = 0; i < total; i += 1) {
      const shard = shards[i]
      assert.equal(shard.shard, i + 1)
      assert.equal(shard.total, total)
      for (const file of shard.files) {
        assert.equal(seen.has(file), false, `Duplicate assignment across shards (total=${total}): ${file}`)
        seen.add(file)
        union.push(file)
      }
      const viaSelect = selectShard({ shard: i + 1, total, rootDir: REPO_ROOT })
      assert.deepEqual(viaSelect.files, shard.files)
      assert.equal(viaSelect.totalFiles, allFiles.length)
    }

    union.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    assert.deepEqual(union, allFiles, `Union of shards 1..${total} must equal the exact full test file set`)
  }
})

test('4-way sharding is deterministic and separates heavy suites onto distinct shards', () => {
  const allFiles = discoverTestFiles(REPO_ROOT)
  const first = partitionTestFiles(allFiles, 4, { rootDir: REPO_ROOT })
  const reversed = partitionTestFiles([...allFiles].reverse(), 4, { rootDir: REPO_ROOT })
  assert.deepEqual(first, reversed, 'Shard partition must be invariant to input ordering')

  const shardOf = (target) => first.find((s) => s.files.includes(target))?.shard
  const standardsShard = shardOf('tests/work-names-standards.test.mjs')
  assert.ok(standardsShard >= 1 && standardsShard <= 4)

  // The four TEI/LPF standards shard files must each land on a distinct CI shard (1..4).
  const standardsShardFiles = [
    'tests/work-names-standards.test.mjs',
    'tests/work-names-standards-shard-2.test.mjs',
    'tests/work-names-standards-shard-3.test.mjs',
    'tests/work-names-standards-shard-4.test.mjs',
  ]
  const assignedStandardsShards = new Set(standardsShardFiles.map(shardOf))
  assert.equal(assignedStandardsShards.size, 4, 'All 4 work-names-standards shard files must run on separate CI shards')

  // The union of the 4 work-names-standards pack shards must equal 100% of WORK_NAME_PINS.
  const packShards = partitionWorkNamePins(STANDARDS_SHARD_COUNT)
  assert.equal(packShards.length, 4)
  const packUnion = packShards.flatMap((bucket) => bucket.workIds)
  assert.equal(new Set(packUnion).size, packUnion.length)
  assert.deepEqual(packUnion.sort(), Object.keys(WORK_NAME_PINS).sort())

  // The primary TEI/LPF standards suite must not share a shard with other major heavy suites.
  for (const heavy of [
    'tests/resource-acquisition.test.mjs',
    'tests/study-surfaces.test.mjs',
    'tests/study-contracts-and-intake.test.mjs',
    'tests/lineage-reign-umbrella.test.mjs',
    'tests/world-atlas-service.test.mjs',
    'tests/world-atlas-settlements.test.mjs',
    'tests/world-atlas-tiles.test.mjs',
  ]) {
    assert.notEqual(
      shardOf(heavy),
      standardsShard,
      `${heavy} must not be packed onto the same shard as tests/work-names-standards.test.mjs`,
    )
  }

  // Every configured slow-suite override must correspond to an existing test file.
  for (const slowFile of Object.keys(SLOW_SUITE_WEIGHTS)) {
    assert.ok(allFiles.includes(slowFile), `SLOW_SUITE_WEIGHTS entry not found on disk: ${slowFile}`)
  }

  // All 4 shards must be non-empty.
  for (const shard of first) {
    assert.ok(shard.files.length > 0, `Shard ${shard.shard}/4 must not be empty`)
  }
})

test('run-test-shard.mjs CLI validates arguments and outputs deterministic --dry-run --json plans', () => {
  assert.deepEqual(
    parseShardCliArgs(['--shard', '2', '--total', '4', '--dry-run', '--json']),
    { shard: 2, total: 4, rootDir: REPO_ROOT, dryRun: true, json: true },
  )
  assert.throws(() => parseShardCliArgs(['--shard', '0', '--total', '4']), /invalid --shard/i)
  assert.throws(() => parseShardCliArgs(['--shard', '5', '--total', '4']), /invalid --shard/i)
  assert.throws(() => parseShardCliArgs(['--shard', '1', '--total', '0']), /invalid --total/i)

  const allFiles = discoverTestFiles(REPO_ROOT)
  const collected = []
  for (const shard of [1, 2, 3, 4]) {
    const res = spawnSync(
      process.execPath,
      [join(REPO_ROOT, 'scripts', 'release', 'run-test-shard.mjs'), '--shard', String(shard), '--total', '4', '--dry-run', '--json'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    )
    assert.equal(res.status, 0, res.stderr)
    const parsed = JSON.parse(res.stdout)
    assert.equal(parsed.shard, shard)
    assert.equal(parsed.total, 4)
    assert.equal(parsed.totalFiles, allFiles.length)
    collected.push(...parsed.files)
  }
  collected.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  assert.deepEqual(collected, allFiles)
})

test('ci.yml and release.yml wire 4-way parallel test shards and preserve all release gates', () => {
  const ciWorkflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.ok(ciWorkflow.includes('uses: ZarK/minnex.core/.github/workflows/reusable-ci.yml@'))
  assert.ok(ciWorkflow.includes('shard: [1, 2, 3, 4]'))
  assert.ok(ciWorkflow.includes('node scripts/release/run-test-shard.mjs --shard ${{ matrix.shard }} --total 4'))
  assert.equal(/\btest:\s*pnpm test\b/.test(ciWorkflow), false, 'ci.yml must not run monolithic pnpm test alongside sharded test matrix')

  const releaseWorkflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
  assert.ok(releaseWorkflow.includes('static-gates:'))
  assert.ok(releaseWorkflow.includes('test-shards:'))
  assert.ok(releaseWorkflow.includes('node scripts/release/run-test-shard.mjs --shard ${{ matrix.shard }} --total 4'))
  // build-desktop runs in parallel with test-shards right after static-gates
  assert.match(releaseWorkflow, /build-desktop:[\s\S]*?needs:\s*\[plan,\s*static-gates\]/)
  // finalize-release gates on ALL checks: static-gates, test-shards, build-desktop, and smoke-test
  assert.match(
    releaseWorkflow,
    /finalize-release:[\s\S]*?needs:\s*\[plan,\s*static-gates,\s*test-shards,\s*build-desktop,\s*smoke-test\]/,
  )
})
