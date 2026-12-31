// The map's own serif lettering, drawn in the browser: Literata, which the app already ships
// for reading, turned into the signed-distance glyphs MapLibre draws text with. MapLibre asks
// for glyphs in ranges of 256 code points as protocol buffers (one fontstack with its glyphs);
// map-glyphs.ts rasterizes each glyph on a canvas and this module turns the coverage into a
// distance field and the range into those bytes. Nothing is fetched and nothing is installed.
//
// Kept free of browser and other dependencies so tests can import it under Node's type stripping.

// MapLibre's glyph format: 24 px glyphs with a 3 px border, the edge of the shape at 192 of 255
// and one eighth of the range per pixel either side (a radius of 8 px, cut off a quarter in).
export const GLYPH_SIZE = 24
export const GLYPH_BORDER = 3
export const GLYPH_RADIUS = 8
export const GLYPH_CUTOFF = 0.25

export interface EncodedGlyph {
  id: number
  // (width + 2 * border) x (height + 2 * border) distance values, row by row.
  bitmap: Uint8Array
  width: number
  height: number
  left: number
  top: number
  advance: number
}

const INFINITE = 1e20

// One pass of the exact squared Euclidean distance transform over a line of samples
// (Felzenszwalb and Huttenlocher, "Distance Transforms of Sampled Functions", 2012).
function transformLine(
  grid: Float64Array,
  offset: number,
  stride: number,
  length: number,
  values: Float64Array,
  parabolas: Uint16Array,
  boundaries: Float64Array,
): void {
  for (let index = 0; index < length; index += 1) values[index] = grid[offset + index * stride]
  parabolas[0] = 0
  boundaries[0] = -INFINITE
  boundaries[1] = INFINITE
  let rightmost = 0
  for (let index = 1; index < length; index += 1) {
    let intersection: number
    do {
      const vertex = parabolas[rightmost]
      intersection = (values[index] - values[vertex] + index * index - vertex * vertex) / (2 * index - 2 * vertex)
      if (intersection <= boundaries[rightmost]) rightmost -= 1
      else break
    } while (rightmost >= 0)
    rightmost += 1
    parabolas[rightmost] = index
    boundaries[rightmost] = intersection
    boundaries[rightmost + 1] = INFINITE
  }
  let segment = 0
  for (let index = 0; index < length; index += 1) {
    while (boundaries[segment + 1] < index) segment += 1
    const vertex = parabolas[segment]
    grid[offset + index * stride] = (index - vertex) * (index - vertex) + values[vertex]
  }
}

function transformGrid(grid: Float64Array, width: number, height: number): void {
  const longest = Math.max(width, height)
  const values = new Float64Array(longest)
  const parabolas = new Uint16Array(longest)
  const boundaries = new Float64Array(longest + 1)
  for (let x = 0; x < width; x += 1) transformLine(grid, x, width, height, values, parabolas, boundaries)
  for (let y = 0; y < height; y += 1) transformLine(grid, y * width, 1, width, values, parabolas, boundaries)
}

// Turns a glyph's coverage (0 to 1 for every pixel of a width x height box that already holds
// the border around the shape) into MapLibre's distance values. Partly covered pixels place the
// edge inside the pixel, so curves stay smooth at small sizes.
export function coverageToDistanceField(coverage: ArrayLike<number>, width: number, height: number): Uint8Array {
  const size = width * height
  const outside = new Float64Array(size)
  const inside = new Float64Array(size)
  for (let index = 0; index < size; index += 1) {
    const value = Math.min(1, Math.max(0, coverage[index] ?? 0))
    if (value >= 1) {
      outside[index] = 0
      inside[index] = INFINITE
    } else if (value <= 0) {
      outside[index] = INFINITE
      inside[index] = 0
    } else {
      outside[index] = Math.max(0, 0.5 - value) ** 2
      inside[index] = Math.max(0, value - 0.5) ** 2
    }
  }
  transformGrid(outside, width, height)
  transformGrid(inside, width, height)
  const field = new Uint8Array(size)
  for (let index = 0; index < size; index += 1) {
    const distance = Math.sqrt(outside[index]) - Math.sqrt(inside[index])
    field[index] = Math.round(Math.min(255, Math.max(0, 255 - 255 * (distance / GLYPH_RADIUS + GLYPH_CUTOFF))))
  }
  return field
}

// ---- Protocol buffer encoding (MapLibre's glyphs.proto) -----------------------------------

class ProtobufWriter {
  private bytes: number[] = []

  varint(value: number): void {
    let remaining = Math.max(0, Math.floor(value))
    while (remaining >= 0x80) {
      this.bytes.push((remaining & 0x7f) | 0x80)
      remaining = Math.floor(remaining / 128)
    }
    this.bytes.push(remaining)
  }

  key(field: number, wireType: number): void {
    this.varint(field * 8 + wireType)
  }

  uint(field: number, value: number): void {
    this.key(field, 0)
    this.varint(value)
  }

  sint(field: number, value: number): void {
    const integer = Math.round(value)
    this.key(field, 0)
    this.varint(integer >= 0 ? integer * 2 : -integer * 2 - 1)
  }

  bytesField(field: number, value: ArrayLike<number>): void {
    this.key(field, 2)
    this.varint(value.length)
    for (let index = 0; index < value.length; index += 1) this.bytes.push(value[index])
  }

  text(field: number, value: string): void {
    this.bytesField(field, new TextEncoder().encode(value))
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes)
  }
}

export function encodeGlyphRange(fontstack: string, range: string, glyphs: readonly EncodedGlyph[]): Uint8Array {
  const stack = new ProtobufWriter()
  stack.text(1, fontstack)
  stack.text(2, range)
  for (const glyph of glyphs) {
    const message = new ProtobufWriter()
    message.uint(1, glyph.id)
    if (glyph.bitmap.length > 0) message.bytesField(2, glyph.bitmap)
    message.uint(3, glyph.width)
    message.uint(4, glyph.height)
    message.sint(5, glyph.left)
    message.sint(6, glyph.top)
    message.uint(7, glyph.advance)
    stack.bytesField(3, message.finish())
  }
  const root = new ProtobufWriter()
  root.bytesField(1, stack.finish())
  return root.finish()
}

// A glyph range as MapLibre names it ("256-511"): 256 code points from a multiple of 256.
export function glyphRangeCodePoints(range: string): { start: number; end: number } | null {
  const match = /^(\d{1,5})-(\d{1,5})$/.exec(range)
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  if (start % 256 !== 0 || end !== start + 255 || end > 0xffff) return null
  return { start, end }
}
