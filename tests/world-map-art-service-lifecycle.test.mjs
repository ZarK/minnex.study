import assert from 'node:assert/strict'
import { open, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import {
  WORLD_MAP_ART_APPLICATION_ID,
  WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
  WORLD_MAP_ART_SCHEMA_VERSION,
  WORLD_MAP_ART_TILE_MAX_BYTES,
} from '../server/atlas/world/world-map-art-schema.mjs'
import { WorldMapArtService } from '../server/atlas/world/world-map-art-service.mjs'

test('the open map-art pack is reused until a resource lifecycle signal changes its installed identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-world-map-art-service-'))
  const firstPath = join(directory, 'first.sqlite')
  const secondPath = join(directory, 'second.sqlite')
  buildServicePack(firstPath, 'first-pack')
  buildServicePack(secondPath, 'second-pack')

  const resource = mapArtResource()
  const store = new SwitchingMapArtStore({ first: firstPath, second: secondPath })
  const service = new WorldMapArtService(store, { resource })
  let restartedService
  try {
    assert.equal((await tile(service)).toString('utf8'), 'first-pack')
    assert.deepEqual(store.calls, { state: 1, manifest: 1, asset: 1 })

    for (let index = 0; index < 12; index += 1) {
      assert.equal((await tile(service)).toString('utf8'), 'first-pack')
    }
    assert.deepEqual(
      store.calls,
      { state: 1, manifest: 1, asset: 1 },
      'an immutable open pack must not reread resource state or its manifest per tile',
    )

    store.activate('second')
    await service.markResourcesDirty()
    assert.equal((await tile(service)).toString('utf8'), 'second-pack')
    assert.deepEqual(store.calls, { state: 2, manifest: 2, asset: 2 })

    store.remove()
    await service.markResourcesDirty()
    const unavailable = await service.meta(new URLSearchParams('year=1500'))
    assert.equal(unavailable.available, false)
    assert.equal(unavailable.snapshotYear, null)
    assert.deepEqual(unavailable.limits, {
      maximumZoom: 0,
      vectorMaximumZoom: 0,
      rasterMaximumZoom: 0,
      rasterTileSize: 16,
      maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
      maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
    })

    store.activate('first', 'first-reinstalled')
    await service.markResourcesDirty()
    assert.equal((await tile(service)).toString('utf8'), 'first-pack')

    restartedService = new WorldMapArtService(store, { resource })
    const callsBeforeRestart = { ...store.calls }
    assert.equal((await tile(restartedService)).toString('utf8'), 'first-pack')
    assert.deepEqual(store.calls, {
      state: callsBeforeRestart.state + 1,
      manifest: callsBeforeRestart.manifest + 1,
      asset: callsBeforeRestart.asset + 1,
    })
  } finally {
    await restartedService?.close()
    await service.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('a resource change during first open cannot publish the superseded pack', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-world-map-art-service-race-'))
  const firstPath = join(directory, 'first.sqlite')
  const secondPath = join(directory, 'second.sqlite')
  buildServicePack(firstPath, 'first-pack')
  buildServicePack(secondPath, 'second-pack')

  const resource = mapArtResource()
  const store = new DeferredOpeningMapArtStore({ first: firstPath, second: secondPath })
  const service = new WorldMapArtService(store, { resource })
  try {
    const superseded = tile(service)
    await store.waitUntilOpening()
    store.activate('second')
    await service.markResourcesDirty()
    const current = tile(service)
    store.releaseOpening()

    await assert.rejects(superseded, /changed while it was opening/)
    assert.equal((await current).toString('utf8'), 'second-pack')
    assert.equal(store.calls.asset, 2)
  } finally {
    store.releaseOpening()
    await service.close()
    await rm(directory, { recursive: true, force: true })
  }
})

function tile(service) {
  return service.vectorTile('0', '0', '0', new URLSearchParams('year=1500'))
}

function buildServicePack(databasePath, payload) {
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA application_id = ${WORLD_MAP_ART_APPLICATION_ID};
    PRAGMA user_version = ${WORLD_MAP_ART_SCHEMA_VERSION};
    CREATE TABLE art_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE snapshots (year INTEGER PRIMARY KEY, source_label TEXT NOT NULL);
    CREATE TABLE vector_tiles (
      snapshot_year INTEGER NOT NULL,
      z INTEGER NOT NULL,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      pbf BLOB NOT NULL,
      PRIMARY KEY (snapshot_year, z, x, y)
    );
  `)
  const insertMetadata = database.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  insertMetadata.run('vector_maximum_zoom', '8')
  insertMetadata.run('raster_maximum_zoom', '4')
  insertMetadata.run('raster_tile_size', '128')
  database.prepare('INSERT INTO snapshots (year, source_label) VALUES (?, ?)').run(1500, 'fixture')
  database.prepare(`
    INSERT INTO vector_tiles (snapshot_year, z, x, y, pbf)
    VALUES (1500, 0, 0, 0, ?)
  `).run(Buffer.from(payload, 'utf8'))
  database.close()
}

function mapArtResource() {
  return {
    id: 'world-map-art',
    title: 'Engraved world map art',
    validator: { databaseAssetId: 'map-art' },
    assets: [{ id: 'map-art', name: 'world-map-art.sqlite' }],
  }
}

class SwitchingMapArtStore {
  constructor(paths) {
    this.paths = paths
    this.active = 'first'
    this.sourceVersion = 'first'
    this.calls = { state: 0, manifest: 0, asset: 0 }
  }

  activate(active, sourceVersion = active) {
    this.active = active
    this.sourceVersion = sourceVersion
  }

  remove() {
    this.active = null
  }

  async requireServableState() {
    this.calls.state += 1
    if (!this.active) throw unavailableResource()
  }

  async readActiveManifest() {
    this.calls.manifest += 1
    if (!this.active) return null
    return {
      sourceVersion: this.sourceVersion,
      installedAt: `${this.sourceVersion}-installed`,
      validation: { integrity: [{ assetId: 'map-art', sha256: `${this.sourceVersion}-sha256` }] },
    }
  }

  async openVerifiedInstalledAsset() {
    this.calls.asset += 1
    if (!this.active) throw unavailableResource()
    const path = this.paths[this.active]
    return { handle: await open(path, 'r'), path }
  }
}

class DeferredOpeningMapArtStore extends SwitchingMapArtStore {
  constructor(paths) {
    super(paths)
    this.openingStarted = new Promise((resolve) => { this.signalOpeningStarted = resolve })
    this.openingReleased = new Promise((resolve) => { this.signalOpeningReleased = resolve })
  }

  waitUntilOpening() {
    return this.openingStarted
  }

  releaseOpening() {
    this.signalOpeningReleased?.()
    this.signalOpeningReleased = null
  }

  async openVerifiedInstalledAsset() {
    this.calls.asset += 1
    if (!this.active) throw unavailableResource()
    const path = this.paths[this.active]
    if (this.calls.asset === 1) {
      this.signalOpeningStarted()
      await this.openingReleased
    }
    return { handle: await open(path, 'r'), path }
  }
}

function unavailableResource() {
  const error = new Error('The engraved map art pack is not installed.')
  error.resourceFailure = { code: 'not-installed', message: error.message }
  return error
}
