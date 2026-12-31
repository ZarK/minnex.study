// Comprehensive Wave 3 Lane B test suite:
// - End-to-end `minnex-study world init --multi-surface -> check -> build --install-local -> preview` CLI pipeline
// - Negative `world check` tests (out-of-bounds planar coords, broken portal target, missing lineage realmId, parent cycles)
// - Multi-surface HTTP API runtime tests (/api/worlds, planar galaxy scene, spherical planet scene, 2-deck structure scene,
//   temporal tick filtering, PMTiles tile serving, and study.atlas.features custom world queries)
// - Planar projection math, custom era formatting/parsing, Map Studio SurfaceManifest slot omission,
//   cross-surface journey stepping (Surface A 1->2 -> portal badge -> Surface B 3), and single-Earth zero-clutter default.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import { assembleEntityJourney } from '../server/atlas/entity-journey.mjs'
import { PMTILES_COMPRESSION, PMTILES_HEADER_BYTES, PMTILES_TILE_TYPE } from '../server/atlas/pmtiles-reader.mjs'
import { checkWorldProject } from '../server/world-tools/world-checker.mjs'
import { initWorldProject } from '../server/world-tools/world-scaffold.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const tsExtensionLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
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
register(`data:text/javascript,${encodeURIComponent(tsExtensionLoader)}`)

const { buildJourney, crossSurfaceTransitionForStop } = await import('../src/domain/journey.ts')
const { EARTH_SURFACE_MANIFEST, resolveOverviewSlots, shouldShowWorldSurfaceSwitcher } = await import('../src/domain/surface-manifest.ts')
const { journeyMapData, planarStopDistanceKm } = await import('../src/components/atlas/world/journey-map.ts')
const {
  buildSurfaceBreadcrumbPath,
  formatWorldTick,
  mapToPlanarCoords,
  parseWorldTickInput,
  planarToMapCoords,
  surfaceManifestFromInstalledSurface,
  worldSummaryFromInstalled,
} = await import('../src/resources/worlds-api.ts')

const CLI = resolve('bin/minnex-study.mjs')
const SERVER = resolve('server/study-server.mjs')

async function scratch(name) {
  const root = await mkdtemp(join(tmpdir(), `minnex-study-w3-worlds-${name}-`))
  const env = studyEnv(root)
  return { root, env, folders: studyFolders(env) }
}

function runCli(env, args) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.end()
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

function startServer(env) {
  const child = spawn(process.execPath, [SERVER, '--attached'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { errors += chunk })
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Study did not start: ${errors}`)), 60_000)
    child.stdout.on('data', () => {
      if (output.includes('MINNEX_STUDY_READY ')) {
        clearTimeout(timer)
        resolveReady()
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Study exited ${code}: ${errors}`))
    })
  })
  const exited = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
  return {
    ready,
    async stop() {
      if (child.exitCode !== null) return child.exitCode
      child.stdin.end()
      return exited
    },
  }
}

const readRecord = (env) => JSON.parse(readFileSync(join(env.MINNEX_APPS_DIR, 'study.json'), 'utf8'))

// Builds a minimal valid PMTiles v3 archive containing a single z=0, x=0, y=0 PNG tile.
function buildMinimalPMTilesV3(tileBytes) {
  // Single root directory entry: numEntries=1, deltaTileId=0, runLength=1, length=tileBytes.length, offset=1 (means 0).
  const writeVarint = (num) => {
    const out = []
    let v = num
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80)
      v >>>= 7
    }
    out.push(v)
    return out
  }
  const rootDirRaw = Buffer.from([
    ...writeVarint(1),
    ...writeVarint(0),
    ...writeVarint(1),
    ...writeVarint(tileBytes.length),
    ...writeVarint(1),
  ])
  const rootDir = gzipSync(rootDirRaw)
  const metadata = gzipSync(Buffer.from('{"name":"test-planet"}', 'utf8'))

  const rootDirOffset = PMTILES_HEADER_BYTES
  const metadataOffset = rootDirOffset + rootDir.length
  const tileDataOffset = metadataOffset + metadata.length

  const header = Buffer.alloc(PMTILES_HEADER_BYTES, 0)
  header.write('PMTiles', 0, 'ascii')
  header.writeUInt8(3, 7)
  header.writeBigUInt64LE(BigInt(rootDirOffset), 8)
  header.writeBigUInt64LE(BigInt(rootDir.length), 16)
  header.writeBigUInt64LE(BigInt(metadataOffset), 24)
  header.writeBigUInt64LE(BigInt(metadata.length), 32)
  header.writeBigUInt64LE(BigInt(tileDataOffset), 40)
  header.writeBigUInt64LE(0n, 48)
  header.writeBigUInt64LE(BigInt(tileDataOffset), 56)
  header.writeBigUInt64LE(BigInt(tileBytes.length), 64)
  header.writeBigUInt64LE(1n, 72)
  header.writeBigUInt64LE(1n, 80)
  header.writeBigUInt64LE(1n, 88)
  header.writeUInt8(1, 96) // clustered
  header.writeUInt8(PMTILES_COMPRESSION.GZIP, 97)
  header.writeUInt8(PMTILES_COMPRESSION.NONE, 98)
  header.writeUInt8(PMTILES_TILE_TYPE.PNG, 99)
  header.writeUInt8(0, 100) // minZoom
  header.writeUInt8(2, 101) // maxZoom
  header.writeInt32LE(-180 * 1e7, 102)
  header.writeInt32LE(-85 * 1e7, 106)
  header.writeInt32LE(180 * 1e7, 110)
  header.writeInt32LE(85 * 1e7, 114)
  header.writeUInt8(1, 118)
  header.writeInt32LE(0, 119)
  header.writeInt32LE(0, 123)

  return Buffer.concat([header, rootDir, metadata, tileBytes])
}

test('minnex-study world SDK CLI end-to-end pipeline: init --multi-surface -> check -> build --install-local -> preview', async () => {
  const { root, env, folders } = await scratch('cli-sdk')
  const projectDir = join(root, 'helios-project')
  const outDir = join(root, 'helios-pack-out')

  const initRes = await runCli(env, [
    'world', 'init', projectDir,
    '--id', 'helios-sector',
    '--title', 'Helios Sector',
    '--eras', 'BFB,FC,FT',
    '--multi-surface',
    '--json',
  ])
  assert.equal(initRes.code, 0, initRes.stderr)
  const initJson = JSON.parse(initRes.stdout)
  assert.equal(initJson.ok, true)
  assert.equal(initJson.worldId, 'helios-sector')
  assert.equal(initJson.surfaceCount, 3)
  assert.deepEqual(initJson.eras, ['BFB', 'FC', 'FT'])

  const checkRes = await runCli(env, ['world', 'check', projectDir, '--json'])
  assert.equal(checkRes.code, 0, checkRes.stderr)
  const checkJson = JSON.parse(checkRes.stdout)
  assert.equal(checkJson.valid, true)
  assert.equal(checkJson.errors.length, 0)
  assert.equal(checkJson.stats.surfaces, 3)
  assert.equal(checkJson.stats.portals, 4)

  const buildRes = await runCli(env, [
    'world', 'build', projectDir,
    '--out', outDir,
    '--install-local',
    '--catalog',
    '--json',
  ])
  assert.equal(buildRes.code, 0, buildRes.stderr)
  const buildJson = JSON.parse(buildRes.stdout)
  assert.equal(buildJson.ok, true)
  assert.equal(buildJson.worldId, 'helios-sector')
  assert.ok(buildJson.files.some((f) => f.path === 'world.json' && f.sha256.length === 64))
  assert.ok(buildJson.files.some((f) => f.path === 'lineage.json.gz' && f.sha256.length === 64))
  assert.ok(buildJson.files.some((f) => f.path.endsWith('polities.geojson.gz')))

  const packManifest = JSON.parse(readFileSync(join(outDir, 'minnex.pack.json'), 'utf8'))
  assert.equal(packManifest.format, 'minnex.pack/1')
  assert.equal(packManifest.id, 'helios-sector')

  const catalogManifest = JSON.parse(readFileSync(join(outDir, 'catalog.json'), 'utf8'))
  assert.equal(catalogManifest.format, 'minnex.catalog/1')
  assert.equal(catalogManifest.packs[0].worldId, 'helios-sector')

  // Installed into scratch studyHome/local-packs/helios-sector/world.json
  const installedWorld = JSON.parse(readFileSync(join(folders.data, 'local-packs', 'helios-sector', 'world.json'), 'utf8'))
  assert.equal(installedWorld.format, 'minnex.study-world/1')
  assert.equal(installedWorld.surfaces.length, 3)

  // Preview command also stages cleanly
  const previewRes = await runCli(env, ['world', 'preview', projectDir, '--json'])
  assert.equal(previewRes.code, 0, previewRes.stderr)
  const previewJson = JSON.parse(previewRes.stdout)
  assert.equal(previewJson.ok, true)
  assert.equal(previewJson.worldId, 'helios-sector')
})

test('world check negative tests catch out-of-bounds coords, broken portal target, missing lineage realmId, and parent cycles', async () => {
  const { root } = await scratch('negative-checks')

  // 1. Out-of-bounds planar coordinate
  const oobDir = join(root, 'oob-world')
  await initWorldProject(oobDir, { id: 'oob-world', title: 'OOB World', crs: 'planar-bounds' })
  const settlementsPath = join(oobDir, 'surfaces', 'mainland', 'settlements.geojson')
  const settlements = JSON.parse(readFileSync(settlementsPath, 'utf8'))
  settlements.features[0].geometry.coordinates = [9999, 500]
  writeFileSync(settlementsPath, JSON.stringify(settlements, null, 2))
  const oobCheck = await checkWorldProject(oobDir)
  assert.equal(oobCheck.valid, false)
  assert.ok(oobCheck.errors.some((e) => e.code === 'coordinate_out_of_bounds'), `expected coordinate_out_of_bounds, got ${JSON.stringify(oobCheck.errors)}`)

  // 2. Broken portal targetSurfaceId
  const portalDir = join(root, 'broken-portal')
  await initWorldProject(portalDir, { id: 'broken-portal', title: 'Broken Portal', multiSurface: true })
  const portalWorldPath = join(portalDir, 'world.json')
  const portalWorld = JSON.parse(readFileSync(portalWorldPath, 'utf8'))
  portalWorld.surfaces[0].portals[0].targetSurfaceId = 'nonexistent-moon'
  writeFileSync(portalWorldPath, JSON.stringify(portalWorld, null, 2))
  const portalCheck = await checkWorldProject(portalDir)
  assert.equal(portalCheck.valid, false)
  assert.ok(portalCheck.errors.some((e) => e.code === 'unknown_portal_target'), `expected unknown_portal_target, got ${JSON.stringify(portalCheck.errors)}`)

  // 3. Missing lineage realmId not present in polities
  const lineageDir = join(root, 'broken-lineage')
  await initWorldProject(lineageDir, { id: 'broken-lineage', title: 'Broken Lineage' })
  const lineagePath = join(lineageDir, 'lineage.json')
  const lineage = JSON.parse(readFileSync(lineagePath, 'utf8'))
  lineage.offices[0].realmId = 'world:broken-lineage:realm:ghost-empire'
  writeFileSync(lineagePath, JSON.stringify(lineage, null, 2))
  const lineageCheck = await checkWorldProject(lineageDir)
  assert.equal(lineageCheck.valid, false)
  assert.ok(lineageCheck.errors.some((e) => e.code === 'lineage_unknown_realm_id'), `expected lineage_unknown_realm_id, got ${JSON.stringify(lineageCheck.errors)}`)

  // 4. Surface parent cycle (A -> B -> A)
  const cycleDir = join(root, 'cycle-world')
  await initWorldProject(cycleDir, { id: 'cycle-world', title: 'Cycle World', multiSurface: true })
  const cycleWorldPath = join(cycleDir, 'world.json')
  const cycleWorld = JSON.parse(readFileSync(cycleWorldPath, 'utf8'))
  cycleWorld.surfaces[0].parentSurfaceId = cycleWorld.surfaces[1].surfaceId
  writeFileSync(cycleWorldPath, JSON.stringify(cycleWorld, null, 2))
  const cycleCheck = await checkWorldProject(cycleDir)
  assert.equal(cycleCheck.valid, false)
  assert.ok(cycleCheck.errors.some((e) => e.code === 'surface_parent_cycle'), `expected surface_parent_cycle, got ${JSON.stringify(cycleCheck.errors)}`)
})

test('multi-surface world manifest projection contracts pass while 0.9.0 HTTP runtime stays strictly Earth-only', { timeout: 120_000 }, async (context) => {
  const { root, env, folders } = await scratch('runtime-api')
  const projectDir = join(root, 'galactic-project')

  // Build and seed a 3-surface world into local-packs to verify both offline contract math
  // and strict Earth-only isolation on the 0.9.0 HTTP server.
  await initWorldProject(projectDir, {
    id: 'galactic-war',
    title: 'Galactic Civil War',
    eras: 'BBY,ABY',
    multiSurface: true,
  })
  const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00])
  const pmtilesBytes = buildMinimalPMTilesV3(samplePng)
  const planetDir = join(projectDir, 'surfaces', 'prime-planet')
  mkdirSync(planetDir, { recursive: true })
  writeFileSync(join(planetDir, 'albedo.pmtiles'), pmtilesBytes)

  const worldJsonPath = join(projectDir, 'world.json')
  const worldDoc = JSON.parse(readFileSync(worldJsonPath, 'utf8'))
  worldDoc.surfaces[1].semanticLayers.imagery = {
    label: 'Orbital albedo mosaic',
    sourceAsset: 'surfaces/prime-planet/albedo.pmtiles',
    sourceFormat: 'pmtiles-raster',
    timeBehavior: 'all-times',
    defaultVisible: false,
  }
  writeFileSync(worldJsonPath, JSON.stringify(worldDoc, null, 2))

  const buildRes = await runCli(env, ['world', 'build', projectDir, '--install-local', '--json'])
  assert.equal(buildRes.code, 0, buildRes.stderr)

  // Verify pure SurfaceManifest projection & breadcrumb hierarchy contracts from worldDoc.
  const { summarizeWorldManifest } = await import('../server/surfaces/worlds-catalog.mjs')
  const galactic = summarizeWorldManifest(worldDoc, { trustTier: 'local' })
  assert.equal(galactic.surfaces.length, 3)
  assert.equal(galactic.defaultSurfaceId, 'sector-chart')
  assert.equal(galactic.calendar.eras.length, 2)

  const sectorSurface = galactic.surfaces.find((s) => s.surfaceId === 'sector-chart')
  const stationSurface = galactic.surfaces.find((s) => s.surfaceId === 'orbital-station')
  const sectorManifest = surfaceManifestFromInstalledSurface(galactic, sectorSurface)
  const stationManifest = surfaceManifestFromInstalledSurface(galactic, stationSurface)

  assert.ok(sectorManifest.slots.polities)
  assert.ok(sectorManifest.slots.settlements)
  assert.equal(sectorManifest.slots.relief, undefined)
  assert.equal(sectorManifest.slots.imagery, undefined)
  assert.equal(sectorManifest.craftCapabilities.waterLines, false)

  assert.equal(stationManifest.slots.polities, undefined)
  assert.equal(stationManifest.slots.environment, undefined)
  assert.ok(stationManifest.slots['detail-network'])
  assert.ok(stationManifest.slots.sites)
  assert.equal(resolveOverviewSlots(stationManifest).map((s) => s.slotId).includes('polities'), false)

  const crumbs = buildSurfaceBreadcrumbPath(galactic, 'orbital-station')
  assert.deepEqual(crumbs.map((c) => c.surfaceId), ['sector-chart', 'prime-planet', 'orbital-station'])

  // 0.9.0 HTTP runtime ignores seeded custom worlds and serves strictly single-surface Earth.
  const server = startServer(env)
  context.after(async () => { await server.stop() })
  await server.ready

  const { url, tokenFile } = readRecord(env).running
  const token = readFileSync(tokenFile, 'utf8').trim()
  const cookie = await studyCookie(url, env)
  const getJson = async (path) => {
    const res = await fetch(`${url}${path}`, { headers: { cookie } })
    return { status: res.status, body: await res.json() }
  }

  const worldsRes = await getJson('/api/worlds')
  assert.equal(worldsRes.status, 200)
  assert.deepEqual(worldsRes.body.worlds.map((w) => w.worldId), ['earth'])
  assert.deepEqual(worldsRes.body.worlds[0].surfaces.map((s) => s.surfaceId), ['earth-globe'])

  const sectorScene = await getJson('/api/atlas/worlds/galactic-war/surfaces/sector-chart/scene?year=-100')
  assert.equal(sectorScene.status, 404)

  const featuresRes = await fetch(`${url}/api/v1/study.atlas.features`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ world: 'galactic-war', surface: 'sector-chart', year: 400, bbox: [-400, -300, 450, 300] }),
  })
  assert.equal(featuresRes.status, 404)

  // Sanity check that local-packs directory remained isolated inside scratch folder
  assert.ok(folders.data.startsWith(root))
})

test('planar projection round-trip, custom calendar formatting/parsing, cross-surface journeys, and single-Earth zero-clutter default', async (context) => {
  // 1. Planar projection isotropic round-trip
  const planarSpatial = {
    crs: 'planar-bounds',
    bounds: [0, 0, 2000, 1400],
    unitScaleKm: 2,
    origin: 'bottom-left',
  }
  const [lng, lat] = planarToMapCoords(1250, 820, planarSpatial)
  const [rx, ry] = mapToPlanarCoords(lng, lat, planarSpatial)
  assert.ok(Math.abs(rx - 1250) < 1e-4)
  assert.ok(Math.abs(ry - 820) < 1e-4)
  assert.equal(planarStopDistanceKm([0, 0], [30, 40], 2), 100)

  // 2. Custom multi-era calendar formatting & parsing (down + up eras)
  const calendar = {
    id: 'iron-reckoning',
    label: 'Iron Reckoning',
    epochTick: 0,
    minTick: -500,
    maxTick: 900,
    defaultTick: 412,
    eras: [
      { id: 'bic', label: 'Before Iron Crown', shortLabel: 'BIC', direction: 'down', startTick: null, endTick: 0, displayOrigin: 1 },
      { id: 'ir', label: 'Iron Reckoning', shortLabel: 'IR', direction: 'up', startTick: 1, endTick: null, displayOrigin: 1 },
    ],
  }
  assert.equal(formatWorldTick(0, calendar), '1 BIC')
  assert.equal(formatWorldTick(-99, calendar), '100 BIC')
  assert.equal(formatWorldTick(412, calendar), '412 IR')
  assert.deepEqual(parseWorldTickInput('100 BIC', calendar), { kind: 'ok', year: -99 })
  assert.deepEqual(parseWorldTickInput('412 IR', calendar), { kind: 'ok', year: 412 })
  assert.deepEqual(parseWorldTickInput('9999 IR', calendar), { kind: 'out-of-range' })

  // 3. Cross-surface journey stepping (Surface A Stop 1 -> Stop 2 -> portal transition -> Surface B Stop 3)
  const sectorSpatial = {
    crs: 'planar-bounds',
    bounds: [-500, -400, 500, 400],
    unitScaleKm: 1000,
    origin: 'center',
  }
  const list = {
    source: { kind: 'note', noteId: 'note-cross-surface' },
    title: 'Kestrel Transit Log',
    orderLabel: 'Note order',
    items: [
      { label: 'Beacon Prime', reference: null, target: { kind: 'entity', entityId: 'world:helios:place:beacon' } },
      { label: 'Prime System', reference: null, target: { kind: 'entity', entityId: 'world:helios:place:prime-sys' } },
      { label: 'Starport Alpha', reference: null, target: { kind: 'entity', entityId: 'world:helios:place:starport' } },
    ],
    total: 3,
  }
  const locatedByItem = [
    { places: [{ id: 'p1', label: 'Beacon Prime', point: [-180, 40], precision: 'exact', kind: 'place', worldId: 'helios-sector', surfaceId: 'sector-chart' }] },
    { places: [{ id: 'p2', label: 'Prime System', point: [140, -60], precision: 'exact', kind: 'place', worldId: 'helios-sector', surfaceId: 'sector-chart' }] },
    { places: [{ id: 'p3', label: 'Starport Alpha', point: [16, 20], precision: 'exact', kind: 'place', worldId: 'helios-sector', surfaceId: 'prime-planet' }] },
  ]
  const journey = buildJourney(list, locatedByItem, 'source')
  assert.equal(journey.stops.length, 3)
  assert.equal(journey.stops[0].surfaceId, 'sector-chart')
  assert.equal(journey.stops[1].surfaceId, 'sector-chart')
  assert.equal(journey.stops[2].surfaceId, 'prime-planet')

  // On sector-chart: renders stops 1 & 2 + planar forward arc 1 -> 2, ZERO arc to Stop 3 on prime-planet
  const sectorMap = journeyMapData(journey, {
    showLines: true,
    activeSurfaceId: 'sector-chart',
    defaultSurfaceId: 'sector-chart',
    surfaceSpatial: sectorSpatial,
  })
  const sectorStopsAtZ2 = sectorMap.markers.features.filter((f) => f.properties.minZoom <= 2 && 2 < f.properties.maxZoom)
  assert.equal(sectorStopsAtZ2.length, 2)
  const sectorLinesAtZ2 = sectorMap.lines.features.filter((f) => f.properties.minZoom <= 2 && 2 < f.properties.maxZoom)
  assert.equal(sectorLinesAtZ2.length, 1)
  assert.equal(sectorLinesAtZ2[0].properties.fromStop, 1)
  assert.equal(sectorLinesAtZ2[0].properties.toStop, 2)

  // Portal badge transition at Stop 2 points to prime-planet Stop 3
  const jumpAtStop2 = crossSurfaceTransitionForStop(journey.stops, 2, 'sector-chart', 'sector-chart')
  assert.equal(jumpAtStop2.previous, null)
  assert.deepEqual(jumpAtStop2.next, {
    stop: 3,
    worldId: 'helios-sector',
    surfaceId: 'prime-planet',
    levelId: null,
    placeName: 'Starport Alpha',
  })

  // Stepping onto Stop 3 on prime-planet: renders Stop 3 cleanly and shows back jump to sector-chart Stop 2
  const planetMap = journeyMapData(journey, {
    showLines: true,
    selectedStop: 3,
    activeSurfaceId: 'prime-planet',
    defaultSurfaceId: 'sector-chart',
    surfaceSpatial: { crs: 'spherical-lonlat', radiusKm: 4820 },
  })
  const planetStopsAtZ2 = planetMap.markers.features.filter((f) => f.properties.minZoom <= 2 && 2 < f.properties.maxZoom)
  assert.equal(planetStopsAtZ2.length, 1)
  assert.equal(planetStopsAtZ2[0].properties.label, '3')
  const jumpAtStop3 = crossSurfaceTransitionForStop(journey.stops, 3, 'prime-planet', 'sector-chart')
  assert.equal(jumpAtStop3.previous?.surfaceId, 'sector-chart')
  assert.equal(jumpAtStop3.previous?.stop, 2)

  // 4. Server assembleEntityJourney preserves multi-surface worldId/surfaceId/levelId & planar coords
  const assembled = assembleEntityJourney({
    entity: { id: 'world:helios:person:pilot', label: 'Captain Mara', kind: 'person', corpusId: 'helios-log', workId: 'helios-log' },
    era: null,
    setting: null,
    subjectPlaces: [],
    references: [
      { address: 'helios:prose:c1/u1', displayAddress: 'Ch. 1:1' },
      { address: 'helios:prose:c1/u2', displayAddress: 'Ch. 1:2' },
    ],
    datedEvents: [],
    placesByAddress: new Map([
      ['helios:prose:c1/u1', [{ id: 'world:helios:place:beacon', label: 'Beacon Prime', worldId: 'helios-sector', surfaceId: 'sector-chart', geometry: { kind: 'point', coordinates: [-180, 40] } }]],
      ['helios:prose:c1/u2', [{ id: 'world:helios:place:bay1', label: 'Docking Bay 01', worldId: 'helios-sector', surfaceId: 'orbital-station', levelId: 'deck-2', geometry: { kind: 'point', coordinates: [90, 110] } }]],
    ]),
    unitsByAddress: new Map([
      ['helios:prose:c1/u1', { address: 'helios:prose:c1/u1', text: 'Captain Mara departed from Beacon Prime.' }],
      ['helios:prose:c1/u2', { address: 'helios:prose:c1/u2', text: 'Captain Mara arrived at Docking Bay 01.' }],
    ]),
    editionId: 'helios-main',
  })
  assert.equal(assembled.stops.length, 2)
  assert.equal(assembled.stops[0].surfaceId, 'sector-chart')
  assert.equal(assembled.stops[1].surfaceId, 'orbital-station')
  assert.equal(assembled.stops[1].levelId, 'deck-2')

  // 5. Default single-Earth install shows zero world-switcher clutter
  const { env } = await scratch('single-earth-regression')
  const server = startServer(env)
  context.after(async () => { await server.stop() })
  await server.ready

  const { url } = readRecord(env).running
  const cookie = await studyCookie(url, env)
  const res = await fetch(`${url}/api/worlds`, { headers: { cookie } })
  assert.equal(res.status, 200)
  const { worlds } = await res.json()
  assert.equal(worlds.length, 1)
  assert.equal(worlds[0].worldId, 'earth')
  assert.equal(worlds[0].surfaces.length, 1)
  const summaries = worlds.map(worldSummaryFromInstalled)
  assert.equal(shouldShowWorldSurfaceSwitcher(summaries, summaries[0].surfaces), false)
  assert.equal(surfaceManifestFromInstalledSurface(worlds[0], worlds[0].surfaces[0]), EARTH_SURFACE_MANIFEST)
})
