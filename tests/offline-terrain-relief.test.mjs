// Tests for Offline Mapterhorn Hillshading integration:
// - Flat sea-level 0m Terrarium WebP ocean tile validity
// - BackgroundMapService PMTiles pack serving (land tile, omitted ocean tile, z > maxZoom fallback,
//   offlineOnly/onlineMapTiles enforcement, Default over Low precedence, hot reload on markResourceDirty)
// - /api/map-backgrounds/catalog offlinePack reporting & effectiveTerrainMaxZoom capping
// - validatePmtilesTerrain validator (valid synthetic + real extracted packs, rejection of corrupt/non-WebP)
// - Catalog metadata, tier group helpers, starter collection tier selection, and ResourceStore
//   mutually exclusive tierGroup replacement.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { accessSync } from 'node:fs'
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  BackgroundMapService,
  FLAT_SEA_LEVEL_TERRARIUM_WEBP,
  streamBackgroundMapTile,
} from '../server/atlas/background-map-service.mjs'
import {
  PMTILES_COMPRESSION,
  PMTILES_HEADER_BYTES,
  PMTILES_TILE_TYPE,
  zxyToTileId,
} from '../server/atlas/pmtiles-reader.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { packLicense } from '../server/resource-packs.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { ResourceValidationError, validatePmtilesTerrain } from '../server/validators.mjs'

const {
  effectiveTerrainMaxZoom,
  shouldAutoCheckLiveLayer,
  terrainSemanticIdFromKey,
  terrainSourceKey,
} = await import('../src/domain/background-maps.ts')
const {
  STARTER_COLLECTIONS,
  TERRAIN_RELIEF_TIER_IDS,
  starterCollectionWithTerrainTier,
  summarizeStarterCollection,
} = await import('../src/resources/settings-api.ts')
const {
  installedTierSibling,
  libraryAtlasLayer,
  tierGroupSiblings,
} = await import('../src/screens/library-shelf.ts')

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

function buildTestTerrainPmtiles({ maxZoom = 6, tileType = PMTILES_TILE_TYPE.WEBP, tiles = [] } = {}) {
  const sorted = [...tiles].sort((a, b) => (BigInt(a.tileId) < BigInt(b.tileId) ? -1 : 1))
  const entries = []
  const chunks = []
  let offset = 0
  for (const tile of sorted) {
    entries.push({ tileId: BigInt(tile.tileId), offset, length: tile.data.length, runLength: 1 })
    chunks.push(tile.data)
    offset += tile.data.length
  }
  const rootDir = gzipSync(serializeDirectory(entries))
  const metadata = gzipSync(Buffer.from(JSON.stringify({ attribution: '© Mapterhorn' }), 'utf8'))
  const tileData = Buffer.concat(chunks)

  const header = Buffer.alloc(PMTILES_HEADER_BYTES)
  header.write('PMTiles', 0, 'ascii')
  header.writeUInt8(3, 7)
  header.writeBigUInt64LE(BigInt(PMTILES_HEADER_BYTES), 8)
  header.writeBigUInt64LE(BigInt(rootDir.length), 16)
  header.writeBigUInt64LE(BigInt(PMTILES_HEADER_BYTES + rootDir.length), 24)
  header.writeBigUInt64LE(BigInt(metadata.length), 32)
  header.writeBigUInt64LE(BigInt(PMTILES_HEADER_BYTES + rootDir.length + metadata.length), 40)
  header.writeBigUInt64LE(0n, 48)
  header.writeBigUInt64LE(BigInt(PMTILES_HEADER_BYTES + rootDir.length + metadata.length), 56)
  header.writeBigUInt64LE(BigInt(tileData.length), 64)
  header.writeBigUInt64LE(BigInt(entries.length), 72)
  header.writeBigUInt64LE(BigInt(entries.length), 80)
  header.writeBigUInt64LE(BigInt(entries.length), 88)
  header.writeUInt8(1, 96)
  header.writeUInt8(PMTILES_COMPRESSION.GZIP, 97)
  header.writeUInt8(PMTILES_COMPRESSION.NONE, 98)
  header.writeUInt8(tileType, 99)
  header.writeUInt8(0, 100)
  header.writeUInt8(maxZoom, 101)
  header.writeInt32LE(-1800000000, 102)
  header.writeInt32LE(-850511288, 106)
  header.writeInt32LE(1800000000, 110)
  header.writeInt32LE(850511288, 114)
  header.writeUInt8(0, 118)
  header.writeInt32LE(0, 119)
  header.writeInt32LE(0, 123)

  return Buffer.concat([header, rootDir, metadata, tileData])
}

function makeMockStore(installedFilesByResourceId) {
  return {
    async requireServableState(resource) {
      if (!installedFilesByResourceId.has(resource.id)) {
        const error = new Error('not installed')
        error.resourceFailure = { code: 'not-installed', message: 'not installed' }
        throw error
      }
    },
    async readActiveManifest(resourceId) {
      if (!installedFilesByResourceId.has(resourceId)) return null
      return {
        resourceId,
        sourceVersion: '2026-12-29',
        installedAt: '2026-12-29T23:00:00Z',
      }
    },
    async openVerifiedInstalledAsset(resourceId) {
      const filePath = installedFilesByResourceId.get(resourceId)
      const handle = await open(filePath, 'r')
      return { handle, path: filePath, size: (await handle.stat()).size }
    },
  }
}

test('FLAT_SEA_LEVEL_TERRARIUM_WEBP is a tiny valid VP8L WebP image', () => {
  assert.ok(FLAT_SEA_LEVEL_TERRARIUM_WEBP.length > 20 && FLAT_SEA_LEVEL_TERRARIUM_WEBP.length < 1024)
  assert.equal(FLAT_SEA_LEVEL_TERRARIUM_WEBP.toString('ascii', 0, 4), 'RIFF')
  assert.equal(FLAT_SEA_LEVEL_TERRARIUM_WEBP.toString('ascii', 8, 12), 'WEBP')
  assert.equal(FLAT_SEA_LEVEL_TERRARIUM_WEBP.toString('ascii', 12, 16), 'VP8L')
})

test('BackgroundMapService serves land + synthesized ocean tiles from offline PMTiles pack and falls through above maxZoom', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'minnex-offline-terrain-'))
  context.after(() => rm(root, { recursive: true, force: true }))

  // Distinct valid VP8L WebP tile bytes (we reuse FLAT_SEA_LEVEL_TERRARIUM_WEBP with a harmless trailing chunk or copy for land)
  const landTileZ6 = Buffer.from(FLAT_SEA_LEVEL_TERRARIUM_WEBP)
  const landTileZ5 = Buffer.concat([FLAT_SEA_LEVEL_TERRARIUM_WEBP.subarray(0, 4), Buffer.alloc(4), FLAT_SEA_LEVEL_TERRARIUM_WEBP.subarray(8)])
  landTileZ5.writeUInt32LE(landTileZ5.length - 8, 4)

  const z6Path = join(root, 'world-terrain-relief-z6.pmtiles')
  const z5Path = join(root, 'world-terrain-relief-z5.pmtiles')
  await writeFile(z6Path, buildTestTerrainPmtiles({
    maxZoom: 6,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: landTileZ6 },
      { tileId: zxyToTileId(6, 33, 22), data: landTileZ6 },
    ],
  }))
  await writeFile(z5Path, buildTestTerrainPmtiles({
    maxZoom: 5,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: landTileZ5 },
      { tileId: zxyToTileId(5, 16, 11), data: landTileZ5 },
    ],
  }))

  const installed = new Map([['world-terrain-relief-low', z5Path]])
  let networkFetches = 0
  let offlineOnly = true
  const service = new BackgroundMapService(
    { tiles: join(root, 'tiles'), areas: join(root, 'areas') },
    {
      resourceStore: makeMockStore(installed),
      getNetworkPreferences: async () => ({ offlineOnly, onlineMapTiles: !offlineOnly }),
      fetchImplementation: async () => {
        networkFetches += 1
        if (offlineOnly) throw new Error('offline')
        return new Response(FLAT_SEA_LEVEL_TERRARIUM_WEBP, {
          status: 200,
          headers: { 'content-type': 'image/webp', 'content-length': String(FLAT_SEA_LEVEL_TERRARIUM_WEBP.length) },
        })
      },
    },
  )
  await service.initialize()
  context.after(() => service.close())

  // 1. Low z5 pack active, offlineOnly=true
  const lowCatalog = await service.catalog()
  const lowTerrain = lowCatalog.sources.find((s) => s.id === 'mapterhorn-terrain')
  assert.deepEqual(lowTerrain.offlinePack, {
    id: 'world-terrain-relief-low',
    tier: 'low',
    maxZoom: 5,
    installed: true,
  })
  assert.equal(lowTerrain.online.available, false)
  assert.equal(effectiveTerrainMaxZoom(lowTerrain), 5)

  // Land tile at z5 -> served directly from pack with zero network fetches
  const alpsZ5 = await service.openTile('mapterhorn-terrain', { z: 5, x: 16, y: 11 })
  assert.equal(alpsZ5.cache, 'pack')
  assert.equal(alpsZ5.contentType, 'image/webp')
  assert.deepEqual(alpsZ5.buffer, landTileZ5)
  assert.equal(networkFetches, 0)

  // Omitted ocean tile at z5 -> flat 0m Terrarium WebP with zero network fetches
  const oceanZ5 = await service.openTile('mapterhorn-terrain', { z: 5, x: 4, y: 19 })
  assert.equal(oceanZ5.cache, 'pack')
  assert.equal(oceanZ5.contentType, 'image/webp')
  assert.deepEqual(oceanZ5.buffer, FLAT_SEA_LEVEL_TERRARIUM_WEBP)
  assert.equal(networkFetches, 0)

  // Streaming helper handles buffer-backed pack tiles cleanly
  const headers = new Map()
  let written = null
  const fakeResponse = {
    statusCode: 0,
    setHeader: (k, v) => headers.set(k.toLowerCase(), v),
    end: (buf) => { written = buf },
  }
  streamBackgroundMapTile(fakeResponse, oceanZ5)
  assert.equal(fakeResponse.statusCode, 200)
  assert.equal(headers.get('content-type'), 'image/webp')
  assert.equal(headers.get('x-minnex-map-cache'), 'pack')
  assert.deepEqual(written, FLAT_SEA_LEVEL_TERRARIUM_WEBP)

  // Zoom 6 (> low pack maxZoom=5) while offline fails cleanly instead of serving wrong tile
  await assert.rejects(
    () => service.openTile('mapterhorn-terrain', { z: 6, x: 33, y: 22 }),
    (error) => error.mapBackgroundFailure?.code === 'map-source-unavailable',
  )

  // 2. Install Default z6 pack alongside Low -> Default takes precedence after markResourceDirty
  installed.set('world-terrain-relief', z6Path)
  await service.markResourceDirty('world-terrain-relief')

  const defaultCatalog = await service.catalog()
  const defaultTerrain = defaultCatalog.sources.find((s) => s.id === 'mapterhorn-terrain')
  assert.deepEqual(defaultTerrain.offlinePack, {
    id: 'world-terrain-relief',
    tier: 'default',
    maxZoom: 6,
    installed: true,
  })
  assert.equal(effectiveTerrainMaxZoom(defaultTerrain), 6)

  const alpsZ6 = await service.openTile('mapterhorn-terrain', { z: 6, x: 33, y: 22 })
  assert.equal(alpsZ6.cache, 'pack')
  assert.deepEqual(alpsZ6.buffer, landTileZ6)

  // 3. Go online -> z7 falls through to online fetch, and effectiveTerrainMaxZoom unlocks z12
  offlineOnly = false
  const onlineCatalog = await service.catalog()
  const onlineTerrain = onlineCatalog.sources.find((s) => s.id === 'mapterhorn-terrain')
  assert.equal(onlineTerrain.online.available, true)
  assert.equal(effectiveTerrainMaxZoom(onlineTerrain), 12)
  assert.equal(effectiveTerrainMaxZoom(onlineTerrain, { onlineAllowed: false }), 6)

  const beforeFetches = networkFetches
  const z7Tile = await service.openTile('mapterhorn-terrain', { z: 7, x: 66, y: 44 })
  assert.equal(z7Tile.cache, 'fetched')
  assert.equal(networkFetches, beforeFetches + 1)

  // 4. Remove both terrain packs -> offlinePack becomes null
  installed.clear()
  await service.markResourceDirty('world-terrain-relief')
  const noneCatalog = await service.catalog()
  assert.equal(noneCatalog.sources.find((s) => s.id === 'mapterhorn-terrain').offlinePack, null)
})

test('validatePmtilesTerrain validates real and synthetic PMTiles terrain packs and rejects invalid archives', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'minnex-validate-pmtiles-'))
  context.after(() => rm(dir, { recursive: true, force: true }))

  const validPath = join(dir, 'valid.pmtiles')
  await writeFile(validPath, buildTestTerrainPmtiles({
    maxZoom: 5,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
      { tileId: zxyToTileId(5, 16, 11), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
    ],
  }))

  const spec = {
    validator: {
      kind: 'pmtiles-terrain',
      assetId: 'terrain-pmtiles',
      expectedMinZoom: 0,
      expectedMaxZoom: 5,
      sampleTiles: [
        { label: 'World', z: 0, x: 0, y: 0 },
        { label: 'Alps', z: 5, x: 16, y: 11 },
      ],
    },
  }
  const scope = await validatePmtilesTerrain(spec, new Map([['terrain-pmtiles', validPath]]))
  assert.equal(scope.specVersion, 3)
  assert.equal(scope.tileType, 'webp')
  assert.equal(scope.maxZoom, 5)
  assert.equal(scope.sampleTilesVerified, 2)

  // Rejects archive with maxZoom below expected
  await assert.rejects(
    () => validatePmtilesTerrain(
      { validator: { ...spec.validator, expectedMaxZoom: 6 } },
      new Map([['terrain-pmtiles', validPath]]),
    ),
    (err) => err instanceof ResourceValidationError && err.code === 'incomplete',
  )

  // Rejects non-WebP (MVT) archive
  const mvtPath = join(dir, 'mvt.pmtiles')
  await writeFile(mvtPath, buildTestTerrainPmtiles({
    maxZoom: 5,
    tileType: PMTILES_TILE_TYPE.MVT,
    tiles: [{ tileId: zxyToTileId(0, 0, 0), data: Buffer.from([0x1a, 0x01, 0x00]) }],
  }))
  await assert.rejects(
    () => validatePmtilesTerrain(spec, new Map([['terrain-pmtiles', mvtPath]])),
    (err) => err instanceof ResourceValidationError && err.code === 'incompatible',
  )

  // Validate real extracted z5 and z6 packs against the exact catalog contracts when locally built
  const cacheDir = join(homedir(), '.cache', 'minnex-study-packs', 'mapterhorn')
  for (const [id, fileName] of [
    ['world-terrain-relief', 'world-terrain-relief-z6.pmtiles'],
    ['world-terrain-relief-low', 'world-terrain-relief-z5.pmtiles'],
  ]) {
    const realPath = join(cacheDir, fileName)
    let exists = false
    try { accessSync(realPath); exists = true } catch { /* skip if absent */ }
    if (!exists) continue
    const resource = findResourceDefinition(id)
    assert.ok(resource)
    const result = await validatePmtilesTerrain(resource, new Map([['terrain-pmtiles', realPath]]))
    assert.equal(result.tileType, 'webp')
    assert.equal(result.maxZoom, resource.validator.expectedMaxZoom)
    assert.equal(result.sampleTilesVerified, resource.validator.sampleTiles.length)
  }
})

test('catalog, packLicense, starter tier toggle, and Library tier-group helpers align on Default and Low terrain packs', () => {
  const defaultPack = findResourceDefinition('world-terrain-relief')
  const lowPack = findResourceDefinition('world-terrain-relief-low')
  assert.ok(defaultPack && lowPack)

  assert.equal(defaultPack.starter, true)
  assert.equal(defaultPack.tier, 'default')
  assert.equal(defaultPack.tierGroup, 'terrain-relief')
  assert.equal(defaultPack.tierLabel, 'Default (sharp)')
  assert.equal(lowPack.starter, undefined)
  assert.equal(lowPack.tier, 'low')
  assert.equal(lowPack.tierGroup, 'terrain-relief')
  assert.match(lowPack.tierLabel, /^Low/)

  // Copernicus + Mapterhorn rights & SPDX packLicense
  for (const pack of [defaultPack, lowPack]) {
    assert.match(pack.rights, /COPERNICUS full, free and open license/)
    assert.match(pack.attribution, /Mapterhorn/)
    assert.match(pack.attribution, /Copernicus DEM GLO-30/)
    const lic = packLicense(pack)
    assert.equal(lic.spdx, 'LicenseRef-Copernicus-Open AND CC-BY-4.0')
    assert.equal(lic.commercial, 'allowed')
    assert.equal(libraryAtlasLayer(pack), 'terrain')
  }

  // Starter collection switches cleanly between Default and Low terrain relief with honest byte totals
  const catalogEntries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, delivery: resource.delivery ?? 'download' },
    state: { resourceId: resource.id, status: 'available', activeVersion: null, progress: null, failure: null, updateComparison: null },
  }))
  const recommended = STARTER_COLLECTIONS.find((c) => c.id === 'reader-and-atlas')
  const defaultSummary = summarizeStarterCollection(starterCollectionWithTerrainTier(recommended, 'default'), catalogEntries)
  const lowSummary = summarizeStarterCollection(starterCollectionWithTerrainTier(recommended, 'low'), catalogEntries)
  assert.ok(defaultSummary.entries.some((e) => e.resource.id === TERRAIN_RELIEF_TIER_IDS.default))
  assert.ok(lowSummary.entries.some((e) => e.resource.id === TERRAIN_RELIEF_TIER_IDS.low))
  assert.equal(
    defaultSummary.downloadBytes - lowSummary.downloadBytes,
    defaultPack.estimatedDownloadBytes - lowPack.estimatedDownloadBytes,
  )

  // Library tierGroupSiblings & installedTierSibling
  const installedDefault = {
    resource: { ...defaultPack, delivery: 'download' },
    state: { resourceId: defaultPack.id, status: 'installed', activeVersion: defaultPack.publishedVersion },
  }
  const availableLow = {
    resource: { ...lowPack, delivery: 'download' },
    state: { resourceId: lowPack.id, status: 'available', activeVersion: null },
  }
  const pair = [installedDefault, availableLow]
  assert.deepEqual(tierGroupSiblings(installedDefault, pair).map((e) => e.resource.id), ['world-terrain-relief-low'])
  assert.equal(installedTierSibling(availableLow, pair)?.resource.id, 'world-terrain-relief')
  assert.equal(installedTierSibling(installedDefault, pair), null)
})

test('ResourceStore mutually exclusive tierGroup retires the previous terrain tier only after the new tier activates', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'minnex-tier-switch-'))
  context.after(() => rm(root, { recursive: true, force: true }))

  const defaultBuf = buildTestTerrainPmtiles({
    maxZoom: 6,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
      { tileId: zxyToTileId(6, 33, 22), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
    ],
  })
  const lowBuf = buildTestTerrainPmtiles({
    maxZoom: 5,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
      { tileId: zxyToTileId(5, 16, 11), data: FLAT_SEA_LEVEL_TERRARIUM_WEBP },
    ],
  })
  const sha = (buf) => createHash('sha256').update(buf).digest('hex')

  const defaultEntry = {
    id: 'test-terrain-default',
    kind: 'map',
    category: 'maps',
    tier: 'default',
    tierGroup: 'test-terrain-group',
    tierLabel: 'Default (sharp)',
    title: 'Test terrain default',
    summary: 'Default terrain test pack.',
    sourceName: 'Mapterhorn',
    sourceUrl: 'https://mapterhorn.com/attribution/',
    reviewedVersion: '2026-12-29-z6',
    publishedVersion: '2026-12-29-z6',
    rights: 'CC BY 4.0.',
    attribution: '© Mapterhorn.',
    scope: 'z0-z6 test terrain',
    estimatedDownloadBytes: defaultBuf.length,
    requiredDiskBytes: defaultBuf.length * 2,
    dependentCapabilities: ['Offline terrain hillshading'],
    validator: {
      kind: 'pmtiles-terrain',
      assetId: 'terrain-pmtiles',
      expectedMinZoom: 0,
      expectedMaxZoom: 6,
      sampleTiles: [{ label: 'World', z: 0, x: 0, y: 0 }, { label: 'Alps', z: 6, x: 33, y: 22 }],
    },
    assets: [{
      id: 'terrain-pmtiles',
      name: 'test-z6.pmtiles',
      kind: 'download',
      url: 'https://example.org/test-z6.pmtiles',
      bytes: defaultBuf.length,
      sha256: sha(defaultBuf),
      immutableRevision: 'test-z6',
    }],
  }
  const lowEntry = {
    ...defaultEntry,
    id: 'test-terrain-low',
    tier: 'low',
    tierLabel: 'Low',
    title: 'Test terrain low',
    reviewedVersion: '2026-12-29-z5',
    publishedVersion: '2026-12-29-z5',
    estimatedDownloadBytes: lowBuf.length,
    requiredDiskBytes: lowBuf.length * 2,
    validator: {
      kind: 'pmtiles-terrain',
      assetId: 'terrain-pmtiles',
      expectedMinZoom: 0,
      expectedMaxZoom: 5,
      sampleTiles: [{ label: 'World', z: 0, x: 0, y: 0 }, { label: 'Alps', z: 5, x: 16, y: 11 }],
    },
    assets: [{
      id: 'terrain-pmtiles',
      name: 'test-z5.pmtiles',
      kind: 'download',
      url: 'https://example.org/test-z5.pmtiles',
      bytes: lowBuf.length,
      sha256: sha(lowBuf),
      immutableRevision: 'test-z5',
    }],
  }

  releaseResourceCatalog.push(defaultEntry, lowEntry)
  context.after(() => {
    for (const id of [defaultEntry.id, lowEntry.id]) {
      const idx = releaseResourceCatalog.findIndex((candidate) => candidate.id === id)
      if (idx >= 0) releaseResourceCatalog.splice(idx, 1)
    }
  })

  let failLowDownload = true
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      if (String(url).includes('test-z6.pmtiles')) {
        return new Response(defaultBuf, { status: 200, headers: { 'content-length': String(defaultBuf.length) } })
      }
      if (failLowDownload) {
        return new Response('corrupt', { status: 200, headers: { 'content-length': '7' } })
      }
      return new Response(lowBuf, { status: 200, headers: { 'content-length': String(lowBuf.length) } })
    },
  })
  await store.initialize()

  // Install Default tier
  await store.start(defaultEntry.id)
  await store.jobs.get(defaultEntry.id)
  assert.equal((await store.getResource(defaultEntry.id)).state.status, 'installed')

  // Failed switch to Low keeps Default intact
  await store.start(lowEntry.id)
  await store.jobs.get(lowEntry.id)
  assert.equal((await store.getResource(lowEntry.id)).state.status, 'error')
  assert.equal((await store.getResource(defaultEntry.id)).state.status, 'installed')

  // Successful switch to Low activates Low and retires Default automatically
  failLowDownload = false
  await store.retry(lowEntry.id)
  await store.jobs.get(lowEntry.id)
  assert.equal((await store.getResource(lowEntry.id)).state.status, 'installed')
  assert.equal((await store.getResource(defaultEntry.id)).state.status, 'available')
  assert.equal((await store.readActiveManifest(defaultEntry.id)), null)
})

test('WorldMap mounts terrain hillshade on styleReady (parallel load), parses terrain semanticId cleanly, and AtlasWorkspace skips offline OHM auto-probes', async () => {
  // 1. Composite terrain source key -> semanticId stays 'mapterhorn-terrain' even with URL colons
  const key = terrainSourceKey(
    {
      id: 'mapterhorn-terrain',
      version: 'public-tile-service-reviewed-2026-08-03',
      tileTemplate: 'http://127.0.0.1:4173/api/map-backgrounds/tiles/mapterhorn-terrain/{z}/{x}/{y}?pack=world-terrain-relief-z6',
    },
    6,
  )
  assert.equal(terrainSemanticIdFromKey(key), 'mapterhorn-terrain')
  assert.equal(terrainSemanticIdFromKey('mapterhorn-terrain'), 'mapterhorn-terrain')

  // 2. Startup OHM live-layer auto-check never runs before preferences hydrate or while offline
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: false, onlineMapTilesAllowed: true, liveLayer: { status: 'unchecked' } }), false)
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: true, onlineMapTilesAllowed: false, liveLayer: { status: 'unchecked' } }), false)
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: true, onlineMapTilesAllowed: true, liveLayer: { status: 'online' } }), false)
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: true, onlineMapTilesAllowed: true, liveLayer: { status: 'checking' } }), false)
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: true, onlineMapTilesAllowed: true, liveLayer: { status: 'unchecked' } }), true)
  assert.equal(shouldAutoCheckLiveLayer({ viewHydrated: true, prefsHydrated: true, onlineMapTilesAllowed: true, liveLayer: { status: 'offline' } }), true)

  // 3. WorldMap mounts 2D hillshade on styleReady (not waiting for map.on('load')) while gating 3D setTerrain on loadedRef
  const worldMapSource = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')
  assert.match(worldMapSource, /styleReadyRef\.current = true\s+setStyleReady\(true\)/)
  assert.match(worldMapSource, /if \(!styleReady\) return\s+scheduleTerrainSync\(\)/)
  assert.match(worldMapSource, /&& loadedRef\.current\s+&& map\.getZoom\(\) >= MERCATOR_TERRAIN_MIN_ZOOM/)

  // 4. AtlasWorkspace gates startup live-layer check on prefsHydrated + onlineMapTilesAllowed via shouldAutoCheckLiveLayer
  const atlasSource = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(atlasSource, /shouldAutoCheckLiveLayer\(\{ viewHydrated, prefsHydrated, onlineMapTilesAllowed, liveLayer \}\)/)
})
