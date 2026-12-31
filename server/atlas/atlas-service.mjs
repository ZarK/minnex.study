// Integration layer for the historical atlas (docs/spec.md 6.4, 7.6): wires the four pure
// dependency-free parsers (natural-earth, pleiades, bible-geography, odyssey-annotations) to the
// installed resources via ResourceStore, memoizes parsed data by the active manifest's
// sourceVersion (mirroring CorpusService), and exposes corpus-neutral atlas queries. Coordinates
// for Bible/Odyssey places that link into Pleiades are resolved from the cached Pleiades GIS
// index rather than re-streaming the 200MB tarball per lookup. A place with no installed
// coordinates is returned with a null geometry and an explicit reason -- never an invented point.

import { maxNumber, minNumber } from '../array-safe.mjs'
import { readTarGzipEntries } from '../archive.mjs'
import { getCorpusEntry, getWorkCorpusEntry, listDynamicCorpusEntries } from '../corpus/corpus-registry.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../resource-catalog.mjs'
import { parseNaturalEarthLayer } from './natural-earth.mjs'
import { buildLakeLabels, buildMarineLabels, buildRiverLabels } from './world/named-waters.mjs'
import {
  WORLD_PHYSICAL_TILE_LAYERS,
  createWorldSeaTiles,
  parseWorldSeaTileRequest,
} from './world/world-sea-tiles.mjs'
import { SOURCED_FJORD_LABELS } from './world/sourced-fjord-names.mjs'
import { parsePleiadesGisCsvs } from './pleiades.mjs'
import { parseOpenBibleAncient, indexByEntityId, indexByOsis, parseSources, placesForTipnrEntity } from './bible-geography.mjs'
import {
  BIBLE_DEUTEROCANON_RESOURCE_IDS,
  buildBibleDeuterocanonPlaceIndex,
  buildInstalledBibleDeuterocanonSemantics,
  mergeBibleDeuterocanonPlaceIndex,
} from '../graph/bible-deuterocanon-semantics.mjs'
import { parseAllBooks } from './odyssey-annotations.mjs'
import { buildEddaPlaceIndex } from './edda-places.mjs'
import * as poeticEddaAdapter from '../corpus/poetic-edda-adapter.mjs'
import * as proseEddaAdapter from '../corpus/prose-edda-adapter.mjs'
import { buildRiverGeometryIndex, buildThreeMusketeersPlaceIndex, VALID_SPATIAL_ROLES } from './three-musketeers-places.mjs'
import { historicalLiteratureAdapter } from '../corpus/historical-literature-adapter.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../corpus/historical-literature-works.mjs'
import { namePackAssetOf } from '../corpus/work-names.mjs'
import { HEIMSKRINGLA_PLACES, HEIMSKRINGLA_RESOURCE_ID, HEIMSKRINGLA_WORK_ID } from '../corpus/heimskringla-names.mjs'
import { THREE_MUSKETEERS_PLACES } from '../corpus/three-musketeers-names.mjs'
import { THREE_MUSKETEERS_RESOURCE_ID, THREE_MUSKETEERS_WORK_ID, readThreeMusketeersEdition, readWorkEdition } from '../corpus/three-musketeers-edition.mjs'

const NATURAL_EARTH_LAYERS = [
  { id: 'ocean', label: 'Ocean', geometryKind: 'polygon' },
  { id: 'land', label: 'Land', geometryKind: 'polygon' },
  { id: 'lakes', label: 'Lakes', geometryKind: 'polygon' },
  { id: 'coastline', label: 'Coastline', geometryKind: 'line' },
  { id: 'rivers', label: 'Rivers', geometryKind: 'line' },
]

const PHYSICAL_GROUND_ASSETS = [
  { assetId: 'land', geometryType: 'Polygon' },
  { assetId: 'coastline', geometryType: 'MultiLineString' },
  { assetId: 'lakes', geometryType: 'Polygon' },
  { assetId: 'rivers', geometryType: 'MultiLineString' },
]

function emptyPhysicalCollection() {
  return { type: 'FeatureCollection', features: [] }
}

function emptyWorldPhysical() {
  return {
    installed: false,
    land: emptyPhysicalCollection(),
    coastline: emptyPhysicalCollection(),
    lakes: emptyPhysicalCollection(),
    rivers: emptyPhysicalCollection(),
    marineLabels: emptyPhysicalCollection(),
    lakeLabels: emptyPhysicalCollection(),
    riverLabels: emptyPhysicalCollection(),
    credit: null,
  }
}

// The open sea's tiles for one installed version of the map ground.
function worldSeaTileTemplate(sourceVersion) {
  return `/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=${encodeURIComponent(sourceVersion)}`
}

function cleanDbfName(value) {
  if (typeof value !== 'string') return null
  return value.replace(/\0+$/g, '')
}

// Converts an ESRI Shapefile Polygon record's flat ring list into individual [outer, ...holes]
// GeoJSON Polygon coordinate arrays so 1:10m multi-landmass records (such as ne_10m_land and
// ne_10m_lakes) keep every landmass as an outer ring and nest true holes (such as the Caspian
// Sea or lake islands) strictly inside their enclosing outer ring.
function assemblePolygonRings(sourceRings) {
  if (!Array.isArray(sourceRings) || sourceRings.length === 0) return []
  if (sourceRings.length === 1) {
    return sourceRings[0].length >= 4 ? [[sourceRings[0]]] : []
  }
  const rings = []
  for (const ring of sourceRings) {
    if (!Array.isArray(ring) || ring.length < 4) continue
    const area = Math.abs(polygonRingSignedArea(ring))
    if (area <= 0) continue
    rings.push({ ring, bounds: polygonRingBounds(ring), area, parent: null, depth: 0 })
  }
  if (rings.length === 0) return []
  if (rings.length === 1) return [[rings[0].ring]]

  rings.sort((left, right) => right.area - left.area)
  for (let index = 1; index < rings.length; index += 1) {
    const ring = rings[index]
    const probe = ring.ring[0]
    let smallestParent = null
    for (let candidateIndex = 0; candidateIndex < index; candidateIndex += 1) {
      const candidate = rings[candidateIndex]
      if (candidate.bounds[0] > ring.bounds[0] || candidate.bounds[2] < ring.bounds[2]
        || candidate.bounds[1] > ring.bounds[1] || candidate.bounds[3] < ring.bounds[3]) continue
      if (pointInPolygonRing(probe, candidate.ring)) {
        if (!smallestParent || candidate.area < smallestParent.area) smallestParent = candidate
      }
    }
    if (smallestParent) {
      ring.parent = smallestParent
      ring.depth = smallestParent.depth + 1
    }
  }

  const polygons = []
  for (const exterior of rings) {
    if (exterior.depth % 2 !== 0) continue
    const holes = rings
      .filter((candidate) => candidate.parent === exterior && candidate.depth % 2 === 1)
      .map((hole) => hole.ring)
    polygons.push([exterior.ring, ...holes])
  }
  return polygons
}

function polygonRingSignedArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}

function polygonRingBounds(ring) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}

function pointInPolygonRing([px, py], ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[previous]
    if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) inside = !inside
  }
  return inside
}

// Physical GeoJSON copies only name and scalerank — never admin identifiers from a
// country shapefile — so land cannot grow tint seams or borrowed borders.
function physicalCollection(parsed, geometryType, { defaultScalerank = 9, startId = 0 } = {}) {
  const features = []
  let nextId = startId
  for (const feature of parsed.features) {
    const name = cleanDbfName(feature.properties.name ?? feature.properties.NAME)
    const scalerank = typeof feature.properties.scalerank === 'number'
      ? feature.properties.scalerank
      : defaultScalerank
    if (geometryType === 'Polygon') {
      for (const coordinates of assemblePolygonRings(feature.geometry)) {
        features.push({
          type: 'Feature',
          id: nextId++,
          geometry: { type: 'Polygon', coordinates },
          properties: { name, scalerank },
        })
      }
      continue
    }
    features.push({
      type: 'Feature',
      id: nextId++,
      geometry: { type: geometryType, coordinates: feature.geometry },
      properties: { name, scalerank },
    })
  }
  return { type: 'FeatureCollection', features }
}

function manifestHasAsset(manifest, assetId) {
  return Array.isArray(manifest?.assets) && manifest.assets.some((asset) => asset?.id === assetId)
}

const PLEIADES_GIS_MATCH = /\/data\/gis\/(places|location_points|location_linestrings|location_polygons|names)\.csv$/
const OPENBIBLE_MEMBER_MATCH = /\/data\/(ancient|source)\.jsonl$/

const historicalLiteratureWork = (workId) => HISTORICAL_LITERATURE_WORKS.find((work) => work.id === workId) ?? null
// The resource of a Work whose edition carries a names pack, or null.
function namePackResourceOf(workId) {
  const resourceId = historicalLiteratureWork(workId)?.editions[0].resourceId
  return resourceId && namePackAssetOf(findResourceDefinition(resourceId)) ? resourceId : null
}

export class AtlasService {
  constructor(resourceStore) {
    this.resourceStore = resourceStore
    // Each cache entry is keyed by the resource's active sourceVersion; a re-install (new
    // version) changes the key and transparently invalidates the memoized parse.
    this.cache = new Map()
    // The facade a corpus registry entry's optional `places` hook receives
    // (server/corpus/corpus-registry.mjs): memoized readers over the installed place
    // SOURCES this service owns, named by resource rather than corpus. A future corpus
    // whose places need a new installed source extends this facade alongside its own
    // resource parser; a corpus with no `places` hook resolves no places at all.
    this.installedPlaceSources = {
      resourceStore: this.resourceStore,
      openBiblePlaces: () => this.#bibleIndex(),
      odysseyAnnotationBooks: () => this.#odysseyBooks(),
      locateAnnotations: (annotations) => this.#withCoordinates(annotations),
      eddaPlaces: (corpusId) => this.#eddaPlaces(corpusId),
      threeMusketeersPlaces: () => this.#threeMusketeersPlaces(),
      heimskringlaPlaces: () => this.#heimskringlaPlaces(),
      generatedPlaces: (workId) => this.#generatedPlaces(workId),
    }
  }

  async #versioned(resourceId, assetId, build) {
    const manifest = await this.resourceStore.readActiveManifest(resourceId)
    if (!manifest) return null
    const key = `${resourceId}:${manifest.sourceVersion}:${assetId}`
    if (!this.cache.has(key)) {
      // Single-flight: cache the in-flight PROMISE so concurrent first requests share one parse
      // of a large installed archive (the Pleiades stream alone is ~15s) instead of each running
      // it. A failed build is uncached so the next request retries rather than pinning the
      // failure; the rejection still propagates to every waiting caller (mirrors GraphService).
      const buildPromise = build(manifest)
      this.cache.set(key, buildPromise)
      buildPromise.catch(() => {
        if (this.cache.get(key) === buildPromise) this.cache.delete(key)
      })
    }
    return this.cache.get(key)
  }

  async #multiVersioned(resourceIds, assetId, build) {
    const manifests = await Promise.all(resourceIds.map(async (resourceId) => {
      const manifest = await this.resourceStore.readActiveManifest(resourceId).catch(() => null)
      return manifest ? { resourceId, sourceVersion: manifest.sourceVersion } : null
    }))
    const installed = manifests.filter(Boolean)
    if (installed.length === 0) return null
    const key = `multi:${assetId}:${installed.map(({ resourceId, sourceVersion }) => `${resourceId}@${sourceVersion}`).join('+')}`
    if (!this.cache.has(key)) {
      const buildPromise = build()
      this.cache.set(key, buildPromise)
      buildPromise.catch(() => {
        if (this.cache.get(key) === buildPromise) this.cache.delete(key)
      })
    }
    return this.cache.get(key)
  }

  #isInstalled(resourceId) {
    return this.resourceStore.readActiveManifest(resourceId).then((m) => Boolean(m)).catch(() => false)
  }

  // ---- Natural Earth base layers (offline geography) ---------------------------------------

  async baseLayers() {
    const layers = []
    for (const layer of NATURAL_EARTH_LAYERS) {
      const parsed = await this.#versioned('historical-map', layer.id, async () => {
        const { bytes } = await this.resourceStore.readInstalledAsset('historical-map', layer.id)
        return parseNaturalEarthLayer(bytes)
      }).catch(() => null)
      if (!parsed) continue
      layers.push({
        id: layer.id,
        label: layer.label,
        geometryKind: layer.geometryKind,
        features: parsed.features,
        source: { id: 'natural-earth', label: 'Natural Earth', kind: 'physical geography', rights: 'public domain' },
      })
    }
    return layers
  }

  // ---- Worldwide physical ground (land, coastline, lakes, rivers) ---------------------------

  // The parchment ground draws installed Natural Earth physical geometry: land and coastline
  // with no admin identity, lakes as fills, rivers as lines whose prominence follows the
  // source's own `scalerank` (lower rank = a more important river drawn wider). Serves an
  // honest absence — `installed: false` with empty collections — when the historical-map
  // resource is not installed, so the map never substitutes country polygons for land.
  async worldPhysical() {
    const payload = await this.#worldPhysicalPayload().catch(() => null)
    if (!payload) {
      return emptyWorldPhysical()
    }
    const tileUrl = worldSeaTileTemplate(payload.credit.version)
    return {
      installed: true,
      land: payload.collections.land,
      coastline: payload.collections.coastline,
      lakes: payload.collections.lakes,
      rivers: payload.collections.rivers,
      marineLabels: payload.marineLabels,
      lakeLabels: payload.lakeLabels,
      riverLabels: payload.riverLabels,
      // The open sea, land, coastline, and lakes are served together as exact-parity vector
      // tiles from the highest installed resolution (1:10m when installed, 1:50m fallback).
      seaTiles: tileUrl,
      physicalTiles: tileUrl,
      physicalTileLayers: WORLD_PHYSICAL_TILE_LAYERS,
      resolution: payload.resolution,
      lakesResolution: payload.lakesResolution,
      credit: payload.credit,
    }
  }

  // Full-resolution installed land (1:10m land + minor islands when installed, falling back
  // cleanly to 1:50m land) for server-side coastal snapping in world-realm-coasts.mjs.
  async worldCoastLand() {
    const payload = await this.#worldPhysicalPayload().catch(() => null)
    if (!payload || payload.tileLand.features.length === 0) return null
    return payload.tileLand
  }

  // Where the open sea's tiles are, from the installed manifest alone, so the map can paint
  // the sea in its first frames, together with the realm fills it trims, long before the
  // physical ground payload has arrived. Asking also starts cutting the sea in the
  // background, so the first tiles do not wait for it.
  async worldSea() {
    const manifest = await this.resourceStore.readActiveManifest('historical-map').catch(() => null)
    if (!manifest) return { installed: false }
    this.#worldSeaTiles().catch(() => undefined)
    const tiles = worldSeaTileTemplate(manifest.sourceVersion)
    if (!Array.isArray(manifest.assets)) return { installed: true, tiles }
    return {
      installed: true,
      tiles,
      layers: WORLD_PHYSICAL_TILE_LAYERS,
      resolution: manifestHasAsset(manifest, 'land-10m') ? '10m' : '50m',
      lakesResolution: manifestHasAsset(manifest, 'lakes-10m') ? '10m' : '50m',
    }
  }

  // One tile of the open sea + exact-parity physical layers (world-sea-tiles.mjs): sea, land,
  // coastline, lakes, and lakes-line cut from the highest installed resolution.
  async worldSeaTile(zRaw, xRaw, yRaw) {
    const { z, x, y } = parseWorldSeaTileRequest(zRaw, xRaw, yRaw)
    const sea = await this.#worldSeaTiles()
    if (!sea) {
      const error = new Error('The world map ground is not installed.')
      error.code = 'not-installed'
      throw error
    }
    return sea.tile(z, x, y)
  }

  #worldSeaTiles() {
    return this.#versioned('historical-map', 'world-sea', async () => {
      const payload = await this.#worldPhysicalPayload()
      return createWorldSeaTiles(payload.tileLand, { lakes: payload.tileLakes })
    })
  }

  #parsedRivers() {
    return this.#versioned('historical-map', 'rivers-parsed', async () => {
      const { bytes } = await this.resourceStore.readInstalledAsset('historical-map', 'rivers')
      return parseNaturalEarthLayer(bytes)
    })
  }

  async #riverGeometries() {
    const index = await this.#versioned('historical-map', 'river-geometries', async () => {
      const parsed = await this.#parsedRivers()
      return parsed ? buildRiverGeometryIndex(parsed) : null
    }).catch(() => null)
    return index && index.size > 0 ? index : null
  }

  #worldPhysicalPayload() {
    return this.#versioned('historical-map', 'world-physical', async (manifest) => {
      const hasManifestAssets = Array.isArray(manifest?.assets)
      const shouldReadOptional = (assetId) => (hasManifestAssets ? manifestHasAsset(manifest, assetId) : true)
      const parsedByAsset = {}
      const collections = Object.fromEntries(await Promise.all(PHYSICAL_GROUND_ASSETS.map(async ({ assetId, geometryType }) => {
        const parsed = assetId === 'rivers'
          ? await this.#parsedRivers()
          : parseNaturalEarthLayer((await this.resourceStore.readInstalledAsset('historical-map', assetId)).bytes)
        parsedByAsset[assetId] = parsed
        return [assetId, physicalCollection(parsed, geometryType)]
      })))
      const marineLabels = shouldReadOptional('marine')
        ? await this.#optionalNamedWaterAsset('marine', (parsed) => buildMarineLabels(parsed.features))
        : null
      const parsedLakes10m = shouldReadOptional('lakes-10m')
        ? await this.#optionalNaturalEarthAsset('lakes-10m')
        : null
      const lakes10mCollection = parsedLakes10m ? physicalCollection(parsedLakes10m, 'Polygon') : null
      if (lakes10mCollection) collections.lakes = lakes10mCollection
      const lakeLabels = parsedLakes10m
        ? { type: 'FeatureCollection', features: buildLakeLabels(parsedLakes10m.features) }
        : { type: 'FeatureCollection', features: buildLakeLabels(parsedByAsset.lakes.features) }

      // Prefer 1:10m land + minor islands for the exact-parity MVT physical tiles and for
      // coastal realm extension (world-realm-coasts.mjs), falling back cleanly to 1:50m land
      // on predecessor installs. Keep GeoJSON land/coastline compact at 1:50m so the browser
      // never has to download a multi-dozen-megabyte raw 10m GeoJSON blob.
      const parsedLand10m = manifestHasAsset(manifest, 'land-10m')
        ? await this.#optionalNaturalEarthAsset('land-10m')
        : null
      const parsedMinorIslands10m = parsedLand10m && manifestHasAsset(manifest, 'minor-islands-10m')
        ? await this.#optionalNaturalEarthAsset('minor-islands-10m')
        : null
      let tileLand = collections.land
      if (parsedLand10m) {
        const mainLand = physicalCollection(parsedLand10m, 'Polygon', { defaultScalerank: 0 })
        const minorIslands = parsedMinorIslands10m
          ? physicalCollection(parsedMinorIslands10m, 'Polygon', { defaultScalerank: 7, startId: mainLand.features.length })
          : { type: 'FeatureCollection', features: [] }
        tileLand = {
          type: 'FeatureCollection',
          features: [...mainLand.features, ...minorIslands.features],
        }
      }
      const tileLakes = lakes10mCollection ?? collections.lakes
      // The same credit shape the world scene's sources carry (AtlasCredit), so the
      // workspace's Map credits panel can list the physical ground beside them.
      return {
        collections,
        tileLand,
        tileLakes,
        resolution: parsedLand10m ? '10m' : '50m',
        lakesResolution: parsedLakes10m ? '10m' : '50m',
        marineLabels: {
          type: 'FeatureCollection',
          features: [...(marineLabels?.features ?? []), ...SOURCED_FJORD_LABELS],
        },
        lakeLabels,
        riverLabels: { type: 'FeatureCollection', features: buildRiverLabels(parsedByAsset.rivers.features) },
        credit: {
          id: 'natural-earth',
          label: 'Natural Earth',
          attribution: 'Made with Natural Earth. Free vector and raster map data at naturalearthdata.com.',
          license: 'Public domain',
          licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
          url: 'https://www.naturalearthdata.com/',
          version: manifest.sourceVersion,
        },
      }
    })
  }

  async #optionalNaturalEarthAsset(assetId) {
    try {
      const { bytes } = await this.resourceStore.readInstalledAsset('historical-map', assetId)
      return parseNaturalEarthLayer(bytes)
    } catch {
      return null
    }
  }

  async #optionalNamedWaterAsset(assetId, build) {
    const parsed = await this.#optionalNaturalEarthAsset(assetId)
    return parsed ? { type: 'FeatureCollection', features: build(parsed) } : null
  }

  // ---- Pleiades gazetteer index (coordinates + temporal extents for every place) -----------

  async #pleiadesIndex() {
    const index = await this.#versioned('historical-map', 'pleiades', async () => {
      const asset = await this.resourceStore.openVerifiedInstalledAsset('historical-map', 'pleiades')
      try {
        const members = await readTarGzipEntries(asset.handle, (name) => PLEIADES_GIS_MATCH.test(name))
        // Re-key the streamed members by their bare filename so the parser's expected keys match.
        const byName = new Map()
        for (const [name, buffer] of members) byName.set(name.split('/').pop(), buffer)
        return parsePleiadesGisCsvs(byName)
      } finally {
        await asset.handle.close()
      }
    }).catch(() => new Map())
    // #versioned resolves null (never rejects) when historical-map is not installed, so the
    // uninstalled case must coalesce to the same honest empty index a failed build does --
    // otherwise every caller crashes on index.get() instead of reporting unlocated places.
    return index ?? new Map()
  }

  // Resolves Pleiades place ids -> { label, geometry, temporalExtent } from the cached GIS index.
  async #resolvePleiades(ids) {
    const index = await this.#pleiadesIndex()
    const out = new Map()
    for (const id of ids) {
      const entry = index.get(String(id))
      if (entry) out.set(String(id), entry)
    }
    return out
  }

  // The atlas time domain (issue #18): min startYear / max endYear across every installed
  // Pleiades place's temporalExtent, memoized per historical-map sourceVersion exactly like
  // #pleiadesIndex (via the same #versioned cache -- a re-install invalidates both together).
  // #versioned itself returns null, without ever invoking the scan, when historical-map is not
  // installed, so the Pleiades side of the domain honestly contributes nothing rather than
  // scanning a stale or absent index.
  async #pleiadesTimeDomain() {
    const domain = await this.#versioned('historical-map', 'pleiades-time-domain', async () => {
      const index = await this.#pleiadesIndex()
      const starts = []
      const ends = []
      for (const place of index.values()) {
        const temporal = place.temporalExtent
        if (!temporal || temporal.axis !== 'historical') continue
        if (Number.isFinite(temporal.startYear)) starts.push(temporal.startYear)
        if (Number.isFinite(temporal.endYear)) ends.push(temporal.endYear)
      }
      return {
        startYear: starts.length > 0 ? minNumber(starts) : null,
        endYear: ends.length > 0 ? maxNumber(ends) : null,
      }
    })
    return domain ?? { startYear: null, endYear: null }
  }

  // ---- Bible place occurrences (keyed by OSIS) ---------------------------------------------

  async #bibleIndex() {
    const parsed = await this.#multiVersioned(
      ['bible-evidence', ...BIBLE_DEUTEROCANON_RESOURCE_IDS],
      'open-bible',
      async () => {
        const asset = await this.resourceStore.openVerifiedInstalledAsset('bible-evidence', 'open-bible')
        try {
          const members = await readTarGzipEntries(asset.handle, (name) => OPENBIBLE_MEMBER_MATCH.test(name))
          let ancientBytes = null
          let sourceBytes = null
          for (const [name, buffer] of members) {
            if (name.endsWith('/data/ancient.jsonl')) ancientBytes = buffer
            if (name.endsWith('/data/source.jsonl')) sourceBytes = buffer
          }
          if (!ancientBytes) return { index: new Map(), entityIndex: new Map(), places: [] }
          const sources = sourceBytes ? parseSources(sourceBytes) : new Map()
          const places = parseOpenBibleAncient(ancientBytes, { sources })
          const base = { index: indexByOsis(places), entityIndex: indexByEntityId(places), places }
          const graph = await buildInstalledBibleDeuterocanonSemantics(
            this.resourceStore,
            releaseResourceCatalog,
          )
          const deuterocanon = buildBibleDeuterocanonPlaceIndex(graph, places)
          return mergeBibleDeuterocanonPlaceIndex(base, deuterocanon)
        } finally {
          await asset.handle.close()
        }
      },
    ).catch(() => ({ index: new Map(), entityIndex: new Map(), places: [] }))
    // Uninstalled bible-evidence resolves null from #versioned; coalesce to the honest empty
    // shape so reference lookups report no occurrences instead of crashing on parsed.index.
    return parsed ?? { index: new Map(), entityIndex: new Map(), places: [] }
  }

  // ---- Odyssey place annotations (keyed by CTS, coordinates resolved from Pleiades) ---------

  async #odysseyBooks() {
    const books = await this.#versioned('odyssey-annotations', 'annotations', async () => {
      const { bytes } = await this.resourceStore.readInstalledAsset('odyssey-annotations', 'annotations')
      return parseAllBooks(bytes)
    }).catch(() => new Map())
    // Uninstalled odyssey-annotations resolves null from #versioned; coalesce to the honest
    // empty book map so Odyssey lookups report unlocated results instead of crashing.
    return books ?? new Map()
  }

  // Attaches a resolved Pleiades geometry to Odyssey annotations that carry a Pleiades URI. A
  // Pleiades link with no installed geometry, or a URI-less literary place, keeps geometry null
  // with an explicit reason (spec 4/6.5: never invent a location).
  async #withCoordinates(annotations) {
    const ids = annotations.map((a) => pleiadesIdFromUri(a.pleiadesUri)).filter(Boolean)
    const resolved = await this.#resolvePleiades(ids)
    // Normalize to the domain Place shape (id/kind:'place'/label/corpusRefs/pleiadesUri/geometry/
    // provenance/alternatives) so a bible and an odyssey place are the same contract to the client.
    return annotations.map((annotation) => {
      const id = pleiadesIdFromUri(annotation.pleiadesUri)
      const entry = id ? resolved.get(id) : null
      const base = withPleiadesPassthrough({
        id: annotation.annotationId ?? `odyssey:${annotation.reference?.start ?? annotation.label}`,
        kind: 'place',
        label: annotation.label,
        corpusRefs: annotation.reference ? [annotation.reference] : [],
        pleiadesUri: annotation.pleiadesUri,
        provenance: annotation.pleiadesUri ? [{ id: 'pleiades', label: 'Pleiades', kind: 'gazetteer', rights: 'CC BY' }] : [],
        // Competing identifications are themselves Place-shaped (spec: alternatives are not
        // collapsed), each carrying its own gazetteer link; coordinates are left null here since
        // the alternative's own resolution is not fetched in this pass.
        alternatives: (annotation.alternatives ?? []).map((alt, index) => ({
          id: alt.pleiadesUri ?? alt.externalUri ?? `${annotation.annotationId ?? annotation.label}-alt-${index}`,
          kind: 'place',
          label: alt.label ?? annotation.label,
          corpusRefs: annotation.reference ? [annotation.reference] : [],
          pleiadesUri: alt.pleiadesUri,
          geometry: null,
          provenance: alt.pleiadesUri ? [{ id: 'pleiades', label: 'Pleiades', kind: 'gazetteer', rights: 'CC BY' }] : [],
          alternatives: [],
        })),
      }, entry)
      if (entry && entry.reprPoint) {
        return {
          ...base,
          geometry: {
            kind: 'point', coordinates: entry.reprPoint, crs: 'wgs84',
            confidence: annotation.confidence ?? 'medium',
            source: { id: 'pleiades', label: 'Pleiades', kind: 'gazetteer', rights: 'CC BY' },
            evidence: [],
          },
        }
      }
      const reason = annotation.kind === 'literary'
        ? 'literary place with no proposed real-world location'
        : (annotation.pleiadesUri ? 'linked place has no installed geometry' : 'identification cites a gazetteer not installed here')
      return { ...base, geometry: null, unavailableReason: reason }
    })
  }

  // ---- Edda places (curated real-world pins + apparatus story places) -----------------------

  // The two Edda corpora share one installed resource; each corpus's place lookup is
  // parsed from its own edition asset and memoized by the resource's active version
  // (same pattern as #bibleIndex / #odysseyBooks).
  async #eddaPlaces(corpusId) {
    const adapter = corpusId === poeticEddaAdapter.corpusId ? poeticEddaAdapter
      : corpusId === proseEddaAdapter.corpusId ? proseEddaAdapter : null
    if (!adapter) return { index: new Map(), places: [] }
    const assetId = corpusId === poeticEddaAdapter.corpusId ? 'poetic' : 'prose'
    const editionId = corpusId === poeticEddaAdapter.corpusId ? 'bellows-1923' : 'anderson-1880'
    const parsed = await this.#versioned('edda-editions', `${assetId}-places`, async () => {
      const { bytes } = await this.resourceStore.readInstalledAsset('edda-editions', assetId)
      return buildEddaPlaceIndex(adapter.parseEdition(bytes), adapter, editionId)
    }).catch(() => ({ index: new Map(), places: [] }))
    // Uninstalled edda-editions resolves null from #versioned; coalesce to the honest
    // empty shape so lookups report no places instead of crashing.
    return parsed ?? { index: new Map(), places: [] }
  }

  // ---- The Three Musketeers (real places the novel names, located by Wikidata) --------------

  // Parsed from the installed edition's own text and memoized by the resource's active
  // version. An uninstalled resource resolves the honest empty shape.
  async #threeMusketeersPlaces() {
    const empty = { index: new Map(), places: [], byKey: new Map() }
    const built = await this.#versioned(THREE_MUSKETEERS_RESOURCE_ID, 'places', async () => {
      const [{ parsed, edition }, riverGeometries] = await Promise.all([
        readThreeMusketeersEdition(this.resourceStore),
        this.#riverGeometries(),
      ])
      const { claims, packKeysByCuratedKey } = mergeCuratedAndPackPlaces(THREE_MUSKETEERS_PLACES, parsed.namePack?.places)
      const builtIndex = buildThreeMusketeersPlaceIndex(parsed, historicalLiteratureAdapter, THREE_MUSKETEERS_WORK_ID, edition.id, claims, { riverGeometries })
      return attachPackKeysToPlaceIndex(builtIndex, packKeysByCuratedKey)
    }).catch(() => empty)
    return built ?? empty
  }

  // A Work with a name pack: its places, built from the installed pack's claims and the installed text. The key
  // names the Work, so a pack never shares a cache entry with a reviewed book's places on the same resource; and
  // a pack built from another edition than the one read here marks nothing, so it places nothing.
  async #generatedPlaces(workId) {
    const empty = { index: new Map(), places: [], byKey: new Map() }
    const resourceId = namePackResourceOf(workId)
    if (!resourceId) return empty
    const built = await this.#versioned(resourceId, `places:${workId}`, async () => {
      const [{ parsed, edition }, riverGeometries] = await Promise.all([
        readWorkEdition(this.resourceStore, workId),
        this.#riverGeometries(),
      ])
      if (!parsed.namePack) return empty
      return buildThreeMusketeersPlaceIndex(parsed, historicalLiteratureAdapter, workId, edition.id, parsed.namePack.places, { riverGeometries })
    }).catch(() => empty)
    return built ?? empty
  }

  async #heimskringlaPlaces() {
    const empty = { index: new Map(), places: [], byKey: new Map() }
    const built = await this.#versioned(HEIMSKRINGLA_RESOURCE_ID, 'places', async () => {
      const [{ parsed, edition }, riverGeometries] = await Promise.all([
        readWorkEdition(this.resourceStore, HEIMSKRINGLA_WORK_ID),
        this.#riverGeometries(),
      ])
      const { claims, packKeysByCuratedKey } = mergeCuratedAndPackPlaces(HEIMSKRINGLA_PLACES, parsed.namePack?.places)
      const builtIndex = buildThreeMusketeersPlaceIndex(parsed, historicalLiteratureAdapter, HEIMSKRINGLA_WORK_ID, edition.id, claims, { riverGeometries })
      return attachPackKeysToPlaceIndex(builtIndex, packKeysByCuratedKey)
    }).catch(() => empty)
    return built ?? empty
  }

  // ---- Public queries ----------------------------------------------------------------------

  // Every installed corpus place that has real coordinates, as one compact list the atlas can
  // draw as dimmed context beneath whatever the user opened (OpenBible's located Bible places
  // plus the located Odyssey sites). Each entry keeps its primary installed address so
  // selecting a context marker resolves the full place record through the very same
  // placesForReference path every other selection uses — one inspection contract, no copies.
  // Only located places are listed: a literary or unlocated place has no honest marker here.
  async allPlaces() {
    const places = []
    const seen = new Set()
    const push = (corpusId, place) => {
      if (place.worldId && place.worldId !== 'earth') return
      const point = contextPointOf(place.geometry)
      if (!point) return
      // One marker per distinct place identity. The Odyssey annotates one site in many books
      // under many inflected name forms (dozens of stacked Ithacas), all sharing one gazetteer
      // link — so a shared Pleiades identity dedupes to one marker (first-listed name wins).
      // Places without a gazetteer link dedupe on name+location only, so two genuinely
      // different ancient names identified with the same modern site each keep their marker.
      // A place several books locate by one Wikidata item is one marker too.
      const wikidataItem = place.geometry?.source?.url?.match(/\/(Q\d+)$/u)?.[1]
      const key = wikidataItem
        ? `wikidata|${wikidataItem}`
        : place.pleiadesUri
          ? `${corpusId}|${place.pleiadesUri}`
          : `${corpusId}|${String(place.label).trim().toLowerCase()}|${point[0]},${point[1]}`
      if (seen.has(place.id) || seen.has(key)) return
      seen.add(place.id)
      seen.add(key)
      places.push({
        id: place.id,
        corpusId,
        label: place.label,
        address: place.corpusRefs[0]?.start ?? null,
        point,
      })
    }
    const { places: biblePlaces } = await this.#bibleIndex()
    for (const place of biblePlaces) push('bible', place)
    const books = await this.#odysseyBooks()
    const annotations = [...books.values()].flat()
    if (annotations.length > 0) {
      const located = await this.#withCoordinates(annotations)
      for (const place of located) push('odyssey', place)
    }
    for (const corpusId of [poeticEddaAdapter.corpusId, proseEddaAdapter.corpusId]) {
      const { places: eddaPlaces } = await this.#eddaPlaces(corpusId)
      for (const place of eddaPlaces) push(corpusId, place)
    }
    const { places: novelPlaces } = await this.#threeMusketeersPlaces()
    const { places: sagaPlaces } = await this.#heimskringlaPlaces()
    for (const place of [...novelPlaces, ...sagaPlaces]) push(historicalLiteratureAdapter.corpusId, place)
    for (const entry of listDynamicCorpusEntries()) {
      if (typeof entry.placesForEntity !== 'function' || !entry.graph) continue
      const graph = await entry.graph.build(this.resourceStore).catch(() => null)
      for (const node of graph?.nodes ?? []) {
        if (node.kind !== 'place') continue
        const located = await entry.placesForEntity(this.installedPlaceSources, node.id).catch(() => [])
        for (const place of located) push(entry.id, place)
      }
    }
    return places
  }

  // Dispatches to the corpus's registry-declared places hook. A corpus without one -- or an
  // unregistered corpus id -- honestly resolves no places (the pre-registry behavior for any
  // corpus this service did not know).
  async placesForReference(corpusId, address) {
    const placesLookup = getCorpusEntry(corpusId)?.places
    if (!placesLookup) return []
    return placesLookup(this.installedPlaceSources, address)
  }

  // Resolves a clicked graph identity to its own place record. Bible's OpenBible source
  // supplies this join directly; falling back to passage-wide place lookup would be wrong at
  // verses that name several places. Other corpora can add an entity-place source to the same
  // registry/facade contract without changing the route or the client.
  async placesForEntity(entityId) {
    if (typeof entityId !== 'string' || entityId.length === 0) return []
    if (entityId.startsWith('bible:tipnr:')) {
      const { entityIndex } = await this.#bibleIndex()
      return placesForTipnrEntity(entityIndex, entityId)
    }
    const lookup = getWorkCorpusEntry(entityId.split(':', 1)[0])?.placesForEntity
    if (lookup) return lookup(this.installedPlaceSources, entityId)
    return []
  }

  // Where and when the installed ancient places can be seen together on the world map (see
  // ancientPlacesExtent), memoized per historical-map version like the index it reads. Null when
  // the gazetteer is absent or none of its located places carries dates inside the atlas's years.
  async ancientPlacesExtent() {
    const extent = await this.#versioned('historical-map', 'pleiades-extent', async () => (
      ancientPlacesExtent((await this.#pleiadesIndex()).values(), { minimumYear: MINIMUM_ATLAS_YEAR, maximumYear: new Date().getUTCFullYear() })
    ))
    return extent ?? null
  }

  // The atlas time domain uses the installed Pleiades place extents. Both values stay null when
  // the gazetteer is absent or carries no dates; corpus-authored settings never create map years.
  async timeDomain() {
    const starts = []
    const ends = []
    const pleiadesDomain = await this.#pleiadesTimeDomain()
    if (Number.isFinite(pleiadesDomain.startYear)) starts.push(pleiadesDomain.startYear)
    if (Number.isFinite(pleiadesDomain.endYear)) ends.push(pleiadesDomain.endYear)

    return {
      startYear: starts.length > 0 ? minNumber(starts) : null,
      endYear: ends.length > 0 ? maxNumber(ends) : null,
    }
  }

  // The live OpenHistoricalMap layer is never installed; its status comes from the live-service
  // resource state (server/resource-store.mjs manages open-historical-map).
  async liveLayer() {
    const resource = await this.resourceStore.getResource('open-historical-map').catch(() => null)
    const status = resource?.state?.status
    const mapped = status === 'online' ? 'online' : status === 'checking' ? 'checking' : status === 'unchecked' ? 'unchecked' : 'unavailable'
    // The validated tile template is recorded by the live-service check under state.validation
    // (see resource-store.mjs's verifyLiveService); without surfacing it the client would report
    // online yet have no URL to fetch a single tile from -- an integration gap the issue #6
    // end-to-end pass caught live. Defense-in-depth: re-check the template's host and placeholder
    // shape on read, so even a hand-edited local state file can never steer the client to a
    // non-OpenHistoricalMap host (write-time validation already enforces this; restart also
    // demotes any persisted online status to unchecked).
    const rawTemplate = resource?.state?.validation?.tileTemplate
    const tileTemplate = typeof rawTemplate === 'string'
      && rawTemplate.startsWith('https://vtiles.openhistoricalmap.org/')
      && rawTemplate.includes('{z}') && rawTemplate.includes('{x}') && rawTemplate.includes('{y}')
      ? rawTemplate
      : undefined
    return {
      status: mapped,
      tileTemplate,
      attribution: 'OpenHistoricalMap contributors',
      unavailableReason: mapped === 'unavailable' ? (resource?.state?.reason ?? 'OpenHistoricalMap is not reachable') : undefined,
    }
  }

  async installedStatus() {
    return {
      historicalMap: await this.#isInstalled('historical-map'),
      bibleEvidence: await this.#isInstalled('bible-evidence'),
      odysseyAnnotations: await this.#isInstalled('odyssey-annotations'),
      environmentLayers: await this.#isInstalled('environment-layers'),
    }
  }

  async gazetteerInstalled() {
    return this.#isInstalled('historical-map')
  }

  // Dated Pleiades places in the current view, used by the world history map when
  // the historical-map pack is installed. Undated places stay visible, matching
  // the landmark layer's honest "no date is available" rule. The caller applies
  // its own zoom cap.
  async gazetteerPlacesInView({ year, viewport, limit = 80 }) {
    const index = await this.#pleiadesIndex()
    if (!index.size) return []
    const matches = []
    for (const place of index.values()) {
      if (!place.reprPoint) continue
      if (!pointInViewport(place.reprPoint, viewport)) continue
      if (!yearFitsGazetteer(place.temporalExtent, year)) continue
      matches.push(place)
    }
    matches.sort((first, second) => {
      const datedDelta = Number(Boolean(second.temporalExtent)) - Number(Boolean(first.temporalExtent))
      if (datedDelta !== 0) return datedDelta
      return String(first.title ?? first.id).localeCompare(String(second.title ?? second.id))
    })
    return matches.slice(0, Math.max(0, limit)).map((place) => gazetteerWorldFeature(place))
  }

  // How many locatable gazetteer places exist at a year, worldwide — the same
  // year fit and located-only rule gazetteerPlacesInView applies, with no
  // viewport and no display limit.
  async gazetteerPlacesCount({ year, excludeIds = new Set() }) {
    const index = await this.#pleiadesIndex()
    if (!index.size) return 0
    let count = 0
    for (const place of index.values()) {
      if (excludeIds.has(String(place.id))) continue
      if (!place.reprPoint) continue
      if (!yearFitsGazetteer(place.temporalExtent, year)) continue
      count += 1
    }
    return count
  }

  async searchGazetteer(query, year) {
    const index = await this.#pleiadesIndex()
    if (!index.size) return []
    const needle = String(query ?? '').trim().toLowerCase()
    if (needle.length < 2) return []
    const results = []
    for (const place of index.values()) {
      if (!place.reprPoint) continue
      if (!yearFitsGazetteer(place.temporalExtent, year)) continue
      if (!gazetteerNameMatches(place, needle)) continue
      results.push({
        id: `pleiades:${place.id}`,
        name: place.title || `Pleiades ${place.id}`,
        kind: 'place',
        detail: firstGazetteerSentence(place.description) || 'Ancient place',
        longitude: place.reprPoint[0],
        latitude: place.reprPoint[1],
        startYear: place.temporalExtent?.startYear ?? null,
        endYear: place.temporalExtent?.endYear ?? null,
      })
      if (results.length >= 20) break
    }
    return results
  }

  async gazetteerPlaceDetail(placeId) {
    const index = await this.#pleiadesIndex()
    const place = index.get(String(placeId))
    if (!place?.reprPoint) return null
    const [longitude, latitude] = place.reprPoint
    const temporal = place.temporalExtent
    const description = firstGazetteerSentence(place.description)
    return {
      id: `pleiades:${place.id}`,
      kind: 'place',
      // The gazetteer's own words say when an ancient place was a settlement ("A city in
      // western Syria…"), which its card draws like a city of its region.
      placeClass: description && GAZETTEER_SETTLEMENT_WORDS.test(description) ? 'city' : null,
      name: place.title || `Pleiades ${place.id}`,
      description: description || 'An ancient place from the installed Pleiades gazetteer.',
      location: { longitude, latitude, precision: null },
      time: {
        startYear: Number.isFinite(temporal?.startYear) ? temporal.startYear : null,
        endYear: Number.isFinite(temporal?.endYear) ? temporal.endYear : null,
        label: temporal?.label ?? 'No date is available',
      },
      links: {
        pleiades: place.uri || `https://pleiades.stoa.org/places/${place.id}`,
      },
      about: {
        exactness: 'Approximate',
        note: 'A place from the installed Pleiades gazetteer. Dates come from the published location ranges, which can be open or debated.',
      },
      credit: PLEIADES_FEATURE_CREDIT,
    }
  }

  // Build the lightweight corpus map index while the Resource Library still shows its
  // preparation state. A successful install is therefore immediately useful on the map; an
  // interrupted build resumes from the already downloaded source bytes on restart.
  async prepareResource(resourceId) {
    const tasks = []
    if (resourceId === 'bible-evidence' || BIBLE_DEUTEROCANON_RESOURCE_IDS.includes(resourceId)) {
      tasks.push(() => this.#bibleIndex())
    }
    if (resourceId === 'odyssey-annotations') tasks.push(() => this.#odysseyBooks())
    if (resourceId === 'edda-editions') {
      tasks.push(
        () => this.#eddaPlaces(poeticEddaAdapter.corpusId),
        () => this.#eddaPlaces(proseEddaAdapter.corpusId),
      )
    }
    if (resourceId === THREE_MUSKETEERS_RESOURCE_ID) tasks.push(() => this.#threeMusketeersPlaces())
    if (resourceId === HEIMSKRINGLA_RESOURCE_ID) tasks.push(() => this.#heimskringlaPlaces())
    for (const work of HISTORICAL_LITERATURE_WORKS) {
      if (namePackResourceOf(work.id) === resourceId) tasks.push(() => this.#generatedPlaces(work.id))
    }
    for (const run of tasks) {
      await run()
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  // Invalidate memoized parses when a resource is (un)installed, so the atlas reflects the change.
  markResourcesDirty() {
    this.cache.clear()
  }

  // Targeted invalidation for a single resource so updating one book never wipes cached Bible,
  // Odyssey, Pleiades, or Natural Earth physical-ground entries.
  markResourceDirty(resourceId) {
    if (!resourceId) {
      this.markResourcesDirty()
      return
    }
    const isBibleResource = resourceId === 'bible-evidence' || BIBLE_DEUTEROCANON_RESOURCE_IDS.includes(resourceId)
    const isHistoricalMap = resourceId === 'historical-map'
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${resourceId}:`)) {
        this.cache.delete(key)
        continue
      }
      if (isBibleResource && key.startsWith('multi:open-bible:')) {
        this.cache.delete(key)
        continue
      }
      // Prose place indexes borrow river geometries from historical-map when installed.
      if (isHistoricalMap && (key.endsWith(':places') || key.includes(':places:'))) {
        this.cache.delete(key)
      }
    }
  }
}

// A single usable lon/lat for the context-place list: real installed point or approximate
// coordinates only. Regions, paths, and literary places yield null — never an invented pin.
function contextPointOf(geometry) {
  if (!geometry || (geometry.kind !== 'point' && geometry.kind !== 'approximate')) return null
  const coordinates = geometry.coordinates
  if (Array.isArray(coordinates) && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
    return [coordinates[0], coordinates[1]]
  }
  return null
}

function pleiadesIdFromUri(uri) {
  if (typeof uri !== 'string') return null
  const match = uri.match(/pleiades\.stoa\.org\/places\/(\d+)/)
  return match ? match[1] : null
}

// Pleiades passthrough (issue #18): a resolved gazetteer entry's own temporalExtent/names travel
// onto the Place unmodified, and ONLY when the entry actually carries them -- an entry with
// no dated location rows (temporalExtent undefined) or no names.csv rows (names: []) leaves the
// target object without the field entirely, never a null-filled or invented placeholder (spec 4).
// `entry` is the raw record parsePleiadesGisCsvs indexes places by (see pleiades.mjs); note that
// path never attaches `placeTypes` -- only the separate rich per-place JSON parser
// (parsePleiadesPlaceJson) provides it, and atlas-service never reads that path, so placeTypes is
// never invented here either.
function withPleiadesPassthrough(target, entry) {
  if (entry?.temporalExtent) target.temporalExtent = entry.temporalExtent
  const names = pleiadesNameStrings(entry)
  if (names.length > 0) target.names = names
  return target
}

// Flattens a Pleiades entry's names.csv rows ({ value, language, nameType }) to the bare
// attested/romanized value strings, dropping any row whose value column was blank.
function pleiadesNameStrings(entry) {
  if (!Array.isArray(entry?.names)) return []
  return entry.names.map((name) => name?.value).filter((value) => typeof value === 'string' && value.length > 0)
}

export const PLEIADES_SCENE_CREDIT = {
  id: 'pleiades',
  label: 'Pleiades ancient places',
  attribution: 'Pleiades contributors',
  license: 'CC-BY',
  licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
  url: 'https://pleiades.stoa.org/',
  version: '4.1',
}

// Words in a gazetteer description that mark a settlement rather than a monument or a region.
const GAZETTEER_SETTLEMENT_WORDS = /\b(?:city|town|village|settlement|polis|tell|capital)\b/i

const PLEIADES_FEATURE_CREDIT = {
  ...PLEIADES_SCENE_CREDIT,
  retrievedAt: 'Pleiades 4.1',
  metadata: { scope: 'Installed Pleiades v4.1 gazetteer' },
}

function pointInViewport([longitude, latitude], viewport) {
  if (latitude < viewport.south || latitude > viewport.north) return false
  if (viewport.crossesAntimeridian) return longitude >= viewport.west || longitude <= viewport.east
  return longitude >= viewport.west && longitude <= viewport.east
}

function yearFitsGazetteer(temporal, year) {
  if (!temporal) return true
  const start = Number.isFinite(temporal.startYear) ? temporal.startYear : -Infinity
  const end = Number.isFinite(temporal.endYear) ? temporal.endYear : Infinity
  return start <= year && year <= end
}

// The first year of the world history map's timeline (world-atlas-worker.mjs yearDomain).
const MINIMUM_ATLAS_YEAR = -9999
// The share of places left out at each edge of the frame, so a few far-flung places never shrink
// the rest to a speck.
const EXTENT_EDGE_SHARE = 0.02
// The busiest years last at least a generation: where one period's last year is the next one's
// first, both count for that single year, and such a seam is never the busiest time.
const BUSIEST_MINIMUM_YEARS = 25
// The years in which at least this share of the busiest count is known still show the places well.
const WELL_KNOWN_SHARE = 0.25

function quantileOf(sortedValues, share) {
  const position = Math.min(sortedValues.length - 1, Math.max(0, Math.round(share * (sortedValues.length - 1))))
  return sortedValues[position]
}

/**
 * Where and when a set of gazetteer places can be seen together on the world map. The year is the
 * middle of the stretch of years, lasting a generation or more, in which the most located, dated
 * places are known, with the span of years around it in which at least a quarter as many are. The frame
 * holds the middle 96% of the longitudes and latitudes of the places known at that year. Years are
 * astronomical and kept inside the atlas's own years.
 *
 * @param {Iterable<{ reprPoint?: [number, number]|null, temporalExtent?: { startYear?: number, endYear?: number } }>} places
 * @param {{ minimumYear: number, maximumYear: number }} yearDomain
 * @returns {{ bounds: [number, number, number, number], years: { from: number, to: number, busiest: number }, placeCount: number } | null}
 */
export function ancientPlacesExtent(places, { minimumYear, maximumYear }) {
  const dated = []
  for (const place of places) {
    if (!Array.isArray(place?.reprPoint)) continue
    const temporal = place.temporalExtent
    if (!Number.isFinite(temporal?.startYear) || !Number.isFinite(temporal?.endYear)) continue
    const start = Math.max(minimumYear, temporal.startYear)
    const end = Math.min(maximumYear, temporal.endYear)
    if (start > end) continue
    dated.push({ point: place.reprPoint, start, end })
  }
  if (dated.length === 0) return null

  // One sweep over every start and end gives how many places are known through each run of years.
  const changes = new Map()
  for (const { start, end } of dated) {
    changes.set(start, (changes.get(start) ?? 0) + 1)
    changes.set(end + 1, (changes.get(end + 1) ?? 0) - 1)
  }
  const changeYears = [...changes.keys()].sort((first, second) => first - second)
  const runs = []
  let known = 0
  changeYears.forEach((year, index) => {
    known += changes.get(year)
    const next = index + 1 < changeYears.length ? changeYears[index + 1] : maximumYear + 1
    if (year <= maximumYear) runs.push({ from: year, to: next - 1, count: known })
  })
  const lasting = runs.some((run) => run.to - run.from + 1 >= BUSIEST_MINIMUM_YEARS)
  let peak = -1
  runs.forEach((run, index) => {
    if (lasting && run.to - run.from + 1 < BUSIEST_MINIMUM_YEARS) return
    if (peak < 0 || run.count > runs[peak].count) peak = index
  })
  let first = peak
  let last = peak
  const wellKnown = runs[peak].count * WELL_KNOWN_SHARE
  while (first > 0 && runs[first - 1].count >= wellKnown) first -= 1
  while (last < runs.length - 1 && runs[last + 1].count >= wellKnown) last += 1
  const busiest = Math.round((runs[peak].from + runs[peak].to) / 2)

  const knownThen = dated.filter(({ start, end }) => start <= busiest && busiest <= end)
  const longitudes = knownThen.map(({ point }) => point[0]).sort((a, b) => a - b)
  const latitudes = knownThen.map(({ point }) => point[1]).sort((a, b) => a - b)
  return {
    bounds: [
      quantileOf(longitudes, EXTENT_EDGE_SHARE),
      quantileOf(latitudes, EXTENT_EDGE_SHARE),
      quantileOf(longitudes, 1 - EXTENT_EDGE_SHARE),
      quantileOf(latitudes, 1 - EXTENT_EDGE_SHARE),
    ],
    years: { from: runs[first].from, to: runs[last].to, busiest },
    placeCount: knownThen.length,
  }
}

function gazetteerNameMatches(place, needle) {
  if (String(place.title ?? '').toLowerCase().includes(needle)) return true
  if (String(place.description ?? '').toLowerCase().includes(needle)) return true
  return (place.names ?? []).some((name) => String(name?.value ?? '').toLowerCase().includes(needle))
}

function firstGazetteerSentence(value) {
  if (typeof value !== 'string') return null
  const compact = value.replace(/\s+/g, ' ').trim()
  if (!compact) return null
  const sentence = compact.split(/(?<=\.)\s+/)[0]
  return sentence.slice(0, 280)
}

// The gazetteer records a place only under English names: the modern labels of survey areas and
// the like ("Akkad Survey Area"), never a name the place bore in its own time. Where such a place
// shares a rough spot with one that has a name of its own time ("Agade"), the map names the latter;
// among those, the place recorded under more names (Agade's four against a site's one).
function placeNames(place) {
  return Array.isArray(place.names) ? place.names : []
}

function hasModernNamesOnly(place) {
  const names = placeNames(place)
  return names.length > 0 && names.every((name) => name?.language === 'en')
}

function gazetteerWorldFeature(place) {
  const [longitude, latitude] = place.reprPoint
  return {
    type: 'Feature',
    id: `pleiades:${place.id}`,
    geometry: { type: 'Point', coordinates: [longitude, latitude] },
    properties: {
      id: `pleiades:${place.id}`,
      kind: 'place',
      name: place.title || `Pleiades ${place.id}`,
      description: firstGazetteerSentence(place.description) || '',
      startYear: place.temporalExtent?.startYear ?? null,
      endYear: place.temporalExtent?.endYear ?? null,
      dateStatus: place.temporalExtent ? 'Dated' : 'No date is available',
      // A place the gazetteer locates only roughly is drawn as an area, never as a pin.
      ...(place.locationPrecision === 'rough' ? { locationPrecision: 'rough' } : {}),
      ...(hasModernNamesOnly(place) ? { modernNameOnly: true } : {}),
      ...(placeNames(place).length ? { nameCount: placeNames(place).length } : {}),
      source: 'pleiades',
    },
  }
}

export function gazetteerRelatedItem(feature) {
  return {
    id: feature.id,
    name: feature.properties.name,
    kind: 'place',
    role: null,
    detail: feature.properties.description || 'Ancient place',
    startYear: feature.properties.startYear,
    endYear: feature.properties.endYear,
    longitude: feature.geometry.coordinates[0],
    latitude: feature.geometry.coordinates[1],
  }
}

function foldPlaceToken(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('ø', 'o')
    .replaceAll('æ', 'ae')
    .replaceAll('œ', 'oe')
    .replaceAll('ð', 'd')
    .replaceAll('þ', 'th')
    .replaceAll('ł', 'l')
    .replaceAll('ß', 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bst\b/gu, 'saint')
    .trim()
}

function claimQidOf(claim) {
  for (const candidate of [claim?.qid, claim?.identity?.qid, claim?.featureId, claim?.source?.url]) {
    if (typeof candidate !== 'string') continue
    const match = candidate.match(/\b(Q\d+)\b/u)
    if (match) return match[1]
  }
  return null
}

function normalizeClaimPoint(point) {
  if (Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
    return [point[0], point[1]]
  }
  if (point && typeof point === 'object' && Number.isFinite(point.lon) && Number.isFinite(point.lat)) {
    return [point.lon, point.lat]
  }
  return null
}

/**
 * Merges a work's curated place claims (e.g. THREE_MUSKETEERS_PLACES / HEIMSKRINGLA_PLACES)
 * with its installed name-pack places:
 *   1. Enriches every curated place with `spatialRole` (and `approximate`) from its matching
 *      pack entry (matching by key, NFD/St.-normalized key, QID, normalized label, or shared
 *      printed form — defaulting unmatched exact curated buildings/streets/towns to `'site'`).
 *   2. Appends every located pack place not already covered by a curated place, avoiding
 *      duplicate key, QID, label, or printed-form collisions so `compileNameClaims` never
 *      drops a curated form as ambiguous.
 *
 * Returns `{ claims, packKeysByCuratedKey }` where `packKeysByCuratedKey` maps each curated
 * place key to the list of pack keys it absorbed (for relation matching in entity-journey.mjs).
 */
export function mergeCuratedAndPackPlaces(curatedPlaces, packPlaces) {
  if (!Array.isArray(packPlaces) || packPlaces.length === 0) {
    return { claims: curatedPlaces, packKeysByCuratedKey: new Map() }
  }

  const normalizedPack = packPlaces.map((place, index) => ({
    index,
    place,
    key: place.key,
    foldedKey: foldPlaceToken(place.key),
    qid: claimQidOf(place),
    foldedLabel: foldPlaceToken(place.label),
    forms: Array.isArray(place.matchNames) ? place.matchNames : [],
    point: normalizeClaimPoint(place.point),
  }))

  const allCuratedForms = new Set()
  for (const curated of curatedPlaces) {
    for (const form of curated.matchNames ?? []) allCuratedForms.add(form)
  }

  const coveredPackIndices = new Set()
  const claimedKeys = new Set()
  const claimedFoldedKeys = new Set()
  const claimedQids = new Set()
  const claimedFoldedLabels = new Set()
  const claimedForms = new Set()
  const packKeysByCuratedKey = new Map()
  const claims = []

  for (const curated of curatedPlaces) {
    const curatedFoldedKey = foldPlaceToken(curated.key)
    const curatedQid = claimQidOf(curated)
    const curatedFoldedLabel = foldPlaceToken(curated.label)
    const curatedForms = new Set(curated.matchNames ?? [])

    const matched = []
    for (const entry of normalizedPack) {
      let rank = 0
      if (entry.key === curated.key) rank = 5
      else if (curatedFoldedKey && entry.foldedKey === curatedFoldedKey) rank = 4
      else if (curatedQid && entry.qid && curatedQid === entry.qid) rank = 3
      else if (curatedFoldedLabel && entry.foldedLabel === curatedFoldedLabel) rank = 2
      else if (entry.forms.some((form) => curatedForms.has(form))) rank = 1
      if (rank > 0) matched.push({ entry, rank })
    }

    matched.sort((left, right) => (
      right.rank - left.rank
      || Number(VALID_SPATIAL_ROLES.has(right.entry.place.spatialRole)) - Number(VALID_SPATIAL_ROLES.has(left.entry.place.spatialRole))
    ))

    const matchedKeys = []
    for (const { entry } of matched) {
      coveredPackIndices.add(entry.index)
      if (entry.key && !matchedKeys.includes(entry.key)) matchedKeys.push(entry.key)
    }
    if (matchedKeys.length > 0) packKeysByCuratedKey.set(curated.key, matchedKeys)

    const bestRoleDonor = matched.find(({ entry }) => VALID_SPATIAL_ROLES.has(entry.place.spatialRole))?.entry.place ?? null
    const bestMatch = matched[0]?.entry.place ?? null
    const spatialRole = VALID_SPATIAL_ROLES.has(curated.spatialRole)
      ? curated.spatialRole
      : (bestRoleDonor?.spatialRole
        ?? (!curated.approximate && curated.confidence !== 'low' ? 'site' : undefined))
    const approximate = curated.approximate !== undefined
      ? curated.approximate
      : (bestRoleDonor?.approximate === true || bestMatch?.approximate === true ? true : undefined)

    // Adopt non-colliding printed forms from QID-matched pack aliases that use a distinct
    // name in the text (e.g. "Palais-Royal" for Palais-Cardinal, "Rue Vaugirard" for Rue de
    // Vaugirard, "Ré" for Isle of Ré) so those paragraphs also resolve the curated place.
    const mergedForms = [...(curated.matchNames ?? [])]
    for (const { entry, rank } of matched) {
      if (rank !== 3) continue
      const sharesAnyForm = entry.forms.some((form) => curatedForms.has(form))
      if (sharesAnyForm) continue
      for (const form of entry.forms) {
        if (!allCuratedForms.has(form) && !claimedForms.has(form) && !mergedForms.includes(form)) {
          mergedForms.push(form)
        }
      }
    }

    const enriched = {
      ...curated,
      matchNames: mergedForms,
      ...(spatialRole ? { spatialRole } : {}),
      ...(approximate !== undefined ? { approximate } : {}),
    }
    claims.push(enriched)

    claimedKeys.add(enriched.key)
    if (curatedFoldedKey) claimedFoldedKeys.add(curatedFoldedKey)
    if (curatedQid) claimedQids.add(curatedQid)
    if (curatedFoldedLabel) claimedFoldedLabels.add(curatedFoldedLabel)
    for (const form of mergedForms) claimedForms.add(form)
  }

  for (const entry of normalizedPack) {
    if (coveredPackIndices.has(entry.index)) continue
    if (!entry.point) continue
    if (claimedKeys.has(entry.key)) continue
    if (entry.foldedKey && claimedFoldedKeys.has(entry.foldedKey)) continue
    if (entry.qid && claimedQids.has(entry.qid)) continue
    if (entry.foldedLabel && claimedFoldedLabels.has(entry.foldedLabel)) continue

    const safeForms = entry.forms.filter((form) => !claimedForms.has(form))
    if (safeForms.length === 0) continue

    claims.push({
      ...entry.place,
      ...(entry.qid ? { qid: entry.qid } : {}),
      point: entry.point,
      matchNames: safeForms,
    })

    claimedKeys.add(entry.key)
    if (entry.foldedKey) claimedFoldedKeys.add(entry.foldedKey)
    if (entry.qid) claimedQids.add(entry.qid)
    if (entry.foldedLabel) claimedFoldedLabels.add(entry.foldedLabel)
    for (const form of safeForms) claimedForms.add(form)
  }

  return { claims, packKeysByCuratedKey }
}

function attachPackKeysToPlaceIndex(builtIndex, packKeysByCuratedKey) {
  if (!builtIndex || !(packKeysByCuratedKey instanceof Map) || packKeysByCuratedKey.size === 0) return builtIndex
  for (const [key, packKeys] of packKeysByCuratedKey) {
    const place = builtIndex.byKey?.get(key)
    if (place && packKeys.length > 0) {
      place.packKeys = packKeys
    }
  }
  return builtIndex
}
