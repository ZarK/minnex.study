// What the atlas draws for a journey, as plain GeoJSON with primitive properties that can be
// handed straight to MapLibre GeoJSON sources.
//
// Places, not stops, are what the map shows. Every stop at a place shares that place's one
// disc, and places that would overlap at the current zoom share one disc too: the disc sits
// at the busiest of them (a real place, never an averaged point), shows its first stop's
// number (or the selected stop's), and carries a small "+n" badge for the other stops there.
// Which places share a disc is worked out once per whole zoom level from where the discs and
// their badges fall on screen (discsCollide), so no disc, badge, or number ever covers
// another at world, regional, or close zoom. Every feature carries the zoom range it is drawn
// at (minZoom inclusive, maxZoom exclusive). The map hands its sources only the features of
// the whole zoom it is at (journeyMapAtZoom), so one grouping is on screen at a time.
//
// The selected stop is always a disc of its own: its place is placed first, so it is never
// folded into a busier neighbour's disc, and choosing a stop inside a city puts the map on
// that very place. A passage naming several places (a cluster) has no one place: every place
// it names is a full disc numbered with its stop, like any other, whether it is selected or
// not, so a source made only of such passages still shows each of its places.
//
// Lines join consecutive single-place stops. Each distinct leg between two discs is one line,
// however often and in whichever direction it is travelled: one way it carries one arrow, both
// ways one double-headed arrow, and a leg travelled more than once is drawn a little heavier
// (the hover card, named after the places its trips join, and the list say how often). A leg
// that would run through another place bows round it (LEG_BOWS). With a stop selected only the
// legs into and out of it are drawn, so the stop reads cleanly while the reader walks the
// route; they are drawn at every zoom, however long, with their arrows close to the stop, so
// the way they go shows even when the far end is off the screen, and they are named the way
// they are drawn ("→" one way). A cluster breaks the line while it is not selected: where the
// traveller was is not known, and spokes to each of its places would bury the route. A
// selected cluster's way in runs to the place it names that lies closest to the stop before,
// and its way out from the one closest to the stop after (clusterTripPlaces). With no stop
// selected, close in, a leg longer than the screen (LONGEST_LEG_PX) would only be a bare spoke
// off both edges with its arrow out of sight, so it is drawn only at the zooms where it fits.
//
// Pure on purpose: tests/journey-view.test.mjs imports this module directly under Node's
// type stripping, so only erasable TypeScript syntax may appear here.

import type {
  JourneyBookSummary,
  JourneyPlace,
  JourneyPresenceTier,
  JourneyRelationFrame,
  JourneyRelationRole,
  JourneyStop,
  JourneyView,
} from '../../../domain/journey'
import type { JourneyOrder, SourceRef } from '../../../screens/app-routes'
import type { SourceList } from '../../../resources/source-references'
import { maxBy, maxNumber, minNumber } from '../../../domain/array-safe.ts'
import { greatCircleDistanceKm, journeyLegArc, LEG_BOWS, SAME_SPOT_KM, type LegBow } from './journey-arcs'
import { formatHistoricalYear } from './year-format'
import type {
  JourneyGraphMode,
  JourneySpatialRole,
  JourneyStopAnnotation,
  JourneySubStopReason,
  SimplifiedEdgeKind,
  SimplifiedJourneyEdge,
  SimplifiedJourneyGraph,
  SimplifiedJourneyNode,
  SimplifiedJourneyReturnSummary,
} from './journey-simplify'
import {
  estimateArrivalZoom,
  formatSimplifiedSubLabel,
  formatSimplifiedSubStopNote,
  isContainedIn,
  journeyCanSimplify,
  normalizeContainerKey,
  resolveDefaultJourneyGraphMode,
  screenDistPx,
  selfKeysOf,
  simplifyJourneyGraph,
  spatialGranularity,
} from './journey-simplify'

export type {
  JourneyGraphMode,
  JourneyPresenceTier,
  JourneyRelationFrame,
  JourneyRelationRole,
  JourneySpatialRole,
  JourneyStopAnnotation,
  JourneySubStopReason,
  SimplifiedEdgeKind,
  SimplifiedJourneyEdge,
  SimplifiedJourneyGraph,
  SimplifiedJourneyNode,
  SimplifiedJourneyReturnSummary,
}
export {
  estimateArrivalZoom,
  formatSimplifiedSubLabel,
  formatSimplifiedSubStopNote,
  isContainedIn,
  journeyCanSimplify,
  normalizeContainerKey,
  resolveDefaultJourneyGraphMode,
  screenDistPx,
  selfKeysOf,
  simplifyJourneyGraph,
  spatialGranularity,
}
export type JourneyViewMode = 'places' | 'stops'
export type JourneyPresenceFilter = 'present' | 'all'
export type JourneyBookOption = JourneyBookSummary

export interface JourneyPlaceGroup {
  key: string
  label: string
  point: { lon: number; lat: number }
  precision: 'exact' | 'approximate'
  presentCount: number
  totalCount: number
  stopIndexes: number[]
  firstStopIndex: number
}

// Defensive extension types matching Wave 2A/Wave 4 optional enrichments on JourneyStop / JourneyView.
export type EnrichedJourneyStop = JourneyStop & {
  presenceTier?: JourneyPresenceTier
  relationRole?: JourneyRelationRole
  bookId?: string
  bookLabel?: string
  frame?: JourneyRelationFrame
  seq?: number
  excerpt?: string
  subjectEntityKey?: string
  placeEntityKey?: string
}

export type EnrichedJourneyView = JourneyView & {
  stops: readonly EnrichedJourneyStop[]
  subjectEntityKey?: string
  subjectLabel?: string
  hasVerifiedTravel?: boolean
  defaultShowLines?: boolean
  breakLinesAtBookBoundary?: boolean
  books?: readonly JourneyBookOption[]
  placeGroups?: readonly JourneyPlaceGroup[]
  presentStopCount?: number
  mentionedStopCount?: number
}

export interface DerivedPlaceGroup {
  key: string
  label: string
  point: readonly [number, number]
  precision: 'exact' | 'approximate'
  presentCount: number
  totalCount: number
  stopNumbers: number[]
  firstStopNumber: number
  place: JourneyPlace | null
}

// Default view mode: entity journeys with verified travel open straight in 'stops' mode
// (numbered stops + directional arrows), while unverified co-mention entity journeys stay
// calm in 'places' mode without spiderwebs. Notes, Folders, Passages, and Search always use 'stops'.
export function resolveDefaultJourneyViewMode(journey: EnrichedJourneyView | null): JourneyViewMode {
  if (journey?.source.kind === 'entity') {
    return journey.hasVerifiedTravel ? 'stops' : 'places'
  }
  return 'stops'
}

// Default line visibility: off for raw entity co-mentions, on for Notes/Folders or verified
// travel, unless the reader explicitly toggled the Lines switch during this session.
export function resolveShowJourneyLines(
  journey: EnrichedJourneyView | null,
  sessionOverride: boolean | null,
  storedPreference: boolean,
): boolean {
  if (sessionOverride !== null) return sessionOverride
  if (!journey) return false
  if (typeof journey.defaultShowLines === 'boolean') return journey.defaultShowLines
  if (journey.source.kind === 'note' || journey.source.kind === 'folder') return storedPreference
  return Boolean(journey.hasVerifiedTravel)
}

// Canonical OSIS book codes & reader-facing book labels for extracting book identity from
// OSIS addresses ("bible:osis:MRK.1.4") or Reading return labels ("Mark 1:4").
const OSIS_BOOK_ENTRIES: readonly (readonly [string, string])[] = [
  ['GEN', 'Genesis'], ['EXO', 'Exodus'], ['LEV', 'Leviticus'], ['NUM', 'Numbers'], ['DEU', 'Deuteronomy'],
  ['JOS', 'Joshua'], ['JDG', 'Judges'], ['RUT', 'Ruth'], ['1SA', '1 Samuel'], ['2SA', '2 Samuel'],
  ['1KI', '1 Kings'], ['2KI', '2 Kings'], ['1CH', '1 Chronicles'], ['2CH', '2 Chronicles'], ['EZR', 'Ezra'],
  ['NEH', 'Nehemiah'], ['EST', 'Esther'], ['JOB', 'Job'], ['PSA', 'Psalms'], ['PRO', 'Proverbs'],
  ['ECC', 'Ecclesiastes'], ['SNG', 'Song of Solomon'], ['ISA', 'Isaiah'], ['JER', 'Jeremiah'], ['LAM', 'Lamentations'],
  ['EZK', 'Ezekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'], ['JOL', 'Joel'], ['AMO', 'Amos'],
  ['OBA', 'Obadiah'], ['JON', 'Jonah'], ['MIC', 'Micah'], ['NAM', 'Nahum'], ['HAB', 'Habakkuk'],
  ['ZEP', 'Zephaniah'], ['HAG', 'Haggai'], ['ZEC', 'Zechariah'], ['MAL', 'Malachi'],
  ['MAT', 'Matthew'], ['MRK', 'Mark'], ['LUK', 'Luke'], ['JHN', 'John'], ['ACT', 'Acts'],
  ['ROM', 'Romans'], ['1CO', '1 Corinthians'], ['2CO', '2 Corinthians'], ['GAL', 'Galatians'], ['EPH', 'Ephesians'],
  ['PHP', 'Philippians'], ['COL', 'Colossians'], ['1TH', '1 Thessalonians'], ['2TH', '2 Thessalonians'], ['1TI', '1 Timothy'],
  ['2TI', '2 Timothy'], ['TIT', 'Titus'], ['PHM', 'Philemon'], ['HEB', 'Hebrews'], ['JAS', 'James'],
  ['1PE', '1 Peter'], ['2PE', '2 Peter'], ['1JN', '1 John'], ['2JN', '2 John'], ['3JN', '3 John'],
  ['JUD', 'Jude'], ['REV', 'Revelation'],
]

const OSIS_CODE_TO_LABEL = new Map<string, string>(OSIS_BOOK_ENTRIES)

const OSIS_CODE_ALIASES = new Map<string, string>([
  ...OSIS_BOOK_ENTRIES.map(([code]): [string, string] => [code, code]),
  ['EXOD', 'EXO'], ['DEUT', 'DEU'], ['JOSH', 'JOS'], ['JUDG', 'JDG'],
  ['1SAM', '1SA'], ['2SAM', '2SA'], ['1KGS', '1KI'], ['2KGS', '2KI'],
  ['1CHR', '1CH'], ['2CHR', '2CH'], ['PS', 'PSA'], ['PROV', 'PRO'],
  ['SONG', 'SNG'], ['EZEK', 'EZK'], ['JOEL', 'JOL'], ['OBAD', 'OBA'],
  ['NAH', 'NAM'], ['ZEPH', 'ZEP'], ['ZECH', 'ZEC'],
  ['MATT', 'MAT'], ['MARK', 'MRK'], ['LUKE', 'LUK'], ['JOHN', 'JHN'], ['ACTS', 'ACT'],
  ['1COR', '1CO'], ['2COR', '2CO'], ['PHIL', 'PHP'], ['1THESS', '1TH'], ['2THESS', '2TH'],
  ['1TIM', '1TI'], ['2TIM', '2TI'], ['PHLM', 'PHM'], ['1PET', '1PE'], ['2PET', '2PE'],
  ['1JOHN', '1JN'], ['2JOHN', '2JN'], ['3JOHN', '3JN'],
])

const BOOK_LABEL_TO_OSIS = new Map<string, string>([
  ...OSIS_BOOK_ENTRIES.map(([code, label]): [string, string] => [label.toLowerCase(), code]),
  ['psalm', 'PSA'],
  ['song of songs', 'SNG'],
  ['canticles', 'SNG'],
])

// Extracts a canonical OSIS book code from an address ("bible:osis:MRK.1.4", "MRK.1.4",
// "bible:osis:John.3.16") or a Reading return label ("Mark 1:4", "← 1 Kings 20:30").
export function extractBookIdFromAddress(address: string | null | undefined): string | null {
  if (!address) return null
  const trimmed = address.trim().replace(/^←\s*/u, '').trim()
  if (!trimmed) return null

  const osisMatch = /^(?:[a-z0-9_-]+:osis:)?([1-3]?[A-Za-z]{2,5})(?:\.\d+(?:\.\d+)*)?$/i.exec(trimmed)
  if (osisMatch) {
    const resolved = OSIS_CODE_ALIASES.get(osisMatch[1].toUpperCase())
    if (resolved) return resolved
  }

  const labelHead = trimmed.replace(/\s+\d+(?:[:.,\s–—-]+\d+)*$/u, '').replace(/\s+/g, ' ').trim().toLowerCase()
  return BOOK_LABEL_TO_OSIS.get(labelHead) ?? null
}

export const JOURNEY_BOOK_PILL_FOLD = 8

// Filters journey book options according to the active presence filter: in 'present'
// ("Likely here") mode, omit 0-present books so readers only see books with active stops
// (while preserving an explicitly selected book so an active filter never vanishes, and
// keeping all books if no book in the journey has any present stops).
export function visibleJourneyBooks(
  books: readonly JourneyBookOption[],
  presenceFilter: JourneyPresenceFilter = 'all',
  selectedBookId: string | null = null,
): JourneyBookOption[] {
  if (books.length === 0) return []
  if (presenceFilter !== 'present') return [...books]
  const hasPresent = books.some((book) => book.presentCount > 0)
  if (!hasPresent) return [...books]
  const target = selectedBookId?.trim() || null
  return books.filter((book) => book.presentCount > 0 || (target !== null && book.id === target))
}

// Count shown on a book pill: merged present-stop count in 'Likely here' mode (when the
// journey has present stops), or total merged stops in 'All mentions' mode.
export function journeyBookPillCount(
  book: JourneyBookOption,
  presenceFilter: JourneyPresenceFilter,
  hasPresentBooks: boolean,
): number {
  return presenceFilter === 'present' && hasPresentBooks ? book.presentCount : book.totalCount
}

// Collapsible overflow partitioning for the book pill strip: shows up to `maxVisible` pills
// before the fold when collapsed, always keeping `selectedBookId` visible before the fold.
export function partitionJourneyBookPills(
  books: readonly JourneyBookOption[],
  selectedBookId: string | null,
  expanded: boolean,
  maxVisible = JOURNEY_BOOK_PILL_FOLD,
): { visible: JourneyBookOption[]; hiddenCount: number } {
  const limit = Math.max(1, Math.trunc(maxVisible))
  if (expanded || books.length <= limit) {
    return { visible: [...books], hiddenCount: 0 }
  }
  const target = selectedBookId?.trim() || null
  const selectedIndex = target ? books.findIndex((book) => book.id === target) : -1
  if (selectedIndex >= limit) {
    const visible = [...books.slice(0, limit - 1), books[selectedIndex]]
    return { visible, hiddenCount: books.length - visible.length }
  }
  const visible = books.slice(0, limit)
  return { visible, hiddenCount: books.length - visible.length }
}

// Returns distinct books appearing in `view.stops` in canonical appearance order, with stop
// counts reflecting the stops currently in `view`. When `options.presenceFilter === 'present'`
// is supplied, filters out 0-present books while preserving `options.selectedBookId`.
export function deriveJourneyBooks(
  view: EnrichedJourneyView | null,
  options?: { presenceFilter?: JourneyPresenceFilter; selectedBookId?: string | null },
): JourneyBookOption[] {
  if (!view || view.stops.length === 0) return []
  const labelById = new Map<string, string>()
  for (const book of view.books ?? []) {
    if (book.id && book.label) labelById.set(book.id, book.label)
  }
  const byId = new Map<string, JourneyBookOption>()
  for (const stop of view.stops) {
    const id = stop.bookId?.trim()
    if (!id) continue
    const existing = byId.get(id)
    const isPresent = stop.presenceTier === 'present' ? 1 : 0
    if (existing) {
      existing.totalCount += 1
      existing.presentCount += isPresent
      continue
    }
    const label = stop.bookLabel?.trim()
      || labelById.get(id)
      || OSIS_CODE_TO_LABEL.get(id.toUpperCase())
      || id
    byId.set(id, {
      id,
      label,
      presentCount: isPresent,
      totalCount: 1,
    })
  }
  const derived = [...byId.values()]
  if (!options) return derived
  return visibleJourneyBooks(derived, options.presenceFilter ?? 'all', options.selectedBookId ?? null)
}

// Filters an enriched journey to a single book when `bookId` is set and matches >= 1 stop,
// renumbering stops cleanly 1..M, recomputing `sharesMarkerWith`, and updating presence counts.
export function filterJourneyByBook(view: EnrichedJourneyView, bookId: string | null): EnrichedJourneyView {
  const target = bookId?.trim() || null
  if (!target) return view
  const kept = view.stops.filter((stop) => stop.bookId === target)
  if (kept.length === 0 || kept.length === view.stops.length) return view
  const renumbered: EnrichedJourneyStop[] = kept.map((stop, index) => ({
    ...stop,
    number: index + 1,
    sharesMarkerWith: undefined,
  }))
  const byMarker = new Map<string, number[]>()
  for (const stop of renumbered) {
    const group = byMarker.get(stop.marker)
    if (group) group.push(stop.number)
    else byMarker.set(stop.marker, [stop.number])
  }
  for (const stop of renumbered) {
    const peers = (byMarker.get(stop.marker) ?? []).filter((num) => num !== stop.number)
    if (peers.length > 0) stop.sharesMarkerWith = peers
  }
  const presentStopCount = renumbered.filter((stop) => stop.presenceTier === 'present').length
  const mentionedStopCount = renumbered.filter((stop) => stop.presenceTier === 'mentioned').length
  return {
    ...view,
    stops: renumbered,
    placeGroups: undefined,
    presentStopCount,
    mentionedStopCount,
  }
}

// Entity journeys default to the compact floating bar on Atlas arrival so >85% of the map
// stays calm and unobstructed; Note/Folder/Search/Passage journeys open the full panel.
export function initialJourneyDrawerExpanded(source: SourceRef | undefined): boolean {
  return source?.kind !== 'entity'
}

// Defers mounting <WorldMap> while an arriving journey resolves its own era/year and initial
// framing bounds (eliminating the stale-year tile boot race).
export function shouldDeferJourneyMapBoot(input: {
  hasSource: boolean
  sourceKind?: SourceRef['kind']
  routeLockedYear: boolean
  cameraFromHistory: boolean
  journeySettled: boolean
  journeyError: boolean
  yearSettled: boolean
  timedOut: boolean
}): boolean {
  if (!input.hasSource || input.cameraFromHistory || input.journeyError || input.timedOut) return false
  const carriesOwnEra = input.sourceKind === 'entity'
    || input.sourceKind === 'passage'
    || input.sourceKind === 'note'
    || input.sourceKind === 'folder'
  if (!carriesOwnEra) return false
  if (!input.journeySettled) return true
  if (!input.routeLockedYear && !input.yearSettled) return true
  return false
}

// Approximate starting camera centered on a journey's arrival bounds so the map's first frame
// already opens on the journey's region before exact padded framing lands.
export function approximateInitialCamera(bounds: JourneyBounds): { longitude: number; latitude: number; zoom: number } {
  const [west, south, east, north] = bounds
  const midLon = (west + east) / 2
  const longitude = ((((midLon + 180) % 360) + 360) % 360) - 180
  const latitude = Math.max(-80, Math.min(80, (south + north) / 2))
  const span = Math.max(Math.abs(east - west), Math.abs(north - south))
  const zoom = span <= 0.05 ? 9 : span <= 1 ? 7 : span <= 6 ? 5.5 : span <= 20 ? 4.2 : span <= 60 ? 3 : 2
  return { longitude, latitude, zoom }
}

// Counts present vs mentioned stops on an enriched journey.
export function journeyPresenceCounts(view: EnrichedJourneyView | null): { present: number; mentioned: number; total: number; hasSplit: boolean } {
  if (!view) return { present: 0, mentioned: 0, total: 0, hasSplit: false }
  const total = view.stops.length
  const present = typeof view.presentStopCount === 'number'
    ? view.presentStopCount
    : view.stops.filter((stop) => stop.presenceTier === 'present').length
  const mentioned = typeof view.mentionedStopCount === 'number'
    ? view.mentionedStopCount
    : view.stops.filter((stop) => stop.presenceTier === 'mentioned').length
  return { present, mentioned, total, hasSplit: present > 0 && mentioned > 0 }
}

// Filters an enriched journey to only 'present' stops when requested and a present/mentioned
// split exists, renumbering stops cleanly 1..M so stepping and markers stay consistent.
export function filterJourneyByPresence(view: EnrichedJourneyView, filter: JourneyPresenceFilter): EnrichedJourneyView {
  if (filter !== 'present') return view
  const counts = journeyPresenceCounts(view)
  if (!counts.hasSplit) return view
  const kept = view.stops.filter((stop) => stop.presenceTier === 'present')
  if (kept.length === 0 || kept.length === view.stops.length) return view
  const renumbered: EnrichedJourneyStop[] = kept.map((stop, index) => ({
    ...stop,
    number: index + 1,
    sharesMarkerWith: undefined,
  }))
  // Recompute shared markers within the filtered subset.
  const byMarker = new Map<string, number[]>()
  for (const stop of renumbered) {
    const group = byMarker.get(stop.marker)
    if (group) group.push(stop.number)
    else byMarker.set(stop.marker, [stop.number])
  }
  for (const stop of renumbered) {
    const peers = (byMarker.get(stop.marker) ?? []).filter((num) => num !== stop.number)
    if (peers.length > 0) stop.sharesMarkerWith = peers
  }
  return {
    ...view,
    stops: renumbered,
    placeGroups: undefined,
    presentStopCount: counts.present,
    mentionedStopCount: counts.mentioned,
  }
}

// Builds clean unique place groups ranked by presentCount desc, totalCount desc, then first
// stop appearance, using server-provided placeGroups when aligned or deriving them from stops.
export function derivePlaceGroups(view: EnrichedJourneyView): DerivedPlaceGroup[] {
  const stopById = new Map<string, JourneyPlace>()
  for (const stop of view.stops) {
    if (stop.place) stopById.set(stop.place.id, stop.place)
    for (const member of stop.cluster) stopById.set(member.id, member)
  }

  if (Array.isArray(view.placeGroups) && view.placeGroups.length > 0) {
    const groups: DerivedPlaceGroup[] = []
    for (const group of view.placeGroups) {
      const stopNumbers = group.stopIndexes
        .map((idx: number) => view.stops[idx]?.number)
        .filter((num: number | undefined): num is number => typeof num === 'number')
      if (stopNumbers.length === 0) continue
      const firstStopNumber = view.stops[group.firstStopIndex]?.number ?? stopNumbers[0]
      const matchedStop = view.stops[group.firstStopIndex] ?? view.stops[stopNumbers[0] - 1]
      const place = stopById.get(group.key) ?? matchedStop?.place ?? matchedStop?.cluster.find((member) => member.id === group.key || member.name === group.label) ?? null
      groups.push({
        key: group.key,
        label: group.label,
        point: [group.point.lon, group.point.lat],
        precision: group.precision,
        presentCount: group.presentCount,
        totalCount: group.totalCount,
        stopNumbers,
        firstStopNumber,
        place,
      })
    }
    if (groups.length > 0) return groups
  }

  const byKey = new Map<string, DerivedPlaceGroup>()
  const addPlace = (place: JourneyPlace, stop: EnrichedJourneyStop) => {
    const existing = byKey.get(place.id)
    const isPresent = stop.presenceTier === 'present' ? 1 : 0
    if (existing) {
      if (!existing.stopNumbers.includes(stop.number)) existing.stopNumbers.push(stop.number)
      existing.totalCount += 1
      existing.presentCount += isPresent
      return
    }
    byKey.set(place.id, {
      key: place.id,
      label: place.name,
      point: place.point,
      precision: place.precision,
      presentCount: isPresent,
      totalCount: 1,
      stopNumbers: [stop.number],
      firstStopNumber: stop.number,
      place,
    })
  }
  for (const stop of view.stops) {
    if (stop.place) addPlace(stop.place, stop)
    else for (const member of stop.cluster) addPlace(member, stop)
  }
  return [...byKey.values()].sort((left, right) => (
    right.presentCount - left.presentCount
    || right.totalCount - left.totalCount
    || left.firstStopNumber - right.firstStopNumber
  ))
}

// Propagates optional per-link `year` from Note/Folder SourceItems onto every matching stop
// (including entity place links as well as passages and features), updating `timeOrderAvailable`
// and re-sorting/renumbering cleanly when Time order is active.
export function applySourceItemYears(
  view: EnrichedJourneyView,
  list: Pick<SourceList, 'items'>,
  requestedOrder?: JourneyOrder,
): EnrichedJourneyView {
  const hasAnyItemYear = list.items.some((item) => typeof item.year === 'number' && Number.isSafeInteger(item.year))
  if (!hasAnyItemYear) return view

  let changed = false
  const updatedStops: EnrichedJourneyStop[] = view.stops.map((stop) => {
    if (typeof stop.year === 'number' && Number.isSafeInteger(stop.year)) return stop
    let foundYear: number | undefined
    for (const index of stop.itemIndices) {
      const candidate = list.items[index]?.year
      if (typeof candidate === 'number' && Number.isSafeInteger(candidate)) {
        foundYear = candidate
        break
      }
    }
    if (foundYear === undefined) return stop
    changed = true
    return {
      ...stop,
      year: foundYear,
      yearLabel: formatHistoricalYear(foundYear),
    }
  })

  if (!changed) return view

  const timeOrderAvailable = updatedStops.some((stop) => stop.year !== undefined)
  const everyStopDated = updatedStops.length > 0 && updatedStops.every((stop) => stop.year !== undefined)
  const effectiveOrder: JourneyOrder = requestedOrder === 'time'
    ? (timeOrderAvailable ? 'time' : 'source')
    : requestedOrder === 'source'
      ? 'source'
      : everyStopDated ? 'time' : view.order

  const ordered = effectiveOrder === 'time'
    ? [
        ...updatedStops.filter((stop) => stop.year !== undefined).sort((a, b) => (a.year ?? 0) - (b.year ?? 0)),
        ...updatedStops.filter((stop) => stop.year === undefined),
      ]
    : updatedStops

  const renumbered = ordered.map((stop, index) => ({ ...stop, number: index + 1, sharesMarkerWith: undefined as readonly number[] | undefined }))
  const byMarker = new Map<string, number[]>()
  for (const stop of renumbered) {
    const group = byMarker.get(stop.marker)
    if (group) group.push(stop.number)
    else byMarker.set(stop.marker, [stop.number])
  }
  for (const stop of renumbered) {
    const peers = (byMarker.get(stop.marker) ?? []).filter((num) => num !== stop.number)
    if (peers.length > 0) stop.sharesMarkerWith = peers
  }

  return {
    ...view,
    order: effectiveOrder,
    timeOrderAvailable,
    stops: renumbered,
  }
}

export interface JourneyPointGeometry {
  type: 'Point'
  coordinates: [number, number]
}

export interface JourneyLineGeometry {
  type: 'LineString'
  coordinates: [number, number][]
}

export interface JourneyMapFeature<Geometry> {
  type: 'Feature'
  id?: string
  geometry: Geometry
  properties: Record<string, string | number | boolean>
}

export interface JourneyMapCollection<Geometry> {
  type: 'FeatureCollection'
  features: JourneyMapFeature<Geometry>[]
}

// [west, south, east, north]. When the stops straddle the antimeridian, east is given past
// 180 (for example [170, -20, 190, -10]) so the box spans the short way round.
export type JourneyBounds = readonly [number, number, number, number]

// Every feature below also carries minZoom and maxZoom: the zoom range it is drawn at.
export interface JourneyMapData {
  // One disc per place group holding a stop (a several-place passage's stop included).
  // Properties: marker (key), label (the number shown), badge ("+3", or '' when the disc
  // holds one stop), count (stops at the disc), stops (",1,12," for an `in` filter),
  // firstStop (the stop a click selects: the selected one when the disc holds it, else the
  // first), name ("The Luxembourg and 8 places nearby"), placeName (the place of the stop the
  // number shows, written beside the disc on the map), stopsLabel ("Stops 1, 12 and 30"),
  // selected, approximate (an area rather than a spot: drawn with a quiet outer ring).
  markers: JourneyMapCollection<JourneyPointGeometry>
  // Curved line runs, one distinct leg each. Properties: leg, fromStop, toStop (its first
  // trip drawn), count (how often it is travelled, both ways together), both (drawn with a
  // double-headed arrow), name ("Paris ⇄ London", "Paris → Calais": as the arrow is drawn),
  // tripsLabel ("Travelled 3 times: …"). Empty when lines are hidden.
  lines: JourneyMapCollection<JourneyLineGeometry>
  // One arrow per leg, at its middle, or close to the chosen stop when one is chosen.
  // Properties: those of its line, and bearing (degrees clockwise from north along the line,
  // for `icon-rotate` with map alignment).
  arrows: JourneyMapCollection<JourneyPointGeometry>
  // Frames every place drawn; null when nothing is on the map.
  bounds: JourneyBounds | null
}

export interface JourneySurfaceSpatial {
  crs: 'spherical-lonlat' | 'planar-bounds'
  bounds?: readonly [number, number, number, number]
  unitScaleKm?: number
  origin?: 'bottom-left' | 'top-left' | 'center'
  radiusKm?: number
}

export interface JourneyMapOptions {
  showLines: boolean
  selectedStop?: number | null
  // 'stops' (default): numbered stop discs. 'places': calm place-first markers with mention
  // counts and no cluttered "+20" / comma-list stop captions.
  mode?: JourneyViewMode
  // 'present': plot only likely-present stops when the journey carries presence tiers.
  presenceFilter?: JourneyPresenceFilter
  // 'simplified': forward-spine graph with continuous primary nodes (1..K), zero revisit
  // badge bloat, contiguous range badges, and zero reciprocal arrows. Defaults to 'full'.
  graphMode?: JourneyGraphMode
  // Multi-surface worlds: only stops matching activeSurfaceId draw on the active map surface,
  // and planar-bounds surfaces project (x, y) into flat MapLibre space using unitScaleKm.
  activeSurfaceId?: string | null
  defaultSurfaceId?: string
  surfaceSpatial?: JourneySurfaceSpatial | null
}

// Two discs closer than this on screen would overlap (a disc is up to 26px across), so their
// places share one disc at that zoom.
const GROUP_SPACING_PX = 40
// What a disc and its "+n" badge cover on screen around the disc's point, in pixels (y grows
// downward): the disc (a little more for the selected one's double ring), and the badge pill
// with its halo at the disc's upper right (WorldMap's journey-marker-badges layer).
const DISC_HALF_SIZE = 14
const SELECTED_DISC_HALF_SIZE = 20
const BADGE_BOX = { left: 7, right: 41, top: -21, bottom: -3 } as const
// The least room left between a badge and anything else.
const BADGE_GAP_PX = 3
// Place groups are worked out for each whole zoom up to this one; beyond it only places at
// one spot share a disc, which the last level already decides.
const MAXIMUM_GROUPING_ZOOM = 16
// Past MapLibre's deepest zoom, so the last range never ends.
const BEYOND_MAXIMUM_ZOOM = 25
// The width of the whole world in screen pixels at zoom 0 (MapLibre's 512px tiles).
const WORLD_PIXELS_AT_ZOOM_ZERO = 512
// How many stop numbers a hover lists before "and n more" (the card lists every stop).
const STOPS_LABEL_LIMIT = 24
// How many trips a leg's hover card lists before "and n more".
const TRIPS_LABEL_LIMIT = 4
// The longest a leg may be on screen at the start of a whole zoom level (it doubles by the
// next one) and still be drawn there.
const LONGEST_LEG_PX = 2000
// How far from a chosen stop its legs' arrows sit, at the start of a whole zoom level.
const SELECTED_ARROW_PX = 64
// A leg keeps at least this share of its length clear of every other place it passes, when one
// of its bows allows (a place nearer either end than END_CLEARANCE_SHARE is passed by any bow).
const CLEARANCE_SHARE = 0.15
const END_CLEARANCE_SHARE = 0.15
// What each step away from the usual bow costs, so the usual one wins whenever it is as clear.
const BOW_PREFERENCE = 0.004

// How far a disc, its "+n" badge and a short place name written beside it reach past the stop's
// point on screen, in pixels: a frame fitted to the stops' points keeps this much more room on
// each side, so the discs at its edges and their names stay clear of the floating controls and
// the details card.
export const JOURNEY_DISC_REACH = { top: 24, right: 56, bottom: 18, left: 56 } as const

// How close the map comes to a stop by itself. A site keeps its region in view, closer only
// as far as it takes to give it a disc of its own (a street inside a city may need street
// level); an area or river stays wider, a realm wider still.
const SITE_CONTEXT_ZOOM = 7
const SITE_CLOSEST_ZOOM = 14
const AREA_CONTEXT_ZOOM = 6
const REALM_CONTEXT_ZOOM = 5
// A cluster is fitted whole, never closer than this.
const CLUSTER_CONTEXT_ZOOM = 7
// Arriving at a journey of sites spread over a city fits them, never closer than this.
const CITY_CONTEXT_ZOOM = 10

interface MapPlace {
  id: string
  name: string
  point: readonly [number, number]
  approximate: boolean
  kind: string
  // Selected: placed first, so it always anchors a disc of its own.
  selected: boolean
  // Single-place stops at this place, in order.
  stops: number[]
  // Several-place passages (clusters) that name this place, in order.
  mentions: number[]
  // Primary node numbers (1..K) anchored here when grouping in 'simplified' mode.
  primaryNumbers?: readonly number[]
}

interface GroupingTier {
  minZoom: number
  maxZoom: number
  // For each place (by index), the index of the place whose disc it shares.
  anchors: number[]
}

function point(position: readonly [number, number]): JourneyPointGeometry {
  return { type: 'Point', coordinates: [position[0], position[1]] }
}

function finitePoint(position: readonly [number, number]): boolean {
  return Number.isFinite(position[0]) && Number.isFinite(position[1])
}

// The places a stop selects: its own place, or every place a cluster names.
function stopPlaces(stop: JourneyStop | null): readonly JourneyPlace[] {
  if (!stop) return []
  return stop.place ? [stop.place] : stop.cluster
}

// Every stop a place's disc counts: its own stops and the clusters naming it, in order.
function placeStops(place: MapPlace): number[] {
  return sortedUnique([...place.stops, ...place.mentions])
}

// Every place the map draws: each single-place stop's place, and every place a cluster names.
// The selected places come first, then places with stops of their own before places only
// clusters name, then the busiest: more stops before fewer, then the earlier first stop. That
// order picks which place a shared disc sits at.
function journeyMapPlaces(view: JourneyView, selectedStop: JourneyStop | null = null): MapPlace[] {
  const selectedIds = new Set(stopPlaces(selectedStop).map((place) => place.id))
  const byId = new Map<string, MapPlace>()
  const placeFor = (place: JourneyPlace) => {
    let entry = byId.get(place.id)
    if (!entry) {
      entry = {
        id: place.id,
        name: place.name,
        point: place.point,
        approximate: place.precision === 'approximate',
        kind: place.kind,
        selected: selectedIds.has(place.id),
        stops: [],
        mentions: [],
      }
      byId.set(place.id, entry)
    }
    return entry
  }
  for (const stop of view.stops) {
    if (stop.place) placeFor(stop.place).stops.push(stop.number)
    else for (const member of stop.cluster) placeFor(member).mentions.push(stop.number)
  }
  // Ties go to the place met first along the route (a passage's places in its own order).
  const places = [...byId.values()].filter((place) => finitePoint(place.point))
  const met = new Map(places.map((place, index) => [place.id, index]))
  return places.sort((first, second) => (
    Number(second.selected) - Number(first.selected)
    || Number(second.stops.length > 0) - Number(first.stops.length > 0)
    || second.stops.length - first.stops.length
    || second.mentions.length - first.mentions.length
    || (placeStops(first)[0] ?? 0) - (placeStops(second)[0] ?? 0)
    || (met.get(first.id) ?? 0) - (met.get(second.id) ?? 0)
  ))
}

// The places a trip from one stop to the next runs between: each stop's own place, or, for the
// selected cluster beside a single-place stop, the place it names that lies closest to that
// stop. Null when the trip cannot be drawn: an unselected cluster, or two clusters in a row.
function clusterTripPlaces(from: JourneyStop, to: JourneyStop, selectedStop: number | null): [JourneyPlace, JourneyPlace] | null {
  const end = (stop: JourneyStop, other: JourneyStop): JourneyPlace | null => {
    if (stop.place) return stop.place
    if (stop.number !== selectedStop || !other.place) return null
    const toward = other.place.point
    let closest: JourneyPlace | null = null
    let closestDistance = Infinity
    for (const member of stop.cluster) {
      if (!finitePoint(member.point)) continue
      const distance = greatCircleDistanceKm(member.point, toward)
      if (distance < closestDistance) {
        closest = member
        closestDistance = distance
      }
    }
    return closest
  }
  const start = end(from, to)
  const finish = end(to, from)
  return start && finish ? [start, finish] : null
}

// Web Mercator, which is what the screen shows: distances and arrows computed in these
// coordinates match what the reader sees.
function mercatorX(longitude: number): number {
  return (longitude + 180) / 360
}

function mercatorY(latitude: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, latitude))
  const sine = Math.sin((clamped * Math.PI) / 180)
  return 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)
}

function longitudeFromMercator(x: number): number {
  return x * 360 - 180
}

function latitudeFromMercator(y: number): number {
  return (360 / Math.PI) * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - 90
}

function boxesOverlap(
  first: { left: number; right: number; top: number; bottom: number },
  second: { left: number; right: number; top: number; bottom: number },
): boolean {
  return first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom
}

// The badge of a disc at (x, y), grown by the gap it keeps from everything else.
function badgeBox(x: number, y: number) {
  return {
    left: x + BADGE_BOX.left - BADGE_GAP_PX,
    right: x + BADGE_BOX.right + BADGE_GAP_PX,
    top: y + BADGE_BOX.top - BADGE_GAP_PX,
    bottom: y + BADGE_BOX.bottom + BADGE_GAP_PX,
  }
}

function discBox(x: number, y: number, halfSize: number) {
  return { left: x - halfSize, right: x + halfSize, top: y - halfSize, bottom: y + halfSize }
}

export interface DiscFootprint {
  // Half the disc's size: more for the selected disc's double ring.
  halfSize: number
  // Whether it carries a "+n" badge at its upper right.
  badge: boolean
}

const PLAIN_DISC: DiscFootprint = { halfSize: DISC_HALF_SIZE, badge: true }

// True when two discs drawn `dx`, `dy` screen pixels apart (the second from the first) would
// touch: the discs themselves are closer than GROUP_SPACING_PX, or one's "+n" badge would lie
// on the other disc or on its badge.
export function discsCollide(dx: number, dy: number, first: DiscFootprint = PLAIN_DISC, second: DiscFootprint = PLAIN_DISC): boolean {
  if (Math.hypot(dx, dy) < Math.max(GROUP_SPACING_PX, first.halfSize + second.halfSize + 8)) return true
  const firstBadge = first.badge ? badgeBox(0, 0) : null
  const secondBadge = second.badge ? badgeBox(dx, dy) : null
  return Boolean(
    (firstBadge && boxesOverlap(firstBadge, discBox(dx, dy, second.halfSize)))
    || (secondBadge && boxesOverlap(secondBadge, discBox(0, 0, first.halfSize)))
    || (firstBadge && secondBadge && boxesOverlap(firstBadge, secondBadge)),
  )
}

// One pass of grouping: in order (selected places first, then the busiest), a place joins the
// nearest disc already placed that it would touch, or places a disc of its own. `badged` says
// which places' discs carry a badge.
function placeDiscs(places: readonly MapPlace[], zoom: number, badged: readonly boolean[]): number[] {
  const scale = WORLD_PIXELS_AT_ZOOM_ZERO * 2 ** zoom
  const discs: { place: number; x: number; y: number; footprint: DiscFootprint }[] = []
  return places.map((place, index) => {
    const x = mercatorX(place.point[0]) * scale
    const y = mercatorY(place.point[1]) * scale
    const footprint = { halfSize: place.selected ? SELECTED_DISC_HALF_SIZE : DISC_HALF_SIZE, badge: badged[index] }
    let nearest = -1
    let nearestDistance = Infinity
    for (const disc of discs) {
      let across = x - disc.x
      if (Math.abs(across) > scale / 2) across -= Math.sign(across) * scale
      const down = y - disc.y
      if (!discsCollide(across, down, disc.footprint, footprint)) continue
      const distance = Math.hypot(across, down)
      if (distance < nearestDistance) {
        nearest = disc.place
        nearestDistance = distance
      }
    }
    if (nearest !== -1) return nearest
    discs.push({ place: index, x, y, footprint })
    return index
  })
}

// Which disc each place shares at one zoom. A disc carries a badge when it holds more than
// one stop (or more than one distinct place/primary node in Places/Simplified modes), which
// only the grouping decides, so the grouping is redone with the badges it gives until no new
// badge appears: discs and badges then never touch one another.
type GroupingBadgeMode = 'stops' | 'places' | 'simplified'

function groupAnchors(places: readonly MapPlace[], zoom: number, badgeMode: GroupingBadgeMode = 'stops'): number[] {
  const badged = places.map((place) => {
    if (badgeMode === 'places') return false
    if (badgeMode === 'simplified') return (place.primaryNumbers?.length ?? 1) > 1
    return new Set([...place.stops, ...place.mentions]).size > 1
  })
  for (let pass = 0; ; pass += 1) {
    const anchors = placeDiscs(places, zoom, badged)
    const held = new Map<number, { stops: Set<number>; placeCount: number; primaryNumbers: Set<number> }>()
    places.forEach((place, index) => {
      const entry = held.get(anchors[index]) ?? { stops: new Set<number>(), placeCount: 0, primaryNumbers: new Set<number>() }
      entry.placeCount += 1
      for (const stop of [...place.stops, ...place.mentions]) entry.stops.add(stop)
      if (place.primaryNumbers) {
        for (const primary of place.primaryNumbers) entry.primaryNumbers.add(primary)
      }
      held.set(anchors[index], entry)
    })
    let changed = false
    for (const [anchor, entry] of held) {
      const needsBadge = badgeMode === 'places'
        ? entry.placeCount > 1
        : badgeMode === 'simplified'
          ? entry.primaryNumbers.size > 1
          : entry.stops.size > 1
      if (needsBadge && !badged[anchor]) {
        badged[anchor] = true
        changed = true
      }
    }
    if (!changed || pass >= 4) return anchors
  }
}

// How long the straight line between two places is on screen at a zoom, in pixels.
function screenLength(from: readonly [number, number], to: readonly [number, number], zoom: number): number {
  const across = Math.abs(mercatorX(from[0]) - mercatorX(to[0]))
  return Math.hypot(Math.min(across, 1 - across), mercatorY(from[1]) - mercatorY(to[1])) * WORLD_PIXELS_AT_ZOOM_ZERO * 2 ** zoom
}

// The last whole zoom at which the straight line between two places is at most
// LONGEST_LEG_PX long on screen.
function lastZoomFitting(from: readonly [number, number], to: readonly [number, number]): number {
  const length = screenLength(from, to, 0)
  return length > 0 ? Math.floor(Math.log2(LONGEST_LEG_PX / length)) : BEYOND_MAXIMUM_ZOOM
}

// The groupings for every zoom (whole steps by default, or quarter-zoom steps for
// Simplified mode so fractional arrival zooms never suffer coarse-floor badge collapses),
// with neighbouring zooms that group alike merged into one contiguous range.
function groupingTiers(
  places: readonly MapPlace[],
  badgeMode: GroupingBadgeMode = 'stops',
  step = 1,
): GroupingTier[] {
  const tiers: GroupingTier[] = []
  const stepsPerWhole = Math.max(1, Math.round(1 / step))
  const totalSteps = MAXIMUM_GROUPING_ZOOM * stepsPerWhole
  for (let stepIdx = 0; stepIdx <= totalSteps; stepIdx += 1) {
    const zoom = stepIdx / stepsPerWhole
    const nextZoom = (stepIdx + 1) / stepsPerWhole
    const anchors = groupAnchors(places, zoom, badgeMode)
    const last = tiers[tiers.length - 1]
    if (last && last.anchors.every((anchor, index) => anchor === anchors[index])) last.maxZoom = nextZoom
    else tiers.push({ minZoom: zoom, maxZoom: nextZoom, anchors })
  }
  if (tiers.length > 0) tiers[tiers.length - 1].maxZoom = BEYOND_MAXIMUM_ZOOM
  return tiers
}

function naturalList(items: readonly (string | number)[]): string {
  if (items.length <= 1) return items.map(String).join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

// "Stop 4", "Stops 2, 4 and 7", "Stops 2, 4, … and 12 more".
function stopsLabel(numbers: readonly number[], lead: string): string {
  if (numbers.length === 1) return `${lead} ${numbers[0]}`
  const shown = numbers.slice(0, STOPS_LABEL_LIMIT)
  const more = numbers.length - shown.length
  return more > 0 ? `${lead}s ${shown.join(', ')} and ${more} more` : `${lead}s ${naturalList(shown)}`
}

// A shared disc is named after its place; one sharing with a single other place names both
// ("Euphrates · Tigris"), one sharing with more says how many ("Paris and 8 places nearby").
function groupName(anchor: MapPlace, members: readonly MapPlace[]): string {
  const names = [...new Set([anchor.name, ...members.map((member) => member.name)])]
  if (names.length <= 2) return names.join(' · ')
  return `${anchor.name} and ${names.length - 1} places nearby`
}

function sortedUnique(numbers: readonly number[]): number[] {
  return [...new Set(numbers)].sort((first, second) => first - second)
}

// "Paris → Calais" one way, "Paris ⇄ London" when the road is also travelled back.
export function journeyLegName(from: string, to: string, both: boolean): string {
  return `${from} ${both ? '⇄' : '→'} ${to}`
}

// "travelled once", "travelled 3 times", and for a road named one way ("→") that the route also
// travels back: "travelled 3 times, once the other way".
export function journeyTripsPhrase(count: number, otherWay = 0): string {
  const times = (value: number) => (value === 1 ? 'once' : `${value} times`)
  return `travelled ${times(count)}${otherWay > 0 ? `, ${times(otherWay)} the other way` : ''}`
}

// "Travelled once", "Travelled 3 times, once the other way".
export function journeyTripsLabel(count: number, otherWay = 0): string {
  const phrase = journeyTripsPhrase(count, otherWay)
  return phrase.charAt(0).toUpperCase() + phrase.slice(1)
}

// "Travelled 3 times: stops 9 to 10, 10 to 11 and 12 to 13".
function legTripsLabel(trips: readonly (readonly [number, number])[], otherWay = 0): string {
  const shown = trips.slice(0, TRIPS_LABEL_LIMIT).map(([from, to]) => `${from} to ${to}`)
  const more = trips.length - shown.length
  const list = more > 0 ? `${shown.join(', ')} and ${more} more` : naturalList(shown)
  return `${journeyTripsLabel(trips.length, otherWay)}: stop${trips.length === 1 ? '' : 's'} ${list}`
}

// Every trip between two discs at one zoom, whichever way it went.
interface DiscLeg {
  // The two discs (place indices), the leg's first trip running from `from` to `to`.
  from: number
  to: number
  trips: [number, number][]
  // Trips that went from `from` to `to`, and back.
  outward: number
  back: number
}

// One end of a leg named after the places its trips actually reach there: "Paris", "Paris ·
// Saint-Cloud", "Paris and 2 places nearby" (the disc's own place first when a trip reaches it).
function legEndName(anchor: MapPlace, names: readonly string[]): string {
  const ordered = names.includes(anchor.name) ? [anchor.name, ...names.filter((name) => name !== anchor.name)] : [...names]
  if (ordered.length <= 2) return ordered.join(' · ')
  return `${ordered[0]} and ${ordered.length - 1} places nearby`
}

// Mercator x and y of a position, the screen's own coordinates at zoom 0 (in worlds).
function mercator(position: readonly [number, number]): [number, number] {
  return [mercatorX(position[0]), mercatorY(position[1])]
}

// How close a point (in Mercator worlds) comes to a leg's runs, in Mercator worlds.
function distanceToRuns(target: readonly [number, number], runs: readonly (readonly (readonly [number, number])[])[]): number {
  let best = Infinity
  for (const run of runs) {
    for (let index = 0; index < run.length - 1; index += 1) {
      const [startX, startY] = mercator(run[index])
      const [endX, endY] = mercator(run[index + 1])
      let pointX = target[0]
      // The same side of the antimeridian as the segment.
      if (pointX - startX > 0.5) pointX -= 1
      else if (startX - pointX > 0.5) pointX += 1
      const segmentX = endX - startX
      const segmentY = endY - startY
      const lengthSquared = segmentX * segmentX + segmentY * segmentY
      const share = lengthSquared > 0 ? Math.max(0, Math.min(1, ((pointX - startX) * segmentX + (target[1] - startY) * segmentY) / lengthSquared)) : 0
      best = Math.min(best, Math.hypot(pointX - (startX + share * segmentX), target[1] - (startY + share * segmentY)))
    }
  }
  return best
}

// The arc for a leg between two places that keeps clearest of every other place with a stop
// (`others`): the usual bow to the right of travel unless a place lies on it, then the other
// side, or a little further, whichever passes that place by the most.
function clearLegArc(from: MapPlace, to: MapPlace, others: readonly MapPlace[]): [number, number][][] | null {
  const start = mercator(from.point)
  const end = mercator(to.point)
  const across = Math.abs(start[0] - end[0])
  const length = Math.hypot(Math.min(across, 1 - across), start[1] - end[1])
  const passed = others
    .filter((other) => other.id !== from.id && other.id !== to.id)
    .map((other) => mercator(other.point))
    .filter((position) => {
      const fromEnds = Math.min(Math.hypot(position[0] - start[0], position[1] - start[1]), Math.hypot(position[0] - end[0], position[1] - end[1]))
      return fromEnds > END_CLEARANCE_SHARE * length
    })
  let best: [number, number][][] | null = null
  let bestCost = Infinity
  LEG_BOWS.forEach((bow, index) => {
    if (index > 0 && passed.length === 0) return
    const runs = journeyLegArc(from.point, to.point, bow)
    if (!runs) return
    const crowding = passed.reduce((sum, position) => sum + Math.max(0, CLEARANCE_SHARE - distanceToRuns(position, runs) / length), 0)
    const cost = crowding + index * BOW_PREFERENCE
    if (cost < bestCost) {
      best = runs
      bestCost = cost
    }
  })
  return best
}

// Smooth return-arc geometry bowing cleanly away from the outbound chord: picks the bow
// side opposite the intermediate primary nodes' Mercator centroid so a closing return
// (e.g. Alexander's Indus -> Babylon return) sweeps smoothly around the outer/southern
// flank instead of cutting across the outbound forward arrows.
function returnLegArc(
  from: MapPlace,
  to: MapPlace,
  intermediates: readonly MapPlace[],
  others: readonly MapPlace[],
): [number, number][][] | null {
  const start = mercator(from.point)
  const end = mercator(to.point)
  let dx = end[0] - start[0]
  if (dx > 0.5) dx -= 1
  else if (dx < -0.5) dx += 1
  const dy = end[1] - start[1]
  const length = Math.hypot(dx, dy)

  // Determine which side of travel the intermediate primary nodes sit on (Mercator y grows
  // south, so the 2D cross product dx*(Cy - Sy) - dy*(Cx - Sx) is positive when C lies to
  // the right of travel, meaning we should bow left (-1) to curve cleanly away from C).
  let preferredSide: 1 | -1 = 1
  if (intermediates.length > 0 && length > 0) {
    let sumRelX = 0
    let sumRelY = 0
    for (const mid of intermediates) {
      const m = mercator(mid.point)
      let relX = m[0] - start[0]
      if (relX > 0.5) relX -= 1
      else if (relX < -0.5) relX += 1
      sumRelX += relX
      sumRelY += m[1] - start[1]
    }
    const avgRelX = sumRelX / intermediates.length
    const avgRelY = sumRelY / intermediates.length
    const cross = dx * avgRelY - dy * avgRelX
    preferredSide = cross >= 0 ? -1 : 1
  }

  const passed = others
    .filter((other) => other.id !== from.id && other.id !== to.id)
    .map((other) => mercator(other.point))
    .filter((position) => {
      const fromEnds = Math.min(
        Math.hypot(position[0] - start[0], position[1] - start[1]),
        Math.hypot(position[0] - end[0], position[1] - end[1]),
      )
      return fromEnds > END_CLEARANCE_SHARE * length
    })

  const candidateBows: readonly LegBow[] = [
    { side: preferredSide, share: 0.12 },
    { side: preferredSide, share: 0.18 },
    { side: preferredSide, share: 0.08 },
    { side: preferredSide === 1 ? -1 : 1, share: 0.12 },
  ]

  let best: [number, number][][] | null = null
  let bestCost = Infinity
  candidateBows.forEach((bow, index) => {
    const runs = journeyLegArc(from.point, to.point, bow)
    if (!runs) return
    const crowding = length > 0
      ? passed.reduce((sum, position) => sum + Math.max(0, CLEARANCE_SHARE - distanceToRuns(position, runs) / length), 0)
      : 0
    // Strongly prefer staying on `preferredSide` (away from the outbound corridor).
    const sidePenalty = bow.side === preferredSide ? 0 : 0.25
    const cost = crowding + sidePenalty + index * BOW_PREFERENCE
    if (cost < bestCost) {
      best = runs
      bestCost = cost
    }
  })
  return best
}

function legKey(first: number, second: number): string {
  return first < second ? `${first}|${second}` : `${second}|${first}`
}

function crossesBookBoundary(
  view: EnrichedJourneyView,
  from: EnrichedJourneyStop | undefined,
  to: EnrichedJourneyStop | undefined,
): boolean {
  if (!from || !to) return false
  if ((from.surfaceId ?? null) !== (to.surfaceId ?? null)) return true
  if ((from.worldId ?? null) !== (to.worldId ?? null)) return true
  if (!view.breakLinesAtBookBoundary) return false
  return Boolean(from.bookId && to.bookId && from.bookId !== to.bookId)
}

const PLANAR_MAP_SPAN_RAD = (120 * Math.PI) / 180

export function planarStopDistanceKm(
  from: readonly [number, number],
  to: readonly [number, number],
  unitScaleKm: number,
): number {
  return Math.hypot(to[0] - from[0], to[1] - from[1]) * unitScaleKm
}

function projectPlanarPoint(
  pointCoords: readonly [number, number],
  spatial: JourneySurfaceSpatial,
): [number, number] {
  const bounds = spatial.bounds ?? [0, 0, 1000, 1000]
  const [minX, minY, maxX, maxY] = bounds
  const width = Math.max(1e-9, maxX - minX)
  const height = Math.max(1e-9, maxY - minY)
  const scale = PLANAR_MAP_SPAN_RAD / Math.max(width, height)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const ySign = spatial.origin === 'top-left' ? -1 : 1
  const lng = Math.max(-175, Math.min(175, (((pointCoords[0] - cx) * scale) * 180) / Math.PI))
  const mercY = (pointCoords[1] - cy) * ySign * scale
  const lat = Math.max(-80, Math.min(80, ((2 * Math.atan(Math.exp(mercY)) - Math.PI / 2) * 180) / Math.PI))
  return [lng, lat]
}

// Smooth bowed planar arc between two planar points (in planar units, then projected into
// flat Mercator map space). Uses `unitScaleKm` to skip same-spot legs cleanly.
export function planarJourneyArc(
  from: readonly [number, number],
  to: readonly [number, number],
  spatial: JourneySurfaceSpatial,
  bow: LegBow = LEG_BOWS[0],
): [number, number][][] | null {
  if (!finitePoint(from) || !finitePoint(to)) return null
  const unitScaleKm = typeof spatial.unitScaleKm === 'number' && spatial.unitScaleKm > 0 ? spatial.unitScaleKm : 1
  const distKm = planarStopDistanceKm(from, to, unitScaleKm)
  if (distKm < SAME_SPOT_KM * Math.min(1, unitScaleKm)) return null
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const len = Math.hypot(dx, dy)
  if (len <= 1e-9) return null
  const nx = (dy / len) * bow.side
  const ny = (-dx / len) * bow.side
  const offset = len * bow.share
  const midX = (from[0] + to[0]) / 2 + nx * offset
  const midY = (from[1] + to[1]) / 2 + ny * offset
  const samples = 24
  const run: [number, number][] = []
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples
    const inv = 1 - t
    const x = inv * inv * from[0] + 2 * inv * t * midX + t * t * to[0]
    const y = inv * inv * from[1] + 2 * inv * t * midY + t * t * to[1]
    run.push(projectPlanarPoint([x, y], spatial))
  }
  return [run]
}

// Filters and projects a multi-surface journey onto the active surface for MapLibre rendering,
// preserving original stop numbers so markers match the full journey bar (e.g. Stops 1 & 2 on
// the sector chart, Stop 3 on the child planet) and never bridging legs across surfaces.
export function prepareJourneyForSurface(
  rawView: EnrichedJourneyView,
  options: Pick<JourneyMapOptions, 'activeSurfaceId' | 'defaultSurfaceId' | 'surfaceSpatial'>,
): {
  view: EnrichedJourneyView
  planarPointsByPlaceId: Map<string, readonly [number, number]> | null
  planarSpatial: JourneySurfaceSpatial | null
} {
  const activeSurfaceId = options.activeSurfaceId ?? null
  const defaultSurfaceId = options.defaultSurfaceId ?? 'earth-globe'
  const spatial = options.surfaceSpatial ?? null
  const isPlanar = spatial?.crs === 'planar-bounds'

  const hasMultiSurface = rawView.stops.some((stop) => Boolean(stop.surfaceId))
  const matchingStops = activeSurfaceId && hasMultiSurface
    ? rawView.stops.filter((stop) => (stop.surfaceId ?? defaultSurfaceId) === activeSurfaceId)
    : rawView.stops

  if (!isPlanar && matchingStops.length === rawView.stops.length) {
    return { view: rawView, planarPointsByPlaceId: null, planarSpatial: null }
  }

  const planarPointsByPlaceId = isPlanar ? new Map<string, readonly [number, number]>() : null
  const projectPlace = (place: JourneyPlace): JourneyPlace => {
    if (!isPlanar || !spatial) return place
    planarPointsByPlaceId?.set(place.id, place.point)
    return { ...place, point: projectPlanarPoint(place.point, spatial) }
  }

  const projectedStops: EnrichedJourneyStop[] = matchingStops.map((stop) => ({
    ...stop,
    place: stop.place ? projectPlace(stop.place) : null,
    cluster: stop.cluster.map(projectPlace),
    point: isPlanar && spatial ? projectPlanarPoint(stop.point, spatial) : stop.point,
  }))

  return {
    view: { ...rawView, stops: projectedStops },
    planarPointsByPlaceId,
    planarSpatial: isPlanar ? spatial : null,
  }
}

// Resolves the passage-preview popup headline and subtitle for a journey stop on a map disc.
// Whenever a clicked or selected stop's own place name differs from the disc's anchor place
// (e.g. selecting a folded nearby sub-stop in Simplified mode), the stop's own place name
// leads the popup title and the disc's anchor appears as quiet context in the subtitle so
// the popup headline, excerpt highlight, and map context never contradict each other.
export function resolveJourneyPreviewHeading(input: {
  previewTitle: string
  previewSubtitle: string | null
  stopPlaceLabel: string | null
  discName: string | null
  discPlaceName: string | null
  shared: boolean
  stopsLabel: string | null
}): { title: string; subtitle: string | null } {
  const stopPlace = input.stopPlaceLabel?.trim() || null
  const discName = input.discName?.trim() || null
  const discPlace = input.discPlaceName?.trim() || null
  const discAnchor = discPlace ?? discName
  const baseSubtitle = input.shared && input.stopsLabel
    ? input.stopsLabel
    : input.previewSubtitle ?? null

  if (stopPlace && discAnchor && stopPlace.toLowerCase() !== discAnchor.toLowerCase()) {
    const context = `Near ${discAnchor}`
    return {
      title: stopPlace,
      subtitle: baseSubtitle ? `${context} · ${baseSubtitle}` : context,
    }
  }

  return {
    title: (input.shared || input.previewSubtitle) && discName ? discName : input.previewTitle,
    subtitle: baseSubtitle,
  }
}

interface SimplifiedMapPlace extends MapPlace {
  primaryNumbers: number[]
  anchorStopNumber: number
  node: SimplifiedJourneyNode | null
}

function simplifiedJourneyMapData(view: EnrichedJourneyView, options: JourneyMapOptions): JourneyMapData {
  const simplified = simplifyJourneyGraph(view)
  const selected = options.selectedStop ?? null
  const selectedStop = selected !== null ? view.stops[selected - 1] ?? null : null
  const selectedAnnotation = selectedStop ? simplified.annotationByStop.get(selectedStop.number) ?? null : null
  const selectedPrimary = selectedAnnotation?.primaryNumber ?? null

  // When a primary node's anchor was legitimately upgraded from an approximate region (e.g.
  // Galilee -> Capernaum or Judea -> Jerusalem), click/hover on the disc should open the
  // earliest member stop that actually names `node.anchorPlace` rather than the earlier region.
  const anchorFirstStopForNode = (node: SimplifiedJourneyNode): number => {
    const anchorId = node.anchorPlace.id
    const matchesAnchor = (stopNumber: number): boolean => {
      const stop = view.stops[stopNumber - 1]
      if (!stop) return false
      if (stop.place) return stop.place.id === anchorId
      return stop.cluster.some((member) => member.id === anchorId)
    }
    if (matchesAnchor(node.anchorStopNumber)) return node.anchorStopNumber
    for (const stopNumber of node.memberStopNumbers) {
      if (matchesAnchor(stopNumber)) return stopNumber
    }
    return node.anchorStopNumber
  }

  const byId = new Map<string, SimplifiedMapPlace>()
  const nodeByPrimary = new Map<number, SimplifiedJourneyNode>()

  for (const node of simplified.nodes) {
    nodeByPrimary.set(node.primaryNumber, node)
    const place = node.anchorPlace
    if (!finitePoint(place.point)) continue
    const existing = byId.get(place.id)
    if (existing) {
      if (!existing.primaryNumbers.includes(node.primaryNumber)) existing.primaryNumbers.push(node.primaryNumber)
      existing.stops = sortedUnique([...existing.stops, ...node.memberStopNumbers])
      if (selectedPrimary === node.primaryNumber) existing.selected = true
    } else {
      byId.set(place.id, {
        id: place.id,
        name: place.name,
        point: place.point,
        approximate: place.precision === 'approximate',
        kind: place.kind,
        selected: selectedPrimary === node.primaryNumber,
        stops: [...node.memberStopNumbers],
        mentions: [],
        primaryNumbers: [node.primaryNumber],
        anchorStopNumber: anchorFirstStopForNode(node),
        node,
      })
    }
  }

  const places = [...byId.values()].filter((place) => finitePoint(place.point))
  const met = new Map(places.map((place, index) => [place.id, index]))
  places.sort((first, second) => (
    Number(second.selected) - Number(first.selected)
    || Number(second.stops.length > 0) - Number(first.stops.length > 0)
    || second.stops.length - first.stops.length
    || second.mentions.length - first.mentions.length
    || (first.primaryNumbers[0] ?? 0) - (second.primaryNumbers[0] ?? 0)
    || (met.get(first.id) ?? 0) - (met.get(second.id) ?? 0)
  ))

  const placeIndexByPrimary = new Map<number, number>()
  places.forEach((place, index) => {
    if (place.node) {
      placeIndexByPrimary.set(place.node.primaryNumber, index)
    } else if (place.stops.length > 0) {
      for (const primary of place.primaryNumbers) {
        if (!placeIndexByPrimary.has(primary)) placeIndexByPrimary.set(primary, index)
      }
    }
  })

  const tiers = groupingTiers(places, 'simplified', 0.25)
  const markers: JourneyMapFeature<JourneyPointGeometry>[] = []
  const lines: JourneyMapFeature<JourneyLineGeometry>[] = []
  const arrows: JourneyMapFeature<JourneyPointGeometry>[] = []
  const arcs = new Map<string, [number, number][][] | null>()
  let leg = 0

  // Partition primary nodes into contiguous book segments matching forward edges
  // (broken only at book boundaries when `breakLinesAtBookBoundary` is enabled).
  const forwardEdges = simplified.edges.filter((edge) => edge.edgeKind !== 'return')
  const returnEdges = simplified.edges.filter((edge) => edge.edgeKind === 'return')
  const directEdgeByPair = new Map<string, SimplifiedJourneyEdge>()
  for (const edge of forwardEdges) {
    directEdgeByPair.set(`${edge.fromPrimary}|${edge.toPrimary}`, edge)
  }
  const nodeSegments: SimplifiedJourneyNode[][] = []
  for (const node of simplified.nodes) {
    if (!placeIndexByPrimary.has(node.primaryNumber)) continue
    const current = nodeSegments[nodeSegments.length - 1]
    if (
      current
      && current.length > 0
      && directEdgeByPair.has(`${current[current.length - 1].primaryNumber}|${node.primaryNumber}`)
    ) {
      current.push(node)
    } else {
      nodeSegments.push([node])
    }
  }

  const selectedPlaceIndex = selectedPrimary !== null ? placeIndexByPrimary.get(selectedPrimary) : undefined

  for (const tier of tiers) {
    const zoomRange = { minZoom: tier.minZoom, maxZoom: tier.maxZoom }
    const groups = new Map<number, SimplifiedMapPlace[]>()
    places.forEach((place, index) => {
      const members = groups.get(tier.anchors[index])
      if (members) members.push(place)
      else groups.set(tier.anchors[index], [place])
    })

    for (const [anchorIndex, members] of groups) {
      const anchor = places[anchorIndex]
      const nums = sortedUnique(members.flatMap((member) => member.primaryNumbers))
      const stops = sortedUnique(members.flatMap(placeStops))
      const holdsSelection = selected !== null && members.some((member) => member.selected)
      const shownStops = holdsSelection && selected !== null ? sortedUnique([...stops, selected]) : stops
      if (nums.length === 0 || shownStops.length === 0) continue

      const firstPrimary = nums[0]
      const holder = holdsSelection ? members.filter((member) => member.selected) : members
      const captioned = (holdsSelection
        ? holder.find((member) => member === anchor) ?? holder[0]
        : members.find((member) => member === anchor && member.primaryNumbers.includes(firstPrimary))
          ?? members.find((member) => member.primaryNumbers.includes(firstPrimary)))
        ?? anchor

      const firstStop = holdsSelection && selected !== null
        ? selected
        : captioned.anchorStopNumber

      let markerLabel: string
      let markerBadge: string
      let markerCaption: string
      let markerStopsLabel: string

      if (nums.length === 1) {
        // Zero revisit badge bloat: a single primary node gets badge: '' and its anchor name.
        markerLabel = String(nums[0])
        markerBadge = ''
        markerCaption = captioned.name
        markerStopsLabel = shownStops.length === 1
          ? `Stop ${nums[0]}`
          : `Stop ${nums[0]} · ${shownStops.length} passages`
      } else {
        const contiguous = nums[nums.length - 1] - nums[0] === nums.length - 1
        markerLabel = String(nums[0])
        if (contiguous) {
          // Use ASCII hyphen `-` in MapLibre text layers (`badge` and `caption`) because
          // the bundled `OpenHistorical` PBF glyph set omits U+2013 en-dash.
          markerBadge = `-${nums[nums.length - 1]}`
          markerCaption = `${captioned.name} · ${nums[0]}-${nums[nums.length - 1]}`
          markerStopsLabel = shownStops.length > nums.length
            ? `Stops ${nums[0]}-${nums[nums.length - 1]} · ${shownStops.length} passages`
            : `Stops ${nums[0]}-${nums[nums.length - 1]}`
        } else {
          markerBadge = `+${nums.length - 1}`
          markerCaption = `${captioned.name} · ${nums.slice(0, 4).join(', ')}${nums.length > 4 ? ' …' : ''}`
          markerStopsLabel = shownStops.length > nums.length
            ? `${stopsLabel(nums, 'Stop')} · ${shownStops.length} passages`
            : stopsLabel(nums, 'Stop')
        }
      }

      const weight = Math.min(3, Math.max(1, Math.round(Math.log2(shownStops.length + 1) * 10) / 10))
      markers.push({
        type: 'Feature',
        id: `journey-marker:${tier.minZoom}:${anchor.id}`,
        geometry: point(anchor.point),
        properties: {
          marker: anchor.id,
          label: markerLabel,
          badge: markerBadge,
          count: shownStops.length,
          stops: `,${shownStops.join(',')},`,
          firstStop,
          name: groupName(captioned, members),
          placeName: captioned.name,
          caption: markerCaption,
          stopsLabel: markerStopsLabel,
          selected: holdsSelection,
          approximate: captioned.approximate,
          markerStyle: captioned.approximate ? 'approximate' : 'exact',
          weight,
          ...zoomRange,
        },
      })
    }

    if (!options.showLines || simplified.edges.length === 0) continue

    const selectedDisc = selectedStop !== null
      ? (selectedPlaceIndex !== undefined ? tier.anchors[selectedPlaceIndex] : -1)
      : null
    if (selectedStop !== null && selectedDisc === -1) continue

    // Index direct simplified.edges by their zoom-level (fromDisc -> toDisc) pair so that
    // at z >= arrZoom (1:1 disc mapping) every disc leg carries its exact k -> k+1 edge,
    // while at coarse zooms z < arrZoom where discs collapse, walking each book segment's
    // discs in strict first-discovery order builds a clean single linear disc chain with
    // ZERO dead ends, ZERO multi-outgoing hubs, ZERO back-arrows, and ZERO ⇄ pairs!
    const directEdgesByDiscDir = new Map<string, SimplifiedJourneyEdge[]>()
    for (const edge of forwardEdges) {
      const fromPlaceIdx = placeIndexByPrimary.get(edge.fromPrimary)
      const toPlaceIdx = placeIndexByPrimary.get(edge.toPrimary)
      if (fromPlaceIdx === undefined || toPlaceIdx === undefined) continue
      const fromDisc = tier.anchors[fromPlaceIdx]
      const toDisc = tier.anchors[toPlaceIdx]
      if (fromDisc === toDisc) continue
      const dirKey = `${fromDisc}>${toDisc}`
      const bucket = directEdgesByDiscDir.get(dirKey)
      if (bucket) bucket.push(edge)
      else directEdgesByDiscDir.set(dirKey, [edge])
    }

    const emittedUndirected = new Set<string>()

    for (const segment of nodeSegments) {
      if (segment.length < 2) continue
      interface DiscChainEntry {
        disc: number
        firstNode: SimplifiedJourneyNode
        lastNode: SimplifiedJourneyNode
      }
      const discOrder: DiscChainEntry[] = []
      const entryByDisc = new Map<number, DiscChainEntry>()
      for (const node of segment) {
        const placeIdx = placeIndexByPrimary.get(node.primaryNumber)
        if (placeIdx === undefined) continue
        const disc = tier.anchors[placeIdx]
        const existing = entryByDisc.get(disc)
        if (existing) {
          existing.lastNode = node
        } else {
          const entry: DiscChainEntry = { disc, firstNode: node, lastNode: node }
          entryByDisc.set(disc, entry)
          discOrder.push(entry)
        }
      }

      for (let step = 0; step < discOrder.length - 1; step += 1) {
        const fromEntry = discOrder[step]
        const toEntry = discOrder[step + 1]
        const fromDisc = fromEntry.disc
        const toDisc = toEntry.disc
        if (fromDisc === toDisc) continue
        if (selectedDisc !== null && fromDisc !== selectedDisc && toDisc !== selectedDisc) continue

        const undirectedKey = legKey(fromDisc, toDisc)
        if (emittedUndirected.has(undirectedKey)) continue
        emittedUndirected.add(undirectedKey)

        const fromPlace = places[fromDisc]
        const toPlace = places[toDisc]
        const maxZoom = selectedStop
          ? tier.maxZoom
          : Math.min(tier.maxZoom, lastZoomFitting(fromPlace.point, toPlace.point) + 1)
        if (maxZoom <= tier.minZoom) continue

        const arcKey = `${fromPlace.id}>${toPlace.id}`
        if (!arcs.has(arcKey)) arcs.set(arcKey, clearLegArc(fromPlace, toPlace, places))
        const runs = arcs.get(arcKey) ?? null
        if (!runs) continue

        const keptEdges = directEdgesByDiscDir.get(`${fromDisc}>${toDisc}`) ?? []
        const trips: [number, number][] = keptEdges.length > 0
          ? keptEdges
            .flatMap((edge) => edge.trips.map(([from, to]): [number, number] => [from, to]))
            .sort((first, second) => first[0] - second[0])
          : [[fromEntry.lastNode.anchorStopNumber, toEntry.firstNode.anchorStopNumber]]
        if (trips.length === 0) continue

        const fromNames: string[] = []
        const toNames: string[] = []
        if (keptEdges.length > 0) {
          for (const edge of keptEdges) {
            const fromName = nodeByPrimary.get(edge.fromPrimary)?.anchorPlace.name
            const toName = nodeByPrimary.get(edge.toPrimary)?.anchorPlace.name
            if (fromName && !fromNames.includes(fromName)) fromNames.push(fromName)
            if (toName && !toNames.includes(toName)) toNames.push(toName)
          }
        } else {
          fromNames.push(fromEntry.firstNode.anchorPlace.name)
          toNames.push(toEntry.firstNode.anchorPlace.name)
        }
        const roadName = journeyLegName(legEndName(fromPlace, fromNames), legEndName(toPlace, toNames), false)
        const tripsLabel = legTripsLabel(trips, 0)

        leg += 1
        const properties = {
          leg,
          kind: 'forward',
          fromStop: trips[0][0],
          toStop: trips[0][1],
          count: trips.length,
          both: false,
          name: roadName,
          tripsLabel,
          minZoom: tier.minZoom,
          maxZoom,
        }
        runs.forEach((run, runIndex) => {
          lines.push({
            type: 'Feature',
            id: `journey-leg:${leg}:${runIndex}`,
            geometry: { type: 'LineString', coordinates: run },
            properties,
          })
        })
        const pushArrow = (
          arrow: { position: readonly [number, number]; bearing: number } | null,
          minZoom: number,
          arrowMaxZoom: number,
        ) => {
          if (!arrow) return
          arrows.push({
            type: 'Feature',
            id: `journey-arrow:${leg}:${minZoom}`,
            geometry: point(arrow.position),
            properties: { ...properties, minZoom, maxZoom: arrowMaxZoom, bearing: arrow.bearing },
          })
        }
        if (!selectedStop) {
          pushArrow(legArrow(runs), tier.minZoom, maxZoom)
          continue
        }
        const towardSelection = places.some((place, index) => place.selected && tier.anchors[index] === toDisc)
        for (let zoom = tier.minZoom; zoom < maxZoom; zoom += 1) {
          pushArrow(legArrowNear(runs, SELECTED_ARROW_PX, zoom, towardSelection), zoom, Math.min(maxZoom, zoom + 1))
        }
      }
    }

    // Genuine closing return arcs (M ⇢ R): smooth dashed return curve bowing cleanly away
    // from the intermediate outbound primary nodes, never opposing an already-drawn disc leg.
    for (const edge of returnEdges) {
      const fromPlaceIdx = placeIndexByPrimary.get(edge.fromPrimary)
      const toPlaceIdx = placeIndexByPrimary.get(edge.toPrimary)
      if (fromPlaceIdx === undefined || toPlaceIdx === undefined) continue
      const fromDisc = tier.anchors[fromPlaceIdx]
      const toDisc = tier.anchors[toPlaceIdx]
      if (fromDisc === toDisc) continue
      if (selectedDisc !== null && fromDisc !== selectedDisc && toDisc !== selectedDisc) continue

      const undirectedKey = legKey(fromDisc, toDisc)
      if (emittedUndirected.has(undirectedKey)) continue
      emittedUndirected.add(undirectedKey)

      const fromPlace = places[fromDisc]
      const toPlace = places[toDisc]
      const maxZoom = selectedStop
        ? tier.maxZoom
        : Math.min(tier.maxZoom, lastZoomFitting(fromPlace.point, toPlace.point) + 1)
      if (maxZoom <= tier.minZoom) continue

      const intermediatePlaces: MapPlace[] = []
      for (const node of simplified.nodes) {
        if (node.primaryNumber > edge.toPrimary && node.primaryNumber < edge.fromPrimary) {
          const midIdx = placeIndexByPrimary.get(node.primaryNumber)
          if (midIdx !== undefined) intermediatePlaces.push(places[midIdx])
        }
      }
      const arcKey = `return:${fromPlace.id}>${toPlace.id}:${edge.fromPrimary}>${edge.toPrimary}`
      if (!arcs.has(arcKey)) arcs.set(arcKey, returnLegArc(fromPlace, toPlace, intermediatePlaces, places))
      const runs = arcs.get(arcKey) ?? null
      if (!runs) continue

      const fromNode = nodeByPrimary.get(edge.fromPrimary)
      const toNode = nodeByPrimary.get(edge.toPrimary)
      const fromName = fromNode?.anchorPlace.name ?? fromPlace.name
      const toName = toNode?.anchorPlace.name ?? toPlace.name
      const fromStop = edge.trips[0]?.[0] ?? fromPlace.anchorStopNumber
      const toStop = edge.trips[0]?.[1] ?? toPlace.anchorStopNumber
      const roadName = journeyLegName(fromName, toName, false)
      const tripsLabel = `Return journey: ${fromName} to ${toName}`

      leg += 1
      const properties = {
        leg,
        kind: 'return',
        fromStop,
        toStop,
        count: 1,
        both: false,
        name: roadName,
        tripsLabel,
        minZoom: tier.minZoom,
        maxZoom,
      }
      runs.forEach((run, runIndex) => {
        lines.push({
          type: 'Feature',
          id: `journey-leg:${leg}:${runIndex}`,
          geometry: { type: 'LineString', coordinates: run },
          properties,
        })
      })
      const pushArrow = (
        arrow: { position: readonly [number, number]; bearing: number } | null,
        minZoom: number,
        arrowMaxZoom: number,
      ) => {
        if (!arrow) return
        arrows.push({
          type: 'Feature',
          id: `journey-arrow:${leg}:${minZoom}`,
          geometry: point(arrow.position),
          properties: { ...properties, minZoom, maxZoom: arrowMaxZoom, bearing: arrow.bearing },
        })
      }
      if (!selectedStop) {
        pushArrow(legArrow(runs), tier.minZoom, maxZoom)
        continue
      }
      const towardSelection = places.some((place, index) => place.selected && tier.anchors[index] === toDisc)
      for (let zoom = tier.minZoom; zoom < maxZoom; zoom += 1) {
        pushArrow(legArrowNear(runs, SELECTED_ARROW_PX, zoom, towardSelection), zoom, Math.min(maxZoom, zoom + 1))
      }
    }
  }

  return {
    markers: { type: 'FeatureCollection', features: markers },
    lines: { type: 'FeatureCollection', features: lines },
    arrows: { type: 'FeatureCollection', features: arrows },
    bounds: journeyBounds(places.map((place) => place.point)),
  }
}

export function journeyMapData(rawView: EnrichedJourneyView, options: JourneyMapOptions): JourneyMapData {
  const presenceFilter: JourneyPresenceFilter = options.presenceFilter ?? 'all'
  const mode: JourneyViewMode = options.mode ?? 'stops'
  const graphMode: JourneyGraphMode = options.graphMode ?? 'full'
  const placesMode = mode === 'places'
  const presenceView = presenceFilter === 'present' ? filterJourneyByPresence(rawView, 'present') : rawView
  const surfacePrep = prepareJourneyForSurface(presenceView, options)
  const view = surfacePrep.view
  const isCrossSurfaceSubset = surfacePrep.view.stops.length !== presenceView.stops.length
  if (graphMode === 'simplified' && !placesMode && !isCrossSurfaceSubset && !surfacePrep.planarSpatial) {
    return simplifiedJourneyMapData(view, options)
  }
  const selected = options.selectedStop ?? null
  const selectedStop = selected !== null ? view.stops.find((stop) => stop.number === selected) ?? null : null
  const places = journeyMapPlaces(view, selectedStop)
  const placeIndex = new Map(places.map((place, index) => [place.id, index]))
  const tiers = groupingTiers(places, placesMode ? 'places' : 'stops')
  // The two places (indices into `places`) each trip of the route runs between, by the stop
  // number it leaves from: undefined when it is not drawn (a cluster that is not selected,
  // two clusters in a row, a book or surface boundary) or stays at one place.
  const tripEndsByStopNumber = new Map<number, [number, number]>()
  const nextStopNumberByFrom = new Map<number, number>()
  for (let index = 0; index < view.stops.length - 1; index += 1) {
    const fromStop = view.stops[index]
    const toStop = view.stops[index + 1]
    // On a surface-filtered multi-surface subset, only bridge consecutive original stops (k -> k+1)
    // so stops separated by an off-surface excursion never draw a phantom jump arc.
    if (isCrossSurfaceSubset && toStop.number !== fromStop.number + 1) continue
    if (crossesBookBoundary(view, fromStop, toStop)) continue
    const ends = clusterTripPlaces(fromStop, toStop, selected)
    const first = ends ? placeIndex.get(ends[0].id) : undefined
    const second = ends ? placeIndex.get(ends[1].id) : undefined
    if (first !== undefined && second !== undefined && first !== second) {
      tripEndsByStopNumber.set(fromStop.number, [first, second])
      nextStopNumberByFrom.set(fromStop.number, toStop.number)
    }
  }
  const endsOf = (fromStop: number) => tripEndsByStopNumber.get(fromStop)
  // Every trip of the route between two different places, by the pair of places either way.
  const placePairKey = (fromStop: number) => {
    const ends = endsOf(fromStop)
    return ends ? legKey(ends[0], ends[1]) : ''
  }
  const placePairTrips = new Map<string, [number, number][]>()
  for (const [fromStopNumber] of tripEndsByStopNumber) {
    const toStopNumber = nextStopNumberByFrom.get(fromStopNumber) ?? fromStopNumber + 1
    const key = placePairKey(fromStopNumber)
    const trips = placePairTrips.get(key) ?? []
    trips.push([fromStopNumber, toStopNumber])
    placePairTrips.set(key, trips)
  }
  // Every trip of the route between the same two places as any of `trips`, in route order.
  const tripsBetweenPlacesOf = (trips: readonly [number, number][]): [number, number][] => {
    const keys = new Set(trips.map(([fromStop]) => placePairKey(fromStop)))
    return [...keys].flatMap((key) => placePairTrips.get(key) ?? []).sort((first, second) => first[0] - second[0])
  }

  const computeArc = (fromPlace: MapPlace, toPlace: MapPlace): [number, number][][] | null => {
    if (surfacePrep.planarSpatial && surfacePrep.planarPointsByPlaceId) {
      const pFrom = surfacePrep.planarPointsByPlaceId.get(fromPlace.id)
      const pTo = surfacePrep.planarPointsByPlaceId.get(toPlace.id)
      if (pFrom && pTo) {
        return planarJourneyArc(pFrom, pTo, surfacePrep.planarSpatial, LEG_BOWS[0])
      }
    }
    return clearLegArc(fromPlace, toPlace, places)
  }

  const markers: JourneyMapFeature<JourneyPointGeometry>[] = []
  const lines: JourneyMapFeature<JourneyLineGeometry>[] = []
  const arrows: JourneyMapFeature<JourneyPointGeometry>[] = []
  const arcs = new Map<string, [number, number][][] | null>()
  let leg = 0

  for (const tier of tiers) {
    const zoomRange = { minZoom: tier.minZoom, maxZoom: tier.maxZoom }
    const groups = new Map<number, MapPlace[]>()
    places.forEach((place, index) => {
      const members = groups.get(tier.anchors[index])
      if (members) members.push(place)
      else groups.set(tier.anchors[index], [place])
    })

    for (const [anchorIndex, members] of groups) {
      const anchor = places[anchorIndex]
      const stops = sortedUnique(members.flatMap(placeStops))
      const holdsSelection = selected !== null && members.some((member) => member.selected)
      const shown = holdsSelection ? selected : stops[0]
      if (shown === undefined) continue
      const shownStops = sortedUnique([...stops, shown])
      const others = shownStops.length - 1
      // The disc is captioned and named after the place of the stop its number shows (the disc
      // itself sits at the busiest place it holds).
      const holder = (holdsSelection ? members.filter((member) => member.selected) : members)
      const captioned = holder.find((member) => member === anchor && placeStops(member).includes(shown))
        ?? holder.find((member) => placeStops(member).includes(shown))
        ?? anchor
      const markerLabel = placesMode
        ? String(shownStops.length)
        : String(shown)
      const markerBadge = placesMode
        ? (members.length > 1 ? `+${members.length - 1}` : '')
        : (others > 0 ? `+${others}` : '')
      const markerCaption = placesMode
        ? captioned.name
        : presenceFilter === 'present' && shownStops.length > 3
          ? captioned.name
          : shownStops.length > 1
            ? `${captioned.name} · ${shownStops.slice(0, 4).join(', ')}${shownStops.length > 4 ? ' …' : ''}`
            : captioned.name
      const markerStopsLabel = placesMode
        ? `${shownStops.length.toLocaleString('en-US')} ${shownStops.length === 1 ? 'mention' : 'mentions'}`
        : stopsLabel(shownStops, 'Stop')
      const weight = Math.min(3, Math.max(1, Math.round(Math.log2(shownStops.length + 1) * 10) / 10))
      markers.push({
        type: 'Feature',
        id: `journey-marker:${tier.minZoom}:${anchor.id}`,
        geometry: point(anchor.point),
        properties: {
          marker: anchor.id,
          label: markerLabel,
          badge: markerBadge,
          count: shownStops.length,
          stops: `,${shownStops.join(',')},`,
          firstStop: shown,
          name: groupName(captioned, members),
          placeName: captioned.name,
          // In Places mode keep captions calm (just the place name); in Stops mode list stop
          // numbers so legs can be read against the numbers ("Midian · 1, 4, 7 …").
          caption: markerCaption,
          stopsLabel: markerStopsLabel,
          selected: holdsSelection,
          approximate: captioned.approximate,
          markerStyle: captioned.approximate ? 'approximate' : 'exact',
          weight,
          ...zoomRange,
        },
      })
    }

    if (!options.showLines || placesMode) continue
    // The discs a trip (by the stop it leaves from) runs between at this zoom.
    const discsOf = (fromStop: number): [number, number] | undefined => {
      const ends = endsOf(fromStop)
      return ends ? [tier.anchors[ends[0]], tier.anchors[ends[1]]] : undefined
    }
    // Every trip of the whole route between two different discs, one entry per pair of discs.
    const legs = new Map<string, DiscLeg>()
    for (const [fromStopNumber] of tripEndsByStopNumber) {
      const discs = discsOf(fromStopNumber)
      if (!discs || discs[0] === discs[1]) continue
      const [fromDisc, toDisc] = discs
      const key = legKey(fromDisc, toDisc)
      let entry = legs.get(key)
      if (!entry) {
        entry = { from: fromDisc, to: toDisc, trips: [], outward: 0, back: 0 }
        legs.set(key, entry)
      }
      entry.trips.push([fromStopNumber, nextStopNumberByFrom.get(fromStopNumber) ?? fromStopNumber + 1])
      if (fromDisc === entry.from) entry.outward += 1
      else entry.back += 1
    }
    // What the hover card says about a road drawn from one disc to another: named after the
    // places its trips actually join at each end, "⇄" when it is drawn both ways, and how often
    // it is travelled (for a road drawn one way, how often of those the other way).
    const describeRoad = (trips: readonly [number, number][], fromDisc: number, toDisc: number, both: boolean) => {
      const fromNames: string[] = []
      const toNames: string[] = []
      let otherWay = 0
      for (const [fromStop] of trips) {
        const ends = endsOf(fromStop)
        if (!ends) continue
        const outward = tier.anchors[ends[0]] === fromDisc
        if (!outward) otherWay += 1
        const [atFrom, atTo] = outward ? ends : [ends[1], ends[0]]
        if (!fromNames.includes(places[atFrom].name)) fromNames.push(places[atFrom].name)
        if (!toNames.includes(places[atTo].name)) toNames.push(places[atTo].name)
      }
      return {
        name: journeyLegName(legEndName(places[fromDisc], fromNames), legEndName(places[toDisc], toNames), both),
        count: trips.length,
        tripsLabel: legTripsLabel(trips, both ? 0 : otherWay),
      }
    }

    // What is drawn: every leg, or with a stop selected only the trips into and out of it.
    const drawn = new Map<string, { from: number; to: number; trips: [number, number][] }>()
    const draw = (fromStopNumber: number) => {
      const discs = fromStopNumber >= 1 ? discsOf(fromStopNumber) : undefined
      if (!discs || discs[0] === discs[1]) return
      const [fromDisc, toDisc] = discs
      const key = legKey(fromDisc, toDisc)
      const toStopNumber = nextStopNumberByFrom.get(fromStopNumber) ?? fromStopNumber + 1
      const entry = drawn.get(key)
      if (entry) entry.trips.push([fromStopNumber, toStopNumber])
      else drawn.set(key, { from: fromDisc, to: toDisc, trips: [[fromStopNumber, toStopNumber]] })
    }
    if (selectedStop) {
      draw(selectedStop.number - 1)
      draw(selectedStop.number)
    } else {
      for (const [key, entry] of legs) drawn.set(key, { from: entry.from, to: entry.to, trips: entry.trips })
    }

    for (const [key, travelled] of drawn) {
      const route = legs.get(key)
      if (!route) continue
      const fromPlace = places[travelled.from]
      const toPlace = places[travelled.to]
      // A selected stop's ways in and out are drawn however long they are on screen.
      const maxZoom = selectedStop ? tier.maxZoom : Math.min(tier.maxZoom, lastZoomFitting(fromPlace.point, toPlace.point) + 1)
      if (maxZoom <= tier.minZoom) continue
      // One arc per pair of places, bowed the way the route first travels it, so the line looks
      // the same whichever trip is drawn on it; a trip the other way runs on it reversed.
      const routeFrom = places[route.from]
      const routeTo = places[route.to]
      const arcKey = `${routeFrom.id}>${routeTo.id}`
      // What a leg bows round: every place drawn, whatever is selected, so a line keeps its
      // shape from stop to stop.
      if (!arcs.has(arcKey)) arcs.set(arcKey, computeArc(routeFrom, routeTo))
      const arc = arcs.get(arcKey) ?? null
      if (!arc) continue
      const forward = travelled.from === route.from
      const runs = forward ? arc : reversedRuns(arc)
      const both = travelled.trips.some(([fromStop]) => discsOf(fromStop)?.[0] === travelled.from)
        && travelled.trips.some(([fromStop]) => discsOf(fromStop)?.[0] === travelled.to)
      const bothWays = selectedStop ? both : route.outward > 0 && route.back > 0
      // At a selected stop the card, like the list, speaks of the very places the drawn trips
      // join (every trip of the route between them), named the way the line is drawn;
      // otherwise of every trip between the discs.
      const road = describeRoad(selectedStop ? tripsBetweenPlacesOf(travelled.trips) : route.trips, travelled.from, travelled.to, bothWays)
      leg += 1
      const properties = {
        leg,
        kind: 'forward',
        fromStop: travelled.trips[0][0],
        toStop: travelled.trips[0][1],
        count: road.count,
        both: bothWays,
        name: road.name,
        tripsLabel: road.tripsLabel,
        minZoom: tier.minZoom,
        maxZoom,
      }
      runs.forEach((run, runIndex) => {
        lines.push({ type: 'Feature', id: `journey-leg:${leg}:${runIndex}`, geometry: { type: 'LineString', coordinates: run }, properties })
      })
      const pushArrow = (arrow: { position: readonly [number, number]; bearing: number } | null, minZoom: number, arrowMaxZoom: number) => {
        if (!arrow) return
        arrows.push({
          type: 'Feature',
          id: `journey-arrow:${leg}:${minZoom}`,
          geometry: point(arrow.position),
          properties: { ...properties, minZoom, maxZoom: arrowMaxZoom, bearing: arrow.bearing },
        })
      }
      if (!selectedStop) {
        pushArrow(legArrow(runs), tier.minZoom, maxZoom)
        continue
      }
      // With a stop chosen its arrows sit close to it, where the reader is looking, even when
      // the far end of a leg is off the screen: placed afresh for each whole zoom, since the
      // same stretch of screen is a shorter piece of the leg at every step in.
      const towardSelection = places.some((place, index) => place.selected && tier.anchors[index] === travelled.to)
      for (let zoom = tier.minZoom; zoom < maxZoom; zoom += 1) {
        pushArrow(legArrowNear(runs, SELECTED_ARROW_PX, zoom, towardSelection), zoom, zoom + 1)
      }
    }
  }

  return {
    markers: { type: 'FeatureCollection', features: markers },
    lines: { type: 'FeatureCollection', features: lines },
    arrows: { type: 'FeatureCollection', features: arrows },
    bounds: journeyBounds(arrivalPoints(view)),
  }
}

// The features of one collection the map draws at a zoom.
export function journeyFeaturesAtZoom<Geometry>(collection: JourneyMapCollection<Geometry>, zoom: number): JourneyMapFeature<Geometry>[] {
  return collection.features.filter((feature) => (
    Number(feature.properties.minZoom) <= zoom && zoom < Number(feature.properties.maxZoom)
  ))
}

// The whole zoom whose features the map shows at a camera zoom: the one it has reached.
export function journeyTierZoom(zoom: number): number {
  return Math.max(0, Math.min(BEYOND_MAXIMUM_ZOOM - 1, Math.floor(zoom)))
}

// Quarter-step zoom tier used when slicing fractional-tier simplified journey groupings
// (exact equivalent of `journeyTierZoom` for integer-tier Full mode collections).
export function journeyQuarterZoom(zoom: number): number {
  return Math.max(0, Math.min(BEYOND_MAXIMUM_ZOOM - 0.25, Math.floor(zoom * 4) / 4))
}

export type JourneyMapTier = Omit<JourneyMapData, 'bounds'>

function featuresAtTier<Geometry>(collection: JourneyMapCollection<Geometry>, tier: number): JourneyMapCollection<Geometry> {
  return { type: 'FeatureCollection', features: journeyFeaturesAtZoom(collection, tier) }
}

// Everything drawn at one zoom step, ready for the map's sources. The map picks the tier from
// its own camera zoom rather than leaving it to each tile: tiles toward the edges of a wide
// canvas load a zoom lower than the middle, and would otherwise draw the coarser grouping
// beside the finer one, breaking lines at the tile seam.
export function journeyMapAtZoom(data: JourneyMapData, zoom: number): JourneyMapTier {
  const tier = journeyQuarterZoom(zoom)
  return {
    markers: featuresAtTier(data.markers, tier),
    lines: featuresAtTier(data.lines, tier),
    arrows: featuresAtTier(data.arrows, tier),
  }
}

// True when at least one line can be drawn: two consecutive single-place stops at different
// spots, or a several-place passage beside a single-place stop whose closest place is elsewhere
// (drawn while that passage is selected). Without one, the Lines control would change nothing,
// so the panel leaves it out.
export function journeyHasLines(view: EnrichedJourneyView, options?: { graphMode?: JourneyGraphMode }): boolean {
  if (options?.graphMode === 'simplified') {
    const simplified = simplifyJourneyGraph(view)
    const nodeByPrimary = new Map(simplified.nodes.map((node) => [node.primaryNumber, node]))
    for (const edge of simplified.edges) {
      const from = nodeByPrimary.get(edge.fromPrimary)
      const to = nodeByPrimary.get(edge.toPrimary)
      if (from && to && journeyLegArc(from.anchorPlace.point, to.anchorPlace.point)) return true
    }
    return false
  }
  for (let index = 0; index < view.stops.length - 1; index += 1) {
    const from = view.stops[index]
    const to = view.stops[index + 1]
    if (crossesBookBoundary(view, from, to)) continue
    const ends = clusterTripPlaces(from, to, from.place ? to.number : from.number)
    if (ends && journeyLegArc(ends[0].point, ends[1].point)) return true
  }
  return false
}

export interface JourneyRouteStep {
  stop: number
  // The stop's place, or "Several places" for a passage that names more than one.
  name: string
}

export interface JourneyRouteLeg {
  // "Paris → The Luxembourg", as the map draws it at the stop ("⇄" when the stop's way in and
  // way out run along the same road).
  name: string
  // How often the whole route travels between these two places, both ways together.
  trips: number
  // Of those, how often against the way it is named (0 for a road named "⇄").
  otherWay: number
}

// The stop before and after a stop, and the legs into and out of it that the map draws when
// it is selected, each with how often the route travels it: the list's words for the lines.
export interface JourneyStopRoute {
  previous: JourneyRouteStep | null
  next: JourneyRouteStep | null
  legs: JourneyRouteLeg[]
}

export function journeyStopRoute(
  view: EnrichedJourneyView,
  stopNumber: number,
  options?: { graphMode?: JourneyGraphMode },
): JourneyStopRoute | null {
  const stop = view.stops[stopNumber - 1]
  if (!stop) return null
  if (options?.graphMode === 'simplified') {
    const simplified = simplifyJourneyGraph(view)
    const annotation = simplified.annotationByStop.get(stopNumber)
    if (!annotation) return null
    const primaryNumber = annotation.primaryNumber
    const nodeByPrimary = new Map(simplified.nodes.map((node) => [node.primaryNumber, node]))
    // Strict linear chain: at most one incoming forward edge (k-1 -> k) and one outgoing
    // forward edge (k -> k+1); closing return arcs stay visually distinct without looping Prev/Next.
    const incoming = simplified.edges.find((edge) => edge.edgeKind !== 'return' && edge.toPrimary === primaryNumber)
    const outgoing = simplified.edges.find((edge) => edge.edgeKind !== 'return' && edge.fromPrimary === primaryNumber)
    const prevNode = incoming ? nodeByPrimary.get(incoming.fromPrimary) : undefined
    const nextNode = outgoing ? nodeByPrimary.get(outgoing.toPrimary) : undefined
    const legs: JourneyRouteLeg[] = []
    for (const edge of [incoming, outgoing]) {
      if (!edge) continue
      const fromNode = nodeByPrimary.get(edge.fromPrimary)
      const toNode = nodeByPrimary.get(edge.toPrimary)
      if (!fromNode || !toNode) continue
      if (!journeyLegArc(fromNode.anchorPlace.point, toNode.anchorPlace.point)) continue
      legs.push({
        name: journeyLegName(fromNode.anchorPlace.name, toNode.anchorPlace.name, false),
        trips: edge.trips.length,
        otherWay: 0,
      })
    }
    return {
      previous: prevNode ? { stop: prevNode.anchorStopNumber, name: prevNode.anchorPlace.name } : null,
      next: nextNode ? { stop: nextNode.anchorStopNumber, name: nextNode.anchorPlace.name } : null,
      legs,
    }
  }
  const step = (candidate: JourneyStop | undefined): JourneyRouteStep | null => (
    candidate ? { stop: candidate.number, name: candidate.place?.name ?? 'Several places' } : null
  )
  const previous = view.stops[stopNumber - 2]
  const next = view.stops[stopNumber]
  const pairKey = (first: JourneyPlace, second: JourneyPlace) => (first.id < second.id ? `${first.id}|${second.id}` : `${second.id}|${first.id}`)
  // How often the route travels between two places, whichever way, with this stop selected, and
  // how often of those from each of them.
  const trips = new Map<string, number>()
  const leaving = new Map<string, number>()
  for (let index = 0; index < view.stops.length - 1; index += 1) {
    if (crossesBookBoundary(view, view.stops[index], view.stops[index + 1])) continue
    const ends = clusterTripPlaces(view.stops[index], view.stops[index + 1], stopNumber)
    if (!ends || ends[0].id === ends[1].id) continue
    const key = pairKey(ends[0], ends[1])
    trips.set(key, (trips.get(key) ?? 0) + 1)
    leaving.set(`${key}>${ends[0].id}`, (leaving.get(`${key}>${ends[0].id}`) ?? 0) + 1)
  }
  // The roads drawn at this stop: its way in and its way out, one road when both run between
  // the same two places (then drawn both ways).
  const drawn: { key: string; from: JourneyPlace; to: JourneyPlace; both: boolean }[] = []
  for (const [from, to] of [[previous, stop], [stop, next]] as const) {
    if (crossesBookBoundary(view, from, to)) continue
    const ends = from && to ? clusterTripPlaces(from, to, stopNumber) : null
    if (!ends || !journeyLegArc(ends[0].point, ends[1].point)) continue
    const key = pairKey(ends[0], ends[1])
    const same = drawn.find((road) => road.key === key)
    if (same) same.both = same.both || same.from.id !== ends[0].id
    else drawn.push({ key, from: ends[0], to: ends[1], both: false })
  }
  const legs = drawn.flatMap((road): JourneyRouteLeg[] => {
    const count = trips.get(road.key)
    const otherWay = road.both ? 0 : leaving.get(`${road.key}>${road.to.id}`) ?? 0
    return count ? [{ name: journeyLegName(road.from.name, road.to.name, road.both), trips: count, otherWay }] : []
  })
  return { previous: step(previous), next: step(next), legs }
}

function longestRun(runs: readonly (readonly (readonly [number, number])[])[]): readonly (readonly [number, number])[] {
  return runs.reduce<readonly (readonly [number, number])[]>((best, run) => (run.length > best.length ? run : best), [])
}

// A leg's runs travelled the other way: the last run first, each run end to start.
function reversedRuns(runs: readonly (readonly (readonly [number, number])[])[]): [number, number][][] {
  return [...runs].reverse().map((run) => [...run].reverse().map((position): [number, number] => [position[0], position[1]]))
}

// The arrow for one line: `share` of the way along its longest run (the middle by default),
// rotated to the direction of travel there. Mercator y grows southward, hence atan2(dx, -dy).
export function legArrow(runs: readonly (readonly (readonly [number, number])[])[], share = 0.5): { position: readonly [number, number]; bearing: number } | null {
  const longest = longestRun(runs)
  if (longest.length < 2) return null
  const middle = Math.min(longest.length - 1, Math.max(1, Math.floor(longest.length * share)))
  const before = longest[middle - 1]
  const after = longest[middle]
  const fromX = mercatorX(before[0])
  const fromY = mercatorY(before[1])
  const toX = mercatorX(after[0])
  const toY = mercatorY(after[1])
  const bearing = (Math.atan2(toX - fromX, fromY - toY) * 180) / Math.PI
  return {
    position: [longitudeFromMercator((fromX + toX) / 2), latitudeFromMercator((fromY + toY) / 2)],
    bearing,
  }
}

// The arrow `distance` screen pixels (at the start of `zoom`) along a leg from where it starts,
// or back from where it ends with `fromEnd`, never past its middle, rotated to the direction
// of travel there. Placed by length along the drawn line rather than by its points, so it
// lands exactly that far away however coarse the arc is close in.
export function legArrowNear(
  runs: readonly (readonly (readonly [number, number])[])[],
  distance: number,
  zoom: number,
  fromEnd: boolean,
): { position: readonly [number, number]; bearing: number } | null {
  const scale = WORLD_PIXELS_AT_ZOOM_ZERO * 2 ** zoom
  const segments: { from: [number, number]; to: [number, number]; length: number }[] = []
  for (const run of runs) {
    for (let index = 0; index < run.length - 1; index += 1) {
      const from = mercator(run[index])
      const to = mercator(run[index + 1])
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) * scale
      if (length > 0) segments.push({ from, to, length })
    }
  }
  const total = segments.reduce((sum, segment) => sum + segment.length, 0)
  if (total <= 0) return null
  const wanted = Math.min(distance, total / 2)
  const ordered = fromEnd ? [...segments].reverse() : segments
  let walked = 0
  for (const [index, segment] of ordered.entries()) {
    if (walked + segment.length < wanted && index < ordered.length - 1) {
      walked += segment.length
      continue
    }
    const along = Math.min(1, (wanted - walked) / segment.length)
    const share = fromEnd ? 1 - along : along
    const x = segment.from[0] + (segment.to[0] - segment.from[0]) * share
    const y = segment.from[1] + (segment.to[1] - segment.from[1]) * share
    return {
      position: [longitudeFromMercator(x), latitudeFromMercator(y)],
      bearing: (Math.atan2(segment.to[0] - segment.from[0], segment.from[1] - segment.to[1]) * 180) / Math.PI,
    }
  }
  return null
}

// The box that frames a set of positions, going the short way round the globe.
export function journeyBounds(positions: readonly (readonly [number, number])[]): JourneyBounds | null {
  const valid = positions.filter(finitePoint)
  if (valid.length === 0) return null
  const latitudes = valid.map((position) => position[1])
  const south = minNumber(latitudes)
  const north = maxNumber(latitudes)
  const longitudes = [...new Set(valid.map((position) => position[0]))].sort((first, second) => first - second)
  // The widest empty stretch of longitude is the part of the globe the box leaves out.
  let gapAfter = longitudes.length - 1
  let widestGap = longitudes[0] + 360 - longitudes[longitudes.length - 1]
  for (let index = 0; index < longitudes.length - 1; index += 1) {
    const gap = longitudes[index + 1] - longitudes[index]
    if (gap > widestGap) {
      widestGap = gap
      gapAfter = index
    }
  }
  if (gapAfter === longitudes.length - 1) return [longitudes[0], south, longitudes[longitudes.length - 1], north]
  return [longitudes[gapAfter + 1], south, longitudes[gapAfter] + 360, north]
}

// What arriving at a journey frames: every place the map draws, a cluster's places included.
function arrivalPoints(view: JourneyView): (readonly [number, number])[] {
  return journeyMapPlaces(view).map((place) => place.point)
}

export interface JourneyStopFocus {
  // What to bring into view: the stop's place (a point), or every place a cluster names.
  bounds: JourneyBounds
  // The zoom the map comes to for this stop.
  zoom: number
}

function contextZoomFor(place: { approximate: boolean; kind: string }): number {
  if (place.kind === 'realm') return REALM_CONTEXT_ZOOM
  if (place.approximate || place.kind === 'landscape') return AREA_CONTEXT_ZOOM
  return SITE_CONTEXT_ZOOM
}

// How close the map comes to a stop by itself (JourneyStopFocus.zoom). A site is shown at its
// regional zoom when it has a disc of its own there; one that shares a disc with a neighbour
// (the Luxembourg beside Rue Servandoni, inside Paris) is shown at the first zoom where it no
// longer does, up to street level. A neighbour at the same spot (SAME_SPOT_KM: two names for
// one hill, streets a few doors apart), which the stop list calls one spot, never holds the
// map back, nor does one too close to part from it even at street level.
export function journeyStopZoom(view: JourneyView, stop: JourneyStop): number {
  if (!stop.place) return CLUSTER_CONTEXT_ZOOM
  const place = stop.place
  const context = contextZoomFor({ approximate: place.precision === 'approximate', kind: place.kind })
  if (context !== SITE_CONTEXT_ZOOM) return context
  // The selected place comes first, so it is the anchor of its own disc (index 0).
  const places = journeyMapPlaces(view, stop)
  if (places.length === 0 || places[0].id !== place.id) return context
  const sharing = (zoom: number) => groupAnchors(places, zoom)
    .map((anchor, index) => (anchor === 0 && index !== 0 ? index : -1))
    .filter((index) => index !== -1)
  const inseparable = new Set(sharing(SITE_CLOSEST_ZOOM))
  places.forEach((other, index) => {
    if (index !== 0 && greatCircleDistanceKm(other.point, place.point) < SAME_SPOT_KM) inseparable.add(index)
  })
  for (let zoom = SITE_CONTEXT_ZOOM; zoom < SITE_CLOSEST_ZOOM; zoom += 1) {
    if (sharing(zoom).every((index) => inseparable.has(index))) return zoom
  }
  return SITE_CLOSEST_ZOOM
}

// The camera for a selected stop: the stop itself at its own zoom, never the whole journey.
// A selected place is always the anchor of its disc, so the stop's own point is where its
// disc is drawn.
export function journeyStopFocus(
  view: JourneyView,
  stopNumber: number,
  options?: Pick<JourneyMapOptions, 'activeSurfaceId' | 'defaultSurfaceId' | 'surfaceSpatial'>,
): JourneyStopFocus | null {
  const prepared = options ? prepareJourneyForSurface(view as EnrichedJourneyView, options).view : view
  const stop = prepared.stops.find((candidate) => candidate.number === stopNumber) ?? null
  if (!stop) return null
  const bounds = journeyBounds(stopPlaces(stop).map((member) => member.point))
  return bounds ? { bounds, zoom: options?.surfaceSpatial?.crs === 'planar-bounds' ? 3 : journeyStopZoom(prepared, stop) } : null
}

export interface JourneyArrivalFrame {
  bounds: JourneyBounds
  // Never zoom in further than this to fit them.
  maxZoom: number
}

// The camera when a journey is first opened: every place it draws in view. A journey at one
// place is shown in its region exactly as a selected stop would be; places spread further are
// fitted, never closer than city context for sites (or the wider context of areas and realms).
export function journeyArrivalFrame(
  view: JourneyView,
  options?: Pick<JourneyMapOptions, 'activeSurfaceId' | 'defaultSurfaceId' | 'surfaceSpatial'>,
): JourneyArrivalFrame | null {
  const prepared = options ? prepareJourneyForSurface(view as EnrichedJourneyView, options).view : view
  const places = journeyMapPlaces(prepared)
  const bounds = journeyBounds(places.map((place) => place.point))
  if (!bounds || places.length === 0) return null
  if (options?.surfaceSpatial?.crs === 'planar-bounds') {
    return { bounds, maxZoom: 4 }
  }
  const oneSpot = places.every((place) => greatCircleDistanceKm(place.point, places[0].point) < SAME_SPOT_KM)
  if (oneSpot) {
    const firstStop = prepared.stops.find((stop) => stop.place) ?? null
    return { bounds, maxZoom: firstStop ? journeyStopZoom(prepared, firstStop) : contextZoomFor(places[0]) }
  }
  const closest = maxBy(places, (place) => {
    const context = contextZoomFor(place)
    return context === SITE_CONTEXT_ZOOM ? CITY_CONTEXT_ZOOM : context
  })
  return { bounds, maxZoom: closest }
}
