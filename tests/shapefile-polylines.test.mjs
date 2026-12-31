import assert from 'node:assert/strict'
import test from 'node:test'

import {
  iterateShapefilePolylines,
  parseShapefilePolylines,
} from '../server/atlas/world/shapefile.mjs'

test('the restricted shapefile reader preserves every polyline part and point', () => {
  const bytes = polylineShapefile([
    [[10, 20], [11, 21], [12, 20]],
    [[30, -5], [31, -4]],
  ])
  const expected = [{
    recordNumber: 1,
    parts: [
      [[10, 20], [11, 21], [12, 20]],
      [[30, -5], [31, -4]],
    ],
  }]
  assert.deepEqual(parseShapefilePolylines(bytes), expected)
  assert.deepEqual([...iterateShapefilePolylines(bytes)], expected)

  const badMagic = Buffer.from(bytes)
  badMagic.writeInt32BE(0, 0)
  assert.throws(() => parseShapefilePolylines(badMagic), /SHAPEFILE_BAD_MAGIC/)

  const polygonHeader = Buffer.from(bytes)
  polygonHeader.writeInt32LE(5, 32)
  assert.throws(() => parseShapefilePolylines(polygonHeader), /SHAPEFILE_UNSUPPORTED_TYPE_5/)
})

function polylineShapefile(parts) {
  const points = parts.flat()
  const contentBytes = 44 + parts.length * 4 + points.length * 16
  const bytes = Buffer.alloc(100 + 8 + contentBytes)
  bytes.writeInt32BE(9994, 0)
  bytes.writeInt32BE(bytes.length / 2, 24)
  bytes.writeInt32LE(1000, 28)
  bytes.writeInt32LE(3, 32)
  bytes.writeInt32BE(1, 100)
  bytes.writeInt32BE(contentBytes / 2, 104)
  const content = 108
  bytes.writeInt32LE(3, content)
  const longitudes = points.map(([longitude]) => longitude)
  const latitudes = points.map(([, latitude]) => latitude)
  bytes.writeDoubleLE(Math.min(...longitudes), content + 4)
  bytes.writeDoubleLE(Math.min(...latitudes), content + 12)
  bytes.writeDoubleLE(Math.max(...longitudes), content + 20)
  bytes.writeDoubleLE(Math.max(...latitudes), content + 28)
  bytes.writeInt32LE(parts.length, content + 36)
  bytes.writeInt32LE(points.length, content + 40)
  let pointOffset = 0
  for (let part = 0; part < parts.length; part += 1) {
    bytes.writeInt32LE(pointOffset, content + 44 + part * 4)
    pointOffset += parts[part].length
  }
  const pointsStart = content + 44 + parts.length * 4
  for (let point = 0; point < points.length; point += 1) {
    bytes.writeDoubleLE(points[point][0], pointsStart + point * 16)
    bytes.writeDoubleLE(points[point][1], pointsStart + point * 16 + 8)
  }
  return bytes
}
