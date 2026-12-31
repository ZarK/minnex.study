// Multi-surface `minnex.study-world/1` runtime service for Minnex Study.
// Discovers installed worlds (Earth + local/publisher packs), queries surface GeoJSON/gzipped
// layers with temporal (`startTick`..`endTick`) and deck (`levelId`) filtering, assigns
// deterministic zoom-stable polity color indices, enriches cross-surface portals, and serves
// optional PMTiles raster/vector/DEM layers via PMTilesReader.

import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { isSafePackRelativePath } from '../contracts/validate-study-artifact.mjs'
import { listInstalledWorldRecords } from '../surfaces/worlds-catalog.mjs'
import { PMTILES_CONTENT_ENCODINGS, PMTILES_CONTENT_TYPES, PMTilesReader } from './pmtiles-reader.mjs'
import { TERRITORY_PALETTE } from './world/territory-color-plan.mjs'

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const MAX_GEOJSON_COMPRESSED_BYTES = 16 * 1024 * 1024
const MAX_GEOJSON_UNCOMPRESSED_BYTES = 48 * 1024 * 1024
const MAX_PMTILES_READERS = 16
const MAX_GEOJSON_CACHE_ENTRIES = 64
const TERRITORY_PALETTE_SIZE = TERRITORY_PALETTE.length

export class CustomWorldError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'CustomWorldError'
    this.status = status
    this.code = code
  }
}

function emptyCollection() {
  return { type: 'FeatureCollection', features: [] }
}

/** Deterministic FNV-1a color index (0..TERRITORY_PALETTE.length - 1) matching TERRITORY_PALETTE. */
export function stablePolityColorIndex(nameOrId, modulus = TERRITORY_PALETTE_SIZE) {
  const input = String(nameOrId ?? '')
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % modulus
}

/** Formats an internal integer tick against a world's declarative calendar eras. */
export function formatWorldTick(tick, calendar) {
  if (!Number.isSafeInteger(tick)) return ''
  const eras = Array.isArray(calendar?.eras) ? calendar.eras : []
  const matched = eras.find((era) => (
    (era.startTick === null || era.startTick === undefined || tick >= era.startTick)
    && (era.endTick === null || era.endTick === undefined || tick <= era.endTick)
  ))
  if (!matched) {
    return tick <= 0 ? `${1 - tick} BCE` : `${tick} CE`
  }
  const origin = matched.displayOrigin === 0 ? 0 : 1
  let displayNumber
  if (matched.direction === 'down') {
    const anchor = typeof matched.endTick === 'number' ? matched.endTick : 0
    displayNumber = (anchor - tick) + origin
  } else {
    const anchor = typeof matched.startTick === 'number' ? matched.startTick : 1
    displayNumber = (tick - anchor) + origin
  }
  const formattedNumber = displayNumber >= 10_000
    ? displayNumber.toLocaleString('en-US')
    : String(displayNumber)
  return `${formattedNumber} ${matched.shortLabel}`
}

function numericOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function geometryBbox(geometry) {
  if (!geometry || !geometry.coordinates) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const walk = (node) => {
    if (!Array.isArray(node)) return
    if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
      if (Number.isFinite(node[0]) && Number.isFinite(node[1])) {
        if (node[0] < minX) minX = node[0]
        if (node[0] > maxX) maxX = node[0]
        if (node[1] < minY) minY = node[1]
        if (node[1] > maxY) maxY = node[1]
      }
      return
    }
    for (const child of node) walk(child)
  }
  walk(geometry.coordinates)
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null
}

function featureActiveAtTick(properties, tick, temporalLayer) {
  const start = numericOrNull(properties.startTick ?? properties.startYear ?? properties.validFrom)
  const end = numericOrNull(properties.endTick ?? properties.endYear ?? properties.validTo)
  if (!temporalLayer && start === null && end === null) return true
  if (start !== null && tick < start) return false
  if (end !== null && tick > end) return false
  return true
}

function featureActiveOnLevel(properties, activeLevelId) {
  if (!activeLevelId) return true
  const rawLevel = properties.levelId ?? properties.level
  if (typeof rawLevel !== 'string' || rawLevel.trim() === '') return true
  return rawLevel.trim() === activeLevelId
}

function normalizeCollectionFeatures(collection, {
  worldId,
  surfaceId,
  defaultKind,
  tick,
  temporalLayer,
  activeLevelId,
  assignPolityColors = false,
}) {
  const rawFeatures = collection?.type === 'FeatureCollection' && Array.isArray(collection.features)
    ? collection.features
    : collection?.type === 'Feature'
      ? [collection]
      : []

  const normalized = []
  for (let index = 0; index < rawFeatures.length; index += 1) {
    const raw = rawFeatures[index]
    if (!raw || raw.type !== 'Feature' || !raw.geometry) continue
    const props = raw.properties && typeof raw.properties === 'object' ? { ...raw.properties } : {}
    if (!featureActiveAtTick(props, tick, temporalLayer)) continue
    if (!featureActiveOnLevel(props, activeLevelId)) continue

    const featureId = String(raw.id ?? props.id ?? props.realmId ?? `${worldId}:${surfaceId}:${defaultKind}:${index}`)
    const name = String(props.name ?? props.label ?? props.title ?? featureId)
    const kind = String(props.kind ?? defaultKind)
    const bbox = Array.isArray(props.bbox) && props.bbox.length === 4 ? props.bbox : geometryBbox(raw.geometry)

    const enrichedProps = {
      ...props,
      id: featureId,
      name,
      kind,
      worldId,
      surfaceId,
      ...(bbox ? { bbox } : {}),
    }

    if (assignPolityColors) {
      const explicitIndex = props.colorIndex
      enrichedProps.colorIndex = Number.isInteger(explicitIndex) && explicitIndex >= 0 && explicitIndex < TERRITORY_PALETTE_SIZE
        ? explicitIndex
        : stablePolityColorIndex(props.realmId ?? name ?? featureId)
    }

    normalized.push({
      type: 'Feature',
      id: featureId,
      geometry: raw.geometry,
      properties: enrichedProps,
    })
  }
  return { type: 'FeatureCollection', features: normalized }
}

async function resolveSafeAssetFile(rootDir, relativePath) {
  if (!rootDir || typeof relativePath !== 'string' || !isSafePackRelativePath(relativePath)) {
    return null
  }
  const rootReal = await realpath(rootDir).catch(() => null)
  if (!rootReal) return null

  const candidates = relativePath.endsWith('.gz')
    ? [relativePath, relativePath.slice(0, -3)]
    : [relativePath, `${relativePath}.gz`]

  for (const rel of candidates) {
    if (!isSafePackRelativePath(rel)) continue
    const full = resolve(rootReal, ...rel.split('/'))
    if (!full.startsWith(`${rootReal}${sep}`)) continue
    const info = await lstat(full).catch(() => null)
    if (!info || !info.isFile() || info.isSymbolicLink()) continue
    const realFile = await realpath(full).catch(() => null)
    if (!realFile || !realFile.startsWith(`${rootReal}${sep}`)) continue
    return { path: realFile, stat: info, gzipped: rel.endsWith('.gz') }
  }
  return null
}

function defaultLevelIdFor(surface) {
  const levels = Array.isArray(surface.levels) ? surface.levels : []
  if (levels.length === 0) return null
  return levels.find((entry) => entry.default)?.levelId ?? levels[0].levelId
}

export class CustomWorldService {
  constructor({ catalogRegistry = null, localPacksDir = null, resourceStore = null } = {}) {
    this.catalogRegistry = catalogRegistry
    this.localPacksDir = localPacksDir
    this.resourceStore = resourceStore
    this.geojsonCache = new Map()
    this.pmtilesCache = new Map()
  }

  async listWorlds() {
    const records = await listInstalledWorldRecords({
      catalogRegistry: this.catalogRegistry,
      localPacksDir: this.localPacksDir,
      resourceStore: this.resourceStore,
    })
    return records.map((record) => record.world)
  }

  async getWorldRecord(worldId) {
    if (typeof worldId !== 'string' || !SLUG_RE.test(worldId)) return null
    const records = await listInstalledWorldRecords({
      catalogRegistry: this.catalogRegistry,
      localPacksDir: this.localPacksDir,
      resourceStore: this.resourceStore,
    })
    return records.find((record) => record.world.worldId === worldId) ?? null
  }

  async #readGeoJsonAsset(rootDir, relativePath) {
    const resolved = await resolveSafeAssetFile(rootDir, relativePath)
    if (!resolved) return null
    if (resolved.stat.size > MAX_GEOJSON_COMPRESSED_BYTES) {
      throw new CustomWorldError(413, 'asset-too-large', `Surface layer asset "${relativePath}" exceeds safety size limits.`)
    }
    const cacheKey = `${resolved.path}:${resolved.stat.mtimeMs}:${resolved.stat.size}`
    const cached = this.geojsonCache.get(cacheKey)
    if (cached) {
      this.geojsonCache.delete(cacheKey)
      this.geojsonCache.set(cacheKey, cached)
      return cached
    }

    const rawBytes = await readFile(resolved.path)
    const textBytes = resolved.gzipped
      ? gunzipSync(rawBytes, { maxOutputLength: MAX_GEOJSON_UNCOMPRESSED_BYTES })
      : rawBytes
    if (textBytes.length > MAX_GEOJSON_UNCOMPRESSED_BYTES) {
      throw new CustomWorldError(413, 'asset-too-large', `Decompressed surface layer "${relativePath}" exceeds safety limit.`)
    }
    const parsed = JSON.parse(textBytes.toString('utf8'))
    if (this.geojsonCache.size >= MAX_GEOJSON_CACHE_ENTRIES) {
      const oldest = this.geojsonCache.keys().next().value
      if (oldest !== undefined) this.geojsonCache.delete(oldest)
    }
    this.geojsonCache.set(cacheKey, parsed)
    return parsed
  }

  async #readOptionalLandAsset(rootDir, surfaceId) {
    const candidates = [
      `surfaces/${surfaceId}/land.geojson`,
      `layers/${surfaceId}/land.geojson`,
      'layers/land.geojson',
      'land.geojson',
    ]
    for (const candidate of candidates) {
      const loaded = await this.#readGeoJsonAsset(rootDir, candidate).catch(() => null)
      if (loaded) return loaded
    }
    return null
  }

  async #openPMTilesReader(resolvedPath, stat) {
    const cacheKey = `${resolvedPath}:${stat.mtimeMs}:${stat.size}`
    const cached = this.pmtilesCache.get(cacheKey)
    if (cached) {
      this.pmtilesCache.delete(cacheKey)
      this.pmtilesCache.set(cacheKey, cached)
      return cached
    }
    const reader = await PMTilesReader.open(resolvedPath)
    if (this.pmtilesCache.size >= MAX_PMTILES_READERS) {
      const oldestKey = this.pmtilesCache.keys().next().value
      if (oldestKey !== undefined) {
        const evicted = this.pmtilesCache.get(oldestKey)
        this.pmtilesCache.delete(oldestKey)
        await evicted?.close().catch(() => undefined)
      }
    }
    this.pmtilesCache.set(cacheKey, reader)
    return reader
  }

  async getSurfaceScene({ worldId, surfaceId, year = null, level = null }) {
    if (!SLUG_RE.test(String(worldId ?? ''))) {
      throw new CustomWorldError(400, 'invalid-world', 'World id must be a valid lowercase slug.')
    }
    if (!SLUG_RE.test(String(surfaceId ?? ''))) {
      throw new CustomWorldError(400, 'invalid-surface', 'Surface id must be a valid lowercase slug.')
    }
    if (worldId === 'earth' && surfaceId === 'earth-globe') {
      throw new CustomWorldError(400, 'use-earth-atlas', 'Use /api/atlas/world/scene for the built-in Earth atlas.')
    }

    const record = await this.getWorldRecord(worldId)
    if (!record) {
      throw new CustomWorldError(404, 'world-not-found', `World "${worldId}" is not installed.`)
    }
    const world = record.world
    const surface = world.surfaces.find((candidate) => candidate.surfaceId === surfaceId)
    if (!surface) {
      throw new CustomWorldError(404, 'surface-not-found', `Surface "${surfaceId}" was not found on world "${worldId}".`)
    }

    const surfaceRootDir = record.surfaceRoots?.get(surfaceId) ?? record.rootDir
    const baseCalendar = world.calendar
    const calendar = {
      ...baseCalendar,
      ...(surface.timelineBounds ? { minTick: surface.timelineBounds.minTick, maxTick: surface.timelineBounds.maxTick } : {}),
      ...(Number.isSafeInteger(surface.defaultTick) ? { defaultTick: surface.defaultTick } : {}),
      ...(Array.isArray(surface.scrubberMilestones) && surface.scrubberMilestones.length > 0
        ? { scrubberMilestones: surface.scrubberMilestones }
        : {}),
    }
    const parsedYear = year === null || year === undefined || year === ''
      ? calendar.defaultTick
      : Number.parseInt(String(year), 10)
    if (!Number.isSafeInteger(parsedYear)) {
      throw new CustomWorldError(400, 'invalid-year', 'Query parameter "year" must be an integer tick.')
    }

    let activeLevelId = null
    let activeLevel = null
    if (Array.isArray(surface.levels) && surface.levels.length > 0) {
      if (level !== null && level !== undefined && String(level).trim() !== '') {
        const requested = String(level).trim()
        activeLevel = surface.levels.find((entry) => entry.levelId === requested) ?? null
        if (!activeLevel) {
          throw new CustomWorldError(404, 'level-not-found', `Level "${requested}" was not found on surface "${surfaceId}".`)
        }
        activeLevelId = activeLevel.levelId
      } else {
        activeLevelId = defaultLevelIdFor(surface)
        activeLevel = surface.levels.find((entry) => entry.levelId === activeLevelId) ?? null
      }
    }

    const slots = surface.semanticLayerSlots ?? {}
    const loadSlot = async (slotId, defaultKind, { assignPolityColors = false, defaultTemporal = false } = {}) => {
      const slot = slots[slotId]
      if (!slot || !slot.sourceAsset) return emptyCollection()
      if (slot.sourceFormat && slot.sourceFormat !== 'geojson') return emptyCollection()
      const raw = await this.#readGeoJsonAsset(surfaceRootDir, slot.sourceAsset)
      if (!raw) return emptyCollection()
      const temporalLayer = slot.timeBehavior
        ? (slot.timeBehavior === 'follows-tick' || slot.timeBehavior === 'follows-year')
        : defaultTemporal
      return normalizeCollectionFeatures(raw, {
        worldId,
        surfaceId,
        defaultKind,
        tick: parsedYear,
        temporalLayer,
        activeLevelId,
        assignPolityColors,
      })
    }

    const [
      rawLand,
      rawFloorplan,
      polities,
      settlements,
      sites,
      detailNetwork,
      environment,
      traces,
    ] = await Promise.all([
      this.#readOptionalLandAsset(surfaceRootDir, surfaceId),
      activeLevel?.floorplanAsset
        ? this.#readGeoJsonAsset(surfaceRootDir, activeLevel.floorplanAsset)
        : Promise.resolve(null),
      loadSlot('polities', 'territory', { assignPolityColors: true, defaultTemporal: true }),
      loadSlot('settlements', 'settlement', { defaultTemporal: true }),
      loadSlot('sites', 'place', { defaultTemporal: false }),
      loadSlot('detail-network', 'route', { defaultTemporal: false }),
      loadSlot('environment', 'environment', { defaultTemporal: false }),
      loadSlot('traces', 'activity', { defaultTemporal: true }),
    ])

    const land = rawLand
      ? normalizeCollectionFeatures(rawLand, {
          worldId,
          surfaceId,
          defaultKind: 'land',
          tick: parsedYear,
          temporalLayer: false,
          activeLevelId,
        })
      : emptyCollection()

    const floorplan = rawFloorplan
      ? normalizeCollectionFeatures(rawFloorplan, {
          worldId,
          surfaceId,
          defaultKind: 'floorplan',
          tick: parsedYear,
          temporalLayer: false,
          activeLevelId,
        })
      : emptyCollection()

    const surfacesById = new Map(world.surfaces.map((entry) => [entry.surfaceId, entry]))
    const portals = (surface.portals ?? [])
      .filter((portal) => !activeLevelId || !portal.fromLevelId || portal.fromLevelId === activeLevelId)
      .map((portal) => {
        const target = surfacesById.get(portal.targetSurfaceId)
        return {
          ...portal,
          targetSurfaceTitle: target?.title ?? portal.targetSurfaceId,
          targetSurfaceKind: target?.kind ?? null,
          targetCrs: target?.spatial?.crs ?? null,
        }
      })

    const tileLayers = {}
    for (const [slotId, slot] of Object.entries(slots)) {
      if (!slot?.sourceAsset || typeof slot.sourceFormat !== 'string' || !slot.sourceFormat.startsWith('pmtiles-')) {
        continue
      }
      const resolved = await resolveSafeAssetFile(surfaceRootDir, slot.sourceAsset)
      if (!resolved) continue
      const reader = await this.#openPMTilesReader(resolved.path, resolved.stat).catch(() => null)
      tileLayers[slotId] = {
        slotId,
        label: slot.label,
        format: slot.sourceFormat,
        urlTemplate: `/api/atlas/worlds/${encodeURIComponent(worldId)}/surfaces/${encodeURIComponent(surfaceId)}/tiles/${encodeURIComponent(slotId)}/{z}/{x}/{y}`,
        minZoom: reader?.header.minZoom ?? surface.spatial.minZoom ?? 0,
        maxZoom: reader?.header.maxZoom ?? surface.spatial.maxZoom ?? 8,
        ...(slot.elevationEncoding ? { elevationEncoding: slot.elevationEncoding } : {}),
        ...(slot.elevationRangeMeters ? { elevationRangeMeters: slot.elevationRangeMeters } : {}),
      }
    }

    const credits = []
    const extCredit = record.surfaceCredits?.get(surfaceId) ?? null
    if (extCredit) {
      credits.push({
        id: `surface:${worldId}:${surfaceId}`,
        label: extCredit.title ?? surface.title,
        attribution: extCredit.license?.attribution ?? `${extCredit.title ?? surface.title} (${extCredit.version ?? world.version})`,
        license: extCredit.license?.spdx ?? 'CC0-1.0',
        licenseUrl: extCredit.license?.url ?? '',
        url: '',
        version: extCredit.version ?? world.version,
      })
    } else if (world.license?.attribution || world.title) {
      credits.push({
        id: `world:${worldId}`,
        label: world.title,
        attribution: world.license?.attribution ?? `${world.title} (${world.version})`,
        license: world.license?.spdx ?? 'Local world pack',
        licenseUrl: world.license?.url ?? '',
        url: '',
        version: world.version,
      })
    }

    return {
      schemaVersion: 1,
      worldId,
      surfaceId,
      title: surface.title,
      levelId: activeLevelId,
      kind: surface.kind,
      spatial: surface.spatial,
      craft: surface.craft ?? {},
      stylePresets: surface.stylePresets ?? [],
      calendar,
      year: {
        internal: parsedYear,
        label: formatWorldTick(parsedYear, calendar),
      },
      levels: surface.levels ?? [],
      portals,
      tileLayers,
      layers: {
        land,
        floorplan,
        polities,
        settlements,
        sites,
        detailNetwork,
        environment,
        traces,
      },
      counts: {
        land: land.features.length,
        floorplan: floorplan.features.length,
        polities: polities.features.length,
        settlements: settlements.features.length,
        sites: sites.features.length,
        detailNetwork: detailNetwork.features.length,
        environment: environment.features.length,
        traces: traces.features.length,
        portals: portals.length,
      },
      credits,
    }
  }

  async getSurfaceTile({ worldId, surfaceId, layer, z, x, y }) {
    if (!SLUG_RE.test(String(worldId ?? '')) || !SLUG_RE.test(String(surfaceId ?? '')) || !SLUG_RE.test(String(layer ?? ''))) {
      throw new CustomWorldError(400, 'invalid-tile-request', 'World, surface, and layer identifiers must be valid slugs.')
    }
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 24 || x < 0 || y < 0) {
      throw new CustomWorldError(400, 'invalid-tile-coord', 'Tile coordinates z, x, and y must be non-negative integers.')
    }

    const record = await this.getWorldRecord(worldId)
    if (!record) {
      throw new CustomWorldError(404, 'world-not-found', `World "${worldId}" is not installed.`)
    }
    const surface = record.world.surfaces.find((candidate) => candidate.surfaceId === surfaceId)
    if (!surface) {
      throw new CustomWorldError(404, 'surface-not-found', `Surface "${surfaceId}" was not found on world "${worldId}".`)
    }

    const slot = surface.semanticLayerSlots?.[layer]
    if (!slot || !slot.sourceAsset) {
      throw new CustomWorldError(404, 'layer-not-found', `Tile layer "${layer}" is not declared on surface "${surfaceId}".`)
    }
    if (!String(slot.sourceFormat ?? '').startsWith('pmtiles-') && !slot.sourceAsset.endsWith('.pmtiles')) {
      throw new CustomWorldError(404, 'layer-not-pmtiles', `Layer "${layer}" on surface "${surfaceId}" is not a PMTiles layer.`)
    }

    const tileSurfaceRootDir = record.surfaceRoots?.get(surfaceId) ?? record.rootDir
    const resolved = await resolveSafeAssetFile(tileSurfaceRootDir, slot.sourceAsset)
    if (!resolved) {
      throw new CustomWorldError(404, 'asset-not-found', `PMTiles asset "${slot.sourceAsset}" is missing from world pack "${worldId}".`)
    }

    const reader = await this.#openPMTilesReader(resolved.path, resolved.stat)
    const tile = await reader.getTile(z, x, y)
    if (!tile) return null

    return {
      data: tile.data,
      contentType: PMTILES_CONTENT_TYPES[tile.tileType] ?? 'application/octet-stream',
      contentEncoding: PMTILES_CONTENT_ENCODINGS[tile.compression] ?? null,
    }
  }

  async close() {
    const readers = [...this.pmtilesCache.values()]
    this.pmtilesCache.clear()
    this.geojsonCache.clear()
    await Promise.all(readers.map((reader) => reader.close().catch(() => undefined)))
  }
}
