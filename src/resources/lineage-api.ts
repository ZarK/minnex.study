import type { Relation, TreeRecord } from '../domain/lineage-graph'
import type { LineagePersonRef, LineageDate, BookFamiliesOfWork, BookPerson, LineageOffice, LineagePerson, OfficeSuccession, RealmRulers, ReignContext } from '../domain/lineage'
import type { WorldCalendarConfig } from '../domain/world-calendar'
import { apiUrl } from './api-url.ts'

export class LineageProblem extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function worldParam(world?: string): { world?: string } {
  return world && world !== 'earth' ? { world } : {}
}

async function getJson<T>(path: string, query: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(name, String(value))
  }
  const qs = params.toString()
  const url = qs ? `/api/lineage/${path}${path.includes('?') ? '&' : '?'}${qs}` : `/api/lineage/${path}`
  const response = await fetch(apiUrl(url), { cache: 'no-store', signal })
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
    throw new LineageProblem(payload?.error?.message ?? `Request failed with HTTP ${response.status}.`, response.status)
  }
  return await response.json() as T
}

export interface LineageRange {
  from?: number
  to?: number
}

export interface LineageWorldInfo {
  worldId: string
  title: string
  source?: string
  installed: boolean
  hasLineageData: boolean
  officeCount: number
  peopleCount: number
  calendar?: WorldCalendarConfig
}

export const fetchLineageWorlds = (signal?: AbortSignal) =>
  getJson<{ worlds: readonly LineageWorldInfo[] }>('worlds', {}, signal)

export const fetchLineageOffices = (query: string, signal?: AbortSignal, world?: string) =>
  getJson<{ installed: boolean; offices: readonly LineageOffice[] }>('offices', { q: query, ...worldParam(world) }, signal)

export const fetchSuccession = (office: string, range: LineageRange, signal?: AbortSignal, world?: string) =>
  getJson<OfficeSuccession>('succession', { office, ...range, ...worldParam(world) }, signal)

export const fetchLineagePerson = (id: string, signal?: AbortSignal, world?: string) =>
  getJson<LineagePerson>('person', { id, ...worldParam(world) }, signal)

/** Where a ruler's realm is on the world map: `target` is null when the map does not draw it in their years. */
export interface PersonOnMap {
  realm: string | null
  target: { id: string; name: string; year: number } | null
  nearestTarget?: {
    id: string
    name: string
    year: number
    startYear: number
    endYear: number
    direction: 'before' | 'after'
  } | null
  mapReady: boolean
}

export const fetchPersonOnMap = (person: string, office: string | undefined, signal?: AbortSignal, world?: string) =>
  getJson<PersonOnMap>('on-map', { person, office, ...worldParam(world) }, signal)

export const fetchReignContext = (person: string, office: string | undefined, signal?: AbortSignal, world?: string) =>
  getJson<ReignContext>('reign', { person, office, ...worldParam(world) }, signal)

export async function fetchRealmRulers(
  realm: { id: string | null; names: readonly string[] },
  year: number,
  signal?: AbortSignal,
  world?: string,
): Promise<RealmRulers> {
  const names = realm.names.map((name) => `name=${encodeURIComponent(name)}`).join('&')
  return getJson<RealmRulers>(`rulers?${names}`, { id: realm.id ?? undefined, year, ...worldParam(world) }, signal)
}

/** The families the installed books record, per book; `query` keeps people by name. */
export const fetchBookFamilies = (query: string, signal?: AbortSignal, world?: string) =>
  getJson<{ books: readonly BookFamiliesOfWork[]; packPeople: number }>('book-families', { q: query, ...worldParam(world) }, signal)

/** One person an installed book names; a 404 for an id no installed book names. */
export const fetchBookPerson = (id: string, signal?: AbortSignal, world?: string) =>
  getJson<BookPerson>('book-person', { id, ...worldParam(world) }, signal)

/** The same, or null: for a card that shows a family only where one is recorded. */
export const fetchKnownBookPerson = (id: string, signal?: AbortSignal, world?: string) =>
  fetchBookPerson(id, signal, world).catch((error: unknown) => {
    if (error instanceof LineageProblem && error.status === 404) return null
    throw error
  })

export interface LineageFoundPerson {
  id: string
  label: string
  born?: LineageDate
  died?: LineageDate
  offices: readonly { id: string; label: string; start?: LineageDate; end?: LineageDate }[]
}

export interface LineageFound {
  installed: boolean
  people: readonly LineageFoundPerson[]
  offices: readonly LineageOffice[]
}

/** The rulers, people and offices whose names match what was typed in the main search. */
export const fetchLineageFind = (query: string, signal?: AbortSignal, world?: string) =>
  getJson<LineageFound>('find', { q: query, ...worldParam(world) }, signal)

// ---- The family graph, in parts -----------------------------------------------------------------

export interface TreeStart {
  root: string
  // Everyone in the first view, so the rest can be fetched in parts after the first page.
  ids: readonly string[]
  people: readonly TreeRecord[]
  total: number
}

export interface TreePage {
  total: number
  people: readonly TreeRecord[]
}

export interface HouseSummary {
  id: string
  label: string
  members: number
  rulers: number
  from?: number
  to?: number
  realms: readonly { id: string; label: string }[]
  firstRulers: readonly LineagePersonRef[]
  earliest: LineagePersonRef | null
}

export const fetchTreeStart = (person: string, signal?: AbortSignal, world?: string) =>
  getJson<TreeStart>('tree', { person, ...worldParam(world) }, signal)

export async function fetchTreePeople(ids: readonly string[], signal?: AbortSignal, world?: string): Promise<readonly TreeRecord[]> {
  const query = ids.map((id) => `id=${encodeURIComponent(id)}`).join('&')
  return (await getJson<{ people: readonly TreeRecord[] }>(`people?${query}`, worldParam(world), signal)).people
}

export const fetchTreeRelatives = (person: string, relation: Relation, offset: number, signal?: AbortSignal, world?: string) =>
  getJson<TreePage>('relatives', { person, relation, offset, limit: 30, ...worldParam(world) }, signal)

export const fetchHouse = (id: string, signal?: AbortSignal, world?: string) =>
  getJson<HouseSummary>('house', { id, ...worldParam(world) }, signal)

export const fetchHouseMembers = (id: string, offset: number, signal?: AbortSignal, world?: string) =>
  getJson<TreePage>('house-members', { id, offset, limit: 40, ...worldParam(world) }, signal)

export const fetchOfficeHolders = (
  office: string,
  range: LineageRange,
  offset: number,
  signal?: AbortSignal,
  options?: { focus?: string; world?: string },
) =>
  getJson<TreePage & { office: { id: string; label: string }; offset?: number; hasEarlier?: boolean; hasLater?: boolean }>(
    'office-holders',
    { office, ...range, offset, limit: 40, ...(options?.focus ? { focus: options.focus } : {}), ...worldParam(options?.world) },
    signal,
  )

// ---- All-holders macro skeleton (Dynasty Islands & Semantic Zoom) -------------------------------

export interface SkeletonHolder {
  id: string
  label: string
  start?: number
  end?: number
  born?: number
  died?: number
  primaryHouse?: string
  houses: readonly string[]
  ruled: true
}

export interface SkeletonLink {
  from: string
  to: string
  kind: 'parent-of' | 'partner-of' | 'bridge'
  bridgeName?: string
}

export interface DynastyIslandRuler {
  id: string
  label: string
  start?: number
  end?: number
}

export interface DynastyIsland {
  id: string
  houseId: string
  label: string
  startYear?: number
  endYear?: number
  ongoing?: boolean
  monarchCount: number
  topRulers: readonly DynastyIslandRuler[]
  memberIds: readonly string[]
}

export type DynastyBridgeKind = 'descent' | 'maternal' | 'marriage' | 'elected' | 'succession'

export interface DynastyBridge {
  id: string
  fromIslandId: string
  toIslandId: string
  year?: number
  kind: DynastyBridgeKind
  label: string
  fromPersonId?: string
  toPersonId?: string
  viaPersonLabel?: string
}

export interface OfficeSkeleton {
  office: {
    id: string
    label: string
    total: number
  }
  holders: readonly SkeletonHolder[]
  links: readonly SkeletonLink[]
  islands: readonly DynastyIsland[]
  bridges: readonly DynastyBridge[]
}

export const fetchOfficeSkeleton = (
  office: string,
  range: LineageRange = {},
  signal?: AbortSignal,
  world?: string,
) =>
  getJson<OfficeSkeleton>('office-skeleton', { office, ...range, ...worldParam(world) }, signal)
