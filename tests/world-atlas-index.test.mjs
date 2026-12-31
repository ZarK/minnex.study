// Schema, RTree-parity, and index-store tests for the derived worldwide atlas
// index (server/atlas/world/world-atlas-schema.mjs and
// world-atlas-index-store.mjs), exercised against pinned authentic rows from a
// real dry-run build (tests/fixtures/world-atlas-rows.mjs).

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  WORLD_ATLAS_SCHEMA_VERSION,
  createWorldAtlasIndexes,
  createWorldAtlasSchema,
  validateRtreeParity,
} from '../server/atlas/world/world-atlas-schema.mjs'
import { WORLD_ATLAS_BUILD_VERSIONS, prebuiltCompatibilityKeyForAssets } from '../server/atlas/world/world-atlas-builder.mjs'
import { WorldAtlasIndexStore } from '../server/atlas/world/world-atlas-index-store.mjs'
import { insertWorldAtlasFixture, ROMAN_EMPIRE_117 } from './fixtures/world-atlas-rows.mjs'

async function temporaryDirectory(context, prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  context.after(async () => {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  return directory
}

// Opens the fixture database inside its own temporary directory with ONE cleanup hook
// that closes the handle before removing the directory. Windows refuses to unlink a
// file with an open handle, so close-then-remove must be a single ordered disposer —
// two separate `after` hooks run first-registered-first and would remove first.
async function fixtureWorkspace(context, prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  const database = new DatabaseSync(join(directory, 'atlas.sqlite'))
  context.after(async () => {
    try {
      database.close()
    } catch {
      // Already closed by the test body; removal below still runs.
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  createWorldAtlasIndexes(database)
  return database
}

test('the schema accepts the pinned authentic rows and validateRtreeParity reports exact parity', async (context) => {
  const database = await fixtureWorkspace(context, 'memex-world-atlas-index-')

  assert.equal(database.prepare('PRAGMA user_version').get().user_version, WORLD_ATLAS_SCHEMA_VERSION)
  assert.deepEqual(validateRtreeParity(database), [])

  // A feature without its bounds row is a parity violation.
  database.prepare('DELETE FROM territory_bounds WHERE id = ?').run(ROMAN_EMPIRE_117.id)
  const missing = validateRtreeParity(database)
  assert.ok(missing.length >= 1, 'a missing bounds row must be reported')
  assert.ok(missing.some((problem) => /territories: 1 features have no territory_bounds entry/.test(problem)), missing.join('; '))

  // Restore parity, then add an orphan bounds row: also a violation.
  database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
    .run(ROMAN_EMPIRE_117.id, ROMAN_EMPIRE_117.min_lon, ROMAN_EMPIRE_117.max_lon, ROMAN_EMPIRE_117.min_lat, ROMAN_EMPIRE_117.max_lat)
  assert.deepEqual(validateRtreeParity(database), [])

  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
    .run(999_999, 0, 1, 0, 1)
  const orphaned = validateRtreeParity(database)
  assert.ok(orphaned.some((problem) => /landmark_bounds: 1 entries have no landmarks feature/.test(problem)), orphaned.join('; '))
})

test('STRICT and CHECK constraints reject inverted year ranges and out-of-range coordinates', async (context) => {
  const database = await fixtureWorkspace(context, 'memex-world-atlas-checks-')

  // valid_from > valid_to violates CHECK (valid_from <= valid_to).
  assert.throws(() => {
    database.prepare(`
      INSERT INTO territories (
        id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
        territory_type, min_lon, min_lat, max_lon, max_lat,
        geometry_detail_json, geometry_world_json,
        original_point_count, detail_point_count, world_point_count
      ) VALUES (900001, 'cliopatria', 900001, 'Inverted range', 100, 50, 100, 50,
                'POLITY', 0, 0, 1, 1, '{}', '{}', 1, 1, 1)
    `).run()
  }, /CHECK/i)

  // Longitude outside [-180, 180] violates the radiocarbon CHECK.
  assert.throws(() => {
    database.prepare(`
      INSERT INTO radiocarbon_samples (
        id, source_id, source_row, calibration_status, calibration_source_id,
        longitude, latitude, continent
      ) VALUES (900002, 'p3k14c', 900002, 'calibrated', 'intcal20-curves', 200.5, 10, 'Asia')
    `).run()
  }, /CHECK/i)

  assert.throws(() => {
    database.prepare(`
      INSERT INTO landmarks (
        qid, source_id, label, longitude, latitude, instance_of_json, source_url, date_metadata_json,
        valid_from_earliest, valid_from_latest
      ) VALUES ('Q900003', 'wikidata-landmarks', 'Inverted precision', 0, 0, '[]', 'https://www.wikidata.org/wiki/Q900003', '{}', 300, 200)
    `).run()
  }, /CHECK/i)
})

test('fingerprintForAssets is order-independent over asset keys and sensitive to any sha change', async (context) => {
  const directory = await temporaryDirectory(context, 'memex-world-atlas-store-')
  const store = new WorldAtlasIndexStore(directory)

  const hashes = {
    cliopatria: 'a'.repeat(64),
    p3k14c: 'b'.repeat(64),
    'wikidata-landmarks': 'c'.repeat(64),
  }
  const permuted = {
    'wikidata-landmarks': 'c'.repeat(64),
    p3k14c: 'b'.repeat(64),
    cliopatria: 'a'.repeat(64),
  }
  const fingerprint = store.fingerprintForAssets(hashes)
  assert.match(fingerprint, /^[0-9a-f]{64}$/)
  assert.equal(store.fingerprintForAssets(permuted), fingerprint)

  const changed = store.fingerprintForAssets({ ...hashes, p3k14c: 'd'.repeat(64) })
  assert.notEqual(changed, fingerprint)
  assert.equal(WORLD_ATLAS_BUILD_VERSIONS.schemaVersion, WORLD_ATLAS_SCHEMA_VERSION)
  assert.equal(WORLD_ATLAS_SCHEMA_VERSION, 15)
})

test('readState on an empty directory reports missing, and writeState round-trips', async (context) => {
  const directory = await temporaryDirectory(context, 'memex-world-atlas-state-')
  const store = new WorldAtlasIndexStore(directory)

  const empty = await store.readState()
  assert.equal(empty.status, 'missing')
  assert.equal(empty.sourceFingerprint, null)
  assert.equal(empty.activeIndex, null)

  const readyState = {
    schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
    sourceFingerprint: 'f'.repeat(64),
    status: 'ready',
    activeIndex: `${'f'.repeat(16)}/atlas.sqlite`,
    previousIndex: null,
    builtAt: '2026-08-01T00:00:00.000Z',
    counts: { territories: 6 },
    progress: null,
    failure: null,
  }
  await store.writeState(readyState)
  assert.deepEqual(await store.readState(), readyState)
})

test('readyIndexPath returns null when the ready file is absent and marks a mismatched fingerprint stale', async (context) => {
  // A ready state whose index file is missing resolves to null (state resets
  // to missing rather than pointing at a phantom file).
  const missingFileDirectory = await temporaryDirectory(context, 'memex-world-atlas-ready-missing-')
  const missingFileStore = new WorldAtlasIndexStore(missingFileDirectory)
  const fingerprint = '1234567890abcdef'.repeat(4)
  await missingFileStore.writeState({
    schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
    sourceFingerprint: fingerprint,
    status: 'ready',
    activeIndex: `${fingerprint.slice(0, 16)}/atlas.sqlite`,
    previousIndex: null,
    builtAt: '2026-08-01T00:00:00.000Z',
    counts: {},
    progress: null,
    failure: null,
  })
  assert.equal(await missingFileStore.readyIndexPath(fingerprint), null)
  assert.equal((await missingFileStore.readState()).status, 'missing')

  // A ready state for a different fingerprint is marked stale.
  const staleDirectory = await temporaryDirectory(context, 'memex-world-atlas-ready-stale-')
  const staleStore = new WorldAtlasIndexStore(staleDirectory)
  await staleStore.writeState({
    schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
    sourceFingerprint: 'a'.repeat(64),
    status: 'ready',
    activeIndex: `${'a'.repeat(16)}/atlas.sqlite`,
    previousIndex: null,
    builtAt: '2026-08-01T00:00:00.000Z',
    counts: {},
    progress: null,
    failure: null,
  })
  assert.equal(await staleStore.readyIndexPath('b'.repeat(64)), null)
  const staleState = await staleStore.readState()
  assert.equal(staleState.status, 'stale')
  assert.equal(staleState.sourceFingerprint, 'a'.repeat(64))

  // The positive case: a ready state whose index file exists resolves to it.
  const readyDirectory = await temporaryDirectory(context, 'memex-world-atlas-ready-ok-')
  const readyStore = new WorldAtlasIndexStore(readyDirectory)
  const readyFingerprint = 'c'.repeat(64)
  const indexDirectory = readyStore.indexDirectory(readyFingerprint)
  await mkdir(indexDirectory, { recursive: true })
  await writeFile(join(indexDirectory, 'atlas.sqlite'), 'placeholder-bytes')
  await readyStore.writeState({
    schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
    sourceFingerprint: readyFingerprint,
    status: 'ready',
    activeIndex: `${readyFingerprint.slice(0, 16)}/atlas.sqlite`,
    previousIndex: null,
    builtAt: '2026-08-01T00:00:00.000Z',
    counts: {},
    progress: null,
    failure: null,
  })
  assert.equal(await readyStore.readyIndexPath(readyFingerprint), join(indexDirectory, 'atlas.sqlite'))
})

test('ensureIndex assigns one shared job before awaiting so overlapping callers cannot start a second worker', async (context) => {
  const directory = await temporaryDirectory(context, 'memex-world-atlas-ensure-lock-')
  const store = new WorldAtlasIndexStore(directory)
  let workers = 0
  store.runBuildWorker = async () => {
    workers += 1
    await new Promise((resolve) => { setTimeout(resolve, 40) })
    throw new Error('WORLD_ATLAS_BUILD_FIXTURE_STOP')
  }
  const hashes = { cliopatria: 'a'.repeat(64), p3k14c: 'b'.repeat(64) }
  const paths = { cliopatria: join(directory, 'cliopatria.json'), p3k14c: join(directory, 'p3k.csv') }
  const first = store.ensureIndex({ assetPaths: paths, assetHashes: hashes })
  const second = store.ensureIndex({ assetPaths: paths, assetHashes: hashes })
  assert.equal(store.buildJob, first)
  const results = await Promise.allSettled([first, second])
  assert.equal(workers, 1)
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'rejected')
  assert.equal((await store.readState()).status, 'failed')
})

test('biome_regions refuses a second row for the same ecoregion', async (context) => {
  const database = await fixtureWorkspace(context, 'memex-world-atlas-ecoregion-unique-')
  const geometry = JSON.stringify({
    type: 'MultiPolygon',
    coordinates: [[[[32, 31], [37, 31], [37, 36], [32, 36], [32, 31]]]],
  })
  assert.throws(() => {
    database.prepare(`
      INSERT INTO biome_regions (
        ecoregion_id, name, biome_id, biome_number, biome_label, realm, glyph,
        source_id, license_id, min_lon, min_lat, max_lon, max_lat, geometry_json, geometry_world_json
      ) VALUES (
        '80708', 'Eastern Mediterranean woodland duplicate', 'mediterranean-woodland', 12,
        'Mediterranean woodland', 'Palearctic', 'broadleaf',
        'resolve-ecoregions', 'CC-BY-4.0',
        32, 31, 37, 36, ?, ?
      )
    `).run(geometry, geometry)
  }, /UNIQUE/i)
})

test('prebuiltCompatibilityKeyForAssets tolerates daily Wikidata landmark drift while rejecting deterministic input changes', () => {
  const baseHashes = {
    cliopatria: '1'.repeat(64),
    'wikidata-realms': '2'.repeat(64),
    'landmarks-africa-1': '3'.repeat(64),
  }
  const driftedLandmark = { ...baseHashes, 'landmarks-africa-1': '4'.repeat(64) }
  assert.equal(
    prebuiltCompatibilityKeyForAssets(baseHashes),
    prebuiltCompatibilityKeyForAssets(driftedLandmark),
    'live Wikidata chunk byte edits keep compatibility when QID selection & version match',
  )
  assert.notEqual(
    prebuiltCompatibilityKeyForAssets(baseHashes),
    prebuiltCompatibilityKeyForAssets({ ...baseHashes, cliopatria: '9'.repeat(64) }),
    'deterministic source digest change invalidates prebuilt compatibility',
  )
  assert.notEqual(
    prebuiltCompatibilityKeyForAssets(baseHashes),
    prebuiltCompatibilityKeyForAssets({ ...baseHashes, 'ohm-boundaries': '5'.repeat(64) }),
    'adding optional ohm-boundaries pack invalidates starter prebuilt compatibility',
  )
  assert.notEqual(
    prebuiltCompatibilityKeyForAssets(baseHashes),
    prebuiltCompatibilityKeyForAssets(baseHashes, { ...WORLD_ATLAS_BUILD_VERSIONS, schemaVersion: WORLD_ATLAS_SCHEMA_VERSION + 1 }),
    'bumping build version invalidates prebuilt compatibility',
  )
})

test('WorldAtlasIndexStore adopts a compatible pre-built .sqlite.gz index directly without spawning a worker, and falls back cleanly on mismatch', async (context) => {
  const directory = await temporaryDirectory(context, 'memex-world-atlas-prebuilt-')
  const sourceDbPath = join(directory, 'prebuilt-source.sqlite')
  const assetHashes = {
    cliopatria: 'a'.repeat(64),
    'wikidata-realms': 'b'.repeat(64),
    'landmarks-africa-1': 'c'.repeat(64),
  }
  const store = new WorldAtlasIndexStore(join(directory, 'indexes'))
  const sourceFingerprint = store.fingerprintForAssets(assetHashes)
  const compatKey = prebuiltCompatibilityKeyForAssets(assetHashes)

  const db = new DatabaseSync(sourceDbPath)
  createWorldAtlasSchema(db)
  insertWorldAtlasFixture(db)
  createWorldAtlasIndexes(db)
  const insertMeta = db.prepare('INSERT OR REPLACE INTO atlas_metadata (key, value) VALUES (?, ?)')
  insertMeta.run('schemaVersion', String(WORLD_ATLAS_SCHEMA_VERSION))
  insertMeta.run('builtAt', '2026-12-31T12:00:00.000Z')
  insertMeta.run('sourceFingerprint', sourceFingerprint)
  insertMeta.run('prebuiltCompatibilityKey', compatKey)
  insertMeta.run('buildVersions', JSON.stringify(WORLD_ATLAS_BUILD_VERSIONS))
  insertMeta.run('summary', JSON.stringify({ counts: { territories: 6, currentCountries: 2 } }))
  db.close()

  const gzPath = join(directory, 'world-atlas-index-2026-12-31.sqlite.gz')
  await writeFile(gzPath, gzipSync(await readFile(sourceDbPath)))

  let workerRuns = 0
  store.runBuildWorker = async () => {
    workerRuns += 1
    throw new Error('FALLBACK_WORKER_CALLED')
  }

  // Simulate drifted live Wikidata landmark bytes: prebuiltCompatibilityKey still matches!
  const driftedHashes = { ...assetHashes, 'landmarks-africa-1': 'd'.repeat(64) }
  const adopted = await store.ensureIndex({
    assetPaths: {},
    assetHashes: driftedHashes,
    prebuiltArchivePath: gzPath,
  })
  assert.equal(workerRuns, 0, 'compatible prebuilt index must never spawn a dynamic build worker')
  assert.equal(adopted.adoptedPrebuilt, true)
  assert.equal(adopted.rebuilt, false)
  const state = await store.readState()
  assert.equal(state.status, 'ready')
  assert.equal(state.adoptedPrebuilt, true)
  assert.equal(state.sourceFingerprint, store.fingerprintForAssets(driftedHashes))
  assert.equal(await store.readyIndexPath(state.sourceFingerprint), adopted.path)

  // Adding an extra pack (e.g. ohm-boundaries) changes compatibility key -> falls back to worker cleanly.
  await assert.rejects(
    store.ensureIndex({
      assetPaths: {},
      assetHashes: { ...driftedHashes, 'ohm-boundaries': 'e'.repeat(64) },
      prebuiltArchivePath: gzPath,
    }),
    /FALLBACK_WORKER_CALLED/,
  )
  assert.equal(workerRuns, 1)
})
