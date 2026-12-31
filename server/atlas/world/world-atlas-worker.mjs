import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'

import { formatInternalYear } from './calendar.mjs'
import {
  clipMultiPolygonToViewport,
  nearestSnapshotYear,
  pointInMultiPolygon,
  RESOLVE_BIOMES,
} from './environment.mjs'
import {
  finerPrecision,
  formatInstantReadout,
  formatPrecisionPhrase,
  isTemporalPrecision,
  navigablePrecision,
  offsetMsFromWikidataRawTime,
  validityActiveAt,
} from './temporal-precision.mjs'
import {
  encodeWorldAtlasTile,
  labelPointForGeometry,
  listingFeature,
  tileViewport,
} from './world-atlas-tiles.mjs'
import { isCityClassPlace } from './wikidata.mjs'
import { settlementMapPriority, settlementMinZoom, settlementTier } from './settlement-tiers.mjs'
import { ensureRadiocarbonIntervalIndex, DETAIL_TOLERANCE_DEGREES, WORLD_TOLERANCE_DEGREES } from './world-atlas-schema.mjs'
import { simplifyGeometry } from './geometry.mjs'
import { createRealmCoasts, realmCoastQueryRegion, REALM_COAST_MIN_ZOOM } from './world-realm-coasts.mjs'
import {
  canonicalTerritoryIdentityKey,
  immutableTerritoryColorSlot,
  isCoveredUmbrellaName,
} from './territory-color-plan.mjs'

const BIOME_GLYPH_BY_ID = new Map(RESOLVE_BIOMES.map((biome) => [biome.id, biome.glyph]))

function periodLandUseClassName(className) {
  if (className === 'cropland') return 'Cropland'
  if (className === 'pasture') return 'Pasture'
  if (className === 'rangeland') return 'Rangeland'
  if (className === 'builtup') return 'Built-up land'
  return className
}

function periodLandUseSceneResult(snapshotYear, year, features) {
  return {
    period: {
      sourceYear: snapshotYear,
      label: formatInternalYear(snapshotYear),
      relationship: snapshotYear === year ? 'exact' : 'nearest',
    },
    features,
  }
}

function territoryIdentity(row) {
  const wikidataId = typeof row?.wikidata_id === 'string' ? row.wikidata_id.trim() : ''
  if (wikidataId) return `wikidata:${wikidataId}`
  return `name:${String(row?.name ?? '').normalize('NFKC').trim().toLowerCase()}`
}

// Computes the outer ring's bounding box and cos(midLat)-weighted planar shoelace area.
function ringBboxAndArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  let signed = 0
  let count = 0
  for (let index = 0; index < ring.length; index += 1) {
    const point = ring[index]
    const lon = point?.[0]
    const lat = point?.[1]
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    count += 1
    const next = ring[(index + 1) % ring.length]
    if (Number.isFinite(next?.[0]) && Number.isFinite(next?.[1])) {
      signed += lon * next[1] - next[0] * lat
    }
  }
  if (count === 0 || !Number.isFinite(minLon)) return null
  const midLat = (minLat + maxLat) / 2
  const area = Math.abs(signed) * 0.5 * Math.max(0.01, Math.cos((midLat * Math.PI) / 180))
  return { bbox: [minLon, minLat, maxLon, maxLat], area }
}

// Minimum planar degree gap between two [minLon, minLat, maxLon, maxLat] bounding boxes (0 when touching/overlapping).
function bboxEdgeDistance(left, right) {
  const dx = left[2] < right[0] ? right[0] - left[2] : right[2] < left[0] ? left[0] - right[2] : 0
  const dy = left[3] < right[1] ? right[1] - left[3] : right[3] < left[1] ? left[1] - right[3] : 0
  return Math.hypot(dx, dy)
}

/**
 * Computes a clean camera-framing bounding box for a Polygon or MultiPolygon, filtering out
 * tiny stray slivers (e.g. Carolingian Empire's Iceland specks) and distant overseas colonies
 * while keeping genuine multi-island cores (area >= 10% of largest within 25°) and nearby
 * coastal islands (within 6° of the core landmass).
 *
 * @param {object|null|undefined} geometry GeoJSON Polygon or MultiPolygon
 * @param {readonly [number, number, number, number]|null} [fallbackBbox]
 * @returns {[number, number, number, number]|null}
 */
export function dominantGeometryBbox(geometry, fallbackBbox = null) {
  const validFallback = Array.isArray(fallbackBbox) && fallbackBbox.length === 4 && fallbackBbox.every(Number.isFinite)
    ? [fallbackBbox[0], fallbackBbox[1], fallbackBbox[2], fallbackBbox[3]]
    : null
  if (!geometry || typeof geometry !== 'object') return validFallback
  if (geometry.type === 'Polygon') {
    const outer = Array.isArray(geometry.coordinates?.[0]) ? geometry.coordinates[0] : null
    const stats = outer ? ringBboxAndArea(outer) : null
    return stats ? stats.bbox : validFallback
  }
  if (geometry.type !== 'MultiPolygon' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
    return validFallback
  }
  const parts = []
  for (const polygon of geometry.coordinates) {
    const outer = Array.isArray(polygon?.[0]) ? polygon[0] : null
    const stats = outer ? ringBboxAndArea(outer) : null
    if (stats) parts.push(stats)
  }
  if (parts.length === 0) return validFallback
  parts.sort((left, right) => right.area - left.area)
  const core = parts[0]
  const largestArea = core.area
  const coreBbox = core.bbox
  let [minLon, minLat, maxLon, maxLat] = coreBbox
  for (let index = 1; index < parts.length; index += 1) {
    const part = parts[index]
    const gap = bboxEdgeDistance(part.bbox, coreBbox)
    const keep = (largestArea > 0 && part.area >= largestArea * 0.1 && gap <= 25) || gap <= 6
    if (keep) {
      if (part.bbox[0] < minLon) minLon = part.bbox[0]
      if (part.bbox[1] < minLat) minLat = part.bbox[1]
      if (part.bbox[2] > maxLon) maxLon = part.bbox[2]
      if (part.bbox[3] > maxLat) maxLat = part.bbox[3]
    }
  }
  return [minLon, minLat, maxLon, maxLat]
}

// How many of the source's own border maps a realm may be missing from and still be one
// lifespan. Cliopatria publishes its borders as snapshots, a century apart in the Bronze Age
// and a year or two apart in the twentieth century, so a gap is measured in the snapshots it
// skips, not in years: a realm left off one or two snapshots (the Kingdom of Romania in 1945
// and 1946) is briefly undrawn; one missing from many is gone and what comes back under the
// same name is another realm (the Lombard Kingdom of Italy, the medieval one, and the one of
// 1861).
export const LIFESPAN_MISSED_SNAPSHOTS = 2

/**
 * The Wikidata ids the realm source attaches to records it links to different Wikipedia
 * articles: Q202266 on the Old Kingdom of Norway ("Norway") and on a personal union
 * ("Margaret I of Denmark"), Q175881 on the ancient Roman Republic and on the Roman Republic of
 * 1798–99. Such an id says nothing reliable about which records are one realm, so it neither
 * joins records nor links out.
 *
 * @param {{ wikidata_id?: string|null, wikipedia_slug?: string|null }[]} rows
 * @returns {Set<string>}
 */
export function contestedWikidataIds(rows) {
  const slugsById = new Map()
  for (const row of rows) {
    const id = typeof row?.wikidata_id === 'string' ? row.wikidata_id.trim() : ''
    if (!id) continue
    const slugs = slugsById.get(id) ?? new Set()
    slugs.add(String(row.wikipedia_slug ?? '').trim())
    slugsById.set(id, slugs)
  }
  return new Set([...slugsById].filter(([, slugs]) => slugs.size > 1).map(([id]) => id))
}

/**
 * Each realm's lifespan, by territory row id. A name's rows run together until the name is
 * missing from more than LIFESPAN_MISSED_SNAPSHOTS of the source's snapshots; a run of one
 * name continues a run of another name of the same realm (one Wikidata id) when it begins as
 * the other ends, within the same tolerance: Chimor became the Chimu Empire, the Northern Song
 * the Southern Song. Names drawn at the same time (the People's Republic and the Republic of
 * China, both Q148) are different realms however they are linked.
 *
 * @param {{ id: number, name: string, wikidata_id?: string|null, valid_from: number, valid_to: number }[]} rows
 * @param {readonly number[]} snapshotYears every year the source starts a border map, ascending
 * @returns {Map<number, { startYear: number, endYear: number }>}
 */
export function territoryLifespanRuns(rows, snapshotYears) {
  const missed = (endYear, startYear) => {
    if (startYear - endYear <= 1) return 0
    return Math.max(0, lowerBound(snapshotYears, startYear) - lowerBound(snapshotYears, endYear + 1))
  }
  const runsByIdentity = new Map()
  const rowsByName = new Map()
  for (const row of rows) {
    const key = `${territoryIdentity(row)}\u0000${String(row?.name ?? '').trim()}`
    addMapArray(rowsByName, key, row)
  }
  for (const [key, named] of rowsByName) {
    const identity = key.slice(0, key.indexOf('\u0000'))
    named.sort((left, right) => left.valid_from - right.valid_from || left.valid_to - right.valid_to)
    let run = null
    for (const row of named) {
      if (!run || missed(run.endYear, row.valid_from) > LIFESPAN_MISSED_SNAPSHOTS) {
        run = { name: key, startYear: row.valid_from, endYear: row.valid_to, rowIds: [] }
        addMapArray(runsByIdentity, identity, run)
      }
      run.endYear = Math.max(run.endYear, row.valid_to)
      run.rowIds.push(row.id)
    }
  }
  const lifespans = new Map()
  for (const runs of runsByIdentity.values()) {
    // Runs of different names that follow one another join one lifespan.
    const parent = runs.map((_, index) => index)
    const root = (index) => (parent[index] === index ? index : (parent[index] = root(parent[index])))
    for (let left = 0; left < runs.length; left += 1) {
      for (let right = 0; right < runs.length; right += 1) {
        const earlier = runs[left]
        const later = runs[right]
        if (earlier.name === later.name || later.startYear <= earlier.endYear) continue
        if (missed(earlier.endYear, later.startYear) > LIFESPAN_MISSED_SNAPSHOTS) continue
        parent[root(right)] = root(left)
      }
    }
    const spans = new Map()
    runs.forEach((run, index) => {
      const top = root(index)
      const span = spans.get(top)
      if (!span) spans.set(top, { startYear: run.startYear, endYear: run.endYear })
      else {
        span.startYear = Math.min(span.startYear, run.startYear)
        span.endYear = Math.max(span.endYear, run.endYear)
      }
    })
    runs.forEach((run, index) => {
      const span = spans.get(root(index))
      for (const id of run.rowIds) lifespans.set(id, span)
    })
  }
  return lifespans
}

// How far outside a realm's mapped extent its capital may stand and still be in it: the
// borders are drawn simplified, and a capital can sit on the coast or the frontier.
const CAPITAL_EXTENT_MARGIN_DEGREES = 1

// Whether a realm's borders reach a place in some year between two years: the place lies
// inside (or within the margin of) the extent of one of the realm's border maps then.
function realmReaches(realm, place, startYear, endYear) {
  if (!Number.isFinite(place.longitude) || !Number.isFinite(place.latitude)) return true
  return realm.extents.some(([from, to, minLongitude, minLatitude, maxLongitude, maxLatitude]) => (
    from <= endYear && to >= startYear
    && place.longitude >= minLongitude - CAPITAL_EXTENT_MARGIN_DEGREES && place.longitude <= maxLongitude + CAPITAL_EXTENT_MARGIN_DEGREES
    && place.latitude >= minLatitude - CAPITAL_EXTENT_MARGIN_DEGREES && place.latitude <= maxLatitude + CAPITAL_EXTENT_MARGIN_DEGREES
  ))
}

// A landmark's capital statements as claims the realm resolver reads.
function landmarkCapitalPeriods(json) {
  return jsonValue(json, [])
    .filter((period) => period && typeof period.id === 'string')
    .map((period) => ({ wikidataId: period.id, startYear: period.startYear ?? null, endYear: period.endYear ?? null }))
}

// How many values of a descending list are larger than `value`.
function lowerBoundDescending(values, value) {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (values[middle] > value) low = middle + 1
    else high = middle
  }
  return low
}

// The first index in an ascending list whose value is at least `value`.
function lowerBound(values, value) {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (values[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

function realmReconciliation(row) {
  const checked = jsonValue(row.reconciliation_json, null)
  if (!checked) return null
  return {
    sourceName: row.source_name ?? null,
    sourceWikidataId: row.source_wikidata_id ?? null,
    nameBasis: checked.nameBasis ?? 'source',
    idBasis: checked.idBasis ?? 'none',
    openHistoricalMap: checked.openHistoricalMap ?? 'not-checked',
    caveats: Array.isArray(checked.caveats) ? checked.caveats : [],
  }
}

function territoryKind(territoryType) {
  return territoryType === 'RELATION' ? 'alliance' : 'territory'
}

function territoryName(row) {
  return realmDisplayName(row?.name)
}

// A realm as readers name it: Cliopatria writes a realm drawn with the lands it ruled in
// parentheses ("(British Empire)"), which reads the same as the realm itself.
function realmDisplayName(name) {
  const trimmed = String(name ?? '').trim()
  const surrounded = trimmed.match(/^\((.*)\)$/u)
  return surrounded ? surrounded[1].trim() : trimmed
}

function territoryTypeLabel(territoryType) {
  if (territoryType === 'RELATION') return 'Alliance'
  if (territoryType === 'POLITY') return 'Realm'
  return territoryType
}

const LANDMARK_YEAR_SQL = `(valid_from_earliest IS NULL OR valid_from_earliest <= ?)
        AND (valid_to_latest IS NULL OR valid_to_latest >= ?)`
const LANDMARK_YEAR_SQL_ALIASED = `(l.valid_from_earliest IS NULL OR l.valid_from_earliest <= ?)
        AND (l.valid_to_latest IS NULL OR l.valid_to_latest >= ?)`
const LANDMARK_NOT_SETTLEMENT_SQL = `NOT EXISTS (
          SELECT 1
          FROM settlement_identities si
          WHERE (si.system = 'wikidata' AND si.value = landmarks.qid)
             OR (si.system = 'pleiades' AND landmarks.pleiades_id IS NOT NULL AND si.value = landmarks.pleiades_id)
        )`
const LANDMARK_NOT_SETTLEMENT_SQL_ALIASED = `NOT EXISTS (
          SELECT 1
          FROM settlement_identities si
          WHERE (si.system = 'wikidata' AND si.value = l.qid)
             OR (si.system = 'pleiades' AND l.pleiades_id IS NOT NULL AND si.value = l.pleiades_id)
        )`

// The world atlas query worker exclusively owns the read-only index
// connection, so multi-hundred-millisecond world scenes never block the main
// server thread. Requests arrive as { id, type, input } messages and each
// produces exactly one { id, ok, result | error } response.

// Radiocarbon activity filtering is strictly zoom-invariant: a sample matches year Y when
// its calibrated 95% probability interval [calendar_from, calendar_to] overlaps
// [Y - ACTIVITY_CONSTANT_PADDING, Y + ACTIVITY_CONSTANT_PADDING] (falling back to
// calendar_year ± ACTIVITY_FALLBACK_WINDOW if an uncalibrated/legacy row lacks interval bounds).
// Zooming in only refines the spatial clustering grid — never erasing dated finds.
export const ACTIVITY_CONSTANT_PADDING = 50
export const ACTIVITY_FALLBACK_WINDOW = 150
export const ACTIVITY_CELL_BY_ZOOM = [12, 9, 6, 4, 2.5, 1.5, 0.9, 0.5, 0.28, 0.16, 0.09, 0.05, 0.03, 0.02, 0.012, 0.008, 0.005, 0.003, 0.002]

// Expands a tile viewport outward by at least one full activity clustering cell on every
// side and snaps outward to exact cellSize grid boundaries matching createActivityClusters
// (`Math.floor((lon + 180) / cellSize)` / `Math.floor((lat + 90) / cellSize)`), so every
// tile touching a straddling cell fetches the exact same complete sample membership and
// computes the identical cluster count and centroid.
export function activityTileQueryViewport(viewport, zoom) {
  const cellSize = ACTIVITY_CELL_BY_ZOOM[zoom] ?? ACTIVITY_CELL_BY_ZOOM.at(-1)
  const snapWest = (lon) => Math.max(-180, Math.floor((lon - cellSize + 180) / cellSize) * cellSize - 180)
  const snapEast = (lon) => Math.min(180, Math.ceil((lon + cellSize + 180) / cellSize) * cellSize - 180)
  const south = Math.max(-90, Math.floor((viewport.south - cellSize + 90) / cellSize) * cellSize - 90)
  const north = Math.min(90, Math.ceil((viewport.north + cellSize + 90) / cellSize) * cellSize - 90)

  if (viewport.crossesAntimeridian) {
    const west = Math.floor((viewport.west - cellSize + 180) / cellSize) * cellSize - 180
    const east = Math.ceil((viewport.east + cellSize + 180) / cellSize) * cellSize - 180
    if (west <= east) {
      return { west: -180, south, east: 180, north, crossesAntimeridian: false }
    }
    return {
      west: Math.max(-180, west),
      south,
      east: Math.min(180, east),
      north,
      crossesAntimeridian: true,
    }
  }

  const rawWest = viewport.west - cellSize
  const rawEast = viewport.east + cellSize
  if (rawEast - rawWest >= 360) {
    return { west: -180, south, east: 180, north, crossesAntimeridian: false }
  }
  if (rawWest < -180) {
    const wrappedWest = Math.floor((rawWest + 360 + 180) / cellSize) * cellSize - 180
    return {
      west: Math.max(-180, wrappedWest),
      south,
      east: snapEast(viewport.east),
      north,
      crossesAntimeridian: true,
    }
  }
  if (rawEast > 180) {
    const wrappedEast = Math.ceil((rawEast - 360 + 180) / cellSize) * cellSize - 180
    return {
      west: snapWest(viewport.west),
      south,
      east: Math.min(180, wrappedEast),
      north,
      crossesAntimeridian: true,
    }
  }
  return {
    west: snapWest(viewport.west),
    south,
    east: snapEast(viewport.east),
    north,
    crossesAntimeridian: false,
  }
}
// With the worldwide landmark pack installed a world view could hold several
// hundred places; zoomed-out scenes keep the most widely described ones so the
// map stays readable, and zooming in reveals the rest.
const LANDMARK_LIMIT_BY_ZOOM = [80, 80, 110, 150, 220, 320, 450, 600, 800, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200]
const SETTLEMENT_LIMIT_BY_ZOOM = [60, 80, 120, 180, 260, 400, 650, 1_000, 1_500, 2_500, 4_000, 6_000, 8_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]
const ANCIENT_POPULATION_PRIORITY_START = -1999
const ANCIENT_POPULATION_PRIORITY_END = 1000
const ALL_CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Antarctica']
// Per-worker bounded content-addressed MVT tile cache: adjacent years with identical territory
// rows and color plans (or identical land-use slices) reuse encoded PBF bytes directly.
const TILE_CONTENT_CACHE_MAX_BYTES = 16 * 1024 * 1024
const TILE_CONTENT_CACHE_MAX_ENTRIES = 512

// Module-level helper so lightweight test stubs invoking WorldAtlasQueryEngine.prototype.realmSnapshotsIn.call(...)
// work identically to a full WorldAtlasQueryEngine instance.
function findNearestTerritorySnapshot(engine, ids, from, to, { hasSourceWikidata, typeWhere, selectCols }) {
  if (!Array.isArray(ids) || ids.length === 0) return null
  const marks = ids.map(() => '?').join(',')
  const idWhere = hasSourceWikidata
    ? `(wikidata_id IN (${marks}) OR source_wikidata_id IN (${marks}))`
    : `wikidata_id IN (${marks})`
  const idParams = hasSourceWikidata ? [...ids, ...ids] : [...ids]
  const allRows = engine.database.prepare(`
    SELECT ${selectCols}
    FROM territories
    WHERE ${idWhere}
      ${typeWhere}
    ORDER BY valid_from, valid_to, id
  `).all(...idParams)
  if (allRows.length === 0) return null

  const priorityById = new Map(ids.map((id, index) => [id, index]))
  const scored = allRows.map((row) => {
    const distance = row.valid_from > to
      ? row.valid_from - to
      : row.valid_to < from
        ? from - row.valid_to
        : 0
    const direction = row.valid_from > to ? 'after' : 'before'
    const directPriority = row.wikidata_id && priorityById.has(row.wikidata_id) ? priorityById.get(row.wikidata_id) : Infinity
    const sourcePriority = row.source_wikidata_id && priorityById.has(row.source_wikidata_id) ? priorityById.get(row.source_wikidata_id) : Infinity
    const isSourceOnly = directPriority === Infinity
    const priority = isSourceOnly ? sourcePriority : directPriority
    const isParenthesized = /^\s*\(.*\)\s*$/u.test(String(row.name ?? ''))
    const area = Number.isFinite(row.area_sq_km) ? row.area_sq_km : -1
    return { row, distance, direction, isSourceOnly, priority, isParenthesized, area }
  })

  scored.sort((left, right) => (
    left.distance - right.distance
    || Number(left.isParenthesized) - Number(right.isParenthesized)
    || Number(left.isSourceOnly) - Number(right.isSourceOnly)
    || left.priority - right.priority
    || right.area - left.area
    || left.row.id - right.row.id
  ))
  const best = scored[0]
  const geometryColumn = engine.territoriesColumns.has('geometry_detail_json')
    ? 'geometry_detail_json'
    : engine.territoriesColumns.has('geometry_json')
      ? 'geometry_json'
      : null
  let geometry = null
  if (geometryColumn) {
    const geomRow = engine.database.prepare(`SELECT ${geometryColumn} AS geometry_json FROM territories WHERE id = ?`).get(best.row.id)
    geometry = jsonValue(geomRow?.geometry_json, null)
  }
  const rawBbox = Number.isFinite(best.row.min_lon) && Number.isFinite(best.row.min_lat) && Number.isFinite(best.row.max_lon) && Number.isFinite(best.row.max_lat)
    ? [best.row.min_lon, best.row.min_lat, best.row.max_lon, best.row.max_lat]
    : null
  const bbox = dominantGeometryBbox(geometry, rawBbox)
  return {
    id: `territory:${best.row.id}`,
    name: territoryName(best.row),
    wikidataId: best.row.wikidata_id ?? null,
    startYear: best.row.valid_from,
    endYear: best.row.valid_to,
    year: best.direction === 'after' ? best.row.valid_from : best.row.valid_to,
    direction: best.direction,
    ...(bbox ? { bbox } : {}),
  }
}

export class WorldAtlasQueryEngine {
  // coastLand: the installed land polygons the map draws, when the map ground is installed;
  // realm tiles then carry coastal edges out to that shore (world-realm-coasts.mjs).
  constructor(databasePath, { coastLand = null } = {}) {
    ensureRadiocarbonIntervalIndex(databasePath)
    this.database = new DatabaseSync(databasePath, { readOnly: true })
    this.realmCoasts = coastLand ? createRealmCoasts(coastLand) : null
    // Realm name points, by feature and geometry register; a realm's outline never changes
    // within one index, and finding a point inside it takes a few passes over the outline.
    this.labelPoints = new Map()
    this.database.exec('PRAGMA query_only = ON')
    this.hasNullActivityBounds = this.database.prepare(
      'SELECT EXISTS(SELECT 1 FROM radiocarbon_samples WHERE calendar_year IS NOT NULL AND (calendar_from IS NULL OR calendar_to IS NULL)) AS missing',
    ).get().missing === 1
    this.latestTerritoryYear = this.database.prepare('SELECT MAX(valid_to) AS year FROM territories').get().year
    this.currentYear = new Date().getUTCFullYear()
    this.landUseSlices = this.database.prepare('SELECT * FROM land_use_slices ORDER BY year').all()
    this.environmentSnapshotYears = this.database.prepare('SELECT year FROM environment_snapshots ORDER BY year').all().map((row) => row.year)
    this.sourceRows = new Map(this.database.prepare('SELECT * FROM sources').all().map((row) => [row.id, row]))
    const territoryRows = this.database.prepare('SELECT id, name, wikidata_id, wikipedia_slug, valid_from, valid_to, reconciliation_json FROM territories').all()
    // An index built with the realm checks (realm-reconciliation.mjs) already carries checked ids;
    // without them, ids the source attaches to different articles are not trusted.
    this.realmsReconciled = territoryRows.some((row) => row.reconciliation_json !== null)
    this.contestedWikidata = this.realmsReconciled ? new Set() : contestedWikidataIds(territoryRows)
    // A contested id does not join records into one realm, nor does the id of a record the realm
    // checks renamed (those are one realm by their new name); the name and the years do.
    this.nameIdentityRows = new Set(territoryRows.filter((row) => jsonValue(row.reconciliation_json, null)?.identityKey?.startsWith('name:')).map((row) => row.id))
    const territorySpans = territoryRows.map((row) => (this.contestedWikidata.has(row.wikidata_id) || this.nameIdentityRows.has(row.id) ? { ...row, wikidata_id: null } : row))
    // Every year the source starts a border map: the cadence a realm's gaps are measured in.
    this.territorySnapshotYears = [...new Set(territorySpans.map((row) => row.valid_from))].sort((left, right) => left - right)
    this.territoryLifespans = territoryLifespanRuns(territorySpans, this.territorySnapshotYears)
    this.basemapCache = null
    this.biomeSceneCache = null
    this.periodLandUseCache = null
    this.coveredParentsByYear = new Map()
    this.settlementSelectionCache = new Map()
    this.settlementAnnotationCache = null
    this.realmNameEntriesCache = null
    this.capitalRealmResolverCache = null
    this.cityLandmarkJoinCache = null
    this.realmOtherNamesCache = null
    this.countryShapes = new Map()
    this.currentCountriesColumns = new Set(
      this.database.prepare('PRAGMA table_info(current_countries)').all().map((column) => column.name),
    )
    this.hasCountryWorldGeometry = this.currentCountriesColumns.has('geometry_world_json')
    this.hasCountryDetailGeometry = this.currentCountriesColumns.has('geometry_detail_json')
    this.parsedCountryGeometries = new Map()
    this.tileContentCache = new Map()
    this.tileContentCacheBytes = 0
    this.parsedTerritoryGeometries = new Map()
    this.stmtTerritoryTileMetaNormal = this.database.prepare(`
      SELECT t.id, t.name, t.valid_from, t.valid_to, t.territory_type, t.area_sq_km, t.wikidata_id
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ?
        AND b.max_lon >= ? AND b.min_lon <= ?
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY t.area_sq_km DESC, t.name, t.id
    `)
    this.stmtTerritoryTileMetaCrossing = this.database.prepare(`
      SELECT t.id, t.name, t.valid_from, t.valid_to, t.territory_type, t.area_sq_km, t.wikidata_id
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ?
        AND (b.max_lon >= ? OR b.min_lon <= ?)
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY t.area_sq_km DESC, t.name, t.id
    `)
  }

  getCachedTileContent(key) {
    const cached = this.tileContentCache.get(key)
    if (cached === undefined) return undefined
    this.tileContentCache.delete(key)
    this.tileContentCache.set(key, cached)
    return cached
  }

  rememberTileContent(key, bytes) {
    const size = bytes?.byteLength ?? 0
    if (size > TILE_CONTENT_CACHE_MAX_BYTES / 4) return
    const previous = this.tileContentCache.get(key)
    if (previous !== undefined) {
      this.tileContentCache.delete(key)
      this.tileContentCacheBytes -= previous?.byteLength ?? 0
    }
    this.tileContentCache.set(key, bytes)
    this.tileContentCacheBytes += size
    for (const [oldestKey, oldestBytes] of this.tileContentCache) {
      if (
        this.tileContentCacheBytes <= TILE_CONTENT_CACHE_MAX_BYTES
        && this.tileContentCache.size <= TILE_CONTENT_CACHE_MAX_ENTRIES
      ) {
        break
      }
      this.tileContentCache.delete(oldestKey)
      this.tileContentCacheBytes -= oldestBytes?.byteLength ?? 0
    }
  }

  close() {
    this.database.close()
  }

  territoryLifespan(row) {
    const years = this.territoryLifespans.get(row.id) ?? {
      startYear: row.valid_from,
      endYear: row.valid_to,
    }
    return {
      ...years,
      label: `${formatInternalYear(years.startYear)} – ${formatInternalYear(years.endYear)}`,
    }
  }

  territoryHistoricalLifespan(row) {
    const checked = jsonValue(row?.reconciliation_json, null)
    const span = checked?.historicalSpan
    if (!Array.isArray(span) || span.length !== 2) return null
    const [startYear, endYear] = span
    if (!Number.isSafeInteger(startYear) || !Number.isSafeInteger(endYear) || startYear > endYear) return null
    return {
      startYear,
      endYear,
      label: `${formatInternalYear(startYear)} – ${formatInternalYear(endYear)}`,
    }
  }

  credits(sourceIds) {
    return [...sourceIds]
      .map((id) => this.sourceRows.get(id))
      .filter(Boolean)
      .sort((first, second) => first.label.localeCompare(second.label))
      .map((row) => ({
        id: row.id,
        label: row.label,
        attribution: row.attribution,
        license: row.license_id,
        licenseUrl: row.license_url,
        url: row.source_url,
        version: row.version,
      }))
  }

  sourceDetail(sourceId) {
    const row = this.sourceRows.get(sourceId)
    if (!row) return null
    return {
      id: row.id,
      label: row.label,
      attribution: row.attribution,
      license: row.license_id,
      licenseUrl: row.license_url,
      url: row.source_url,
      version: row.version,
      retrievedAt: row.retrieved_at,
      metadata: jsonValue(row.metadata_json, {}),
    }
  }

  meta() {
    const metadata = Object.fromEntries(this.database.prepare('SELECT key, value FROM atlas_metadata ORDER BY key').all()
      .map((row) => [row.key, jsonValue(row.value, row.value)]))
    const territoryDomain = this.database.prepare('SELECT MIN(valid_from) AS min, MAX(valid_to) AS max FROM territories').get()
    const activityDomain = this.database.prepare('SELECT MIN(calendar_year) AS min, MAX(calendar_year) AS max FROM radiocarbon_samples WHERE calendar_year IS NOT NULL').get()
    const settlementDomain = this.database.prepare('SELECT MIN(valid_from) AS min, MAX(valid_to) AS max FROM settlements WHERE valid_from IS NOT NULL').get()
    return {
      schemaVersion: 2,
      yearDomain: { minimum: -9999, maximum: this.currentYear },
      sourceYearDomains: {
        territories: territoryDomain,
        currentCountries: { min: this.latestTerritoryYear + 1, max: this.currentYear },
        activity: activityDomain,
        settlements: settlementDomain,
        landUseSlices: this.landUseSlices.map(({ year }) => ({ year, label: formatInternalYear(year) })),
      },
      layers: [
        { id: 'landuse', label: 'Human landscapes', geometry: 'polygon' },
        { id: 'territories', label: 'Changing realms', geometry: 'polygon' },
        { id: 'activity', label: 'Traces of life', geometry: 'clustered point' },
        { id: 'settlements', label: 'Cities and capitals', geometry: 'ranked point' },
        { id: 'landmarks', label: 'Places to explore', geometry: 'point' },
        { id: 'biomes', label: 'Biome character', geometry: 'polygon' },
        { id: 'periodlanduse', label: 'Period land use', geometry: 'polygon' },
      ],
      environmentSnapshots: this.environmentSnapshotYears.map((year) => ({ year, label: formatInternalYear(year) })),
      credits: this.credits(new Set(this.sourceRows.keys())),
      metadata,
    }
  }

  basemap() {
    if (this.basemapCache) return this.basemapCache
    const geometryExpr = this.hasCountryWorldGeometry
      ? 'COALESCE(geometry_world_json, geometry_json)'
      : 'geometry_json'
    const rows = this.database.prepare(`SELECT natural_earth_id, name, ${geometryExpr} AS geometry_json, map_color, continent FROM current_countries ORDER BY id`).all()
    this.basemapCache = {
      type: 'FeatureCollection',
      features: rows.map((row) => ({
        type: 'Feature',
        id: `country:${row.natural_earth_id}`,
        geometry: jsonValue(row.geometry_json),
        properties: {
          id: `country:${row.natural_earth_id}`,
          name: row.name,
          continent: row.continent,
          colorKey: row.map_color ?? stableColorKey(row.natural_earth_id),
        },
      })),
    }
    return this.basemapCache
  }

  scene({ year, viewport, zoom, layers, grain = 'year', offsetMs = 0 }) {
    const sourceIds = new Set()
    const highlights = []
    let landUse = []
    let landUsePeriod = null
    let territories = []
    let activity = []
    let activityRows = []
    let settlements = []
    let landmarks = []
    let activityWindow = null
    let biomes = []
    let periodLandUse = []
    let periodLandUsePeriod = null

    if (layers.includes('landuse')) {
      const result = this.landUseScene(year, viewport)
      landUse = result.features
      landUsePeriod = result.period
      if (landUse.length > 0) {
        sourceIds.add('archaeoglobe')
        highlights.push(result.period.relationship === 'exact'
          ? `Human landscapes from the ${result.period.label} assessment`
          : `Human landscapes from the nearest mapped period, ${result.period.label}`)
      }
    }

    if (layers.includes('territories')) {
      if (year > this.latestTerritoryYear) {
        territories = this.currentCountryScene(viewport, { zoom, listingOnly: true })
        if (territories.length > 0) {
          sourceIds.add('natural-earth-countries')
          highlights.push(`${territories.length.toLocaleString('en-US')} present-day countries`)
        }
      } else {
        territories = this.territoryScene(year, viewport, zoom)
        if (territories.length > 0) {
          sourceIds.add('cliopatria')
          const realmCount = territories.filter((feature) => feature.properties.kind !== 'alliance').length
          const allianceCount = territories.length - realmCount
          const parts = []
          if (realmCount > 0) parts.push(`${realmCount.toLocaleString('en-US')} realm${realmCount === 1 ? '' : 's'} and states`)
          if (allianceCount > 0) parts.push(`${allianceCount.toLocaleString('en-US')} alliance${allianceCount === 1 ? '' : 's'}`)
          highlights.push(`${parts.join(' and ')} on the map`)
        } else {
          // An empty realm layer must never read as "nobody lived here". The realm source
          // (Cliopatria, see its `coverage` note in world-atlas-sources.mjs) leaves whole
          // regions undrawn -- Indigenous nations across the Americas, Aboriginal Australia,
          // and the Pacific especially -- so silence here is a gap in what has been mapped,
          // and the scene says so instead of letting blank ground speak.
          highlights.push('No realms are drawn here for this time — the maps we have do not cover this area yet, which is not the same as nobody living here.')
        }
      }
    }

    if (layers.includes('activity')) {
      const result = this.activityScene(year, viewport, zoom)
      activityRows = result.rows
      activityWindow = { startYear: year - result.window, endYear: year + result.window }
      activity = createActivityClusters(result.rows, year, zoom)
      if (activity.length > 0) {
        sourceIds.add('p3k14c')
        sourceIds.add('intcal20-curves')
        highlights.push(`${activityRows.length.toLocaleString('en-US')} traces of past lives nearby in time`)
      }
    }

    if (layers.includes('landmarks')) {
      landmarks = this.landmarkScene(year, viewport, zoom, grain, offsetMs)
      if (landmarks.length > 0) sourceIds.add('wikidata-landmarks')
    }

    if (layers.includes('settlements')) {
      settlements = this.settlementScene(year, viewport, zoom, grain, offsetMs)
      for (const feature of settlements) {
        if (feature.properties.populationSourceId) sourceIds.add(feature.properties.populationSourceId)
        if (feature.properties.nameSourceId) sourceIds.add(feature.properties.nameSourceId)
        for (const sourceId of feature.properties.capitalSourceIds ?? []) sourceIds.add(sourceId)
      }
      if (settlements.length > 0) {
        const capitals = settlements.filter((feature) => feature.properties.isCapital).length
        highlights.push(capitals > 0
          ? `${settlements.length.toLocaleString('en-US')} cities, including ${capitals.toLocaleString('en-US')} capitals`
          : `${settlements.length.toLocaleString('en-US')} cities on the map`)
      }
    }

    if (layers.includes('biomes')) {
      biomes = this.biomeScene(viewport, zoom)
      if (biomes.length > 0) sourceIds.add('resolve-ecoregions')
    }

    if (layers.includes('periodlanduse')) {
      const result = this.periodLandUseScene(year, viewport)
      periodLandUse = result.features
      periodLandUsePeriod = result.period
      if (periodLandUse.length > 0) {
        sourceIds.add('hyde-landuse')
        highlights.push(`Cropland, grazing, and built-up land from the nearest snapshot, ${result.period.label}`)
      }
    }

    return {
      schemaVersion: 2,
      year: yearPayload(year, grain, offsetMs),
      grain: navigablePrecision(grain),
      viewport,
      zoom,
      layers: {
        landUse: featureCollection(listingFeatures(landUse)),
        territories: featureCollection(listingFeatures(territories)),
        activity: featureCollection(listingFeatures(activity)),
        settlements: featureCollection(listingFeatures(settlements)),
        landmarks: featureCollection(listingFeatures(landmarks)),
        biomes: featureCollection(listingFeatures(biomes)),
        periodLandUse: featureCollection(listingFeatures(periodLandUse)),
      },
      counts: {
        landUseRegions: landUse.length,
        territories: territories.length,
        realms: territories.filter((feature) => feature.properties.kind !== 'alliance').length,
        alliances: territories.filter((feature) => feature.properties.kind === 'alliance').length,
        activityClusters: activity.length,
        activitySamples: activityRows.length,
        settlements: settlements.length,
        landmarks: landmarks.length,
        biomes: biomes.length,
        periodLandUse: periodLandUse.length,
      },
      landUsePeriod,
      periodLandUsePeriod,
      activityWindow,
      highlights,
      credits: this.credits(sourceIds),
    }
  }

  tile({ layer, year, z, x, y, grain = 'year', offsetMs = 0 }) {
    const viewport = tileViewport(z, x, y)
    const tile = { z, x, y }
    // Carrying edges to the shore needs every area within reach of the tile's own edges, so
    // the query looks a little wider; the tile still only keeps its own area.
    const coasts = this.realmCoasts && z >= REALM_COAST_MIN_ZOOM ? this.realmCoasts : null
    const queryViewport = coasts ? { ...viewport, ...realmCoastQueryRegion(viewport) } : viewport
    if (layer === 'territories') {
      if (year <= this.latestTerritoryYear) {
        const { contentKey, rows, coveredParents } = this.territoryTileMeta(year, queryViewport, z, x, y)
        const cached = this.getCachedTileContent(contentKey)
        if (cached !== undefined) return cached
        const sourceFeatures = this.territoryFeaturesFromMeta(rows, coveredParents, z)
        const features = coasts ? coasts.extend(sourceFeatures, viewport, { zoom: z }) : sourceFeatures
        const encoded = encodeWorldAtlasTile([
          { name: 'territories', features },
          { name: 'territory-boundaries', features: polygonBoundaryFeatures(features) },
          { name: 'territory-inland-boundaries', features: coasts ? coasts.inlandBoundaries(features, viewport) : polygonBoundaryFeatures(features) },
          { name: 'territory-labels', features: territoryLabelFeatures(sourceFeatures, this.labelPoints, z <= 3 ? 'world' : 'detail') },
        ], tile)
        this.rememberTileContent(contentKey, encoded)
        return encoded
      }
      const countryKey = `countries|${z}/${x}/${y}`
      const cachedCountry = this.getCachedTileContent(countryKey)
      if (cachedCountry !== undefined) return cachedCountry
      // Use simplified country registers at world/regional zooms (z<=3 world 0.12 deg,
      // z=4..6 detail 0.015 deg) and full 1:10m coastlines at z>=7 so every globe/overview
      // tile stays compact (<350 KB, never hitting the 1 MB tile limit) and renders on frame 1.
      const countryCoasts = z >= 7 ? null : coasts
      const countryViewport = countryCoasts ? queryViewport : viewport
      const sourceFeatures = this.currentCountryScene(countryViewport, { zoom: z })
      const features = countryCoasts ? countryCoasts.extend(sourceFeatures, viewport, { zoom: z }) : sourceFeatures
      const encoded = encodeWorldAtlasTile([
        { name: 'territories', features },
        { name: 'territory-boundaries', features: polygonBoundaryFeatures(features) },
        { name: 'territory-inland-boundaries', features: countryCoasts ? countryCoasts.inlandBoundaries(features, viewport) : polygonBoundaryFeatures(features) },
        { name: 'territory-labels', features: territoryLabelFeatures(sourceFeatures, this.labelPoints, z <= 3 ? 'world' : 'detail') },
      ], tile)
      this.rememberTileContent(countryKey, encoded)
      return encoded
    }
    if (layer === 'landuse') {
      // Land-use regions are as coarse as realms and share their coasts, so they are carried
      // to the shore the same way; otherwise a carried realm would show a band without them.
      const slice = this.nearestLandUseSlice(year)
      const contentKey = `landuse|${z}/${x}/${y}|slice:${slice ? slice.id : 'none'}`
      const cached = this.getCachedTileContent(contentKey)
      if (cached !== undefined) return cached
      const sourceFeatures = this.landUseScene(year, queryViewport).features
      const features = coasts ? coasts.extend(sourceFeatures, viewport, { zoom: z }) : sourceFeatures
      const encoded = encodeWorldAtlasTile([
        { name: 'landuse', features },
        { name: 'landuse-boundaries', features: polygonBoundaryFeatures(features) },
      ], tile)
      this.rememberTileContent(contentKey, encoded)
      return encoded
    }
    if (layer === 'activity') {
      const activityViewport = activityTileQueryViewport(viewport, z)
      const result = this.activityScene(year, activityViewport, z)
      // Each group says whether a realm's borders hold it that year; both in-realm and
      // outside-realm finds stay visible at every zoom (trace-areas.ts).
      const holds = this.realmCoverage(year, activityViewport)
      const features = createActivityClusters(result.rows, year, z).map((feature) => ({
        ...feature,
        properties: { ...feature.properties, inRealm: holds(feature.geometry.coordinates[0], feature.geometry.coordinates[1]) },
      }))
      return encodeWorldAtlasTile([{ name: 'activity', features }], tile)
    }
    if (layer === 'landmarks') {
      const features = this.landmarkScene(year, viewport, z, grain, offsetMs).map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          sortKey: landmarkSortKey(feature.properties.sitelinkCount, feature.properties.name),
        },
      }))
      return encodeWorldAtlasTile([{ name: 'landmarks', features }], tile)
    }
    if (layer === 'settlements') {
      return encodeWorldAtlasTile([{ name: 'settlements', features: this.settlementScene(year, viewport, z, grain, offsetMs) }], tile)
    }
    if (layer === 'biomes') {
      const features = this.biomeScene(viewport, z)
      return encodeWorldAtlasTile([
        { name: 'biomes', features: features.filter((feature) => feature.properties.kind === 'biome') },
        { name: 'biome-glyphs', features: features.filter((feature) => feature.properties.kind === 'biome-glyph') },
      ], tile)
    }
    if (layer === 'periodlanduse') {
      return encodeWorldAtlasTile([{ name: 'periodlanduse', features: this.periodLandUseScene(year, viewport).features }], tile)
    }
    const error = new Error(`WORLD_ATLAS_TILE_LAYER_UNKNOWN:${layer}`)
    error.tileFailure = { code: 'invalid-shape' }
    throw error
  }

  // The timeless biome character: authentic ecoregion fills plus their ranked
  // glyph scatter, viewport-filtered. Every zoom keeps the same ecoregion ids;
  // lower zooms use only the source-derived simplified geometry. Year
  // scrubbing reuses this cache; the client also omits biomes from year-only
  // scene requests. Empty when the pack is not installed.
  biomeScene(viewport, zoom = 4) {
    const queryViewport = viewport
    const cacheKey = `${zoom}:${queryViewport.west}:${queryViewport.south}:${queryViewport.east}:${queryViewport.north}:${queryViewport.crossesAntimeridian ? 1 : 0}`
    if (this.biomeSceneCache?.key === cacheKey) return this.biomeSceneCache.features
    const fillLongitude = longitudeWhere('b', queryViewport)
    const geometryColumn = zoom <= 4 ? 'geometry_world_json' : 'geometry_json'
    const fills = this.database.prepare(`
      SELECT r.ecoregion_id, r.name, r.biome_id, r.biome_label, r.realm, r.glyph, r.source_id, r.license_id,
             r.${geometryColumn} AS geometry_json
      FROM biome_bounds b
      JOIN biome_regions r ON r.id = b.id
      WHERE ${fillLongitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY r.id
    `).all(queryViewport.west, queryViewport.east, queryViewport.south, queryViewport.north)
    const fillsFeatures = fills.map((row) => {
      const id = `biome:${row.ecoregion_id}`
      return {
        type: 'Feature',
        id,
        geometry: jsonValue(row.geometry_json),
        properties: {
          id,
          kind: 'biome',
          bucket: row.biome_id,
          ecoregionId: row.ecoregion_id,
          name: row.name,
          biome: row.biome_label,
          realm: row.realm,
          glyph: row.glyph,
          sourceId: row.source_id,
          licenseId: row.license_id,
        },
      }
    })
    const glyphRankLimit = zoom < 1 ? 0 : zoom < 3 ? 60 : zoom < 5 ? 240 : 900
    const glyphs = glyphRankLimit === 0 ? [] : this.database.prepare(`
      SELECT g.id, g.bucket, g.longitude, g.latitude, g.rank
      FROM biome_glyph_bounds b
      JOIN biome_glyphs g ON g.id = b.id
      WHERE ${longitudeWhere('b', queryViewport)}
        AND b.max_lat >= ? AND b.min_lat <= ?
        AND g.rank <= ?
      ORDER BY g.rank
      LIMIT 2400
    `).all(queryViewport.west, queryViewport.east, queryViewport.south, queryViewport.north, glyphRankLimit).map((row) => ({
      type: 'Feature',
      id: `biomeglyph:${row.id}`,
      geometry: { type: 'Point', coordinates: [row.longitude, row.latitude] },
      properties: {
        id: `biomeglyph:${row.id}`,
        kind: 'biome-glyph',
        bucket: row.bucket,
        glyph: BIOME_GLYPH_BY_ID.get(row.bucket) ?? null,
        rank: row.rank,
      },
    }))
    const features = [...fillsFeatures, ...glyphs]
    this.biomeSceneCache = { key: cacheKey, features }
    return features
  }

  // Year-aware period land use from the HYDE snapshots: always the nearest
  // published snapshot, always named. Empty without the environment pack.
  periodLandUseScene(year, viewport) {
    if (this.environmentSnapshotYears.length === 0) return { features: [], period: null }
    const snapshotYear = nearestSnapshotYear(year, this.environmentSnapshotYears)
    const cacheKey = `${snapshotYear}:${viewport.west}:${viewport.south}:${viewport.east}:${viewport.north}:${viewport.crossesAntimeridian ? 1 : 0}`
    let features = this.periodLandUseCache?.key === cacheKey ? this.periodLandUseCache.features : null
    if (!features) {
      const longitude = longitudeWhere('b', viewport)
      const rows = this.database.prepare(`
        SELECT l.class, l.cell_count, l.geometry_json
        FROM environment_landuse_bounds b
        JOIN environment_landuse l ON l.id = b.id
        WHERE l.snapshot_year = ?
          AND ${longitude}
          AND b.max_lat >= ? AND b.min_lat <= ?
        ORDER BY l.class
      `).all(snapshotYear, viewport.west, viewport.east, viewport.south, viewport.north)
      features = rows.flatMap((row) => {
        const geometry = clipMultiPolygonToViewport(jsonValue(row.geometry_json), viewport)
        if (!geometry?.coordinates || geometry.coordinates.length === 0) return []
        return [{
          type: 'Feature',
          id: `periodlanduse:${snapshotYear}:${row.class}`,
          geometry,
          properties: {
            id: `periodlanduse:${snapshotYear}:${row.class}`,
            kind: 'periodlanduse',
            class: row.class,
            name: periodLandUseClassName(row.class),
            cellCount: row.cell_count,
            periodLabel: formatInternalYear(snapshotYear),
            periodYear: snapshotYear,
          },
        }]
      })
      this.periodLandUseCache = { key: cacheKey, features }
    }
    return periodLandUseSceneResult(snapshotYear, year, features)
  }

  // Worldwide totals for the selected year — the honest "of M" behind the Browse
  // pane's "N in view of M". Each total counts the same rows its scene query
  // matches, with the viewport filter removed and no display limit, so the claim
  // is "how many exist at this year", never "how many the capped scene returned".
  // The activity window depends on zoom exactly as the scene's does, so the total
  // describes the same slice of time the in-view count does.
  worldCounts({ year, zoom, grain = 'year', offsetMs = 0 }) {
    const territories = year > this.latestTerritoryYear
      ? this.database.prepare('SELECT COUNT(*) AS total FROM current_countries').get().total
      : this.database.prepare('SELECT COUNT(*) AS total FROM territories WHERE valid_from <= ? AND valid_to >= ?').get(year, year).total
    const slice = [...this.landUseSlices]
      .sort((first, second) => Math.abs(first.year - year) - Math.abs(second.year - year) || first.year - second.year)[0]
    const landUseRegions = slice
      ? this.database.prepare(`
          SELECT COUNT(*) AS total
          FROM land_use_assessments a
          JOIN land_use_regions r ON r.region_id = a.region_id
          WHERE a.slice_id = ?
        `).get(slice.id).total
      : 0
    const window = ACTIVITY_CONSTANT_PADDING
    const activitySamples = this.hasNullActivityBounds
      ? this.database.prepare(`
          SELECT COUNT(*) AS total
          FROM radiocarbon_samples
          WHERE calendar_year IS NOT NULL
            AND (
              (calendar_from IS NOT NULL AND calendar_to IS NOT NULL AND calendar_from <= ? AND calendar_to >= ?)
              OR ((calendar_from IS NULL OR calendar_to IS NULL) AND calendar_year BETWEEN ? AND ?)
            )
        `).get(
          year + ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_FALLBACK_WINDOW,
          year + ACTIVITY_FALLBACK_WINDOW,
        ).total
      : this.database.prepare(
          'SELECT COUNT(*) AS total FROM radiocarbon_samples WHERE calendar_year IS NOT NULL AND calendar_from <= ? AND calendar_to >= ?',
        ).get(year + ACTIVITY_CONSTANT_PADDING, year - ACTIVITY_CONSTANT_PADDING).total
    const landmarks = countLandmarksAt(this.database, year, offsetMs, grain)
    const settlements = countSettlementsAt(this.database, year, offsetMs, grain)
    const biomes = this.database.prepare('SELECT COUNT(*) AS total FROM biome_regions').get().total
    let periodLandUse = 0
    if (this.environmentSnapshotYears.length > 0) {
      const snapshotYear = nearestSnapshotYear(year, this.environmentSnapshotYears)
      periodLandUse = this.database.prepare('SELECT COUNT(*) AS total FROM environment_landuse WHERE snapshot_year = ?').get(snapshotYear).total
    }
    return {
      year: yearPayload(year, grain, offsetMs),
      zoom,
      counts: { territories, landUseRegions, activitySamples, settlements, landmarks, biomes, periodLandUse },
      activityWindow: { startYear: year - window, endYear: year + window },
    }
  }

  nearestLandUseSlice(year) {
    if (this.landUseSlices.length === 0) return null
    let best = this.landUseSlices[0]
    let bestDistance = Math.abs(best.year - year)
    for (let index = 1; index < this.landUseSlices.length; index += 1) {
      const candidate = this.landUseSlices[index]
      const distance = Math.abs(candidate.year - year)
      if (distance < bestDistance || (distance === bestDistance && candidate.year < best.year)) {
        best = candidate
        bestDistance = distance
      }
    }
    return best
  }

  landUseScene(year, viewport) {
    const slice = this.nearestLandUseSlice(year)
    const longitude = longitudeWhere('b', viewport)
    const rows = this.database.prepare(`
      SELECT r.*, a.foraging, a.foraging_rank, a.extensive_agriculture, a.extensive_agriculture_rank,
             a.intensive_agriculture, a.intensive_agriculture_rank, a.pastoralism, a.pastoralism_rank,
             a.urban_centers, a.urban_centers_rank, a.dominant_use, a.dominant_label, a.dominant_rank,
             a.leading_uses, a.description
      FROM land_use_bounds b
      JOIN land_use_regions r ON r.region_id = b.id
      JOIN land_use_assessments a ON a.region_id = r.region_id AND a.slice_id = ?
      WHERE ${longitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY r.region_id
    `).all(slice.id, viewport.west, viewport.east, viewport.south, viewport.north)
    return {
      // The visible period label speaks the one consumer year vocabulary
      // (BCE/CE); the source's own BP slice name stays a secondary detail on
      // the feature-detail payload.
      period: {
        sourceYear: slice.year,
        label: formatInternalYear(slice.year),
        relationship: slice.year === year ? 'exact' : 'nearest',
      },
      features: rows.map((row) => ({
        type: 'Feature',
        id: `landuse:${slice.year}:${row.region_id}`,
        geometry: jsonValue(row.geometry_json),
        properties: {
          id: `landuse:${slice.year}:${row.region_id}`,
          kind: 'landuse',
          name: row.region_name,
          description: row.description,
          regionId: row.region_id,
          worldRegionName: row.world_region_name,
          periodLabel: formatInternalYear(slice.year),
          periodYear: slice.year,
          dominantUse: row.dominant_use,
          dominantLabel: row.dominant_label,
          dominantRank: row.dominant_rank,
          leadingUses: row.leading_uses,
          foraging: row.foraging,
          foragingRank: row.foraging_rank,
          extensiveAgriculture: row.extensive_agriculture,
          extensiveAgricultureRank: row.extensive_agriculture_rank,
          intensiveAgriculture: row.intensive_agriculture,
          intensiveAgricultureRank: row.intensive_agriculture_rank,
          pastoralism: row.pastoralism,
          pastoralismRank: row.pastoralism_rank,
          urbanCenters: row.urban_centers,
          urbanCentersRank: row.urban_centers_rank,
        },
      })),
    }
  }

  coveredUmbrellaParents(year) {
    const cached = this.coveredParentsByYear.get(year)
    if (cached) return cached
    const rows = this.database.prepare(`
      SELECT DISTINCT member_of
      FROM territories
      WHERE valid_from <= ? AND valid_to >= ?
        AND territory_type != 'RELATION'
        AND member_of IS NOT NULL AND member_of != ''
    `).all(year, year)
    const parents = new Set()
    for (const row of rows) {
      for (const entry of String(row.member_of).split(';')) {
        const trimmed = entry.trim()
        if (trimmed) parents.add(trimmed)
      }
    }
    if (this.coveredParentsByYear.size >= 512) {
      this.coveredParentsByYear.delete(this.coveredParentsByYear.keys().next().value)
    }
    this.coveredParentsByYear.set(year, parents)
    return parents
  }

  canonicalTerritoryColorIdentity(row) {
    const wikidataId = typeof row?.wikidata_id === 'string'
      && !this.contestedWikidata.has(row.wikidata_id)
      && !this.nameIdentityRows.has(row.id)
      ? row.wikidata_id.trim()
      : null
    return canonicalTerritoryIdentityKey({
      wikidataId,
      name: row?.name ?? '',
      id: row?.id ?? '',
    })
  }

  // Pure stateless immutable color slot & border mode for one territory row, derived solely
  // from canonical polity identity before geojson-vt slices tiles. Guarantees zero tile-seam
  // tearing across parallel workers and zero color jumps across zoom levels or years.
  territoryColorForRow(row, coveredParents) {
    const kind = territoryKind(row.territory_type)
    const isUmbrella = isCoveredUmbrellaName(row.name, row.territory_type, coveredParents)
    if (kind === 'alliance') {
      return { kind, isUmbrella: false, colorSlot: -1, borderMode: 'none' }
    }
    if (isUmbrella) {
      return { kind, isUmbrella: true, colorSlot: -1, borderMode: 'umbrella' }
    }
    const identityKey = this.canonicalTerritoryColorIdentity(row)
    return {
      kind,
      isUmbrella: false,
      colorSlot: immutableTerritoryColorSlot(identityKey),
      borderMode: 'dark',
    }
  }

  currentCountryColorSlot(row) {
    const identityKey = canonicalTerritoryIdentityKey({
      wikidataId: typeof row?.wikidata_id === 'string' ? row.wikidata_id.trim() : null,
      name: row?.name ?? '',
      id: `country:${row?.natural_earth_id ?? ''}`,
    })
    return immutableTerritoryColorSlot(identityKey)
  }

  territoryTileMeta(year, viewport, z, x, y) {
    const coveredParents = this.coveredUmbrellaParents(year)
    const stmt = viewport.crossesAntimeridian ? this.stmtTerritoryTileMetaCrossing : this.stmtTerritoryTileMetaNormal
    const rows = stmt.all(year, year, viewport.west, viewport.east, viewport.south, viewport.north)
    const parts = rows.map((row) => {
      const id = `territory:${row.id}`
      const { colorSlot, borderMode, isUmbrella } = this.territoryColorForRow(row, coveredParents)
      return `${id}:${colorSlot}:${borderMode}:${isUmbrella ? 1 : 0}`
    })
    return {
      contentKey: `territories|${z}/${x}/${y}|${parts.join(',')}`,
      rows,
      coveredParents,
    }
  }

  territoryFeaturesFromMeta(rows, coveredParents, zoom) {
    if (rows.length === 0) return []
    const geometryColumn = zoom <= 3 ? 'geometry_world_json' : 'geometry_detail_json'
    const missingIds = []
    for (const row of rows) {
      const key = `${geometryColumn}:${row.id}`
      if (!this.parsedTerritoryGeometries.has(key)) missingIds.push(row.id)
    }
    if (missingIds.length > 0) {
      const marks = missingIds.map(() => '?').join(',')
      const geomRows = this.database.prepare(
        `SELECT id, ${geometryColumn} AS geometry_json FROM territories WHERE id IN (${marks})`,
      ).all(...missingIds)
      for (const geomRow of geomRows) {
        this.parsedTerritoryGeometry(geomRow.id, geometryColumn, geomRow.geometry_json)
      }
    }
    return rows.map((row) => {
      const key = `${geometryColumn}:${row.id}`
      const geometry = this.parsedTerritoryGeometries.get(key)
      if (!geometry) return null
      const id = `territory:${row.id}`
      const { kind, isUmbrella, colorSlot, borderMode } = this.territoryColorForRow(row, coveredParents)
      const bordersLabel = `${formatInternalYear(row.valid_from)} – ${formatInternalYear(row.valid_to)}`
      return {
        type: 'Feature',
        id,
        geometry,
        properties: {
          id,
          kind,
          isUmbrella,
          isEnclave: false,
          colorSlot,
          borderMode,
          name: territoryName(row),
          territoryType: territoryTypeLabel(row.territory_type),
          startYear: row.valid_from,
          endYear: row.valid_to,
          spanLabel: bordersLabel,
          bordersStart: row.valid_from,
          bordersEnd: row.valid_to,
          bordersLabel,
          lifespan: this.territoryLifespan(row),
          areaSqKm: row.area_sq_km,
          colorKey: stableColorKey(row.wikidata_id || row.name),
          wikidataId: row.wikidata_id || null,
        },
      }
    }).filter(Boolean)
  }

  parsedTerritoryGeometry(rowId, geometryColumn, rawJson) {
    const key = `${geometryColumn}:${rowId}`
    const cached = this.parsedTerritoryGeometries.get(key)
    if (cached !== undefined) {
      this.parsedTerritoryGeometries.delete(key)
      this.parsedTerritoryGeometries.set(key, cached)
      return cached
    }
    const parsed = jsonValue(rawJson)
    if (this.parsedTerritoryGeometries.size >= 128) {
      this.parsedTerritoryGeometries.delete(this.parsedTerritoryGeometries.keys().next().value)
    }
    this.parsedTerritoryGeometries.set(key, parsed)
    return parsed
  }

  territoryScene(year, viewport, zoom) {
    const coveredParents = this.coveredUmbrellaParents(year)
    const longitude = longitudeWhere('b', viewport)
    const geometryColumn = zoom <= 3 ? 'geometry_world_json' : 'geometry_detail_json'
    const rows = this.database.prepare(`
      SELECT t.id, t.name, t.valid_from, t.valid_to, t.territory_type, t.member_of, t.area_sq_km,
             t.wikidata_id, t.wikipedia_slug, t.${geometryColumn} AS geometry_json
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ?
        AND ${longitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY t.area_sq_km DESC, t.name, t.id
    `).all(year, year, viewport.west, viewport.east, viewport.south, viewport.north)
    return rows.map((row) => {
      const geometry = this.parsedTerritoryGeometry(row.id, geometryColumn, row.geometry_json)
      if (!geometry) return null
      const id = `territory:${row.id}`
      const { kind, isUmbrella, colorSlot, borderMode } = this.territoryColorForRow(row, coveredParents)
      const bordersLabel = `${formatInternalYear(row.valid_from)} – ${formatInternalYear(row.valid_to)}`
      return {
        type: 'Feature',
        id,
        geometry,
        properties: {
          id,
          kind,
          isUmbrella,
          isEnclave: false,
          colorSlot,
          borderMode,
          name: territoryName(row),
          territoryType: territoryTypeLabel(row.territory_type),
          startYear: row.valid_from,
          endYear: row.valid_to,
          spanLabel: bordersLabel,
          bordersStart: row.valid_from,
          bordersEnd: row.valid_to,
          bordersLabel,
          lifespan: this.territoryLifespan(row),
          areaSqKm: row.area_sq_km,
          colorKey: stableColorKey(row.wikidata_id || row.name),
          wikidataId: row.wikidata_id || null,
        },
      }
    }).filter(Boolean)
  }

  parsedCountryGeometry(rowId, register, rawJson, fallbackTolerance = null) {
    const key = `${register}:${rowId}`
    const cached = this.parsedCountryGeometries.get(key)
    if (cached !== undefined) {
      this.parsedCountryGeometries.delete(key)
      this.parsedCountryGeometries.set(key, cached)
      return cached
    }
    const parsedRaw = jsonValue(rawJson)
    const parsed = parsedRaw && fallbackTolerance !== null
      ? simplifyGeometry(parsedRaw, fallbackTolerance)
      : parsedRaw
    if (this.parsedCountryGeometries.size >= 512) {
      this.parsedCountryGeometries.delete(this.parsedCountryGeometries.keys().next().value)
    }
    this.parsedCountryGeometries.set(key, parsed)
    return parsed
  }

  currentCountryScene(viewport, { zoom = 7, listingOnly = false } = {}) {
    const longitude = longitudeWhere('b', viewport)
    if (listingOnly) {
      const rows = this.database.prepare(`
        SELECT c.id, c.natural_earth_id, c.name, c.continent, c.iso_a3, c.wikidata_id,
               c.population_estimate, c.map_color, c.label_lon, c.label_lat,
               c.min_lon, c.min_lat, c.max_lon, c.max_lat
        FROM current_country_bounds b
        JOIN current_countries c ON c.id = b.id
        WHERE ${longitude}
          AND b.max_lat >= ? AND b.min_lat <= ?
        ORDER BY c.population_estimate DESC, c.name
      `).all(viewport.west, viewport.east, viewport.south, viewport.north)
      return rows.map((row) => {
        const id = `country:${row.natural_earth_id}`
        const lon = Number.isFinite(row.label_lon) ? row.label_lon : (row.min_lon + row.max_lon) / 2
        const lat = Number.isFinite(row.label_lat) ? row.label_lat : (row.min_lat + row.max_lat) / 2
        return {
          type: 'Feature',
          id,
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            id,
            kind: 'territory',
            isUmbrella: false,
            isEnclave: false,
            colorSlot: this.currentCountryColorSlot(row),
            borderMode: 'dark',
            name: row.name,
            territoryType: 'present-day country',
            isCurrentCountry: true,
            startYear: this.latestTerritoryYear + 1,
            endYear: this.currentYear,
            spanLabel: 'Today',
            colorKey: row.map_color ?? stableColorKey(row.natural_earth_id),
            continent: row.continent,
            isoA3: row.iso_a3,
            wikidataId: row.wikidata_id,
            populationEstimate: row.population_estimate,
            labelLongitude: row.label_lon,
            labelLatitude: row.label_lat,
          },
        }
      })
    }
    const register = zoom <= 3 ? 'world' : zoom <= 6 ? 'detail' : 'full'
    const geometrySelect = register === 'world' && this.hasCountryWorldGeometry
      ? 'COALESCE(c.geometry_world_json, c.geometry_json) AS selected_geometry_json, (c.geometry_world_json IS NOT NULL) AS is_precomputed'
      : register === 'detail' && this.hasCountryDetailGeometry
        ? 'COALESCE(c.geometry_detail_json, c.geometry_json) AS selected_geometry_json, (c.geometry_detail_json IS NOT NULL) AS is_precomputed'
        : 'c.geometry_json AS selected_geometry_json, 0 AS is_precomputed'
    const fallbackTolerance = register === 'world'
      ? WORLD_TOLERANCE_DEGREES
      : register === 'detail'
        ? DETAIL_TOLERANCE_DEGREES
        : null
    const rows = this.database.prepare(`
      SELECT c.id, c.natural_earth_id, c.name, c.continent, c.iso_a3, c.wikidata_id,
             c.population_estimate, c.map_color, c.label_lon, c.label_lat,
             ${geometrySelect}
      FROM current_country_bounds b
      JOIN current_countries c ON c.id = b.id
      WHERE ${longitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY c.population_estimate DESC, c.name
    `).all(viewport.west, viewport.east, viewport.south, viewport.north)
    return rows.map((row) => {
      const id = `country:${row.natural_earth_id}`
      const hasPrecomputed = row.is_precomputed === 1
      const geometry = this.parsedCountryGeometry(
        row.id,
        register,
        row.selected_geometry_json,
        hasPrecomputed ? null : fallbackTolerance,
      )
      if (!geometry) return null
      return {
        type: 'Feature',
        id,
        geometry,
        properties: {
          id,
          kind: 'territory',
          isUmbrella: false,
          isEnclave: false,
          colorSlot: this.currentCountryColorSlot(row),
          borderMode: 'dark',
          name: row.name,
          territoryType: 'present-day country',
          isCurrentCountry: true,
          startYear: this.latestTerritoryYear + 1,
          endYear: this.currentYear,
          spanLabel: 'Today',
          colorKey: row.map_color ?? stableColorKey(row.natural_earth_id),
          continent: row.continent,
          isoA3: row.iso_a3,
          wikidataId: row.wikidata_id,
          populationEstimate: row.population_estimate,
          labelLongitude: row.label_lon,
          labelLatitude: row.label_lat,
        },
      }
    }).filter(Boolean)
  }

  activityScene(year, viewport, _zoom) {
    const window = ACTIVITY_CONSTANT_PADDING
    const longitude = longitudeWhere('b', viewport)
    const rows = this.hasNullActivityBounds
      ? this.database.prepare(`
          SELECT s.id, s.calendar_year, s.calendar_from, s.calendar_to, s.longitude, s.latitude,
                 s.material, s.site_name, s.country, s.continent
          FROM radiocarbon_bounds b
          JOIN radiocarbon_samples s ON s.id = b.id
          WHERE s.calendar_year IS NOT NULL
            AND (
              (s.calendar_from IS NOT NULL AND s.calendar_to IS NOT NULL AND s.calendar_from <= ? AND s.calendar_to >= ?)
              OR ((s.calendar_from IS NULL OR s.calendar_to IS NULL) AND s.calendar_year BETWEEN ? AND ?)
            )
            AND ${longitude}
            AND b.max_lat >= ? AND b.min_lat <= ?
          ORDER BY s.id
        `).all(
          year + ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_FALLBACK_WINDOW,
          year + ACTIVITY_FALLBACK_WINDOW,
          viewport.west, viewport.east, viewport.south, viewport.north,
        )
      : this.database.prepare(`
          SELECT s.id, s.calendar_year, s.calendar_from, s.calendar_to, s.longitude, s.latitude,
                 s.material, s.site_name, s.country, s.continent
          FROM radiocarbon_bounds b
          JOIN radiocarbon_samples s ON s.id = b.id
          WHERE s.calendar_year IS NOT NULL
            AND s.calendar_from <= ? AND s.calendar_to >= ?
            AND ${longitude}
            AND b.max_lat >= ? AND b.min_lat <= ?
          ORDER BY s.id
        `).all(
          year + ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_CONSTANT_PADDING,
          viewport.west, viewport.east, viewport.south, viewport.north,
        )
    return { rows, window }
  }

  settlementSelection(year, grain = 'year', offsetMs = 0) {
    const cacheKey = `${year}|${navigablePrecision(grain)}|${offsetMs}`
    const cached = this.settlementSelectionCache.get(cacheKey)
    if (cached) return cached
    const candidates = this.database.prepare(`
      SELECT rp.settlement_id, rp.source_id, rp.observation_year, rp.population,
             rp.population_claim_id, pc.source_record, pc.source_city, pc.source_country,
             pc.source_year, pc.certainty, pc.longitude, pc.latitude,
             s.valid_from, s.valid_to, s.validity_precision,
             s.valid_from_precision, s.valid_from_earliest, s.valid_from_latest, s.valid_from_offset_ms,
             s.valid_to_precision, s.valid_to_earliest, s.valid_to_latest, s.valid_to_offset_ms,
             s.validity_claim_json
      FROM settlement_rank_periods rp
      JOIN settlement_population_claims pc ON pc.id = rp.population_claim_id
      JOIN settlements s ON s.id = rp.settlement_id
      WHERE rp.valid_from <= ? AND rp.valid_to >= ?
        AND s.valid_from IS NOT NULL AND s.valid_from <= ?
        AND (s.valid_to IS NULL OR s.valid_to >= ?)
      ORDER BY rp.settlement_id, rp.source_id, rp.observation_year, rp.population_claim_id
    `).all(year, year, year, year)
    const selected = new Map()
    for (const candidate of candidates) {
      if (!settlementRowActiveAt(candidate, year, offsetMs, grain)) continue
      const previous = selected.get(candidate.settlement_id)
      if (!previous || comparePopulationForYear(candidate, previous, year) < 0) {
        selected.set(candidate.settlement_id, candidate)
      }
    }
    const labels = new Map(this.database.prepare('SELECT id, label, canonical_key FROM settlements').all()
      .map((row) => [row.id, row]))
    const ranked = [...selected.values()].sort((first, second) => (
      second.population - first.population
      || String(labels.get(first.settlement_id)?.label ?? '').localeCompare(String(labels.get(second.settlement_id)?.label ?? ''))
      || String(labels.get(first.settlement_id)?.canonical_key ?? '').localeCompare(String(labels.get(second.settlement_id)?.canonical_key ?? ''))
    ))
    let priorPopulation = null
    let priorRank = 0
    for (let index = 0; index < ranked.length; index += 1) {
      const candidate = ranked[index]
      if (candidate.population !== priorPopulation) priorRank = index + 1
      candidate.globalRank = priorRank
      priorPopulation = candidate.population
    }
    if (this.settlementSelectionCache.size >= 8) {
      this.settlementSelectionCache.delete(this.settlementSelectionCache.keys().next().value)
    }
    // The year's largest published estimate: the measure a great city is read against.
    const result = { populations: selected, largestPopulation: ranked[0]?.population ?? null }
    this.settlementSelectionCache.set(cacheKey, result)
    return result
  }

  settlementAnnotationsAt(year, grain = 'year', offsetMs = 0) {
    const cacheKey = `${year}|${navigablePrecision(grain)}|${offsetMs}`
    if (this.settlementAnnotationCache?.key === cacheKey) return this.settlementAnnotationCache.value
    const capitals = this.loadSettlementCapitalsAt(year, grain, offsetMs)
    this.addStatedCapitalsAt(capitals, year)
    const value = {
      names: this.loadSettlementNamesAt(year, grain, offsetMs),
      capitals,
    }
    this.settlementAnnotationCache = { key: cacheKey, value }
    return value
  }

  // One capital rule for every place a settlement appears: its card, its capital ring and
  // hover on the map, the List, and search. The reviewed capitals of the year come first;
  // without one, the capitals Wikidata states for the place then (statedCapitalsAt). A statement
  // without dates counts only in years no dated statement covers for the same realm.
  addStatedCapitalsAt(capitals, year) {
    const rows = this.database.prepare(`
      SELECT DISTINCT s.id, s.valid_from, s.valid_to, s.longitude, s.latitude
      FROM settlements s
      JOIN settlement_identities si ON si.settlement_id = s.id
      JOIN landmarks l
        ON (si.system = 'wikidata' AND si.value = l.qid)
        OR (si.system = 'pleiades' AND l.pleiades_id IS NOT NULL AND si.value = l.pleiades_id)
      WHERE l.capital_periods_json <> '[]'
        AND s.valid_from IS NOT NULL AND s.valid_from <= ?
        AND (s.valid_to IS NULL OR s.valid_to >= ?)
      ORDER BY s.id
    `).all(year, year)
    // A notable place joined to a settlement by name (cityLandmarkJoin) speaks for it too:
    // Chang’an for Xi’an.
    const listed = new Set(rows.map((row) => row.id))
    this.joinedSettlementStatement ??= this.database.prepare(`
      SELECT id, valid_from, valid_to, longitude, latitude
      FROM settlements
      WHERE id = ? AND valid_from IS NOT NULL AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
    `)
    for (const [settlementId, landmarks] of this.cityLandmarkJoin().landmarksBySettlement) {
      if (listed.has(settlementId) || !landmarks.some((landmark) => landmark.capital_periods_json && landmark.capital_periods_json !== '[]')) continue
      const row = this.joinedSettlementStatement.get(settlementId, year, year)
      if (row) rows.push(row)
    }
    for (const row of rows) {
      if ((capitals.get(row.id) ?? []).length > 0) continue
      const stated = this.statedCapitalsAt(row, year)
      if (stated.length > 0) capitals.set(row.id, stated.map(statedCapitalRow))
    }
  }

  settlementNamesAt(year, grain = 'year', offsetMs = 0) {
    return this.settlementAnnotationsAt(year, grain, offsetMs).names
  }

  settlementCapitalsAt(year, grain = 'year', offsetMs = 0) {
    return this.settlementAnnotationsAt(year, grain, offsetMs).capitals
  }

  loadSettlementNamesAt(year, grain = 'year', offsetMs = 0) {
    const rows = this.database.prepare(`
      SELECT *
      FROM settlement_names
      WHERE (valid_from IS NOT NULL OR valid_to IS NOT NULL)
        AND (valid_from IS NULL OR valid_from <= ?)
        AND (valid_to IS NULL OR valid_to >= ?)
      ORDER BY settlement_id,
        CASE
          WHEN source_id = 'settlement-claims' AND name_type = 'reviewed successor phase' THEN 0
          WHEN source_id = 'settlement-claims' AND name_type = 'reviewed settlement phase' THEN 1
          WHEN source_id = 'settlement-claims' THEN 2
          WHEN source_id = 'pleiades' THEN 3
          ELSE 4
        END,
        -- Natural Earth's name for the place today before the other names it gives ("Chennai", not "Madras").
        CASE WHEN name_type = 'present-day name' THEN 0 ELSE 1 END,
        CASE lower(COALESCE(language, '')) WHEN 'la' THEN 0 WHEN 'grc' THEN 1 WHEN 'en' THEN 2 ELSE 3 END,
        length(name), name, id
    `).all(year, year)
    const names = new Map()
    for (const row of rows) {
      if (!settlementClaimActiveAt(row, year, offsetMs, grain)) continue
      if (!names.has(row.settlement_id)) names.set(row.settlement_id, row)
    }
    return names
  }

  loadSettlementCapitalsAt(year, grain = 'year', offsetMs = 0) {
    const rows = this.database.prepare(`
      SELECT *
      FROM settlement_capital_claims
      WHERE valid_from IS NOT NULL AND valid_from <= ?
        AND (valid_to IS NULL OR valid_to >= ?)
      ORDER BY settlement_id, territory_label, territory_id, id
    `).all(year, year)
    const capitals = new Map()
    const displayKeys = new Map()
    for (const row of rows) {
      if (!settlementClaimActiveAt(row, year, offsetMs, grain)) continue
      let byDisplayKey = displayKeys.get(row.settlement_id)
      if (!byDisplayKey) {
        byDisplayKey = new Map()
        displayKeys.set(row.settlement_id, byDisplayKey)
      }
      const key = normalizedCapitalRelation(row)
      const existing = byDisplayKey.get(key)
      if (!existing) {
        const copy = { ...row }
        byDisplayKey.set(key, copy)
        addMapArray(capitals, row.settlement_id, copy)
      } else {
        mergeCapitalDisplayRelation(existing, row)
      }
    }
    return capitals
  }

  settlementScene(year, viewport, zoom, grain = 'year', offsetMs = 0) {
    const longitude = longitudeWhere('b', viewport)
    const rows = this.database.prepare(`
      SELECT s.*
      FROM settlement_bounds b
      JOIN settlements s ON s.id = b.id
      WHERE s.valid_from IS NOT NULL AND s.valid_from <= ?
        AND (s.valid_to IS NULL OR s.valid_to >= ?)
        AND ${longitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY s.canonical_key
    `).all(year, year, viewport.west, viewport.east, viewport.south, viewport.north)
    const { populations, largestPopulation } = this.settlementSelection(year, grain, offsetMs)
    const names = this.settlementNamesAt(year, grain, offsetMs)
    const capitals = this.settlementCapitalsAt(year, grain, offsetMs)
    const features = rows.filter((row) => settlementRowActiveAt(row, year, offsetMs, grain)).map((row) => {
      const population = populations.get(row.id) ?? null
      const periodName = names.get(row.id) ?? null
      const capitalClaims = capitals.get(row.id) ?? []
      const isCapital = capitalClaims.length > 0
      const globalRank = population?.globalRank ?? null
      const tier = settlementTier({ globalRank, population: population?.population ?? null, largestPopulation })
      const minZoom = settlementMinZoom({
        isCapital,
        tier,
        globalRank,
        sourceMinZoom: row.min_zoom,
        populationSourceId: population?.source_id ?? null,
      })
      const displayName = periodName?.name ?? row.label
      const periodNameClaim = jsonValue(periodName?.claim_json, {})
      const nameSourceIds = periodName
        ? [...new Set([periodName.source_id, ...(periodNameClaim.sourceIds ?? [])].filter(Boolean))]
        : []
      const capitalSourceIds = [...new Set(capitalClaims.flatMap((claim) => settlementCapitalSourceIds(claim)))]
      const sourceIds = [...new Set([
        ...(jsonValue(row.coordinate_claim_json, {}).sourceIds ?? []),
        ...(jsonValue(row.validity_claim_json, {}).sourceIds ?? []),
        ...nameSourceIds,
        population?.source_id,
        ...capitalSourceIds,
      ].filter(Boolean))]
      return {
        type: 'Feature',
        id: `settlement:${row.canonical_key}`,
        geometry: { type: 'Point', coordinates: [row.longitude, row.latitude] },
        properties: {
          id: `settlement:${row.canonical_key}`,
          kind: 'settlement',
          name: displayName,
          displayName,
          modernName: row.label,
          nameStatus: periodName ? 'period' : 'modern',
          periodNameAvailable: Boolean(periodName),
          nameSourceId: periodName?.source_id ?? null,
          nameSourceIds,
          population: population?.population ?? null,
          populationYear: population?.observation_year ?? null,
          populationRelationship: population ? (population.observation_year === year ? 'exact' : 'nearest') : null,
          populationSourceId: population?.source_id ?? null,
          globalRank,
          // The year's size step (settlement-tiers.mjs) and the order the map gives settlements
          // its room in: capitals, then great cities, cities, towns and places, largest first.
          tier,
          mapPriority: settlementMapPriority({ isCapital, tier, globalRank }),
          isCapital,
          capitalOf: capitalClaims.map((claim) => claim.territory_label ?? claim.territory_id),
          capitalTerritoryIds: capitalClaims.map((claim) => claim.territory_id),
          capitalSourceIds,
          sourceIds,
          startYear: row.valid_from,
          endYear: row.valid_to,
          validityPrecision: row.validity_precision,
          minZoom,
          sortKey: population?.globalRank ?? (isCapital ? 100_000 : 200_000),
          wikidataId: row.wikidata_id,
          pleiadesId: row.pleiades_id,
        },
      }
    }).filter((feature) => feature.properties.minZoom <= zoom)
      .sort((first, second) => (
        first.properties.mapPriority - second.properties.mapPriority
        || first.properties.name.localeCompare(second.properties.name)
        || first.id.localeCompare(second.id)
      ))
    return features.slice(0, SETTLEMENT_LIMIT_BY_ZOOM[zoom] ?? 10_000)
  }

  landmarkScene(year, viewport, zoom, grain = 'year', offsetMs = 0) {
    const longitude = longitudeWhere('b', viewport)
    const limit = LANDMARK_LIMIT_BY_ZOOM[zoom] ?? 1200
    const yearGrain = navigablePrecision(grain) === 'year'
    // Dated places appear only inside their own years, treating coarse precision
    // as an interval. Places whose sources honestly record no date stay visible
    // at every year and say so, rather than silently vanishing from the map.
    // Year grain can cap in SQL. Finer grain must filter the selected instant
    // before the display cap, or a later matching row is dropped.
    const rows = this.database.prepare(`
      SELECT l.*
      FROM landmark_bounds b
      JOIN landmarks l ON l.id = b.id
      WHERE ${LANDMARK_YEAR_SQL_ALIASED}
        AND ${LANDMARK_NOT_SETTLEMENT_SQL_ALIASED}
        AND ${longitude}
        AND b.max_lat >= ? AND b.min_lat <= ?
      ORDER BY (l.sitelink_count IS NULL), l.sitelink_count DESC, l.label, l.qid
      ${yearGrain ? 'LIMIT ?' : ''}
    `).all(
      year,
      year,
      viewport.west,
      viewport.east,
      viewport.south,
      viewport.north,
      ...(yearGrain ? [limit] : []),
    )
    return takeActiveLandmarks(rows, year, offsetMs, grain, limit).map((row) => landmarkFeature(row))
  }

  search({ query, year, grain = 'year', offsetMs = 0 }) {
    const pattern = `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
    const territories = this.database.prepare(`
      SELECT id, name, territory_type, wikidata_id, valid_from, valid_to,
             (min_lon + max_lon) / 2.0 AS longitude,
             (min_lat + max_lat) / 2.0 AS latitude,
             min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE name LIKE ? ESCAPE '\\' COLLATE NOCASE
        AND valid_from <= ? AND valid_to >= ?
      ORDER BY area_sq_km DESC, name
      LIMIT 30
    `).all(pattern, year, year).map((row) => {
      const bordersLabel = `${formatInternalYear(row.valid_from)} – ${formatInternalYear(row.valid_to)}`
      return {
        id: `territory:${row.id}`,
        name: territoryName(row),
        kind: territoryKind(row.territory_type),
        detail: bordersLabel,
        longitude: row.longitude,
        latitude: row.latitude,
        bbox: [row.min_lon, row.min_lat, row.max_lon, row.max_lat],
        startYear: row.valid_from,
        endYear: row.valid_to,
        bordersStart: row.valid_from,
        bordersEnd: row.valid_to,
        bordersLabel,
        lifespan: this.territoryLifespan(row),
      }
    })
    const countries = year > this.latestTerritoryYear
      ? this.database.prepare(`
          SELECT * FROM current_countries
          WHERE name LIKE ? ESCAPE '\\' COLLATE NOCASE
          ORDER BY name
          LIMIT 30
        `).all(pattern).map((row) => ({
          id: `country:${row.natural_earth_id}`,
          name: row.name,
          kind: 'territory',
          detail: 'Present-day country',
          longitude: row.label_lon ?? (row.min_lon + row.max_lon) / 2,
          latitude: row.label_lat ?? (row.min_lat + row.max_lat) / 2,
          bbox: [row.min_lon, row.min_lat, row.max_lon, row.max_lat],
          startYear: this.latestTerritoryYear + 1,
          endYear: this.currentYear,
        }))
      : []
    const yearGrain = navigablePrecision(grain) === 'year'
    const settlementRows = this.database.prepare(`
      SELECT s.*
      FROM settlements s
      WHERE s.valid_from IS NOT NULL AND s.valid_from <= ?
        AND (s.valid_to IS NULL OR s.valid_to >= ?)
        AND (
          s.label LIKE ? ESCAPE '\\' COLLATE NOCASE
          OR EXISTS (
            SELECT 1 FROM settlement_names n
            WHERE n.settlement_id = s.id AND n.name LIKE ? ESCAPE '\\' COLLATE NOCASE
          )
        )
      ORDER BY s.label, s.canonical_key
      LIMIT 100
    `).all(year, year, pattern, pattern)
    const populationBySettlement = this.settlementSelection(year, grain, offsetMs).populations
    const nameBySettlement = this.settlementNamesAt(year, grain, offsetMs)
    const capitalBySettlement = this.settlementCapitalsAt(year, grain, offsetMs)
    const settlements = settlementRows.filter((row) => settlementRowActiveAt(row, year, offsetMs, grain)).map((row) => {
      const population = populationBySettlement.get(row.id) ?? null
      const periodName = nameBySettlement.get(row.id) ?? null
      const capitals = capitalBySettlement.get(row.id) ?? []
      const name = periodName?.name ?? row.label
      return {
        id: `settlement:${row.canonical_key}`,
        name,
        modernName: row.label,
        kind: 'settlement',
        detail: capitals.length > 0
          ? `Capital${capitals.length > 1 ? ' of several realms' : ` of ${capitals[0].territory_label ?? capitals[0].territory_id}`}`
          : population
            ? `${Math.round(population.population).toLocaleString('en-US')} people (${formatInternalYear(population.observation_year)})`
            : 'Historic settlement',
        longitude: row.longitude,
        latitude: row.latitude,
        startYear: row.valid_from,
        endYear: row.valid_to,
        population: population?.population ?? null,
        populationYear: population?.observation_year ?? null,
        globalRank: population?.globalRank ?? null,
        isCapital: capitals.length > 0,
      }
    }).sort((first, second) => (
      Number(second.name.toLocaleLowerCase() === query.toLocaleLowerCase()) - Number(first.name.toLocaleLowerCase() === query.toLocaleLowerCase())
      || (first.globalRank ?? Number.MAX_SAFE_INTEGER) - (second.globalRank ?? Number.MAX_SAFE_INTEGER)
      || first.name.localeCompare(second.name)
      || first.id.localeCompare(second.id)
    )).slice(0, 30)
    const landmarks = takeActiveLandmarks(this.database.prepare(`
      SELECT * FROM landmarks
      WHERE (label LIKE ? ESCAPE '\\' COLLATE NOCASE OR description LIKE ? ESCAPE '\\' COLLATE NOCASE)
        AND ${LANDMARK_YEAR_SQL}
        AND ${LANDMARK_NOT_SETTLEMENT_SQL}
      ORDER BY (sitelink_count IS NULL), sitelink_count DESC, label
      ${yearGrain ? 'LIMIT ?' : ''}
    `).all(pattern, pattern, year, year, ...(yearGrain ? [30] : [])), year, offsetMs, grain, 30)
      .map((row) => ({
        id: `landmark:${row.qid}`,
        name: row.label,
        kind: 'place',
        detail: row.description || 'Historic place',
        longitude: row.longitude,
        latitude: row.latitude,
        startYear: row.valid_from,
        endYear: row.valid_to,
        precision: finerPrecision(row.valid_from_precision, row.valid_to_precision),
      }))
    return {
      query,
      year: yearPayload(year, grain, offsetMs),
      results: [...countries, ...territories, ...settlements, ...landmarks].slice(0, 50),
    }
  }

  // Every name the global search can find on the map, across all years: the realms (one
  // entry per displayed name and lifespan, with the slice where it reaches furthest, the
  // lifespan its card gives it, and how many years that name is mapped), today's countries,
  // the settlements with each of their names and the years those names apply, where they
  // stand, today's country, and their world rank at each published observation, and the
  // notable places. Cities and places carry the realms they were the recorded capital of.
  // Alliances and other relations between realms are left out, as are landmarks that are the
  // same place as a settlement (the settlement carries it) and settlements never placed in
  // time. The search side (server/search/map-names.mjs) decides what matches and which year
  // each result opens at.
  nameCatalog() {
    const realmEntries = this.realmNameEntries()
    const otherNames = this.realmOtherNames()
    const realms = realmEntries.map((realm) => ({
      id: `territory:${realm.row.id}`,
      name: realm.name,
      // The other names a gazetteer gives the realm ("Persian Empire" for the Achaemenid Empire).
      otherNames: otherNames.get(realm.name) ?? [],
      // The years the realm's card shows (territoryLifespan), so a search result and the card
      // it opens never disagree: "Chimu Empire" spans its years as Chimor too.
      startYear: realm.lifespan.startYear,
      endYear: realm.lifespan.endYear,
      year: realm.row.valid_from,
      area: realm.area,
      mappedYears: realm.mappedYears,
    }))
    const capitalsOf = this.capitalRealmResolver()

    const countries = this.database.prepare(`
      SELECT natural_earth_id, name, population_estimate
      FROM current_countries
      ORDER BY name, natural_earth_id
    `).all().map((row) => ({
      id: `country:${row.natural_earth_id}`,
      name: row.name,
      startYear: this.latestTerritoryYear + 1,
      endYear: null,
      population: row.population_estimate,
    }))

    const namesBySettlement = new Map()
    for (const row of this.database.prepare(`
      SELECT settlement_id, source_id, name, name_type, valid_from, valid_to
      FROM settlement_names
      ORDER BY settlement_id, id
    `).all()) {
      addMapArray(namesBySettlement, row.settlement_id, {
        name: row.name,
        sourceId: row.source_id,
        nameType: row.name_type,
        startYear: row.valid_from,
        endYear: row.valid_to,
      })
    }
    const capitalClaimsBySettlement = new Map()
    for (const row of this.database.prepare(`
      SELECT settlement_id, territory_id, territory_label, valid_from, valid_to
      FROM settlement_capital_claims
      WHERE scope IS NULL OR scope <> 'present-day country'
      ORDER BY settlement_id, id
    `).all()) {
      addMapArray(capitalClaimsBySettlement, row.settlement_id, row)
    }
    // A notable place that is the same place as a settlement lends it the realms Wikidata
    // records it as the capital of (Cusco, of the Inca Empire; Chang'an, of the Tang Dynasty,
    // at Xi'an), with the years each statement gives: the statements the city's card reads.
    const landmarkCapitalsBySettlement = new Map()
    for (const row of this.database.prepare(`
      SELECT DISTINCT si.settlement_id, l.qid, l.capital_periods_json
      FROM landmarks l
      JOIN settlement_identities si
        ON (si.system = 'wikidata' AND si.value = l.qid)
        OR (si.system = 'pleiades' AND l.pleiades_id IS NOT NULL AND si.value = l.pleiades_id)
      WHERE l.capital_periods_json <> '[]'
      ORDER BY si.settlement_id, l.qid
    `).all()) {
      for (const period of landmarkCapitalPeriods(row.capital_periods_json)) addMapArray(landmarkCapitalsBySettlement, row.settlement_id, period)
    }
    const cityLandmarks = this.cityLandmarkJoin()
    for (const [settlementId, landmarks] of cityLandmarks.landmarksBySettlement) {
      for (const landmark of landmarks) {
        for (const period of landmarkCapitalPeriods(landmark.capital_periods_json)) addMapArray(landmarkCapitalsBySettlement, settlementId, period)
      }
    }
    const ranks = this.settlementRankHistory()
    const settlements = this.database.prepare(`
      SELECT s.id, s.canonical_key, s.label, s.valid_from, s.valid_to, s.country, s.longitude, s.latitude, s.validity_claim_json,
             (SELECT MIN(p.observation_year) FROM settlement_population_claims p WHERE p.settlement_id = s.id) AS first_observation_year,
             (SELECT MAX(p.population) FROM settlement_population_claims p WHERE p.settlement_id = s.id) AS peak_population
      FROM settlements s
      WHERE s.valid_from IS NOT NULL
      ORDER BY s.canonical_key
    `).all().map((row) => ({
      id: `settlement:${row.canonical_key}`,
      name: row.label,
      startYear: row.valid_from,
      endYear: row.valid_to,
      country: row.country,
      longitude: row.longitude,
      latitude: row.latitude,
      firstObservationYear: row.first_observation_year,
      population: row.peak_population,
      // Recorded only as it is today (Natural Earth alone): its 2020 start is not a founding.
      presentDayOnly: jsonValue(row.validity_claim_json, {})?.interpretation === PRESENT_DAY_REFERENCE,
      ranks: ranks.get(row.id) ?? [],
      names: namesBySettlement.get(row.id) ?? [],
      capitalOf: capitalsOf([
        ...(capitalClaimsBySettlement.get(row.id) ?? []).map((claim) => ({
          wikidataId: claim.territory_id,
          label: claim.territory_label,
          startYear: claim.valid_from,
          endYear: claim.valid_to,
        })),
        ...(landmarkCapitalsBySettlement.get(row.id) ?? []),
      ], { startYear: row.valid_from, endYear: row.valid_to, longitude: row.longitude, latitude: row.latitude }),
    }))

    const landmarks = this.database.prepare(`
      SELECT qid, label, description, longitude, latitude, valid_from, valid_from_precision, valid_to, valid_to_precision,
             instance_of_json, sitelink_count, capital_periods_json
      FROM landmarks
      WHERE ${LANDMARK_NOT_SETTLEMENT_SQL}
      ORDER BY qid
    `).all().map((row) => ({
      id: `landmark:${row.qid}`,
      name: row.label,
      description: row.description || null,
      longitude: row.longitude,
      latitude: row.latitude,
      // Where it is today, and the settlement a city-class place is the same place as.
      country: this.presentCountryAt(row.longitude, row.latitude),
      settlementId: cityLandmarks.settlementByLandmark.has(row.qid)
        ? `settlement:${cityLandmarks.settlementByLandmark.get(row.qid).canonical_key}`
        : null,
      startYear: row.valid_from,
      startPrecision: row.valid_from_precision,
      endYear: row.valid_to,
      endPrecision: row.valid_to_precision,
      types: jsonValue(row.instance_of_json, []),
      sitelinks: typeof row.sitelink_count === 'number' ? row.sitelink_count : 0,
      capitalOf: capitalsOf(landmarkCapitalPeriods(row.capital_periods_json), {
        startYear: row.valid_from,
        endYear: row.valid_to,
        longitude: row.longitude,
        latitude: row.latitude,
      }),
    }))

    return {
      currentYear: this.currentYear,
      realms,
      countries,
      settlements,
      landmarks,
    }
  }

  // The realms of the name catalog, built once per index: one entry per displayed name and
  // lifespan, with the slice where it reaches furthest, how many years that name is mapped,
  // its Wikidata ids, and the years and extent of each of its border maps.
  realmNameEntries() {
    if (this.realmNameEntriesCache) return this.realmNameEntriesCache
    const realmsByLifespan = new Map()
    const territories = this.database.prepare(`
      SELECT id, name, wikidata_id, valid_from, valid_to, area_sq_km, min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE territory_type = 'POLITY'
      ORDER BY id
    `).all()
    for (const row of territories) {
      const name = realmDisplayName(row.name)
      if (!name) continue
      const area = Number.isFinite(row.area_sq_km) ? row.area_sq_km : 0
      const mappedYears = row.valid_to - row.valid_from + 1
      // One entry per name and lifespan: the Lombard, the medieval and the modern Kingdom of
      // Italy are three realms a reader can find, each with its own years.
      const lifespan = this.territoryLifespan(row)
      const key = `${name}\u0000${lifespan.startYear}\u0000${lifespan.endYear}`
      const extent = [row.valid_from, row.valid_to, row.min_lon, row.min_lat, row.max_lon, row.max_lat]
      const realm = realmsByLifespan.get(key)
      if (!realm) {
        realmsByLifespan.set(key, { name, row, area, mappedYears, lifespan, wikidataIds: new Set(row.wikidata_id ? [row.wikidata_id] : []), extents: [extent] })
        continue
      }
      realm.mappedYears += mappedYears
      realm.extents.push(extent)
      if (row.wikidata_id) realm.wikidataIds.add(row.wikidata_id)
      // The slice where the realm reaches furthest stands for it; an equal reach keeps the earlier slice.
      if (area > realm.area || (area === realm.area && row.valid_from < realm.row.valid_from)) {
        realm.row = row
        realm.area = area
      }
    }
    this.realmNameEntriesCache = [...realmsByLifespan.values()]
    return this.realmNameEntriesCache
  }

  // The other names of the realms, by the name the map shows each under, with their source:
  // the names the Pleiades gazetteer gives the state it records under that name.
  realmOtherNames() {
    if (this.realmOtherNamesCache) return this.realmOtherNamesCache
    const names = new Map()
    this.realmOtherNamesCache = names
    const stored = this.database.prepare(`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'realm_other_names'`).get()
    if (!stored) return names
    for (const row of this.database.prepare(`
      SELECT realm_name, name, source_id, source_record, source_url
      FROM realm_other_names
      ORDER BY realm_name, id
    `).all()) {
      addMapArray(names, row.realm_name, { name: row.name, sourceId: row.source_id, sourceRecord: row.source_record, sourceUrl: row.source_url })
    }
    return names
  }

  // The capital-claim resolver over the catalog's realms (realmCapitalResolver), built once.
  capitalRealmResolver() {
    this.capitalRealmResolverCache ??= this.realmCapitalResolver(this.realmNameEntries())
    return this.capitalRealmResolverCache
  }

  // Today's country a point lies in, by the installed present-day borders, or null when it
  // lies inside none of them (a place just off a simplified coast).
  presentCountryAt(longitude, latitude) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null
    this.countryCandidatesStatement ??= this.database.prepare(`
      SELECT c.id, c.name, c.geometry_json
      FROM current_country_bounds b
      JOIN current_countries c ON c.id = b.id
      WHERE b.min_lon <= ? AND b.max_lon >= ? AND b.min_lat <= ? AND b.max_lat >= ?
      ORDER BY c.id
    `)
    for (const country of this.countryCandidatesStatement.all(longitude, longitude, latitude, latitude)) {
      let polygons = this.countryShapes.get(country.id)
      if (!polygons) {
        const geometry = jsonValue(country.geometry_json, null)
        polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : []
        this.countryShapes.set(country.id, polygons)
      }
      if (pointInMultiPolygon(longitude, latitude, polygons)) return country.name
    }
    return null
  }

  // Each notable place of a city class and the settlement it is the same place as: a settlement
  // within SAME_PLACE_KM whose records give the place's own name ("Byzantium", which the
  // history tables give Constantinople; "Chang'an" for Xi'an's "Changan"). Such a place takes
  // that settlement's country and today's name, and the settlement takes the realms Wikidata
  // states the place was the capital of, as it does from a notable place it shares an
  // identifier with; search and the city's card read both from here. Built once per index.
  cityLandmarkJoin() {
    if (this.cityLandmarkJoinCache) return this.cityLandmarkJoinCache
    const settlementByLandmark = new Map()
    const landmarksBySettlement = new Map()
    const nearby = this.database.prepare(`
      SELECT s.id, s.canonical_key, s.label, s.longitude, s.latitude
      FROM settlement_bounds b
      JOIN settlements s ON s.id = b.id
      WHERE b.min_lon <= ? AND b.max_lon >= ? AND b.min_lat <= ? AND b.max_lat >= ?
        AND s.valid_from IS NOT NULL
      ORDER BY s.id
    `)
    const namesOf = this.database.prepare('SELECT source_id, name FROM settlement_names WHERE settlement_id = ? ORDER BY id')
    const landmarks = this.database.prepare(`
      SELECT qid, label, longitude, latitude, instance_of_json, capital_periods_json
      FROM landmarks
      WHERE ${LANDMARK_NOT_SETTLEMENT_SQL}
      ORDER BY qid
    `).all()
    for (const landmark of landmarks) {
      if (!isCityClassPlace(jsonValue(landmark.instance_of_json, []))) continue
      const key = plainNameKey(landmark.label)
      if (!key) continue
      const latitudeSpan = SAME_PLACE_KM / KM_PER_DEGREE
      const longitudeSpan = latitudeSpan / Math.max(0.05, Math.cos((landmark.latitude * Math.PI) / 180))
      let best = null
      for (const settlement of nearby.all(
        landmark.longitude + longitudeSpan, landmark.longitude - longitudeSpan,
        landmark.latitude + latitudeSpan, landmark.latitude - latitudeSpan,
      )) {
        const distance = distanceKm(landmark.longitude, landmark.latitude, settlement.longitude, settlement.latitude)
        if (distance > SAME_PLACE_KM || (best && distance >= best.distance)) continue
        // A population table's other-name field lists several names apart with commas.
        const names = [settlement.label, ...namesOf.all(settlement.id).flatMap((name) => (
          HISTORY_TABLE_SOURCE_IDS.has(name.source_id) ? String(name.name).split(',') : [name.name]
        ))]
        if (names.some((name) => plainNameKey(name) === key)) best = { settlement, distance }
      }
      if (!best) continue
      settlementByLandmark.set(landmark.qid, best.settlement)
      addMapArray(landmarksBySettlement, best.settlement.id, landmark)
    }
    this.cityLandmarkJoinCache = { settlementByLandmark, landmarksBySettlement }
    return this.cityLandmarkJoinCache
  }

  // The capital statements of the notable places that are a settlement: those sharing an
  // identifier with it, and the same-named places of a city class beside it (cityLandmarkJoin).
  settlementCapitalStatements(settlementId) {
    this.landmarkCapitalStatement ??= this.database.prepare(`
      SELECT DISTINCT l.qid, l.capital_periods_json
      FROM landmarks l
      JOIN settlement_identities si
        ON (si.system = 'wikidata' AND si.value = l.qid)
        OR (si.system = 'pleiades' AND l.pleiades_id IS NOT NULL AND si.value = l.pleiades_id)
      WHERE si.settlement_id = ? AND l.capital_periods_json <> '[]'
      ORDER BY l.qid
    `)
    const claims = []
    for (const landmark of this.landmarkCapitalStatement.all(settlementId)) claims.push(...landmarkCapitalPeriods(landmark.capital_periods_json))
    for (const landmark of this.cityLandmarkJoin().landmarksBySettlement.get(settlementId) ?? []) {
      claims.push(...landmarkCapitalPeriods(landmark.capital_periods_json))
    }
    return claims
  }

  // The years each realm (by Wikidata id) has a notable place stated as its capital with a start
  // or an end year; an open end runs on without limit (statedCapitalsAt). Built once per index.
  realmDatedCapitalSpans() {
    if (this.realmDatedCapitalSpansCache) return this.realmDatedCapitalSpansCache
    const spans = new Map()
    for (const landmark of this.database.prepare("SELECT capital_periods_json FROM landmarks WHERE capital_periods_json <> '[]'").all()) {
      for (const claim of landmarkCapitalPeriods(landmark.capital_periods_json)) {
        if (claim.startYear === null && claim.endYear === null) continue
        addMapArray(spans, claim.wikidataId, {
          startYear: claim.startYear ?? Number.NEGATIVE_INFINITY,
          endYear: claim.endYear ?? Number.POSITIVE_INFINITY,
        })
      }
    }
    this.realmDatedCapitalSpansCache = spans
    return spans
  }

  // Today's name of a settlement: Natural Earth's own for the place it draws, else the
  // record's own label, written as fully as its records write it ("Xi'an" for "Xian").
  // Pleiades writes names in their own languages ("Romē"); today's name is not one of them.
  settlementModernName(settlementId, label, names = null) {
    const rows = names ?? this.database.prepare('SELECT source_id AS sourceId, name, name_type AS nameType FROM settlement_names WHERE settlement_id = ? ORDER BY id').all(settlementId)
    const todayName = rows.find((name) => name.sourceId === 'natural-earth-populated-places' && name.nameType === 'present-day name')?.name ?? null
    return properNameForm(
      todayName ?? label,
      todayName ? [] : rows.filter((name) => name.sourceId !== 'pleiades').map((name) => name.name),
    )
  }

  // The realms Wikidata's capital statements for a settlement's notable-place records name on
  // the map in a given year (settlementCapitalStatements), as the card's capital entries: the
  // same statements and years search offers as this city's capital realms. Read when the
  // reviewed claims record no capital that year.
  statedCapitalsAt(row, year) {
    // A statement without dates would stretch over the realm’s whole life, so it is read only in
    // years no dated statement covers for that realm: Chang’an for the Tang Dynasty in 750, but
    // not Konye-Urgench for the Khanate of Khiva once Khiva is dated as its capital.
    const datedSpans = this.realmDatedCapitalSpans()
    const claims = this.settlementCapitalStatements(row.id)
      .filter((claim) => claim.startYear !== null || claim.endYear !== null
        || !(datedSpans.get(claim.wikidataId) ?? []).some((span) => span.startYear <= year && span.endYear >= year))
    if (claims.length === 0) return []
    const realmsById = new Map(this.realmNameEntries().map((realm) => [`territory:${realm.row.id}`, realm]))
    const place = { startYear: row.valid_from, endYear: row.valid_to, longitude: row.longitude, latitude: row.latitude }
    return this.capitalRealmResolver()(claims, place)
      .filter((span) => span.startYear <= year && span.endYear >= year && realmsById.has(span.id))
      .map((span) => {
        const realm = realmsById.get(span.id)
        const wikidataIds = [...realm.wikidataIds].sort()
        return {
          territoryId: wikidataIds[0] ?? span.id,
          territoryLabel: realm.name,
          scope: null,
          startYear: span.startYear,
          endYear: span.endYear,
          startPrecision: null,
          startOffsetMs: null,
          endPrecision: null,
          endOffsetMs: null,
          sourceId: STATED_CAPITAL_SOURCE_ID,
          sourceIds: [STATED_CAPITAL_SOURCE_ID],
          territoryIds: wikidataIds,
          startBasis: null,
          // The years are those the statement, the realm and the place share.
          derivedFromSources: true,
          claim: { realmId: span.id },
        }
      })
      .sort((left, right) => left.startYear - right.startYear || left.territoryLabel.localeCompare(right.territoryLabel))
  }

  // Turns recorded capital claims (a Wikidata realm id, a realm's name, and the years when
  // the source gives them) into the realm entries of the name catalog they name, by Wikidata
  // id, or by name when the claim's realm and Cliopatria's are written alike ("Byzantine
  // Empire"). A realm is named only for years when the claim, the realm and the place all
  // hold, and only when the realm's own borders reach the place in those years: Cliopatria
  // gives one Wikidata id to realms far apart in time and space (Assyria and modern Syria; the
  // Tahirids of Khorasan and of Yemen). A claim without years says only that the place was a
  // capital at some time, so it names a realm only where its id stands for a single realm
  // (not the Abbasid Caliphate and the Buyid Dynasty at once). Each realm once, with the
  // years the place was its capital: how many (two sources stating the same years count them
  // once), the first and the last.
  realmCapitalResolver(realmEntries) {
    const byWikidata = new Map()
    const byName = new Map()
    const namesByWikidata = new Map()
    for (const realm of realmEntries) {
      for (const wikidataId of realm.wikidataIds) {
        addMapArray(byWikidata, wikidataId, realm)
        if (!namesByWikidata.has(wikidataId)) namesByWikidata.set(wikidataId, new Set())
        namesByWikidata.get(wikidataId).add(realm.name)
      }
      addMapArray(byName, realm.name.normalize('NFKC').toLocaleLowerCase('en-US'), realm)
    }
    return (claims, place = {}) => {
      const placeStart = Number.isSafeInteger(place.startYear) ? place.startYear : null
      const placeEnd = Number.isSafeInteger(place.endYear) ? place.endYear : null
      const spans = new Map()
      for (const claim of claims) {
        const claimStart = Number.isSafeInteger(claim.startYear) ? claim.startYear : null
        const claimEnd = Number.isSafeInteger(claim.endYear) ? claim.endYear : null
        const dated = claimStart !== null || claimEnd !== null
        const named = typeof claim.label === 'string' ? byName.get(claim.label.normalize('NFKC').toLocaleLowerCase('en-US')) ?? [] : []
        const singleRealm = (namesByWikidata.get(claim.wikidataId)?.size ?? 0) === 1
        const byId = dated || singleRealm ? byWikidata.get(claim.wikidataId) ?? [] : []
        for (const realm of new Set([...byId, ...named])) {
          const startYear = Math.max(realm.lifespan.startYear, claimStart ?? -Infinity, placeStart ?? -Infinity)
          const endYear = Math.min(realm.lifespan.endYear, claimEnd ?? Infinity, placeEnd ?? Infinity)
          if (startYear > endYear || !realmReaches(realm, place, startYear, endYear)) continue
          addMapArray(spans, `territory:${realm.row.id}`, [startYear, endYear])
        }
      }
      return [...spans].map(([id, periods]) => {
        periods.sort((left, right) => left[0] - right[0])
        let years = 0
        let reached = -Infinity
        for (const [startYear, endYear] of periods) {
          years += Math.max(0, endYear - Math.max(startYear, reached + 1) + 1)
          reached = Math.max(reached, endYear)
        }
        return { id, years, startYear: periods[0][0], endYear: reached }
      })
    }
  }

  // Each settlement's world rank at every year it has a published population, as the map
  // ranks settlements for a year (settlementSelection): one observation per settlement, the
  // nearest to the year from the preferred source, among the settlements on the map that
  // year. A present-day observation (Natural Earth's 2020) stands for today. Returns
  // settlement id -> [[year, rank, population], ...].
  settlementRankHistory() {
    const periods = this.database.prepare(`
      SELECT rp.settlement_id, rp.source_id, rp.valid_from, rp.valid_to, rp.observation_year, rp.population,
             rp.population_claim_id, s.valid_from AS settlement_from, s.valid_to AS settlement_to
      FROM settlement_rank_periods rp
      JOIN settlements s ON s.id = rp.settlement_id
      WHERE s.valid_from IS NOT NULL
    `).all().map((period) => ({
      ...period,
      from: Math.max(period.valid_from, period.settlement_from),
      to: period.settlement_to === null ? period.valid_to : Math.min(period.valid_to, period.settlement_to),
    })).filter((period) => period.from <= period.to).sort((left, right) => left.from - right.from)
    const years = [...new Set(periods.map((period) => period.observation_year))].sort((left, right) => left - right)
    const history = new Map()
    let active = []
    let next = 0
    for (const year of years) {
      while (next < periods.length && periods[next].from <= year) active.push(periods[next++])
      active = active.filter((period) => period.to >= year)
      const selected = new Map()
      for (const period of active) {
        const previous = selected.get(period.settlement_id)
        if (!previous || comparePopulationForYear(period, previous, year) < 0) selected.set(period.settlement_id, period)
      }
      const populations = [...selected.values()].map((period) => period.population).sort((left, right) => right - left)
      for (const period of selected.values()) {
        if (period.observation_year !== year) continue
        // Settlements of equal size share a rank, as on the map.
        const rank = lowerBoundDescending(populations, period.population) + 1
        const shownYear = period.source_id === 'natural-earth-populated-places' ? Math.max(year, this.currentYear) : year
        addMapArray(history, period.settlement_id, [shownYear, rank, period.population])
      }
    }
    return history
  }

  feature(id, { year = this.currentYear, grain = 'year', offsetMs = 0 } = {}) {
    if (id.startsWith('landuse:')) return this.landUseDetail(id)
    if (id.startsWith('country:')) return this.currentCountryDetail(id.slice('country:'.length))
    if (id.startsWith('territory:')) return this.territoryDetail(Number(id.slice('territory:'.length)))
    if (id.startsWith('settlement:')) return this.settlementDetail(id.slice('settlement:'.length), year, grain, offsetMs)
    if (id.startsWith('landmark:')) return this.landmarkDetail(id.slice('landmark:'.length))
    if (id.startsWith('activity:')) return this.activityDetail(id)
    if (id.startsWith('biome:')) return this.biomeDetail(id.slice('biome:'.length))
    if (id.startsWith('periodlanduse:')) return this.periodLandUseDetail(id)
    return null
  }

  settlementMatches(system, values) {
    const wanted = new Set((Array.isArray(values) ? values : []).map((value) => String(value)).filter(Boolean))
    if (!wanted.size) return []
    return this.database.prepare('SELECT value FROM settlement_identities WHERE system = ? ORDER BY value').all(String(system ?? ''))
      .map((row) => row.value)
      .filter((value) => wanted.has(value))
  }

  settlementIdentityValues(system) {
    return this.database.prepare('SELECT value FROM settlement_identities WHERE system = ? ORDER BY value').all(String(system ?? ''))
      .map((row) => row.value)
  }

  settlementDetail(canonicalKey, year, grain = 'year', offsetMs = 0) {
    const row = this.database.prepare('SELECT * FROM settlements WHERE canonical_key = ?').get(canonicalKey)
      ?? this.settlementByNaturalEarthKey(canonicalKey)
    if (!row) return null
    const periodName = this.settlementNamesAt(year, grain, offsetMs).get(row.id) ?? null
    const selection = this.settlementSelection(year, grain, offsetMs)
    const population = selection.populations.get(row.id) ?? null
    const capitals = this.settlementCapitalsAt(year, grain, offsetMs).get(row.id) ?? []
    const identities = this.database.prepare(`
      SELECT system, value, claim_json
      FROM settlement_identities
      WHERE settlement_id = ?
      ORDER BY system, value
    `).all(row.id).map((identity) => {
      const claim = jsonValue(identity.claim_json, {})
      return {
        system: identity.system,
        value: identity.value,
        sourceIds: Array.isArray(claim.sourceIds) ? claim.sourceIds : [],
        claim,
      }
    })
    const names = this.database.prepare(`
      SELECT source_id, source_record, name, attested_name, language, name_type,
             valid_from, valid_to,
             valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
             valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
             claim_json
      FROM settlement_names
      WHERE settlement_id = ?
      ORDER BY COALESCE(valid_from, -1000000), COALESCE(valid_to, 1000000), source_id, name
    `).all(row.id).map((name) => {
      const claim = jsonValue(name.claim_json, {})
      return {
        sourceId: name.source_id,
        sourceIds: Array.isArray(claim.sourceIds) ? claim.sourceIds : [name.source_id],
        sourceRecord: name.source_record,
        name: name.name,
        attestedName: name.attested_name,
        language: name.language,
        nameType: name.name_type,
        startYear: name.valid_from,
        endYear: name.valid_to,
        startPrecision: name.valid_from_precision,
        startOffsetMs: name.valid_from_offset_ms,
        endPrecision: name.valid_to_precision,
        endOffsetMs: name.valid_to_offset_ms,
        claim,
      }
    })
    const populationClaims = this.database.prepare(`
      SELECT source_id, source_record, source_city, source_country, observation_year,
             source_year, population, certainty, longitude, latitude
      FROM settlement_population_claims
      WHERE settlement_id = ?
      ORDER BY observation_year, source_id, source_record
    `).all(row.id).map((claim) => ({
      sourceId: claim.source_id,
      sourceRecord: claim.source_record,
      sourceCity: claim.source_city,
      sourceCountry: claim.source_country,
      observationYear: claim.observation_year,
      sourceYear: claim.source_year,
      population: claim.population,
      certainty: claim.certainty,
      longitude: claim.longitude,
      latitude: claim.latitude,
    }))
    const capitalClaims = this.database.prepare(`
      SELECT source_id, territory_id, territory_label, scope, valid_from, valid_to,
             valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
             valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
             claim_json
      FROM settlement_capital_claims
      WHERE settlement_id = ?
      ORDER BY COALESCE(valid_from, 1000000), territory_label, territory_id
    `).all(row.id).map((claim) => settlementCapitalPayload(claim))
    // The year's capitals by the one rule the map and the List also read (addStatedCapitalsAt):
    // the reviewed ones, or without one, those Wikidata states with dates for the place then.
    const activeCapitals = capitals.map((claim) => settlementCapitalPayload(claim))
    capitalClaims.push(...activeCapitals.filter((claim) => claim.sourceId === STATED_CAPITAL_SOURCE_ID))
    const identityMap = {}
    for (const identity of identities) {
      const previous = identityMap[identity.system]
      identityMap[identity.system] = previous === undefined
        ? identity.value
        : Array.isArray(previous) ? [...previous, identity.value] : [previous, identity.value]
    }
    const coordinateClaim = jsonValue(row.coordinate_claim_json, {})
    const validityClaim = jsonValue(row.validity_claim_json, {})
    const sourceIds = new Set([
      ...(Array.isArray(coordinateClaim.sourceIds) ? coordinateClaim.sourceIds : []),
      ...(Array.isArray(validityClaim.sourceIds) ? validityClaim.sourceIds : []),
      ...identities.flatMap((identity) => identity.sourceIds),
      ...names.flatMap((name) => name.sourceIds),
      ...populationClaims.map((claim) => claim.sourceId),
      ...capitalClaims.flatMap((claim) => claim.sourceIds),
    ])
    if (Object.keys(coordinateClaim).length > 0 || Object.keys(validityClaim).length > 0) {
      sourceIds.add('settlement-claims')
    }
    if (row.pleiades_id) sourceIds.add('pleiades')
    const displayName = periodName?.name ?? row.label
    const activeAtYear = settlementRowActiveAt(row, year, offsetMs, grain)
    const selectedPopulation = population ? {
      value: population.population,
      observationYear: population.observation_year,
      relationship: population.observation_year === year ? 'exact' : 'nearest',
      sourceId: population.source_id,
      sourceRecord: population.source_record,
      sourceCity: population.source_city,
      sourceCountry: population.source_country,
      sourceYear: population.source_year,
      certainty: population.certainty,
      globalRank: population.globalRank,
      source: this.sourceDetail(population.source_id),
    } : null
    return {
      // The id it was asked for, so a link saved under an earlier id opens its card.
      id: `settlement:${canonicalKey}`,
      kind: 'settlement',
      name: displayName,
      displayName,
      // Today's name: Natural Earth's own for the place it draws ("Chennai" for the history
      // table's Madras, "Xi'an" for its "Xian"), else the record's own label.
      modernName: this.settlementModernName(row.id, row.label, names),
      nameStatus: periodName ? 'period' : 'modern',
      periodNameAvailable: Boolean(periodName),
      description: activeCapitals.length > 0 ? 'Historical capital and settlement' : 'Historical settlement',
      location: {
        longitude: row.longitude,
        latitude: row.latitude,
        country: row.country,
        sourceIds: coordinateClaim.sourceIds ?? [],
        claim: coordinateClaim,
      },
      time: {
        startYear: row.valid_from,
        endYear: row.valid_to,
        label: settlementValidityLabel(row.valid_from, row.valid_to, validityClaim),
        precision: row.validity_precision,
        startPrecision: row.valid_from_precision,
        startOffsetMs: row.valid_from_offset_ms,
        endPrecision: row.valid_to_precision,
        endOffsetMs: row.valid_to_offset_ms,
        activeAtYear,
        selected: yearPayload(year, grain, offsetMs),
        sourceIds: validityClaim.sourceIds ?? [],
        claim: validityClaim,
      },
      population: selectedPopulation,
      populationValue: selectedPopulation?.value ?? null,
      populationYear: selectedPopulation?.observationYear ?? null,
      populationRelationship: selectedPopulation?.relationship ?? null,
      populationSourceId: selectedPopulation?.sourceId ?? null,
      globalRank: selectedPopulation?.globalRank ?? null,
      tier: settlementTier({
        globalRank: selectedPopulation?.globalRank ?? null,
        population: selectedPopulation?.value ?? null,
        largestPopulation: selection.largestPopulation,
      }),
      isCapital: activeCapitals.length > 0,
      capitalOf: activeCapitals.map((claim) => claim.territoryLabel ?? claim.territoryId),
      capitalTerritoryIds: activeCapitals.map((claim) => claim.territoryId),
      capitals: activeCapitals,
      identities: identityMap,
      identityClaims: identities,
      names,
      populationClaims,
      capitalClaims,
      links: {
        wikidata: row.wikidata_id ? `https://www.wikidata.org/wiki/${row.wikidata_id}` : null,
        pleiades: row.pleiades_id ? `https://pleiades.stoa.org/places/${row.pleiades_id}` : null,
      },
      credits: this.credits(sourceIds),
    }
  }

  // A settlement opened by the id it had before its Natural Earth place joined a history-table
  // city of the same name ("ne:1159149967", now Kyoto's own record): links saved earlier keep
  // opening the same place.
  settlementByNaturalEarthKey(canonicalKey) {
    const match = /^ne:([1-9]\d*)$/u.exec(String(canonicalKey ?? ''))
    if (!match) return null
    return this.database.prepare(`
      SELECT s.*
      FROM settlement_identities si
      JOIN settlements s ON s.id = si.settlement_id
      WHERE si.system = 'natural-earth-populated-places' AND si.value = ?
    `).get(match[1]) ?? null
  }

  // The realm drawn for one of these Wikidata items at some point in a span: prefers direct
  // wikidata_id matches in `wikidataIds` priority order and plain realm names over parenthesized
  // shadow rows, picking the one drawn in `year` when present, otherwise the longest in [from, to].
  realmDrawnIn({ wikidataIds = [], year, from, to } = {}) {
    const ids = [...new Set((Array.isArray(wikidataIds) ? wikidataIds.map(String).filter(Boolean) : []))].slice(0, 120)
    if (ids.length === 0 || ![year, from, to].every(Number.isSafeInteger)) return null
    const { snapshots, initialTarget } = this.realmSnapshotsIn({ wikidataIds: ids, from, to, year })
    if (initialTarget) return initialTarget
    if (snapshots.length === 0) return null
    const first = snapshots[0]
    return { id: first.id, name: first.name, year: Math.min(Math.max(year, first.startYear), first.endYear) }
  }

  // Resolves best clickable territory record per Wikidata QID for historical realm continuity
  // (`Preceded by` / `Succeeded by`), choosing the border version closest to each candidate's
  // `referenceYear` while reporting the realm's overall mapped lifespan (`lifespanStart`..`lifespanEnd`).
  // Falls back from direct QID match to normalized name match, and finally (for direct dated
  // predecessors/successors when `fallbackPoints` are provided) to whichever territory covers
  // the current realm's representative points in the candidate's active year.
  realmsByWikidataIds({
    wikidataIds = [],
    referenceYear = null,
    candidates = [],
    fallbackPoints = [],
    excludeWikidataId = null,
  } = {}) {
    const candidateHints = Array.isArray(candidates) ? candidates : []
    const hintByQid = new Map()
    for (const hint of candidateHints) {
      if (hint && typeof hint.qid === 'string' && hint.qid) hintByQid.set(hint.qid, hint)
    }
    const ids = [...new Set([
      ...(Array.isArray(wikidataIds) ? wikidataIds.map(String).filter(Boolean) : []),
      ...hintByQid.keys(),
    ])].slice(0, 120)
    if (ids.length === 0) return {}
    if (this.territoriesColumns === undefined) {
      const cols = new Set(this.database.prepare('PRAGMA table_info(territories)').all().map((column) => column.name))
      this.territoriesColumns = cols
    }
    const hasSourceWikidata = this.territoriesColumns.has('source_wikidata_id')
    const hasTerritoryType = this.territoriesColumns.has('territory_type')
    const hasBounds = this.territoriesColumns.has('min_lon') && this.territoriesColumns.has('max_lat')
    const marks = ids.map(() => '?').join(',')
    const idWhere = hasSourceWikidata
      ? `(wikidata_id IN (${marks}) OR source_wikidata_id IN (${marks}))`
      : `wikidata_id IN (${marks})`
    const idParams = hasSourceWikidata ? [...ids, ...ids] : [...ids]
    const typeWhere = hasTerritoryType ? "AND COALESCE(territory_type, '') != 'RELATION'" : ''
    const selectCols = [
      'id',
      'name',
      'wikidata_id',
      hasSourceWikidata ? 'source_wikidata_id' : 'NULL AS source_wikidata_id',
      'valid_from',
      'valid_to',
      'area_sq_km',
      ...(hasBounds ? ['min_lon', 'min_lat', 'max_lon', 'max_lat'] : ['NULL AS min_lon', 'NULL AS min_lat', 'NULL AS max_lon', 'NULL AS max_lat']),
    ].join(', ')
    const rows = this.database.prepare(`
      SELECT ${selectCols}
      FROM territories
      WHERE ${idWhere} ${typeWhere}
      ORDER BY valid_from, valid_to, id
    `).all(...idParams)

    const wanted = new Set(ids)
    const grouped = new Map()
    for (const row of rows) {
      const qid = row.wikidata_id && wanted.has(row.wikidata_id)
        ? row.wikidata_id
        : (row.source_wikidata_id && wanted.has(row.source_wikidata_id) ? row.source_wikidata_id : null)
      if (!qid) continue
      const isDirect = row.wikidata_id === qid
      const isParen = /^\s*\(.*\)\s*$/u.test(String(row.name ?? ''))
      if (!grouped.has(qid)) grouped.set(qid, [])
      grouped.get(qid).push({ row, isDirect, isParen })
    }

    const pickBestRow = (pool, refYear) => {
      const distanceToRef = (row) => {
        if (!Number.isSafeInteger(refYear)) return 0
        if (row.valid_from <= refYear && refYear <= row.valid_to) return 0
        return row.valid_from > refYear ? row.valid_from - refYear : refYear - row.valid_to
      }
      return [...pool].sort((left, right) => (
        distanceToRef(left.row) - distanceToRef(right.row)
        || (Number.isFinite(right.row.area_sq_km) ? right.row.area_sq_km : -1) - (Number.isFinite(left.row.area_sq_km) ? left.row.area_sq_km : -1)
        || left.row.valid_from - right.row.valid_from
        || left.row.id - right.row.id
      ))[0].row
    }

    const out = {}
    for (const [qid, list] of grouped) {
      const directList = list.filter((entry) => entry.isDirect)
      const primaryPool = directList.length > 0 ? directList : list
      const nonParen = primaryPool.filter((entry) => !entry.isParen)
      const pool = nonParen.length > 0 ? nonParen : primaryPool
      const lifespanStart = Math.min(...pool.map((entry) => entry.row.valid_from))
      const lifespanEnd = Math.max(...pool.map((entry) => entry.row.valid_to))
      const hintRef = hintByQid.get(qid)?.referenceYear
      const refYear = Number.isSafeInteger(hintRef) ? hintRef : referenceYear
      const best = pickBestRow(pool, refYear)
      const hasBox = Number.isFinite(best.min_lon) && Number.isFinite(best.max_lon) && Number.isFinite(best.min_lat) && Number.isFinite(best.max_lat)
      out[qid] = {
        id: `territory:${best.id}`,
        name: territoryName(best),
        startYear: best.valid_from,
        endYear: best.valid_to,
        lifespanStart,
        lifespanEnd,
        matchBasis: 'qid',
        ...(hasBox ? { longitude: (best.min_lon + best.max_lon) / 2, latitude: (best.min_lat + best.max_lat) / 2 } : {}),
      }
    }

    // Pass 2: exact/parenthesized name match for unmatched continuity candidates within their era.
    if (hintByQid.size > 0) {
      const byNameStatement = this.database.prepare(`
        SELECT ${selectCols}
        FROM territories
        WHERE (LOWER(name) = LOWER(?) OR LOWER(name) = LOWER(?)) ${typeWhere}
        ORDER BY valid_from, valid_to, id
      `)
      for (const [qid, hint] of hintByQid) {
        if (out[qid]) continue
        const label = typeof hint.name === 'string' ? hint.name.trim() : ''
        if (label.length < 3) continue
        const refYear = Number.isSafeInteger(hint.referenceYear) ? hint.referenceYear : referenceYear
        const nameRows = byNameStatement.all(label, `(${label})`).filter((row) => {
          if (excludeWikidataId && row.wikidata_id === excludeWikidataId) return false
          if (Number.isSafeInteger(hint.startYear) && Number.isSafeInteger(hint.endYear)) {
            return row.valid_from <= hint.endYear + 25 && row.valid_to >= hint.startYear - 25
          }
          if (Number.isSafeInteger(refYear)) {
            return row.valid_from <= refYear + 50 && row.valid_to >= refYear - 50
          }
          return true
        })
        if (nameRows.length === 0) continue
        const pool = nameRows.map((row) => ({ row }))
        const lifespanStart = Math.min(...nameRows.map((row) => row.valid_from))
        const lifespanEnd = Math.max(...nameRows.map((row) => row.valid_to))
        const best = pickBestRow(pool, refYear)
        const hasBox = Number.isFinite(best.min_lon) && Number.isFinite(best.max_lon) && Number.isFinite(best.min_lat) && Number.isFinite(best.max_lat)
        out[qid] = {
          id: `territory:${best.id}`,
          name: territoryName(best),
          startYear: best.valid_from,
          endYear: best.valid_to,
          lifespanStart,
          lifespanEnd,
          matchBasis: 'name',
          ...(hasBox ? { longitude: (best.min_lon + best.max_lon) / 2, latitude: (best.min_lat + best.max_lat) / 2 } : {}),
        }
      }
    }

    // Pass 3: spatial point/centroid coverage fallback for direct dated predecessors/successors
    // whose own Wikidata item has no direct polygon in the border dataset (e.g. Allied administration
    // of Libya 1947–1951 CE -> whichever territory covers Libya's representative points in 1950 CE).
    const validPoints = Array.isArray(fallbackPoints)
      ? fallbackPoints.filter((pt) => Array.isArray(pt) && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))).slice(0, 24)
      : []
    if (validPoints.length > 0 && hintByQid.size > 0) {
      const spatialByYear = new Map()
      const rowByIdStatement = this.database.prepare(`SELECT ${selectCols} FROM territories WHERE id = ?`)
      const fallbackCoord = validPoints[validPoints.length - 1]
      for (const [qid, hint] of hintByQid) {
        if (out[qid] || !hint.direct) continue
        if (!hint.isPolity && !Number.isSafeInteger(hint.startYear) && !Number.isSafeInteger(hint.endYear)) continue
        const targetYear = Number.isSafeInteger(hint.referenceYear) ? hint.referenceYear : null
        if (targetYear === null) continue
        let covering = spatialByYear.get(targetYear)
        if (covering === undefined) {
          const holder = this.realmAt({ year: targetYear, points: validPoints })
          if (holder?.id?.startsWith('territory:')) {
            const numericId = Number(holder.id.slice('territory:'.length))
            const row = Number.isSafeInteger(numericId) ? rowByIdStatement.get(numericId) : null
            covering = row && !(excludeWikidataId && row.wikidata_id === excludeWikidataId) ? row : null
          } else {
            covering = null
          }
          spatialByYear.set(targetYear, covering)
        }
        if (!covering) continue
        out[qid] = {
          id: `territory:${covering.id}`,
          name: territoryName(covering),
          startYear: covering.valid_from,
          endYear: covering.valid_to,
          lifespanStart: covering.valid_from,
          lifespanEnd: covering.valid_to,
          year: targetYear,
          matchBasis: 'spatial',
          longitude: Number(fallbackCoord[0]),
          latitude: Number(fallbackCoord[1]),
        }
      }
    }

    return out
  }

  // Chronological Cliopatria border snapshots overlapping [from, to] for the prioritized
  // `wikidataIds` list, deduplicated per time slice (preferring direct `wikidata_id` matches in
  // `wikidataIds` priority order and non-parenthesized realm polygons over `(Shadow)` rows),
  // together with the initial target polygon at `year` (or midpoint) and its active capitals.
  // When no polygon overlaps `[from, to]`, also returns `nearestSnapshot` (closest mapped border
  // across time for `nearestWikidataIds ?? wikidataIds`) so pre-border reigns still get a honest
  // regional camera bbox and earliest/latest mapped-borders jump target.
  realmSnapshotsIn({ wikidataIds = [], nearestWikidataIds = null, from, to, year, deathYear = null } = {}) {
    const ids = [...new Set((Array.isArray(wikidataIds) ? wikidataIds.map(String).filter(Boolean) : []))].slice(0, 120)
    const fallbackIds = Array.isArray(nearestWikidataIds) && nearestWikidataIds.length > 0
      ? [...new Set(nearestWikidataIds.map(String).filter(Boolean))].slice(0, 120)
      : ids
    if (ids.length === 0 || ![from, to].every(Number.isSafeInteger) || from > to) {
      return { snapshots: [], initialTarget: null, capitals: [], nearestSnapshot: null }
    }
    const targetYear = Number.isSafeInteger(year) ? year : Math.round((from + to) / 2)
    if (this.territoriesColumns === undefined) {
      const cols = new Set(this.database.prepare('PRAGMA table_info(territories)').all().map((column) => column.name))
      this.territoriesColumns = cols
    }
    const hasSourceWikidata = this.territoriesColumns.has('source_wikidata_id')
    const hasTerritoryType = this.territoriesColumns.has('territory_type')
    const hasBounds = this.territoriesColumns.has('min_lon') && this.territoriesColumns.has('max_lat')
    const marks = ids.map(() => '?').join(',')
    const idWhere = hasSourceWikidata
      ? `(wikidata_id IN (${marks}) OR source_wikidata_id IN (${marks}))`
      : `wikidata_id IN (${marks})`
    const idParams = hasSourceWikidata ? [...ids, ...ids] : [...ids]
    const typeWhere = hasTerritoryType ? "AND COALESCE(territory_type, '') != 'RELATION'" : ''
    const selectCols = [
      'id',
      'name',
      'wikidata_id',
      hasSourceWikidata ? 'source_wikidata_id' : 'NULL AS source_wikidata_id',
      'valid_from',
      'valid_to',
      'area_sq_km',
      ...(hasBounds ? ['min_lon', 'min_lat', 'max_lon', 'max_lat'] : ['NULL AS min_lon', 'NULL AS min_lat', 'NULL AS max_lon', 'NULL AS max_lat']),
    ].join(', ')
    const rows = this.database.prepare(`
      SELECT ${selectCols}
      FROM territories
      WHERE valid_from <= ? AND valid_to >= ?
        ${typeWhere}
        AND ${idWhere}
      ORDER BY valid_from, valid_to, id
    `).all(to, from, ...idParams)
    if (rows.length === 0) {
      const nearestSnapshot = findNearestTerritorySnapshot(this, fallbackIds, from, to, {
        hasSourceWikidata,
        typeWhere,
        selectCols,
      })
      return { snapshots: [], initialTarget: null, capitals: [], nearestSnapshot }
    }

    const priorityById = new Map(ids.map((id, index) => [id, index]))
    const candidates = rows.map((row) => {
      const directPriority = row.wikidata_id && priorityById.has(row.wikidata_id) ? priorityById.get(row.wikidata_id) : Infinity
      const sourcePriority = row.source_wikidata_id && priorityById.has(row.source_wikidata_id) ? priorityById.get(row.source_wikidata_id) : Infinity
      const isSourceOnly = directPriority === Infinity
      const priority = isSourceOnly ? sourcePriority : directPriority
      const isParenthesized = /^\s*\(.*\)\s*$/u.test(String(row.name ?? ''))
      const clampedFrom = Math.max(row.valid_from, from)
      const clampedTo = Math.min(row.valid_to, to)
      return {
        row,
        isSourceOnly,
        priority,
        isParenthesized,
        area: Number.isFinite(row.area_sq_km) ? row.area_sq_km : -1,
        clampedFrom,
        clampedTo,
      }
    })

    const comparePreference = (left, right) => (
      Number(left.isSourceOnly) - Number(right.isSourceOnly)
      || left.priority - right.priority
      || Number(left.isParenthesized) - Number(right.isParenthesized)
      || right.area - left.area
      || left.row.id - right.row.id
    )

    const ranked = [...candidates].sort(comparePreference)
    const covered = []
    const hasUncoveredYear = (start, end) => {
      let cursor = start
      for (const [segStart, segEnd] of covered) {
        if (segEnd < cursor) continue
        if (segStart > cursor) return true
        cursor = segEnd + 1
        if (cursor > end) return false
      }
      return cursor <= end
    }
    const markCovered = (start, end) => {
      covered.push([start, end])
      covered.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      let write = 0
      for (let read = 1; read < covered.length; read += 1) {
        if (covered[read][0] <= covered[write][1] + 1) {
          covered[write][1] = Math.max(covered[write][1], covered[read][1])
        } else {
          write += 1
          covered[write] = covered[read]
        }
      }
      covered.length = write + 1
    }

    const bboxIou = (a, b) => {
      if (!a || !b) return 0
      const interW = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
      const interH = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
      const inter = interW * interH
      if (inter <= 0) return 0
      const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1])
      const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
      const union = areaA + areaB - inter
      return union > 0 ? inter / union : 0
    }
    const rowBbox = (row) => (
      Number.isFinite(row.min_lon) && Number.isFinite(row.min_lat) && Number.isFinite(row.max_lon) && Number.isFinite(row.max_lat)
        ? [row.min_lon, row.min_lat, row.max_lon, row.max_lat]
        : null
    )

    const accepted = []
    for (const candidate of ranked) {
      if (candidate.clampedFrom > candidate.clampedTo) continue
      if (!hasUncoveredYear(candidate.clampedFrom, candidate.clampedTo)) {
        // When a single polity's territory in one time slice is split across multiple distinct
        // non-parenthesized rows (e.g. Alexander's European Macedonia + Asian/Egyptian empire in
        // 331–324 BCE), merge non-duplicate sibling rows into the accepted snapshot so total area,
        // framing bbox, and highlighting cover the whole undivided realm.
        if (!candidate.isParenthesized && candidate.row.wikidata_id) {
          const host = accepted.find((entry) => (
            !entry.isParenthesized
            && entry.row.wikidata_id === candidate.row.wikidata_id
            && entry.row.valid_from === candidate.row.valid_from
            && entry.row.valid_to === candidate.row.valid_to
            && entry.row.id !== candidate.row.id
          ))
          if (host) {
            const candBox = rowBbox(candidate.row)
            const duplicate = [host.row, ...(host.siblings ?? [])].some((existing) => bboxIou(rowBbox(existing), candBox) >= 0.75)
            if (!duplicate) {
              host.siblings = host.siblings ? [...host.siblings, candidate.row] : [candidate.row]
            }
          }
        }
        continue
      }
      markCovered(candidate.clampedFrom, candidate.clampedTo)
      accepted.push(candidate)
    }
    if (accepted.length === 0) return { snapshots: [], initialTarget: null, capitals: [] }

    accepted.sort((left, right) => (
      left.row.valid_from - right.row.valid_from
      || left.row.valid_to - right.row.valid_to
      || left.priority - right.priority
      || left.row.id - right.row.id
    ))

    const geometryColumn = this.territoriesColumns.has('geometry_detail_json')
      ? 'geometry_detail_json'
      : this.territoriesColumns.has('geometry_json')
        ? 'geometry_json'
        : null
    const geometryByRowId = new Map()
    if (geometryColumn && accepted.length > 0) {
      const acceptedIds = accepted.flatMap((entry) => [entry.row.id, ...(entry.siblings ?? []).map((sibling) => sibling.id)])
      const geomMarks = acceptedIds.map(() => '?').join(',')
      const geomRows = this.database.prepare(`
        SELECT id, ${geometryColumn} AS geometry_json
        FROM territories
        WHERE id IN (${geomMarks})
      `).all(...acceptedIds)
      for (const geomRow of geomRows) {
        geometryByRowId.set(geomRow.id, jsonValue(geomRow.geometry_json, null))
      }
    }

    const combineGeometries = (rowIds) => {
      const polygons = []
      for (const rowId of rowIds) {
        const geom = geometryByRowId.get(rowId)
        if (!geom || typeof geom !== 'object') continue
        if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) polygons.push(geom.coordinates)
        else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) polygons.push(...geom.coordinates)
      }
      if (polygons.length === 0) return null
      return polygons.length === 1
        ? { type: 'Polygon', coordinates: polygons[0] }
        : { type: 'MultiPolygon', coordinates: polygons }
    }

    const snapshotEntries = accepted.map((entry) => {
      const { row, siblings = [] } = entry
      const allRows = [row, ...siblings]
      const rawBoxes = allRows.map(rowBbox).filter(Boolean)
      const combinedFallback = rawBoxes.length > 0
        ? [
            Math.min(...rawBoxes.map((b) => b[0])),
            Math.min(...rawBoxes.map((b) => b[1])),
            Math.max(...rawBoxes.map((b) => b[2])),
            Math.max(...rawBoxes.map((b) => b[3])),
          ]
        : null
      const combinedGeom = combineGeometries(allRows.map((item) => item.id))
      const bbox = dominantGeometryBbox(combinedGeom, combinedFallback)
      const finiteAreas = allRows.map((item) => item.area_sq_km).filter(Number.isFinite)
      const areaSqKm = finiteAreas.length > 0 ? finiteAreas.reduce((sum, value) => sum + value, 0) : null
      const extraIds = siblings.map((sibling) => `territory:${sibling.id}`)
      return {
        entry,
        snapshot: {
          id: `territory:${row.id}`,
          name: territoryName(row),
          wikidataId: row.wikidata_id ?? null,
          startYear: row.valid_from,
          endYear: row.valid_to,
          areaSqKm,
          ...(bbox ? { bbox } : {}),
          ...(extraIds.length > 0 ? { extraIds } : {}),
        },
      }
    })

    // Death-year post-partition guard: when a ruler's reign ends in their death year `to` (`from < to`)
    // and the final snapshot starts ON `to` and runs past `to` (`valid_from === to && valid_to > to`)
    // while the preceding snapshot already covers `to - 1`, drop that death-year slice whenever it
    // represents a post-death contraction (>= 4% area drop) or successor polity transition (e.g.
    // Alexander's 323 BCE Diadochi Partition of Babylon vs 324 BCE undivided peak empire; Ferdinand II
    // 1516 Habsburg transition vs 1515 Aragon; Louis the German 876 partition vs 875 East Francia).
    if (
      Number.isSafeInteger(deathYear)
      && to === deathYear
      && from < to
      && snapshotEntries.length >= 2
    ) {
      const last = snapshotEntries[snapshotEntries.length - 1].snapshot
      const prev = snapshotEntries[snapshotEntries.length - 2].snapshot
      if (last.startYear === to && last.endYear > to && prev.endYear >= to - 1) {
        const areaShrank = (
          typeof prev.areaSqKm === 'number' && prev.areaSqKm > 0
          && typeof last.areaSqKm === 'number' && last.areaSqKm > 0
          && last.areaSqKm < prev.areaSqKm * 0.96
        )
        const polityChanged = Boolean(last.wikidataId && prev.wikidataId && last.wikidataId !== prev.wikidataId)
        if (areaShrank || polityChanged) {
          snapshotEntries.pop()
        }
      }
    }

    const activeAccepted = snapshotEntries.map((item) => item.entry)
    const snapshots = snapshotEntries.map((item) => item.snapshot)

    // Initial target: highest-preference accepted snapshot covering targetYear, else longest span inside [from, to].
    const effectiveTargetYear = Math.min(targetYear, snapshots[snapshots.length - 1].endYear)
    const coveringTarget = activeAccepted.filter((candidate) => candidate.row.valid_from <= effectiveTargetYear && effectiveTargetYear <= candidate.row.valid_to)
    const bestCandidate = coveringTarget.length > 0
      ? [...coveringTarget].sort(comparePreference)[0]
      : [...activeAccepted].sort((left, right) => (
          (right.clampedTo - right.clampedFrom) - (left.clampedTo - left.clampedFrom)
          || comparePreference(left, right)
        ))[0]

    const bestRow = bestCandidate.row
    const initialTarget = {
      id: `territory:${bestRow.id}`,
      name: territoryName(bestRow),
      year: Math.min(Math.max(effectiveTargetYear, bestRow.valid_from), bestRow.valid_to),
    }

    // Active capitals at the initial target snapshot (from settlements & landmarks when present),
    // checking both the primary row and any merged sibling rows for split-polygon slices.
    let capitals = []
    try {
      const targetRows = [bestRow, ...(bestCandidate.siblings ?? [])]
      const places = targetRows.flatMap((targetRow) => this.placesInTerritory(targetRow))
      const seenCapitals = new Set()
      capitals = places
        .filter((place) => place.role === 'Capital' && Number.isFinite(place.longitude) && Number.isFinite(place.latitude))
        .filter((place) => {
          const key = plainNameKey(place.name) || place.id
          if (seenCapitals.has(key)) return false
          seenCapitals.add(key)
          return true
        })
        .map((place) => ({
          id: place.id,
          name: place.name,
          longitude: place.longitude,
          latitude: place.latitude,
        }))
    } catch {
      capitals = []
    }

    return { snapshots, initialTarget, capitals, nearestSnapshot: null }
  }

  // The realms drawn under a name that contains `name`, some time in a span, with their own Wikidata
  // item when they have one: candidates only, for a caller that checks each against its own records.
  realmsNamed({ name, from, to } = {}) {
    const wanted = typeof name === 'string' ? name.trim().slice(0, 120) : ''
    if (wanted.length < 3 || ![from, to].every(Number.isSafeInteger)) return []
    if (this.territoriesColumns === undefined) {
      const cols = new Set(this.database.prepare('PRAGMA table_info(territories)').all().map((column) => column.name))
      this.territoriesColumns = cols
    }
    const hasTerritoryType = this.territoriesColumns.has('territory_type')
    const hasBounds = this.territoriesColumns.has('min_lon') && this.territoriesColumns.has('max_lat')
    const typeWhere = hasTerritoryType ? "AND COALESCE(territory_type, '') != 'RELATION'" : ''
    const boundsCols = hasBounds ? ', min_lon, min_lat, max_lon, max_lat' : ''
    const escaped = wanted.replace(/[\\%_]/gu, (mark) => `\\${mark}`)
    return this.database.prepare(`
      SELECT id, name, valid_from, valid_to, wikidata_id${boundsCols} FROM territories
      WHERE valid_from <= ? AND valid_to >= ? ${typeWhere} AND name LIKE ? ESCAPE '\\'
      ORDER BY area_sq_km DESC, id LIMIT 60
    `).all(to, from, `%${escaped}%`).map((row) => ({
      id: `territory:${row.id}`,
      name: territoryName(row),
      rawName: row.name,
      validFrom: row.valid_from,
      validTo: row.valid_to,
      wikidataId: row.wikidata_id ?? null,
      ...(hasBounds && Number.isFinite(row.min_lon) && Number.isFinite(row.min_lat) && Number.isFinite(row.max_lon) && Number.isFinite(row.max_lat)
        ? { bbox: [row.min_lon, row.min_lat, row.max_lon, row.max_lat] }
        : {}),
    }))
  }

  // The realms a point lies within in a year, among the realm identities asked for (the ones a
  // reader-facing choice depends on), smallest first. Only those realms' outlines are read, and a
  // point counts only when the outline itself holds it.
  territoriesAt({ longitude, latitude, year, wikidataIds = [], seshatIds = [], sourceRecords = [] } = {}) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || !Number.isSafeInteger(year)) return []
    const wikidata = new Set(Array.isArray(wikidataIds) ? wikidataIds.map(String) : [])
    const seshat = new Set(Array.isArray(seshatIds) ? seshatIds.map(String) : [])
    const records = new Set((Array.isArray(sourceRecords) ? sourceRecords : []).map((record) => `${record?.sourceId}\u0000${record?.sourceRecord}`))
    if (wikidata.size === 0 && seshat.size === 0 && records.size === 0) return []
    const asked = (row) => (row.wikidata_id && wikidata.has(row.wikidata_id))
      || (row.seshat_id && seshat.has(row.seshat_id))
      || records.has(`${row.source_id}\u0000${row.source_record}`)
    const rows = this.database.prepare(`
      SELECT t.id, t.name, t.source_id, t.source_record, t.wikidata_id, t.seshat_id
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ?
        AND b.min_lon <= ? AND b.max_lon >= ?
        AND b.min_lat <= ? AND b.max_lat >= ?
      ORDER BY t.area_sq_km, t.id
    `).all(year, year, longitude, longitude, latitude, latitude)
    const geometryOf = this.database.prepare('SELECT geometry_detail_json FROM territories WHERE id = ?')
    const holds = (row) => {
      const geometry = jsonValue(geometryOf.get(row.id)?.geometry_detail_json)
      const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : null
      return Boolean(polygons) && pointInMultiPolygon(longitude, latitude, polygons)
    }
    const payload = (row) => ({
      id: `territory:${row.id}`,
      name: row.name,
      sourceId: row.source_id,
      sourceRecord: row.source_record,
      wikidataId: row.wikidata_id,
      seshatId: row.seshat_id,
    })
    return rows.filter((row) => asked(row) && holds(row)).map(payload)
  }

  // Batched offline containment lookup for up to 200 [lon, lat] points across 1–2 years
  // (e.g. [eraYear, 2020]). Returns one `{ point, realms }` entry per input point with all
  // containing non-relation territories sorted smallest-to-largest (up to 3 per year), caching
  // parsed polygon geometries across points so 60+ places run in a few milliseconds.
  pointRealms({ years = [2020], points = [] } = {}) {
    if (!Array.isArray(points) || points.length === 0) return []
    const parsedYears = [...new Set(
      (Array.isArray(years) ? years : [2020]).map(Number).filter(Number.isSafeInteger),
    )].slice(0, 4)
    const targetYears = parsedYears.length > 0 ? parsedYears : [2020]
    const slicedPoints = points.slice(0, 200)

    this.pointRealmsCandidatesStatement ??= this.database.prepare(`
      SELECT t.id, t.name, t.wikidata_id
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ? AND COALESCE(t.territory_type, '') != 'RELATION'
        AND b.min_lon <= ? AND b.max_lon >= ?
        AND b.min_lat <= ? AND b.max_lat >= ?
      ORDER BY (t.area_sq_km IS NULL), t.area_sq_km, t.id
    `)
    this.pointRealmsGeometryStatement ??= this.database.prepare('SELECT geometry_detail_json FROM territories WHERE id = ?')
    this.pointRealmShapes ??= new Map()

    if (this.hasCurrentCountriesTable === undefined) {
      const hasTable = Boolean(
        this.database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'current_countries'").get(),
      )
      this.hasCurrentCountriesTable = hasTable && Boolean(
        this.database.prepare('SELECT 1 AS present FROM current_countries LIMIT 1').get(),
      )
    }
    if (this.hasCurrentCountriesTable) {
      this.pointRealmsCountryCandidatesStatement ??= this.database.prepare(`
        SELECT c.id, c.natural_earth_id, c.name, c.wikidata_id, c.geometry_json
        FROM current_country_bounds b
        JOIN current_countries c ON c.id = b.id
        WHERE b.min_lon <= ? AND b.max_lon >= ?
          AND b.min_lat <= ? AND b.max_lat >= ?
        ORDER BY c.id
      `)
      this.countryShapes ??= new Map()
    }

    const COASTAL_TOLERANCE_KM = 25
    const KM_PER_DEG_LAT = 111.32
    const minDistanceToMultiPolygonKm = (lon, lat, polygons) => {
      const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180))
      const kmPerDegLon = KM_PER_DEG_LAT * cosLat
      let bestSq = Number.POSITIVE_INFINITY
      for (const polygon of polygons) {
        const ring = polygon?.[0]
        if (!Array.isArray(ring) || ring.length < 2) continue
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const ax = (ring[j][0] - lon) * kmPerDegLon
          const ay = (ring[j][1] - lat) * KM_PER_DEG_LAT
          const bx = (ring[i][0] - lon) * kmPerDegLon
          const by = (ring[i][1] - lat) * KM_PER_DEG_LAT
          const dx = bx - ax
          const dy = by - ay
          const lenSq = dx * dx + dy * dy
          const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0
          const px = ax + t * dx
          const py = ay + t * dy
          const distSq = px * px + py * py
          if (distSq < bestSq) bestSq = distSq
        }
      }
      return Math.sqrt(bestSq)
    }

    const latestTerritoryYear = Number.isSafeInteger(this.latestTerritoryYear)
      ? this.latestTerritoryYear
      : Number.POSITIVE_INFINITY

    const territoryPolygonsOf = (territoryId) => {
      let polygons = this.pointRealmShapes.get(territoryId)
      if (polygons === undefined) {
        const geometry = jsonValue(this.pointRealmsGeometryStatement.get(territoryId)?.geometry_detail_json, null)
        polygons = geometry?.type === 'MultiPolygon'
          ? geometry.coordinates
          : geometry?.type === 'Polygon'
            ? [geometry.coordinates]
            : null
        if (this.pointRealmShapes.size >= 512) {
          this.pointRealmShapes.delete(this.pointRealmShapes.keys().next().value)
        }
        this.pointRealmShapes.set(territoryId, polygons)
      }
      return polygons
    }

    const countryPolygonsOf = (country) => {
      let polygons = this.countryShapes.get(country.id)
      if (polygons === undefined) {
        const geometry = jsonValue(country.geometry_json, null)
        polygons = geometry?.type === 'MultiPolygon'
          ? geometry.coordinates
          : geometry?.type === 'Polygon'
            ? [geometry.coordinates]
            : []
        this.countryShapes.set(country.id, polygons)
      }
      return polygons
    }

    const memoByPointKey = new Map()
    const results = []
    for (const rawPoint of slicedPoints) {
      const longitude = Number(rawPoint?.[0])
      const latitude = Number(rawPoint?.[1])
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
        results.push({ point: Array.isArray(rawPoint) ? rawPoint : [longitude, latitude], realms: [] })
        continue
      }
      const pointKey = `${longitude},${latitude}`
      const cached = memoByPointKey.get(pointKey)
      if (cached) {
        results.push({ point: [longitude, latitude], realms: cached })
        continue
      }

      const realms = []
      for (const year of targetYears) {
        const yearRealms = []
        // For modern years (>= 2000) or years beyond Cliopatria's range, prefer clean Natural Earth
        // sovereign borders (`current_countries`) directly when available so Cliopatria modern-era
        // quirks (e.g. USA territory polygons overlapping Iraq at Babylon) never leak into 2020.
        const useCurrentCountries = this.hasCurrentCountriesTable && (year >= 2000 || year > latestTerritoryYear)
        if (!useCurrentCountries && year <= latestTerritoryYear) {
          const candidates = this.pointRealmsCandidatesStatement.all(year, year, longitude, longitude, latitude, latitude)
          for (const row of candidates) {
            const polygons = territoryPolygonsOf(row.id)
            if (!polygons || !pointInMultiPolygon(longitude, latitude, polygons)) continue
            const wikidata = row.wikidata_id && !this.contestedWikidata?.has(row.wikidata_id) ? row.wikidata_id : null
            yearRealms.push({
              id: `territory:${row.id}`,
              name: territoryName(row),
              wikidata,
              year,
            })
            if (yearRealms.length >= 3) break
          }
          // Coastal/fjord tolerance: when strict point-in-polygon misses because a port or fjord
          // (e.g. Vik in Oslofjord, Calais, Tyre) lies slightly outside a coarse shoreline ring,
          // match the single nearest territory shoreline within 25 km.
          if (yearRealms.length === 0) {
            const latPad = COASTAL_TOLERANCE_KM / KM_PER_DEG_LAT
            const lonPad = COASTAL_TOLERANCE_KM / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((latitude * Math.PI) / 180)))
            const nearCandidates = this.pointRealmsCandidatesStatement.all(
              year,
              year,
              longitude + lonPad,
              longitude - lonPad,
              latitude + latPad,
              latitude - latPad,
            )
            let bestRow = null
            let bestDist = COASTAL_TOLERANCE_KM
            for (const row of nearCandidates) {
              const polygons = territoryPolygonsOf(row.id)
              if (!polygons) continue
              const dist = minDistanceToMultiPolygonKm(longitude, latitude, polygons)
              if (dist <= bestDist) {
                bestDist = dist
                bestRow = row
              }
            }
            if (bestRow) {
              const wikidata = bestRow.wikidata_id && !this.contestedWikidata?.has(bestRow.wikidata_id) ? bestRow.wikidata_id : null
              yearRealms.push({
                id: `territory:${bestRow.id}`,
                name: territoryName(bestRow),
                wikidata,
                year,
              })
            }
          }
        }
        if (useCurrentCountries) {
          const countries = this.pointRealmsCountryCandidatesStatement.all(longitude, longitude, latitude, latitude)
          for (const country of countries) {
            const polygons = countryPolygonsOf(country)
            if (!polygons || polygons.length === 0 || !pointInMultiPolygon(longitude, latitude, polygons)) continue
            yearRealms.push({
              id: `country:${country.natural_earth_id}`,
              name: country.name,
              wikidata: country.wikidata_id || null,
              year,
            })
            if (yearRealms.length >= 3) break
          }
          if (yearRealms.length === 0) {
            const latPad = COASTAL_TOLERANCE_KM / KM_PER_DEG_LAT
            const lonPad = COASTAL_TOLERANCE_KM / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((latitude * Math.PI) / 180)))
            const nearCountries = this.pointRealmsCountryCandidatesStatement.all(
              longitude + lonPad,
              longitude - lonPad,
              latitude + latPad,
              latitude - latPad,
            )
            let bestCountry = null
            let bestDist = COASTAL_TOLERANCE_KM
            for (const country of nearCountries) {
              const polygons = countryPolygonsOf(country)
              if (!polygons || polygons.length === 0) continue
              const dist = minDistanceToMultiPolygonKm(longitude, latitude, polygons)
              if (dist <= bestDist) {
                bestDist = dist
                bestCountry = country
              }
            }
            if (bestCountry) {
              yearRealms.push({
                id: `country:${bestCountry.natural_earth_id}`,
                name: bestCountry.name,
                wikidata: bestCountry.wikidata_id || null,
                year,
              })
            }
          }
        }
        realms.push(...yearRealms)
      }

      memoByPointKey.set(pointKey, realms)
      results.push({ point: [longitude, latitude], realms })
    }
    return results
  }

  // Batched era-accurate positioning for broad country/region places in historical journeys
  // (up to 100 places across up to 4 historical years < 1900). Matches active historical
  // territory polygons by Wikidata QID or normalized name / realm_other_names (with a 2,200 km
  // geographic sanity guard), falls back to era-active settlements or sub-territories inside
  // the matching modern country polygon when no named historical territory exists, and anchors
  // matched territories at the guaranteed-inside visual center of their largest contiguous
  // polygon — shifting to era-active capital/settlements only when that visual center lies in
  // uninhabited/desert interior (> 250 km from the nearest era-active settlement inside the
  // polygon, e.g. ancient Egypt's western desert -> Nile Valley).
  historicalPlacePositions({ years = [], places = [] } = {}) {
    if (!Array.isArray(places) || places.length === 0) return []
    const targetYears = [...new Set(
      (Array.isArray(years) ? years : []).map(Number).filter((year) => Number.isSafeInteger(year) && year < 1900),
    )].slice(0, 4)
    if (targetYears.length === 0) return []

    const validPlaces = []
    for (const raw of places.slice(0, 100)) {
      if (!raw || typeof raw !== 'object') continue
      const key = typeof raw.key === 'string' ? raw.key.trim() : ''
      const label = typeof raw.label === 'string' ? raw.label.trim() : ''
      const spatialRole = raw.spatialRole === 'country' || raw.spatialRole === 'region' ? raw.spatialRole : null
      const lon = Number(raw.point?.[0])
      const lat = Number(raw.point?.[1])
      if (!key || !label || !spatialRole || !Number.isFinite(lon) || !Number.isFinite(lat)) continue
      const qid = typeof raw.qid === 'string' && raw.qid.trim() ? raw.qid.trim() : null
      validPlaces.push({ key, label, qid, point: [lon, lat], spatialRole })
    }
    if (validPlaces.length === 0) return []

    const minYear = Math.min(...targetYears)
    const maxYear = Math.max(...targetYears)

    this.historicalTerritoriesForYearStatement ??= this.database.prepare(`
      SELECT id, name, wikidata_id, area_sq_km, valid_from, valid_to, min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE valid_from <= ? AND valid_to >= ?
        AND COALESCE(territory_type, '') != 'RELATION'
        AND NOT (trim(name) LIKE '(%' AND trim(name) LIKE '%)')
      ORDER BY (area_sq_km IS NULL), area_sq_km, id
    `)
    this.pointRealmsGeometryStatement ??= this.database.prepare('SELECT geometry_detail_json FROM territories WHERE id = ?')
    this.pointRealmShapes ??= new Map()

    if (this.hasCurrentCountriesTable === undefined) {
      const hasTable = Boolean(
        this.database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'current_countries'").get(),
      )
      this.hasCurrentCountriesTable = hasTable && Boolean(
        this.database.prepare('SELECT 1 AS present FROM current_countries LIMIT 1').get(),
      )
    }
    if (this.hasSettlementsTable === undefined) {
      this.hasSettlementsTable = Boolean(
        this.database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'settlements'").get(),
      )
    }
    if (this.hasSettlementCapitalsTable === undefined) {
      this.hasSettlementCapitalsTable = Boolean(
        this.database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'settlement_capital_claims'").get(),
      )
    }

    if (this.hasCurrentCountriesTable) {
      this.historicalCountryCandidatesStatement ??= this.database.prepare(`
        SELECT c.id, c.natural_earth_id, c.name, c.wikidata_id,
               c.min_lon, c.min_lat, c.max_lon, c.max_lat, c.geometry_json
        FROM current_country_bounds b
        JOIN current_countries c ON c.id = b.id
        WHERE b.min_lon <= ? AND b.max_lon >= ?
          AND b.min_lat <= ? AND b.max_lat >= ?
        ORDER BY c.id
      `)
      this.countryShapes ??= new Map()
    }
    if (this.hasSettlementsTable) {
      this.historicalSettlementsInBoxStatement ??= this.database.prepare(`
        SELECT s.id, s.label, s.longitude, s.latitude
        FROM settlement_bounds b
        JOIN settlements s ON s.id = b.id
        WHERE s.valid_from IS NOT NULL AND s.valid_from <= ?
          AND (s.valid_to IS NULL OR s.valid_to >= ?)
          AND b.max_lon >= ? AND b.min_lon <= ?
          AND b.max_lat >= ? AND b.min_lat <= ?
        ORDER BY s.id
      `)
    }
    if (this.hasSettlementsTable && this.hasSettlementCapitalsTable) {
      this.historicalCapitalClaimsStatement ??= this.database.prepare(`
        SELECT s.id, s.label, s.longitude, s.latitude
        FROM settlement_capital_claims c
        JOIN settlements s ON s.id = c.settlement_id
        WHERE c.valid_from IS NOT NULL AND c.valid_from <= ?
          AND (c.valid_to IS NULL OR c.valid_to >= ?)
          AND COALESCE(c.scope, '') != 'present-day country'
          AND ((? != '' AND c.territory_id = ?) OR lower(COALESCE(c.territory_label, '')) = lower(?))
        ORDER BY c.valid_from, s.id
      `)
    }

    const otherNamesByRealm = this.realmOtherNames()
    const territoriesByYear = new Map()
    for (const year of targetYears) {
      const rows = this.historicalTerritoriesForYearStatement.all(year, year)
      territoriesByYear.set(year, rows.map((row) => {
        const displayName = territoryName(row)
        const aliases = otherNamesByRealm.get(displayName) ?? otherNamesByRealm.get(row.name) ?? []
        const keys = new Set()
        for (const candidateName of [displayName, ...aliases.map((entry) => entry.name)]) {
          for (const key of historicalTerritoryMatchKeys(candidateName)) keys.add(key)
        }
        const trustedWikidata = row.wikidata_id && !this.contestedWikidata?.has(row.wikidata_id)
          ? row.wikidata_id
          : null
        return { ...row, displayName, trustedWikidata, matchKeys: keys }
      }))
    }

    const largestPolygonCache = new Map()
    const largestPolygonInfoOf = (territoryId) => {
      if (largestPolygonCache.has(territoryId)) return largestPolygonCache.get(territoryId)
      let polygons = this.pointRealmShapes.get(territoryId)
      if (polygons === undefined) {
        const geometry = jsonValue(this.pointRealmsGeometryStatement.get(territoryId)?.geometry_detail_json, null)
        polygons = geometry?.type === 'MultiPolygon'
          ? geometry.coordinates
          : geometry?.type === 'Polygon'
            ? [geometry.coordinates]
            : null
        if (this.pointRealmShapes.size >= 512) {
          this.pointRealmShapes.delete(this.pointRealmShapes.keys().next().value)
        }
        this.pointRealmShapes.set(territoryId, polygons)
      }
      const largest = largestPolygonOf(polygons)
      const info = largest
        ? {
            polygon: largest,
            bounds: polygonRingBounds(largest[0]),
            labelPoint: labelPointForGeometry({ type: 'Polygon', coordinates: largest }),
          }
        : null
      largestPolygonCache.set(territoryId, info)
      return info
    }

    const countryPolygonsOf = (country) => {
      let polygons = this.countryShapes.get(country.id)
      if (polygons === undefined) {
        const geometry = jsonValue(country.geometry_json, null)
        polygons = geometry?.type === 'MultiPolygon'
          ? geometry.coordinates
          : geometry?.type === 'Polygon'
            ? [geometry.coordinates]
            : []
        this.countryShapes.set(country.id, polygons)
      }
      return polygons
    }

    const settlementsInsidePolygons = (polygons, bounds) => {
      if (!this.hasSettlementsTable || !polygons || polygons.length === 0 || !bounds) return []
      return this.historicalSettlementsInBoxStatement
        .all(maxYear, minYear, bounds.minLon, bounds.maxLon, bounds.minLat, bounds.maxLat)
        .filter((settlement) => pointInMultiPolygon(settlement.longitude, settlement.latitude, polygons))
    }

    const anchorPointForTerritory = (row) => {
      const info = largestPolygonInfoOf(row.id)
      if (!info?.labelPoint) return null
      const labelPoint = [info.labelPoint[0], info.labelPoint[1]]
      const singlePoly = [info.polygon]

      // Keep the guaranteed-inside visual center (`labelPoint`) unless `labelPoint` itself lies
      // in uninhabited/desert interior — specifically when era-active settlements exist inside
      // `largestPolygon` and even the nearest one is > 250 km away (e.g. Egypt's western desert
      // visual center shifts to the Nile Valley, whereas Kingdom of England, Kingdom of France,
      // Old Kingdom of Norway, Kingdom of Denmark, and Macedonian Empire stay centered).
      const eraSettlements = settlementsInsidePolygons(singlePoly, info.bounds)
      if (eraSettlements.length === 0) return labelPoint

      let nearestSettlementDistKm = Number.POSITIVE_INFINITY
      for (const settlement of eraSettlements) {
        const dist = distanceKm(labelPoint[0], labelPoint[1], settlement.longitude, settlement.latitude)
        if (dist < nearestSettlementDistKm) nearestSettlementDistKm = dist
      }
      if (nearestSettlementDistKm <= HISTORICAL_REMOTE_LABEL_MIN_KM) return labelPoint

      // 1. Era-active capital strictly inside the largest polygon wins when the visual center is
      // remote/uninhabited.
      if (this.hasSettlementsTable && this.hasSettlementCapitalsTable) {
        const capitals = this.historicalCapitalClaimsStatement.all(
          maxYear,
          minYear,
          row.trustedWikidata ?? '',
          row.trustedWikidata ?? '',
          row.displayName,
        )
        const capitalInside = capitals.find((settlement) => pointInMultiPolygon(settlement.longitude, settlement.latitude, singlePoly))
        if (capitalInside) return [capitalInside.longitude, capitalInside.latitude]
      }

      // 2. For regional/country-scale polities (< 2.5M sq km) whose visual center lies in
      // uninhabited/desert interior, shift to the median of era-active settlements strictly
      // inside the largest polygon (e.g. Nile Valley for Egypt). Transcontinental empires without
      // a recorded capital stay at their visual center so sparse frontier settlements never drag
      // the point into an unrelated province.
      const isTranscontinental = Number.isFinite(row.area_sq_km) && row.area_sq_km >= HISTORICAL_MAX_SUB_TERRITORY_AREA_SQ_KM
      if (!isTranscontinental) {
        const medianLon = numericMedian(eraSettlements.map((entry) => entry.longitude))
        const medianLat = numericMedian(eraSettlements.map((entry) => entry.latitude))
        if (pointInMultiPolygon(medianLon, medianLat, singlePoly)) {
          return [medianLon, medianLat]
        }
        let nearest = eraSettlements[0]
        let nearestDist = Number.POSITIVE_INFINITY
        for (const settlement of eraSettlements) {
          const dist = distanceKm(settlement.longitude, settlement.latitude, medianLon, medianLat)
          if (dist < nearestDist) {
            nearestDist = dist
            nearest = settlement
          }
        }
        return [nearest.longitude, nearest.latitude]
      }

      return labelPoint
    }

    const results = []
    for (const place of validPlaces) {
      const placeMatchKeys = new Set(historicalTerritoryMatchKeys(place.label))
      let bestMatch = null

      // Step 1: match active historical territory polygon at the journey's era years.
      for (let yearIndex = 0; yearIndex < targetYears.length; yearIndex += 1) {
        const year = targetYears[yearIndex]
        const candidates = territoriesByYear.get(year) ?? []
        for (const row of candidates) {
          const matchesQid = Boolean(place.qid && row.trustedWikidata && place.qid === row.trustedWikidata)
          const matchesName = !matchesQid && [...placeMatchKeys].some((key) => row.matchKeys.has(key))
          if (!matchesQid && !matchesName) continue

          const info = largestPolygonInfoOf(row.id)
          if (!info?.labelPoint) continue
          const sanityDistance = distanceKm(place.point[0], place.point[1], info.labelPoint[0], info.labelPoint[1])
          if (sanityDistance > HISTORICAL_SANITY_MAX_KM) continue

          const candidateArea = Number.isFinite(row.area_sq_km) ? row.area_sq_km : Number.POSITIVE_INFINITY
          if (
            !bestMatch
            || candidateArea < bestMatch.area
            || (candidateArea === bestMatch.area && yearIndex < bestMatch.yearIndex)
          ) {
            bestMatch = { row, year, yearIndex, area: candidateArea }
          }
        }
      }

      if (bestMatch) {
        const anchor = anchorPointForTerritory(bestMatch.row)
        if (anchor) {
          results.push({
            key: place.key,
            point: [anchor[0], anchor[1]],
            realmName: bestMatch.row.displayName,
            year: bestMatch.year,
          })
          continue
        }
      }

      // Step 2: era-active sub-territory / settlement fallback for ancient countries without an
      // exact-name historical territory row (e.g. Libya -> Cyrenaica, India -> Nanda / Ganges).
      // Only applies when the containing modern country C corresponds to the place itself, so
      // distinct historical kingdoms inside a modern union (e.g. Scotland in United Kingdom) are
      // never pulled into another constituent's capital.
      if (place.spatialRole === 'country' && this.hasCurrentCountriesTable) {
        const countryCandidates = this.historicalCountryCandidatesStatement.all(
          place.point[0],
          place.point[0],
          place.point[1],
          place.point[1],
        )
        let country = null
        let countryPolygons = null
        for (const candidate of countryCandidates) {
          const polygons = countryPolygonsOf(candidate)
          if (!polygons || polygons.length === 0) continue
          if (!pointInMultiPolygon(place.point[0], place.point[1], polygons)) continue
          const countryMatchesQid = Boolean(place.qid && candidate.wikidata_id && place.qid === candidate.wikidata_id)
          const countryNameKeys = historicalTerritoryMatchKeys(candidate.name)
          const countryMatchesName = countryNameKeys.some((key) => placeMatchKeys.has(key))
          if (!countryMatchesQid && !countryMatchesName) continue
          country = candidate
          countryPolygons = polygons
          break
        }
        if (!country || !countryPolygons) continue

        const countryBounds = {
          minLon: country.min_lon,
          minLat: country.min_lat,
          maxLon: country.max_lon,
          maxLat: country.max_lat,
        }
        const eraSettlements = settlementsInsidePolygons(countryPolygons, countryBounds)

        // Find the largest era-active non-RELATION territory (< 2.5M sq km) whose largest-polygon
        // center lies strictly inside C.
        let largestSubTerritory = null
        for (let yearIndex = 0; yearIndex < targetYears.length; yearIndex += 1) {
          const year = targetYears[yearIndex]
          for (const row of territoriesByYear.get(year) ?? []) {
            if (!Number.isFinite(row.area_sq_km) || row.area_sq_km >= HISTORICAL_MAX_SUB_TERRITORY_AREA_SQ_KM) continue
            if (
              row.max_lon < country.min_lon
              || row.min_lon > country.max_lon
              || row.max_lat < country.min_lat
              || row.min_lat > country.max_lat
            ) continue
            const info = largestPolygonInfoOf(row.id)
            if (!info?.labelPoint) continue
            if (!pointInMultiPolygon(info.labelPoint[0], info.labelPoint[1], countryPolygons)) continue
            if (
              !largestSubTerritory
              || row.area_sq_km > largestSubTerritory.area
              || (row.area_sq_km === largestSubTerritory.area && yearIndex < largestSubTerritory.yearIndex)
            ) {
              largestSubTerritory = { row, year, yearIndex, area: row.area_sq_km, labelPoint: info.labelPoint }
            }
          }
        }

        if (eraSettlements.length > 0) {
          const allFarFromCentroid = eraSettlements.every(
            (settlement) => distanceKm(place.point[0], place.point[1], settlement.longitude, settlement.latitude) > HISTORICAL_DESERT_CENTROID_MIN_KM,
          )
          if (allFarFromCentroid) {
            const meanLon = eraSettlements.reduce((sum, s) => sum + s.longitude, 0) / eraSettlements.length
            const meanLat = eraSettlements.reduce((sum, s) => sum + s.latitude, 0) / eraSettlements.length
            let chosen = [meanLon, meanLat]
            if (!pointInMultiPolygon(chosen[0], chosen[1], countryPolygons)) {
              let nearest = eraSettlements[0]
              let nearestDist = Number.POSITIVE_INFINITY
              for (const settlement of eraSettlements) {
                const dist = distanceKm(settlement.longitude, settlement.latitude, meanLon, meanLat)
                if (dist < nearestDist) {
                  nearestDist = dist
                  nearest = settlement
                }
              }
              chosen = [nearest.longitude, nearest.latitude]
            }
            if (pointInMultiPolygon(chosen[0], chosen[1], countryPolygons)) {
              results.push({
                key: place.key,
                point: chosen,
                realmName: largestSubTerritory?.row.displayName ?? country.name,
                year: largestSubTerritory?.year ?? targetYears[0],
              })
              continue
            }
          }
        } else if (largestSubTerritory) {
          let anchor = anchorPointForTerritory(largestSubTerritory.row)
          if (!anchor || !pointInMultiPolygon(anchor[0], anchor[1], countryPolygons)) {
            anchor = largestSubTerritory.labelPoint
          }
          if (
            anchor
            && pointInMultiPolygon(anchor[0], anchor[1], countryPolygons)
            && distanceKm(place.point[0], place.point[1], anchor[0], anchor[1]) > HISTORICAL_DESERT_CENTROID_MIN_KM
          ) {
            results.push({
              key: place.key,
              point: [anchor[0], anchor[1]],
              realmName: largestSubTerritory.row.displayName,
              year: largestSubTerritory.year,
            })
          }
        }
      }
    }

    return results
  }

  // The realm that holds most of the given points in a year: for each point the smallest realm
  // (never an alliance) whose borders contain it, and the one named most often. Used to carry a
  // card on to the realm that followed when the shown one is gone (the Roman Republic's places
  // lie in the Roman Empire in 26 CE).
  realmAt({ year, points = [] } = {}) {
    if (!Number.isSafeInteger(year) || !Array.isArray(points)) return null
    const candidates = this.database.prepare(`
      SELECT t.id, t.name
      FROM territory_bounds b
      JOIN territories t ON t.id = b.id
      WHERE t.valid_from <= ? AND t.valid_to >= ? AND COALESCE(t.territory_type, '') != 'RELATION'
        AND b.min_lon <= ? AND b.max_lon >= ?
        AND b.min_lat <= ? AND b.max_lat >= ?
      ORDER BY t.area_sq_km, t.id
    `)
    const geometryOf = this.database.prepare('SELECT geometry_detail_json FROM territories WHERE id = ?')
    const votes = new Map()
    for (const point of points.slice(0, 24)) {
      const longitude = Number(point?.[0])
      const latitude = Number(point?.[1])
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue
      const holder = candidates.all(year, year, longitude, longitude, latitude, latitude).find((row) => {
        const geometry = jsonValue(geometryOf.get(row.id)?.geometry_detail_json)
        const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : null
        return Boolean(polygons) && pointInMultiPolygon(longitude, latitude, polygons)
      })
      if (holder) votes.set(holder.id, { name: holder.name, count: (votes.get(holder.id)?.count ?? 0) + 1 })
    }
    const [winner] = [...votes].sort((first, second) => second[1].count - first[1].count || first[0] - second[0])
    return winner ? { id: `territory:${winner[0]}`, name: winner[1].name } : null
  }

  // Whether any realm (not an alliance) holds a point in a year, for the points of one area:
  // the realms of that year whose bounds meet the area are read once, and each point is tested
  // against their world-view borders (precise enough to decide when finds show, and quick).
  // Parsed borders are kept for the next area.
  realmCoverage(year, viewport) {
    this.realmCoverageStatement ??= this.database.prepare(`
      SELECT id, min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE valid_from <= ? AND valid_to >= ? AND territory_type != 'RELATION'
        AND max_lon >= ? AND min_lon <= ? AND max_lat >= ? AND min_lat <= ?
    `)
    this.realmGeometryStatement ??= this.database.prepare('SELECT geometry_world_json FROM territories WHERE id = ?')
    this.realmPolygons ??= new Map()
    const west = Math.max(-180, viewport.west)
    const east = Math.min(180, viewport.east)
    const realms = this.realmCoverageStatement.all(year, year, west, east, viewport.south, viewport.north)
    const polygonsOf = (id) => {
      let polygons = this.realmPolygons.get(id)
      if (polygons === undefined) {
        const geometry = jsonValue(this.realmGeometryStatement.get(id)?.geometry_world_json)
        polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : null
        if (this.realmPolygons.size >= 600) this.realmPolygons.delete(this.realmPolygons.keys().next().value)
        this.realmPolygons.set(id, polygons)
      }
      return polygons
    }
    return (longitude, latitude) => realms.some((realm) => (
      longitude >= realm.min_lon && longitude <= realm.max_lon && latitude >= realm.min_lat && latitude <= realm.max_lat
      && pointInMultiPolygon(longitude, latitude, polygonsOf(realm.id) ?? [])
    ))
  }

  biomeAtPoint(longitude, latitude) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null
    const candidates = this.database.prepare(`
      SELECT r.ecoregion_id, r.geometry_json
      FROM biome_bounds b
      JOIN biome_regions r ON r.id = b.id
      WHERE b.min_lon <= ? AND b.max_lon >= ?
        AND b.min_lat <= ? AND b.max_lat >= ?
      ORDER BY r.id
    `).all(longitude, longitude, latitude, latitude)
    for (const row of candidates) {
      const geometry = jsonValue(row.geometry_json)
      const polygons = geometry?.type === 'MultiPolygon'
        ? geometry.coordinates
        : geometry?.type === 'Polygon'
          ? [geometry.coordinates]
          : null
      if (polygons && pointInMultiPolygon(longitude, latitude, polygons)) {
        return this.biomeDetail(row.ecoregion_id)
      }
    }
    return null
  }

  // Selecting a biome fill (from the map or the Browse table) opens an honest
  // little story: what the bucket is, its timeless claim, and its source.
  biomeDetail(ecoregionId) {
    const row = this.database.prepare('SELECT * FROM biome_regions WHERE ecoregion_id = ?').get(ecoregionId)
    if (!row) return null
    return {
      id: `biome:${row.ecoregion_id}`,
      kind: 'biome',
      name: row.name,
      description: `${row.name} is ${row.biome_label} in the ${row.realm}. This is present-day character, not a reconstruction of past vegetation.`,
      biome: row.biome_label,
      biomeId: row.biome_id,
      realm: row.realm,
      time: { startYear: null, endYear: null, label: 'All times' },
      geometry: jsonValue(row.geometry_json),
      credit: this.sourceDetail(row.source_id),
    }
  }

  periodLandUseDetail(id) {
    const match = /^periodlanduse:(-?\d+):(cropland|pasture|rangeland|builtup)$/.exec(id)
    if (!match) return null
    const snapshotYear = Number(match[1])
    const row = this.database.prepare('SELECT * FROM environment_landuse WHERE snapshot_year = ? AND class = ?').get(snapshotYear, match[2])
    if (!row) return null
    const snapshot = this.database.prepare('SELECT splits_json FROM environment_snapshots WHERE year = ?').get(snapshotYear)
    const label = formatInternalYear(snapshotYear)
    const splits = snapshot?.splits_json ? jsonValue(snapshot.splits_json) : {}
    const splitNote = row.class === 'cropland' && (splits.ir_rice || splits.rf_rice || splits.ir_norice || splits.rf_norice)
      ? ' Rice and irrigation splits stay in the snapshot even when this wash groups them as cropland.'
      : ''
    return {
      id,
      kind: 'periodlanduse',
      name: periodLandUseClassName(row.class),
      description: `${row.cell_count.toLocaleString('en-US')} half-degree areas from the HYDE reconstruction's ${label} snapshot.${splitNote} The layer always draws the published snapshot nearest the selected year.`,
      time: { startYear: snapshotYear, endYear: snapshotYear, label },
      geometry: jsonValue(row.geometry_json),
      credit: this.sourceDetail('hyde-landuse'),
    }
  }

  territoryDetail(id) {
    if (!Number.isSafeInteger(id)) return null
    const row = this.database.prepare('SELECT * FROM territories WHERE id = ?').get(id)
    if (!row) return null
    const midYear = Math.round((row.valid_from + row.valid_to) / 2)
    const parts = this.namedRelatedRealms(row.components, midYear, row.name)
    const memberOf = this.namedRelatedRealms(row.member_of, midYear, row.name)
    const bordersLabel = `${formatInternalYear(row.valid_from)} – ${formatInternalYear(row.valid_to)}`
    const name = territoryName(row)
    const geometry = jsonValue(row.geometry_detail_json)
    const rawBbox = Number.isFinite(row.min_lon) && Number.isFinite(row.min_lat) && Number.isFinite(row.max_lon) && Number.isFinite(row.max_lat)
      ? [row.min_lon, row.min_lat, row.max_lon, row.max_lat]
      : null
    const frameBbox = dominantGeometryBbox(geometry, rawBbox)
    return {
      id: `territory:${row.id}`,
      kind: territoryKind(row.territory_type),
      name,
      // The other names a gazetteer gives the realm, its card's "Also called".
      otherNames: row.territory_type === 'POLITY' ? (this.realmOtherNames().get(realmDisplayName(row.name)) ?? []).map((entry) => entry.name) : [],
      description: row.territory_type === 'RELATION'
        ? 'Historical alliance'
        : row.territory_type === 'POLITY'
          ? 'Historical realm'
          : row.territory_type,
      time: {
        startYear: row.valid_from,
        endYear: row.valid_to,
        label: bordersLabel,
      },
      lifespan: this.territoryLifespan(row),
      ...(this.territoryHistoricalLifespan(row) ? { historicalLifespan: this.territoryHistoricalLifespan(row) } : {}),
      bordersStart: row.valid_from,
      bordersEnd: row.valid_to,
      bordersLabel,
      areaSqKm: row.area_sq_km,
      ...(frameBbox ? { bbox: frameBbox, frameBbox } : {}),
      widerWorld: { memberOf: row.member_of, components: row.components },
      // Every border map of this realm, earliest first, this one included: the years the map
      // has borders drawn for it, for the card's timeline and for following it through time.
      borderVersions: this.borderVersionsOfRealm(row),
      // How the realm checks treated this record (realm-reconciliation.mjs): what the source
      // called it and why the atlas names it as it does.
      reconciliation: realmReconciliation(row),
      related: {
        places: this.placesInTerritory(row),
        nearbyRealms: this.nearbyRealms(row, midYear),
        otherYears: this.otherYearsOfRealm(row),
        parts,
        memberOf,
      },
      links: {
        // A contested id (contestedWikidataIds) does not link out.
        wikidata: this.contestedWikidata.has(row.wikidata_id) ? null : row.wikidata_url,
        wikipedia: row.wikipedia_url,
        seshat: row.seshat_url,
      },
      about: {
        exactness: 'Approximate',
        note: 'One published reconstruction. Boundaries, names, territorial changes, and durations may be uncertain or debated.',
      },
      credit: this.sourceDetail('cliopatria'),
      // A checked realm also credits the sources its name and identity were checked against.
      ...(row.reconciliation_json ? { credits: ['cliopatria', 'wikidata-realms', 'ohm-boundaries'].map((id) => this.sourceDetail(id)).filter(Boolean) } : {}),
      geometry,
    }
  }

  placesInTerritory(row) {
    const wikidataId = row.wikidata_id || ''
    const year = Math.round((row.valid_from + row.valid_to) / 2)
    const populationBySettlement = this.settlementSelection(year).populations
    const nameBySettlement = this.settlementNamesAt(year)
    const capitalBySettlement = this.settlementCapitalsAt(year)
    const settlements = this.database.prepare(`
      SELECT s.*,
             EXISTS (
               SELECT 1 FROM settlement_capital_claims c
               WHERE c.settlement_id = s.id
                 AND c.territory_id = ?
                 AND c.valid_from IS NOT NULL AND c.valid_from <= ?
                 AND (c.valid_to IS NULL OR c.valid_to >= ?)
             ) AS is_named_capital
      FROM settlements s
      WHERE s.valid_from IS NOT NULL AND s.valid_from <= ?
        AND (s.valid_to IS NULL OR s.valid_to >= ?)
        AND (
          EXISTS (
            SELECT 1 FROM settlement_capital_claims c
            WHERE c.settlement_id = s.id
              AND c.territory_id = ?
              AND c.valid_from IS NOT NULL AND c.valid_from <= ?
              AND (c.valid_to IS NULL OR c.valid_to >= ?)
          )
          OR (s.longitude BETWEEN ? AND ? AND s.latitude BETWEEN ? AND ?)
        )
      ORDER BY is_named_capital DESC, s.label, s.canonical_key
      LIMIT 64
    `).all(
      wikidataId, year, year,
      year, year,
      wikidataId, year, year,
      row.min_lon, row.max_lon, row.min_lat, row.max_lat,
    ).map((place) => {
      const population = populationBySettlement.get(place.id) ?? null
      const name = nameBySettlement.get(place.id)?.name ?? place.label
      const capitals = capitalBySettlement.get(place.id) ?? []
      const namedCapital = Number(place.is_named_capital) === 1
      return {
        id: `settlement:${place.canonical_key}`,
        name,
        kind: 'settlement',
        role: namedCapital ? 'Capital' : null,
        detail: namedCapital
          ? `Capital of ${capitals.find((capital) => capital.territory_id === wikidataId)?.territory_label ?? row.name}`
          : population
            ? `${Math.round(population.population).toLocaleString('en-US')} people (${formatInternalYear(population.observation_year)})`
            : 'Historic settlement',
        startYear: place.valid_from,
        endYear: place.valid_to,
        longitude: place.longitude,
        latitude: place.latitude,
        globalRank: population?.globalRank ?? null,
        isCapital: capitals.length > 0,
      }
    }).sort((first, second) => (
      Number(second.role === 'Capital') - Number(first.role === 'Capital')
      || (first.globalRank ?? Number.MAX_SAFE_INTEGER) - (second.globalRank ?? Number.MAX_SAFE_INTEGER)
      || first.name.localeCompare(second.name)
      || first.id.localeCompare(second.id)
    ))
    const landmarks = this.database.prepare(`
      SELECT l.qid, l.label, l.description, l.longitude, l.latitude, l.valid_from, l.valid_to,
             l.sitelink_count,
             EXISTS (
               SELECT 1 FROM json_each(l.capital_of_json) AS capital
               WHERE capital.value = ?
             ) AS is_named_capital
      FROM landmarks l
      WHERE (
          EXISTS (
            SELECT 1 FROM json_each(l.capital_of_json) AS capital
            WHERE capital.value = ?
          )
          OR (
            l.longitude BETWEEN ? AND ?
            AND l.latitude BETWEEN ? AND ?
          )
        )
        AND (l.valid_from_earliest IS NULL OR l.valid_from_earliest <= ?)
        AND (l.valid_to_latest IS NULL OR l.valid_to_latest >= ?)
        AND ${LANDMARK_NOT_SETTLEMENT_SQL_ALIASED}
      ORDER BY
        is_named_capital DESC,
        CASE WHEN lower(l.description) LIKE '%capital%' THEN 0 ELSE 1 END,
        (l.sitelink_count IS NULL), l.sitelink_count DESC, l.label
      LIMIT 16
    `).all(
      wikidataId,
      wikidataId,
      row.min_lon, row.max_lon, row.min_lat, row.max_lat,
      row.valid_to, row.valid_from,
    ).map((place) => {
      const namedCapital = Number(place.is_named_capital) === 1
      const describedCapital = typeof place.description === 'string' && place.description.toLowerCase().includes('capital')
      return {
        id: `landmark:${place.qid}`,
        name: place.label,
        kind: 'place',
        role: namedCapital || describedCapital ? 'Capital' : null,
        detail: place.description || 'Historic place',
        startYear: place.valid_from,
        endYear: place.valid_to,
        longitude: place.longitude,
        latitude: place.latitude,
      }
    })
    return [...settlements, ...landmarks].slice(0, 16)
  }

  nearbyRealms(row, year) {
    return this.database.prepare(`
      SELECT id, name, territory_type, wikidata_id, valid_from, valid_to, min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE id != ?
        AND name != ?
        AND territory_type = 'POLITY'
        AND valid_from <= ? AND valid_to >= ?
        AND max_lon >= ? AND min_lon <= ?
        AND max_lat >= ? AND min_lat <= ?
      ORDER BY area_sq_km DESC, name
      LIMIT 8
    `).all(row.id, row.name, year, year, row.min_lon, row.max_lon, row.min_lat, row.max_lat).map((realm) => {
      const bordersLabel = `${formatInternalYear(realm.valid_from)} – ${formatInternalYear(realm.valid_to)}`
      return {
        id: `territory:${realm.id}`,
        name: territoryName(realm),
        kind: territoryKind(realm.territory_type),
        detail: bordersLabel,
        startYear: realm.valid_from,
        endYear: realm.valid_to,
        bordersStart: realm.valid_from,
        bordersEnd: realm.valid_to,
        bordersLabel,
        lifespan: this.territoryLifespan(realm),
        longitude: (realm.min_lon + realm.max_lon) / 2,
        latitude: (realm.min_lat + realm.max_lat) / 2,
      }
    })
  }

  // The border maps of one realm: the records of its identity (a trusted Wikidata id, else its
  // name) within its own lifespan, so the Kingdom of Sweden of 980–1401 does not run on into the
  // Kingdom of Sweden of 1905, nor the ancient Roman Republic into that of 1799.
  realmRecords(row, columns) {
    const trusted = row.wikidata_id && !this.contestedWikidata.has(row.wikidata_id) && !this.nameIdentityRows.has(row.id)
    const rows = (trusted
      ? this.database.prepare(`SELECT ${columns} FROM territories WHERE wikidata_id = ? ORDER BY valid_from, id`).all(row.wikidata_id)
      : this.database.prepare(`SELECT ${columns} FROM territories WHERE name = ? ORDER BY valid_from, id`).all(row.name))
      .filter((other) => trusted ? !this.nameIdentityRows.has(other.id) : true)
    const lifespan = this.territoryLifespan(row)
    return rows.filter((other) => {
      const span = this.territoryLifespan(other)
      return span.startYear === lifespan.startYear && span.endYear === lifespan.endYear
    })
  }

  borderVersionsOfRealm(row) {
    return this.realmRecords(row, 'id, name, wikidata_id, valid_from, valid_to')
      .map((realm) => ({ id: `territory:${realm.id}`, startYear: realm.valid_from, endYear: realm.valid_to }))
  }

  otherYearsOfRealm(row) {
    const select = `
      SELECT id, name, territory_type, wikidata_id, valid_from, valid_to,
             min_lon, min_lat, max_lon, max_lat
      FROM territories
      WHERE id != ? AND `
    const ids = new Set(this.realmRecords(row, 'id, name, wikidata_id, valid_from, valid_to').map((realm) => realm.id))
    ids.delete(row.id)
    const rows = this.database.prepare(`${select} id IN (${[...ids].map(() => '?').join(',') || 'NULL'}) ORDER BY valid_from LIMIT 12`).all(row.id, ...ids)
    return rows.map((realm) => {
      const bordersLabel = `${formatInternalYear(realm.valid_from)} – ${formatInternalYear(realm.valid_to)}`
      return {
        id: `territory:${realm.id}`,
        name: territoryName(realm),
        kind: territoryKind(realm.territory_type),
        detail: bordersLabel,
        startYear: realm.valid_from,
        endYear: realm.valid_to,
        bordersStart: realm.valid_from,
        bordersEnd: realm.valid_to,
        bordersLabel,
        lifespan: this.territoryLifespan(realm),
        longitude: (realm.min_lon + realm.max_lon) / 2,
        latitude: (realm.min_lat + realm.max_lat) / 2,
      }
    })
  }

  // The source lists related realms by its own names; each is shown once, by the name the realm
  // checks gave it, and never as the realm itself (a ruling family shown as its union).
  namedRelatedRealms(joined, year, selfName = null) {
    if (typeof joined !== 'string' || joined.trim() === '') return []
    const names = [...new Set(joined.split(';').map((name) => name.trim()).filter(Boolean))]
    const shownNames = new Set(selfName ? [realmDisplayName(selfName)] : [])
    return names.slice(0, 12).map((name) => {
      const match = this.database.prepare(`
        SELECT id, name, territory_type, wikidata_id, valid_from, valid_to, min_lon, min_lat, max_lon, max_lat
        FROM territories
        WHERE COALESCE(source_name, name) = ? AND valid_from <= ? AND valid_to >= ?
        ORDER BY area_sq_km DESC
        LIMIT 1
      `).get(name, year, year)
      const shown = match ? territoryName(match) : realmDisplayName(name)
      if (shownNames.has(shown)) return null
      shownNames.add(shown)
      if (!match) return { id: null, name: shown, kind: 'territory', detail: 'Named in this reconstruction' }
      const bordersLabel = `${formatInternalYear(match.valid_from)} – ${formatInternalYear(match.valid_to)}`
      return {
        id: `territory:${match.id}`,
        name: territoryName(match),
        kind: territoryKind(match.territory_type),
        detail: bordersLabel,
        startYear: match.valid_from,
        endYear: match.valid_to,
        bordersStart: match.valid_from,
        bordersEnd: match.valid_to,
        bordersLabel,
        lifespan: this.territoryLifespan(match),
        longitude: (match.min_lon + match.max_lon) / 2,
        latitude: (match.min_lat + match.max_lat) / 2,
      }
    }).filter(Boolean)
  }

  currentCountryDetail(naturalEarthId) {
    const row = this.database.prepare('SELECT * FROM current_countries WHERE natural_earth_id = ?').get(naturalEarthId)
    if (!row) return null
    const geometry = jsonValue(row.geometry_json)
    const rawBbox = Number.isFinite(row.min_lon) && Number.isFinite(row.min_lat) && Number.isFinite(row.max_lon) && Number.isFinite(row.max_lat)
      ? [row.min_lon, row.min_lat, row.max_lon, row.max_lat]
      : null
    const frameBbox = dominantGeometryBbox(geometry, rawBbox)
    return {
      id: `country:${row.natural_earth_id}`,
      kind: 'territory',
      name: row.name,
      description: 'A present-day country.',
      time: { startYear: this.latestTerritoryYear + 1, endYear: this.currentYear, label: 'Today' },
      location: { longitude: row.label_lon, latitude: row.label_lat },
      ...(frameBbox ? { bbox: frameBbox, frameBbox } : {}),
      identifiers: { naturalEarth: row.natural_earth_id, isoA3: row.iso_a3, wikidata: row.wikidata_id },
      links: { wikidata: row.wikidata_id ? `https://www.wikidata.org/wiki/${row.wikidata_id}` : null },
      credit: this.sourceDetail('natural-earth-countries'),
      geometry,
    }
  }

  landmarkDetail(qid) {
    const row = this.database.prepare('SELECT * FROM landmarks WHERE qid = ?').get(qid)
    if (!row) return null
    const time = landmarkTime(row)
    // A place of a city class is a city on its card as in search; one that is the same place
    // as a settlement says that city's name today ("Byzantium", now Istanbul).
    const city = isCityClassPlace(jsonValue(row.instance_of_json, []))
    const settlement = city ? this.cityLandmarkJoin().settlementByLandmark.get(row.qid) ?? null : null
    return {
      id: `landmark:${row.qid}`,
      kind: 'place',
      placeClass: city ? 'city' : landmarkMark(row.instance_of_json) === 'dig' ? 'site' : null,
      modernName: settlement ? this.settlementModernName(settlement.id, settlement.label) : null,
      name: row.label,
      description: row.description || 'Historic place',
      location: { longitude: row.longitude, latitude: row.latitude, precision: row.coordinate_precision },
      time,
      dates: jsonValue(row.date_metadata_json, {}),
      imageName: row.image_name || null,
      links: {
        wikidata: row.source_url,
        wikipedia: row.wikipedia_url || null,
        pleiades: row.pleiades_id ? `https://pleiades.stoa.org/places/${row.pleiades_id}` : null,
      },
      about: time.precision && time.precision !== 'year' ? {
        exactness: formatPrecisionPhrase(row.valid_from ?? row.valid_to, time.precision, row.valid_from_offset_ms ?? row.valid_to_offset_ms ?? 0),
        note: 'The source dates this place at the precision shown, not as a single chosen year.',
      } : undefined,
      credit: this.sourceDetail('wikidata-landmarks'),
    }
  }

  landUseDetail(id) {
    const match = /^landuse:(-?\d+):(\d+)$/.exec(id)
    if (!match) return null
    const slice = this.landUseSlices.find((candidate) => candidate.year === Number(match[1]))
    if (!slice) return null
    const row = this.database.prepare(`
      SELECT r.*, a.*
      FROM land_use_regions r
      JOIN land_use_assessments a ON a.region_id = r.region_id AND a.slice_id = ?
      WHERE r.region_id = ?
    `).get(slice.id, Number(match[2]))
    if (!row) return null
    return {
      id,
      kind: 'landuse',
      name: row.region_name,
      description: row.description,
      // label is the consumer BCE/CE year; the source's published BP slice
      // name rides along as sourceLabel for the secondary sourcing details.
      period: { label: formatInternalYear(slice.year), sourceLabel: slice.label, year: slice.year, yearLabel: formatInternalYear(slice.year) },
      worldRegion: row.world_region_name,
      landAreaKm2: row.land_area_km2,
      landUse: {
        foraging: { level: row.foraging, rank: row.foraging_rank },
        extensiveAgriculture: { level: row.extensive_agriculture, rank: row.extensive_agriculture_rank },
        intensiveAgriculture: { level: row.intensive_agriculture, rank: row.intensive_agriculture_rank },
        pastoralism: { level: row.pastoralism, rank: row.pastoralism_rank },
        urbanCenters: { level: row.urban_centers, rank: row.urban_centers_rank },
      },
      responses: jsonValue(row.responses_json, {}),
      credit: this.sourceDetail('archaeoglobe'),
      geometry: jsonValue(row.geometry_json),
    }
  }

  activityDetail(id) {
    const match = /^activity:(-?\d+):(\d+):(-?\d+):(-?\d+)$/.exec(id)
    if (!match) return null
    const year = Number(match[1])
    const zoom = Number(match[2])
    const x = Number(match[3])
    const y = Number(match[4])
    if (!Number.isInteger(year) || !Number.isInteger(zoom) || zoom < 0 || zoom > 18) return null
    const cellSize = ACTIVITY_CELL_BY_ZOOM[zoom]
    const west = x * cellSize - 180
    const east = west + cellSize
    const south = y * cellSize - 90
    const north = south + cellSize
    const window = ACTIVITY_CONSTANT_PADDING
    const rows = this.hasNullActivityBounds
      ? this.database.prepare(`
          SELECT s.*, d.lab_id, d.age_bp, d.age_error, d.taxa, d.method, d.location_accuracy,
                 d.period, d.site_id, d.province, d.dataset_source, d.reference
          FROM radiocarbon_samples s
          LEFT JOIN radiocarbon_details d ON d.sample_id = s.id
          WHERE s.calendar_year IS NOT NULL
            AND (
              (s.calendar_from IS NOT NULL AND s.calendar_to IS NOT NULL AND s.calendar_from <= ? AND s.calendar_to >= ?)
              OR ((s.calendar_from IS NULL OR s.calendar_to IS NULL) AND s.calendar_year BETWEEN ? AND ?)
            )
            AND s.longitude >= ? AND s.longitude < ?
            AND s.latitude >= ? AND s.latitude < ?
          ORDER BY s.calendar_year, s.id
        `).all(
          year + ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_FALLBACK_WINDOW,
          year + ACTIVITY_FALLBACK_WINDOW,
          west, east, south, north,
        )
      : this.database.prepare(`
          SELECT s.*, d.lab_id, d.age_bp, d.age_error, d.taxa, d.method, d.location_accuracy,
                 d.period, d.site_id, d.province, d.dataset_source, d.reference
          FROM radiocarbon_samples s
          LEFT JOIN radiocarbon_details d ON d.sample_id = s.id
          WHERE s.calendar_year IS NOT NULL
            AND s.calendar_from <= ? AND s.calendar_to >= ?
            AND s.longitude >= ? AND s.longitude < ?
            AND s.latitude >= ? AND s.latitude < ?
          ORDER BY s.calendar_year, s.id
        `).all(
          year + ACTIVITY_CONSTANT_PADDING,
          year - ACTIVITY_CONSTANT_PADDING,
          west, east, south, north,
        )
    if (!rows.length) return null
    const sites = [...new Set(rows.map((row) => row.site_name).filter(Boolean))].sort()
    const materials = uniquePhrases(rows.map((row) => row.material))
    const periods = uniquePhrases(rows.map((row) => row.period))
    const provinces = uniquePhrases(rows.map((row) => row.province))
    const labIds = uniquePhrases(rows.map((row) => row.lab_id))
    const datasetSources = uniquePhrases(rows.map((row) => row.dataset_source))
    const ageValues = rows.map((row) => row.age_bp).filter((value) => Number.isFinite(value))
    return {
      id,
      kind: 'activity',
      name: sites.length ? `${sites[0]}${sites.length > 1 ? ' and nearby activity' : ''}` : 'Traces of past lives',
      description: `${rows.length.toLocaleString('en-US')} dated traces of human activity in this area.`,
      count: rows.length,
      selectedYear: { internal: year, label: formatInternalYear(year) },
      timeWindow: { startYear: year - window, endYear: year + window },
      calendarRange: {
        startYear: Math.min(...rows.map((row) => row.calendar_from)),
        endYear: Math.max(...rows.map((row) => row.calendar_to)),
      },
      sites: sites.slice(0, 100),
      countries: [...new Set(rows.map((row) => row.country).filter(Boolean))].sort(),
      continents: [...new Set(rows.map((row) => row.continent).filter(Boolean))].sort(),
      provinces,
      materials,
      periods,
      labIds: labIds.slice(0, 24),
      datasetSources,
      ageBp: ageValues.length > 0 ? { min: Math.min(...ageValues), max: Math.max(...ageValues) } : null,
      references: [...new Set(rows.map((row) => row.reference).filter(Boolean))].slice(0, 20),
      traces: rows.slice(0, 24).map((row) => ({
        site: row.site_name || null,
        material: englishPhrase(row.material),
        period: englishPhrase(row.period),
        labId: row.lab_id || null,
        ageBp: Number.isFinite(row.age_bp) ? row.age_bp : null,
        ageError: Number.isFinite(row.age_error) ? row.age_error : null,
        calendarYear: Number.isInteger(row.calendar_year) ? row.calendar_year : null,
        calendarLabel: Number.isInteger(row.calendar_year) ? formatInternalYear(row.calendar_year) : null,
        province: row.province || null,
        country: row.country || null,
        reference: row.reference || null,
        method: englishPhrase(row.method),
        taxa: englishPhrase(row.taxa),
      })),
      about: {
        locations: 'Approximate',
        note: 'Public locations are deliberately blurred to protect sensitive archaeological places, so this group shows an area, never exact spots.',
      },
      credits: [this.sourceDetail('p3k14c'), this.sourceDetail('intcal20-curves')].filter(Boolean),
    }
  }
}

function longitudeWhere(alias, viewport) {
  return viewport.crossesAntimeridian
    ? `(${alias}.max_lon >= ? OR ${alias}.min_lon <= ?)`
    : `${alias}.max_lon >= ? AND ${alias}.min_lon <= ?`
}

function featureCollection(features) {
  return { type: 'FeatureCollection', features }
}

function listingFeatures(features) {
  return features.map(listingFeature).filter(Boolean)
}

const MAX_CACHED_LABEL_POINTS = 8192

export { isCoveredUmbrellaName }

export function territoryLabelFeatures(features, labelPoints, register) {
  // Diplomatic alliances ("Allegiance of ... to ...") overlay entire empires and should
  // never hijack geographic realm labels; covered umbrellas whose display name duplicates
  // an active leaf polity ("(Kingdom of France)" vs "Kingdom of France") are also skipped
  // as labels while staying selectable in the tile. At regional/detail zoom, leaf polities
  // claim symbol slots ahead of remaining umbrellas (like Holy Roman Empire).
  const leafDisplayNames = new Set()
  for (const feature of features) {
    if (feature?.properties?.kind === 'alliance' || feature?.properties?.isUmbrella === true) continue
    leafDisplayNames.add(realmDisplayName(feature?.properties?.name).toLowerCase())
  }
  const primary = []
  const trailingUmbrellas = []
  for (const feature of features) {
    if (feature?.properties?.kind === 'alliance') continue
    if (feature?.properties?.isUmbrella === true) {
      const displayName = realmDisplayName(feature?.properties?.name).toLowerCase()
      if (leafDisplayNames.has(displayName)) continue
      if (register === 'detail') {
        trailingUmbrellas.push(feature)
        continue
      }
    }
    primary.push(feature)
  }
  const ordered = trailingUmbrellas.length > 0 ? [...primary, ...trailingUmbrellas] : primary
  return ordered.flatMap((feature) => {
    const key = `${register}:${feature.id}`
    let coordinates = labelPoints.get(key)
    if (coordinates === undefined) {
      coordinates = labelPointForGeometry(feature.geometry, feature.properties) ?? null
      if (labelPoints.size >= MAX_CACHED_LABEL_POINTS) labelPoints.delete(labelPoints.keys().next().value)
      labelPoints.set(key, coordinates)
    }
    if (!coordinates) return []
    // The name written on the map is the realm as readers name it, the way its card and hover
    // name it: "Kingdom of France", never the source's "(Kingdom of France)".
    return [{
      type: 'Feature',
      id: feature.id,
      geometry: { type: 'Point', coordinates },
      properties: { id: feature.properties.id, name: realmDisplayName(feature.properties.name) },
    }]
  })
}

function polygonBoundaryFeatures(features) {
  return features.flatMap((feature) => {
    const geometry = feature.geometry
    const lines = geometry?.type === 'Polygon'
      ? geometry.coordinates
      : geometry?.type === 'MultiPolygon'
        ? geometry.coordinates.flat()
        : []
    const coordinates = lines.filter((line) => Array.isArray(line) && line.length >= 2)
    if (coordinates.length === 0) return []
    return [{
      ...feature,
      geometry: { type: 'MultiLineString', coordinates },
    }]
  })
}

function landmarkSortKey(sitelinkCount, name) {
  const links = typeof sitelinkCount === 'number' && Number.isFinite(sitelinkCount) && sitelinkCount > 0
    ? sitelinkCount
    : 0
  if (links > 0) return -links
  return 1000 + Math.min(String(name ?? '').length, 999)
}

function stableColorKey(value) {
  let hash = 2166136261
  for (const character of String(value)) {
    hash ^= character.codePointAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash >>> 0) % 12
}

function comparePopulationForYear(first, second, year) {
  const ancientOverlap = year >= ANCIENT_POPULATION_PRIORITY_START && year <= ANCIENT_POPULATION_PRIORITY_END
  if (ancientOverlap) {
    const sourceDelta = ancientPopulationSourcePriority(first.source_id) - ancientPopulationSourcePriority(second.source_id)
    if (sourceDelta !== 0) return sourceDelta
  }
  return Math.abs(first.observation_year - year) - Math.abs(second.observation_year - year)
    || generalPopulationSourcePriority(first.source_id) - generalPopulationSourcePriority(second.source_id)
    || first.observation_year - second.observation_year
    || first.population_claim_id - second.population_claim_id
}

function ancientPopulationSourcePriority(sourceId) {
  if (sourceId === 'modelski-ancient') return 0
  if (sourceId === 'chandler') return 1
  return 2 + generalPopulationSourcePriority(sourceId)
}

function generalPopulationSourcePriority(sourceId) {
  if (sourceId === 'natural-earth-populated-places') return 0
  if (sourceId === 'modelski-modern') return 1
  if (sourceId === 'chandler') return 2
  if (sourceId === 'modelski-ancient') return 3
  return 4
}

function settlementRowActiveAt(row, year, offsetMs, grain) {
  const claim = jsonValue(row.validity_claim_json, {})
  return validityActiveAt(
    settlementTemporalBound(row, 'valid_from', row.validity_precision, claim.sourceStartTime),
    settlementTemporalBound(row, 'valid_to', row.validity_precision, claim.sourceEndTime),
    year,
    offsetMs ?? 0,
    grain ?? 'year',
  )
}

function settlementClaimActiveAt(row, year, offsetMs, grain) {
  const claim = jsonValue(row.claim_json, {})
  const startRaw = claim.sourceStartTime ?? claim.qualifierStartTime ?? null
  const endRaw = claim.sourceEndTime ?? claim.qualifierEndTime ?? null
  return validityActiveAt(
    settlementTemporalBound(row, 'valid_from', claim.precision ?? precisionFromRawTime(startRaw), startRaw),
    settlementTemporalBound(row, 'valid_to', claim.precision ?? precisionFromRawTime(endRaw), endRaw),
    year,
    offsetMs ?? 0,
    grain ?? 'year',
  )
}

function settlementTemporalBound(row, prefix, fallbackPrecision, rawTime) {
  const year = row[prefix]
  if (!Number.isSafeInteger(year)) return null
  const storedPrecision = row[`${prefix}_precision`]
  const resolvedPrecision = isTemporalPrecision(storedPrecision)
    ? storedPrecision
    : isTemporalPrecision(fallbackPrecision) ? fallbackPrecision : 'year'
  const storedOffset = row[`${prefix}_offset_ms`]
  return {
    year,
    precision: resolvedPrecision,
    earliest: row[`${prefix}_earliest`],
    latest: row[`${prefix}_latest`],
    offsetMs: Number.isSafeInteger(storedOffset)
      ? storedOffset
      : offsetMsFromWikidataRawTime(year, rawTime, resolvedPrecision),
  }
}

function precisionFromRawTime(rawTime) {
  const match = typeof rawTime === 'string' ? /^[+-]\d+-(\d{2})-(\d{2})T/.exec(rawTime) : null
  if (!match) return 'year'
  if (Number(match[2]) > 0) return 'day'
  if (Number(match[1]) > 0) return 'month'
  return 'year'
}

function normalizedCapitalRelation(row) {
  const label = String(row.territory_label ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
  return label ? `label:${label}` : `id:${row.territory_id}`
}

function settlementCapitalSourceIds(row) {
  const claim = jsonValue(row.claim_json, {})
  return [...new Set([
    row.source_id,
    ...(Array.isArray(claim.sourceIds) ? claim.sourceIds : []),
  ].filter(Boolean))]
}

// Natural Earth can restate a reviewed present-day capital relation under a
// country code (for example NOR) while the reviewed historical claim uses the
// territory's Wikidata id (Q20). Keep both raw rows in capitalClaims, but
// expose one reader-facing relation and retain every supporting source id.
function mergeCapitalDisplayRelation(target, addition) {
  const targetClaim = jsonValue(target.claim_json, {})
  const additionClaim = jsonValue(addition.claim_json, {})
  const sourceIds = [...new Set([
    ...settlementCapitalSourceIds(target),
    ...settlementCapitalSourceIds(addition),
  ])]
  const territoryIds = [...new Set([
    target.territory_id,
    ...(Array.isArray(targetClaim.territoryIds) ? targetClaim.territoryIds : []),
    addition.territory_id,
    ...(Array.isArray(additionClaim.territoryIds) ? additionClaim.territoryIds : []),
  ].filter(Boolean))]
  const preferAddition = target.source_id === 'natural-earth-populated-places'
    && addition.source_id !== 'natural-earth-populated-places'
  const preferred = preferAddition ? addition : target
  const other = preferAddition ? target : addition
  target.source_id = preferred.source_id
  target.territory_id = preferred.territory_id
  target.territory_label = preferred.territory_label ?? other.territory_label
  target.scope = preferred.scope ?? other.scope
  target.valid_from = preferred.valid_from
  target.valid_to = preferred.valid_to
  target.valid_from_precision = preferred.valid_from_precision
  target.valid_from_earliest = preferred.valid_from_earliest
  target.valid_from_latest = preferred.valid_from_latest
  target.valid_from_offset_ms = preferred.valid_from_offset_ms
  target.valid_to_precision = preferred.valid_to_precision
  target.valid_to_earliest = preferred.valid_to_earliest
  target.valid_to_latest = preferred.valid_to_latest
  target.valid_to_offset_ms = preferred.valid_to_offset_ms
  target.claim_json = JSON.stringify({
    ...targetClaim,
    ...additionClaim,
    sourceIds,
    territoryIds,
    combinedDisplayRelation: true,
  })
}

// A capital Wikidata states for a place (statedCapitalsAt), in the form of a reviewed capital
// claim row, so the map, the List, search and the card all read one shape.
const STATED_CAPITAL_SOURCE_ID = 'wikidata-landmarks'

function statedCapitalRow(capital) {
  return {
    source_id: capital.sourceId,
    territory_id: capital.territoryId,
    territory_label: capital.territoryLabel,
    scope: capital.scope,
    valid_from: capital.startYear,
    valid_to: capital.endYear,
    valid_from_precision: capital.startPrecision,
    valid_from_offset_ms: capital.startOffsetMs,
    valid_to_precision: capital.endPrecision,
    valid_to_offset_ms: capital.endOffsetMs,
    claim_json: JSON.stringify({
      ...capital.claim,
      sourceIds: capital.sourceIds,
      territoryIds: capital.territoryIds,
      derivedFromSources: capital.derivedFromSources,
    }),
  }
}

function settlementCapitalPayload(row) {
  const claim = jsonValue(row.claim_json, {})
  return {
    territoryId: row.territory_id,
    territoryLabel: row.territory_label,
    scope: row.scope,
    startYear: row.valid_from,
    endYear: row.valid_to,
    startPrecision: row.valid_from_precision,
    startOffsetMs: row.valid_from_offset_ms,
    endPrecision: row.valid_to_precision,
    endOffsetMs: row.valid_to_offset_ms,
    sourceId: row.source_id,
    sourceIds: Array.isArray(claim.sourceIds) ? claim.sourceIds : [row.source_id],
    territoryIds: Array.isArray(claim.territoryIds) ? claim.territoryIds : [row.territory_id],
    startBasis: claim.startBasis ?? null,
    derivedFromSources: claim.derivedFromSources === true,
    claim,
  }
}

// The written form of a name its records spell more fully elsewhere: the label "Xian" as the
// records write it, "Xi'an"; "Sao Paulo" as "São Paulo". Same letters, apostrophes, accents
// and spacing aside; the form with the most of them wins, else the name as given.
export function properNameForm(name, candidates) {
  const plain = plainNameKey
  // The name without the invisible formatting characters a source can leave in (a
  // left-to-right mark after "Granada"): they are neither shown nor counted.
  const visible = (value) => String(value ?? '').replace(/\p{Cf}+/gu, '').trim()
  // Apostrophes, accents and letters beyond plain Latin ("Xi'an", "São", "Wrocław"), but not
  // punctuation at either end ("Samarra'").
  const marks = (value) => visible(value).normalize('NFKD').replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '').replace(/[A-Za-z0-9\s]+/gu, '').length
  const key = plain(name)
  let best = visible(name)
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !visible(candidate) || plain(candidate) !== key || /\d/u.test(candidate)) continue
    if (marks(candidate) > marks(best)) best = visible(candidate)
  }
  return best
}

// A name's letters alone, folded as search folds them (server/search/tokenize.mjs): "Chang'an"
// and "Changan", "São Paulo" and "Sao Paulo" are one key.
function plainNameKey(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US')
    .replaceAll('ø', 'o').replaceAll('æ', 'ae').replaceAll('ð', 'd').replaceAll('þ', 'th').replaceAll('ł', 'l')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

// How far apart a notable place and a settlement of the same name may stand and be one place,
// as the settlement pack joins Natural Earth to the history tables (settlements.mjs), and the
// population tables whose other-name field lists a city's names apart with commas.
const SAME_PLACE_KM = 30
const KM_PER_DEGREE = 111.32
const HISTORY_TABLE_SOURCE_IDS = new Set(['chandler', 'modelski-ancient', 'modelski-modern'])
const HISTORICAL_SANITY_MAX_KM = 2_200
const HISTORICAL_MAX_SUB_TERRITORY_AREA_SQ_KM = 2_500_000
const HISTORICAL_REMOTE_LABEL_MIN_KM = 250
const HISTORICAL_DESERT_CENTROID_MIN_KM = 200

const HISTORICAL_ORDINAL_DYNASTY_RE = /^(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty\s+\w+|thirtieth|thirty\s+\w+|\d+(?:st|nd|rd|th))\s+dynasty\s+of\s+)/u

const HISTORICAL_POLITICAL_PREFIXES = [
  'the ',
  'democratic republic of ',
  'federal republic of ',
  'islamic republic of ',
  'people s republic of ',
  'peoples republic of ',
  'arab republic of ',
  'united kingdom of ',
  'old kingdom of ',
  'middle kingdom of ',
  'new kingdom of ',
  'ancient kingdom of ',
  'grand duchy of ',
  'archduchy of ',
  'kingdom of ',
  'republic of ',
  'empire of ',
  'duchy of ',
  'principality of ',
  'crown of ',
  'state of ',
  'land of ',
  'county of ',
  'earldom of ',
  'lordship of ',
  'commonwealth of ',
  'sultanate of ',
  'caliphate of ',
  'khanate of ',
  'dominion of ',
  'realm of ',
  'margraviate of ',
  'electorate of ',
  'free city of ',
  'province of ',
  'satrapy of ',
  'janapada of ',
  'dynasty of ',
  'anglo saxon ',
]

const HISTORICAL_POLITICAL_SUFFIXES = [
  ' city states',
  ' empire',
  ' kingdom',
  ' republic',
  ' commonwealth',
  ' duchy',
  ' principality',
  ' sultanate',
  ' caliphate',
  ' khanate',
  ' dynasty',
  ' confederacy',
  ' confederation',
]

const HISTORICAL_GENERIC_MODIFIERS = new Set([
  'united', 'new', 'old', 'middle', 'upper', 'lower',
  'north', 'south', 'east', 'west',
  'northern', 'southern', 'eastern', 'western',
  'holy', 'great', 'first', 'second', 'third', 'latin', 'free',
])

function historicalTerritoryMatchKeys(rawName) {
  if (typeof rawName !== 'string') return []
  let text = rawName
    .trim()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('en-US')
    .replaceAll('ø', 'o')
    .replaceAll('æ', 'ae')
    .replaceAll('œ', 'oe')
    .replaceAll('ð', 'd')
    .replaceAll('þ', 'th')
    .replaceAll('ł', 'l')
    .replaceAll('ß', 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!text) return []

  text = text.replace(HISTORICAL_ORDINAL_DYNASTY_RE, '').trim()

  let changed = true
  while (changed) {
    changed = false
    for (const prefix of HISTORICAL_POLITICAL_PREFIXES) {
      if (text.startsWith(prefix) && text.length - prefix.length >= 2) {
        text = text.slice(prefix.length).trim()
        changed = true
        break
      }
    }
  }

  changed = true
  while (changed) {
    changed = false
    for (const suffix of HISTORICAL_POLITICAL_SUFFIXES) {
      if (text.endsWith(suffix)) {
        const rest = text.slice(0, text.length - suffix.length).trim()
        if (rest.length >= 2 && !HISTORICAL_GENERIC_MODIFIERS.has(rest)) {
          text = rest
          changed = true
          break
        }
      }
    }
  }

  if (!text) return []
  const keys = new Set([text])
  // Regular English demonym stems ("Persian" -> "Persia", "Macedonian" -> "Macedonia",
  // "Egyptian" -> "Egypt", "Icelandic" -> "Iceland").
  if (text.endsWith('ian') && text.length >= 6) {
    keys.add(text.slice(0, -1))
    if (text.length >= 8) keys.add(text.slice(0, -3))
  } else if (text.endsWith('ic') && text.length >= 6) {
    keys.add(text.slice(0, -2))
  }
  return [...keys]
}

function signedRingArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}

function largestPolygonOf(polygons) {
  if (!Array.isArray(polygons) || polygons.length === 0) return null
  let best = null
  let bestArea = -1
  for (const polygon of polygons) {
    const outer = polygon?.[0]
    if (!Array.isArray(outer) || outer.length < 4) continue
    let south = Number.POSITIVE_INFINITY
    let north = Number.NEGATIVE_INFINITY
    for (const [, latitude] of outer) {
      if (latitude < south) south = latitude
      if (latitude > north) north = latitude
    }
    const scale = Math.max(0.05, Math.cos((((south + north) / 2) * Math.PI) / 180))
    const area = polygon.reduce(
      (sum, ring, index) => sum + (index === 0 ? 1 : -1) * Math.abs(signedRingArea(ring)),
      0,
    ) * scale
    if (area > bestArea) {
      bestArea = area
      best = polygon
    }
  }
  return best
}

function polygonRingBounds(ring) {
  let minLon = Number.POSITIVE_INFINITY
  let minLat = Number.POSITIVE_INFINITY
  let maxLon = Number.NEGATIVE_INFINITY
  let maxLat = Number.NEGATIVE_INFINITY
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }
  return Number.isFinite(minLon) ? { minLon, minLat, maxLon, maxLat } : null
}

function numericMedian(values) {
  const sorted = [...values].sort((left, right) => left - right)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function distanceKm(longitude1, latitude1, longitude2, latitude2) {
  const radians = Math.PI / 180
  const haversine = Math.sin(((latitude2 - latitude1) * radians) / 2) ** 2
    + Math.cos(latitude1 * radians) * Math.cos(latitude2 * radians) * Math.sin(((longitude2 - longitude1) * radians) / 2) ** 2
  return 2 * 6_371 * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

// A place Natural Earth records only as it is today carries its reference year (2020) as its
// start; that year says when the source looked, not when the place began, so it reads "Today".
const PRESENT_DAY_REFERENCE = 'Present-day reference only'

function settlementValidityLabel(startYear, endYear, validityClaim = {}) {
  if (startYear === null && endYear === null) return 'No date is available'
  if (validityClaim?.interpretation === PRESENT_DAY_REFERENCE && endYear === null) return 'Today'
  const start = startYear === null ? 'Unknown start' : formatInternalYear(startYear)
  const end = endYear === null ? 'today' : formatInternalYear(endYear)
  return start === end ? start : `${start} – ${end}`
}

function addMapArray(map, key, value) {
  let values = map.get(key)
  if (!values) {
    values = []
    map.set(key, values)
  }
  values.push(value)
}

function englishPhrase(value) {
  if (typeof value !== 'string') return null
  const phrase = value.split(';')[0].trim()
  return phrase === '' ? null : phrase
}

function uniquePhrases(values) {
  return [...new Set(values.map((value) => englishPhrase(value)).filter(Boolean))].sort((first, second) => first.localeCompare(second))
}

function jsonValue(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

function createActivityClusters(samples, year, zoom) {
  const cellSize = ACTIVITY_CELL_BY_ZOOM[zoom]
  const groups = new Map()
  for (const sample of samples) {
    const cellX = Math.floor((sample.longitude + 180) / cellSize)
    const cellY = Math.floor((sample.latitude + 90) / cellSize)
    const key = `${cellX}:${cellY}`
    let group = groups.get(key)
    if (!group) {
      group = {
        x: cellX,
        y: cellY,
        longitudeTotal: 0,
        latitudeTotal: 0,
        count: 0,
        calendarFrom: Number.POSITIVE_INFINITY,
        calendarTo: Number.NEGATIVE_INFINITY,
        sites: new Set(),
        countries: new Set(),
        materials: new Set(),
        continents: new Map(),
      }
      groups.set(key, group)
    }
    group.longitudeTotal += sample.longitude
    group.latitudeTotal += sample.latitude
    group.count += 1
    group.calendarFrom = Math.min(group.calendarFrom, sample.calendar_from)
    group.calendarTo = Math.max(group.calendarTo, sample.calendar_to)
    if (sample.site_name) group.sites.add(sample.site_name)
    if (sample.country) group.countries.add(sample.country)
    if (sample.material) group.materials.add(sample.material)
    if (sample.continent) group.continents.set(sample.continent, (group.continents.get(sample.continent) ?? 0) + 1)
  }

  return [...groups.values()].map((group) => {
    const sites = [...group.sites].sort((a, b) => a.localeCompare(b)).slice(0, 4)
    const continent = [...group.continents].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
    const label = sites.length === 1
      ? sites[0]
      : (sites.length > 1 ? `${sites[0]} and nearby activity` : `${group.count.toLocaleString('en-US')} traces of past lives`)
    return {
      type: 'Feature',
      id: `activity:${year}:${zoom}:${group.x}:${group.y}`,
      geometry: {
        type: 'Point',
        coordinates: [group.longitudeTotal / group.count, group.latitudeTotal / group.count],
      },
      properties: {
        id: `activity:${year}:${zoom}:${group.x}:${group.y}`,
        kind: 'activity',
        name: label,
        count: group.count,
        weight: Math.max(1, Math.log2(group.count + 1)),
        startYear: group.calendarFrom,
        endYear: group.calendarTo,
        material: [...group.materials].sort().slice(0, 3).join(', ') || null,
        continent,
        sites,
        countries: [...group.countries].sort().slice(0, 5),
      },
    }
  }).sort((a, b) => b.properties.count - a.properties.count || String(a.id).localeCompare(String(b.id)))
}

function yearPayload(year, grain, offsetMs) {
  const navigable = navigablePrecision(grain ?? 'year')
  const payload = { internal: year, label: formatInstantReadout(year, navigable, offsetMs ?? 0) }
  if (navigable !== 'year') {
    payload.grain = navigable
    payload.offsetMs = offsetMs ?? 0
  }
  return payload
}

function landmarkBound(row, prefix) {
  return {
    year: row[prefix],
    precision: row[`${prefix}_precision`],
    earliest: row[`${prefix}_earliest`],
    latest: row[`${prefix}_latest`],
    offsetMs: row[`${prefix}_offset_ms`],
  }
}

function landmarkRowActiveAt(row, year, offsetMs, grain) {
  return validityActiveAt(
    landmarkBound(row, 'valid_from'),
    landmarkBound(row, 'valid_to'),
    year,
    offsetMs ?? 0,
    grain ?? 'year',
  )
}

function takeActiveLandmarks(rows, year, offsetMs, grain, limit) {
  const active = []
  for (const row of rows) {
    if (!landmarkRowActiveAt(row, year, offsetMs, grain)) continue
    active.push(row)
    if (active.length >= limit) break
  }
  return active
}

function countLandmarksAt(database, year, offsetMs, grain) {
  if (navigablePrecision(grain ?? 'year') === 'year') {
    return database.prepare(`
      SELECT COUNT(*) AS total
      FROM landmarks
      WHERE ${LANDMARK_YEAR_SQL}
        AND ${LANDMARK_NOT_SETTLEMENT_SQL}
    `).get(year, year).total
  }
  const rows = database.prepare(`
    SELECT valid_from, valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
           valid_to, valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms
    FROM landmarks
    WHERE ${LANDMARK_YEAR_SQL}
      AND ${LANDMARK_NOT_SETTLEMENT_SQL}
  `).all(year, year)
  return rows.filter((row) => landmarkRowActiveAt(row, year, offsetMs, grain)).length
}

function countSettlementsAt(database, year, offsetMs, grain) {
  if (navigablePrecision(grain ?? 'year') === 'year') {
    return database.prepare(`
      SELECT COUNT(*) AS total
      FROM settlements
      WHERE valid_from IS NOT NULL AND valid_from <= ?
        AND (valid_to IS NULL OR valid_to >= ?)
    `).get(year, year).total
  }
  return database.prepare(`
    SELECT valid_from, valid_to, validity_precision,
           valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
           valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
           validity_claim_json
    FROM settlements
    WHERE valid_from IS NOT NULL AND valid_from <= ?
      AND (valid_to IS NULL OR valid_to >= ?)
  `).all(year, year).filter((row) => settlementRowActiveAt(row, year, offsetMs, grain)).length
}

function landmarkTime(row) {
  const precision = finerPrecision(row.valid_from_precision, row.valid_to_precision)
  if (row.valid_from == null && row.valid_to == null) {
    return { startYear: null, endYear: null, label: 'No date is available', precision: null }
  }
  const startText = row.valid_from == null
    ? '…'
    : formatPrecisionPhrase(row.valid_from, row.valid_from_precision ?? 'year', row.valid_from_offset_ms ?? 0)
  const endText = row.valid_to == null
    ? 'today'
    : formatPrecisionPhrase(row.valid_to, row.valid_to_precision ?? 'year', row.valid_to_offset_ms ?? 0)
  return {
    startYear: row.valid_from,
    endYear: row.valid_to,
    label: startText === endText ? startText : `${startText} – ${endText}`,
    precision,
    offsetMs: row.valid_from_offset_ms ?? row.valid_to_offset_ms ?? null,
  }
}

// Archaeological sites and ruins are drawn as dig sites, every other notable place as a small
// place mark (the same two Wikidata classes category-icons.ts reads as ruins).
const DIG_SITE_CLASSES = new Set(['Q839954', 'Q109607'])

export function landmarkMark(instanceOfJson) {
  const classes = jsonValue(instanceOfJson, [])
  return Array.isArray(classes) && classes.some((qid) => DIG_SITE_CLASSES.has(qid)) ? 'dig' : 'place'
}

function landmarkFeature(row) {
  const precision = finerPrecision(row.valid_from_precision, row.valid_to_precision)
  return {
    type: 'Feature',
    id: `landmark:${row.qid}`,
    geometry: { type: 'Point', coordinates: [row.longitude, row.latitude] },
    properties: {
      id: `landmark:${row.qid}`,
      kind: 'place',
      name: row.label,
      description: row.description || '',
      startYear: row.valid_from,
      endYear: row.valid_to,
      // A place known only by when it ended (Dessau as an independent city "until 2007") has no
      // beginning to show it from, so it waits with the undated places rather than standing in
      // every year before its end. An ancient place the gazetteer of the ancient world also
      // holds (Palmyra) still shows in the gazetteer's own dated years.
      dateStatus: row.valid_from !== null ? 'Dated' : row.valid_to === null ? 'No date is available' : 'No start date',
      imageName: row.image_name || null,
      sitelinkCount: typeof row.sitelink_count === 'number' ? row.sitelink_count : null,
      mark: landmarkMark(row.instance_of_json),
      precision,
      startPrecision: row.valid_from_precision,
      endPrecision: row.valid_to_precision,
      startOffsetMs: row.valid_from_offset_ms,
      endOffsetMs: row.valid_to_offset_ms,
    },
  }
}

if (parentPort) {
  const engine = new WorldAtlasQueryEngine(workerData.databasePath, { coastLand: workerData.coastLand ?? null })

  parentPort.on('message', (request) => {
    const { id, type, input } = request ?? {}
    try {
      if (type === 'close') {
        engine.close()
        parentPort.postMessage({ id, ok: true, result: { closed: true } })
        parentPort.close()
        return
      }
      let result
      if (type === 'meta') result = engine.meta()
      else if (type === 'basemap') result = engine.basemap()
      else if (type === 'scene') result = engine.scene(input)
      else if (type === 'tile') result = engine.tile(input)
      else if (type === 'counts') result = engine.worldCounts(input)
      else if (type === 'search') result = engine.search(input)
      else if (type === 'name-catalog') result = engine.nameCatalog()
      else if (type === 'feature') result = engine.feature(input.featureId, input)
      else if (type === 'biome-at') result = engine.biomeAtPoint(input.longitude, input.latitude)
      else if (type === 'territories-at') result = engine.territoriesAt(input)
      else if (type === 'point-realms') result = engine.pointRealms(input)
      else if (type === 'historical-place-positions') result = engine.historicalPlacePositions(input)
      else if (type === 'realm-at') result = engine.realmAt(input)
      else if (type === 'realm-drawn-in') result = engine.realmDrawnIn(input)
      else if (type === 'realm-snapshots-in') result = engine.realmSnapshotsIn(input)
      else if (type === 'realms-by-wikidata-ids') result = engine.realmsByWikidataIds(input)
      else if (type === 'realms-named') result = engine.realmsNamed(input)
      else if (type === 'settlement-matches') result = engine.settlementMatches(input.system, input.values)
      else if (type === 'settlement-identity-values') result = engine.settlementIdentityValues(input.system)
      else throw new Error(`WORLD_ATLAS_REQUEST_UNKNOWN:${type}`)
      parentPort.postMessage({ id, ok: true, result })
    } catch (error) {
      parentPort.postMessage({
        id,
        ok: false,
        error: {
          code: error?.tileFailure?.code ?? 'query-failed',
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  })
}
