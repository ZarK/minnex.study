// The sea as vector tiles, cut from the installed Natural Earth land the parchment ground
// draws. The map paints these tiles in the water color above the historical realm, land-use
// and environment fills and below the coastline, lakes, rivers and labels, so a realm whose
// source outline is coarser than the coast stops exactly at the drawn shore at every zoom.
//
// Each tile holds the open sea as polygons: a square a little larger than the tile, with the
// land that lies in the tile as holes, plus the land's own holes (the Caspian) as sea again.
// Two shapes would make MapLibre's triangulation paint a whole tile of water over land, and
// both are kept out on purpose:
//   - a hole touching its outer ring. Land is clipped to the tile here, as simple rings, and
//     the square sits two units outside that clip. One inverted world polygon handed to the
//     browser would not do: the browser clips it again per tile, and every coast that leaves
//     the tile then runs along the square's own edge.
//   - holes touching each other. geojson-vt's clipper joins the pieces of a coast along the
//     tile edge with zero-width corridors, which cross other islands' edges, so the land is
//     clipped by this module's own walk instead (inside stretches of each ring, joined along
//     the clip square), which yields separate simple pieces.
//
// Vertices are thinned exactly as MapLibre's GeoJSON source thins the land fill (geojson-vt's
// Douglas-Peucker importance, 0.375 px at 512 px tiles), and rounded the same way, so the
// sea's coast is the land fill's coast vertex for vertex instead of a near miss.

import { appendAll } from '../../array-safe.mjs'
import { fromGeojsonVt } from '@maplibre/vt-pbf'

export const WORLD_SEA_TILE_LAYER = 'sea'
export const WORLD_LAND_TILE_LAYER = 'land'
export const WORLD_COASTLINE_TILE_LAYER = 'coastline'
export const WORLD_LAKES_TILE_LAYER = 'lakes'
export const WORLD_LAKES_LINE_TILE_LAYER = 'lakes-line'
export const WORLD_PHYSICAL_TILE_LAYERS = Object.freeze([
  WORLD_SEA_TILE_LAYER,
  WORLD_LAND_TILE_LAYER,
  WORLD_COASTLINE_TILE_LAYER,
  WORLD_LAKES_TILE_LAYER,
  WORLD_LAKES_LINE_TILE_LAYER,
])
export const WORLD_SEA_TILE_EXTENT = 8192
export const WORLD_SEA_TILE_MAX_ZOOM = 14
// MapLibre's GeoJSON defaults for 512 px tiles: maxzoom 18 and a 0.375 px tolerance, in
// 8192-unit tile space.
const LAND_FILL_MAX_ZOOM = 18
const LAND_FILL_TOLERANCE = 0.375 * (WORLD_SEA_TILE_EXTENT / 512)
// Land is clipped four pixels past the tile edge; the square lies two units further out.
const LAND_CLIP_BUFFER = 64
const OUTER_MARGIN = 2
// MapLibre triangulates at most this many rings per polygon (EARCUT_MAX_RINGS).
const MAX_RINGS_PER_POLYGON = 500
const MAX_ENCODED_TILES = 512
// Web Mercator pole clamp threshold: coastline segments pinned strictly along the south/north
// Mercator frame edge (e.g. Antarctica's -85.05° closure line) are omitted from coastline strokes.
const MERCATOR_POLE_CLAMP_EPSILON = 1e-4

export function parseWorldSeaTileRequest(zRaw, xRaw, yRaw) {
  const z = parseTileInteger(zRaw, 'z')
  const x = parseTileInteger(xRaw, 'x')
  const y = parseTileInteger(yRaw, 'y')
  if (z > WORLD_SEA_TILE_MAX_ZOOM) {
    throw requestProblem(400, 'invalid-shape', `z must be between 0 and ${WORLD_SEA_TILE_MAX_ZOOM}.`)
  }
  const tilesPerAxis = 2 ** z
  if (x >= tilesPerAxis || y >= tilesPerAxis) {
    throw requestProblem(400, 'invalid-shape', `x and y must be between 0 and ${tilesPerAxis - 1} at zoom ${z}.`)
  }
  return { z, x, y }
}

// landCollection: the GeoJSON FeatureCollection of installed land polygons (1:10m land +
// minor islands when installed, falling back cleanly to 1:50m land).
// options.lakes: optional GeoJSON FeatureCollection of installed lake polygons (1:10m lakes
// when installed, falling back cleanly to 1:50m lakes).
// Emits five exact-parity MVT layers on one 8192-unit tile grid:
//   - sea        (Polygon): open sea & inland seas masking historical overlays cleanly to shore
//   - land       (Polygon): exact complement land polygons sharing every vertex with sea
//   - coastline  (LineString): interior shoreline stretches sharing every vertex with sea & land
//   - lakes      (Polygon): clipped lake polygons with island holes preserved
//   - lakes-line (LineString): interior lake shoreline stretches with zero tile-edge seams
export function createWorldSeaTiles(landCollection, { lakes: lakesCollection = null } = {}) {
  const rings = preparedLandRings(landCollection)
  const lakePolygons = preparedLakePolygons(lakesCollection)
  const encoded = new Map()
  return {
    // The tile's sea polygons in tile coordinates, each [outer, ...holes].
    polygons(z, x, y) {
      return physicalTileLayers(rings, lakePolygons, z, x, y).seaPolygons
    },
    // All five exact-parity tile layers in tile coordinates.
    layers(z, x, y) {
      return physicalTileLayers(rings, lakePolygons, z, x, y)
    },
    tile(z, x, y) {
      const key = `${z}/${x}/${y}`
      const cached = encoded.get(key)
      if (cached) {
        encoded.delete(key)
        encoded.set(key, cached)
        return cached
      }
      const built = physicalTileLayers(rings, lakePolygons, z, x, y)
      const seaFeatures = built.seaPolygons.map((polygon) => ({ type: 3, geometry: polygon, tags: {} }))
      const landFeatures = built.landPolygons.map((polygon) => ({ type: 3, geometry: polygon, tags: {} }))
      const coastlineFeatures = built.coastlines.map((entry) => ({ type: 2, geometry: [entry.line], tags: entry.tags }))
      const lakeFeatures = built.lakes.map((entry) => ({ type: 3, geometry: entry.polygon, tags: entry.tags }))
      const lakeLineFeatures = built.lakeLines.map((entry) => ({ type: 2, geometry: [entry.line], tags: entry.tags }))
      const bytes = fromGeojsonVt(
        {
          [WORLD_SEA_TILE_LAYER]: { features: seaFeatures },
          [WORLD_LAND_TILE_LAYER]: { features: landFeatures },
          [WORLD_COASTLINE_TILE_LAYER]: { features: coastlineFeatures },
          [WORLD_LAKES_TILE_LAYER]: { features: lakeFeatures },
          [WORLD_LAKES_LINE_TILE_LAYER]: { features: lakeLineFeatures },
        },
        { extent: WORLD_SEA_TILE_EXTENT, version: 2 },
      )
      encoded.set(key, bytes)
      if (encoded.size > MAX_ENCODED_TILES) encoded.delete(encoded.keys().next().value)
      return bytes
    },
  }
}

// --- the land and lakes, projected once --------------------------------------------------

// Every land ring in Web Mercator units (0..1 across the world), each vertex carrying the
// squared Douglas-Peucker distance at which geojson-vt would drop it, plus whether the ring
// is a hole in the land (an inland sea).
function preparedLandRings(landCollection) {
  const baseTolerance = (LAND_FILL_TOLERANCE / ((1 << LAND_FILL_MAX_ZOOM) * WORLD_SEA_TILE_EXTENT)) ** 2
  const prepared = []
  for (const feature of landCollection?.features ?? []) {
    const scalerank = typeof feature?.properties?.scalerank === 'number' ? feature.properties.scalerank : 0
    const minorIsland = feature?.properties?.minorIsland === true || scalerank >= 7
    const polygons = feature?.geometry?.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature?.geometry?.type === 'MultiPolygon' ? feature.geometry.coordinates : []
    for (const polygon of polygons) {
      polygon.forEach((ring, index) => {
        const projected = projectedRing(ring, baseTolerance)
        if (projected) prepared.push({ ...projected, hole: index > 0, scalerank, minorIsland })
      })
    }
  }
  return prepared
}

function preparedLakePolygons(lakesCollection) {
  const baseTolerance = (LAND_FILL_TOLERANCE / ((1 << LAND_FILL_MAX_ZOOM) * WORLD_SEA_TILE_EXTENT)) ** 2
  const prepared = []
  for (const feature of lakesCollection?.features ?? []) {
    const name = typeof feature?.properties?.name === 'string' && feature.properties.name.trim() !== ''
      ? feature.properties.name.trim()
      : null
    const scalerank = typeof feature?.properties?.scalerank === 'number' ? feature.properties.scalerank : 9
    const polygons = feature?.geometry?.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature?.geometry?.type === 'MultiPolygon' ? feature.geometry.coordinates : []
    for (const polygon of polygons) {
      if (!Array.isArray(polygon) || polygon.length === 0) continue
      const outer = projectedRing(polygon[0], baseTolerance)
      if (!outer) continue
      const holes = []
      for (let index = 1; index < polygon.length; index += 1) {
        const hole = projectedRing(polygon[index], baseTolerance)
        if (hole) holes.push(hole)
      }
      prepared.push({ outer, holes, name, scalerank, bounds: outer.bounds })
    }
  }
  return prepared
}

function projectedRing(ring, baseTolerance) {
  if (!Array.isArray(ring) || ring.length < 4) return null
  const coordinates = new Float64Array(ring.length * 3)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let area = 0
  ring.forEach(([longitude, latitude], index) => {
    const x = longitude / 360 + 0.5
    const sine = Math.sin((latitude * Math.PI) / 180)
    const unclamped = 0.5 - (0.25 * Math.log((1 + sine) / (1 - sine))) / Math.PI
    const y = unclamped < 0 ? 0 : unclamped > 1 ? 1 : unclamped
    coordinates[index * 3] = x
    coordinates[index * 3 + 1] = y
    if (index > 0) area += coordinates[index * 3 - 3] * y - x * coordinates[index * 3 - 2]
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  })
  const last = coordinates.length - 3
  simplifyImportance(coordinates, 0, last, baseTolerance)
  coordinates[2] = 1
  coordinates[last + 2] = 1
  const size = Math.abs(area / 2)
  return size > 0 ? { coordinates, size, bounds: [minX, minY, maxX, maxY] } : null
}

// geojson-vt's optimized Douglas-Peucker: stores each kept vertex's squared distance as its
// importance, so one pass serves every zoom.
function simplifyImportance(coordinates, first, last, sqTolerance) {
  let maxSqDistance = sqTolerance
  const middle = first + ((last - first) >> 1)
  let closestToMiddle = last - first
  let index
  const ax = coordinates[first]
  const ay = coordinates[first + 1]
  const bx = coordinates[last]
  const by = coordinates[last + 1]
  for (let i = first + 3; i < last; i += 3) {
    const distance = squaredSegmentDistance(coordinates[i], coordinates[i + 1], ax, ay, bx, by)
    if (distance > maxSqDistance) {
      index = i
      maxSqDistance = distance
    } else if (distance === maxSqDistance) {
      const toMiddle = Math.abs(i - middle)
      if (toMiddle < closestToMiddle) {
        index = i
        closestToMiddle = toMiddle
      }
    }
  }
  if (maxSqDistance > sqTolerance) {
    if (index - first > 3) simplifyImportance(coordinates, first, index, sqTolerance)
    coordinates[index + 2] = maxSqDistance
    if (last - index > 3) simplifyImportance(coordinates, index, last, sqTolerance)
  }
}

function squaredSegmentDistance(px, py, startX, startY, endX, endY) {
  let x = startX
  let y = startY
  let dx = endX - x
  let dy = endY - y
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy)
    if (t > 1) {
      x = endX
      y = endY
    } else if (t > 0) {
      x += dx * t
      y += dy * t
    }
  }
  dx = px - x
  dy = py - y
  return dx * dx + dy * dy
}

// --- one tile ------------------------------------------------------------------------------

// All five exact-parity physical layers of tile z/x/y in tile coordinates:
//   - seaPolygons: each [outer, ...holes], outer positive, holes negative (y-down tile space)
//   - landPolygons: exact vertex-for-vertex land complement [outer, ...holes]
//   - coastlines: interior shoreline LineStrings [{ line, tags }] on the same rounded vertices
//   - lakes: clipped lake polygons [{ polygon, tags }]
//   - lakeLines: interior lake shoreline LineStrings [{ line, tags }]
function physicalTileLayers(rings, lakePolygons, z, x, y) {
  const scale = 2 ** z
  const tolerance = LAND_FILL_TOLERANCE / (scale * WORLD_SEA_TILE_EXTENT)
  const sqTolerance = tolerance * tolerance
  const low = -LAND_CLIP_BUFFER
  const high = WORLD_SEA_TILE_EXTENT + LAND_CLIP_BUFFER
  const worldLow = [(x + low / WORLD_SEA_TILE_EXTENT) / scale, (y + low / WORLD_SEA_TILE_EXTENT) / scale]
  const worldHigh = [(x + high / WORLD_SEA_TILE_EXTENT) / scale, (y + high / WORLD_SEA_TILE_EXTENT) / scale]
  const poleMinY = WORLD_SEA_TILE_EXTENT * (MERCATOR_POLE_CLAMP_EPSILON * scale - y)
  const poleMaxY = WORLD_SEA_TILE_EXTENT * ((1 - MERCATOR_POLE_CLAMP_EPSILON) * scale - y)

  const landPieces = []
  const lakePieces = []
  const coastlines = []
  let coveredByLand = false
  let coveredByLake = false
  for (const ring of rings) {
    const [minX, minY, maxX, maxY] = ring.bounds
    if (maxX < worldLow[0] || minX > worldHigh[0] || maxY < worldLow[1] || minY > worldHigh[1]) continue
    // Rings smaller than the tolerance vanish from the land fill too.
    if (ring.size < sqTolerance) continue
    const points = tilePoints(ring.coordinates, sqTolerance, scale, x, y)
    if (points.length < 4) continue
    const oriented = signedArea(points) > 0 ? points : points.toReversed()
    const clipped = clipRingToSquare(oriented, low, high)
    if (clipped === 'covers') {
      if (ring.hole) coveredByLake = true
      else coveredByLand = true
      continue
    }
    if (clipped.length > 0) {
      for (const piece of clipped) (ring.hole ? lakePieces : landPieces).push(piece)
      const tags = ring.minorIsland ? { scalerank: ring.scalerank, minorIsland: true } : { scalerank: ring.scalerank }
      for (const stretch of clipLineToSquare(oriented, low, high, poleMinY, poleMaxY)) {
        coastlines.push({ line: stretch, tags })
      }
    }
  }

  // Open sea is the square minus the land, unless the whole tile is land; an inland sea is
  // sea again inside the land around it (the whole tile, when it lies inside one).
  const roundedLand = roundedRings(landPieces)
  const roundedInlandSeas = roundedRings(lakePieces)
  const square = coveredByLake || !coveredByLand ? { outer: outerSquare(), holes: [] } : null
  const inlandSeas = coveredByLake ? [] : roundedInlandSeas.map((outer) => ({ outer, holes: [] }))
  const islandsInInlandSeas = []
  const outerLandPieces = []
  for (const piece of roundedLand) {
    // Land inside an inland sea (an island in the Caspian) is a hole of that sea, never of
    // the square as well, or the two would overlap.
    const owner = inlandSeas.find((sea) => pointInRing(piece[0], sea.outer)) ?? square
    if (owner) owner.holes.push(piece)
    if (owner && owner !== square) islandsInInlandSeas.push(piece)
    else outerLandPieces.push(piece)
  }
  const seaPolygons = []
  if (square) seaPolygons.push(withRingLimit(square.outer, withoutCrossingRings(square.holes)))
  for (const sea of inlandSeas) {
    const outer = ringRecord(sea.outer)
    // An island lies inside its inland sea by definition; only edges crossing the shore count.
    const holes = withoutCrossingRings(sea.holes).filter((hole) => !edgesCross(ringRecord(hole), outer))
    seaPolygons.push(withRingLimit(sea.outer, holes))
  }

  // Exact vertex-for-vertex land polygons built from the identical clipped rings.
  const landPolygons = []
  if (coveredByLand && !coveredByLake) {
    const inlandHoles = withoutCrossingRings(roundedInlandSeas)
    landPolygons.push(withRingLimit(clipSquare(), inlandHoles))
    for (const island of islandsInInlandSeas) landPolygons.push([island])
  } else if (coveredByLake) {
    for (const piece of roundedLand) landPolygons.push([piece])
  } else {
    const landEntries = outerLandPieces.map((outer) => ({ outer, holes: [] }))
    for (const sea of roundedInlandSeas) {
      const container = landEntries.find((entry) => pointInRing(sea[0], entry.outer))
      if (container) container.holes.push(sea)
    }
    for (const entry of landEntries) {
      if (entry.holes.length === 0) {
        landPolygons.push([entry.outer])
      } else {
        const outer = ringRecord(entry.outer)
        const holes = withoutCrossingRings(entry.holes).filter((hole) => !edgesCross(ringRecord(hole), outer))
        landPolygons.push(withRingLimit(entry.outer, holes))
      }
    }
    for (const island of islandsInInlandSeas) landPolygons.push([island])
  }

  // Clipped 1:10m (or 1:50m) freshwater lakes + interior lake shoreline strokes.
  const lakes = []
  const lakeLines = []
  for (const lake of lakePolygons) {
    const [minX, minY, maxX, maxY] = lake.bounds
    if (maxX < worldLow[0] || minX > worldHigh[0] || maxY < worldLow[1] || minY > worldHigh[1]) continue
    if (lake.outer.size < sqTolerance) continue
    const outerPoints = tilePoints(lake.outer.coordinates, sqTolerance, scale, x, y)
    if (outerPoints.length < 4) continue
    const orientedOuter = signedArea(outerPoints) > 0 ? outerPoints : outerPoints.toReversed()
    const clippedOuter = clipRingToSquare(orientedOuter, low, high)
    if (clippedOuter !== 'covers' && clippedOuter.length === 0) continue

    const tags = lake.name ? { name: lake.name, scalerank: lake.scalerank } : { scalerank: lake.scalerank }
    if (clippedOuter !== 'covers') {
      for (const stretch of clipLineToSquare(orientedOuter, low, high, poleMinY, poleMaxY)) {
        lakeLines.push({ line: stretch, tags })
      }
    }

    const holePieces = []
    for (const hole of lake.holes) {
      const [hMinX, hMinY, hMaxX, hMaxY] = hole.bounds
      if (hMaxX < worldLow[0] || hMinX > worldHigh[0] || hMaxY < worldLow[1] || hMinY > worldHigh[1]) continue
      if (hole.size < sqTolerance) continue
      const holePoints = tilePoints(hole.coordinates, sqTolerance, scale, x, y)
      if (holePoints.length < 4) continue
      const orientedHole = signedArea(holePoints) > 0 ? holePoints : holePoints.toReversed()
      const clippedHole = clipRingToSquare(orientedHole, low, high)
      if (clippedHole === 'covers') continue
      if (clippedHole.length > 0) {
        for (const piece of clippedHole) holePieces.push(piece)
        for (const stretch of clipLineToSquare(orientedHole, low, high, poleMinY, poleMaxY)) {
          lakeLines.push({ line: stretch, tags })
        }
      }
    }
    const roundedHoles = roundedRings(holePieces)

    if (clippedOuter === 'covers') {
      lakes.push({ polygon: withRingLimit(clipSquare(), withoutCrossingRings(roundedHoles)), tags })
    } else {
      for (const outerPiece of roundedRings(clippedOuter)) {
        const containedHoles = roundedHoles.filter((hole) => pointInRing(hole[0], outerPiece))
        if (containedHoles.length === 0) {
          lakes.push({ polygon: [outerPiece], tags })
        } else {
          const outer = ringRecord(outerPiece)
          const validHoles = withoutCrossingRings(containedHoles).filter((hole) => !edgesCross(ringRecord(hole), outer))
          lakes.push({ polygon: withRingLimit(outerPiece, validHoles), tags })
        }
      }
    }
  }

  return { seaPolygons, landPolygons, coastlines, lakes, lakeLines }
}

// The ring's vertices that survive at this zoom, in tile units (not yet rounded).
function tilePoints(coordinates, sqTolerance, scale, x, y) {
  const points = []
  for (let index = 0; index < coordinates.length; index += 3) {
    if (coordinates[index + 2] > sqTolerance) {
      points.push([
        WORLD_SEA_TILE_EXTENT * (coordinates[index] * scale - x),
        WORLD_SEA_TILE_EXTENT * (coordinates[index + 1] * scale - y),
      ])
    }
  }
  return points
}

// Land ∩ square for one ring wound positive: the ring itself when it lies inside, nothing
// when it misses, 'covers' when the whole square is inside it, otherwise the separate simple
// pieces. Each inside stretch runs from where the ring enters the square to where it leaves;
// pieces are closed by walking the square's edge, in the ring's own winding, from each exit
// to the next entry.
function clipRingToSquare(ring, low, high) {
  const inside = ([px, py]) => px >= low && px <= high && py >= low && py <= high
  const stretches = []
  let current = null
  for (let index = 0; index < ring.length - 1; index += 1) {
    const start = ring[index]
    const end = ring[index + 1]
    const span = clipSegment(start, end, low, high)
    if (!span) continue
    const [t0, t1] = span
    const entry = t0 > 0 ? onSquare(lerp(start, end, t0), low, high) : start
    const exit = t1 < 1 ? onSquare(lerp(start, end, t1), low, high) : end
    if (t0 > 0 || !current) {
      if (current && t0 > 0) {
        // The ring left the square earlier without an exit being recorded (a vertex exactly
        // on the edge); close the stretch where it stood.
        stretches.push(current)
      }
      current = { points: [entry] }
    }
    current.points.push(exit)
    if (t1 < 1) {
      stretches.push(current)
      current = null
    }
  }
  if (current) {
    // The walk ended inside: it joins the stretch the ring began with.
    if (stretches.length > 0 && inside(ring[0]) && samePoint(stretches[0].points[0], ring[0])) {
      stretches[0].points = [...current.points, ...stretches[0].points.slice(1)]
    } else {
      stretches.push(current)
    }
  }
  const crossing = stretches.filter((stretch) => onSquareEdge(stretch.points[0], low, high) || onSquareEdge(stretch.points.at(-1), low, high))
  if (crossing.length === 0) {
    if (ring.every(inside)) return [ring]
    const center = [(low + high) / 2, (low + high) / 2]
    return pointInRing(center, ring) ? 'covers' : []
  }

  const perimeter = 4 * (high - low)
  const position = (point) => squarePosition(point, low, high)
  const unused = new Set(crossing)
  const pieces = []
  while (unused.size > 0) {
    const first = unused.values().next().value
    const piece = []
    let stretch = first
    do {
      unused.delete(stretch)
      appendAll(piece, stretch.points)
      const exitAt = position(stretch.points.at(-1))
      let next = null
      let nextDistance = Infinity
      for (const candidate of crossing) {
        if (candidate !== first && !unused.has(candidate)) continue
        let distance = position(candidate.points[0]) - exitAt
        if (distance < 0) distance += perimeter
        if (distance < nextDistance) {
          nextDistance = distance
          next = candidate
        }
      }
      for (const corner of cornersBetween(exitAt, exitAt + nextDistance, low, high)) piece.push(corner)
      stretch = next
    } while (stretch && stretch !== first)
    piece.push(piece[0])
    if (piece.length >= 4) pieces.push(piece)
  }
  return pieces
}

// Clips a closed ring into open interior line stretches inside [low, high], omitting any
// tile-border closing edges and pole-clamp frame edges, rounded to the exact same integer
// grid as polygon rings so coastline/lakes-line share every vertex with sea & land.
function clipLineToSquare(ring, low, high, poleMinY, poleMaxY) {
  const stretches = []
  let current = null
  let firstStartedInside = false
  for (let index = 0; index < ring.length - 1; index += 1) {
    const start = ring[index]
    const end = ring[index + 1]
    if ((start[1] >= poleMaxY && end[1] >= poleMaxY) || (start[1] <= poleMinY && end[1] <= poleMinY)) {
      if (current) {
        stretches.push(current)
        current = null
      }
      continue
    }
    const span = clipSegment(start, end, low, high)
    if (!span) {
      if (current) {
        stretches.push(current)
        current = null
      }
      continue
    }
    const [t0, t1] = span
    const entry = t0 > 0 ? onSquare(lerp(start, end, t0), low, high) : start
    const exit = t1 < 1 ? onSquare(lerp(start, end, t1), low, high) : end
    if (t0 > 0 || !current) {
      if (current && t0 > 0) stretches.push(current)
      if (index === 0 && t0 === 0) firstStartedInside = true
      current = [entry]
    }
    current.push(exit)
    if (t1 < 1) {
      stretches.push(current)
      current = null
    }
  }
  if (current) {
    if (stretches.length > 0 && firstStartedInside && samePoint(current.at(-1), stretches[0][0])) {
      stretches[0] = [...current, ...stretches[0].slice(1)]
    } else {
      stretches.push(current)
    }
  }
  const rounded = []
  for (const stretch of stretches) {
    const points = []
    for (const [px, py] of stretch) {
      const point = [Math.round(px), Math.round(py)]
      if (points.length === 0 || !samePoint(points.at(-1), point)) points.push(point)
    }
    if (points.length >= 2) rounded.push(points)
  }
  return rounded
}

// Liang-Barsky: the parameter span of segment start->end inside the square, or null.
function clipSegment(start, end, low, high) {
  let t0 = 0
  let t1 = 1
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  for (const [p, q] of [[-dx, start[0] - low], [dx, high - start[0]], [-dy, start[1] - low], [dy, high - start[1]]]) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const t = q / p
      if (p < 0) {
        if (t > t1) return null
        if (t > t0) t0 = t
      } else {
        if (t < t0) return null
        if (t < t1) t1 = t
      }
    }
  }
  return t0 <= t1 ? [t0, t1] : null
}

// Distance along the square's edge, wound positive in y-down tile space: top edge left to
// right, right edge downward, bottom edge right to left, left edge upward.
function squarePosition([px, py], low, high) {
  const side = high - low
  if (py <= low) return px - low
  if (px >= high) return side + (py - low)
  if (py >= high) return 2 * side + (high - px)
  return 3 * side + (high - py)
}

function cornersBetween(from, to, low, high) {
  const side = high - low
  const corners = [[high, low], [high, high], [low, high], [low, low]]
  const passed = []
  for (let lap = 0; lap < 2; lap += 1) {
    for (let index = 0; index < 4; index += 1) {
      const at = (index + 1) * side + lap * 4 * side
      if (at > from && at < to) passed.push(corners[index])
    }
  }
  return passed
}

// A computed crossing lands on the square's edge up to rounding; put it exactly there so the
// walk along the edge places it on the right side.
function onSquare([px, py], low, high) {
  const snap = (value) => (Math.abs(value - low) < 1e-6 ? low : Math.abs(value - high) < 1e-6 ? high : value)
  return [snap(px), snap(py)]
}

function onSquareEdge([px, py], low, high) {
  return px === low || px === high || py === low || py === high
}

function lerp(start, end, t) {
  return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]
}

function samePoint(first, second) {
  return first[0] === second[0] && first[1] === second[1]
}

// Integer tile coordinates as geojson-vt writes them; repeated vertices and rings that round
// away to nothing are dropped.
function roundedRings(rings) {
  const rounded = []
  for (const ring of rings) {
    const points = []
    for (const [px, py] of ring) {
      const point = [Math.round(px), Math.round(py)]
      if (points.length === 0 || !samePoint(points.at(-1), point)) points.push(point)
    }
    if (points.length > 1 && !samePoint(points[0], points.at(-1))) points.push(points[0])
    if (points.length >= 4 && signedArea(points) !== 0) rounded.push(points)
  }
  return rounded
}

// Thinning and rounding each ring on its own can, at world scale, leave a small island
// crossing the coast beside it. Overlapping land fills do not care; crossing holes break the
// triangulation of the whole tile (holes that merely touch are fine). Rings are kept largest
// first and one that crosses or lies inside a ring already kept is left out: at the zooms
// where that happens it is a pixel or two against land drawn right beside it. Holes come
// back reversed, the way a hole is wound.
function withoutCrossingRings(rings, maxRings = MAX_RINGS_PER_POLYGON - 1) {
  const kept = []
  const ordered = rings.map(ringRecord).sort((first, second) => second.area - first.area)
  for (const candidate of ordered) {
    if (kept.length >= maxRings) break
    if (kept.some((other) => boundsOverlap(candidate.bounds, other.bounds) && ringsCross(candidate, other))) continue
    kept.push(candidate)
  }
  return kept.map(({ ring }) => ring.toReversed())
}

function ringRecord(ring) {
  return { ring, area: Math.abs(signedArea(ring)), bounds: ringBounds(ring) }
}

// MapLibre drops the smallest rings past its limit. Only the single world tile (zoom 0) has
// more land rings than that; trimming here keeps the choice explicit, and the islands left
// out are the smallest, far below a pixel at that scale.
function withRingLimit(outer, holes) {
  if (holes.length < MAX_RINGS_PER_POLYGON) return [outer, ...holes]
  const largest = holes
    .map((ring) => ({ ring, area: Math.abs(signedArea(ring)) }))
    .sort((first, second) => second.area - first.area)
    .slice(0, MAX_RINGS_PER_POLYGON - 1)
    .map(({ ring }) => ring)
  return [outer, ...largest]
}

function outerSquare() {
  const low = -LAND_CLIP_BUFFER - OUTER_MARGIN
  const high = WORLD_SEA_TILE_EXTENT + LAND_CLIP_BUFFER + OUTER_MARGIN
  return [[low, low], [high, low], [high, high], [low, high], [low, low]]
}

function clipSquare() {
  const low = -LAND_CLIP_BUFFER
  const high = WORLD_SEA_TILE_EXTENT + LAND_CLIP_BUFFER
  return [[low, low], [high, low], [high, high], [low, high], [low, low]]
}

function ringsCross(first, second) {
  return strictlyInside(first.ring, second.ring) || strictlyInside(second.ring, first.ring) || edgesCross(first, second)
}

function edgesCross(first, second) {
  const firstRing = first.ring
  const secondRing = second.ring
  for (let index = 0; index < firstRing.length - 1; index += 1) {
    const a = firstRing[index]
    const b = firstRing[index + 1]
    const segmentBounds = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
    if (!boundsOverlap(segmentBounds, second.bounds)) continue
    for (let other = 0; other < secondRing.length - 1; other += 1) {
      if (segmentsCross(a, b, secondRing[other], secondRing[other + 1])) return true
    }
  }
  return false
}

// One ring lies inside the other when one of its vertices is inside and off the other's edge.
function strictlyInside(ring, container) {
  const vertex = ring.find((point) => !onRing(point, container))
  return vertex ? pointInRing(vertex, container) : false
}

function onRing(point, ring) {
  for (let index = 0; index < ring.length - 1; index += 1) {
    if (orientation(ring[index], ring[index + 1], point) === 0 && onSegment(ring[index], point, ring[index + 1])) return true
  }
  return false
}

// A proper crossing: each segment's ends lie strictly on opposite sides of the other.
function segmentsCross(a, b, c, d) {
  const abc = orientation(a, b, c)
  const abd = orientation(a, b, d)
  const cda = orientation(c, d, a)
  const cdb = orientation(c, d, b)
  return abc !== 0 && abd !== 0 && cda !== 0 && cdb !== 0 && abc !== abd && cda !== cdb
}

function orientation(a, b, c) {
  return Math.sign((b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]))
}

function onSegment(a, point, b) {
  return point[0] >= Math.min(a[0], b[0]) && point[0] <= Math.max(a[0], b[0])
    && point[1] >= Math.min(a[1], b[1]) && point[1] <= Math.max(a[1], b[1])
}

function ringBounds(ring) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [px, py] of ring) {
    minX = Math.min(minX, px)
    minY = Math.min(minY, py)
    maxX = Math.max(maxX, px)
    maxY = Math.max(maxY, py)
  }
  return [minX, minY, maxX, maxY]
}

function boundsOverlap(first, second) {
  return first[0] <= second[2] && second[0] <= first[2] && first[1] <= second[3] && second[1] <= first[3]
}

function signedArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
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

function parseTileInteger(raw, name) {
  const text = String(raw ?? '')
  if (!/^\d{1,6}$/.test(text)) throw requestProblem(400, 'invalid-shape', `${name} must be a non-negative integer.`)
  return Number(text)
}

function requestProblem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}
