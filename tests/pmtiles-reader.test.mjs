// Unit and real-archive tests for the zero-dependency PMTiles v3 reader (server/atlas/pmtiles-reader.mjs):
// Hilbert curve ZXY <-> TileID vectors (including z >= 16 beyond 32-bit JS bitwise math),
// header parsing, compressed & uncompressed directories, run-length entries, leaf directory
// traversal + LRU caching, WebP raster tiles, raw & gzipped MVT vector tiles, and real
// tile reads against the extracted Mapterhorn z5 and z6 archives when available locally.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { accessSync } from 'node:fs'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  PMTILES_COMPRESSION,
  PMTILES_HEADER_BYTES,
  PMTILES_TILE_TYPE,
  PMTilesError,
  PMTilesReader,
  decompressPMTilesPayload,
  deserializeDirectory,
  findTileInDirectory,
  parsePMTilesHeader,
  tileIdToZxy,
  zxyToTileId,
  zxyToTileIdBigInt,
} from '../server/atlas/pmtiles-reader.mjs'

// Helper to encode an unsigned LEB128 varint (matches PMTiles v3 spec).
function encodeVarint(value) {
  let v = BigInt(value)
  const out = []
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n))
    v >>= 7n
  }
  out.push(Number(v))
  return Buffer.from(out)
}

// Helper to serialize PMTiles v3 directory entries (inverse of deserializeDirectory).
function serializeDirectory(entries) {
  const chunks = [encodeVarint(entries.length)]
  let lastId = 0n
  for (const entry of entries) {
    const id = BigInt(entry.tileId)
    chunks.push(encodeVarint(id - lastId))
    lastId = id
  }
  for (const entry of entries) chunks.push(encodeVarint(entry.runLength))
  for (const entry of entries) chunks.push(encodeVarint(entry.length))
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    if (i > 0 && entry.offset === entries[i - 1].offset + entries[i - 1].length) {
      chunks.push(encodeVarint(0))
    } else {
      chunks.push(encodeVarint(entry.offset + 1))
    }
  }
  return Buffer.concat(chunks)
}

// Helper to build a complete, spec-compliant PMTiles v3 archive buffer for testing.
function buildPMTilesArchive({
  tileType = PMTILES_TILE_TYPE.WEBP,
  internalCompression = PMTILES_COMPRESSION.GZIP,
  tileCompression = PMTILES_COMPRESSION.NONE,
  minZoom = 0,
  maxZoom = 4,
  metadata = { name: 'test-archive' },
  tiles = [], // Array<{ tileId, data, runLength? }>
  useLeafDirectories = false,
} = {}) {
  const compressInternal = (buf) => (
    internalCompression === PMTILES_COMPRESSION.GZIP ? gzipSync(buf) : buf
  )
  const compressTile = (buf) => (
    tileCompression === PMTILES_COMPRESSION.GZIP ? gzipSync(buf) : buf
  )

  const sortedTiles = [...tiles].sort((a, b) => (BigInt(a.tileId) < BigInt(b.tileId) ? -1 : 1))
  const tileBuffers = []
  const tileEntries = []
  let tileOffset = 0
  let addressed = 0
  for (const tile of sortedTiles) {
    const payload = compressTile(tile.data)
    const runLength = tile.runLength ?? 1
    tileEntries.push({ tileId: BigInt(tile.tileId), offset: tileOffset, length: payload.length, runLength })
    tileBuffers.push(payload)
    tileOffset += payload.length
    addressed += runLength
  }

  let rootEntries = tileEntries
  let leafDirBytes = Buffer.alloc(0)
  if (useLeafDirectories && tileEntries.length > 0) {
    const leafChunks = []
    rootEntries = []
    let leafOffset = 0
    for (const entry of tileEntries) {
      const encodedLeaf = compressInternal(serializeDirectory([entry]))
      rootEntries.push({ tileId: entry.tileId, offset: leafOffset, length: encodedLeaf.length, runLength: 0 })
      leafChunks.push(encodedLeaf)
      leafOffset += encodedLeaf.length
    }
    leafDirBytes = Buffer.concat(leafChunks)
  }

  const rootDirBytes = compressInternal(serializeDirectory(rootEntries))
  const metadataBytes = metadata === null
    ? Buffer.alloc(0)
    : compressInternal(Buffer.from(JSON.stringify(metadata), 'utf8'))
  const tileDataBytes = Buffer.concat(tileBuffers)

  const rootDirOffset = PMTILES_HEADER_BYTES
  const jsonMetadataOffset = rootDirOffset + rootDirBytes.length
  const leafDirsOffset = jsonMetadataOffset + metadataBytes.length
  const tileDataOffset = leafDirsOffset + leafDirBytes.length

  const header = Buffer.alloc(PMTILES_HEADER_BYTES)
  header.write('PMTiles', 0, 'ascii')
  header.writeUInt8(3, 7)
  header.writeBigUInt64LE(BigInt(rootDirOffset), 8)
  header.writeBigUInt64LE(BigInt(rootDirBytes.length), 16)
  header.writeBigUInt64LE(BigInt(jsonMetadataOffset), 24)
  header.writeBigUInt64LE(BigInt(metadataBytes.length), 32)
  header.writeBigUInt64LE(BigInt(leafDirsOffset), 40)
  header.writeBigUInt64LE(BigInt(leafDirBytes.length), 48)
  header.writeBigUInt64LE(BigInt(tileDataOffset), 56)
  header.writeBigUInt64LE(BigInt(tileDataBytes.length), 64)
  header.writeBigUInt64LE(BigInt(addressed), 72)
  header.writeBigUInt64LE(BigInt(tileEntries.length), 80)
  header.writeBigUInt64LE(BigInt(tileEntries.length), 88)
  header.writeUInt8(1, 96) // clustered
  header.writeUInt8(internalCompression, 97)
  header.writeUInt8(tileCompression, 98)
  header.writeUInt8(tileType, 99)
  header.writeUInt8(minZoom, 100)
  header.writeUInt8(maxZoom, 101)
  header.writeInt32LE(Math.round(-180 * 1e7), 102)
  header.writeInt32LE(Math.round(-85 * 1e7), 106)
  header.writeInt32LE(Math.round(180 * 1e7), 110)
  header.writeInt32LE(Math.round(85 * 1e7), 114)
  header.writeUInt8(minZoom, 118)
  header.writeInt32LE(0, 119)
  header.writeInt32LE(0, 123)

  return Buffer.concat([header, rootDirBytes, metadataBytes, leafDirBytes, tileDataBytes])
}

// --- Hilbert curve vectors --------------------------------------------------------------

test('zxyToTileId and tileIdToZxy match official PMTiles v3 Hilbert curve vectors and high zooms', () => {
  // Known PMTiles v3 reference vectors (spec + protomaps/PMTiles test suite).
  const vectors = [
    [0, 0, 0, 0],
    [1, 0, 0, 1],
    [1, 0, 1, 2],
    [1, 1, 1, 3],
    [1, 1, 0, 4],
    [2, 0, 0, 5],
    [2, 1, 0, 6],
    [2, 1, 1, 7],
    [2, 0, 1, 8],
    [2, 0, 2, 9],
    [2, 0, 3, 10],
    [2, 1, 3, 11],
    [2, 1, 2, 12],
    [2, 2, 2, 13],
    [2, 2, 3, 14],
    [2, 3, 3, 15],
    [2, 3, 2, 16],
    [2, 3, 1, 17],
    [2, 2, 1, 18],
    [2, 2, 0, 19],
    [2, 3, 0, 20],
    [3, 0, 0, 21],
    [12, 3423, 1763, 19_078_479],
  ]

  for (const [z, x, y, expectedId] of vectors) {
    assert.equal(zxyToTileId(z, x, y), expectedId, `zxyToTileId(${z}, ${x}, ${y})`)
    assert.equal(zxyToTileIdBigInt(z, x, y), BigInt(expectedId))
    assert.deepEqual(tileIdToZxy(expectedId), { z, x, y }, `tileIdToZxy(${expectedId})`)
  }

  // Verify complete bijection across every tile in z0..z4.
  for (let z = 0; z <= 4; z += 1) {
    const side = 2 ** z
    const seen = new Set()
    for (let x = 0; x < side; x += 1) {
      for (let y = 0; y < side; y += 1) {
        const id = zxyToTileId(z, x, y)
        assert.equal(seen.has(id), false, `duplicate tileId ${id} at z=${z}`)
        seen.add(id)
        assert.deepEqual(tileIdToZxy(id), { z, x, y })
      }
    }
    assert.equal(seen.size, side * side)
  }

  // Verify high zooms >= 16 (where 32-bit JS bitwise operators would overflow) round-trip cleanly.
  const highZoomCoords = [
    { z: 16, x: 35000, y: 22000 },
    { z: 19, x: 274726, y: 171234 },
    { z: 26, x: (2 ** 26) - 1, y: (2 ** 26) - 1 },
  ]
  for (const coord of highZoomCoords) {
    const id = zxyToTileId(coord.z, coord.x, coord.y)
    assert.ok(Number.isSafeInteger(id) && id > 0)
    assert.deepEqual(tileIdToZxy(id), coord)
  }

  // Reject out-of-range coordinates cleanly.
  assert.throws(() => zxyToTileId(-1, 0, 0), RangeError)
  assert.throws(() => zxyToTileId(1, 2, 0), RangeError)
  assert.throws(() => zxyToTileId(2, 0, -1), RangeError)
  assert.throws(() => zxyToTileId(27, 0, 0), RangeError)
})

// --- header & directory parsing ---------------------------------------------------------

test('parsePMTilesHeader rejects invalid magic, non-v3 versions, truncated buffers, and bad zoom ranges', () => {
  assert.throws(() => parsePMTilesHeader(Buffer.alloc(100)), (err) => err instanceof PMTilesError && err.code === 'invalid-header')
  const badMagic = Buffer.alloc(PMTILES_HEADER_BYTES)
  badMagic.write('NOTPMTL', 0, 'ascii')
  assert.throws(() => parsePMTilesHeader(badMagic), (err) => err instanceof PMTilesError && err.code === 'invalid-header')

  const v2 = Buffer.alloc(PMTILES_HEADER_BYTES)
  v2.write('PMTiles', 0, 'ascii')
  v2.writeUInt8(2, 7)
  assert.throws(() => parsePMTilesHeader(v2), (err) => err instanceof PMTilesError && err.code === 'unsupported-version')

  const badZoom = Buffer.alloc(PMTILES_HEADER_BYTES)
  badZoom.write('PMTiles', 0, 'ascii')
  badZoom.writeUInt8(3, 7)
  badZoom.writeUInt8(8, 100) // minZoom > maxZoom
  badZoom.writeUInt8(4, 101)
  assert.throws(() => parsePMTilesHeader(badZoom), (err) => err instanceof PMTilesError && err.code === 'invalid-header')
})

test('deserializeDirectory and findTileInDirectory support contiguous RLE offsets, run lengths, and leaf pointers', () => {
  const entries = [
    { tileId: 0n, offset: 0, length: 100, runLength: 1 },
    { tileId: 1n, offset: 100, length: 50, runLength: 4 }, // covers tileIds 1, 2, 3, 4
    { tileId: 10n, offset: 200, length: 64, runLength: 0 }, // leaf directory pointer
  ]
  const raw = serializeDirectory(entries)
  const decoded = deserializeDirectory(raw)
  assert.deepEqual(decoded, entries)

  assert.equal(findTileInDirectory(decoded, 0n).offset, 0)
  assert.equal(findTileInDirectory(decoded, 1n).offset, 100)
  assert.equal(findTileInDirectory(decoded, 4n).offset, 100)
  assert.equal(findTileInDirectory(decoded, 5n), null)
  assert.equal(findTileInDirectory(decoded, 9n), null)
  assert.equal(findTileInDirectory(decoded, 10n).runLength, 0)
  assert.equal(findTileInDirectory(decoded, 15n).runLength, 0)
})

// --- synthetic archives: WebP raster, MVT gzipped/raw, leaf dirs, run lengths ----------

test('PMTilesReader reads WebP raster archives with run-length entries, uncompressed directories, and leaf directories', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'pmtiles-reader-webp-'))
  context.after(() => rm(dir, { recursive: true, force: true }))

  const fakeWebpA = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8L-tile-A')
  const fakeWebpB = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8L-tile-B')

  // Archive with uncompressed internal directory, leaf directories, and a runLength=3 entry covering z=1 tiles 1,2,3.
  const archive = buildPMTilesArchive({
    tileType: PMTILES_TILE_TYPE.WEBP,
    internalCompression: PMTILES_COMPRESSION.NONE,
    tileCompression: PMTILES_COMPRESSION.NONE,
    minZoom: 0,
    maxZoom: 3,
    metadata: { attribution: '© Mapterhorn', format: 'webp' },
    useLeafDirectories: true,
    tiles: [
      { tileId: zxyToTileId(0, 0, 0), data: fakeWebpA, runLength: 1 },
      { tileId: zxyToTileId(1, 0, 0), data: fakeWebpB, runLength: 3 }, // covers (1,0,0)=1, (1,0,1)=2, (1,1,1)=3; omits (1,1,0)=4
      { tileId: zxyToTileId(3, 4, 2), data: fakeWebpA, runLength: 1 },
    ],
  })

  const filePath = join(dir, 'terrain-leaf.pmtiles')
  await writeFile(filePath, archive)

  const reader = await PMTilesReader.open(filePath, { maxLeafCacheEntries: 2 })
  try {
    assert.equal(reader.header.specVersion, 3)
    assert.equal(reader.header.tileType, PMTILES_TILE_TYPE.WEBP)
    assert.equal(reader.header.minZoom, 0)
    assert.equal(reader.header.maxZoom, 3)
    assert.deepEqual(await reader.getMetadata(), { attribution: '© Mapterhorn', format: 'webp' })

    // Hit via leaf directory
    const t0 = await reader.getTile(0, 0, 0)
    assert.equal(t0.tileType, PMTILES_TILE_TYPE.WEBP)
    assert.equal(t0.compression, PMTILES_COMPRESSION.NONE)
    assert.deepEqual(t0.data, fakeWebpA)

    // Run-length hits across 3 Hilbert-adjacent z1 tiles
    assert.deepEqual((await reader.getTile(1, 0, 0)).data, fakeWebpB)
    assert.deepEqual((await reader.getTile(1, 0, 1)).data, fakeWebpB)
    assert.deepEqual((await reader.getTile(1, 1, 1)).data, fakeWebpB)
    // Omitted tile returns null
    assert.equal(await reader.getTile(1, 1, 0), null)

    // Leaf cache LRU eviction (capacity = 2) still serves third leaf cleanly
    assert.deepEqual((await reader.getTile(3, 4, 2)).data, fakeWebpA)
    assert.equal(reader.leafCache.size, 2)

    // Out-of-zoom returns null without throwing
    assert.equal(await reader.getTile(4, 0, 0), null)
    assert.equal(await reader.getTile(-1, 0, 0), null)
  } finally {
    await reader.close()
  }

  // Operations after close throw cleanly
  await assert.rejects(() => reader.getTile(0, 0, 0), (err) => err instanceof PMTilesError && err.code === 'closed')
})

test('PMTilesReader reads both gzipped and raw MVT vector tile archives (OHM reuse contract)', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'pmtiles-reader-mvt-'))
  context.after(() => rm(dir, { recursive: true, force: true }))

  const rawMvtPayload = Buffer.from([0x1a, 0x0c, 0x0a, 0x05, 0x77, 0x61, 0x74, 0x65, 0x72, 0x28, 0x80, 0x20, 0x78, 0x02])

  // 1. Gzipped MVT archive (standard OHM / Protomaps vector tiles)
  const gzippedPath = join(dir, 'ohm-gzip.pmtiles')
  await writeFile(gzippedPath, buildPMTilesArchive({
    tileType: PMTILES_TILE_TYPE.MVT,
    internalCompression: PMTILES_COMPRESSION.GZIP,
    tileCompression: PMTILES_COMPRESSION.GZIP,
    minZoom: 0,
    maxZoom: 6,
    metadata: { vector_layers: [{ id: 'boundaries', fields: { start_decdate: 'Number' } }] },
    tiles: [{ tileId: zxyToTileId(4, 8, 5), data: rawMvtPayload }],
  }))

  const handle = await open(gzippedPath, 'r')
  const gzipReader = await PMTilesReader.fromHandle(handle, { ownsHandle: false })
  try {
    const rawResult = await gzipReader.getTile(4, 8, 5)
    assert.equal(rawResult.tileType, PMTILES_TILE_TYPE.MVT)
    assert.equal(rawResult.compression, PMTILES_COMPRESSION.GZIP)
    assert.deepEqual(decompressPMTilesPayload(rawResult.data, rawResult.compression), rawMvtPayload)

    const decompressedResult = await gzipReader.getTile(4, 8, 5, { decompress: true })
    assert.equal(decompressedResult.tileType, PMTILES_TILE_TYPE.MVT)
    assert.equal(decompressedResult.compression, PMTILES_COMPRESSION.NONE)
    assert.deepEqual(decompressedResult.data, rawMvtPayload)

    const meta = await gzipReader.getMetadata()
    assert.equal(meta.vector_layers[0].id, 'boundaries')
  } finally {
    await gzipReader.close()
  }
  // Because ownsHandle: false, handle is still usable until caller closes it.
  const statInfo = await handle.stat()
  assert.ok(statInfo.size > PMTILES_HEADER_BYTES)
  await handle.close()

  // 2. Uncompressed raw MVT archive
  const rawPath = join(dir, 'ohm-raw.pmtiles')
  await writeFile(rawPath, buildPMTilesArchive({
    tileType: PMTILES_TILE_TYPE.MVT,
    internalCompression: PMTILES_COMPRESSION.GZIP,
    tileCompression: PMTILES_COMPRESSION.NONE,
    minZoom: 0,
    maxZoom: 4,
    metadata: null,
    tiles: [{ tileId: zxyToTileId(2, 2, 1), data: rawMvtPayload }],
  }))

  const rawReader = await PMTilesReader.open(rawPath)
  try {
    assert.deepEqual(await rawReader.getMetadata(), {})
    const tile = await rawReader.getTile(2, 2, 1)
    assert.equal(tile.tileType, PMTILES_TILE_TYPE.MVT)
    assert.equal(tile.compression, PMTILES_COMPRESSION.NONE)
    assert.deepEqual(tile.data, rawMvtPayload)
  } finally {
    await rawReader.close()
  }
})

// --- real Mapterhorn PMTiles archive tests ----------------------------------------------

const CACHE_DIR = join(homedir(), '.cache', 'minnex-study-packs', 'mapterhorn')
const Z5_PATH = join(CACHE_DIR, 'world-terrain-relief-z5.pmtiles')
const Z6_PATH = join(CACHE_DIR, 'world-terrain-relief-z6.pmtiles')

function fileExists(path) {
  try {
    accessSync(path)
    return true
  } catch {
    return false
  }
}

test('PMTilesReader reads real extracted Mapterhorn z5 and z6 archives byte-accurately', {
  skip: !(fileExists(Z5_PATH) && fileExists(Z6_PATH)),
}, async () => {
  // Verify z6 Default pack
  const z6 = await PMTilesReader.open(Z6_PATH)
  try {
    assert.equal(z6.header.specVersion, 3)
    assert.equal(z6.header.tileType, PMTILES_TILE_TYPE.WEBP)
    assert.equal(z6.header.tileCompression, PMTILES_COMPRESSION.NONE)
    assert.equal(z6.header.minZoom, 0)
    assert.equal(z6.header.maxZoom, 6)
    assert.equal(z6.header.numTileEntries, 3534)

    const meta = await z6.getMetadata()
    assert.match(meta.attribution, /Mapterhorn/)

    // Alps (6/33/22), Himalayas (6/47/26), Norway (6/33/17), World (0/0/0)
    const alps = await z6.getTile(6, 33, 22)
    assert.ok(alps && alps.data.toString('ascii', 0, 4) === 'RIFF' && alps.data.toString('ascii', 8, 12) === 'WEBP')
    assert.equal(alps.data.length, 264_572)
    assert.equal(
      createHash('sha256').update(alps.data).digest('hex'),
      'a476b42cf02166e5604e311cfdd5d8d15313da9639bffffbff52e4c3a930f48a',
    )

    const himalayas = await z6.getTile(6, 47, 26)
    assert.ok(himalayas && himalayas.data.length > 100_000)

    const norway = await z6.getTile(6, 33, 17)
    assert.ok(norway && norway.data.length > 50_000)

    const world = await z6.getTile(0, 0, 0)
    assert.ok(world && world.data.length === 121_656)

    // Omitted open-ocean tile (South Pacific 6/8/38)
    assert.equal(await z6.getTile(6, 8, 38), null)
    // Zoom beyond maxZoom returns null
    assert.equal(await z6.getTile(7, 66, 44), null)
  } finally {
    await z6.close()
  }

  // Verify z5 Low pack
  const z5 = await PMTilesReader.open(Z5_PATH)
  try {
    assert.equal(z5.header.specVersion, 3)
    assert.equal(z5.header.tileType, PMTILES_TILE_TYPE.WEBP)
    assert.equal(z5.header.minZoom, 0)
    assert.equal(z5.header.maxZoom, 5)
    assert.equal(z5.header.numTileEntries, 1037)
    const alpsZ5 = await z5.getTile(5, 16, 11)
    assert.ok(alpsZ5 && alpsZ5.data.toString('ascii', 8, 12) === 'WEBP' && alpsZ5.data.length > 50_000)
    assert.equal(await z5.getTile(5, 4, 19), null)
  } finally {
    await z5.close()
  }
})
