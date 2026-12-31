import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { inflateSync } from 'node:zlib'

import { isValidInternalYear } from './calendar.mjs'
import {
  WORLD_MAP_ART_APPLICATION_ID,
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_DECOR_ZONES,
  WORLD_MAP_ART_FAMILIES,
  WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_REGISTERS,
  WORLD_MAP_ART_REQUIRED_METADATA,
  WORLD_MAP_ART_REQUIRED_PROBES,
  WORLD_MAP_ART_REQUIRED_SOURCE_IDS,
  WORLD_MAP_ART_SCHEMA_VERSION,
  WORLD_MAP_ART_SNAPSHOT_YEARS,
  WORLD_MAP_ART_TABLE_COLUMNS,
  WORLD_MAP_ART_TILE_MAX_BYTES,
  WORLD_MAP_ART_TILE_MAX_ZOOM,
  WORLD_MAP_ART_TIMELESS_SNAPSHOT,
  WORLD_MAP_ART_VEGETATION_SPRITES_MAX,
  WORLD_MAP_ART_VEGETATION_SPRITES_MIN,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from './world-map-art-schema.mjs'

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'binary')
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const HASH_PATTERN = /^[0-9a-f]{64}$/
const SPRITE_PALETTES = Object.freeze(['parchment', 'light', 'dark'])
const REQUIRED_GLYPH_PROPERTIES = Object.freeze(['revealRank', 'rotation', 'scale', 'sprite'])
const OPTIONAL_GLYPH_PROPERTIES = Object.freeze(['kind'])
const REQUIRED_DECOR_CANDIDATE_PROPERTIES = Object.freeze(['rank', 'zone'])
const REQUIRED_HYDE_CHANNELS = Object.freeze(['builtup', 'cropland', 'pasture', 'rangeland'])
const VECTOR_LAYER_SPRITE_KINDS = Object.freeze({
  ground_art: 'vegetation',
  relief_art: 'relief',
  shore_art: 'shore',
})

export class WorldMapArtPackError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'WorldMapArtPackError'
    this.code = code
    this.details = details
  }
}

export async function inspectWorldMapArtPack(resource, assetPaths) {
  const validator = resource.validator ?? {}
  const databaseAssetId = validator.databaseAssetId ?? 'map-art'
  const databasePath = assetPaths.get(databaseAssetId)
  if (!databasePath) fail('incomplete', 'The world map art database is missing.')
  await validateSqliteHeader(databasePath)

  let database
  try {
    database = new DatabaseSync(databasePath, { readOnly: true })
    database.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;')
    validateDatabaseIdentity(database)
    validateSchema(database)
    const metadata = validateMetadata(database)
    const sourceSummary = validateSources(database, validator)
    const snapshots = validateSnapshots(database, validator)
    const registers = validateRegisters(database)
    const crosswalk = validateBiomeCrosswalk(database, validator)
    const spriteSummary = validateSpriteManifest(database, registers, crosswalk)
    validateLayerRegistries(database)
    const vectorSummary = validateVectorTiles(database, snapshots, spriteSummary.spriteKinds)
    const rasterSummary = validateRasterTiles(database, snapshots)
    const atlasSummary = validateOptionalSpriteAtlases(database, spriteSummary.imageNames)
    const probes = validateCoverageProbes(database, snapshots, crosswalk.families, validator)
    validateDatabaseIntegrity(database)
    return {
      schemaVersion: WORLD_MAP_ART_SCHEMA_VERSION,
      buildFingerprint: metadata.build_fingerprint,
      sources: sourceSummary.sources,
      sourceAssets: sourceSummary.assets,
      snapshots: snapshots.size,
      registers: registers.size,
      biomeFamilies: crosswalk.families.size,
      spriteImages: spriteSummary.imageNames.size,
      spriteAtlases: atlasSummary,
      vectorTiles: vectorSummary.tiles,
      vectorBytes: vectorSummary.bytes,
      maximumGroundGlyphs: vectorSummary.maximumGroundGlyphs,
      rasterTiles: rasterSummary.tiles,
      rasterBytes: rasterSummary.bytes,
      coverageProbes: probes,
    }
  } catch (error) {
    if (error instanceof WorldMapArtPackError) throw error
    fail('incompatible', 'The world map art database could not be read.')
  } finally {
    database?.close()
  }
}

async function validateSqliteHeader(databasePath) {
  let handle
  try {
    handle = await open(databasePath, 'r')
    const header = Buffer.alloc(SQLITE_HEADER.length)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead !== header.length || !header.equals(SQLITE_HEADER)) {
      fail('incompatible', 'The world map art pack is not a SQLite database.')
    }
  } catch (error) {
    if (error instanceof WorldMapArtPackError) throw error
    fail('incomplete', 'The world map art database could not be opened.')
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

function validateDatabaseIdentity(database) {
  const applicationId = database.prepare('PRAGMA application_id').get().application_id
  const schemaVersion = database.prepare('PRAGMA user_version').get().user_version
  if (applicationId !== WORLD_MAP_ART_APPLICATION_ID) {
    fail('incompatible', 'The world map art database has the wrong application id.', { expected: WORLD_MAP_ART_APPLICATION_ID, observed: applicationId })
  }
  if (schemaVersion !== WORLD_MAP_ART_SCHEMA_VERSION) {
    fail('incompatible', 'The world map art database has an unsupported schema version.', { expected: WORLD_MAP_ART_SCHEMA_VERSION, observed: schemaVersion })
  }
  const journalMode = String(database.prepare('PRAGMA journal_mode').get().journal_mode ?? '').toLowerCase()
  if (journalMode !== 'delete') {
    fail('incompatible', 'The immutable world map art database must use DELETE journal mode.', { observed: journalMode })
  }
}

function validateSchema(database) {
  const observedTables = database.prepare(`
    SELECT name
    FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all().map((row) => row.name)
  const expectedTables = Object.keys(WORLD_MAP_ART_TABLE_COLUMNS).sort()
  if (!sameList(observedTables, expectedTables)) {
    fail('incompatible', 'The world map art database table set does not match the reviewed schema.', { expected: expectedTables, observed: observedTables })
  }
  for (const [table, expectedColumns] of Object.entries(WORLD_MAP_ART_TABLE_COLUMNS)) {
    const observedColumns = database.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name)
    if (!sameList(observedColumns, expectedColumns)) {
      fail('incompatible', `The world map art ${table} columns do not match the reviewed schema.`, { expected: expectedColumns, observed: observedColumns })
    }
  }
  const unsafeObjects = database.prepare(`
    SELECT type, name
    FROM sqlite_schema
    WHERE type IN ('trigger', 'view')
    ORDER BY type, name
  `).all()
  if (unsafeObjects.length > 0) {
    fail('incompatible', 'The world map art database contains unreviewed executable schema objects.', { objects: unsafeObjects })
  }
}

function validateMetadata(database) {
  const rows = database.prepare('SELECT key, value FROM art_metadata ORDER BY key').all()
  if (new Set(rows.map((row) => row.key)).size !== rows.length) fail('incompatible', 'The world map art metadata repeats a key.')
  const metadata = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  for (const key of WORLD_MAP_ART_REQUIRED_METADATA) {
    if (typeof metadata[key] !== 'string' || metadata[key].length === 0) {
      fail('incomplete', `The world map art metadata is missing ${key}.`)
    }
  }
  if (metadata.format !== 'memex-study-world-map-art') fail('incompatible', 'The world map art metadata has an unsupported format.')
  if (!HASH_PATTERN.test(metadata.art_manifest_sha256) || !HASH_PATTERN.test(metadata.build_fingerprint)) {
    fail('incompatible', 'The world map art metadata has an invalid build or art-manifest hash.')
  }
  return metadata
}

function validateSources(database, validator) {
  const rows = database.prepare('SELECT * FROM sources ORDER BY id').all()
  const ids = new Set(rows.map((row) => row.id))
  for (const required of WORLD_MAP_ART_REQUIRED_SOURCE_IDS) {
    if (!ids.has(required)) fail('incomplete', `The world map art pack is missing source metadata for ${required}.`)
  }
  if (Array.isArray(validator.expectedSourceIds)) {
    const expected = [...validator.expectedSourceIds].sort()
    const observed = [...ids].sort()
    if (!sameList(observed, expected)) fail('incompatible', 'The world map art source set does not match the reviewed manifest.', { expected, observed })
  }
  for (const row of rows) {
    if (![row.label, row.version, row.attribution, row.license_id].every(nonEmptyString)) {
      fail('incompatible', `The world map art source metadata for ${row.id} is incomplete.`)
    }
    requireHttpsUrl(row.source_url, `source URL for ${row.id}`)
    requireHttpsUrl(row.license_url, `license URL for ${row.id}`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.retrieved_at) || !Number.isFinite(Date.parse(`${row.retrieved_at}T00:00:00Z`))) {
      fail('incompatible', `The world map art source retrieval date for ${row.id} is invalid.`)
    }
    parseJsonObject(row.metadata_json, `source metadata for ${row.id}`)
  }

  const assets = database.prepare('SELECT * FROM source_assets ORDER BY source_id, asset_id').all()
  const assetsBySource = new Map()
  for (const row of assets) {
    if (!ids.has(row.source_id)) fail('incomplete', `The world map art source asset ${row.asset_id} has no source row.`)
    requireHttpsUrl(row.url, `source asset URL for ${row.source_id}:${row.asset_id}`)
    if (!Number.isSafeInteger(row.bytes) || row.bytes <= 0 || !HASH_PATTERN.test(row.sha256)) {
      fail('incompatible', `The world map art source asset pin for ${row.source_id}:${row.asset_id} is invalid.`)
    }
    const list = assetsBySource.get(row.source_id) ?? []
    list.push(row)
    assetsBySource.set(row.source_id, list)
  }
  for (const sourceId of ids) {
    if (!assetsBySource.has(sourceId)) fail('incomplete', `The world map art source ${sourceId} has no pinned input artifact.`)
  }
  if (Array.isArray(validator.sourceAssets)) validatePinnedSourceAssets(assets, validator.sourceAssets)
  return { sources: rows.length, assets: assets.length }
}

function validatePinnedSourceAssets(observedRows, expectedRows) {
  const compact = (row) => ({
    sourceId: row.source_id ?? row.sourceId,
    assetId: row.asset_id ?? row.assetId,
    url: row.url,
    bytes: row.bytes,
    sha256: row.sha256,
  })
  const observed = observedRows.map(compact)
  const expected = expectedRows.map(compact).sort(sourceAssetOrder)
  observed.sort(sourceAssetOrder)
  if (JSON.stringify(observed) !== JSON.stringify(expected)) {
    fail('incompatible', 'The world map art source artifact pins do not match the reviewed manifest.', { expected, observed })
  }
}

function validateSnapshots(database, validator) {
  const rows = database.prepare('SELECT year, source_label FROM snapshots ORDER BY year').all()
  if (rows.length === 0) fail('incomplete', 'The world map art pack has no land-use snapshots.')
  const years = new Set()
  for (const row of rows) {
    if (!isValidInternalYear(row.year) || !nonEmptyString(row.source_label)) {
      fail('incompatible', 'The world map art pack contains an invalid snapshot.', row)
    }
    years.add(row.year)
  }
  const expectedSnapshotYears = Array.isArray(validator.expectedSnapshotYears)
    ? validator.expectedSnapshotYears
    : WORLD_MAP_ART_SNAPSHOT_YEARS
  const expected = [...expectedSnapshotYears].sort((a, b) => a - b)
  const observed = [...years]
  if (!sameList(observed, expected)) fail('incompatible', 'The world map art snapshot years do not match the reviewed manifest.', { expected, observed })

  const inputRows = database.prepare('SELECT * FROM snapshot_inputs ORDER BY snapshot_year, source_id, channel').all()
  const inputs = new Map()
  for (const row of inputRows) {
    if (!years.has(row.snapshot_year)) fail('incomplete', 'A world map art snapshot input has no snapshot row.', row)
    const key = `${row.snapshot_year}:${row.source_id}`
    const channels = inputs.get(key) ?? new Set()
    channels.add(row.channel)
    inputs.set(key, channels)
  }
  for (const year of years) {
    const channels = inputs.get(`${year}:hyde-landuse`) ?? new Set()
    for (const channel of REQUIRED_HYDE_CHANNELS) {
      if (!channels.has(channel)) {
        fail('incomplete', `The world map art snapshot ${year} is missing its HYDE ${channel} input.`)
      }
    }
  }
  return years
}

function validateRegisters(database) {
  const rows = database.prepare('SELECT * FROM registers ORDER BY minimum_zoom, id').all()
  const byId = new Map(rows.map((row) => [row.id, row]))
  if (rows.length !== WORLD_MAP_ART_REGISTERS.length) fail('incomplete', 'The world map art register set is incomplete.')
  for (const expected of WORLD_MAP_ART_REGISTERS) {
    const row = byId.get(expected.id)
    if (!row || row.sprite_suffix !== expected.spriteSuffix
      || row.minimum_zoom !== expected.minimumZoom || row.maximum_zoom !== expected.maximumZoom) {
      fail('incompatible', `The world map art ${expected.id} register is invalid.`)
    }
  }
  const world = byId.get('world')
  const region = byId.get('region')
  const battle = byId.get('battle')
  if (world.minimum_zoom !== 0 || battle.maximum_zoom < 13
    || !(world.minimum_zoom < region.minimum_zoom && region.minimum_zoom < battle.minimum_zoom)
    || !(world.maximum_zoom > region.minimum_zoom && region.maximum_zoom > battle.minimum_zoom)) {
    fail('incompatible', 'The world map art register ranges do not provide overlapping cross-fades from world through battle zooms.')
  }
  return byId
}

function validateBiomeCrosswalk(database, validator) {
  const rows = database.prepare('SELECT biome_number, family_id, sprite_id FROM biome_family_crosswalk ORDER BY biome_number').all()
  if (rows.length !== WORLD_MAP_ART_FAMILIES.length || rows.some((row, index) => (
    row.biome_number !== index + 1 || row.family_id !== WORLD_MAP_ART_FAMILIES[index] || !nonEmptyString(row.sprite_id)
  ))) {
    fail('incomplete', 'The world map art biome-to-family crosswalk must map all fourteen production biomes exactly once.')
  }
  if (validator.biomeFamilies && typeof validator.biomeFamilies === 'object') {
    for (const row of rows) {
      const expected = validator.biomeFamilies[String(row.biome_number)] ?? validator.biomeFamilies[row.biome_number]
      if (expected !== row.family_id) fail('incompatible', `The world map art family for biome ${row.biome_number} does not match the reviewed crosswalk.`)
    }
  }
  return {
    families: new Set(rows.map((row) => row.family_id)),
    spriteByFamily: new Map(rows.map((row) => [row.family_id, row.sprite_id])),
  }
}

function validateSpriteManifest(database, registers, crosswalk) {
  const rows = database.prepare('SELECT * FROM sprite_manifest ORDER BY base_sprite, register_id').all()
  if (rows.length === 0) fail('incomplete', 'The world map art sprite manifest is empty.')
  const byBase = new Map()
  const imageNames = new Set()
  const vegetationSpritesByFamily = new Map()
  const kinds = new Set()
  for (const row of rows) {
    if (![row.base_sprite, row.image_name, row.kind].every(nonEmptyString) || !registers.has(row.register_id)) {
      fail('incompatible', 'The world map art sprite manifest contains an invalid sprite row.', row)
    }
    const expectedName = `${row.base_sprite}-${registers.get(row.register_id).sprite_suffix}`
    if (row.image_name !== expectedName) fail('incompatible', `The world map art sprite ${row.image_name} has an invalid register name.`, { expected: expectedName })
    if (imageNames.has(row.image_name)) fail('incompatible', `The world map art sprite manifest repeats ${row.image_name}.`)
    imageNames.add(row.image_name)
    if ((row.width === null) !== (row.height === null) || (row.sha256 === null) !== (row.width === null)) {
      fail('incompatible', `The world map art sprite metadata for ${row.image_name} must include dimensions and SHA-256 together.`)
    }
    if (row.sha256 !== null && (!HASH_PATTERN.test(row.sha256) || !Number.isSafeInteger(row.width) || !Number.isSafeInteger(row.height))) {
      fail('incompatible', `The world map art sprite metadata for ${row.image_name} is invalid.`)
    }
    if (row.kind === 'vegetation') {
      const spriteId = crosswalk.spriteByFamily.get(row.family_id)
      if (!spriteId) fail('incompatible', `The world map art vegetation sprite ${row.image_name} has an unknown family.`)
      const familySprites = vegetationSpritesByFamily.get(row.family_id) ?? new Set()
      familySprites.add(row.base_sprite)
      vegetationSpritesByFamily.set(row.family_id, familySprites)
    } else if (row.family_id !== null) {
      fail('incompatible', `The world map art ${row.kind} sprite ${row.image_name} must not claim a biome family.`)
    }
    kinds.add(row.kind)
    const base = byBase.get(row.base_sprite) ?? {
      familyId: row.family_id,
      kind: row.kind,
      registerIds: new Set(),
    }
    if (base.familyId !== row.family_id || base.kind !== row.kind) {
      fail('incompatible', `The world map art sprite ${row.base_sprite} changes family or kind between detail registers.`)
    }
    base.registerIds.add(row.register_id)
    byBase.set(row.base_sprite, base)
  }
  for (const [baseSprite, base] of byBase) {
    if (base.registerIds.size !== registers.size || [...registers.keys()].some((id) => !base.registerIds.has(id))) {
      fail('incomplete', `The world map art sprite ${baseSprite} does not have all three detail registers.`)
    }
  }
  for (const family of crosswalk.families) {
    const spriteId = crosswalk.spriteByFamily.get(family)
    const familySprites = vegetationSpritesByFamily.get(family) ?? new Set()
    if (familySprites.size < WORLD_MAP_ART_VEGETATION_SPRITES_MIN) {
      fail(
        'incomplete',
        `The world map art family ${family} must include between ${WORLD_MAP_ART_VEGETATION_SPRITES_MIN} and ${WORLD_MAP_ART_VEGETATION_SPRITES_MAX} distinct vegetation part sprites.`,
        { minimum: WORLD_MAP_ART_VEGETATION_SPRITES_MIN, maximum: WORLD_MAP_ART_VEGETATION_SPRITES_MAX, observed: familySprites.size },
      )
    }
    if (familySprites.size > WORLD_MAP_ART_VEGETATION_SPRITES_MAX) {
      fail(
        'incompatible',
        `The world map art family ${family} must include between ${WORLD_MAP_ART_VEGETATION_SPRITES_MIN} and ${WORLD_MAP_ART_VEGETATION_SPRITES_MAX} distinct vegetation part sprites.`,
        { minimum: WORLD_MAP_ART_VEGETATION_SPRITES_MIN, maximum: WORLD_MAP_ART_VEGETATION_SPRITES_MAX, observed: familySprites.size },
      )
    }
    if (!familySprites.has(spriteId)) {
      fail('incomplete', `The world map art family ${family} does not include its primary crosswalk sprite ${spriteId}.`)
    }
  }
  for (const kind of ['vegetation', 'relief', 'shore']) {
    if (!kinds.has(kind)) fail('incomplete', `The world map art sprite manifest has no ${kind} sprites.`)
  }
  return {
    imageNames,
    spriteKinds: new Map([...byBase].map(([baseSprite, base]) => [baseSprite, base.kind])),
  }
}

function validateLayerRegistries(database) {
  const vectorLayers = database.prepare('SELECT name FROM vector_layers ORDER BY rowid').all().map((row) => row.name)
  if (!sameList(vectorLayers, WORLD_MAP_ART_VECTOR_LAYERS)) {
    fail('incompatible', 'The world map art vector source layers do not match the runtime contract.', { expected: WORLD_MAP_ART_VECTOR_LAYERS, observed: vectorLayers })
  }
  const rasterRows = database.prepare('SELECT name, temporal FROM raster_layers ORDER BY rowid').all()
  const rasterLayers = rasterRows.map((row) => row.name)
  if (!sameList(rasterLayers, WORLD_MAP_ART_RASTER_LAYERS)) {
    fail('incompatible', 'The world map art raster layers do not match the runtime contract.', { expected: WORLD_MAP_ART_RASTER_LAYERS, observed: rasterLayers })
  }
  for (const row of rasterRows) {
    const expectedTemporal = row.name === 'biome-wash' ? 1 : 0
    if (row.temporal !== expectedTemporal) fail('incompatible', `The world map art ${row.name} temporal contract is invalid.`)
  }
}

function validateVectorTiles(database, snapshots, spriteKinds) {
  let tiles = 0
  let bytes = 0
  let maximumGroundGlyphs = 0
  let previousCoordinate = null
  let coordinateFeatures = new Map()
  const snapshotsWithTiles = new Set()
  for (const row of database.prepare('SELECT * FROM vector_tiles ORDER BY z, x, y, snapshot_year').iterate()) {
    validateTileCoordinate(row)
    if (!snapshots.has(row.snapshot_year)) fail('incomplete', 'A world map art vector tile has no snapshot.', tileIdentity(row))
    const payload = Buffer.from(row.pbf)
    if (payload.length !== row.byte_count || payload.length === 0 || payload.length > WORLD_MAP_ART_TILE_MAX_BYTES) {
      fail('incompatible', 'A world map art vector tile violates its byte contract.', { ...tileIdentity(row), recorded: row.byte_count, observed: payload.length })
    }
    if (sha256(payload) !== row.sha256) fail('corrupt', 'A world map art vector tile failed its internal SHA-256 check.', tileIdentity(row))
    const decoded = decodeMapArtTile(payload, spriteKinds)
    const groundGlyphs = decoded.layers.get('ground_art')?.length ?? 0
    if (groundGlyphs !== row.ground_glyph_count || groundGlyphs > WORLD_MAP_ART_GLYPH_MAX_PER_TILE) {
      fail('incompatible', 'A world map art vector tile violates its ground-glyph budget.', { ...tileIdentity(row), recorded: row.ground_glyph_count, observed: groundGlyphs })
    }
    const coordinate = `${row.z}/${row.x}/${row.y}`
    if (coordinate !== previousCoordinate) {
      previousCoordinate = coordinate
      coordinateFeatures = new Map()
    }
    validateStableFeaturePositions(coordinateFeatures, decoded.features, coordinate)
    for (const [key, feature] of decoded.features) {
      if (!coordinateFeatures.has(key)) coordinateFeatures.set(key, feature)
    }
    snapshotsWithTiles.add(row.snapshot_year)
    maximumGroundGlyphs = Math.max(maximumGroundGlyphs, groundGlyphs)
    bytes += payload.length
    tiles += 1
  }
  if (tiles === 0) fail('incomplete', 'The world map art pack has no vector tiles.')
  for (const year of snapshots) {
    if (!snapshotsWithTiles.has(year)) fail('incomplete', `The world map art snapshot ${year} has no vector tiles.`)
  }
  return { tiles, bytes, maximumGroundGlyphs }
}

function validateRasterTiles(database, snapshots) {
  let tiles = 0
  let bytes = 0
  const layerCoverage = new Map(WORLD_MAP_ART_RASTER_LAYERS.map((layer) => [layer, new Set()]))
  for (const row of database.prepare('SELECT * FROM raster_tiles ORDER BY layer, z, x, y, snapshot_year').iterate()) {
    validateTileCoordinate(row)
    const temporal = row.layer === 'biome-wash'
    if (temporal ? !snapshots.has(row.snapshot_year) : row.snapshot_year !== WORLD_MAP_ART_TIMELESS_SNAPSHOT) {
      fail('incompatible', `The world map art ${row.layer} tile has an invalid snapshot key.`, tileIdentity(row))
    }
    const payload = Buffer.from(row.png)
    if (payload.length !== row.byte_count || payload.length === 0 || payload.length > WORLD_MAP_ART_TILE_MAX_BYTES) {
      fail('incompatible', 'A world map art raster tile violates its byte contract.', { ...tileIdentity(row), layer: row.layer })
    }
    if (sha256(payload) !== row.sha256) fail('corrupt', 'A world map art raster tile failed its internal SHA-256 check.', { ...tileIdentity(row), layer: row.layer })
    const png = inspectPng(payload)
    if (png.width !== row.width || png.height !== row.height) fail('incompatible', 'A world map art raster tile has incorrect recorded dimensions.', { ...tileIdentity(row), layer: row.layer })
    if ((row.layer === 'biome-wash' || row.layer === 'coast-band') && !png.hasAlpha) {
      fail('incompatible', `The world map art ${row.layer} tile has no alpha channel.`)
    }
    layerCoverage.get(row.layer)?.add(row.snapshot_year)
    bytes += payload.length
    tiles += 1
  }
  for (const layer of WORLD_MAP_ART_RASTER_LAYERS) {
    const coverage = layerCoverage.get(layer)
    if (!coverage || coverage.size === 0) fail('incomplete', `The world map art pack has no ${layer} raster tiles.`)
    if (layer === 'biome-wash') {
      for (const year of snapshots) {
        if (!coverage.has(year)) fail('incomplete', `The world map art biome wash is missing snapshot ${year}.`)
      }
    } else if (!coverage.has(WORLD_MAP_ART_TIMELESS_SNAPSHOT)) {
      fail('incomplete', `The world map art ${layer} raster has no timeless tiles.`)
    }
  }
  return { tiles, bytes }
}

function validateOptionalSpriteAtlases(database, imageNames) {
  const rows = database.prepare('SELECT * FROM sprite_atlases ORDER BY palette').all()
  if (rows.length === 0) return 0
  const observedPalettes = rows.map((row) => row.palette).sort()
  const expectedPalettes = [...SPRITE_PALETTES].sort()
  if (!sameList(observedPalettes, expectedPalettes)) {
    fail('incomplete', 'Pack-carried sprite atlases must include parchment, light, and dark palettes together.')
  }
  for (const row of rows) {
    const payload = Buffer.from(row.png)
    if (payload.length !== row.byte_count || payload.length > WORLD_MAP_ART_TILE_MAX_BYTES || sha256(payload) !== row.sha256) {
      fail('corrupt', `The world map art ${row.palette} sprite atlas failed its byte or hash contract.`)
    }
    const png = inspectPng(payload)
    if (!png.hasAlpha || png.width !== row.width || png.height !== row.height) {
      fail('incompatible', `The world map art ${row.palette} sprite atlas has invalid dimensions or no alpha channel.`)
    }
    const entries = parseJsonObject(row.json_text, `${row.palette} sprite atlas`)
    const names = Object.keys(entries).sort()
    const expectedNames = [...imageNames].sort()
    if (!sameList(names, expectedNames)) fail('incomplete', `The world map art ${row.palette} sprite atlas does not match the sprite manifest.`)
    for (const [name, entry] of Object.entries(entries)) validateSpriteAtlasEntry(name, entry, png)
  }
  return rows.length
}

function validateCoverageProbes(database, snapshots, families, validator) {
  const rows = database.prepare('SELECT * FROM coverage_probes ORDER BY id').all()
  const ids = new Set(rows.map((row) => row.id))
  for (const required of WORLD_MAP_ART_REQUIRED_PROBES) {
    if (!ids.has(required)) fail('incomplete', `The world map art pack is missing the ${required} coverage probe.`)
  }
  for (const row of rows) {
    if (!Number.isFinite(row.longitude) || !Number.isFinite(row.latitude) || !snapshots.has(row.snapshot_year)) {
      fail('incompatible', `The world map art coverage probe ${row.id} is invalid.`)
    }
    if (row.id !== 'world' && WORLD_MAP_ART_REQUIRED_PROBES.includes(row.id) && row.expected_family === null) {
      fail('incomplete', `The world map art coverage probe ${row.id} does not resolve to a reviewed biome family.`)
    }
    if (row.expected_family !== null && !families.has(row.expected_family)) {
      fail('incompatible', `The world map art coverage probe ${row.id} names an unknown family.`)
    }
  }
  if (validator.coverageProbes && typeof validator.coverageProbes === 'object') {
    const byId = new Map(rows.map((row) => [row.id, row]))
    for (const [id, expected] of Object.entries(validator.coverageProbes)) {
      const row = byId.get(id)
      if (!row || row.longitude !== expected.longitude || row.latitude !== expected.latitude || row.expected_family !== expected.family) {
        fail('incompatible', `The world map art ${id} coverage probe does not match the reviewed manifest.`)
      }
    }
  }
  return rows.length
}

function validateDatabaseIntegrity(database) {
  const integrity = database.prepare('PRAGMA integrity_check').get().integrity_check
  if (integrity !== 'ok') fail('corrupt', 'The world map art SQLite integrity check failed.', { observed: integrity })
  const foreignKeyProblem = database.prepare('PRAGMA foreign_key_check').get()
  if (foreignKeyProblem) fail('incomplete', 'The world map art database has a broken source or manifest reference.', foreignKeyProblem)
}

function decodeMapArtTile(bytes, spriteKinds) {
  const layerMessages = protobufFields(bytes).filter((field) => field.number === 3 && field.wire === 2).map((field) => field.bytes)
  const layers = new Map()
  const features = new Map()
  const observedOrder = []
  for (const message of layerMessages) {
    const decoded = decodeMvtLayer(message, spriteKinds)
    if (layers.has(decoded.name)) fail('incompatible', `A world map art tile repeats the ${decoded.name} source layer.`)
    layers.set(decoded.name, decoded.features)
    observedOrder.push(decoded.name)
    for (const feature of decoded.features) features.set(`${decoded.name}:${feature.id}`, feature)
  }
  if (!sameList(observedOrder, WORLD_MAP_ART_VECTOR_LAYERS)) {
    fail('incompatible', 'A world map art tile does not contain its source layers in canonical order.', { expected: WORLD_MAP_ART_VECTOR_LAYERS, observed: observedOrder })
  }
  return { layers, features }
}

function decodeMvtLayer(bytes, spriteKinds) {
  const fields = protobufFields(bytes)
  const names = fields.filter((field) => field.number === 1 && field.wire === 2).map((field) => utf8(field.bytes))
  if (names.length !== 1 || !WORLD_MAP_ART_VECTOR_LAYERS.includes(names[0])) fail('incompatible', 'A world map art tile contains an unknown vector source layer.')
  const name = names[0]
  const keys = fields.filter((field) => field.number === 3 && field.wire === 2).map((field) => utf8(field.bytes))
  if (new Set(keys).size !== keys.length) fail('incompatible', `The world map art ${name} layer repeats a property key.`)
  const values = fields.filter((field) => field.number === 4 && field.wire === 2).map((field) => decodeMvtValue(field.bytes))
  const versions = fields.filter((field) => field.number === 15 && field.wire === 0).map((field) => numberValue(field.value))
  const extents = fields.filter((field) => field.number === 5 && field.wire === 0).map((field) => numberValue(field.value))
  if (versions.length !== 1 || versions[0] !== 2 || extents.length !== 1 || extents[0] !== 4096) {
    fail('incompatible', `The world map art ${name} layer has an unsupported MVT version or extent.`)
  }
  const features = []
  let previousId = -1
  for (const field of fields.filter((candidate) => candidate.number === 2 && candidate.wire === 2)) {
    const feature = decodeMvtFeature(field.bytes, keys, values, spriteKinds, name)
    if (feature.id <= previousId) fail('incompatible', `The world map art ${name} feature ids are not in stable ascending order.`)
    previousId = feature.id
    features.push(feature)
  }
  return { name, features }
}

function decodeMvtFeature(bytes, keys, values, spriteKinds, layerName) {
  const fields = protobufFields(bytes)
  const idFields = fields.filter((field) => field.number === 1 && field.wire === 0)
  const typeFields = fields.filter((field) => field.number === 3 && field.wire === 0)
  const geometryFields = fields.filter((field) => field.number === 4 && field.wire === 2)
  if (idFields.length !== 1 || typeFields.length !== 1 || geometryFields.length !== 1) fail('incompatible', 'A world map art vector feature is missing its stable id, type, or geometry.')
  const id = numberValue(idFields[0].value)
  if (!Number.isSafeInteger(id) || id < 0 || numberValue(typeFields[0].value) !== 1 || geometryFields[0].bytes.length === 0) {
    fail('incompatible', 'A world map art vector feature has an invalid stable id or is not a point symbol.')
  }
  const tagFields = fields.filter((field) => field.number === 2 && field.wire === 2)
  if (tagFields.length !== 1) fail('incompatible', 'A world map art vector feature has an invalid property table.')
  const tags = packedVarints(tagFields[0].bytes).map(numberValue)
  if (tags.length % 2 !== 0) fail('incompatible', 'A world map art vector feature has an incomplete property pair.')
  const properties = {}
  for (let index = 0; index < tags.length; index += 2) {
    const key = keys[tags[index]]
    const value = values[tags[index + 1]]
    if (key === undefined || value === undefined || Object.hasOwn(properties, key)) fail('incompatible', 'A world map art vector feature has an invalid property reference.')
    properties[key] = value
  }
  const names = Object.keys(properties).sort()
  if (layerName === WORLD_MAP_ART_DECOR_CANDIDATE_LAYER) {
    const allowed = new Set(REQUIRED_DECOR_CANDIDATE_PROPERTIES)
    if (REQUIRED_DECOR_CANDIDATE_PROPERTIES.some((key) => !Object.hasOwn(properties, key)) || names.some((key) => !allowed.has(key))) {
      fail('incompatible', 'A world map art decor candidate does not match the empty-zone property contract.', { observed: names })
    }
    if (!WORLD_MAP_ART_DECOR_ZONES.includes(properties.zone)
      || !Number.isSafeInteger(properties.rank) || properties.rank < 0 || properties.rank > 65_535) {
      fail('incompatible', 'A world map art decor candidate has invalid empty-zone property values.')
    }
  } else {
    const allowed = new Set([...REQUIRED_GLYPH_PROPERTIES, ...OPTIONAL_GLYPH_PROPERTIES])
    if (REQUIRED_GLYPH_PROPERTIES.some((key) => !Object.hasOwn(properties, key)) || names.some((key) => !allowed.has(key))) {
      fail('incompatible', 'A world map art vector feature does not match the passive glyph property contract.', { observed: names })
    }
    if (!nonEmptyString(properties.sprite) || !spriteKinds.has(properties.sprite)
      || !Number.isFinite(properties.rotation) || properties.rotation < -360 || properties.rotation > 360
      || !Number.isFinite(properties.scale) || properties.scale <= 0 || properties.scale > 16
      || !Number.isSafeInteger(properties.revealRank) || properties.revealRank < 0
      || (properties.kind !== undefined && (!nonEmptyString(properties.kind) || properties.kind.length > 64))) {
      fail('incompatible', 'A world map art vector feature has invalid glyph property values.')
    }
    if (spriteKinds.get(properties.sprite) !== VECTOR_LAYER_SPRITE_KINDS[layerName]) {
      fail('incompatible', `A world map art ${layerName} feature references a sprite from the wrong art family.`)
    }
  }
  return {
    id,
    geometry: Buffer.from(geometryFields[0].bytes),
    properties,
  }
}

function validateStableFeaturePositions(previous, current, coordinate) {
  if (!previous) return
  for (const [key, feature] of current) {
    const earlier = previous.get(key)
    if (!earlier) continue
    const stableProperties = new Set([...Object.keys(feature.properties), ...Object.keys(earlier.properties)])
    if (!feature.geometry.equals(earlier.geometry)
      || [...stableProperties].some((name) => feature.properties[name] !== earlier.properties[name])) {
      fail('incompatible', `The world map art feature ${key} moves or changes between snapshots in tile ${coordinate}.`)
    }
  }
}

function decodeMvtValue(bytes) {
  const fields = protobufFields(bytes)
  if (fields.length !== 1) fail('incompatible', 'A world map art vector property has an invalid MVT value.')
  const field = fields[0]
  if (field.number === 1 && field.wire === 2) return utf8(field.bytes)
  if (field.number === 2 && field.wire === 5) return field.bytes.readFloatLE(0)
  if (field.number === 3 && field.wire === 1) return field.bytes.readDoubleLE(0)
  if (field.number === 4 && field.wire === 0) return numberValue(field.value)
  if (field.number === 5 && field.wire === 0) return numberValue(field.value)
  if (field.number === 6 && field.wire === 0) return zigZag(numberValue(field.value))
  if (field.number === 7 && field.wire === 0) return field.value !== 0n
  fail('incompatible', 'A world map art vector property uses an unsupported MVT value type.')
}

function protobufFields(input) {
  const bytes = Buffer.from(input)
  const fields = []
  let offset = 0
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset)
    offset = tag.offset
    const number = Number(tag.value >> 3n)
    const wire = Number(tag.value & 7n)
    if (!Number.isSafeInteger(number) || number <= 0) fail('incompatible', 'A world map art vector tile has an invalid protobuf field number.')
    if (wire === 0) {
      const value = readVarint(bytes, offset)
      fields.push({ number, wire, value: value.value })
      offset = value.offset
    } else if (wire === 1) {
      if (offset + 8 > bytes.length) fail('incompatible', 'A world map art vector tile has a truncated fixed64 field.')
      fields.push({ number, wire, bytes: bytes.subarray(offset, offset + 8) })
      offset += 8
    } else if (wire === 2) {
      const length = readVarint(bytes, offset)
      offset = length.offset
      const byteLength = numberValue(length.value)
      if (byteLength < 0 || offset + byteLength > bytes.length) fail('incompatible', 'A world map art vector tile has a truncated length-delimited field.')
      fields.push({ number, wire, bytes: bytes.subarray(offset, offset + byteLength) })
      offset += byteLength
    } else if (wire === 5) {
      if (offset + 4 > bytes.length) fail('incompatible', 'A world map art vector tile has a truncated fixed32 field.')
      fields.push({ number, wire, bytes: bytes.subarray(offset, offset + 4) })
      offset += 4
    } else {
      fail('incompatible', 'A world map art vector tile uses an unsupported protobuf wire type.')
    }
  }
  return fields
}

function readVarint(bytes, start) {
  let value = 0n
  let shift = 0n
  for (let offset = start; offset < bytes.length && offset < start + 10; offset += 1) {
    const byte = bytes[offset]
    value |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value, offset: offset + 1 }
    shift += 7n
  }
  fail('incompatible', 'A world map art vector tile contains an invalid varint.')
}

function packedVarints(bytes) {
  const values = []
  let offset = 0
  while (offset < bytes.length) {
    const next = readVarint(bytes, offset)
    values.push(next.value)
    offset = next.offset
  }
  return values
}

function inspectPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) fail('incompatible', 'A world map art raster has an invalid PNG signature.')
  let offset = PNG_SIGNATURE.length
  let width = null
  let height = null
  let colorType = null
  let sawIdat = false
  let sawIend = false
  let hasTransparencyChunk = false
  const imageData = []
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) fail('incompatible', 'A world map art PNG has a truncated chunk.')
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const crcEnd = dataEnd + 4
    if (crcEnd > bytes.length) fail('incompatible', 'A world map art PNG has a truncated chunk body.')
    const expectedCrc = bytes.readUInt32BE(dataEnd)
    const observedCrc = crc32(bytes.subarray(offset + 4, dataEnd))
    if (expectedCrc !== observedCrc) fail('corrupt', `A world map art PNG ${type} chunk failed its CRC check.`)
    if (offset === PNG_SIGNATURE.length && (type !== 'IHDR' || length !== 13)) fail('incompatible', 'A world map art PNG does not start with a valid IHDR chunk.')
    if (type === 'IHDR') {
      if (width !== null) fail('incompatible', 'A world map art PNG repeats its IHDR chunk.')
      width = bytes.readUInt32BE(dataStart)
      height = bytes.readUInt32BE(dataStart + 4)
      const bitDepth = bytes[dataStart + 8]
      colorType = bytes[dataStart + 9]
      const compression = bytes[dataStart + 10]
      const filter = bytes[dataStart + 11]
      const interlace = bytes[dataStart + 12]
      if (width < 1 || width > 4096 || height < 1 || height > 4096 || ![0, 2, 3, 4, 6].includes(colorType)
        || ![1, 2, 4, 8, 16].includes(bitDepth) || compression !== 0 || filter !== 0 || ![0, 1].includes(interlace)) {
        fail('incompatible', 'A world map art PNG has invalid dimensions or color type.')
      }
    } else if (type === 'IDAT') {
      sawIdat = true
      imageData.push(bytes.subarray(dataStart, dataEnd))
    }
    else if (type === 'tRNS') hasTransparencyChunk = true
    else if (type === 'IEND') {
      if (length !== 0 || crcEnd !== bytes.length) fail('incompatible', 'A world map art PNG has an invalid IEND chunk.')
      sawIend = true
    }
    offset = crcEnd
  }
  if (!sawIdat || !sawIend || width === null) fail('incomplete', 'A world map art PNG is missing required chunks.')
  try {
    if (inflateSync(Buffer.concat(imageData)).length === 0) fail('incomplete', 'A world map art PNG has no decoded image rows.')
  } catch (error) {
    if (error instanceof WorldMapArtPackError) throw error
    fail('corrupt', 'A world map art PNG has corrupt compressed image data.')
  }
  return { width, height, hasAlpha: colorType === 4 || colorType === 6 || hasTransparencyChunk }
}

function validateSpriteAtlasEntry(name, entry, png) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('incompatible', `The world map art sprite atlas entry ${name} is invalid.`)
  const { x, y, width, height, pixelRatio, sdf } = entry
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width <= 0 || height <= 0
    || x + width > png.width || y + height > png.height || !Number.isFinite(pixelRatio) || pixelRatio <= 0 || typeof sdf !== 'boolean') {
    fail('incompatible', `The world map art sprite atlas entry ${name} is outside its PNG or has invalid metadata.`)
  }
}

function validateTileCoordinate(row) {
  if (!Number.isSafeInteger(row.z) || row.z < 0 || row.z > WORLD_MAP_ART_TILE_MAX_ZOOM
    || !Number.isSafeInteger(row.x) || !Number.isSafeInteger(row.y)
    || row.x < 0 || row.y < 0 || row.x >= 2 ** row.z || row.y >= 2 ** row.z) {
    fail('incompatible', 'A world map art tile has invalid XYZ coordinates.', tileIdentity(row))
  }
}

function parseJsonObject(text, label) {
  let value
  try { value = JSON.parse(text) } catch { fail('incompatible', `The ${label} is not valid JSON.`) }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('incompatible', `The ${label} is not a JSON object.`)
  return value
}

function requireHttpsUrl(value, label) {
  let url
  try { url = new URL(value) } catch { fail('incompatible', `The ${label} is invalid.`) }
  if (url.protocol !== 'https:' || url.username || url.password) fail('incompatible', `The ${label} must use a reviewed HTTPS location.`)
}

function sourceAssetOrder(first, second) {
  return compareCodeUnits(first.sourceId, second.sourceId) || compareCodeUnits(first.assetId, second.assetId)
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function tileIdentity(row) {
  return { snapshotYear: row.snapshot_year, z: row.z, x: row.x, y: row.y }
}

function numberValue(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail('incompatible', 'A world map art vector tile integer exceeds the supported range.')
  return Number(value)
}

function zigZag(value) {
  return (value >>> 1) ^ -(value & 1)
}

function utf8(bytes) {
  const value = Buffer.from(bytes).toString('utf8')
  if (Buffer.from(value, 'utf8').length !== bytes.length) fail('incompatible', 'A world map art vector tile contains invalid UTF-8.')
  return value
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function sameList(first, second) {
  return first.length === second.length && first.every((value, index) => value === second[index])
}

function fail(code, message, details = {}) {
  throw new WorldMapArtPackError(code, message, details)
}
