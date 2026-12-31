// End-to-end verification for:
//   Part A — 1:10m Coastline, Minor Islands, Lakes & Countries upgrade + ResourceStore
//            backward-compatible predecessor contracts (both 50m historical-map & 110m
//            world-history-atlas with and without pinOverride).
//   Part B — Zoom-invariant calibrated-interval archaeological finds, tile-boundary
//            grid-snapped cluster consistency (zero seam splits at z=5..14), and instant
//            radiocarbon_interval index migration on existing atlas.sqlite databases.

import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { register } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { decodeMvtTile } = await import('../src/components/atlas/mvt.ts')
const { AtlasService } = await import('../server/atlas/atlas-service.mjs')
const {
  EXPECTED_COUNTRIES,
  EXPECTED_COUNTRIES_10M,
  assembleShapefilePolygonGeometry,
  loadCurrentCountries,
} = await import('../server/atlas/world/natural-earth.mjs')
const {
  WORLD_COASTLINE_TILE_LAYER,
  WORLD_LAKES_LINE_TILE_LAYER,
  WORLD_LAKES_TILE_LAYER,
  WORLD_LAND_TILE_LAYER,
  WORLD_PHYSICAL_TILE_LAYERS,
  WORLD_SEA_TILE_EXTENT,
  WORLD_SEA_TILE_LAYER,
  createWorldSeaTiles,
} = await import('../server/atlas/world/world-sea-tiles.mjs')
const {
  createWorldAtlasIndexes,
  createWorldAtlasSchema,
  ensureRadiocarbonIntervalIndex,
} = await import('../server/atlas/world/world-atlas-schema.mjs')
const {
  ACTIVITY_CELL_BY_ZOOM,
  ACTIVITY_CONSTANT_PADDING,
  ACTIVITY_FALLBACK_WINDOW,
  WorldAtlasQueryEngine,
  activityTileQueryViewport,
} = await import('../server/atlas/world/world-atlas-worker.mjs')
const { WorldAtlasService } = await import('../server/atlas/world/world-atlas-service.mjs')
const { findResourceDefinition } = await import('../server/resource-catalog.mjs')
const {
  ResourceStore,
  classifyInstalledAssetContract,
  installedVerificationResource,
} = await import('../server/resource-store.mjs')
const { insertWorldAtlasFixture } = await import('./fixtures/world-atlas-rows.mjs')
const { buildDbfFile, buildShpFile, polyContent, storedZip } = await import('./fixtures/natural-earth-zip.mjs')

function lonLatToTile(longitude, latitude, z) {
  const n = 2 ** z
  const x = Math.floor(((longitude + 180) / 360) * n)
  const rad = (latitude * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
  return { z, x, y }
}

function decodeBytes(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)
  return decodeMvtTile(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
}

function square(west, south, east, north) {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]]
}

function shapefileZip(baseName, shapeType, records, fields = [{ name: 'name', type: 'C', length: 16 }], rows = null) {
  const shp = buildShpFile(shapeType, records.map((rings) => polyContent(shapeType, rings)))
  const dbf = buildDbfFile(
    fields,
    rows ?? records.map(() => ({ values: { name: '' } })),
  )
  return storedZip([[`${baseName}.shp`, shp], [`${baseName}.dbf`, dbf]])
}

// --- Part B: Zoom-invariant archaeological finds & tile-boundary consistency ---

test('archaeological finds remain 100% preserved across every zoom z0..z18 via calibrated 95% intervals', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'minnex-finds-zoom-'))
  let engine = null
  context.after(async () => {
    try { engine?.close() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  // Insert 6 synthetic Southern Norway samples around 1000 CE whose calibrated 95% intervals
  // overlap 1000 CE even when their point medians are 120–250 years away from 1000 CE
  // (previously wiped out by ACTIVITY_WINDOW_BY_ZOOM at z >= 10!).
  const insertSample = database.prepare(`
    INSERT INTO radiocarbon_samples (
      id, source_id, source_row, calendar_year, calendar_from, calendar_to,
      calibration_curve, calibration_status, calibration_source_id,
      material, longitude, latitude, site_name, country, continent
    ) VALUES (?, 'p3k14c', ?, ?, ?, ?, 'intcal20', 'calibrated', 'intcal20-curves',
              'charcoal', ?, ?, ?, 'Norway', 'Europe')
  `)
  const insertBounds = database.prepare('INSERT INTO radiocarbon_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const norwaySamples = [
    [90001, 90001, 820, 720, 975, 10.75, 59.91, 'Oslo Medieval'],
    [90002, 90002, 910, 800, 1020, 10.76, 59.92, 'Gamlebyen'],
    [90003, 90003, 1005, 960, 1050, 5.32, 60.39, 'Bryggen'],
    [90004, 90004, 1140, 1025, 1240, 10.39, 63.43, 'Nidaros'],
    [90005, 90005, 1180, 1045, 1280, 5.73, 58.97, 'Stavanger'],
    // Outside 1000 ± 50: interval [600..850] ends 150 years before 1000.
    [90006, 90006, 720, 600, 850, 10.75, 59.91, 'Earlier Iron Age'],
  ]
  for (const row of norwaySamples) {
    insertSample.run(...row)
    insertBounds.run(row[0], row[5], row[5], row[6], row[6])
  }
  createWorldAtlasIndexes(database)
  database.close()

  engine = new WorldAtlasQueryEngine(databasePath)
  const sNorway = { west: 4.5, south: 57.5, east: 12.5, north: 64.0, crossesAntimeridian: false }

  for (const zoom of [0, 2, 4, 6, 8, 10, 12, 14, 18]) {
    const scene = engine.scene({ year: 1000, viewport: sNorway, zoom, layers: ['activity'] })
    const counts = engine.worldCounts({ year: 1000, zoom })
    assert.equal(scene.counts.activitySamples, 5, `zoom ${zoom} must preserve all 5 interval-overlapping Norway finds`)
    assert.equal(counts.counts.activitySamples, 5, `zoom ${zoom} worldwide count must match identically`)
    assert.deepEqual(scene.activityWindow, {
      startYear: 1000 - ACTIVITY_CONSTANT_PADDING,
      endYear: 1000 + ACTIVITY_CONSTANT_PADDING,
    })
  }
})

test('ensureRadiocarbonIntervalIndex upgrades an existing DB cleanly in place without rebuilding', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'minnex-finds-idx-'))
  let verify = null
  context.after(async () => {
    try { verify?.close() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  createWorldAtlasIndexes(database)
  database.exec('DROP INDEX radiocarbon_interval')
  database.close()

  assert.equal(ensureRadiocarbonIntervalIndex(databasePath), true, 'missing index is created on open')
  assert.equal(ensureRadiocarbonIntervalIndex(databasePath), false, 'subsequent open is a fast no-op')

  verify = new DatabaseSync(databasePath, { readOnly: true })
  const row = verify.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'radiocarbon_interval'").get()
  assert.equal(row?.name, 'radiocarbon_interval')
})

test('radiocarbon samples with null calendar_from/calendar_to fall back to zoom-invariant ±150y window', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'minnex-finds-nullbounds-'))
  let engine = null
  context.after(async () => {
    try { engine?.close() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  database.prepare(`
    INSERT INTO radiocarbon_samples (
      id, source_id, source_row, calendar_year, calendar_from, calendar_to,
      calibration_curve, calibration_status, calibration_source_id,
      material, longitude, latitude, site_name, country, continent
    ) VALUES (91001, 'p3k14c', 91001, 500, NULL, NULL, 'intcal20', 'calibrated', 'intcal20-curves',
              'wood', 10.5, 59.5, 'Legacy Row', 'Norway', 'Europe')
  `).run()
  database.prepare('INSERT INTO radiocarbon_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (91001, 10.5, 10.5, 59.5, 59.5)').run()
  createWorldAtlasIndexes(database)
  database.close()

  engine = new WorldAtlasQueryEngine(databasePath)
  const viewport = { west: 8, south: 58, east: 12, north: 61, crossesAntimeridian: false }
  for (const zoom of [2, 10, 14]) {
    const hit = engine.scene({ year: 500 + ACTIVITY_FALLBACK_WINDOW, viewport, zoom, layers: ['activity'] })
    assert.equal(hit.counts.activitySamples, 1, `zoom ${zoom} matches null-bounds fallback within ±150y`)
    const miss = engine.scene({ year: 500 + ACTIVITY_FALLBACK_WINDOW + 1, viewport, zoom, layers: ['activity'] })
    assert.equal(miss.counts.activitySamples, 0, `zoom ${zoom} excludes beyond ±150y`)
  }
})

test('activity tile queries snap outward to grid cell boundaries so straddling clusters never split across adjacent tiles at z5, z10, and z14', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'minnex-finds-seam-'))
  let engine = null
  context.after(async () => {
    try { engine?.close() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  const insertSample = database.prepare(`
    INSERT INTO radiocarbon_samples (
      id, source_id, source_row, calendar_year, calendar_from, calendar_to,
      calibration_curve, calibration_status, calibration_source_id,
      material, longitude, latitude, site_name, country, continent
    ) VALUES (?, 'p3k14c', ?, 1000, 920, 1080, 'intcal20', 'calibrated', 'intcal20-curves',
              'charcoal', ?, ?, ?, 'Norway', 'Europe')
  `)
  const insertBounds = database.prepare('INSERT INTO radiocarbon_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')

  // Place samples straddling the exact longitude seam between two adjacent tiles at z=5, z=10, and z=14
  // while staying inside ONE activity grid cell for each zoom.
  const cases = []
  let nextId = 95000
  for (const z of [5, 10, 14]) {
    const cellSize = ACTIVITY_CELL_BY_ZOOM[z]
    const n = 2 ** z
    // Pick a vertical tile seam near 10°E that genuinely cuts through the middle of a cellSize grid cell.
    let xLeft = Math.floor(((10 + 180) / 360) * n)
    let seamLon = ((xLeft + 1) / n) * 360 - 180
    for (let offset = 0; offset < 16; offset += 1) {
      const candidateX = xLeft + offset
      const candidateSeam = ((candidateX + 1) / n) * 360 - 180
      const frac = ((candidateSeam + 180) / cellSize) % 1
      if (frac > 0.2 && frac < 0.8) {
        xLeft = candidateX
        seamLon = candidateSeam
        break
      }
    }
    const lat = 60.0
    const { y } = lonLatToTile(seamLon, lat, z)
    // Verify the activity grid cell containing seamLon spans across BOTH sides of seamLon.
    const cellX = Math.floor((seamLon + 180) / cellSize)
    const cellWest = cellX * cellSize - 180
    const cellEast = cellWest + cellSize
    const westSampleLon = cellWest + (seamLon - cellWest) * 0.25
    const eastSampleLon = seamLon + (cellEast - seamLon) * 0.75
    assert.ok(westSampleLon < seamLon && eastSampleLon > seamLon, `z=${z} cell straddles tile seam ${seamLon}`)
    assert.equal(Math.floor((westSampleLon + 180) / cellSize), cellX)
    assert.equal(Math.floor((eastSampleLon + 180) / cellSize), cellX)

    // Insert 3 samples west of the seam and 2 samples east of the seam inside the SAME cell.
    for (const [lon, label] of [
      [westSampleLon, `W1-z${z}`],
      [westSampleLon + (seamLon - westSampleLon) * 0.4, `W2-z${z}`],
      [seamLon - 1e-5, `W3-z${z}`],
      [seamLon + 1e-5, `E1-z${z}`],
      [eastSampleLon, `E2-z${z}`],
    ]) {
      nextId += 1
      insertSample.run(nextId, nextId, lon, lat, label)
      insertBounds.run(nextId, lon, lon, lat, lat)
    }
    cases.push({ z, xLeft, xRight: xLeft + 1, y, cellX, cellY: Math.floor((lat + 90) / cellSize) })
  }
  createWorldAtlasIndexes(database)
  database.close()

  engine = new WorldAtlasQueryEngine(databasePath)

  for (const { z, xLeft, xRight, y, cellX, cellY } of cases) {
    const expectedId = `activity:1000:${z}:${cellX}:${cellY}`
    const leftDecoded = decodeBytes(engine.tile({ layer: 'activity', year: 1000, z, x: xLeft, y }))
    const rightDecoded = decodeBytes(engine.tile({ layer: 'activity', year: 1000, z, x: xRight, y }))
    const leftCluster = leftDecoded.layers.find((l) => l.name === 'activity')?.features.find((f) => f.properties.id === expectedId)
    const rightCluster = rightDecoded.layers.find((l) => l.name === 'activity')?.features.find((f) => f.properties.id === expectedId)

    // Because both tiles query the complete grid-snapped cell and the centroid lies right near
    // the shared seam (within the 512/4096 tile buffer), BOTH tiles see the exact complete cluster!
    assert.ok(leftCluster, `z=${z} left tile contains complete straddling cluster ${expectedId}`)
    assert.ok(rightCluster, `z=${z} right tile contains complete straddling cluster ${expectedId}`)
    assert.equal(leftCluster.properties.count, 5, `z=${z} left tile sees all 5 samples (no truncation)`)
    assert.equal(rightCluster.properties.count, 5, `z=${z} right tile sees all 5 samples (no truncation)`)
    // Detail query agrees 100% with tile cluster count.
    const detail = engine.activityDetail(expectedId)
    assert.equal(detail.count, 5)
  }

  // Verify antimeridian snapping on edge tile viewport.
  const expanded = activityTileQueryViewport({ west: 179.5, south: 60, east: -179.5, north: 61, crossesAntimeridian: true }, 5)
  assert.equal(expanded.crossesAntimeridian, true)
  assert.ok(expanded.west <= 179.5 - ACTIVITY_CELL_BY_ZOOM[5])
  assert.ok(expanded.east >= -179.5 + ACTIVITY_CELL_BY_ZOOM[5])
})

// Optional real-database regression proof: copies live installed atlas.sqlite to a temp path
// (NEVER modifying the user's cache) and confirms Southern Norway & global finds stay 100%
// invariant from z=2 -> z=6 -> z=10 -> z=14!
const liveAtlasDb = join(homedir(), 'Library', 'Caches', 'Minnex', 'Study', 'indexes', 'world-history-atlas', '7b9a1ad89dbe80a9', 'atlas.sqlite')
test('live installed atlas.sqlite preserves 100% of Southern Norway and global finds from z2 through z14', {
  skip: !existsSync(liveAtlasDb),
}, async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'minnex-live-finds-check-'))
  let engine = null
  context.after(async () => {
    try { engine?.close() } finally { await rm(dir, { recursive: true, force: true }) }
  })
  const copyPath = join(dir, 'atlas.sqlite')
  await copyFile(liveAtlasDb, copyPath)

  engine = new WorldAtlasQueryEngine(copyPath)
  const sNorway = { west: 4.5, south: 57.5, east: 12.5, north: 62.5, crossesAntimeridian: false }
  const baselineScene = engine.scene({ year: 1000, viewport: sNorway, zoom: 2, layers: ['activity'] })
  const baselineCounts = engine.worldCounts({ year: 1000, zoom: 2 })
  assert.ok(baselineScene.counts.activitySamples > 500, `Southern Norway 1000 CE has ${baselineScene.counts.activitySamples} finds`)
  assert.ok(baselineCounts.counts.activitySamples > 10_000, `Global 1000 CE has ${baselineCounts.counts.activitySamples} finds`)

  for (const zoom of [6, 10, 14]) {
    const sc = engine.scene({ year: 1000, viewport: sNorway, zoom, layers: ['activity'] })
    const gc = engine.worldCounts({ year: 1000, zoom })
    assert.equal(sc.counts.activitySamples, baselineScene.counts.activitySamples, `z=${zoom} preserves 100% of Southern Norway finds`)
    assert.equal(gc.counts.activitySamples, baselineCounts.counts.activitySamples, `z=${zoom} preserves 100% of global finds`)
    assert.ok(sc.counts.activityClusters >= baselineScene.counts.activityClusters, `z=${zoom} refines clusters instead of erasing finds`)
  }
})

// --- Part A: 1:10m catalog pins, predecessor compatibility, MVT parity, and 10m countries ---

test('historical-map and world-history-atlas pin exact verified NE 5.1.2 10m checksums and accept all predecessor contracts', () => {
  const historicalMap = findResourceDefinition('historical-map')
  const worldAtlas = findResourceDefinition('world-history-atlas')

  const land10m = historicalMap.assets.find((a) => a.id === 'land-10m')
  const minor10m = historicalMap.assets.find((a) => a.id === 'minor-islands-10m')
  const coast10m = historicalMap.assets.find((a) => a.id === 'coastline-10m')
  const countries10m = worldAtlas.assets.find((a) => a.id === 'countries-10m')

  assert.equal(land10m.bytes, 3_269_070)
  assert.equal(land10m.sha256, 'e547d749445eaa0964aba76738090ec88f5e63c4585122170f98c67a7ea922dc')
  assert.equal(minor10m.bytes, 314_932)
  assert.equal(minor10m.sha256, '47c0b3ce26df7b4dbabdbb251023918cb2f5c83462a426288f1f253da7284db2')
  assert.equal(coast10m.bytes, 3_069_451)
  assert.equal(coast10m.sha256, 'bfa04cdbcbef07ef90dfca1dabb48062eca29900a113df0f389303e255484017')
  assert.equal(countries10m.bytes, 4_930_492)
  assert.equal(countries10m.sha256, 'ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6')

  assert.equal(historicalMap.estimatedDownloadBytes, historicalMap.assets.reduce((s, a) => s + a.bytes, 0))
  assert.equal(worldAtlas.estimatedDownloadBytes, worldAtlas.assets.reduce((s, a) => s + a.bytes, 0))
  assert.equal(worldAtlas.validator.expectedCountries10m, EXPECTED_COUNTRIES_10M)

  // historical-map predecessor 1: 9-asset copy (with marine + lakes-10m, without 10m coasts)
  const hm9 = historicalMap.assets
    .filter((a) => !['land-10m', 'minor-islands-10m', 'coastline-10m'].includes(a.id))
    .map(({ id, kind, name }) => ({ id, kind, name }))
  const hm9Contract = classifyInstalledAssetContract(historicalMap, hm9, 'Pleiades 4.1 / Natural Earth 5.1.2')
  assert.equal(hm9Contract?.predecessorMatch, true)
  const hm9Verif = installedVerificationResource(historicalMap, hm9Contract, { sourceVersion: 'Pleiades 4.1 / Natural Earth 5.1.2' }, new Map())
  assert.equal(hm9Verif.assets.length, 9)
  assert.deepEqual(hm9Verif.validator.naturalEarth10mLayers, ['lakes-10m'])

  // historical-map predecessor 2: 7-asset original copy (50m only)
  const hm7 = historicalMap.assets
    .filter((a) => !['marine', 'lakes-10m', 'land-10m', 'minor-islands-10m', 'coastline-10m'].includes(a.id))
    .map(({ id, kind, name }) => ({ id, kind, name }))
  const hm7Contract = classifyInstalledAssetContract(historicalMap, hm7, 'Pleiades 4.1 / Natural Earth 5.1.2')
  assert.equal(hm7Contract?.predecessorMatch, true)
  const hm7Verif = installedVerificationResource(historicalMap, hm7Contract, { sourceVersion: 'Pleiades 4.1 / Natural Earth 5.1.2' }, new Map())
  assert.equal(hm7Verif.assets.length, 7)
  assert.deepEqual(hm7Verif.validator.naturalEarth10mLayers, [])

  // historical-map current 12-asset contract
  const hm12 = historicalMap.assets.map(({ id, kind, name }) => ({ id, kind, name }))
  const hm12Contract = classifyInstalledAssetContract(historicalMap, hm12, historicalMap.publishedVersion)
  assert.equal(hm12Contract?.predecessorMatch ?? false, false)

  // world-history-atlas predecessor: 14-asset copy (without countries-10m), both original & pinOverride version
  const wa14 = worldAtlas.assets
    .filter((a) => a.id !== 'countries-10m')
    .map(({ id, kind, name }) => ({ id, kind, name }))
  for (const version of ['2026-08-01 pinned worldwide sources', '2026-12-26']) {
    const wa14Contract = classifyInstalledAssetContract(worldAtlas, wa14, version)
    assert.equal(wa14Contract?.predecessorMatch, true, `world-history-atlas 14-asset predecessor accepted for ${version}`)
    const wa14Verif = installedVerificationResource(worldAtlas, wa14Contract, { sourceVersion: version }, new Map())
    assert.equal(wa14Verif.assets.length, 14)
    assert.equal('expectedCountries10m' in wa14Verif.validator, false)
  }

  // world-history-atlas current 15-asset contract
  const wa15 = worldAtlas.assets.map(({ id, kind, name }) => ({ id, kind, name }))
  const wa15Contract = classifyInstalledAssetContract(worldAtlas, wa15, worldAtlas.publishedVersion)
  assert.equal(wa15Contract?.predecessorMatch ?? false, false)
  assert.equal(wa15Contract.installedAssets.length, 15)
})

test('WorldAtlasService.collectManifestAssets skips uninstalled 10m countries on predecessor manifests so existing index fingerprints never churn', () => {
  const service = new WorldAtlasService(null, tmpdir())
  const resource = findResourceDefinition('world-history-atlas')
  const predecessorManifest = {
    directory: join(tmpdir(), 'pack-test'),
    assets: resource.assets
      .filter((a) => a.id !== 'countries-10m')
      .map(({ id, kind, name }) => ({ id, kind, name })),
    validation: {
      integrity: resource.assets
        .filter((a) => a.id !== 'countries-10m')
        .map(({ id, sha256, bytes }) => ({ assetId: id, sha256, bytes })),
    },
  }
  const paths = {}
  const hashes = {}
  service.collectManifestAssets(resource, predecessorManifest, paths, hashes)
  assert.equal('countries-10m' in paths, false)
  assert.equal('countries-10m' in hashes, false)
  assert.equal(Object.keys(paths).length, 14)
})

test('world-sea-tiles emits exact-parity sea, land, coastline, lakes, and lakes-line layers in one MVT tile', () => {
  const island = square(2, 2, 3, 3)
  const lakeOuter = [[2.2, 2.2], [2.8, 2.2], [2.8, 2.8], [2.2, 2.8], [2.2, 2.2]]
  const lakeIsland = [[2.4, 2.4], [2.4, 2.6], [2.6, 2.6], [2.6, 2.4], [2.4, 2.4]]
  const landCollection = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: 0, geometry: { type: 'Polygon', coordinates: [island] }, properties: { scalerank: 0 } }],
  }
  const lakesCollection = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: 0, geometry: { type: 'Polygon', coordinates: [lakeOuter, lakeIsland] }, properties: { name: 'Mjøsa', scalerank: 2 } }],
  }

  const tiles = createWorldSeaTiles(landCollection, { lakes: lakesCollection })
  const built = tiles.layers(4, 8, 7)
  assert.equal(built.seaPolygons.length, 1)
  assert.equal(built.landPolygons.length, 1)
  assert.equal(built.coastlines.length, 1)
  assert.equal(built.lakes.length, 1)
  assert.equal(built.lakeLines.length, 2, 'outer lake shoreline + inner lake island shoreline')

  // Exact vertex-for-vertex parity between sea hole, land polygon, and coastline LineString!
  const seaHoleVertices = new Set(built.seaPolygons[0][1].map((p) => `${p[0]},${p[1]}`))
  const landVertices = new Set(built.landPolygons[0][0].map((p) => `${p[0]},${p[1]}`))
  const coastVertices = new Set(built.coastlines[0].line.map((p) => `${p[0]},${p[1]}`))
  assert.deepEqual(landVertices, seaHoleVertices, 'land polygon shares exact vertex set with sea hole')
  assert.deepEqual(coastVertices, landVertices, 'coastline LineString shares exact vertex set with land & sea')

  // Encoded MVT contains all 5 layers and decodes cleanly.
  const decoded = decodeBytes(tiles.tile(4, 8, 7))
  const layerNames = decoded.layers.map((layer) => layer.name)
  for (const expectedLayer of WORLD_PHYSICAL_TILE_LAYERS) {
    assert.ok(layerNames.includes(expectedLayer), `MVT contains layer ${expectedLayer}`)
  }
  assert.equal(decoded.layers.find((l) => l.name === WORLD_SEA_TILE_LAYER).features.length, 1)
  assert.equal(decoded.layers.find((l) => l.name === WORLD_LAND_TILE_LAYER).features.length, 1)
  assert.equal(decoded.layers.find((l) => l.name === WORLD_COASTLINE_TILE_LAYER).features.length, 1)
  assert.equal(decoded.layers.find((l) => l.name === WORLD_LAKES_TILE_LAYER).features[0].properties.name, 'Mjøsa')
  assert.equal(decoded.layers.find((l) => l.name === WORLD_LAKES_LINE_TILE_LAYER).features.length, 2)

  // A landmass crossing a tile edge produces NO tile-edge closing strokes in coastline.
  const crossingTiles = createWorldSeaTiles({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: 0, geometry: { type: 'Polygon', coordinates: [square(-20, -10, 20, 10)] }, properties: { scalerank: 0 } }],
  })
  // Tile 4/8/7 covers [0..22.5°E, 0..21.9°N], crossing the north & east shores while interior lies west/south.
  const crossingBuilt = crossingTiles.layers(4, 8, 7)
  assert.ok(crossingBuilt.coastlines.length >= 1)
  for (const { line } of crossingBuilt.coastlines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      const [a, b] = [line[i], line[i + 1]]
      const bothOnLeftClip = a[0] === -64 && b[0] === -64
      const bothOnBottomClip = a[1] === WORLD_SEA_TILE_EXTENT + 64 && b[1] === WORLD_SEA_TILE_EXTENT + 64
      assert.equal(bothOnLeftClip || bothOnBottomClip, false, 'coastline omits artificial tile-edge closing segments')
    }
  }
})

test('AtlasService prefers 10m lakes, land, and minor islands when installed and splits multi-part 10m shapefile polygons cleanly', async () => {
  // Simulate ne_10m_land's multi-landmass record (2 outer CW rings + 1 CCW inland sea hole in ONE record!)
  const eurasiaCw = [[0, 0], [0, 20], [20, 20], [20, 0], [0, 0]]
  const caspianCcw = [[5, 5], [10, 5], [10, 10], [5, 10], [5, 5]]
  const islandCw = [[25, 5], [25, 7], [27, 7], [27, 5], [25, 5]]
  const minorIslandCw = [[28, 5], [28, 5.2], [28.2, 5.2], [28.2, 5], [28, 5]]
  const lake10mCw = [[12, 12], [12, 14], [14, 14], [14, 12], [12, 12]]

  const assets = {
    land: shapefileZip('ne_50m_land', 5, [[square(0, 0, 10, 10)]]),
    coastline: shapefileZip('ne_50m_coastline', 3, [[square(0, 0, 10, 10)]]),
    lakes: shapefileZip('ne_50m_lakes', 5, [[square(1, 1, 2, 2)]]),
    rivers: shapefileZip('ne_50m_rivers_lake_centerlines', 3, [[[[1, 1], [2, 2]]]]),
    'lakes-10m': shapefileZip('ne_10m_lakes', 5, [[lake10mCw]], [{ name: 'name', type: 'C', length: 16 }, { name: 'scalerank', type: 'N', length: 4, decimal: 0 }], [{ values: { name: '10m Lake', scalerank: 3 } }]),
    'land-10m': shapefileZip('ne_10m_land', 5, [[eurasiaCw, caspianCcw, islandCw]]),
    'minor-islands-10m': shapefileZip('ne_10m_minor_islands', 5, [[minorIslandCw]]),
  }
  const manifest = {
    sourceVersion: 'v-10m-test',
    assets: Object.keys(assets).map((id) => ({ id, kind: 'download', name: `${id}.zip` })),
  }
  const atlas = new AtlasService({
    async readActiveManifest(resourceId) { return resourceId === 'historical-map' ? manifest : null },
    async readInstalledAsset(resourceId, assetId) {
      if (resourceId !== 'historical-map' || !assets[assetId]) throw new Error(`missing ${assetId}`)
      return { bytes: assets[assetId] }
    },
  })

  const seaMeta = await atlas.worldSea()
  assert.equal(seaMeta.resolution, '10m')
  assert.equal(seaMeta.lakesResolution, '10m')
  assert.deepEqual(seaMeta.layers, WORLD_PHYSICAL_TILE_LAYERS)

  const physical = await atlas.worldPhysical()
  assert.equal(physical.resolution, '10m')
  assert.equal(physical.lakesResolution, '10m')
  assert.equal(physical.lakes.features[0].properties.name, '10m Lake', 'worldPhysical prefers 10m lakes for lake fill polygons')

  const coastLand = await atlas.worldCoastLand()
  // 2 outer landmasses from land-10m (Eurasia w/ Caspian hole + island) + 1 minor island = 3 Polygon features!
  assert.equal(coastLand.features.length, 3)
  assert.equal(coastLand.features[0].geometry.coordinates.length, 2, 'Caspian hole stays nested in Eurasia')
  assert.equal(coastLand.features[2].properties.scalerank, 7, 'minor island keeps scalerank 7')
})

test('assembleShapefilePolygonGeometry and loadCurrentCountries handle MultiPolygon + holes + null-padded DBF and 110m GeoJSON fallback', async (context) => {
  // MultiPolygon with enclave hole (like Italy + Sicily + San Marino hole).
  const mainlandCw = [[10, 40], [10, 46], [16, 46], [16, 40], [10, 40]]
  const enclaveCcw = [[12, 43], [13, 43], [13, 44], [12, 44], [12, 43]]
  const islandCw = [[12, 36], [12, 38], [15, 38], [15, 36], [12, 36]]
  const geom = assembleShapefilePolygonGeometry([mainlandCw, enclaveCcw, islandCw])
  assert.equal(geom.type, 'MultiPolygon')
  assert.equal(geom.coordinates.length, 2)
  assert.equal(geom.coordinates[0].length, 2, 'mainland keeps enclave hole')
  assert.equal(geom.coordinates[1].length, 1, 'island is its own exterior polygon')

  // Verify 110m GeoJSON fallback still loads exact EXPECTED_COUNTRIES = 177.
  const dir = await mkdtemp(join(tmpdir(), 'minnex-ne-geojson-'))
  context.after(() => rm(dir, { recursive: true, force: true }))
  const geoPath = join(dir, 'countries.geojson')
  const features = Array.from({ length: EXPECTED_COUNTRIES }, (_, index) => ({
    type: 'Feature',
    properties: {
      NE_ID: String(1000 + index),
      ADMIN: `Country ${index}\0\0`,
      CONTINENT: 'Europe',
      ADM0_A3: 'TST',
      WIKIDATAID: `Q${index + 1}`,
      POP_EST: 1000,
      MAPCOLOR13: 1,
      LABEL_X: 10,
      LABEL_Y: 50,
    },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] },
  }))
  await writeFile(geoPath, JSON.stringify({ type: 'FeatureCollection', features }))
  const loaded = await loadCurrentCountries(geoPath)
  assert.equal(loaded.length, EXPECTED_COUNTRIES)
  assert.equal(loaded[0].name, 'Country 0', 'trailing null bytes stripped cleanly')
})

// Verify full ResourceStore offline startup on real user predecessor manifests (if present) using a temp copy.
const userResourcesRoot = join(homedir(), 'Library', 'Caches', 'Minnex', 'Study', 'resources')
const userPacksRoot = join(homedir(), 'Library', 'Application Support', 'Minnex', 'Packs')
test('ResourceStore offline startup keeps existing installed historical-map and world-history-atlas valid as update-available (never error)', {
  skip: !existsSync(join(userResourcesRoot, 'active', 'historical-map.json'))
    || !existsSync(join(userResourcesRoot, 'active', 'world-history-atlas.json'))
    || !existsSync(userPacksRoot),
}, async (context) => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'minnex-store-predecessor-'))
  context.after(() => rm(tmpRoot, { recursive: true, force: true }))
  await mkdir(join(tmpRoot, 'state'), { recursive: true })
  await mkdir(join(tmpRoot, 'active'), { recursive: true })
  for (const id of ['historical-map', 'world-history-atlas']) {
    await copyFile(join(userResourcesRoot, 'state', `${id}.json`), join(tmpRoot, 'state', `${id}.json`))
    await copyFile(join(userResourcesRoot, 'active', `${id}.json`), join(tmpRoot, 'active', `${id}.json`))
  }
  const store = new ResourceStore(tmpRoot, {
    packStoreRoot: userPacksRoot,
    fetchImplementation: async () => { throw new Error('Startup revalidation must stay offline.') },
  })
  await store.initialize({ deferInstalledValidation: false })
  for (const id of ['historical-map', 'world-history-atlas']) {
    const state = await store.readState(id)
    assert.notEqual(state.status, 'error', `${id} must never error on startup`)
    assert.ok(['installed', 'update-available'].includes(state.status), `${id} stays usable (${state.status})`)
    assert.equal(state.phase, 'ready', `${id} remains ready and servable`)
    assert.equal(state.failure, null, `${id} has zero failures`)
  }
})
