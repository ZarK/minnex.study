// Pure "Simplified Forward" journey graph engine (v2 linear-chain).
//
// Turns any EnrichedJourneyView into ONE single continuous forward path of primary stages
// (1 -> 2 -> ... -> M, continuous and gap-free at arrival zoom and closer), chronological
// sub-ordinate stop annotations ("2a", "2b", ..., "2z", "2aa"), and strictly one-way
// forward edges with ZERO dead ends, ZERO multi-outgoing hubs, and ZERO reciprocal arrows.
//
// All rules are purely geometric and structural — zero hardcoded place names, books,
// or entities:
//   1. Arrival-zoom-safe stage spacing: estimate WorldMap's arrival zoom `arrZoom` for
//      ~676x600 docked-drawer overview framing (matching 1440x900 with left rail + expanded
//      right drawer + framePadding + JOURNEY_DISC_REACH, over the same stop/cluster bounds as
//      journeyArrivalFrame) and enforce `minDiscPx = 46` px (`46 * 1.1` when either side is
//      approximate) when span S >= 40 km (0 when S < 40 km so city street walks stay distinct).
//      Because journey-map.ts uses GROUP_SPACING_PX = 40 px (42 px selected), every primary
//      node 1..M stays physically separate at z >= arrZoom with zero +n/-n badge collapses.
//   2. Country/Region vs Town/Site Containment (4 general rules using `spatialRole` and
//      offline territory `containerKeys`, zero hardcoded country lists):
//        - Rule 1 (Same-Country/Region Stay): ignore redundant container when already inside
//          a finer stop contained in it (`subReason: 'container'`).
//        - Rule 2 (Snap Forward on Arrival): look ahead past only leading duplicate container
//          mentions in the same book segment for an immediately following finer stop inside
//          the container (breaking immediately on any foreign intervening stop) and attach
//          directly to it instead of spiking to the country centroid.
//        - Rule 3 (Return to Visited Country): fold bare country/region returns into the most
//          recently active finer primary stop inside that container (`subReason: 'container-return'`,
//          "Returned to <Country> (last stop: <Town>, stop N)").
//        - Rule 4 (Honest Country/Region Preservation): when no specific place inside that
//          country/region was visited before and none immediately follows, keep it as its own
//          honest approximate primary stop on the map.
//        - Rule 4b (Shadowed Bare-Country Pruning): after anchor upgrades, if a bare-country
//          primary node (granularity 2, no finer place of its own) is immediately followed by
//          or follows another primary node in the same book segment carrying a finer place
//          strictly contained inside that country (e.g. India -> Indus carrying Hydaspes),
//          fold the phantom country centroid onto that node without jumping across unrelated
//          intervening primary stages.
//   3. Transit-region suppression: single-passage approximate `passes-through` / `located-at`
//      stops strictly between already-visited hubs inside the same book segment fold into
//      the previous active hub (while preserving arrived-at / travels-to / multi-verse
//      destinations and A -> B[approx, located-at] -> A excursions).
//   4. Smart stage anchor naming: after grouping, promote each stage's best exact anchor
//      (visited during initial stay OR >= 2x as many stops as the initial place and >= 2
//      stops total, busiest first, tie-break earliest arrival) ONLY when its coordinates
//      stay >= 42 px clear of every other primary node at `arrZoom`.
//   5. Strict single continuous forward path: emit exactly one forward edge k -> k+1 for
//      each consecutive pair within a book segment (breaking only at book boundaries when
//      `breakLinesAtBookBoundary` is enabled).
//
// Pure on purpose: tests/journey-simplify.test.mjs imports this module directly under Node's
// type stripping, so only erasable TypeScript syntax may appear here.

import { appendAll, maxNumber, minNumber } from '../../../domain/array-safe.ts'
import type { JourneyPlace, JourneySpatialRole } from '../../../domain/journey'
import type { EnrichedJourneyStop, EnrichedJourneyView } from './journey-map'
import { greatCircleDistanceKm, SAME_SPOT_KM } from './journey-arcs'

export type { JourneySpatialRole }
export type JourneyGraphMode = 'simplified' | 'full'
export type JourneySubStopReason = 'revisit' | 'nearby' | 'region' | 'container' | 'container-return'
export type SimplifiedEdgeKind = 'forward' | 'return'

export interface SimplifiedJourneyReturnSummary {
  fromPrimary: number
  toPrimary: number
  fromName: string
  toName: string
  bookId?: string
}

export interface SimplifiedJourneyNode {
  primaryNumber: number // 1..M continuous with zero gaps
  anchorPlace: JourneyPlace // best collision-safe exact/initial anchor
  anchorStopNumber: number // original view.stops[].number of first arrival
  placeIds: readonly string[]
  memberStopNumbers: readonly number[] // all original stop numbers folded into this node
  bookId?: string
}

export interface SimplifiedJourneyEdge {
  fromPrimary: number // 1..M
  toPrimary: number // 1..M
  kind: 'forward' | 'pass-through' | 'return'
  edgeKind: SimplifiedEdgeKind
  trips: readonly (readonly [number, number])[] // original [fromStop, toStop] pairs
}

export interface JourneyStopAnnotation {
  stopNumber: number // original 1-based stop.number in view.stops
  displayLabel: string // "1", "2", ... for primary; "2a", "2b", ..., "2z", "2aa" for folded sub-stops/revisits
  isPrimary: boolean
  primaryNumber: number // 1..M
  subIndex: number // 0 for primary, 1 for 'a', 2 for 'b', ...
  subReason: JourneySubStopReason | null
  anchorName: string // primary node's anchorPlace.name (for list context like "Near Jerusalem" / "Return to Jerusalem")
  matchedContainerName?: string | null // exact matched container place name when folded via containment (Rules 1-3)
}

export interface SimplifiedJourneyGraph {
  nodes: readonly SimplifiedJourneyNode[]
  edges: readonly SimplifiedJourneyEdge[]
  returnArcs: readonly SimplifiedJourneyReturnSummary[]
  returnSummary: SimplifiedJourneyReturnSummary | null
  annotations: readonly JourneyStopAnnotation[]
  annotationByStop: ReadonlyMap<number, JourneyStopAnnotation>
  primaryCount: number
  foldedStopCount: number
  droppedEdgeCount: number
  hasSimplification: boolean // true when foldedStopCount > 0 || droppedEdgeCount > 0
  arrivalZoom: number
}

const CITY_SPAN_THRESHOLD_KM = 40
// Calibrated to the live 1440x900 docked-drawer open map canvas after subtracting the left
// navigation rail (~232-240 px), expanded right drawer (~320-340 px), framePadding gutters
// (32 px each side + top/bottom controls), and JOURNEY_DISC_REACH (56 px L/R, 24+18 px T/B)
// -> ~684-704 px wide x ~602-626 px tall. Stepping down in conservative quarter-zoom steps
// with a 0.15 margin keeps estimateArrivalZoom strictly below live 1440x900 docked-drawer
// fitZoom (0 +N/-N badge collapses on screen) while recovering crisp continental separation.
const OVERVIEW_WIDTH_PX = 676
const OVERVIEW_HEIGHT_PX = 600
const WORLD_PIXELS_AT_ZOOM_ZERO = 512
const MAX_ARRIVAL_ZOOM = 10
const ARRIVAL_ZOOM_MARGIN = 0.15
const MIN_DISC_PX = 46
const APPROX_DISC_FACTOR = 1.1
const ANCHOR_UPGRADE_CLEARANCE_PX = 42
const STAGE1_ANCHOR_MAX_SHIFT_KM = 80
const EXACT_ANCHOR_MAX_SHIFT_KM = 15
const RETURN_MIN_STAGE_GAP = 3
const RETURN_MIN_CLOSING_WEIGHT = 2
const RETURN_MIN_SKIPPED_EPILOGUE_WEIGHT = 3
const RETURN_MIN_BRIDGED_SHARE = 0.75

const CONTAINER_PREFIXES: readonly string[] = [
  'grand duchy of ',
  'principality of ',
  'commonwealth of ',
  'kingdom of ',
  'republic of ',
  'empire of ',
  'dominion of ',
  'province of ',
  'earldom of ',
  'district of ',
  'region of ',
  'county of ',
  'duchy of ',
  'crown of ',
  'state of ',
  'realm of ',
  'land of ',
  'the ',
]

const CONTAINER_SUFFIXES: readonly string[] = [
  ' principality',
  ' commonwealth',
  ' republic',
  ' province',
  ' kingdom',
  ' empire',
  ' region',
  ' duchy',
  ' realm',
]

// Adjectives/modifiers that should never stand alone after stripping a political suffix
// (e.g. "United Kingdom" must stay "united kingdom", never collapse to "united").
const NON_STANDALONE_CONTAINER_ROOTS = new Set([
  'united',
  'holy',
  'new',
  'old',
  'great',
  'greater',
  'lower',
  'upper',
  'north',
  'south',
  'east',
  'west',
  'central',
])

type SpatialPlaceLike = Pick<JourneyPlace, 'id' | 'label' | 'precision'> & {
  name?: string
  spatialRole?: JourneySpatialRole
  containerKeys?: readonly string[]
}

// Normalizes a territory/country name or prefixed container key ("Kingdom of Norway" -> "norway",
// "Land of Egypt" -> "egypt", "Béarn" -> "bearn", "territory:12" -> "territory:12",
// "wikidata:Q20" -> "wikidata:q20").
export function normalizeContainerKey(raw: string): string {
  let trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.includes(':')) return trimmed.toLowerCase()
  const wrapped = /^\((.+)\)$/u.exec(trimmed)
  if (wrapped) trimmed = wrapped[1].trim()
  trimmed = trimmed
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/\s+\d+$/u, '')
    .trim()
  if (!trimmed) return ''
  let value = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!value) return ''
  let changed = true
  while (changed) {
    changed = false
    for (const prefix of CONTAINER_PREFIXES) {
      if (value.startsWith(prefix)) {
        const rest = value.slice(prefix.length).trim()
        if (rest.length >= 2) {
          value = rest
          changed = true
          break
        }
      }
    }
    if (changed) continue
    for (const suffix of CONTAINER_SUFFIXES) {
      if (value.endsWith(suffix)) {
        const rest = value.slice(0, -suffix.length).trim()
        if (rest.length >= 2 && !NON_STANDALONE_CONTAINER_ROOTS.has(rest)) {
          value = rest
          changed = true
          break
        }
      }
    }
  }
  return value
}

function containerKeysOf(place: SpatialPlaceLike | null | undefined): Set<string> {
  const keys = new Set<string>()
  if (!place?.containerKeys) return keys
  for (const raw of place.containerKeys) {
    const normalized = normalizeContainerKey(raw)
    if (normalized) keys.add(normalized)
  }
  return keys
}

// Granularity rank used by the 4 containment rules:
//   2 = country (or an island whose own normalized name is a sovereign territory polygon in containerKeys,
//       e.g. Iceland/Greenland/Ireland in prose packs tagged `island`)
//   1 = region (or fallback approximate when spatialRole is omitted)
//   0 = site / island / river / sea (distinct physical landmarks & settlements)
export function spatialGranularity(place: SpatialPlaceLike | null | undefined): 0 | 1 | 2 {
  if (!place) return 0
  switch (place.spatialRole) {
    case 'country':
      return 2
    case 'region':
      return 1
    case 'island': {
      const ownName = normalizeContainerKey(place.name || place.label)
      if (ownName && containerKeysOf(place).has(ownName)) return 2
      return 0
    }
    case 'site':
    case 'river':
    case 'sea':
      return 0
    default:
      return place.precision === 'approximate' ? 1 : 0
  }
}

// Keys identifying `place` itself as a container. For a country (granularity 2), includes its
// normalized name plus any non-conflicting `place.containerKeys` (such as `territory:...` /
// `wikidata:...` IDs). For a region (granularity 1), uses ONLY its own normalized name so its
// parent country keys (e.g. "france" on Picardy, "norway" on Hordaland) never falsely claim
// unrelated towns across that country.
export function selfKeysOf(place: SpatialPlaceLike | null | undefined): ReadonlySet<string> {
  const keys = new Set<string>()
  if (!place) return keys
  const nameKey = normalizeContainerKey(place.name || place.label)
  if (nameKey) keys.add(nameKey)
  if (spatialGranularity(place) === 2 && place.containerKeys && place.containerKeys.length > 0) {
    const normalizedKeys: string[] = []
    let hasForeignPlainName = false
    for (const raw of place.containerKeys) {
      const normalized = normalizeContainerKey(raw)
      if (!normalized) continue
      normalizedKeys.push(normalized)
      if (!normalized.includes(':') && normalized !== nameKey) {
        hasForeignPlainName = true
      }
    }
    if (!hasForeignPlainName) {
      for (const key of normalizedKeys) keys.add(key)
    }
  }
  return keys
}

// True when `finerPlace` is strictly finer than `broaderPlace` and lies inside it via
// offline territory/country `containerKeys` intersecting `selfKeysOf(broaderPlace)`.
export function isContainedIn(
  finerPlace: SpatialPlaceLike | null | undefined,
  broaderPlace: SpatialPlaceLike | null | undefined,
): boolean {
  if (!finerPlace || !broaderPlace) return false
  if (finerPlace.id === broaderPlace.id) return false
  if (spatialGranularity(broaderPlace) <= spatialGranularity(finerPlace)) return false
  const finerKeys = containerKeysOf(finerPlace)
  if (finerKeys.size === 0) return false
  const broaderSelf = selfKeysOf(broaderPlace)
  if (broaderSelf.size === 0) return false
  for (const key of broaderSelf) {
    if (finerKeys.has(key)) return true
  }
  return false
}

function finitePoint(position: readonly [number, number]): boolean {
  return Number.isFinite(position[0]) && Number.isFinite(position[1])
}

function mercatorX(longitude: number): number {
  return (longitude + 180) / 360
}

function mercatorY(latitude: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, latitude))
  const sine = Math.sin((clamped * Math.PI) / 180)
  return 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)
}

// Screen pixel distance between two [lon, lat] points in Web Mercator (512 * 2^zoom px world).
export function screenDistPx(
  a: readonly [number, number],
  b: readonly [number, number],
  zoom: number,
): number {
  const scale = WORLD_PIXELS_AT_ZOOM_ZERO * 2 ** zoom
  const across = Math.abs(mercatorX(a[0]) - mercatorX(b[0]))
  return Math.hypot(Math.min(across, 1 - across), mercatorY(a[1]) - mercatorY(b[1])) * scale
}

// Estimates WorldMap's docked-drawer overview framing zoom (~676x600 open map canvas,
// capped at 10) for a set of [lon, lat] points, taking the short way round across the antimeridian.
export function estimateArrivalZoom(points: readonly (readonly [number, number])[]): number {
  const valid = points.filter(finitePoint)
  if (valid.length <= 1) return MAX_ARRIVAL_ZOOM
  const longitudes = [...new Set(valid.map((position) => position[0]))].sort((left, right) => left - right)
  let widestGap = longitudes[0] + 360 - longitudes[longitudes.length - 1]
  for (let index = 0; index < longitudes.length - 1; index += 1) {
    const gap = longitudes[index + 1] - longitudes[index]
    if (gap > widestGap) widestGap = gap
  }
  const dx = Math.max(0, (360 - widestGap) / 360)
  const ys = valid.map((position) => mercatorY(position[1]))
  const dy = maxNumber(ys) - minNumber(ys)
  if (dx <= 0 && dy <= 0) return MAX_ARRIVAL_ZOOM
  const zx = dx > 0 ? Math.log2((OVERVIEW_WIDTH_PX / WORLD_PIXELS_AT_ZOOM_ZERO) / dx) : Infinity
  const zy = dy > 0 ? Math.log2((OVERVIEW_HEIGHT_PX / WORLD_PIXELS_AT_ZOOM_ZERO) / dy) : Infinity
  const raw = Math.min(zx, zy)
  return Math.max(0, Math.min(MAX_ARRIVAL_ZOOM, Math.floor((raw - ARRIVAL_ZOOM_MARGIN) * 4) / 4))
}

function crossesBookBoundary(
  view: EnrichedJourneyView,
  from: EnrichedJourneyStop | undefined,
  to: EnrichedJourneyStop | undefined,
): boolean {
  if (!view.breakLinesAtBookBoundary || !from || !to) return false
  return Boolean(from.bookId && to.bookId && from.bookId !== to.bookId)
}

// Cosine of the interior angle at B between vectors BA and BC in a cos(lat)-scaled local
// tangent plane: +1 = 180° hairpin reversal back toward A, -1 = straight forward A -> B -> C.
export function cosBendAtB(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
): number {
  const cosLat = Math.cos((b[1] * Math.PI) / 180)
  const deltaLon = (fromLon: number, toLon: number): number => {
    let diff = toLon - fromLon
    if (diff > 180) diff -= 360
    else if (diff < -180) diff += 360
    return diff
  }
  const dx1 = deltaLon(b[0], a[0]) * cosLat
  const dy1 = a[1] - b[1]
  const dx2 = deltaLon(b[0], c[0]) * cosLat
  const dy2 = c[1] - b[1]
  const len1 = Math.hypot(dx1, dy1)
  const len2 = Math.hypot(dx2, dy2)
  if (len1 === 0 || len2 === 0) return 0
  const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2)
  return Math.max(-1, Math.min(1, dot))
}

// Formats a sub-stop label using bijective base-26 lowercase suffixes:
// (2, 0) -> "2", (2, 1) -> "2a", (2, 26) -> "2z", (2, 27) -> "2aa".
export function formatSimplifiedSubLabel(primaryNumber: number, subIndex: number): string {
  if (subIndex <= 0) return String(primaryNumber)
  let remaining = Math.trunc(subIndex)
  let suffix = ''
  while (remaining > 0) {
    remaining -= 1
    suffix = String.fromCharCode(97 + (remaining % 26)) + suffix
    remaining = Math.floor(remaining / 26)
  }
  return `${primaryNumber}${suffix}`
}

// Calm list context note for a folded sub-stop ("2a", "2b", ...). Never prints a
// tautological "Near <itself>" or "Region around <itself>" when an earlier approximate
// stop was upgraded to this exact city's anchor (e.g. Galilee -> Capernaum, Judea -> Jerusalem).
export function formatSimplifiedSubStopNote(
  annotation: JourneyStopAnnotation,
  stopPlaceName?: string | null,
): string | null {
  if (annotation.isPrimary) return null
  const trimmedStop = stopPlaceName?.trim() || ''
  const samePlace = Boolean(
    trimmedStop
    && trimmedStop.toLowerCase() === annotation.anchorName.trim().toLowerCase(),
  )
  if (annotation.subReason === 'container') {
    const containerName = annotation.matchedContainerName?.trim() || trimmedStop || annotation.anchorName
    return `In ${containerName} (stop ${annotation.primaryNumber})`
  }
  if (annotation.subReason === 'container-return') {
    const containerName = annotation.matchedContainerName?.trim() || trimmedStop
    const sameContainer = Boolean(
      containerName
      && containerName.toLowerCase() === annotation.anchorName.trim().toLowerCase(),
    )
    if (containerName && !sameContainer) {
      return `Returned to ${containerName} (last stop: ${annotation.anchorName}, stop ${annotation.primaryNumber})`
    }
    return `Return to ${annotation.anchorName} (stop ${annotation.primaryNumber})`
  }
  if (annotation.subReason === 'revisit') {
    return `Return to ${annotation.anchorName} (stop ${annotation.primaryNumber})`
  }
  if (annotation.subReason === 'nearby') {
    return samePlace
      ? `At ${annotation.anchorName} (stop ${annotation.primaryNumber})`
      : `Near ${annotation.anchorName} (stop ${annotation.primaryNumber})`
  }
  if (annotation.subReason === 'region') {
    return samePlace
      ? `At ${annotation.anchorName} (stop ${annotation.primaryNumber})`
      : `Region around ${annotation.anchorName} (stop ${annotation.primaryNumber})`
  }
  return null
}

// Default graph mode: entity journeys open in 'simplified' forward-spine mode; Notes, Folders,
// Passages, and Search stay in 'full' mode so reader-curated lists keep every stop verbatim.
export function resolveDefaultJourneyGraphMode(journey: EnrichedJourneyView | null): JourneyGraphMode {
  return journey?.source.kind === 'entity' ? 'simplified' : 'full'
}

// True when simplifying `view` actually folds at least one stop or drops at least one edge.
export function journeyCanSimplify(view: EnrichedJourneyView | null): boolean {
  if (!view || view.stops.length === 0) return false
  return simplifyJourneyGraph(view).hasSimplification
}

// Stops that are broad containers shadowed by at least one finer place inside the same book
// segment will fold into those finer places rather than render at the container's centroid;
// excluding them from arrival-zoom framing keeps city-scale walks crisp and avoids stretching
// overview framing toward unrendered country centroids.
function shadowedContainerStopIndices(view: EnrichedJourneyView): Set<number> {
  const stops = view.stops
  const shadowed = new Set<number>()
  let segStart = 0
  while (segStart < stops.length) {
    let segEnd = segStart + 1
    while (segEnd < stops.length && !crossesBookBoundary(view, stops[segEnd - 1], stops[segEnd])) {
      segEnd += 1
    }
    const segmentPlaces: JourneyPlace[] = []
    for (let idx = segStart; idx < segEnd; idx += 1) {
      const stop = stops[idx]
      if (stop.place) segmentPlaces.push(stop.place)
      else appendAll(segmentPlaces, stop.cluster)
    }
    for (let idx = segStart; idx < segEnd; idx += 1) {
      const place = stops[idx].place
      if (!place || spatialGranularity(place) < 1) continue
      if (segmentPlaces.some((candidate) => isContainedIn(candidate, place))) {
        shadowed.add(idx)
      }
    }
    segStart = segEnd
  }
  return shadowed
}

// Rule 1: characteristic geographic span S (km), estimated arrival zoom, and min disc spacing.
function stageSpacing(view: EnrichedJourneyView): { spanKm: number; arrZoom: number; minDiscPx: number } {
  const stops = view.stops
  const shadowed = shadowedContainerStopIndices(view)
  const framingStops = shadowed.size > 0 && shadowed.size < stops.length
    ? stops.filter((_, idx) => !shadowed.has(idx))
    : stops
  const uniquePoints: (readonly [number, number])[] = []
  const seenCoords = new Set<string>()
  const addPoint = (point: readonly [number, number]) => {
    if (!finitePoint(point)) return
    const coordKey = `${point[0]},${point[1]}`
    if (seenCoords.has(coordKey)) return
    seenCoords.add(coordKey)
    uniquePoints.push(point)
  }
  for (const stop of framingStops) {
    if (stop.place) {
      addPoint(stop.place.point)
    } else {
      for (const member of stop.cluster) addPoint(member.point)
    }
  }
  let spanKm = 0
  for (let i = 0; i < uniquePoints.length; i += 1) {
    for (let j = i + 1; j < uniquePoints.length; j += 1) {
      const distance = greatCircleDistanceKm(uniquePoints[i], uniquePoints[j])
      if (distance > spanKm) spanKm = distance
    }
  }
  // For regional and continental journeys (spanKm >= 40 km), estimate arrival zoom over every
  // finite stop.place and stop.cluster point in `view.stops` — matching `journeyArrivalFrame(view)`
  // in journey-map.ts — so multi-place clusters or container stops widening the live fitBounds
  // never drop the live camera below `arrZoom` and collapse primary discs into +N/-N badges.
  const arrivalPoints: (readonly [number, number])[] = []
  if (spanKm >= CITY_SPAN_THRESHOLD_KM) {
    for (const stop of stops) {
      if (stop.place) {
        if (finitePoint(stop.place.point)) arrivalPoints.push(stop.place.point)
      } else {
        for (const member of stop.cluster) {
          if (finitePoint(member.point)) arrivalPoints.push(member.point)
        }
      }
    }
  }
  const framingPoints = arrivalPoints.length > 0 ? arrivalPoints : uniquePoints
  const arrZoom = estimateArrivalZoom(framingPoints)
  const minDiscPx = spanKm < CITY_SPAN_THRESHOLD_KM ? 0 : MIN_DISC_PX
  return { spanKm, arrZoom, minDiscPx }
}

interface StageMemberRecord {
  stopNumber: number
  place: JourneyPlace
  inInitialStay: boolean
  transitSuppressed: boolean
  containerFolded: boolean
}

interface MutablePrimaryNode {
  primaryNumber: number
  anchorPlace: JourneyPlace
  initialPlace: JourneyPlace
  anchorStopNumber: number
  createdStopIndex: number
  placeIds: string[]
  memberStopNumbers: number[]
  members: StageMemberRecord[]
  leftInitialStay: boolean
  bookId?: string
}

interface ExistingNodeMatch {
  index: number
  subReason: 'revisit' | 'nearby' | 'region'
}

interface DeferredContainerStop {
  stopIndex: number
  stopNumber: number
  place: JourneyPlace
}

function findExistingNode(
  place: JourneyPlace | null,
  nodes: readonly MutablePrimaryNode[],
  arrZoom: number,
  minDiscPx: number,
): ExistingNodeMatch | null {
  if (!place) return null
  for (let index = 0; index < nodes.length; index += 1) {
    if (nodes[index].placeIds.includes(place.id)) {
      return { index, subReason: 'revisit' }
    }
  }
  if (minDiscPx > 0 && finitePoint(place.point)) {
    let bestIndex = -1
    let bestDistance = Infinity
    for (let index = 0; index < nodes.length; index += 1) {
      const candidate = nodes[index]
      if (!finitePoint(candidate.anchorPlace.point)) continue
      // Expand the proximity merge radius by 1.1x when the incoming stop is approximate
      // (absorbing a loose regional mention into a nearby hub), while keeping exact cities
      // distinct whenever they already sit >= minDiscPx (46 px, guaranteed collision-free)
      // from an approximate stage (e.g. Ephesus in Anatolia vs Peloponnesus in Greece).
      const limit = place.precision === 'approximate'
        ? minDiscPx * APPROX_DISC_FACTOR
        : minDiscPx
      const distance = screenDistPx(place.point, candidate.anchorPlace.point, arrZoom)
      if (distance <= limit && distance < bestDistance) {
        bestDistance = distance
        bestIndex = index
      }
    }
    if (bestIndex >= 0) {
      return {
        index: bestIndex,
        subReason: place.precision === 'approximate' ? 'region' : 'nearby',
      }
    }
  }
  return null
}

// For a multi-place cluster stop in Simplified mode (e.g. Matthew 15:21 naming Tyre, Sidon,
// and Galilee), pick one crisp representative place (preferring unattached exact sites and
// finer granularity over broad containers) so the stop links cleanly into the forward arrow
// spine instead of floating disconnected or duplicating its stop number onto an already
// visited hub. Full mode keeps raw multi-place clusters untouched.
function pickSimplifiedClusterPlace(
  cluster: readonly JourneyPlace[],
  nodes: readonly MutablePrimaryNode[],
  arrZoom: number,
  minDiscPx: number,
): JourneyPlace | null {
  if (cluster.length === 0) return null
  const finite = cluster.filter((member) => finitePoint(member.point))
  const pool = finite.length > 0 ? finite : cluster
  const pickFinest = (candidates: readonly JourneyPlace[]): JourneyPlace | null => {
    let best: JourneyPlace | null = null
    let bestGran = Infinity
    for (const candidate of candidates) {
      const gran = spatialGranularity(candidate)
      if (gran < bestGran) {
        best = candidate
        bestGran = gran
      }
    }
    return best
  }
  const unattachedExact = pool.find(
    (member) => member.precision === 'exact' && findExistingNode(member, nodes, arrZoom, minDiscPx) === null,
  )
  if (unattachedExact) return unattachedExact
  const firstExact = pool.find((member) => member.precision === 'exact')
  if (firstExact) return firstExact
  const unattachedAll = pool.filter(
    (member) => findExistingNode(member, nodes, arrZoom, minDiscPx) === null,
  )
  const unattachedFinest = pickFinest(unattachedAll)
  if (unattachedFinest) return unattachedFinest
  const nonRevisit = pool.filter(
    (member) => findExistingNode(member, nodes, arrZoom, minDiscPx)?.subReason !== 'revisit',
  )
  const nonRevisitFinest = pickFinest(nonRevisit)
  if (nonRevisitFinest) return nonRevisitFinest
  return pickFinest(pool) ?? pool[0] ?? null
}

function sameContainerEntity(a: JourneyPlace, b: JourneyPlace): boolean {
  if (a.id === b.id) return true
  if (spatialGranularity(a) !== spatialGranularity(b)) return false
  const aName = normalizeContainerKey(a.name || a.label)
  const bName = normalizeContainerKey(b.name || b.label)
  return Boolean(aName && aName === bName)
}

function nodeHasContainedPlace(node: MutablePrimaryNode, container: JourneyPlace): boolean {
  if (isContainedIn(node.anchorPlace, container)) return true
  for (const member of node.members) {
    if (member.containerFolded || member.transitSuppressed) continue
    if (isContainedIn(member.place, container)) return true
  }
  return false
}

// Containment Rule 2 lookahead: scan forward inside the same book segment, skipping only
// leading duplicate mentions of the same container, for an immediately following finer stop
// contained in `containerPlace`. Break immediately on any intervening stop outside
// `containerPlace` (or book boundary) so a snapped lead-in can ONLY belong to the very next
// stage and can never jump across a foreign stop to emit out-of-order sub-labels (e.g. 4a before 3).
function findForwardContainedStop(
  view: EnrichedJourneyView,
  stops: readonly EnrichedJourneyStop[],
  startIndex: number,
  containerPlace: JourneyPlace,
  nodes: readonly MutablePrimaryNode[],
  arrZoom: number,
  minDiscPx: number,
): number {
  for (let j = startIndex + 1; j < stops.length; j += 1) {
    if (crossesBookBoundary(view, stops[j - 1], stops[j])) break
    const nextStop = stops[j]
    const nextPlace = nextStop.place ?? pickSimplifiedClusterPlace(nextStop.cluster, nodes, arrZoom, minDiscPx)
    if (!nextPlace) continue
    if (sameContainerEntity(nextPlace, containerPlace)) continue
    if (isContainedIn(nextPlace, containerPlace)) {
      return j
    }
    break
  }
  return -1
}

// Containment Rule 3 lookup: find the most recently active primary node holding a finer
// place inside `containerPlace`.
function findLastPrimaryInContainer(
  containerPlace: JourneyPlace,
  nodes: readonly MutablePrimaryNode[],
  lastPrimaryByContainerKey: ReadonlyMap<string, { nodeIndex: number; order: number }>,
): number {
  const keys = selfKeysOf(containerPlace)
  if (keys.size === 0) return -1
  let bestNodeIndex = -1
  let bestOrder = -1
  for (const key of keys) {
    const entry = lastPrimaryByContainerKey.get(key)
    if (!entry || entry.order <= bestOrder) continue
    const candidate = nodes[entry.nodeIndex]
    if (!candidate || !nodeHasContainedPlace(candidate, containerPlace)) continue
    bestNodeIndex = entry.nodeIndex
    bestOrder = entry.order
  }
  return bestNodeIndex
}

function isAnchorPointClear(
  point: readonly [number, number],
  nodes: readonly MutablePrimaryNode[],
  nodeIdx: number,
  arrZoom: number,
  minDiscPx: number,
): boolean {
  if (minDiscPx <= 0 || !finitePoint(point)) return true
  for (let otherIdx = 0; otherIdx < nodes.length; otherIdx += 1) {
    if (otherIdx === nodeIdx) continue
    const otherPoint = nodes[otherIdx].anchorPlace.point
    if (!finitePoint(otherPoint)) continue
    if (screenDistPx(point, otherPoint, arrZoom) < ANCHOR_UPGRADE_CLEARANCE_PX) {
      return false
    }
  }
  return true
}

// True when a single-passage `located-at` / `passes-through` stop creates a sharp out-and-back
// spatial spike away from the active trajectory AND that place/region reappears later in the same
// book segment as a genuine primary presence (`arrived-at`/`travels-to`/multi-stop or contiguous
// non-spike passage). Deferring premature primary minting keeps chronological order anchored to
// the traveler's actual presence in that region rather than an isolated early passing mention.
function isDeferredEarlySpike(
  view: EnrichedJourneyView,
  stops: readonly EnrichedJourneyStop[],
  index: number,
  place: JourneyPlace,
  prevPoint: readonly [number, number],
  nodes: readonly MutablePrimaryNode[],
  arrZoom: number,
  minDiscPx: number,
): boolean {
  if (minDiscPx <= 0 || !finitePoint(place.point) || !finitePoint(prevPoint)) return false
  const stop = stops[index]
  if (!stop || (stop.itemIndices?.length ?? 1) !== 1) return false
  if (stop.relationRole !== 'located-at' && stop.relationRole !== 'passes-through') return false

  // Find the immediately following stop in the same book segment at a different place.
  let nextIdx = -1
  let nextPlace: JourneyPlace | null = null
  for (let j = index + 1; j < stops.length; j += 1) {
    if (crossesBookBoundary(view, stops[j - 1], stops[j])) break
    const candidate = stops[j].place ?? pickSimplifiedClusterPlace(stops[j].cluster, nodes, arrZoom, minDiscPx)
    if (!candidate || !finitePoint(candidate.point)) continue
    if (candidate.id === place.id) return false // consecutive stay at this place, not an isolated spike
    nextIdx = j
    nextPlace = candidate
    break
  }
  if (!nextPlace || nextIdx < 0) return false

  // Must be a sharp out-and-back spatial spike off the local trajectory.
  if (screenDistPx(prevPoint, place.point, arrZoom) <= minDiscPx) return false
  if (screenDistPx(place.point, nextPlace.point, arrZoom) <= minDiscPx) return false
  const dPrevToP = greatCircleDistanceKm(prevPoint, place.point)
  const dPToNext = greatCircleDistanceKm(place.point, nextPlace.point)
  const dPrevToNext = greatCircleDistanceKm(prevPoint, nextPlace.point)
  if (dPrevToP + dPToNext < Math.max(250, 2.2 * Math.max(dPrevToNext, 1))) return false
  if (cosBendAtB(prevPoint, place.point, nextPlace.point) < 0.5) return false

  // Confirm that this place/region has a genuine later narrative presence in the same book segment.
  const placeNameKey = normalizeContainerKey(place.name || place.label)
  let laterRegionHits = 0
  for (let k = nextIdx + 1; k < stops.length; k += 1) {
    if (crossesBookBoundary(view, stops[k - 1], stops[k])) break
    const laterStop = stops[k]
    const laterPlace = laterStop.place ?? pickSimplifiedClusterPlace(laterStop.cluster, nodes, arrZoom, minDiscPx)
    if (!laterPlace || !finitePoint(laterPlace.point)) continue
    const sameSpot = laterPlace.id === place.id
      || (placeNameKey !== '' && normalizeContainerKey(laterPlace.name || laterPlace.label) === placeNameKey)
      || isContainedIn(laterPlace, place)
      || screenDistPx(place.point, laterPlace.point, arrZoom) <= minDiscPx
    if (!sameSpot) continue
    laterRegionHits += 1
    const strongRole = laterStop.relationRole === 'arrived-at'
      || laterStop.relationRole === 'travels-to'
      || laterStop.relationRole === 'departed-from'
    const multiPassage = (laterStop.itemIndices?.length ?? 1) >= 2
    if (strongRole || multiPassage || laterRegionHits >= 2) return true
  }
  return false
}

// True when a stop is a single-passage approximate transit mention eligible for transit
// suppression when sandwiched between already-visited hubs in the same book segment.
// NEVER matches arrived-at, travels-to, departed-from, exact places, or multi-verse stays.
function isSinglePassageApproxTransit(stop: EnrichedJourneyStop | undefined): boolean {
  if (!stop || !stop.place) return false
  if (stop.place.precision !== 'approximate') return false
  if (stop.relationRole !== 'passes-through' && stop.relationRole !== 'located-at') return false
  if ((stop.itemIndices?.length ?? 1) !== 1) return false
  return true
}

interface StopAssignment {
  stopNumber: number
  node: MutablePrimaryNode
  place: JourneyPlace
  isPrimary: boolean
  transitSuppressed: boolean
  containerSubReason: 'container' | 'container-return' | null
  matchedContainerName: string | null
}

function nodeHasContainedPlaceInSegment(
  node: MutablePrimaryNode,
  container: JourneyPlace,
  segStart: number,
  segEnd: number,
  assignmentByIndex: ReadonlyMap<number, StopAssignment>,
): boolean {
  if (isContainedIn(node.anchorPlace, container)) return true
  for (let idx = segStart; idx < segEnd; idx += 1) {
    const assignment = assignmentByIndex.get(idx)
    if (!assignment || assignment.node !== node) continue
    if (assignment.containerSubReason || assignment.transitSuppressed) continue
    if (isContainedIn(assignment.place, container)) return true
  }
  return false
}

// Rule 4b — Shadowed Bare-Country Pruning: if a primary node `C` in a book segment is STILL
// a bare country after anchor upgrades (`spatialGranularity(C.anchorPlace) === 2` with no
// finer contained place on `C` itself), and either the immediately following primary node
// (`cIdx + 1`) or an earlier primary node (`pIdx < cIdx`) in the SAME book segment carries a
// finer place strictly contained inside `C.anchorPlace` (inspecting both `P.anchorPlace` and
// stops folded onto `P`, e.g. Hydaspes folded onto Indus), fold `C`'s stops onto `P` and
// remove the phantom country-centroid primary node `C`. Never jumps forward over an unrelated
// intervening primary stage (`pIdx > cIdx + 1`), preserving chronological order on journeys
// like `France -> England -> Paris` and `Borg -> France -> London -> Marseille`.
function pruneShadowedBareCountries(
  segStart: number,
  segEnd: number,
  nodes: MutablePrimaryNode[],
  assignmentByIndex: Map<number, StopAssignment>,
): void {
  let changed = true
  while (changed) {
    changed = false
    const segmentNodes = nodes.filter(
      (node) => node.createdStopIndex >= segStart && node.createdStopIndex < segEnd,
    )
    if (segmentNodes.length < 2) return

    for (let cIdx = 0; cIdx < segmentNodes.length; cIdx += 1) {
      const countryNode = segmentNodes[cIdx]
      if (spatialGranularity(countryNode.anchorPlace) !== 2) continue
      if (nodeHasContainedPlaceInSegment(countryNode, countryNode.anchorPlace, segStart, segEnd, assignmentByIndex)) {
        continue
      }

      // Prefer the immediately next primary node when it carries a contained finer place
      // (generalizing Rule 2 snap-forward when an adjacent hub absorbs the finer site, e.g.
      // `India -> Indus` where `Indus` carries `Hydaspes` inside `India`). Allow stepping
      // past immediately intervening waterway crossings (`river` / `sea`, e.g. crossing a
      // border river like the Indus into India/Hydaspes), while never jumping over a foreign
      // country, region, or city (`France -> England -> Paris`).
      let targetNode: MutablePrimaryNode | null = null
      let cCameAfterP = false
      for (let fIdx = cIdx + 1; fIdx < segmentNodes.length; fIdx += 1) {
        const forwardNode = segmentNodes[fIdx]
        if (nodeHasContainedPlaceInSegment(forwardNode, countryNode.anchorPlace, segStart, segEnd, assignmentByIndex)) {
          targetNode = forwardNode
          cCameAfterP = false
          break
        }
        const role = forwardNode.anchorPlace.spatialRole
        if (role !== 'river' && role !== 'sea') break
      }
      if (!targetNode) {
        // Otherwise check earlier primary nodes in the same segment (most recent first),
        // generalizing Rule 3 return when the contained site arrived after `C` and folded
        // onto an earlier hub `P`.
        for (let pIdx = cIdx - 1; pIdx >= 0; pIdx -= 1) {
          const priorNode = segmentNodes[pIdx]
          if (nodeHasContainedPlaceInSegment(priorNode, countryNode.anchorPlace, segStart, segEnd, assignmentByIndex)) {
            targetNode = priorNode
            cCameAfterP = true
            break
          }
        }
      }

      if (!targetNode) continue

      const matchedContainerName = countryNode.anchorPlace.name || countryNode.anchorPlace.label
      const containerSubReason: 'container' | 'container-return' = cCameAfterP ? 'container-return' : 'container'

      for (const [, assignment] of assignmentByIndex) {
        if (assignment.node !== countryNode) continue
        assignment.node = targetNode
        assignment.isPrimary = false
        if (!assignment.transitSuppressed) {
          assignment.containerSubReason = containerSubReason
          assignment.matchedContainerName = matchedContainerName
        }
        if (!targetNode.memberStopNumbers.includes(assignment.stopNumber)) {
          targetNode.memberStopNumbers.push(assignment.stopNumber)
        }
        targetNode.members.push({
          stopNumber: assignment.stopNumber,
          place: assignment.place,
          inInitialStay: false,
          transitSuppressed: assignment.transitSuppressed,
          containerFolded: !assignment.transitSuppressed,
        })
      }

      const globalIdx = nodes.indexOf(countryNode)
      if (globalIdx >= 0) nodes.splice(globalIdx, 1)
      changed = true
      break
    }
  }
}

interface ClosingReturnMatch {
  node: MutablePrimaryNode
  fromStopNumber: number
  toStopNumber: number
  closingRunWeight: number
}

// Genuine closing return detection per book segment: walks BACKWARD from the end of the
// segment's annotated stops strictly after `lastNode` (`M`) was created so long mid-book
// return campaigns (e.g. Alexander's march via Pasargadae/Ecbatana, Egill's mid-saga Norway
// campaigns) never dilute a sustained closing return (`Babylon`, `Borg`, `Sais`).
// Emits at most ONE closing return arc `M ⇢ R` when:
//   - `R !== lastNode` and `R` belongs to the same book segment
//   - `lastNode.primaryNumber - R.primaryNumber >= 3` (deep expedition away from `R`, 0 ⇄)
//   - `R` is geographically distinct from `lastNode` (>= SAME_SPOT_KM and >= minDiscPx at arrZoom)
//   - The closing stay at `R` has weight >= 2 (or >= 3 when skipping a single isolated 1-passage
//     epilogue at the very end, e.g. Alexander's lone `#280 Athens` eulogy after Babylon).
//   - Within a sustained closing stay (already weight >= 2), a single isolated 1-passage
//     non-`lastNode` side-mention immediately flanked by `R` (e.g. Alexander's Pallacopas/Arabia
//     side-trip inside Book 7 Babylon) may be bridged only if `R` retains >= 75% of the closing
//     window's weight.
function detectClosingReturn(
  stops: readonly EnrichedJourneyStop[],
  segStart: number,
  segEnd: number,
  segmentNodes: readonly MutablePrimaryNode[],
  assignmentByIndex: ReadonlyMap<number, StopAssignment>,
  arrZoom: number,
  minDiscPx: number,
): ClosingReturnMatch | null {
  if (segmentNodes.length < RETURN_MIN_STAGE_GAP + 1) return null
  const lastNode = segmentNodes[segmentNodes.length - 1]
  const lastPrimaryStartIdx = lastNode.createdStopIndex
  const segmentNodeSet = new Set(segmentNodes)

  const afterIndices: number[] = []
  for (let idx = Math.max(segStart, lastPrimaryStartIdx + 1); idx < segEnd; idx += 1) {
    if (assignmentByIndex.has(idx)) afterIndices.push(idx)
  }
  if (afterIndices.length === 0) return null

  const lastPos = afterIndices.length - 1
  const lastIdx = afterIndices[lastPos]
  const lastAssignment = assignmentByIndex.get(lastIdx)
  if (!lastAssignment) return null

  // If the traveler returned to and ended at `lastNode` itself (e.g. Mark's closing stops
  // in Jerusalem, Paul in Rome, d'Artagnan in La Rochelle), there is no closing return.
  if (lastAssignment.node === lastNode) return null

  const evaluateRunEndingAt = (endPos: number, skippedEpilogue: boolean): ClosingReturnMatch | null => {
    if (endPos < 0) return null
    const endIdx = afterIndices[endPos]
    const endAssignment = assignmentByIndex.get(endIdx)
    if (!endAssignment) return null
    const candidate = endAssignment.node
    if (candidate === lastNode) return null
    if (!segmentNodeSet.has(candidate)) return null
    if (lastNode.primaryNumber - candidate.primaryNumber < RETURN_MIN_STAGE_GAP) return null
    if (!finitePoint(lastNode.anchorPlace.point) || !finitePoint(candidate.anchorPlace.point)) return null
    if (greatCircleDistanceKm(lastNode.anchorPlace.point, candidate.anchorPlace.point) < SAME_SPOT_KM) return null
    if (screenDistPx(lastNode.anchorPlace.point, candidate.anchorPlace.point, arrZoom) < minDiscPx) return null

    let closingRunWeight = 0
    let spanWeight = 0
    let runFirstIdx = endIdx
    let runFirstStopNumber = endAssignment.stopNumber

    for (let pos = endPos; pos >= 0; pos -= 1) {
      const idx = afterIndices[pos]
      const assignment = assignmentByIndex.get(idx)
      if (!assignment) break
      const weight = Math.max(1, stops[idx]?.itemIndices?.length ?? 1)
      if (assignment.node === candidate) {
        closingRunWeight += weight
        spanWeight += weight
        runFirstIdx = idx
        runFirstStopNumber = assignment.stopNumber
        continue
      }
      // Once a genuine closing stay at `candidate` is established (weight >= 2), bridge a
      // single isolated 1-passage non-`lastNode` interruption only when `candidate` immediately
      // resumes on the preceding stop.
      if (
        closingRunWeight >= RETURN_MIN_CLOSING_WEIGHT
        && weight === 1
        && assignment.node !== lastNode
        && pos >= 1
        && assignmentByIndex.get(afterIndices[pos - 1])?.node === candidate
      ) {
        spanWeight += weight
        continue
      }
      break
    }

    const minWeight = skippedEpilogue ? RETURN_MIN_SKIPPED_EPILOGUE_WEIGHT : RETURN_MIN_CLOSING_WEIGHT
    if (closingRunWeight < minWeight) return null
    if (spanWeight <= 0 || closingRunWeight / spanWeight < RETURN_MIN_BRIDGED_SHARE) return null

    let fromStopNumber = lastNode.anchorStopNumber
    for (let idx = runFirstIdx - 1; idx >= lastPrimaryStartIdx; idx -= 1) {
      const assignment = assignmentByIndex.get(idx)
      if (assignment && assignment.node === lastNode) {
        fromStopNumber = assignment.stopNumber
        break
      }
    }

    return {
      node: candidate,
      fromStopNumber,
      toStopNumber: runFirstStopNumber,
      closingRunWeight,
    }
  }

  // 1) Inspect the closing run ending at the very last stop in the segment.
  const direct = evaluateRunEndingAt(lastPos, false)
  if (direct) return direct

  // 2) If the very last stop is a single isolated 1-passage epilogue (`itemIndices.length === 1`)
  //    whose assigned primary node differs from the immediately preceding stop, also inspect
  //    the closing run ending at `lastPos - 1` (requiring closingRunWeight >= 3).
  const lastStopWeight = Math.max(1, stops[lastIdx]?.itemIndices?.length ?? 1)
  if (lastStopWeight === 1 && lastPos >= 1) {
    const prevAssignment = assignmentByIndex.get(afterIndices[lastPos - 1])
    if (prevAssignment && prevAssignment.node !== lastAssignment.node) {
      return evaluateRunEndingAt(lastPos - 1, true)
    }
  }

  return null
}

// Smart stage anchor naming: pick the best collision-safe exact anchor (or finer initial-stay
// upgrade of a minted country/region) for each primary stage. Candidates are exact places in
// the stage that either occurred during the initial stay OR have >= 2x as many stops as the
// initial place (and >= 2 stops total), ranked by stop count descending then earliest arrival.
// When a stage started at an exact site, a later candidate outside the initial stay may only
// upgrade it within EXACT_ANCHOR_MAX_SHIFT_KM (15 km, e.g. Bethlehem -> Jerusalem at 8.5 km),
// preventing a distant folded town visited chapters later (e.g. St. Omer -> Festubert at 39 km)
// from hijacking the exact initial anchor. A candidate is adopted only if its coordinates stay
// >= 42 px clear of every other primary node at `arrZoom`.
function upgradeStageAnchors(
  nodes: MutablePrimaryNode[],
  arrZoom: number,
  minDiscPx: number,
): void {
  if (nodes.length === 0) return

  interface AnchorCandidate {
    place: JourneyPlace
    count: number
    firstStopNumber: number
  }

  const candidatesByNode: AnchorCandidate[][] = nodes.map((node) => {
    const stats = new Map<string, { place: JourneyPlace; count: number; inInitialStay: boolean; firstStopNumber: number }>()
    for (const member of node.members) {
      if (member.containerFolded) continue
      const existing = stats.get(member.place.id)
      if (existing) {
        existing.count += 1
        if (member.inInitialStay) existing.inInitialStay = true
      } else {
        stats.set(member.place.id, {
          place: member.place,
          count: 1,
          inInitialStay: member.inInitialStay,
          firstStopNumber: member.stopNumber,
        })
      }
    }
    const initialCount = stats.get(node.initialPlace.id)?.count ?? 1
    const initialGran = spatialGranularity(node.initialPlace)
    const withinExactAnchorShift = (entry: { place: JourneyPlace; inInitialStay: boolean }): boolean => {
      if (node.initialPlace.precision !== 'exact' || entry.inInitialStay || entry.place.id === node.initialPlace.id) {
        return true
      }
      if (!finitePoint(node.initialPlace.point) || !finitePoint(entry.place.point)) return false
      return greatCircleDistanceKm(node.initialPlace.point, entry.place.point) <= EXACT_ANCHOR_MAX_SHIFT_KM
    }

    // Opening stage (primaryNumber === 1): preserve the genuine departure anchor.
    // - If Stage 1 started as an approximate region/country, upgrade ONCE to the earliest
    //   exact site in reading order (e.g. Peloponnesus -> Amphipolis, Egypt -> Sais) rather
    //   than letting a busier distant site (Halicarnassus, Memphis) steal Stop 1.
    // - Once Stage 1 has an exact site anchor, never overwrite it with a later distant exact
    //   site (> 80 km during initial stay, or > 15 km after leaving initial stay) just because
    //   that distant site had more visits (while still allowing same-area hub upgrades like
    //   Bethlehem -> Jerusalem at 8.5 km).
    if (node.primaryNumber === 1) {
      const exactEntries = [...stats.values()]
        .filter((entry) => entry.place.precision === 'exact')
        .sort((left, right) => left.firstStopNumber - right.firstStopNumber)

      if (node.initialPlace.precision === 'approximate') {
        // Only upgrade an approximate Stage 1 anchor using exact sites visited during the
        // initial stay — NEVER let a later post-departure return (e.g. Thermopylae in Book 1.7
        // after Thrace in Book 1.1) hijack Stage 1 and invert campaign chronology.
        const initialExactEntries = exactEntries.filter((entry) => entry.inInitialStay)
        const firstExact = initialExactEntries[0] ?? null
        const nearbyExacts = firstExact
          ? initialExactEntries.filter((entry) => (
            entry.place.id === firstExact.place.id
            || greatCircleDistanceKm(firstExact.place.point, entry.place.point) <= STAGE1_ANCHOR_MAX_SHIFT_KM
          ))
          : []
        const finerInitialUpgrades = [...stats.values()]
          .filter((entry) => (
            entry.place.precision !== 'exact'
            && entry.inInitialStay
            && spatialGranularity(entry.place) < initialGran
            && isContainedIn(entry.place, node.initialPlace)
          ))
          .sort((left, right) => left.firstStopNumber - right.firstStopNumber)
        return [...nearbyExacts, ...finerInitialUpgrades]
          .map(({ place, count, firstStopNumber }) => ({ place, count, firstStopNumber }))
      }

      return [...stats.values()]
        .filter((entry) => {
          const isExactCandidate = entry.place.precision === 'exact'
            && (entry.inInitialStay || (entry.count >= 2 && entry.count >= 2 * initialCount))
            && withinExactAnchorShift(entry)
            && (
              entry.place.id === node.initialPlace.id
              || greatCircleDistanceKm(node.initialPlace.point, entry.place.point) <= STAGE1_ANCHOR_MAX_SHIFT_KM
            )
          return isExactCandidate
        })
        .sort((left, right) => (
          right.count - left.count
          || left.firstStopNumber - right.firstStopNumber
        ))
        .map(({ place, count, firstStopNumber }) => ({ place, count, firstStopNumber }))
    }

    return [...stats.values()]
      .filter((entry) => {
        const isExactCandidate = entry.place.precision === 'exact'
          && (entry.inInitialStay || (entry.count >= 2 && entry.count >= 2 * initialCount))
          && withinExactAnchorShift(entry)
        const isFinerInitialUpgrade = entry.inInitialStay
          && spatialGranularity(entry.place) < initialGran
          && isContainedIn(entry.place, node.initialPlace)
        return isExactCandidate || isFinerInitialUpgrade
      })
      .sort((left, right) => (
        right.count - left.count
        || left.firstStopNumber - right.firstStopNumber
      ))
      .map(({ place, count, firstStopNumber }) => ({ place, count, firstStopNumber }))
  })

  // Up to two passes so that if a later node moves away from an earlier node in pass 1,
  // the earlier node can claim its top collision-free candidate in pass 2 without ever
  // violating the >= 42 px clearance invariant.
  for (let pass = 0; pass < 2; pass += 1) {
    let changed = false
    for (let idx = 0; idx < nodes.length; idx += 1) {
      const candidates = candidatesByNode[idx]
      if (candidates.length === 0) continue
      const winner = candidates.find((candidate) => (
        candidate.place.id === nodes[idx].anchorPlace.id
        || isAnchorPointClear(candidate.place.point, nodes, idx, arrZoom, minDiscPx)
      ))
      if (winner && winner.place.id !== nodes[idx].anchorPlace.id) {
        nodes[idx].anchorPlace = winner.place
        changed = true
      }
    }
    if (!changed) break
  }
}

export function simplifyJourneyGraph(view: EnrichedJourneyView): SimplifiedJourneyGraph {
  const stops = view.stops
  if (stops.length === 0) {
    return {
      nodes: [],
      edges: [],
      returnArcs: [],
      returnSummary: null,
      annotations: [],
      annotationByStop: new Map(),
      primaryCount: 0,
      foldedStopCount: 0,
      droppedEdgeCount: 0,
      hasSimplification: false,
      arrivalZoom: MAX_ARRIVAL_ZOOM,
    }
  }

  // Arrival-zoom-safe stage spacing.
  const { arrZoom, minDiscPx } = stageSpacing(view)

  // Chronological primary stage building with the 4 containment rules & transit suppression.
  const nodes: MutablePrimaryNode[] = []
  const assignmentByIndex = new Map<number, StopAssignment>()
  const lastPrimaryByContainerKey = new Map<string, { nodeIndex: number; order: number }>()
  const deferredByTarget = new Map<number, DeferredContainerStop[]>()
  let lastActiveNode = -1
  let visitOrder = 0
  let collapsedClusterCount = 0

  const recordContainerKeys = (place: JourneyPlace, nodeIndex: number) => {
    const keys = containerKeysOf(place)
    if (keys.size === 0) return
    const ownKeys = selfKeysOf(place)
    const gran = spatialGranularity(place)
    visitOrder += 1
    for (const key of keys) {
      if (gran >= 1 && ownKeys.has(key)) continue
      lastPrimaryByContainerKey.set(key, { nodeIndex, order: visitOrder })
    }
  }

  const forwardDeferred = (fromIndex: number, toIndex: number) => {
    const pending = deferredByTarget.get(fromIndex)
    if (!pending || pending.length === 0) return
    deferredByTarget.delete(fromIndex)
    const dest = deferredByTarget.get(toIndex)
    if (dest) appendAll(dest, pending)
    else deferredByTarget.set(toIndex, pending)
  }

  const attachDeferredToNode = (targetIndex: number, targetNodeIndex: number, isExistingNode: boolean) => {
    const pending = deferredByTarget.get(targetIndex)
    if (!pending || pending.length === 0) return
    deferredByTarget.delete(targetIndex)
    const hostNode = nodes[targetNodeIndex]
    const containerSubReason: 'container' | 'container-return' = isExistingNode ? 'container-return' : 'container'
    for (const item of pending) {
      hostNode.memberStopNumbers.push(item.stopNumber)
      hostNode.members.push({
        stopNumber: item.stopNumber,
        place: item.place,
        inInitialStay: false,
        transitSuppressed: false,
        containerFolded: true,
      })
      assignmentByIndex.set(item.stopIndex, {
        stopNumber: item.stopNumber,
        node: hostNode,
        place: item.place,
        isPrimary: false,
        transitSuppressed: false,
        containerSubReason,
        matchedContainerName: item.place.name || item.place.label,
      })
    }
  }

  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i]
    if (i > 0 && crossesBookBoundary(view, stops[i - 1], stop)) {
      if (lastActiveNode >= 0) nodes[lastActiveNode].leftInitialStay = true
      lastActiveNode = -1
      lastPrimaryByContainerKey.clear()
    }

    const place = stop.place ?? pickSimplifiedClusterPlace(stop.cluster, nodes, arrZoom, minDiscPx)
    if (!place) continue
    if (!stop.place && stop.cluster.length > 1) collapsedClusterCount += 1

    const gran = spatialGranularity(place)

    if (gran >= 1) {
      // Containment Rule 1 — Ignore redundant container when already inside a finer stop in it.
      if (lastActiveNode >= 0 && nodeHasContainedPlace(nodes[lastActiveNode], place)) {
        const hostNode = nodes[lastActiveNode]
        hostNode.memberStopNumbers.push(stop.number)
        hostNode.members.push({
          stopNumber: stop.number,
          place,
          inInitialStay: false,
          transitSuppressed: false,
          containerFolded: true,
        })
        assignmentByIndex.set(i, {
          stopNumber: stop.number,
          node: hostNode,
          place,
          isPrimary: false,
          transitSuppressed: false,
          containerSubReason: 'container',
          matchedContainerName: place.name || place.label,
        })
        attachDeferredToNode(i, lastActiveNode, true)
        continue
      }

      // Containment Rule 2 — Snap forward on arrival (`Country -> Town in Country`).
      const forwardTarget = findForwardContainedStop(view, stops, i, place, nodes, arrZoom, minDiscPx)
      if (forwardTarget >= 0) {
        forwardDeferred(i, forwardTarget)
        const entry: DeferredContainerStop = { stopIndex: i, stopNumber: stop.number, place }
        const bucket = deferredByTarget.get(forwardTarget)
        if (bucket) bucket.push(entry)
        else deferredByTarget.set(forwardTarget, [entry])
        continue
      }

      // Containment Rule 3 — Return to previously visited country/region (last active destination inside it).
      const priorNodeIdx = findLastPrimaryInContainer(place, nodes, lastPrimaryByContainerKey)
      if (priorNodeIdx >= 0) {
        if (lastActiveNode >= 0 && lastActiveNode !== priorNodeIdx) {
          nodes[lastActiveNode].leftInitialStay = true
        }
        const hostNode = nodes[priorNodeIdx]
        hostNode.memberStopNumbers.push(stop.number)
        hostNode.members.push({
          stopNumber: stop.number,
          place,
          inInitialStay: false,
          transitSuppressed: false,
          containerFolded: true,
        })
        assignmentByIndex.set(i, {
          stopNumber: stop.number,
          node: hostNode,
          place,
          isPrimary: false,
          transitSuppressed: false,
          containerSubReason: 'container-return',
          matchedContainerName: place.name || place.label,
        })
        attachDeferredToNode(i, priorNodeIdx, true)
        lastActiveNode = priorNodeIdx
        continue
      }
    }

    const existing = findExistingNode(place, nodes, arrZoom, minDiscPx)
    if (existing !== null) {
      if (lastActiveNode >= 0 && lastActiveNode !== existing.index) {
        nodes[lastActiveNode].leftInitialStay = true
      }
      const node = nodes[existing.index]
      if (!node.placeIds.includes(place.id)) node.placeIds.push(place.id)
      node.memberStopNumbers.push(stop.number)
      const inInitialStay = !node.leftInitialStay && lastActiveNode === existing.index
      node.members.push({
        stopNumber: stop.number,
        place,
        inInitialStay,
        transitSuppressed: false,
        containerFolded: false,
      })
      // Opening stage (Stage 1) departure anchor: if Stage 1 started approximate (e.g.
      // Peloponnesus / Macedonia / Egypt) and the first exact site arrives DURING THE INITIAL
      // STAY (before departing for Stage 2), upgrade ONCE to that exact site immediately so
      // subsequent distant sites or post-departure returns never hijack Stage 1 chronology.
      if (
        node.primaryNumber === 1
        && inInitialStay
        && node.anchorPlace.precision === 'approximate'
        && place.precision === 'exact'
        && isAnchorPointClear(place.point, nodes, existing.index, arrZoom, minDiscPx)
      ) {
        node.anchorPlace = place
      }
      assignmentByIndex.set(i, {
        stopNumber: stop.number,
        node,
        place,
        isPrimary: false,
        transitSuppressed: false,
        containerSubReason: null,
        matchedContainerName: null,
      })
      recordContainerKeys(place, existing.index)
      attachDeferredToNode(i, existing.index, true)
      lastActiveNode = existing.index
      continue
    }

    // Containment Rule 4 Bonus Upgrade Safeguard: if a country/region was minted as the active
    // primary node and a finer place contained inside it arrives during that same initial stay,
    // refine that stage in place instead of minting a duplicate centroid spike.
    if (
      lastActiveNode >= 0
      && !nodes[lastActiveNode].leftInitialStay
      && spatialGranularity(nodes[lastActiveNode].anchorPlace) > gran
      && isContainedIn(place, nodes[lastActiveNode].anchorPlace)
    ) {
      const node = nodes[lastActiveNode]
      if (!node.placeIds.includes(place.id)) node.placeIds.push(place.id)
      node.memberStopNumbers.push(stop.number)
      node.members.push({
        stopNumber: stop.number,
        place,
        inInitialStay: true,
        transitSuppressed: false,
        containerFolded: false,
      })
      if (isAnchorPointClear(place.point, nodes, lastActiveNode, arrZoom, minDiscPx)) {
        node.anchorPlace = place
      }
      assignmentByIndex.set(i, {
        stopNumber: stop.number,
        node,
        place,
        isPrimary: false,
        transitSuppressed: false,
        containerSubReason: null,
        matchedContainerName: null,
      })
      recordContainerKeys(place, lastActiveNode)
      attachDeferredToNode(i, lastActiveNode, true)
      continue
    }

    // In-between-bases transit-region suppression.
    if (isSinglePassageApproxTransit(stop) && lastActiveNode >= 0) {
      let j = i + 1
      while (j < stops.length) {
        if (crossesBookBoundary(view, stops[j - 1], stops[j])) break
        if (!isSinglePassageApproxTransit(stops[j])) break
        if (findExistingNode(stops[j].place, nodes, arrZoom, minDiscPx) !== null) break
        j += 1
      }
      if (j < stops.length && !crossesBookBoundary(view, stops[j - 1], stops[j])) {
        const nextStop = stops[j]
        const nextPlace = nextStop.place ?? pickSimplifiedClusterPlace(nextStop.cluster, nodes, arrZoom, minDiscPx)
        const nextExisting = findExistingNode(nextPlace, nodes, arrZoom, minDiscPx)
        // For `located-at`, preserve A -> B[approx, located-at] -> A excursions (e.g. Abraham
        // in Egypt) by requiring the next hub to differ from `lastActiveNode`. For
        // `passes-through`, any already-visited hub on both sides confirms pure transit.
        const isTransitBetweenHubs = nextExisting !== null
          && (stop.relationRole === 'passes-through' || nextExisting.index !== lastActiveNode)
        if (isTransitBetweenHubs) {
          const hostNode = nodes[lastActiveNode]
          hostNode.memberStopNumbers.push(stop.number)
          hostNode.members.push({
            stopNumber: stop.number,
            place,
            inInitialStay: false,
            transitSuppressed: true,
            containerFolded: false,
          })
          assignmentByIndex.set(i, {
            stopNumber: stop.number,
            node: hostNode,
            place,
            isPrimary: false,
            transitSuppressed: true,
            containerSubReason: null,
            matchedContainerName: null,
          })
          attachDeferredToNode(i, lastActiveNode, true)
          continue
        }
      }
    }

    // Isolated early passing-mention spike deferral: if a single-passage `located-at` /
    // `passes-through` stop spikes far off the current trajectory and immediately snaps back,
    // while that region has a genuine later arrival/cluster in the same book segment, fold the
    // early isolated mention into the active hub so the region mints at its true chronological stage.
    if (
      lastActiveNode >= 0
      && isDeferredEarlySpike(view, stops, i, place, nodes[lastActiveNode].anchorPlace.point, nodes, arrZoom, minDiscPx)
    ) {
      const hostNode = nodes[lastActiveNode]
      hostNode.memberStopNumbers.push(stop.number)
      hostNode.members.push({
        stopNumber: stop.number,
        place,
        inInitialStay: false,
        transitSuppressed: true,
        containerFolded: false,
      })
      assignmentByIndex.set(i, {
        stopNumber: stop.number,
        node: hostNode,
        place,
        isPrimary: false,
        transitSuppressed: true,
        containerSubReason: null,
        matchedContainerName: null,
      })
      attachDeferredToNode(i, lastActiveNode, true)
      continue
    }

    // Mint the next continuous primary stage 1..M (including Containment Rule 4 honest
    // country/region stops when no specific town inside them was visited or immediately follows).
    if (lastActiveNode >= 0) nodes[lastActiveNode].leftInitialStay = true
    const newIndex = nodes.length
    const resolvedNode: MutablePrimaryNode = {
      primaryNumber: newIndex + 1,
      anchorPlace: place,
      initialPlace: place,
      anchorStopNumber: stop.number,
      createdStopIndex: i,
      placeIds: [place.id],
      memberStopNumbers: [stop.number],
      members: [{
        stopNumber: stop.number,
        place,
        inInitialStay: true,
        transitSuppressed: false,
        containerFolded: false,
      }],
      leftInitialStay: false,
      ...(stop.bookId ? { bookId: stop.bookId } : {}),
    }
    nodes.push(resolvedNode)
    assignmentByIndex.set(i, {
      stopNumber: stop.number,
      node: resolvedNode,
      place,
      isPrimary: true,
      transitSuppressed: false,
      containerSubReason: null,
      matchedContainerName: null,
    })
    recordContainerKeys(place, newIndex)
    attachDeferredToNode(i, newIndex, false)
    lastActiveNode = newIndex
  }

  // Smart collision-safe stage anchor naming.
  upgradeStageAnchors(nodes, arrZoom, minDiscPx)

  // Partition stops into contiguous book segments once so Rule 4b pruning, forward edges,
  // and closing return detection all respect identical book boundaries.
  const segmentBounds: { segStart: number; segEnd: number }[] = []
  let segStart = 0
  while (segStart < stops.length) {
    let segEnd = segStart + 1
    while (segEnd < stops.length && !crossesBookBoundary(view, stops[segEnd - 1], stops[segEnd])) {
      segEnd += 1
    }
    segmentBounds.push({ segStart, segEnd })
    segStart = segEnd
  }

  // Rule 4b: prune bare-country primary nodes shadowed by another primary node in the same
  // book segment carrying a finer contained place, then re-run continuous 1..M numbering.
  for (const { segStart: start, segEnd: end } of segmentBounds) {
    pruneShadowedBareCountries(start, end, nodes, assignmentByIndex)
  }
  for (let idx = 0; idx < nodes.length; idx += 1) {
    nodes[idx].primaryNumber = idx + 1
  }

  for (const node of nodes) {
    node.memberStopNumbers.sort((a, b) => a - b)
  }

  // Build chronological per-node sub-indices ("2a", "2b", ..., "2z", "2aa") and clean
  // subReason + anchorName aligned with each node's final upgraded anchorPlace.
  const subCounterByPrimary = new Map<number, number>()
  const seenAnchorByPrimary = new Set<number>()
  const annotations: JourneyStopAnnotation[] = []
  const annotationByStop = new Map<number, JourneyStopAnnotation>()
  let foldedStopCount = 0

  for (let i = 0; i < stops.length; i += 1) {
    const assignment = assignmentByIndex.get(i)
    if (!assignment) continue
    const { node, place, isPrimary, transitSuppressed, containerSubReason } = assignment
    const matchesAnchor = place.id === node.anchorPlace.id
    let subIndex = 0
    let subReason: JourneySubStopReason | null = null

    if (isPrimary) {
      if (matchesAnchor) seenAnchorByPrimary.add(node.primaryNumber)
    } else {
      subIndex = (subCounterByPrimary.get(node.primaryNumber) ?? 0) + 1
      subCounterByPrimary.set(node.primaryNumber, subIndex)
      foldedStopCount += 1
      if (containerSubReason) {
        subReason = containerSubReason
      } else if (transitSuppressed) {
        subReason = 'region'
      } else if (matchesAnchor) {
        if (seenAnchorByPrimary.has(node.primaryNumber)) {
          subReason = 'revisit'
        } else {
          subReason = place.precision === 'approximate' ? 'region' : 'nearby'
          seenAnchorByPrimary.add(node.primaryNumber)
        }
      } else {
        subReason = place.precision === 'approximate' ? 'region' : 'nearby'
      }
    }

    const annotation: JourneyStopAnnotation = {
      stopNumber: assignment.stopNumber,
      displayLabel: isPrimary ? String(node.primaryNumber) : formatSimplifiedSubLabel(node.primaryNumber, subIndex),
      isPrimary,
      primaryNumber: node.primaryNumber,
      subIndex,
      subReason,
      anchorName: node.anchorPlace.name,
      ...(assignment.matchedContainerName ? { matchedContainerName: assignment.matchedContainerName } : {}),
    }
    annotations.push(annotation)
    annotationByStop.set(annotation.stopNumber, annotation)
  }

  // Rule 4: STRICT single continuous forward path 1 -> 2 -> ... -> M per book segment
  // (breaking only at book boundaries when `breakLinesAtBookBoundary` is enabled), plus
  // at most ONE genuine closing return arc (M ⇢ R) per segment when the traveler leaves M
  // for a sustained closing return to a deep earlier primary stage (M - R >= 3).
  const edges: SimplifiedJourneyEdge[] = []
  const returnArcs: SimplifiedJourneyReturnSummary[] = []
  const bookSegments = segmentBounds.map(({ segStart: start, segEnd: end }) => ({
    segStart: start,
    segEnd: end,
    segmentNodes: nodes.filter(
      (node) => node.createdStopIndex >= start && node.createdStopIndex < end,
    ),
  }))

  for (const segment of bookSegments) {
    const { segStart: start, segEnd: end, segmentNodes } = segment
    for (let i = 0; i < segmentNodes.length - 1; i += 1) {
      const fromNode = segmentNodes[i]
      const toNode = segmentNodes[i + 1]
      edges.push({
        fromPrimary: fromNode.primaryNumber,
        toPrimary: toNode.primaryNumber,
        kind: 'forward',
        edgeKind: 'forward',
        trips: [[fromNode.anchorStopNumber, toNode.anchorStopNumber]],
      })
    }

    const closingReturn = detectClosingReturn(
      stops,
      start,
      end,
      segmentNodes,
      assignmentByIndex,
      arrZoom,
      minDiscPx,
    )
    if (!closingReturn) continue

    const lastNode = segmentNodes[segmentNodes.length - 1]
    edges.push({
      fromPrimary: lastNode.primaryNumber,
      toPrimary: closingReturn.node.primaryNumber,
      kind: 'return',
      edgeKind: 'return',
      trips: [[closingReturn.fromStopNumber, closingReturn.toStopNumber]],
    })
    returnArcs.push({
      fromPrimary: lastNode.primaryNumber,
      toPrimary: closingReturn.node.primaryNumber,
      fromName: lastNode.anchorPlace.name,
      toName: closingReturn.node.anchorPlace.name,
      ...(lastNode.bookId ? { bookId: lastNode.bookId } : {}),
    })
  }

  const returnSummary: SimplifiedJourneyReturnSummary | null = bookSegments.length === 1
    ? (returnArcs[0] ?? null)
    : null

  // Count how many raw inter-node transitions inside book segments were collapsed away into
  // the simplified spine.
  let rawInterNodeTransitions = 0
  let prevStop: EnrichedJourneyStop | undefined
  let prevPrimary: number | null = null
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i]
    const assignment = assignmentByIndex.get(i)
    if (!assignment) {
      prevStop = undefined
      prevPrimary = null
      continue
    }
    if (prevStop && crossesBookBoundary(view, prevStop, stop)) {
      prevPrimary = null
    }
    const primary = assignment.node.primaryNumber
    if (prevPrimary !== null && prevPrimary !== primary) {
      rawInterNodeTransitions += 1
    }
    prevStop = stop
    prevPrimary = primary
  }
  const droppedEdgeCount = Math.max(0, rawInterNodeTransitions - edges.length)

  const finalNodes: SimplifiedJourneyNode[] = nodes.map((node) => ({
    primaryNumber: node.primaryNumber,
    anchorPlace: node.anchorPlace,
    anchorStopNumber: node.anchorStopNumber,
    placeIds: node.placeIds,
    memberStopNumbers: node.memberStopNumbers,
    ...(node.bookId ? { bookId: node.bookId } : {}),
  }))

  return {
    nodes: finalNodes,
    edges,
    returnArcs,
    returnSummary,
    annotations,
    annotationByStop,
    primaryCount: finalNodes.length,
    foldedStopCount,
    droppedEdgeCount,
    hasSimplification: foldedStopCount > 0 || droppedEdgeCount > 0 || collapsedClusterCount > 0,
    arrivalZoom: arrZoom,
  }
}
