// Realm coasts carried to the drawn shore (server/atlas/world/world-realm-coasts.mjs), with
// small user-authored land and realm shapes in longitude/latitude. A realm edge that stops
// a little short of the coast moves just past it (where the painted sea covers the
// overshoot); everything else stays exactly as the source draws it: edges far inland, edges
// already over the water, shared borders, a neighbour's coastal strip, the far side of a
// strait. The query engine applies it to realm tiles only from the regional zoom on.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { tileViewport } from '../server/atlas/world/world-atlas-tiles.mjs'
import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import { insertWorldAtlasFixture } from './fixtures/world-atlas-rows.mjs'

import {
  COASTAL_ISLAND_MAX_AREA_SQ_DEG,
  COASTAL_ISLAND_PROXIMITY_DEGREES,
  REALM_COAST_MARGIN_DEGREES,
  REALM_COAST_MIN_ZOOM,
  REALM_COAST_REACH_DEGREES,
  createRealmCoasts,
  realmCoastQueryRegion,
} from '../server/atlas/world/world-realm-coasts.mjs'

const WHOLE = { west: -5, south: -5, east: 5, north: 5, crossesAntimeridian: false }

function square(west, south, east, north) {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]]
}

function landOf(...rings) {
  return {
    type: 'FeatureCollection',
    features: rings.map((ring) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} })),
  }
}

function realm(id, ring, kind = 'territory') {
  return { type: 'Feature', id, geometry: { type: 'Polygon', coordinates: [ring] }, properties: { id, kind, name: id } }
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

const outerRing = (feature) => feature.geometry.coordinates[0]

// Where the outline crosses the meridian at longitude, as sorted latitudes.
function crossingLatitudes(ring, longitude) {
  const latitudes = []
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[index + 1]
    if ((x1 < longitude) === (x2 < longitude)) continue
    latitudes.push(y1 + ((longitude - x1) / (x2 - x1)) * (y2 - y1))
  }
  return latitudes.sort((first, second) => first - second)
}

// Close tiles a quarter of a degree wide along the middle of a long coast.
function closeTiles(west, east) {
  const tiles = []
  for (let longitude = west; longitude < east - 1e-9; longitude += 0.25) {
    tiles.push({ west: longitude, south: 0.5, east: longitude + 0.25, north: 1.5, crossesAntimeridian: false })
  }
  return tiles
}

test('there is nothing to carry to without installed land', () => {
  assert.equal(createRealmCoasts(null), null)
  assert.equal(createRealmCoasts({ type: 'FeatureCollection', features: [] }), null)
})

test('an edge stopping short of the coast moves just past it, and only that edge', () => {
  // Land is the square 0..1; the realm covers it but its east edge stops 0.05 degrees inland.
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const source = realm('a', square(-0.5, -0.5, 0.95, 1.5))
  const [extended] = coasts.extend([source], WHOLE)
  const ring = outerRing(extended)
  const eastPoints = ring.filter(([longitude, latitude]) => longitude > 0.9 && latitude > 0.05 && latitude < 0.95)
  assert.ok(eastPoints.length > 3, 'the long coastal edge is divided before it moves')
  for (const [longitude] of eastPoints) {
    assert.ok(longitude > 1 && longitude < 1 + 0.03, `east edge lands just past the shore (${longitude})`)
  }
  // The corners standing over the water already, and the west edge, do not move.
  for (const corner of [[-0.5, -0.5], [-0.5, 1.5]]) assert.ok(ring.some((point) => point[0] === corner[0] && point[1] === corner[1]))
})

test('a strip wider than the reach, or an edge already over the water, stays as drawn', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const farInland = realm('far', square(-0.5, -0.5, 1 - REALM_COAST_REACH_DEGREES - 0.05, 1.5))
  const overhanging = realm('over', square(-0.5, -0.5, 1.3, 1.5))
  const [first, second] = coasts.extend([farInland, overhanging], WHOLE)
  assert.equal(first, farInland)
  assert.equal(second, overhanging)
})

test('a neighbour holding the coastal strip keeps it', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const inland = realm('inland', square(-0.5, -0.5, 0.95, 1.5))
  const strip = realm('strip', square(0.97, 0.2, 1.2, 0.8))
  const [extended] = coasts.extend([inland, strip], WHOLE)
  for (const point of outerRing(extended)) {
    assert.equal(pointInRing(point, outerRing(strip)), false, `${point} stays out of the neighbour's strip`)
  }
})

test('a shared border never moves into the realm across it', () => {
  // Realm b sits between realm a and the coast along part of a's east edge; they share that
  // edge exactly. Points of a on it stay; a's edge beyond b still reaches the shore.
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const a = realm('a', square(-0.5, -0.5, 0.95, 1.5))
  const b = realm('b', [[0.95, 0.3], [1.2, 0.3], [1.2, 0.7], [0.95, 0.7], [0.95, 0.3]])
  const [extended] = coasts.extend([a, b], WHOLE)
  const ring = outerRing(extended)
  for (const point of ring) {
    assert.equal(pointInRing(point, outerRing(b)), false, `${point} stays out of b`)
  }
  assert.ok(ring.some(([longitude, latitude]) => latitude > 0.8 && latitude < 0.95 && longitude > 1), 'beyond b the edge reaches the shore')
})

test('across a narrow strait the edge stops in the water, not on the far shore', () => {
  // Two islands 0.01 degrees apart; the west realm's east edge stops 0.05 short of the strait.
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1), square(1.01, 0, 2, 1)))
  const [extended] = coasts.extend([realm('west', square(-0.5, -0.5, 0.95, 1.5))], WHOLE)
  for (const [longitude, latitude] of outerRing(extended)) {
    if (latitude > 0.05 && latitude < 0.95) assert.ok(longitude < 1.01, `${longitude} stays off the far island`)
  }
})

test('two records of the same realm are carried the same way', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const ring = square(-0.5, -0.5, 0.95, 1.5)
  const [first, second] = coasts.extend([realm('empire', ring), realm('(empire)', ring)], WHOLE)
  assert.notEqual(first, realm('empire', ring))
  assert.deepEqual(outerRing(first), outerRing(second))
})

test('neighbouring tiles carry a shared edge the same way', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const source = realm('a', square(-0.5, -0.5, 0.95, 1.5))
  const lower = { west: -1, south: -1, east: 2, north: 0.5, crossesAntimeridian: false }
  const upper = { west: -1, south: 0.5, east: 2, north: 2, crossesAntimeridian: false }
  const near = (point) => Math.abs(point[1] - 0.5) < REALM_COAST_MARGIN_DEGREES / 2
  const fromLower = outerRing(coasts.extend([source], lower)[0]).filter(near)
  const fromUpper = outerRing(coasts.extend([source], upper)[0]).filter(near)
  assert.ok(fromLower.length > 0)
  assert.deepEqual(fromLower, fromUpper)
})

test('a coastal edge longer than a close tile is carried in every tile it crosses, seamlessly', () => {
  // Land runs from 0 to 6 degrees east; the realm's north edge stops 0.05 short of the north
  // shore along one straight 7-degree edge whose corners lie far outside every tile below.
  const coasts = createRealmCoasts(landOf(square(0, 0, 6, 1)))
  const source = realm('a', square(-0.5, -0.5, 6.5, 0.95))
  const tiles = closeTiles(2, 4)
  for (const tile of tiles) {
    assert.equal(tile.west - REALM_COAST_MARGIN_DEGREES > -0.5 && tile.east + REALM_COAST_MARGIN_DEGREES < 6.5, true, 'no corner of the edge is near the tile')
  }
  const rings = tiles.map((tile) => outerRing(coasts.extend([source], tile)[0]))
  tiles.forEach((tile, index) => {
    for (let longitude = tile.west; longitude <= tile.east + 1e-9; longitude += 0.05) {
      const north = crossingLatitudes(rings[index], longitude).at(-1)
      assert.ok(north > 1 && north < 1.03, `the edge reaches the shore at ${longitude.toFixed(2)} in tile ${index} (${north})`)
    }
  })
  // Each pair of neighbouring tiles crosses their shared edge at the same place.
  for (let index = 0; index + 1 < tiles.length; index += 1) {
    const shared = tiles[index].east
    assert.deepEqual(crossingLatitudes(rings[index], shared + 1e-7), crossingLatitudes(rings[index + 1], shared + 1e-7))
  }
})

test('a long edge of a neighbouring realm bounds the moves even when both its corners lie outside the tile', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 6, 1)))
  const inland = realm('inland', square(-0.5, -0.5, 6.5, 0.95))
  const strip = realm('strip', square(-0.5, 0.97, 6.5, 1.2))
  for (const tile of closeTiles(2, 4)) {
    const [extended] = coasts.extend([inland, strip], tile)
    for (const point of outerRing(extended)) {
      assert.equal(pointInRing(point, outerRing(strip)), false, `${point} stays out of the neighbour's strip`)
    }
  }
})

test('the query reaches as far east and west as north and south, wider in longitude toward the poles', () => {
  const equator = realmCoastQueryRegion({ west: 10, south: -0.5, east: 11, north: 0.5, crossesAntimeridian: false })
  const north = realmCoastQueryRegion({ west: 10, south: 59.5, east: 11, north: 60.5, crossesAntimeridian: false })
  assert.ok(Math.abs((10 - equator.west) - (equator.north - 0.5)) < 0.01, 'at the equator a degree is a degree both ways')
  assert.ok((10 - north.west) > 1.9 * (north.north - 60.5), 'at 60 degrees north the longitude margin about doubles')
  assert.ok(equator.north - 0.5 > REALM_COAST_MARGIN_DEGREES, 'the realms that may not be crossed are gathered past the moving area')
})

test('only points inside the tile area (and its margin) move', () => {
  const coasts = createRealmCoasts(landOf(square(0, 0, 1, 1)))
  const source = realm('a', square(-0.5, -0.5, 0.95, 1.5))
  const farAway = { west: -3, south: -3, east: -2, north: -2, crossesAntimeridian: false }
  assert.equal(coasts.extend([source], farAway)[0], source)
})

test('the query engine carries realm tiles to the coast from the regional zoom on, never below it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-realm-coasts-'))
  try {
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    createWorldAtlasIndexes(database)
    database.close()
    // Without installed land there is nothing to carry realms to.
    const bare = new WorldAtlasQueryEngine(databasePath)
    assert.equal(bare.realmCoasts, null)
    bare.close()

    const engine = new WorldAtlasQueryEngine(databasePath, { coastLand: landOf(square(5, 35, 20, 48)) })
    try {
      assert.ok(engine.realmCoasts)
      const calls = []
      const extend = engine.realmCoasts.extend
      engine.realmCoasts.extend = (features, region) => {
        calls.push({ features, region })
        return extend(features, region)
      }
      // The Roman Empire at 117 CE around Italy, at a world zoom (z2) and a regional one (z >= 3).
      assert.equal(REALM_COAST_MIN_ZOOM, 3)
      engine.tile({ layer: 'territories', year: 117, z: REALM_COAST_MIN_ZOOM - 1, x: 2, y: 1 })
      assert.equal(calls.length, 0, 'world-scale tiles keep the source edges')
      const z = REALM_COAST_MIN_ZOOM
      const n = 2 ** z
      const x = Math.floor(((12 + 180) / 360) * n)
      const y = Math.floor(((1 - Math.log(Math.tan((42 * Math.PI) / 180) + 1 / Math.cos((42 * Math.PI) / 180)) / Math.PI) / 2) * n)
      const bytes = engine.tile({ layer: 'territories', year: 117, z, x, y })
      assert.ok(bytes.byteLength > 0)
      assert.equal(calls.length, 1, 'coast extension activates from z >= 3')
      assert.ok(calls[0].features.some((feature) => feature.properties.name === 'Roman Empire'))
      // The query looks wider than the tile, so realms within reach of its edges take part.
      const { region, features } = calls[0]
      assert.deepEqual(region, tileViewport(z, x, y), 'only the tile area moves')
      assert.ok(features.length >= 1)
    } finally {
      engine.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('an index opening overtaken by a newer one starts no worker of its own', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-realm-coasts-open-'))
  try {
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    createWorldAtlasIndexes(database)
    database.close()
    // The installed land arrives when the test says so, one answer per opening.
    const answers = []
    const atlasService = {
      worldPhysical: () => new Promise((resolve) => answers.push(resolve)),
    }
    const service = new WorldAtlasService(null, directory, { atlasService })
    const land = { installed: true, land: landOf(square(5, 35, 20, 48)) }
    const first = service.openIndex(databasePath, 'first')
    const second = service.openIndex(databasePath, 'second')
    const repeated = service.openIndex(databasePath, 'second')
    while (answers.length < 2) await new Promise((resolve) => setImmediate(resolve))
    // The first opening hears back first, but the second already owns the worker.
    answers[0](land)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(service.open, null, 'the overtaken opening started no worker')
    answers[1](land)
    await Promise.all([first, second, repeated])
    assert.equal(service.open.fingerprint, 'second')
    assert.equal(answers.length, 2, 'a repeated request for the newer index shares its opening')
    await service.close()
    assert.equal(service.open, null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('wider 0.28-degree coastal reach closes a 0.22-degree coarse gap while halfway safeguard protects closer neighbors', () => {
  assert.equal(REALM_COAST_REACH_DEGREES, 0.28)
  // Land spans 0..2; Realm A stops 0.22 degrees inland of the east shore (2.0).
  const coasts = createRealmCoasts(landOf(square(0, 0, 2, 2)))
  const alone = realm('a', square(-0.5, -0.5, 1.78, 2.5))
  const [extendedAlone] = coasts.extend([alone], WHOLE)
  const aloneEast = outerRing(extendedAlone).filter(([lon, lat]) => lat > 0.2 && lat < 1.8 && lon > 1.9)
  assert.ok(aloneEast.length > 0 && aloneEast.every(([lon]) => lon > 2.0), '0.22-degree coastal gap reaches the 2.0 shore')

  // When a distinct neighbor Realm B sits closer to the middle of the 2.0 shore (at 1.92..2.02),
  // Realm A does not steal B's coastal territory along B's span, while still reaching the shore away from B.
  const neighbour = realm('b', square(1.92, 0.7, 2.02, 1.3))
  const [extendedWithB] = coasts.extend([alone, neighbour], WHOLE)
  const nearB = outerRing(extendedWithB).filter(([, lat]) => lat > 0.8 && lat < 1.2)
  assert.ok(nearB.every(([lon]) => lon <= 1.92), 'halfway safeguard stops Realm A from crossing into closer neighbor B')
  const awayFromB = outerRing(extendedWithB).filter(([lon, lat]) => lat > 1.5 && lat < 1.9 && lon > 2.0)
  assert.ok(awayFromB.length > 0, 'away from neighbor B, Realm A still reaches the shore')
})

test('easeCrossingMoves damps converging fjord/bay edges cleanly without reverting the whole bay or self-intersecting', () => {
  // Land wraps around a narrow U-shaped bay (indenting from east x=1.0 inward to x=0.55 between y=0.4..0.6).
  const landWithBay = [
    [0, 0], [1, 0], [1, 0.42], [0.58, 0.42], [0.58, 0.58], [1, 0.58], [1, 1], [0, 1], [0, 0],
  ]
  const coasts = createRealmCoasts(landOf(landWithBay))
  // Coarse realm follows the bay loosely, stopping 0.14 deg inland on both the north and south banks
  // of the narrow 0.16-deg bay so opposite banks would collide if pushed full distance without damping.
  const coarseRealm = [
    [-0.2, -0.2], [0.86, -0.2], [0.86, 0.28], [0.44, 0.28], [0.44, 0.72], [0.86, 0.72], [0.86, 1.2], [-0.2, 1.2], [-0.2, -0.2],
  ]
  const [extended] = coasts.extend([realm('fjord', coarseRealm)], WHOLE)
  const ring = outerRing(extended)
  // Bay walls must move outward closer to the bay shore (0.42 / 0.58) rather than reverting completely to 0.28 / 0.72.
  const southWall = ring.filter(([lon, lat]) => lon > 0.5 && lon < 0.85 && lat > 0.29 && lat < 0.45)
  const northWall = ring.filter(([lon, lat]) => lon > 0.5 && lon < 0.85 && lat > 0.55 && lat < 0.71)
  assert.ok(southWall.length > 0, 'south fjord wall retains damped coastal extension instead of reverting')
  assert.ok(northWall.length > 0, 'north fjord wall retains damped coastal extension instead of reverting')
  // Zero strict self-crossings in the resulting ring.
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  const cross = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
  const n = ring.length - 1
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue
      assert.equal(cross(ring[i], ring[i + 1], ring[j], ring[j + 1]), false, `no self-crossing between edges ${i} and ${j}`)
    }
  }
})

test('proximate small coastal islands are attributed cleanly to their nearest active realm without stealing across neighbors', () => {
  assert.equal(COASTAL_ISLAND_MAX_AREA_SQ_DEG, 0.5)
  assert.equal(COASTAL_ISLAND_PROXIMITY_DEGREES, 0.25)
  const mainland = square(0, 0, 2, 2)
  // Small coastal island (0.1 x 0.1 = 0.01 sq deg < 0.5) lying 0.10 deg offshore east of mainland.
  const nearIsland = square(2.1, 0.9, 2.2, 1.0)
  // Distant small island (0.40 deg offshore > 0.25) — must NOT be attributed.
  const farIsland = square(2.42, 0.9, 2.52, 1.0)
  // Large island (0.8 x 0.8 = 0.64 sq deg > 0.5) lying 0.10 deg offshore — must NOT be attributed.
  const bigIsland = square(2.1, -0.9, 2.9, -0.1)

  const coasts = createRealmCoasts(landOf(mainland, nearIsland, farIsland, bigIsland))
  // Norway holds the eastern half of mainland (inland frontier at x=0.5, maritime coast at x=2.0).
  const norway = realm('norway', square(0.5, 0, 2, 2))
  const [extended] = coasts.extend([norway], WHOLE)

  assert.equal(extended.geometry.type, 'MultiPolygon', 'realm promoted to MultiPolygon with attributed offshore island')
  assert.deepEqual(Object.keys(extended).sort(), ['geometry', 'id', 'properties', 'type'], 'WeakMap keeps GeoJSON free of extra enumerable keys')
  assert.deepEqual(Object.keys(extended.geometry).sort(), ['coordinates', 'type'])
  const polys = extended.geometry.coordinates
  const covers = (pt) => polys.some((poly) => pointInRing(pt, poly[0]))
  assert.equal(covers([2.15, 0.95]), true, 'proximate small coastal island is attributed to Norway')
  assert.equal(covers([2.47, 0.95]), false, 'distant island beyond 0.25 deg stays bare')
  assert.equal(covers([2.5, -0.5]), false, 'large island >= 0.5 sq deg is not attributed')

  // When two distinct realms sit equidistant on opposite sides of a mid-strait island, neither steals it.
  const rival = realm('rival', square(2.3, 0, 4, 2))
  const [extA, extB] = coasts.extend([norway, rival], WHOLE)
  const coversOf = (feature, pt) => {
    const list = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
    return list.some((poly) => pointInRing(pt, poly[0]))
  }
  assert.equal(coversOf(extA, [2.15, 0.95]), false, 'disputed equidistant island is not claimed by A')
  assert.equal(coversOf(extB, [2.15, 0.95]), false, 'disputed equidistant island is not claimed by B')

  // Inland boundaries omit the maritime coast and detached coastal island while keeping the inland frontier (x=0.5).
  const inland = coasts.inlandBoundaries([extended])
  assert.equal(inland.length, 1)
  assert.equal(inland[0].geometry.type, 'MultiLineString')
  assert.equal(inland[0].geometry.coordinates.length, 1, 'only the single inland frontier run survives')
  for (const run of inland[0].geometry.coordinates) {
    for (const [lon] of run) {
      assert.equal(lon, 0.5, `expected inland frontier at x=0.5, got x=${lon}`)
    }
  }
})

test('inlandBoundaries skips detached coastal islands, omits shore overshoots, and clips to an optional region', () => {
  const mainland = square(0, 0, 4, 4)
  const offshoreIsland = square(4.1, 1.5, 4.2, 1.6)
  const coasts = createRealmCoasts(landOf(mainland, offshoreIsland))
  // West edge sits far inland at x=1.5; east edge stops 0.05° short of the x=4.0 shore and extends past it.
  const coastalRealm = realm('coastal', square(1.5, 0.5, 3.95, 3.5))
  const [extended] = coasts.extend([coastalRealm], WHOLE)
  assert.equal(extended.geometry.type, 'MultiPolygon', 'offshore island attached')

  const fullInland = coasts.inlandBoundaries([extended])
  assert.equal(fullInland.length, 1)
  const runs = fullInland[0].geometry.coordinates
  const allPoints = runs.flat()
  // No point from the detached offshore island (lon >= 4.09) appears at all.
  assert.equal(allPoints.some(([lon]) => lon >= 4.09), false, 'detached island is omitted completely')
  // No emitted inland segment runs along the extended east coast (midpoint lon > 3.98).
  const hasCoastalSegment = runs.some((run) => {
    for (let i = 0; i < run.length - 1; i += 1) {
      if ((run[i][0] + run[i + 1][0]) / 2 > 3.98) return true
    }
    return false
  })
  assert.equal(hasCoastalSegment, false, 'extended coastal overshoot segments are omitted')
  assert.equal(allPoints.some(([lon]) => lon === 1.5), true, 'west inland frontier is preserved')

  // Region overlapping only the western inland frontier keeps it; region far away returns empty.
  const westTile = { west: 1.0, south: 0.0, east: 2.0, north: 4.0, crossesAntimeridian: false }
  const clippedWest = coasts.inlandBoundaries([extended], westTile)
  assert.equal(clippedWest.length, 1)
  assert.equal(clippedWest[0].geometry.coordinates.flat().some(([lon]) => lon === 1.5), true)

  const farEastTile = { west: 10.0, south: 10.0, east: 12.0, north: 12.0, crossesAntimeridian: false }
  assert.deepEqual(coasts.inlandBoundaries([extended], farEastTile), [])
})
