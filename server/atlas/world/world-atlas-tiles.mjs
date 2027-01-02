import { fromGeojsonVt } from '@maplibre/vt-pbf'
import geojsonVt from 'geojson-vt'

import { isValidInternalYear, MINIMUM_INTERNAL_YEAR, maximumInternalYear } from './calendar.mjs'
import { drawableMapLettering } from './map-lettering.mjs'
import { NAVIGABLE_PRECISIONS, clampOffsetMs, isNavigablePrecision } from './temporal-precision.mjs'

export const WORLD_ATLAS_TILE_LAYERS = Object.freeze([
  'landuse',
  'territories',
  'activity',
  'settlements',
  'landmarks',
  'biomes',
  'periodlanduse',
])

const TILE_LAYER_SET = new Set(WORLD_ATLAS_TILE_LAYERS)
// The tile layers of places whose names the map writes beside them.
const NAMED_TILE_LAYERS = new Set(['settlements', 'landmarks'])
export const WORLD_ATLAS_TILE_MAX_ZOOM = 14
export const WORLD_ATLAS_TILE_MAX_BYTES = 1_048_576
export const WORLD_ATLAS_TILE_EXTENT = 4096
export const WORLD_ATLAS_BIOME_TILE_TOLERANCE = 0.1
const MERCATOR_MAX_LATITUDE = 85.05112878
const WORLD_ATLAS_TILE_BUFFER = WORLD_ATLAS_TILE_EXTENT / 8

export function parseWorldAtlasTileRequest(layer, zRaw, xRaw, yRaw, searchParams) {
  if (!TILE_LAYER_SET.has(layer)) {
    throw requestProblem(400, 'invalid-shape', `Unknown layer: ${layer}.`)
  }
  const z = parseTileInteger(zRaw, 'z')
  const x = parseTileInteger(xRaw, 'x')
  const y = parseTileInteger(yRaw, 'y')
  if (z < 0 || z > WORLD_ATLAS_TILE_MAX_ZOOM) {
    throw requestProblem(400, 'invalid-shape', `z must be between 0 and ${WORLD_ATLAS_TILE_MAX_ZOOM}.`)
  }
  const tilesPerAxis = 2 ** z
  if (x < 0 || x >= tilesPerAxis || y < 0 || y >= tilesPerAxis) {
    throw requestProblem(400, 'invalid-shape', `x and y must be between 0 and ${tilesPerAxis - 1} at zoom ${z}.`)
  }
  const year = layer === 'biomes' ? parseOptionalYear(searchParams) : parseRequiredYear(searchParams)
  const { grain, offsetMs } = parseTimeSelection(searchParams, year ?? 0)
  return { layer, z, x, y, year, grain, offsetMs }
}

export function tileViewport(z, x, y, { bufferTiles = 0.125 } = {}) {
  const n = 2 ** z
  const west = ((x - bufferTiles) / n) * 360 - 180
  const east = ((x + 1 + bufferTiles) / n) * 360 - 180
  const north = mercatorLatitude((y - bufferTiles) / n)
  const south = mercatorLatitude((y + 1 + bufferTiles) / n)
  const longitude = wrappedLongitudeViewport(west, east)
  return {
    west: longitude.west,
    south: clamp(south, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE),
    east: longitude.east,
    north: clamp(north, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE),
    crossesAntimeridian: longitude.crossesAntimeridian,
  }
}

export function encodeWorldAtlasTile(layers, tile) {
  const slicedLayers = {}
  for (const layer of layers) {
    const features = (layer.features ?? []).flatMap((feature) => {
      const prepared = tileFeature(feature, NAMED_TILE_LAYERS.has(layer.name))
      return prepared ? [prepared] : []
    })
    const index = new geojsonVt({ type: 'FeatureCollection', features }, {
      buffer: WORLD_ATLAS_TILE_BUFFER,
      extent: WORLD_ATLAS_TILE_EXTENT,
      indexMaxZoom: 0,
      lineMetrics: false,
      maxZoom: WORLD_ATLAS_TILE_MAX_ZOOM,
      // A sub-pixel tolerance removes serialization noise from the 846-region
      // world biome tile without changing its semantic features. Other layers
      // keep every prepared vertex. Selection uses canonical detail geometry.
      tolerance: layer.name === 'biomes' ? WORLD_ATLAS_BIOME_TILE_TOLERANCE : 0,
    })
    slicedLayers[layer.name] = index.getTile(tile.z, tile.x, tile.y) ?? { features: [] }
  }
  const bytes = fromGeojsonVt(slicedLayers, { extent: WORLD_ATLAS_TILE_EXTENT, version: 2 })
  if (bytes.byteLength > WORLD_ATLAS_TILE_MAX_BYTES) {
    const error = new Error('This map tile is larger than the allowed size.')
    error.tileFailure = { code: 'tile-too-large' }
    throw error
  }
  return bytes
}

function tileFeature(feature, labelled = false) {
  const geometry = unwrapGeometry(feature?.geometry)
  if (!geometry) return null
  const prepared = {
    type: 'Feature',
    geometry,
    properties: tileProperties(feature.properties),
  }
  // A name the map writes, with letters its lettering lacks ("Chișinău", "Chief Roi Mata’s
  // Domain"), also travels in the form the map can draw, which its labels prefer; the name
  // itself is unchanged.
  const { name } = prepared.properties
  if (labelled && typeof name === 'string') {
    const mapName = drawableMapLettering(name)
    if (mapName && mapName !== name) prepared.properties.mapName = mapName
  }
  const numericId = Number.isSafeInteger(feature.numericId) && feature.numericId >= 0
    ? feature.numericId
    : feature.id
  if (Number.isSafeInteger(numericId) && numericId >= 0) prepared.id = numericId
  return prepared
}

function unwrapGeometry(geometry) {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null
  if (geometry.type === 'Point') {
    const coordinates = copyPair(geometry.coordinates)
    return coordinates ? { type: 'Point', coordinates } : null
  }
  if (geometry.type === 'MultiPoint') {
    const coordinates = geometry.coordinates.map(copyPair).filter(Boolean)
    return coordinates.length > 0 ? { type: 'MultiPoint', coordinates } : null
  }
  if (geometry.type === 'LineString') {
    const coordinates = unwrapPath(geometry.coordinates)
    return coordinates.length >= 2 ? { type: 'LineString', coordinates } : null
  }
  if (geometry.type === 'MultiLineString') {
    const coordinates = geometry.coordinates.map(unwrapPath).filter((path) => path.length >= 2)
    return coordinates.length > 0 ? { type: 'MultiLineString', coordinates } : null
  }
  if (geometry.type === 'Polygon') {
    const coordinates = unwrapPolygon(geometry.coordinates)
    return coordinates.length > 0 ? { type: 'Polygon', coordinates } : null
  }
  if (geometry.type === 'MultiPolygon') {
    const coordinates = geometry.coordinates.map(unwrapPolygon).filter((polygon) => polygon.length > 0)
    return coordinates.length > 0 ? { type: 'MultiPolygon', coordinates } : null
  }
  return null
}

function unwrapPolygon(rings) {
  if (!Array.isArray(rings) || rings.length === 0) return []
  const exterior = unwrapPath(rings[0])
  if (exterior.length < 4) return []
  const exteriorCenter = longitudeCenter(exterior)
  return [
    exterior,
    ...rings.slice(1)
      .map((ring) => alignPathToLongitude(unwrapPath(ring), exteriorCenter))
      .filter((ring) => ring.length >= 4),
  ]
}

function unwrapPath(path) {
  if (!Array.isArray(path)) return []
  const unwrapped = []
  let previousLongitude = null
  for (const pair of path) {
    const next = copyPair(pair)
    if (!next) continue
    let [longitude, latitude] = next
    if (previousLongitude !== null) {
      while (longitude - previousLongitude > 180) longitude -= 360
      while (longitude - previousLongitude < -180) longitude += 360
    }
    unwrapped.push([longitude, latitude])
    previousLongitude = longitude
  }
  return unwrapped
}

function alignPathToLongitude(path, longitude) {
  if (!Number.isFinite(longitude) || path.length === 0) return path
  const center = longitudeCenter(path)
  if (!Number.isFinite(center)) return path
  const offset = 360 * Math.round((longitude - center) / 360)
  return offset === 0 ? path : path.map(([x, y]) => [x + offset, y])
}

function longitudeCenter(path) {
  let west = Infinity
  let east = -Infinity
  for (const [longitude] of path) {
    west = Math.min(west, longitude)
    east = Math.max(east, longitude)
  }
  return Number.isFinite(west) && Number.isFinite(east) ? (west + east) / 2 : NaN
}

function copyPair(pair) {
  if (!Array.isArray(pair) || pair.length < 2) return null
  const longitude = Number(pair[0])
  const latitude = Number(pair[1])
  return Number.isFinite(longitude) && Number.isFinite(latitude) ? [longitude, latitude] : null
}

function wrappedLongitudeViewport(west, east) {
  if (east - west >= 360) return { west: -180, east: 180, crossesAntimeridian: false }
  const wrappedWest = wrapLongitude(west)
  const wrappedEast = wrapLongitude(east)
  return {
    west: wrappedWest,
    east: wrappedEast,
    crossesAntimeridian: wrappedWest > wrappedEast,
  }
}

function wrapLongitude(value) {
  let wrapped = value
  while (wrapped < -180) wrapped += 360
  while (wrapped > 180) wrapped -= 360
  return wrapped
}

export function listingFeature(feature) {
  const point = listingPoint(feature)
  if (!point) return null
  return { ...feature, geometry: { type: 'Point', coordinates: point } }
}

export function listingPoint(feature) {
  const properties = feature?.properties ?? {}
  if (Number.isFinite(properties.labelLongitude) && Number.isFinite(properties.labelLatitude)) {
    return [properties.labelLongitude, properties.labelLatitude]
  }
  const geometry = feature?.geometry
  if (!geometry) return null
  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates)) return geometry.coordinates
  return firstCoordinate(geometry.coordinates)
}

export function firstCoordinate(value) {
  if (!Array.isArray(value) || value.length === 0) return null
  if (typeof value[0] === 'number' && typeof value[1] === 'number') return [value[0], value[1]]
  for (const entry of value) {
    const found = firstCoordinate(entry)
    if (found) return found
  }
  return null
}

export function labelPointForGeometry(geometry, properties = {}) {
  if (Number.isFinite(properties.labelLongitude) && Number.isFinite(properties.labelLatitude)) {
    return [properties.labelLongitude, properties.labelLatitude]
  }
  if (!geometry) return firstCoordinate(properties)
  if (geometry.type === 'Point') return geometry.coordinates
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') {
    return interiorLabelPoint(geometry) ?? firstCoordinate(geometry.coordinates)
  }
  return firstCoordinate(geometry.coordinates)
}

// Where an area's name sits: inside its largest part, roughly where that part is widest
// both ways, rather than on an outline corner that may lie over the sea or another realm.
// A few rows across the part are measured; on each, the widest stretches inside it are
// measured again top to bottom, and the point whose narrower span is largest wins.
const LABEL_ROWS = 9
const LABEL_STRETCHES_PER_ROW = 3

function interiorLabelPoint(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let rings = null
  let largest = 0
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !Array.isArray(polygon[0]) || polygon[0].length < 4) continue
    const scale = Math.cos((ringMiddleLatitude(polygon[0]) * Math.PI) / 180)
    const area = polygon.reduce((sum, ring, index) => sum + (index === 0 ? 1 : -1) * Math.abs(ringArea(ring)), 0) * scale
    if (area > largest) {
      largest = area
      rings = polygon
    }
  }
  if (!rings) return null
  let south = Infinity
  let north = -Infinity
  for (const [, latitude] of rings[0]) {
    if (latitude < south) south = latitude
    if (latitude > north) north = latitude
  }
  if (!(north > south)) return null
  let best = null
  for (let row = 0; row < LABEL_ROWS; row += 1) {
    const latitude = south + ((row + 0.5) / LABEL_ROWS) * (north - south)
    const scale = Math.cos((latitude * Math.PI) / 180)
    const stretches = insideStretches(rings, latitude, 1, 0)
      .sort((first, second) => (second[1] - second[0]) - (first[1] - first[0]))
      .slice(0, LABEL_STRETCHES_PER_ROW)
    for (const [west, east] of stretches) {
      const longitude = (west + east) / 2
      const column = insideStretches(rings, longitude, 0, 1).find(([low, high]) => low <= latitude && latitude <= high)
      if (!column) continue
      const point = [longitude, (column[0] + column[1]) / 2]
      const across = insideStretches(rings, point[1], 1, 0).find(([low, high]) => low <= longitude && longitude <= high)
      const width = across ? Math.min(longitude - across[0], across[1] - longitude) * scale : 0
      const height = Math.min(point[1] - column[0], column[1] - point[1])
      const score = Math.min(width, height)
      if (!best || score > best.score) best = { point, score }
    }
  }
  return best?.point ?? null
}

// The stretches of the line where one coordinate (axis 1: latitude, axis 0: longitude) equals
// value that lie inside the rings (even-odd, so holes stay outside), as sorted [low, high]
// pairs of the other coordinate (along).
function insideStretches(rings, value, axis, along) {
  const crossings = []
  for (const ring of rings) {
    for (let index = 0; index < ring.length - 1; index += 1) {
      const start = ring[index]
      const end = ring[index + 1]
      if ((start[axis] > value) === (end[axis] > value)) continue
      const t = (value - start[axis]) / (end[axis] - start[axis])
      crossings.push(start[along] + t * (end[along] - start[along]))
    }
  }
  crossings.sort((first, second) => first - second)
  const stretches = []
  for (let index = 0; index + 1 < crossings.length; index += 2) stretches.push([crossings[index], crossings[index + 1]])
  return stretches
}

function ringArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}

function ringMiddleLatitude(ring) {
  let south = Infinity
  let north = -Infinity
  for (const [, latitude] of ring) {
    if (latitude < south) south = latitude
    if (latitude > north) north = latitude
  }
  return (south + north) / 2
}

function tileProperties(properties) {
  const next = {}
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (value === null || value === undefined) continue
    if (typeof value === 'string' || typeof value === 'boolean') next[key] = value
    else if (typeof value === 'number' && Number.isFinite(value)) next[key] = value
  }
  return next
}

function parseTileInteger(raw, name) {
  const text = String(raw ?? '')
  if (!/^\d+$/.test(text)) throw requestProblem(400, 'invalid-shape', `${name} must be a non-negative integer.`)
  const value = Number(text)
  if (!Number.isSafeInteger(value)) throw requestProblem(400, 'invalid-shape', `${name} must be a non-negative integer.`)
  return value
}

function parseRequiredYear(searchParams) {
  const raw = searchParams.get('year')
  if (raw === null || !/^-?\d+$/.test(raw)) throw requestProblem(400, 'invalid-shape', 'year must be an integer.')
  const year = Number(raw)
  if (!isValidInternalYear(year)) {
    throw requestProblem(400, 'invalid-shape', `year must be between ${MINIMUM_INTERNAL_YEAR} and ${maximumInternalYear()}.`)
  }
  return year
}

function parseOptionalYear(searchParams) {
  const raw = searchParams.get('year')
  if (raw === null || raw === '') return null
  return parseRequiredYear(searchParams)
}

export function parseTimeSelection(searchParams, year) {
  const grainRaw = searchParams.get('grain')
  const grain = grainRaw == null || grainRaw === '' ? 'year' : grainRaw
  if (!isNavigablePrecision(grain)) {
    throw requestProblem(400, 'invalid-shape', `grain must be one of ${NAVIGABLE_PRECISIONS.join(', ')}.`)
  }
  const offsetRaw = searchParams.get('offset')
  if (offsetRaw == null || offsetRaw === '') return { grain, offsetMs: 0 }
  if (!/^\d{1,15}$/.test(offsetRaw)) throw requestProblem(400, 'invalid-shape', 'offset must be a non-negative integer.')
  const offset = Number(offsetRaw)
  if (!Number.isSafeInteger(offset)) throw requestProblem(400, 'invalid-shape', 'offset must be a non-negative integer.')
  return { grain, offsetMs: clampOffsetMs(year, offset) }
}

function mercatorLatitude(yNorm) {
  const y = Math.PI * (1 - 2 * yNorm)
  return Math.atan(Math.sinh(y)) * (180 / Math.PI)
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function requestProblem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}
