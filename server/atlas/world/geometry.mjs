const COORDINATE_TYPES = new Set(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'])

export function geometryBounds(geometry) {
  assertGeometry(geometry)
  const bounds = [Infinity, Infinity, -Infinity, -Infinity]
  visitCoordinates(geometry.coordinates, ([longitude, latitude]) => {
    assertLonLat(longitude, latitude)
    bounds[0] = Math.min(bounds[0], longitude)
    bounds[1] = Math.min(bounds[1], latitude)
    bounds[2] = Math.max(bounds[2], longitude)
    bounds[3] = Math.max(bounds[3], latitude)
  })
  if (!bounds.every(Number.isFinite)) throw new Error('GEOMETRY_HAS_NO_COORDINATES')
  return bounds
}

export function countGeometryPoints(geometry) {
  assertGeometry(geometry)
  let count = 0
  visitCoordinates(geometry.coordinates, () => { count += 1 })
  return count
}

export function simplifyGeometry(geometry, tolerance) {
  assertGeometry(geometry)
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('GEOMETRY_TOLERANCE_INVALID')
  if (tolerance === 0 || geometry.type === 'Point' || geometry.type === 'MultiPoint') return structuredClone(geometry)

  const simplifyLine = (line) => douglasPeucker(line, tolerance)
  const simplifyRing = (ring) => simplifyClosedRing(ring, tolerance)
  let coordinates
  switch (geometry.type) {
    case 'LineString': coordinates = simplifyLine(geometry.coordinates); break
    case 'MultiLineString': coordinates = geometry.coordinates.map(simplifyLine); break
    case 'Polygon': coordinates = geometry.coordinates.map(simplifyRing).filter((ring) => ring.length >= 4); break
    case 'MultiPolygon':
      coordinates = geometry.coordinates
        .map((polygon) => polygon.map(simplifyRing).filter((ring) => ring.length >= 4))
        .filter((polygon) => polygon.length > 0)
      break
    default: coordinates = structuredClone(geometry.coordinates)
  }
  return { type: geometry.type, coordinates }
}

function simplifyClosedRing(source, tolerance) {
  if (!Array.isArray(source) || source.length < 4) return []
  const points = source.map(copyPoint)
  if (samePoint(points[0], points.at(-1))) points.pop()
  if (points.length <= 3) return closeRing(points)

  // A closed ring has no natural endpoints. Split it at an approximately farthest pair, run
  // Douglas-Peucker on both arcs, then rejoin. This avoids the severe collapse produced by
  // treating identical first/last coordinates as an ordinary line's endpoints.
  let firstIndex = 0
  for (let index = 1; index < points.length; index += 1) {
    if (points[index][0] < points[firstIndex][0] || (points[index][0] === points[firstIndex][0] && points[index][1] < points[firstIndex][1])) {
      firstIndex = index
    }
  }
  let secondIndex = firstIndex
  let farthest = -1
  for (let index = 0; index < points.length; index += 1) {
    const distance = squaredDistance(points[firstIndex], points[index])
    if (distance > farthest) {
      farthest = distance
      secondIndex = index
    }
  }
  if (firstIndex === secondIndex) return closeRing(points.slice(0, 3))

  const firstArc = circularSlice(points, firstIndex, secondIndex)
  const secondArc = circularSlice(points, secondIndex, firstIndex)
  const simplifiedFirst = douglasPeucker(firstArc, tolerance)
  const simplifiedSecond = douglasPeucker(secondArc, tolerance)
  const merged = simplifiedFirst.slice(0, -1).concat(simplifiedSecond.slice(0, -1))
  if (merged.length < 3) return closeRing(points.slice(0, 3))
  return closeRing(merged)
}

function circularSlice(points, start, end) {
  const result = [points[start]]
  let index = start
  while (index !== end) {
    index = (index + 1) % points.length
    result.push(points[index])
  }
  return result
}

function douglasPeucker(source, tolerance) {
  if (!Array.isArray(source) || source.length <= 2) return Array.isArray(source) ? source.map(copyPoint) : []
  const points = source.map(copyPoint)
  const toleranceSquared = tolerance * tolerance
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]

  while (stack.length > 0) {
    const [start, end] = stack.pop()
    let largestDistance = toleranceSquared
    let largestIndex = -1
    for (let index = start + 1; index < end; index += 1) {
      const distance = squaredSegmentDistance(points[index], points[start], points[end])
      if (distance > largestDistance) {
        largestDistance = distance
        largestIndex = index
      }
    }
    if (largestIndex >= 0) {
      keep[largestIndex] = 1
      stack.push([start, largestIndex], [largestIndex, end])
    }
  }

  return points.filter((_, index) => keep[index] === 1)
}

function squaredSegmentDistance(point, start, end) {
  let x = start[0]
  let y = start[1]
  let dx = end[0] - x
  let dy = end[1] - y
  if (dx !== 0 || dy !== 0) {
    const ratio = ((point[0] - x) * dx + (point[1] - y) * dy) / (dx * dx + dy * dy)
    if (ratio > 1) {
      x = end[0]
      y = end[1]
    } else if (ratio > 0) {
      x += dx * ratio
      y += dy * ratio
    }
  }
  dx = point[0] - x
  dy = point[1] - y
  return dx * dx + dy * dy
}

function squaredDistance(first, second) {
  const dx = first[0] - second[0]
  const dy = first[1] - second[1]
  return dx * dx + dy * dy
}

function closeRing(points) {
  const closed = points.map(copyPoint)
  if (closed.length > 0 && !samePoint(closed[0], closed.at(-1))) closed.push(copyPoint(closed[0]))
  return closed
}

function copyPoint(point) {
  if (!Array.isArray(point) || point.length < 2) throw new Error('GEOMETRY_POINT_INVALID')
  assertLonLat(point[0], point[1])
  return [roundCoordinate(point[0]), roundCoordinate(point[1])]
}

function roundCoordinate(value) {
  return Math.round(value * 1e6) / 1e6
}

function samePoint(first, second) {
  return first[0] === second[0] && first[1] === second[1]
}

function visitCoordinates(value, visitor) {
  if (Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    visitor(value)
    return
  }
  if (!Array.isArray(value)) throw new Error('GEOMETRY_COORDINATES_INVALID')
  for (const child of value) visitCoordinates(child, visitor)
}

function assertGeometry(geometry) {
  if (!geometry || typeof geometry !== 'object' || !COORDINATE_TYPES.has(geometry.type) || !Array.isArray(geometry.coordinates)) {
    throw new Error('GEOMETRY_INVALID')
  }
}

function assertLonLat(longitude, latitude) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new Error(`GEOMETRY_COORDINATE_OUT_OF_RANGE:${longitude},${latitude}`)
  }
}
