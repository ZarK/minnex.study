import { readFile } from 'node:fs/promises'

import { listZipEntries, readZipEntry } from '../../archive.mjs'
import { geometryBounds } from './geometry.mjs'
import { iterateShapefilePolygons, parseDbfTable } from './shapefile.mjs'

// Natural Earth present-day countries: the worldwide geographic reference layer
// and the interactive country layer after the final historical polity year.
// Prefers Natural Earth 1:10m (ne_10m_admin_0_countries.zip, 258 countries) when
// installed, and falls back cleanly to 1:110m GeoJSON (177 countries) on
// predecessor installs.

export const NATURAL_EARTH_ADAPTER_VERSION = 2
export const EXPECTED_COUNTRIES = 177
export const EXPECTED_COUNTRIES_10M = 258

export async function loadCurrentCountries(assetPath) {
  const bytes = await readFile(assetPath)
  const isZip = bytes.length >= 4
    && bytes[0] === 0x50
    && bytes[1] === 0x4b
    && bytes[2] === 0x03
    && bytes[3] === 0x04
  if (isZip || String(assetPath).toLowerCase().endsWith('.zip')) {
    return loadCurrentCountriesShapefileZip(bytes)
  }
  return loadCurrentCountriesGeoJson(bytes.toString('utf8'))
}

function loadCurrentCountriesGeoJson(text) {
  const collection = JSON.parse(text)
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
    throw new Error('NATURAL_EARTH_GEOJSON_INVALID')
  }
  if (collection.features.length !== EXPECTED_COUNTRIES) {
    throw new Error(`NATURAL_EARTH_FEATURE_COUNT_DRIFT:expected=${EXPECTED_COUNTRIES}:actual=${collection.features.length}`)
  }
  return collection.features.map((feature) => countryRecord(feature.properties ?? {}, feature.geometry))
}

function loadCurrentCountriesShapefileZip(zipBytes) {
  const entries = listZipEntries(zipBytes)
  const shpEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.shp'))
  const dbfEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.dbf'))
  if (!shpEntry || !dbfEntry) throw new Error('NATURAL_EARTH_SHAPEFILE_INCOMPLETE')

  const shpBytes = readZipEntry(zipBytes, shpEntry)
  const dbfBytes = readZipEntry(zipBytes, dbfEntry)
  const dbf = parseDbfTable(dbfBytes)
  const records = []
  let index = 0
  for (const shape of iterateShapefilePolygons(shpBytes)) {
    const rowIndex = shape.recordNumber - 1
    const properties = dbf.rows[rowIndex] ?? dbf.rows[index]
    index += 1
    if (!properties) continue
    const geometry = assembleShapefilePolygonGeometry(shape.rings)
    if (!geometry) continue
    records.push(countryRecord(properties, geometry))
  }
  if (records.length !== EXPECTED_COUNTRIES_10M) {
    throw new Error(`NATURAL_EARTH_FEATURE_COUNT_DRIFT:expected=${EXPECTED_COUNTRIES_10M}:actual=${records.length}`)
  }
  return records
}

function countryRecord(properties, geometry) {
  const naturalEarthId = optionalString(properties.NE_ID) ?? ''
  if (!naturalEarthId) throw new Error('NATURAL_EARTH_ID_MISSING')
  const name = optionalString(properties.ADMIN)
    ?? optionalString(properties.NAME)
    ?? optionalString(properties.NAME_EN)
    ?? 'Present-day country'
  const pop = Number(properties.POP_EST)
  const mapColor = Number(properties.MAPCOLOR13)
  const labelLon = Number(properties.LABEL_X)
  const labelLat = Number(properties.LABEL_Y)
  return {
    naturalEarthId,
    name,
    continent: optionalString(properties.CONTINENT),
    isoA3: optionalString(properties.ADM0_A3) ?? optionalString(properties.ISO_A3),
    wikidataId: optionalString(properties.WIKIDATAID),
    populationEstimate: Number.isFinite(pop) ? pop : 0,
    mapColor: Number.isFinite(mapColor) ? mapColor : null,
    labelLongitude: Number.isFinite(labelLon) ? clamp(labelLon, -180, 180) : null,
    labelLatitude: Number.isFinite(labelLat) ? clamp(labelLat, -90, 90) : null,
    bounds: geometryBounds(geometry),
    geometry,
  }
}

// Converts an ESRI Shapefile Polygon record's flat ring list (multiple clockwise exterior
// rings and counter-clockwise holes) into a valid RFC 7946 GeoJSON Polygon or MultiPolygon.
export function assembleShapefilePolygonGeometry(sourceRings) {
  const rings = []
  for (const raw of sourceRings ?? []) {
    const cleaned = normalizeRing(raw)
    if (!cleaned) continue
    const area = Math.abs(signedArea(cleaned))
    if (area <= 0) continue
    rings.push({ ring: cleaned, bounds: ringBounds(cleaned), area, parent: null, depth: 0 })
  }
  if (rings.length === 0) return null
  if (rings.length === 1) {
    return { type: 'Polygon', coordinates: [orientRing(rings[0].ring, true)] }
  }

  rings.sort((left, right) => right.area - left.area)
  for (let index = 1; index < rings.length; index += 1) {
    const ring = rings[index]
    const probe = ring.ring[0]
    let smallestParent = null
    for (let candidateIndex = 0; candidateIndex < index; candidateIndex += 1) {
      const candidate = rings[candidateIndex]
      if (!boundsContainBounds(candidate.bounds, ring.bounds)) continue
      if (pointInRing(probe, candidate.ring)) {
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
      .map((hole) => orientRing(hole.ring, false))
    polygons.push([orientRing(exterior.ring, true), ...holes])
  }
  if (polygons.length === 0) return null
  return polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons }
}

function normalizeRing(raw) {
  if (!Array.isArray(raw) || raw.length < 4) return null
  const points = []
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length < 2) continue
    const lon = roundCoord(clamp(Number(pair[0]), -180, 180))
    const lat = roundCoord(clamp(Number(pair[1]), -90, 90))
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    const previous = points.at(-1)
    if (!previous || previous[0] !== lon || previous[1] !== lat) points.push([lon, lat])
  }
  if (points.length < 3) return null
  const first = points[0]
  const last = points.at(-1)
  if (first[0] !== last[0] || first[1] !== last[1]) points.push([first[0], first[1]])
  return points.length >= 4 ? points : null
}

function roundCoord(value) {
  return Math.round(value * 1e5) / 1e5
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function signedArea(ring) {
  let area = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    area += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return area / 2
}

function orientRing(ring, counterClockwise) {
  return (signedArea(ring) > 0) === counterClockwise ? ring : [...ring].reverse()
}

function ringBounds(ring) {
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

function boundsContainBounds(outer, inner) {
  return outer[0] <= inner[0] && outer[2] >= inner[2] && outer[1] <= inner[1] && outer[3] >= inner[3]
}

function pointInRing([px, py], ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[previous]
    if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) inside = !inside
  }
  return inside
}

function optionalString(value) {
  if (value === null || value === undefined) return null
  const result = String(value).replace(/\0+/g, '').trim()
  return result === '' || result === '-99' ? null : result
}
