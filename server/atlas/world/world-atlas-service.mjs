import { readFile, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

import { findResourceDefinition } from '../../resource-catalog.mjs'
import { PLEIADES_SCENE_CREDIT, gazetteerRelatedItem } from '../atlas-service.mjs'
import { isValidInternalYear, MINIMUM_INTERNAL_YEAR, maximumInternalYear } from './calendar.mjs'
import { geometryBounds } from './geometry.mjs'
import { WORLD_ATLAS_INDEX_ASSET_ID, WORLD_ATLAS_INDEX_RESOURCE_ID, WorldAtlasIndexStore } from './world-atlas-index-store.mjs'
import { ensureRadiocarbonIntervalIndex } from './world-atlas-schema.mjs'
import { availableParallelism } from 'node:os'

import { WorldAtlasRuntime } from './world-atlas-runtime.mjs'
import { OHM_BOUNDARIES_RESOURCE_ID } from './ohm-boundaries.mjs'
import {
  buildRealmContinuityIndex,
  buildRealmContinuityRelated,
  collectContinuityCandidateHints,
  collectContinuityCandidateIds,
} from './realm-continuity.mjs'
import { WIKIDATA_REALMS_ASSET_ID, WIKIDATA_REALMS_RESOURCE_ID } from './realm-reconciliation-ingest.mjs'
import {
  parseTimeSelection,
  parseWorldAtlasTileRequest,
  WORLD_ATLAS_TILE_LAYERS,
} from './world-atlas-tiles.mjs'

const RESOURCE_ID = 'world-history-atlas'
// Query workers building the map side by side: enough for one view's tiles to arrive together,
// while leaving the rest of the machine to the reader.
const QUERY_WORKERS = Math.max(1, Math.min(4, availableParallelism() - 2))
const TILE_CACHE_BYTES = 48 * 1024 * 1024
// Optional companion resource: the worldwide landmark places pack. When it is
// installed and servable its pinned snapshot chunks join the asset set (and
// the index fingerprint), replacing the built-in landmark starter sample; the
// atlas keeps working without it.
const LANDMARK_PACK_RESOURCE_ID = 'world-landmarks'
// Optional companion resource: the environment pack (issue #44). Installed and
// servable, its biome and HYDE assets join the asset set and the fingerprint;
// without it the environment layers stay honestly empty.
const ENVIRONMENT_PACK_RESOURCE_ID = 'environment-layers'
// Optional companion resource: published settlement population observations,
// present-day populated places, and a small reviewed identity/capital crosswalk.
const SETTLEMENT_PACK_RESOURCE_ID = 'world-settlements'
const HISTORICAL_MAP_RESOURCE_ID = 'historical-map'
export const WORLD_ATLAS_INDEX_INPUT_RESOURCE_IDS = Object.freeze(new Set([
  RESOURCE_ID,
  LANDMARK_PACK_RESOURCE_ID,
  ENVIRONMENT_PACK_RESOURCE_ID,
  WIKIDATA_REALMS_RESOURCE_ID,
  OHM_BOUNDARIES_RESOURCE_ID,
  SETTLEMENT_PACK_RESOURCE_ID,
  HISTORICAL_MAP_RESOURCE_ID,
  WORLD_ATLAS_INDEX_RESOURCE_ID,
]))
export const WORLD_ATLAS_RESOURCE_IDS = Object.freeze(new Set([
  ...WORLD_ATLAS_INDEX_INPUT_RESOURCE_IDS,
  'world-map-art',
  'world-settlement-art',
]))
const GAZETTEER_LIMIT_BY_ZOOM = [40, 50, 70, 90, 120, 160, 220, 300, 400, 500, 600, 700, 800, 800, 800, 800, 800, 800, 800]
const RELATED_GAZETTEER_LIMIT = 12
const ALLOWED_LAYERS = new Set(WORLD_ATLAS_TILE_LAYERS)
const DEFAULT_LAYERS = ['landuse', 'territories', 'activity', 'settlements', 'landmarks']
const GLYPH_FONTSTACK = 'OpenHistorical'
const GLYPH_RANGES = new Map([
  ['0-255', 'glyphs-0-255'],
  ['256-511', 'glyphs-256-511'],
  ['7680-7935', 'glyphs-7680-7935'],
])
const MAX_SEARCH_LENGTH = 100
const MAX_FEATURE_ID_LENGTH = 200

// A glyph range as MapLibre asks for it: 256 code points from a multiple of 256, up to U+FFFF.
function isGlyphRange(range) {
  const match = /^(\d{1,5})-(\d{1,5})$/.exec(String(range))
  if (!match) return false
  const first = Number(match[1])
  return first % 256 === 0 && first <= 65280 && Number(match[2]) === first + 255
}

// Orchestrates the worldwide atlas: verifies the installed resource, keeps the
// derived index fresh (building in a worker when needed), owns the query
// worker lifecycle, validates every request, and streams local glyph ranges.
// All heavy work happens off the main server thread.
export class WorldAtlasService {
  constructor(store, indexRoot, { atlasService = null } = {}) {
    this.store = store
    this.atlasService = atlasService
    this.indexStore = new WorldAtlasIndexStore(indexRoot)
    this.open = null
    this.opening = null
    this.buildFailure = null
    this.dirty = true
    this.installedKeyCache = null
    this.settlementPackAvailability = 'not-installed'
    // Recently drawn tiles, newest last, up to TILE_CACHE_BYTES (see tile()).
    this.tileCache = new Map()
    this.tileCacheBytes = 0
    // Concurrent identical in-flight tile requests coalesced onto one worker round-trip.
    this.tileInflight = new Map()
    // Cached symmetric realm continuity index loaded lazily from installed `wikidata-realms`.
    this.realmContinuityCache = null
  }

  rememberTile(key, tile) {
    const size = tile?.byteLength ?? 0
    if (size > TILE_CACHE_BYTES / 8) return
    const previous = this.tileCache.get(key)
    if (previous !== undefined) {
      this.tileCache.delete(key)
      this.tileCacheBytes -= previous?.byteLength ?? 0
    }
    this.tileCache.set(key, tile)
    this.tileCacheBytes += size
    for (const [oldest, value] of this.tileCache) {
      if (this.tileCacheBytes <= TILE_CACHE_BYTES) break
      this.tileCache.delete(oldest)
      this.tileCacheBytes -= value?.byteLength ?? 0
    }
  }

  markResourcesDirty() {
    this.dirty = true
  }

  markResourceDirty(resourceId) {
    if (!resourceId || WORLD_ATLAS_RESOURCE_IDS.has(resourceId)) {
      this.dirty = true
      this.buildFailure = null
    }
  }

  // True while another pack that feeds into the world-atlas index (or the prebuilt index pack
  // itself) is still queued, downloading, verifying, activating, or indexing in this store.
  // Used to coalesce reloads and avoid throwaway intermediate local builds during starter batches.
  hasPendingAtlasIndexInputs(excludeResourceId = null) {
    const jobs = this.store?.acquisitionJobs
    if (!(jobs instanceof Set) || jobs.size === 0) return false
    for (const id of jobs) {
      if (id === excludeResourceId) continue
      if (WORLD_ATLAS_INDEX_INPUT_RESOURCE_IDS.has(id)) return true
    }
    return false
  }

  async prebuiltIndexArchivePath() {
    try {
      const resource = findResourceDefinition(WORLD_ATLAS_INDEX_RESOURCE_ID)
      if (!resource) return null
      await this.store.requireServableState(resource)
      const manifest = await this.store.readActiveManifest(WORLD_ATLAS_INDEX_RESOURCE_ID)
      if (!manifest) return null
      const asset = resource.assets.find((candidate) => candidate.id === WORLD_ATLAS_INDEX_ASSET_ID)
      if (!asset) return null
      const directory = resolve(manifest.directory) + sep
      const filePath = resolve(manifest.directory, asset.name)
      if (!filePath.startsWith(directory)) return null
      return filePath
    } catch {
      return null
    }
  }

  // Kicks off prebuilt adoption (or background build) right when the last in-flight atlas
  // pack finishes activating, without waiting for the next UI status poll.
  async warmIndexIfReady({ excludeResourceId = null } = {}) {
    if (this.hasPendingAtlasIndexInputs(excludeResourceId)) return false
    try {
      const { paths, hashes, prebuiltArchivePath } = await this.installedAssets()
      const fingerprint = this.indexStore.fingerprintForAssets(hashes)
      if (this.open?.fingerprint === fingerprint) return true
      const readyPath = await this.indexStore.readyIndexPath(fingerprint)
      if (readyPath) return true
      this.startBackgroundBuild(paths, hashes, prebuiltArchivePath)
      return true
    } catch {
      return false
    }
  }

  async installedAssets() {
    const resource = findResourceDefinition(RESOURCE_ID)
    await this.store.requireServableState(resource)
    const manifest = await this.store.readActiveManifest(RESOURCE_ID)
    if (!manifest) throw resourceProblem('not-installed', 'The world history map is not installed.')
    const paths = {}
    const hashes = {}
    this.collectManifestAssets(resource, manifest, paths, hashes)
    let manifestKey = `${manifest.sourceVersion}:${manifest.installedAt}`

    // The landmark pack is optional: any unavailability (not installed, mid
    // acquisition, honest error state) simply leaves the starter sample in
    // charge. A pack state change flows into manifestKey so the open index is
    // re-evaluated, and into the hashes so the fingerprint forces a rebuild.
    try {
      const packResource = findResourceDefinition(LANDMARK_PACK_RESOURCE_ID)
      if (packResource) {
        await this.store.requireServableState(packResource)
        const packManifest = await this.store.readActiveManifest(LANDMARK_PACK_RESOURCE_ID)
        if (packManifest) {
          this.collectManifestAssets(packResource, packManifest, paths, hashes)
          manifestKey += `|${packManifest.sourceVersion}:${packManifest.installedAt}`
        }
      }
    } catch {
      manifestKey += '|no-landmark-pack'
    }

    // The environment pack follows the same optional contract: unavailable in
    // any way simply means empty biome and period land-use layers.
    try {
      const environmentResource = findResourceDefinition(ENVIRONMENT_PACK_RESOURCE_ID)
      if (environmentResource) {
        await this.store.requireServableState(environmentResource)
        const environmentManifest = await this.store.readActiveManifest(ENVIRONMENT_PACK_RESOURCE_ID)
        if (environmentManifest) {
          this.collectManifestAssets(environmentResource, environmentManifest, paths, hashes)
          manifestKey += `|${environmentManifest.sourceVersion}:${environmentManifest.installedAt}`
        }
      }
    } catch {
      manifestKey += '|no-environment-pack'
    }

    // The realm checks are optional too: the Wikidata realm facts let the index correct realm
    // names and ids, and the OpenHistoricalMap borders add the independent check of who held a
    // place when. Either changing rebuilds the index.
    for (const [resourceId, label] of [[WIKIDATA_REALMS_RESOURCE_ID, 'realm-facts'], [OHM_BOUNDARIES_RESOURCE_ID, 'ohm-boundaries']]) {
      try {
        const realmResource = findResourceDefinition(resourceId)
        if (!realmResource) continue
        await this.store.requireServableState(realmResource)
        const realmManifest = await this.store.readActiveManifest(resourceId)
        if (realmManifest) {
          this.collectManifestAssets(realmResource, realmManifest, paths, hashes)
          manifestKey += `|${label}:${realmManifest.sourceVersion}:${realmManifest.installedAt}`
        } else {
          manifestKey += `|no-${label}`
        }
      } catch {
        manifestKey += `|no-${label}`
      }
    }

    // Settlements are optional and must never make the core atlas unavailable.
    // Pleiades is also optional; when present, only its reviewed settlement
    // identities and period names join this index. Other Pleiades places remain
    // in the gazetteer path owned by AtlasService.
    let settlementPackInstalled = false
    let settlementPackAvailability = 'not-installed'
    try {
      const settlementResource = findResourceDefinition(SETTLEMENT_PACK_RESOURCE_ID)
      if (settlementResource) {
        await this.store.requireServableState(settlementResource)
        const settlementManifest = await this.store.readActiveManifest(SETTLEMENT_PACK_RESOURCE_ID)
        if (settlementManifest) {
          this.collectManifestAssets(settlementResource, settlementManifest, paths, hashes)
          manifestKey += `|${settlementManifest.sourceVersion}:${settlementManifest.installedAt}`
          settlementPackInstalled = true
          settlementPackAvailability = 'installed'
        }
      }
    } catch (error) {
      settlementPackAvailability = error?.resourceFailure?.code === 'not-installed' ? 'not-installed' : 'unavailable'
      manifestKey += `|settlement-pack:${settlementPackAvailability}`
    }
    this.settlementPackAvailability = settlementPackAvailability
    // The map ground (the historical-map resource's land) shapes realm coasts in the query
    // worker but never the index, so it changes when the worker reopens, not the fingerprint.
    try {
      const groundManifest = await this.store.readActiveManifest(HISTORICAL_MAP_RESOURCE_ID)
      manifestKey += groundManifest ? `|ground:${groundManifest.sourceVersion}:${groundManifest.installedAt}` : '|no-ground'
    } catch {
      manifestKey += '|no-ground'
    }
    if (settlementPackInstalled) {
      try {
        const historicalMapResource = findResourceDefinition(HISTORICAL_MAP_RESOURCE_ID)
        if (historicalMapResource) {
          await this.store.requireServableState(historicalMapResource)
          const historicalMapManifest = await this.store.readActiveManifest(HISTORICAL_MAP_RESOURCE_ID)
          if (historicalMapManifest) {
            this.collectManifestAssets(historicalMapResource, historicalMapManifest, paths, hashes, new Set(['pleiades']))
            manifestKey += `|pleiades:${historicalMapManifest.sourceVersion}:${historicalMapManifest.installedAt}`
          }
        }
      } catch {
        manifestKey += '|no-settlement-pleiades'
      }
    }
    const prebuiltArchivePath = await this.prebuiltIndexArchivePath()
    return { paths, hashes, manifestKey, settlementPackAvailability, prebuiltArchivePath }
  }

  collectManifestAssets(resource, manifest, paths, hashes, onlyAssetIds = null) {
    const integrity = new Map((manifest.validation?.integrity ?? []).map((row) => [row.assetId, row]))
    const installedIds = Array.isArray(manifest.assets)
      ? new Set(manifest.assets.map((asset) => asset?.id).filter(Boolean))
      : null
    const directory = resolve(manifest.directory) + sep
    for (const asset of resource.assets) {
      if (onlyAssetIds && !onlyAssetIds.has(asset.id)) continue
      if (installedIds && !installedIds.has(asset.id)) continue
      const path = resolve(manifest.directory, asset.name)
      if (!path.startsWith(directory)) throw resourceProblem('incompatible', 'An installed atlas asset path escapes managed storage.')
      paths[asset.id] = path
      hashes[asset.id] = integrity.get(asset.id)?.sha256 ?? asset.sha256
    }
  }

  // Resolves the ready runtime, kicking a background index build when needed.
  // Throws atlas-preparing while a build is running or companion atlas packs are
  // still downloading so callers stay calm instead of triggering rebuild storms.
  async ensureReady() {
    const { paths, hashes, manifestKey, prebuiltArchivePath } = await this.installedAssets()
    this.dirty = false
    this.installedKeyCache = manifestKey
    const fingerprint = this.indexStore.fingerprintForAssets(hashes)
    if (this.open && this.open.fingerprint === fingerprint) return this.open.runtime
    const readyPath = await this.indexStore.readyIndexPath(fingerprint)
    if (!readyPath) {
      if (this.hasPendingAtlasIndexInputs()) {
        throw requestProblem(503, 'atlas-preparing', 'Downloading companion map packs before preparing the offline map index.')
      }
      this.startBackgroundBuild(paths, hashes, prebuiltArchivePath)
      throw requestProblem(503, 'atlas-preparing', 'The world history map is being prepared. It will open on its own when ready.')
    }
    await this.openIndex(readyPath, fingerprint)
    return this.open.runtime
  }

  startBackgroundBuild(paths, hashes, prebuiltArchivePath = null) {
    if (this.indexStore.buildJob || this.buildFailure) return
    this.indexStore.ensureIndex({ assetPaths: paths, assetHashes: hashes, prebuiltArchivePath }).catch((error) => {
      this.buildFailure = error instanceof Error ? error.message : String(error)
    })
  }

  async openIndex(path, fingerprint) {
    if (this.open?.fingerprint === fingerprint) return
    // Opening waits for the installed land, so concurrent first requests share one opening
    // instead of each starting a query worker.
    if (this.opening?.fingerprint === fingerprint) return this.opening.promise
    const attempt = { fingerprint, promise: null }
    attempt.promise = (async () => {
      const previous = this.open
      this.open = null
      if (previous) await previous.runtime.close().catch(() => undefined)
      ensureRadiocarbonIntervalIndex(path)
      const coastLand = await this.coastLand()
      // A newer index started opening meanwhile: it owns the worker, so this attempt starts
      // none and its callers wait for that one instead.
      if (this.opening !== attempt) return this.opening?.promise
      this.open = { runtime: new WorldAtlasRuntime(path, { coastLand, workers: QUERY_WORKERS }), fingerprint, path }
      this.tileCache.clear()
      this.tileCacheBytes = 0
      for (const entry of this.tileInflight.values()) entry.controller.abort()
      this.tileInflight.clear()
    })().finally(() => {
      if (this.opening === attempt) this.opening = null
    })
    this.opening = attempt
    return attempt.promise
  }

  // The installed land realm coasts are carried to (1:10m land + minor islands when
  // installed, falling back to 1:50m land), or null without the map ground; realms then
  // keep their source edges and the map has no painted sea to trim them either.
  async coastLand() {
    if (typeof this.atlasService?.worldCoastLand === 'function') {
      const coastLand = await this.atlasService.worldCoastLand().catch(() => null)
      if (coastLand?.features?.length > 0) return coastLand
    }
    const physical = await this.atlasService?.worldPhysical().catch(() => null)
    return physical?.installed && physical.land.features.length > 0 ? physical.land : null
  }

  async closeIfResourceChanged() {
    if (!this.dirty || !this.open) return
    // While another atlas-index pack is mid-download/activation in a batch, keep serving
    // the currently open index calmly instead of tearing down workers mid-navigation.
    if (this.hasPendingAtlasIndexInputs()) return
    try {
      const { manifestKey } = await this.installedAssets()
      if (manifestKey === this.installedKeyCache) {
        this.dirty = false
        return
      }
    } catch {
      // Resource removed or unreadable: close the worker and let derived
      // indexes be rebuilt on a future install. Derived data is rebuildable,
      // so removal is always safe.
      const previous = this.open
      this.open = null
      if (previous) await previous.runtime.close().catch(() => undefined)
      await this.indexStore.removeAllIndexes()
      this.dirty = false
      return
    }
    const previous = this.open
    this.open = null
    if (previous) await previous.runtime.close().catch(() => undefined)
  }

  async status() {
    let installed = true
    let assets = null
    try {
      assets = await this.installedAssets()
    } catch {
      installed = false
    }
    const indexState = await this.indexStore.readState()
    if (!installed) {
      return {
        installed: false,
        ready: false,
        status: 'not-installed',
        message: 'Add the world history map to explore every year from 10,000 BCE to today.',
        yearDomain: { minimum: MINIMUM_INTERNAL_YEAR, maximum: maximumInternalYear() },
      }
    }
    const fingerprint = this.indexStore.fingerprintForAssets(assets.hashes)
    const matches = indexState.status === 'ready' && indexState.sourceFingerprint === fingerprint
    const waitingForBatch = !matches && !this.indexStore.buildJob && this.hasPendingAtlasIndexInputs()
    if (!matches && !waitingForBatch && !this.indexStore.buildJob && !this.buildFailure) {
      // Installed and no companion atlas packs are still downloading: begin adopting
      // the prebuilt index (or building locally) now so opening the atlas right after
      // installing finishes without another explicit action. A failed build in this
      // process stays failed instead of restarting on every two-second status poll.
      this.startBackgroundBuild(assets.paths, assets.hashes, assets.prebuiltArchivePath)
    }
    const liveBuild = Boolean(this.indexStore.buildJob)
    const preparing = waitingForBatch || liveBuild || (indexState.status === 'building' && !this.buildFailure)
    return {
      installed: true,
      ready: matches,
      status: matches ? 'ready' : preparing ? 'preparing' : 'failed',
      waitingForBatch,
      message: matches
        ? 'The world history map is ready.'
        : waitingForBatch
          ? 'Finishing map pack downloads before opening the atlas…'
          : preparing
            ? (indexState.progress?.message ?? 'Preparing world history map.')
            : 'The map could not be prepared. Try again.',
      progress: waitingForBatch
        ? { stage: 'waiting', message: 'Finishing map pack downloads before opening the atlas…' }
        : indexState.status === 'building'
          ? indexState.progress
          : null,
      counts: matches ? indexState.counts : null,
      builtAt: matches ? indexState.builtAt : null,
      failure: this.buildFailure ? { code: 'build-failed' } : indexState.failure ? { code: indexState.failure.code } : null,
      yearDomain: { minimum: MINIMUM_INTERNAL_YEAR, maximum: maximumInternalYear() },
    }
  }

  async meta() {
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const meta = await runtime.request('meta')
    return {
      ...meta,
      metadata: {
        ...meta.metadata,
        settlementPackAvailability: this.settlementPackAvailability,
      },
    }
  }

  async basemap() {
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return runtime.request('basemap')
  }

  // Requests validate their shape before touching resource state, so a
  // malformed request is always a plain 400 even when nothing is installed.
  async scene(searchParams, { signal } = {}) {
    const input = parseSceneRequest(searchParams)
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const scene = await runtime.request('scene', input, { signal })
    return this.enrichScene(scene, input)
  }

  async tile(layer, z, x, y, searchParams, { signal } = {}) {
    const input = parseWorldAtlasTileRequest(layer, z, x, y, searchParams)
    if (signal?.aborted) throw cancelledTileError()
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    if (signal?.aborted) throw cancelledTileError()
    // Recently drawn tiles answer at once when the reader scrubs back over the same years.
    const key = `${this.open?.fingerprint ?? ''}|${JSON.stringify(input)}`
    const cached = this.tileCache.get(key)
    if (cached !== undefined) {
      this.tileCache.delete(key)
      this.tileCache.set(key, cached)
      return cached
    }
    let inflight = this.tileInflight.get(key)
    if (!inflight) {
      const controller = new AbortController()
      const entry = { count: 0, controller, promise: null }
      entry.promise = runtime.request('tile', input, { signal: controller.signal })
        .then((tile) => {
          if (this.open?.runtime === runtime) this.rememberTile(key, tile)
          return tile
        })
        .catch((error) => {
          if (error?.worldAtlasFailure?.code === 'tile-too-large') {
            throw requestProblem(413, 'tile-too-large', 'This map tile is larger than the allowed size.')
          }
          throw error
        })
        .finally(() => {
          if (this.tileInflight.get(key) === entry) this.tileInflight.delete(key)
        })
      this.tileInflight.set(key, entry)
      inflight = entry
    }
    inflight.count += 1
    if (!signal) {
      try {
        return await inflight.promise
      } finally {
        inflight.count = Math.max(0, inflight.count - 1)
      }
    }
    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        inflight.count = Math.max(0, inflight.count - 1)
        if (inflight.count === 0) {
          if (this.tileInflight.get(key) === inflight) this.tileInflight.delete(key)
          inflight.controller.abort()
        }
        rejectPromise(cancelledTileError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      inflight.promise.then(
        (tile) => {
          if (settled) return
          settled = true
          cleanup()
          inflight.count = Math.max(0, inflight.count - 1)
          resolvePromise(tile)
        },
        (error) => {
          if (settled) return
          settled = true
          cleanup()
          inflight.count = Math.max(0, inflight.count - 1)
          rejectPromise(error)
        },
      )
    })
  }

  // Worldwide totals at a year, for the Browse pane's "N in view of M". The zoom
  // rides along only so the activity time window matches the scene the in-view
  // counts came from. With the ancient-places gazetteer installed its year-scoped
  // places join the landmark total the same way its pins join the landmark layer.
  async counts(searchParams, { signal } = {}) {
    const year = parseYear(searchParams)
    const { grain, offsetMs } = parseTimeSelection(searchParams, year)
    const zoom = Math.floor(requiredNumber(searchParams, 'zoom', 0, 18))
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const result = await runtime.request('counts', { year, zoom, grain, offsetMs }, { signal })
    const promotedPleiadesIds = this.atlasService
      ? new Set(await runtime.request('settlement-identity-values', { system: 'pleiades' }, { signal }))
      : new Set()
    const gazetteerPlaces = await this.atlasService?.gazetteerPlacesCount({ year, excludeIds: promotedPleiadesIds }) ?? 0
    if (gazetteerPlaces === 0) return result
    return {
      ...result,
      counts: { ...result.counts, landmarks: result.counts.landmarks + gazetteerPlaces },
    }
  }

  async search(searchParams, { signal } = {}) {
    const query = (searchParams.get('q') ?? '').trim()
    if (query.length < 2 || query.length > MAX_SEARCH_LENGTH) {
      throw requestProblem(400, 'invalid-shape', `Search needs between 2 and ${MAX_SEARCH_LENGTH} characters.`)
    }
    const year = parseYear(searchParams)
    const { grain, offsetMs } = parseTimeSelection(searchParams, year)
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const result = await runtime.request('search', { query, year, grain, offsetMs }, { signal })
    return this.enrichSearch(result, query, year)
  }

  // Whether the global search can find names on the map, and under which identity: the
  // fingerprint of the installed world index (every input's SHA-256 plus the build versions),
  // so a newly installed or removed companion pack -- settlements above all -- reads as new
  // names. 'preparing' while the index is being built (asking starts that build the same way
  // opening the atlas does), 'unavailable' when the map is not installed or its build failed.
  async mapNamesState() {
    try {
      await this.closeIfResourceChanged()
      await this.ensureReady()
      return this.open ? { status: 'ready', fingerprint: this.open.fingerprint } : { status: 'preparing' }
    } catch (error) {
      if (error?.requestProblem?.code === 'atlas-preparing') return { status: this.buildFailure ? 'unavailable' : 'preparing' }
      if (error?.resourceFailure) return { status: 'unavailable' }
      throw error
    }
  }

  // Every realm, country, city and landmark name in the installed world index, with the
  // years each applies (world-atlas-worker.mjs nameCatalog), and the fingerprint it was read
  // under. Null when the map is not ready to answer.
  async mapNames({ signal } = {}) {
    const state = await this.mapNamesState()
    const open = this.open
    if (state.status !== 'ready' || !open || open.fingerprint !== state.fingerprint) return null
    const catalog = await open.runtime.request('name-catalog', {}, { signal })
    return { fingerprint: state.fingerprint, ...catalog }
  }

  async biomeAt(searchParams, { signal } = {}) {
    const longitude = requiredNumber(searchParams, 'longitude', -180, 180)
    const latitude = requiredNumber(searchParams, 'latitude', -90, 90)
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const detail = await runtime.request('biome-at', { longitude, latitude }, { signal })
    if (!detail) throw requestProblem(404, 'not-found', 'No biome character is under that point.')
    return this.enrichFeature(detail)
  }

  // The realm holding most of the given points in a year (?year=-26&points=12.5,41.9;14.2,40.8).
  async realmAt(searchParams, { signal } = {}) {
    const year = Number(searchParams.get('year'))
    if (!Number.isSafeInteger(year)) throw requestProblem(400, 'invalid-shape', 'year must be a whole year.')
    const points = String(searchParams.get('points') ?? '').split(';').slice(0, 24)
      .map((pair) => pair.split(',').map(Number))
      .filter((pair) => pair.length === 2 && pair.every(Number.isFinite))
    if (points.length === 0) return { realm: null }
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return { realm: await runtime.request('realm-at', { year, points }, { signal }) }
  }

  // The realm drawn for these Wikidata items in a span of years, or null.
  async realmDrawnIn(query, { signal } = {}) {
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return runtime.request('realm-drawn-in', query, { signal })
  }

  // Chronological border snapshots, initial target, and active capitals across a reign span.
  async realmSnapshotsIn(query, { signal } = {}) {
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return runtime.request('realm-snapshots-in', query, { signal })
  }

  // Realms drawn under a name that contains `name` in a span of years: candidates to check.
  async realmsNamed(query, { signal } = {}) {
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return runtime.request('realms-named', query, { signal })
  }

  // The realms a point lies within in a year, among the realm identities given.
  async territoriesAt({ longitude, latitude, year, wikidataIds = [], seshatIds = [], sourceRecords = [] }, { signal } = {}) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || !Number.isSafeInteger(year)) return []
    if (wikidataIds.length === 0 && seshatIds.length === 0 && sourceRecords.length === 0) return []
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    return runtime.request('territories-at', { longitude, latitude, year, wikidataIds, seshatIds, sourceRecords }, { signal })
  }

  // Batched containing historical & modern realms/countries for up to 200 [lon, lat] points
  // across 1–2 years. Gracefully returns [] when world-history-atlas is not installed or still
  // preparing — never throws or blocks an entity journey.
  async pointRealms({ years = [2020], points = [] } = {}, { signal } = {}) {
    if (!Array.isArray(points) || points.length === 0) return []
    const slicedPoints = points.slice(0, 200)
    const hasFinitePoint = slicedPoints.some(
      (pair) => Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])),
    )
    if (!hasFinitePoint) return []
    const validYears = [...new Set(
      (Array.isArray(years) ? years : [2020]).map(Number).filter(Number.isSafeInteger),
    )].slice(0, 4)
    try {
      await this.closeIfResourceChanged()
      const runtime = await this.ensureReady()
      return await runtime.request(
        'point-realms',
        { years: validYears.length > 0 ? validYears : [2020], points: slicedPoints },
        { signal },
      )
    } catch {
      return []
    }
  }

  // Batched era-accurate positioning for broad country/region places across up to 4 historical
  // years (< 1900). Gracefully returns [] when world-history-atlas is not installed or still
  // preparing — never throws or blocks an entity journey.
  async historicalPlacePositions({ years = [], places = [] } = {}, { signal } = {}) {
    if (!Array.isArray(places) || places.length === 0) return []
    const validYears = [...new Set(
      (Array.isArray(years) ? years : []).map(Number).filter((year) => Number.isSafeInteger(year) && year < 1900),
    )].slice(0, 4)
    if (validYears.length === 0) return []
    const validPlaces = places
      .slice(0, 100)
      .filter((entry) => (
        entry
        && typeof entry.key === 'string'
        && entry.key.trim().length > 0
        && typeof entry.label === 'string'
        && entry.label.trim().length > 0
        && (entry.spatialRole === 'country' || entry.spatialRole === 'region')
        && Array.isArray(entry.point)
        && entry.point.length >= 2
        && Number.isFinite(Number(entry.point[0]))
        && Number.isFinite(Number(entry.point[1]))
      ))
      .map((entry) => ({
        key: entry.key.trim(),
        label: entry.label.trim(),
        qid: typeof entry.qid === 'string' && entry.qid.trim() ? entry.qid.trim() : null,
        point: [Number(entry.point[0]), Number(entry.point[1])],
        spatialRole: entry.spatialRole,
      }))
    if (validPlaces.length === 0) return []
    try {
      await this.closeIfResourceChanged()
      const runtime = await this.ensureReady()
      return await runtime.request(
        'historical-place-positions',
        { years: validYears, places: validPlaces },
        { signal },
      )
    } catch {
      return []
    }
  }

  async feature(featureId, searchParamsOrOptions = new URLSearchParams(), options = {}) {
    const id = String(featureId ?? '').trim()
    if (!id || id.length > MAX_FEATURE_ID_LENGTH) throw requestProblem(400, 'invalid-shape', 'A map feature id is required.')
    const searchParams = searchParamsOrOptions instanceof URLSearchParams
      ? searchParamsOrOptions
      : new URLSearchParams()
    const signal = searchParamsOrOptions instanceof URLSearchParams
      ? options.signal
      : searchParamsOrOptions?.signal
    if (id.startsWith('pleiades:')) {
      const detail = await this.atlasService?.gazetteerPlaceDetail(id.slice('pleiades:'.length))
      if (!detail) throw requestProblem(404, 'not-found', 'That map feature is not available.')
      return detail
    }
    let time = null
    if (id.startsWith('settlement:')) {
      const year = parseYear(searchParams)
      time = { year, ...parseTimeSelection(searchParams, year) }
    }
    await this.closeIfResourceChanged()
    const runtime = await this.ensureReady()
    const detail = await runtime.request('feature', { featureId: id, ...time }, { signal })
    if (!detail) throw requestProblem(404, 'not-found', 'That map feature is not available.')
    return this.enrichFeature(detail)
  }

  async enrichScene(scene, input) {
    if (!this.atlasService || !input.layers.includes('landmarks')) return scene
    let extra = await this.atlasService.gazetteerPlacesInView({
      year: input.year,
      viewport: input.viewport,
      limit: GAZETTEER_LIMIT_BY_ZOOM[input.zoom] ?? 200,
    })
    extra = await this.withoutPromotedPleiades(extra)
    if (extra.length === 0) return scene
    const landmarks = mergePlaceFeatures(scene.layers.landmarks.features, extra)
    if (landmarks.length === scene.layers.landmarks.features.length) return scene
    const credits = scene.credits.some((credit) => credit.id === 'pleiades')
      ? scene.credits
      : [...scene.credits, PLEIADES_SCENE_CREDIT].sort((first, second) => first.label.localeCompare(second.label))
    return {
      ...scene,
      layers: { ...scene.layers, landmarks: { type: 'FeatureCollection', features: landmarks } },
      counts: { ...scene.counts, landmarks: landmarks.length },
      credits,
    }
  }

  async enrichSearch(result, query, year) {
    if (!this.atlasService) return result
    const extra = await this.withoutPromotedPleiades(await this.atlasService.searchGazetteer(query, year))
    if (extra.length === 0) return result
    const seen = new Set(result.results.map((entry) => entry.id))
    const merged = [...result.results]
    for (const entry of extra) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      merged.push(entry)
      if (merged.length >= 50) break
    }
    return { ...result, results: merged }
  }

  async #realmContinuityIndex() {
    try {
      const { paths } = await this.installedAssets()
      const filePath = paths[WIKIDATA_REALMS_ASSET_ID]
      if (!filePath) return null
      const info = await stat(filePath)
      const stamp = `${filePath}:${info.mtimeMs}:${info.size}`
      if (this.realmContinuityCache?.stamp === stamp) return this.realmContinuityCache.index
      const facts = JSON.parse(await readFile(filePath, 'utf8'))
      const index = buildRealmContinuityIndex(facts)
      this.realmContinuityCache = { stamp, index }
      return index
    } catch {
      return null
    }
  }

  async #enrichRealmContinuity(detail) {
    if (detail.kind !== 'territory' || !this.open?.runtime) return detail
    const wikidataId = detail.identifiers?.wikidata
      ?? detail.links?.wikidata?.match(/\/(Q\d+)$/u)?.[1]
      ?? null
    if (!wikidataId) return detail
    const index = await this.#realmContinuityIndex()
    if (!index) return detail
    const candidates = collectContinuityCandidateIds(index, wikidataId)
    if (candidates.length === 0) return detail
    const startYear = detail.historicalLifespan?.startYear ?? detail.lifespan?.startYear ?? detail.time?.startYear ?? null
    const endYear = detail.historicalLifespan?.endYear ?? detail.lifespan?.endYear ?? detail.time?.endYear ?? null
    const referenceYear = Number.isSafeInteger(endYear) ? endYear : (Number.isSafeInteger(startYear) ? startYear : null)
    const candidateHints = collectContinuityCandidateHints(index, wikidataId, { startYear, endYear })
    let centroid = null
    const rawBox = detail.frameBbox ?? detail.bbox
    if (Array.isArray(rawBox) && rawBox.length === 4 && rawBox.every(Number.isFinite)) {
      centroid = [(rawBox[0] + rawBox[2]) / 2, (rawBox[1] + rawBox[3]) / 2]
    } else if (detail.geometry) {
      try {
        const bounds = geometryBounds(detail.geometry)
        if (Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)) {
          centroid = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2]
        }
      } catch {
        centroid = null
      }
    }
    const fallbackPoints = (detail.related?.places ?? [])
      .filter((place) => Number.isFinite(place?.longitude) && Number.isFinite(place?.latitude))
      .slice(0, 12)
      .map((place) => [place.longitude, place.latitude])
    if (centroid) fallbackPoints.push(centroid)
    let mapped = {}
    try {
      mapped = await this.open.runtime.request('realms-by-wikidata-ids', {
        wikidataIds: candidates,
        referenceYear,
        candidates: candidateHints,
        fallbackPoints,
        excludeWikidataId: wikidataId,
      })
    } catch {
      mapped = {}
    }
    const { precededBy, succeededBy } = buildRealmContinuityRelated(index, wikidataId, mapped, {
      startYear,
      endYear,
      longitude: centroid?.[0] ?? null,
      latitude: centroid?.[1] ?? null,
    })
    if (precededBy.length === 0 && succeededBy.length === 0) return detail
    return {
      ...detail,
      related: {
        ...(detail.related ?? {}),
        ...(precededBy.length > 0 ? { precededBy } : {}),
        ...(succeededBy.length > 0 ? { succeededBy } : {}),
      },
    }
  }

  async enrichFeature(detail) {
    let enriched = detail.kind === 'territory' ? await this.#enrichRealmContinuity(detail) : detail
    if (!this.atlasService || enriched.kind !== 'territory' || !enriched.geometry) return enriched
    const midYear = Number.isFinite(enriched.time?.startYear) && Number.isFinite(enriched.time?.endYear)
      ? Math.round((enriched.time.startYear + enriched.time.endYear) / 2)
      : enriched.time?.startYear ?? enriched.time?.endYear
    if (!Number.isFinite(midYear)) return enriched
    let viewport
    try {
      const bounds = geometryBounds(enriched.geometry)
      viewport = {
        west: bounds[0],
        south: bounds[1],
        east: bounds[2],
        north: bounds[3],
        crossesAntimeridian: bounds[0] > bounds[2],
      }
    } catch {
      return enriched
    }
    const extra = await this.withoutPromotedPleiades(await this.atlasService.gazetteerPlacesInView({
      year: midYear,
      viewport,
      limit: RELATED_GAZETTEER_LIMIT,
    }))
    if (extra.length === 0) return enriched
    const existing = enriched.related?.places ?? []
    const places = [...existing]
    for (const feature of extra) {
      const item = gazetteerRelatedItem(feature)
      if (places.some((place) => place.id === item.id)) continue
      places.push(item)
    }
    enriched = {
      ...enriched,
      related: { ...enriched.related, places },
      credits: mergeFeatureCredits(enriched),
    }
    return enriched
  }

  async withoutPromotedPleiades(entries) {
    if (!Array.isArray(entries) || entries.length === 0 || !this.open?.runtime) return entries ?? []
    const ids = entries
      .map((entry) => String(entry?.id ?? ''))
      .filter((id) => id.startsWith('pleiades:'))
      .map((id) => id.slice('pleiades:'.length))
    if (ids.length === 0) return entries
    const promoted = new Set(await this.open.runtime.request('settlement-matches', { system: 'pleiades', values: ids }))
    return entries.filter((entry) => {
      const id = String(entry?.id ?? '')
      return !id.startsWith('pleiades:') || !promoted.has(id.slice('pleiades:'.length))
    })
  }

  // Streams a local glyph range for the map's lettering. A well-formed range the installed
  // lettering does not include (curly quotes, dashes, "ș") resolves to null: the font has no
  // glyphs there, and the server answers with an empty range so the map leaves out just those
  // characters. A missing range would instead make MapLibre drop every label and mark in each
  // tile that holds such a name.
  async openGlyphRange(fontstack, range) {
    if (fontstack !== GLYPH_FONTSTACK || !isGlyphRange(range)) throw requestProblem(404, 'not-found', 'That map lettering range is not available locally.')
    const assetId = GLYPH_RANGES.get(range)
    if (!assetId) return null
    return this.store.openVerifiedInstalledAsset(RESOURCE_ID, assetId)
  }

  async close() {
    // An opening still in flight would otherwise leave its worker running after close.
    await this.opening?.promise.catch(() => undefined)
    for (const entry of this.tileInflight.values()) entry.controller.abort()
    this.tileInflight.clear()
    const previous = this.open
    this.open = null
    if (previous) await previous.runtime.close().catch(() => undefined)
  }
}

export function parseSceneRequest(searchParams) {
  const year = parseYear(searchParams)
  const west = requiredNumber(searchParams, 'west', -180, 180)
  const south = requiredNumber(searchParams, 'south', -90, 90)
  const east = requiredNumber(searchParams, 'east', -180, 180)
  const north = requiredNumber(searchParams, 'north', -90, 90)
  if (south >= north) throw requestProblem(400, 'invalid-shape', 'south must be less than north.')
  if (west === east) throw requestProblem(400, 'invalid-shape', 'west and east must describe a non-empty longitude span.')
  const zoomRaw = requiredNumber(searchParams, 'zoom', 0, 18)
  const layers = parseLayers(searchParams)
  const { grain, offsetMs } = parseTimeSelection(searchParams, year)
  return {
    year,
    grain,
    offsetMs,
    viewport: { west, south, east, north, crossesAntimeridian: west > east },
    zoom: Math.floor(zoomRaw),
    layers,
  }
}

function parseYear(searchParams) {
  const raw = searchParams.get('year')
  if (raw === null || !/^-?\d+$/.test(raw)) throw requestProblem(400, 'invalid-shape', 'year must be an integer.')
  const year = Number(raw)
  if (!isValidInternalYear(year)) {
    throw requestProblem(400, 'invalid-shape', `year must be between ${MINIMUM_INTERNAL_YEAR} and ${maximumInternalYear()}.`)
  }
  return year
}

function requiredNumber(searchParams, name, min, max) {
  const raw = searchParams.get(name)
  if (raw === null || raw.trim() === '') throw requestProblem(400, 'invalid-shape', `${name} is required.`)
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max) {
    throw requestProblem(400, 'invalid-shape', `${name} must be between ${min} and ${max}.`)
  }
  return value
}

function parseLayers(searchParams) {
  const raw = searchParams.has('layers') ? (searchParams.get('layers') ?? '') : DEFAULT_LAYERS.join(',')
  const layers = [...new Set(raw.split(',').map((part) => part.trim()).filter(Boolean))]
  const unknown = layers.filter((layer) => !ALLOWED_LAYERS.has(layer))
  if (unknown.length) throw requestProblem(400, 'invalid-shape', `Unknown layer: ${unknown.join(', ')}.`)
  return layers
}

function requestProblem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function cancelledTileError() {
  const error = new Error('The request was cancelled.')
  error.worldAtlasFailure = { code: 'cancelled', message: 'The request was cancelled.' }
  return error
}

function resourceProblem(code, message) {
  const error = new Error(message)
  error.resourceFailure = { code, message }
  return error
}

function mergePlaceFeatures(existing, extra) {
  const merged = [...existing]
  for (const feature of extra) {
    if (merged.some((entry) => entry.id === feature.id)) continue
    merged.push(feature)
  }
  return merged
}

function mergeFeatureCredits(detail) {
  const credits = [...(detail.credits ?? (detail.credit ? [detail.credit] : []))]
  if (credits.some((credit) => credit.id === 'pleiades')) return credits
  return [...credits, { ...PLEIADES_SCENE_CREDIT, retrievedAt: 'Pleiades 4.1', metadata: {} }]
}
