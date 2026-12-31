import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

import { appendAll } from '../../array-safe.mjs'
import { listZipEntries, readZipEntry } from '../../archive.mjs'
import { parseAsciiGrid } from './ascii-grid.mjs'
import {
  EXPECTED_ECOREGION_COUNT,
  ecoregionPolygonsFromRecord,
  isResolvePlaceholderRegion,
  parseEcoregionAttributes,
  pointInMultiPolygon,
} from './environment.mjs'
import { geometryBounds } from './geometry.mjs'
import { iterateShapefilePolygons, iterateShapefilePolylines, parseDbfTable } from './shapefile.mjs'
import { assertCompleteFamilyCrosswalk, MAP_ART_PLACEMENT_VERSION } from './world-map-art-placement.mjs'
import { WORLD_MAP_ART_SNAPSHOT_YEARS } from './world-map-art-schema.mjs'

const HASH_PATTERN = /^[0-9a-f]{64}$/
const DEFAULT_ARCHIVE_LIMITS = Object.freeze({
  archiveBytes: 700_000_000,
  entryBytes: 700_000_000,
  entries: 10_000,
  expandedBytes: 3_000_000_000,
})
const HYDE_LANDUSE_CHANNELS = Object.freeze(['cropland', 'grazing', 'pasture', 'rangeland'])

export async function loadReviewedMapArtManifests({
  sourceManifestPath,
  artManifestPath,
  crosswalkPath,
  placementModelPath,
}) {
  const paths = { sourceManifestPath, artManifestPath, crosswalkPath, placementModelPath }
  for (const [name, path] of Object.entries(paths)) {
    if (typeof path !== 'string' || path.length === 0) throw new TypeError(`MAP_ART_${name.toUpperCase()}_MISSING`)
  }
  const [sources, art, crosswalk, placement] = await Promise.all([
    readJson(sourceManifestPath, 'MAP_ART_SOURCE_MANIFEST_INVALID'),
    readJson(artManifestPath, 'MAP_ART_ASSET_MANIFEST_INVALID'),
    readJson(crosswalkPath, 'MAP_ART_CROSSWALK_INVALID'),
    readJson(placementModelPath, 'MAP_ART_PLACEMENT_MODEL_INVALID'),
  ])
  validateReviewedManifestShape(sources, art, crosswalk, placement)
  const facts = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([name, path]) => {
    const info = await stat(path)
    return [name, { bytes: info.size, sha256: await sha256File(path) }]
  })))
  const hashes = Object.fromEntries(Object.entries(facts).map(([name, value]) => [name, value.sha256]))
  const bytes = Object.fromEntries(Object.entries(facts).map(([name, value]) => [name, value.bytes]))
  return { sources, art, crosswalk, placement, hashes, bytes, paths }
}

/**
 * Verifies every external byte before parsing it. Input paths are explicit;
 * directories, filename guessing, and a missing year are rejected.
 */
export async function verifyWorldMapArtInputPlan(manifests, inputPaths, { onProgress = () => {} } = {}) {
  if (!inputPaths || typeof inputPaths !== 'object' || Array.isArray(inputPaths)) throw new TypeError('MAP_ART_INPUT_PLAN_INVALID')
  for (const key of ['resolveEcoregions', 'land', 'lakes', 'etopo', 'bathymetry', 'rivers', 'artRoot']) {
    if (typeof inputPaths[key] !== 'string' || inputPaths[key].length === 0) throw new Error(`MAP_ART_INPUT_PATH_MISSING:${key}`)
  }
  const sources = sourceMap(manifests.sources)
  const resolveSource = requiredSource(sources, 'resolve-ecoregions')
  const landUseSource = requiredSource(sources, 'hyde-landuse')
  const populationSource = requiredSource(sources, 'hyde-population')
  const etopoSource = requiredSource(sources, 'etopo-2022')
  const landSource = requiredSource(sources, 'natural-earth-land')
  const lakesSource = requiredSource(sources, 'natural-earth-lakes')
  const bathymetrySource = requiredSource(sources, 'natural-earth-bathymetry')
  const riversSource = requiredSource(sources, 'natural-earth-rivers')
  const landUsePaths = normalizeYearPaths(inputPaths.hydeLanduse, 'hydeLanduse')
  const populationPaths = normalizeYearPaths(inputPaths.hydePopulation, 'hydePopulation')
  const landUsePins = snapshotPinMap(landUseSource, 'HYDE_LANDUSE')
  const populationPins = snapshotPinMap(populationSource, 'HYDE_POPULATION')

  const verified = {
    resolve: { source: resolveSource, pin: singleAsset(resolveSource), path: inputPaths.resolveEcoregions },
    land: { source: landSource, pin: singleAsset(landSource), path: inputPaths.land },
    lakes: { source: lakesSource, pin: singleAsset(lakesSource), path: inputPaths.lakes },
    etopo: { source: etopoSource, pin: singleAsset(etopoSource), path: inputPaths.etopo },
    bathymetry: { source: bathymetrySource, pin: singleAsset(bathymetrySource), path: inputPaths.bathymetry },
    rivers: { source: riversSource, pin: singleAsset(riversSource), path: inputPaths.rivers },
    landUse: new Map(),
    population: new Map(),
    artRoot: resolve(inputPaths.artRoot),
  }

  for (const item of [verified.resolve, verified.land, verified.lakes, verified.etopo, verified.bathymetry, verified.rivers]) {
    onProgress({ stage: 'verify', asset: item.pin.id })
    await verifyPinnedFile(item.path, item.pin)
  }
  await assertZipMembers(verified.resolve.path, verified.resolve.pin.requiredMembers, DEFAULT_ARCHIVE_LIMITS)
  await assertZipMembers(verified.land.path, verified.land.pin.requiredMembers, DEFAULT_ARCHIVE_LIMITS)
  await assertZipMembers(verified.lakes.path, verified.lakes.pin.requiredMembers, DEFAULT_ARCHIVE_LIMITS)
  await assertBathymetryMembers(verified.bathymetry.path, verified.bathymetry.pin.depthLayersMeters)
  await assertZipMembers(verified.rivers.path, verified.rivers.pin.requiredMembers, DEFAULT_ARCHIVE_LIMITS)

  for (const year of WORLD_MAP_ART_SNAPSHOT_YEARS) {
    const landUsePin = landUsePins.get(year)
    const populationPin = populationPins.get(year)
    const landUsePath = landUsePaths.get(year)
    const populationPath = populationPaths.get(year)
    if (!landUsePin || !populationPin || !landUsePath || !populationPath) throw new Error(`MAP_ART_SNAPSHOT_INPUT_MISSING:${year}`)
    onProgress({ stage: 'verify', asset: landUsePin.id })
    await verifyPinnedFile(landUsePath, landUsePin)
    const landUseMembers = (landUseSource.requiredMemberTemplates ?? []).map((template) => memberTemplate(template, landUsePin.yearToken))
    if (landUseMembers.length === 0) throw new Error('HYDE_LANDUSE_MEMBER_CONTRACT_MISSING')
    await assertZipMembers(landUsePath, landUseMembers, DEFAULT_ARCHIVE_LIMITS)
    onProgress({ stage: 'verify', asset: populationPin.id })
    await verifyPinnedFile(populationPath, populationPin)
    if (typeof populationPin.requiredMember !== 'string' || populationPin.requiredMember.length === 0) {
      throw new Error(`HYDE_POPULATION_MEMBER_CONTRACT_MISSING:${year}`)
    }
    await assertZipMembers(populationPath, [populationPin.requiredMember], DEFAULT_ARCHIVE_LIMITS)
    await verifyZipMemberPin(populationPath, populationPin, DEFAULT_ARCHIVE_LIMITS)
    verified.landUse.set(year, { source: landUseSource, pin: landUsePin, path: landUsePath })
    verified.population.set(year, { source: populationSource, pin: populationPin, path: populationPath })
  }
  await verifyArtAssets(manifests.art, verified.artRoot)
  return verified
}

export async function loadResolveEcoregions(path, { strictInventory = true } = {}) {
  let archive = await readFile(path)
  const entries = listZipEntries(archive, DEFAULT_ARCHIVE_LIMITS)
  const shpEntry = uniqueSuffixEntry(entries, 'Ecoregions2017.shp', 'ECOREGIONS_SHP')
  const dbfEntry = uniqueSuffixEntry(entries, 'Ecoregions2017.dbf', 'ECOREGIONS_DBF')
  const shp = readZipEntry(archive, shpEntry)
  const attributes = parseDbfTable(readZipEntry(archive, dbfEntry))
  archive = null
  const regions = []
  for (const record of iterateShapefilePolygons(shp)) {
    const row = attributes.rows[record.recordNumber - 1]
    if (isResolvePlaceholderRegion(row)) continue
    const parsed = parseEcoregionAttributes(row)
    const polygons = ecoregionPolygonsFromRecord(record, 0.06)
    if (polygons.length === 0) throw new Error(`ECOREGIONS_GEOMETRY_EMPTY:${parsed.ecoregionId}`)
    const geometry = { type: 'MultiPolygon', coordinates: polygons }
    regions.push({ ...parsed, geometry, bounds: geometryBounds(geometry) })
  }
  regions.sort((left, right) => compareCodeUnits(left.ecoregionId, right.ecoregionId))
  if (strictInventory && regions.length !== EXPECTED_ECOREGION_COUNT) {
    throw new Error(`ECOREGIONS_COUNT_DRIFT:${regions.length}`)
  }
  if (regions.length === 0) throw new Error('ECOREGIONS_EMPTY')
  return regions
}

export async function loadNaturalEarthBathymetry(path) {
  let archive = await readFile(path)
  const entries = listZipEntries(archive, DEFAULT_ARCHIVE_LIMITS)
  const bands = []
  const pattern = /(?:^|\/)ne_10m_bathymetry_([A-L])_(10000|9000|8000|7000|6000|5000|4000|3000|2000|1000|200|0)\.shp$/i
  for (const entry of entries) {
    const match = pattern.exec(normalizeMember(entry.name))
    if (!match) continue
    const depth = Number(match[2])
    const polygons = []
    for (const record of iterateShapefilePolygons(readZipEntry(archive, entry))) {
      appendAll(polygons, ecoregionPolygonsFromRecord(record, 0.04))
    }
    if (polygons.length === 0) throw new Error(`NATURAL_EARTH_BATHYMETRY_EMPTY:${depth}`)
    const geometry = { type: 'MultiPolygon', coordinates: polygons }
    bands.push({ depth, geometry, bounds: geometryBounds(geometry) })
  }
  archive = null
  bands.sort((left, right) => left.depth - right.depth)
  const expected = [0, 200, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]
  if (bands.length !== expected.length || bands.some((band, index) => band.depth !== expected[index])) {
    throw new Error('NATURAL_EARTH_BATHYMETRY_BANDS_INCOMPLETE')
  }
  return bands
}

export async function loadNaturalEarthLand(path, { expectedRecords = 1_420 } = {}) {
  if (!Number.isInteger(expectedRecords) || expectedRecords < 1) {
    throw new TypeError('NATURAL_EARTH_LAND_EXPECTED_COUNT_INVALID')
  }
  let archive = await readFile(path)
  const entries = listZipEntries(archive, DEFAULT_ARCHIVE_LIMITS)
  const shpEntry = uniqueSuffixEntry(entries, 'ne_50m_land.shp', 'NATURAL_EARTH_LAND_SHP')
  const dbfEntry = uniqueSuffixEntry(entries, 'ne_50m_land.dbf', 'NATURAL_EARTH_LAND_DBF')
  const attributes = parseDbfTable(readZipEntry(archive, dbfEntry))
  if (attributes.rows.length !== expectedRecords) {
    throw new Error(`NATURAL_EARTH_LAND_ATTRIBUTE_COUNT:${attributes.rows.length}`)
  }
  const records = []
  for (const record of iterateShapefilePolygons(readZipEntry(archive, shpEntry))) {
    const polygons = ecoregionPolygonsFromRecord(record, 0.01)
    if (polygons.length === 0) throw new Error(`NATURAL_EARTH_LAND_GEOMETRY_EMPTY:${record.recordNumber}`)
    const geometry = { type: 'MultiPolygon', coordinates: polygons }
    records.push({
      landId: `natural-earth-land:${record.recordNumber}`,
      recordNumber: record.recordNumber,
      geometry,
      bounds: geometryBounds(geometry),
    })
  }
  archive = null
  if (records.length !== expectedRecords) {
    throw new Error(`NATURAL_EARTH_LAND_GEOMETRY_COUNT:${records.length}`)
  }
  return records.sort((left, right) => left.recordNumber - right.recordNumber)
}

export async function loadNaturalEarthLakes(path, { expectedRecords = 412 } = {}) {
  if (!Number.isInteger(expectedRecords) || expectedRecords < 1) {
    throw new TypeError('NATURAL_EARTH_LAKES_EXPECTED_COUNT_INVALID')
  }
  let archive = await readFile(path)
  const entries = listZipEntries(archive, DEFAULT_ARCHIVE_LIMITS)
  const shpEntry = uniqueSuffixEntry(entries, 'ne_50m_lakes.shp', 'NATURAL_EARTH_LAKES_SHP')
  const dbfEntry = uniqueSuffixEntry(entries, 'ne_50m_lakes.dbf', 'NATURAL_EARTH_LAKES_DBF')
  const attributes = parseDbfTable(readZipEntry(archive, dbfEntry))
  if (attributes.rows.length !== expectedRecords) {
    throw new Error(`NATURAL_EARTH_LAKES_ATTRIBUTE_COUNT:${attributes.rows.length}`)
  }
  const records = []
  for (const record of iterateShapefilePolygons(readZipEntry(archive, shpEntry))) {
    if (!attributes.rows[record.recordNumber - 1]) {
      throw new Error(`NATURAL_EARTH_LAKES_ATTRIBUTES_MISSING:${record.recordNumber}`)
    }
    const polygons = ecoregionPolygonsFromRecord(record, 0)
    if (polygons.length === 0) throw new Error(`NATURAL_EARTH_LAKES_GEOMETRY_EMPTY:${record.recordNumber}`)
    const geometry = { type: 'MultiPolygon', coordinates: polygons }
    records.push({
      lakeId: `natural-earth-lake:${record.recordNumber}`,
      recordNumber: record.recordNumber,
      geometry,
      bounds: geometryBounds(geometry),
    })
  }
  archive = null
  if (records.length !== expectedRecords) {
    throw new Error(`NATURAL_EARTH_LAKES_GEOMETRY_COUNT:${records.length}`)
  }
  return records.sort((left, right) => left.recordNumber - right.recordNumber)
}

export async function loadNaturalEarthRivers(path, { expectedRecords = 478, expectedGeometryRecords = 477 } = {}) {
  let archive = await readFile(path)
  const entries = listZipEntries(archive, DEFAULT_ARCHIVE_LIMITS)
  const shpEntry = uniqueSuffixEntry(entries, 'ne_50m_rivers_lake_centerlines.shp', 'NATURAL_EARTH_RIVERS_SHP')
  const dbfEntry = uniqueSuffixEntry(entries, 'ne_50m_rivers_lake_centerlines.dbf', 'NATURAL_EARTH_RIVERS_DBF')
  const attributes = parseDbfTable(readZipEntry(archive, dbfEntry))
  if (!Number.isInteger(expectedRecords) || !Number.isInteger(expectedGeometryRecords)) {
    throw new TypeError('NATURAL_EARTH_RIVERS_EXPECTED_COUNTS_INVALID')
  }
  if (attributes.rows.length !== expectedRecords) {
    throw new Error(`NATURAL_EARTH_RIVERS_RECORD_COUNT:${attributes.rows.length}`)
  }
  const rivers = []
  for (const record of iterateShapefilePolylines(readZipEntry(archive, shpEntry))) {
    const row = attributes.rows[record.recordNumber - 1]
    if (!row) throw new Error(`NATURAL_EARTH_RIVERS_ATTRIBUTES_MISSING:${record.recordNumber}`)
    const scalerank = Number(row.scalerank)
    const naturalEarthId = Number(row.ne_id)
    if (!Number.isInteger(scalerank) || scalerank < 0 || scalerank > 12 || !Number.isSafeInteger(naturalEarthId)) {
      throw new Error(`NATURAL_EARTH_RIVERS_ATTRIBUTES_INVALID:${record.recordNumber}`)
    }
    rivers.push({
      id: `${naturalEarthId}:${record.recordNumber}`,
      naturalEarthId,
      recordNumber: record.recordNumber,
      name: String(row.name_en || row.name || '').trim(),
      featureClass: String(row.featurecla || '').trim(),
      scalerank,
      parts: record.parts,
    })
  }
  archive = null
  if (rivers.length !== expectedGeometryRecords) {
    throw new Error(`NATURAL_EARTH_RIVERS_GEOMETRY_COUNT:${rivers.length}`)
  }
  return rivers.sort((left, right) => left.recordNumber - right.recordNumber)
}

export function createPolygonLookup(items, { bucketDegrees = 5, boundaryBucketDegrees = null } = {}) {
  if (!Array.isArray(items) || items.length === 0 || !(bucketDegrees > 0)) throw new TypeError('MAP_ART_POLYGON_LOOKUP_INVALID')
  if (boundaryBucketDegrees !== null && !(boundaryBucketDegrees > 0)) throw new TypeError('MAP_ART_BOUNDARY_LOOKUP_INVALID')
  const buckets = new Map()
  for (const item of items) {
    const bounds = item.bounds ?? geometryBounds(item.geometry)
    const west = Math.max(-180, Math.min(180, bounds[0]))
    const east = Math.max(-180, Math.min(180, bounds[2]))
    const south = Math.max(-90, Math.min(90, bounds[1]))
    const north = Math.max(-90, Math.min(90, bounds[3]))
    for (let row = latitudeBucket(south, bucketDegrees); row <= latitudeBucket(north, bucketDegrees); row += 1) {
      for (let column = longitudeBucket(west, bucketDegrees); column <= longitudeBucket(east, bucketDegrees); column += 1) {
        const key = `${column}:${row}`
        const list = buckets.get(key) ?? []
        list.push(item)
        buckets.set(key, list)
      }
    }
  }
  for (const list of buckets.values()) list.sort(itemOrder)
  const boundaries = boundaryBucketDegrees === null
    ? null
    : createBoundaryBuckets(items, boundaryBucketDegrees)
  return Object.freeze({ items, bucketDegrees, buckets, boundaries })
}

export function locatePolygon(lookup, longitude, latitude) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null
  const wrapped = longitude === 180 ? -180 : ((longitude + 180) % 360 + 360) % 360 - 180
  const key = `${longitudeBucket(wrapped, lookup.bucketDegrees)}:${latitudeBucket(latitude, lookup.bucketDegrees)}`
  for (const item of lookup.buckets.get(key) ?? []) {
    const bounds = item.bounds
    if (wrapped < bounds[0] || wrapped > bounds[2] || latitude < bounds[1] || latitude > bounds[3]) continue
    if (pointInMultiPolygon(wrapped, latitude, item.geometry.coordinates)) return item
  }
  return null
}

/**
 * Finds the neighboring source polygon at the closest aligned boundary.
 * The result contains only source geometry facts; callers decide how to mix
 * the two biome families. A coast or a same-biome administrative seam is not
 * reported as an ecotone.
 */
export function nearestPolygonTransition(
  lookup,
  primary,
  longitude,
  latitude,
  { maximumDistanceKm = 20, alignmentToleranceKm = 5 } = {},
) {
  if (!lookup?.boundaries) throw new TypeError('MAP_ART_BOUNDARY_LOOKUP_REQUIRED')
  if (!primary || !(maximumDistanceKm > 0) || !(alignmentToleranceKm >= 0)) {
    throw new TypeError('MAP_ART_BOUNDARY_QUERY_INVALID')
  }
  const segments = boundarySegmentsNear(lookup.boundaries, longitude, latitude, maximumDistanceKm + alignmentToleranceKm)
  let primaryDistanceKm = Infinity
  const neighbors = new Map()
  for (const segment of segments) {
    const distanceKm = pointSegmentDistanceKm(longitude, latitude, segment)
    if (segment.item === primary) {
      primaryDistanceKm = Math.min(primaryDistanceKm, distanceKm)
      continue
    }
    if (segment.item.biomeNumber === primary.biomeNumber) continue
    const previous = neighbors.get(segment.item)
    if (previous === undefined || distanceKm < previous) neighbors.set(segment.item, distanceKm)
  }
  if (primaryDistanceKm > maximumDistanceKm) return null
  const aligned = [...neighbors.entries()]
    .filter(([, distanceKm]) => distanceKm <= maximumDistanceKm
      && Math.abs(distanceKm - primaryDistanceKm) <= alignmentToleranceKm)
    .sort((left, right) => left[1] - right[1] || itemOrder(left[0], right[0]))
  if (aligned.length === 0) return null
  const [neighbor, neighborDistanceKm] = aligned[0]
  return Object.freeze({
    neighbor,
    distanceKm: Math.min(maximumDistanceKm, (primaryDistanceKm + neighborDistanceKm) / 2),
  })
}

export function bathymetryDepthAt(lookups, longitude, latitude) {
  // Bands are nested. The deepest containing band is the honest generalized
  // floor class at this point; null means the source classifies no ocean here.
  let depth = null
  for (const { band, lookup } of lookups) {
    if (locatePolygon(lookup, longitude, latitude)) depth = Math.max(depth ?? 0, band.depth)
  }
  return depth
}

export function sampleShorePoints(coastBand, { minimumDistanceKm = 70 } = {}) {
  const points = []
  const seen = new Set()
  for (const polygon of coastBand.geometry.coordinates) {
    const ring = polygon[0] ?? []
    let previous = null
    let travelled = minimumDistanceKm
    for (let index = 0; index < ring.length; index += 1) {
      const pair = ring[index]
      if (previous) travelled += haversineKm(previous[0], previous[1], pair[0], pair[1])
      previous = pair
      if (travelled < minimumDistanceKm) continue
      travelled = 0
      const longitude = Math.round(pair[0] * 1_000_000) / 1_000_000
      const latitude = Math.round(pair[1] * 1_000_000) / 1_000_000
      const key = `${longitude}:${latitude}`
      if (!seen.has(key) && latitude > -85 && latitude < 85) {
        seen.add(key)
        const before = ring[Math.max(0, index - 1)] ?? pair
        const after = ring[Math.min(ring.length - 1, index + 1)] ?? pair
        points.push({ longitude, latitude, rotation: shorelineBearing(before, after) })
      }
    }
  }
  return points.sort((left, right) => left.longitude - right.longitude || left.latitude - right.latitude)
}

function createBoundaryBuckets(items, bucketDegrees) {
  const buckets = new Map()
  let segmentId = 0
  for (const item of items) {
    for (const polygon of item.geometry.coordinates) {
      for (const ring of polygon) {
        for (let index = 1; index < ring.length; index += 1) {
          const first = ring[index - 1]
          const second = ring[index]
          if (![...first, ...second].every(Number.isFinite)) continue
          const firstLongitude = normalizeLongitude(first[0])
          const secondLongitude = firstLongitude + shortestLongitudeDelta(firstLongitude, normalizeLongitude(second[0]))
          const segment = Object.freeze({
            id: segmentId,
            item,
            firstLongitude,
            firstLatitude: first[1],
            secondLongitude,
            secondLatitude: second[1],
          })
          segmentId += 1
          indexBoundarySegment(buckets, segment, bucketDegrees)
        }
      }
    }
  }
  for (const list of buckets.values()) list.sort((left, right) => left.id - right.id)
  return Object.freeze({ bucketDegrees, buckets })
}

function indexBoundarySegment(buckets, segment, bucketDegrees) {
  const shifts = [0]
  const west = Math.min(segment.firstLongitude, segment.secondLongitude)
  const east = Math.max(segment.firstLongitude, segment.secondLongitude)
  if (east > 180) shifts.push(-360)
  if (west < -180) shifts.push(360)
  for (const shift of shifts) {
    const shiftedWest = Math.max(-180, west + shift)
    const shiftedEast = Math.min(180, east + shift)
    if (shiftedWest > shiftedEast) continue
    const south = Math.max(-90, Math.min(segment.firstLatitude, segment.secondLatitude))
    const north = Math.min(90, Math.max(segment.firstLatitude, segment.secondLatitude))
    for (let row = latitudeBucket(south, bucketDegrees); row <= latitudeBucket(north, bucketDegrees); row += 1) {
      for (let column = longitudeBucket(shiftedWest, bucketDegrees); column <= longitudeBucket(shiftedEast, bucketDegrees); column += 1) {
        const key = `${column}:${row}`
        const list = buckets.get(key) ?? []
        list.push(segment)
        buckets.set(key, list)
      }
    }
  }
}

function boundarySegmentsNear(boundaries, longitude, latitude, radiusKm) {
  const wrapped = normalizeLongitude(longitude)
  const latitudeRadius = radiusKm / 110.574
  const longitudeRadius = radiusKm / (111.32 * Math.max(0.06, Math.cos(latitude * Math.PI / 180)))
  const rowStart = latitudeBucket(Math.max(-90, latitude - latitudeRadius), boundaries.bucketDegrees)
  const rowEnd = latitudeBucket(Math.min(90, latitude + latitudeRadius), boundaries.bucketDegrees)
  const columnCount = Math.ceil(360 / boundaries.bucketDegrees)
  const centerColumn = longitudeBucket(wrapped, boundaries.bucketDegrees)
  const columnRadius = Math.ceil(longitudeRadius / boundaries.bucketDegrees) + 1
  const seen = new Set()
  const result = []
  for (let row = rowStart; row <= rowEnd; row += 1) {
    for (let offset = -columnRadius; offset <= columnRadius; offset += 1) {
      const column = ((centerColumn + offset) % columnCount + columnCount) % columnCount
      for (const segment of boundaries.buckets.get(`${column}:${row}`) ?? []) {
        if (seen.has(segment.id)) continue
        seen.add(segment.id)
        result.push(segment)
      }
    }
  }
  return result
}

function pointSegmentDistanceKm(longitude, latitude, segment) {
  const cosine = Math.max(0.02, Math.cos(latitude * Math.PI / 180))
  const firstLongitude = longitude + shortestLongitudeDelta(longitude, segment.firstLongitude)
  const segmentLongitude = segment.secondLongitude - segment.firstLongitude
  const secondLongitude = firstLongitude + segmentLongitude
  const ax = (firstLongitude - longitude) * 111.32 * cosine
  const ay = (segment.firstLatitude - latitude) * 110.574
  const bx = (secondLongitude - longitude) * 111.32 * cosine
  const by = (segment.secondLatitude - latitude) * 110.574
  const dx = bx - ax
  const dy = by - ay
  const denominator = dx * dx + dy * dy
  const amount = denominator === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denominator))
  return Math.hypot(ax + amount * dx, ay + amount * dy)
}

function shorelineBearing(first, second) {
  const latitude = (first[1] + second[1]) / 2
  const east = shortestLongitudeDelta(first[0], second[0]) * Math.cos(latitude * Math.PI / 180)
  const north = second[1] - first[1]
  if (east === 0 && north === 0) return 0
  const degrees = Math.atan2(east, north) * 180 / Math.PI
  return Math.round(((degrees + 180) % 360 + 360) % 360 - 180)
}

export async function loadHydeSnapshotGrids(landUseInput, populationInput, { expectedShape = [4320, 2160] } = {}) {
  const landUseArchive = await readFile(landUseInput.path)
  const populationArchive = await readFile(populationInput.path)
  const landUseEntries = listZipEntries(landUseArchive, DEFAULT_ARCHIVE_LIMITS)
  const populationEntries = listZipEntries(populationArchive, DEFAULT_ARCHIVE_LIMITS)
  const yearToken = landUseInput.pin.yearToken
  if (populationInput.pin.internalYear !== landUseInput.pin.internalYear) throw new Error('HYDE_SNAPSHOT_PAIR_MISMATCH')
  const grids = {}
  for (const channel of HYDE_LANDUSE_CHANNELS) {
    const entry = uniqueGridEntry(landUseEntries, `${channel}${yearToken.toLowerCase()}.asc`, `HYDE_MEMBER_MISSING:${channel}:${yearToken}`)
    grids[channel] = parseAsciiGrid(readZipEntry(landUseArchive, entry))
  }
  const populationEntry = uniqueGridEntry(
    populationEntries,
    normalizeMember(populationInput.pin.requiredMember).split('/').pop(),
    `HYDE_MEMBER_MISSING:uopp:${yearToken}`,
  )
  grids.builtup = parseAsciiGrid(readZipEntry(populationArchive, populationEntry))
  const template = grids.cropland
  for (const [channel, grid] of Object.entries(grids)) {
    if (grid.ncols !== expectedShape[0] || grid.nrows !== expectedShape[1]) throw new Error(`HYDE_GRID_SHAPE_UNEXPECTED:${channel}`)
    if (grid.ncols !== template.ncols || grid.nrows !== template.nrows
      || grid.xllcorner !== template.xllcorner || grid.yllcorner !== template.yllcorner || grid.cellsize !== template.cellsize) {
      throw new Error(`HYDE_GRID_ALIGNMENT_DRIFT:${channel}`)
    }
  }
  return Object.freeze({ year: landUseInput.pin.internalYear, yearToken, ...grids })
}

export function sampleHydeGrid(grid, longitude, latitude) {
  const wrapped = longitude === 180 ? -180 : ((Number(longitude) + 180) % 360 + 360) % 360 - 180
  const column = Math.floor((wrapped - grid.xllcorner) / grid.cellsize)
  const southRow = Math.floor((Number(latitude) - grid.yllcorner) / grid.cellsize)
  const row = grid.nrows - 1 - southRow
  if (column < 0 || column >= grid.ncols || row < 0 || row >= grid.nrows) return 0
  const value = grid.values[row * grid.ncols + column]
  return !Number.isFinite(value) || value === grid.nodata ? 0 : Math.max(0, value)
}

export async function assertZipMembers(path, requiredMembers, limits = DEFAULT_ARCHIVE_LIMITS) {
  if (!Array.isArray(requiredMembers) || requiredMembers.length === 0) throw new Error('ZIP_MEMBER_CONTRACT_EMPTY')
  const archive = await readFile(path)
  const entries = listZipEntries(archive, limits)
  const normalized = entries.map((entry) => normalizeMember(entry.name))
  for (const required of requiredMembers) {
    const expected = normalizeMember(required)
    const matches = normalized.filter((name) => name === expected || name.endsWith(`/${expected}`))
    if (matches.length !== 1) throw new Error(`ZIP_REQUIRED_MEMBER_${matches.length === 0 ? 'MISSING' : 'DUPLICATED'}:${required}`)
  }
  return entries
}

export async function verifyZipMemberPin(path, pin, limits = DEFAULT_ARCHIVE_LIMITS) {
  if (typeof pin?.requiredMember !== 'string' || !Number.isSafeInteger(pin.memberBytes) || pin.memberBytes <= 0
    || !HASH_PATTERN.test(pin.memberSha256 ?? '')) {
    throw new Error(`ZIP_MEMBER_PIN_INVALID:${pin?.id ?? ''}`)
  }
  const archive = await readFile(path)
  const entries = listZipEntries(archive, limits)
  const entry = uniqueSuffixEntry(entries, pin.requiredMember, `ZIP_MEMBER_PIN:${pin.id}`)
  const bytes = readZipEntry(archive, entry)
  if (bytes.length !== pin.memberBytes) throw new Error(`ZIP_MEMBER_BYTES:${pin.id}:expected=${pin.memberBytes}:actual=${bytes.length}`)
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== pin.memberSha256) throw new Error(`ZIP_MEMBER_SHA256:${pin.id}:expected=${pin.memberSha256}:actual=${digest}`)
  return { bytes: bytes.length, sha256: digest }
}

export async function verifyPinnedFile(path, pin) {
  validateAssetPin(pin)
  return verifyFileIntegrity(path, pin)
}

export async function verifyReviewedArtFile(path, asset) {
  validateReviewedArtAssetPin(asset)
  return verifyFileIntegrity(path, asset)
}

async function verifyFileIntegrity(path, pin) {
  const info = await stat(path)
  if (!info.isFile()) throw new Error(`MAP_ART_INPUT_NOT_FILE:${pin.id}`)
  if (info.size !== pin.bytes) throw new Error(`MAP_ART_INPUT_BYTES:${pin.id}:expected=${pin.bytes}:actual=${info.size}`)
  const digest = await sha256File(path)
  if (digest !== pin.sha256) throw new Error(`MAP_ART_INPUT_SHA256:${pin.id}:expected=${pin.sha256}:actual=${digest}`)
  return { bytes: info.size, sha256: digest }
}

export async function sha256File(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

function validateReviewedManifestShape(sources, art, crosswalk, placement) {
  if (sources?.schemaVersion !== 1 || !Array.isArray(sources.sources)) throw new Error('MAP_ART_SOURCE_MANIFEST_VERSION')
  if (![1, 2].includes(art?.version) || !Array.isArray(art.assets) || art.assets.length === 0) throw new Error('MAP_ART_ASSET_MANIFEST_VERSION')
  if (art.version === 2 && art.assets.some((asset) => (
    typeof asset.baseSprite !== 'string' || asset.baseSprite.length === 0
    || (asset.kind === 'vegetation' && (typeof asset.family !== 'string' || asset.family.length === 0))
    || (asset.kind !== 'vegetation' && asset.family !== null && asset.family !== undefined)
  ))) throw new Error('MAP_ART_ASSET_MANIFEST_SEMANTICS')
  if (![1, 2, 3].includes(crosswalk?.version) || !crosswalk.families || typeof crosswalk.families !== 'object') throw new Error('MAP_ART_CROSSWALK_VERSION')
  if (crosswalk.version >= 2) {
    for (const [family, entry] of Object.entries(crosswalk.families)) {
      if (!Array.isArray(entry.parts) || entry.parts.length < 8 || entry.parts.length > 14
        || entry.parts.some((part) => !Array.isArray(part) || part.length !== 3 || part.some((value) => typeof value !== 'string' || value.length === 0))) {
        throw new Error(`MAP_ART_CROSSWALK_PARTS_INVALID:${family}`)
      }
    }
  }
  assertCompleteFamilyCrosswalk(crosswalk.families)
  assertSharedArtPartsExist(art, crosswalk)
  if (placement?.version !== MAP_ART_PLACEMENT_VERSION
    || placement?.sampling?.seed !== `memex-study-world-map-art-v${MAP_ART_PLACEMENT_VERSION}`
    || placement?.landUse?.missingBuiltupBehavior !== 'reject-build'
    || typeof placement?.sourceResolution?.rivers !== 'string'
    || typeof placement?.riparian?.disclosure !== 'string') {
    throw new Error('MAP_ART_PLACEMENT_MODEL_VERSION')
  }
}

function sourceMap(manifest) {
  const result = new Map()
  for (const source of manifest.sources) {
    if (!source?.id || result.has(source.id)) throw new Error(`MAP_ART_SOURCE_DUPLICATE:${source?.id ?? ''}`)
    result.set(source.id, source)
  }
  return result
}

function requiredSource(sources, id) {
  const source = sources.get(id)
  if (!source) throw new Error(`MAP_ART_REVIEWED_SOURCE_MISSING:${id}`)
  for (const key of ['label', 'version', 'publisherPage', 'licenseId', 'licenseUrl', 'attribution', 'retrievedAt']) {
    if (typeof source[key] !== 'string' || source[key].length === 0) throw new Error(`MAP_ART_REVIEWED_SOURCE_FIELD:${id}:${key}`)
  }
  return source
}

function singleAsset(source) {
  if (!source.asset || source.assets) throw new Error(`MAP_ART_SINGLE_ASSET_CONTRACT:${source.id}`)
  validateAssetPin(source.asset)
  return source.asset
}

function snapshotPinMap(source, code) {
  if (!Array.isArray(source.assets) || source.assets.length !== WORLD_MAP_ART_SNAPSHOT_YEARS.length) throw new Error(`${code}_ASSET_COUNT`)
  const result = new Map()
  for (const pin of source.assets) {
    validateAssetPin(pin)
    if (!Number.isInteger(pin.internalYear) || typeof pin.yearToken !== 'string' || result.has(pin.internalYear)) throw new Error(`${code}_SNAPSHOT_PIN_INVALID`)
    result.set(pin.internalYear, pin)
  }
  const observed = [...result.keys()].sort((a, b) => a - b)
  if (observed.some((year, index) => year !== [...WORLD_MAP_ART_SNAPSHOT_YEARS].sort((a, b) => a - b)[index])) throw new Error(`${code}_SNAPSHOT_YEARS`)
  return result
}

function validateAssetPin(pin) {
  if (!pin || typeof pin.id !== 'string' || typeof pin.name !== 'string' || !/^https:\/\//.test(pin.url ?? '')
    || !Number.isSafeInteger(pin.bytes) || pin.bytes <= 0 || !HASH_PATTERN.test(pin.sha256 ?? '')) {
    throw new Error(`MAP_ART_ASSET_PIN_INVALID:${pin?.id ?? ''}`)
  }
}

function validateReviewedArtAssetPin(asset) {
  if (!asset
    || typeof asset.id !== 'string'
    || asset.id.length === 0
    || typeof asset.path !== 'string'
    || asset.path.length === 0
    || !Number.isSafeInteger(asset.bytes)
    || asset.bytes <= 0
    || !HASH_PATTERN.test(asset.sha256 ?? '')) {
    throw new Error(`MAP_ART_REVIEWED_ASSET_PIN_INVALID:${asset?.id ?? ''}`)
  }
}

function normalizeYearPaths(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`MAP_ART_INPUT_PATHS_INVALID:${label}`)
  const result = new Map()
  for (const [yearText, path] of Object.entries(value)) {
    if (!/^-?\d+$/.test(yearText) || typeof path !== 'string' || path.length === 0) throw new Error(`MAP_ART_INPUT_PATH_INVALID:${label}:${yearText}`)
    result.set(Number(yearText), path)
  }
  return result
}

async function verifyArtAssets(manifest, artRoot) {
  if (!isAbsolute(artRoot)) throw new Error('MAP_ART_ROOT_NOT_ABSOLUTE')
  for (const asset of [...manifest.assets].sort((a, b) => compareCodeUnits(a.id, b.id))) {
    const path = resolve(artRoot, asset.path)
    const escape = relative(artRoot, path)
    if (escape.startsWith('..') || isAbsolute(escape)) throw new Error(`MAP_ART_ASSET_PATH_ESCAPE:${asset.id}`)
    await verifyReviewedArtFile(path, asset)
  }
}

function assertSharedArtPartsExist(art, crosswalk) {
  const registers = new Set(art.registers ?? [])
  for (const [family, entry] of Object.entries(crosswalk.families)) {
    for (const [spriteId, sourceFamily] of entry.sharedParts ?? []) {
      const sourceOwnsPart = crosswalk.families[sourceFamily]?.parts?.some(([ownedSpriteId]) => ownedSpriteId === spriteId)
      const assets = art.assets.filter((asset) => asset.baseSprite === spriteId)
      if (!sourceOwnsPart
        || assets.length !== registers.size
        || assets.some((asset) => asset.kind !== 'vegetation'
          || asset.family !== sourceFamily
          || !registers.has(asset.register))) {
        throw new Error(`MAP_ART_SHARED_PART_INVALID:${family}:${spriteId}`)
      }
    }
  }
}

async function assertBathymetryMembers(path, depths) {
  if (!Array.isArray(depths) || depths.length !== 12) throw new Error('NATURAL_EARTH_DEPTH_CONTRACT_MISSING')
  const letters = 'ABCDEFGHIJKL'
  const members = depths.map((depth, index) => `ne_10m_bathymetry_${letters[index]}_${depth}.shp`)
  await assertZipMembers(path, members, DEFAULT_ARCHIVE_LIMITS)
}

function memberTemplate(template, yearToken) {
  if (typeof template !== 'string' || !template.includes('{yearToken}')) throw new Error(`HYDE_MEMBER_TEMPLATE_INVALID:${template}`)
  return template.replace('{yearToken}', yearToken.toLowerCase())
}

function uniqueSuffixEntry(entries, suffix, code) {
  const normalizedSuffix = normalizeMember(suffix)
  const matches = entries.filter((entry) => {
    const name = normalizeMember(entry.name)
    return name === normalizedSuffix || name.endsWith(`/${normalizedSuffix}`)
  })
  if (matches.length !== 1) throw new Error(`${code}_${matches.length === 0 ? 'MISSING' : 'DUPLICATED'}`)
  return matches[0]
}

function uniqueGridEntry(entries, filename, errorCode) {
  const expected = normalizeMember(filename).split('/').pop()
  const matches = entries.filter((entry) => normalizeMember(entry.name).split('/').pop() === expected)
  if (matches.length !== 1) throw new Error(`${errorCode}:${matches.length === 0 ? 'missing' : 'duplicated'}`)
  return matches[0]
}

function normalizeMember(name) {
  return String(name).replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()
}

function longitudeBucket(longitude, degrees) {
  return Math.max(0, Math.min(Math.ceil(360 / degrees) - 1, Math.floor((longitude + 180) / degrees)))
}

function latitudeBucket(latitude, degrees) {
  return Math.max(0, Math.min(Math.ceil(180 / degrees) - 1, Math.floor((latitude + 90) / degrees)))
}

function normalizeLongitude(longitude) {
  return longitude === 180 ? -180 : ((Number(longitude) + 180) % 360 + 360) % 360 - 180
}

function shortestLongitudeDelta(from, to) {
  return ((Number(to) - Number(from) + 540) % 360) - 180
}

function itemOrder(left, right) {
  const leftId = String(left.ecoregionId ?? left.depth ?? '')
  const rightId = String(right.ecoregionId ?? right.depth ?? '')
  return compareCodeUnits(leftId, rightId)
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function haversineKm(longitudeA, latitudeA, longitudeB, latitudeB) {
  const radians = Math.PI / 180
  const deltaLatitude = (latitudeB - latitudeA) * radians
  const deltaLongitude = (longitudeB - longitudeA) * radians
  const first = latitudeA * radians
  const second = latitudeB * radians
  const a = Math.sin(deltaLatitude / 2) ** 2 + Math.cos(first) * Math.cos(second) * Math.sin(deltaLongitude / 2) ** 2
  return 12_742.0176 * Math.asin(Math.min(1, Math.sqrt(a)))
}

async function readJson(path, code) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    throw new Error(code, { cause: error })
  }
}
