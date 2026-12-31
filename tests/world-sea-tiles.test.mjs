// The open sea as vector tiles (server/atlas/world/world-sea-tiles.mjs): the water the map
// paints over historical fills so they end at the drawn coast. The unit tests use small
// user-authored land shapes; the authentic-gated test cuts real tiles from the pinned Natural
// Earth land through ResourceStore, including the Ionian tile where an inverted world polygon
// once painted water over Greece.
//
// Two shape rules keep MapLibre's triangulation from covering whole tiles: no hole may touch
// its outer ring, and no two holes may cross. Each test checks them alongside what is sea.

import assert from 'node:assert/strict'
import test from 'node:test'

import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { buildDbfFile, buildShpFile, polyContent, storedZip } from './fixtures/natural-earth-zip.mjs'
import {
  WORLD_SEA_TILE_EXTENT,
  WORLD_SEA_TILE_MAX_ZOOM,
  createWorldSeaTiles,
  parseWorldSeaTileRequest,
} from '../server/atlas/world/world-sea-tiles.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const OUTER_LOW = -66
const OUTER_HIGH = WORLD_SEA_TILE_EXTENT + 66

// Each argument is one polygon's rings: [outer, ...holes].
function landOf(...polygons) {
  return {
    type: 'FeatureCollection',
    features: polygons.map((coordinates, index) => ({ type: 'Feature', id: index, geometry: { type: 'Polygon', coordinates }, properties: {} })),
  }
}

function square(west, south, east, north) {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]]
}

function signedArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  return sum / 2
}

function pointInRing([px, py], ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[previous]
    if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) inside = !inside
  }
  return inside
}

function isSea(polygons, point) {
  return polygons.some(([outer, ...holes]) => pointInRing(point, outer) && !holes.some((hole) => pointInRing(point, hole)))
}

function tilePoint(z, x, y, longitude, latitude) {
  const n = 2 ** z
  const worldX = longitude / 360 + 0.5
  const sine = Math.sin((latitude * Math.PI) / 180)
  const worldY = 0.5 - (0.25 * Math.log((1 + sine) / (1 - sine))) / Math.PI
  return [WORLD_SEA_TILE_EXTENT * (worldX * n - x), WORLD_SEA_TILE_EXTENT * (worldY * n - y)]
}

function strictlyCross(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

// The two triangulation rules plus winding: outer rings positive, holes negative, every ring
// closed, holes strictly inside the outer square's margin and never crossing one another.
function assertWellFormed(polygons) {
  for (const [outer, ...holes] of polygons) {
    for (const ring of [outer, ...holes]) assert.deepEqual(ring[0], ring.at(-1), 'rings are closed')
    assert.ok(signedArea(outer) > 0, 'outer rings wind positive')
    for (const hole of holes) {
      assert.ok(signedArea(hole) < 0, 'holes wind negative')
      for (const [px, py] of hole) {
        if (outer.length === 5) {
          assert.ok(px > OUTER_LOW && px < OUTER_HIGH && py > OUTER_LOW && py < OUTER_HIGH, 'a hole never reaches the square')
        }
      }
    }
    for (let first = 0; first < holes.length; first += 1) {
      for (let second = first + 1; second < holes.length; second += 1) {
        const a = holes[first]
        const b = holes[second]
        for (let i = 0; i < a.length - 1; i += 1) {
          for (let j = 0; j < b.length - 1; j += 1) assert.equal(strictlyCross(a[i], a[i + 1], b[j], b[j + 1]), false, 'holes never cross')
        }
      }
    }
  }
}

test('sea tile requests accept real tile coordinates and refuse everything else', () => {
  assert.deepEqual(parseWorldSeaTileRequest('6', '35', '24'), { z: 6, x: 35, y: 24 })
  assert.deepEqual(parseWorldSeaTileRequest('0', '0', '0'), { z: 0, x: 0, y: 0 })
  for (const [z, x, y] of [[String(WORLD_SEA_TILE_MAX_ZOOM + 1), '0', '0'], ['2', '4', '0'], ['2', '0', '-1'], ['a', '0', '0'], ['1.5', '0', '0']]) {
    assert.throws(() => parseWorldSeaTileRequest(z, x, y), (error) => error.requestProblem?.status === 400 && error.requestProblem.code === 'invalid-shape')
  }
})

test('open water is one square and a continent interior has no sea at all', () => {
  const sea = createWorldSeaTiles(landOf([square(-20, -10, 20, 10)]))
  // Tile 4/2/2 lies far from the land: all water.
  const water = sea.polygons(4, 2, 2)
  assert.equal(water.length, 1)
  assert.deepEqual(water[0], [[[OUTER_LOW, OUTER_LOW], [OUTER_HIGH, OUTER_LOW], [OUTER_HIGH, OUTER_HIGH], [OUTER_LOW, OUTER_HIGH], [OUTER_LOW, OUTER_LOW]]])
  // Tile 6/32/32 sits inside the land square (0 to 5.6 degrees east, 0 to 5.6 south).
  assert.deepEqual(sea.polygons(6, 32, 32), [])
})

test('an island inside the tile is a hole, and the water around it is sea', () => {
  const sea = createWorldSeaTiles(landOf([square(2, 2, 3, 3)]))
  const polygons = sea.polygons(4, 8, 7)
  assertWellFormed(polygons)
  assert.equal(polygons.length, 1)
  assert.equal(polygons[0].length, 2)
  assert.equal(isSea(polygons, tilePoint(4, 8, 7, 2.5, 2.5)), false, 'the island is land')
  assert.equal(isSea(polygons, tilePoint(4, 8, 7, 5, 5)), true, 'beside it is sea')
})

test('land leaving the tile is cut into simple pieces that keep clear of the square', () => {
  // A U-shaped coast that leaves and re-enters the tile's top edge, which geojson-vt would
  // join with a corridor along the edge; here it becomes two separate pieces.
  const uShape = [[-8, 10], [-8, 2], [8, 2], [8, 10], [6, 10], [6, 4], [-6, 4], [-6, 10], [-8, 10]]
  const sea = createWorldSeaTiles(landOf([uShape]))
  const polygons = sea.polygons(4, 7, 7)
  assertWellFormed(polygons)
  assert.equal(isSea(polygons, tilePoint(4, 7, 7, 0, 3)), false, 'the base of the U is land')
  assert.equal(isSea(polygons, tilePoint(4, 7, 7, -7, 8)), false, 'the left arm is land')
  assert.equal(isSea(polygons, tilePoint(4, 7, 7, 7, 8)), false, 'the right arm is land')
  assert.equal(isSea(polygons, tilePoint(4, 7, 7, 0, 8)), true, 'between the arms is sea')
  assert.equal(isSea(polygons, tilePoint(4, 7, 7, 0, 0.5)), true, 'below the coast is sea')
})

test('an inland sea is sea again, and its island belongs to it alone', () => {
  const continent = [square(0, 0, 20, 20), square(5, 5, 15, 15).reverse()]
  const islandInLake = square(9, 9, 11, 11)
  const sea = createWorldSeaTiles(landOf(continent, [islandInLake]))
  const polygons = sea.polygons(3, 4, 3)
  assertWellFormed(polygons)
  assert.equal(isSea(polygons, tilePoint(3, 4, 3, 7, 7)), true, 'the inland sea')
  assert.equal(isSea(polygons, tilePoint(3, 4, 3, 10, 10)), false, 'the island in it')
  assert.equal(isSea(polygons, tilePoint(3, 4, 3, 2, 2)), false, 'the continent around it')
  assert.equal(isSea(polygons, tilePoint(3, 4, 3, 30, 30)), true, 'the open sea outside')
})

test('of two islands that cross, the larger stays a hole and the smaller is left to it', () => {
  const sea = createWorldSeaTiles(landOf([square(2, 2, 4, 4)], [square(3.5, 3.5, 4.5, 4.5)]))
  const polygons = sea.polygons(4, 8, 7)
  assertWellFormed(polygons)
  assert.equal(polygons[0].length, 2, 'one hole remains')
  assert.equal(isSea(polygons, tilePoint(4, 8, 7, 3, 3)), false)
})

test('encoded tiles are cached and come back identical', () => {
  const sea = createWorldSeaTiles(landOf([square(2, 2, 3, 3)]))
  const first = sea.tile(4, 8, 7)
  assert.ok(first instanceof Uint8Array && first.byteLength > 0)
  assert.equal(sea.tile(4, 8, 7), first)
})

function shapefileZip(baseName, shapeType, records) {
  const shp = buildShpFile(shapeType, records.map((rings) => polyContent(shapeType, rings)))
  const dbf = buildDbfFile([{ name: 'name', type: 'C', length: 16 }], records.map(() => ({ values: { name: '' } })))
  return storedZip([[`${baseName}.shp`, shp], [`${baseName}.dbf`, dbf]])
}

// The installed physical ground of a ResourceStore, from user-authored shapes: one island.
function groundStore() {
  const island = square(2, 2, 3, 3)
  const assets = {
    land: shapefileZip('ne_50m_land', 5, [[island]]),
    coastline: shapefileZip('ne_50m_coastline', 3, [[island]]),
    lakes: shapefileZip('ne_50m_lakes', 5, [[square(40, 40, 41, 41)]]),
    rivers: shapefileZip('ne_50m_rivers_lake_centerlines', 3, [[[[50, 50], [51, 51]]]]),
  }
  return {
    manifest: { sourceVersion: 'v-sea-1' },
    async readActiveManifest(resourceId) {
      return resourceId === 'historical-map' ? this.manifest : null
    },
    async readInstalledAsset(resourceId, assetId) {
      const bytes = assets[assetId]
      if (resourceId !== 'historical-map' || !bytes) throw new Error(`missing asset ${resourceId}:${assetId}`)
      return { bytes }
    },
  }
}

test('the physical ground names its versioned sea tiles and serves them from the same land', async () => {
  const store = groundStore()
  const service = new AtlasService(store)
  const physical = await service.worldPhysical()
  assert.equal(physical.installed, true)
  assert.equal(physical.seaTiles, '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=v-sea-1')
  const bytes = await service.worldSeaTile('4', '8', '7')
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0)
  assert.equal(await service.worldSeaTile('4', '8', '7'), bytes, 'the same installed land serves the cached tile')
  await assert.rejects(() => service.worldSeaTile('15', '0', '0'), (error) => error.requestProblem?.status === 400)
  store.manifest = { sourceVersion: 'v-sea-2' }
  assert.equal((await service.worldPhysical()).seaTiles, '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=v-sea-2')
  assert.notEqual(await service.worldSeaTile('4', '8', '7'), bytes, 'a new install cuts its tiles afresh')
})

test('the small sea answer names the same versioned tiles from the manifest alone', async () => {
  const store = groundStore()
  const reads = []
  const readInstalledAsset = store.readInstalledAsset.bind(store)
  store.readInstalledAsset = async (resourceId, assetId) => {
    reads.push(assetId)
    return readInstalledAsset(resourceId, assetId)
  }
  const service = new AtlasService(store)
  const answer = await service.worldSea()
  assert.deepEqual(answer, { installed: true, tiles: '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=v-sea-1' })
  // Answering does not wait for the land; it only starts cutting the sea in the background,
  // and the first tile then shares that one cut.
  const bytes = await service.worldSeaTile('4', '8', '7')
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0)
  assert.equal(reads.filter((assetId) => assetId === 'land').length, 1)
  assert.equal(answer.tiles, (await service.worldPhysical()).seaTiles)
  store.manifest = { sourceVersion: 'v-sea-2' }
  assert.equal((await service.worldSea()).tiles, '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=v-sea-2')
})

test('the sea tiles report an honest absence when the map ground is not installed', async () => {
  const service = new AtlasService({
    async readActiveManifest() { return null },
    async readInstalledAsset() { throw new Error('never called') },
  })
  await assert.rejects(() => service.worldSeaTile('0', '0', '0'), (error) => error.code === 'not-installed')
  const physical = await service.worldPhysical()
  assert.equal(physical.installed, false)
  assert.equal('seaTiles' in physical, false)
  assert.deepEqual(await service.worldSea(), { installed: false })
})

test('pinned Natural Earth land cuts well-formed sea tiles that leave the land dry', {
  skip: !authenticRoot,
  timeout: 300_000,
}, async () => {
  const store = new ResourceStore(authenticRoot, {
    fetchImplementation: async () => { throw new Error('Sea tile tests must not use the network.') },
  })
  await store.initialize({ deferInstalledValidation: true })
  const atlas = new AtlasService(store)
  const physical = await atlas.worldPhysical()
  assert.equal(physical.installed, true)
  assert.match(physical.seaTiles, /^\/api\/atlas\/world\/sea\/\{z\}\/\{x\}\/\{y\}\.pbf\?v=/)
  const sea = createWorldSeaTiles(physical.land)
  // The Ionian tile (western Greece) a single inverted world polygon used to flood; the
  // Channel; the Seto Inland Sea; Java; the Peru coast; the Yucatan; the whole world; the
  // South Atlantic.
  const tiles = [[6, 35, 24], [7, 64, 43], [7, 111, 51], [6, 51, 33], [6, 18, 33], [6, 16, 28], [0, 0, 0], [2, 1, 2]]
  // A point on land well inside a coast, and one in open water, in each tile.
  const probes = [
    [6, 35, 24, 21.5, 39.0, false], [6, 35, 24, 18.5, 38.5, true],
    [7, 64, 43, 2.0, 49.5, false], [7, 64, 43, 0.8, 50.2, true],
    [7, 111, 51, 133.5, 33.6, false], [7, 111, 51, 133.5, 33.2, true],
    [6, 51, 33, 110.5, -7.3, false], [6, 51, 33, 111.5, -6.3, true],
    [6, 18, 33, -75.0, -9.5, false], [6, 18, 33, -78.6, -10.0, true],
    [6, 16, 28, -89.0, 20.0, false], [6, 16, 28, -86.5, 21.5, true],
    [2, 1, 2, -55.0, -10.0, false], [2, 1, 2, -30.0, -30.0, true],
  ]
  for (const [z, x, y] of tiles) {
    const started = performance.now()
    const polygons = sea.polygons(z, x, y)
    assert.ok(performance.now() - started < 2_000, `tile ${z}/${x}/${y} cuts in under two seconds`)
    assertWellFormed(polygons)
    for (const [pz, px, py, longitude, latitude, water] of probes) {
      if (pz !== z || px !== x || py !== y) continue
      assert.equal(isSea(polygons, tilePoint(z, x, y, longitude, latitude)), water, `${longitude},${latitude} at ${z}/${x}/${y}`)
    }
    assert.ok(sea.tile(z, x, y).byteLength < 64 * 1024, 'a sea tile stays small')
  }
})
