// The map's serif lettering, drawn in the browser (glyph-sdf.ts): a glyph's coverage turned into
// the distance field MapLibre reads, and a range of glyphs written as the protocol buffer
// MapLibre asks for. The decoder here reads the same fields MapLibre's own parser reads
// (parse_glyph_pbf.ts: fontstack 1, glyph 3; id 1, bitmap 2, width 3, height 4, left 5 as a
// zigzag integer, top 6 as a zigzag integer, advance 7).

import assert from 'node:assert/strict'
import test from 'node:test'

const {
  GLYPH_BORDER,
  coverageToDistanceField,
  encodeGlyphRange,
  glyphRangeCodePoints,
} = await import('../src/components/atlas/world/glyph-sdf.ts')

function readVarint(bytes, cursor) {
  let value = 0
  let shift = 0
  for (;;) {
    const byte = bytes[cursor.offset++]
    value += (byte & 0x7f) * 2 ** shift
    if (byte < 0x80) return value
    shift += 7
  }
}

function readMessage(bytes, start = 0, end = bytes.length) {
  const fields = []
  const cursor = { offset: start }
  while (cursor.offset < end) {
    const key = readVarint(bytes, cursor)
    const field = Math.floor(key / 8)
    const wireType = key % 8
    if (wireType === 0) fields.push({ field, value: readVarint(bytes, cursor) })
    else if (wireType === 2) {
      const length = readVarint(bytes, cursor)
      fields.push({ field, bytes: bytes.subarray(cursor.offset, cursor.offset + length) })
      cursor.offset += length
    } else throw new Error(`unexpected wire type ${wireType}`)
  }
  return fields
}

const zigzag = (value) => (value % 2 === 0 ? value / 2 : -(value + 1) / 2)

test('a range of glyphs is the protocol buffer MapLibre reads', () => {
  const bitmap = Uint8Array.from({ length: (2 + 2 * GLYPH_BORDER) * (3 + 2 * GLYPH_BORDER) }, (_, index) => index % 256)
  const bytes = encodeGlyphRange('Literata Map SemiBold', '0-255', [
    { id: 72, bitmap, width: 2, height: 3, left: 1, top: -9, advance: 17 },
    { id: 32, bitmap: new Uint8Array(0), width: 0, height: 0, left: 0, top: -26, advance: 6 },
  ])
  const [stack] = readMessage(bytes)
  assert.equal(stack.field, 1)
  const stackFields = readMessage(stack.bytes)
  assert.equal(new TextDecoder().decode(stackFields.find((entry) => entry.field === 1).bytes), 'Literata Map SemiBold')
  assert.equal(new TextDecoder().decode(stackFields.find((entry) => entry.field === 2).bytes), '0-255')
  const glyphs = stackFields.filter((entry) => entry.field === 3).map((entry) => {
    const glyph = {}
    for (const field of readMessage(entry.bytes)) {
      if (field.field === 1) glyph.id = field.value
      if (field.field === 2) glyph.bitmap = [...field.bytes]
      if (field.field === 3) glyph.width = field.value
      if (field.field === 4) glyph.height = field.value
      if (field.field === 5) glyph.left = zigzag(field.value)
      if (field.field === 6) glyph.top = zigzag(field.value)
      if (field.field === 7) glyph.advance = field.value
    }
    return glyph
  })
  assert.deepEqual(glyphs[0], { id: 72, bitmap: [...bitmap], width: 2, height: 3, left: 1, top: -9, advance: 17 })
  // A space draws nothing and only moves the pen.
  assert.deepEqual(glyphs[1], { id: 32, width: 0, height: 0, left: 0, top: -26, advance: 6 })
})

test('coverage becomes a distance field with the edge at 192 and an eighth of the range per pixel', () => {
  // A solid 6 x 6 square inside a 3 px border either side.
  const size = 12
  const coverage = new Float32Array(size * size)
  for (let y = 3; y < 9; y += 1) for (let x = 3; x < 9; x += 1) coverage[y * size + x] = 1
  const field = coverageToDistanceField(coverage, size, size)
  const at = (x, y) => field[y * size + x]
  // Inside the shape, at its edge pixels, and stepping out from it.
  assert.ok(at(5, 5) > 192, 'the inside is above the edge value')
  // The edge lies between the last covered pixel and the first uncovered one.
  assert.ok(Math.abs((at(3, 5) + at(2, 5)) / 2 - 192) <= 2, `the edge ${at(3, 5)}/${at(2, 5)} straddles 192`)
  const steps = [at(2, 5), at(1, 5), at(0, 5)]
  for (let index = 1; index < steps.length; index += 1) assert.ok(Math.abs(steps[index - 1] - steps[index] - 32) <= 2, `one pixel out loses an eighth: ${steps}`)
  // A half-covered pixel puts the edge inside that pixel.
  const half = new Float32Array(size * size).fill(0)
  for (let y = 0; y < size; y += 1) { for (let x = 0; x < 6; x += 1) half[y * size + x] = 1; half[y * size + 6] = 0.5 }
  assert.ok(Math.abs(coverageToDistanceField(half, size, size)[5 * size + 6] - 191) <= 2)
})

test('only MapLibre\'s own ranges are read: 256 code points from a multiple of 256', () => {
  assert.deepEqual(glyphRangeCodePoints('0-255'), { start: 0, end: 255 })
  assert.deepEqual(glyphRangeCodePoints('7680-7935'), { start: 7680, end: 7935 })
  for (const range of ['0-256', '10-265', '65536-65791', 'abc', '']) assert.equal(glyphRangeCodePoints(range), null)
})
