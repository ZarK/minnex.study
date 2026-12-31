import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { BackgroundMapService, enumerateWebMercatorTiles } from '../server/atlas/background-map-service.mjs'
import { findBackgroundMapSource } from '../server/atlas/background-map-sources.mjs'

const temporaryDirectories = []
const JPEG_TILE = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function temporaryApplicationData() {
  const directory = await mkdtemp(join(tmpdir(), 'memex-map-backgrounds-'))
  temporaryDirectories.push(directory)
  return directory
}

// The tile cache (Study's cache folder) and the offline areas the reader chose (its data folder).
function mapFolders(root) {
  return { tiles: join(root, 'cache', 'tiles'), areas: join(root, 'data', 'map-areas') }
}

function jpegResponse() {
  return new Response(JPEG_TILE, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(JPEG_TILE.length) } })
}

test('enumerates exact Web Mercator pyramids, including a split antimeridian area', () => {
  const world = enumerateWebMercatorTiles({ west: -180, south: -85, east: 180, north: 85 }, 0, 5)
  assert.equal(world.length, 1 + 4 + 16 + 64 + 256 + 1_024)
  assert.equal(new Set(world.map(({ z, x, y }) => `${z}/${x}/${y}`)).size, world.length)

  const crossing = enumerateWebMercatorTiles({ west: 170, south: -10, east: -170, north: 10 }, 3, 3)
  assert.ok(crossing.length > 0)
  assert.ok(crossing.every((tile) => tile.x === 0 || tile.x === 7))
  assert.throws(
    () => enumerateWebMercatorTiles({ west: 0, south: 10, east: 20, north: -10 }, 0, 2),
    (error) => error.mapBackgroundFailure?.code === 'invalid-map-pack',
  )
})

test('coalesces trusted tile fetches, validates bytes, and serves the durable cache after restart', async () => {
  const root = await temporaryApplicationData()
  let fetches = 0
  const service = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => { fetches += 1; return jpegResponse() } })
  await service.initialize()

  const [first, concurrent] = await Promise.all([
    service.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 }),
    service.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 }),
  ])
  assert.equal(fetches, 1)
  assert.equal(first.cache, 'fetched')
  assert.equal(concurrent.path, first.path)
  assert.deepEqual(await readFile(first.path), JPEG_TILE)

  const restarted = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => { throw new Error('offline') } })
  await restarted.initialize()
  const cached = await restarted.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 })
  assert.equal(cached.cache, 'hit')
  assert.equal(cached.contentType, 'image/jpeg')
})

test('pausing one caller does not abort a coalesced tile needed by another caller', async () => {
  const root = await temporaryApplicationData()
  let release
  let fetches = 0
  const responseReady = new Promise((resolve) => { release = resolve })
  const service = new BackgroundMapService(mapFolders(root), {
    fetchImplementation: async () => {
      fetches += 1
      await responseReady
      return jpegResponse()
    },
  })
  await service.initialize()
  const controller = new AbortController()
  const pausedCaller = service.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 }, { signal: controller.signal })
  const continuingCaller = service.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 })
  controller.abort()
  release()

  await assert.rejects(pausedCaller, (error) => error.mapBackgroundFailure?.code === 'download-paused')
  assert.equal((await continuingCaller).cache, 'fetched')
  assert.equal(fetches, 1)
})

test('rejects invalid responses and repairs a corrupted cached tile from the trusted source', async () => {
  const root = await temporaryApplicationData()
  const bad = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => new Response('not an image', { headers: { 'content-type': 'text/plain' } }) })
  await bad.initialize()
  await assert.rejects(
    () => bad.openTile('nasa-blue-marble', { z: 0, x: 0, y: 0 }),
    (error) => error.mapBackgroundFailure?.code === 'invalid-map-tile',
  )
  await assert.rejects(
    () => bad.openTile('nasa-blue-marble', { z: 9, x: 0, y: 0 }),
    (error) => error.mapBackgroundFailure?.code === 'invalid-tile',
  )

  let fetches = 0
  const repair = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => { fetches += 1; return jpegResponse() } })
  await repair.initialize()
  const source = findBackgroundMapSource('nasa-blue-marble')
  const path = repair.tilePath(source, { z: 0, x: 0, y: 0 })
  await repair.openTile(source.id, { z: 0, x: 0, y: 0 })
  await writeFile(path, 'broken')
  const tile = await repair.openTile(source.id, { z: 0, x: 0, y: 0 })
  assert.equal(tile.cache, 'fetched')
  assert.equal(fetches, 2)
  assert.deepEqual(await readFile(path), JPEG_TILE)
})

test('downloads a bounded resumable area pack and removes its exclusive cached tiles', async () => {
  const root = await temporaryApplicationData()
  const service = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => jpegResponse(), maxConcurrentDownloads: 2 })
  await service.initialize()
  const created = await service.createPack({
    sourceId: 'nasa-blue-marble',
    label: 'World overview',
    bounds: { west: -180, south: -85, east: 180, north: 85 },
    minZoom: 0,
    maxZoom: 2,
  })
  assert.equal(created.totalTiles, 21)
  const ready = await waitForPack(service, created.id, 'ready')
  assert.equal(ready.completedTiles, 21)
  assert.equal(ready.bytes, JPEG_TILE.length * 21)
  assert.equal(ready.sourceVersion, findBackgroundMapSource('nasa-blue-marble').version)
  assert.ok((await service.catalog()).sources.find((source) => source.id === 'nasa-blue-marble').cachedTiles >= 21)

  assert.deepEqual(await service.removePack(created.id), { removed: true, id: created.id })
  assert.equal(service.listPacks().length, 0)
  assert.equal((await service.catalog()).sources.find((source) => source.id === 'nasa-blue-marble').cachedTiles, 0)
})

test('restart verifies a ready area and downgrades it when a cached tile is missing', async () => {
  const root = await temporaryApplicationData()
  const service = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => jpegResponse() })
  await service.initialize()
  const created = await service.createPack({
    sourceId: 'nasa-blue-marble',
    bounds: { west: -180, south: -85, east: 180, north: 85 },
    minZoom: 0,
    maxZoom: 1,
  })
  await waitForPack(service, created.id, 'ready')
  const source = findBackgroundMapSource('nasa-blue-marble')
  await rm(service.tilePath(source, { z: 0, x: 0, y: 0 }), { force: true })

  const restarted = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => { throw new Error('Restart verification must stay offline.') } })
  await restarted.initialize()
  const recovered = restarted.listPacks().find((pack) => pack.id === created.id)
  assert.equal(recovered.status, 'paused')
  assert.equal(recovered.completedTiles, recovered.totalTiles - 1)
  assert.equal(recovered.failure.code, 'offline-map-incomplete')
})

test('pauses an in-flight pack and resumes from the tile cache', async () => {
  const root = await temporaryApplicationData()
  const service = new BackgroundMapService(mapFolders(root), {
    fetchImplementation: async (_url, options) => {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 20)
        options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason) }, { once: true })
      })
      return jpegResponse()
    },
    maxConcurrentDownloads: 1,
  })
  await service.initialize()
  const created = await service.createPack({
    sourceId: 'nasa-blue-marble',
    bounds: { west: -180, south: -85, east: 180, north: 85 },
    minZoom: 0,
    maxZoom: 3,
  })
  await new Promise((resolve) => setTimeout(resolve, 35))
  const paused = await service.pausePack(created.id)
  assert.equal(paused.status, 'paused')
  const resumed = await service.resumePack(created.id)
  assert.equal(resumed.status, 'queued')
  const ready = await waitForPack(service, created.id, 'ready')
  assert.equal(ready.completedTiles, ready.totalTiles)
})

test('rejects oversized packs and public-tile bulk terrain downloads', async () => {
  const root = await temporaryApplicationData()
  const service = new BackgroundMapService(mapFolders(root), { fetchImplementation: async () => jpegResponse() })
  await service.initialize()
  await assert.rejects(
    () => service.createPack({ sourceId: 'nasa-blue-marble', bounds: { west: -180, south: -85, east: 180, north: 85 }, minZoom: 0, maxZoom: 7 }),
    (error) => error.mapBackgroundFailure?.code === 'map-pack-too-large',
  )
  await assert.rejects(
    () => service.createPack({ sourceId: 'mapterhorn-terrain', bounds: { west: 0, south: 0, east: 1, north: 1 }, minZoom: 0, maxZoom: 2 }),
    (error) => error.mapBackgroundFailure?.code === 'map-pack-source-unsupported',
  )
})

async function waitForPack(service, packId, status) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const pack = service.listPacks().find((candidate) => candidate.id === packId)
    if (pack?.status === status) return pack
    if (pack?.status === 'error') assert.fail(pack.failure?.message ?? 'Pack failed')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail(`Pack ${packId} did not reach ${status}`)
}
