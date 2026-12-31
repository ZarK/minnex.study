// Loads a journey: the ordered source (loadSourceList), then the located places and real
// dates of each of its items, then the numbered stops (buildJourney). Every lookup goes to
// the local server's installed data, so a journey works offline once the books and maps are
// installed.
//
// How each item is looked up:
//   - a passage or highlight: the places its verses or lines name (/api/atlas/places), one
//     corpus per reference, so a Note can mix books. Which units name any place at all, and
//     whether a dated record covers them, comes first from the batched reference-anchors
//     route, so only units that do name a place are fetched one by one.
//   - a place link: the place's own record (/api/atlas/entity-places).
//   - a map link: the realm, city, or find in the world map at the link's year
//     (/api/atlas/world/features/:id).
// A failed lookup never becomes "no place": the item is listed as not checked.

import type { BookSetting, Reference } from '../domain/corpus'
import {
  buildJourney,
  featureAnchorPoint,
  journeyInputFromEntityJourney as toEntityJourneyInput,
  personYears,
  type EntityJourneyPayload,
  type EntityJourneyStopPayload,
  type EntityJourneyStopPlacePayload,
  type EntityJourneyUnmappedPayload,
  type JourneyContext,
  type JourneyEraSources,
  type JourneyPlaceInput,
  type JourneyView,
  type LocatedItem,
} from '../domain/journey'
import type { FeatureTarget } from '../domain/notes'
import type { ReferenceAnchor } from '../domain/anchors'
import type { JourneyOrder, SourceRef } from '../screens/app-routes'
import { apiUrl } from './api-url.ts'
import { fetchReferenceAnchors } from './anchors-api'
import { fetchEntityPlaces, fetchPlaces, type AtlasPlace } from './atlas-api'
import { fetchBookSetting, fetchPassage, listCorpora } from './corpus-api'
import { fetchEntityPassages } from './graph-api'
import { fetchKnownBookPerson } from './lineage-api'
import { loadSourceList, type SourceItem, type SourceList } from './source-references'
import { fetchWorldFeature } from './world-atlas-api'

// Wire payload returned by GET /api/atlas/entity-journey?id=...
export type EntityJourneyStopPlaceResponse = EntityJourneyStopPlacePayload
export type EntityJourneyStopResponse = EntityJourneyStopPayload
export type EntityJourneyUnmappedPassageResponse = EntityJourneyUnmappedPayload
export interface EntityJourneyResponse extends Omit<EntityJourneyPayload, 'setting'> {
  setting: BookSetting | null
}

// Everything buildJourney needs. Kept so the atlas can switch between the source's order and
// Time order without fetching again.
export interface JourneyInput {
  list: SourceList
  locatedByItem: readonly (LocatedItem | undefined)[]
  context: JourneyContext
  // For a person's or group's passages: the era the books give them, which may set the map's
  // starting year. Never the time of any stop.
  era: JourneyEraSources['era']
  // The period the source's book is set in, from its installed edition's own metadata: the
  // map's starting year when no stop carries a date. Never the time of any stop.
  setting: BookSetting | null
  // Optional server-scored metadata from GET /api/atlas/entity-journey.
  hasVerifiedTravel?: boolean
  paratextSkipped?: number
  includeParatext?: boolean
  subjectEntityKey?: string
  subjectLabel?: string
  preScored?: boolean
}

export async function fetchEntityJourney(
  entityId: string,
  options?: { signal?: AbortSignal; includeParatext?: boolean },
): Promise<EntityJourneyResponse> {
  const params = new URLSearchParams({ id: entityId })
  if (options?.includeParatext) params.set('includeParatext', '1')
  const response = await fetch(apiUrl(`/api/atlas/entity-journey?${params.toString()}`), {
    cache: 'no-store',
    signal: options?.signal,
  })
  if (!response.ok) {
    let problem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: { code: string; message: string } }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: { code: string; message: string } }
    error.problem = problem
    throw error
  }
  return await response.json() as EntityJourneyResponse
}

export function journeyInputFromEntityJourney(
  entityId: string,
  payload: EntityJourneyResponse,
): JourneyInput {
  return {
    ...toEntityJourneyInput(entityId, payload),
    setting: payload.setting ?? null,
  }
}

// The reference-anchors route answers at most 200 addresses; 80 keeps each request's query
// string well inside the server's header limit even for long addresses.
const ANCHOR_BATCH_SIZE = 80
// Single lookups run a few at a time so a large source never floods the local server.
const LOOKUP_CONCURRENCY = 6
// A range or chapter is looked up verse by verse up to this many units.
const UNIT_LIMIT = 120
const PLACE_CACHE_LIMIT = 4000

// Lookups that found places, kept for the session: reopening a journey, or switching its
// order, never asks again. Empty answers are not kept, so installing a map pack later is
// picked up on the next open.
const placeCache = new Map<string, readonly JourneyPlaceInput[]>()
let preferredEditionsRequest: Promise<ReadonlyMap<string, string>> | null = null

export async function loadJourney(
  source: SourceRef,
  order: JourneyOrder | undefined,
  options?: { signal?: AbortSignal; includeParatext?: boolean },
): Promise<JourneyView> {
  const input = await loadJourneyInput(source, options)
  return buildJourney(input, order)
}

export async function loadJourneyInput(
  source: SourceRef,
  options?: { signal?: AbortSignal; includeParatext?: boolean },
): Promise<JourneyInput> {
  const signal = options?.signal

  // Fast server-scored single-request path for entity journeys (1 call instead of 60+!).
  // Falls back cleanly to the legacy client-side path if the route is unavailable in older mocks.
  if (source.kind === 'entity') {
    try {
      const payload = await fetchEntityJourney(source.entityId, { signal, includeParatext: options?.includeParatext })
      throwIfAborted(signal)
      return journeyInputFromEntityJourney(source.entityId, payload)
    } catch (error) {
      if (isAbortError(error)) throw error
      // Fall through to legacy client-side resolution below.
    }
  }

  const list = await loadSourceList(source, { signal })
  throwIfAborted(signal)

  const [passageItems, linkItems, subjectPlaces, entity] = await Promise.all([
    locatePassages(list, signal),
    locateLinks(list.items, signal),
    source.kind === 'entity' ? locateEntity(source.entityId, signal).then((located) => located.places).catch(() => []) : Promise.resolve([]),
    source.kind === 'entity' ? entityTime(source.entityId, signal) : Promise.resolve(null),
  ])
  throwIfAborted(signal)
  const setting = await bookSetting(entity?.book ?? mainBook(list), signal)
  throwIfAborted(signal)

  const locatedByItem = list.items.map((_item, index) => passageItems.get(index) ?? linkItems.get(index))
  return { list, locatedByItem, context: { subjectPlaces }, era: entity?.era ?? null, setting }
}

// The book most of the source's passages come from, or null when it has none.
function mainBook(list: SourceList): { corpusId: string; workId: string } | null {
  const counts = new Map<string, { book: { corpusId: string; workId: string }; count: number }>()
  for (const item of list.items) {
    const reference = item.reference
    if (!reference?.corpusId) continue
    const seen = counts.get(reference.workId)
    counts.set(reference.workId, { book: { corpusId: reference.corpusId, workId: reference.workId }, count: (seen?.count ?? 0) + 1 })
  }
  let best: { book: { corpusId: string; workId: string }; count: number } | null = null
  for (const candidate of counts.values()) {
    if (best === null || candidate.count > best.count) best = candidate
  }
  return best?.book ?? null
}

// The period a book is set in, when its installed edition says. A failed lookup is no setting:
// the map simply keeps the reader's year.
async function bookSetting(book: { corpusId: string; workId: string } | null, signal: AbortSignal | undefined): Promise<BookSetting | null> {
  if (!book) return null
  try {
    return (await fetchBookSetting(book.corpusId, book.workId)).setting
  } catch (error) {
    if (isAbortError(error)) throw error
    return null
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('The journey request was cancelled.', 'AbortError')
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function problemCode(error: unknown): string | null {
  const problem = (error as { problem?: { code?: unknown } } | null)?.problem
  return typeof problem?.code === 'string' ? problem.code : null
}

async function mapWithConcurrency<Item, Result>(items: readonly Item[], task: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results = new Array<Result>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, items.length) }, worker))
  return results
}

function rememberPlaces(key: string, places: readonly JourneyPlaceInput[]): void {
  if (places.length === 0) return
  if (placeCache.size >= PLACE_CACHE_LIMIT) {
    const oldest = placeCache.keys().next().value
    if (oldest !== undefined) placeCache.delete(oldest)
  }
  placeCache.set(key, places)
}

// A place record's position: its installed point, or the centre the data gives for an
// approximate place. A region, path, or competing identifications give no single point,
// and a place with no known location gives none: neither is ever pinned.
function placeInput(place: AtlasPlace): JourneyPlaceInput | null {
  const geometry = place.geometry
  if (!geometry || (geometry.kind !== 'point' && geometry.kind !== 'approximate')) return null
  const coordinates = geometry.coordinates
  if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return null
  if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return null
  const input: JourneyPlaceInput = {
    id: place.id,
    label: place.label,
    point: [coordinates[0], coordinates[1]],
    precision: geometry.kind === 'point' ? 'exact' : 'approximate',
    kind: 'place',
  }
  if (place.entityIds && place.entityIds.length > 0) input.entityIds = [...place.entityIds]
  return input
}

function locatedPlaces(places: readonly AtlasPlace[]): JourneyPlaceInput[] {
  return places.map(placeInput).filter((place): place is JourneyPlaceInput => place !== null)
}

// --- passages ---------------------------------------------------------------------------

interface UnitLookup {
  places: readonly JourneyPlaceInput[]
  event?: ReferenceAnchor['event']
  failed: boolean
}

// The edition each book's text is read from (book id → edition id) when a range or chapter
// has to be split into its verses, or a stop shows its passage's first lines: an installed
// English edition when there is one.
export function preferredEditions(): Promise<ReadonlyMap<string, string>> {
  if (!preferredEditionsRequest) {
    preferredEditionsRequest = listCorpora()
      .then(({ corpora }) => {
        const editions = new Map<string, string>()
        for (const corpus of corpora) {
          const installed = corpus.editions.filter((edition) => edition.installed)
          for (const work of corpus.works) {
            const ownEditions = installed.filter((edition) => edition.workId === work.id)
            const ownPreferred = ownEditions.find((edition) => edition.language.toLowerCase().startsWith('en')) ?? ownEditions[0]
            if (ownPreferred) editions.set(work.id, ownPreferred.id)
          }
        }
        return editions
      })
      .catch((error: unknown) => {
        preferredEditionsRequest = null
        throw error
      })
  }
  return preferredEditionsRequest
}

// The unit addresses a passage covers, read from the installed text: every verse of a range
// or a chapter. When the text cannot be read, the passage's own start and end stand in.
async function passageUnits(reference: Reference): Promise<string[]> {
  const fallback = [...new Set([reference.start, reference.end])]
  try {
    const editionId = reference.editionId || (await preferredEditions()).get(reference.workId)
    if (!editionId) return fallback
    const passage = await fetchPassage(
      reference.corpusId,
      [editionId],
      reference.start,
      reference.end !== reference.start ? { range: reference.end } : undefined,
    )
    const units = passage.editions.find((edition) => edition.editionId === editionId)?.units ?? passage.editions[0]?.units ?? []
    const addresses = [...new Set(units.map((unit) => unit.address))].slice(0, UNIT_LIMIT)
    return addresses.length > 0 ? addresses : fallback
  } catch {
    return fallback
  }
}

async function lookUpUnits(corpusId: string, addresses: readonly string[], signal: AbortSignal | undefined): Promise<Map<string, UnitLookup>> {
  const lookups = new Map<string, UnitLookup>()
  const anchors = new Map<string, ReferenceAnchor>()
  const batches: string[][] = []
  for (let start = 0; start < addresses.length; start += ANCHOR_BATCH_SIZE) batches.push(addresses.slice(start, start + ANCHOR_BATCH_SIZE))
  await mapWithConcurrency(batches, async (batch) => {
    try {
      for (const anchor of await fetchReferenceAnchors(corpusId, batch, { signal })) anchors.set(anchor.address, anchor)
    } catch (error) {
      if (isAbortError(error)) throw error
      // Without anchors every unit of this batch is looked up on its own below.
    }
  })

  const needPlaces: string[] = []
  for (const address of addresses) {
    const anchor = anchors.get(address)
    const cached = placeCache.get(`${corpusId}|${address}`)
    if (cached) lookups.set(address, { places: cached, event: anchor?.event, failed: false })
    else if (anchor && anchor.placeCount === 0) lookups.set(address, { places: [], event: anchor.event, failed: false })
    else needPlaces.push(address)
  }

  await mapWithConcurrency(needPlaces, async (address) => {
    const anchor = anchors.get(address)
    try {
      const places = locatedPlaces((await fetchPlaces(corpusId, address, { signal })).places)
      rememberPlaces(`${corpusId}|${address}`, places)
      lookups.set(address, { places, event: anchor?.event, failed: false })
    } catch (error) {
      if (isAbortError(error)) throw error
      lookups.set(address, { places: [], event: anchor?.event, failed: true })
    }
  })
  return lookups
}

interface PassageWork {
  itemIndex: number
  reference: Reference
  units: string[]
  expanded: boolean
}

// Sources the reader made (a Note, a folder) and a passage from Reading can name a range or
// a whole chapter; search results and a person's passages are single verses already.
function mayNameContainers(list: SourceList): boolean {
  return list.source.kind === 'note' || list.source.kind === 'folder' || list.source.kind === 'passage'
}

async function locatePassages(list: SourceList, signal: AbortSignal | undefined): Promise<Map<number, LocatedItem>> {
  const work: PassageWork[] = []
  list.items.forEach((item, itemIndex) => {
    if (!item.reference) return
    work.push({ itemIndex, reference: item.reference, units: [item.reference.start], expanded: false })
  })

  // A range is split into its units before anything is looked up.
  const ranges = work.filter((entry) => entry.reference.end && entry.reference.end !== entry.reference.start)
  await mapWithConcurrency(ranges, async (entry) => {
    entry.units = await passageUnits(entry.reference)
    entry.expanded = true
  })
  throwIfAborted(signal)

  const lookups = await lookUpAll(work, signal)

  // A single address that names no place may be a chapter or a canonical range: read its
  // units and look those up too.
  if (mayNameContainers(list)) {
    const containers = work.filter((entry) => !entry.expanded && entry.units.every((address) => {
      const lookup = lookups.get(`${entry.reference.corpusId}|${address}`)
      return lookup !== undefined && !lookup.failed && lookup.places.length === 0
    }))
    await mapWithConcurrency(containers, async (entry) => {
      entry.units = await passageUnits({ ...entry.reference, end: entry.reference.start })
      entry.expanded = true
    })
    throwIfAborted(signal)
    const more = await lookUpAll(containers.filter((entry) => entry.units.some((address) => !lookups.has(`${entry.reference.corpusId}|${address}`))), signal)
    for (const [key, lookup] of more) lookups.set(key, lookup)
  }

  const located = new Map<number, LocatedItem>()
  for (const entry of work) {
    const places: JourneyPlaceInput[] = []
    const seen = new Set<string>()
    let failed = false
    let event: ReferenceAnchor['event']
    for (const address of entry.units) {
      const lookup = lookups.get(`${entry.reference.corpusId}|${address}`)
      if (!lookup || lookup.failed) {
        failed = true
        continue
      }
      if (!event && lookup.event) event = lookup.event
      for (const place of lookup.places) {
        if (seen.has(place.id)) continue
        seen.add(place.id)
        places.push(place)
      }
    }
    const item: LocatedItem = { places }
    // A dated record from an installed dataset that covers this passage.
    if (event && Number.isSafeInteger(event.year)) {
      item.year = event.year
      item.yearLabel = event.timeLabel
    }
    if (failed && places.length === 0) item.unchecked = true
    located.set(entry.itemIndex, item)
  }
  return located
}

// Looks up every unit of the given passages, one batch per book.
async function lookUpAll(work: readonly PassageWork[], signal: AbortSignal | undefined): Promise<Map<string, UnitLookup>> {
  const byCorpus = new Map<string, Set<string>>()
  for (const entry of work) {
    const addresses = byCorpus.get(entry.reference.corpusId) ?? new Set<string>()
    for (const address of entry.units) addresses.add(address)
    byCorpus.set(entry.reference.corpusId, addresses)
  }
  const lookups = new Map<string, UnitLookup>()
  await Promise.all([...byCorpus].map(async ([corpusId, addresses]) => {
    const corpusLookups = await lookUpUnits(corpusId, [...addresses], signal)
    for (const [address, lookup] of corpusLookups) lookups.set(`${corpusId}|${address}`, lookup)
  }))
  return lookups
}

// --- links ------------------------------------------------------------------------------

// The years a person or group belongs to, from the best record there is, in this order: the years of the
// offices the Rulers and families records give them, then their recorded life, then the era the books give
// ("living about 2000 BCE"). Also the book they come from. A failed lookup is neither: the map keeps the
// reader's year.
async function entityTime(entityId: string, signal: AbortSignal | undefined): Promise<{ era: JourneyInput['era']; book: { corpusId: string; workId: string } | null } | null> {
  try {
    const entity = (await fetchEntityPassages(entityId, { signal })).entity
    const person = await fetchKnownBookPerson(entityId, signal).catch((error: unknown) => {
      if (isAbortError(error)) throw error
      return null
    })
    const booksEra = entity.era && Number.isSafeInteger(entity.era.startYear)
      ? { startYear: entity.era.startYear, endYear: entity.era.endYear, label: entity.era.label, timeLabel: entity.era.timeLabel }
      : null
    return { era: (person ? personYears(person) : null) ?? booksEra, book: entity.corpusId ? { corpusId: entity.corpusId, workId: entity.workId } : null }
  } catch (error) {
    if (isAbortError(error)) throw error
    return null
  }
}

async function locateEntity(entityId: string, signal: AbortSignal | undefined): Promise<LocatedItem> {
  const key = `entity|${entityId}`
  const cached = placeCache.get(key)
  if (cached) return { places: cached }
  const places = locatedPlaces((await fetchEntityPlaces(entityId, { signal })).places)
  rememberPlaces(key, places)
  return { places }
}

async function locateFeature(target: FeatureTarget, signal: AbortSignal | undefined): Promise<LocatedItem> {
  try {
    const detail = await fetchWorldFeature(target.featureId, { signal, year: target.year })
    const point = featureAnchorPoint(detail)
    if (!point) return { places: [] }
    const exact = target.featureKind === 'city' || target.featureKind === 'find'
    return {
      places: [{
        id: target.featureId,
        label: target.label || detail.displayName || detail.name,
        point,
        precision: exact ? 'exact' : 'approximate',
        kind: target.featureKind,
      }],
    }
  } catch (error) {
    if (isAbortError(error)) throw error
    // Not in the installed world map: honestly not on the map. Anything else (the world
    // map still preparing, a failed request) could not be checked.
    if (problemCode(error) === 'not-found' || problemCode(error) === 'http-404') return { places: [] }
    return { places: [], unchecked: true }
  }
}

async function locateLinks(items: readonly SourceItem[], signal: AbortSignal | undefined): Promise<Map<number, LocatedItem>> {
  const located = new Map<number, LocatedItem>()
  const lookups: { itemIndex: number; run: () => Promise<LocatedItem> }[] = []
  items.forEach((item, itemIndex) => {
    if (item.reference) return
    const target = item.target
    if (target?.kind === 'entity') {
      // A person or group has no location of its own; only a place, or a link whose kind
      // is not known, is looked up.
      if (item.entityKind && item.entityKind !== 'place') {
        located.set(itemIndex, { places: [] })
        return
      }
      lookups.push({
        itemIndex,
        run: () => locateEntity(target.entityId, signal).catch((error: unknown) => {
          if (isAbortError(error)) throw error
          return { places: [], unchecked: true }
        }),
      })
      return
    }
    if (target?.kind === 'feature') {
      lookups.push({ itemIndex, run: () => locateFeature(target, signal) })
      return
    }
    // A Note link, or an unavailable highlight: nothing to place.
    located.set(itemIndex, { places: [] })
  })
  const results = await mapWithConcurrency(lookups, (lookup) => lookup.run())
  lookups.forEach((lookup, index) => located.set(lookup.itemIndex, results[index]))
  return located
}
