import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

// mvt.ts imports mercator.ts the same extensionless way every .ts file in this codebase imports
// its siblings (matching tsc's moduleResolution:"Bundler" and Vite's own resolver, which both
// resolve `./mercator` to `./mercator.ts`). Node's native TypeScript support strips types but
// does not guess extensions for relative specifiers, so running mvt.ts directly under
// `node --test` needs a bridge -- this tiny resolve hook retries an unresolved extensionless
// relative specifier with `.ts`/`.tsx` appended. It is scoped to this test file only and touches
// no source file or tsconfig.
const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

// Dynamic (not static) imports: the resolve hook above must be registered before mvt.ts's own
// `./mercator` import is resolved, and static top-level imports resolve during this file's own
// linking phase -- before any of its top-level code, including the register() call, runs.
const {
  chooseTileZoom,
  decodeMvtTile,
  featureVisibleAtTime,
  loadOhmTiles,
  tileLocalToLonLat,
  tileUrl,
  visibleTileKeys,
} = await import('../src/components/atlas/mvt.ts')
const { worldToLonLat } = await import('../src/components/atlas/mercator.ts')

// ---------------------------------------------------------------------------
// Synthetic MVT tile fixture, hand-built straight from the protobuf wire format (varint,
// zigzag, length-delimited) exactly as github.com/mapbox/vector-tile-spec defines Tile -> Layer
// -> Feature -> geometry-command bytes. Mirrors tests/atlas-natural-earth.test.mjs's approach of
// hand-building the real binary format rather than mocking the decoder's internals.
//
// One layer "transportation" (extent 4096) with:
//  - a LineString feature: MoveTo(2,2), LineTo(+2,+0), LineTo(+0,+2) -> ring [[2,2],[4,2],[4,4]],
//    properties { highway: 'primary', start_decdate: 1200.5, end_decdate: 1500 }
//  - a Polygon feature: MoveTo(0,0), LineTo(+10,0),(+0,+10),(-10,+0), ClosePath ->
//    ring [[0,0],[10,0],[10,10],[0,10]], properties { building: true }
// ---------------------------------------------------------------------------

function writeVarint(value) {
  const bytes = []
  let remaining = value
  while (remaining > 0x7f) {
    bytes.push((remaining & 0x7f) | 0x80)
    remaining = Math.floor(remaining / 128)
  }
  bytes.push(remaining & 0x7f)
  return Buffer.from(bytes)
}

function tag(field, wireType) {
  return writeVarint((field << 3) | wireType)
}

function lengthDelimited(field, content) {
  return Buffer.concat([tag(field, 2), writeVarint(content.length), content])
}

function stringField(field, value) {
  return lengthDelimited(field, Buffer.from(value, 'utf8'))
}

function varintField(field, value) {
  return Buffer.concat([tag(field, 0), writeVarint(value)])
}

function floatField(field, value) {
  const buf = Buffer.alloc(4)
  buf.writeFloatLE(value, 0)
  return Buffer.concat([tag(field, 5), buf])
}

function packedVarintField(field, numbers) {
  return lengthDelimited(field, Buffer.concat(numbers.map(writeVarint)))
}

function zigzag(n) {
  return n >= 0 ? n * 2 : -n * 2 - 1
}

function bufferToArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

// key/value dictionaries are layer-level and shared across features.
const KEYS = ['highway', 'start_decdate', 'end_decdate', 'building']
const VALUE_BYTES = [
  stringField(1, 'primary'), // values[0] -> string_value
  floatField(2, 1200.5), // values[1] -> float_value
  varintField(4, 1500), // values[2] -> int_value
  varintField(7, 1), // values[3] -> bool_value (true)
]

const LINE_GEOMETRY = [
  (1) | (1 << 3), zigzag(2), zigzag(2), // MoveTo(1) -> (2,2)
  (2) | (2 << 3), zigzag(2), zigzag(0), zigzag(0), zigzag(2), // LineTo(2) -> (4,2), (4,4)
]
const LINE_TAGS = [0, 0, 1, 1, 2, 2] // highway='primary', start_decdate=1200.5, end_decdate=1500

const POLYGON_GEOMETRY = [
  (1) | (1 << 3), zigzag(0), zigzag(0), // MoveTo(1) -> (0,0)
  (2) | (3 << 3), zigzag(10), zigzag(0), zigzag(0), zigzag(10), zigzag(-10), zigzag(0), // LineTo(3)
  (7) | (1 << 3), // ClosePath
]
const POLYGON_TAGS = [3, 3] // building=true

function lineFeatureBytes() {
  return Buffer.concat([
    packedVarintField(2, LINE_TAGS),
    varintField(3, 2), // GeomType.LINESTRING
    packedVarintField(4, LINE_GEOMETRY),
  ])
}

function polygonFeatureBytes() {
  return Buffer.concat([
    packedVarintField(2, POLYGON_TAGS),
    varintField(3, 3), // GeomType.POLYGON
    packedVarintField(4, POLYGON_GEOMETRY),
  ])
}

function buildSyntheticTile() {
  const layerBytes = Buffer.concat([
    stringField(1, 'transportation'),
    lengthDelimited(2, lineFeatureBytes()),
    lengthDelimited(2, polygonFeatureBytes()),
    ...KEYS.map((key) => stringField(3, key)),
    ...VALUE_BYTES.map((valueBytes) => lengthDelimited(4, valueBytes)),
    varintField(5, 4096), // extent
  ])
  const tileBytes = lengthDelimited(3, layerBytes) // Tile.layers
  return bufferToArrayBuffer(tileBytes)
}

// ---------------------------------------------------------------------------
// Decoder tests
// ---------------------------------------------------------------------------

test('decodeMvtTile decodes the exact layer name, extent, feature geometry types, ring coordinates, and properties', () => {
  const tile = decodeMvtTile(buildSyntheticTile())

  assert.equal(tile.layers.length, 1)
  const [layer] = tile.layers
  assert.equal(layer.name, 'transportation')
  assert.equal(layer.extent, 4096)
  assert.equal(layer.features.length, 2)

  const [line, polygon] = layer.features

  assert.equal(line.geometryType, 2)
  assert.deepEqual(line.geometry, [[[2, 2], [4, 2], [4, 4]]])
  assert.deepEqual(line.properties, { highway: 'primary', start_decdate: 1200.5, end_decdate: 1500 })

  assert.equal(polygon.geometryType, 3)
  assert.deepEqual(polygon.geometry, [[[0, 0], [10, 0], [10, 10], [0, 10]]])
  assert.deepEqual(polygon.properties, { building: true })
})

test('decodeMvtTile decodes an empty tile (no layers) to an empty layer list', () => {
  const tileBytes = Buffer.alloc(0) // a tile with zero bytes has zero layers; legal per the format
  assert.deepEqual(decodeMvtTile(bufferToArrayBuffer(tileBytes)), { layers: [] })
})

test('decodeMvtTile skips a feature with GeomType UNKNOWN (0) rather than producing a bogus geometryType', () => {
  const unknownFeature = Buffer.concat([
    varintField(3, 0), // GeomType.UNKNOWN
    packedVarintField(4, [(1) | (1 << 3), zigzag(1), zigzag(1)]),
  ])
  const layerBytes = Buffer.concat([
    stringField(1, 'empty-ish'),
    lengthDelimited(2, unknownFeature),
    lengthDelimited(2, lineFeatureBytes()),
    ...KEYS.map((key) => stringField(3, key)),
    ...VALUE_BYTES.map((valueBytes) => lengthDelimited(4, valueBytes)),
    varintField(5, 4096),
  ])
  const tile = decodeMvtTile(bufferToArrayBuffer(lengthDelimited(3, layerBytes)))
  assert.equal(tile.layers[0].features.length, 1)
  assert.equal(tile.layers[0].features[0].geometryType, 2)
})

// ---------------------------------------------------------------------------
// Time-filter tests
// ---------------------------------------------------------------------------

test('featureVisibleAtTime excludes a feature whose end_decdate is before the selected window', () => {
  const properties = { start_decdate: 1200.5, end_decdate: 1500 }
  assert.equal(featureVisibleAtTime(properties, { startYear: 1600 }), false)
})

test('featureVisibleAtTime excludes a feature whose start_decdate is after the selected window', () => {
  const properties = { start_decdate: 1900, end_decdate: 2000 }
  assert.equal(featureVisibleAtTime(properties, { endYear: 1000 }), false)
})

test('featureVisibleAtTime includes a feature whose range overlaps the selected window', () => {
  const properties = { start_decdate: 1200.5, end_decdate: 1500 }
  assert.equal(featureVisibleAtTime(properties, { startYear: 1400, endYear: 1600 }), true)
})

test('featureVisibleAtTime includes an undated feature regardless of the window (never invent, never hide honest data)', () => {
  assert.equal(featureVisibleAtTime({ building: true }, { startYear: 1400, endYear: 1600 }), true)
})

test('featureVisibleAtTime includes everything when no window is given', () => {
  const properties = { start_decdate: 1200.5, end_decdate: 1500 }
  assert.equal(featureVisibleAtTime(properties, undefined), true)
})

// ---------------------------------------------------------------------------
// Viewport -> tile set
// ---------------------------------------------------------------------------

test('chooseTileZoom picks an integer zoom close to the continuous map scale', () => {
  assert.equal(chooseTileZoom({ centerX: 0.5, centerY: 0.5, scale: 256 }), 0)
  assert.equal(chooseTileZoom({ centerX: 0.5, centerY: 0.5, scale: 512 }), 1)
  assert.equal(chooseTileZoom({ centerX: 0.5, centerY: 0.5, scale: 256 * 2 ** 8 }), 8)
})

test('visibleTileKeys returns the single world tile at zoom 0', () => {
  const tiles = visibleTileKeys({ centerX: 0.5, centerY: 0.5, scale: 256 }, 100, 100, 0)
  assert.deepEqual(tiles, [{ z: 0, x: 0, y: 0 }])
})

test('visibleTileKeys returns exactly the two zoom-1 tiles a viewport straddling the x=0.5 boundary covers', () => {
  const tiles = visibleTileKeys({ centerX: 0.5, centerY: 0.25, scale: 512 }, 4, 4, 1)
  assert.deepEqual(tiles, [{ z: 1, x: 0, y: 0 }, { z: 1, x: 1, y: 0 }])
})

test('tileUrl substitutes z/x/y into the template', () => {
  assert.equal(
    tileUrl('https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}', { z: 5, x: 12, y: 9 }),
    'https://vtiles.openhistoricalmap.org/maps/ohm/5/12/9',
  )
})

test('tileLocalToLonLat maps the corners of the single zoom-0 tile to the mercator world corners', () => {
  const tile = { z: 0, x: 0, y: 0 }
  const topLeft = tileLocalToLonLat(0, 0, 4096, tile)
  const bottomRight = tileLocalToLonLat(4096, 4096, 4096, tile)
  const expectedTopLeft = worldToLonLat({ x: 0, y: 0 })
  const expectedBottomRight = worldToLonLat({ x: 1, y: 1 })
  assert.equal(topLeft.lon, expectedTopLeft.lon)
  assert.ok(Math.abs(topLeft.lat - expectedTopLeft.lat) < 1e-9)
  assert.equal(bottomRight.lon, expectedBottomRight.lon)
  assert.ok(Math.abs(bottomRight.lat - expectedBottomRight.lat) < 1e-9)
})

// ---------------------------------------------------------------------------
// loadOhmTiles orchestration (fetch is always injected -- no network in tests)
// ---------------------------------------------------------------------------

const SINGLE_TILE_VIEW = { centerX: 0.5, centerY: 0.5, scale: 256 } // -> exactly tile {z:0,x:0,y:0}
const TWO_TILE_VIEW = { centerX: 0.5, centerY: 0.25, scale: 512 } // -> exactly {z:1,x:0,y:0} and {z:1,x:1,y:0}

function okResponse() {
  return { ok: true, arrayBuffer: async () => buildSyntheticTile() }
}

test('loadOhmTiles fetches the single visible tile, decodes it, and applies the time filter', async () => {
  const requestedUrls = []
  const fetchImpl = async (url) => { requestedUrls.push(url); return okResponse() }

  const features = await loadOhmTiles({
    tileTemplate: 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}',
    view: SINGLE_TILE_VIEW,
    viewportWidth: 100,
    viewportHeight: 100,
    timeWindow: { startYear: 1600 }, // excludes the LineString (end_decdate 1500), keeps the Polygon (undated)
    fetchImpl,
  })

  assert.deepEqual(requestedUrls, ['https://vtiles.openhistoricalmap.org/maps/ohm/0/0/0'])
  assert.equal(features.length, 1)
  assert.equal(features[0].geometryType, 3)
  assert.deepEqual(features[0].properties, { building: true })
  // Tile-local (0,0)-(10,0)-(10,10)-(0,10) at z0 extent 4096 projected to lon/lat.
  const expectedFirstPoint = worldToLonLat({ x: 0, y: 0 })
  assert.equal(features[0].rings[0][0][0], expectedFirstPoint.lon)
})

test('loadOhmTiles keeps features from tiles that succeed when a sibling tile fails (partial failure never breaks the map)', async () => {
  let callCount = 0
  const fetchImpl = async () => {
    callCount += 1
    if (callCount === 1) throw new Error('simulated network failure')
    return okResponse()
  }
  let failedCalled = false

  const features = await loadOhmTiles({
    tileTemplate: 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}',
    view: TWO_TILE_VIEW,
    viewportWidth: 4,
    viewportHeight: 4,
    fetchImpl,
    onAllTilesFailed: () => { failedCalled = true },
  })

  assert.equal(callCount, 2)
  // Only the surviving tile's two features (line + polygon, no time filter) come through.
  assert.equal(features.length, 2)
  assert.equal(failedCalled, false)
})

test('loadOhmTiles calls onAllTilesFailed when every tile fails, and returns no features', async () => {
  const fetchImpl = async () => { throw new Error('simulated network failure') }
  let failedCalled = false

  const features = await loadOhmTiles({
    tileTemplate: 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}',
    view: TWO_TILE_VIEW,
    viewportWidth: 4,
    viewportHeight: 4,
    fetchImpl,
    onAllTilesFailed: () => { failedCalled = true },
  })

  assert.deepEqual(features, [])
  assert.equal(failedCalled, true)
})

test('loadOhmTiles treats a non-OK response as a per-tile failure, not a thrown error', async () => {
  const fetchImpl = async () => ({ ok: false, arrayBuffer: async () => { throw new Error('should not be read') } })
  let failedCalled = false

  const features = await loadOhmTiles({
    tileTemplate: 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}',
    view: SINGLE_TILE_VIEW,
    viewportWidth: 100,
    viewportHeight: 100,
    fetchImpl,
    onAllTilesFailed: () => { failedCalled = true },
  })

  assert.deepEqual(features, [])
  assert.equal(failedCalled, true)
})

test('loadOhmTiles does not call onAllTilesFailed for a request its own AbortSignal cancelled', async () => {
  const controller = new AbortController()
  controller.abort()
  const fetchImpl = async (url, init) => {
    if (init?.signal?.aborted) {
      const error = new Error('Aborted')
      error.name = 'AbortError'
      throw error
    }
    return okResponse()
  }
  let failedCalled = false

  const features = await loadOhmTiles({
    tileTemplate: 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}',
    view: SINGLE_TILE_VIEW,
    viewportWidth: 100,
    viewportHeight: 100,
    fetchImpl,
    signal: controller.signal,
    onAllTilesFailed: () => { failedCalled = true },
  })

  assert.deepEqual(features, [])
  assert.equal(failedCalled, false)
})

// ---------------------------------------------------------------------------
// Hit-testing (ohm-style.ts): what the draw pass renders is exactly what is identifiable.
// ---------------------------------------------------------------------------

const { hitTestOhmFeatures, OHM_POINT_MIN_SCALE } = await import('../src/components/atlas/ohm-style.ts')

// World-space helpers: the test view centers world (0.5, 0.5) in a 500x500 viewport at
// scale 1000, so world coordinates map to screen as (w - 0.5) * 1000 + 250.
const hitView = { centerX: 0.5, centerY: 0.5, scale: 1000 }
const toRingPoint = (x, y) => {
  const { lon, lat } = worldToLonLat({ x, y })
  return [lon, lat]
}

const holedPolygon = {
  geometryType: 3,
  layer: 'landuse_areas',
  properties: { name: 'Walled precinct' },
  rings: [
    [toRingPoint(0.45, 0.45), toRingPoint(0.55, 0.45), toRingPoint(0.55, 0.55), toRingPoint(0.45, 0.55)],
    [toRingPoint(0.48, 0.48), toRingPoint(0.52, 0.48), toRingPoint(0.52, 0.52), toRingPoint(0.48, 0.52)],
  ],
}

const horizontalWay = {
  geometryType: 2,
  layer: 'transport_lines',
  properties: {},
  rings: [[toRingPoint(0.45, 0.5), toRingPoint(0.55, 0.5)]],
}

const namedPoint = {
  geometryType: 1,
  layer: 'place_points_centroids',
  properties: { name: 'Polis' },
  rings: [[toRingPoint(0.5, 0.5)]],
}

test('hitTestOhmFeatures respects polygon holes with even-odd parity, matching the fill rule', () => {
  // Inside the hole: outside the filled area, so nothing is identified.
  assert.equal(hitTestOhmFeatures([holedPolygon], 250, 250, hitView, 500, 500), null)
  // Between the outer ring and the hole: filled, identified.
  assert.equal(hitTestOhmFeatures([holedPolygon], 210, 250, hitView, 500, 500), holedPolygon)
  // Outside the outer ring entirely: nothing.
  assert.equal(hitTestOhmFeatures([holedPolygon], 100, 100, hitView, 500, 500), null)
})

test('hitTestOhmFeatures matches lines within tolerance and prefers them over polygons', () => {
  assert.equal(hitTestOhmFeatures([horizontalWay], 250, 254, hitView, 500, 500), horizontalWay)
  assert.equal(hitTestOhmFeatures([horizontalWay], 250, 262, hitView, 500, 500), null)
  // The way crosses the filled polygon; the topmost drawn geometry wins the hit.
  assert.equal(hitTestOhmFeatures([holedPolygon, horizontalWay], 210, 250, hitView, 500, 500), horizontalWay)
})

test('hitTestOhmFeatures only identifies point features at scales where their dots render', () => {
  // Below the point-render threshold the dot is not drawn, so it must not be clickable.
  assert.ok(hitView.scale < OHM_POINT_MIN_SCALE)
  assert.equal(hitTestOhmFeatures([namedPoint], 250, 250, hitView, 500, 500), null)
  const zoomedIn = { ...hitView, scale: OHM_POINT_MIN_SCALE }
  assert.equal(hitTestOhmFeatures([namedPoint], 250, 250, zoomedIn, 500, 500), namedPoint)
})
