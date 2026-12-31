import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { findResourceDefinition } from '../server/resource-catalog.mjs'
import {
  SETTLEMENT_PACK_ASSET_IDS,
  ingestSettlements,
} from '../server/atlas/world/settlements.mjs'
import { WORLD_ATLAS_SCHEMA_VERSION, createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { WorldAtlasRuntime } from '../server/atlas/world/world-atlas-runtime.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { WORLD_ATLAS_TILE_MAX_BYTES } from '../server/atlas/world/world-atlas-tiles.mjs'

const SETTLEMENT_ASSET_IDS = [
  'chandler',
  'modelski-ancient',
  'modelski-modern',
  'natural-earth-populated-places',
  'reba-combine-script',
  'settlement-claims',
]
const WORLD = { west: -179.999, south: -85, east: 179.999, north: 85, crossesAntimeridian: false }
const AUTHENTIC_ROOT = process.env.MEMEX_SETTLEMENT_SOURCE_ROOT
  ? resolve(process.env.MEMEX_SETTLEMENT_SOURCE_ROOT)
  : null
const AUTHENTIC_ASSETS = AUTHENTIC_ROOT
  ? {
      chandler: join(AUTHENTIC_ROOT, 'chandlerV2.csv'),
      'modelski-ancient': join(AUTHENTIC_ROOT, 'modelskiAncientV2.csv'),
      'modelski-modern': join(AUTHENTIC_ROOT, 'modelskiModernV2.csv'),
      'natural-earth-populated-places': join(AUTHENTIC_ROOT, 'ne_10m_populated_places.zip'),
      'reba-combine-script': join(AUTHENTIC_ROOT, 'scientifcDataCombineDatasets.r'),
      'settlement-claims': resolve('reviewed-sources/settlements/settlement-claims-2026-08-24.json'),
    }
  : null
const AUTHENTIC_AVAILABLE = AUTHENTIC_ASSETS !== null
  && Object.values(AUTHENTIC_ASSETS).every((path) => existsSync(path))

async function temporaryDirectory(prefix) {
  return mkdtemp(join(tmpdir(), prefix))
}

function removeTemporaryDirectory(context, directory) {
  context.after(async () => {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function manifestFor(resource, root, revision) {
  return {
    directory: join(root, 'resources', resource.id, revision),
    sourceVersion: revision,
    installedAt: '2026-08-24T10:00:00.000Z',
    validation: {
      integrity: resource.assets.map((asset) => ({
        assetId: asset.id,
        bytes: asset.bytes,
        sha256: digest(`${revision}:${asset.id}`),
      })),
    },
  }
}

function localManifestStore(manifests, unavailable = new Map()) {
  return {
    async requireServableState(resource) {
      const failure = unavailable.get(resource.id)
      if (failure) throw failure
      if (!manifests.has(resource.id)) {
        const error = new Error(`${resource.id} is not installed`)
        error.resourceFailure = { code: 'not-installed' }
        throw error
      }
    },
    async readActiveManifest(resourceId) {
      return manifests.get(resourceId) ?? null
    },
  }
}

function resourceFailure(code) {
  const error = new Error(`Resource state: ${code}`)
  error.resourceFailure = { code }
  return error
}

function insertSettlementSources(database) {
  const insert = database.prepare(`
    INSERT INTO sources (
      id, label, version, source_url, license_id, license_url,
      attribution, retrieved_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of SETTLEMENT_SOURCES) {
    insert.run(
      source.id,
      source.label,
      source.version,
      source.sourceUrl,
      source.licenseId,
      source.licenseUrl,
      source.attribution,
      source.retrievedAt,
      JSON.stringify(source.metadata ?? {}),
    )
  }
}

function serviceFixture(root, { settlementFailure = null } = {}) {
  const core = findResourceDefinition('world-history-atlas')
  const settlements = findResourceDefinition('world-settlements')
  const manifests = new Map([
    [core.id, manifestFor(core, root, 'core-v1')],
    [settlements.id, manifestFor(settlements, root, 'settlements-v1')],
  ])
  const unavailable = new Map()
  if (settlementFailure) unavailable.set(settlements.id, settlementFailure)
  return {
    core,
    settlements,
    manifests,
    service: new WorldAtlasService(localManifestStore(manifests, unavailable), root),
  }
}

test('every settlement pack asset contributes to the derived-index fingerprint and build inputs', async (context) => {
  const root = await temporaryDirectory('memex-settlement-inputs-')
  const fixture = serviceFixture(root)
  context.after(() => fixture.service.close())
  removeTemporaryDirectory(context, root)

  assert.deepEqual([...SETTLEMENT_PACK_ASSET_IDS], SETTLEMENT_ASSET_IDS)
  const installed = await fixture.service.installedAssets()
  assert.deepEqual(
    SETTLEMENT_ASSET_IDS.filter((assetId) => Object.hasOwn(installed.paths, assetId)),
    SETTLEMENT_ASSET_IDS,
  )

  const fingerprint = fixture.service.indexStore.fingerprintForAssets(installed.hashes)
  for (const assetId of SETTLEMENT_ASSET_IDS) {
    const changedFingerprint = fixture.service.indexStore.fingerprintForAssets({
      ...installed.hashes,
      [assetId]: digest(`changed:${assetId}`),
    })
    assert.notEqual(changedFingerprint, fingerprint, `${assetId} must change the derived-index fingerprint`)
  }

  let buildInput = null
  fixture.service.indexStore.readyIndexPath = async () => null
  fixture.service.startBackgroundBuild = (paths, hashes) => {
    buildInput = { paths, hashes }
  }
  await assert.rejects(
    fixture.service.ensureReady(),
    (error) => error.requestProblem?.status === 503 && error.requestProblem?.code === 'atlas-preparing',
  )
  assert.ok(buildInput)
  for (const assetId of SETTLEMENT_ASSET_IDS) {
    assert.equal(buildInput.paths[assetId], installed.paths[assetId])
    assert.equal(buildInput.hashes[assetId], installed.hashes[assetId])
  }
})

test('an unavailable settlement pack leaves the core atlas buildable with the same fallback fingerprint', async (context) => {
  const root = await temporaryDirectory('memex-settlement-fallback-')
  const fallbackFingerprints = []

  for (const [state, failure, availability] of [
    ['not installed', resourceFailure('not-installed'), 'not-installed'],
    ['corrupt', resourceFailure('integrity-failed'), 'unavailable'],
  ]) {
    const fixture = serviceFixture(join(root, state.replace(' ', '-')), { settlementFailure: failure })
    context.after(() => fixture.service.close())
    const installed = await fixture.service.installedAssets()

    assert.equal(installed.settlementPackAvailability, availability)
    assert.match(installed.manifestKey, new RegExp(`\\|settlement-pack:${availability}(?:\\||$)`))
    assert.ok(fixture.core.assets.every((asset) => Object.hasOwn(installed.paths, asset.id)))
    assert.ok(SETTLEMENT_ASSET_IDS.every((assetId) => !Object.hasOwn(installed.paths, assetId)))
    fallbackFingerprints.push(fixture.service.indexStore.fingerprintForAssets(installed.hashes))

    let buildInput = null
    fixture.service.indexStore.readyIndexPath = async () => null
    fixture.service.startBackgroundBuild = (paths, hashes) => {
      buildInput = { paths, hashes }
    }
    await assert.rejects(
      fixture.service.ensureReady(),
      (error) => error.requestProblem?.code === 'atlas-preparing',
    )
    assert.ok(buildInput, `the core build must start when the settlement pack is ${state}`)
    assert.ok(SETTLEMENT_ASSET_IDS.every((assetId) => !Object.hasOwn(buildInput.paths, assetId)))
  }
  removeTemporaryDirectory(context, root)

  assert.equal(fallbackFingerprints[0], fallbackFingerprints[1])
})

test('a ready settlement index reopens after restart without a rebuild and returns the same production query', async (context) => {
  const root = await temporaryDirectory('memex-settlement-restart-')
  const firstFixture = serviceFixture(root)
  context.after(() => firstFixture.service.close())
  const installed = await firstFixture.service.installedAssets()
  const fingerprint = firstFixture.service.indexStore.fingerprintForAssets(installed.hashes)
  const databasePath = firstFixture.service.indexStore.indexPath(fingerprint)
  await mkdir(firstFixture.service.indexStore.indexDirectory(fingerprint), { recursive: true })

  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  createWorldAtlasIndexes(database)
  database.close()
  await firstFixture.service.indexStore.writeState({
    schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
    sourceFingerprint: fingerprint,
    status: 'ready',
    activeIndex: `${fingerprint.slice(0, 16)}/atlas.sqlite`,
    previousIndex: null,
    builtAt: '2026-08-24T10:15:00.000Z',
    counts: { settlements: 0 },
    progress: null,
    failure: null,
  })

  const firstMeta = await firstFixture.service.meta()
  await firstFixture.service.close()

  const restartedFixture = serviceFixture(root)
  context.after(() => restartedFixture.service.close())
  removeTemporaryDirectory(context, root)
  let rebuilds = 0
  restartedFixture.service.indexStore.runBuildWorker = async () => {
    rebuilds += 1
    throw new Error('A ready local index must not start a build worker')
  }
  const secondMeta = await restartedFixture.service.meta()
  assert.deepEqual(secondMeta, firstMeta)
  assert.ok(secondMeta.layers.some((layer) => layer.id === 'settlements'))

  const reuse = await restartedFixture.service.indexStore.ensureIndex({
    assetPaths: installed.paths,
    assetHashes: installed.hashes,
  })
  assert.deepEqual(reuse, { path: databasePath, fingerprint, rebuilt: false })
  assert.equal(rebuilds, 0)
})

test('the authentic world settlement tile is stable and stays well below its byte and density limits', {
  skip: AUTHENTIC_AVAILABLE ? false : 'Set MEMEX_SETTLEMENT_SOURCE_ROOT to the verified settlement source directory.',
}, async (context) => {
  const root = await temporaryDirectory('memex-settlement-tile-')
  const databasePath = join(root, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertSettlementSources(database)
  let summary
  try {
    database.exec('BEGIN IMMEDIATE')
    summary = await ingestSettlements(database, AUTHENTIC_ASSETS)
    database.exec('COMMIT')
    createWorldAtlasIndexes(database)
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // The failure can occur after the transaction commits.
    }
    database.close()
    throw error
  }
  database.close()
  assert.equal(summary.installed, true)

  const runtime = new WorldAtlasRuntime(databasePath)
  context.after(() => runtime.close())
  removeTemporaryDirectory(context, root)
  const sceneInput = { year: 2020, viewport: WORLD, zoom: 0, layers: ['settlements'] }
  const firstScene = await runtime.request('scene', sceneInput)
  const secondScene = await runtime.request('scene', sceneInput)
  assert.deepEqual(secondScene, firstScene)
  assert.ok(firstScene.layers.settlements.features.length > 10)
  assert.ok(firstScene.layers.settlements.features.length <= 60)

  const tileInput = { layer: 'settlements', year: 2020, grain: 'year', offsetMs: 0, z: 0, x: 0, y: 0 }
  const firstTile = Buffer.from(await runtime.request('tile', tileInput))
  const secondTile = Buffer.from(await runtime.request('tile', tileInput))
  assert.deepEqual(secondTile, firstTile)
  assert.ok(firstTile.byteLength > 0)
  assert.ok(
    firstTile.byteLength <= WORLD_ATLAS_TILE_MAX_BYTES / 4,
    `the world settlement tile is ${firstTile.byteLength} bytes`,
  )
})
