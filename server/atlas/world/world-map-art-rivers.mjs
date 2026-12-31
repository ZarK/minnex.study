const EARTH_KM_PER_LATITUDE_DEGREE = 110.574
const EARTH_KM_PER_LONGITUDE_DEGREE = 111.32

// Builds a small immutable spatial index over authentic river line segments.
// The map-art builder uses it offline. Runtime tile requests never perform a
// nearest-line search.
export function createRiverSegmentLookup(rivers, { bucketDegrees = 3 } = {}) {
  if (!Array.isArray(rivers) || !(bucketDegrees > 0 && bucketDegrees <= 15)) {
    throw new TypeError('MAP_ART_RIVER_LOOKUP_INVALID')
  }
  const buckets = new Map()
  const endpoints = []
  let segmentId = 0
  for (const river of rivers) {
    if (!river || !Array.isArray(river.parts)) throw new TypeError('MAP_ART_RIVER_GEOMETRY_INVALID')
    const scalerank = Number.isFinite(river.scalerank) ? Number(river.scalerank) : 9
    const featureClass = String(river.featureClass ?? '')
    for (let partIndex = 0; partIndex < river.parts.length; partIndex += 1) {
      const part = river.parts[partIndex]
      if (!Array.isArray(part) || part.length < 2) continue
      const first = normalizePoint(part[0])
      const firstInner = normalizePoint(part[1])
      const last = normalizePoint(part.at(-1))
      const lastInner = normalizePoint(part.at(-2))
      if (!first || !firstInner || !last || !lastInner) continue
      endpoints.push({
        riverId: String(river.id),
        name: String(river.name ?? ''),
        featureClass,
        scalerank,
        longitude: first.longitude,
        latitude: first.latitude,
        innerLongitude: firstInner.longitude,
        innerLatitude: firstInner.latitude,
        end: 'first',
      })
      endpoints.push({
        riverId: String(river.id),
        name: String(river.name ?? ''),
        featureClass,
        scalerank,
        longitude: last.longitude,
        latitude: last.latitude,
        innerLongitude: lastInner.longitude,
        innerLatitude: lastInner.latitude,
        end: 'last',
      })
      for (let point = 1; point < part.length; point += 1) {
        const start = normalizePoint(part[point - 1])
        const end = normalizePoint(part[point])
        if (!start || !end || (start.longitude === end.longitude && start.latitude === end.latitude)) continue
        const unwrappedEndLongitude = unwrapLongitude(end.longitude, start.longitude)
        const segment = Object.freeze({
          id: segmentId++,
          riverId: String(river.id),
          name: String(river.name ?? ''),
          featureClass,
          scalerank,
          startLongitude: start.longitude,
          startLatitude: start.latitude,
          endLongitude: unwrappedEndLongitude,
          endLatitude: end.latitude,
        })
        indexSegment(buckets, segment, bucketDegrees)
      }
    }
  }
  if (segmentId === 0) throw new Error('MAP_ART_RIVER_SEGMENTS_EMPTY')
  const endpointDegrees = new Map()
  for (const endpoint of endpoints) {
    if (endpoint.featureClass !== 'River') continue
    const key = endpointTopologyKey(endpoint)
    endpointDegrees.set(key, (endpointDegrees.get(key) ?? 0) + 1)
  }
  const frozenEndpoints = endpoints.map((endpoint) => Object.freeze({
    ...endpoint,
    topologyDegree: endpoint.featureClass === 'River'
      ? endpointDegrees.get(endpointTopologyKey(endpoint)) ?? 0
      : 0,
  }))
  return Object.freeze({
    bucketDegrees,
    buckets,
    endpoints: Object.freeze(frozenEndpoints),
    segmentCount: segmentId,
  })
}

export function nearestRiverContext(lookup, longitude, latitude, { maximumDistanceKm = 25 } = {}) {
  if (!lookup?.buckets || !(Number.isFinite(maximumDistanceKm) && maximumDistanceKm > 0)) {
    throw new TypeError('MAP_ART_RIVER_QUERY_INVALID')
  }
  const point = normalizePoint([longitude, latitude])
  if (!point) return null
  const latitudeBucketRadius = Math.max(1, Math.ceil(
    maximumDistanceKm / (EARTH_KM_PER_LATITUDE_DEGREE * lookup.bucketDegrees),
  ))
  const longitudeKmPerDegree = EARTH_KM_PER_LONGITUDE_DEGREE
    * Math.max(1e-6, Math.cos(point.latitude * Math.PI / 180))
  const longitudeBucketRadius = Math.min(
    Math.ceil(180 / lookup.bucketDegrees),
    Math.max(1, Math.ceil(maximumDistanceKm / (longitudeKmPerDegree * lookup.bucketDegrees))),
  )
  const originX = longitudeBucket(point.longitude, lookup.bucketDegrees)
  const originY = latitudeBucket(point.latitude, lookup.bucketDegrees)
  const candidates = new Map()
  for (let yOffset = -latitudeBucketRadius; yOffset <= latitudeBucketRadius; yOffset += 1) {
    for (let xOffset = -longitudeBucketRadius; xOffset <= longitudeBucketRadius; xOffset += 1) {
      const key = `${wrapLongitudeBucket(originX + xOffset, lookup.bucketDegrees)}:${originY + yOffset}`
      for (const segment of lookup.buckets.get(key) ?? []) candidates.set(segment.id, segment)
    }
  }
  let best = null
  for (const segment of candidates.values()) {
    const measured = distanceToSegment(point, segment)
    if (measured.distanceKm > maximumDistanceKm) continue
    if (!best || measured.distanceKm < best.distanceKm
      || (measured.distanceKm === best.distanceKm && segment.id < best.segmentId)) {
      best = {
        riverId: segment.riverId,
        name: segment.name,
        scalerank: segment.scalerank,
        segmentId: segment.id,
        distanceKm: measured.distanceKm,
        tangentDegrees: measured.tangentDegrees,
        position: measured.position,
      }
    }
  }
  return best ? Object.freeze(best) : null
}

export function majorRiverEndpoints(lookup, {
  maximumScalerank = 6,
  featureClass = null,
  degreeOneOnly = false,
} = {}) {
  if (!lookup?.endpoints || !Number.isFinite(maximumScalerank)
    || (featureClass !== null && typeof featureClass !== 'string')
    || typeof degreeOneOnly !== 'boolean') {
    throw new TypeError('MAP_ART_RIVER_ENDPOINTS_INVALID')
  }
  const seen = new Set()
  return lookup.endpoints.filter((endpoint) => {
    if (endpoint.scalerank > maximumScalerank
      || (featureClass !== null && endpoint.featureClass !== featureClass)
      || (degreeOneOnly && endpoint.topologyDegree !== 1)
      || !Number.isFinite(endpoint.longitude)
      || !Number.isFinite(endpoint.latitude)) return false
    const key = `${endpoint.riverId}:${endpoint.longitude.toFixed(5)}:${endpoint.latitude.toFixed(5)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort(pointOrder)
}

export function sampleMajorRiverCorridorPoints(rivers, {
  maximumScalerank = 6,
  spacingKm = 18,
  maximumPoints = 2_000_000,
  featureClasses = ['River', 'Lake Centerline'],
} = {}) {
  if (!Array.isArray(rivers)
    || !Number.isFinite(maximumScalerank)
    || !(Number.isFinite(spacingKm) && spacingKm > 0)
    || !Number.isInteger(maximumPoints)
    || maximumPoints < 0
    || !Array.isArray(featureClasses)
    || featureClasses.some((value) => typeof value !== 'string')) {
    throw new TypeError('MAP_ART_RIVER_CORRIDOR_INVALID')
  }
  const acceptedClasses = new Set(featureClasses)
  const points = []
  for (const river of rivers) {
    const scalerank = Number.isFinite(river?.scalerank) ? Number(river.scalerank) : 9
    const featureClass = String(river?.featureClass ?? '')
    if (scalerank > maximumScalerank
      || (featureClass && !acceptedClasses.has(featureClass))
      || !Array.isArray(river.parts)) continue
    for (let partIndex = 0; partIndex < river.parts.length; partIndex += 1) {
      const part = river.parts[partIndex]
      let distanceToNextSampleKm = spacingKm / 2
      let sampleIndex = 0
      for (let segmentIndex = 1; segmentIndex < part.length; segmentIndex += 1) {
        const start = normalizePoint(part[segmentIndex - 1])
        const end = normalizePoint(part[segmentIndex])
        if (!start || !end) continue
        const distanceKm = haversineKm(start.longitude, start.latitude, end.longitude, end.latitude)
        if (!(distanceKm > 0)) continue
        const endLongitude = unwrapLongitude(end.longitude, start.longitude)
        while (distanceToNextSampleKm <= distanceKm) {
          const fraction = distanceToNextSampleKm / distanceKm
          sampleIndex += 1
          points.push(Object.freeze({
            id: `${river.id}:${partIndex}:${sampleIndex}`,
            riverId: String(river.id),
            name: String(river.name ?? ''),
            featureClass,
            scalerank,
            longitude: normalizeLongitude(start.longitude + (endLongitude - start.longitude) * fraction),
            latitude: start.latitude + (end.latitude - start.latitude) * fraction,
          }))
          if (points.length > maximumPoints) throw new Error(`MAP_ART_RIVER_CORRIDOR_LIMIT:${points.length}`)
          distanceToNextSampleKm += spacingKm
        }
        distanceToNextSampleKm -= distanceKm
      }
    }
  }
  // Keep source-stable spatial order so the builder reuses nearby ETOPO tiles
  // instead of repeatedly evicting and inflating them. Candidate ids still
  // provide the final tie-break and therefore preserve deterministic output.
  return points.sort(pointOrder)
}

function pointOrder(left, right) {
  return left.latitude - right.latitude
    || left.longitude - right.longitude
    || compareCodeUnits(String(left.riverId), String(right.riverId))
    || compareCodeUnits(String(left.id ?? left.end), String(right.id ?? right.end))
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function endpointTopologyKey(endpoint) {
  return `${endpoint.longitude.toFixed(5)}:${endpoint.latitude.toFixed(5)}`
}

function indexSegment(buckets, segment, bucketDegrees) {
  const minimumLongitude = Math.min(segment.startLongitude, segment.endLongitude)
  const maximumLongitude = Math.max(segment.startLongitude, segment.endLongitude)
  const minimumLatitude = Math.min(segment.startLatitude, segment.endLatitude)
  const maximumLatitude = Math.max(segment.startLatitude, segment.endLatitude)
  const firstX = Math.floor((minimumLongitude + 180) / bucketDegrees)
  const lastX = Math.floor((maximumLongitude + 180) / bucketDegrees)
  const firstY = latitudeBucket(minimumLatitude, bucketDegrees)
  const lastY = latitudeBucket(maximumLatitude, bucketDegrees)
  for (let y = firstY; y <= lastY; y += 1) {
    for (let x = firstX; x <= lastX; x += 1) {
      const key = `${wrapLongitudeBucket(x, bucketDegrees)}:${y}`
      const values = buckets.get(key) ?? []
      values.push(segment)
      buckets.set(key, values)
    }
  }
}

function distanceToSegment(point, segment) {
  const pointLongitude = unwrapLongitude(point.longitude, segment.startLongitude)
  const meanLatitude = (point.latitude + segment.startLatitude + segment.endLatitude) / 3
  const longitudeScale = EARTH_KM_PER_LONGITUDE_DEGREE
    * Math.max(1e-6, Math.cos(meanLatitude * Math.PI / 180))
  const ax = segment.startLongitude * longitudeScale
  const ay = segment.startLatitude * EARTH_KM_PER_LATITUDE_DEGREE
  const bx = segment.endLongitude * longitudeScale
  const by = segment.endLatitude * EARTH_KM_PER_LATITUDE_DEGREE
  const px = pointLongitude * longitudeScale
  const py = point.latitude * EARTH_KM_PER_LATITUDE_DEGREE
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  const position = lengthSquared === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1)
  const nearestX = ax + position * dx
  const nearestY = ay + position * dy
  return {
    distanceKm: Math.hypot(px - nearestX, py - nearestY),
    tangentDegrees: normalizeDegrees(Math.atan2(dx, dy) * 180 / Math.PI),
    position,
  }
}

function normalizePoint(value) {
  if (!Array.isArray(value) || value.length < 2) return null
  const longitude = normalizeLongitude(value[0])
  const latitude = Number(value[1])
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null
  return { longitude, latitude }
}

function normalizeLongitude(value) {
  const longitude = Number(value)
  if (!Number.isFinite(longitude)) return Number.NaN
  return ((longitude + 180) % 360 + 360) % 360 - 180
}

function unwrapLongitude(longitude, reference) {
  let result = longitude
  while (result - reference > 180) result -= 360
  while (result - reference < -180) result += 360
  return result
}

function longitudeBucket(longitude, bucketDegrees) {
  return wrapLongitudeBucket(Math.floor((normalizeLongitude(longitude) + 180) / bucketDegrees), bucketDegrees)
}

function wrapLongitudeBucket(bucket, bucketDegrees) {
  const width = Math.ceil(360 / bucketDegrees)
  return ((bucket % width) + width) % width
}

function latitudeBucket(latitude, bucketDegrees) {
  return Math.floor((Number(latitude) + 90) / bucketDegrees)
}

function normalizeDegrees(value) {
  return ((value % 360) + 360) % 360
}

function haversineKm(longitudeA, latitudeA, longitudeB, latitudeB) {
  const radians = Math.PI / 180
  const phiA = latitudeA * radians
  const phiB = latitudeB * radians
  const deltaPhi = (latitudeB - latitudeA) * radians
  const deltaLambda = (unwrapLongitude(longitudeB, longitudeA) - longitudeA) * radians
  const sinPhi = Math.sin(deltaPhi / 2)
  const sinLambda = Math.sin(deltaLambda / 2)
  const amount = sinPhi * sinPhi + Math.cos(phiA) * Math.cos(phiB) * sinLambda * sinLambda
  return 12_742.0176 * Math.asin(Math.min(1, Math.sqrt(amount)))
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}
