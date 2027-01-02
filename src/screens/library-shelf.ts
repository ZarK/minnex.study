// The Library as a shelf (ResourceLibraryWorkspace.tsx), free of React so it is unit-tested
// (tests/library-shelf.test.mjs): which books and maps are on this device and which are still
// to get, how they sit on the shelf (by subject, each work gathering its editions and its
// people and places), what the counts count, the one thing each row does, the badge a row
// shows only when something is unusual, what removing one turns off, and which book a
// reading resource opens.
//
// Subjects, works, and the editions each resource holds come from the server with each
// resource (server/resource-categories.mjs, and the corpus adapters through
// server/corpus/corpus-registry.mjs); nothing here names a title or one of the subjects.
//
// Tests import this module directly under Node's type stripping, so only type imports may
// reach other modules.

import type { Corpus } from '../domain/corpus'
import type { ResourceCatalogItem, ResourceCategory, ResourceEntry, ResourceState, ResourceStatus } from '../resources/resource-api'
import type { AtlasLayerRequest } from './app-routes'

export type LibraryTab = 'device' | 'get'
// Everything, updates ready on this device, or one subject by its category id.
export type LibraryFilter = string
export const ALL_SUBJECTS: LibraryFilter = 'all'
export const UPDATES_FILTER: LibraryFilter = 'updates'

// On this device: strictly downloaded offline books and packs that have finished activating
// and indexing. Online-only services (such as OpenHistoricalMap) are never counted as stored
// on this device; they sit in a quiet "Online maps" section in Get more. Anything currently
// downloading or building its offline index stays in Get more where the reader started it.
export function isOnDevice(entry: ResourceEntry): boolean {
  return entry.resource.delivery !== 'live' && entry.state.activeVersion !== null && entry.state.status !== 'indexing'
}

export function hasDeviceUpdate(entry: ResourceEntry): boolean {
  return entry.resource.delivery !== 'live' && entry.state.status === 'update-available' && entry.state.activeVersion !== null
}

// Companion evidence packs (e.g. Odyssey people & places, Bible people & places) are fetched
// automatically with their work rather than listed as separate items to fetch in Library.
export function isCompanionEvidence(entry: ResourceEntry): boolean {
  return entry.resource.kind === 'evidence' && Boolean(entry.resource.work)
}

// Companion downloadable resources that should automatically be acquired alongside a primary pack:
// - a book (corpus) automatically pulls its companion evidence pack (people and places)
// - the World history atlas automatically pulls historical-map (Natural Earth land polygons,
//   coastlines, lakes, rivers, and Pleiades ancient places) while it is still available, so
//   political realm borders never render floating over ocean water without continents.
export function companionResourcesToAcquire(
  entry: ResourceEntry,
  allEntries: readonly ResourceEntry[],
): ResourceEntry[] {
  if (entry.resource.kind === 'corpus' && entry.resource.work) {
    return allEntries.filter(
      (candidate) =>
        candidate.resource.kind === 'evidence'
        && candidate.resource.delivery === 'download'
        && candidate.resource.work?.id === entry.resource.work?.id
        && candidate.state.status === 'available',
    )
  }
  if (entry.resource.id === 'world-history-atlas') {
    return allEntries.filter(
      (candidate) =>
        candidate.resource.id === 'historical-map'
        && candidate.resource.delivery === 'download'
        && candidate.state.status === 'available',
    )
  }
  return []
}

// Deferred showcase / non-Earth world entries are never shown in the Library in 0.9.0.
export function isDeferredShowcaseOrWorld(entry: ResourceEntry): boolean {
  if (/^showcase-/iu.test(entry.resource.id)) return true
  const worldId = entry.resource.worldId?.trim()
  return Boolean(worldId && worldId !== 'earth')
}

export function inLibraryTab(entry: ResourceEntry, tab: LibraryTab): boolean {
  if (isCompanionEvidence(entry) || isDeferredShowcaseOrWorld(entry)) return false
  return tab === 'device' ? isOnDevice(entry) : !isOnDevice(entry)
}

export function matchesLibraryFilter(entry: ResourceEntry, filter: LibraryFilter): boolean {
  if (filter === ALL_SUBJECTS) return true
  if (filter === UPDATES_FILTER) return hasDeviceUpdate(entry)
  return entry.resource.category.id === filter
}

export function isLocalPack(resource: Pick<ResourceCatalogItem, 'trustTier'>): boolean {
  return resource.trustTier === 'local'
}

export function isPublisherPack(resource: Pick<ResourceCatalogItem, 'trustTier'>): boolean {
  return resource.trustTier === 'publisher'
}

export function needsLicenseAcceptance(resource: Pick<ResourceCatalogItem, 'license'>): boolean {
  return resource.license?.acceptance === 'required' && resource.license.accepted !== true
}

// "Filter books and maps": the title, the work it belongs to, its subject, summary, source,
// contents, and language, and each edition it holds with its book and language, so
// "english" finds the Odyssey's translations and "prose edda" finds the Eddas.
export function matchesLibraryText(entry: ResourceEntry, text: string): boolean {
  const wanted = text.trim().toLocaleLowerCase()
  if (!wanted) return true
  const { catalogSourceTitle, category, editions, languageName, scope, shelf, sourceName, summary, tier, tierLabel, title, trustTier, work } = entry.resource
  const editionWords = editions.flatMap((edition) => [edition.label, edition.corpusLabel, edition.languageName])
  const shelfWords = shelf ? [shelf.author, shelf.series?.title ?? '', shelf.setting, shelf.region] : []
  return [
    title,
    work?.title ?? '',
    category.label,
    summary,
    sourceName,
    catalogSourceTitle ?? '',
    trustTier === 'local' ? 'local' : '',
    scope,
    languageName ?? '',
    tier ?? '',
    tierLabel ?? '',
    ...shelfWords,
    ...editionWords,
  ].join(' ').toLocaleLowerCase().includes(wanted)
}

// Other downloadable resources belonging to the same mutually exclusive quality tier group
// (e.g. Default vs Low terrain relief), ordered with installed siblings first, then Default before Low.
const TIER_ORDER: Readonly<Record<string, number>> = { default: 0, low: 1, high: 2 }

export function tierGroupSiblings(entry: ResourceEntry, allEntries: readonly ResourceEntry[]): ResourceEntry[] {
  const group = entry.resource.tierGroup
  if (!group) return []
  return allEntries
    .filter((candidate) => candidate.resource.id !== entry.resource.id && candidate.resource.tierGroup === group)
    .sort((left, right) => {
      const leftInstalled = isOnDevice(left) ? 0 : 1
      const rightInstalled = isOnDevice(right) ? 0 : 1
      if (leftInstalled !== rightInstalled) return leftInstalled - rightInstalled
      const leftOrder = TIER_ORDER[left.resource.tier ?? ''] ?? 9
      const rightOrder = TIER_ORDER[right.resource.tier ?? ''] ?? 9
      if (leftOrder !== rightOrder) return leftOrder - rightOrder
      return left.resource.title.localeCompare(right.resource.title, 'en')
    })
}

export function installedTierSibling(entry: ResourceEntry, allEntries: readonly ResourceEntry[]): ResourceEntry | null {
  return tierGroupSiblings(entry, allEntries).find(isOnDevice) ?? null
}

// --- the novels ---------------------------------------------------------------------------

export const NOVELS_SHELF_ID = 'historical-novels'
export const ANY_TIME = 'any'
export const ANYWHERE = 'anywhere'

const NOVEL_ERAS = [
  { value: 'before-1500', label: 'Before 1500', from: -Infinity, to: 1499 },
  { value: '1500-1799', label: '1500 to 1799', from: 1500, to: 1799 },
  { value: 'from-1800', label: '1800 onward', from: 1800, to: Infinity },
] as const

export interface NovelFilterOption {
  value: string
  label: string
  count: number
}

const eraFits = (entry: ResourceEntry, era: (typeof NOVEL_ERAS)[number]) => {
  const { shelf } = entry.resource
  return Boolean(shelf) && shelf!.startYear <= era.to && shelf!.endYear >= era.from
}

export function matchesNovelFilters(entry: ResourceEntry, region: string, era: string): boolean {
  if (region !== ANYWHERE && entry.resource.shelf?.region !== region) return false
  const wanted = NOVEL_ERAS.find((candidate) => candidate.value === era)
  return !wanted || eraFits(entry, wanted)
}

/** The regions and periods the novels in view are set in, each with how many. */
export function novelFilterOptions(entries: readonly ResourceEntry[], region = ANYWHERE, era = ANY_TIME): { regions: NovelFilterOption[]; eras: NovelFilterOption[] } {
  const novels = entries.filter((entry) => entry.resource.shelf)
  const count = (regionValue: string, eraValue: string) => novels.filter((entry) => matchesNovelFilters(entry, regionValue, eraValue)).length
  const regions = [...new Set(novels.map((entry) => entry.resource.shelf!.region))].sort((left, right) => left.localeCompare(right, 'en'))
  return {
    regions: [ANYWHERE, ...regions]
      .map((value) => ({ value, label: value === ANYWHERE ? 'Anywhere' : value, count: count(value, era) }))
      .filter((option) => option.count > 0 || option.value === region),
    eras: [{ value: ANY_TIME, label: 'Any time', from: 0, to: 0 }, ...NOVEL_ERAS]
      .map(({ value, label }) => ({ value, label, count: count(region, value) }))
      .filter((option) => option.count > 0 || option.value === era),
  }
}

// A year before the common era is kept as a negative number: -431 is 431 BCE.
function shelfYears(startYear: number, endYear: number): string {
  if (endYear < 0) return startYear === endYear ? `${-startYear} BCE` : `${-startYear} to ${-endYear} BCE`
  if (startYear < 0) return `${-startYear} BCE to ${endYear} CE`
  const years = startYear === endYear ? `${startYear}` : `${startYear} to ${endYear}`
  return endYear < 1000 ? `${years} CE` : years
}

/** "Alexandre Dumas · France and England, 1625 to 1628", "Thucydides · Greece, 435 to 411 BCE". */
export function novelShelfLine(shelf: NonNullable<ResourceEntry['resource']['shelf']>): string {
  return `${shelf.author} · ${shelf.setting}, ${shelfYears(shelf.startYear, shelf.endYear)}`
}

// --- what the counts count -----------------------------------------------------------------

// What a resource counts as: the books it holds, as Reading lists them, so a work in many
// editions counts once, a resource or work holding several books counts each (the Poetic and
// the Prose Edda), a companion with no editions counts with its work, and a map counts once.
function itemKeys(entry: ResourceEntry): string[] {
  const books = new Set(entry.resource.editions.map((edition) => edition.workId))
  if (books.size > 0) return [...books].map((book) => `book:${book}`)
  if (entry.resource.work) return [`book:${entry.resource.work.id}`]
  return [`resource:${entry.resource.id}`]
}

function isMapEntry(entry: ResourceEntry): boolean {
  return entry.resource.kind === 'map' || entry.resource.kind === 'service'
}

// How many books and maps a list of resources makes: a work in 58 editions counts once, the
// two Eddas in one resource count twice, a book in two resources counts once.
export function countLibraryItems(entries: readonly ResourceEntry[]): number {
  return new Set(entries.flatMap(itemKeys)).size
}

export interface LibrarySubjectOption {
  count: number
  label: string
  value: LibraryFilter
}

// The subject chips: All, then Updates (when any on-device item has an update ready, or when
// Updates is currently selected), then each subject the Library holds, in catalog order,
// counting what choosing it would show (the open tab, narrowed by any words). A subject with
// nothing to show steps aside unless it is the one chosen, so the chosen chip never disappears
// under the reader.
export function librarySubjectOptions(entries: readonly ResourceEntry[], shownEntries: readonly ResourceEntry[], selected: LibraryFilter): LibrarySubjectOption[] {
  const subjects = new Map<string, ResourceCategory>()
  for (const entry of entries) {
    if (isDeferredShowcaseOrWorld(entry)) continue
    subjects.set(entry.resource.category.id, entry.resource.category)
  }
  const options = [...subjects.values()]
    .sort((left, right) => left.order - right.order)
    .map((subject) => ({
      value: subject.id,
      label: subject.label,
      count: countLibraryItems(shownEntries.filter((entry) => entry.resource.category.id === subject.id)),
    }))
    .filter((option) => option.count > 0 || option.value === selected)
  const updateCount = shownEntries.filter(hasDeviceUpdate).length
  const updateOption = updateCount > 0 || selected === UPDATES_FILTER
    ? [{ value: UPDATES_FILTER, label: 'Updates', count: updateCount }]
    : []
  return [{ value: ALL_SUBJECTS, label: 'All', count: countLibraryItems(shownEntries) }, ...updateOption, ...options]
}

export interface LibraryDeviceCount {
  books: number
  maps: number
  onlineMaps: number
}

// What On this device holds, counted as the chips count it: strictly the offline books and
// maps downloaded to this device (online maps are tracked separately and never counted as
// on-device storage).
export function countOnDevice(entries: readonly ResourceEntry[]): LibraryDeviceCount {
  const stored = entries.filter((entry) => isOnDevice(entry) && !isCompanionEvidence(entry) && !isDeferredShowcaseOrWorld(entry))
  return {
    books: countLibraryItems(stored.filter((entry) => !isMapEntry(entry))),
    maps: countLibraryItems(stored.filter(isMapEntry)),
    onlineMaps: countLibraryItems(entries.filter((entry) => !isDeferredShowcaseOrWorld(entry) && entry.resource.delivery === 'live' && isMapEntry(entry))),
  }
}

function countWords(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count.toLocaleString('en-US')} ${many}`
}

// "5 books and 3 maps on this device", or "No books or maps downloaded yet".
// Online-only maps are never counted as stored on this device.
export function deviceCountLine({ books, maps }: Pick<LibraryDeviceCount, 'books' | 'maps'>): string {
  if (books + maps === 0) return 'No books or maps downloaded yet'
  const stored = [books > 0 ? countWords(books, 'book', 'books') : null, maps > 0 ? countWords(maps, 'map', 'maps') : null].filter(Boolean)
  return `${stored.join(' and ')} on this device`
}

// --- the shelf -------------------------------------------------------------------------------

export interface LibraryBucket {
  entries: ResourceEntry[]
  id: string
  // A sub-heading inside a work ("English", "People and places"), or none.
  label: string | null
}

// A work: its editions (by language when there are several) and its people and places.
export interface LibraryWorkItem {
  books?: string[]
  companions: ResourceEntry[]
  editionBuckets: LibraryBucket[]
  editionCount: number
  id: string
  kind: 'work'
  languages: string[]
  title: string
}

export interface LibraryResourceItem {
  entry: ResourceEntry
  id: string
  kind: 'resource'
}

export interface LibraryTierGroupItem {
  id: string
  kind: 'tier-group'
  primary: ResourceEntry
  tierGroup: string
  variants: ResourceEntry[]
}

export type LibraryItem = LibraryWorkItem | LibraryResourceItem
export type CollapsedLibraryItem = LibraryWorkItem | LibraryResourceItem | LibraryTierGroupItem

const TIER_ACTIVE_STATUSES = new Set<ResourceStatus>([
  'queued',
  'downloading',
  'verifying',
  'activating',
  'indexing',
  'paused',
  'error',
])

// Collapses multiple rows that share the same quality tierGroup (e.g. World terrain relief
// Default 278 MB vs Compact 82 MB, or OpenHistoricalMap offline Full vs Dated borders) into
// one clean row with a tier selector, while preserving single items and works untouched.
export function collapseTierGroupItems(items: readonly LibraryItem[]): CollapsedLibraryItem[] {
  const byGroup = new Map<string, ResourceEntry[]>()
  for (const item of items) {
    if (item.kind !== 'resource') continue
    const group = item.entry.resource.tierGroup
    if (!group) continue
    byGroup.set(group, [...(byGroup.get(group) ?? []), item.entry])
  }

  const emittedGroups = new Set<string>()
  const result: CollapsedLibraryItem[] = []
  for (const item of items) {
    if (item.kind !== 'resource') {
      result.push(item)
      continue
    }
    const group = item.entry.resource.tierGroup
    const members = group ? byGroup.get(group) : undefined
    if (!group || !members || members.length < 2) {
      result.push(item)
      continue
    }
    if (emittedGroups.has(group)) continue
    emittedGroups.add(group)
    const variants = [...members].sort((left, right) => {
      const leftOrder = TIER_ORDER[left.resource.tier ?? ''] ?? 9
      const rightOrder = TIER_ORDER[right.resource.tier ?? ''] ?? 9
      if (leftOrder !== rightOrder) return leftOrder - rightOrder
      return left.resource.title.localeCompare(right.resource.title, 'en')
    })
    const primary =
      variants.find((entry) => TIER_ACTIVE_STATUSES.has(entry.state.status))
      ?? variants.find(isOnDevice)
      ?? variants.find((entry) => entry.resource.tier === 'default')
      ?? variants[0]
    result.push({
      kind: 'tier-group',
      id: `tier:${group}`,
      tierGroup: group,
      primary,
      variants,
    })
  }
  return result
}

export type MapPurposeGroupId = 'core' | 'places' | 'visuals' | 'detail' | 'online' | 'other'

export interface LibraryMapPurpose {
  badge: string
  group: MapPurposeGroupId
  groupLabel: string
  order: number
}

const MAP_PURPOSE_BY_ID: Readonly<Record<string, LibraryMapPurpose>> = {
  'world-history-atlas': { group: 'core', groupLabel: 'Core atlas & rulers', badge: 'Core map', order: 0 },
  lineage: { group: 'core', groupLabel: 'Core atlas & rulers', badge: 'Rulers & Lineage', order: 1 },
  'wikidata-realms': { group: 'core', groupLabel: 'Core atlas & rulers', badge: 'Core map', order: 2 },
  'world-atlas-index': { group: 'core', groupLabel: 'Core atlas & rulers', badge: 'Core map', order: 3 },
  'world-settlements': { group: 'places', groupLabel: 'Places & cities', badge: 'Places & cities', order: 10 },
  'world-landmarks': { group: 'places', groupLabel: 'Places & cities', badge: 'Places & cities', order: 11 },
  'historical-map': { group: 'places', groupLabel: 'Places & cities', badge: 'Places & cities', order: 12 },
  'world-terrain-relief': { group: 'visuals', groupLabel: 'Terrain & illustrations', badge: 'Terrain shading', order: 20 },
  'world-terrain-relief-low': { group: 'visuals', groupLabel: 'Terrain & illustrations', badge: 'Terrain shading', order: 21 },
  'world-settlement-art': { group: 'visuals', groupLabel: 'Terrain & illustrations', badge: 'City illustrations', order: 22 },
  'world-map-art': { group: 'visuals', groupLabel: 'Terrain & illustrations', badge: 'Map art', order: 23 },
  'ohm-offline': { group: 'detail', groupLabel: 'Detailed offline maps', badge: 'Offline detail', order: 30 },
  'ohm-boundaries': { group: 'detail', groupLabel: 'Detailed offline maps', badge: 'Offline detail', order: 31 },
  'open-historical-map': { group: 'online', groupLabel: 'Online maps', badge: 'Online overlay', order: 40 },
}

const MAP_PURPOSE_GROUP_ORDER: readonly { id: MapPurposeGroupId; label: string }[] = [
  { id: 'core', label: 'Core atlas & rulers' },
  { id: 'places', label: 'Places & cities' },
  { id: 'visuals', label: 'Terrain & illustrations' },
  { id: 'detail', label: 'Detailed offline maps' },
  { id: 'other', label: 'Other map & data packs' },
]

export function libraryMapPurpose(resource: Pick<ResourceCatalogItem, 'id' | 'kind' | 'delivery'>): LibraryMapPurpose | null {
  const known = MAP_PURPOSE_BY_ID[resource.id]
  if (known) return known
  if (resource.delivery === 'live') {
    return { group: 'online', groupLabel: 'Online maps', badge: 'Online overlay', order: 45 }
  }
  if (resource.kind === 'map' || resource.kind === 'service') {
    return { group: 'other', groupLabel: 'Other map & data packs', badge: 'Map data', order: 50 }
  }
  return null
}

export interface LibraryMapSubgroup {
  id: MapPurposeGroupId
  items: CollapsedLibraryItem[]
  label: string
}

export function groupMapShelfItems(items: readonly CollapsedLibraryItem[]): LibraryMapSubgroup[] {
  const buckets = new Map<MapPurposeGroupId, { item: CollapsedLibraryItem; order: number; title: string }[]>()
  for (const item of items) {
    const entry = item.kind === 'tier-group' ? item.primary : item.kind === 'resource' ? item.entry : null
    const purpose = entry ? libraryMapPurpose(entry.resource) : null
    const groupId: MapPurposeGroupId = purpose && purpose.group !== 'online' ? purpose.group : 'other'
    const order = purpose?.order ?? 99
    const title = entry ? entry.resource.title : item.kind === 'work' ? item.title : ''
    buckets.set(groupId, [...(buckets.get(groupId) ?? []), { item, order, title }])
  }
  return MAP_PURPOSE_GROUP_ORDER
    .map(({ id, label }) => {
      const bucket = buckets.get(id)
      if (!bucket || bucket.length === 0) return null
      bucket.sort((left, right) => (left.order !== right.order ? left.order - right.order : left.title.localeCompare(right.title, 'en')))
      return { id, label, items: bucket.map((entry) => entry.item) }
    })
    .filter((group): group is LibraryMapSubgroup => group !== null)
}

// Starter packs that still need downloading: never drops failed (`error`) or `paused` packs
// so a single pack failure never shrinks the starter banner's remaining size or count.
const STARTER_IN_FLIGHT_STATUSES = new Set<ResourceStatus>([
  'queued',
  'downloading',
  'verifying',
  'activating',
  'indexing',
  'removing',
])

export function remainingStarterEntries(entries: readonly ResourceEntry[]): ResourceEntry[] {
  return entries.filter(
    (entry) =>
      entry.resource.starter
      && entry.resource.delivery !== 'live'
      && !isOnDevice(entry)
      && !STARTER_IN_FLIGHT_STATUSES.has(entry.state.status),
  )
}

export interface LibrarySection {
  id: string
  items: LibraryItem[]
  // "Online maps" for what is used over a connection, a series' name; none for the rest kept here.
  label: string | null
  // A series can be downloaded as one.
  series?: boolean
  // Streamed over a connection; never downloaded to this device.
  online?: boolean
}

export interface LibraryGroup {
  description: string
  id: string
  itemCount: number
  label: string
  sections: LibrarySection[]
}

// The sub-heading over the people-and-places data made for a work.
export const COMPANION_BUCKET_LABEL = 'People and places'

function byTitle(left: ResourceEntry, right: ResourceEntry): number {
  return left.resource.title.localeCompare(right.resource.title, 'en')
}

function itemTitle(item: LibraryItem): string {
  return item.kind === 'work' ? item.title : item.entry.resource.title
}

function bucketId(label: string): string {
  return label.toLocaleLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
}

function sortedLanguages(languages: readonly (string | null | undefined)[]): string[] {
  return [...new Set(languages.filter((language): language is string => Boolean(language)))].sort((left, right) => left.localeCompare(right, 'en'))
}

// The languages of the editions a book resource holds, as Reading lists them; its own
// language when the server names no editions for it.
function editionLanguagesOf(entry: ResourceEntry): (string | undefined)[] {
  const { editions, languageName } = entry.resource
  return editions.length > 0 ? editions.map((edition) => edition.languageName) : [languageName]
}

function buildWorkItem(workId: string, title: string, entries: readonly ResourceEntry[]): LibraryWorkItem {
  // People and places data rides along with the editions it serves.
  const companions = entries.filter((entry) => entry.resource.kind === 'evidence').sort(byTitle)
  const editions = entries.filter((entry) => entry.resource.kind !== 'evidence')
  const languages = sortedLanguages(editions.flatMap(editionLanguagesOf))
  const books = [...new Map(editions.flatMap((entry) => entry.resource.editions.map((edition) => [edition.workId, edition.corpusLabel]))).values()]
  // One resource can hold several editions: the Odyssey's Greek text and two translations.
  const editionCount = editions.reduce((sum, entry) => sum + Math.max(1, entry.resource.editions.length), 0)
  let editionBuckets: LibraryBucket[] = []
  if (editions.length === 1) {
    editionBuckets = [{ id: `${workId}-editions`, label: null, entries: [...editions] }]
  } else if (editions.length > 1) {
    const byLanguage = new Map<string, ResourceEntry[]>()
    for (const entry of editions) {
      const language = entry.resource.languageName ?? 'Other languages'
      byLanguage.set(language, [...(byLanguage.get(language) ?? []), entry])
    }
    editionBuckets = [...byLanguage.entries()]
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([language, bucketEntries]) => ({ id: `${workId}-${bucketId(language)}`, label: language, entries: [...bucketEntries].sort(byTitle) }))
  }
  return { kind: 'work', id: workId, title, ...(books.length > 1 ? { books } : {}), editionBuckets, editionCount, languages, companions }
}

export interface BuildLibraryGroupsOptions {
  // Full catalog entries used to attach automatically managed companion evidence metadata
  // onto each work so LibraryWork can surface subtle fetch/index status or recovery notes
  // without rendering companions as standalone fetch rows.
  companionPool?: readonly ResourceEntry[]
}

export type CompanionWorkStatus =
  | { kind: 'active'; label: string }
  | { kind: 'paused'; label: string; actionLabel: 'Resume' }
  | { kind: 'error'; label: string; actionLabel: 'Retry' }

// Subtle work-level status for an automatically managed companion evidence pack.
// Quiet (null) when available (server auto-fetches when online) or already installed.
export function companionWorkStatus(entry: ResourceEntry): CompanionWorkStatus | null {
  const { state } = entry
  if (state.updateComparison?.staging) {
    return { kind: 'active', label: 'Updating people & places…' }
  }
  switch (state.status) {
    case 'queued':
    case 'downloading': {
      const percentage = downloadPercentage(state)
      return {
        kind: 'active',
        label: percentage !== null && percentage > 0
          ? `Fetching people & places (${percentage}%)…`
          : 'Fetching people & places…',
      }
    }
    case 'verifying':
    case 'activating':
      return { kind: 'active', label: 'Preparing people & places…' }
    case 'indexing':
      return {
        kind: 'active',
        label: state.processingAction === 'remove'
          ? 'Updating people & places index…'
          : 'Indexing people & places…',
      }
    case 'paused':
      return { kind: 'paused', label: 'People & places download paused.', actionLabel: 'Resume' }
    case 'error':
      return { kind: 'error', label: 'People & places couldn’t be fetched.', actionLabel: 'Retry' }
    default:
      return null
  }
}

// Companion evidence packs belonging to a work that has at least one edition in view.
// Kept strictly as work metadata/status (never rendered as separate fetch rows).
export function workCompanions(
  workId: string,
  workEntries: readonly ResourceEntry[],
  companionPool?: readonly ResourceEntry[],
): ResourceEntry[] {
  if (!companionPool || companionPool.length === 0) return []
  const hasEdition = workEntries.some((entry) => entry.resource.kind !== 'evidence')
  if (!hasEdition) return []
  const existingIds = new Set(workEntries.map((entry) => entry.resource.id))
  return companionPool.filter(
    (candidate) =>
      candidate.resource.kind === 'evidence'
      && candidate.resource.work?.id === workId
      && !existingIds.has(candidate.resource.id),
  )
}

// The shelf, by subject in catalog order. Inside a subject, each work gathers its editions
// (by language when there are several) and its people and places; a resource that is not
// part of a work stands alone. What is used over a connection follows under "Online".
export function buildLibraryGroups(entries: readonly ResourceEntry[], options?: BuildLibraryGroupsOptions): LibraryGroup[] {
  const byCategory = new Map<string, { category: ResourceCategory; entries: ResourceEntry[] }>()
  for (const entry of entries) {
    const { category } = entry.resource
    const group = byCategory.get(category.id) ?? { category, entries: [] }
    group.entries.push(entry)
    byCategory.set(category.id, group)
  }
  return [...byCategory.values()]
    .sort((left, right) => left.category.order - right.category.order)
    .map(({ category, entries: categoryEntries }) => {
      const works = new Map<string, { title: string; entries: ResourceEntry[] }>()
      const stored: LibraryItem[] = []
      const online: LibraryItem[] = []
      const series = new Map<string, { title: string; entries: ResourceEntry[] }>()
      for (const entry of categoryEntries) {
        const work = entry.resource.work
        const inSeries = entry.resource.shelf?.series
        if (inSeries) {
          const gathered = series.get(inSeries.id) ?? { title: inSeries.title, entries: [] }
          gathered.entries.push(entry)
          series.set(inSeries.id, gathered)
          continue
        }
        if (work) {
          const gathered = works.get(work.id) ?? { title: work.title, entries: [] }
          gathered.entries.push(entry)
          works.set(work.id, gathered)
        } else {
          const item: LibraryResourceItem = { kind: 'resource', id: entry.resource.id, entry }
          if (entry.resource.delivery === 'live') online.push(item)
          else stored.push(item)
        }
      }
      for (const [workId, work] of works) {
        const companions = workCompanions(workId, work.entries, options?.companionPool)
        stored.push(buildWorkItem(workId, work.title, companions.length > 0 ? [...work.entries, ...companions] : work.entries))
      }
      const byItemTitle = (left: LibraryItem, right: LibraryItem) => itemTitle(left).localeCompare(itemTitle(right), 'en')
      const sections: LibrarySection[] = []
      if (stored.length > 0) sections.push({ id: `${category.id}-stored`, label: null, items: stored.sort(byItemTitle) })
      const byPosition = (left: ResourceEntry, right: ResourceEntry) => left.resource.shelf!.series!.position - right.resource.shelf!.series!.position
      for (const [id, { title, entries: seriesEntries }] of [...series].sort(([, left], [, right]) => left.title.localeCompare(right.title, 'en'))) {
        sections.push({ id, label: title, series: true, items: [...seriesEntries].sort(byPosition).map((entry) => ({ kind: 'resource', id: entry.resource.id, entry })) })
      }
      if (online.length > 0) sections.push({ id: `${category.id}-online`, label: 'Online maps', online: true, items: online.sort(byItemTitle) })
      return {
        id: category.id,
        label: category.label,
        description: category.description,
        itemCount: countLibraryItems(categoryEntries),
        sections,
      }
    })
}

// What a work holds, in words: "58 editions in 49 languages", "3 editions in Ancient Greek
// and English", "1 edition in English", or "2 books: Poetic Edda and Prose Edda · 4 editions
// in 3 languages" when one work gathers several books. Nothing when only its people and places
// are here.
export function workContentsLine(item: Pick<LibraryWorkItem, 'editionCount' | 'languages' | 'books'>): string | null {
  if (item.editionCount === 0) return null
  const editions = countWords(item.editionCount, 'edition', 'editions')
  const editionsLine = item.languages.length === 0
    ? editions
    : item.languages.length <= 2
      ? `${editions} in ${joinWords(item.languages)}`
      : `${editions} in ${item.languages.length.toLocaleString('en-US')} languages`
  if (item.books && item.books.length > 1) {
    return `${item.books.length.toLocaleString('en-US')} books: ${joinWords(item.books)} · ${editionsLine}`
  }
  return editionsLine
}

// What a resource that stands alone holds when it is more than one edition: "2 books: Poetic
// Edda and Prose Edda", or "3 editions in Ancient Greek and English". Nothing otherwise.
export function resourceContentsLine(resource: Pick<ResourceCatalogItem, 'editions'>): string | null {
  const books = [...new Map(resource.editions.map((edition) => [edition.workId, edition.corpusLabel])).values()]
  if (books.length > 1) return `${books.length.toLocaleString('en-US')} books: ${joinWords(books)}`
  if (resource.editions.length < 2) return null
  return workContentsLine({ editionCount: resource.editions.length, languages: sortedLanguages(resource.editions.map((edition) => edition.languageName)) })
}

// One edition a reading resource opens: the book it reads as, the edition, and its name.
export interface LibraryEditionItem {
  corpusId: string
  workId: string
  editionId: string
  label: string
}

// The editions a resource holds, as its row and panel list them, each with its own Read:
// Editions, "Murray translation (Loeb Classical Library, 1919)", …; or Books, "Poetic Edda,
// Bellows translation (1923)", … when it holds several books. Nothing for a resource of one
// edition, whose title says it.
export function resourceEditionList(resource: Pick<ResourceCatalogItem, 'editions'>): { heading: 'Books' | 'Editions'; items: LibraryEditionItem[] } | null {
  if (resource.editions.length < 2) return null
  const severalBooks = new Set(resource.editions.map((edition) => edition.workId)).size > 1
  return {
    heading: severalBooks ? 'Books' : 'Editions',
    items: resource.editions.map((edition) => ({
      corpusId: edition.corpusId,
      workId: edition.workId,
      editionId: edition.id,
      label: severalBooks ? `${edition.corpusLabel}, ${edition.label}` : edition.label,
    })),
  }
}

// "A", "A and B", "A, B and C".
function joinWords(words: readonly string[]): string {
  return words.length < 2 ? words[0] ?? '' : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// A work with more editions than this in view starts folded, so one long list of
// translations does not bury every other subject.
export const LONG_WORK_EDITIONS = 12

// How many on-device entries inside a work have an update ready.
export function workUpdateCount(item: Pick<LibraryWorkItem, 'editionBuckets' | 'companions'>): number {
  return item.editionBuckets.reduce(
    (sum, bucket) => sum + bucket.entries.filter(hasDeviceUpdate).length,
    0,
  ) + item.companions.filter(hasDeviceUpdate).length
}

// A long work folds unless the reader is filtering by words, viewing Updates, or has an active
// download/indexing job inside it.
export function isWorkFoldable(
  item: Pick<LibraryWorkItem, 'editionCount'>,
  options: { textFiltered: boolean; filter: LibraryFilter; hasActiveEntry: boolean },
): boolean {
  return item.editionCount > LONG_WORK_EDITIONS
    && !options.textFiltered
    && options.filter !== UPDATES_FILTER
    && !options.hasActiveEntry
}

// The languages of a folded work, so a reader sees whether theirs is there: "Arabic,
// Bengali, Burmese, Cebuano, Chinese (Simplified), Czech and 43 more".
export function languagePreview(languages: readonly string[], shown = 6): string {
  if (languages.length <= shown + 1) return joinWords(languages)
  return joinWords([...languages.slice(0, shown), `${(languages.length - shown).toLocaleString('en-US')} more`])
}

// --- what a row does -----------------------------------------------------------------------

// The one thing a usable row does: Read a book, Open people and places, Open lineage,
// or Show a map on the atlas.
export type LibraryUse =
  | { kind: 'read'; label: 'Read' }
  | { kind: 'open'; label: 'Open' }
  | { kind: 'lineage'; label: 'Open lineage' }
  | { kind: 'atlas'; label: 'Show on atlas' }

export function libraryUse(resource: Pick<ResourceCatalogItem, 'kind'> & { id?: string }): LibraryUse {
  if (resource.kind === 'corpus') return { kind: 'read', label: 'Read' }
  if (resource.kind === 'evidence') return { kind: 'open', label: 'Open' }
  if (resource.id === 'lineage') return { kind: 'lineage', label: 'Open lineage' }
  return { kind: 'atlas', label: 'Show on atlas' }
}

// The book a work's people and places belong to: the one book the work's editions read as, so
// Open lists that book's names ("Odyssey people & places" opens on the Odyssey's). Null when the
// work names no single book, and People & places then opens on every book.
export function companionBookId(entry: ResourceEntry, entries: readonly ResourceEntry[]): string | null {
  const workId = entry.resource.work?.id
  if (!workId) return null
  const books = new Set(entries
    .filter((candidate) => candidate.resource.work?.id === workId)
    .flatMap((candidate) => candidate.resource.editions.map((edition) => edition.workId)))
  return books.size === 1 ? [...books][0] : null
}

// What Show on atlas turns on for each map the Library holds: the layer that map draws on the
// world history map. The world history map itself opens on its realms; the worldwide landmarks
// are the places layer, and the Pleiades places are drawn among them where and when they are
// known; the engraved world map is its art, and the city and settlement art its decorations
// (its drawings of towns and cities open with a city's card); the online map is the live
// historical detail.
const ATLAS_LAYER_BY_MAP: Readonly<Record<string, AtlasLayerRequest>> = {
  'world-history-atlas': 'territories',
  'world-atlas-index': 'territories',
  'historical-map': 'ancient-places',
  'world-landmarks': 'landmarks',
  'world-settlements': 'settlements',
  'world-map-art': 'map-art',
  'world-settlement-art': 'decorations',
  'world-terrain-relief': 'terrain',
  'world-terrain-relief-low': 'terrain',
  'open-historical-map': 'live',
  'ohm-offline': 'live',
  // The realm checks correct the realms layer's names and years.
  'wikidata-realms': 'territories',
  'ohm-boundaries': 'territories',
}

export function libraryAtlasLayer(resource: Pick<ResourceCatalogItem, 'id'>): AtlasLayerRequest | null {
  return ATLAS_LAYER_BY_MAP[resource.id] ?? null
}

// What the download button says: unified "Download" everywhere (never mixing Add and Download).
export function addLabel(_resource: Pick<ResourceCatalogItem, 'kind'>, size: string | null): string {
  return size ? `Download · ${size}` : 'Download'
}

export function joinTitles(titles: readonly string[]): string {
  if (titles.length < 2) return titles[0] ?? ''
  return `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`
}

export interface LibraryBadge {
  label: string
  tone: 'information' | 'warning' | 'error' | 'neutral'
}

export function downloadPercentage(state: Pick<ResourceState, 'progress'>): number | null {
  const progress = state.progress
  if (!progress || !progress.totalBytes || progress.completedBytes === null) return null
  return Math.min(100, Math.round((progress.completedBytes / progress.totalBytes) * 100))
}

// An online map that answered its check with a failure: said plainly on its row and in its
// panel, with the technical reason kept under Technical details.
export const LIVE_UNREACHABLE_NOTE = 'This online map can’t be reached right now. Check again later.'

export function liveServiceUnreachable(entry: ResourceEntry, online: boolean): boolean {
  return entry.resource.delivery === 'live' && online && entry.state.status === 'unavailable'
}

// The book and edition a reading resource's Read opens: its own edition, or the first of the
// editions it holds (each of which also has its own Read). Null for anything that is not a
// book, or a book Reading does not list.
export function libraryReadTarget(resource: Pick<ResourceCatalogItem, 'id' | 'attribution' | 'sourceName' | 'editions'>, corpora: readonly Corpus[]): { corpusId: string; workId?: string; editionId?: string } | null {
  const first = resource.editions[0]
  if (first) return { corpusId: first.corpusId, workId: first.workId, editionId: first.id }
  const corpusId = corpusForResource(resource, corpora)
  return corpusId ? { corpusId } : null
}

// The badge a row shows only when something is unusual: being added (with how far), paused,
// failed, an update waiting, being removed, an online map that cannot be reached. A row that
// simply works shows none.
export function libraryBadge(entry: ResourceEntry, online: boolean): LibraryBadge | null {
  const { state } = entry
  if (entry.resource.delivery === 'live') {
    if (!online) return { label: 'Needs a connection', tone: 'neutral' }
    return state.status === 'unavailable' ? { label: 'Unavailable', tone: 'error' } : null
  }
  if (state.updateComparison?.staging) return { label: 'Downloading the update', tone: 'information' }
  switch (state.status) {
    case 'queued':
      return { label: 'Waiting to download', tone: 'information' }
    case 'downloading': {
      const percentage = downloadPercentage(state)
      return { label: percentage === null ? 'Downloading' : `Downloading ${percentage}%`, tone: 'information' }
    }
    case 'paused':
      return { label: 'Paused', tone: 'warning' }
    case 'verifying':
      return { label: 'Checking the download', tone: 'information' }
    case 'activating':
      return { label: 'Finishing', tone: 'information' }
    case 'indexing':
      return { label: state.processingAction === 'remove' ? 'Updating index' : 'Building index', tone: 'information' }
    case 'error':
      return { label: 'Failed', tone: 'error' }
    case 'update-available':
      return entry.state.activeVersion === null ? { label: 'Newer version to check', tone: 'warning' } : { label: 'Update ready', tone: 'information' }
    case 'removing':
      return { label: 'Removing', tone: 'neutral' }
    default:
      return null
  }
}

// What removing a resource does, given everything else on this device. A book that stays
// readable in the other editions here says so ("Removing this takes Svenska Folkbibeln 2015
// off this device. The Bible stays readable in 7 other editions. Your notes stay."); a
// resource that is the last of its book, or holds no book, says what it turns off.
export function removalConsequenceIn(target: ResourceEntry, entries: readonly ResourceEntry[]): string {
  const { dependentCapabilities, editions, title, work } = target.resource
  if (editions.length === 0) return removalConsequence(dependentCapabilities)
  const own = new Set(editions.map((edition) => edition.id))
  const elsewhere = entries
    .filter((entry) => entry.resource.id !== target.resource.id && entry.resource.delivery !== 'live' && entry.state.activeVersion !== null && entry.state.status !== 'removing')
    .flatMap((entry) => entry.resource.editions)
    .filter((edition) => !own.has(edition.id))
  const books = [...new Map(editions.map((edition) => [edition.workId, edition.corpusLabel])).entries()]
  const kept = books
    .map(([workId, corpusLabel]) => ({ corpusLabel, others: [...new Map(elsewhere.filter((edition) => edition.workId === workId).map((edition) => [edition.id, edition.label])).values()] }))
    .filter((book) => book.others.length > 0)
  if (kept.length === 0) return removalConsequence(dependentCapabilities)
  const bookName = (corpusLabel: string) => books.length === 1 && work ? work.title : corpusLabel
  const lost = books.filter(([workId]) => !elsewhere.some((edition) => edition.workId === workId)).map(([, corpusLabel]) => corpusLabel)
  const stays = kept.map(({ corpusLabel, others }) => {
    if (others.length === 1) return `${bookName(corpusLabel)} stays readable in ${others[0]}, without a second edition beside it.`
    if (others.length === 2) return `${bookName(corpusLabel)} stays readable in ${joinWords(others)}.`
    return `${bookName(corpusLabel)} stays readable in ${others.length.toLocaleString('en-US')} other editions.`
  })
  const takes = lost.length > 0 ? `Removing this takes ${joinWords(lost)} off this device.` : `Removing this takes ${title} off this device.`
  return [takes, ...stays, 'Your notes stay.'].join(' ')
}

// What removing a resource turns off, in words: "Removing this turns off Bible reading,
// comparison and search. Your notes stay." Capabilities that share their first words say them
// once.
export function removalConsequence(capabilities: readonly string[]): string {
  const items = capabilities.map((capability) => capability.trim()).filter(Boolean)
  if (items.length === 0) return 'Removing this takes it off this device. Your notes stay.'
  const words = items.map((item) => item.split(/\s+/))
  let shared = 0
  while (items.length > 1 && words.every((parts) => parts.length > shared + 1 && parts[shared] === words[0][shared])) shared += 1
  const prefix = words[0].slice(0, shared).join(' ')
  const rests = words.map((parts) => {
    const rest = parts.slice(shared)
    // A plain capitalised first word reads in lower case mid-sentence ("Worldwide atlas" →
    // "worldwide atlas"); a name with capitals inside it (OpenHistoricalMap) keeps its case.
    if (shared === 0 && /^\p{Lu}\p{Ll}+$/u.test(rest[0])) rest[0] = rest[0].toLocaleLowerCase('en-US')
    return rest.join(' ')
  })
  const list = rests.length === 1 ? rests[0] : `${rests.slice(0, -1).join(', ')} and ${rests.at(-1)}`
  return `Removing this turns off ${prefix ? `${prefix} ${list}` : list}. Your notes stay.`
}

// The book a reading resource opens. A Bible edition has the resource's own id; every other
// book's editions carry the resource's source and attribution, so a resource names the first
// book whose editions came from it.
export function corpusForResource(resource: Pick<ResourceCatalogItem, 'id' | 'attribution' | 'sourceName'>, corpora: readonly Corpus[]): string | null {
  for (const corpus of corpora) {
    if (corpus.editions.some((edition) => edition.id === resource.id)) return corpus.id
  }
  for (const corpus of corpora) {
    if (corpus.editions.some((edition) => edition.attribution === resource.attribution && edition.sourceName === resource.sourceName)) return corpus.id
  }
  return null
}

export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes)) return null
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1_000))} KB`
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`
}

// True when unpacked/indexed disk usage is significantly larger than the download transfer
// (at least 1.5x larger and at least 10 MB), so we show both download and disk sizes honestly.
export function hasLargerDiskSize(downloadBytes: number | null, requiredDiskBytes: number | null | undefined): boolean {
  if (typeof requiredDiskBytes !== 'number' || !Number.isFinite(requiredDiskBytes) || requiredDiskBytes < 10_000_000) return false
  if (downloadBytes === null || !Number.isFinite(downloadBytes) || downloadBytes <= 0) return false
  return requiredDiskBytes > downloadBytes * 1.5
}

// "74 MB download · 900 MB on disk" when disk usage is much larger than the download,
// or just "2.9 MB" when they are close.
export function formatDownloadAndDiskSize(downloadBytes: number | null, requiredDiskBytes: number | null | undefined): string | null {
  const download = formatBytes(downloadBytes)
  if (!download) return null
  if (hasLargerDiskSize(downloadBytes, requiredDiskBytes)) {
    const disk = formatBytes(requiredDiskBytes ?? null)
    if (disk && disk !== download) return `${download} download · ${disk} on disk`
  }
  return download
}

// Combined download and disk footprint of the starter set ("81 MB download · 922 MB on disk").
export function starterSetSizeSummary(entries: readonly ResourceEntry[]): string | null {
  if (entries.length === 0) return null
  const downloadBytes = entries.reduce((total, entry) => total + (entry.resource.estimatedDownloadBytes ?? 0), 0)
  const diskBytes = entries.reduce((total, entry) => total + (entry.resource.requiredDiskBytes || entry.resource.estimatedDownloadBytes || 0), 0)
  return formatDownloadAndDiskSize(downloadBytes, diskBytes)
}

// Pre-processed people and places counts surfaced directly on shelf rows and inspector
// summaries ("248 people · 94 places"), or null when a work has none.
export function resourceNamesBadge(names: ResourceCatalogItem['names']): string | null {
  if (!names || names.status === 'none') return null
  const parts: string[] = []
  if (names.people > 0) parts.push(countWords(names.people, 'person', 'people'))
  if (names.places > 0) parts.push(countWords(names.places, 'place', 'places'))
  return parts.length > 0 ? parts.join(' · ') : null
}

// Merges identical Reviewed / Published / On this device version rows into one calm "Version"
// row unless they actually differ.
export function buildVersionDetailRows(entry: ResourceEntry): { label: string; value: string }[] {
  const { resource, state } = entry
  if (resource.delivery === 'live') {
    if (resource.reviewedVersion === resource.publishedVersion) {
      return [{ label: 'Version', value: resource.reviewedVersion }]
    }
    return [
      { label: 'Reviewed service', value: resource.reviewedVersion },
      { label: 'Delivery', value: resource.publishedVersion },
    ]
  }
  const reviewed = resource.reviewedVersion
  const published = resource.publishedVersion
  const active = state.activeVersion
  if (reviewed === published) {
    if (!active || active === reviewed) {
      return [{ label: 'Version', value: reviewed }]
    }
    return [
      { label: 'Version on this device', value: active },
      { label: 'Available version', value: published },
    ]
  }
  return [
    { label: 'Reviewed version', value: reviewed },
    { label: 'Published version', value: published },
    ...(active ? [{ label: 'Version on this device', value: active }] : []),
  ]
}

// Safe clickable URL for manual-recovery files (only http/https links).
export function manualRecoveryHref(need: { publisherPage?: string; url?: string }): string | null {
  for (const candidate of [need.publisherPage, need.url]) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    if (/^https?:\/\//i.test(trimmed)) return trimmed
  }
  return null
}

// Detects raw internal filesystem, storage-boundary, or stack-trace error text that should
// never appear in user-facing UI.
const INTERNAL_ERROR_PATTERN = /escapes (?:the application source tree|managed storage|the reviewed)|resolves outside|managed regular (?:file|directory)|safe managed-file identity|interrupted removal journal|application-data directory|non-public network address|TileJSON|ENOENT|EACCES|EPERM|EISDIR|\/Users\/|\/home\/|[A-Z]:\\/i

export function sanitizeLibraryError(message: string | null | undefined, fallback = 'Something went wrong. Please try again.'): string {
  const trimmed = (message ?? '').trim()
  if (!trimmed || INTERNAL_ERROR_PATTERN.test(trimmed)) return fallback
  return trimmed
}

// Plain, calm failure guidance for a resource row and inspector. Raw diagnostic text stays
// tucked inside "Verification & details" instead of leaking path errors into the UI.
export function formatFailureMessage(entry: ResourceEntry, isLocalFile: boolean): string {
  const { code, message, details } = entry.state.failure ?? { code: '', message: '', details: undefined }
  const updateCheckOnly = entry.state.status === 'installed' && entry.state.activeVersion !== null
  if (updateCheckOnly) {
    return 'Could not check for updates right now. Your downloaded copy still works offline.'
  }
  if (isLocalFile && ['corrupt', 'incomplete', 'incompatible'].includes(code)) {
    return 'That file did not match the expected pack. Put the exact reviewed file in Downloads, then choose Copy from Downloads.'
  }
  if (code === 'source-unreachable') {
    if (typeof details?.proxyHost === 'string' || /proxy refused|network proxy/iu.test(message)) {
      return 'Your network proxy blocked the download connection. Check proxy settings and logs/study.log, then try again.'
    }
    return 'Could not reach the download source. Check your connection (or proxy settings) and try again.'
  }
  if (code === 'incompatible') {
    if (details?.reason === 'non-public-dns' || /non-public network address/iu.test(message)) {
      return 'The download host resolved to a private or blocked network address. If you use a VPN or proxy, check your network settings and logs/study.log.'
    }
    if (typeof details?.location === 'string' || /unapproved redirect/iu.test(message)) {
      return 'The download source redirected to an unexpected address and was stopped for safety. Check logs/study.log for details or try again later.'
    }
    if (/exceed(?:s|ed) its reviewed (?:transfer )?size/iu.test(message)) {
      return 'The file offered by the source is larger than expected and was stopped. Try again later or check logs/study.log.'
    }
    if (/resume range/iu.test(message)) {
      return 'Saved download progress did not match the source. Try downloading this pack again.'
    }
    if (/application-data|managed (?:storage|regular|versions|file)|escapes|regular (?:file|directory)|pack folder|safe managed/iu.test(message)) {
      return 'A local folder check could not be verified on this device. Make sure your Study data folder is a regular writable folder and check logs/study.log.'
    }
    return 'This pack could not be verified from its source. Check logs/study.log for details or try again later.'
  }
  const byCode: Readonly<Record<string, string>> = {
    'publisher-human-check': 'Download the needed files in your browser, save them to Downloads, then choose Copy from Downloads.',
    'local-file-required': 'Put the exact reviewed file in Downloads, then choose Copy from Downloads.',
    corrupt: 'The downloaded file did not pass checksum verification. Try downloading it again, or check logs/study.log.',
    incomplete: 'The download finished incomplete before all bytes arrived. Try downloading it again.',
    'insufficient-storage': 'There is not enough free disk space on this device. Free some space and try again.',
    'permission-denied': 'Could not write to the app data folder. Check folder permissions and try again.',
    interrupted: 'The download was interrupted. Choose Resume to pick up where it left off.',
    'concurrent-operation': 'Another operation for this item is already running. Wait a moment and try again.',
    'unreadable-state': 'Saved download progress could not be read. Try downloading it again.',
    'license-acceptance-required': 'Review and accept the publisher license before downloading this pack.',
  }
  if (byCode[code]) return byCode[code]
  return sanitizeLibraryError(message, 'This download could not finish. Try again.')
}

// The row's meta line: "eBible.org · 2.9 MB", "Natural Earth · 74 MB download · 900 MB on disk",
// or "OpenHistoricalMap · Online" for an online map.
export function libraryMetaLine(resource: Pick<ResourceCatalogItem, 'delivery' | 'estimatedDownloadBytes' | 'sourceName'> & { requiredDiskBytes?: number }): string {
  const size = resource.delivery === 'live'
    ? 'Online'
    : formatDownloadAndDiskSize(resource.estimatedDownloadBytes, resource.requiredDiskBytes)
  return [resource.sourceName, size].filter(Boolean).join(' · ')
}
