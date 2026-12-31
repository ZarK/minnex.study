import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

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
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { decodeMvtTile } = await import('../src/components/atlas/mvt.ts')
const { createWorldAtlasIndexes, createWorldAtlasSchema } = await import('../server/atlas/world/world-atlas-schema.mjs')
const { WorldAtlasRuntime } = await import('../server/atlas/world/world-atlas-runtime.mjs')
const { WorldAtlasQueryEngine } = await import('../server/atlas/world/world-atlas-worker.mjs')
const {
  WORLD_ATLAS_TILE_MAX_BYTES,
  WORLD_ATLAS_TILE_EXTENT,
  encodeWorldAtlasTile,
  labelPointForGeometry,
  parseWorldAtlasTileRequest,
  tileViewport,
} = await import('../server/atlas/world/world-atlas-tiles.mjs')
const { insertWorldAtlasFixture } = await import('./fixtures/world-atlas-rows.mjs')

const TEST_TILE = Object.freeze({ z: 2, x: 2, y: 1 })
const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

async function authenticIndexPath() {
  if (!authenticRoot) return null
  try {
    const state = JSON.parse(await readFile(join(authenticRoot, 'indexes', 'world-history-atlas', 'state.json'), 'utf8'))
    if (state?.status !== 'ready' || typeof state.activeIndex !== 'string') return null
    return join(authenticRoot, 'indexes', 'world-history-atlas', state.activeIndex)
  } catch {
    return null
  }
}

function lonLatToTile(longitude, latitude, z) {
  const n = 2 ** z
  const x = Math.floor(((longitude + 180) / 360) * n)
  const lat = latitude * Math.PI / 180
  const y = Math.floor((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n)
  return { z, x, y }
}

function pointInGeometry([px, py], geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some((rings) => rings.reduce((inside, ring) => {
    let crossings = 0
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const [x1, y1] = ring[index]
      const [x2, y2] = ring[previous]
      if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) crossings += 1
    }
    return crossings % 2 === 1 ? !inside : inside
  }, false))
}

async function tile(runtime, input) {
  return runtime.request('tile', { grain: 'year', offsetMs: 0, ...input })
}

function decodeBytes(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)
  return decodeMvtTile(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
}

function encodeTestFeatures(features, tileKey = TEST_TILE) {
  const decoded = decodeBytes(encodeWorldAtlasTile([{ name: 'shapes', features }], tileKey))
  return decoded.layers.find((layer) => layer.name === 'shapes')
}

function localPoint(longitude, latitude, tileKey = TEST_TILE) {
  const n = 2 ** tileKey.z
  const worldX = (longitude + 180) / 360
  const sine = Math.sin(latitude * Math.PI / 180)
  const worldY = 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)
  return [
    (worldX * n - tileKey.x) * WORLD_ATLAS_TILE_EXTENT,
    (worldY * n - tileKey.y) * WORLD_ATLAS_TILE_EXTENT,
  ]
}

function ringContainsPoint(ring, [pointX, pointY]) {
  let contains = false
  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current, current += 1) {
    const [currentX, currentY] = ring[current]
    const [previousX, previousY] = ring[previous]
    const crosses = (currentY > pointY) !== (previousY > pointY)
    if (crosses && pointX < (previousX - currentX) * (pointY - currentY) / (previousY - currentY) + currentX) {
      contains = !contains
    }
  }
  return contains
}

function polygonContainsPoint(feature, point) {
  return feature.geometry.reduce(
    (contains, ring) => ringContainsPoint(ring, point) ? !contains : contains,
    false,
  )
}

function coordinatePairCount(value) {
  if (!Array.isArray(value)) return 0
  if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') return 1
  return value.reduce((total, entry) => total + coordinatePairCount(entry), 0)
}

function featureWithGeometry(id, geometry, properties = {}) {
  return {
    geometry,
    numericId: 17,
    properties: { id, name: `Test ${id}`, ...properties },
  }
}

describe('world atlas tile requests', () => {
  test('unknown layers, escaped names, and out-of-range xyz are rejected', () => {
    const year = new URLSearchParams('year=117')
    assert.throws(
      () => parseWorldAtlasTileRequest('cities', '0', '0', '0', year),
      (error) => error.requestProblem?.status === 400 && /Unknown layer/.test(error.requestProblem?.message ?? ''),
    )
    assert.throws(
      () => parseWorldAtlasTileRequest('territories', '../0', '0', '0', year),
      (error) => error.requestProblem?.status === 400 && error.requestProblem?.code === 'invalid-shape',
    )
    assert.throws(
      () => parseWorldAtlasTileRequest('territories', '0', '1', '0', year),
      (error) => error.requestProblem?.status === 400 && /x and y/.test(error.requestProblem?.message ?? ''),
    )
    assert.throws(
      () => parseWorldAtlasTileRequest('territories', '3', '4', '3', new URLSearchParams()),
      (error) => error.requestProblem?.status === 400 && /year/.test(error.requestProblem?.message ?? ''),
    )
    const biomes = parseWorldAtlasTileRequest('biomes', '2', '1', '1', new URLSearchParams())
    assert.equal(biomes.year, null)
    const world = tileViewport(0, 0, 0, { bufferTiles: 0 })
    assert.equal(world.west, -180)
    assert.equal(world.east, 180)
    assert.ok(world.south < -85)
    assert.ok(world.north > 85)
    assert.equal(world.crossesAntimeridian, false)

    const westernEdge = tileViewport(4, 0, 7)
    assert.equal(westernEdge.crossesAntimeridian, true)
    assert.ok(westernEdge.west > 170)
    assert.ok(westernEdge.east < -150)

    const easternEdge = tileViewport(4, 15, 7)
    assert.equal(easternEdge.crossesAntimeridian, true)
    assert.ok(easternEdge.west > 150)
    assert.ok(easternEdge.east < -170)
  })

  test('a clipped concave polygon keeps its two lobes without filling the gap', () => {
    const layer = encodeTestFeatures([featureWithGeometry('shape:concave', {
      type: 'Polygon',
      coordinates: [[
        [-30, 10], [30, 10], [30, 20], [-20, 20], [-20, 45],
        [30, 45], [30, 55], [-30, 55], [-30, 10],
      ]],
    })])
    const feature = layer?.features.find((entry) => entry.properties.id === 'shape:concave')
    assert.ok(feature)
    assert.equal(feature.geometryType, 3)
    assert.equal(polygonContainsPoint(feature, localPoint(10, 15)), true)
    assert.equal(polygonContainsPoint(feature, localPoint(10, 50)), true)
    assert.equal(polygonContainsPoint(feature, localPoint(10, 32)), false)
  })

  test('polygon holes and disconnected multipolygon parts survive clipping and serialization', () => {
    const layer = encodeTestFeatures([
      featureWithGeometry('shape:hole', {
        type: 'Polygon',
        coordinates: [
          [[10, 10], [80, 10], [80, 60], [10, 60], [10, 10]],
          [[30, 25], [30, 45], [50, 45], [50, 25], [30, 25]],
        ],
      }, { approximate: true, startYear: -450 }),
      featureWithGeometry('shape:disconnected', {
        type: 'MultiPolygon',
        coordinates: [
          [[[5, 15], [20, 15], [20, 30], [5, 30], [5, 15]]],
          [[[65, 15], [80, 15], [80, 30], [65, 30], [65, 15]]],
        ],
      }),
    ])
    const withHole = layer?.features.find((entry) => entry.properties.id === 'shape:hole')
    assert.ok(withHole)
    assert.equal(withHole.properties.approximate, true)
    assert.equal(withHole.properties.startYear, -450)
    assert.equal(polygonContainsPoint(withHole, localPoint(20, 20)), true)
    assert.equal(polygonContainsPoint(withHole, localPoint(40, 35)), false)

    const disconnected = layer?.features.find((entry) => entry.properties.id === 'shape:disconnected')
    assert.ok(disconnected)
    assert.equal(polygonContainsPoint(disconnected, localPoint(10, 20)), true)
    assert.equal(polygonContainsPoint(disconnected, localPoint(72, 20)), true)
    assert.equal(polygonContainsPoint(disconnected, localPoint(45, 20)), false)
  })

  test('re-entering and multiline paths serialize as separate runs without a false connector', () => {
    const layer = encodeTestFeatures([featureWithGeometry('shape:lines', {
      type: 'MultiLineString',
      coordinates: [
        [[-30, 15], [20, 15], [130, 15], [130, 45], [20, 45], [-30, 45]],
        [[35, 25], [55, 35], [75, 25]],
      ],
    })])
    const feature = layer?.features.find((entry) => entry.properties.id === 'shape:lines')
    assert.ok(feature)
    assert.equal(feature.geometryType, 2)
    assert.equal(feature.geometry.length, 3)
    const verticalSpans = feature.geometry.map((path) => {
      const ys = path.map(([, y]) => y)
      return Math.max(...ys) - Math.min(...ys)
    })
    assert.equal(verticalSpans.filter((span) => span < 2).length, 2)
    assert.equal(verticalSpans.filter((span) => span > 100).length, 1)
  })

  test('antimeridian polygons appear in both edge tiles without spanning either tile', () => {
    const feature = featureWithGeometry('shape:dateline', {
      type: 'Polygon',
      coordinates: [[[179, 10], [-179, 10], [-179, 20], [179, 20], [179, 10]]],
    })
    const westernTile = { z: 2, x: 0, y: 1 }
    const easternTile = { z: 2, x: 3, y: 1 }
    const western = encodeTestFeatures([feature], westernTile)?.features
      .find((entry) => entry.properties.id === 'shape:dateline')
    const eastern = encodeTestFeatures([feature], easternTile)?.features
      .find((entry) => entry.properties.id === 'shape:dateline')
    assert.ok(western)
    assert.ok(eastern)
    const westernXs = western.geometry.flatMap((ring) => ring.map(([x]) => x))
    const easternXs = eastern.geometry.flatMap((ring) => ring.map(([x]) => x))
    assert.ok(Math.max(...westernXs) < WORLD_ATLAS_TILE_EXTENT / 8)
    assert.ok(Math.min(...easternXs) > WORLD_ATLAS_TILE_EXTENT * 7 / 8)
  })

  test('a feature outside the tile is omitted while its empty layer remains valid', () => {
    const layer = encodeTestFeatures([featureWithGeometry('shape:outside', {
      type: 'Polygon',
      coordinates: [[[-80, -50], [-70, -50], [-70, -40], [-80, -40], [-80, -50]]],
    })])
    assert.ok(layer)
    assert.equal(layer.features.length, 0)
  })

  test('a tile over the byte budget fails closed instead of truncating', () => {
    const features = Array.from({ length: 40_000 }, (_, index) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [index % 180, (index % 80) - 40] },
      properties: { id: `glyph:${index}`, name: `mark-${index}-${'x'.repeat(24)}` },
    }))
    assert.throws(
      () => encodeWorldAtlasTile([{ name: 'biome-glyphs', features }], { z: 0, x: 0, y: 0 }),
      (error) => error.tileFailure?.code === 'tile-too-large',
    )
    assert.ok(WORLD_ATLAS_TILE_MAX_BYTES > 0)
  })
})

describe('world atlas tiles against a miniature authentic index', () => {
  let directory
  let runtime

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-world-atlas-tiles-'))
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    createWorldAtlasIndexes(database)
    database.close()
    runtime = new WorldAtlasRuntime(databasePath)
  })

  after(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('a year-keyed territory tile carries polygons the scene listing no longer ships', async () => {
    const scene = await runtime.request('scene', {
      year: 117,
      viewport: { west: -10, south: 20, east: 50, north: 60, crossesAntimeridian: false },
      zoom: 4,
      layers: ['territories'],
    })
    const roman = scene.layers.territories.features.find((feature) => feature.id === 'territory:1236')
    assert.ok(roman)
    assert.equal(roman.geometry.type, 'Point')
    assert.equal(roman.properties.name, 'Roman Empire')

    const { z, x, y } = lonLatToTile(12.5, 41.9, 4)
    const bytes = await tile(runtime, { layer: 'territories', year: 117, z, x, y })
    const decoded = decodeBytes(bytes)
    const layer = decoded.layers.find((entry) => entry.name === 'territories')
    assert.ok(layer)
    const feature = layer.features.find((entry) => entry.properties.id === 'territory:1236')
    assert.ok(feature)
    assert.equal(feature.geometryType, 3)
    assert.equal(feature.properties.startYear, 117)
    assert.equal(feature.properties.endYear, 126)
    const boundaries = decoded.layers.find((entry) => entry.name === 'territory-boundaries')
    const boundary = boundaries?.features.find((entry) => entry.properties.id === 'territory:1236')
    assert.ok(boundary)
    assert.equal(boundary.geometryType, 2, 'outlines use source ring paths, not clipped polygon closure edges')
    // The name sits inside the realm's largest part, not on an outline corner (the first
    // vertex lies on the Atlantic coast of Africa), and ships in the tile holding that point.
    const detail = await runtime.request('feature', { featureId: 'territory:1236', year: 117 })
    const labelPoint = labelPointForGeometry(detail.geometry, {})
    assert.ok(pointInGeometry(labelPoint, detail.geometry), `${labelPoint} lies inside the Roman Empire`)
    assert.ok(labelPoint[0] > 0 && labelPoint[0] < 45 && labelPoint[1] > 30 && labelPoint[1] < 50, `${labelPoint} is well inside the empire`)
    const labelTile = lonLatToTile(labelPoint[0], labelPoint[1], 4)
    const labelBytes = await tile(runtime, { layer: 'territories', year: 117, ...labelTile })
    const labels = decodeBytes(labelBytes).layers.find((entry) => entry.name === 'territory-labels')
    assert.ok(labels?.features.some((entry) => entry.properties.id === 'territory:1236'))
  })

  test('a year step no longer ships a multi-megabyte scene payload', async () => {
    const baselineBytes = 4_600_000
    const first = await runtime.request('scene', {
      year: 117,
      viewport: { west: -180, south: -85, east: 180, north: 85, crossesAntimeridian: false },
      zoom: 1,
      layers: ['landuse', 'territories', 'activity', 'landmarks'],
    })
    const second = await runtime.request('scene', {
      year: 118,
      viewport: { west: -180, south: -85, east: 180, north: 85, crossesAntimeridian: false },
      zoom: 1,
      layers: ['landuse', 'territories', 'activity', 'landmarks'],
    })
    const firstBytes = Buffer.byteLength(JSON.stringify(first))
    const secondBytes = Buffer.byteLength(JSON.stringify(second))
    assert.ok(firstBytes < baselineBytes / 10, `117 CE scene is ${firstBytes} bytes`)
    assert.ok(secondBytes < baselineBytes / 10, `118 CE scene is ${secondBytes} bytes`)
    for (const scene of [first, second]) {
      for (const layer of Object.values(scene.layers)) {
        for (const feature of layer.features) {
          assert.equal(feature.geometry.type, 'Point')
        }
      }
    }
    const { z, x, y } = lonLatToTile(12.5, 41.9, 4)
    const tileBytes = Buffer.byteLength(await tile(runtime, { layer: 'territories', year: 117, z, x, y }))
    assert.ok(tileBytes < baselineBytes / 20, `visible territory tile is ${tileBytes} bytes`)
  })

  test('a closer zoom loads the detailed geometry column', async () => {
    const world = lonLatToTile(12.5, 41.9, 2)
    const close = lonLatToTile(12.5, 41.9, 6)
    const worldTile = decodeBytes(await tile(runtime, { layer: 'territories', year: 117, ...world }))
    const closeTile = decodeBytes(await tile(runtime, { layer: 'territories', year: 117, ...close }))
    const worldRing = worldTile.layers.find((layer) => layer.name === 'territories')?.features
      .find((feature) => feature.properties.id === 'territory:1236')?.geometry[0] ?? []
    const closeRing = closeTile.layers.find((layer) => layer.name === 'territories')?.features
      .find((feature) => feature.properties.id === 'territory:1236')?.geometry[0] ?? []
    assert.ok(worldRing.length >= 3)
    assert.ok(closeRing.length >= worldRing.length)
  })

  test('the runtime cache stays in memory and tile requests add no persistent disk delta', async () => {
    const before = await readdir(directory)
    const { z, x, y } = lonLatToTile(12.5, 41.9, 4)
    await tile(runtime, { layer: 'territories', year: 117, z, x, y })
    await tile(runtime, { layer: 'territories', year: 117, z, x, y })
    const after = await readdir(directory)
    assert.deepEqual(after, before)
    assert.deepEqual(after, ['atlas.sqlite'])
  })

  test('territory tiles stamp zoom-invariant colorSlot, borderMode, isEnclave, and isUmbrella on polygons and boundaries', async () => {
    const world = lonLatToTile(12.5, 41.9, 2)
    const regional = lonLatToTile(12.5, 41.9, 4)
    const close = lonLatToTile(12.5, 41.9, 6)
    const worldDecoded = decodeBytes(await tile(runtime, { layer: 'territories', year: 117, ...world }))
    const regionalDecoded = decodeBytes(await tile(runtime, { layer: 'territories', year: 117, ...regional }))
    const closeDecoded = decodeBytes(await tile(runtime, { layer: 'territories', year: 117, ...close }))

    const worldRoman = worldDecoded.layers.find((layer) => layer.name === 'territories')?.features
      .find((feature) => feature.properties.id === 'territory:1236')
    const closeRoman = closeDecoded.layers.find((layer) => layer.name === 'territories')?.features
      .find((feature) => feature.properties.id === 'territory:1236')
    const regionalInland = regionalDecoded.layers.find((layer) => layer.name === 'territory-inland-boundaries')?.features
      .find((feature) => feature.properties.id === 'territory:1236')

    assert.ok(worldRoman && closeRoman && regionalInland)
    assert.ok(Number.isInteger(worldRoman.properties.colorSlot) && worldRoman.properties.colorSlot >= 0 && worldRoman.properties.colorSlot < 16)
    assert.equal(closeRoman.properties.colorSlot, worldRoman.properties.colorSlot, 'colorSlot stays identical across zoom levels')
    assert.equal(regionalInland.properties.colorSlot, worldRoman.properties.colorSlot, 'inland boundary carries matching colorSlot')
    assert.equal(closeRoman.properties.borderMode, worldRoman.properties.borderMode)
    assert.equal(regionalInland.properties.borderMode, worldRoman.properties.borderMode)
    assert.equal(typeof closeRoman.properties.isEnclave, 'boolean')
    assert.equal(closeRoman.properties.isUmbrella, false)
  })

  test('a year that has no realm in the tile is an empty layer, never invented geometry', async () => {
    const { z, x, y } = lonLatToTile(12.5, 41.9, 4)
    const bytes = await tile(runtime, { layer: 'territories', year: -8000, z, x, y })
    const decoded = decodeBytes(bytes)
    const layer = decoded.layers.find((entry) => entry.name === 'territories')
    assert.ok(layer)
    assert.equal(layer.features.length, 0)
  })

  test('content-addressed worker tile cache reuses encoded territory and landuse bytes across unchanged years', () => {
    const databasePath = join(directory, 'atlas.sqlite')
    const land = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[5, 35], [20, 35], [20, 48], [5, 48], [5, 35]]] },
        properties: {},
      }],
    }
    const engine = new WorldAtlasQueryEngine(databasePath, { coastLand: land })
    try {
      let extendCalls = 0
      let inlandCalls = 0
      const origExtend = engine.realmCoasts.extend
      const origInland = engine.realmCoasts.inlandBoundaries
      engine.realmCoasts.extend = (features, region, options) => {
        extendCalls += 1
        return origExtend(features, region, options)
      }
      engine.realmCoasts.inlandBoundaries = (features, region) => {
        inlandCalls += 1
        return origInland(features, region)
      }

      const { z, x, y } = lonLatToTile(12.5, 41.9, 4)
      const bytes117 = engine.tile({ layer: 'territories', year: 117, z, x, y })
      const bytes118 = engine.tile({ layer: 'territories', year: 118, z, x, y })
      assert.equal(extendCalls, 1, 'year 118 reuses identical encoded tile without re-extending coasts')
      assert.equal(inlandCalls, 1, 'year 118 reuses identical encoded tile without recomputing inland boundaries')
      assert.deepEqual(bytes118, bytes117)

      // Different historical borders (48 CE) produce a distinct content key and fresh tile bytes.
      const bytes48 = engine.tile({ layer: 'territories', year: 48, z, x, y })
      assert.equal(extendCalls, 2)
      assert.notDeepEqual(bytes48, bytes117)

      // Land-use tiles in the same nearest slice (-50 and 100 both map to -50) also hit the cache.
      const lu1 = engine.tile({ layer: 'landuse', year: -50, z, x, y })
      const lu2 = engine.tile({ layer: 'landuse', year: 100, z, x, y })
      assert.equal(extendCalls, 3, 'second landuse year in same slice hits content cache')
      assert.deepEqual(lu2, lu1)
    } finally {
      engine.close()
    }
  })

  test('an ocean tile is a valid empty tile, not a missing-file failure', async () => {
    const romanLatitudeTile = lonLatToTile(12.5, 41.9, 4)
    for (const x of [0, 15]) {
      const bytes = await tile(runtime, { layer: 'territories', year: 117, z: 4, x, y: romanLatitudeTile.y })
      const decoded = decodeBytes(bytes)
      assert.ok(decoded.layers.some((layer) => layer.name === 'territories'))
      const features = decoded.layers.find((layer) => layer.name === 'territories')?.features ?? []
      assert.equal(features.length, 0)
    }
  })
})

test('the installed 846-region biome world tile stays selectable and inside the byte budget', {
  skip: !authenticRoot && 'MEMEX_STUDY_AUTHENTIC_DATA_ROOT is not set',
}, async (context) => {
  const databasePath = await authenticIndexPath()
  if (!databasePath) {
    context.skip('no ready world atlas index in the authentic data root')
    return
  }
  const authenticRuntime = new WorldAtlasRuntime(databasePath)
  context.after(() => authenticRuntime.close())
  const bytes = await tile(authenticRuntime, { layer: 'biomes', year: null, z: 0, x: 0, y: 0 })
  assert.ok(bytes.byteLength <= WORLD_ATLAS_TILE_MAX_BYTES, `biome z0 tile is ${bytes.byteLength} bytes`)
  const layer = decodeBytes(bytes).layers.find((entry) => entry.name === 'biomes')
  assert.ok(layer)
  const ids = layer.features.map((feature) => feature.properties.id)
  // geojson-vt can split a single antimeridian or disconnected ecoregion into
  // multiple MVT features. Selection identity is semantic, so count distinct
  // ids rather than treating transport fragments as extra ecoregions.
  assert.ok(ids.length >= 846)
  assert.equal(new Set(ids).size, 846)
  assert.ok(ids.every((id) => typeof id === 'string' && id.startsWith('biome:')))
})

test('every installed biome world LOD is no more complex than its detail LOD', {
  skip: !authenticRoot && 'MEMEX_STUDY_AUTHENTIC_DATA_ROOT is not set',
}, async (context) => {
  const databasePath = await authenticIndexPath()
  if (!databasePath) {
    context.skip('no ready world atlas index in the authentic data root')
    return
  }
  const database = new DatabaseSync(databasePath, { readOnly: true })
  context.after(() => database.close())
  const rows = database.prepare('SELECT ecoregion_id, geometry_json, geometry_world_json FROM biome_regions ORDER BY id').all()
  assert.equal(rows.length, 846)
  for (const row of rows) {
    const detailPoints = coordinatePairCount(JSON.parse(row.geometry_json).coordinates)
    const worldPoints = coordinatePairCount(JSON.parse(row.geometry_world_json).coordinates)
    assert.ok(worldPoints <= detailPoints, `${row.ecoregion_id}: world ${worldPoints} > detail ${detailPoints}`)
  }
})

test('an area name sits inside its largest part, clear of its outline', () => {
  // A crescent (user-authored): its first corner, its bounding-box centre and its centroid
  // all fall outside it or on its edge, but its name must sit in the thick western arm.
  const crescent = [[0, 0], [10, 0], [10, 2], [3, 2], [3, 8], [10, 8], [10, 10], [0, 10], [0, 0]]
  const islet = [[20, 20], [20.5, 20], [20.5, 20.5], [20, 20.5], [20, 20]]
  const point = labelPointForGeometry({ type: 'MultiPolygon', coordinates: [[islet], [crescent]] })
  assert.ok(pointInGeometry(point, { type: 'Polygon', coordinates: [crescent] }), `${point} lies inside the crescent`)
  assert.ok(point[0] > 0.5 && point[0] < 2.5, `${point} sits in the thick arm, away from its edges`)
  // A hole is outside: a ring around a lake labels on the ring.
  const ring = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[2, 2], [2, 8], [8, 8], [8, 2], [2, 2]]]
  const ringPoint = labelPointForGeometry({ type: 'Polygon', coordinates: ring })
  assert.ok(pointInGeometry(ringPoint, { type: 'Polygon', coordinates: ring }), `${ringPoint} lies on the ring, not in the lake`)
  // A published label point always wins.
  assert.deepEqual(labelPointForGeometry({ type: 'Polygon', coordinates: [crescent] }, { labelLongitude: 5, labelLatitude: 5 }), [5, 5])
})
