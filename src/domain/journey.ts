// A journey is never stored. It is any ordered source (a Note's links, a folder's notes,
// search results, an entity's passages, the places of one passage) shown in order on the
// map. This module turns the source's items, plus the places and dates the loader resolved
// for each item, into numbered stops, the list of things that cannot be shown on the map,
// and the places that were named but not chosen.
//
// Where a stop goes, in order of precedence:
//   1. A place link sits at that place.
//   2. A map link (realm, city, find, landscape) sits at that map object at its year.
//   3. A passage that names exactly one located place sits at that place.
//   4. A passage that names several located places, where the same source also links
//      exactly one of them, sits at that place (the Note's Euphrates link decides
//      Genesis 2:14).
//   5. Otherwise the passage becomes one numbered cluster of all its places.
//   6. Person and group links, Note links, and passages with no located place are listed
//      under "Not on the map".
// Nothing is ever guessed: a passage is never pinned to its "first" place, and a place's
// existence range or a person's era is never used as the time of a stop.
//
// Pure on purpose: tests/journey-view.test.mjs imports this module directly under Node's
// type stripping, so only erasable TypeScript syntax may appear here, and its imports are
// pure modules too.

import { appendAll, maxNumber, minBy, minNumber } from './array-safe.ts'
import type { Reference } from './corpus'
import type { FeatureKind, NoteTarget } from './notes'
import type { JourneyOrder, SourceRef } from '../screens/app-routes'
import type { SourceList } from '../resources/source-references'
import { displayPlaceName, placeNameDistinctions } from '../components/atlas/place-display'
import { greatCircleDistanceKm, SAME_SPOT_KM } from '../components/atlas/world/journey-arcs'
import { formatHistoricalYear, formatHistoricalYearSpan } from '../components/atlas/world/year-format'
import type { BookPerson } from './lineage'

// A place from the books, or a map object a Note links.
export type JourneyPlaceKind = 'place' | FeatureKind

export type JourneySpatialRole = 'site' | 'island' | 'river' | 'sea' | 'region' | 'country'

export type JourneyPresenceTier = 'present' | 'mentioned'
export type JourneyRelationRole =
  | 'departed-from'
  | 'arrived-at'
  | 'passes-through'
  | 'travels-to'
  | 'located-at'
  | 'origin-of'
  | 'mentioned-with'
export type JourneyRelationFrame = 'current' | 'flashback' | 'future' | 'hypothetical'

export interface JourneyBookSummary {
  id: string
  label: string
  presentCount: number
  totalCount: number
}

// One located place as the loader resolved it. Only places with real coordinates ever get
// here: a place with no known location is not "located" and cannot hold a stop.
export interface JourneyPlaceInput {
  // An installed place id ("openbible:a62dec4") or a map object id ("territory:1236").
  id: string
  // The label as the data has it. It can carry a numeric disambiguator ("Beersheba 2"),
  // so it is never shown as is; `name` is.
  label: string
  point: readonly [number, number]
  // 'exact' for a site; 'approximate' for the centre of a region, river, land, or realm.
  // The map uses it to cap how far it zooms in on a stop.
  precision: 'exact' | 'approximate'
  kind: JourneyPlaceKind
  // The person-and-place identities that name this place in the books
  // ("bible:tipnr:Euphrates@Gen.2.14"), so "About Euphrates" can open its page or card.
  entityIds?: readonly string[]
  // Optional multi-world & multi-surface targeting for non-Earth & multi-surface worlds.
  worldId?: string
  surfaceId?: string
  levelId?: string
  // Optional geographic role & offline territory containment keys from /api/atlas/entity-journey.
  spatialRole?: JourneySpatialRole
  containerKeys?: readonly string[]
  // Optional server-scored presence metadata from /api/atlas/entity-journey.
  presenceTier?: JourneyPresenceTier
  relationRole?: JourneyRelationRole
  frame?: JourneyRelationFrame
  seq?: number
  excerpt?: string
  subjectEntityKey?: string
  placeEntityKey?: string
}

export interface JourneyPlace extends JourneyPlaceInput {
  // The reader-facing name: the label with any numeric disambiguator removed.
  name: string
  // "another place named Beersheba" when another listed place has the same name.
  distinction: string | null
}

// What the loader found for one item of the source, aligned with `list.items`.
export interface LocatedItem {
  // The located places the item names (a passage), is (a place link), or shows (a map
  // link), in the data's own order.
  places: readonly JourneyPlaceInput[]
  // A real date for a passage: a dated record from an installed dataset. Map links carry
  // their own year on the link, which buildJourney reads directly.
  year?: number
  yearLabel?: string
  // True when the lookup failed, so the item is listed as not checked rather than as a
  // fact about the data.
  unchecked?: boolean
  // Optional server-scored entity-journey fields for this passage item.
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

export interface JourneyContext {
  // The located place the source itself is about (a place's own passages). It decides a
  // passage that names several places, exactly as a place link in a Note does.
  subjectPlaces?: readonly JourneyPlaceInput[]
  subjectEntityKey?: string
  subjectLabel?: string
  hasVerifiedTravel?: boolean
  paratextSkipped?: number
  breakLinesAtBookBoundary?: boolean
  books?: readonly JourneyBookSummary[]
}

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

export interface JourneyStop {
  // 1-based, as the map and the list number it (`stop=` in the atlas route).
  number: number
  // "Genesis 2:14 · Euphrates" for a passage, "Euphrates" for a place link,
  // "Genesis 11:31" for a cluster.
  label: string
  // Secondary text: a cluster's places, or the other passages merged into this stop.
  detail?: string
  // Indices into the source's items, in order. More than one when consecutive items at
  // the same place were merged.
  itemIndices: readonly number[]
  // The first passage of the stop: what Read opens. Null for a stop made only of links.
  reference: Reference | null
  // `reference`'s 1-based position among the source's passages: Reading's `item=`.
  readItem: number | null
  // The single place the stop sits at, or null for a cluster.
  place: JourneyPlace | null
  // A cluster's places (empty for a single-place stop). Lines reach a cluster only while it is
  // selected (journey-map.ts).
  cluster: readonly JourneyPlace[]
  // Where the number is drawn: the place, or the centre of the cluster's places.
  point: readonly [number, number]
  // Optional world/surface/level identity for cross-surface journeys.
  worldId?: string
  surfaceId?: string
  levelId?: string
  year?: number
  yearLabel?: string
  // The map marker this stop is drawn in. Stops at the same spot share one marker ("1·12").
  marker: string
  // The other stops drawn in the same marker, when there are any.
  sharesMarkerWith?: readonly number[]
  // Entity-journey presence classification & centered excerpt (when scored by the server).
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

export interface JourneyNotOnMapEntry {
  label: string
  // The passage, when the item is one (Read opens it); null for a person, group, or Note link.
  reference: Reference | null
  readItem: number | null
  itemIndex: number
  // The Note link, when the item came from a Note, so the person or Note can be opened.
  target?: NoteTarget
  // The lookup failed: the item may well have a place; it could not be checked.
  unchecked?: boolean
}

export interface JourneyView {
  source: SourceRef
  // "Rivers of Eden on the map", "Places in Abraham’s passages".
  title: string
  // The source's own order, said once: 'Note order', 'Reading order', ...
  orderLabel: SourceList['orderLabel']
  // The order the stops are in.
  order: JourneyOrder
  // True when at least one stop carries a real date.
  timeOrderAvailable: boolean
  stops: readonly JourneyStop[]
  notOnMap: readonly JourneyNotOnMapEntry[]
  // Places named in the passages that were not chosen as a stop.
  otherPlaces: readonly JourneyPlace[]
  // The full size of the source when only part of it was loaded ("first 200 of 1,042").
  total: number
  itemCount: number
  // Items whose lookup failed (a subset of notOnMap).
  uncheckedCount: number
  // Entity-journey metadata & place-first grouping.
  subjectEntityKey?: string
  subjectLabel?: string
  hasVerifiedTravel?: boolean
  defaultShowLines?: boolean
  breakLinesAtBookBoundary?: boolean
  books?: readonly JourneyBookSummary[]
  placeGroups?: readonly JourneyPlaceGroup[]
  presentStopCount?: number
  mentionedStopCount?: number
}

// Alias used by components referencing the journey model directly.
export type Journey = JourneyView

export interface JourneyBuildInput {
  list: SourceList
  locatedByItem: readonly (LocatedItem | undefined)[]
  context?: JourneyContext
  hasVerifiedTravel?: boolean
  subjectEntityKey?: string
  subjectLabel?: string
  breakLinesAtBookBoundary?: boolean
  books?: readonly JourneyBookSummary[]
}

// Wire payload returned by GET /api/atlas/entity-journey?id=...
export interface EntityJourneyStopPlacePayload {
  id: string
  key: string
  label: string
  point: readonly [number, number]
  precision: 'exact' | 'approximate'
  kind: 'place'
  worldId?: string
  surfaceId?: string
  levelId?: string
  entityIds?: readonly string[]
  spatialRole?: JourneySpatialRole
  containerKeys?: readonly string[]
  presenceTier: JourneyPresenceTier
  relationRole: JourneyRelationRole
  frame?: JourneyRelationFrame
  seq?: number
  excerpt: string
  subjectEntityKey: string
  placeEntityKey: string
  source?: 'relation-pack' | 'heuristic'
}

export interface EntityJourneyStopPayload {
  address: string
  displayAddress: string
  corpusId: string
  workId: string
  editionId: string
  readItem: number
  places: readonly EntityJourneyStopPlacePayload[]
  worldId?: string
  surfaceId?: string
  levelId?: string
  presenceTier: JourneyPresenceTier
  relationRole: JourneyRelationRole
  bookId?: string
  bookLabel?: string
  frame?: JourneyRelationFrame
  seq?: number
  excerpt: string
  subjectEntityKey: string
  placeEntityKey?: string
  year?: number
  yearLabel?: string
}

export interface EntityJourneyUnmappedPayload {
  address: string
  displayAddress: string
  corpusId: string
  workId: string
  editionId: string
  readItem: number
}

export interface EntityJourneyPayload {
  entity: {
    id: string
    key: string
    label: string
    kind: string
    corpusId: string
    workId: string
    editionId?: string
    era?: JourneyEraSources['era']
  }
  era: JourneyEraSources['era']
  setting: JourneyEraSources['setting']
  subjectPlaces?: readonly JourneyPlaceInput[]
  includeParatext: boolean
  totalPassages: number
  paratextSkipped: number
  hasVerifiedTravel: boolean
  breakLinesAtBookBoundary?: boolean
  books?: readonly JourneyBookSummary[]
  stops: readonly EntityJourneyStopPayload[]
  unmappedPassages: readonly EntityJourneyUnmappedPayload[]
  unmappedCount: number
  placeSummary: readonly {
    id: string
    key: string
    label: string
    point: { lon: number; lat: number }
    precision: 'exact' | 'approximate'
    presentCount: number
    mentionedCount: number
    totalCount: number
  }[]
}

/**
 * Pure converter turning a single-request `/api/atlas/entity-journey` payload into a
 * `JourneyBuildInput` ready for `buildJourney(...)`.
 */
export function journeyInputFromEntityJourney(entityId: string, payload: EntityJourneyPayload) {
  type Entry = { readItem: number; seq: number; item: SourceList['items'][number]; located: LocatedItem }
  const entries: Entry[] = []

  for (const stop of payload.stops) {
    const reference: Reference = {
      corpusId: stop.corpusId,
      workId: stop.workId,
      editionId: stop.editionId || payload.entity.editionId || '',
      start: stop.address,
      end: stop.address,
      displayAddress: stop.displayAddress,
    }
    const places: JourneyPlaceInput[] = stop.places.map((place) => ({
      id: place.id,
      label: place.label,
      point: [place.point[0], place.point[1]],
      precision: place.precision,
      kind: 'place',
      ...(place.worldId ? { worldId: place.worldId } : {}),
      ...(place.surfaceId ? { surfaceId: place.surfaceId } : {}),
      ...(place.levelId ? { levelId: place.levelId } : {}),
      ...(place.entityIds && place.entityIds.length > 0 ? { entityIds: [...place.entityIds] } : {}),
      ...(place.spatialRole ? { spatialRole: place.spatialRole } : {}),
      ...(place.containerKeys && place.containerKeys.length > 0 ? { containerKeys: [...place.containerKeys] } : {}),
      presenceTier: place.presenceTier,
      relationRole: place.relationRole,
      ...(place.frame ? { frame: place.frame } : {}),
      ...(place.seq !== undefined ? { seq: place.seq } : {}),
      excerpt: place.excerpt,
      subjectEntityKey: place.subjectEntityKey,
      placeEntityKey: place.placeEntityKey,
    }))
    const located: LocatedItem = {
      places,
      presenceTier: stop.presenceTier,
      relationRole: stop.relationRole,
      ...(stop.bookId ? { bookId: stop.bookId } : {}),
      ...(stop.bookLabel ? { bookLabel: stop.bookLabel } : {}),
      ...(stop.frame ? { frame: stop.frame } : {}),
      ...(stop.seq !== undefined ? { seq: stop.seq } : {}),
      excerpt: stop.excerpt,
      subjectEntityKey: stop.subjectEntityKey,
      ...(stop.placeEntityKey ? { placeEntityKey: stop.placeEntityKey } : {}),
      ...(stop.year !== undefined ? { year: stop.year, yearLabel: stop.yearLabel } : {}),
    }
    entries.push({
      readItem: stop.readItem,
      seq: stop.seq ?? 0,
      item: { reference, label: stop.displayAddress },
      located,
    })
  }

  for (const unmapped of payload.unmappedPassages ?? []) {
    const reference: Reference = {
      corpusId: unmapped.corpusId,
      workId: unmapped.workId,
      editionId: unmapped.editionId || payload.entity.editionId || '',
      start: unmapped.address,
      end: unmapped.address,
      displayAddress: unmapped.displayAddress,
    }
    entries.push({
      readItem: unmapped.readItem,
      seq: 0,
      item: { reference, label: unmapped.displayAddress },
      located: { places: [] },
    })
  }

  entries.sort((left, right) => (left.readItem - right.readItem) || (left.seq - right.seq))

  const list: SourceList = {
    source: { kind: 'entity', entityId },
    title: payload.entity.label,
    orderLabel: 'Reading order',
    items: entries.map((entry) => entry.item),
    total: payload.totalPassages,
  }
  const locatedByItem = entries.map((entry) => entry.located)
  const context: JourneyContext = {
    subjectPlaces: payload.subjectPlaces ?? [],
    subjectEntityKey: payload.entity.key,
    subjectLabel: payload.entity.label,
    hasVerifiedTravel: payload.hasVerifiedTravel,
    paratextSkipped: payload.paratextSkipped,
    ...(payload.breakLinesAtBookBoundary !== undefined ? { breakLinesAtBookBoundary: payload.breakLinesAtBookBoundary } : {}),
    ...(payload.books ? { books: payload.books } : {}),
  }
  return {
    list,
    locatedByItem,
    context,
    era: payload.era ?? null,
    setting: payload.setting ?? null,
    hasVerifiedTravel: payload.hasVerifiedTravel,
    paratextSkipped: payload.paratextSkipped,
    includeParatext: payload.includeParatext,
    subjectEntityKey: payload.entity.key,
    subjectLabel: payload.entity.label,
    preScored: true as const,
  }
}

// What Read needs: the passage, its position in the source (for ‹ › stepping), and the stop
// it belongs to (so the way back reselects it).
export interface JourneyReadable {
  reference: Reference
  readItem: number
  stop: number | null
}


// How many other passages a merged stop names before "and n more".
const MERGED_DETAIL_LIMIT = 3

const ROLE_PRIORITY: Readonly<Record<JourneyRelationRole, number>> = {
  'departed-from': 4,
  'arrived-at': 4,
  'passes-through': 4,
  'travels-to': 4,
  'located-at': 3,
  'origin-of': 2,
  'mentioned-with': 1,
}

interface Visit {
  itemIndex: number
  label: string
  reference: Reference | null
  readItem: number | null
  place: JourneyPlaceInput | null
  cluster: readonly JourneyPlaceInput[]
  year?: number
  yearLabel?: string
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

interface StopDraft {
  place: JourneyPlaceInput | null
  cluster: readonly JourneyPlaceInput[]
  visits: Visit[]
}

function extractKeyFromId(id: string | undefined): string | undefined {
  if (!id) return undefined
  const parts = id.split(':')
  return parts.length >= 3 ? parts.slice(2).join(':') : id
}

function explicitItemYear(item: SourceList['items'][number]): number | undefined {
  const direct = (item as { year?: unknown }).year
  if (isFiniteYear(direct)) return direct
  const targetYear = item.target && 'year' in item.target ? (item.target as { year?: unknown }).year : undefined
  return isFiniteYear(targetYear) ? targetYear : undefined
}

function strongestRole(roles: readonly (JourneyRelationRole | undefined)[]): JourneyRelationRole | undefined {
  let best: JourneyRelationRole | undefined
  for (const role of roles) {
    if (!role) continue
    if (!best || ROLE_PRIORITY[role] > ROLE_PRIORITY[best]) best = role
  }
  return best
}

function visitScoring(
  located: LocatedItem | undefined,
  chosenPlace: JourneyPlaceInput | null,
  cluster: readonly JourneyPlaceInput[],
  fallbackSubjectKey: string | undefined,
): Pick<Visit, 'presenceTier' | 'relationRole' | 'bookId' | 'bookLabel' | 'frame' | 'seq' | 'excerpt' | 'subjectEntityKey' | 'placeEntityKey'> {
  const bookFields = {
    ...(located?.bookId ? { bookId: located.bookId } : {}),
    ...(located?.bookLabel ? { bookLabel: located.bookLabel } : {}),
  }
  if (chosenPlace) {
    const presenceTier = chosenPlace.presenceTier ?? located?.presenceTier
    const relationRole = chosenPlace.relationRole ?? located?.relationRole
    const frame = chosenPlace.frame ?? located?.frame
    const seq = chosenPlace.seq ?? located?.seq
    const excerpt = chosenPlace.excerpt ?? located?.excerpt
    const subjectEntityKey = chosenPlace.subjectEntityKey ?? located?.subjectEntityKey ?? fallbackSubjectKey
    const placeEntityKey = chosenPlace.placeEntityKey ?? located?.placeEntityKey ?? extractKeyFromId(chosenPlace.id)
    return {
      ...bookFields,
      ...(presenceTier ? { presenceTier } : {}),
      ...(relationRole ? { relationRole } : {}),
      ...(frame ? { frame } : {}),
      ...(seq !== undefined ? { seq } : {}),
      ...(excerpt ? { excerpt } : {}),
      ...(subjectEntityKey ? { subjectEntityKey } : {}),
      ...(placeEntityKey ? { placeEntityKey } : {}),
    }
  }
  const presenceTier = cluster.some((member) => member.presenceTier === 'present')
    ? 'present'
    : located?.presenceTier ?? (cluster.some((member) => member.presenceTier === 'mentioned') ? 'mentioned' : undefined)
  const relationRole = strongestRole([located?.relationRole, ...cluster.map((member) => member.relationRole)])
  const bestClusterMember = cluster.find((member) => member.presenceTier === 'present' && member.excerpt)
    ?? cluster.find((member) => member.excerpt)
  const frame = located?.frame ?? bestClusterMember?.frame
  const seq = located?.seq ?? bestClusterMember?.seq
  const excerpt = located?.excerpt ?? bestClusterMember?.excerpt
  const subjectEntityKey = located?.subjectEntityKey ?? bestClusterMember?.subjectEntityKey ?? fallbackSubjectKey
  return {
    ...bookFields,
    ...(presenceTier ? { presenceTier } : {}),
    ...(relationRole ? { relationRole } : {}),
    ...(frame ? { frame } : {}),
    ...(seq !== undefined ? { seq } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(subjectEntityKey ? { subjectEntityKey } : {}),
  }
}

function uniquePlaces(places: readonly JourneyPlaceInput[]): JourneyPlaceInput[] {
  const seen = new Set<string>()
  const unique: JourneyPlaceInput[] = []
  for (const place of places) {
    if (seen.has(place.id)) continue
    if (!Number.isFinite(place.point[0]) || !Number.isFinite(place.point[1])) continue
    seen.add(place.id)
    unique.push(place)
  }
  return unique
}

function isFiniteYear(year: unknown): year is number {
  return typeof year === 'number' && Number.isSafeInteger(year)
}

// The title the panel and the back chip show for a source.
export function journeyTitle(list: SourceList): string {
  switch (list.source.kind) {
    case 'note':
    case 'folder':
      return `${list.title} on the map`
    case 'search':
      return `Places in results for “${list.source.query}”`
    case 'entity':
      return `Places in ${possessive(list.title)} passages`
    case 'passage':
      return `Places in ${list.title}`
  }
}

function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`
}

// Turns a source and what was resolved for its items into the numbered journey.
// Accepts either `(list, locatedByItem, order?, context?)` or `(input, options?)` where `input`
// is a `JourneyBuildInput` / `JourneyInput`.
// `order` is the reader's choice; absent, it is the source's own order, or Time order when
// every stop carries a real date. Time order asked for without any date falls back to the
// source's own order.
export function buildJourney(
  input: JourneyBuildInput,
  options?: JourneyOrder | { order?: JourneyOrder },
): JourneyView
export function buildJourney(
  list: SourceList,
  locatedByItem: readonly (LocatedItem | undefined)[],
  order?: JourneyOrder,
  context?: JourneyContext,
): JourneyView
export function buildJourney(
  listOrInput: SourceList | JourneyBuildInput,
  locatedOrOptions?: readonly (LocatedItem | undefined)[] | JourneyOrder | { order?: JourneyOrder },
  maybeOrder?: JourneyOrder,
  maybeContext?: JourneyContext,
): JourneyView {
  let list: SourceList
  let locatedByItem: readonly (LocatedItem | undefined)[]
  let order: JourneyOrder | undefined
  let context: JourneyContext

  if ('list' in listOrInput && 'locatedByItem' in listOrInput) {
    list = listOrInput.list
    locatedByItem = listOrInput.locatedByItem
    order = typeof locatedOrOptions === 'string'
      ? locatedOrOptions
      : (typeof locatedOrOptions === 'object' && locatedOrOptions !== null && 'order' in locatedOrOptions ? locatedOrOptions.order : undefined)
    context = {
      ...(listOrInput.context ?? {}),
      ...(listOrInput.hasVerifiedTravel !== undefined ? { hasVerifiedTravel: listOrInput.hasVerifiedTravel } : {}),
      ...(listOrInput.subjectEntityKey !== undefined ? { subjectEntityKey: listOrInput.subjectEntityKey } : {}),
      ...(listOrInput.subjectLabel !== undefined ? { subjectLabel: listOrInput.subjectLabel } : {}),
      ...(listOrInput.breakLinesAtBookBoundary !== undefined ? { breakLinesAtBookBoundary: listOrInput.breakLinesAtBookBoundary } : {}),
      ...(listOrInput.books !== undefined ? { books: listOrInput.books } : {}),
    }
  } else {
    list = listOrInput
    locatedByItem = Array.isArray(locatedOrOptions) ? locatedOrOptions : []
    order = maybeOrder
    context = maybeContext ?? {}
  }

  const subjectEntityKey = context.subjectEntityKey
    ?? (list.source.kind === 'entity' ? extractKeyFromId(list.source.entityId) : undefined)
  const subjectLabel = context.subjectLabel
    ?? (list.source.kind === 'entity' ? list.title : undefined)
  const hasVerifiedTravel = Boolean(context.hasVerifiedTravel)
  const defaultShowLines = list.source.kind === 'note' || list.source.kind === 'folder' || hasVerifiedTravel

  const readItems = readItemPositions(list)
  const linkedPlaceIds = linkedPlaces(list, locatedByItem, context)
  const visits: Visit[] = []
  const notOnMap: JourneyNotOnMapEntry[] = []
  const unchosen: JourneyPlaceInput[] = []

  list.items.forEach((item, itemIndex) => {
    const located = locatedByItem[itemIndex]
    const places = uniquePlaces(located?.places ?? [])
    const readItem = readItems[itemIndex]
    const notOnMapEntry = (): JourneyNotOnMapEntry => {
      const entry: JourneyNotOnMapEntry = { label: item.label, reference: item.reference, readItem, itemIndex }
      if (item.target) entry.target = item.target
      if (!located || located.unchecked) entry.unchecked = true
      return entry
    }

    if (item.reference) {
      const explicitYear = explicitItemYear(item)
      const year = explicitYear ?? located?.year
      const dated = isFiniteYear(year)
        ? { year, yearLabel: isFiniteYear(explicitYear) ? formatHistoricalYear(explicitYear) : (located?.yearLabel || formatHistoricalYear(year)) }
        : {}
      const visit = { itemIndex, label: item.label, reference: item.reference, readItem, ...dated }
      if (places.length === 0) {
        notOnMap.push(notOnMapEntry())
      } else if (places.length === 1) {
        visits.push({ ...visit, place: places[0], cluster: [], ...visitScoring(located, places[0], [], subjectEntityKey) })
      } else {
        const linked = places.filter((place) => linkedPlaceIds.has(place.id))
        if (linked.length === 1) {
          visits.push({ ...visit, place: linked[0], cluster: [], ...visitScoring(located, linked[0], [], subjectEntityKey) })
          appendAll(unchosen, places.filter((place) => place.id !== linked[0].id))
        } else {
          const present = places.filter((place) => place.presenceTier === 'present')
          if (present.length === 1) {
            visits.push({ ...visit, place: present[0], cluster: [], ...visitScoring(located, present[0], [], subjectEntityKey) })
            appendAll(unchosen, places.filter((place) => place.id !== present[0].id))
          } else {
            visits.push({ ...visit, place: null, cluster: places, ...visitScoring(located, null, places, subjectEntityKey) })
          }
        }
      }
      return
    }

    const target = item.target
    if (target?.kind === 'entity' || target?.kind === 'feature') {
      if (places.length === 0) {
        notOnMap.push(notOnMapEntry())
        return
      }
      // Only a map link or an explicit reader-captured year on a Note link carries a time of
      // its own. A gazetteer's place existence range (`located.year`) is never a stop's time.
      const linkYear = explicitItemYear(item)
      const dated = isFiniteYear(linkYear)
        ? { year: linkYear, yearLabel: formatHistoricalYear(linkYear) }
        : {}
      const label = places.length === 1 ? displayPlaceName(places[0].label) : item.label
      const visit = { itemIndex, label, reference: null, readItem: null, ...dated }
      visits.push(places.length === 1
        ? { ...visit, place: places[0], cluster: [], ...visitScoring(located, places[0], [], subjectEntityKey) }
        : { ...visit, place: null, cluster: places, ...visitScoring(located, null, places, subjectEntityKey) })
      return
    }

    notOnMap.push(notOnMapEntry())
  })

  const timeOrderAvailable = visits.some((visit) => visit.year !== undefined)
  const everyStopDated = visits.length > 0 && visits.every((visit) => visit.year !== undefined)
  const effectiveOrder: JourneyOrder = order === 'time'
    ? (timeOrderAvailable ? 'time' : 'source')
    : order === 'source'
      ? 'source'
      : everyStopDated ? 'time' : 'source'
  const ordered = effectiveOrder === 'time' ? timeOrdered(visits) : visits
  const drafts = mergeConsecutiveVisits(ordered, effectiveOrder)

  const shownPlaces: JourneyPlaceInput[] = []
  for (const draft of drafts) {
    if (draft.place) shownPlaces.push(draft.place)
    appendAll(shownPlaces, draft.cluster)
  }
  const shownIds = new Set(shownPlaces.map((place) => place.id))
  const otherPlaceInputs = uniquePlaces(unchosen.filter((place) => !shownIds.has(place.id)))
  const distinctions = placeNameDistinctions([...shownPlaces, ...otherPlaceInputs])
  const named = (place: JourneyPlaceInput): JourneyPlace => ({
    ...place,
    name: displayPlaceName(place.label),
    distinction: distinctions.get(place.id) ?? null,
  })

  const stops = drafts.map((draft, index) => stopFromDraft(draft, index + 1, named))
  assignMarkers(stops)

  const placeGroups = buildPlaceGroups(stops)
  const presentStopCount = stops.filter((stop) => stop.presenceTier === 'present').length
  const mentionedStopCount = stops.filter((stop) => stop.presenceTier === 'mentioned').length

  return {
    source: list.source,
    title: journeyTitle(list),
    orderLabel: list.orderLabel,
    order: effectiveOrder,
    timeOrderAvailable,
    stops,
    notOnMap,
    otherPlaces: otherPlaceInputs.map(named),
    total: list.total,
    itemCount: list.items.length,
    uncheckedCount: notOnMap.filter((entry) => entry.unchecked).length,
    ...(subjectEntityKey ? { subjectEntityKey } : {}),
    ...(subjectLabel ? { subjectLabel } : {}),
    hasVerifiedTravel,
    defaultShowLines,
    ...(context.breakLinesAtBookBoundary !== undefined ? { breakLinesAtBookBoundary: context.breakLinesAtBookBoundary } : {}),
    ...(context.books ? { books: context.books } : {}),
    placeGroups,
    presentStopCount,
    mentionedStopCount,
  }
}

// Each passage's 1-based position among the source's passages (what Reading's `item=`
// counts); null for an item that is not a passage.
function readItemPositions(list: SourceList): (number | null)[] {
  let position = 0
  return list.items.map((item) => {
    if (!item.reference) return null
    position += 1
    return position
  })
}

// The places the source itself links: a place link anywhere in a Note, or the place a
// place's own passages are about. A link that resolves to several places links none of
// them, since which one is meant cannot be known.
function linkedPlaces(list: SourceList, locatedByItem: readonly (LocatedItem | undefined)[], context: JourneyContext): ReadonlySet<string> {
  const linked = new Set<string>()
  list.items.forEach((item, itemIndex) => {
    if (item.reference || item.target?.kind !== 'entity') return
    const places = uniquePlaces(locatedByItem[itemIndex]?.places ?? [])
    if (places.length === 1) linked.add(places[0].id)
  })
  const subject = uniquePlaces(context.subjectPlaces ?? [])
  if (subject.length === 1) linked.add(subject[0].id)
  return linked
}

// Dated stops first, earliest first (a stable sort keeps the source's order inside one
// year), then the undated stops in the source's order.
function timeOrdered(visits: readonly Visit[]): Visit[] {
  const dated = visits.filter((visit) => visit.year !== undefined)
  const undated = visits.filter((visit) => visit.year === undefined)
  dated.sort((first, second) => (first.year ?? 0) - (second.year ?? 0))
  return [...dated, ...undated]
}

// Consecutive visits to the same place become one stop, so a run of verses at Haran reads
// as one stop. A later return gets its own number. Clusters never merge, distinct sequential
// legs inside the same unit (different `seq`) never merge, visits across a book boundary never
// merge, and in Time order a dated visit never merges with an undated one across the "No date" divider.
function mergeConsecutiveVisits(visits: readonly Visit[], order: JourneyOrder): StopDraft[] {
  const drafts: StopDraft[] = []
  for (const visit of visits) {
    const previous = drafts[drafts.length - 1]
    const previousVisit = previous?.visits[previous.visits.length - 1]
    const samePlace = Boolean(previous?.place && visit.place && previous.place.id === visit.place.id)
    const sameSurface = (previous?.place?.surfaceId ?? null) === (visit.place?.surfaceId ?? null)
      && (previous?.place?.levelId ?? null) === (visit.place?.levelId ?? null)
    const sameDating = order !== 'time' || (previousVisit?.year === undefined) === (visit.year === undefined)
    const sameBook = !previousVisit?.bookId || !visit.bookId || previousVisit.bookId === visit.bookId
    const distinctSeqInSameUnit = Boolean(
      previousVisit?.reference
      && visit.reference
      && previousVisit.reference.start === visit.reference.start
      && (previousVisit.seq !== undefined || visit.seq !== undefined)
      && previousVisit.seq !== visit.seq,
    )
    if (previous && samePlace && sameSurface && sameDating && sameBook && !distinctSeqInSameUnit) {
      previous.visits.push(visit)
      continue
    }
    drafts.push({ place: visit.place, cluster: visit.cluster, visits: [visit] })
  }
  return drafts
}

function stopFromDraft(draft: StopDraft, number: number, named: (place: JourneyPlaceInput) => JourneyPlace): JourneyStop {
  const passages = draft.visits.filter((visit) => visit.reference !== null)
  const firstPassage = passages[0] ?? null
  const datedVisit = draft.visits.find((visit) => visit.year !== undefined)
  const place = draft.place ? named(draft.place) : null
  const cluster = draft.cluster.map(named)

  let label: string
  let detail: string | undefined
  if (place) {
    label = firstPassage ? `${firstPassage.label} · ${place.name}` : place.name
    const others = passages.slice(1).map((visit) => visit.label)
    if (others.length > 0) {
      const shown = others.slice(0, MERGED_DETAIL_LIMIT).join(', ')
      const more = others.length - MERGED_DETAIL_LIMIT
      detail = more > 0 ? `Also ${shown} and ${more} more` : `Also ${shown}`
    }
  } else {
    label = draft.visits[0].label
    detail = cluster.map((member) => member.name).join(', ')
  }

  const stop: JourneyStop = {
    number,
    label,
    itemIndices: draft.visits.map((visit) => visit.itemIndex),
    reference: firstPassage?.reference ?? null,
    readItem: firstPassage?.readItem ?? null,
    place,
    cluster,
    point: place ? place.point : clusterCentre(cluster),
    marker: '',
  }
  const stopWorldId = place?.worldId ?? cluster.find((member) => member.worldId)?.worldId
  const stopSurfaceId = place?.surfaceId ?? cluster.find((member) => member.surfaceId)?.surfaceId
  const stopLevelId = place?.levelId ?? cluster.find((member) => member.levelId)?.levelId
  if (stopWorldId) stop.worldId = stopWorldId
  if (stopSurfaceId) stop.surfaceId = stopSurfaceId
  if (stopLevelId) stop.levelId = stopLevelId
  if (detail) stop.detail = detail
  if (datedVisit) {
    stop.year = datedVisit.year
    stop.yearLabel = datedVisit.yearLabel
  }
  const presenceTier: JourneyPresenceTier | undefined = draft.visits.some((visit) => visit.presenceTier === 'present')
    ? 'present'
    : draft.visits.some((visit) => visit.presenceTier === 'mentioned')
      ? 'mentioned'
      : undefined
  const relationRole = strongestRole(draft.visits.map((visit) => visit.relationRole))
  const bestVisit = draft.visits.find((visit) => visit.presenceTier === 'present' && visit.excerpt)
    ?? draft.visits.find((visit) => visit.excerpt)
    ?? draft.visits[0]
  if (presenceTier) stop.presenceTier = presenceTier
  if (relationRole) stop.relationRole = relationRole
  const bookVisit = draft.visits.find((visit) => visit.bookId)
  if (bookVisit?.bookId) stop.bookId = bookVisit.bookId
  const bookLabelVisit = draft.visits.find((visit) => visit.bookLabel)
  if (bookLabelVisit?.bookLabel) stop.bookLabel = bookLabelVisit.bookLabel
  const frameVisit = draft.visits.find((visit) => visit.frame)
  if (frameVisit?.frame) stop.frame = frameVisit.frame
  const seqVisit = draft.visits.find((visit) => visit.seq !== undefined)
  if (seqVisit?.seq !== undefined) stop.seq = seqVisit.seq
  if (bestVisit?.excerpt) stop.excerpt = bestVisit.excerpt
  const subjectEntityKey = bestVisit?.subjectEntityKey ?? draft.visits.find((visit) => visit.subjectEntityKey)?.subjectEntityKey
  if (subjectEntityKey) stop.subjectEntityKey = subjectEntityKey
  const placeEntityKey = place
    ? (place.placeEntityKey ?? bestVisit?.placeEntityKey ?? extractKeyFromId(place.id))
    : bestVisit?.placeEntityKey
  if (placeEntityKey && (presenceTier || subjectEntityKey)) stop.placeEntityKey = placeEntityKey
  return stop
}

// Unique places appearing in the journey, ranked by `presentCount` desc then `totalCount` desc
// then first appearance, for calm place-first entity maps.
function buildPlaceGroups(stops: readonly JourneyStop[]): JourneyPlaceGroup[] {
  const byKey = new Map<string, JourneyPlaceGroup>()
  const add = (place: JourneyPlace, stopIndex: number, isPresent: boolean) => {
    const existing = byKey.get(place.id)
    if (existing) {
      if (!existing.stopIndexes.includes(stopIndex)) {
        existing.stopIndexes.push(stopIndex)
        existing.totalCount += 1
        if (isPresent) existing.presentCount += 1
      }
      return
    }
    byKey.set(place.id, {
      key: place.id,
      label: place.name,
      point: { lon: place.point[0], lat: place.point[1] },
      precision: place.precision,
      presentCount: isPresent ? 1 : 0,
      totalCount: 1,
      stopIndexes: [stopIndex],
      firstStopIndex: stopIndex,
    })
  }
  stops.forEach((stop, stopIndex) => {
    if (stop.place) {
      add(stop.place, stopIndex, stop.presenceTier === 'present')
    } else {
      for (const member of stop.cluster) {
        add(member, stopIndex, (member.presenceTier ?? stop.presenceTier) === 'present')
      }
    }
  })
  return [...byKey.values()].sort((left, right) => (
    right.presentCount - left.presentCount
    || right.totalCount - left.totalCount
    || left.firstStopIndex - right.firstStopIndex
    || left.label.localeCompare(right.label)
  ))
}

// The middle of a cluster's places: where its number is drawn. A cluster is one passage's
// places, so a plain bounding-box centre is enough.
function clusterCentre(places: readonly JourneyPlaceInput[]): readonly [number, number] {
  const longitudes = places.map((place) => place.point[0])
  const latitudes = places.map((place) => place.point[1])
  return [
    (minNumber(longitudes) + maxNumber(longitudes)) / 2,
    (minNumber(latitudes) + maxNumber(latitudes)) / 2,
  ]
}

// Groups single-place stops into shared markers: the same place, or places at the same spot
// (SAME_SPOT_KM: the Euphrates and the Tigris share one confluence point in the data). The map
// never parts these, so the list says they are one spot. Each cluster keeps a marker of its own.
function assignMarkers(stops: JourneyStop[]): void {
  const markers: {
    key: string
    worldId: string | null
    surfaceId: string | null
    levelId: string | null
    placeIds: Set<string>
    point: readonly [number, number]
    stops: JourneyStop[]
  }[] = []
  for (const stop of stops) {
    const worldId = stop.worldId ?? null
    const surfaceId = stop.surfaceId ?? null
    const levelId = stop.levelId ?? null
    if (!stop.place) {
      const key = `m${markers.length + 1}`
      markers.push({ key, worldId, surfaceId, levelId, placeIds: new Set(), point: stop.point, stops: [stop] })
      stop.marker = key
      continue
    }
    const place = stop.place
    const existing = markers.find((marker) => (
      marker.placeIds.size > 0
      && marker.worldId === worldId
      && marker.surfaceId === surfaceId
      && marker.levelId === levelId
      && (marker.placeIds.has(place.id) || (surfaceId === null && greatCircleDistanceKm(marker.point, place.point) < SAME_SPOT_KM))
    ))
    if (existing) {
      existing.placeIds.add(place.id)
      existing.stops.push(stop)
      stop.marker = existing.key
      continue
    }
    const key = `m${markers.length + 1}`
    markers.push({ key, worldId, surfaceId, levelId, placeIds: new Set([place.id]), point: place.point, stops: [stop] })
    stop.marker = key
  }
  for (const marker of markers) {
    if (marker.stops.length < 2) continue
    for (const stop of marker.stops) {
      stop.sharesMarkerWith = marker.stops.filter((other) => other !== stop).map((other) => other.number)
    }
  }
}

export interface CrossSurfaceStopTarget {
  stop: number
  worldId: string | null
  surfaceId: string
  levelId: string | null
  placeName: string
}

/**
 * Inspects adjacent stops around `currentStopNumber` (or stop 1 when unselected) and reports
 * any immediate cross-surface portal jump needed for Previous / Next stepping.
 */
export function crossSurfaceTransitionForStop(
  stops: readonly JourneyStop[],
  currentStopNumber: number | null,
  activeSurfaceId: string,
  defaultSurfaceId = 'earth-globe',
): { previous: CrossSurfaceStopTarget | null; next: CrossSurfaceStopTarget | null } {
  if (stops.length === 0) return { previous: null, next: null }
  const index = currentStopNumber !== null
    ? stops.findIndex((stop) => stop.number === currentStopNumber)
    : 0
  if (index < 0) return { previous: null, next: null }
  const toTarget = (candidate: JourneyStop | undefined): CrossSurfaceStopTarget | null => {
    if (!candidate) return null
    const targetSurfaceId = candidate.surfaceId ?? defaultSurfaceId
    if (targetSurfaceId === activeSurfaceId) return null
    return {
      stop: candidate.number,
      worldId: candidate.worldId ?? null,
      surfaceId: targetSurfaceId,
      levelId: candidate.levelId ?? null,
      placeName: candidate.place?.name ?? candidate.label,
    }
  }
  return {
    previous: toTarget(stops[index - 1]),
    next: toTarget(stops[index + 1]),
  }
}

// The passages a stop or a not-on-the-map entry can open, in the form Read needs.
export function journeyReadable(entry: JourneyStop | JourneyNotOnMapEntry): JourneyReadable | null {
  if (!entry.reference || entry.readItem === null) return null
  return { reference: entry.reference, readItem: entry.readItem, stop: 'number' in entry ? entry.number : null }
}

// The time a shown source belongs to when no stop's own date gives it: the era the books give
// a person or group, or else, when no stop is dated at all, the period the source's book is set
// in by its own catalogue subject. Never the time of any stop.
export interface JourneyEraSources {
  era?: { startYear: number; endYear?: number; label: string; timeLabel: string; note?: string; moveLabel?: string } | null
  setting?: { startYear: number; endYear: number; place: string | null; name: string | null; subject: string } | null
}

/** The years of a person's offices, else of their life, as the era a map opens on; null when no record dates them. */
export function personYears(person: Pick<BookPerson, 'offices' | 'born' | 'died'>): NonNullable<JourneyEraSources['era']> | null {
  const dated = person.offices.filter((office) => Number.isSafeInteger(office.start?.year))
  if (dated.length > 0) {
    const startYear = minBy(dated, (office) => office.start!.year)
    const ends = dated.map((office) => office.end?.year ?? office.start!.year).filter((year) => Number.isSafeInteger(year))
    const endYear = maxNumber(ends, startYear)
    return {
      startYear,
      endYear,
      label: 'the years of their offices',
      timeLabel: formatHistoricalYearSpan(startYear, endYear),
      note: 'From the offices the Rulers and families records give them.',
      moveLabel: `${formatHistoricalYear(startYear)}, when they took office`,
    }
  }
  const born = person.born?.year
  const died = person.died?.year
  const first = Number.isSafeInteger(born) ? born : Number.isSafeInteger(died) ? died : undefined
  if (first === undefined) return null
  const endYear = Number.isSafeInteger(died) && died! >= first ? died! : first
  return {
    startYear: first,
    endYear,
    label: 'their lifetime',
    timeLabel: formatHistoricalYearSpan(first, endYear),
    note: 'From the record of their life in Wikidata.',
    moveLabel: `${formatHistoricalYear(first)}, the start of their life`,
  }
}

export interface JourneyEra {
  // Where the map's year starts, and the last year of the span, when it is known: a reader
  // already inside the span keeps their year.
  startYear: number
  endYear: number | null
  // What the panel says: "In the age of the Patriarchs, c. 2000-1700 BCE (traditional)",
  // "Set in France, Louis XIII, 1610 CE – 1643 CE".
  label: string
  // Where that comes from, in the reader's words.
  note: string
  // How the toast names the move: "about 2000 BCE", "1610 CE, when the book is set".
  moveLabel: string
}

export function journeyEra(view: JourneyView, sources: JourneyEraSources): JourneyEra | null {
  const era = sources.era
  if (era && Number.isSafeInteger(era.startYear)) {
    return {
      startYear: era.startYear,
      endYear: era.endYear !== undefined && Number.isSafeInteger(era.endYear) && era.endYear >= era.startYear ? era.endYear : null,
      label: `In ${era.label}${era.timeLabel ? `, ${era.timeLabel}` : ''}`,
      note: era.note ?? 'The usual span given for this era, not a recorded date.',
      moveLabel: era.moveLabel ?? `about ${formatHistoricalYear(era.startYear)}`,
    }
  }
  const setting = sources.setting
  if (!setting || !Number.isSafeInteger(setting.startYear) || view.stops.some((stop) => stop.year !== undefined)) return null
  const where = [setting.place, setting.name].filter((part): part is string => Boolean(part)).join(', ')
  return {
    startYear: setting.startYear,
    endYear: Number.isSafeInteger(setting.endYear) && setting.endYear >= setting.startYear ? setting.endYear : null,
    label: `Set in ${where ? `${where}, ` : ''}${formatHistoricalYearSpan(setting.startYear, setting.endYear)}`,
    note: `From the book’s catalogue subject “${setting.subject.split('--').map((part) => part.trim()).join(' — ')}”.`,
    moveLabel: `${formatHistoricalYear(setting.startYear)}, when the book is set`,
  }
}

// "12 on the map · 3 not on the map", the panel's subtitle and the map's announcement.
export function journeyCountsLabel(view: JourneyView): string {
  const parts = [`${view.stops.length.toLocaleString('en-US')} on the map`]
  if (view.notOnMap.length > 0) parts.push(`${view.notOnMap.length.toLocaleString('en-US')} not on the map`)
  return parts.join(' · ')
}

// A map object's position from its details as the world map API returns them: its recorded
// location when it has one (cities, finds, landmarks), otherwise a point inside its shape (a
// realm's area). Null when neither exists.
export function featureAnchorPoint(detail: {
  location?: { longitude: number | null; latitude: number | null } | null
  geometry?: { type: string; coordinates: unknown } | null
}): readonly [number, number] | null {
  const longitude = detail.location?.longitude
  const latitude = detail.location?.latitude
  if (typeof longitude === 'number' && typeof latitude === 'number' && Number.isFinite(longitude) && Number.isFinite(latitude)) {
    return [longitude, latitude]
  }
  const geometry = detail.geometry
  if (!geometry) return null
  if (geometry.type === 'Point') return lonLatPair(geometry.coordinates)
  if (geometry.type === 'Polygon') return polygonCentre([geometry.coordinates])
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) return polygonCentre(geometry.coordinates)
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    return lonLatPair(geometry.coordinates[Math.floor(geometry.coordinates.length / 2)])
  }
  return null
}

function lonLatPair(value: unknown): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const [longitude, latitude] = value
  return typeof longitude === 'number' && typeof latitude === 'number' && Number.isFinite(longitude) && Number.isFinite(latitude)
    ? [longitude, latitude]
    : null
}

// The area-weighted centre of the largest polygon's outer ring (the standard shoelace
// centroid); the ring's bounding-box centre when the ring is degenerate.
function polygonCentre(polygons: readonly unknown[]): readonly [number, number] | null {
  let best: { area: number; centre: readonly [number, number] } | null = null
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !Array.isArray(polygon[0])) continue
    const ring = (polygon[0] as unknown[]).map(lonLatPair).filter((point): point is readonly [number, number] => point !== null)
    if (ring.length < 3) continue
    let twiceArea = 0
    let sumX = 0
    let sumY = 0
    for (let index = 0; index < ring.length; index += 1) {
      const [x1, y1] = ring[index]
      const [x2, y2] = ring[(index + 1) % ring.length]
      const cross = x1 * y2 - x2 * y1
      twiceArea += cross
      sumX += (x1 + x2) * cross
      sumY += (y1 + y2) * cross
    }
    const area = Math.abs(twiceArea / 2)
    let centre: readonly [number, number]
    if (area > 1e-12) {
      centre = [sumX / (3 * twiceArea), sumY / (3 * twiceArea)]
    } else {
      const longitudes = ring.map((point) => point[0])
      const latitudes = ring.map((point) => point[1])
      centre = [(minNumber(longitudes) + maxNumber(longitudes)) / 2, (minNumber(latitudes) + maxNumber(latitudes)) / 2]
    }
    if (!best || area > best.area) best = { area, centre }
  }
  return best?.centre ?? null
}
