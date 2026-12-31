// The optional environment pack (issue #44): timeless biome character from the
// RESOLVE Ecoregions 2017 polygons and year-aware period land use from the
// HYDE 3.3 grids. Everything here is deterministic grammar over the installed
// sources — reclassification, aggregation, and polygonization — never
// hand-drawn geography. The pack is optional: when it is not installed the
// atlas serves honestly empty environment layers.

import { readFile } from 'node:fs/promises'

import { listZipEntries, readZipEntry } from '../../archive.mjs'
import { parseAsciiGrid, coarsenGridSum, sumPositiveGridValues } from './ascii-grid.mjs'
import { iterateShapefilePolygons, parseDbfTable } from './shapefile.mjs'
import { geometryBounds, simplifyGeometry } from './geometry.mjs'

export const ENVIRONMENT_ADAPTER_VERSION = 7

// RESOLVE 2017's fourteen biomes are the rendering classification. Each
// ecoregion keeps its own identity. Ingest rejects an unknown BIOME_NUM;
// the named fallback is only for display of a bucket the palette does not know.
export const RESOLVE_BIOMES = [
  { number: 1, id: 'tropical-moist-forest', label: 'Tropical moist forest', glyph: 'palm' },
  { number: 2, id: 'tropical-dry-forest', label: 'Tropical dry forest', glyph: 'broadleaf' },
  { number: 3, id: 'tropical-conifer-forest', label: 'Tropical conifer forest', glyph: 'conifer' },
  { number: 4, id: 'temperate-broadleaf-forest', label: 'Temperate broadleaf forest', glyph: 'broadleaf' },
  { number: 5, id: 'temperate-conifer-forest', label: 'Temperate conifer forest', glyph: 'conifer' },
  { number: 6, id: 'boreal-forest', label: 'Boreal forest', glyph: 'conifer' },
  { number: 7, id: 'tropical-grassland', label: 'Tropical grassland and savanna', glyph: 'grass' },
  { number: 8, id: 'temperate-grassland', label: 'Temperate grassland', glyph: 'grass' },
  { number: 9, id: 'flooded-grassland', label: 'Flooded grassland', glyph: 'grass' },
  { number: 10, id: 'montane-grassland', label: 'Montane grassland', glyph: 'grass' },
  { number: 11, id: 'tundra', label: 'Tundra', glyph: 'tundra' },
  { number: 12, id: 'mediterranean-woodland', label: 'Mediterranean woodland', glyph: 'broadleaf' },
  { number: 13, id: 'desert', label: 'Desert and xeric shrubland', glyph: 'shrub' },
  { number: 14, id: 'mangrove', label: 'Mangrove', glyph: 'palm' },
]
export const FALLBACK_BIOME = { number: 0, id: 'open-land', label: 'Open land', glyph: null }
export const EXPECTED_ECOREGION_COUNT = 846
export const EXPECTED_BIOME_COUNT = 14
export const EXPECTED_REALM_COUNT = 8
export const RESOLVE_REALMS = Object.freeze({
  AA: 'Australasia',
  AN: 'Antarctic',
  AT: 'Afrotropic',
  IM: 'Indomalaya',
  NA: 'Nearctic',
  NT: 'Neotropic',
  OC: 'Oceania',
  PA: 'Palearctic',
})
// The published Ecoregions 2017 DBF stores these names in REALM, not the
// two-letter codes. Antarctica and Indomalayan are the file's spellings.
export const RESOLVE_REALM_NAMES = Object.freeze({
  antarctica: 'Antarctic',
  antarctic: 'Antarctic',
  australasia: 'Australasia',
  palearctic: 'Palearctic',
  nearctic: 'Nearctic',
  afrotropic: 'Afrotropic',
  neotropic: 'Neotropic',
  indomalayan: 'Indomalaya',
  indomalaya: 'Indomalaya',
  oceania: 'Oceania',
})

// Older tests and glyph scatter still speak of buckets; each biome is its own.
export const BIOME_BUCKETS = RESOLVE_BIOMES
export const FALLBACK_BIOME_BUCKET = FALLBACK_BIOME

const BIOME_SIMPLIFY_TOLERANCE_DEGREES = 0.06
const BIOME_WORLD_SIMPLIFY_TOLERANCE_DEGREES = 0.35
const MINIMUM_RING_AREA_DEGREES = 0.05
const RESOLVE_SOURCE_ID = 'resolve-ecoregions'
const RESOLVE_LICENSE_ID = 'CC-BY-4.0'
const GLYPH_LATTICE_DEGREES = 1.6
const GLYPH_CAP_PER_BUCKET = 900

// The published HYDE snapshot ladder this pack pins (a deliberate subset of
// the 126 published steps, sized for an installable resource). Internal years
// are astronomical: 0 is 1 BCE, and HYDE's "0AD" epoch grid maps to year 0.
export const HYDE_SNAPSHOTS = [
  { assetId: 'hyde-10000bc', yearToken: '10000BC', internalYear: -9999 },
  { assetId: 'hyde-5000bc', yearToken: '5000BC', internalYear: -4999 },
  { assetId: 'hyde-3000bc', yearToken: '3000BC', internalYear: -2999 },
  { assetId: 'hyde-1000bc', yearToken: '1000BC', internalYear: -999 },
  { assetId: 'hyde-0ad', yearToken: '0AD', internalYear: 0 },
  { assetId: 'hyde-500ad', yearToken: '500AD', internalYear: 500 },
  { assetId: 'hyde-1000ad', yearToken: '1000AD', internalYear: 1000 },
  { assetId: 'hyde-1500ad', yearToken: '1500AD', internalYear: 1500 },
  { assetId: 'hyde-1700ad', yearToken: '1700AD', internalYear: 1700 },
  { assetId: 'hyde-1850ad', yearToken: '1850AD', internalYear: 1850 },
  { assetId: 'hyde-1950ad', yearToken: '1950AD', internalYear: 1950 },
  { assetId: 'hyde-2023ad', yearToken: '2023AD', internalYear: 2023 },
]

// 5 arc-minute HYDE cells aggregate 6x6 into half-degree classification cells.
const HYDE_COARSEN_FACTOR = 6
// A half-degree cell reads as cropland or pasture when the use covers at least
// this share of its land-anchored area. One threshold for both keeps the wash
// honest and comparable across classes.
export const LAND_USE_SHARE_THRESHOLD = 0.1
// Honest bound for the installed HYDE subset after 1700 (1700, 1850, 1950,
// 2023). 1775 CE names 1700 CE; 1940 CE names 1950 CE. Extra decadal year
// zips stay out of the pack while the Utrecht vault serves an interstitial
// page to unattended fetches instead of the zip.
export const RECENT_SNAPSHOT_MAX_GAP_YEARS = 75
export const HYDE_REQUIRED_VARIABLES = Object.freeze(['cropland', 'grazing', 'pasture', 'rangeland'])
export const HYDE_OPTIONAL_VARIABLES = Object.freeze(['uopp'])
export const HYDE_SPLIT_VARIABLES = Object.freeze(['ir_rice', 'rf_rice', 'ir_norice', 'rf_norice'])
export const LAND_USE_RENDER_CLASSES = Object.freeze(['cropland', 'pasture', 'rangeland', 'builtup'])

export function biomeDefinitionFor(biomeNumber) {
  return RESOLVE_BIOMES.find((biome) => biome.number === biomeNumber) ?? FALLBACK_BIOME
}

export function biomeBucketFor(biomeNumber) {
  return biomeDefinitionFor(biomeNumber)
}

export function realmLabel(code) {
  if (typeof code !== 'string' || code.trim() === '') return ''
  const trimmed = code.trim()
  return RESOLVE_REALMS[trimmed]
    ?? RESOLVE_REALMS[trimmed.toUpperCase()]
    ?? RESOLVE_REALM_NAMES[trimmed.toLowerCase()]
    ?? ''
}

export function isResolvePlaceholderRegion(attributes) {
  if (!attributes) return false
  const realm = String(attributes.REALM ?? '').trim()
  const ecoId = String(attributes.ECO_ID ?? '').trim()
  const name = String(attributes.ECO_NAME ?? '').trim()
  return realm === 'N/A' || ecoId === '0' || name === 'Rock and Ice'
}

export function clipMultiPolygonToViewport(geometry, viewport) {
  if (geometry?.type !== 'MultiPolygon' || !Array.isArray(geometry.coordinates)) return geometry
  const kept = []
  for (const polygon of geometry.coordinates) {
    if (!polygon?.[0]?.length) continue
    const [west, south, east, north] = geometryBounds({ type: 'Polygon', coordinates: polygon })
    if (north < viewport.south || south > viewport.north) continue
    if (viewport.crossesAntimeridian) {
      if (east >= viewport.west || west <= viewport.east) kept.push(polygon)
      continue
    }
    if (east < viewport.west || west > viewport.east) continue
    // Keep the authentic polygon intact. The map renderer clips it at the
    // viewport edge. Replacing an intersecting polygon with the intersection
    // of its bounds paints land where the source has only water or a hole.
    kept.push(polygon)
  }
  return { type: 'MultiPolygon', coordinates: kept }
}

export function pointInMultiPolygon(longitude, latitude, coordinates) {
  for (const polygon of coordinates) {
    if (pointInPolygon(longitude, latitude, polygon)) return true
  }
  return false
}

function pointInPolygon(longitude, latitude, polygon) {
  if (!polygon?.length || !pointInRing(longitude, latitude, polygon[0])) return false
  for (let hole = 1; hole < polygon.length; hole += 1) {
    if (pointInRing(longitude, latitude, polygon[hole])) return false
  }
  return true
}

export function assertResolveShapefileName(name) {
  if (typeof name !== 'string' || !name.includes('Ecoregions2017') || /wwf2001|official_teow/i.test(name)) {
    throw new Error('ECOREGIONS_WWF2001_REJECTED')
  }
}

export function parseEcoregionAttributes(attributes) {
  if (!attributes) throw new Error('ECOREGIONS_UNATTRIBUTED')
  const ecoregionId = String(attributes.ECO_ID ?? '').trim()
  const name = String(attributes.ECO_NAME ?? '').trim()
  const realmCode = String(attributes.REALM ?? '').trim()
  const biomeNumber = Number(attributes.BIOME_NUM)
  if (!ecoregionId || !name || !realmCode || !Number.isInteger(biomeNumber)) {
    throw new Error('ECOREGIONS_UNATTRIBUTED')
  }
  if (biomeNumber < 1 || biomeNumber > EXPECTED_BIOME_COUNT) {
    throw new Error(`ECOREGIONS_UNKNOWN_BIOME:${biomeNumber}`)
  }
  const realm = realmLabel(realmCode)
  if (!realm) throw new Error(`ECOREGIONS_UNKNOWN_REALM:${realmCode}`)
  return { ecoregionId, name, realm, biomeNumber }
}

export function assertBiomeInventory({ biomeRegions, biomeNumbers, biomeRealms }) {
  if (biomeRegions !== EXPECTED_ECOREGION_COUNT) throw new Error(`ECOREGIONS_COUNT_DRIFT:${biomeRegions}`)
  for (const biome of RESOLVE_BIOMES) {
    if (!biomeNumbers.has(biome.number)) throw new Error(`BIOME_MISSING:${biome.number}`)
  }
  if (biomeRealms !== EXPECTED_REALM_COUNT) throw new Error(`REALM_COUNT_DRIFT:${biomeRealms}`)
}

// Spherical area of one grid cell at a latitude, in square kilometers.
export function cellAreaKm2(latitudeDegrees, cellsizeDegrees) {
  const earthRadiusKm = 6_371.0088
  const radians = Math.PI / 180
  const south = latitudeDegrees * radians
  const north = (latitudeDegrees + cellsizeDegrees) * radians
  return Math.abs((cellsizeDegrees * radians) * (Math.sin(north) - Math.sin(south))) * earthRadiusKm * earthRadiusKm
}

export function classifyLandUseCell({
  croplandKm2 = 0,
  pastureKm2 = 0,
  rangelandKm2 = 0,
  grazingKm2 = 0,
  builtupKm2 = 0,
  cellKm2,
}) {
  if (!(cellKm2 > 0)) return null
  const builtupShare = builtupKm2 / cellKm2
  const croplandShare = croplandKm2 / cellKm2
  const pastureShare = (pastureKm2 > 0 || rangelandKm2 > 0 ? pastureKm2 : grazingKm2) / cellKm2
  const rangelandShare = rangelandKm2 / cellKm2
  if (builtupShare >= LAND_USE_SHARE_THRESHOLD
    && builtupShare >= croplandShare
    && builtupShare >= pastureShare
    && builtupShare >= rangelandShare) return 'builtup'
  if (croplandShare >= LAND_USE_SHARE_THRESHOLD && croplandShare >= pastureShare && croplandShare >= rangelandShare) return 'cropland'
  if (pastureShare >= LAND_USE_SHARE_THRESHOLD && pastureShare >= rangelandShare) return 'pasture'
  if (rangelandShare >= LAND_USE_SHARE_THRESHOLD) return 'rangeland'
  return null
}

export function nearestSnapshotYear(year, snapshotYears) {
  if (!snapshotYears.length) return null
  let best = snapshotYears[0]
  for (const candidate of snapshotYears) {
    const distance = Math.abs(candidate - year)
    const bestDistance = Math.abs(best - year)
    if (distance < bestDistance || (distance === bestDistance && candidate < best)) best = candidate
  }
  return best
}

// Turns a boolean cell mask into MultiPolygon coordinates by merging
// horizontal runs, then merging vertically adjacent rows with identical spans.
// Row 0 is the northernmost row, matching the ASCII grid layout.
export function polygonizeCellMask({ ncols, nrows, isSet, originLon, originLat, cellsize }) {
  const runsByRow = []
  for (let row = 0; row < nrows; row += 1) {
    const runs = []
    let start = -1
    for (let column = 0; column <= ncols; column += 1) {
      const set = column < ncols && isSet(column, row)
      if (set && start === -1) start = column
      if (!set && start !== -1) {
        runs.push([start, column])
        start = -1
      }
    }
    runsByRow.push(runs)
  }

  const polygons = []
  const open = new Map()
  for (let row = 0; row <= nrows; row += 1) {
    const runs = row < nrows ? runsByRow[row] : []
    const next = new Map()
    for (const [startColumn, endColumn] of runs) {
      const key = `${startColumn}:${endColumn}`
      const existing = open.get(key)
      if (existing) {
        existing.lastRow = row
        next.set(key, existing)
      } else {
        next.set(key, { startColumn, endColumn, firstRow: row, lastRow: row })
      }
    }
    for (const [key, block] of open) {
      if (!next.has(key)) polygons.push(block)
    }
    open.clear()
    for (const [key, block] of next) open.set(key, block)
  }

  const coordinates = polygons.map((block) => {
    const west = originLon + block.startColumn * cellsize
    const east = originLon + block.endColumn * cellsize
    const north = originLat - block.firstRow * cellsize
    const south = originLat - (block.lastRow + 1) * cellsize
    return [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
  })
  return { type: 'MultiPolygon', coordinates }
}

function ringSignedArea(ring) {
  let total = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[index + 1]
    total += x1 * y2 - x2 * y1
  }
  return total / 2
}

function pointInRing(longitude, latitude, ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [xi, yi] = ring[index]
    const [xp, yp] = ring[previous]
    if ((yi > latitude) !== (yp > latitude) && longitude < ((xp - xi) * (latitude - yi)) / (yp - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

// A tiny deterministic hash for glyph jitter — the scatter must be identical
// across rebuilds so screenshots and tests are reproducible.
function jitterHash(text) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 10_000) / 10_000
}

// Deterministic, capped glyph scatter: a coarse lattice jittered per cell,
// kept only where the point falls inside the bucket's polygons. Every lattice
// hit is collected first and the cap selects by a per-point hash order, so a
// large worldwide bucket keeps glyphs spread across its whole extent instead
// of filling from the scan's south-west corner. Ranks follow the same hash
// order so zoom thinning stays evenly spread too.
export function scatterGlyphPoints(multiPolygon, { bucketId, spacingDegrees = GLYPH_LATTICE_DEGREES, cap = GLYPH_CAP_PER_BUCKET }) {
  return rankGlyphCandidates(collectGlyphCandidates(multiPolygon, { bucketId, spacingDegrees }), cap)
}

function collectGlyphCandidates(multiPolygon, { bucketId, spacingDegrees }) {
  const bounds = geometryBounds(multiPolygon)
  const [west, south, east, north] = bounds
  const polygonLookup = multiPolygon.coordinates.flatMap((polygon) => {
    if (!polygon?.[0]?.length) return []
    const [polygonWest, polygonSouth, polygonEast, polygonNorth] = geometryBounds({ type: 'Polygon', coordinates: polygon })
    return [{ polygon, polygonWest, polygonSouth, polygonEast, polygonNorth }]
  })
  const candidates = []
  for (let latitude = Math.ceil(south / spacingDegrees) * spacingDegrees; latitude < north; latitude += spacingDegrees) {
    for (let longitude = Math.ceil(west / spacingDegrees) * spacingDegrees; longitude < east; longitude += spacingDegrees) {
      const jitterA = jitterHash(`${bucketId}:${longitude.toFixed(2)}:${latitude.toFixed(2)}:a`)
      const jitterB = jitterHash(`${bucketId}:${longitude.toFixed(2)}:${latitude.toFixed(2)}:b`)
      const pointLon = longitude + (jitterA - 0.5) * spacingDegrees * 0.8
      const pointLat = latitude + (jitterB - 0.5) * spacingDegrees * 0.8
      if (pointLat <= -60) continue
      const inside = polygonLookup.some((entry) => (
        pointLon >= entry.polygonWest
        && pointLon <= entry.polygonEast
        && pointLat >= entry.polygonSouth
        && pointLat <= entry.polygonNorth
        && pointInPolygon(pointLon, pointLat, entry.polygon)
      ))
      if (!inside) continue
      candidates.push({
        longitude: Math.round(pointLon * 1_000) / 1_000,
        latitude: Math.round(pointLat * 1_000) / 1_000,
        order: jitterHash(`${bucketId}:${longitude.toFixed(2)}:${latitude.toFixed(2)}:r`),
      })
    }
  }
  return candidates
}

function rankGlyphCandidates(candidates, cap) {
  candidates.sort((first, second) => first.order - second.order || first.longitude - second.longitude || first.latitude - second.latitude)
  return candidates.slice(0, cap).map((candidate, index) => ({
    longitude: candidate.longitude,
    latitude: candidate.latitude,
    rank: index + 1,
  }))
}

// --- Ingestion -------------------------------------------------------------

export function hasEnvironmentPack(assetPaths) {
  return typeof assetPaths['resolve-ecoregions'] === 'string'
    && HYDE_SNAPSHOTS.every((snapshot) => typeof assetPaths[snapshot.assetId] === 'string')
}

export async function ingestEnvironment(database, assetPaths, onProgress = () => {}) {
  onProgress({ stage: 'environment', message: 'Adding biome character.' })
  const biomeSummary = await ingestBiomes(database, assetPaths['resolve-ecoregions'], onProgress)
  onProgress({ stage: 'environment', message: 'Adding period land use.' })
  const landUseSummary = await ingestHydeLandUse(database, assetPaths, onProgress)
  return { ...biomeSummary, ...landUseSummary }
}

function ringsFromRecord(record, toleranceDegrees, minimumArea = MINIMUM_RING_AREA_DEGREES) {
  const clamp = ([longitude, latitude]) => [
    Math.max(-180, Math.min(180, longitude)),
    Math.max(-90, Math.min(90, latitude)),
  ]
  const rings = record.rings.map((ring) => ring.map(clamp))
  const simplified = simplifyGeometry({ type: 'Polygon', coordinates: rings }, toleranceDegrees)
  const kept = (simplified?.coordinates ?? []).filter((ring) => Math.abs(ringSignedArea(ring)) >= minimumArea)
  const polygons = []
  for (const ring of kept) {
    if (ringSignedArea(ring) < 0) polygons.push([ring])
    else if (polygons.length > 0) polygons[polygons.length - 1].push(ring)
  }
  return polygons
}

export function ecoregionPolygonsFromRecord(record, toleranceDegrees) {
  const simplified = ringsFromRecord(record, toleranceDegrees)
  if (simplified.length > 0) return simplified
  const unsimplified = ringsFromRecord(record, 0, 0)
  if (unsimplified.length > 0) return unsimplified
  return []
}

export function chooseWorldEcoregionPolygons(detailPolygons, worldCandidatePolygons) {
  if (!Array.isArray(detailPolygons) || detailPolygons.length === 0) return []
  if (!Array.isArray(worldCandidatePolygons) || worldCandidatePolygons.length === 0) return detailPolygons
  const pointCount = (polygons) => polygons.reduce(
    (polygonTotal, polygon) => polygonTotal + polygon.reduce((ringTotal, ring) => ringTotal + ring.length, 0),
    0,
  )
  // Simplifying a small source ring can drop it below the area floor. The
  // generic parser then falls back to unsimplified source geometry, which can
  // be much larger than the detail representation and cause a visible z4/z5
  // jump. A world LOD must never be more complex than its detail LOD.
  return pointCount(worldCandidatePolygons) <= pointCount(detailPolygons)
    ? worldCandidatePolygons
    : detailPolygons
}

function findHydeGridEntry(entries, variable, yearToken) {
  const expected = `${variable}${yearToken.toLowerCase()}.asc`
  return entries.find((entry) => {
    const name = entry.name.toLowerCase().replaceAll('\\', '/')
    return name === expected || name.endsWith(`/${expected}`)
  }) ?? null
}

function emptyCoarseGrid(template) {
  return { ncols: template.ncols, nrows: template.nrows, values: new Float64Array(template.ncols * template.nrows) }
}

async function ingestBiomes(database, archivePath, onProgress = () => {}) {
  let archive = await readFile(archivePath)
  const entries = listZipEntries(archive)
  const shpEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.shp'))
  const dbfEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.dbf'))
  if (!shpEntry || !dbfEntry) throw new Error('ECOREGIONS_MEMBERS_MISSING')
  assertResolveShapefileName(shpEntry.name)

  const shpBytes = readZipEntry(archive, shpEntry)
  const table = parseDbfTable(readZipEntry(archive, dbfEntry))
  archive = null
  if (table.rows.length === 0) throw new Error('ECOREGIONS_EMPTY')

  const attributesByRecord = new Map()
  for (let index = 0; index < table.rows.length; index += 1) {
    if (table.rows[index]) attributesByRecord.set(index + 1, table.rows[index])
  }

  const insertRegion = database.prepare(`
    INSERT INTO biome_regions (
      ecoregion_id, name, biome_id, biome_number, biome_label, realm, glyph,
      source_id, license_id, min_lon, min_lat, max_lon, max_lat,
      geometry_json, geometry_world_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertRegionBounds = database.prepare('INSERT INTO biome_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const insertGlyph = database.prepare('INSERT INTO biome_glyphs (id, bucket, longitude, latitude, rank) VALUES (?, ?, ?, ?, ?)')
  const insertGlyphBounds = database.prepare('INSERT INTO biome_glyph_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')

  const seenIds = new Set()
  const glyphCandidatesByBiome = new Map()
  let regionId = 0
  let sourceRegions = 0
  const biomeNumbers = new Set()
  const realms = new Set()

  for (const record of iterateShapefilePolygons(shpBytes)) {
    const attributes = attributesByRecord.get(record.recordNumber)
    sourceRegions += 1
    if (isResolvePlaceholderRegion(attributes)) continue
    const { ecoregionId, name, realm, biomeNumber } = parseEcoregionAttributes(attributes)
    if (seenIds.has(ecoregionId)) throw new Error(`ECOREGIONS_MERGED:${ecoregionId}`)
    seenIds.add(ecoregionId)
    const biome = biomeDefinitionFor(biomeNumber)
    const polygons = ecoregionPolygonsFromRecord(record, BIOME_SIMPLIFY_TOLERANCE_DEGREES)
    if (polygons.length === 0) throw new Error(`ECOREGIONS_GEOMETRY_EMPTY:${ecoregionId}`)
    const worldCandidatePolygons = ecoregionPolygonsFromRecord(record, BIOME_WORLD_SIMPLIFY_TOLERANCE_DEGREES)
    const worldPolygons = chooseWorldEcoregionPolygons(polygons, worldCandidatePolygons)
    const geometry = { type: 'MultiPolygon', coordinates: polygons }
    const worldGeometry = { type: 'MultiPolygon', coordinates: worldPolygons }
    const bounds = geometryBounds(geometry)
    regionId += 1
    if (biome.number !== FALLBACK_BIOME.number) biomeNumbers.add(biome.number)
    realms.add(realm)
    insertRegion.run(
      ecoregionId,
      name,
      biome.id,
      biome.number,
      biome.label,
      realm,
      biome.glyph,
      RESOLVE_SOURCE_ID,
      RESOLVE_LICENSE_ID,
      bounds[0],
      bounds[1],
      bounds[2],
      bounds[3],
      JSON.stringify(geometry),
      JSON.stringify(worldGeometry),
    )
    insertRegionBounds.run(regionId, bounds[0], bounds[2], bounds[1], bounds[3])
    if (regionId === 1 || regionId % 100 === 0) {
      onProgress({ stage: 'environment', message: `Adding biome character (${regionId}).` })
    }
    if (biome.glyph) {
      const candidates = glyphCandidatesByBiome.get(biome.id) ?? new Map()
      for (const candidate of collectGlyphCandidates(geometry, { bucketId: biome.id, spacingDegrees: GLYPH_LATTICE_DEGREES })) {
        candidates.set(`${candidate.longitude}:${candidate.latitude}`, candidate)
      }
      glyphCandidatesByBiome.set(biome.id, candidates)
    }
  }
  if (sourceRegions === 0) throw new Error('ECOREGIONS_EMPTY')
  if (regionId === 0) throw new Error('ECOREGIONS_NO_REGIONS')
  assertBiomeInventory({ biomeRegions: regionId, biomeNumbers, biomeRealms: realms.size })

  let glyphId = 0
  let glyphCount = 0
  for (const biome of [...RESOLVE_BIOMES, FALLBACK_BIOME]) {
    const candidates = glyphCandidatesByBiome.get(biome.id)
    if (!candidates?.size || !biome.glyph) continue
    for (const point of rankGlyphCandidates([...candidates.values()], GLYPH_CAP_PER_BUCKET)) {
      glyphId += 1
      glyphCount += 1
      insertGlyph.run(glyphId, biome.id, point.longitude, point.latitude, point.rank)
      insertGlyphBounds.run(glyphId, point.longitude, point.longitude, point.latitude, point.latitude)
    }
  }
  return {
    biomeRegions: regionId,
    biomeSourceRegions: sourceRegions,
    biomeGlyphs: glyphCount,
    biomeClasses: biomeNumbers.size,
    biomeRealms: realms.size,
  }
}

async function ingestHydeLandUse(database, assetPaths, onProgress) {
  const insertSnapshot = database.prepare('INSERT INTO environment_snapshots (year, source_label, splits_json) VALUES (?, ?, ?)')
  const insertLandUse = database.prepare(`
    INSERT INTO environment_landuse (id, snapshot_year, class, cell_count, min_lon, min_lat, max_lon, max_lat, geometry_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertLandUseBounds = database.prepare('INSERT INTO environment_landuse_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')

  let rowId = 0
  let polygonRows = 0
  for (const snapshot of HYDE_SNAPSHOTS) {
    onProgress({ stage: 'environment', message: `Adding period land use (${snapshot.yearToken}).` })
    let archive = await readFile(assetPaths[snapshot.assetId])
    const entries = listZipEntries(archive)
    const grids = {}
    for (const variable of HYDE_REQUIRED_VARIABLES) {
      const entry = findHydeGridEntry(entries, variable, snapshot.yearToken)
      if (!entry) throw new Error(`HYDE_MEMBER_MISSING:${variable}${snapshot.yearToken}.asc`)
      const fine = parseAsciiGrid(readZipEntry(archive, entry))
      if (fine.ncols !== 4320 || fine.nrows !== 2160) throw new Error(`HYDE_GRID_SHAPE_UNEXPECTED:${entry.name}`)
      grids[variable] = coarsenGridSum(fine, HYDE_COARSEN_FACTOR)
    }
    for (const variable of HYDE_OPTIONAL_VARIABLES) {
      const entry = findHydeGridEntry(entries, variable, snapshot.yearToken)
      if (!entry) {
        grids[variable] = emptyCoarseGrid(grids.cropland)
        continue
      }
      const fine = parseAsciiGrid(readZipEntry(archive, entry))
      if (fine.ncols !== 4320 || fine.nrows !== 2160) throw new Error(`HYDE_GRID_SHAPE_UNEXPECTED:${entry.name}`)
      grids[variable] = coarsenGridSum(fine, HYDE_COARSEN_FACTOR)
    }

    const splitTotals = {}
    for (const variable of HYDE_SPLIT_VARIABLES) {
      const entry = findHydeGridEntry(entries, variable, snapshot.yearToken)
      if (!entry) throw new Error(`HYDE_MEMBER_MISSING:${variable}${snapshot.yearToken}.asc`)
      const fine = parseAsciiGrid(readZipEntry(archive, entry))
      if (fine.ncols !== 4320 || fine.nrows !== 2160) throw new Error(`HYDE_GRID_SHAPE_UNEXPECTED:${entry.name}`)
      splitTotals[variable] = Math.round(sumPositiveGridValues(fine))
    }
    archive = null

    const { ncols, nrows } = grids.cropland
    const cellsize = 0.5
    const classified = new Uint8Array(ncols * nrows)
    const classCodes = { cropland: 1, pasture: 2, rangeland: 3, builtup: 4 }
    for (let row = 0; row < nrows; row += 1) {
      const north = 90 - row * cellsize
      const areaKm2 = cellAreaKm2(north - cellsize, cellsize)
      for (let column = 0; column < ncols; column += 1) {
        const index = row * ncols + column
        const use = classifyLandUseCell({
          croplandKm2: grids.cropland.values[index],
          grazingKm2: grids.grazing.values[index],
          pastureKm2: grids.pasture.values[index],
          rangelandKm2: grids.rangeland.values[index],
          builtupKm2: grids.uopp.values[index],
          cellKm2: areaKm2,
        })
        if (use) classified[index] = classCodes[use]
      }
    }

    insertSnapshot.run(snapshot.internalYear, snapshot.yearToken, JSON.stringify(splitTotals))
    for (const [className, code] of Object.entries(classCodes)) {
      let cellCount = 0
      for (const value of classified) { if (value === code) cellCount += 1 }
      if (cellCount === 0) continue
      const geometry = polygonizeCellMask({
        ncols,
        nrows,
        isSet: (column, row) => classified[row * ncols + column] === code,
        originLon: -180,
        originLat: 90,
        cellsize,
      })
      const bounds = geometryBounds(geometry)
      rowId += 1
      polygonRows += 1
      insertLandUse.run(rowId, snapshot.internalYear, className, cellCount, bounds[0], bounds[1], bounds[2], bounds[3], JSON.stringify(geometry))
      insertLandUseBounds.run(rowId, bounds[0], bounds[2], bounds[1], bounds[3])
    }
  }
  return { landUseSnapshots: HYDE_SNAPSHOTS.length, landUsePolygonRows: polygonRows }
}
