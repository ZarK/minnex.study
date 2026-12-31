// Unit and integration tests for Offline OpenHistoricalMap Packs:
// - Tier 1: ohm-boundaries.sqlite (build-ohm-boundaries-from-pbf.mjs, validateOhmBoundaries)
// - Tier 2: ohm-offline.pmtiles (build-ohm-offline-tiles.mjs, ohmDateToDecdate, classifyOsmFeature,
//   validatePmtilesOhm, OhmTilesService)
// - Catalog & Library UI contracts (optional non-starter Tier 1 / Tier 2 pair in tierGroup 'ohm-offline',
//   CC0-1.0 licensing, tier switching, shouldAutoCheckLiveLayer offline guard).

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { accessSync, statSync } from 'node:fs'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'

import {
  isCountryLevelBoundary,
  simplifyPolygons,
} from '../scripts/data/build-ohm-boundaries-from-pbf.mjs'
import {
  OHM_OFFLINE_SOURCE_LAYERS,
  classifyOsmFeature,
  computePolygonLabelPoint,
  ohmDateToDecdate,
  parseAdminLevel,
} from '../scripts/data/build-ohm-offline-tiles.mjs'
import {
  OHM_OFFLINE_ASSET_ID,
  OHM_OFFLINE_RESOURCE_ID,
  OhmTilesService,
  parseOhmTileCoordinate,
  writeOhmTileResponse,
} from '../server/atlas/ohm-tiles-service.mjs'
import {
  PMTILES_COMPRESSION,
  PMTILES_HEADER_BYTES,
  PMTILES_TILE_TYPE,
  zxyToTileIdBigInt,
} from '../server/atlas/pmtiles-reader.mjs'
import { OHM_BOUNDARIES_RESOURCE_ID } from '../server/atlas/world/ohm-boundaries.mjs'
import { OHM_BOUNDARIES_ASSET_ID } from '../server/atlas/world/realm-reconciliation-ingest.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { packLicense } from '../server/resource-packs.mjs'
import { hashFile, validateOhmBoundaries, validatePmtilesOhm } from '../server/validators.mjs'

const { shouldAutoCheckLiveLayer } = await import('../src/domain/background-maps.ts')
const { installedTierSibling, libraryAtlasLayer, tierGroupSiblings } = await import('../src/screens/library-shelf.ts')

const CACHE_DIR = join(homedir(), '.cache', 'minnex-study-packs', 'ohm')
const REAL_OHM_PMTILES = join(CACHE_DIR, 'ohm-offline.pmtiles')
const REAL_OHM_BOUNDARIES = join(CACHE_DIR, 'ohm-boundaries.sqlite')

function fileExists(filePath) {
  try { accessSync(filePath); return true } catch { return false }
}

// --- Synthetic MVT + PMTiles v3 fixture builders ----------------------------------------------

function encodeVarint(value) {
  let v = BigInt(value)
  const out = []
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n))
    v >>= 7n
  }
  out.push(Number(v))
  return Buffer.from(out)
}

function mvtStringField(field, text) {
  const bytes = Buffer.from(text, 'utf8')
  return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(bytes.length), bytes])
}

function mvtVarintField(field, num) {
  return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(num)])
}

function buildMinimalMvtTile(layerName = 'populated_places') {
  const pointGeom = Buffer.concat([encodeVarint(1 | (1 << 3)), encodeVarint(200), encodeVarint(200)])
  const feature = Buffer.concat([
    mvtVarintField(3, 1), // POINT
    Buffer.concat([encodeVarint((4 << 3) | 2), encodeVarint(pointGeom.length), pointGeom]),
  ])
  const layer = Buffer.concat([
    mvtStringField(1, layerName),
    Buffer.concat([encodeVarint((2 << 3) | 2), encodeVarint(feature.length), feature]),
    mvtVarintField(5, 4096),
  ])
  return Buffer.concat([encodeVarint((3 << 3) | 2), encodeVarint(layer.length), layer])
}

function serializeDirectory(entries) {
  const chunks = [encodeVarint(entries.length)]
  let lastId = 0n
  for (const entry of entries) {
    const id = BigInt(entry.tileId)
    chunks.push(encodeVarint(id - lastId))
    lastId = id
  }
  for (const entry of entries) chunks.push(encodeVarint(entry.runLength))
  for (const entry of entries) chunks.push(encodeVarint(entry.length))
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    if (i > 0 && entry.offset === entries[i - 1].offset + entries[i - 1].length) {
      chunks.push(encodeVarint(0))
    } else {
      chunks.push(encodeVarint(entry.offset + 1))
    }
  }
  return Buffer.concat(chunks)
}

function buildSyntheticOhmPMTiles({
  tileType = PMTILES_TILE_TYPE.MVT,
  tileCompression = PMTILES_COMPRESSION.GZIP,
  minZoom = 0,
  maxZoom = 4,
  metadata = {
    name: 'OpenHistoricalMap (offline)',
    vector_layers: OHM_OFFLINE_SOURCE_LAYERS.map((id) => ({ id, fields: { start_decdate: 'Number', end_decdate: 'Number' } })),
  },
  tiles = [{ z: 0, x: 0, y: 0, data: buildMinimalMvtTile('populated_places') }],
} = {}) {
  const sorted = tiles
    .map((tile) => ({ ...tile, tileId: zxyToTileIdBigInt(tile.z, tile.x, tile.y) }))
    .sort((a, b) => (a.tileId < b.tileId ? -1 : 1))
  const tileBuffers = []
  const tileEntries = []
  let tileOffset = 0
  for (const tile of sorted) {
    const payload = tileCompression === PMTILES_COMPRESSION.GZIP ? gzipSync(tile.data) : tile.data
    tileEntries.push({ tileId: tile.tileId, offset: tileOffset, length: payload.length, runLength: 1 })
    tileBuffers.push(payload)
    tileOffset += payload.length
  }

  const rootDirBytes = gzipSync(serializeDirectory(tileEntries))
  const metadataBytes = gzipSync(Buffer.from(JSON.stringify(metadata), 'utf8'))
  const tileDataBytes = Buffer.concat(tileBuffers)

  const rootDirOffset = PMTILES_HEADER_BYTES
  const jsonMetadataOffset = rootDirOffset + rootDirBytes.length
  const leafDirsOffset = jsonMetadataOffset + metadataBytes.length
  const tileDataOffset = leafDirsOffset

  const header = Buffer.alloc(PMTILES_HEADER_BYTES)
  header.write('PMTiles', 0, 'ascii')
  header.writeUInt8(3, 7)
  header.writeBigUInt64LE(BigInt(rootDirOffset), 8)
  header.writeBigUInt64LE(BigInt(rootDirBytes.length), 16)
  header.writeBigUInt64LE(BigInt(jsonMetadataOffset), 24)
  header.writeBigUInt64LE(BigInt(metadataBytes.length), 32)
  header.writeBigUInt64LE(BigInt(leafDirsOffset), 40)
  header.writeBigUInt64LE(0n, 48)
  header.writeBigUInt64LE(BigInt(tileDataOffset), 56)
  header.writeBigUInt64LE(BigInt(tileDataBytes.length), 64)
  header.writeBigUInt64LE(BigInt(tileEntries.length), 72)
  header.writeBigUInt64LE(BigInt(tileEntries.length), 80)
  header.writeBigUInt64LE(BigInt(tileEntries.length), 88)
  header.writeUInt8(1, 96) // clustered
  header.writeUInt8(PMTILES_COMPRESSION.GZIP, 97)
  header.writeUInt8(tileCompression, 98)
  header.writeUInt8(tileType, 99)
  header.writeUInt8(minZoom, 100)
  header.writeUInt8(maxZoom, 101)
  header.writeInt32LE(-180 * 1e7, 102)
  header.writeInt32LE(-85 * 1e7, 106)
  header.writeInt32LE(180 * 1e7, 110)
  header.writeInt32LE(85 * 1e7, 114)
  header.writeUInt8(0, 118)
  header.writeInt32LE(0, 119)
  header.writeInt32LE(0, 123)

  return Buffer.concat([header, rootDirBytes, metadataBytes, tileDataBytes])
}

// --- 1. Temporal decimal-date conversion (exact live OHM parity) ------------------------------

test('ohmDateToDecdate matches live OpenHistoricalMap decimal-year values to 5 decimal places', () => {
  // Verified directly against live vtiles.openhistoricalmap.org/maps/osm/4/8/6.pbf
  assert.equal(ohmDateToDecdate('1912', 'start'), 1912.00137)
  assert.equal(ohmDateToDecdate('1912-03-30', 'end'), 1912.24454)
  assert.equal(ohmDateToDecdate('1950-04-01', 'start'), 1950.24795)
  assert.equal(ohmDateToDecdate('1960-07-01', 'end'), 1960.49863)
  assert.equal(ohmDateToDecdate('1492-10-12', 'start'), 1492.78005)
  assert.equal(ohmDateToDecdate('1914-02-28', 'start'), 1914.16027)
  assert.equal(ohmDateToDecdate('1914-10-26', 'end'), 1914.81781)
  assert.equal(ohmDateToDecdate('0300', 'end'), 300.99863)
  assert.equal(ohmDateToDecdate('-0500', 'start'), -499.99863)
  assert.equal(ohmDateToDecdate('-0400', 'end'), -399.00137)
  assert.equal(ohmDateToDecdate('-0027', 'start'), -26.99863)

  // Partial month, fuzzy EDTF, centuries, decades, BCE/CE words, ranges, invalid inputs
  assert.equal(ohmDateToDecdate('1850-05', 'start'), 1850.33014)
  assert.equal(ohmDateToDecdate('1850-05', 'end'), 1850.41233)
  assert.equal(ohmDateToDecdate('~1850?', 'start'), 1850.00137)
  assert.equal(ohmDateToDecdate('c. 44 BCE', 'start'), -43.99863)
  assert.equal(ohmDateToDecdate('1850s', 'start'), 1850.00137)
  assert.equal(ohmDateToDecdate('1850s', 'end'), 1859.99863)
  assert.equal(ohmDateToDecdate('19th century', 'start'), 1801.00137)
  assert.equal(ohmDateToDecdate('19th century', 'end'), 1900.99863)
  assert.equal(ohmDateToDecdate('1850..1860', 'start'), 1850.00137)
  assert.equal(ohmDateToDecdate('1850..1860', 'end'), 1860.99863)
  assert.equal(ohmDateToDecdate('unknown', 'start'), null)
  assert.equal(ohmDateToDecdate('', 'end'), null)
})

// --- 2. OHM feature classification into all 10 OHM style layers -------------------------------

test('classifyOsmFeature routes OSM features into exact OHM source layers with numeric dates & attributes', () => {
  const square = [[[12, 41], [13, 41], [13, 42], [12, 42], [12, 41]]]

  const boundary = classifyOsmFeature({
    type: 'Feature',
    properties: {
      '@type': 'relation', '@id': 2849540,
      boundary: 'administrative', admin_level: '2',
      name: 'Imperium Romanum', 'name:en': 'Roman Empire',
      start_date: '0116', end_date: '0117', wikidata: 'Q2277', license: 'CC0-1.0',
    },
    geometry: { type: 'Polygon', coordinates: square },
  })
  assert.equal(boundary.length, 2)
  assert.deepEqual(boundary.map((item) => item.tippecanoe.layer), ['land_ohm_lines', 'land_ohm_centroids'])
  assert.equal(boundary[0].tippecanoe.minzoom, 0)
  assert.equal(boundary[0].properties.admin_level, 2)
  assert.equal(boundary[0].properties.start_decdate, 116.00137)
  assert.equal(boundary[0].properties.end_decdate, 117.99863)
  assert.equal(boundary[1].properties['name:en'], 'Roman Empire')
  assert.equal(boundary[1].properties.name_en, 'Roman Empire')
  assert.equal(boundary[1].properties.wikidata, 'Q2277')
  assert.equal(boundary[1].properties.license, 'CC0-1.0')

  const city = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 99, place: 'city', capital: 'yes', name: 'Roma', 'name:en': 'Rome', start_date: '-0753' },
    geometry: { type: 'Point', coordinates: [12.4964, 41.9028] },
  })
  assert.deepEqual(city.map((item) => item.tippecanoe.layer), ['place_points', 'populated_places'])
  assert.equal(city[1].properties.featurecla, 'Admin-0 capital')
  assert.equal(city[1].properties.capital, 'yes')

  const road = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 101, highway: 'primary', name: 'Via Appia', start_date: '-0312', end_date: '0400', bridge: 'yes' },
    geometry: { type: 'LineString', coordinates: [[12.5, 41.8], [13.0, 41.5]] },
  })
  assert.equal(road[0].tippecanoe.layer, 'transport_lines')
  assert.equal(road[0].properties.class, 'highway')
  assert.equal(road[0].properties.bridge, 1)

  const aqueduct = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 102, waterway: 'canal', name: 'Aqua Claudia', bridge: 'aqueduct', start_date: '0052', end_date: '0500' },
    geometry: { type: 'LineString', coordinates: [[12.5, 41.8], [12.7, 41.85]] },
  })
  assert.equal(aqueduct[0].tippecanoe.layer, 'water_lines')
  assert.equal(aqueduct[0].properties.bridge, 'aqueduct')

  const lake = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 103, natural: 'water', name: 'Bodensee', start_date: '1000' },
    geometry: { type: 'Polygon', coordinates: square },
  })
  assert.equal(lake[0].tippecanoe.layer, 'water_areas')
  assert.equal(lake[0].tippecanoe.minzoom, 1)

  const forest = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 104, landuse: 'forest', name: 'Silva Hercynia', start_date: '-0100' },
    geometry: { type: 'Polygon', coordinates: square },
  })
  assert.equal(forest[0].tippecanoe.layer, 'landuse_areas')

  const castle = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 105, historic: 'castle', name: 'Castel Sant’Angelo', wikidata: 'Q486382', start_date: '0139' },
    geometry: { type: 'Point', coordinates: [12.4663, 41.9031] },
  })
  assert.equal(castle[0].tippecanoe.layer, 'amenity_points')
  assert.equal(castle[0].tippecanoe.minzoom, 7)

  const cathedral = classifyOsmFeature({
    type: 'Feature',
    properties: { '@id': 106, building: 'cathedral', amenity: 'place_of_worship', religion: 'christian', name: 'Notre-Dame', start_date: '1163', wikidata: 'Q2981' },
    geometry: { type: 'Polygon', coordinates: square },
  })
  assert.equal(cathedral[0].tippecanoe.layer, 'buildings')
  assert.equal(cathedral[0].properties.type, 'place_of_worship')
  assert.equal(cathedral[0].properties.religion, 'christian')

  assert.equal(parseAdminLevel('2'), 2)
  assert.equal(parseAdminLevel('invalid'), null)
  assert.deepEqual(computePolygonLabelPoint({ type: 'Polygon', coordinates: square }), [12.5, 41.5])
})

test('Tier 1 boundary filter accepts country-level administrative and historical polities while rejecting subnational levels', () => {
  assert.equal(isCountryLevelBoundary({ boundary: 'administrative', admin_level: '2' }), true)
  assert.equal(isCountryLevelBoundary({ boundary: 'administrative', admin_level: '4' }), false)
  assert.equal(isCountryLevelBoundary({ boundary: 'historical' }), true)
  assert.equal(isCountryLevelBoundary({ boundary: 'historical', admin_level: '2' }), true)
  assert.equal(isCountryLevelBoundary({ boundary: 'historical', admin_level: '6' }), false)
  const simplified = simplifyPolygons([[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]], 0.05)
  assert.equal(simplified.length, 1)
  assert.equal(simplified[0][0].length, 5)
})

// --- 3. Coordinate parser, pmtiles-ohm validator, and OhmTilesService -------------------------

test('parseOhmTileCoordinate validates integer z/x/y bounds and strips .pbf/.mvt suffixes', () => {
  assert.deepEqual(parseOhmTileCoordinate('4', '8', '5'), { z: 4, x: 8, y: 5 })
  assert.deepEqual(parseOhmTileCoordinate('6', '34', '23.pbf'), { z: 6, x: 34, y: 23 })
  assert.equal(parseOhmTileCoordinate('-1', '0', '0'), null)
  assert.equal(parseOhmTileCoordinate('2', '4', '0'), null)
  assert.equal(parseOhmTileCoordinate('2', '0', '4'), null)
  assert.equal(parseOhmTileCoordinate('4', 'abc', '5'), null)
})

test('validatePmtilesOhm accepts valid PMTiles v3 MVT archives and rejects corrupt or wrong-type archives', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'minnex-ohm-val-'))
  context.after(() => rm(dir, { recursive: true, force: true }))

  const goodPath = join(dir, 'good.pmtiles')
  await writeFile(goodPath, buildSyntheticOhmPMTiles())
  const resource = {
    validator: {
      kind: 'pmtiles-ohm',
      assetId: OHM_OFFLINE_ASSET_ID,
      expectedMinZoom: 0,
      expectedMaxZoom: 4,
      requiredLayers: ['land_ohm_lines', 'transport_lines', 'populated_places'],
      sampleTiles: [{ label: 'World overview', z: 0, x: 0, y: 0 }],
    },
  }
  const scope = await validatePmtilesOhm(resource, new Map([[OHM_OFFLINE_ASSET_ID, goodPath]]))
  assert.equal(scope.specVersion, 3)
  assert.equal(scope.tileType, 'mvt')
  assert.equal(scope.maxZoom, 4)
  assert.equal(scope.sampleTilesVerified, 1)

  const webpPath = join(dir, 'webp.pmtiles')
  await writeFile(webpPath, buildSyntheticOhmPMTiles({ tileType: PMTILES_TILE_TYPE.WEBP }))
  await assert.rejects(
    () => validatePmtilesOhm(resource, new Map([[OHM_OFFLINE_ASSET_ID, webpPath]])),
    (error) => error.code === 'incompatible',
  )

  const missingLayerPath = join(dir, 'missing-layer.pmtiles')
  await writeFile(missingLayerPath, buildSyntheticOhmPMTiles({
    metadata: { name: 'Partial', vector_layers: [{ id: 'populated_places', fields: {} }] },
  }))
  await assert.rejects(
    () => validatePmtilesOhm(resource, new Map([[OHM_OFFLINE_ASSET_ID, missingLayerPath]])),
    (error) => error.code === 'incomplete',
  )

  const corruptTilePath = join(dir, 'corrupt-tile.pmtiles')
  await writeFile(corruptTilePath, buildSyntheticOhmPMTiles({
    tiles: [{ z: 0, x: 0, y: 0, data: Buffer.from([0xff, 0xff, 0xff]) }],
  }))
  await assert.rejects(
    () => validatePmtilesOhm(resource, new Map([[OHM_OFFLINE_ASSET_ID, corruptTilePath]])),
    (error) => error.code === 'corrupt',
  )
})

test('OhmTilesService serves gzipped or decompressed MVT tiles, 204 for empty tiles, and accurate status', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'minnex-ohm-svc-'))
  context.after(() => rm(dir, { recursive: true, force: true }))
  const archivePath = join(dir, 'ohm.pmtiles')
  const rawMvt = buildMinimalMvtTile('populated_places')
  await writeFile(archivePath, buildSyntheticOhmPMTiles({
    minZoom: 0,
    maxZoom: 4,
    tiles: [{ z: 2, x: 2, y: 1, data: rawMvt }],
  }))

  let installed = false
  let boundariesInstalled = false
  const fakeStore = {
    async requireServableState(resource) {
      if (resource.id === OHM_OFFLINE_RESOURCE_ID && installed) return
      if (resource.id === OHM_BOUNDARIES_RESOURCE_ID && boundariesInstalled) return
      throw new Error('not installed')
    },
    async readActiveManifest(resourceId) {
      if (resourceId === OHM_OFFLINE_RESOURCE_ID && installed) {
        return { sourceVersion: '2026-12-29-ohm-z9', installedAt: '2026-12-29T00:00:00Z' }
      }
      return null
    },
    async openVerifiedInstalledAsset(resourceId, assetId) {
      if (resourceId === OHM_OFFLINE_RESOURCE_ID && assetId === OHM_OFFLINE_ASSET_ID && installed) {
        return { handle: await open(archivePath, 'r') }
      }
      throw new Error('missing asset')
    },
  }

  const service = new OhmTilesService(fakeStore)
  context.after(() => service.close())

  // Neither pack installed.
  assert.deepEqual(await service.status(), { offlinePack: null, boundariesInstalled: false })
  assert.deepEqual(await service.getTile(2, 2, 1), { status: 'not-installed' })

  // Install offline PMTiles pack + boundaries.
  installed = true
  boundariesInstalled = true
  await service.markResourceDirty(OHM_OFFLINE_RESOURCE_ID)
  const status = await service.status()
  assert.equal(status.boundariesInstalled, true)
  assert.equal(status.offlinePack?.id, OHM_OFFLINE_RESOURCE_ID)
  assert.equal(status.offlinePack?.minZoom, 0)
  assert.equal(status.offlinePack?.maxZoom, 4)
  assert.equal(status.offlinePack?.installed, true)
  assert.match(status.offlinePack?.tileTemplate ?? '', /^\/api\/atlas\/ohm\/tiles\/\{z\}\/\{x\}\/\{y\}\?v=/)

  // Gzip-accepting client gets zero-copy compressed MVT.
  const gzResult = await service.getTile(2, 2, 1, { acceptEncoding: 'gzip, deflate, br' })
  assert.equal(gzResult.status, 'ok')
  assert.equal(gzResult.contentType, 'application/vnd.mapbox-vector-tile')
  assert.equal(gzResult.contentEncoding, 'gzip')
  assert.deepEqual(gunzipSync(gzResult.bytes), rawMvt)

  // Non-gzip client gets transparently decompressed MVT.
  const plainResult = await service.getTile(2, 2, 1, { acceptEncoding: 'identity' })
  assert.equal(plainResult.status, 'ok')
  assert.equal(plainResult.contentEncoding, null)
  assert.deepEqual(plainResult.bytes, rawMvt)

  // Absent tile or out-of-range zoom returns empty -> HTTP 204.
  assert.deepEqual(await service.getTile(2, 0, 0), { status: 'empty' })
  assert.deepEqual(await service.getTile(9, 0, 0), { status: 'empty' })

  // writeOhmTileResponse emits proper headers for 200 and 204.
  const captured = []
  const mockResponse = {
    writeHead(code, headers) { captured.push({ code, headers }) },
    end(body) { captured[captured.length - 1].body = body },
  }
  assert.equal(writeOhmTileResponse(mockResponse, gzResult), true)
  assert.equal(captured[0].code, 200)
  assert.equal(captured[0].headers['content-type'], 'application/vnd.mapbox-vector-tile')
  assert.equal(captured[0].headers['content-encoding'], 'gzip')
  assert.equal(captured[0].headers['x-minnex-map-cache'], 'pack')

  assert.equal(writeOhmTileResponse(mockResponse, { status: 'empty' }), true)
  assert.equal(captured[1].code, 204)
  assert.equal(captured[1].headers['x-minnex-map-cache'], 'pack')
})

// --- 4. Catalog, Library Tier 1/Tier 2 pairing, and offline-mode live check guard -------------

test('ohm-offline (Tier 2 Default) and ohm-boundaries (Tier 1 Low) form an optional mutually exclusive tier group', () => {
  const tier2 = findResourceDefinition(OHM_OFFLINE_RESOURCE_ID)
  const tier1 = findResourceDefinition(OHM_BOUNDARIES_RESOURCE_ID)
  assert.ok(tier2)
  assert.ok(tier1)

  // Both unheld, optional (NOT forced into starter set), CC0-1.0 compatible.
  assert.notEqual(tier2.held, true)
  assert.notEqual(tier1.held, true)
  assert.notEqual(tier2.starter, true)
  assert.notEqual(tier1.starter, true)

  assert.equal(tier2.tier, 'default')
  assert.equal(tier2.tierGroup, 'ohm-offline')
  assert.equal(tier2.tierLabel, 'Default · Full historical map (Tier 2)')

  assert.equal(tier1.tier, 'low')
  assert.equal(tier1.tierGroup, 'ohm-offline')
  assert.equal(tier1.tierLabel, 'Low · Dated borders (Tier 1)')

  assert.equal(packLicense(tier2).spdx, 'CC0-1.0')
  assert.equal(packLicense(tier1).spdx, 'CC0-1.0')
  assert.equal(libraryAtlasLayer(tier2), 'live')
  assert.equal(libraryAtlasLayer(tier1), 'territories')

  const makeEntry = (resource, installed = false) => ({
    resource: { ...resource, delivery: 'download', editions: [] },
    state: { resourceId: resource.id, status: installed ? 'installed' : 'available', activeVersion: installed ? resource.publishedVersion : null },
  })
  const entries = [makeEntry(tier2, true), makeEntry(tier1, false)]
  assert.deepEqual(tierGroupSiblings(entries[0], entries).map((entry) => entry.resource.id), [OHM_BOUNDARIES_RESOURCE_ID])
  assert.equal(installedTierSibling(entries[1], entries)?.resource.id, OHM_OFFLINE_RESOURCE_ID)

  // Offline OHM pack never triggers outbound live-service probes.
  assert.equal(shouldAutoCheckLiveLayer({
    viewHydrated: true,
    prefsHydrated: true,
    onlineMapTilesAllowed: true,
    liveLayer: { status: 'unchecked', mode: 'offline' },
  }), false)
  assert.equal(shouldAutoCheckLiveLayer({
    viewHydrated: true,
    prefsHydrated: true,
    onlineMapTilesAllowed: false,
    liveLayer: { status: 'unchecked', mode: 'online' },
  }), false)
})

// --- 5. Real built pack verification (runs whenever packs exist in local build cache) ---------

test('real built ohm-offline.pmtiles matches catalog pin and passes validatePmtilesOhm', { skip: !fileExists(REAL_OHM_PMTILES) }, async () => {
  const resource = findResourceDefinition(OHM_OFFLINE_RESOURCE_ID)
  const asset = resource.assets[0]
  assert.equal(statSync(REAL_OHM_PMTILES).size, asset.bytes)
  assert.equal(await hashFile(REAL_OHM_PMTILES), asset.sha256)
  const scope = await validatePmtilesOhm(resource, new Map([[OHM_OFFLINE_ASSET_ID, REAL_OHM_PMTILES]]))
  assert.equal(scope.specVersion, 3)
  assert.equal(scope.tileType, 'mvt')
  assert.equal(scope.minZoom, 0)
  assert.equal(scope.maxZoom, 9)
  assert.equal(scope.vectorLayers, 10)
  assert.equal(scope.sampleTilesVerified, 4)
})

test('real built ohm-boundaries.sqlite matches catalog pin and passes validateOhmBoundaries', { skip: !fileExists(REAL_OHM_BOUNDARIES) }, async () => {
  const resource = findResourceDefinition(OHM_BOUNDARIES_RESOURCE_ID)
  const asset = resource.assets[0]
  assert.equal(statSync(REAL_OHM_BOUNDARIES).size, asset.bytes)
  assert.equal(await hashFile(REAL_OHM_BOUNDARIES), asset.sha256)
  const scope = await validateOhmBoundaries(resource, new Map([[OHM_BOUNDARIES_ASSET_ID, REAL_OHM_BOUNDARIES]]))
  assert.equal(scope.boundaries, 4236)
  assert.equal(scope.snapshot, '2026-12-28T23:58:05Z')
})
