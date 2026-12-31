// Carries a realm's coastal edge out to the drawn shore and attributes proximate small
// coastal islands (Lofoten, Hebrides, Shetland/Orkney, Aegean, Dalmatia, etc.) to their
// nearest active realm.
//
// Realm outlines (Cliopatria, present-day countries, and ArchaeoGLOBE land-use regions)
// are much coarser than the Natural Earth 1:10m coast the map draws. The map paints the
// open sea over every realm fill (world-sea-tiles.mjs), which trims a realm that overhangs
// the water exactly at the shore. The opposite miss is a realm edge that stops short of
// the shore and leaves a pale strip of unclaimed-looking land, or small offshore islands
// sitting bare in the sea. This module closes those strips and attributes proximate small
// islands cleanly:
//   - a vertex moves only when the sea lies within REALM_COAST_REACH_DEGREES straight out
//     from the realm (along its outward normal), and it moves just past that shore, where
//     the painted sea covers the overshoot;
//   - it never moves across another realm's (or its own other) outline, and never crosses
//     the halfway line into a closer neighboring active realm's coastal territory;
//   - a long coastal edge is first divided deterministically so the shore between its
//     corners is reached too;
//   - colliding vertices inside tight bays and fjords are damped progressively instead of
//     reverting the entire bay back to coarse straight segments;
//   - detached small islands (< COASTAL_ISLAND_MAX_AREA_SQ_DEG) not already covered by any
//     active realm, lying within COASTAL_ISLAND_PROXIMITY_DEGREES of a single unambiguous
//     nearest active realm without crossing another active realm, inherit that realm's color
//     using the exact installed 1:10m island polygon.
//
// The result depends only on the realm's own geometry, the installed land, the zoom tier,
// and the realms within reach, so every tile that shares an edge or island settles it the
// exact same way.

// Regional-to-world threshold where coastal gaps and islands become visibly distinct.
export const REALM_COAST_MIN_ZOOM = 3
// How far inland of the shore a realm edge may stop and still be carried to it (~31 km).
export const REALM_COAST_REACH_DEGREES = 0.28
// Detached small coastal islands below this cos(lat)-scaled area (sq deg) are eligible for
// proximate realm attribution when uncovered and within coastal reach of one nearest realm.
export const COASTAL_ISLAND_MAX_AREA_SQ_DEG = 0.5
// Maximum coastal proximity (cos(lat)-scaled degrees, ~28 km) for detached island attribution.
export const COASTAL_ISLAND_PROXIMITY_DEGREES = 0.25
// Minimum separation margin between the nearest and second-nearest distinct realms so
// genuinely disputed mid-strait islands are never arbitrarily guessed.
const ISLAND_AMBIGUITY_MARGIN_DEGREES = 0.015
// How far past the shore a carried edge lands, under the painted sea.
const SHORE_OVERSHOOT_DEGREES = 0.015
// Buffer around a tile viewport when filtering inland border segments so tile-edge buffer
// geometry (0.125 tile width) is never clipped prematurely.
const INLAND_REGION_MARGIN_DEGREES = Math.max(0.25, SHORE_OVERSHOOT_DEGREES * 4)
// Records each extended feature's original mainland polygon count when detached 1:10m
// coastal islands are appended onto its MultiPolygon, keeping GeoJSON completely clean
// while letting inlandBoundaries() skip purely maritime islands.
const mainlandPolygonCount = new WeakMap()
// Coastal edges longer than this are divided before their points move (close zooms).
const COAST_SPACING_DEGREES = 0.03
// The nearest shore may stand in for the one straight out when it lies at most this far
// (about 70 degrees) to the side of the outward direction.
const SIDEWAYS_SHORE_MIN_ALIGNMENT = 0.35
const GRID_CELL_DEGREES = 0.25
// A point this close to another realm's outline is on a shared border; the short step out
// tells whether moving would enter that realm.
const NEIGHBOUR_NEAR_DEGREES = 0.01
const NEIGHBOUR_STEP_DEGREES = 0.002
// The farthest a point moves (the reach plus the overshoot).
const MOVE_LIMIT_DEGREES = REALM_COAST_REACH_DEGREES + SHORE_OVERSHOOT_DEGREES
// Margins around a tile, in degrees of latitude (longitude margins widen toward the poles):
//   - an edge that reaches into the tile starts at most a division step plus a move outside;
//   - two moved edges can only fold over each other within two moves and a step, and easing
//     one fold can touch the next one out, so points move up to two of those spans farther,
//     where both neighbouring tiles see the same moves;
//   - the realms that may not be crossed are gathered a move and a step past that.
const EDGE_REACH_DEGREES = COAST_SPACING_DEGREES + MOVE_LIMIT_DEGREES
const FOLD_REACH_DEGREES = 2 * MOVE_LIMIT_DEGREES + COAST_SPACING_DEGREES
export const REALM_COAST_MARGIN_DEGREES = EDGE_REACH_DEGREES + 2 * FOLD_REACH_DEGREES
const OUTLINE_MARGIN_DEGREES = REALM_COAST_MARGIN_DEGREES + EDGE_REACH_DEGREES

// Zoom-tiered coastal edge spacing: keeps z=3..5 crisp and fast while preserving full
// 0.03-degree precision at z>=6 (and when zoom is omitted). Pure function of zoom so
// adjacent tiles always subdivide shared edges identically.
function coastSpacingForZoom(zoom) {
  if (!Number.isFinite(zoom) || zoom >= 6) return COAST_SPACING_DEGREES
  if (zoom >= 5) return 0.05
  if (zoom >= 4) return 0.08
  return 0.12
}

// The area a tile must ask for realms in so they can be carried the same way as in the
// tiles around it: region grown by the margin the outlines need.
export function realmCoastQueryRegion(region) {
  return grownRegion(region, OUTLINE_MARGIN_DEGREES)
}

// landCollection: the installed land polygons the map draws (1:10m land + minor islands
// when installed via AtlasService.worldCoastLand(), falling back to 1:50m land).
export function createRealmCoasts(landCollection) {
  const coast = coastSegments(landCollection)
  if (coast.count === 0) return null
  const islands = coastalIslandIndex(landCollection)
  return {
    // features: the tile's realm features (Polygon or MultiPolygon, longitude/latitude),
    // every realm in realmCoastQueryRegion(region). region: the tile's area { west, south,
    // east, north, crossesAntimeridian }; only vertices inside it (grown by the margin) move.
    extend(features, region, options = {}) {
      return extendRealmsToCoast(features, region, coast, islands, options)
    },
    // Emits inland-only realm boundary segments (omitting segments pushed past the coastline
    // into open water or wrapping purely maritime islands), useful when the client wants
    // crisp land borders without double-stroking the 10m shoreline.
    inlandBoundaries(features, region = null) {
      return inlandBoundaryFeatures(features, coast, region)
    },
  }
}

function extendRealmsToCoast(features, region, coast, islands, options = {}) {
  const spacing = coastSpacingForZoom(options?.zoom)
  const area = grownRegion(region, REALM_COAST_MARGIN_DEGREES)
  // Moves end at most a move outside the area, so everything they could cross lies here.
  const reach = grownRegion(region, OUTLINE_MARGIN_DEGREES)
  const outlines = realmOutlines(features, reach)
  const extendedFeatures = features.map((feature, featureIndex) => {
    const geometry = feature?.geometry
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return feature
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    let changed = false
    const identity = realmIdentityKey(feature)
    const extended = polygons.map((polygon, polygonIndex) => polygon.map((ring, ringIndex) => {
      const context = {
        featureIndex,
        polygonIndex,
        ringIndex,
        edgeCount: ring.length - 1,
        kind: feature.properties?.kind ?? null,
        identity,
      }
      const next = extendRing(ring, ringIndex > 0, context, { area, reach, spacing }, coast, outlines)
      if (next !== ring) changed = true
      return next
    }))
    if (!changed) return feature
    return {
      ...feature,
      geometry: geometry.type === 'Polygon'
        ? { type: 'Polygon', coordinates: extended[0] }
        : { type: 'MultiPolygon', coordinates: extended },
    }
  })
  return attributeCoastalIslands(extendedFeatures, region, islands)
}

function extendRing(ring, isHole, context, { area, reach, spacing }, coast, outlines) {
  if (!Array.isArray(ring) || ring.length < 4) return ring
  if (!boundsOverlapRegion(ringBounds(ring), area)) return ring
  const counterclockwise = signedArea(ring) > 0
  // Outward means away from the realm: the right of travel on a counterclockwise outer ring,
  // the left on a clockwise one, and the reverse for a hole.
  const outwardSign = (counterclockwise !== isHole) ? 1 : -1
  const points = []
  for (let index = 0; index < ring.length - 1; index += 1) {
    const start = ring[index]
    const end = ring[index + 1]
    points.push({ point: start, index, inserted: false })
    if (!nearCoastEdge(start, end, area, coast)) continue
    const steps = Math.floor(localLength(start, end) / spacing)
    for (let step = 1; step <= steps; step += 1) {
      const t = step / (steps + 1)
      points.push({ point: [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t], index, inserted: true })
    }
  }
  const results = points.map((entry, position) => {
    const previous = points[(position - 1 + points.length) % points.length].point
    const next = points[(position + 1) % points.length].point
    const move = carriedToShore(entry, previous, next, outwardSign, context, area, coast, outlines)
    return { ...entry, original: entry.point, point: move?.target ?? entry.point, moved: Boolean(move), move, share: 1 }
  })
  // A carried point keeps its move only when the edges it now ends neither cross another
  // realm's outline nor fold over the ring itself. Instead of abruptly reverting an entire
  // bay or fjord after a single halving, progressively damp colliding segments so fjords
  // and peninsulas still hug the 10m coast, falling back to reverting a single vertex only
  // if it still collides after progressive damping.
  for (let pass = 0; pass < 8 && results.some((entry) => entry.moved); pass += 1) {
    if (!easeCrossingMoves(results, context, outlines, reach, pass === 7)) break
  }
  if (!results.some((entry) => entry.moved)) return ring
  // Division points that did not move add nothing between two unmoved neighbours.
  const kept = results.filter((entry, position) => {
    if (!entry.inserted || entry.moved) return true
    const before = results[(position - 1 + results.length) % results.length]
    const after = results[(position + 1) % results.length]
    return before.moved || after.moved
  })
  const extended = kept.map((entry) => entry.point)
  extended.push(extended[0])
  return extended
}

// Progressively clamps/damps colliding coastal vertices instead of reverting whole bays or
// fjords back to coarse source lines. On a final safety pass (forceRevert = true), any
// single stubborn vertex that still causes a strict crossing is cleanly reverted so no
// self-intersection or neighbor crossing ever survives.
function easeCrossingMoves(results, context, outlines, reach, forceRevert = false) {
  const count = results.length
  const edgeGrid = new Map()
  const edgeStart = (index) => results[index].point
  const edgeEnd = (index) => results[(index + 1) % count].point
  for (let index = 0; index < count; index += 1) {
    const start = edgeStart(index)
    const end = edgeEnd(index)
    // Moves stay within reach, so only edges crossing it can be crossed; a long edge passing
    // through with both ends outside counts as much as a short one.
    if (!segmentTouchesRegion(start, end, reach)) continue
    forEachCellWithin(reach, Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1]), (key) => {
      let bucket = edgeGrid.get(key)
      if (!bucket) edgeGrid.set(key, bucket = [])
      bucket.push(index)
    })
  }
  // Map of vertex index -> strongest damping factor needed this pass (smaller = more damping).
  const dampFactors = new Map()
  const markDamp = (vertexIndex, factor) => {
    if (!results[vertexIndex].moved) return
    const previous = dampFactors.get(vertexIndex)
    if (previous === undefined || factor < previous) dampFactors.set(vertexIndex, factor)
  }

  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count
    if (!results[index].moved && !results[next].moved) continue
    const start = edgeStart(index)
    const end = edgeEnd(index)
    if (outlines.crossesEdge(start, end, context)) {
      markDamp(index, forceRevert ? 0 : 0.6)
      markDamp(next, forceRevert ? 0 : 0.6)
      continue
    }
    let crossing = -1
    forEachCell(Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1]), (key) => {
      if (crossing >= 0) return
      for (const other of edgeGrid.get(key) ?? []) {
        if (other === index || other === next || (other + 1) % count === index) continue
        if (segmentsCrossStrictly(start, end, edgeStart(other), edgeEnd(other))) {
          crossing = other
          return
        }
      }
    })
    if (crossing < 0) continue
    const otherNext = (crossing + 1) % count
    if (forceRevert) {
      for (const point of [index, next, crossing, otherNext]) markDamp(point, 0)
      continue
    }
    // Damp the colliding moved vertices smoothly (0.65 per pass), dampening the farther-
    // displaced endpoints slightly more so tight bays/fjords settle snugly near the coast
    // instead of collapsing back to their original coarse lines.
    const candidates = [index, next, crossing, otherNext].filter((point) => results[point].moved)
    let maxDisplacement = 0
    for (const point of candidates) {
      const displacement = results[point].move.distance * results[point].share
      if (displacement > maxDisplacement) maxDisplacement = displacement
    }
    for (const point of candidates) {
      const displacement = results[point].move.distance * results[point].share
      const factor = maxDisplacement > 0 && displacement >= maxDisplacement * 0.75 ? 0.62 : 0.75
      markDamp(point, factor)
    }
  }
  for (const [point, factor] of dampFactors) {
    const entry = results[point]
    entry.share *= factor
    if (entry.share < 0.06) {
      entry.point = entry.original
      entry.moved = false
    } else {
      entry.point = offsetPoint(entry.original, entry.move.normal, entry.move.distance * entry.share)
    }
  }
  return dampFactors.size > 0
}

// Where one ring point moves ({ target, normal, distance }), or null when it stays.
function carriedToShore(entry, previous, next, outwardSign, context, area, coast, outlines) {
  const point = entry.point
  if (!insideRegion(point, area)) return null
  if (!coast.near(point, REALM_COAST_REACH_DEGREES)) return null
  const normal = outwardNormal(previous, point, next, outwardSign)
  if (!normal) return null
  // Straight out first. When the shore is not there (the edge runs along the coast rather
  // than facing it), the nearest shore will do, as long as it lies outward of the realm.
  const straight = shoreAlong(point, normal, coast)
  if (straight === null) return null
  let direction = normal
  let shore = straight
  if (shore === undefined) {
    const nearest = coast.nearestShore(point, REALM_COAST_REACH_DEGREES)
    if (!nearest || nearest.direction[0] * normal[0] + nearest.direction[1] * normal[1] < SIDEWAYS_SHORE_MIN_ALIGNMENT) return null
    direction = nearest.direction
    shore = shoreAlong(point, direction, coast)
    if (shore === null || shore === undefined) return null
  }
  if (outlines.entersNeighbour(point, direction, context)) return null
  // Halfway safeguard against neighboring active realms: if another active realm of the
  // same kind (with a distinct identity) sits closer to that shore point than this realm
  // does, do not steal the neighbor's inland or coastal territory.
  const shorePoint = offsetPoint(point, direction, shore.shoreDistance)
  if (outlines.hasCloserNeighbour(shorePoint, shore.shoreDistance, context)) return null
  let distance = shore.distance
  const hitNeighbour = outlines.nearestOtherAlongRay(point, direction, distance, context)
  if (hitNeighbour !== null) {
    if (hitNeighbour <= shore.shoreDistance) return null
    distance = Math.min(distance, (shore.shoreDistance + hitNeighbour) / 2)
  }
  const target = offsetPoint(point, direction, distance)
  if (outlines.crosses(point, target, context, entry)) return null
  return { target, normal: direction, distance }
}

// How far to move from point along direction to land just past the shore:
//   - { distance, shoreDistance } when a land-to-sea shore lies within REALM_COAST_REACH_DEGREES
//   - null when the point already stands in the sea that way (overhanging water needs no move)
//   - undefined when no shore lies within the reach.
function shoreAlong(point, direction, coast) {
  const crossings = coast.crossings(point, direction, REALM_COAST_REACH_DEGREES + 2 * SHORE_OVERSHOOT_DEGREES)
  const shore = crossings[0]
  if (!shore || shore.distance > REALM_COAST_REACH_DEGREES) return undefined
  if (!shore.landToSea) return null
  let distance = shore.distance + SHORE_OVERSHOOT_DEGREES
  const farShore = crossings[1]
  // Across a strait narrower than the overshoot, stop halfway to the far shore.
  if (farShore && farShore.distance < distance + SHORE_OVERSHOOT_DEGREES) distance = (shore.distance + farShore.distance) / 2
  return { distance, shoreDistance: shore.distance }
}

// The outward unit normal at a ring point, in a local frame where a degree of longitude is
// scaled by the cosine of the latitude.
function outwardNormal(previous, point, next, outwardSign) {
  const scale = Math.cos((point[1] * Math.PI) / 180)
  const incoming = rightNormal((point[0] - previous[0]) * scale, point[1] - previous[1])
  const outgoing = rightNormal((next[0] - point[0]) * scale, next[1] - point[1])
  if (!incoming && !outgoing) return null
  const x = ((incoming?.[0] ?? 0) + (outgoing?.[0] ?? 0)) * outwardSign
  const y = ((incoming?.[1] ?? 0) + (outgoing?.[1] ?? 0)) * outwardSign
  const length = Math.hypot(x, y)
  // A hairpin turn has no meaningful outside.
  return length < 0.2 ? null : [x / length, y / length]
}

function rightNormal(dx, dy) {
  const length = Math.hypot(dx, dy)
  return length === 0 ? null : [dy / length, -dx / length]
}

// A carried point stays a valid longitude and latitude (a realm at the antimeridian or the
// poles never leaves the world).
function offsetPoint(point, normal, distance) {
  const scale = Math.max(0.01, Math.cos((point[1] * Math.PI) / 180))
  return [
    Math.min(180, Math.max(-180, point[0] + (normal[0] * distance) / scale)),
    Math.min(90, Math.max(-90, point[1] + normal[1] * distance)),
  ]
}

function localLength(start, end) {
  const scale = Math.cos((((start[1] + end[1]) / 2) * Math.PI) / 180)
  return Math.hypot((end[0] - start[0]) * scale, end[1] - start[1])
}

// Whether an edge is divided: it crosses the area anywhere (even between two far-off
// corners) and the coast lies within reach of it. How finely it is divided depends only on
// the edge and zoom, so every tile that sees it divides it at the same points.
function nearCoastEdge(start, end, area, coast) {
  if (!segmentTouchesRegion(start, end, area)) return false
  // Only the shore near the area can move a point inside it, so a very long edge is only
  // looked along that stretch.
  const west = Math.min(start[0], end[0])
  const east = Math.max(start[0], end[0])
  return coast.nearBox(
    area.crossesAntimeridian ? west : Math.max(west, area.west), Math.max(Math.min(start[1], end[1]), area.south),
    area.crossesAntimeridian ? east : Math.min(east, area.east), Math.min(Math.max(start[1], end[1]), area.north),
    REALM_COAST_REACH_DEGREES,
  )
}

// --- proximate coastal island attribution --------------------------------------------------

function coastalIslandIndex(landCollection) {
  const islands = []
  const grid = new Map()
  for (const feature of landCollection?.features ?? []) {
    const geometry = feature?.geometry
    const polygons = geometry?.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry?.type === 'MultiPolygon'
        ? geometry.coordinates
        : []
    for (const polygon of polygons) {
      const outer = polygon?.[0]
      if (!Array.isArray(outer) || outer.length < 4) continue
      const bounds = ringBounds(outer)
      const midLat = (bounds[1] + bounds[3]) / 2
      const scale = Math.max(0.05, Math.cos((midLat * Math.PI) / 180))
      const area = Math.abs(signedArea(outer)) * scale
      if (!(area > 0 && area < COASTAL_ISLAND_MAX_AREA_SQ_DEG)) continue
      const centroid = ringCentroid(outer)
      const samplePoints = sampleRingPoints(outer, centroid)
      const islandIndex = islands.length
      islands.push({ polygon, outer, bounds, centroid, samplePoints, area, scale })
      forEachCell(bounds[0], bounds[1], bounds[2], bounds[3], (key) => {
        let bucket = grid.get(key)
        if (!bucket) grid.set(key, bucket = [])
        bucket.push(islandIndex)
      })
    }
  }
  return { islands, grid }
}

function attributeCoastalIslands(features, region, islandIndex) {
  if (!islandIndex || islandIndex.islands.length === 0 || features.length === 0) return features
  const searchArea = grownRegion(region, COASTAL_ISLAND_PROXIMITY_DEGREES)
  const seenIslands = new Set()
  const candidates = []
  forEachCellWithin(searchArea, searchArea.west, searchArea.south, searchArea.east, searchArea.north, (key) => {
    for (const index of islandIndex.grid.get(key) ?? []) {
      if (seenIslands.has(index)) continue
      seenIslands.add(index)
      const island = islandIndex.islands[index]
      if (boundsOverlapRegion(island.bounds, searchArea)) candidates.push(island)
    }
  })
  if (candidates.length === 0) return features

  // Group eligible territorial features by kind (excluding alliances, which overlay realms).
  const byKind = new Map()
  features.forEach((feature, featureIndex) => {
    const kind = feature?.properties?.kind ?? 'territory'
    if (kind === 'alliance') return
    const geometry = feature?.geometry
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    const outerRings = polygons.map((polygon) => polygon[0]).filter((ring) => Array.isArray(ring) && ring.length >= 4)
    if (outerRings.length === 0) return
    const outerRingBounds = outerRings.map((ring) => ringBounds(ring))
    const polygonBounds = polygons.map((polygon) => (Array.isArray(polygon?.[0]) && polygon[0].length >= 4 ? ringBounds(polygon[0]) : null))
    const bounds = multiRingBounds(outerRings)
    const entry = {
      featureIndex,
      identity: realmIdentityKey(feature),
      polygons,
      polygonBounds,
      outerRings,
      outerRingBounds,
      bounds,
    }
    let group = byKind.get(kind)
    if (!group) byKind.set(kind, group = [])
    group.push(entry)
  })
  if (byKind.size === 0) return features

  const additions = new Map()
  for (const group of byKind.values()) {
    for (const island of candidates) {
      // 1. Skip any island already covered by an active realm polygon.
      const alreadyCovered = group.some((realm) => (
        boundsOverlap(realm.bounds, island.bounds)
        && island.samplePoints.some((point) => pointInBoundedPolygons(point, realm.polygons, realm.polygonBounds))
      ))
      if (alreadyCovered) continue

      // 2. Measure coastal proximity from the island to every nearby active realm.
      const lonPad = Math.min(180, COASTAL_ISLAND_PROXIMITY_DEGREES / island.scale)
      const expandedIslandBounds = [
        island.bounds[0] - lonPad,
        island.bounds[1] - COASTAL_ISLAND_PROXIMITY_DEGREES,
        island.bounds[2] + lonPad,
        island.bounds[3] + COASTAL_ISLAND_PROXIMITY_DEGREES,
      ]
      const nearby = []
      for (const realm of group) {
        if (!boundsOverlap(realm.bounds, expandedIslandBounds)) continue
        const closest = closestPairIslandToRealm(island, realm, expandedIslandBounds)
        if (closest && closest.distance <= COASTAL_ISLAND_PROXIMITY_DEGREES) {
          nearby.push({ realm, ...closest })
        }
      }
      if (nearby.length === 0) continue

      nearby.sort((left, right) => left.distance - right.distance || left.realm.featureIndex - right.realm.featureIndex)
      const best = nearby[0]
      // 3. Require one clear nearest realm (distinct identities tied within the margin stay unattributed).
      const rival = nearby.find((entry) => entry.realm.identity !== best.realm.identity)
      if (rival && rival.distance <= best.distance + ISLAND_AMBIGUITY_MARGIN_DEGREES) continue

      // 4. Verify the bridge from the nearest realm to the island does not cross another realm.
      const blocked = group.some((other) => (
        other.identity !== best.realm.identity
        && segmentTouchesBounds(best.realmPoint, best.islandPoint, other.bounds)
        && segmentCrossesOuterRings(best.realmPoint, best.islandPoint, other.outerRings)
      ))
      if (blocked) continue

      // 5. Attach the exact 10m island polygon to the winning realm (and any duplicate record
      //    of the exact same realm identity at the same distance).
      for (const match of nearby) {
        if (match.realm.identity === best.realm.identity && match.distance <= best.distance + 1e-6) {
          let list = additions.get(match.realm.featureIndex)
          if (!list) additions.set(match.realm.featureIndex, list = [])
          list.push(island.polygon)
        }
      }
    }
  }

  if (additions.size === 0) return features
  return features.map((feature, featureIndex) => {
    const extraPolygons = additions.get(featureIndex)
    if (!extraPolygons || extraPolygons.length === 0) return feature
    const existing = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates
    const baseCount = mainlandPolygonCount.get(feature)
      ?? mainlandPolygonCount.get(feature.geometry)
      ?? existing.length
    const geometry = {
      type: 'MultiPolygon',
      coordinates: [...existing, ...extraPolygons],
    }
    const next = {
      ...feature,
      geometry,
    }
    mainlandPolygonCount.set(next, baseCount)
    mainlandPolygonCount.set(geometry, baseCount)
    return next
  })
}

function closestPairIslandToRealm(island, realm, expandedIslandBounds) {
  const scale = island.scale
  const lonBound = COASTAL_ISLAND_PROXIMITY_DEGREES / scale
  let bestDistSq = (COASTAL_ISLAND_PROXIMITY_DEGREES + 1e-6) ** 2
  let bestIslandPoint = null
  let bestRealmPoint = null
  const samples = island.samplePoints
  for (let ringIndex = 0; ringIndex < realm.outerRings.length; ringIndex += 1) {
    if (expandedIslandBounds && !boundsOverlap(realm.outerRingBounds[ringIndex], expandedIslandBounds)) continue
    const ring = realm.outerRings[ringIndex]
    for (let index = 0; index < ring.length - 1; index += 1) {
      const start = ring[index]
      const end = ring[index + 1]
      const segMinX = start[0] < end[0] ? start[0] : end[0]
      const segMaxX = start[0] > end[0] ? start[0] : end[0]
      if (segMaxX < island.bounds[0] - lonBound || segMinX > island.bounds[2] + lonBound) continue
      const segMinY = start[1] < end[1] ? start[1] : end[1]
      const segMaxY = start[1] > end[1] ? start[1] : end[1]
      if (segMaxY < island.bounds[1] - COASTAL_ISLAND_PROXIMITY_DEGREES || segMinY > island.bounds[3] + COASTAL_ISLAND_PROXIMITY_DEGREES) {
        continue
      }
      const ax = start[0] * scale
      const bx = end[0] * scale
      const dx = bx - ax
      const dy = end[1] - start[1]
      const denom = dx * dx + dy * dy
      for (let s = 0; s < samples.length; s += 1) {
        const sample = samples[s]
        const px = sample[0] * scale
        const py = sample[1]
        const t = denom === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - start[1]) * dy) / denom))
        const closestLon = start[0] + (end[0] - start[0]) * t
        const closestLat = start[1] + (end[1] - start[1]) * t
        const ex = (sample[0] - closestLon) * scale
        const ey = py - closestLat
        const distSq = ex * ex + ey * ey
        if (distSq < bestDistSq) {
          bestDistSq = distSq
          bestIslandPoint = sample
          bestRealmPoint = [closestLon, closestLat]
        }
      }
    }
  }
  return bestIslandPoint ? { distance: Math.sqrt(bestDistSq), islandPoint: bestIslandPoint, realmPoint: bestRealmPoint } : null
}

function sampleRingPoints(ring, centroid) {
  const count = ring.length - 1
  const step = Math.max(1, Math.floor(count / 12))
  const samples = [centroid]
  for (let index = 0; index < count; index += step) samples.push(ring[index])
  return samples
}

function ringCentroid(ring) {
  let sumX = 0
  let sumY = 0
  const count = Math.max(1, ring.length - 1)
  for (let index = 0; index < count; index += 1) {
    sumX += ring[index][0]
    sumY += ring[index][1]
  }
  return [sumX / count, sumY / count]
}

// --- inland-only boundary helper -----------------------------------------------------------

// Extracts only the inland (non-sea, non-coastline-overshoot) border runs of each realm
// feature as MultiLineString features, so map styles can stroke land frontiers crisply
// while letting the 1:10m coastline and sea mask define every maritime edge.
export function inlandBoundaryFeatures(features, coast, region = null) {
  if (!coast) return []
  const grown = region ? grownRegion(region, INLAND_REGION_MARGIN_DEGREES) : null
  const coastalDistance = SHORE_OVERSHOOT_DEGREES * 1.25
  const nearShore = typeof coast.hasShoreWithin === 'function'
    ? (point) => coast.hasShoreWithin(point, coastalDistance)
    : (point) => coast.nearestShore(point, coastalDistance) !== null
  const output = []
  for (const feature of features) {
    const geometry = feature?.geometry
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) continue
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    const baseCount = mainlandPolygonCount.get(feature)
      ?? mainlandPolygonCount.get(geometry)
      ?? polygons.length
    const polygonLimit = Math.min(baseCount, polygons.length)
    const runs = []
    for (let polygonIndex = 0; polygonIndex < polygonLimit; polygonIndex += 1) {
      const polygon = polygons[polygonIndex]
      for (const ring of polygon) {
        if (!Array.isArray(ring) || ring.length < 2) continue
        if (grown && !boundsOverlapRegion(ringBounds(ring), grown)) continue
        let current = null
        for (let index = 0; index < ring.length - 1; index += 1) {
          const start = ring[index]
          const end = ring[index + 1]
          if (grown && !segmentTouchesRegion(start, end, grown)) {
            if (current && current.length >= 2) runs.push(current)
            current = null
            continue
          }
          const mid = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]
          // A segment whose midpoint lies on or just past the shore (within SHORE_OVERSHOOT_DEGREES)
          // belongs to the maritime edge, not an inland frontier.
          const isCoastal = nearShore(mid)
          if (isCoastal) {
            if (current && current.length >= 2) runs.push(current)
            current = null
          } else {
            if (!current) current = [start]
            current.push(end)
          }
        }
        if (current && current.length >= 2) runs.push(current)
      }
    }
    if (runs.length > 0) {
      output.push({
        ...feature,
        geometry: { type: 'MultiLineString', coordinates: runs },
      })
    }
  }
  return output
}

// --- the shore -----------------------------------------------------------------------------

// Every land ring edge, wound so the land lies on its left, bucketed in a coarse grid.
function coastSegments(landCollection) {
  const values = []
  for (const feature of landCollection?.features ?? []) {
    const geometry = feature?.geometry
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : []
    for (const polygon of polygons) {
      polygon.forEach((ring, ringIndex) => {
        if (!Array.isArray(ring) || ring.length < 4) return
        // Land is left of a counterclockwise outer ring and left of a clockwise hole.
        const wantCounterclockwise = ringIndex === 0
        const oriented = (signedArea(ring) > 0) === wantCounterclockwise ? ring : [...ring].reverse()
        for (let index = 0; index < oriented.length - 1; index += 1) {
          const [ax, ay] = oriented[index]
          const [bx, by] = oriented[index + 1]
          if (ax !== bx || ay !== by) values.push(ax, ay, bx, by)
        }
      })
    }
  }
  const segments = Float64Array.from(values)
  const count = segments.length / 4
  const grid = new Map()
  for (let segment = 0; segment < count; segment += 1) {
    const offset = segment * 4
    forEachCell(
      Math.min(segments[offset], segments[offset + 2]), Math.min(segments[offset + 1], segments[offset + 3]),
      Math.max(segments[offset], segments[offset + 2]), Math.max(segments[offset + 1], segments[offset + 3]),
      (key) => {
        let bucket = grid.get(key)
        if (!bucket) grid.set(key, bucket = [])
        bucket.push(segment)
      },
    )
  }
  const visitStamp = new Int32Array(count)
  let visitToken = 0
  const nextVisitToken = () => {
    visitToken = (visitToken + 1) | 0
    if (visitToken <= 0) {
      visitStamp.fill(0)
      visitToken = 1
    }
    return visitToken
  }
  const nearBox = (west, south, east, north, distance) => {
    let found = false
    forEachCell(west - distance, south - distance, east + distance, north + distance, (key) => {
      if (!found && grid.has(key)) found = true
    })
    return found
  }
  return {
    count,
    nearBox,
    near(point, distance) {
      return nearBox(point[0], point[1], point[0], point[1], distance / Math.max(0.01, Math.cos((point[1] * Math.PI) / 180)))
    },
    // Zero-allocation early-exit proximity check: returns true on the very first shore
    // segment whose squared local distance to point is <= distance * distance.
    hasShoreWithin(point, distance) {
      const px = point[0]
      const py = point[1]
      const scale = Math.max(0.01, Math.cos((py * Math.PI) / 180))
      const distSqLimit = distance * distance
      const lonPad = distance / scale
      const firstColumn = Math.floor((px - lonPad) / GRID_CELL_DEGREES)
      const lastColumn = Math.floor((px + lonPad) / GRID_CELL_DEGREES)
      const firstRow = Math.floor((py - distance) / GRID_CELL_DEGREES)
      const lastRow = Math.floor((py + distance) / GRID_CELL_DEGREES)
      const token = nextVisitToken()
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const colBase = (column + 2048) * 4096
        for (let row = firstRow; row <= lastRow; row += 1) {
          const bucket = grid.get(colBase + row + 2048)
          if (!bucket) continue
          for (let index = 0; index < bucket.length; index += 1) {
            const segment = bucket[index]
            if (visitStamp[segment] === token) continue
            visitStamp[segment] = token
            const offset = segment * 4
            const ax = (segments[offset] - px) * scale
            const bx = (segments[offset + 2] - px) * scale
            if ((ax > distance && bx > distance) || (ax < -distance && bx < -distance)) continue
            const ay = segments[offset + 1] - py
            const by = segments[offset + 3] - py
            if ((ay > distance && by > distance) || (ay < -distance && by < -distance)) continue
            const dx = bx - ax
            const dy = by - ay
            const denom = dx * dx + dy * dy
            const t = denom === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom))
            const x = ax + dx * t
            const y = ay + dy * t
            if (x * x + y * y <= distSqLimit) return true
          }
        }
      }
      return false
    },
    // The direction (local frame) and distance to the closest shore within distance, or null.
    nearestShore(point, distance) {
      const px = point[0]
      const py = point[1]
      const scale = Math.max(0.01, Math.cos((py * Math.PI) / 180))
      const lonPad = distance / scale
      const firstColumn = Math.floor((px - lonPad) / GRID_CELL_DEGREES)
      const lastColumn = Math.floor((px + lonPad) / GRID_CELL_DEGREES)
      const firstRow = Math.floor((py - distance) / GRID_CELL_DEGREES)
      const lastRow = Math.floor((py + distance) / GRID_CELL_DEGREES)
      const token = nextVisitToken()
      let bestDist = distance
      let bestDistSq = distance * distance
      let bestX = 0
      let bestY = 0
      let found = false
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const colBase = (column + 2048) * 4096
        for (let row = firstRow; row <= lastRow; row += 1) {
          const bucket = grid.get(colBase + row + 2048)
          if (!bucket) continue
          for (let index = 0; index < bucket.length; index += 1) {
            const segment = bucket[index]
            if (visitStamp[segment] === token) continue
            visitStamp[segment] = token
            const offset = segment * 4
            const ax = (segments[offset] - px) * scale
            const bx = (segments[offset + 2] - px) * scale
            if ((ax > bestDist && bx > bestDist) || (ax < -bestDist && bx < -bestDist)) continue
            const ay = segments[offset + 1] - py
            const by = segments[offset + 3] - py
            if ((ay > bestDist && by > bestDist) || (ay < -bestDist && by < -bestDist)) continue
            const dx = bx - ax
            const dy = by - ay
            const denom = dx * dx + dy * dy
            const t = denom === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom))
            const x = ax + dx * t
            const y = ay + dy * t
            const distSq = x * x + y * y
            if (distSq > 0 && (found ? distSq < bestDistSq : distSq <= bestDistSq)) {
              found = true
              bestDistSq = distSq
              bestDist = Math.sqrt(distSq)
              bestX = x
              bestY = y
            }
          }
        }
      }
      if (!found) return null
      const length = Math.hypot(bestX, bestY)
      return length > 0 && length <= distance ? { direction: [bestX / length, bestY / length], distance: length } : null
    },
    // Every shore crossing along the ray from point in direction normal (local frame) up to
    // length, nearest first, each with whether the ray leaves land for sea there.
    crossings(point, normal, length) {
      const end = offsetPoint(point, normal, length)
      const px = point[0]
      const py = point[1]
      const rayX = end[0] - px
      const rayY = end[1] - py
      const minX = Math.min(px, end[0])
      const maxX = Math.max(px, end[0])
      const minY = Math.min(py, end[1])
      const maxY = Math.max(py, end[1])
      const firstColumn = Math.floor(minX / GRID_CELL_DEGREES)
      const lastColumn = Math.floor(maxX / GRID_CELL_DEGREES)
      const firstRow = Math.floor(minY / GRID_CELL_DEGREES)
      const lastRow = Math.floor(maxY / GRID_CELL_DEGREES)
      const token = nextVisitToken()
      const hits = []
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const colBase = (column + 2048) * 4096
        for (let row = firstRow; row <= lastRow; row += 1) {
          const bucket = grid.get(colBase + row + 2048)
          if (!bucket) continue
          for (let index = 0; index < bucket.length; index += 1) {
            const segment = bucket[index]
            if (visitStamp[segment] === token) continue
            visitStamp[segment] = token
            const offset = segment * 4
            const ax = segments[offset]
            const bx = segments[offset + 2]
            if ((ax < minX && bx < minX) || (ax > maxX && bx > maxX)) continue
            const ay = segments[offset + 1]
            const by = segments[offset + 3]
            if ((ay < minY && by < minY) || (ay > maxY && by > maxY)) continue
            const sx = bx - ax
            const sy = by - ay
            const denominator = rayX * sy - rayY * sx
            if (denominator === 0) continue
            const t = ((ax - px) * sy - (ay - py) * sx) / denominator
            const u = ((ax - px) * rayY - (ay - py) * rayX) / denominator
            if (t <= 0 || t > 1 || u < 0 || u > 1) continue
            // Land is left of the edge; a ray turning clockwise from the edge leaves it.
            hits.push({ distance: t * length, landToSea: sx * rayY - sy * rayX < 0 })
          }
        }
      }
      return hits.sort((first, second) => first.distance - second.distance)
    },
  }
}

// --- the realms that may not be crossed ----------------------------------------------------

function realmIdentityKey(feature) {
  const wikidataId = typeof feature?.properties?.wikidataId === 'string' ? feature.properties.wikidataId.trim() : ''
  if (wikidataId) return `qid:${wikidataId}`
  const rawName = String(feature?.properties?.name ?? feature?.id ?? '').trim()
  const unwrapped = rawName.match(/^\((.*)\)$/u)?.[1]?.trim() ?? rawName
  return `name:${unwrapped.toLowerCase()}`
}

function realmOutlines(features, area) {
  const segments = []
  const grid = new Map()
  features.forEach((feature, featureIndex) => {
    const geometry = feature?.geometry
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    const kind = feature.properties?.kind ?? null
    const identity = realmIdentityKey(feature)
    polygons.forEach((polygon, polygonIndex) => polygon.forEach((ring, ringIndex) => {
      // Which side of each edge the realm lies on: the left of a counterclockwise outer ring,
      // the right of a clockwise one, reversed for a hole.
      const interiorLeft = (signedArea(ring) > 0) === (ringIndex === 0)
      for (let index = 0; index < ring.length - 1; index += 1) {
        const start = ring[index]
        const end = ring[index + 1]
        // A neighbour's long edge crossing the area with both corners outside it still
        // bounds the moves near it.
        if (!segmentTouchesRegion(start, end, area)) continue
        const segment = segments.length
        segments.push({ start, end, featureIndex, polygonIndex, ringIndex, index, kind, identity, interiorLeft })
        forEachCellWithin(area, Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1]), (key) => {
          let bucket = grid.get(key)
          if (!bucket) grid.set(key, bucket = [])
          bucket.push(segment)
        })
      }
    }))
  })
  return {
    // Whether moving out from a point that sits on another realm's outline (a shared border)
    // would step inside that realm. A realm sharing the coast from the same side (an empire
    // and its part, or two records of one realm) does not stop the move; every outline close
    // by is asked, since several records often share one edge.
    entersNeighbour(point, normal, context) {
      const step = offsetPoint(point, normal, NEIGHBOUR_STEP_DEGREES)
      const scale = Math.max(0.01, Math.cos((point[1] * Math.PI) / 180))
      let enters = false
      forEachCell(point[0] - NEIGHBOUR_NEAR_DEGREES / scale, point[1] - NEIGHBOUR_NEAR_DEGREES, point[0] + NEIGHBOUR_NEAR_DEGREES / scale, point[1] + NEIGHBOUR_NEAR_DEGREES, (key) => {
        if (enters) return
        for (const segmentIndex of grid.get(key) ?? []) {
          const segment = segments[segmentIndex]
          if (segment.kind !== context.kind || segment.featureIndex === context.featureIndex) continue
          if (localSegmentDistance(point, segment.start, segment.end, scale) >= NEIGHBOUR_NEAR_DEGREES) continue
          const sx = segment.end[0] - segment.start[0]
          const sy = segment.end[1] - segment.start[1]
          const stepLeft = sx * (step[1] - segment.start[1]) - sy * (step[0] - segment.start[0]) > 0
          if (stepLeft === segment.interiorLeft) {
            enters = true
            return
          }
        }
      })
      return enters
    },
    // Halfway safeguard: whether another active realm of the same kind (distinct identity)
    // has an outline closer to shorePoint than shoreDistance, so this realm never steals a
    // neighboring realm's coastal or inland territory.
    hasCloserNeighbour(shorePoint, shoreDistance, context) {
      if (!(shoreDistance > 0)) return false
      const scale = Math.max(0.01, Math.cos((shorePoint[1] * Math.PI) / 180))
      const limit = shoreDistance - 1e-4
      if (limit <= 0) return false
      const seen = new Set()
      let closer = false
      forEachCell(
        shorePoint[0] - limit / scale,
        shorePoint[1] - limit,
        shorePoint[0] + limit / scale,
        shorePoint[1] + limit,
        (key) => {
          if (closer) return
          for (const segmentIndex of grid.get(key) ?? []) {
            if (seen.has(segmentIndex)) continue
            seen.add(segmentIndex)
            const segment = segments[segmentIndex]
            if (segment.kind !== context.kind || segment.featureIndex === context.featureIndex) continue
            if (segment.identity === context.identity) continue
            if (localSegmentDistance(shorePoint, segment.start, segment.end, scale) < limit) {
              closer = true
              return
            }
          }
        },
      )
      return closer
    },
    // Nearest ray-hit distance to another distinct active realm's outline along direction
    // up to maxLength, or null when no distinct neighbor lies along the ray.
    nearestOtherAlongRay(point, normal, maxLength, context) {
      const end = offsetPoint(point, normal, maxLength)
      const rayX = end[0] - point[0]
      const rayY = end[1] - point[1]
      const seen = new Set()
      let nearest = null
      forEachCell(
        Math.min(point[0], end[0]),
        Math.min(point[1], end[1]),
        Math.max(point[0], end[0]),
        Math.max(point[1], end[1]),
        (key) => {
          for (const segmentIndex of grid.get(key) ?? []) {
            if (seen.has(segmentIndex)) continue
            seen.add(segmentIndex)
            const segment = segments[segmentIndex]
            if (segment.kind !== context.kind || segment.featureIndex === context.featureIndex) continue
            if (segment.identity === context.identity) continue
            const sx = segment.end[0] - segment.start[0]
            const sy = segment.end[1] - segment.start[1]
            const denominator = rayX * sy - rayY * sx
            if (denominator === 0) continue
            const t = ((segment.start[0] - point[0]) * sy - (segment.start[1] - point[1]) * sx) / denominator
            const u = ((segment.start[0] - point[0]) * rayY - (segment.start[1] - point[1]) * rayX) / denominator
            if (t <= 1e-9 || t > 1 || u < 0 || u > 1) continue
            const hitDistance = t * maxLength
            if (nearest === null || hitDistance < nearest) nearest = hitDistance
          }
        },
      )
      return nearest
    },
    // Whether an edge of the reshaped ring crosses another outline of the same kind; the
    // ring's own edges are checked against its reshaped self instead.
    crossesEdge(start, end, context) {
      let crossed = false
      forEachCell(Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1]), (key) => {
        if (crossed) return
        for (const segmentIndex of grid.get(key) ?? []) {
          const segment = segments[segmentIndex]
          if (segment.kind !== context.kind) continue
          if (segment.featureIndex === context.featureIndex && segment.polygonIndex === context.polygonIndex && segment.ringIndex === context.ringIndex) continue
          if (segmentsCrossStrictly(start, end, segment.start, segment.end)) {
            crossed = true
            return
          }
        }
      })
      return crossed
    },
    crosses(start, target, context, entry) {
      let crossed = false
      forEachCell(Math.min(start[0], target[0]), Math.min(start[1], target[1]), Math.max(start[0], target[0]), Math.max(start[1], target[1]), (key) => {
        if (crossed) return
        for (const segmentIndex of grid.get(key) ?? []) {
          const segment = segments[segmentIndex]
          if (segment.kind !== context.kind) continue
          if (segment.featureIndex === context.featureIndex && segment.polygonIndex === context.polygonIndex && segment.ringIndex === context.ringIndex) {
            // The point's own edge holds it, and a corner also sits on the edge before it.
            if (segment.index === entry.index) continue
            if (!entry.inserted && segment.index === (entry.index - 1 + context.edgeCount) % context.edgeCount) continue
          }
          if (segmentsIntersect(start, target, segment.start, segment.end)) {
            crossed = true
            return
          }
        }
      })
      return crossed
    },
  }
}

function localSegmentDistance(point, start, end, scale) {
  const px = point[0] * scale
  const ax = start[0] * scale
  const bx = end[0] * scale
  let x = ax
  let y = start[1]
  let dx = bx - ax
  let dy = end[1] - start[1]
  if (dx !== 0 || dy !== 0) {
    const t = Math.max(0, Math.min(1, ((px - x) * dx + (point[1] - y) * dy) / (dx * dx + dy * dy)))
    x += dx * t
    y += dy * t
  }
  dx = px - x
  dy = point[1] - y
  return Math.hypot(dx, dy)
}

// Edges that only touch (a division point lies on the edge it divides, and on the matching
// edge of a second record of the same realm) are not crossings, so a side within rounding of
// zero counts as on the line.
function segmentsCrossStrictly(a, b, c, d) {
  const abc = side(a, b, c)
  const abd = side(a, b, d)
  const cda = side(c, d, a)
  const cdb = side(c, d, b)
  return abc * abd < 0 && cda * cdb < 0
}

function side(p, q, r) {
  const qx = q[0] - p[0]
  const qy = q[1] - p[1]
  const rx = r[0] - p[0]
  const ry = r[1] - p[1]
  const cross = qx * ry - qy * rx
  return Math.abs(cross) <= 1e-9 * Math.hypot(qx, qy) * Math.hypot(rx, ry) ? 0 : Math.sign(cross)
}

function segmentsIntersect(a, b, c, d) {
  const denominator = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0])
  if (denominator === 0) return false
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / denominator
  const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / denominator
  return t > 1e-9 && t <= 1 && u >= 0 && u <= 1
}

function segmentCrossesOuterRings(a, b, outerRings) {
  for (const ring of outerRings) {
    for (let index = 0; index < ring.length - 1; index += 1) {
      if (segmentsCrossStrictly(a, b, ring[index], ring[index + 1])) return true
    }
  }
  return false
}

// --- shared helpers ------------------------------------------------------------------------

// margin is in degrees of latitude; the longitude margin covers the same distance at the
// region's poleward edge, where a degree of longitude is shortest.
function grownRegion(region, margin) {
  const crossesAntimeridian = Boolean(region.crossesAntimeridian)
  const south = Math.max(-90, region.south - margin)
  const north = Math.min(90, region.north + margin)
  const scale = Math.max(0.05, Math.cos((Math.max(Math.abs(south), Math.abs(north)) * Math.PI) / 180))
  const longitudeMargin = Math.min(180, margin / scale)
  return {
    west: region.west - longitudeMargin,
    east: region.east + longitudeMargin,
    south,
    north,
    crossesAntimeridian,
  }
}

// Whether any part of the segment lies inside the region.
function segmentTouchesRegion(start, end, region) {
  if (insideRegion(start, region) || insideRegion(end, region)) return true
  if (!region.crossesAntimeridian) return segmentTouchesBox(start, end, region.west, region.south, region.east, region.north)
  return segmentTouchesBox(start, end, region.west, region.south, 180, region.north)
    || segmentTouchesBox(start, end, -180, region.south, region.east, region.north)
}

function segmentTouchesBounds(start, end, bounds) {
  return segmentTouchesBox(start, end, bounds[0], bounds[1], bounds[2], bounds[3])
}

// Liang-Barsky: clip the segment's parameter range against each side of the box in turn.
function segmentTouchesBox([x0, y0], [x1, y1], west, south, east, north) {
  const dx = x1 - x0
  const dy = y1 - y0
  let enter = 0
  let leave = 1
  for (const [p, q] of [[-dx, x0 - west], [dx, east - x0], [-dy, y0 - south], [dy, north - y0]]) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > leave) return false
      if (t > enter) enter = t
    } else {
      if (t < enter) return false
      if (t < leave) leave = t
    }
  }
  return enter <= leave
}

function insideRegion([longitude, latitude], region) {
  if (latitude < region.south || latitude > region.north) return false
  return region.crossesAntimeridian
    ? longitude >= region.west || longitude <= region.east
    : longitude >= region.west && longitude <= region.east
}

function boundsOverlap(first, second) {
  return first[0] <= second[2] && second[0] <= first[2] && first[1] <= second[3] && second[1] <= first[3]
}

function boundsOverlapRegion(bounds, region) {
  if (bounds[3] < region.south || bounds[1] > region.north) return false
  if (region.crossesAntimeridian) {
    return bounds[2] >= region.west || bounds[0] <= region.east
  }
  return bounds[2] >= region.west && bounds[0] <= region.east
}

function ringBounds(ring) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}

function multiRingBounds(rings) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return [minX, minY, maxX, maxY]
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

function pointInBoundedPolygons(point, polygons, polygonBounds) {
  const px = point[0]
  const py = point[1]
  for (let index = 0; index < polygons.length; index += 1) {
    const bounds = polygonBounds[index]
    if (!bounds || px < bounds[0] || px > bounds[2] || py < bounds[1] || py > bounds[3]) continue
    const polygon = polygons[index]
    if (!polygon || polygon.length === 0) continue
    if (!pointInRing(point, polygon[0])) continue
    let inHole = false
    for (let hole = 1; hole < polygon.length; hole += 1) {
      if (pointInRing(point, polygon[hole])) {
        inHole = true
        break
      }
    }
    if (!inHole) return true
  }
  return false
}

function pointInPolygons(point, polygons) {
  for (const polygon of polygons) {
    if (!polygon || polygon.length === 0) continue
    if (!pointInRing(point, polygon[0])) continue
    let inHole = false
    for (let index = 1; index < polygon.length; index += 1) {
      if (pointInRing(point, polygon[index])) {
        inHole = true
        break
      }
    }
    if (!inHole) return true
  }
  return false
}

// forEachCell over the box's part inside the region: a long edge is only ever looked up
// near the region, so it need not be bucketed far beyond it.
function forEachCellWithin(region, west, south, east, north, visit) {
  const clampedSouth = Math.max(south, region.south)
  const clampedNorth = Math.min(north, region.north)
  if (clampedSouth > clampedNorth) return
  if (region.crossesAntimeridian) {
    forEachCell(west, clampedSouth, east, clampedNorth, visit)
    return
  }
  const clampedWest = Math.max(west, region.west)
  const clampedEast = Math.min(east, region.east)
  if (clampedWest > clampedEast) return
  forEachCell(clampedWest, clampedSouth, clampedEast, clampedNorth, visit)
}

function forEachCell(west, south, east, north, visit) {
  const firstColumn = Math.floor(west / GRID_CELL_DEGREES)
  const lastColumn = Math.floor(east / GRID_CELL_DEGREES)
  const firstRow = Math.floor(south / GRID_CELL_DEGREES)
  const lastRow = Math.floor(north / GRID_CELL_DEGREES)
  // Numeric keys (columns and rows both stay well within ±2048 cells) keep the grids small.
  for (let column = firstColumn; column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) visit((column + 2048) * 4096 + row + 2048)
  }
}

function signedArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}
