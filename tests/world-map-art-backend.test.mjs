import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { open, mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import { after, before, describe, test } from 'node:test'

import { encodeWorldAtlasTile } from '../server/atlas/world/world-atlas-tiles.mjs'
import { MAP_ART_FAMILIES, MAP_ART_REGISTERS, MAP_ART_SNAPSHOT_YEARS } from '../server/atlas/world/world-map-art-placement.mjs'
import {
  createWorldMapArtSchema,
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_REQUIRED_PROBES,
  WORLD_MAP_ART_REQUIRED_SOURCE_IDS,
  WORLD_MAP_ART_SCHEMA_VERSION,
  WORLD_MAP_ART_TILE_MAX_BYTES,
  WORLD_MAP_ART_TILE_MAX_ZOOM,
  WORLD_MAP_ART_TIMELESS_SNAPSHOT,
  WORLD_MAP_ART_VEGETATION_SPRITES_MAX,
  WORLD_MAP_ART_VEGETATION_SPRITES_MIN,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from '../server/atlas/world/world-map-art-schema.mjs'
import { WorldMapArtService } from '../server/atlas/world/world-map-art-service.mjs'
import { inspectWorldMapArtPack, WorldMapArtPackError } from '../server/atlas/world/world-map-art-validator.mjs'
import { validateResource } from '../server/validators.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

const MAP_ART_SPRITES = Object.freeze([
  'tropical-moist-forest',
  'tropical-dry-forest',
  'tropical-conifer',
  'temperate-broadleaf',
  'temperate-conifer',
  'boreal',
  'tropical-grassland',
  'temperate-steppe',
  'flooded-grassland-marsh',
  'montane-grassland',
  'tundra',
  'mediterranean-woodland',
  'desert',
  'mangrove',
])

const FIXTURE_PACK_LIMITS = Object.freeze({
  vectorMaximumZoom: 8,
  rasterMaximumZoom: 4,
  rasterTileSize: 128,
})

describe('immutable world map art pack', () => {
  let directory
  let databasePath
  let resource

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-world-map-art-'))
    databasePath = join(directory, 'world-map-art.sqlite')
    buildValidPack(databasePath)
    const status = await stat(databasePath)
    resource = mapArtResource(status.size, await fileSha256(databasePath))
  })

  after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  test('the resource validator checks the outer pin and every internal pack contract', async () => {
    const validation = await validateResource(resource, new Map([['map-art', databasePath]]))
    assert.equal(validation.integrity[0].bytes, (await stat(databasePath)).size)
    assert.equal(validation.scope.schemaVersion, WORLD_MAP_ART_SCHEMA_VERSION)
    assert.equal(validation.scope.sources, WORLD_MAP_ART_REQUIRED_SOURCE_IDS.length)
    assert.equal(validation.scope.snapshots, MAP_ART_SNAPSHOT_YEARS.length)
    assert.equal(validation.scope.biomeFamilies, 14)
    assert.equal(validation.scope.vectorTiles, MAP_ART_SNAPSHOT_YEARS.length)
    assert.equal(validation.scope.maximumGroundGlyphs, 1)
    assert.equal(validation.scope.spriteAtlases, 0)
    assert.equal(
      validation.scope.spriteImages,
      (MAP_ART_FAMILIES.length * WORLD_MAP_ART_VEGETATION_SPRITES_MIN + 2) * MAP_ART_REGISTERS.length,
    )
  })

  test('the validator rejects a snapshot missing any mandatory HYDE render channel', async (context) => {
    for (const channel of ['builtup', 'cropland', 'pasture', 'rangeland']) {
      await context.test(channel, async () => {
        const candidate = join(directory, `missing-${channel}.sqlite`)
        buildValidPack(candidate, { omitHydeChannel: channel })
        await assert.rejects(
          inspectWorldMapArtPack(resource, new Map([['map-art', candidate]])),
          (error) => error instanceof WorldMapArtPackError
            && error.code === 'incomplete'
            && error.message.includes(`HYDE ${channel} input`),
        )
      })
    }
  })

  test('the validator rejects target-like vector properties and an opaque coast mask', async () => {
    const badVector = join(directory, 'bad-vector.sqlite')
    buildValidPack(badVector, { extraVectorProperty: true })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', badVector]])),
      (error) => error instanceof WorldMapArtPackError && error.code === 'incompatible' && /passive glyph property/.test(error.message),
    )

    const badDecor = join(directory, 'bad-decor-candidate.sqlite')
    buildValidPack(badDecor, { invalidDecorZone: true })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', badDecor]])),
      (error) => error instanceof WorldMapArtPackError && error.code === 'incompatible' && /invalid empty-zone property values/.test(error.message),
    )

    const badCoast = join(directory, 'bad-coast.sqlite')
    buildValidPack(badCoast, { opaqueCoast: true })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', badCoast]])),
      (error) => error instanceof WorldMapArtPackError && error.code === 'incompatible' && /alpha channel/.test(error.message),
    )
  })

  test('the validator rejects underfilled and overfilled vegetation part kits', async () => {
    const underfilled = join(directory, 'underfilled-vegetation.sqlite')
    buildValidPack(underfilled, { vegetationPartsPerFamily: WORLD_MAP_ART_VEGETATION_SPRITES_MIN - 1 })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', underfilled]])),
      (error) => error instanceof WorldMapArtPackError
        && error.code === 'incomplete'
        && /between 8 and 14 distinct vegetation part sprites/.test(error.message)
        && error.details.observed === WORLD_MAP_ART_VEGETATION_SPRITES_MIN - 1,
    )

    const overfilled = join(directory, 'overfilled-vegetation.sqlite')
    buildValidPack(overfilled, { vegetationPartsPerFamily: WORLD_MAP_ART_VEGETATION_SPRITES_MAX + 1 })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', overfilled]])),
      (error) => error instanceof WorldMapArtPackError
        && error.code === 'incompatible'
        && /between 8 and 14 distinct vegetation part sprites/.test(error.message)
        && error.details.observed === WORLD_MAP_ART_VEGETATION_SPRITES_MAX + 1,
    )
  })

  test('the validator rejects a PBF glyph that is absent from the sprite manifest', async () => {
    const candidate = join(directory, 'unregistered-vector-sprite.sqlite')
    buildValidPack(candidate, { unregisteredVectorSprite: true })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', candidate]])),
      (error) => error instanceof WorldMapArtPackError
        && error.code === 'incompatible'
        && /invalid glyph property values/.test(error.message),
    )
  })

  test('the validator rejects a named worldwide probe that resolves to no biome family', async () => {
    const candidate = join(directory, 'missing-probe-family.sqlite')
    buildValidPack(candidate, { nullProbeFamily: 'southeast-asian-tropics' })
    await assert.rejects(
      inspectWorldMapArtPack(resource, new Map([['map-art', candidate]])),
      (error) => error instanceof WorldMapArtPackError
        && error.code === 'incomplete'
        && /southeast-asian-tropics.*does not resolve to a reviewed biome family/.test(error.message),
    )
  })

  test('the read-only service resolves the nearest snapshot and returns only prebuilt payloads', async () => {
    const store = new FakeMapArtStore(databasePath, resource)
    const service = new WorldMapArtService(store, { resource })
    try {
      const exact = await service.meta(new URLSearchParams(`year=${MAP_ART_SNAPSHOT_YEARS[3]}`))
      assert.equal(exact.available, true)
      assert.equal(exact.snapshotYear, MAP_ART_SNAPSHOT_YEARS[3])
      assert.equal(exact.relationship, 'exact')
      assert.deepEqual(exact.vectorSourceLayers, WORLD_MAP_ART_VECTOR_LAYERS)
      assert.deepEqual(exact.rasterLayers, WORLD_MAP_ART_RASTER_LAYERS)
      assert.deepEqual(exact.registers, ['world', 'region', 'battle'])
      assert.equal(exact.spriteEndpointAvailable, false)
      assert.equal(exact.credits.length, WORLD_MAP_ART_REQUIRED_SOURCE_IDS.length)
      assert.deepEqual(exact.limits, {
        maximumZoom: FIXTURE_PACK_LIMITS.vectorMaximumZoom,
        ...FIXTURE_PACK_LIMITS,
        maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
        maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
      })
      assert.notEqual(exact.limits.maximumZoom, WORLD_MAP_ART_TILE_MAX_ZOOM)

      const nearest = await service.meta(new URLSearchParams('year=1499'))
      assert.equal(nearest.snapshotYear, 1500)
      assert.equal(nearest.relationship, 'nearest')

      const vector = await service.vectorTile('0', '0', '0', new URLSearchParams('year=-1456'))
      assert.ok(vector.length > 0)
      const biomeWash = await service.rasterTile('biome-wash', '0', '0', '0', new URLSearchParams('year=-1456'))
      assert.ok(biomeWash.subarray(1, 4).equals(Buffer.from('PNG')))
      const empty = await service.vectorTile('1', '0', '0', new URLSearchParams('year=-1456'))
      assert.equal(empty.length, 0)

      await assert.rejects(
        service.sprite('parchment', 'png'),
        (error) => error.requestProblem?.status === 404 && error.requestProblem?.code === 'not-found',
      )
      await assert.rejects(
        service.vectorTile('0', '0', '0', new URLSearchParams('year=not-a-year')),
        (error) => error.requestProblem?.status === 400,
      )
    } finally {
      await service.close()
    }
  })

  test('meta fails closed when required build metadata is missing or invalid', async (context) => {
    const cases = [
      ['missing-vector-zoom', { omitPyramidMetadata: 'vector_maximum_zoom' }],
      ['missing-raster-zoom', { omitPyramidMetadata: 'raster_maximum_zoom' }],
      ['missing-raster-tile-size', { omitPyramidMetadata: 'raster_tile_size' }],
      ['fractional-vector-zoom', { pyramidMetadata: { ...FIXTURE_PACK_LIMITS, vectorMaximumZoom: '8.5' } }],
      ['vector-zoom-above-schema', { pyramidMetadata: { ...FIXTURE_PACK_LIMITS, vectorMaximumZoom: WORLD_MAP_ART_TILE_MAX_ZOOM + 1 } }],
      ['raster-zoom-above-vector', { pyramidMetadata: { ...FIXTURE_PACK_LIMITS, vectorMaximumZoom: 3, rasterMaximumZoom: 4 } }],
      ['raster-tile-too-small', { pyramidMetadata: { ...FIXTURE_PACK_LIMITS, rasterTileSize: 15 } }],
      ['raster-tile-too-large', { pyramidMetadata: { ...FIXTURE_PACK_LIMITS, rasterTileSize: 513 } }],
    ]
    for (const [name, options] of cases) {
      await context.test(name, async () => {
        const candidate = join(directory, `${name}.sqlite`)
        buildValidPack(candidate, options)
        const status = await stat(candidate)
        const candidateResource = mapArtResource(status.size, await fileSha256(candidate))
        const service = new WorldMapArtService(new FakeMapArtStore(candidate, candidateResource), { resource: candidateResource })
        try {
          const meta = await service.meta(new URLSearchParams('year=1500'))
          assert.equal(meta.available, false)
          assert.deepEqual(meta.limits, {
            maximumZoom: 0,
            vectorMaximumZoom: 0,
            rasterMaximumZoom: 0,
            rasterTileSize: 16,
            maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
            maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
          })
        } finally {
          await service.close()
        }
      })
    }
  })
})

describe('world map art HTTP routes without an installed pack', () => {
  let applicationData
  let child
  let baseUrl
  let cookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-world-map-art-api-'))
    const port = await availablePort()
    child = spawn(process.execPath, ['server/study-server.mjs'], {
      cwd: resolve('.'),
      env: studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData, PORT: String(port) }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const errors = []
    child.stderr.on('data', (chunk) => errors.push(chunk))
    await waitForServer(child, port, errors)
    baseUrl = `http://127.0.0.1:${port}`
    cookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))
  })

  after(async () => {
    if (child && child.exitCode === null) child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  test('meta is an honest optional capability and payload routes fail closed', async () => {
    const metaResponse = await fetch(`${baseUrl}/api/atlas/world/map-art/meta?year=-1456`, { headers: { cookie } })
    assert.equal(metaResponse.status, 200)
    const meta = await metaResponse.json()
    assert.equal(meta.available, false)
    assert.equal(meta.snapshotYear, null)
    assert.equal(meta.sourceLabel, '')
    assert.deepEqual(meta.vectorSourceLayers, WORLD_MAP_ART_VECTOR_LAYERS)
    assert.deepEqual(meta.limits, {
      maximumZoom: 0,
      vectorMaximumZoom: 0,
      rasterMaximumZoom: 0,
      rasterTileSize: 16,
      maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
      maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
    })

    const tileResponse = await fetch(`${baseUrl}/api/atlas/world/map-art/tiles/0/0/0.pbf?year=-1456`, { headers: { cookie } })
    assert.equal(tileResponse.status, 404)
    assert.equal((await tileResponse.json()).error.code, 'not-installed')

    const malformed = await fetch(`${baseUrl}/api/atlas/world/map-art/rasters/not-a-layer/0/0/0.png?year=-1456`, { headers: { cookie } })
    assert.equal(malformed.status, 400)
    assert.equal((await malformed.json()).error.code, 'invalid-shape')
  })
})

class FakeMapArtStore {
  constructor(databasePath, resource) {
    this.databasePath = databasePath
    this.resource = resource
  }

  async requireServableState() {}

  async readActiveManifest() {
    return {
      sourceVersion: 'fixture-1',
      installedAt: '2026-08-24T00:00:00Z',
      validation: { integrity: [{ assetId: 'map-art', sha256: this.resource.assets[0].sha256 }] },
    }
  }

  async openVerifiedInstalledAsset() {
    const handle = await open(this.databasePath, 'r')
    return { handle, path: this.databasePath, size: (await handle.stat()).size, sourceVersion: 'fixture-1' }
  }
}

function buildValidPack(databasePath, {
  extraVectorProperty = false,
  invalidDecorZone = false,
  omitHydeChannel = null,
  omitPyramidMetadata = null,
  nullProbeFamily = null,
  opaqueCoast = false,
  pyramidMetadata = FIXTURE_PACK_LIMITS,
  unregisteredVectorSprite = false,
  vegetationPartsPerFamily = WORLD_MAP_ART_VEGETATION_SPRITES_MIN,
} = {}) {
  const database = new DatabaseSync(databasePath)
  createWorldMapArtSchema(database)
  database.exec('BEGIN IMMEDIATE')
  const insertMetadata = database.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  insertMetadata.run('format', 'memex-study-world-map-art')
  insertMetadata.run('placement_model', 'global-metric-grid-v2')
  insertMetadata.run('art_manifest_sha256', 'a'.repeat(64))
  insertMetadata.run('build_fingerprint', 'b'.repeat(64))
  for (const [key, value] of [
    ['vector_maximum_zoom', pyramidMetadata.vectorMaximumZoom],
    ['raster_maximum_zoom', pyramidMetadata.rasterMaximumZoom],
    ['raster_tile_size', pyramidMetadata.rasterTileSize],
  ]) {
    if (key !== omitPyramidMetadata) insertMetadata.run(key, String(value))
  }

  const sourceRows = authenticSourceRows()
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertAsset = database.prepare('INSERT INTO source_assets (source_id, asset_id, url, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
  for (const source of sourceRows) {
    insertSource.run(source.id, source.label, source.version, source.url, source.license, source.licenseUrl, source.attribution, '2026-08-24', '{}')
    if (source.id === 'hyde-landuse') continue
    insertAsset.run(source.id, `${source.id}-input`, `${source.url}#fixture-input`, 1, hashText(`${source.id}-input`))
  }

  const insertSnapshot = database.prepare('INSERT INTO snapshots (year, source_label) VALUES (?, ?)')
  const insertInput = database.prepare('INSERT INTO snapshot_inputs (snapshot_year, source_id, channel, asset_id) VALUES (?, ?, ?, ?)')
  for (const year of MAP_ART_SNAPSHOT_YEARS) {
    insertSnapshot.run(year, `HYDE ${year}`)
    for (const channel of ['builtup', 'cropland', 'pasture', 'rangeland']) {
      const assetId = `hyde-${year}-${channel}`
      insertAsset.run('hyde-landuse', assetId, `https://geo.public.data.uu.nl/vault-hyde/${encodeURIComponent(assetId)}.zip`, 1, hashText(assetId))
      if (channel !== omitHydeChannel || year !== MAP_ART_SNAPSHOT_YEARS[0]) {
        insertInput.run(year, 'hyde-landuse', channel, assetId)
      }
    }
  }

  const insertRegister = database.prepare('INSERT INTO registers (id, sprite_suffix, minimum_zoom, maximum_zoom) VALUES (?, ?, ?, ?)')
  for (const register of MAP_ART_REGISTERS) insertRegister.run(register.id, register.id, register.minZoom, register.maxZoom)
  for (const layer of WORLD_MAP_ART_VECTOR_LAYERS) database.prepare('INSERT INTO vector_layers (name) VALUES (?)').run(layer)
  for (const layer of WORLD_MAP_ART_RASTER_LAYERS) database.prepare('INSERT INTO raster_layers (name, temporal) VALUES (?, ?)').run(layer, layer === 'biome-wash' ? 1 : 0)

  const insertFamily = database.prepare('INSERT INTO biome_family_crosswalk (biome_number, family_id, sprite_id) VALUES (?, ?, ?)')
  MAP_ART_FAMILIES.forEach((family, index) => insertFamily.run(index + 1, family, MAP_ART_SPRITES[index]))
  const insertSprite = database.prepare(`
    INSERT INTO sprite_manifest (base_sprite, register_id, image_name, family_id, kind, width, height, sha256)
    VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)
  `)
  for (const [index, family] of MAP_ART_FAMILIES.entries()) {
    const sprite = MAP_ART_SPRITES[index]
    for (const base of vegetationPartSprites(sprite, vegetationPartsPerFamily)) {
      for (const register of MAP_ART_REGISTERS) insertSprite.run(base, register.id, `${base}-${register.id}`, family, 'vegetation')
    }
  }
  for (const [base, kind] of [['relief-hachure-major', 'relief'], ['shore-delta', 'shore']]) {
    for (const register of MAP_ART_REGISTERS) insertSprite.run(base, register.id, `${base}-${register.id}`, null, kind)
  }

  const insertVector = database.prepare(`
    INSERT INTO vector_tiles (snapshot_year, z, x, y, pbf, byte_count, ground_glyph_count, sha256)
    VALUES (?, 0, 0, 0, ?, ?, 1, ?)
  `)
  for (const year of MAP_ART_SNAPSHOT_YEARS) {
    const pbf = sampleVectorTile(extraVectorProperty, unregisteredVectorSprite, invalidDecorZone)
    insertVector.run(year, pbf, pbf.length, hashBytes(pbf))
  }

  const alphaPng = smallPng({ alpha: true })
  const opaquePng = smallPng({ alpha: false })
  const insertRaster = database.prepare(`
    INSERT INTO raster_tiles (layer, snapshot_year, z, x, y, png, byte_count, width, height, sha256)
    VALUES (?, ?, 0, 0, 0, ?, ?, 1, 1, ?)
  `)
  for (const year of MAP_ART_SNAPSHOT_YEARS) insertRaster.run('biome-wash', year, alphaPng, alphaPng.length, hashBytes(alphaPng))
  for (const layer of ['water-depth', 'coast-band', 'dem']) {
    const png = layer === 'coast-band' && opaqueCoast ? opaquePng : alphaPng
    insertRaster.run(layer, WORLD_MAP_ART_TIMELESS_SNAPSHOT, png, png.length, hashBytes(png))
  }

  const insertProbe = database.prepare(`
    INSERT INTO coverage_probes (id, longitude, latitude, snapshot_year, expected_family, notes)
    VALUES (?, ?, ?, ?, ?, '')
  `)
  WORLD_MAP_ART_REQUIRED_PROBES.forEach((id, index) => {
    const longitude = -170 + index * 25
    const latitude = -60 + index * 10
    const family = id === 'world' || id === nullProbeFamily ? null : MAP_ART_FAMILIES[index % MAP_ART_FAMILIES.length]
    insertProbe.run(id, longitude, latitude, MAP_ART_SNAPSHOT_YEARS[3], family)
  })
  database.exec('COMMIT')
  database.close()
}

function sampleVectorTile(extraVectorProperty, unregisteredVectorSprite, invalidDecorZone) {
  const properties = (sprite, kind) => ({
    sprite,
    rotation: 0,
    scale: 1,
    revealRank: 1,
    kind,
    ...(extraVectorProperty ? { targetId: 'must-never-exist' } : {}),
  })
  return Buffer.from(encodeWorldAtlasTile([
    { name: 'ground_art', features: [{ id: 1, geometry: { type: 'Point', coordinates: [0, 0] }, properties: properties(unregisteredVectorSprite ? 'unregistered-part' : MAP_ART_SPRITES[0], 'vegetation') }] },
    { name: 'relief_art', features: [{ id: 2, geometry: { type: 'Point', coordinates: [20, 10] }, properties: properties('relief-hachure-major', 'relief') }] },
    { name: 'shore_art', features: [{ id: 3, geometry: { type: 'Point', coordinates: [-20, -10] }, properties: properties('shore-delta', 'shore') }] },
    { name: WORLD_MAP_ART_DECOR_CANDIDATE_LAYER, features: [{
      id: 4,
      geometry: { type: 'Point', coordinates: [-70, 10] },
      properties: { zone: invalidDecorZone ? 'coastal-water' : 'open-water', rank: 4 },
    }] },
  ], { z: 0, x: 0, y: 0 }))
}

function vegetationPartSprites(primary, count) {
  return Array.from({ length: count }, (_, index) => {
    if (index === 0) return primary
    if (index === 1) return `${primary}-alt`
    return `${primary}-part-${String(index + 1).padStart(2, '0')}`
  })
}

function authenticSourceRows() {
  return [
    {
      id: 'resolve-ecoregions', label: 'RESOLVE Ecoregions 2017', version: '2017-gcs-2019-05-07',
      url: 'https://ecoregions.appspot.com/', license: 'CC-BY-4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'RESOLVE Ecoregions 2017, Dinerstein et al.',
    },
    {
      id: 'hyde-landuse', label: 'HYDE 3.3', version: 'yoda-2023-11-30-c7-base-mrt2023',
      url: 'https://doi.org/10.24416/UU01-AEZZIT', license: 'CC-BY-NC-SA-4.0', licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
      attribution: 'History Database of the Global Environment (HYDE) 3.3, Utrecht University',
    },
    {
      id: 'etopo-2022', label: 'ETOPO 2022 global relief', version: 'v1-30-arc-second-surface',
      url: 'https://www.ncei.noaa.gov/products/etopo-global-relief-model', license: 'Public-Domain', licenseUrl: 'https://www.noaa.gov/disclaimer',
      attribution: 'NOAA National Centers for Environmental Information',
    },
    {
      id: 'natural-earth-land', label: 'Natural Earth 1:50m land', version: '5.1.2',
      url: 'https://www.naturalearthdata.com/downloads/50m-physical-vectors/', license: 'Public-Domain', licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      attribution: 'Made with Natural Earth',
    },
    {
      id: 'natural-earth-lakes', label: 'Natural Earth 1:50m lakes', version: '5.1.2',
      url: 'https://www.naturalearthdata.com/downloads/50m-physical-vectors/', license: 'Public-Domain', licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      attribution: 'Made with Natural Earth',
    },
    {
      id: 'natural-earth-bathymetry', label: 'Natural Earth bathymetry', version: '4.1.0',
      url: 'https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-bathymetry/', license: 'Public-Domain', licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      attribution: 'Natural Earth',
    },
    {
      id: 'natural-earth-rivers', label: 'Natural Earth 1:50m rivers and lake centerlines', version: '5.1.2',
      url: 'https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-physical-labels/', license: 'Public-Domain', licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      attribution: 'Made with Natural Earth',
    },
    {
      id: 'map-art-assets', label: 'Memex.Study engraved map art', version: 'manifest-v2',
      url: 'https://github.com/ZarK/memex.study/tree/main/design/art', license: 'GPL-3.0-only', licenseUrl: 'https://www.gnu.org/licenses/gpl-3.0.html',
      attribution: 'Memex.Study project art',
    },
  ]
}

function mapArtResource(bytes, sha256) {
  return {
    id: 'world-map-art',
    kind: 'map',
    validator: {
      kind: 'world-map-art',
      databaseAssetId: 'map-art',
      expectedSourceIds: [...WORLD_MAP_ART_REQUIRED_SOURCE_IDS],
      expectedSnapshotYears: [...MAP_ART_SNAPSHOT_YEARS],
    },
    assets: [{ id: 'map-art', name: 'world-map-art.sqlite', kind: 'download', bytes, sha256 }],
  }
}

function smallPng({ alpha }) {
  const colorType = alpha ? 6 : 2
  const channels = alpha ? 4 : 3
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = colorType
  const pixel = Buffer.from([0, ...new Array(channels).fill(128)])
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixel)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii')
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  name.copy(chunk, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length)
  return chunk
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function hashText(value) {
  return hashBytes(Buffer.from(value))
}

function hashBytes(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function fileSha256(path) {
  const handle = await open(path, 'r')
  try {
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}
