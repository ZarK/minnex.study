// Dependency-free Mapbox Vector Tile (MVT) decoder + OpenHistoricalMap (OHM) live-layer helper
// (spec/issue #4, AC1-2: live OHM vector-tile rendering, no npm deps). MVT is a well-specified
// protobuf format (github.com/mapbox/vector-tile-spec) layered on top of the generic protobuf
// wire format -- this file implements just enough of both to read one: varint/zigzag/
// length-delimited field parsing, then the Tile -> Layer -> Feature -> geometry-command structure
// MVT defines on top of it. It also provides the viewport -> tile-set -> fetch -> decode ->
// time-filter -> lon/lat pipeline a Canvas2D map can drive, and the one Canvas2D draw call that
// renders the result. Kept intentionally small: this is a reader for one format, not a general
// protobuf/vector-tile library.

import type { LonLat } from '../../domain/atlas'
import { lonLatToWorld, worldToLonLat, worldToScreen, screenToWorld, type ViewTransform } from './mercator'
import { ohmCategory, ohmFeatureName, OHM_POINT_MIN_SCALE } from './ohm-style'

// ---------------------------------------------------------------------------------------------
// Generic protobuf wire format (varint, zigzag, length-delimited, fixed32/64). See
// https://protobuf.dev/programming-guides/encoding/ -- this is intentionally minimal: only the
// wire types MVT actually uses (0 varint, 1 fixed64, 2 length-delimited, 5 fixed32) are handled.
// ---------------------------------------------------------------------------------------------

const textDecoder = new TextDecoder()

// Sequential reader over a byte range. Node's TS type-stripping (used by `node --test` on this
// repo's .ts test files) doesn't support constructor parameter properties, so fields are declared
// and assigned explicitly rather than via `constructor(private bytes: Uint8Array)`.
class ProtoReader {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private pos: number

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.pos = 0
  }

  get done(): boolean {
    return this.pos >= this.bytes.length
  }

  // Protobuf varints are little-endian base-128, 7 payload bits per byte, continuation in the top
  // bit. Uses multiplication (not `<<`) to accumulate so values above 2^31 aren't truncated by
  // JS's 32-bit bitwise operators; MVT only ever varint-encodes values well under Number's exact
  // 2^53 integer range, so this stays exact.
  readVarint(): number {
    let result = 0
    let shift = 0
    for (;;) {
      const byte = this.bytes[this.pos]
      this.pos += 1
      result += (byte & 0x7f) * 2 ** shift
      if ((byte & 0x80) === 0) break
      shift += 7
    }
    return result
  }

  // A property int_value/sint_value/uint_value can span a full 64 bits (a negative int_value is
  // encoded as the 10-byte two's-complement 2^64-1 form), beyond Number's exact 2^53 range. This
  // reads the same varint into a BigInt so decodeValue can interpret it as a signed/unsigned 64-bit
  // integer correctly; the geometry/tag paths never need it (their varints are small).
  readVarintBig(): bigint {
    let result = 0n
    let shift = 0n
    for (;;) {
      const byte = this.bytes[this.pos]
      this.pos += 1
      result += BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) break
      shift += 7n
    }
    return result
  }

  readTag(): { field: number; wireType: number } {
    const tag = this.readVarint()
    return { field: tag >>> 3, wireType: tag & 0x7 }
  }

  readBytes(): Uint8Array {
    const length = this.readVarint()
    const slice = this.bytes.subarray(this.pos, this.pos + length)
    this.pos += length
    return slice
  }

  readString(): string {
    return textDecoder.decode(this.readBytes())
  }

  readFloat(): number {
    const value = this.view.getFloat32(this.pos, true)
    this.pos += 4
    return value
  }

  readDouble(): number {
    const value = this.view.getFloat64(this.pos, true)
    this.pos += 8
    return value
  }

  // Skips a field whose value the caller doesn't care about, per its wire type -- forward
  // compatibility with layer/feature/value fields this reader doesn't know about.
  skip(wireType: number): void {
    if (wireType === 0) this.readVarint()
    else if (wireType === 1) this.pos += 8
    else if (wireType === 2) this.pos += this.readVarint()
    else if (wireType === 5) this.pos += 4
    else throw new Error(`mvt: unsupported protobuf wire type ${wireType}`)
  }
}

// ZigZag decoding (protobuf sint32/sint64): maps unsigned varints back to signed integers so
// small negative numbers stay small on the wire. Used for geometry command deltas.
function zigzagDecode(value: number): number {
  return (value >>> 1) ^ -(value & 1)
}

// Reads a field that may be wire-type 2 (packed: one length-delimited run of consecutive
// varints) or wire-type 0 (unpacked: one varint per field occurrence, as some older encoders
// emit). MVT declares `tags` and `geometry` as packed repeated uint32, but accepting both keeps
// this reader tolerant of either encoding.
function readVarintRun(reader: ProtoReader, wireType: number): number[] {
  if (wireType === 2) {
    const packed = new ProtoReader(reader.readBytes())
    const values: number[] = []
    while (!packed.done) values.push(packed.readVarint())
    return values
  }
  if (wireType === 0) return [reader.readVarint()]
  reader.skip(wireType)
  return []
}

// ---------------------------------------------------------------------------------------------
// MVT structure: Tile { repeated Layer layers = 3 }, Layer { name=1, features=2 (repeated),
// keys=3 (repeated string), values=4 (repeated Value), extent=5 }, Feature { id=1, tags=2
// (packed uint32 key/value-index pairs), type=3 (GeomType enum), geometry=4 (packed uint32
// commands) }, Value { string_value=1, float_value=2, double_value=3, int_value=4, uint_value=5,
// sint_value=6, bool_value=7 }. GeomType: UNKNOWN=0, POINT=1, LINESTRING=2, POLYGON=3.
// ---------------------------------------------------------------------------------------------

export type MvtGeometryType = 1 | 2 | 3

export interface MvtFeature {
  geometryType: MvtGeometryType
  // Rings in tile-local 0..extent coordinates: one ring per LineString/Polygon-ring part, or a
  // single ring holding every point for a (Multi)Point feature. Not closed (the final point is
  // never a repeat of the first) -- callers that fill/stroke close the path themselves.
  geometry: number[][][]
  properties: Record<string, string | number | boolean>
}

export interface MvtLayer {
  extent: number
  features: readonly MvtFeature[]
  name: string
}

export interface MvtTile {
  layers: readonly MvtLayer[]
}

function decodeValue(bytes: Uint8Array): string | number | boolean {
  const reader = new ProtoReader(bytes)
  let value: string | number | boolean = ''
  while (!reader.done) {
    const { field, wireType } = reader.readTag()
    if (field === 1) value = reader.readString() // string_value
    else if (field === 2) value = reader.readFloat() // float_value (fixed32)
    else if (field === 3) value = reader.readDouble() // double_value (fixed64)
    else if (field === 4) value = Number(BigInt.asIntN(64, reader.readVarintBig())) // int_value (signed 64-bit)
    else if (field === 5) value = Number(reader.readVarintBig()) // uint_value
    else if (field === 6) { const raw = reader.readVarintBig(); value = Number((raw >> 1n) ^ -(raw & 1n)) } // sint_value (64-bit zigzag)
    else if (field === 7) value = reader.readVarint() !== 0 // bool_value
    else reader.skip(wireType)
  }
  return value
}

// Decodes the MoveTo/LineTo/ClosePath command stream into rings. Command integers pack a command
// id (low 3 bits: 1 MoveTo, 2 LineTo, 7 ClosePath) and a repeat count (remaining bits); MoveTo and
// LineTo are each followed by that many zigzag-delta (dx, dy) parameter pairs, applied
// cumulatively to a running cursor (spec: coordinates are always deltas from the previous point,
// tile-local, starting at (0,0)). For non-point geometries, every MoveTo starts a new ring; for
// point geometries a single MoveTo run (possibly with count > 1) is a multipoint sharing one ring.
function decodeGeometryCommands(commands: readonly number[], geometryType: number): number[][][] {
  const rings: number[][][] = []
  let ring: number[][] = []
  let x = 0
  let y = 0
  let index = 0
  while (index < commands.length) {
    const commandInteger = commands[index]
    index += 1
    const commandId = commandInteger & 0x7
    const count = commandInteger >>> 3
    if (commandId === 1 || commandId === 2) {
      // MoveTo (1) or LineTo (2): count coordinate pairs follow.
      for (let step = 0; step < count; step += 1) {
        const dx = zigzagDecode(commands[index])
        const dy = zigzagDecode(commands[index + 1])
        index += 2
        x += dx
        y += dy
        if (commandId === 1 && geometryType !== 1) {
          if (ring.length > 0) rings.push(ring)
          ring = []
        }
        ring.push([x, y])
      }
    } else if (commandId === 7) {
      // ClosePath: ends the current ring (polygons only; no parameters).
      if (ring.length > 0) rings.push(ring)
      ring = []
    }
  }
  if (ring.length > 0) rings.push(ring)
  return rings
}

function decodeFeature(bytes: Uint8Array, keys: readonly string[], values: readonly (string | number | boolean)[]): MvtFeature | null {
  const reader = new ProtoReader(bytes)
  let geometryType = 0
  let tags: number[] = []
  let geometryCommands: number[] = []
  while (!reader.done) {
    const { field, wireType } = reader.readTag()
    if (field === 2) tags = tags.concat(readVarintRun(reader, wireType))
    else if (field === 3) geometryType = reader.readVarint()
    else if (field === 4) geometryCommands = geometryCommands.concat(readVarintRun(reader, wireType))
    else reader.skip(wireType)
  }
  if (geometryType !== 1 && geometryType !== 2 && geometryType !== 3) return null // UNKNOWN (0) or unrecognized

  const properties: Record<string, string | number | boolean> = {}
  for (let index = 0; index + 1 < tags.length; index += 2) {
    const key = keys[tags[index]]
    const value = values[tags[index + 1]]
    if (key !== undefined && value !== undefined) properties[key] = value
  }

  return { geometryType, geometry: decodeGeometryCommands(geometryCommands, geometryType), properties }
}

function decodeLayer(bytes: Uint8Array): MvtLayer {
  const reader = new ProtoReader(bytes)
  let name = ''
  let extent = 4096
  const keys: string[] = []
  const values: (string | number | boolean)[] = []
  const featureByteRuns: Uint8Array[] = []
  // Layer sub-fields can in principle arrive in any order, but real encoders always write
  // features (field 2) before the keys/values dictionaries (fields 3/4) they index into --
  // feature bytes are stashed and decoded only after the whole layer has been scanned, so the
  // dictionaries are always complete by the time a feature is actually decoded.
  while (!reader.done) {
    const { field, wireType } = reader.readTag()
    if (field === 1) name = reader.readString()
    else if (field === 2) featureByteRuns.push(reader.readBytes())
    else if (field === 3) keys.push(reader.readString())
    else if (field === 4) values.push(decodeValue(reader.readBytes()))
    else if (field === 5) extent = reader.readVarint()
    else reader.skip(wireType)
  }
  const features = featureByteRuns
    .map((featureBytes) => decodeFeature(featureBytes, keys, values))
    .filter((feature): feature is MvtFeature => feature !== null)
  return { name, extent, features }
}

// Decodes a raw MVT tile buffer (as returned by `Response.arrayBuffer()`) into layers of
// features with tile-local ring coordinates and plain-JS-typed properties.
export function decodeMvtTile(buffer: ArrayBuffer): MvtTile {
  const reader = new ProtoReader(new Uint8Array(buffer))
  const layers: MvtLayer[] = []
  while (!reader.done) {
    const { field, wireType } = reader.readTag()
    if (field === 3 && wireType === 2) layers.push(decodeLayer(reader.readBytes()))
    else reader.skip(wireType)
  }
  return { layers }
}

// ---------------------------------------------------------------------------------------------
// Viewport -> visible tile set, using the same Web Mercator world-space mercator.ts already
// projects every other layer through (world unit square, y=0 north).
// ---------------------------------------------------------------------------------------------

export interface TileKey {
  x: number
  y: number
  z: number
}

const MAX_TILES_PER_VIEWPORT = 48

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

// Picks an integer slippy-map tile zoom close to the map's continuous scale (mercator.ts's
// `scale` is pixels-per-world-unit; a standard z covers the world in 256 * 2^z pixels).
export function chooseTileZoom(view: ViewTransform, maxZoom = 15): number {
  const raw = Math.log2(view.scale / 256)
  if (!Number.isFinite(raw)) return 0
  return clampInt(Math.round(raw), 0, maxZoom)
}

// The z/x/y tiles covering the current viewport at the given zoom, capped at
// MAX_TILES_PER_VIEWPORT so a degenerate huge viewport/low zoom can never fire an unbounded
// number of fetches.
export function visibleTileKeys(view: ViewTransform, width: number, height: number, zoom: number): TileKey[] {
  if (width <= 0 || height <= 0 || zoom < 0) return []
  const topLeft = screenToWorld(0, 0, view, width, height)
  const bottomRight = screenToWorld(width, height, view, width, height)
  const tilesPerAxis = 2 ** zoom
  const minWorldX = clampInt(Math.min(topLeft.x, bottomRight.x) * tilesPerAxis, 0, tilesPerAxis - 1)
  const maxWorldX = clampInt(Math.max(topLeft.x, bottomRight.x) * tilesPerAxis, 0, tilesPerAxis - 1)
  const minWorldY = clampInt(Math.min(topLeft.y, bottomRight.y) * tilesPerAxis, 0, tilesPerAxis - 1)
  const maxWorldY = clampInt(Math.max(topLeft.y, bottomRight.y) * tilesPerAxis, 0, tilesPerAxis - 1)
  const minTileX = Math.floor(minWorldX)
  const maxTileX = Math.floor(maxWorldX)
  const minTileY = Math.floor(minWorldY)
  const maxTileY = Math.floor(maxWorldY)

  const tiles: TileKey[] = []
  for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
    for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
      if (tiles.length >= MAX_TILES_PER_VIEWPORT) return tiles
      tiles.push({ z: zoom, x: tileX, y: tileY })
    }
  }
  return tiles
}

export function tileUrl(template: string, tile: TileKey): string {
  return template.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y))
}

// Tile-local (0..extent) coordinates -> lon/lat, via the tile's world-space box and the same
// worldToLonLat mercator.ts uses for every other layer. MVT's tile-local y (down from the tile's
// top) matches mercator.ts's world y (down from the north clamp), so no axis flip is needed.
export function tileLocalToLonLat(localX: number, localY: number, extent: number, tile: TileKey): { lat: number; lon: number } {
  const tilesPerAxis = 2 ** tile.z
  const worldX = (tile.x + localX / extent) / tilesPerAxis
  const worldY = (tile.y + localY / extent) / tilesPerAxis
  return worldToLonLat({ x: worldX, y: worldY })
}

// ---------------------------------------------------------------------------------------------
// Time filtering: each OHM feature's start_decdate/end_decdate (decimal-year) properties, tested
// against the atlas's currently selected time window.
// ---------------------------------------------------------------------------------------------

export interface OhmTimeWindow {
  endYear?: number
  startYear?: number
}

function toDecimalYear(value: string | number | boolean | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

// No window (or a feature with neither date property) is always visible -- spec 4's "never
// invent, never hide honest data for lack of one" applies to absence of a selected time exactly
// as it does to absence of a location. A feature is excluded only when its own asserted
// start/end_decdate range provably does not overlap the requested window.
export function featureVisibleAtTime(properties: Record<string, string | number | boolean>, window?: OhmTimeWindow): boolean {
  if (!window || (window.startYear === undefined && window.endYear === undefined)) return true
  const start = toDecimalYear(properties.start_decdate)
  const end = toDecimalYear(properties.end_decdate)
  if (start === null && end === null) return true
  if (window.endYear !== undefined && start !== null && start > window.endYear) return false
  if (window.startYear !== undefined && end !== null && end < window.startYear) return false
  return true
}

// ---------------------------------------------------------------------------------------------
// Orchestration: viewport -> tile URLs -> fetch -> decode -> time-filter -> lon/lat rings.
// Deliberately stops at lon/lat rather than screen pixels -- the caller re-projects lon/lat to
// screen space at draw time from whatever `view` is current then, so a slow tile response can
// never paint at a stale pan/zoom position.
// ---------------------------------------------------------------------------------------------

export interface OhmFeature {
  geometryType: MvtGeometryType
  // The tileset vector-layer id this feature came from (e.g. 'water_lines',
  // 'land_ohm_lines') — the tiles' own kind assertion, and the styling/identification key.
  layer: string
  properties: Record<string, string | number | boolean>
  rings: readonly LonLat[][]
}

export interface LoadOhmTilesOptions {
  fetchImpl?: typeof fetch
  maxZoom?: number
  // Called once if every tile fetch/decode in this call failed (network error, non-OK response,
  // or a corrupt tile) -- never called for a request this call's own AbortSignal cancelled, since
  // that is a superseded fetch, not an honest tile-layer failure.
  onAllTilesFailed?: () => void
  signal?: AbortSignal
  tileTemplate: string
  timeWindow?: OhmTimeWindow
  view: ViewTransform
  viewportHeight: number
  viewportWidth: number
}

async function loadOneTile(tile: TileKey, tileTemplate: string, fetchImpl: typeof fetch, timeWindow: OhmTimeWindow | undefined, signal: AbortSignal | undefined): Promise<OhmFeature[] | null> {
  try {
    const response = await fetchImpl(tileUrl(tileTemplate, tile), { signal })
    if (!response.ok) return null
    const buffer = await response.arrayBuffer()
    const decoded = decodeMvtTile(buffer)
    const features: OhmFeature[] = []
    for (const layer of decoded.layers) {
      for (const feature of layer.features) {
        if (!featureVisibleAtTime(feature.properties, timeWindow)) continue
        const rings: LonLat[][] = feature.geometry.map((ring) =>
          ring.map(([x, y]) => {
            const { lon, lat } = tileLocalToLonLat(x, y, layer.extent, tile)
            return [lon, lat] as LonLat
          }),
        )
        features.push({ geometryType: feature.geometryType, layer: layer.name, properties: feature.properties, rings })
      }
    }
    return features
  } catch {
    // Per-tile fetch/decode failure (network error, abort, malformed tile) must never break the
    // rest of the map -- skip this tile only.
    return null
  }
}

// Fetches and decodes the OHM tiles covering the current viewport, filters features to the
// selected time window, and returns them projected to lon/lat. A failure of one or more (but not
// all) tiles simply yields fewer features; a total failure while the caller believes the layer is
// online invokes `onAllTilesFailed` so the UI can surface a transient note.
export async function loadOhmTiles(options: LoadOhmTilesOptions): Promise<OhmFeature[]> {
  const { fetchImpl = fetch, maxZoom = 15, onAllTilesFailed, signal, tileTemplate, timeWindow, view, viewportHeight, viewportWidth } = options
  const zoom = chooseTileZoom(view, maxZoom)
  const tiles = visibleTileKeys(view, viewportWidth, viewportHeight, zoom)
  if (tiles.length === 0) return []

  const results = await Promise.all(tiles.map((tile) => loadOneTile(tile, tileTemplate, fetchImpl, timeWindow, signal)))

  if (signal?.aborted) return [] // superseded request -- not an honest failure, stay silent

  if (results.every((result) => result === null)) {
    onAllTilesFailed?.()
    return []
  }

  return results.flatMap((result) => result ?? [])
}

// ---------------------------------------------------------------------------------------------
// Drawing: category-styled lines and fills for OHM features (styles keyed off the tiles' own
// vector-layer ids via ohm-style.ts), plus named point features as small labeled dots at
// zoom levels where labels have room, through the lon/lat -> world -> screen pipeline of
// mercator.ts.
// ---------------------------------------------------------------------------------------------

function pathFromLonLatRing(ctx: CanvasRenderingContext2D, ring: readonly LonLat[], view: ViewTransform, width: number, height: number): void {
  ring.forEach((point, index) => {
    const { x, y } = worldToScreen(lonLatToWorld(point[0], point[1]), view, width, height)
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
}

// Labels only render once the viewport is zoomed in enough for them to be legible and
// sparse (OHM_POINT_MIN_SCALE, shared with the hit-tester so visibility and
// identifiability agree); a simple occupied-box sweep keeps overlapping labels from
// stacking into noise.
const MAX_POINT_LABELS = 40

export function drawOhmFeatures(
  ctx: CanvasRenderingContext2D,
  features: readonly OhmFeature[],
  view: ViewTransform,
  width: number,
  height: number,
  timeWindow?: OhmTimeWindow,
): void {
  if (features.length === 0) return
  ctx.save()

  for (const feature of features) {
    if (feature.geometryType !== 3) continue
    if (!featureVisibleAtTime(feature.properties, timeWindow)) continue
    const style = ohmCategory(feature.layer)
    ctx.fillStyle = style.fill
    ctx.beginPath()
    for (const ring of feature.rings) pathFromLonLatRing(ctx, ring, view, width, height)
    ctx.fill('evenodd')
  }

  for (const feature of features) {
    if (feature.geometryType !== 2) continue
    if (!featureVisibleAtTime(feature.properties, timeWindow)) continue
    const style = ohmCategory(feature.layer)
    ctx.strokeStyle = style.stroke
    ctx.lineWidth = style.lineWidth
    ctx.setLineDash(style.dash as number[])
    for (const ring of feature.rings) {
      ctx.beginPath()
      pathFromLonLatRing(ctx, ring, view, width, height)
      ctx.stroke()
    }
  }
  ctx.setLineDash([])

  if (view.scale >= OHM_POINT_MIN_SCALE) {
    ctx.font = '11px "Inter Variable", system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    const occupied: { x: number; y: number; w: number }[] = []
    let drawn = 0
    for (const feature of features) {
      if (feature.geometryType !== 1 || drawn >= MAX_POINT_LABELS) continue
      if (!featureVisibleAtTime(feature.properties, timeWindow)) continue
      const name = ohmFeatureName(feature.properties)
      const [firstRing] = feature.rings
      const [firstPoint] = firstRing ?? []
      if (!firstPoint) continue
      const { x, y } = worldToScreen(lonLatToWorld(firstPoint[0], firstPoint[1]), view, width, height)
      if (x < 0 || y < 0 || x > width || y > height) continue
      const style = ohmCategory(feature.layer)
      ctx.fillStyle = style.stroke
      ctx.beginPath()
      ctx.arc(x, y, 2.5, 0, Math.PI * 2)
      ctx.fill()
      if (!name) continue
      const labelWidth = ctx.measureText(name).width + 8
      if (occupied.some((box) => Math.abs(box.y - y) < 14 && x + 6 < box.x + box.w && x + 6 + labelWidth > box.x)) continue
      occupied.push({ x: x + 6, y, w: labelWidth })
      drawn += 1
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)'
      ctx.fillText(name, x + 6, y)
    }
  }

  ctx.restore()
}
