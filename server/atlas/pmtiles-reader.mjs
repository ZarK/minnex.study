// Zero-dependency PMTiles v3 archive reader (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md).
// Pure Node ESM using node:fs/promises and node:zlib. Supports both WebP/PNG/JPEG/AVIF raster
// tiles (e.g. Mapterhorn Terrarium DEM) and MVT vector tiles (gzipped or uncompressed, e.g. OHM).

import { open } from 'node:fs/promises'
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from 'node:zlib'

export const PMTILES_HEADER_BYTES = 127
export const PMTILES_SPEC_VERSION = 3
const PMTILES_MAGIC = 'PMTiles'

export const PMTILES_COMPRESSION = Object.freeze({
  UNKNOWN: 0,
  NONE: 1,
  GZIP: 2,
  BROTLI: 3,
  ZSTD: 4,
})

export const PMTILES_TILE_TYPE = Object.freeze({
  UNKNOWN: 0,
  MVT: 1,
  PNG: 2,
  JPEG: 3,
  WEBP: 4,
  AVIF: 5,
})

export const PMTILES_CONTENT_TYPES = Object.freeze({
  [PMTILES_TILE_TYPE.MVT]: 'application/vnd.mapbox-vector-tile',
  [PMTILES_TILE_TYPE.PNG]: 'image/png',
  [PMTILES_TILE_TYPE.JPEG]: 'image/jpeg',
  [PMTILES_TILE_TYPE.WEBP]: 'image/webp',
  [PMTILES_TILE_TYPE.AVIF]: 'image/avif',
})

export const PMTILES_CONTENT_ENCODINGS = Object.freeze({
  [PMTILES_COMPRESSION.NONE]: null,
  [PMTILES_COMPRESSION.GZIP]: 'gzip',
  [PMTILES_COMPRESSION.BROTLI]: 'br',
  [PMTILES_COMPRESSION.ZSTD]: 'zstd',
})

const MAX_DIRECTORY_COMPRESSED_BYTES = 64 * 1024 * 1024
const MAX_DIRECTORY_DECOMPRESSED_BYTES = 128 * 1024 * 1024
const MAX_METADATA_COMPRESSED_BYTES = 16 * 1024 * 1024
const MAX_METADATA_DECOMPRESSED_BYTES = 32 * 1024 * 1024
const MAX_TILE_BYTES = 16 * 1024 * 1024
const MAX_LEAF_DEPTH = 3
const DEFAULT_LEAF_CACHE_CAPACITY = 256
const MAX_SAFE_Z = 26
const MAX_BIGINT_Z = 31

// Precomputed zoom-level TileID base offsets: sum_{k=0}^{z-1} 4^k = (4^z - 1) / 3.
const ZOOM_OFFSETS = Array.from({ length: MAX_BIGINT_Z + 2 }, (_, z) => ((1n << BigInt(2 * z)) - 1n) / 3n)

export class PMTilesError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PMTilesError'
    this.code = code
    this.details = details
  }
}

function rotateHilbert(n, xy, rx, ry) {
  if (ry === 0n) {
    if (rx === 1n) {
      xy[0] = n - 1n - xy[0]
      xy[1] = n - 1n - xy[1]
    }
    const tmp = xy[0]
    xy[0] = xy[1]
    xy[1] = tmp
  }
}

/**
 * Maps (z, x, y) Web Mercator tile coordinates to a PMTiles v3 Hilbert TileID (BigInt).
 * Uses BigInt throughout so zooms >= 16 never suffer JS 32-bit bitwise truncation.
 */
export function zxyToTileIdBigInt(z, x, y) {
  if (!Number.isInteger(z) || z < 0 || z > MAX_BIGINT_Z) {
    throw new RangeError(`PMTiles zoom z must be an integer between 0 and ${MAX_BIGINT_Z}, got ${String(z)}.`)
  }
  const side = 1n << BigInt(z)
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new RangeError(`PMTiles coordinates x and y must be integers, got (${String(x)}, ${String(y)}).`)
  }
  const bx = BigInt(x)
  const by = BigInt(y)
  if (bx < 0n || bx >= side || by < 0n || by >= side) {
    throw new RangeError(`PMTiles coordinates (${x}, ${y}) are out of range for zoom ${z}.`)
  }
  if (z === 0) return 0n
  const xy = [bx, by]
  let d = 0n
  for (let s = side >> 1n; s > 0n; s >>= 1n) {
    const rx = (xy[0] & s) > 0n ? 1n : 0n
    const ry = (xy[1] & s) > 0n ? 1n : 0n
    d += s * s * ((3n * rx) ^ ry)
    rotateHilbert(side, xy, rx, ry)
  }
  return ZOOM_OFFSETS[z] + d
}

/**
 * Maps (z, x, y) Web Mercator tile coordinates to a PMTiles v3 Hilbert TileID (safe JS Number, z <= 26).
 */
export function zxyToTileId(z, x, y) {
  if (!Number.isInteger(z) || z < 0 || z > MAX_SAFE_Z) {
    throw new RangeError(`PMTiles zoom z must be an integer between 0 and ${MAX_SAFE_Z}, got ${String(z)}.`)
  }
  return Number(zxyToTileIdBigInt(z, x, y))
}

/**
 * Inverse mapping from a PMTiles v3 Hilbert TileID (Number or BigInt) back to { z, x, y }.
 */
export function tileIdToZxy(tileId) {
  const id = typeof tileId === 'bigint' ? tileId : BigInt(tileId)
  if (id < 0n) throw new RangeError(`PMTiles TileID must be non-negative, got ${String(tileId)}.`)
  let z = 0
  while (z <= MAX_BIGINT_Z && ZOOM_OFFSETS[z + 1] <= id) z += 1
  if (z > MAX_BIGINT_Z) throw new RangeError(`PMTiles TileID ${id} exceeds maximum zoom ${MAX_BIGINT_Z}.`)
  let t = id - ZOOM_OFFSETS[z]
  const xy = [0n, 0n]
  const side = 1n << BigInt(z)
  for (let s = 1n; s < side; s <<= 1n) {
    const rx = 1n & (t >> 1n)
    const ry = 1n & (t ^ rx)
    rotateHilbert(s, xy, rx, ry)
    xy[0] += s * rx
    xy[1] += s * ry
    t >>= 2n
  }
  return { z, x: Number(xy[0]), y: Number(xy[1]) }
}

function readSafeUint64LE(buffer, offset, fieldName) {
  const raw = buffer.readBigUInt64LE(offset)
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new PMTilesError('invalid-header', `PMTiles header field ${fieldName} exceeds JS safe integer range.`, { fieldName })
  }
  return Number(raw)
}

/**
 * Parses the fixed 127-byte PMTiles v3 header.
 */
export function parsePMTilesHeader(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < PMTILES_HEADER_BYTES) {
    throw new PMTilesError('invalid-header', `PMTiles header must be at least ${PMTILES_HEADER_BYTES} bytes.`)
  }
  const magic = buffer.toString('ascii', 0, 7)
  if (magic !== PMTILES_MAGIC) {
    throw new PMTilesError('invalid-header', 'File is not a PMTiles archive (missing PMTiles magic).')
  }
  const specVersion = buffer.readUInt8(7)
  if (specVersion !== PMTILES_SPEC_VERSION) {
    throw new PMTilesError('unsupported-version', `Unsupported PMTiles spec version ${specVersion}; expected v${PMTILES_SPEC_VERSION}.`, {
      specVersion,
    })
  }
  const minZoom = buffer.readUInt8(100)
  const maxZoom = buffer.readUInt8(101)
  if (minZoom > maxZoom || maxZoom > MAX_BIGINT_Z) {
    throw new PMTilesError('invalid-header', `PMTiles header has invalid zoom range ${minZoom}..${maxZoom}.`, { minZoom, maxZoom })
  }
  return Object.freeze({
    specVersion,
    rootDirOffset: readSafeUint64LE(buffer, 8, 'rootDirOffset'),
    rootDirLength: readSafeUint64LE(buffer, 16, 'rootDirLength'),
    jsonMetadataOffset: readSafeUint64LE(buffer, 24, 'jsonMetadataOffset'),
    jsonMetadataLength: readSafeUint64LE(buffer, 32, 'jsonMetadataLength'),
    leafDirsOffset: readSafeUint64LE(buffer, 40, 'leafDirsOffset'),
    leafDirsLength: readSafeUint64LE(buffer, 48, 'leafDirsLength'),
    tileDataOffset: readSafeUint64LE(buffer, 56, 'tileDataOffset'),
    tileDataLength: readSafeUint64LE(buffer, 64, 'tileDataLength'),
    numAddressedTiles: readSafeUint64LE(buffer, 72, 'numAddressedTiles'),
    numTileEntries: readSafeUint64LE(buffer, 80, 'numTileEntries'),
    numTileContents: readSafeUint64LE(buffer, 88, 'numTileContents'),
    clustered: buffer.readUInt8(96) === 1,
    internalCompression: buffer.readUInt8(97),
    tileCompression: buffer.readUInt8(98),
    tileType: buffer.readUInt8(99),
    minZoom,
    maxZoom,
    minLon: buffer.readInt32LE(102) / 1e7,
    minLat: buffer.readInt32LE(106) / 1e7,
    maxLon: buffer.readInt32LE(110) / 1e7,
    maxLat: buffer.readInt32LE(114) / 1e7,
    centerZoom: buffer.readUInt8(118),
    centerLon: buffer.readInt32LE(119) / 1e7,
    centerLat: buffer.readInt32LE(123) / 1e7,
  })
}

/**
 * Decompresses a PMTiles internal section or tile payload according to a PMTILES_COMPRESSION code.
 */
export function decompressPMTilesPayload(buffer, compression, { maxOutputLength = MAX_DIRECTORY_DECOMPRESSED_BYTES } = {}) {
  switch (compression) {
    case PMTILES_COMPRESSION.NONE:
      if (buffer.length > maxOutputLength) {
        throw new PMTilesError('payload-too-large', 'PMTiles uncompressed section exceeds safety limit.')
      }
      return buffer
    case PMTILES_COMPRESSION.GZIP:
      return gunzipSync(buffer, { maxOutputLength })
    case PMTILES_COMPRESSION.BROTLI:
      return brotliDecompressSync(buffer, { maxOutputLength })
    case PMTILES_COMPRESSION.ZSTD:
      if (typeof zstdDecompressSync !== 'function') {
        throw new PMTilesError('unsupported-compression', 'Zstd decompression is not supported by this Node runtime.')
      }
      return zstdDecompressSync(buffer, { maxOutputLength })
    default:
      throw new PMTilesError('unsupported-compression', `Unsupported PMTiles compression code ${compression}.`, { compression })
  }
}

function readVarintBigInt(buffer, cursor) {
  let result = 0n
  let shift = 0n
  while (cursor.offset < buffer.length) {
    const byte = buffer[cursor.offset]
    cursor.offset += 1
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return result
    shift += 7n
    if (shift > 63n) {
      throw new PMTilesError('corrupt-directory', 'PMTiles directory varint exceeds 64 bits.')
    }
  }
  throw new PMTilesError('corrupt-directory', 'PMTiles directory ended mid-varint.')
}

function readVarintSafeNumber(buffer, cursor, fieldName) {
  const value = readVarintBigInt(buffer, cursor)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new PMTilesError('corrupt-directory', `PMTiles directory ${fieldName} exceeds safe integer range.`)
  }
  return Number(value)
}

/**
 * Deserializes an uncompressed PMTiles v3 directory buffer into sorted entries.
 * Each entry has { tileId: bigint, offset: number, length: number, runLength: number }.
 */
export function deserializeDirectory(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return []
  const cursor = { offset: 0 }
  const numEntries = readVarintSafeNumber(buffer, cursor, 'numEntries')
  const entries = new Array(numEntries)

  let lastId = 0n
  for (let i = 0; i < numEntries; i += 1) {
    lastId += readVarintBigInt(buffer, cursor)
    entries[i] = { tileId: lastId, offset: 0, length: 0, runLength: 0 }
  }
  for (let i = 0; i < numEntries; i += 1) {
    entries[i].runLength = readVarintSafeNumber(buffer, cursor, 'runLength')
  }
  for (let i = 0; i < numEntries; i += 1) {
    entries[i].length = readVarintSafeNumber(buffer, cursor, 'length')
  }
  for (let i = 0; i < numEntries; i += 1) {
    const tmp = readVarintBigInt(buffer, cursor)
    if (i > 0 && tmp === 0n) {
      entries[i].offset = entries[i - 1].offset + entries[i - 1].length
    } else {
      if (tmp === 0n) {
        throw new PMTilesError('corrupt-directory', 'PMTiles directory first entry has invalid zero offset.')
      }
      const offsetVal = tmp - 1n
      if (offsetVal > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new PMTilesError('corrupt-directory', 'PMTiles directory entry offset exceeds safe integer range.')
      }
      entries[i].offset = Number(offsetVal)
    }
  }
  return entries
}

/**
 * Binary search for a TileID (BigInt or Number) in a deserialized PMTiles v3 directory.
 * Returns the matching tile entry (runLength > 0), leaf directory pointer (runLength === 0), or null.
 */
export function findTileInDirectory(entries, tileId) {
  const target = typeof tileId === 'bigint' ? tileId : BigInt(tileId)
  let low = 0
  let high = entries.length - 1
  while (low <= high) {
    const mid = (low + high) >>> 1
    const midId = entries[mid].tileId
    if (target > midId) {
      low = mid + 1
    } else if (target < midId) {
      high = mid - 1
    } else {
      return entries[mid]
    }
  }
  if (high >= 0) {
    const candidate = entries[high]
    if (candidate.runLength === 0) return candidate
    if (target - candidate.tileId < BigInt(candidate.runLength)) return candidate
  }
  return null
}

async function readExact(handle, length, position) {
  if (length === 0) return Buffer.alloc(0)
  const buffer = Buffer.allocUnsafe(length)
  let bytesReadTotal = 0
  while (bytesReadTotal < length) {
    const { bytesRead } = await handle.read(buffer, bytesReadTotal, length - bytesReadTotal, position + bytesReadTotal)
    if (bytesRead === 0) {
      throw new PMTilesError('truncated-file', `Unexpected EOF reading ${length} bytes at offset ${position}.`)
    }
    bytesReadTotal += bytesRead
  }
  return buffer
}

function assertRangeWithinFile(offset, length, fileSize, sectionName) {
  if (offset < 0 || length < 0 || offset + length > fileSize) {
    throw new PMTilesError('invalid-header', `PMTiles ${sectionName} (${offset}+${length}) exceeds file size (${fileSize}).`, {
      sectionName,
      offset,
      length,
      fileSize,
    })
  }
}

export class PMTilesReader {
  constructor(handle, header, rootEntries, fileSize, { ownsHandle = true, maxLeafCacheEntries = DEFAULT_LEAF_CACHE_CAPACITY } = {}) {
    this.handle = handle
    this.header = header
    this.rootEntries = rootEntries
    this.fileSize = fileSize
    this.ownsHandle = ownsHandle
    this.maxLeafCacheEntries = Math.max(0, maxLeafCacheEntries)
    this.leafCache = new Map()
    this.leafInFlight = new Map()
    this.metadataCache = undefined
    this.metadataInFlight = null
    this.closed = false
  }

  /**
   * Opens a PMTiles v3 archive from a file path.
   */
  static async open(filePath, options = {}) {
    const handle = await open(filePath, 'r')
    try {
      return await PMTilesReader.fromHandle(handle, { ...options, ownsHandle: true })
    } catch (error) {
      await handle.close().catch(() => undefined)
      throw error
    }
  }

  /**
   * Creates a PMTilesReader from an already-opened FileHandle (e.g. ResourceStore.openVerifiedInstalledAsset).
   */
  static async fromHandle(handle, { ownsHandle = true, maxLeafCacheEntries = DEFAULT_LEAF_CACHE_CAPACITY } = {}) {
    const info = await handle.stat()
    if (!info.isFile() || info.size < PMTILES_HEADER_BYTES) {
      throw new PMTilesError('invalid-header', `PMTiles file is smaller than the ${PMTILES_HEADER_BYTES}-byte v3 header.`)
    }
    const headerBuffer = await readExact(handle, PMTILES_HEADER_BYTES, 0)
    const header = parsePMTilesHeader(headerBuffer)

    assertRangeWithinFile(header.rootDirOffset, header.rootDirLength, info.size, 'root directory')
    assertRangeWithinFile(header.jsonMetadataOffset, header.jsonMetadataLength, info.size, 'metadata')
    assertRangeWithinFile(header.leafDirsOffset, header.leafDirsLength, info.size, 'leaf directories')
    assertRangeWithinFile(header.tileDataOffset, header.tileDataLength, info.size, 'tile data')

    if (header.rootDirLength > MAX_DIRECTORY_COMPRESSED_BYTES) {
      throw new PMTilesError('payload-too-large', 'PMTiles root directory exceeds safety limit.')
    }
    const rawRoot = await readExact(handle, header.rootDirLength, header.rootDirOffset)
    const decompressedRoot = decompressPMTilesPayload(rawRoot, header.internalCompression, {
      maxOutputLength: MAX_DIRECTORY_DECOMPRESSED_BYTES,
    })
    const rootEntries = deserializeDirectory(decompressedRoot)
    return new PMTilesReader(handle, header, rootEntries, info.size, { ownsHandle, maxLeafCacheEntries })
  }

  assertOpen() {
    if (this.closed) {
      throw new PMTilesError('closed', 'PMTilesReader has been closed.')
    }
  }

  async readLeafDirectory(offset, length) {
    this.assertOpen()
    if (length > MAX_DIRECTORY_COMPRESSED_BYTES) {
      throw new PMTilesError('payload-too-large', 'PMTiles leaf directory exceeds safety limit.')
    }
    const fileOffset = this.header.leafDirsOffset + offset
    if (offset < 0 || length <= 0 || offset + length > this.header.leafDirsLength || fileOffset + length > this.fileSize) {
      throw new PMTilesError('corrupt-directory', 'PMTiles leaf directory pointer falls outside the leaf directory section.')
    }

    const cacheKey = `${offset}:${length}`
    const cached = this.leafCache.get(cacheKey)
    if (cached !== undefined) {
      // Refresh LRU recency.
      this.leafCache.delete(cacheKey)
      this.leafCache.set(cacheKey, cached)
      return cached
    }

    let pending = this.leafInFlight.get(cacheKey)
    if (!pending) {
      pending = (async () => {
        const raw = await readExact(this.handle, length, fileOffset)
        const decompressed = decompressPMTilesPayload(raw, this.header.internalCompression, {
          maxOutputLength: MAX_DIRECTORY_DECOMPRESSED_BYTES,
        })
        const entries = deserializeDirectory(decompressed)
        if (!this.closed && this.maxLeafCacheEntries > 0) {
          if (this.leafCache.size >= this.maxLeafCacheEntries) {
            const oldestKey = this.leafCache.keys().next().value
            if (oldestKey !== undefined) this.leafCache.delete(oldestKey)
          }
          this.leafCache.set(cacheKey, entries)
        }
        return entries
      })().finally(() => {
        this.leafInFlight.delete(cacheKey)
      })
      this.leafInFlight.set(cacheKey, pending)
    }
    return pending
  }

  /**
   * Reads, parses, and caches the archive's JSON metadata object.
   */
  async getMetadata() {
    this.assertOpen()
    if (this.metadataCache !== undefined) return this.metadataCache
    if (this.header.jsonMetadataLength === 0) {
      this.metadataCache = {}
      return this.metadataCache
    }
    if (this.header.jsonMetadataLength > MAX_METADATA_COMPRESSED_BYTES) {
      throw new PMTilesError('payload-too-large', 'PMTiles metadata exceeds safety limit.')
    }
    if (!this.metadataInFlight) {
      this.metadataInFlight = (async () => {
        const raw = await readExact(this.handle, this.header.jsonMetadataLength, this.header.jsonMetadataOffset)
        const decompressed = decompressPMTilesPayload(raw, this.header.internalCompression, {
          maxOutputLength: MAX_METADATA_DECOMPRESSED_BYTES,
        })
        let parsed
        try {
          parsed = JSON.parse(decompressed.toString('utf8'))
        } catch (error) {
          throw new PMTilesError('corrupt-metadata', 'PMTiles JSON metadata could not be parsed.', {
            cause: error instanceof Error ? error.message : String(error),
          })
        }
        if (!this.closed) this.metadataCache = parsed
        return parsed
      })().finally(() => {
        this.metadataInFlight = null
      })
    }
    return this.metadataInFlight
  }

  /**
   * Looks up tile (z, x, y) in the archive.
   * Returns { data: Buffer, compression: number, tileType: number } or null if absent.
   * Pass { decompress: true } to transparently decompress compressed tiles (e.g. gzipped MVT).
   */
  async getTile(z, x, y, { decompress = false } = {}) {
    this.assertOpen()
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > MAX_BIGINT_Z) {
      return null
    }
    if (z < this.header.minZoom || z > this.header.maxZoom) {
      return null
    }
    const side = 1n << BigInt(z)
    const bx = BigInt(x)
    const by = BigInt(y)
    if (bx < 0n || bx >= side || by < 0n || by >= side) {
      return null
    }

    const tileId = zxyToTileIdBigInt(z, x, y)
    let directory = this.rootEntries
    for (let depth = 0; depth <= MAX_LEAF_DEPTH; depth += 1) {
      const entry = findTileInDirectory(directory, tileId)
      if (!entry) return null
      if (entry.runLength > 0) {
        if (entry.length > MAX_TILE_BYTES) {
          throw new PMTilesError('payload-too-large', `PMTiles tile ${z}/${x}/${y} exceeds safety limit.`)
        }
        const fileOffset = this.header.tileDataOffset + entry.offset
        if (entry.offset < 0 || entry.length < 0 || entry.offset + entry.length > this.header.tileDataLength || fileOffset + entry.length > this.fileSize) {
          throw new PMTilesError('corrupt-directory', `PMTiles tile ${z}/${x}/${y} points outside the tile data section.`)
        }
        const raw = await readExact(this.handle, entry.length, fileOffset)
        if (decompress && this.header.tileCompression !== PMTILES_COMPRESSION.NONE) {
          const data = decompressPMTilesPayload(raw, this.header.tileCompression, { maxOutputLength: MAX_TILE_BYTES })
          return { data, compression: PMTILES_COMPRESSION.NONE, tileType: this.header.tileType }
        }
        return { data: raw, compression: this.header.tileCompression, tileType: this.header.tileType }
      }
      if (depth === MAX_LEAF_DEPTH) {
        throw new PMTilesError('corrupt-directory', 'PMTiles directory traversal exceeded maximum leaf depth.')
      }
      directory = await this.readLeafDirectory(entry.offset, entry.length)
    }
    return null
  }

  async close() {
    if (this.closed) return
    this.closed = true
    this.leafCache.clear()
    this.leafInFlight.clear()
    this.metadataCache = undefined
    this.metadataInFlight = null
    if (this.ownsHandle) {
      await this.handle.close().catch(() => undefined)
    }
  }
}
