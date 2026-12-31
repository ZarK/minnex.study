// Deterministic placement grammar for the engraved map substrate.
//
// The functions in this module do not read a viewport and do not know about
// MapLibre. The pack builder evaluates authentic source cells in one global
// coordinate space, then assigns every accepted mark to one canonical tile.
// That separation is what keeps the picture fixed while a reader pans, zooms,
// changes year, or restarts the application.

export const MAP_ART_PLACEMENT_VERSION = 3
export const MAX_GROUND_GLYPHS_PER_TILE = 300
export const MAX_MAP_ART_TILE_BYTES = 1_048_576

export const MAP_ART_SNAPSHOT_YEARS = Object.freeze([
  -9999, -4999, -2999, -999, 0, 500, 1000, 1500, 1700, 1850, 1950, 2023,
])

export const MAP_ART_REGISTERS = Object.freeze([
  { id: 'world', minZoom: 0, fullFrom: 0, fullUntil: 3.6, maxZoom: 4.4 },
  { id: 'region', minZoom: 3.6, fullFrom: 4.4, fullUntil: 7.6, maxZoom: 8.4 },
  { id: 'battle', minZoom: 7.6, fullFrom: 8.4, fullUntil: 13, maxZoom: 13 },
])

export const MAP_ART_FAMILIES = Object.freeze([
  'tropical-moist-forest',
  'tropical-dry-forest',
  'tropical-conifer-forest',
  'temperate-broadleaf-forest',
  'temperate-conifer-forest',
  'boreal-forest',
  'tropical-grassland',
  'temperate-grassland',
  'flooded-grassland',
  'montane-grassland',
  'tundra',
  'mediterranean-woodland',
  'desert',
  'mangrove',
])

const TREE_FAMILIES = new Set([
  'tropical-moist-forest',
  'tropical-dry-forest',
  'tropical-conifer-forest',
  'temperate-broadleaf-forest',
  'temperate-conifer-forest',
  'boreal-forest',
  'mediterranean-woodland',
  'mangrove',
])

const FAMILY_SLOPE_LIMITS = Object.freeze({
  'tropical-moist-forest': 38,
  'tropical-dry-forest': 38,
  'tropical-conifer-forest': 42,
  'temperate-broadleaf-forest': 38,
  'temperate-conifer-forest': 42,
  'boreal-forest': 36,
  'tropical-grassland': 34,
  'temperate-grassland': 34,
  'flooded-grassland': 12,
  'montane-grassland': 42,
  tundra: 32,
  'mediterranean-woodland': 36,
  desert: 40,
  mangrove: 6,
})

export function stableHash32(value) {
  const text = String(value)
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function stableUnit(value) {
  return stableHash32(value) / 0x1_0000_0000
}

export function nearestMapArtSnapshotIndex(year) {
  if (!Number.isFinite(year)) throw new TypeError('MAP_ART_YEAR_INVALID')
  let bestIndex = 0
  for (let index = 1; index < MAP_ART_SNAPSHOT_YEARS.length; index += 1) {
    const distance = Math.abs(MAP_ART_SNAPSHOT_YEARS[index] - year)
    const bestDistance = Math.abs(MAP_ART_SNAPSHOT_YEARS[bestIndex] - year)
    if (distance < bestDistance || (distance === bestDistance && MAP_ART_SNAPSHOT_YEARS[index] < MAP_ART_SNAPSHOT_YEARS[bestIndex])) {
      bestIndex = index
    }
  }
  return bestIndex
}

export function buildVisibilityMask(visibleBySnapshot) {
  if (!Array.isArray(visibleBySnapshot) || visibleBySnapshot.length !== MAP_ART_SNAPSHOT_YEARS.length) {
    throw new TypeError('MAP_ART_VISIBILITY_SHAPE_INVALID')
  }
  let mask = 0
  for (let index = 0; index < visibleBySnapshot.length; index += 1) {
    if (visibleBySnapshot[index]) mask |= (1 << index)
  }
  return mask >>> 0
}

export function isVisibleAtSnapshot(visibilityMask, snapshotIndex) {
  if (!Number.isInteger(snapshotIndex) || snapshotIndex < 0 || snapshotIndex >= MAP_ART_SNAPSHOT_YEARS.length) return false
  return ((Number(visibilityMask) >>> snapshotIndex) & 1) === 1
}

// A declared global approximation, stored with the pack's placement model.
// Latitude represents the broad climate envelope; continental DEM elevation
// then supplies the actual stop. It is not presented as an observed treeline.
export function modeledTreelineMeters(latitude) {
  const absoluteLatitude = Math.min(90, Math.abs(Number(latitude)))
  if (!Number.isFinite(absoluteLatitude)) throw new TypeError('MAP_ART_LATITUDE_INVALID')
  if (absoluteLatitude <= 20) return 4_200
  if (absoluteLatitude <= 45) return interpolate(absoluteLatitude, 20, 45, 4_200, 2_600)
  if (absoluteLatitude <= 65) return interpolate(absoluteLatitude, 45, 65, 2_600, 900)
  return Math.max(0, interpolate(absoluteLatitude, 65, 78, 900, 0))
}

export function effectivePlacementFamily({ family, isDelta = false, isIntertidal = false }) {
  if (family === 'mangrove') return isIntertidal ? family : null
  if (isDelta) return 'flooded-grassland'
  return family
}

export function placementWeight({
  family,
  latitude,
  elevationMeters,
  slopeDegrees,
  isLand,
  isOpenWater = false,
  isIntertidal = false,
  isDelta = false,
  cropland = false,
  builtup = false,
  pasture = false,
  rangeland = false,
  distanceToRiverKm = Infinity,
  distanceToCoastKm = Infinity,
  baseDensity = 1,
}) {
  const effectiveFamily = effectivePlacementFamily({ family, isDelta, isIntertidal })
  if (!effectiveFamily || !MAP_ART_FAMILIES.includes(effectiveFamily)) return 0
  if (!isLand || isOpenWater || cropland || builtup) return 0
  if (![latitude, elevationMeters, slopeDegrees, baseDensity].every(Number.isFinite)) return 0
  if (TREE_FAMILIES.has(effectiveFamily) && elevationMeters > modeledTreelineMeters(latitude)) return 0
  if (slopeDegrees < 0 || slopeDegrees > (FAMILY_SLOPE_LIMITS[effectiveFamily] ?? 34)) return 0

  let weight = clamp(baseDensity, 0, 1)
  if (pasture) weight *= 0.18
  else if (rangeland) weight *= 0.48

  if (effectiveFamily === 'flooded-grassland') {
    if (distanceToRiverKm <= 8 || isDelta) weight *= 1.45
    else weight *= 0.65
  } else if (effectiveFamily === 'mangrove') {
    if (!isIntertidal || distanceToCoastKm > 3) return 0
    weight *= 1.25
  } else if (distanceToRiverKm <= 5 && TREE_FAMILIES.has(effectiveFamily)) {
    weight *= 1.18
  }

  if (effectiveFamily === 'desert' && distanceToRiverKm <= 6) weight *= 0.7
  return clamp(weight, 0, 1)
}

// signedDistanceKm is positive inside primaryFamily and negative inside the
// neighbor. The center of the boundary is an honest 50/50 mixing zone.
export function featherFamilyWeights({ primaryFamily, neighborFamily, signedDistanceKm, featherWidthKm }) {
  if (!MAP_ART_FAMILIES.includes(primaryFamily) || !MAP_ART_FAMILIES.includes(neighborFamily) || primaryFamily === neighborFamily) {
    throw new TypeError('MAP_ART_ECOTONE_FAMILIES_INVALID')
  }
  if (!(featherWidthKm > 0) || !Number.isFinite(signedDistanceKm)) throw new TypeError('MAP_ART_ECOTONE_DISTANCE_INVALID')
  const primary = 0.5 + 0.5 * clamp(signedDistanceKm / featherWidthKm, -1, 1)
  return Object.freeze({ [primaryFamily]: primary, [neighborFamily]: 1 - primary })
}

export function registerOpacity(register, zoom) {
  if (!Number.isFinite(zoom)) return 0
  if (register === 'world') return 1 - smoothstep(3.6, 4.4, zoom)
  if (register === 'region') return smoothstep(3.6, 4.4, zoom) * (1 - smoothstep(7.6, 8.4, zoom))
  if (register === 'battle') return smoothstep(7.6, 8.4, zoom)
  return 0
}

export function reliefRegisterWeights(zoom) {
  const hillshade = smoothstep(6.6, 8.4, Number(zoom))
  return Object.freeze({ hachure: 1 - hillshade, hillshade })
}

export function revealRankLimit(zoom) {
  if (!Number.isFinite(zoom)) return 0
  if (zoom <= 2) return 4_096
  if (zoom <= 4) return Math.round(interpolate(zoom, 2, 4, 4_096, 12_000))
  if (zoom <= 8) return Math.round(interpolate(zoom, 4, 8, 12_000, 36_000))
  return 65_535
}

export function sampleGlobalCandidates(candidates, {
  seed = 'world-map-art',
  minimumDistanceKm = 12,
  cap = Infinity,
} = {}) {
  if (!Array.isArray(candidates)) throw new TypeError('MAP_ART_CANDIDATES_INVALID')
  if (!(minimumDistanceKm > 0) || !(cap > 0)) throw new TypeError('MAP_ART_SAMPLE_BOUNDS_INVALID')
  const cellDegrees = minimumDistanceKm / 111.32
  const occupied = new Map()
  const ordered = candidates
    .map((candidate) => normalizeCandidate(candidate, seed))
    .filter(Boolean)
    .sort((left, right) => left.sampleRank - right.sampleRank || compareCodeUnits(left.id, right.id))
  const accepted = []

  for (const candidate of ordered) {
    if (stableUnit(`${seed}:${candidate.id}:accept`) >= candidate.weight) continue
    const x = longitudeCell(candidate.longitude, cellDegrees)
    const y = Math.floor((candidate.latitude + 90) / cellDegrees)
    let blocked = false
    for (let yOffset = -1; yOffset <= 1 && !blocked; yOffset += 1) {
      for (let xOffset = -1; xOffset <= 1 && !blocked; xOffset += 1) {
        const key = `${wrapLongitudeCell(x + xOffset, cellDegrees)}:${y + yOffset}`
        for (const neighbor of occupied.get(key) ?? []) {
          if (haversineKm(candidate.longitude, candidate.latitude, neighbor.longitude, neighbor.latitude) < minimumDistanceKm) {
            blocked = true
            break
          }
        }
      }
    }
    if (blocked) continue
    const key = `${x}:${y}`
    const bucket = occupied.get(key) ?? []
    bucket.push(candidate)
    occupied.set(key, bucket)
    accepted.push({
      id: candidate.id,
      longitude: candidate.longitude,
      latitude: candidate.latitude,
      family: candidate.family,
      sprite: candidate.sprite,
      rotation: Math.round((stableUnit(`${seed}:${candidate.id}:rotation`) - 0.5) * 22),
      scale: 0.82 + stableUnit(`${seed}:${candidate.id}:scale`) * 0.36,
      revealRank: stableHash32(`${seed}:${candidate.id}:reveal`) & 0xffff,
      visibilityMask: candidate.visibilityMask,
      kind: candidate.kind ?? 'cover',
    })
    if (accepted.length >= cap) break
  }
  return accepted.sort((left, right) => compareCodeUnits(left.id, right.id))
}

export function filterGroundGlyphsForTile(features, { year, zoom, cap = MAX_GROUND_GLYPHS_PER_TILE }) {
  const snapshotIndex = nearestMapArtSnapshotIndex(year)
  const rankLimit = revealRankLimit(zoom)
  return features
    .filter((feature) => isVisibleAtSnapshot(feature.visibilityMask, snapshotIndex) && Number(feature.revealRank) <= rankLimit)
    .sort((left, right) => Number(left.revealRank) - Number(right.revealRank) || compareCodeUnits(String(left.id), String(right.id)))
    .slice(0, cap)
}

export function canonicalTileForPoint(longitude, latitude, zoom) {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 24) throw new TypeError('MAP_ART_ZOOM_INVALID')
  const dimension = 2 ** zoom
  const normalizedLongitude = normalizeLongitude(longitude)
  const clampedLatitude = clamp(Number(latitude), -85.05112878, 85.05112878)
  const x = Math.min(dimension - 1, Math.max(0, Math.floor(((normalizedLongitude + 180) / 360) * dimension)))
  const radians = clampedLatitude * Math.PI / 180
  const y = Math.min(dimension - 1, Math.max(0, Math.floor((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * dimension)))
  return Object.freeze({ z: zoom, x, y })
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

export function assertCompleteFamilyCrosswalk(crosswalk) {
  if (!crosswalk || typeof crosswalk !== 'object' || Array.isArray(crosswalk)) throw new TypeError('MAP_ART_CROSSWALK_INVALID')
  const actual = Object.keys(crosswalk).sort()
  const expected = [...MAP_ART_FAMILIES].sort()
  if (actual.length !== expected.length || actual.some((family, index) => family !== expected[index])) {
    throw new Error('MAP_ART_CROSSWALK_INCOMPLETE')
  }
  for (const family of expected) {
    const entry = crosswalk[family]
    const parts = entry?.parts
    const sharedParts = entry?.sharedParts ?? []
    const ownedPartIds = Array.isArray(parts) ? parts.map(([spriteId]) => spriteId) : []
    const sharedPartIds = Array.isArray(sharedParts) ? sharedParts.map(([spriteId]) => spriteId) : []
    const partIds = new Set([...ownedPartIds, ...sharedPartIds])
    if (!entry
      || typeof entry.artFamily !== 'string'
      || typeof entry.fallbackSubkit !== 'string'
      || typeof entry.sprite !== 'string'
      || !Array.isArray(parts)
      || partIds.size < 8
      || partIds.size > 14
      || parts.some((part) => !Array.isArray(part) || part.length !== 3 || part.some((value) => typeof value !== 'string' || value === ''))
      || !Array.isArray(sharedParts)
      || sharedParts.some((part) => !Array.isArray(part)
        || part.length !== 2
        || part.some((value) => typeof value !== 'string' || value === '')
        || !MAP_ART_FAMILIES.includes(part[1])
        || part[1] === family)
      || partIds.size !== ownedPartIds.length + sharedPartIds.length
      || !parts.some(([spriteId]) => spriteId === entry.sprite)) {
      throw new Error(`MAP_ART_CROSSWALK_ENTRY_INVALID:${family}`)
    }
    assertSpriteScopes(entry.spriteScopes, partIds, family)
  }
  return true
}

export function selectGroundSpritePart(crosswalk, candidate) {
  const family = String(candidate?.family ?? '')
  const entry = crosswalk?.[family]
  if (!entry) throw new Error(`MAP_ART_CROSSWALK_FAMILY_MISSING:${family}`)
  const parts = Array.isArray(entry.parts) && entry.parts.length > 0
    ? [...entry.parts, ...(entry.sharedParts ?? [])].map((part) => part[0])
    : [entry.sprite, `${entry.sprite}-alt`]
  const eligible = parts.filter((spriteId) => spriteScopeMatches(entry.spriteScopes?.[spriteId], candidate))
  if (eligible.length === 0) throw new Error(`MAP_ART_SPRITE_SCOPE_EMPTY:${family}:${candidate?.id ?? ''}`)
  return eligible[stableHash32(`map-art:part:${candidate?.id ?? ''}`) % eligible.length]
}

// The pack builder calls the physical coast lookup only for candidates that
// could actually use a coast-scoped part. This keeps the reviewed Natural Earth
// probe out of the hot path for every other biome and ecoregion.
export function requiresCoastalContext(crosswalk, candidate) {
  const entry = crosswalk?.[String(candidate?.family ?? '')]
  if (!entry) return false
  return [...(entry.parts ?? []), ...(entry.sharedParts ?? [])].some(([spriteId]) => {
    const scope = entry.spriteScopes?.[spriteId]
    return scope?.requiresCoast === true && spriteScopeMatches(scope, candidate, { ignoreCoast: true })
  })
}

function assertSpriteScopes(spriteScopes, partIds, family) {
  if (spriteScopes === undefined) return
  if (!spriteScopes || typeof spriteScopes !== 'object' || Array.isArray(spriteScopes)) {
    throw new Error(`MAP_ART_SPRITE_SCOPES_INVALID:${family}`)
  }
  for (const [spriteId, scope] of Object.entries(spriteScopes)) {
    if (!partIds.has(spriteId) || !scope || typeof scope !== 'object' || Array.isArray(scope)) {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
    const keys = Object.keys(scope)
    const allowedKeys = new Set(['ecoregionIds', 'realms', 'maximumAbsoluteLatitude', 'requiresCoast'])
    if (keys.length === 0 || keys.some((key) => !allowedKeys.has(key))) {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
    if (scope.ecoregionIds !== undefined && !isUniqueNonemptyStringList(scope.ecoregionIds)) {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
    if (scope.realms !== undefined && !isUniqueNonemptyStringList(scope.realms)) {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
    if (scope.maximumAbsoluteLatitude !== undefined
      && (!Number.isFinite(scope.maximumAbsoluteLatitude)
        || scope.maximumAbsoluteLatitude < 0
        || scope.maximumAbsoluteLatitude > 90)) {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
    if (scope.requiresCoast !== undefined && typeof scope.requiresCoast !== 'boolean') {
      throw new Error(`MAP_ART_SPRITE_SCOPE_INVALID:${family}:${spriteId}`)
    }
  }
}

function spriteScopeMatches(scope, candidate, { ignoreCoast = false } = {}) {
  if (!scope) return true
  if (scope.ecoregionIds && !scope.ecoregionIds.includes(String(candidate?.ecoregionId ?? ''))) return false
  if (scope.realms && !scope.realms.includes(String(candidate?.realm ?? ''))) return false
  if (scope.maximumAbsoluteLatitude !== undefined) {
    const latitude = Number(candidate?.latitude)
    if (!Number.isFinite(latitude) || Math.abs(latitude) > scope.maximumAbsoluteLatitude) return false
  }
  if (scope.requiresCoast === true && !ignoreCoast && candidate?.isCoastal !== true) return false
  return true
}

function isUniqueNonemptyStringList(values) {
  return Array.isArray(values)
    && values.length > 0
    && values.every((value) => typeof value === 'string' && value.trim() === value && value !== '')
    && new Set(values).size === values.length
}

function normalizeCandidate(candidate, seed) {
  if (!candidate || !MAP_ART_FAMILIES.includes(candidate.family)) return null
  const longitude = normalizeLongitude(candidate.longitude)
  const latitude = Number(candidate.latitude)
  const weight = clamp(Number(candidate.weight), 0, 1)
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 || weight <= 0) return null
  const id = String(candidate.id ?? `${candidate.family}:${longitude.toFixed(6)}:${latitude.toFixed(6)}`)
  return {
    ...candidate,
    id,
    longitude,
    latitude,
    weight,
    sprite: String(candidate.sprite ?? candidate.family),
    visibilityMask: Number(candidate.visibilityMask) >>> 0,
    sampleRank: stableHash32(`${seed}:${id}:sample`),
  }
}

function longitudeCell(longitude, cellDegrees) {
  return wrapLongitudeCell(Math.floor((normalizeLongitude(longitude) + 180) / cellDegrees), cellDegrees)
}

function wrapLongitudeCell(cell, cellDegrees) {
  const width = Math.max(1, Math.ceil(360 / cellDegrees))
  return ((cell % width) + width) % width
}

function normalizeLongitude(longitude) {
  const value = Number(longitude)
  if (!Number.isFinite(value)) return Number.NaN
  return ((value + 180) % 360 + 360) % 360 - 180
}

function haversineKm(longitudeA, latitudeA, longitudeB, latitudeB) {
  const radians = Math.PI / 180
  const phiA = latitudeA * radians
  const phiB = latitudeB * radians
  const deltaPhi = (latitudeB - latitudeA) * radians
  const deltaLambda = (longitudeB - longitudeA) * radians
  const sinPhi = Math.sin(deltaPhi / 2)
  const sinLambda = Math.sin(deltaLambda / 2)
  const a = sinPhi * sinPhi + Math.cos(phiA) * Math.cos(phiB) * sinLambda * sinLambda
  return 12_742.0176 * Math.asin(Math.min(1, Math.sqrt(a)))
}

function smoothstep(start, end, value) {
  if (value <= start) return 0
  if (value >= end) return 1
  const position = (value - start) / (end - start)
  return position * position * (3 - 2 * position)
}

function interpolate(value, start, end, startValue, endValue) {
  if (start === end) return endValue
  const amount = clamp((value - start) / (end - start), 0, 1)
  return startValue + (endValue - startValue) * amount
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}
