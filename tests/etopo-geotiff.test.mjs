import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deflateSync } from 'node:zlib'

import {
  decodeFloatingPointPredictor,
  ETOPO_2022_SURFACE_CONTRACT,
  openEtopoGeoTiff,
} from '../server/atlas/world/etopo-geotiff.mjs'

test('floating-point predictor decoding restores byte-shuffled float32 rows', () => {
  const expected = [10, 20.5, -3.25, 0, 1_234.5, -99_999, 8, 9]
  const predicted = encodeFloatingPointPredictor(expected, 4, 2)
  assert.deepEqual([...decodeFloatingPointPredictor(predicted, 4, 2)], expected)
  assert.throws(() => decodeFloatingPointPredictor(predicted.subarray(1), 4, 2), /byte count/)
})

test('the restricted reader samples a pinned tiled GeoTIFF and fails closed on its source contract', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'memex-etopo-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const fixturePath = path.join(directory, 'restricted-etopo.tif')
  const values = [10, 20, 30, 40, 5, 15, 25, -99_999]
  const bytes = makeTiledGeoTiff(values, 4, 2)
  await writeFile(fixturePath, bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const contract = {
    ...ETOPO_2022_SURFACE_CONTRACT,
    width: 4,
    height: 2,
    tileWidth: 4,
    tileHeight: 2,
    pixelScale: 0.5,
  }
  const source = await openEtopoGeoTiff(fixturePath, {
    contract,
    expectedBytes: bytes.length,
    expectedSha256: sha256,
    cacheTiles: 1,
  })
  context.after(() => source.close())

  assert.equal(await source.elevation(-179.75, 89.75), 10)
  assert.equal(await source.elevation(-178.25, 89.25), null)
  assert.equal(await source.elevation(180, 89.75), 10, 'the antimeridian has one canonical owner')
  const terrain = await source.terrain(-179.25, 89.25)
  assert.equal(terrain.elevation, 15)
  assert.ok(Number.isFinite(terrain.slope) && terrain.slope > 0)
  assert.ok(Number.isFinite(terrain.aspect))
  assert.equal(source.cache.size, 1)

  await assert.rejects(
    openEtopoGeoTiff(fixturePath, { contract, expectedBytes: bytes.length + 1 }),
    /byte count changed/,
  )
  await assert.rejects(
    openEtopoGeoTiff(fixturePath, { contract, expectedSha256: '0'.repeat(64) }),
    /SHA-256 changed/,
  )
  await assert.rejects(
    openEtopoGeoTiff(fixturePath, { contract: { ...contract, horizontalEpsg: 3857 } }),
    /horizontal CRS changed/,
  )
})

const authenticPath = process.env.MEMEX_ETOPO_2022_PATH
test('the pinned authentic ETOPO 2022 surface artifact exposes plausible worldwide terrain', {
  skip: !authenticPath,
  timeout: 120_000,
}, async (context) => {
  const source = await openEtopoGeoTiff(authenticPath, {
    expectedBytes: Number(process.env.MEMEX_ETOPO_2022_BYTES),
    expectedSha256: process.env.MEMEX_ETOPO_2022_SHA256,
  })
  context.after(() => source.close())
  const everest = await source.terrain(86.925, 27.9881)
  const deadSea = await source.elevation(35.5, 31.5)
  const pacific = await source.elevation(-150, 0)
  assert.ok(everest.elevation > 8_000 && everest.elevation < 9_000)
  assert.ok(deadSea < 0 && deadSea > -1_000)
  assert.ok(pacific < -3_000 && pacific > -10_000)
})

function encodeFloatingPointPredictor(values, width, height) {
  const bytesPerSample = 4
  const rowBytes = width * bytesPerSample
  const result = Buffer.alloc(rowBytes * height)
  const sample = Buffer.allocUnsafe(bytesPerSample)
  for (let y = 0; y < height; y += 1) {
    const row = result.subarray(y * rowBytes, (y + 1) * rowBytes)
    for (let x = 0; x < width; x += 1) {
      sample.writeFloatBE(values[y * width + x], 0)
      for (let plane = 0; plane < bytesPerSample; plane += 1) row[plane * width + x] = sample[plane]
    }
    for (let offset = rowBytes - 1; offset > 0; offset -= 1) row[offset] = (row[offset] - row[offset - 1]) & 0xff
  }
  return result
}

function makeTiledGeoTiff(values, width, height) {
  const compressed = deflateSync(encodeFloatingPointPredictor(values, width, height))
  const descriptors = [
    entry(256, 4, longs(width)),
    entry(257, 4, longs(height)),
    entry(258, 3, shorts(32)),
    entry(259, 3, shorts(8)),
    entry(277, 3, shorts(1)),
    entry(284, 3, shorts(1)),
    entry(317, 3, shorts(3)),
    entry(322, 4, longs(width)),
    entry(323, 4, longs(height)),
    entry(324, 4, longs(0)),
    entry(325, 4, longs(compressed.length)),
    entry(339, 3, shorts(3)),
    entry(33_550, 12, doubles(0.5, 0.5, 0)),
    entry(33_922, 12, doubles(0, 0, 0, -180, 90, 0)),
    entry(34_735, 3, shorts(
      1, 1, 0, 3,
      1024, 0, 1, 2,
      1025, 0, 1, 1,
      2048, 0, 1, 4326,
    )),
    entry(42_113, 2, Buffer.from('-99999\0', 'ascii')),
  ].sort((left, right) => left.tag - right.tag)

  let cursor = align2(8 + 2 + descriptors.length * 12 + 4)
  for (const descriptor of descriptors) {
    if (descriptor.data.length <= 4) continue
    descriptor.offset = cursor
    cursor = align2(cursor + descriptor.data.length)
  }
  const tileOffset = cursor
  descriptors.find((descriptor) => descriptor.tag === 324).data = longs(tileOffset)
  const result = Buffer.alloc(tileOffset + compressed.length)
  result.write('II', 0, 'ascii')
  result.writeUInt16LE(42, 2)
  result.writeUInt32LE(8, 4)
  result.writeUInt16LE(descriptors.length, 8)
  for (let index = 0; index < descriptors.length; index += 1) {
    const descriptor = descriptors[index]
    const offset = 10 + index * 12
    result.writeUInt16LE(descriptor.tag, offset)
    result.writeUInt16LE(descriptor.type, offset + 2)
    result.writeUInt32LE(descriptor.count, offset + 4)
    if (descriptor.data.length <= 4) descriptor.data.copy(result, offset + 8)
    else {
      result.writeUInt32LE(descriptor.offset, offset + 8)
      descriptor.data.copy(result, descriptor.offset)
    }
  }
  result.writeUInt32LE(0, 10 + descriptors.length * 12)
  compressed.copy(result, tileOffset)
  return result
}

function entry(tag, type, data) {
  const unitBytes = { 2: 1, 3: 2, 4: 4, 12: 8 }[type]
  return { tag, type, data, count: data.length / unitBytes, offset: null }
}

function shorts(...values) {
  const buffer = Buffer.alloc(values.length * 2)
  values.forEach((value, index) => buffer.writeUInt16LE(value, index * 2))
  return buffer
}

function longs(...values) {
  const buffer = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => buffer.writeUInt32LE(value, index * 4))
  return buffer
}

function doubles(...values) {
  const buffer = Buffer.alloc(values.length * 8)
  values.forEach((value, index) => buffer.writeDoubleLE(value, index * 8))
  return buffer
}

function align2(value) {
  return value + value % 2
}
