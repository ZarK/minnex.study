// Where the world map's lettering comes from. The installed OpenHistorical lettering keeps
// coming from the local server; the city and place names are set in Literata, the serif the
// app already ships for reading, drawn into MapLibre's glyph format right here in the browser
// (glyph-sdf.ts). Both arrive through one glyph URL, so the style needs no second source and
// the map stays fully offline.

import { stringFromCodePoints } from '../../../domain/array-safe.ts'
import { apiUrl } from '../../../resources/api-url.ts'
import { GLYPH_BORDER, GLYPH_SIZE, coverageToDistanceField, encodeGlyphRange, glyphRangeCodePoints, type EncodedGlyph } from './glyph-sdf'

export const MAP_GLYPHS_PROTOCOL = 'minnex-glyphs'
const LEGACY_MAP_GLYPHS_PROTOCOL = 'memex-glyphs'
export const MAP_GLYPHS_URL = `${MAP_GLYPHS_PROTOCOL}://{fontstack}/{range}`

// The Copperplate names: semibold for capitals and cities, regular for towns and places.
export const MAP_SERIF_SEMIBOLD = 'Literata Map SemiBold'
export const MAP_SERIF_REGULAR = 'Literata Map Regular'
const SERIF_WEIGHTS: Readonly<Record<string, number>> = {
  [MAP_SERIF_SEMIBOLD]: 600,
  [MAP_SERIF_REGULAR]: 400,
}
// The family the app's own stylesheet loads from its bundled files (styles.css).
const SERIF_FAMILY = '"Literata Variable", Literata, Georgia, serif'

// The server's glyphs place a glyph's top this far below the line's origin, in pixels of the
// 24 px glyph, minus its height above the baseline. The browser-drawn glyphs use the same
// baseline, so a serif name sits where an OpenHistorical one would.
const SERVER_BASELINE = 26

const generated = new Map<string, Promise<Uint8Array>>()
// Glyphs drawn between two breaks, so drawing a range never holds up the map's frames.
const GLYPHS_PER_SLICE = 24

function nextSlice(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0) })
}

function serverGlyphsUrl(fontstack: string, range: string): string {
  return apiUrl(`/api/atlas/world/glyphs/${encodeURIComponent(fontstack)}/${range}.pbf`)
}

function parseGlyphsUrl(url: string): { fontstack: string; range: string } | null {
  const prefix = url.startsWith(`${MAP_GLYPHS_PROTOCOL}://`)
    ? `${MAP_GLYPHS_PROTOCOL}://`
    : url.startsWith(`${LEGACY_MAP_GLYPHS_PROTOCOL}://`)
      ? `${LEGACY_MAP_GLYPHS_PROTOCOL}://`
      : null
  if (!prefix) return null
  const rest = url.slice(prefix.length)
  const slash = rest.lastIndexOf('/')
  if (slash <= 0) return null
  try {
    return { fontstack: decodeURIComponent(rest.slice(0, slash)), range: rest.slice(slash + 1).replace(/\.pbf$/, '') }
  } catch {
    return null
  }
}

function drawableCodePoint(codePoint: number): boolean {
  if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return false
  return codePoint < 0xd800 || codePoint > 0xdfff
}

async function serifGlyphRange(fontstack: string, range: string, weight: number): Promise<Uint8Array> {
  const span = glyphRangeCodePoints(range)
  if (!span) return encodeGlyphRange(fontstack, range, [])
  const codePoints: number[] = []
  for (let codePoint = span.start; codePoint <= span.end; codePoint += 1) {
    if (drawableCodePoint(codePoint)) codePoints.push(codePoint)
  }
  const font = `${weight} ${GLYPH_SIZE}px ${SERIF_FAMILY}`
  // Loads only the subsets of the bundled font this range needs; without them the browser's
  // own serif draws the glyphs, so the names still show.
  try {
    await document.fonts.load(font, stringFromCodePoints(codePoints))
  } catch {
    // The fallback serif draws the range.
  }
  const canvas = document.createElement('canvas')
  canvas.width = GLYPH_SIZE * 3
  canvas.height = GLYPH_SIZE * 3
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return encodeGlyphRange(fontstack, range, [])
  context.font = font
  context.textBaseline = 'alphabetic'
  context.textAlign = 'left'
  context.fillStyle = '#000'
  const room = canvas.width - 2 * GLYPH_BORDER
  const glyphs: EncodedGlyph[] = []
  for (const [index, codePoint] of codePoints.entries()) {
    if (index > 0 && index % GLYPHS_PER_SLICE === 0) await nextSlice()
    const character = String.fromCodePoint(codePoint)
    const metrics = context.measureText(character)
    const advance = Math.max(0, Math.round(metrics.width))
    const ascent = Math.ceil(metrics.actualBoundingBoxAscent)
    const descent = Math.ceil(metrics.actualBoundingBoxDescent)
    const leftExtent = Math.ceil(metrics.actualBoundingBoxLeft)
    const rightExtent = Math.ceil(metrics.actualBoundingBoxRight)
    const width = Math.min(room, Math.max(0, leftExtent + rightExtent))
    const height = Math.min(room, Math.max(0, ascent + descent))
    if (width === 0 || height === 0) {
      glyphs.push({ id: codePoint, bitmap: new Uint8Array(0), width: 0, height: 0, left: 0, top: -SERVER_BASELINE, advance })
      continue
    }
    const boxWidth = width + 2 * GLYPH_BORDER
    const boxHeight = height + 2 * GLYPH_BORDER
    context.clearRect(0, 0, boxWidth, boxHeight)
    context.fillText(character, GLYPH_BORDER + leftExtent, GLYPH_BORDER + ascent)
    const pixels = context.getImageData(0, 0, boxWidth, boxHeight).data
    const coverage = new Float32Array(boxWidth * boxHeight)
    for (let index = 0; index < coverage.length; index += 1) coverage[index] = pixels[index * 4 + 3] / 255
    glyphs.push({
      id: codePoint,
      bitmap: coverageToDistanceField(coverage, boxWidth, boxHeight),
      width,
      height,
      left: -leftExtent,
      top: ascent - SERVER_BASELINE,
      advance,
    })
  }
  return encodeGlyphRange(fontstack, range, glyphs)
}

async function fetchServerGlyphs(fontstack: string, range: string, signal: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(serverGlyphsUrl(fontstack, range), { signal })
  if (!response.ok) throw new Error(`The map lettering ${range} could not be read (HTTP ${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

export async function loadMapGlyphs(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const request = parseGlyphsUrl(url)
  if (!request) throw new Error('That map lettering is not available.')
  const weight = SERIF_WEIGHTS[request.fontstack]
  let bytes: Uint8Array
  if (weight === undefined) {
    bytes = await fetchServerGlyphs(request.fontstack, request.range, signal)
  } else {
    const key = `${request.fontstack}|${request.range}`
    let pending = generated.get(key)
    if (!pending) {
      pending = serifGlyphRange(request.fontstack, request.range, weight)
      generated.set(key, pending)
      pending.catch(() => { if (generated.get(key) === pending) generated.delete(key) })
    }
    bytes = await pending
  }
  // A fresh buffer each time: MapLibre may hand it to a worker.
  return bytes.slice().buffer
}

type AddProtocol = (
  protocol: string,
  load: (parameters: { url: string }, abortController: AbortController) => Promise<{ data: ArrayBuffer }>,
) => void

let registered = false

export function registerMapGlyphs(addProtocol: AddProtocol): void {
  if (registered) return
  registered = true
  const handler = async (parameters: { url: string }, abortController: AbortController) => ({
    data: await loadMapGlyphs(parameters.url, abortController.signal),
  })
  addProtocol(MAP_GLYPHS_PROTOCOL, handler)
  addProtocol(LEGACY_MAP_GLYPHS_PROTOCOL, handler)
}
