import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'

const TIFF_LITTLE_ENDIAN = 'II'
const TIFF_BIG_ENDIAN = 'MM'
const TIFF_MAGIC = 42

const TAG = Object.freeze({
  imageWidth: 256,
  imageLength: 257,
  bitsPerSample: 258,
  compression: 259,
  samplesPerPixel: 277,
  planarConfiguration: 284,
  predictor: 317,
  tileWidth: 322,
  tileLength: 323,
  tileOffsets: 324,
  tileByteCounts: 325,
  sampleFormat: 339,
  modelPixelScale: 33550,
  modelTiepoint: 33922,
  geoKeyDirectory: 34735,
  gdalNoData: 42113,
})

const TYPE_BYTES = Object.freeze({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8 })
const COMPRESSION_ADOBE_DEFLATE = 8
const PREDICTOR_FLOATING_POINT = 3
const SAMPLE_FORMAT_IEEE_FLOAT = 3
const PLANAR_CHUNKY = 1
const WGS84_EPSG = 4326
const PIXEL_IS_AREA = 1
const EARTH_RADIUS_METERS = 6_371_008.8

export const ETOPO_2022_SURFACE_CONTRACT = Object.freeze({
  width: 43_200,
  height: 21_600,
  bitsPerSample: 32,
  samplesPerPixel: 1,
  compression: COMPRESSION_ADOBE_DEFLATE,
  predictor: PREDICTOR_FLOATING_POINT,
  sampleFormat: SAMPLE_FORMAT_IEEE_FLOAT,
  tileWidth: 256,
  tileHeight: 256,
  pixelScale: 1 / 120,
  originLongitude: -180,
  originLatitude: 90,
  noData: -99_999,
  horizontalEpsg: WGS84_EPSG,
})

/**
 * Opens the pinned ETOPO 2022 30 arc-second surface GeoTIFF without loading its
 * 1.5 GB body into memory. Only requested 256 px Deflate tiles are read, and a
 * small LRU keeps neighboring terrain samples inexpensive during pack builds.
 */
export async function openEtopoGeoTiff(path, options = {}) {
  const handle = await open(path, 'r')
  try {
    const stat = await handle.stat()
    if (options.expectedBytes !== undefined && stat.size !== options.expectedBytes) {
      throw new Error(`ETOPO byte count changed: expected ${options.expectedBytes}, received ${stat.size}.`)
    }
    if (options.expectedSha256) {
      const digest = await sha256FileHandle(handle, stat.size)
      if (digest !== String(options.expectedSha256).toLowerCase()) {
        throw new Error(`ETOPO SHA-256 changed: expected ${options.expectedSha256}, received ${digest}.`)
      }
    }
    const metadata = await readGeoTiffMetadata(handle, stat.size)
    validateEtopoMetadata(metadata, options.contract ?? ETOPO_2022_SURFACE_CONTRACT)
    return new EtopoGeoTiff(handle, path, stat.size, metadata, options.cacheTiles ?? 48)
  } catch (error) {
    await handle.close().catch(() => undefined)
    throw error
  }
}

export class EtopoGeoTiff {
  constructor(handle, path, byteCount, metadata, cacheTiles) {
    this.handle = handle
    this.path = path
    this.byteCount = byteCount
    this.metadata = Object.freeze({ ...metadata, tileOffsets: undefined, tileByteCounts: undefined })
    this.tileOffsets = metadata.tileOffsets
    this.tileByteCounts = metadata.tileByteCounts
    this.tilesAcross = Math.ceil(metadata.width / metadata.tileWidth)
    this.tilesDown = Math.ceil(metadata.height / metadata.tileHeight)
    this.cacheLimit = Math.max(1, Math.min(256, Number(cacheTiles) || 48))
    this.cache = new Map()
    this.closed = false
  }

  async elevation(longitude, latitude) {
    const pixel = geographicPixel(this.metadata, longitude, latitude)
    return this.pixel(pixel.x, pixel.y)
  }

  async pixel(x, y) {
    this.assertOpen()
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= this.metadata.width || y >= this.metadata.height) {
      throw new RangeError(`ETOPO pixel (${x}, ${y}) is outside ${this.metadata.width}x${this.metadata.height}.`)
    }
    const tileX = Math.floor(x / this.metadata.tileWidth)
    const tileY = Math.floor(y / this.metadata.tileHeight)
    const tile = await this.readTile(tileX, tileY)
    const localX = x % this.metadata.tileWidth
    const localY = y % this.metadata.tileHeight
    const value = tile[localY * this.metadata.tileWidth + localX]
    return isNoData(value, this.metadata.noData) ? null : value
  }

  async terrain(longitude, latitude) {
    const pixel = geographicPixel(this.metadata, longitude, latitude)
    const westX = Math.max(0, pixel.x - 1)
    const eastX = Math.min(this.metadata.width - 1, pixel.x + 1)
    const northY = Math.max(0, pixel.y - 1)
    const southY = Math.min(this.metadata.height - 1, pixel.y + 1)
    const [center, west, east, north, south] = await Promise.all([
      this.pixel(pixel.x, pixel.y),
      this.pixel(westX, pixel.y),
      this.pixel(eastX, pixel.y),
      this.pixel(pixel.x, northY),
      this.pixel(pixel.x, southY),
    ])
    if ([center, west, east, north, south].some((value) => value === null)) {
      return { elevation: center, slope: null, aspect: null }
    }
    const latitudeRadians = latitude * Math.PI / 180
    const metersPerLongitudePixel = Math.max(
      0.01,
      EARTH_RADIUS_METERS * Math.cos(latitudeRadians) * this.metadata.pixelScaleX * Math.PI / 180,
    )
    const metersPerLatitudePixel = EARTH_RADIUS_METERS * this.metadata.pixelScaleY * Math.PI / 180
    const dzdx = (east - west) / (Math.max(1, eastX - westX) * metersPerLongitudePixel)
    // Image y increases southward, hence north - south for a north-positive axis.
    const dzdy = (north - south) / (Math.max(1, southY - northY) * metersPerLatitudePixel)
    const slope = Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI
    const aspect = (Math.atan2(dzdx, dzdy) * 180 / Math.PI + 360) % 360
    return { elevation: center, slope, aspect }
  }

  async readTile(tileX, tileY) {
    this.assertOpen()
    if (!Number.isInteger(tileX) || !Number.isInteger(tileY) || tileX < 0 || tileY < 0 || tileX >= this.tilesAcross || tileY >= this.tilesDown) {
      throw new RangeError(`ETOPO tile (${tileX}, ${tileY}) is outside ${this.tilesAcross}x${this.tilesDown}.`)
    }
    const index = tileY * this.tilesAcross + tileX
    const cached = this.cache.get(index)
    if (cached) {
      this.cache.delete(index)
      this.cache.set(index, cached)
      return cached
    }
    const offset = this.tileOffsets[index]
    const byteCount = this.tileByteCounts[index]
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(byteCount) || offset < 0 || byteCount <= 0 || offset + byteCount > this.byteCount) {
      throw new Error(`ETOPO tile ${index} has an invalid byte range.`)
    }
    const compressed = await readExactly(this.handle, byteCount, offset, `ETOPO tile ${index}`)
    let predicted
    try {
      predicted = inflateSync(compressed)
    } catch (error) {
      throw new Error(`ETOPO tile ${index} has invalid Deflate data.`, { cause: error })
    }
    const expectedBytes = this.metadata.tileWidth * this.metadata.tileHeight * 4
    if (predicted.length !== expectedBytes) {
      throw new Error(`ETOPO tile ${index} expands to ${predicted.length} bytes; expected ${expectedBytes}.`)
    }
    const values = decodeFloatingPointPredictor(predicted, this.metadata.tileWidth, this.metadata.tileHeight)
    this.cache.set(index, values)
    while (this.cache.size > this.cacheLimit) this.cache.delete(this.cache.keys().next().value)
    return values
  }

  async close() {
    if (this.closed) return
    this.closed = true
    this.cache.clear()
    await this.handle.close()
  }

  assertOpen() {
    if (this.closed) throw new Error('The ETOPO GeoTIFF is closed.')
  }
}

export function decodeFloatingPointPredictor(predicted, width, height) {
  if (!Buffer.isBuffer(predicted)) throw new TypeError('Predicted TIFF bytes must be a Buffer.')
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new TypeError('TIFF tile dimensions must be positive integers.')
  }
  const bytesPerSample = 4
  const rowBytes = width * bytesPerSample
  if (predicted.length !== rowBytes * height) throw new Error('Floating-point predictor byte count does not match the tile dimensions.')
  const values = new Float32Array(width * height)
  const row = Buffer.allocUnsafe(rowBytes)
  const sample = Buffer.allocUnsafe(bytesPerSample)
  for (let y = 0; y < height; y += 1) {
    predicted.copy(row, 0, y * rowBytes, (y + 1) * rowBytes)
    // Predictor 3 differences the complete byte-shuffled scanline. It does not
    // restart at a byte-plane boundary when SamplesPerPixel is one.
    for (let offset = 1; offset < rowBytes; offset += 1) row[offset] = (row[offset] + row[offset - 1]) & 0xff
    // The floating-point predictor stores byte planes most-significant first,
    // irrespective of the classic-TIFF directory byte order.
    for (let x = 0; x < width; x += 1) {
      sample[0] = row[x]
      sample[1] = row[width + x]
      sample[2] = row[2 * width + x]
      sample[3] = row[3 * width + x]
      values[y * width + x] = sample.readFloatBE(0)
    }
  }
  return values
}

async function readGeoTiffMetadata(handle, fileBytes) {
  const header = await readExactly(handle, 8, 0, 'TIFF header')
  const byteOrder = header.toString('ascii', 0, 2)
  if (byteOrder !== TIFF_LITTLE_ENDIAN && byteOrder !== TIFF_BIG_ENDIAN) throw new Error('ETOPO is not a classic TIFF file.')
  const littleEndian = byteOrder === TIFF_LITTLE_ENDIAN
  const uint16 = (buffer, offset) => littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset)
  const uint32 = (buffer, offset) => littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset)
  if (uint16(header, 2) !== TIFF_MAGIC) throw new Error('ETOPO uses an unsupported TIFF format.')
  const ifdOffset = uint32(header, 4)
  if (ifdOffset < 8 || ifdOffset + 2 > fileBytes) throw new Error('ETOPO TIFF directory offset is invalid.')
  const countBuffer = await readExactly(handle, 2, ifdOffset, 'TIFF directory count')
  const entryCount = uint16(countBuffer, 0)
  if (entryCount === 0 || entryCount > 512) throw new Error(`ETOPO TIFF directory has ${entryCount} entries.`)
  const directory = await readExactly(handle, entryCount * 12 + 4, ifdOffset + 2, 'TIFF directory')
  const entries = new Map()
  for (let index = 0; index < entryCount; index += 1) {
    const offset = index * 12
    const tag = uint16(directory, offset)
    const type = uint16(directory, offset + 2)
    const count = uint32(directory, offset + 4)
    const typeBytes = TYPE_BYTES[type]
    if (!typeBytes || count === 0 || count > 10_000_000) continue
    const totalBytes = count * typeBytes
    const valueOffset = uint32(directory, offset + 8)
    entries.set(tag, { tag, type, count, totalBytes, valueOffset, inline: directory.subarray(offset + 8, offset + 12) })
  }
  const values = async (tag) => {
    const entry = entries.get(tag)
    if (!entry) throw new Error(`ETOPO TIFF tag ${tag} is missing.`)
    const bytes = entry.totalBytes <= 4
      ? entry.inline.subarray(0, entry.totalBytes)
      : await readExactly(handle, entry.totalBytes, entry.valueOffset, `TIFF tag ${tag}`)
    return decodeTiffValues(bytes, entry.type, entry.count, littleEndian)
  }
  const scalar = async (tag) => (await values(tag))[0]
  const [
    width, height, bitsPerSample, compression, samplesPerPixel, planarConfiguration,
    predictor, tileWidth, tileHeight, tileOffsets, tileByteCounts, sampleFormat,
    modelPixelScale, modelTiepoint, geoKeyDirectory, noDataValues,
  ] = await Promise.all([
    scalar(TAG.imageWidth), scalar(TAG.imageLength), scalar(TAG.bitsPerSample), scalar(TAG.compression),
    scalar(TAG.samplesPerPixel), scalar(TAG.planarConfiguration), scalar(TAG.predictor), scalar(TAG.tileWidth),
    scalar(TAG.tileLength), values(TAG.tileOffsets), values(TAG.tileByteCounts), scalar(TAG.sampleFormat),
    values(TAG.modelPixelScale), values(TAG.modelTiepoint), values(TAG.geoKeyDirectory), values(TAG.gdalNoData),
  ])
  if (modelPixelScale.length < 2 || modelTiepoint.length < 6) throw new Error('ETOPO GeoTIFF georeferencing is incomplete.')
  const geoKeys = parseGeoKeys(geoKeyDirectory)
  return {
    byteOrder,
    width,
    height,
    bitsPerSample,
    compression,
    samplesPerPixel,
    planarConfiguration,
    predictor,
    tileWidth,
    tileHeight,
    tileOffsets,
    tileByteCounts,
    sampleFormat,
    pixelScaleX: modelPixelScale[0],
    pixelScaleY: modelPixelScale[1],
    tiepointPixelX: modelTiepoint[0],
    tiepointPixelY: modelTiepoint[1],
    originLongitude: modelTiepoint[3],
    originLatitude: modelTiepoint[4],
    noData: Number(String(noDataValues).replace(/\0/g, '').trim()),
    rasterType: geoKeys.get(1025),
    horizontalEpsg: geoKeys.get(2048),
    verticalEpsg: geoKeys.get(4096) ?? null,
  }
}

function decodeTiffValues(bytes, type, count, littleEndian) {
  const uint16 = (offset) => littleEndian ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset)
  const uint32 = (offset) => littleEndian ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset)
  const float32 = (offset) => littleEndian ? bytes.readFloatLE(offset) : bytes.readFloatBE(offset)
  const float64 = (offset) => littleEndian ? bytes.readDoubleLE(offset) : bytes.readDoubleBE(offset)
  if (type === 2) return bytes.toString('ascii', 0, count)
  const result = []
  for (let index = 0; index < count; index += 1) {
    if (type === 1) result.push(bytes[index])
    else if (type === 3) result.push(uint16(index * 2))
    else if (type === 4) result.push(uint32(index * 4))
    else if (type === 5) result.push(uint32(index * 8) / uint32(index * 8 + 4))
    else if (type === 11) result.push(float32(index * 4))
    else if (type === 12) result.push(float64(index * 8))
  }
  return result
}

function parseGeoKeys(values) {
  if (!Array.isArray(values) || values.length < 4 || values.length !== 4 + values[3] * 4) {
    throw new Error('ETOPO GeoKey directory is invalid.')
  }
  const keys = new Map()
  for (let offset = 4; offset < values.length; offset += 4) {
    const [key, location, count, value] = values.slice(offset, offset + 4)
    if (location === 0 && count === 1) keys.set(key, value)
  }
  return keys
}

function validateEtopoMetadata(metadata, contract) {
  const checks = [
    ['width', metadata.width, contract.width],
    ['height', metadata.height, contract.height],
    ['bits per sample', metadata.bitsPerSample, contract.bitsPerSample],
    ['samples per pixel', metadata.samplesPerPixel, contract.samplesPerPixel],
    ['compression', metadata.compression, contract.compression],
    ['predictor', metadata.predictor, contract.predictor],
    ['sample format', metadata.sampleFormat, contract.sampleFormat],
    ['tile width', metadata.tileWidth, contract.tileWidth],
    ['tile height', metadata.tileHeight, contract.tileHeight],
    ['horizontal CRS', metadata.horizontalEpsg, contract.horizontalEpsg],
    ['raster type', metadata.rasterType, PIXEL_IS_AREA],
  ]
  for (const [label, actual, expected] of checks) {
    if (actual !== expected) throw new Error(`ETOPO ${label} changed: expected ${expected}, received ${actual}.`)
  }
  if (metadata.planarConfiguration !== PLANAR_CHUNKY) throw new Error('ETOPO must use chunky sample storage.')
  for (const [label, actual, expected] of [
    ['longitude resolution', metadata.pixelScaleX, contract.pixelScale],
    ['latitude resolution', metadata.pixelScaleY, contract.pixelScale],
    ['origin longitude', metadata.originLongitude, contract.originLongitude],
    ['origin latitude', metadata.originLatitude, contract.originLatitude],
    ['nodata value', metadata.noData, contract.noData],
    ['tiepoint pixel x', metadata.tiepointPixelX, 0],
    ['tiepoint pixel y', metadata.tiepointPixelY, 0],
  ]) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > 1e-9) {
      throw new Error(`ETOPO ${label} changed: expected ${expected}, received ${actual}.`)
    }
  }
  const expectedTiles = Math.ceil(metadata.width / metadata.tileWidth) * Math.ceil(metadata.height / metadata.tileHeight)
  if (metadata.tileOffsets.length !== expectedTiles || metadata.tileByteCounts.length !== expectedTiles) {
    throw new Error(`ETOPO tile index changed: expected ${expectedTiles} tiles.`)
  }
}

function geographicPixel(metadata, longitude, latitude) {
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new RangeError('Longitude must be between -180 and 180.')
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new RangeError('Latitude must be between -90 and 90.')
  const unwrappedLongitude = longitude === 180 ? -180 : longitude
  const x = Math.min(metadata.width - 1, Math.max(0, Math.floor((unwrappedLongitude - metadata.originLongitude) / metadata.pixelScaleX)))
  const y = Math.min(metadata.height - 1, Math.max(0, Math.floor((metadata.originLatitude - latitude) / metadata.pixelScaleY)))
  return { x, y }
}

function isNoData(value, noData) {
  return !Number.isFinite(value) || Math.abs(value - noData) < 1e-4
}

async function readExactly(handle, length, position, label) {
  if (!Number.isSafeInteger(length) || length < 0 || !Number.isSafeInteger(position) || position < 0) {
    throw new Error(`${label} has an invalid byte range.`)
  }
  const buffer = Buffer.allocUnsafe(length)
  let total = 0
  while (total < length) {
    const { bytesRead } = await handle.read(buffer, total, length - total, position + total)
    if (bytesRead <= 0) throw new Error(`${label} is truncated.`)
    total += bytesRead
  }
  return buffer
}

async function sha256FileHandle(handle, byteCount) {
  const digest = createHash('sha256')
  const chunk = Buffer.allocUnsafe(8 * 1024 * 1024)
  let position = 0
  while (position < byteCount) {
    const length = Math.min(chunk.length, byteCount - position)
    const { bytesRead } = await handle.read(chunk, 0, length, position)
    if (bytesRead <= 0) throw new Error('ETOPO ended before its declared byte count.')
    digest.update(chunk.subarray(0, bytesRead))
    position += bytesRead
  }
  return digest.digest('hex')
}
