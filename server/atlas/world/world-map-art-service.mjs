import { DatabaseSync } from 'node:sqlite'

import { findResourceDefinition } from '../../resource-catalog.mjs'
import { isValidInternalYear, MINIMUM_INTERNAL_YEAR, maximumInternalYear } from './calendar.mjs'
import {
  WORLD_MAP_ART_APPLICATION_ID,
  WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_SCHEMA_VERSION,
  WORLD_MAP_ART_TILE_MAX_BYTES,
  WORLD_MAP_ART_TILE_MAX_ZOOM,
  WORLD_MAP_ART_TIMELESS_SNAPSHOT,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from './world-map-art-schema.mjs'

export const WORLD_MAP_ART_RESOURCE_ID = 'world-map-art'
export const WORLD_MAP_ART_SPRITE_PALETTES = Object.freeze(['parchment', 'light', 'dark'])

const RASTER_LAYER_SET = new Set(WORLD_MAP_ART_RASTER_LAYERS)
const SPRITE_PALETTE_SET = new Set(WORLD_MAP_ART_SPRITE_PALETTES)
const RASTER_TILE_SIZE_MINIMUM = 16
const RASTER_TILE_SIZE_MAXIMUM = 512
const UNAVAILABLE_PACK_LIMITS = Object.freeze({
  maximumZoom: 0,
  vectorMaximumZoom: 0,
  rasterMaximumZoom: 0,
  rasterTileSize: RASTER_TILE_SIZE_MINIMUM,
  maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
  maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
})

// Serves the immutable engraved substrate without adding a second runtime
// tile cache. SQLite owns the bounded point lookups; every returned payload is
// a prebuilt BLOB from the installed pack. Missing art never blocks the
// semantic world atlas: meta reports available=false and the map uses its
// existing physical ground.
export class WorldMapArtService {
  constructor(store, { resource = undefined } = {}) {
    this.store = store
    this.resourceOverride = resource
    this.open = null
    this.opening = null
    this.resourceRevision = 0
  }

  markResourcesDirty() {
    // ResourceStore invokes this after every active-version transition. Bump the
    // revision before closing so a concurrent open attempt cannot publish the
    // pack that was active before an install, update, or removal completed.
    this.resourceRevision += 1
    return this.closeOpenPack().catch(() => undefined)
  }

  markResourceDirty(resourceId) {
    if (!resourceId || resourceId === WORLD_MAP_ART_RESOURCE_ID) {
      return this.markResourcesDirty()
    }
    return Promise.resolve()
  }

  async meta(searchParams) {
    const year = parseMapArtYear(searchParams)
    try {
      const open = await this.ensureOpen()
      const snapshot = nearestSnapshot(open.database, year)
      const credits = open.database.prepare('SELECT * FROM sources ORDER BY label, id').all().map(sourceCredit)
      const registers = open.database.prepare(`
        SELECT id
        FROM registers
        ORDER BY minimum_zoom, id
      `).all().map((row) => row.id)
      const palettes = open.database.prepare('SELECT palette FROM sprite_atlases ORDER BY palette').all().map((row) => row.palette)
      return {
        available: true,
        snapshotYear: snapshot.year,
        sourceLabel: snapshot.source_label,
        relationship: snapshot.year === year ? 'exact' : 'nearest',
        credits,
        registers,
        vectorSourceLayers: [...WORLD_MAP_ART_VECTOR_LAYERS],
        rasterLayers: [...WORLD_MAP_ART_RASTER_LAYERS],
        spritePalettes: palettes,
        spriteEndpointAvailable: palettes.length > 0,
        limits: open.limits,
      }
    } catch (error) {
      if (!isUnavailable(error)) throw error
      return unavailableMeta()
    }
  }

  async vectorTile(zRaw, xRaw, yRaw, searchParams) {
    const { year, z, x, y } = parseMapArtTileRequest(zRaw, xRaw, yRaw, searchParams)
    const { database } = await this.ensureOpen()
    const snapshot = nearestSnapshot(database, year)
    const row = database.prepare(`
      SELECT pbf
      FROM vector_tiles
      WHERE snapshot_year = ? AND z = ? AND x = ? AND y = ?
    `).get(snapshot.year, z, x, y)
    // A legal empty MVT tile has zero bytes. Sparse packs may omit empty
    // coordinates, so absence is not confused with pack unavailability.
    return row ? Buffer.from(row.pbf) : Buffer.alloc(0)
  }

  async rasterTile(layer, zRaw, xRaw, yRaw, searchParams) {
    if (!RASTER_LAYER_SET.has(layer)) throw requestProblem(400, 'invalid-shape', `Unknown map art raster layer: ${layer}.`)
    const { year, z, x, y } = parseMapArtTileRequest(zRaw, xRaw, yRaw, searchParams)
    const { database } = await this.ensureOpen()
    const snapshotYear = layer === 'biome-wash'
      ? nearestSnapshot(database, year).year
      : WORLD_MAP_ART_TIMELESS_SNAPSHOT
    const row = database.prepare(`
      SELECT png
      FROM raster_tiles
      WHERE layer = ? AND snapshot_year = ? AND z = ? AND x = ? AND y = ?
    `).get(layer, snapshotYear, z, x, y)
    if (!row) throw requestProblem(404, 'tile-not-found', 'That map art raster tile is not present in the installed pack.')
    return Buffer.from(row.png)
  }

  async sprite(palette, format) {
    if (!SPRITE_PALETTE_SET.has(palette)) throw requestProblem(400, 'invalid-shape', `Unknown map art sprite palette: ${palette}.`)
    if (format !== 'json' && format !== 'png') throw requestProblem(400, 'invalid-shape', 'Map art sprites use JSON or PNG format.')
    const { database } = await this.ensureOpen()
    const row = database.prepare('SELECT json_text, png FROM sprite_atlases WHERE palette = ?').get(palette)
    if (!row) throw requestProblem(404, 'not-found', 'This map art pack uses application-bundled sprites and has no packed sprite atlas.')
    return format === 'json' ? Buffer.from(row.json_text, 'utf8') : Buffer.from(row.png)
  }

  async ensureOpen() {
    // An installed pack and its guarded file handle are immutable. The explicit
    // resource revision therefore makes this a safe in-memory hit: normal tile
    // bursts do not reread state and the active manifest for every coordinate.
    if (this.open?.resourceRevision === this.resourceRevision) return this.open

    const resource = this.resourceOverride ?? findResourceDefinition(WORLD_MAP_ART_RESOURCE_ID)
    if (!resource) throw resourceProblem('not-installed', 'The engraved map art pack is not installed.')
    const resourceRevision = this.resourceRevision
    if (this.opening) {
      if (this.opening.resourceRevision === resourceRevision) return this.opening.promise
      // A lifecycle signal arrived while the previous version was opening. Let
      // that guarded attempt dispose of itself, then resolve the current version.
      return this.opening.promise.catch(() => undefined).then(() => this.ensureOpen())
    }

    const attempt = { resourceRevision, promise: null }
    attempt.promise = this.resolveOpen(resource, resourceRevision).finally(() => {
      if (this.opening === attempt) this.opening = null
    })
    this.opening = attempt
    return attempt.promise
  }

  async resolveOpen(resource, resourceRevision) {
    await this.store.requireServableState(resource)
    const manifest = await this.store.readActiveManifest(resource.id)
    if (!manifest) throw resourceProblem('not-installed', 'The engraved map art pack is not installed.')
    const databaseAssetId = resource.validator?.databaseAssetId ?? 'map-art'
    const integrity = manifest.validation?.integrity?.find((row) => row.assetId === databaseAssetId)
    const manifestKey = `${manifest.sourceVersion}:${manifest.installedAt}:${integrity?.sha256 ?? ''}`
    if (resourceRevision !== this.resourceRevision) throw resourceProblem('unavailable', 'The engraved map art pack changed while it was opening.')
    if (this.open?.manifestKey === manifestKey && this.open.resourceRevision === resourceRevision) return this.open
    return this.openPack(resource, databaseAssetId, manifestKey, resourceRevision)
  }

  async openPack(resource, databaseAssetId, manifestKey, resourceRevision) {
    await this.closeOpenPack()
    if (resourceRevision !== this.resourceRevision) throw resourceProblem('unavailable', 'The engraved map art pack changed while it was opening.')
    const asset = await this.store.openVerifiedInstalledAsset(resource.id, databaseAssetId)
    if (!asset.path) {
      await asset.handle.close().catch(() => undefined)
      throw resourceProblem('incompatible', 'The installed map art database has no verified managed path.')
    }
    let database
    try {
      database = new DatabaseSync(asset.path, { readOnly: true })
      database.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;')
      const applicationId = database.prepare('PRAGMA application_id').get().application_id
      const schemaVersion = database.prepare('PRAGMA user_version').get().user_version
      if (applicationId !== WORLD_MAP_ART_APPLICATION_ID || schemaVersion !== WORLD_MAP_ART_SCHEMA_VERSION) {
        throw resourceProblem('incompatible', 'The installed map art database does not match the supported schema.')
      }
      const limits = readPackLimits(database)
      if (resourceRevision !== this.resourceRevision) {
        throw resourceProblem('unavailable', 'The engraved map art pack changed while it was opening.')
      }
      this.open = { database, guardHandle: asset.handle, manifestKey, resourceRevision, limits }
      return this.open
    } catch (error) {
      database?.close()
      await asset.handle.close().catch(() => undefined)
      if (error?.resourceFailure) throw error
      throw resourceProblem('incompatible', 'The installed map art database could not be opened.')
    }
  }

  async closeOpenPack() {
    const previous = this.open
    this.open = null
    if (!previous) return
    try { previous.database.close() } finally { await previous.guardHandle.close().catch(() => undefined) }
  }

  async close() {
    // Shutdown is also an invalidation boundary. An in-flight first open must
    // not publish a database handle after the service has been closed.
    this.resourceRevision += 1
    await this.closeOpenPack()
  }
}

export function parseMapArtYear(searchParams) {
  const raw = searchParams.get('year')
  if (raw === null || !/^-?\d+$/.test(raw)) throw requestProblem(400, 'invalid-shape', 'year must be an integer.')
  const year = Number(raw)
  if (!isValidInternalYear(year)) {
    throw requestProblem(400, 'invalid-shape', `year must be between ${MINIMUM_INTERNAL_YEAR} and ${maximumInternalYear()}.`)
  }
  return year
}

export function parseMapArtTileRequest(zRaw, xRaw, yRaw, searchParams) {
  const z = parseTileInteger(zRaw, 'z')
  const x = parseTileInteger(xRaw, 'x')
  const y = parseTileInteger(yRaw, 'y')
  if (z < 0 || z > WORLD_MAP_ART_TILE_MAX_ZOOM) {
    throw requestProblem(400, 'invalid-shape', `z must be between 0 and ${WORLD_MAP_ART_TILE_MAX_ZOOM}.`)
  }
  const tilesPerAxis = 2 ** z
  if (x >= tilesPerAxis || y >= tilesPerAxis) {
    throw requestProblem(400, 'invalid-shape', `x and y must be between 0 and ${tilesPerAxis - 1} at zoom ${z}.`)
  }
  return { year: parseMapArtYear(searchParams), z, x, y }
}

function nearestSnapshot(database, year) {
  const row = database.prepare(`
    SELECT year, source_label
    FROM snapshots
    ORDER BY ABS(year - ?) ASC, year ASC
    LIMIT 1
  `).get(year)
  if (!row) throw resourceProblem('incomplete', 'The installed map art pack has no land-use snapshots.')
  return row
}

// Normalize the project's own map-art credit so packs built under earlier names still display
// Minnex Study branding cleanly.
const PROJECT_MAP_ART_CREDIT = Object.freeze({
  label: 'Minnex Study engraved map art',
  attribution: 'Minnex Study project art',
  url: 'https://github.com/ZarK/minnex.study/tree/main/assets/map-art',
})

function sourceCredit(row) {
  const project = row.id === 'map-art-assets' ? PROJECT_MAP_ART_CREDIT : null
  return {
    id: row.id,
    label: project?.label ?? row.label,
    attribution: project?.attribution ?? row.attribution,
    license: row.license_id,
    licenseUrl: row.license_url,
    url: project?.url ?? row.source_url,
    version: row.version,
  }
}

function readPackLimits(database) {
  const metadata = new Map(database.prepare(`
    SELECT key, value
    FROM art_metadata
    WHERE key IN ('vector_maximum_zoom', 'raster_maximum_zoom', 'raster_tile_size')
  `).all().map((row) => [row.key, row.value]))
  const vectorMaximumZoom = requiredMetadataInteger(
    metadata,
    'vector_maximum_zoom',
    0,
    WORLD_MAP_ART_TILE_MAX_ZOOM,
  )
  const rasterMaximumZoom = requiredMetadataInteger(
    metadata,
    'raster_maximum_zoom',
    0,
    vectorMaximumZoom,
  )
  const rasterTileSize = requiredMetadataInteger(
    metadata,
    'raster_tile_size',
    RASTER_TILE_SIZE_MINIMUM,
    RASTER_TILE_SIZE_MAXIMUM,
  )
  return Object.freeze({
    maximumZoom: vectorMaximumZoom,
    vectorMaximumZoom,
    rasterMaximumZoom,
    rasterTileSize,
    maximumTileBytes: WORLD_MAP_ART_TILE_MAX_BYTES,
    maximumGroundGlyphs: WORLD_MAP_ART_GLYPH_MAX_PER_TILE,
  })
}

function requiredMetadataInteger(metadata, key, minimum, maximum) {
  const raw = metadata.get(key)
  if (raw === undefined) {
    throw resourceProblem('incomplete', `The installed map art database is missing required build metadata: ${key}.`)
  }
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d*)$/.test(raw)) {
    throw resourceProblem('incompatible', `The installed map art build metadata ${key} is not a canonical integer.`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw resourceProblem('incompatible', `The installed map art build metadata ${key} must be between ${minimum} and ${maximum}.`)
  }
  return value
}

function unavailableMeta() {
  return {
    available: false,
    snapshotYear: null,
    sourceLabel: '',
    relationship: null,
    credits: [],
    registers: [],
    vectorSourceLayers: [...WORLD_MAP_ART_VECTOR_LAYERS],
    rasterLayers: [...WORLD_MAP_ART_RASTER_LAYERS],
    spritePalettes: [],
    spriteEndpointAvailable: false,
    // The available flag is authoritative. These inert, valid numeric limits
    // keep the optional-capability response inside the same transport shape as
    // an installed pack, while no source or layer is ever mounted.
    limits: { ...UNAVAILABLE_PACK_LIMITS },
  }
}

function parseTileInteger(raw, name) {
  const text = String(raw ?? '')
  if (!/^\d+$/.test(text)) throw requestProblem(400, 'invalid-shape', `${name} must be a non-negative integer.`)
  const value = Number(text)
  if (!Number.isSafeInteger(value)) throw requestProblem(400, 'invalid-shape', `${name} must be a non-negative integer.`)
  return value
}

function isUnavailable(error) {
  return ['not-installed', 'incomplete', 'corrupt', 'incompatible', 'unavailable'].includes(error?.resourceFailure?.code)
}

function requestProblem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function resourceProblem(code, message) {
  const error = new Error(message)
  error.resourceFailure = { code, message }
  return error
}
