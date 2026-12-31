import { deflateSync } from 'node:zlib'

import {
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_DECOR_ZONES,
  WORLD_MAP_ART_TILE_MAX_BYTES,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from './world-map-art-schema.mjs'

export const MAP_ART_TILE_EXTENT = 4096

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const GLYPH_PROPERTY_KEYS = Object.freeze(['sprite', 'rotation', 'scale', 'revealRank', 'kind'])
const DECOR_CANDIDATE_PROPERTY_KEYS = Object.freeze(['zone', 'rank'])

/**
 * Encodes the passive point layers without building a viewport index.
 * Features must already belong to the requested canonical tile. Stable ids,
 * canonical property ordering, and canonical layer ordering make the bytes
 * reproducible across machines and input iteration order.
 */
export function encodeMapArtVectorTile(layers, tile) {
  assertTile(tile)
  const byName = new Map((layers ?? []).map((layer) => [layer.name, layer.features ?? []]))
  const encodedLayers = WORLD_MAP_ART_VECTOR_LAYERS.map((name) => encodeLayer(
    name,
    [...(byName.get(name) ?? [])].sort(featureOrder),
    tile,
  ))
  const bytes = Buffer.concat(encodedLayers.map((layer) => fieldBytes(3, layer)))
  if (bytes.length === 0 || bytes.length > WORLD_MAP_ART_TILE_MAX_BYTES) {
    throw new Error(`MAP_ART_VECTOR_TILE_BYTES:${bytes.length}`)
  }
  return bytes
}

/** Encodes an 8-bit RGBA PNG with filter type zero and deterministic Deflate. */
export function encodeRgbaPng(width, height, pixels) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096) {
    throw new TypeError('MAP_ART_PNG_DIMENSIONS_INVALID')
  }
  const rgba = Buffer.from(pixels)
  if (rgba.length !== width * height * 4) throw new Error('MAP_ART_PNG_PIXEL_COUNT_INVALID')
  const scanlines = Buffer.allocUnsafe(height * (1 + width * 4))
  for (let row = 0; row < height; row += 1) {
    const target = row * (1 + width * 4)
    scanlines[target] = 0
    rgba.copy(scanlines, target + 1, row * width * 4, (row + 1) * width * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const png = Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  if (png.length > WORLD_MAP_ART_TILE_MAX_BYTES) throw new Error(`MAP_ART_RASTER_TILE_BYTES:${png.length}`)
  return png
}

export function tilePixelLongitudeLatitude(tile, pixelX, pixelY, size) {
  assertTile(tile)
  if (!Number.isFinite(pixelX) || !Number.isFinite(pixelY) || !(size > 0)) {
    throw new TypeError('MAP_ART_TILE_PIXEL_INVALID')
  }
  const dimension = 2 ** tile.z
  const worldX = (tile.x + pixelX / size) / dimension
  const worldY = (tile.y + pixelY / size) / dimension
  const longitude = worldX * 360 - 180
  const mercator = Math.PI * (1 - 2 * worldY)
  const latitude = Math.atan(Math.sinh(mercator)) * 180 / Math.PI
  return { longitude, latitude }
}

function encodeLayer(name, features, tile) {
  const propertyKeys = name === WORLD_MAP_ART_DECOR_CANDIDATE_LAYER
    ? DECOR_CANDIDATE_PROPERTY_KEYS
    : GLYPH_PROPERTY_KEYS
  const keys = [...propertyKeys]
  const values = []
  const valueIndexes = new Map()
  const messages = features.map((feature) => {
    assertFeature(feature, name)
    const tags = []
    for (let keyIndex = 0; keyIndex < propertyKeys.length; keyIndex += 1) {
      const key = propertyKeys[keyIndex]
      const value = feature[key] ?? feature.properties?.[key]
      if (key === 'kind' && value === undefined) continue
      const signature = typedValueSignature(value)
      let valueIndex = valueIndexes.get(signature)
      if (valueIndex === undefined) {
        valueIndex = values.length
        valueIndexes.set(signature, valueIndex)
        values.push(encodeValue(value))
      }
      tags.push(keyIndex, valueIndex)
    }
    const point = pointInTile(feature.longitude, feature.latitude, tile)
    const geometry = Buffer.concat([
      varint(9),
      varint(zigZag(point.x)),
      varint(zigZag(point.y)),
    ])
    return Buffer.concat([
      fieldVarint(1, feature.numericId),
      fieldBytes(2, Buffer.concat(tags.map(varint))),
      fieldVarint(3, 1),
      fieldBytes(4, geometry),
    ])
  })
  return Buffer.concat([
    fieldString(1, name),
    ...messages.map((message) => fieldBytes(2, message)),
    ...keys.map((key) => fieldString(3, key)),
    ...values.map((value) => fieldBytes(4, value)),
    fieldVarint(5, MAP_ART_TILE_EXTENT),
    fieldVarint(15, 2),
  ])
}

function assertFeature(feature, layerName) {
  if (!Number.isSafeInteger(feature?.numericId) || feature.numericId < 0) throw new Error('MAP_ART_FEATURE_ID_INVALID')
  if (!Number.isFinite(feature.longitude) || !Number.isFinite(feature.latitude)) throw new Error('MAP_ART_FEATURE_POINT_INVALID')
  const properties = feature.properties ?? feature
  if (layerName === WORLD_MAP_ART_DECOR_CANDIDATE_LAYER) {
    if (!WORLD_MAP_ART_DECOR_ZONES.includes(properties.zone)
      || !Number.isSafeInteger(properties.rank) || properties.rank < 0 || properties.rank > 65_535) {
      throw new Error('MAP_ART_DECOR_CANDIDATE_PROPERTIES_INVALID')
    }
    return
  }
  if (typeof properties.sprite !== 'string' || properties.sprite.length === 0
    || !Number.isFinite(properties.rotation)
    || !Number.isFinite(properties.scale) || properties.scale <= 0
    || !Number.isSafeInteger(properties.revealRank) || properties.revealRank < 0
    || (properties.kind !== undefined && (typeof properties.kind !== 'string' || properties.kind.length === 0))) {
    throw new Error('MAP_ART_FEATURE_PROPERTIES_INVALID')
  }
}

function pointInTile(longitude, latitude, tile) {
  const dimension = 2 ** tile.z
  const wrappedLongitude = ((Number(longitude) + 180) % 360 + 360) % 360 - 180
  const clampedLatitude = Math.min(85.05112878, Math.max(-85.05112878, Number(latitude)))
  const worldX = ((wrappedLongitude + 180) / 360) * dimension
  const radians = clampedLatitude * Math.PI / 180
  const worldY = ((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * dimension
  return {
    x: Math.max(0, Math.min(MAP_ART_TILE_EXTENT - 1, Math.round((worldX - tile.x) * MAP_ART_TILE_EXTENT))),
    y: Math.max(0, Math.min(MAP_ART_TILE_EXTENT - 1, Math.round((worldY - tile.y) * MAP_ART_TILE_EXTENT))),
  }
}

function encodeValue(value) {
  if (typeof value === 'string') return fieldString(1, value)
  if (Number.isSafeInteger(value) && value >= 0) return fieldVarint(5, value)
  if (Number.isFinite(value)) {
    const bytes = Buffer.allocUnsafe(8)
    bytes.writeDoubleLE(value, 0)
    return Buffer.concat([varint((3 << 3) | 1), bytes])
  }
  throw new TypeError('MAP_ART_MVT_VALUE_INVALID')
}

function typedValueSignature(value) {
  if (typeof value === 'string') return `s:${value}`
  if (Number.isSafeInteger(value) && value >= 0) return `u:${value}`
  if (Number.isFinite(value)) return `d:${Object.is(value, -0) ? 0 : value}`
  throw new TypeError('MAP_ART_MVT_VALUE_INVALID')
}

function featureOrder(left, right) {
  return left.numericId - right.numericId
}

function fieldString(number, value) {
  return fieldBytes(number, Buffer.from(value, 'utf8'))
}

function fieldBytes(number, bytes) {
  return Buffer.concat([varint((number << 3) | 2), varint(bytes.length), bytes])
}

function fieldVarint(number, value) {
  return Buffer.concat([varint(number << 3), varint(value)])
}

function varint(input) {
  let value = BigInt(input)
  if (value < 0n) throw new RangeError('MAP_ART_VARINT_NEGATIVE')
  const bytes = []
  do {
    let byte = Number(value & 0x7fn)
    value >>= 7n
    if (value > 0n) byte |= 0x80
    bytes.push(byte)
  } while (value > 0n)
  return Buffer.from(bytes)
}

function zigZag(value) {
  const integer = BigInt(value)
  return integer >= 0n ? integer * 2n : -integer * 2n - 1n
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii')
  const result = Buffer.allocUnsafe(12 + data.length)
  result.writeUInt32BE(data.length, 0)
  name.copy(result, 4)
  data.copy(result, 8)
  result.writeUInt32BE(crc32(Buffer.concat([name, data])), data.length + 8)
  return result
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function assertTile(tile) {
  if (!Number.isInteger(tile?.z) || tile.z < 0 || tile.z > 24) throw new TypeError('MAP_ART_TILE_Z_INVALID')
  const dimension = 2 ** tile.z
  if (!Number.isInteger(tile.x) || !Number.isInteger(tile.y) || tile.x < 0 || tile.y < 0 || tile.x >= dimension || tile.y >= dimension) {
    throw new TypeError('MAP_ART_TILE_COORDINATE_INVALID')
  }
}
