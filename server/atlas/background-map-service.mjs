import { randomUUID } from 'node:crypto'
import { constants as fileConstants, createReadStream } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { findResourceDefinition } from '../resource-catalog.mjs'
import {
  BACKGROUND_MAP_CATALOG_VERSION,
  BACKGROUND_MAP_SOURCES,
  buildBackgroundMapTileUrl,
  findBackgroundMapSource,
  validateTileCoordinate,
} from './background-map-sources.mjs'
import { PMTilesReader } from './pmtiles-reader.mjs'
import { TILE_CACHE_LIMIT_BYTES, TileCacheBudget } from './tile-cache-budget.mjs'

const MAX_TILE_BYTES = 4 * 1024 * 1024
const MAX_PACK_TILES = 5_000
const MAX_PACK_ZOOM_SPAN = 8
const MERCATOR_LATITUDE_LIMIT = 85.05112878
const PACK_STATUSES = new Set(['queued', 'downloading', 'paused', 'ready', 'error'])

// Installed offline Mapterhorn relief packs in preference order (Default z0-z6 preferred over Low z0-z5).
export const TERRAIN_RELIEF_PACKS = Object.freeze([
  Object.freeze({ id: 'world-terrain-relief', tier: 'default', maxZoom: 6, assetId: 'terrain-pmtiles' }),
  Object.freeze({ id: 'world-terrain-relief-low', tier: 'low', maxZoom: 5, assetId: 'terrain-pmtiles' }),
])
export const TERRAIN_RELIEF_RESOURCE_IDS = new Set(TERRAIN_RELIEF_PACKS.map((pack) => pack.id))

// Valid 512x512 lossless WebP (VP8L) whose 262,144 pixels are all RGB(128, 0, 0) = 0m Terrarium.
// Served for omitted open-ocean tiles within an installed terrain PMTiles pack's zoom range so
// MapLibre renders smooth oceans completely offline with zero 404/503 noise.
export const FLAT_SEA_LEVEL_TERRARIUM_WEBP = Buffer.from(
  'UklGRiwAAABXRUJQVlA4TCAAAAAv/8F/AAcQBYz+BwQCyf7eMxTR/4z//Oc///nPf/7zfw==',
  'base64',
)

// Trusted online tiles are always read through this service. A successful view is cached in
// Study's cache folder (tiles, at most 2 GB, least recently used first), and an explicit area
// pack walks the exact same paths so online and offline rendering cannot drift apart. The areas
// the reader chose are the reader's data (areas, in the data folder); their tiles are cache.
export class BackgroundMapService {
  constructor({ tiles, areas }, {
    fetchImplementation = fetch,
    requestTimeoutMs = 30_000,
    maxConcurrentDownloads = 4,
    tileCacheLimitBytes = TILE_CACHE_LIMIT_BYTES,
    resourceStore = null,
    getNetworkPreferences = null,
  } = {}) {
    this.cacheDirectory = tiles
    this.packDirectory = areas
    this.tileBudget = new TileCacheBudget(tiles, { limitBytes: tileCacheLimitBytes, retainedPaths: async () => this.retainedTilePaths() })
    this.fetch = fetchImplementation
    this.requestTimeoutMs = requestTimeoutMs
    this.maxConcurrentDownloads = Math.max(1, Math.min(8, maxConcurrentDownloads))
    this.resourceStore = resourceStore
    this.getNetworkPreferences = getNetworkPreferences
    this.packStates = new Map()
    this.packJobs = new Map()
    this.packAbortControllers = new Map()
    this.tileJobs = new Map()
    this.terrainPack = null
    this.terrainPackOpening = null
    this.terrainPackMissingRevision = -1
    this.terrainResourceRevision = 0
  }

  markResourceDirty(resourceId) {
    if (!resourceId || TERRAIN_RELIEF_RESOURCE_IDS.has(resourceId)) {
      this.terrainResourceRevision += 1
      this.terrainPackMissingRevision = -1
      return this.closeTerrainPack().catch(() => undefined)
    }
    return Promise.resolve()
  }

  async closeTerrainPack() {
    const previous = this.terrainPack
    this.terrainPack = null
    if (!previous) return
    await previous.reader.close().catch(() => undefined)
  }

  async close() {
    this.terrainResourceRevision += 1
    await this.closeTerrainPack()
  }

  async getActiveTerrainPack() {
    if (!this.resourceStore) return null
    if (this.terrainPack?.resourceRevision === this.terrainResourceRevision) return this.terrainPack
    if (this.terrainPackMissingRevision === this.terrainResourceRevision) return null

    const resourceRevision = this.terrainResourceRevision
    if (this.terrainPackOpening) {
      if (this.terrainPackOpening.resourceRevision === resourceRevision) return this.terrainPackOpening.promise
      return this.terrainPackOpening.promise.catch(() => null).then(() => this.getActiveTerrainPack())
    }

    const attempt = { resourceRevision, promise: null }
    attempt.promise = this.resolveActiveTerrainPack(resourceRevision).finally(() => {
      if (this.terrainPackOpening === attempt) this.terrainPackOpening = null
    })
    this.terrainPackOpening = attempt
    return attempt.promise
  }

  async resolveActiveTerrainPack(resourceRevision) {
    for (const spec of TERRAIN_RELIEF_PACKS) {
      const resource = findResourceDefinition(spec.id)
      if (!resource) continue
      try {
        await this.resourceStore.requireServableState(resource)
      } catch {
        continue
      }
      const manifest = await this.resourceStore.readActiveManifest(resource.id).catch(() => null)
      if (!manifest) continue
      const manifestKey = `${resource.id}:${manifest.sourceVersion}:${manifest.installedAt}`
      if (resourceRevision !== this.terrainResourceRevision) return this.getActiveTerrainPack()
      if (this.terrainPack?.manifestKey === manifestKey) {
        this.terrainPack.resourceRevision = resourceRevision
        return this.terrainPack
      }
      await this.closeTerrainPack()
      if (resourceRevision !== this.terrainResourceRevision) return this.getActiveTerrainPack()
      let asset
      try {
        asset = await this.resourceStore.openVerifiedInstalledAsset(resource.id, spec.assetId)
      } catch {
        continue
      }
      let reader
      try {
        reader = await PMTilesReader.fromHandle(asset.handle, { ownsHandle: true })
      } catch {
        await asset.handle.close().catch(() => undefined)
        continue
      }
      if (resourceRevision !== this.terrainResourceRevision) {
        await reader.close().catch(() => undefined)
        return this.getActiveTerrainPack()
      }
      this.terrainPack = {
        id: spec.id,
        tier: spec.tier,
        minZoom: reader.header.minZoom,
        maxZoom: reader.header.maxZoom,
        manifestKey,
        resourceRevision,
        reader,
      }
      return this.terrainPack
    }

    await this.closeTerrainPack()
    if (resourceRevision === this.terrainResourceRevision) {
      this.terrainPackMissingRevision = resourceRevision
    }
    return null
  }

  async initialize() {
    await mkdir(this.cacheDirectory, { recursive: true })
    await mkdir(this.packDirectory, { recursive: true })
    for (const entry of await readdir(this.packDirectory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      try {
        const state = JSON.parse(await readFile(join(this.packDirectory, entry.name), 'utf8'))
        if (!validPackState(state) || entry.name !== `${state.id}.json`) continue
        const interrupted = ['queued', 'downloading'].includes(state.status)
          ? { ...state, status: 'paused', failure: null, updatedAt: new Date().toISOString() }
          : state
        const recovered = await this.reconcilePackState(interrupted)
        this.packStates.set(recovered.id, recovered)
        if (JSON.stringify(recovered) !== JSON.stringify(state)) await this.writePackState(recovered)
      } catch {
        // A malformed state file is ignored rather than trusted as a path or download request.
      }
    }
    // The budget reads the cached tiles in the background; the map opens at once.
    this.tileBudget.scan().catch(() => undefined)
  }

  // The tiles that the saved offline areas hold. The tile budget never removes them.
  retainedTilePaths() {
    const retained = new Set()
    for (const pack of this.packStates.values()) {
      const source = findBackgroundMapSource(pack.sourceId)
      if (!source) continue
      for (const coordinate of enumerateWebMercatorTiles(pack.bounds, pack.minZoom, pack.maxZoom)) {
        retained.add(this.tilePath(source, { ...coordinate, date: pack.date }))
      }
    }
    return retained
  }

  // Safely removes cached background map tiles while preserving tiles pinned by saved offline areas.
  async clearTileCache() {
    const retained = this.retainedTilePaths()
    let clearedBytes = 0
    const walk = async (directory, isRoot) => {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (error.code === 'ENOENT') return
        throw error
      }
      for (const entry of entries) {
        const entryPath = join(directory, entry.name)
        if (entry.isDirectory()) {
          await walk(entryPath, false)
        } else if (entry.isFile() && !retained.has(entryPath)) {
          try {
            const info = await lstat(entryPath)
            await rm(entryPath, { force: true })
            this.tileBudget.removed(entryPath)
            clearedBytes += info.size
          } catch (error) {
            if (error.code !== 'ENOENT') throw error
          }
        }
      }
      if (!isRoot) {
        await rmdir(directory).catch(() => undefined)
      }
    }
    await walk(this.cacheDirectory, true)
    return clearedBytes
  }

  async catalog() {
    const cachedBySource = new Map()
    for (const source of BACKGROUND_MAP_SOURCES) cachedBySource.set(source.id, await countFiles(this.sourceCacheDirectory(source)))
    const [terrainPack, networkPreferences] = await Promise.all([
      this.getActiveTerrainPack().catch(() => null),
      this.getNetworkPreferences
        ? this.getNetworkPreferences().catch(() => ({ offlineOnly: false, onlineMapTiles: true }))
        : Promise.resolve({ offlineOnly: false, onlineMapTiles: true }),
    ])
    const onlineAvailable = !networkPreferences.offlineOnly && networkPreferences.onlineMapTiles
    const terrainOfflinePack = terrainPack
      ? { id: terrainPack.id, tier: terrainPack.tier, maxZoom: terrainPack.maxZoom, installed: true }
      : null
    return {
      schemaVersion: 1,
      version: BACKGROUND_MAP_CATALOG_VERSION,
      sources: BACKGROUND_MAP_SOURCES.map((source) => {
        const isTerrain = source.id === 'mapterhorn-terrain'
        const tileTemplate = isTerrain && terrainOfflinePack
          ? `/api/map-backgrounds/tiles/${encodeURIComponent(source.id)}/{z}/{x}/{y}?v=${encodeURIComponent(source.version)}&pack=${encodeURIComponent(`${terrainOfflinePack.id}-z${terrainOfflinePack.maxZoom}`)}`
          : `/api/map-backgrounds/tiles/${encodeURIComponent(source.id)}/{z}/{x}/{y}?v=${encodeURIComponent(source.version)}`
        return {
          id: source.id,
          label: source.label,
          category: source.category,
          type: source.type,
          ...(source.encoding ? { encoding: source.encoding } : {}),
          tileSize: source.tileSize,
          minZoom: source.minZoom,
          maxZoom: source.maxZoom,
          attribution: source.attribution,
          licenseId: source.licenseId,
          licenseUrl: source.licenseUrl,
          sourceUrl: source.sourceUrl,
          ...(source.legendUrl ? { legendUrl: source.legendUrl } : {}),
          version: source.version,
          temporal: source.temporal,
          coverage: source.coverage ?? null,
          online: { available: onlineAvailable, authentication: source.online.authentication },
          offline: { available: true, method: source.offline.method },
          ...(isTerrain ? { offlinePack: terrainOfflinePack } : {}),
          tileTemplate,
          cachedTiles: cachedBySource.get(source.id) ?? 0,
        }
      }),
      packs: this.listPacks(),
      limits: { maximumTilesPerPack: MAX_PACK_TILES, maximumZoomSpan: MAX_PACK_ZOOM_SPAN },
    }
  }

  listPacks() {
    return [...this.packStates.values()].sort((first, second) => second.createdAt.localeCompare(first.createdAt))
  }

  sourceCacheDirectory(source) {
    return join(this.cacheDirectory, safeSegment(source.id), safeSegment(source.version))
  }

  tilePath(source, request) {
    const coordinate = validateTileCoordinate(source.id, { z: request.z, x: request.x, y: request.y })
    const date = tileDate(source, request.date)
    const extension = tileExtension(source)
    return join(this.sourceCacheDirectory(source), safeSegment(date), String(coordinate.z), String(coordinate.x), `${coordinate.y}.${extension}`)
  }

  async openTile(sourceId, request, { signal } = {}) {
    const source = findBackgroundMapSource(sourceId)
    if (!source) throw mapProblem(404, 'unknown-map-source', 'That background map source is not available.')
    let coordinate
    let url
    try {
      coordinate = validateTileCoordinate(sourceId, { z: request.z, x: request.x, y: request.y })
      url = buildBackgroundMapTileUrl(sourceId, { ...coordinate, ...(request.date ? { date: request.date } : {}) })
    } catch (error) {
      throw mapProblem(400, 'invalid-tile', error instanceof Error ? error.message : String(error))
    }
    if (source.id === 'mapterhorn-terrain') {
      const terrainPack = await this.getActiveTerrainPack().catch(() => null)
      if (terrainPack && coordinate.z >= terrainPack.minZoom && coordinate.z <= terrainPack.maxZoom) {
        const packedTile = await terrainPack.reader.getTile(coordinate.z, coordinate.x, coordinate.y)
        if (packedTile && validImageBytes(packedTile.data, 'image/webp')) {
          return { buffer: packedTile.data, size: packedTile.data.length, contentType: 'image/webp', cache: 'pack' }
        }
        if (!packedTile) {
          return {
            buffer: FLAT_SEA_LEVEL_TERRARIUM_WEBP,
            size: FLAT_SEA_LEVEL_TERRARIUM_WEBP.length,
            contentType: 'image/webp',
            cache: 'pack',
          }
        }
      }
    }
    const filePath = this.tilePath(source, { ...coordinate, date: request.date })
    const cached = await cachedTile(filePath, source)
    if (cached) {
      this.tileBudget.used(filePath, cached.size)
      return { ...cached, cache: 'hit' }
    }
    const jobKey = filePath
    let job = this.tileJobs.get(jobKey)
    if (!job) {
      job = this.fetchTile(source, url, filePath).finally(() => this.tileJobs.delete(jobKey))
      this.tileJobs.set(jobKey, job)
    }
    const fetched = await waitForTileJob(job, signal)
    return { ...fetched, cache: 'fetched' }
  }

  async fetchTile(source, url, filePath, signal) {
    let response
    try {
      const timeout = AbortSignal.timeout(this.requestTimeoutMs)
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      response = await this.fetch(url, {
        cache: 'no-store',
        redirect: 'error',
        signal: requestSignal,
        headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5' },
      })
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw mapProblem(409, 'download-paused', 'The background-map download was paused.')
      throw mapProblem(503, 'map-source-unavailable', 'The online map source could not be reached. Cached tiles still work offline.')
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined)
      throw mapProblem(503, 'map-source-unavailable', `The online map source returned HTTP ${response.status}.`)
    }
    const declaredBytes = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_TILE_BYTES) {
      await response.body.cancel().catch(() => undefined)
      throw mapProblem(502, 'invalid-map-tile', 'The online map tile exceeded the bounded tile size.')
    }
    const contentType = normalizeContentType(response.headers.get('content-type'), source)
    const body = await readBoundedResponseBody(response)
    if (body.length === 0 || body.length > MAX_TILE_BYTES || !validImageBytes(body, contentType)) {
      throw mapProblem(502, 'invalid-map-tile', 'The online map source returned invalid image bytes.')
    }
    await atomicWrite(filePath, body)
    this.tileBudget.added(filePath, body.length)
    return { path: filePath, size: body.length, contentType }
  }

  async createPack(input) {
    const normalized = normalizePackInput(input)
    const tiles = enumerateWebMercatorTiles(normalized.bounds, normalized.minZoom, normalized.maxZoom)
    if (tiles.length > MAX_PACK_TILES) {
      throw mapProblem(400, 'map-pack-too-large', `That area needs ${tiles.length.toLocaleString('en-US')} tiles; the limit is ${MAX_PACK_TILES.toLocaleString('en-US')}. Choose a smaller area or lower maximum zoom.`)
    }
    const now = new Date().toISOString()
    const state = {
      schemaVersion: 1,
      id: randomUUID(),
      label: normalized.label,
      sourceId: normalized.sourceId,
      sourceVersion: normalized.sourceVersion,
      date: normalized.date,
      bounds: normalized.bounds,
      minZoom: normalized.minZoom,
      maxZoom: normalized.maxZoom,
      totalTiles: tiles.length,
      completedTiles: 0,
      bytes: 0,
      status: 'queued',
      failure: null,
      createdAt: now,
      updatedAt: now,
    }
    this.packStates.set(state.id, state)
    await this.writePackState(state)
    this.startPackJob(state.id)
    return state
  }

  async pausePack(packId) {
    const state = this.requirePack(packId)
    if (state.status === 'ready' || state.status === 'paused') return state
    this.packAbortControllers.get(packId)?.abort()
    const paused = { ...state, status: 'paused', failure: null, updatedAt: new Date().toISOString() }
    this.packStates.set(packId, paused)
    await this.writePackState(paused)
    await this.packJobs.get(packId)?.catch(() => undefined)
    return paused
  }

  async resumePack(packId) {
    const state = this.requirePack(packId)
    if (state.status === 'ready' || state.status === 'downloading' || state.status === 'queued') return state
    await this.packJobs.get(packId)?.catch(() => undefined)
    const queued = { ...state, status: 'queued', failure: null, updatedAt: new Date().toISOString() }
    this.packStates.set(packId, queued)
    await this.writePackState(queued)
    this.startPackJob(packId)
    return queued
  }

  async removePack(packId) {
    const state = this.requirePack(packId)
    this.packAbortControllers.get(packId)?.abort()
    await this.packJobs.get(packId)?.catch(() => undefined)
    this.packStates.delete(packId)
    await unlink(this.packStatePath(packId)).catch((error) => { if (error.code !== 'ENOENT') throw error })

    // Tiles are shared between packs and normal browsing. Reclaim only paths not named by any
    // remaining pack; this makes Remove actually free its exclusive downloaded area.
    const retained = new Set()
    for (const other of this.packStates.values()) {
      const source = findBackgroundMapSource(other.sourceId)
      if (!source) continue
      for (const coordinate of enumerateWebMercatorTiles(other.bounds, other.minZoom, other.maxZoom)) {
        retained.add(this.tilePath(source, { ...coordinate, date: other.date }))
      }
    }
    const source = findBackgroundMapSource(state.sourceId)
    if (source) {
      for (const coordinate of enumerateWebMercatorTiles(state.bounds, state.minZoom, state.maxZoom)) {
        const path = this.tilePath(source, { ...coordinate, date: state.date })
        if (!retained.has(path)) {
          await rm(path, { force: true })
          this.tileBudget.removed(path)
        }
      }
    }
    return { removed: true, id: packId }
  }

  requirePack(packId) {
    if (typeof packId !== 'string' || !/^[a-f0-9-]{36}$/.test(packId) || !this.packStates.has(packId)) {
      throw mapProblem(404, 'unknown-map-pack', 'That offline map area does not exist.')
    }
    return this.packStates.get(packId)
  }

  async reconcilePackState(state) {
    const source = findBackgroundMapSource(state.sourceId)
    if (!source) throw mapProblem(400, 'invalid-map-pack', 'The saved area refers to an unavailable background source.')
    const date = source.transport.timeMode === 'date' ? state.date ?? source.temporal.defaultDate : null
    buildBackgroundMapTileUrl(source.id, { z: state.minZoom, x: 0, y: 0, ...(date ? { date } : {}) })
    const tiles = enumerateWebMercatorTiles(state.bounds, state.minZoom, state.maxZoom)
    let completedTiles = 0
    let bytes = 0
    for (let offset = 0; offset < tiles.length; offset += 32) {
      const evidence = await Promise.all(tiles.slice(offset, offset + 32).map((coordinate) => (
        cachedTileEvidence(this.tilePath(source, { ...coordinate, date }), source)
      )))
      for (const size of evidence) {
        if (size === null) continue
        completedTiles += 1
        bytes += size
      }
    }
    const ready = completedTiles === tiles.length
    const wasClaimedReady = state.status === 'ready'
    return {
      ...state,
      sourceVersion: source.version,
      date,
      totalTiles: tiles.length,
      completedTiles,
      bytes,
      status: ready ? 'ready' : ['queued', 'downloading', 'ready'].includes(state.status) ? 'paused' : state.status,
      failure: ready
        ? null
        : wasClaimedReady || state.sourceVersion && state.sourceVersion !== source.version
          ? { code: 'offline-map-incomplete', message: 'Some saved tiles are missing or belong to an older source version. Resume to repair this area.' }
          : state.failure,
      updatedAt: ready || completedTiles !== state.completedTiles || state.sourceVersion !== source.version ? new Date().toISOString() : state.updatedAt,
    }
  }

  startPackJob(packId) {
    if (this.packJobs.has(packId)) return
    const job = this.runPack(packId).catch(() => undefined).finally(() => {
      this.packJobs.delete(packId)
      this.packAbortControllers.delete(packId)
    })
    this.packJobs.set(packId, job)
  }

  async runPack(packId) {
    let state = this.requirePack(packId)
    const controller = new AbortController()
    this.packAbortControllers.set(packId, controller)
    state = { ...state, status: 'downloading', failure: null, updatedAt: new Date().toISOString() }
    this.packStates.set(packId, state)
    await this.writePackState(state)
    const source = findBackgroundMapSource(state.sourceId)
    const tiles = enumerateWebMercatorTiles(state.bounds, state.minZoom, state.maxZoom)
    let completedTiles = 0
    let bytes = 0
    let cursor = 0
    let lastPersisted = 0
    const persistProgress = async (force = false) => {
      if (!force && Date.now() - lastPersisted < 500) return
      lastPersisted = Date.now()
      const current = this.packStates.get(packId)
      if (!current || current.status === 'paused') return
      state = { ...current, completedTiles, bytes, updatedAt: new Date().toISOString() }
      this.packStates.set(packId, state)
      await this.writePackState(state)
    }
    const worker = async () => {
      while (!controller.signal.aborted) {
        const index = cursor
        cursor += 1
        if (index >= tiles.length) return
        const coordinate = tiles[index]
        const tile = await this.openTile(source.id, { ...coordinate, ...(state.date ? { date: state.date } : {}) }, { signal: controller.signal })
        completedTiles += 1
        bytes += tile.size
        await persistProgress()
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(this.maxConcurrentDownloads, tiles.length || 1) }, worker))
      if (controller.signal.aborted || this.packStates.get(packId)?.status === 'paused') return
      await persistProgress(true)
      state = { ...this.packStates.get(packId), completedTiles: tiles.length, bytes, status: 'ready', failure: null, updatedAt: new Date().toISOString() }
      this.packStates.set(packId, state)
      await this.writePackState(state)
    } catch (error) {
      if (controller.signal.aborted || error?.mapBackgroundFailure?.code === 'download-paused') return
      state = {
        ...this.packStates.get(packId),
        completedTiles,
        bytes,
        status: 'error',
        failure: { code: error?.mapBackgroundFailure?.code ?? 'download-failed', message: error instanceof Error ? error.message : String(error) },
        updatedAt: new Date().toISOString(),
      }
      this.packStates.set(packId, state)
      await this.writePackState(state)
    }
  }

  packStatePath(packId) {
    return join(this.packDirectory, `${packId}.json`)
  }

  async writePackState(state) {
    const path = this.packStatePath(state.id)
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, path)
  }
}

export function enumerateWebMercatorTiles(bounds, minZoom, maxZoom) {
  const normalized = normalizeBounds(bounds)
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || maxZoom < minZoom || maxZoom - minZoom > MAX_PACK_ZOOM_SPAN) {
    throw mapProblem(400, 'invalid-map-pack', `Offline areas support at most ${MAX_PACK_ZOOM_SPAN + 1} consecutive zoom levels.`)
  }
  const tiles = []
  for (let z = minZoom; z <= maxZoom; z += 1) {
    const side = 2 ** z
    const xFor = (longitude) => Math.min(side - 1, Math.max(0, Math.floor(((longitude + 180) / 360) * side)))
    const yFor = (latitude) => {
      const radians = latitude * Math.PI / 180
      const value = Math.floor((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * side)
      return Math.min(side - 1, Math.max(0, value))
    }
    const firstX = xFor(normalized.west)
    const lastX = xFor(normalized.east)
    const firstY = yFor(normalized.north)
    const lastY = yFor(normalized.south)
    const xRanges = normalized.west <= normalized.east ? [[firstX, lastX]] : [[firstX, side - 1], [0, lastX]]
    for (const [startX, endX] of xRanges) {
      for (let x = startX; x <= endX; x += 1) {
        for (let y = firstY; y <= lastY; y += 1) tiles.push(Object.freeze({ z, x, y }))
      }
    }
  }
  return Object.freeze(tiles)
}

function normalizePackInput(input) {
  if (!isPlainRecord(input)) throw mapProblem(400, 'invalid-map-pack', 'An offline map area needs a JSON object.')
  const allowed = new Set(['sourceId', 'label', 'date', 'bounds', 'minZoom', 'maxZoom'])
  if (Object.keys(input).some((key) => !allowed.has(key))) throw mapProblem(400, 'invalid-map-pack', 'The offline map area contains an unsupported field.')
  const source = findBackgroundMapSource(input.sourceId)
  if (!source) throw mapProblem(400, 'invalid-map-pack', 'Choose a trusted background map source.')
  if (source.id === 'mapterhorn-terrain') {
    throw mapProblem(400, 'map-pack-source-unsupported', 'Terrain tiles are cached as you explore. Complete terrain areas require the official Mapterhorn archive and are not downloaded from the public tile service.')
  }
  const bounds = normalizeBounds(input.bounds)
  const minZoom = input.minZoom ?? source.minZoom
  const maxZoom = input.maxZoom ?? Math.min(source.maxZoom, 6)
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < source.minZoom || maxZoom > source.maxZoom || maxZoom < minZoom || maxZoom - minZoom > MAX_PACK_ZOOM_SPAN) {
    throw mapProblem(400, 'invalid-map-pack', `Zooms must be whole numbers between ${source.minZoom} and ${source.maxZoom}, spanning at most ${MAX_PACK_ZOOM_SPAN + 1} levels.`)
  }
  const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 100) : `${source.label} area`
  const date = source.transport.timeMode === 'date' ? input.date ?? source.temporal.defaultDate : null
  const request = { z: minZoom, x: 0, y: 0, ...(date ? { date } : {}) }
  try { buildBackgroundMapTileUrl(source.id, request) } catch (error) { throw mapProblem(400, 'invalid-map-pack', error.message) }
  return { sourceId: source.id, sourceVersion: source.version, label, date, bounds, minZoom, maxZoom }
}

function normalizeBounds(bounds) {
  if (!isPlainRecord(bounds)) throw mapProblem(400, 'invalid-map-pack', 'Offline area bounds are required.')
  if (Object.keys(bounds).some((key) => !['west', 'south', 'east', 'north'].includes(key))) throw mapProblem(400, 'invalid-map-pack', 'Offline area bounds contain an unsupported field.')
  for (const key of ['west', 'south', 'east', 'north']) {
    if (typeof bounds[key] !== 'number' || !Number.isFinite(bounds[key])) throw mapProblem(400, 'invalid-map-pack', `Offline area ${key} must be a finite number.`)
  }
  const west = Math.max(-180, Math.min(180, bounds.west))
  const east = Math.max(-180, Math.min(180, bounds.east))
  const south = Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, bounds.south))
  const north = Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, bounds.north))
  if (west === east || south >= north) throw mapProblem(400, 'invalid-map-pack', 'Offline area bounds must describe a non-empty map region.')
  return Object.freeze({ west, south, east, north })
}

function tileDate(source, requestedDate) {
  if (requestedDate) return requestedDate
  return source.transport.timeMode === 'date' ? source.temporal.defaultDate : 'default'
}

function tileExtension(source) {
  if (source.transport.kind === 'wms') return 'png'
  return source.transport.extension === 'jpeg' ? 'jpg' : source.transport.extension
}

function normalizeContentType(contentType, source) {
  const normalized = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase()
  const expected = tileExtension(source)
  if (expected === 'png' && normalized === 'image/png') return normalized
  if (expected === 'webp' && normalized === 'image/webp') return normalized
  if (expected === 'jpg' && ['image/jpeg', 'image/jpg'].includes(normalized)) return 'image/jpeg'
  throw mapProblem(502, 'invalid-map-tile', 'The online map source returned an unexpected content type.')
}

function validImageBytes(buffer, contentType) {
  if (contentType === 'image/png') return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  if (contentType === 'image/jpeg') return buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9
  if (contentType === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  return false
}

async function cachedTile(path, source) {
  try {
    const file = await lstat(path)
    if (!file.isFile() || file.isSymbolicLink() || file.size <= 0 || file.size > MAX_TILE_BYTES) return null
    const contentType = contentTypeForSource(source)
    const body = await readFile(path)
    if (!validImageBytes(body, contentType)) {
      await rm(path, { force: true })
      return null
    }
    return { path, size: file.size, contentType }
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function cachedTileEvidence(path, source) {
  let handle
  let recheckHandle
  try {
    const before = await lstat(path)
    if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > MAX_TILE_BYTES) return null
    const flags = fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0)
    handle = await open(path, flags)
    const file = await handle.stat()
    // Compare two O_NOFOLLOW fstat() descriptors rather than lstat().dev vs fstat().dev,
    // because Linux OverlayFS assigns an overlay pseudo-device to lstat() and the upperdir
    // device to fstat().
    recheckHandle = await open(path, flags)
    const recheck = await recheckHandle.stat()
    if (!file.isFile() || !recheck.isFile() || file.dev !== recheck.dev || file.ino !== recheck.ino || file.size <= 0 || file.size > MAX_TILE_BYTES) return null
    const head = Buffer.alloc(Math.min(12, file.size))
    await handle.read(head, 0, head.length, 0)
    const tail = Buffer.alloc(Math.min(2, file.size))
    await handle.read(tail, 0, tail.length, Math.max(0, file.size - tail.length))
    const contentType = contentTypeForSource(source)
    const valid = contentType === 'image/png'
      ? head.length >= 8 && head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : contentType === 'image/webp'
        ? head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP'
        : head.length >= 2 && head[0] === 0xff && head[1] === 0xd8 && tail.length === 2 && tail[0] === 0xff && tail[1] === 0xd9
    return valid ? file.size : null
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ELOOP') return null
    throw error
  } finally {
    await recheckHandle?.close()
    await handle?.close()
  }
}

async function readBoundedResponseBody(response) {
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_TILE_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw mapProblem(502, 'invalid-map-tile', 'The online map tile exceeded the bounded tile size.')
      }
      chunks.push(Buffer.from(value))
    }
  } catch (error) {
    if (error?.mapBackgroundFailure) throw error
    throw mapProblem(503, 'map-source-unavailable', 'The online map tile transfer did not complete.')
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}

function contentTypeForSource(source) {
  const extension = tileExtension(source)
  if (extension === 'png') return 'image/png'
  if (extension === 'webp') return 'image/webp'
  return 'image/jpeg'
}

async function atomicWrite(path, body) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, body, { flag: 'wx' })
  try {
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    if (error.code !== 'EEXIST') throw error
  }
}

async function countFiles(root) {
  let count = 0
  const stack = [root]
  while (stack.length > 0) {
    const directory = stack.pop()
    let entries
    try { entries = await readdir(directory, { withFileTypes: true }) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(join(directory, entry.name))
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) count += 1
    }
  }
  return count
}

function validPackState(value) {
  return isPlainRecord(value)
    && value.schemaVersion === 1
    && typeof value.id === 'string'
    && /^[a-f0-9-]{36}$/.test(value.id)
    && typeof value.sourceId === 'string'
    && Boolean(findBackgroundMapSource(value.sourceId))
    && (value.sourceVersion === undefined || typeof value.sourceVersion === 'string' && value.sourceVersion.length <= 256)
    && typeof value.label === 'string'
    && value.label.length <= 100
    && (value.date === null || typeof value.date === 'string')
    && PACK_STATUSES.has(value.status)
    && Number.isInteger(value.minZoom)
    && Number.isInteger(value.maxZoom)
    && Number.isInteger(value.totalTiles)
    && Number.isInteger(value.completedTiles)
    && Number.isSafeInteger(value.bytes)
    && isPlainRecord(value.bounds)
    && typeof value.createdAt === 'string'
    && typeof value.updatedAt === 'string'
}

function isPlainRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null))
}

function safeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200)
}

function mapProblem(status, code, message) {
  const error = new Error(message)
  error.mapBackgroundFailure = { status, code, message }
  return error
}

export function streamBackgroundMapTile(response, tile) {
  response.statusCode = 200
  response.setHeader('content-type', tile.contentType)
  response.setHeader('content-length', tile.size)
  response.setHeader('cache-control', 'private, max-age=86400')
  response.setHeader('x-minnex-map-cache', tile.cache)
  if (tile.buffer) {
    response.end(tile.buffer)
    return
  }
  const stream = createReadStream(tile.path)
  stream.on('error', () => {
    if (!response.destroyed) response.destroy()
  })
  stream.pipe(response)
}

function waitForTileJob(job, signal) {
  if (!signal) return job
  if (signal.aborted) return Promise.reject(mapProblem(409, 'download-paused', 'The background-map download was paused.'))
  return new Promise((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener('abort', aborted)
      reject(mapProblem(409, 'download-paused', 'The background-map download was paused.'))
    }
    signal.addEventListener('abort', aborted, { once: true })
    job.then(
      (value) => { signal.removeEventListener('abort', aborted); resolve(value) },
      (error) => { signal.removeEventListener('abort', aborted); reject(error) },
    )
  })
}
