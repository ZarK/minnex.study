// Atlas places for prose works (The Three Musketeers, Heimskringla, and name-packed works).
//
// Every place here is a real one the work names, located by its Wikidata item (CC0) or another
// installed gazetteer; a claim yields a place only where the installed text actually prints its
// name, and the coordinates say where the town, river, or region is, never where a scene "really"
// happened. Inns, cellars, and unnamed houses have no location and get none.
//
// Broad places (countries, regions, seas, rivers, or claims marked `approximate: true`) produce
// `geometry.kind = 'approximate'`. When installed Natural Earth river geometries are supplied,
// major rivers snap their representative point onto the river vertex closest to the work's
// relevant exact cities (e.g., snapping the Nile in *An Egyptian Princess* from Khartoum to
// Lower Egypt, and the Euphrates from eastern Turkey toward Babylon).

import { findNameClaims } from '../corpus/prose-names.mjs'
import { THREE_MUSKETEERS_PLACES, WIKIDATA_SOURCE } from '../corpus/three-musketeers-names.mjs'

export const VALID_SPATIAL_ROLES = Object.freeze(new Set(['site', 'island', 'river', 'sea', 'region', 'country']))
export const APPROXIMATE_SPATIAL_ROLES = Object.freeze(new Set(['river', 'sea', 'region', 'country']))
// Continents carry no honest single-dot point on a journey map (e.g. placing a dot in southern
// Germany for "Europe" when Alexander crosses the Hellespont). Keep them as text entities only.
export const CONTINENT_QIDS = Object.freeze(new Set(['Q46', 'Q48', 'Q15', 'Q49', 'Q18', 'Q51', 'Q538']))

// Known major rivers mapped to their Wikidata QIDs, name aliases, and Natural Earth
// `ne_50m_rivers_lake_centerlines` feature names (`name` / `name_en`).
export const KNOWN_MAJOR_RIVERS = Object.freeze([
  { id: 'nile', qids: ['Q3392'], aliases: ['nile', 'river nile', 'the nile'], neNames: ['nile', 'rosetta branch', 'damietta branch'] },
  { id: 'euphrates', qids: ['Q34589'], aliases: ['euphrates', 'river euphrates', 'the euphrates'], neNames: ['euphrates', 'al furat', 'firat'] },
  { id: 'tigris', qids: ['Q35591'], aliases: ['tigris', 'river tigris', 'the tigris'], neNames: ['tigris', 'dicle'] },
  { id: 'danube', qids: ['Q1653'], aliases: ['danube', 'river danube', 'the danube', 'donau', 'ister'], neNames: ['danube', 'donau'] },
  { id: 'rhine', qids: ['Q584'], aliases: ['rhine', 'river rhine', 'the rhine', 'rhein'], neNames: ['rhine', 'rhein'] },
  { id: 'ganges', qids: ['Q5089'], aliases: ['ganges', 'ganga', 'river ganges', 'the ganges'], neNames: ['ganges'] },
  { id: 'indus', qids: ['Q7348'], aliases: ['indus', 'river indus', 'the indus'], neNames: ['indus'] },
  { id: 'thames', qids: ['Q19686'], aliases: ['thames', 'river thames', 'the thames'], neNames: ['thames'] },
  { id: 'seine', qids: ['Q1471'], aliases: ['seine', 'river seine', 'the seine'], neNames: ['seine'] },
  { id: 'tiber', qids: ['Q13712'], aliases: ['tiber', 'river tiber', 'the tiber', 'tevere'], neNames: ['tiber', 'tevere'] },
  { id: 'jordan', qids: ['Q40059'], aliases: ['jordan', 'river jordan', 'the jordan', 'jordan river'], neNames: ['jordan'] },
  { id: 'loire', qids: ['Q1469'], aliases: ['loire', 'river loire', 'the loire'], neNames: ['loire'] },
  { id: 'rhone', qids: ['Q602'], aliases: ['rhone', 'rhône', 'river rhone', 'river rhône'], neNames: ['rhône', 'rhone'] },
  { id: 'po', qids: ['Q643'], aliases: ['po', 'river po', 'the po'], neNames: ['po'] },
  { id: 'volga', qids: ['Q626'], aliases: ['volga', 'river volga', 'the volga'], neNames: ['volga'] },
  { id: 'elbe', qids: ['Q1644'], aliases: ['elbe', 'river elbe', 'the elbe'], neNames: ['elbe'] },
  { id: 'tagus', qids: ['Q14294'], aliases: ['tagus', 'tajo', 'river tagus'], neNames: ['tagus', 'tajo'] },
  { id: 'ebro', qids: ['Q10965'], aliases: ['ebro', 'river ebro'], neNames: ['ebro'] },
  { id: 'douro', qids: ['Q14299'], aliases: ['douro', 'duero', 'river douro'], neNames: ['douro', 'duero'] },
  { id: 'dnieper', qids: ['Q40855'], aliases: ['dnieper', 'dnipro', 'borysthenes'], neNames: ['dnieper', 'dnipro'] },
  { id: 'don', qids: ['Q1229'], aliases: ['don', 'river don', 'tanais'], neNames: ['don'] },
  { id: 'vistula', qids: ['Q548'], aliases: ['vistula', 'wisla', 'wisła'], neNames: ['vistula'] },
  { id: 'oder', qids: ['Q552'], aliases: ['oder', 'odra'], neNames: ['oder'] },
  { id: 'garonne', qids: ['Q5077'], aliases: ['garonne', 'river garonne'], neNames: ['garonne'] },
  { id: 'amazon', qids: ['Q3783'], aliases: ['amazon', 'amazonas', 'amazon river'], neNames: ['amazonas', 'amazon'] },
  { id: 'congo', qids: ['Q3503'], aliases: ['congo', 'congo river'], neNames: ['congo'] },
  { id: 'niger', qids: ['Q3542'], aliases: ['niger', 'niger river'], neNames: ['niger'] },
  { id: 'mississippi', qids: ['Q1497'], aliases: ['mississippi', 'mississippi river'], neNames: ['mississippi'] },
  { id: 'yangtze', qids: ['Q5413'], aliases: ['yangtze', 'chang jiang', 'yangtze river'], neNames: ['yangtze', 'chang jiang'] },
  { id: 'yellow', qids: ['Q7355'], aliases: ['yellow river', 'huang he', 'huang'], neNames: ['yellow', 'huang'] },
  { id: 'brahmaputra', qids: ['Q45403'], aliases: ['brahmaputra'], neNames: ['brahmaputra'] },
  { id: 'amu-darya', qids: ['Q8493'], aliases: ['amu darya', 'oxus'], neNames: ['amu darya'] },
  { id: 'syr-darya', qids: ['Q483159'], aliases: ['syr darya', 'jaxartes'], neNames: ['syr darya', 'syr dar'] },
])

const RIVER_BY_QID = new Map()
const RIVER_BY_ALIAS = new Map()
for (const entry of KNOWN_MAJOR_RIVERS) {
  for (const qid of entry.qids) RIVER_BY_QID.set(qid, entry)
  for (const alias of entry.aliases) RIVER_BY_ALIAS.set(alias, entry)
}

const EARTH_RADIUS_KM = 6371
// Exact cities within this distance of a river anchor that river's snapped point to the
// section the work's cities actually lie along (e.g., Babylon on the Euphrates, Memphis/Sais
// on the Nile).
const RIVER_CORRIDOR_KM = 160
// When no exact city lies within 160 km, attested regions within 240 km (e.g. Sogdiana near
// the Tanais/Syr Darya in Arrian) anchor the river to the theater the work actually describes.
const REGION_RIVER_CORRIDOR_KM = 240
// Safe guards for Tier 3 fallback: prefer the claim's own raw coordinate when it lies on/near
// the river, and only fall back to the whole-work centroid when the centroid is reasonably close
// so a distant river is never dragged 1,000 km toward an unrelated theater.
const RAW_POINT_RIVER_GUARD_KM = 350
const CENTROID_RIVER_GUARD_KM = 450

function normalizeRiverName(value) {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
}

function stripRiverWords(value) {
  return normalizeRiverName(value).replace(/^(?:the\s+)?river\s+/u, '').replace(/\s+river$/u, '').trim()
}

function extractQid(claim) {
  for (const candidate of [claim?.qid, claim?.featureId, claim?.source?.url, claim?.geometry?.source?.url]) {
    if (typeof candidate !== 'string') continue
    const match = candidate.match(/\b(Q\d+)\b/u)
    if (match) return match[1]
  }
  return null
}

/** Resolves a known major river descriptor for a claim/place, or null if it is not a known river. */
export function matchKnownRiver(claim) {
  const qid = extractQid(claim)
  if (qid && RIVER_BY_QID.has(qid)) return RIVER_BY_QID.get(qid)
  for (const raw of [claim?.label, claim?.key]) {
    const normalized = normalizeRiverName(raw)
    if (normalized && RIVER_BY_ALIAS.has(normalized)) return RIVER_BY_ALIAS.get(normalized)
    const stripped = stripRiverWords(raw)
    if (stripped && RIVER_BY_ALIAS.has(stripped)) return RIVER_BY_ALIAS.get(stripped)
  }
  return null
}

/** True when a place claim refers to a river (either explicitly tagged or a known major river). */
export function isRiverPlaceClaim(claim) {
  return claim?.spatialRole === 'river' || matchKnownRiver(claim) !== null
}

/** True when a place claim represents a broad/approximate geography rather than a point site. */
export function isApproximatePlaceClaim(claim) {
  if (claim?.approximate === true) return true
  if (typeof claim?.spatialRole === 'string' && APPROXIMATE_SPATIAL_ROLES.has(claim.spatialRole)) return true
  if (isRiverPlaceClaim(claim)) return true
  return false
}

function finiteLonLat(point) {
  if (Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
    return [point[0], point[1]]
  }
  if (point && typeof point === 'object' && Number.isFinite(point.lon) && Number.isFinite(point.lat)) {
    return [point.lon, point.lat]
  }
  return null
}

function isExactSiteClaim(claim) {
  if (!finiteLonLat(claim?.point)) return false
  if (isApproximatePlaceClaim(claim)) return false
  if (claim?.source?.id === 'natural-earth-countries') return false
  if (typeof claim?.featureId === 'string' && claim.featureId.startsWith('natural-earth-countries:')) return false
  return true
}

function weightedMedian(entries, getValue, getWeight) {
  const sorted = [...entries].sort((left, right) => getValue(left) - getValue(right))
  if (sorted.length === 0) return null
  const totalWeight = sorted.reduce((sum, entry) => sum + Math.max(0, getWeight(entry)), 0)
  if (totalWeight <= 0) {
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1
      ? getValue(sorted[mid])
      : (getValue(sorted[mid - 1]) + getValue(sorted[mid])) / 2
  }
  const half = totalWeight / 2
  let cumulative = 0
  for (const entry of sorted) {
    cumulative += Math.max(0, getWeight(entry))
    if (cumulative >= half) return getValue(entry)
  }
  return getValue(sorted[sorted.length - 1])
}

/** Great-circle distance in kilometres between two `[lon, lat]` positions. */
function haversineKm([lon1, lat1], [lon2, lat2]) {
  const toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad
  const dLon = (lon2 - lon1) * toRad
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

/**
 * Computes the median `(lon, lat)` centroid of a work's non-river/non-region exact city/site places.
 * Accepts claims (`{ point, approximate?, spatialRole?, weight? }`) or built Place records.
 *
 * @param {Iterable<object>} entries
 * @returns {[number, number] | null}
 */
export function computeWorkSiteCentroid(entries) {
  const list = [...entries]
  const normalizeEntry = (entry) => {
    const point = finiteLonLat(entry?.point ?? entry?.geometry?.coordinates)
    if (!point) return null
    const weight = typeof entry?.weight === 'number' && entry.weight > 0
      ? entry.weight
      : Array.isArray(entry?.corpusRefs) && entry.corpusRefs.length > 0
        ? entry.corpusRefs.length
        : Array.isArray(entry?.units) && entry.units.length > 0
          ? entry.units.length
          : 1
    const exact = entry?.geometry?.kind
      ? entry.geometry.kind === 'point' && !isApproximatePlaceClaim(entry)
      : isExactSiteClaim(entry)
    return { point, weight, exact }
  }

  const normalized = list.map(normalizeEntry).filter(Boolean)
  if (normalized.length === 0) return null
  const exactOnly = normalized.filter((entry) => entry.exact)
  const sample = exactOnly.length > 0 ? exactOnly : normalized
  const lon = weightedMedian(sample, (entry) => entry.point[0], (entry) => entry.weight)
  const lat = weightedMedian(sample, (entry) => entry.point[1], (entry) => entry.weight)
  return lon !== null && lat !== null ? [lon, lat] : null
}

/**
 * Builds a case-insensitive river name -> MultiLineString (`number[][][]`) lookup from either
 * parsed Natural Earth shapefile features (`parseNaturalEarthLayer`) or a GeoJSON
 * `FeatureCollection` (such as `worldPhysical().rivers` or `worldPhysical().riverLabels`).
 *
 * @param {object | Array<object> | Map<string, number[][][]> | null | undefined} source
 * @returns {Map<string, number[][][]>}
 */
export function buildRiverGeometryIndex(source) {
  if (source instanceof Map) return source
  const index = new Map()
  if (!source) return index
  const features = Array.isArray(source) ? source : Array.isArray(source.features) ? source.features : []

  const addLines = (rawName, lines) => {
    const key = normalizeRiverName(rawName)
    if (!key || lines.length === 0) return
    let bucket = index.get(key)
    if (!bucket) {
      bucket = []
      index.set(key, bucket)
    }
    for (const line of lines) {
      if (Array.isArray(line) && line.length > 0) bucket.push(line)
    }
  }

  for (const feature of features) {
    if (!feature) continue
    const props = feature.properties ?? {}
    let lines = []
    if (Array.isArray(feature.geometry)) {
      lines = feature.geometry
    } else if (feature.geometry?.type === 'MultiLineString' && Array.isArray(feature.geometry.coordinates)) {
      lines = feature.geometry.coordinates
    } else if (feature.geometry?.type === 'LineString' && Array.isArray(feature.geometry.coordinates)) {
      lines = [feature.geometry.coordinates]
    }
    if (lines.length === 0) continue

    const seenKeys = new Set()
    for (const rawName of [props.name, props.name_en, props.namealt, props.name_alt]) {
      const key = normalizeRiverName(rawName)
      if (!key || seenKeys.has(key)) continue
      seenKeys.add(key)
      addLines(key, lines)
    }
  }
  return index
}

function riverVerticesForClaim(claim, riverIndex) {
  if (!riverIndex || riverIndex.size === 0) return []
  const candidateNames = new Set()
  const known = matchKnownRiver(claim)
  if (known) {
    for (const name of known.neNames) candidateNames.add(normalizeRiverName(name))
  }
  for (const raw of [claim?.label, claim?.key]) {
    const normalized = normalizeRiverName(raw)
    if (normalized) candidateNames.add(normalized)
    const stripped = stripRiverWords(raw)
    if (stripped) candidateNames.add(stripped)
  }

  const seenLines = new Set()
  const vertices = []
  for (const name of candidateNames) {
    const lines = riverIndex.get(name)
    if (!lines) continue
    for (const line of lines) {
      if (seenLines.has(line)) continue
      seenLines.add(line)
      for (const vertex of line) {
        const pair = finiteLonLat(vertex)
        if (pair) vertices.push(pair)
      }
    }
  }
  return vertices
}

function minDistanceToVerticesKm(vertices, targetPoint) {
  let bestDistance = Infinity
  for (const vertex of vertices) {
    const distance = haversineKm(vertex, targetPoint)
    if (distance < bestDistance) bestDistance = distance
  }
  return bestDistance
}

function closestVertex(vertices, targetPoint) {
  let best = null
  let bestDistance = Infinity
  for (const vertex of vertices) {
    const distance = haversineKm(vertex, targetPoint)
    if (distance < bestDistance) {
      bestDistance = distance
      best = vertex
    }
  }
  return best ? [best[0], best[1]] : null
}

function corridorTargetForSites(vertices, sites, maxCorridorKm) {
  if (!Array.isArray(sites) || sites.length === 0) return null
  const corridorSites = []
  for (const site of sites) {
    const point = finiteLonLat(site?.point)
    if (!point) continue
    const minDist = minDistanceToVerticesKm(vertices, point)
    if (minDist <= maxCorridorKm) {
      const baseWeight = typeof site.weight === 'number' && site.weight > 0 ? site.weight : 1
      // Weight places sitting right on the river banks more heavily than those near the outer
      // edge of the corridor.
      corridorSites.push({ point, weight: baseWeight / (1 + minDist / 25) })
    }
  }
  if (corridorSites.length === 0) return null
  const lon = weightedMedian(corridorSites, (entry) => entry.point[0], (entry) => entry.weight)
  const lat = weightedMedian(corridorSites, (entry) => entry.point[1], (entry) => entry.weight)
  return lon !== null && lat !== null ? [lon, lat] : null
}

/**
 * Snaps a river place claim to the closest vertex on its Natural Earth river geometry using a
 * 3-tier priority cascade:
 *   1. Exact cities in the work within 160 km of the river (weighted by proximity & mentions),
 *   2. Attested non-river regions in the work within 240 km of the river (e.g. Sogdiana -> Tanais),
 *   3. The claim's own raw point when within 350 km of the river, else the work centroid only
 *      when within 450 km of the river (preventing distant whole-book centroids from dragging a
 *      river 1,000+ km away from its described theater).
 *
 * @param {object} claim
 * @param {Map<string, number[][][]> | object | null | undefined} riverGeometries
 * @param {{
 *   centroid?: [number, number] | null,
 *   exactSites?: Array<{ point: [number, number], weight?: number }>,
 *   regionSites?: Array<{ point: [number, number], weight?: number }>,
 * }} [context]
 * @returns {[number, number] | null}
 */
export function snapRiverPoint(claim, riverGeometries, context = {}) {
  if (!isRiverPlaceClaim(claim)) return null
  const riverIndex = buildRiverGeometryIndex(riverGeometries)
  const vertices = riverVerticesForClaim(claim, riverIndex)
  if (vertices.length === 0) return null

  // Tier 1: exact cities/sites within 160 km of the river.
  let target = corridorTargetForSites(vertices, context.exactSites, RIVER_CORRIDOR_KM)

  // Tier 2: attested non-river regions within 240 km of the river.
  if (!target) {
    target = corridorTargetForSites(vertices, context.regionSites, REGION_RIVER_CORRIDOR_KM)
  }

  // Tier 3: prefer the claim's own raw coordinate if it lies within 350 km of the river;
  // only fall back to the work centroid when the centroid lies within 450 km of the river.
  if (!target) {
    const rawPoint = finiteLonLat(claim?.point)
    if (rawPoint && minDistanceToVerticesKm(vertices, rawPoint) <= RAW_POINT_RIVER_GUARD_KM) {
      target = rawPoint
    } else {
      const centroid = finiteLonLat(context.centroid)
      if (centroid && minDistanceToVerticesKm(vertices, centroid) <= CENTROID_RIVER_GUARD_KM) {
        target = centroid
      }
    }
  }

  if (!target) return null
  return closestVertex(vertices, target)
}

/**
 * Builds the corpus's place lookup from its parsed edition:
 *   { index: Map(canonical address -> Place[]), places: Place[], byKey: Map(claim key -> Place) }
 * Place records follow the shape atlas-service's other sources produce.
 *
 * @param {object} parsed parseStandardEbooksWork output
 * @param {object} adapter the corpus's adapter (address + display helpers)
 * @param {string} workId the Work these places belong to
 * @param {string} editionId the installed edition id
 * @param {object[]} placeClaims the reviewed places, for a Work other than the novel
 * @param {{ riverGeometries?: Map<string, number[][][]> | object | null }} [options]
 */
export function buildThreeMusketeersPlaceIndex(
  parsed,
  adapter,
  workId,
  editionId,
  placeClaims = THREE_MUSKETEERS_PLACES,
  options = {},
) {
  const claims = placeClaims.map((claim) => ({ ...claim, kind: 'place' }))
  const occurrences = findNameClaims(parsed.books, claims)
  const riverIndex = options?.riverGeometries ? buildRiverGeometryIndex(options.riverGeometries) : null

  // Precompute the work's exact city/site locations (and their median centroid) plus attested
  // non-river regions so major rivers snap to the stretch the work describes.
  const exactSites = []
  const regionSites = []
  for (const claim of claims) {
    const found = occurrences.get(claim.key) ?? []
    if (found.length === 0) continue
    const point = finiteLonLat(claim.point)
    if (!point) continue
    if (isExactSiteClaim(claim)) {
      exactSites.push({ point, weight: found.length })
    } else if (claim.spatialRole === 'region' && !isRiverPlaceClaim(claim)) {
      regionSites.push({ point, weight: found.length })
    }
  }
  const workCentroid = exactSites.length > 0
    ? [
        weightedMedian(exactSites, (entry) => entry.point[0], (entry) => entry.weight),
        weightedMedian(exactSites, (entry) => entry.point[1], (entry) => entry.weight),
      ]
    : null

  const places = []
  const byKey = new Map()
  for (const claim of claims) {
    const found = occurrences.get(claim.key) ?? []
    // A place the installed map does not hold (or a whole continent) has no single-dot marker:
    // it is marked in the text and listed, nowhere else.
    const rawPoint = finiteLonLat(claim.point)
    const claimQid = extractQid(claim)
    if (found.length === 0 || !rawPoint || (claimQid && CONTINENT_QIDS.has(claimQid))) continue

    const isRiver = isRiverPlaceClaim(claim)
    const snappedPoint = isRiver && riverIndex && riverIndex.size > 0
      ? snapRiverPoint(claim, riverIndex, { centroid: workCentroid, exactSites, regionSites })
      : null
    const coordinates = snappedPoint ?? rawPoint
    const approximate = isApproximatePlaceClaim(claim) || snappedPoint !== null
    const spatialRole = typeof claim.spatialRole === 'string' && VALID_SPATIAL_ROLES.has(claim.spatialRole)
      ? claim.spatialRole
      : (isRiver ? 'river' : undefined)
    const qid = extractQid(claim)

    // A reviewed place is located by its Wikidata item; a place from a name pack says whose map found it.
    const source = claim.source ?? { ...WIKIDATA_SOURCE, url: `https://www.wikidata.org/wiki/${claim.qid}` }
    const isNonEarth = typeof claim.worldId === 'string' && claim.worldId.length > 0 && claim.worldId !== 'earth'
    const place = {
      id: `${workId}:place:${claim.key}`,
      kind: 'place',
      label: claim.label,
      ...(typeof claim.worldId === 'string' && claim.worldId ? { worldId: claim.worldId } : {}),
      ...(typeof claim.surfaceId === 'string' && claim.surfaceId ? { surfaceId: claim.surfaceId } : {}),
      ...(typeof claim.levelId === 'string' && claim.levelId ? { levelId: claim.levelId } : {}),
      corpusRefs: found.map((occurrence) => toReference(adapter, workId, editionId, occurrence)),
      geometry: {
        kind: approximate ? 'approximate' : 'point',
        coordinates,
        crs: isNonEarth ? 'planar-bounds' : 'wgs84',
        confidence: claim.confidence,
        source,
        evidence: [],
      },
      provenance: [source],
      alternatives: [],
    }
    if (spatialRole) place.spatialRole = spatialRole
    if (qid) place.qid = qid
    if (claim.note) place.summary = claim.note
    places.push(place)
    byKey.set(claim.key, place)
  }

  const index = new Map()
  for (const place of places) {
    for (const reference of place.corpusRefs) {
      if (!index.has(reference.start)) index.set(reference.start, [])
      index.get(reference.start).push(place)
    }
  }
  return { index, places, byKey }
}

function toReference(adapter, workId, editionId, occurrence) {
  const address = adapter.unitAddress(workId, occurrence.book, occurrence.unit)
  return {
    corpusId: adapter.corpusId,
    workId,
    editionId,
    start: address,
    end: address,
    displayAddress: adapter.unitDisplayAddress(occurrence.book, occurrence.unit),
  }
}
