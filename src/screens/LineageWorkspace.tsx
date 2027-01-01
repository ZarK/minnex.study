import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUpIcon,
  BookOpenIcon,
  CalendarIcon,
  ChevronDownIcon,
  GlobeAltIcon,
  InformationCircleIcon,
  ListBulletIcon,
  MapPinIcon,
} from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode, type RefObject } from 'react'

import { maxNumber, minNumber } from '../domain/array-safe.ts'
import { ApplicationShell, ShellBackChip } from '../components/layout'
import { formatSiteLabel, SourcePreviewLink } from '../components/knowledge/SourcePreviewLink'
import { useShell } from '../components/layout/shell-context'
import { shellLayoutFlags, useShellLayoutMode } from '../components/layout/shell-layout'
import { Button, Medallion, PopoverCard, SearchField, SegmentedControl, usePopoverTrigger } from '../components/primitives'
import { mergeClassNames } from '../components/merge-class-names'
import { formatOfficeLabel, isLineagePackPerson, isWikidataItem, tenureLabel, tenureYear, worldIdFromEntityId } from '../domain/lineage'
import type {
  BookFamiliesOfWork,
  LineageDate,
  LineageHolder,
  LineageOffice,
  LineagePerson,
  LineageRegimeLink,
  LineageTitleSpan,
  OfficeSuccession,
  PlacePoint,
} from '../domain/lineage'
import { lifeText, reignText } from '../domain/lineage-graph'
import { EARTH_WORLD_CALENDAR, createWorldCalendar } from '../domain/world-calendar'
import { formatHistoricalYear, parseHistoricalYearInput } from '../components/atlas/world/year-format'
import { shouldShowLineageWorldSwitcher } from '../domain/surface-manifest'
import { subscribeInstalledWorldsChanged } from '../resources/worlds-api'
import { useResourceLibrary } from '../resources/resource-api'
import { listCorpora } from '../resources/corpus-api'
import { EntityObjectPanel } from '../components/objects/EntityObjectPanel'
import { LineageWorldProvider, useLineageWorld, type LineageWorldContextValue } from '../components/lineage/calendar-context'
import { FamilyView, type WindowPagerControl } from '../components/lineage/FamilyView'
import { HouseMark, houseColour, houseTint } from '../components/lineage/HouseMark'
import type { GraphSource } from '../components/lineage/LineageGraph'
import { SexBadge } from '../components/lineage/SexBadge'
import {
  LineageProblem,
  fetchBookFamilies,
  fetchHouse,
  fetchHouseMembers,
  fetchLineageOffices,
  fetchLineagePerson,
  fetchLineageWorlds,
  fetchOfficeHolders,
  fetchOfficeSkeleton,
  fetchPersonOnMap,
  fetchSuccession,
  fetchTreePeople,
  fetchTreeRelatives,
  fetchTreeStart,
} from '../resources/lineage-api'
import type { LineageRange, LineageWorldInfo, OfficeSkeleton } from '../resources/lineage-api'
import type { AppRoute, LineageView } from './app-routes'
import type { WorkspaceProperties } from './workspace-contract'

const VIEW_OPTIONS: readonly { label: string; value: LineageView }[] = [
  { label: 'Succession', value: 'succession' },
  { label: 'Descent', value: 'descent' },
  { label: 'Family', value: 'family' },
]

const DESCENT_PAGE_SIZE = 40

const monogram = (label: string) => label.trim()[0]?.toLocaleUpperCase('en-US') ?? '?'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// ---- Pure helpers (exported for unit tests) -----------------------------------------------------

/** Primary dynasty/house label used consistently for marks, legend, and dividers. */
export function holderPrimaryHouse(holder: Pick<LineageHolder, 'primaryHouse' | 'houses'>): string | null {
  const primary = holder.primaryHouse?.trim()
  if (primary) return primary
  const first = holder.houses[0]?.trim()
  return first || null
}

/** Assigns one colour/shape mark per normalized primary house in order of first appearance. */
export function buildSuccessionHouseMarks(
  holders: readonly Pick<LineageHolder, 'primaryHouse' | 'houses'>[],
): ReadonlyMap<string, number> {
  const marks = new Map<string, number>()
  for (const holder of holders) {
    const house = holderPrimaryHouse(holder)
    if (house && !marks.has(house)) marks.set(house, marks.size)
  }
  return marks
}

export interface DynastyGroup {
  house: string | null
  startIndex: number
  holders: readonly LineageHolder[]
  fromYear: number | null
  toYear: number | null
}

/** Groups chronological holders into runs whenever `primaryHouse ?? houses[0]` changes. */
export function groupSuccessionByDynasty(holders: readonly LineageHolder[]): readonly DynastyGroup[] {
  const groups: { house: string | null; startIndex: number; holders: LineageHolder[]; years: number[] }[] = []
  holders.forEach((holder, index) => {
    const house = holderPrimaryHouse(holder)
    const current = groups[groups.length - 1]
    if (!current || current.house !== house) {
      groups.push({ house, startIndex: index, holders: [holder], years: [] })
    } else {
      current.holders.push(holder)
    }
    const bucket = groups[groups.length - 1]
    if (holder.start) bucket.years.push(holder.start.year)
    if (holder.end) bucket.years.push(holder.end.year)
  })
  return groups.map((group) => ({
    house: group.house,
    startIndex: group.startIndex,
    holders: group.holders,
    fromYear: group.years.length > 0 ? minNumber(group.years) : null,
    toYear: group.years.length > 0 ? maxNumber(group.years) : null,
  }))
}

/** Calm single-line header subtitle ("65 rulers · 872–2026 CE"), leaving verbose notes for the ⓘ popover. */
export function formatCompactOfficeSummary(
  line: Pick<OfficeSuccession, 'holders' | 'undatedHolders'>,
  range: LineageRange,
  formatYear: (year: number) => string = formatHistoricalYear,
): string {
  const dated = line.holders
    .flatMap((holder) => [holder.start?.year, holder.end?.year])
    .filter((year): year is number => year !== undefined)
  const from = range.from ?? (dated.length > 0 ? minNumber(dated) : null)
  const to = range.to ?? (dated.length > 0 ? maxNumber(dated) : null)
  const count = `${line.holders.length.toLocaleString('en-US')} ${line.holders.length === 1 ? 'ruler' : 'rulers'}`
  let span: string | null = null
  if (from !== null && to !== null) {
    span = reignText({ start: { year: from }, end: { year: to } }, formatYear)
  } else if (line.holders.length > 0 || (line.undatedHolders?.length ?? 0) > 0) {
    span = 'Dates not recorded'
  }
  return [count, span].filter((part): part is string => part !== null).join(' · ')
}

/** Direction of an offscreen selected row relative to its scroll container. */
export function resolveOffscreenDirection(
  itemRect: { top: number; bottom: number },
  rootRect: { top: number; bottom: number },
): 'above' | 'below' | null {
  if (itemRect.bottom <= rootRect.top) return 'above'
  if (itemRect.top >= rootRect.bottom) return 'below'
  return null
}

export interface WindowPagerState {
  total: number
  start: number
  end: number
  hasEarlier: boolean
  hasLater: boolean
}

export function initialWindowState(page: {
  total: number
  offset?: number
  hasEarlier?: boolean
  hasLater?: boolean
  people: readonly { bridging?: boolean }[]
}): WindowPagerState {
  const start = Math.max(0, page.offset ?? 0)
  const holderCount = page.people.filter((person) => !person.bridging).length
  const end = Math.min(page.total, start + holderCount)
  return {
    total: page.total,
    start,
    end,
    hasEarlier: page.hasEarlier ?? start > 0,
    hasLater: page.hasLater ?? end < page.total,
  }
}

export function nextEarlierOffset(state: WindowPagerState, pageSize = DESCENT_PAGE_SIZE): number {
  return Math.max(0, state.start - pageSize)
}

export function applyEarlierPage(
  state: WindowPagerState,
  page: { total: number; offset?: number; people: readonly { bridging?: boolean }[] },
  requestedOffset: number,
): WindowPagerState {
  const nextStart = Math.max(0, Math.min(state.start, page.offset ?? requestedOffset))
  return {
    total: page.total,
    start: nextStart,
    end: Math.min(page.total, state.end),
    hasEarlier: nextStart > 0,
    hasLater: state.hasLater && state.end < page.total,
  }
}

export function applyLaterPage(
  state: WindowPagerState,
  page: { total: number; hasLater?: boolean; people: readonly { bridging?: boolean }[] },
): WindowPagerState {
  const addedHolders = page.people.filter((person) => !person.bridging).length
  const nextEnd = addedHolders === 0 ? page.total : Math.min(page.total, state.end + addedHolders)
  return {
    total: page.total,
    start: state.start,
    end: nextEnd,
    hasEarlier: state.hasEarlier && state.start > 0,
    hasLater: page.hasLater ?? nextEnd < page.total,
  }
}

export function formatUnmappedRealmNote(
  onMap: {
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
  } | null | undefined,
  formatYear: (year: number) => string = formatHistoricalYear,
): string | null {
  if (!onMap || onMap.target || !onMap.mapReady) return null
  if (onMap.nearestTarget) {
    const subject = onMap.realm ?? onMap.nearestTarget.name
    const verb = onMap.nearestTarget.direction === 'after' ? 'begin' : 'end'
    const sameName = subject.trim().toLocaleLowerCase('en-US') === onMap.nearestTarget.name.trim().toLocaleLowerCase('en-US')
    const suffix = sameName ? '' : ` (${onMap.nearestTarget.name})`
    return `Mapped borders for ${subject} ${verb} in ${formatYear(onMap.nearestTarget.year)}${suffix}.`
  }
  if (!onMap.realm) return null
  return `The world map does not draw ${onMap.realm} in these years.`
}

export function buildExploreReignRoute(params: {
  personId: string
  officeId?: string
  mapTarget?: { id: string; year: number } | null
  reignStart?: number | null
  reignMidpoint?: number | null
}): AppRoute | null {
  const year = params.reignStart ?? params.mapTarget?.year ?? params.reignMidpoint ?? undefined
  if (year === undefined && !params.mapTarget) return null
  const useTargetSelection = Boolean(
    params.mapTarget && (params.reignStart == null || params.mapTarget.year === params.reignStart),
  )
  return {
    view: 'atlas',
    reign: params.personId,
    ...(params.officeId ? { reignOffice: params.officeId } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(useTargetSelection && params.mapTarget ? { selection: `realm:${params.mapTarget.id}` } : {}),
  }
}

export function formatTitleSpans(
  titles: readonly LineageTitleSpan[],
  formatYear: (year: number) => string = formatHistoricalYear,
): string {
  return titles.map((title) => {
    const span = reignText({ start: title.start, end: title.end }, formatYear)
    const label = formatOfficeLabel(title.label)
    return span ? `${label} (${span})` : label
  }).join(' · ')
}

export function formatBiographicalPlaces(
  birthplace?: PlacePoint | null,
  deathplace?: PlacePoint | null,
): string | null {
  const bornAt = birthplace?.label?.trim()
  const diedAt = deathplace?.label?.trim()
  const parts = [
    bornAt ? `Born in ${bornAt}` : null,
    diedAt ? `Died in ${diedAt}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

function formatLineageTitle(personLabel?: string | null, officeLabel?: string | null): string | null {
  const person = personLabel?.trim() || null
  const office = officeLabel?.trim() ? formatOfficeLabel(officeLabel) : null
  if (person && office) return `${person} · ${office}`
  return office ?? person
}

const DEFAULT_EARTH_WORLD_INFO: LineageWorldInfo = {
  worldId: 'earth',
  title: 'Earth',
  source: 'Wikidata',
  installed: false,
  hasLineageData: false,
  officeCount: 0,
  peopleCount: 0,
  calendar: EARTH_WORLD_CALENDAR,
}

/** Calm Atlas World switcher pill rendered ONLY when >1 installed world with lineage data exists. */
function LineageWorldSwitcher({
  worlds,
  activeWorldId,
  onSelectWorld,
}: {
  worlds: readonly LineageWorldInfo[]
  activeWorldId: string
  onSelectWorld: (worldId: string) => void
}) {
  if (!shouldShowLineageWorldSwitcher(worlds)) return null
  const visibleWorlds = worlds.filter(
    (world) => world.worldId === 'earth' || (world.installed !== false && world.hasLineageData !== false),
  )
  if (visibleWorlds.length <= 1) return null
  return (
    <fieldset
      aria-label="Lineage world"
      data-lineage-world-switcher=""
      className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 rounded-full border-0 bg-study-elevated p-0.5 inset-ring inset-ring-study-ink/12"
    >
      <GlobeAltIcon aria-hidden="true" className="ml-2 size-3.5 shrink-0 fill-study-muted" />
      {visibleWorlds.map((world) => {
        const active = world.worldId === activeWorldId
        return (
          <button
            key={world.worldId}
            type="button"
            aria-pressed={active}
            data-lineage-world-option={world.worldId}
            onClick={() => onSelectWorld(world.worldId)}
            className={mergeClassNames(
              'min-h-7 rounded-full px-2.5 py-0.5 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
              active
                ? 'bg-study-overlay text-study-ink shadow-xs inset-ring inset-ring-study-ink/12'
                : 'text-study-muted hover:text-study-ink',
            )}
          >
            {world.title}
          </button>
        )
      })}
    </fieldset>
  )
}

// Lineage, driven entirely by its route:
//   #/lineage                     the home: every office with a line, filtered by name
//   #/lineage/<office>            that office as Succession, Descent (view=descent), or Family (view=family)
//   #/lineage?person=<id>         one person's family, around them
// `person` on an office opens that person in the panel; `list` shows the same people as a list.
export function LineageWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const routeWorldId = worldIdFromEntityId(route.lineageOffice)
    ?? worldIdFromEntityId(route.lineagePerson)
    ?? worldIdFromEntityId(route.lineageHouse)
  const [worlds, setWorlds] = useState<readonly LineageWorldInfo[]>([DEFAULT_EARTH_WORLD_INFO])
  const [worldsRefreshNonce, setWorldsRefreshNonce] = useState(0)
  const [selectedWorldId, setSelectedWorldId] = useState<string>(routeWorldId ?? 'earth')

  useEffect(() => subscribeInstalledWorldsChanged(() => setWorldsRefreshNonce((n) => n + 1)), [])

  useEffect(() => {
    void worldsRefreshNonce
    const controller = new AbortController()
    fetchLineageWorlds(controller.signal)
      .then(({ worlds: loaded }) => {
        if (controller.signal.aborted || loaded.length === 0) return
        setWorlds(loaded)
        setSelectedWorldId((current) => (
          loaded.some((world) => world.worldId === current) ? current : 'earth'
        ))
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [worldsRefreshNonce])

  useEffect(() => {
    if (routeWorldId && routeWorldId !== selectedWorldId) {
      setSelectedWorldId(routeWorldId)
    }
  }, [routeWorldId, selectedWorldId])

  const activeWorldId = routeWorldId ?? selectedWorldId
  const activeWorld = useMemo(
    () => worlds.find((world) => world.worldId === activeWorldId) ?? DEFAULT_EARTH_WORLD_INFO,
    [worlds, activeWorldId],
  )
  const activeCalendar = useMemo(
    () => createWorldCalendar(activeWorld.calendar ?? EARTH_WORLD_CALENDAR),
    [activeWorld.calendar],
  )
  const worldContext = useMemo<LineageWorldContextValue>(() => ({
    worldId: activeWorldId,
    worldTitle: activeWorld.title,
    sourceLabel: activeWorldId === 'earth' ? 'Wikidata' : (activeWorld.source || activeWorld.title),
    calendar: activeCalendar,
    formatYear: activeWorldId === 'earth' ? formatHistoricalYear : (tick: number) => activeCalendar.formatTick(tick),
    parseYear: activeWorldId === 'earth' ? parseHistoricalYearInput : (text: string) => activeCalendar.parseInput(text),
  }), [activeWorldId, activeWorld.title, activeWorld.source, activeCalendar])

  const handleSelectWorld = useCallback((nextWorldId: string) => {
    if (nextWorldId === activeWorldId) return
    setSelectedWorldId(nextWorldId)
    const target = worlds.find((world) => world.worldId === nextWorldId)
    onNavigate(
      { view: 'lineage' },
      { mode: 'push', title: nextWorldId === 'earth' ? 'Lineage' : `Lineage · ${target?.title ?? nextWorldId}` },
    )
  }, [activeWorldId, worlds, onNavigate])

  const switcher = (
    <LineageWorldSwitcher
      worlds={worlds}
      activeWorldId={activeWorldId}
      onSelectWorld={handleSelectWorld}
    />
  )

  let screen: ReactNode
  if (!route.lineageOffice && route.lineageHouse) {
    screen = <HousePage route={route} onNavigate={onNavigate} worldSwitcher={switcher} />
  } else if (!route.lineageOffice && route.lineagePerson) {
    screen = <PersonFamily route={route} onNavigate={onNavigate} worldSwitcher={switcher} />
  } else if (!route.lineageOffice) {
    screen = (
      <LineageHome
        worldSwitcher={switcher}
        onOpen={(office) => onNavigate({ view: 'lineage', lineageOffice: office.id }, { mode: 'push', title: office.label })}
      />
    )
  } else {
    screen = <OfficeLine route={route} onNavigate={onNavigate} worldSwitcher={switcher} />
  }

  return <LineageWorldProvider value={worldContext}>{screen}</LineageWorldProvider>
}

const PACK_ON_ITS_WAY: ReadonlySet<string> = new Set(['queued', 'downloading', 'verifying', 'activating', 'indexing'])

// Queries used once on an unfiltered Lineage home so iconic historical offices (like Kings of
// Norway/England/France or Emperors of China) surface alongside the longest lists instead of
// being buried below short-term rotational offices like Captain Regent of San Marino.
const SPOTLIGHT_OFFICE_QUERIES = ['emperor', 'pope', 'king of', 'monarch of', 'sultan', 'pharaoh', 'caliph'] as const

const MAJOR_OFFICE_SLOTS: readonly { ids?: readonly string[]; labels: readonly string[] }[] = [
  { ids: ['Q842606'], labels: ['roman emperor'] },
  { ids: ['Q19546'], labels: ['pope'] },
  { ids: ['Q18577504'], labels: ['byzantine emperor'] },
  { ids: ['Q181765'], labels: ['holy roman emperor'] },
  { ids: ['Q268218'], labels: ['emperor of china'] },
  { ids: ['Q208233'], labels: ['emperor of japan'] },
  { ids: ['Q37110'], labels: ['pharaoh'] },
  { ids: ['Q1294765', 'Q1268572'], labels: ['monarch of norway', 'king of norway'] },
  { ids: ['Q18810062', 'Q18810066'], labels: ['monarch of england', 'king of england'] },
  { ids: ['Q18384454', 'Q13427252'], labels: ['king of france', 'monarch of france'] },
  { labels: ['monarch of sweden', 'king of sweden'] },
  { labels: ['monarch of denmark', 'king of denmark'] },
  { ids: ['Q15315411'], labels: ['sultan of the ottoman empire', 'ottoman sultan'] },
  { labels: ['emperor of all the russias', 'tsar of all russia'] },
  { labels: ['monarch of the united kingdom'] },
  { labels: ['king of spain', 'monarch of spain'] },
  { labels: ['king of israel'] },
  { labels: ['king of judah'] },
  { labels: ['caliph'] },
]

function organizeHomeOffices(
  offices: readonly LineageOffice[],
  spotlightPool: readonly LineageOffice[],
): { major: readonly LineageOffice[]; more: readonly LineageOffice[] } {
  const byId = new Map<string, LineageOffice>()
  for (const office of offices) byId.set(office.id, office)
  for (const office of spotlightPool) if (!byId.has(office.id)) byId.set(office.id, office)
  const all = [...byId.values()]
  const major: LineageOffice[] = []
  const majorIds = new Set<string>()
  for (const slot of MAJOR_OFFICE_SLOTS) {
    const matches = all.filter((office) => {
      if (majorIds.has(office.id)) return false
      const folded = office.label.trim().toLocaleLowerCase('en-US')
      return (slot.ids?.includes(office.id) ?? false) || slot.labels.includes(folded)
    })
    if (matches.length === 0) continue
    matches.sort((left, right) => right.holders - left.holders || left.label.localeCompare(right.label))
    major.push(matches[0])
    majorIds.add(matches[0].id)
  }
  const more = offices
    .filter((office) => !majorIds.has(office.id))
    .sort((left, right) => left.label.localeCompare(right.label, 'en-US'))
  return { major, more }
}

function OfficeList({ offices, onOpen }: { offices: readonly LineageOffice[]; onOpen: (office: LineageOffice) => void }) {
  return (
    <ul role="list" className="grid grid-cols-1 gap-1 sm:grid-cols-2">
      {offices.map((office) => (
        <li key={office.id} className="min-w-0">
          <button
            type="button"
            onClick={() => onOpen(office)}
            className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-style-body text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
          >
            <span className="min-w-0 truncate first-letter:uppercase">{office.label}</span>
            <span className="shrink-0 text-style-meta tabular-nums text-study-muted">{office.holders}<span className="sr-only"> holders</span></span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function LineageHome({ onOpen, worldSwitcher }: { onOpen: (office: LineageOffice) => void; worldSwitcher: ReactNode }) {
  const shell = useShell()
  const { worldId, worldTitle } = useLineageWorld()
  const isEarth = worldId === 'earth'
  const [query, setQuery] = useState('')
  const [state, setState] = useState<{ status: 'loading' } | { status: 'failed' } | { status: 'ready'; installed: boolean; offices: readonly LineageOffice[] }>({ status: 'loading' })
  const [spotlightOffices, setSpotlightOffices] = useState<readonly LineageOffice[]>([])
  const [attempt, setAttempt] = useState(0)
  const [families, setFamilies] = useState<readonly BookFamiliesOfWork[] | null>(null)
  const titles = useWorkTitles()
  // While the pack is on its way this page says so, and reads the lines when it lands.
  const library = useResourceLibrary()
  const lineageEntry = library.entries.find((entry) => entry.resource.id === 'lineage')
  const packStatus = lineageEntry?.state.status
  // A pack that has landed is still on its way here until the lines have been read again.
  const landed = packStatus === 'installed' || packStatus === 'update-available'
  const adding = isEarth && packStatus !== undefined && (PACK_ON_ITS_WAY.has(packStatus) || (landed && state.status === 'ready' && !state.installed))
  const [downloadProblem, setDownloadProblem] = useState<string | null>(null)
  const [startingDownload, setStartingDownload] = useState(false)
  const packSizeLabel = lineageEntry?.resource.estimatedDownloadBytes
    ? `${(lineageEntry.resource.estimatedDownloadBytes / 1_000_000).toFixed(1)} MB`
    : '4.5 MB'
  const handleStartLineageDownload = useCallback(() => {
    setDownloadProblem(null)
    setStartingDownload(true)
    const action = packStatus === 'error' || packStatus === 'paused' ? 'retry' : 'acquire'
    void library.runAction('lineage', action)
      .catch((error: unknown) => {
        setDownloadProblem(error instanceof Error ? error.message : 'Could not start the Rulers and families download.')
      })
      .finally(() => {
        setStartingDownload(false)
      })
  }, [library, packStatus])
  const lastStatus = useRef(packStatus)
  useEffect(() => {
    if (lastStatus.current !== undefined && lastStatus.current !== packStatus) setAttempt((value) => value + 1)
    lastStatus.current = packStatus
  }, [packStatus])

  useEffect(() => {
    setState({ status: 'loading' })
    setSpotlightOffices([])
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetchLineageOffices(query, controller.signal, worldId)
        .then((result) => setState({ status: 'ready', ...result }))
        .catch(() => { if (!controller.signal.aborted) setState({ status: 'failed' }) })
      // The books' own families do not wait for the offices; a failure hides that block and leaves the offices as they are.
      fetchBookFamilies(query, controller.signal, worldId)
        .then((result) => setFamilies(result.books))
        .catch(() => { if (!controller.signal.aborted) setFamilies(null) })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, attempt, worldId])

  const packInstalled = state.status === 'ready' && state.installed
  useEffect(() => {
    if (!packInstalled || !isEarth) {
      setSpotlightOffices([])
      return
    }
    const controller = new AbortController()
    Promise.all(
      SPOTLIGHT_OFFICE_QUERIES.map((term) => fetchLineageOffices(term, controller.signal, worldId).then((result) => result.offices).catch(() => [] as readonly LineageOffice[])),
    ).then((groups) => {
      if (!controller.signal.aborted) setSpotlightOffices(groups.flat())
    })
    return () => controller.abort()
  }, [packInstalled, isEarth, worldId, attempt])

  const hasBookFamilies = families !== null && families.length > 0
  const searching = query.trim().length > 0
  const completelyEmpty = state.status === 'ready' && !state.installed && !hasBookFamilies && !adding && !searching
  const showFilter = packInstalled || hasBookFamilies || searching
  const offices = state.status === 'ready' ? state.offices : []
  const organized = useMemo(
    () => (searching || !isEarth ? null : organizeHomeOffices(offices, spotlightOffices)),
    [offices, searching, isEarth, spotlightOffices],
  )

  const header = (
    <div className="@container flex flex-wrap items-center justify-between gap-2 px-4 py-2 @md:px-5 @md:py-3">
      <div className="min-w-0">
        <h1 className="font-serif text-xl font-medium text-study-ink">{isEarth ? 'Lineage' : `${worldTitle} · Lineage`}</h1>
        {completelyEmpty ? null : <p className="text-style-body text-pretty text-study-muted">{isEarth ? 'Historical rulers, successions, and family trees.' : `Rulers, successions, and family trees of ${worldTitle}.`}</p>}
      </div>
      {worldSwitcher}
    </div>
  )

  if (completelyEmpty) {
    const lineageError = downloadProblem ?? (packStatus === 'error' ? (lineageEntry?.state.failure?.message ?? 'The previous download did not finish.') : null)
    const busy = startingDownload || library.busyResource === 'lineage'
    return (
      <ApplicationShell header={header} inspector={null}>
        <section className="grid min-h-full place-items-center px-6 py-12 text-center">
          <div className="grid max-w-md justify-items-center gap-4">
            <h2 className="font-serif text-balance text-xl font-medium text-study-ink">No rulers or families yet</h2>
            <p className="text-pretty text-style-body text-study-muted">
              Lineage shows historical successions and family trees once ruler data or books with indexed names are downloaded.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {isEarth ? (
                <Button tone="primary" disabled={busy} onClick={handleStartLineageDownload}>
                  {busy
                    ? 'Starting download…'
                    : packStatus === 'error' || packStatus === 'paused'
                      ? `Resume Rulers and families · ${packSizeLabel}`
                      : `Download Rulers and families · ${packSizeLabel}`}
                </Button>
              ) : null}
              <Button tone={isEarth ? 'secondary' : 'primary'} onClick={() => shell.navigate('library')}>
                Browse Library
              </Button>
            </div>
            {lineageError ? (
              <p role="alert" className="text-pretty text-style-meta text-study-danger-text">{lineageError}</p>
            ) : null}
          </div>
        </section>
      </ApplicationShell>
    )
  }

  let officesBody
  if (state.status === 'failed') {
    officesBody = (
      <div role="alert" className="grid justify-items-start gap-2 py-3">
        <p className="text-style-body text-study-muted">Could not load rulers and offices.</p>
        <Button tone="ghost" size="compact" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
      </div>
    )
  } else if (adding) {
    officesBody = <p role="status" className="py-3 text-style-body text-study-muted">Downloading Rulers and families. Offices will appear here when ready.</p>
  } else if (state.status === 'ready' && !state.installed) {
    officesBody = (
      <div className="grid justify-items-start gap-2 py-3">
        <p className="max-w-md text-pretty text-style-body text-study-muted">Download the Rulers and families pack from Library to browse historical offices offline.</p>
        <Button size="compact" tone="secondary" onClick={() => shell.openRoute({ view: 'library', libraryItem: 'lineage' })}>Browse Library</Button>
      </div>
    )
  } else if (searching || !isEarth) {
    officesBody = (
      <>
        {state.status === 'loading' ? <p role="status" className="py-3 text-style-body text-study-muted">Loading offices…</p> : null}
        {state.status === 'ready' && offices.length === 0 ? <p role="status" className="py-3 text-style-body text-study-muted">No matching offices.</p> : null}
        {offices.length > 0 ? <OfficeList offices={offices} onOpen={onOpen} /> : null}
      </>
    )
  } else {
    officesBody = (
      <>
        {state.status === 'loading' ? <p role="status" className="py-3 text-style-body text-study-muted">Loading offices…</p> : null}
        {organized && organized.major.length > 0 ? (
          <div className="mt-2 grid gap-2">
            <h3 className="text-style-meta font-medium text-study-muted">Major historical offices</h3>
            <OfficeList offices={organized.major} onOpen={onOpen} />
          </div>
        ) : null}
        {organized && organized.more.length > 0 ? (
          <div className="mt-5 grid gap-2">
            {organized.major.length > 0 ? <h3 className="text-style-meta font-medium text-study-muted">More offices (A–Z)</h3> : null}
            <OfficeList offices={organized.more} onOpen={onOpen} />
          </div>
        ) : null}
      </>
    )
  }
  const body = (
    <>
      {showFilter ? (
        <SearchField name="lineage-offices" label="Filter offices and families" placeholder="Filter offices and families" value={query} onChange={setQuery} />
      ) : null}
      {hasBookFamilies || searching ? (
        <BookFamilies books={families} titles={titles} query={query} onOpen={(person) => shell.openRoute({ view: 'lineage', lineagePerson: person })} />
      ) : null}
      <section aria-labelledby="lineage-offices-heading" className="mt-6">
        <h2 id="lineage-offices-heading" className="text-style-label">Offices</h2>
        {officesBody}
      </section>
    </>
  )
  return <ApplicationShell header={header} inspector={null}><div className="mx-auto w-full max-w-4xl px-4 py-4 sm:px-5">{body}</div></ApplicationShell>
}

/** Work titles by id, for naming a book on the home. */
function useWorkTitles(): ReadonlyMap<string, string> {
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(() => new Map())
  useEffect(() => {
    let cancelled = false
    listCorpora().then(({ corpora }) => {
      if (!cancelled) setTitles(new Map(corpora.flatMap((corpus) => corpus.works.map((work) => [work.id, work.title] as const))))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return titles
}

// The families the installed books record, one block per book, each opening a tree. The count
// says how many of the book's people a source ties to Wikidata; the rest stay the book's own.
function BookFamilies({ books, titles, query, onOpen }: { books: readonly BookFamiliesOfWork[] | null; titles: ReadonlyMap<string, string>; query: string; onOpen: (person: string) => void }) {
  if (books === null) return null
  return (
    <section aria-labelledby="lineage-families-heading" className="mt-3 grid gap-3">
      <div>
        <h2 id="lineage-families-heading" className="text-style-label">Families in the books</h2>
        <p className="text-style-body text-pretty text-study-muted">Family trees from the books on this device. Download books from Library to see more.</p>
      </div>
      {books.length === 0 ? (
        <p role="status" className="text-style-body text-study-muted">{query.trim() ? 'No one in the books has that name and a recorded family.' : 'No installed book records a family yet.'}</p>
      ) : null}
      {books.map((book) => {
        const title = titles.get(book.workId) ?? book.workId
        return (
          <div key={book.workId} className="grid gap-1.5 rounded-xl bg-study-elevated p-3 inset-ring inset-ring-study-ink/8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="text-style-body font-medium text-study-ink">{title}</h3>
              <p className="text-style-meta text-study-muted">
                {book.people.toLocaleString('en-US')} of {book.named.toLocaleString('en-US')} people have a recorded family
                {book.linked > 0 ? `; ${book.linked.toLocaleString('en-US')} tied to Wikidata` : ''}
              </p>
            </div>
            <ul role="list" className="flex flex-wrap gap-1.5">
              {book.top.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(person.id)}
                    className="min-h-11 rounded-md px-3 py-2 text-left text-style-body text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                  >
                    {person.label}
                    <span className="sr-only">, {person.kin} relatives</span>
                  </button>
                </li>
              ))}
            </ul>
            {book.matching > book.top.length ? <p className="text-style-meta text-study-muted">{(book.matching - book.top.length).toLocaleString('en-US')} more. Type a name above to find them.</p> : null}
          </div>
        )
      })}
    </section>
  )
}

type Loaded<T> = { status: 'loading' } | { status: 'failed'; message: string; missing: boolean } | { status: 'ready'; data: T }

function useLoaded<T>(load: (signal: AbortSignal) => Promise<T>, key: string): Loaded<T> & { retry: () => void } {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setState({ status: 'loading' })
    load(controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const missing = error instanceof LineageProblem && error.status === 404
        setState({ status: 'failed', missing, message: missing ? 'This line is not on this device.' : 'It could not be read just now.' })
      })
    return () => controller.abort()
    // Keyed on what is asked for; `load` is a new function every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])
  return { ...state, retry: () => setAttempt((value) => value + 1) }
}

/** The person chosen in a graph, forgotten when the graph is of someone or something else. */
function useGraphSelection(key: string, initialId: string | null = null): [string | null, (id: string | null) => void] {
  const [selection, setSelection] = useState<{ key: string; id: string | null }>({ key, id: initialId })
  const select = useCallback((id: string | null) => setSelection({ key, id }), [key])
  return [selection.key === key ? selection.id : initialId, select]
}

/** Quiet inline `ⓘ Wikidata` source disclosure popover instead of inline warning clutter. */
function SourceInfoPopover({
  sourceLabel,
  summary,
  stitchedOffices,
  undatedCount,
}: {
  sourceLabel: string
  summary: string
  stitchedOffices?: readonly { id: string; label: string }[]
  undatedCount?: number
}) {
  const { open, setOpen } = usePopoverTrigger()
  return (
    <PopoverCard
      align="start"
      label={`${sourceLabel} source notes`}
      open={open}
      onClose={() => setOpen(false)}
      className="w-72 max-w-[calc(100vw-2rem)]"
      trigger={
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-style-meta text-study-muted transition-colors hover:bg-study-ink/6 hover:text-study-text focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          <InformationCircleIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          <span>{sourceLabel}</span>
        </button>
      }
    >
      <div className="grid gap-2 text-style-meta text-study-text">
        <p className="text-pretty">{summary}</p>
        {stitchedOffices && stitchedOffices.length > 1 ? (
          <div className="grid gap-1 border-t panel-divider pt-2">
            <p className="font-medium text-study-ink">Combined titles in this line</p>
            <ul role="list" className="grid gap-0.5 text-study-muted">
              {stitchedOffices.map((item) => (
                <li key={item.id} className="first-letter:uppercase">{item.label}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {typeof undatedCount === 'number' && undatedCount > 0 ? (
          <p className="border-t panel-divider pt-2 text-study-muted">
            {undatedCount.toLocaleString('en-US')} undated {undatedCount === 1 ? 'claim is' : 'claims are'} listed separately below the chronological line.
          </p>
        ) : null}
      </div>
    </PopoverCard>
  )
}

function formatYearFilterLabel(
  range: LineageRange,
  formatYear: (year: number) => string = formatHistoricalYear,
): string {
  const span = reignText(
    {
      ...(range.from !== undefined ? { start: { year: range.from } } : {}),
      ...(range.to !== undefined ? { end: { year: range.to } } : {}),
    },
    formatYear,
  )
  return span ? `Years: ${span}` : 'Years'
}

/** Compact `Years` filter pill that opens a `From / to` popover on demand. */
function YearFilterPopover({ range, onChange }: { range: LineageRange; onChange: (range: LineageRange) => void }) {
  const { open, setOpen } = usePopoverTrigger()
  const { formatYear, parseYear, calendar, worldId } = useLineageWorld()
  const shown = (year: number | undefined) => (year === undefined ? '' : formatYear(year))
  const [from, setFrom] = useState(shown(range.from))
  const [to, setTo] = useState(shown(range.to))
  const [invalid, setInvalid] = useState(false)
  const active = range.from !== undefined || range.to !== undefined
  const exampleTick = worldId === 'earth' ? '44 BCE or 1187' : calendar.formatTick(calendar.defaultTick)
  const fromPlaceholder = worldId === 'earth' ? 'e.g. 987' : `e.g. ${calendar.formatTick(calendar.minTick ?? calendar.epochTick)}`
  const toPlaceholder = worldId === 'earth' ? 'e.g. 1792' : `e.g. ${calendar.formatTick(calendar.maxTick ?? calendar.defaultTick)}`

  useEffect(() => {
    if (!open) return
    setFrom(shown(range.from))
    setTo(shown(range.to))
    setInvalid(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, range.from, range.to, formatYear])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const read = (value: string) => (value.trim() === '' ? undefined : parseYear(value))
    const [start, end] = [read(from), read(to)]
    setInvalid(start === null || end === null)
    if (start !== null && end !== null) {
      onChange({ from: start, to: end })
      setOpen(false)
    }
  }

  const clear = () => {
    setFrom('')
    setTo('')
    setInvalid(false)
    onChange({ from: undefined, to: undefined })
    setOpen(false)
  }

  const field = 'w-full rounded-md bg-study-surface px-2.5 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/12 focus-visible:outline-2 focus-visible:outline-study-accent'
  return (
    <PopoverCard
      align="start"
      label="Filter by years"
      open={open}
      onClose={() => setOpen(false)}
      className="w-64 max-w-[calc(100vw-2rem)]"
      trigger={
        <Button
          tone="secondary"
          size="compact"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={mergeClassNames(active && 'bg-study-accent-soft text-study-accent-text inset-ring-study-accent/30')}
        >
          <CalendarIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          <span className="tabular-nums">{formatYearFilterLabel(range, formatYear)}</span>
        </Button>
      }
    >
      <form onSubmit={submit} className="grid gap-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-style-meta text-study-muted">
            From
            <input
              className={field}
              placeholder={fromPlaceholder}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              aria-label="From year"
              aria-invalid={invalid}
            />
          </label>
          <label className="grid gap-1 text-style-meta text-study-muted">
            To
            <input
              className={field}
              placeholder={toPlaceholder}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              aria-label="To year"
              aria-invalid={invalid}
            />
          </label>
        </div>
        {invalid ? <p role="alert" className="text-style-meta text-study-danger-text">Try a date such as {exampleTick}.</p> : null}
        <div className="flex items-center justify-between gap-2">
          {active || from.trim() || to.trim() ? (
            <Button tone="ghost" size="compact" onClick={clear}>Clear</Button>
          ) : <span />}
          <Button tone="primary" size="compact" type="submit">Show years</Button>
        </div>
      </form>
    </PopoverCard>
  )
}

function OfficeLine({ route, onNavigate, worldSwitcher }: WorkspaceProperties & { worldSwitcher: ReactNode }) {
  const office = route.lineageOffice!
  const { worldId, formatYear, sourceLabel } = useLineageWorld()
  const view: LineageView = route.lineageView ?? 'succession'
  const range: LineageRange = { from: route.lineageFrom, to: route.lineageTo }
  const officeKey = `${worldId}|${office}|${route.lineageFrom ?? ''}|${route.lineageTo ?? ''}`
  const line = useLoaded((signal) => fetchSuccession(office, range, signal, worldId), officeKey)
  const shell = useShell()
  const layoutMode = useShellLayoutMode()
  const layout = shellLayoutFlags(layoutMode)

  // Keep selection synced in route.lineagePerson seamlessly across Succession <-> Descent <-> Family.
  const selected = route.lineagePerson ?? null
  const lineData = line.status === 'ready' ? line.data : null

  const stitchedOfficeIds = useMemo(() => {
    const ids = new Set<string>([office])
    for (const stitched of lineData?.stitchedOffices ?? []) ids.add(stitched.id)
    return [...ids]
  }, [office, lineData?.stitchedOffices])

  const holderTitlesByPerson = useMemo(() => {
    const map = new Map<string, readonly LineageTitleSpan[]>()
    if (!lineData) return map
    for (const holder of [...lineData.holders, ...(lineData.undatedHolders ?? [])]) {
      if (holder.titles && holder.titles.length > 0) map.set(holder.id, holder.titles)
    }
    return map
  }, [lineData])

  // --- Centered Descent paging state -------------------------------------------------------------
  const [descentFocus, setDescentFocus] = useState<{ officeKey: string; focus: string | null }>({
    officeKey,
    focus: selected,
  })
  const activeDescentFocus = descentFocus.officeKey === officeKey ? descentFocus.focus : selected
  const descentLoadedIdsRef = useRef<ReadonlySet<string>>(new Set())
  const descentReadyRef = useRef(false)
  const attemptedFocusRef = useRef<string | null>(null)
  const pageDirectionRef = useRef<'earlier' | 'later'>('later')
  const windowRef = useRef<WindowPagerState | null>(null)
  const [windowState, setWindowState] = useState<{ key: string; state: WindowPagerState } | null>(null)

  useEffect(() => {
    descentLoadedIdsRef.current = new Set()
    descentReadyRef.current = false
    attemptedFocusRef.current = selected
    setDescentFocus({ officeKey, focus: selected })
    // Re-seed focus only when switching offices or year ranges, never when clicking loaded nodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [officeKey])

  // If navigation changes `selected` to a ruler outside the currently loaded Descent window
  // (or enters Descent with a newly selected ruler), center the window around them once
  // without reloading when clicking already-loaded nodes.
  useEffect(() => {
    if (view !== 'descent' || !selected) return
    if (descentReadyRef.current && descentLoadedIdsRef.current.has(selected)) return
    if (attemptedFocusRef.current === selected && activeDescentFocus === selected) return
    attemptedFocusRef.current = selected
    setDescentFocus({ officeKey, focus: selected })
  }, [view, selected, officeKey, activeDescentFocus])

  const descentSourceKey = activeDescentFocus ? `office|${officeKey}|focus:${activeDescentFocus}` : `office|${officeKey}`

  const holdersSource = useMemo<GraphSource>(() => ({
    key: descentSourceKey,
    load: async (signal) => {
      const first = await fetchOfficeHolders(
        office,
        range,
        0,
        signal,
        { ...(activeDescentFocus ? { focus: activeDescentFocus } : {}), world: worldId },
      )
      const nextWindow = initialWindowState(first)
      windowRef.current = nextWindow
      setWindowState({ key: descentSourceKey, state: nextWindow })
      return { records: first.people, pager: { total: first.total } }
    },
    relatives: (person, relation, offset, signal) => fetchTreeRelatives(person, relation, offset, signal, worldId),
    people: (ids, signal) => fetchTreePeople(ids, signal, worldId),
    more: async (_offset, signal) => {
      const current = windowRef.current ?? { total: 0, start: 0, end: 0, hasEarlier: false, hasLater: false }
      const direction = pageDirectionRef.current
      if (direction === 'earlier') {
        const targetOffset = nextEarlierOffset(current, DESCENT_PAGE_SIZE)
        const page = await fetchOfficeHolders(office, range, targetOffset, signal, { world: worldId })
        const nextWindow = applyEarlierPage(current, page, targetOffset)
        windowRef.current = nextWindow
        setWindowState({ key: descentSourceKey, state: nextWindow })
        return page
      }
      const page = await fetchOfficeHolders(office, range, current.end, signal, { world: worldId })
      const nextWindow = applyLaterPage(current, page)
      windowRef.current = nextWindow
      setWindowState({ key: descentSourceKey, state: nextWindow })
      return page
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [descentSourceKey, worldId])

  const handleDescentRecordsChange = useCallback((ids: ReadonlySet<string>, ready: boolean) => {
    descentLoadedIdsRef.current = ids
    descentReadyRef.current = ready
  }, [])

  // All-holders macro skeleton for Office Descent's Dynasty Map archipelago (cached per office + range).
  const [descentSkeletonState, setDescentSkeletonState] = useState<{ key: string; data: OfficeSkeleton | null }>({
    key: '',
    data: null,
  })
  useEffect(() => {
    if (view !== 'descent') return
    if (descentSkeletonState.key === officeKey && descentSkeletonState.data !== null) return
    const controller = new AbortController()
    fetchOfficeSkeleton(office, range, controller.signal, worldId)
      .then((data) => {
        if (!controller.signal.aborted) setDescentSkeletonState({ key: officeKey, data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setDescentSkeletonState({ key: officeKey, data: null })
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, officeKey, worldId])
  const descentSkeleton = descentSkeletonState.key === officeKey ? descentSkeletonState.data : null

  const activeWindow = windowState?.key === descentSourceKey ? windowState.state : null
  const descentWindowPager = useMemo<WindowPagerControl | null>(() => {
    if (!activeWindow) return null
    return {
      ...activeWindow,
      onBeforeLoadEarlier: () => { pageDirectionRef.current = 'earlier' },
      onBeforeLoadLater: () => { pageDirectionRef.current = 'later' },
    }
  }, [activeWindow])

  // --- Embedded Family tab state (preserves office context!) -------------------------------------
  const defaultFamilyPerson = lineData?.holders[0]?.id ?? lineData?.undatedHolders?.[0]?.id ?? null
  const [familyRootState, setFamilyRootState] = useState<{ office: string; root: string | null }>({
    office,
    root: selected,
  })
  const familyLoadedIdsRef = useRef<ReadonlySet<string>>(new Set())
  const familyReadyRef = useRef(false)
  const prevViewRef = useRef<LineageView>(view)

  // When entering the Family tab from Succession/Descent, root it on the currently selected ruler.
  useEffect(() => {
    const previousView = prevViewRef.current
    prevViewRef.current = view
    if (view === 'family' && previousView !== 'family') {
      const targetRoot = selected ?? defaultFamilyPerson
      if (targetRoot) setFamilyRootState({ office, root: targetRoot })
    }
  }, [view, selected, defaultFamilyPerson, office])

  // When changing offices or once holders load with no root chosen yet, seed the family root.
  useEffect(() => {
    if (familyRootState.office !== office) {
      familyLoadedIdsRef.current = new Set()
      familyReadyRef.current = false
      setFamilyRootState({ office, root: selected ?? defaultFamilyPerson })
      return
    }
    if (view === 'family' && !familyRootState.root && (selected ?? defaultFamilyPerson)) {
      setFamilyRootState({ office, root: selected ?? defaultFamilyPerson })
    }
  }, [office, view, selected, defaultFamilyPerson, familyRootState.office, familyRootState.root])

  // If Back/Forward lands on a person not in the loaded Family graph, re-root cleanly on them.
  useEffect(() => {
    if (view !== 'family' || !selected) return
    if (!familyReadyRef.current) return
    if (familyLoadedIdsRef.current.has(selected)) return
    setFamilyRootState({ office, root: selected })
  }, [view, selected, office])

  const familyRoot = familyRootState.office === office
    ? (familyRootState.root ?? selected ?? defaultFamilyPerson)
    : (selected ?? defaultFamilyPerson)

  const familySource = useMemo<GraphSource | null>(() => {
    if (!familyRoot) return null
    return {
      key: `office-family|${worldId}|${office}|${familyRoot}`,
      load: async (signal) => {
        const start = await fetchTreeStart(familyRoot, signal, worldId)
        return { records: start.people, rest: start.ids }
      },
      relatives: (person, relation, offset, signal) => fetchTreeRelatives(person, relation, offset, signal, worldId),
      people: (ids, signal) => fetchTreePeople(ids, signal, worldId),
    }
  }, [office, familyRoot, worldId])

  const handleFamilyRecordsChange = useCallback((ids: ReadonlySet<string>, ready: boolean) => {
    familyLoadedIdsRef.current = ids
    familyReadyRef.current = ready
  }, [])

  // --- Named route titles for browser history & Atlas BackChip -----------------------------------
  const selectedHolderName = useMemo(() => {
    if (!selected || !lineData) return null
    const found = lineData.holders.find((holder) => holder.id === selected)
      ?? lineData.undatedHolders?.find((holder) => holder.id === selected)
    return found?.label ?? null
  }, [selected, lineData])
  const externalSelectedName = useRootName(selected && !selectedHolderName ? selected : null, worldId)
  const selectedPersonName = selectedHolderName ?? externalSelectedName
  const resolvedRouteTitle = formatLineageTitle(selectedPersonName, lineData?.label)
  const lastReportedTitleRef = useRef<string | null>(null)

  useEffect(() => {
    if (!resolvedRouteTitle) return
    const stamp = `${officeKey}|${view}|${selected ?? ''}|${route.lineageList ? '1' : '0'}|${resolvedRouteTitle}`
    if (lastReportedTitleRef.current === stamp) return
    lastReportedTitleRef.current = stamp
    onNavigate(route, { mode: 'replace', title: resolvedRouteTitle })
  }, [resolvedRouteTitle, officeKey, view, selected, route, onNavigate])

  // A new office is a new page, so the keyboard starts at its name.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [office])

  const go = (changes: Partial<typeof route>, mode: 'push' | 'replace' = 'replace', titleOverride?: string) => {
    const nextPerson = 'lineagePerson' in changes ? changes.lineagePerson : route.lineagePerson
    const nextHolderLabel = nextPerson && lineData
      ? (lineData.holders.find((holder) => holder.id === nextPerson)?.label
        ?? lineData.undatedHolders?.find((holder) => holder.id === nextPerson)?.label
        ?? (nextPerson === selected ? selectedPersonName : null))
      : null
    const computedTitle = titleOverride ?? formatLineageTitle(nextHolderLabel, lineData?.label) ?? undefined
    onNavigate({ ...route, ...changes }, { mode, ...(computedTitle ? { title: computedTitle } : {}) })
  }

  const select = (id: string | null) => go({ lineagePerson: id ?? undefined }, 'push')

  const openRegime = (link: LineageRegimeLink) => {
    onNavigate({ view: 'lineage', lineageOffice: link.officeId }, { mode: 'push', title: link.label })
  }

  const handleViewChange = (nextView: LineageView) => {
    if (nextView === 'succession') {
      go({ lineageView: undefined })
    } else if (nextView === 'descent') {
      if (selected && (!descentReadyRef.current || !descentLoadedIdsRef.current.has(selected))) {
        attemptedFocusRef.current = selected
        setDescentFocus({ officeKey, focus: selected })
      }
      go({ lineageView: 'descent', lineageList: undefined })
    } else {
      const targetRoot = selected ?? defaultFamilyPerson ?? undefined
      if (targetRoot) setFamilyRootState({ office, root: targetRoot })
      go({ lineageView: 'family', lineageList: undefined, ...(targetRoot ? { lineagePerson: targetRoot } : {}) })
    }
  }

  const title = lineData ? lineData.label : 'Lineage'
  const compactSummary = lineData ? formatCompactOfficeSummary(lineData, range, formatYear) : null
  const hasYearFilter = range.from !== undefined || range.to !== undefined
  const showBackBreadcrumb = !layout.usesPhoneChrome && Boolean(shell.origin)

  // Calm @container 2-row header: Row 1 owns full width for title + subtitle + source popover;
  // Row 2 holds the compact switcher + List toggle + Years filter popover.
  const header = (
    <div className="@container grid min-w-0 gap-2 px-4 py-2.5 @md:px-5 @md:py-3">
      {showBackBreadcrumb ? (
        <div className="flex min-w-0 items-center">
          <ShellBackChip />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h1
            ref={heading}
            tabIndex={-1}
            className="font-serif text-xl font-medium text-balance text-study-ink first-letter:uppercase focus:outline-none"
          >
            {title}
          </h1>
          {compactSummary ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-style-meta text-study-muted">
              <span className="tabular-nums">{compactSummary}</span>
              <SourceInfoPopover
                sourceLabel={sourceLabel}
                summary={worldId === 'earth'
                  ? 'Incomplete in places (Wikidata). Reign spans and succession order reflect recorded Wikidata office statements.'
                  : `Reign spans and succession order from ${sourceLabel}.`}
                stitchedOffices={lineData?.stitchedOffices}
                undatedCount={lineData?.undatedHolders?.length}
              />
            </div>
          ) : null}
        </div>
        {worldSwitcher}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SegmentedControl label="How the line is drawn" options={VIEW_OPTIONS} value={view} onChange={handleViewChange} />
        {view === 'succession' ? (
          <Button
            tone="secondary"
            size="compact"
            aria-pressed={route.lineageList === true}
            onClick={() => go({ lineageList: route.lineageList ? undefined : true })}
            className={mergeClassNames(route.lineageList && 'bg-study-accent-soft text-study-accent-text inset-ring-study-accent/30')}
          >
            <ListBulletIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            List
          </Button>
        ) : route.lineageList ? (
          <Button
            tone="secondary"
            size="compact"
            onClick={() => go({ lineageList: undefined })}
          >
            <ListBulletIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            Graph
          </Button>
        ) : null}
        {view !== 'family' || hasYearFilter ? (
          <YearFilterPopover
            range={range}
            onChange={(next) => go({ lineageFrom: next.from, lineageTo: next.to })}
          />
        ) : null}
      </div>
    </div>
  )

  const loadingNote = (text: string) => <p role="status" className="px-4 py-6 text-style-body text-study-muted sm:px-5">{text}</p>
  const failure = (loaded: Loaded<unknown> & { retry: () => void }) => (loaded.status === 'failed' ? <Failure problem={loaded} onRetry={loaded.retry} onNavigate={onNavigate} /> : null)
  const isGraphCanvas = line.status === 'ready' && (view === 'descent' || view === 'family') && !route.lineageList
  const handleOpenSuccession = (targetOffice: string, personId: string) => {
    if (targetOffice === office) {
      go({ lineageView: undefined, lineagePerson: personId }, 'push')
    } else {
      shell.openRoute({ view: 'lineage', lineageOffice: targetOffice, lineagePerson: personId })
    }
  }

  let chart
  if (line.status !== 'ready') {
    chart = failure(line) ?? loadingNote('Reading the line…')
  } else if (view === 'succession') {
    chart = route.lineageList ? (
      <HoldersList line={line.data} selected={selected} onSelect={select} onOpenRegime={openRegime} />
    ) : (
      <SuccessionSpine line={line.data} selected={selected} onSelect={select} onOpenRegime={openRegime} />
    )
  } else if (view === 'descent') {
    chart = (
      <div className="min-h-0 flex-1 min-h-[34rem]">
        <FamilyView
          source={holdersSource}
          officeId={office}
          stitchedOfficeIds={stitchedOfficeIds}
          holderTitlesByPerson={holderTitlesByPerson}
          officeSkeleton={descentSkeleton}
          windowPager={descentWindowPager}
          onRecordsChange={handleDescentRecordsChange}
          list={route.lineageList === true}
          selected={selected}
          onSelect={select}
          onOpenTree={(id) => {
            setFamilyRootState({ office, root: id })
            go({ lineageView: 'family', lineagePerson: id, lineageList: undefined }, 'push')
          }}
          onOpenHouse={(house) => shell.openRoute({ view: 'lineage', lineageHouse: house })}
          onOpenSuccession={handleOpenSuccession}
        />
      </div>
    )
  } else if (familySource && familyRoot) {
    chart = (
      <div className="min-h-0 flex-1 min-h-[34rem]">
        <FamilyView
          source={familySource}
          root={familyRoot}
          officeId={office}
          stitchedOfficeIds={stitchedOfficeIds}
          holderTitlesByPerson={holderTitlesByPerson}
          onRecordsChange={handleFamilyRecordsChange}
          list={route.lineageList === true}
          selected={selected}
          onSelect={select}
          onOpenTree={(id) => {
            setFamilyRootState({ office, root: id })
            go({ lineageView: 'family', lineagePerson: id, lineageList: undefined }, 'push')
          }}
          onOpenHouse={(house) => shell.openRoute({ view: 'lineage', lineageHouse: house })}
          onOpenSuccession={handleOpenSuccession}
        />
      </div>
    )
  } else {
    chart = <p role="status" className="px-4 py-6 text-style-body text-study-muted sm:px-5">No ruler is recorded in these years to start a family tree.</p>
  }

  const panel = selected && view === 'succession' ? (
    <PersonPanel
      key={selected}
      personId={selected}
      line={lineData}
      onSelect={select}
      onOpenDescent={(id) => {
        if (!descentReadyRef.current || !descentLoadedIdsRef.current.has(id)) {
          attemptedFocusRef.current = id
          setDescentFocus({ officeKey, focus: id })
        }
        go({ lineageView: 'descent', lineagePerson: id, lineageList: undefined }, 'push')
      }}
      onOpenFamily={(id) => {
        setFamilyRootState({ office, root: id })
        go({ lineageView: 'family', lineagePerson: id, lineageList: undefined }, 'push')
      }}
    />
  ) : null

  return (
    <ApplicationShell
      header={header}
      originPlacement="screen"
      inspector={panel}
      inspectorLabel={panel ? (selectedPersonName ?? 'Person') : undefined}
      onCloseInspector={() => select(null)}
    >
      <div className={mergeClassNames(isGraphCanvas && 'flex h-full min-h-0 flex-col')}>
        {chart}
      </div>
    </ApplicationShell>
  )
}

// One person's family as a graph that goes as far as the records do: two generations to start,
// and every relative not yet drawn is counted on their card, with a way to draw them.
function PersonFamily({ route, onNavigate, worldSwitcher }: WorkspaceProperties & { worldSwitcher: ReactNode }) {
  const personId = route.lineagePerson ?? ''
  const { worldId, sourceLabel } = useLineageWorld()
  const shell = useShell()
  const layoutMode = useShellLayoutMode()
  const layout = shellLayoutFlags(layoutMode)
  // Auto-select the root person so their card is ready immediately on arrival.
  const [selected, setSelected] = useGraphSelection(personId, personId)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [personId])
  const source = useMemo<GraphSource>(() => ({
    key: `${worldId}|${personId}`,
    load: async (signal) => {
      const start = await fetchTreeStart(personId, signal, worldId)
      return { records: start.people, rest: start.ids }
    },
    relatives: (person, relation, offset, signal) => fetchTreeRelatives(person, relation, offset, signal, worldId),
    people: (ids, signal) => fetchTreePeople(ids, signal, worldId),
  }), [personId, worldId])
  const name = useRootName(personId, worldId)
  const lastReportedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!name) return
    const stamp = `${personId}|${name}`
    if (lastReportedRef.current === stamp) return
    lastReportedRef.current = stamp
    onNavigate(route, { mode: 'replace', title: name })
  }, [name, personId, route, onNavigate])

  const showBackBreadcrumb = !layout.usesPhoneChrome && Boolean(shell.origin)
  const isPackRecord = isLineagePackPerson(personId) || worldId !== 'earth'
  const header = (
    <div className="@container grid min-w-0 gap-2 px-4 py-2.5 @md:px-5 @md:py-3">
      {showBackBreadcrumb ? (
        <div className="flex min-w-0 items-center">
          <ShellBackChip />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col items-start gap-2 @lg:flex-row @lg:items-center @lg:justify-between">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h1 ref={heading} tabIndex={-1} className="font-serif text-xl font-medium text-balance text-study-ink focus:outline-none">{name ?? 'Lineage'}</h1>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-style-meta text-study-muted">
            <span>Use + on a card to expand relatives</span>
            <SourceInfoPopover
              sourceLabel={isPackRecord ? sourceLabel : 'Books'}
              summary={isPackRecord
                ? (worldId === 'earth' ? 'Incomplete in places (Wikidata).' : `Family genealogy from ${sourceLabel}.`)
                : 'Family relations recorded in your installed books.'}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {worldSwitcher}
          <Button
            tone="secondary"
            size="compact"
            aria-pressed={route.lineageList === true}
            onClick={() => onNavigate({ ...route, lineageList: route.lineageList ? undefined : true }, { mode: 'replace', ...(name ? { title: name } : {}) })}
          >
            <ListBulletIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {route.lineageList ? 'See as a graph' : 'See as a list'}
          </Button>
        </div>
      </div>
    </div>
  )
  return (
    <ApplicationShell header={header} originPlacement="screen" inspector={null}>
      <FamilyView
        source={source}
        root={personId}
        list={route.lineageList === true}
        selected={selected}
        onSelect={setSelected}
        onOpenTree={(id) => onNavigate({ ...route, lineagePerson: id }, { mode: 'push' })}
        onOpenHouse={(house) => shell.openRoute({ view: 'lineage', lineageHouse: house })}
      />
    </ApplicationShell>
  )
}

/** The name of the person a tree is about, from the same record the graph starts with. */
function useRootName(personId: string | null, worldId = 'earth'): string | null {
  const [name, setName] = useState<string | null>(null)
  useEffect(() => {
    setName(null)
    if (!personId) return
    const controller = new AbortController()
    fetchTreePeople([personId], controller.signal, worldId)
      .then((people) => { if (!controller.signal.aborted) setName(people[0]?.label ?? null) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [personId, worldId])
  return name
}

// A house, or dynasty, as a graph of its own: its rulers first, then the rest of its members in parts.
function HousePage({ route, onNavigate, worldSwitcher }: WorkspaceProperties & { worldSwitcher: ReactNode }) {
  const houseId = route.lineageHouse ?? ''
  const { worldId, formatYear } = useLineageWorld()
  const shell = useShell()
  const layoutMode = useShellLayoutMode()
  const layout = shellLayoutFlags(layoutMode)
  const house = useLoaded((signal) => fetchHouse(houseId, signal, worldId), `${worldId}|${houseId}`)
  const [selected, setSelected] = useGraphSelection(`${worldId}|${houseId}`)
  const source = useMemo<GraphSource>(() => ({
    key: `house|${worldId}|${houseId}`,
    load: async (signal) => {
      const first = await fetchHouseMembers(houseId, 0, signal, worldId)
      return { records: first.people, pager: { total: first.total } }
    },
    relatives: (person, relation, offset, signal) => fetchTreeRelatives(person, relation, offset, signal, worldId),
    people: (ids, signal) => fetchTreePeople(ids, signal, worldId),
    more: (offset, signal) => fetchHouseMembers(houseId, offset, signal, worldId),
  }), [houseId, worldId])
  const data = house.status === 'ready' ? house.data : null
  const lastReportedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!data?.label) return
    const stamp = `${houseId}|${data.label}`
    if (lastReportedRef.current === stamp) return
    lastReportedRef.current = stamp
    onNavigate(route, { mode: 'replace', title: data.label })
  }, [data?.label, houseId, route, onNavigate])

  const showBackBreadcrumb = !layout.usesPhoneChrome && Boolean(shell.origin)
  const header = (
    <div className="@container grid min-w-0 gap-2 px-4 py-2.5 @md:px-5 @md:py-3">
      {showBackBreadcrumb ? (
        <div className="flex min-w-0 items-center">
          <ShellBackChip />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col items-start gap-2 @lg:flex-row @lg:items-center @lg:justify-between">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h1 className="font-serif text-xl font-medium text-balance text-study-ink">{data?.label ?? 'House'}</h1>
          <p className="text-style-meta text-pretty text-study-muted">
            {data ? [
              `${data.members.toLocaleString('en-US')} ${data.members === 1 ? 'member' : 'members'} recorded`,
              data.rulers > 0 ? `${data.rulers.toLocaleString('en-US')} held office` : null,
              data.from !== undefined && data.to !== undefined ? `${formatYear(data.from)} to ${formatYear(data.to)}` : null,
              data.realms.length > 0 ? `ruled ${data.realms.map((realm) => realm.label).join(', ')}` : null,
            ].filter(Boolean).join(' · ') : house.status === 'failed' ? 'This house is not on this device.' : 'Reading…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {worldSwitcher}
          <Button
            tone="secondary"
            size="compact"
            aria-pressed={route.lineageList === true}
            onClick={() => onNavigate({ ...route, lineageList: route.lineageList ? undefined : true }, { mode: 'replace', ...(data?.label ? { title: data.label } : {}) })}
          >
            <ListBulletIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {route.lineageList ? 'See as a graph' : 'See as a list'}
          </Button>
        </div>
      </div>
      {data && (data.earliest || data.firstRulers.length > 0) ? (
        <p className="text-style-meta text-pretty text-study-muted">
          {data.earliest ? <>Earliest recorded member: <PersonLink person={data.earliest} onSelect={(id) => shell.openRoute({ view: 'lineage', lineagePerson: id })} />. </> : null}
          {data.firstRulers.length > 0 ? <>First rulers: {data.firstRulers.map((ruler, index) => (
            <span key={ruler.id}>{index > 0 ? ', ' : ''}<PersonLink person={ruler} onSelect={(id) => shell.openRoute({ view: 'lineage', lineagePerson: id })} /></span>
          ))}.</> : null}
        </p>
      ) : null}
    </div>
  )
  const body = house.status === 'failed'
    ? <Failure problem={house} onRetry={house.retry} onNavigate={onNavigate} />
    : (
      <FamilyView
        source={source}
        list={route.lineageList === true}
        selected={selected}
        onSelect={setSelected}
        focusHouse={houseId}
        onOpenTree={(id) => onNavigate({ view: 'lineage', lineagePerson: id }, { mode: 'push' })}
        onOpenHouse={(next) => onNavigate({ view: 'lineage', lineageHouse: next }, { mode: 'push' })}
      />
    )
  return <ApplicationShell header={header} originPlacement="screen" inspector={null}>{body}</ApplicationShell>
}

function Failure({ problem, onRetry, onNavigate }: { problem: { message: string; missing: boolean }; onRetry: () => void; onNavigate?: WorkspaceProperties['onNavigate'] }) {
  return (
    <div role="alert" className="grid justify-items-start gap-2 px-4 py-6 sm:px-5">
      <p className="text-style-body text-study-muted">{problem.message}</p>
      {!problem.missing
        ? <Button tone="ghost" size="compact" onClick={onRetry}>Try again</Button>
        : onNavigate ? (
          <div className="flex flex-wrap gap-2">
            <Button size="compact" onClick={() => onNavigate({ view: 'lineage' }, { mode: 'push', title: 'Lineage' })}>All lines</Button>
            <Button tone="ghost" size="compact" onClick={() => onNavigate({ view: 'library', libraryItem: 'lineage' }, { mode: 'push', title: 'Library' })}>Add Rulers and families</Button>
          </div>
        ) : null}
    </div>
  )
}

function holderDates(holder: LineageHolder, formatYear: (year: number) => string = formatHistoricalYear) {
  return tenureLabel(holder.start, holder.end, formatYear) ?? 'Dates not recorded'
}

function formatRegimeLinkYears(
  link: LineageRegimeLink,
  formatYear: (year: number) => string = formatHistoricalYear,
): string | null {
  if (link.startYear === undefined && link.endYear === undefined) return null
  return reignText(
    {
      ...(link.startYear !== undefined ? { start: { year: link.startYear } } : {}),
      ...(link.endYear !== undefined ? { end: { year: link.endYear } } : {}),
    },
    formatYear,
  )
}

function RegimeLinksBar({
  direction,
  links,
  onOpen,
}: {
  direction: 'preceded' | 'continued'
  links: readonly LineageRegimeLink[]
  onOpen: (link: LineageRegimeLink) => void
}) {
  const { formatYear } = useLineageWorld()
  if (links.length === 0) return null
  const label = direction === 'preceded' ? 'Preceded by' : 'Continued by'
  return (
    <nav
      aria-label={label}
      className={mergeClassNames(
        'flex flex-wrap items-center gap-x-2 gap-y-1.5 text-style-meta text-study-muted',
        direction === 'preceded' ? 'border-b panel-divider pb-3' : 'border-t panel-divider pt-3',
      )}
    >
      <span className="font-medium text-study-muted">{label}</span>
      <ul role="list" className="flex flex-wrap items-center gap-1.5">
        {links.map((link) => {
          const span = formatRegimeLinkYears(link, formatYear)
          return (
            <li key={link.officeId}>
              <button
                type="button"
                onClick={() => onOpen(link)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-study-elevated px-3 py-1 text-left text-style-meta font-medium text-study-text inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                {direction === 'preceded' ? <ArrowLeftIcon aria-hidden="true" className="size-3 shrink-0 fill-current text-study-muted" /> : null}
                <span>{link.label}</span>
                {span ? <span className="tabular-nums font-normal text-study-muted">({span})</span> : null}
                {direction === 'continued' ? <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0 fill-current text-study-muted" /> : null}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Observes `targetRef` inside the nearest `<main>` scroll pane and tracks offscreen direction. */
function useSelectedScrollAnchor<Element extends HTMLElement>(
  lineId: string,
  selected: string | null,
  found: boolean,
  targetRef: RefObject<Element | null>,
  clickedInListRef: MutableRefObject<string | null>,
) {
  const [offscreen, setOffscreen] = useState<'above' | 'below' | null>(null)

  useEffect(() => {
    if (!selected || !found) {
      setOffscreen(null)
      return
    }
    const element = targetRef.current
    if (!element) return
    const cameFromDirectClick = clickedInListRef.current === selected
    clickedInListRef.current = null
    if (!cameFromDirectClick) {
      const frame = window.requestAnimationFrame(() => {
        element.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      })
      return () => window.cancelAnimationFrame(frame)
    }
    return undefined
  }, [lineId, selected, found, targetRef, clickedInListRef])

  useEffect(() => {
    if (!selected || !found) {
      setOffscreen(null)
      return
    }
    const element = targetRef.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const scrollRoot = element.closest('main')
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        if (entry.isIntersecting) {
          setOffscreen(null)
          return
        }
        const rootTop = entry.rootBounds?.top ?? 0
        const rootBottom = entry.rootBounds?.bottom ?? window.innerHeight
        setOffscreen(resolveOffscreenDirection(entry.boundingClientRect, { top: rootTop, bottom: rootBottom }))
      },
      { root: scrollRoot, threshold: 0.1 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [lineId, selected, found, targetRef])

  const jumpToSelected = useCallback(() => {
    targetRef.current?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [targetRef])

  return { offscreen, jumpToSelected }
}

function JumpToSelectedPill({
  holder,
  direction,
  onJump,
}: {
  holder: LineageHolder | null
  direction: 'above' | 'below' | null
  onJump: () => void
}) {
  const { formatYear } = useLineageWorld()
  if (!holder || !direction) return null
  const compactSpan = reignText({ start: holder.start, end: holder.end }, formatYear)
  return (
    <div className="pointer-events-none sticky bottom-4 z-20 flex justify-center">
      <button
        type="button"
        onClick={onJump}
        className="pointer-events-auto inline-flex min-h-9 max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full bg-study-elevated/95 px-3.5 py-1.5 text-style-meta font-medium text-study-ink shadow-md ring-1 ring-study-accent/40 backdrop-blur-sm transition-colors hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        {direction === 'above' ? (
          <ArrowUpIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current text-study-accent" />
        ) : (
          <ArrowDownIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current text-study-accent" />
        )}
        <span className="truncate">
          Jump to {holder.label}{compactSpan ? ` (${compactSpan})` : ''}
        </span>
      </button>
    </div>
  )
}

function SuccessionSpine({
  line,
  selected,
  onSelect,
  onOpenRegime,
}: {
  line: OfficeSuccession
  selected: string | null
  onSelect: (id: string) => void
  onOpenRegime: (link: LineageRegimeLink) => void
}) {
  const { formatYear } = useLineageWorld()
  const undatedHolders = line.undatedHolders ?? []
  const allHolders = useMemo(() => [...line.holders, ...undatedHolders], [line.holders, undatedHolders])
  const marks = useMemo(() => buildSuccessionHouseMarks(allHolders), [allHolders])
  const groups = useMemo(() => groupSuccessionByDynasty(line.holders), [line.holders])
  const legend = useMemo(() => {
    const counts = new Map<string, number>()
    for (const holder of line.holders) {
      const house = holderPrimaryHouse(holder)
      if (house) counts.set(house, (counts.get(house) ?? 0) + 1)
    }
    return [...marks]
      .filter(([label]) => (counts.get(label) ?? 0) > 0)
      .map(([label, mark]) => ({ label, mark, count: counts.get(label) ?? 0 }))
  }, [line.holders, marks])

  const firstSelectedIndex = useMemo(
    () => (selected ? line.holders.findIndex((holder) => holder.id === selected) : -1),
    [line.holders, selected],
  )
  const selectedUndatedIndex = useMemo(
    () => (selected && firstSelectedIndex < 0 ? undatedHolders.findIndex((holder) => holder.id === selected) : -1),
    [undatedHolders, selected, firstSelectedIndex],
  )
  const selectedHolder = firstSelectedIndex >= 0
    ? line.holders[firstSelectedIndex]
    : selectedUndatedIndex >= 0
      ? undatedHolders[selectedUndatedIndex]
      : null

  const [undatedOpen, setUndatedOpen] = useState(selectedUndatedIndex >= 0)
  const undatedPanelId = useId()
  useEffect(() => {
    if (selectedUndatedIndex >= 0) setUndatedOpen(true)
  }, [selectedUndatedIndex])

  const selectedRowRef = useRef<HTMLLIElement | null>(null)
  const clickedInListRef = useRef<string | null>(null)
  const anchorMounted = firstSelectedIndex >= 0 || (selectedUndatedIndex >= 0 && undatedOpen)
  const { offscreen, jumpToSelected } = useSelectedScrollAnchor(
    line.id,
    selected,
    anchorMounted,
    selectedRowRef,
    clickedInListRef,
  )

  const handleSelectRow = (id: string) => {
    clickedInListRef.current = id
    onSelect(id)
  }

  const hasPreceded = Boolean(line.precededBy && line.precededBy.length > 0)
  const hasContinued = Boolean(line.continuedBy && line.continuedBy.length > 0)

  if (line.holders.length === 0 && undatedHolders.length === 0) {
    return (
      <div className="mx-auto grid w-full max-w-xl gap-3 px-4 py-4 sm:px-5">
        {hasPreceded ? <RegimeLinksBar direction="preceded" links={line.precededBy!} onOpen={onOpenRegime} /> : null}
        <p role="status" className="py-2 text-style-body text-study-muted">No one is recorded in these years.</p>
        {hasContinued ? <RegimeLinksBar direction="continued" links={line.continuedBy!} onOpen={onOpenRegime} /> : null}
      </div>
    )
  }

  return (
    <div className="mx-auto grid w-full max-w-xl gap-3 px-4 py-4 sm:px-5">
      {hasPreceded ? <RegimeLinksBar direction="preceded" links={line.precededBy!} onOpen={onOpenRegime} /> : null}

      {legend.length >= 2 ? (
        <ul role="list" aria-label="Houses in succession" className="flex flex-wrap items-center gap-1.5">
          {legend.slice(0, 12).map((house) => (
            <li key={house.label} className="inline-flex items-center gap-1.5 rounded-full bg-study-elevated px-2.5 py-0.5 text-style-meta text-study-text inset-ring inset-ring-study-ink/10">
              <HouseMark index={house.mark} />
              <span className="max-w-40 truncate">{house.label}</span>
              <span className="tabular-nums text-study-muted">{house.count}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {line.holders.length === 0 ? (
        <p role="status" className="py-2 text-style-body text-study-muted">No dated rulers are recorded in these years.</p>
      ) : (
        <div className="grid gap-3">
          {groups.map((group) => {
            const groupMark = group.house !== null ? marks.get(group.house) ?? null : null
            const groupSpan = group.fromYear !== null && group.toYear !== null
              ? reignText({ start: { year: group.fromYear }, end: { year: group.toYear } }, formatYear)
              : null
            return (
              <section key={`${group.house ?? 'unaffiliated'}-${group.startIndex}`} className="grid gap-1.5">
                {group.house !== null ? (
                  <div className="flex items-center gap-2 pt-1">
                    {groupMark !== null ? <HouseMark index={groupMark} className="size-3 shrink-0" /> : null}
                    <h2 className="text-style-label font-medium text-study-ink">{group.house}</h2>
                    {groupSpan ? <span className="text-style-meta tabular-nums text-study-muted">{groupSpan}</span> : null}
                    <span aria-hidden="true" className="h-px flex-1 bg-study-ink/12" />
                  </div>
                ) : null}
                <ol start={group.startIndex + 1} className="grid gap-1">
                  {group.holders.map((holder, offset) => {
                    const index = group.startIndex + offset
                    const primaryHouse = holderPrimaryHouse(holder)
                    const mark = primaryHouse !== null ? marks.get(primaryHouse) ?? null : null
                    const isSelected = selected === holder.id
                    return (
                      <li
                        key={`${holder.id}-${index}`}
                        ref={index === firstSelectedIndex ? selectedRowRef : undefined}
                        className="relative pl-14"
                      >
                        <span aria-hidden="true" className="absolute top-0 -bottom-1 left-5 w-0.5 bg-study-accent/40" />
                        <span className="absolute top-1.5 left-0">
                          <Medallion size="small" state={isSelected ? 'selected' : 'rest'}>{monogram(holder.label)}</Medallion>
                        </span>
                        <button
                          type="button"
                          aria-current={isSelected ? 'true' : undefined}
                          onClick={() => handleSelectRow(holder.id)}
                          style={!isSelected && mark !== null ? { backgroundColor: houseTint(mark) } : undefined}
                          className={mergeClassNames(
                            'relative grid min-h-13 w-full content-center rounded-lg py-1.5 pr-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                            mark !== null || isSelected ? 'pl-4' : 'pl-3',
                            isSelected
                              ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                              : 'text-study-text hover:bg-study-ink/5',
                          )}
                        >
                          {isSelected ? (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-y-0 left-0 w-[3.5px] rounded-l-lg bg-study-accent"
                            />
                          ) : mark !== null ? (
                            <span
                              aria-hidden="true"
                              style={{ backgroundColor: houseColour(mark) }}
                              className="pointer-events-none absolute inset-y-1 left-0.5 w-[3px] rounded-full"
                            />
                          ) : null}
                          <span className="truncate text-style-body font-medium">
                            {holder.label}
                            {holder.sex ? <SexBadge sex={holder.sex} className="ml-1.5 text-style-meta" /> : null}
                          </span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-style-meta text-study-muted">
                            <span className="tabular-nums">{holderDates(holder, formatYear)}</span>
                            {primaryHouse && mark !== null ? (
                              <span className="inline-flex min-w-0 items-center gap-1 text-study-muted">
                                <HouseMark index={mark} className="size-2.5 shrink-0" />
                                <span className="truncate">{primaryHouse}</span>
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </section>
            )
          })}
        </div>
      )}

      {undatedHolders.length > 0 ? (
        <section className="border-t panel-divider pt-3">
          <button
            type="button"
            aria-expanded={undatedOpen}
            aria-controls={undatedPanelId}
            onClick={() => setUndatedOpen((value) => !value)}
            className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-style-body font-medium text-study-muted hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <span>Undated claims (+{undatedHolders.length.toLocaleString('en-US')})</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={mergeClassNames(
                'size-4 shrink-0 fill-current transition-transform duration-150 motion-reduce:transition-none',
                undatedOpen && 'rotate-180',
              )}
            />
          </button>
          <ul id={undatedPanelId} role="list" hidden={!undatedOpen} className="mt-2 grid gap-1">
            {undatedHolders.map((holder, index) => {
              const primaryHouse = holderPrimaryHouse(holder)
              const mark = primaryHouse !== null ? marks.get(primaryHouse) ?? null : null
              const isSelected = selected === holder.id
              return (
                <li
                  key={`${holder.id}-undated-${index}`}
                  ref={index === selectedUndatedIndex ? selectedRowRef : undefined}
                >
                  <button
                    type="button"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => handleSelectRow(holder.id)}
                    className={mergeClassNames(
                      'relative flex min-h-11 w-full items-center justify-between gap-3 rounded-lg py-1.5 pr-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                      isSelected ? 'bg-study-accent-soft pl-4 text-study-accent-text inset-ring inset-ring-study-accent/35' : 'pl-3 text-study-text hover:bg-study-ink/5',
                    )}
                  >
                    {isSelected ? (
                      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-[3.5px] rounded-l-lg bg-study-accent" />
                    ) : null}
                    <span className="min-w-0 truncate text-style-body font-medium">
                      {holder.label}
                      {holder.sex ? <SexBadge sex={holder.sex} className="ml-1.5 text-style-meta" /> : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-style-meta text-study-muted">
                      {primaryHouse && mark !== null ? <HouseMark index={mark} className="size-2.5 shrink-0" /> : null}
                      <span>{primaryHouse ?? 'Dates not recorded'}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {hasContinued ? <RegimeLinksBar direction="continued" links={line.continuedBy!} onOpen={onOpenRegime} /> : null}

      <JumpToSelectedPill holder={selectedHolder} direction={offscreen} onJump={jumpToSelected} />
    </div>
  )
}

const LIST_NAME_CLASS = 'rounded-sm text-left text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent'

// The same people as the chart, for a keyboard, a screen reader or a small screen.
function HoldersList({
  line,
  selected,
  onSelect,
  onOpenRegime,
}: {
  line: OfficeSuccession
  selected: string | null
  onSelect: (id: string) => void
  onOpenRegime: (link: LineageRegimeLink) => void
}) {
  const { formatYear } = useLineageWorld()
  const undatedHolders = line.undatedHolders ?? []
  const allHolders = useMemo(() => [...line.holders, ...undatedHolders], [line.holders, undatedHolders])
  const marks = useMemo(() => buildSuccessionHouseMarks(allHolders), [allHolders])
  const selectedRowRef = useRef<HTMLTableRowElement | null>(null)
  const clickedInListRef = useRef<string | null>(null)
  const firstSelectedIndex = useMemo(
    () => (selected ? line.holders.findIndex((holder) => holder.id === selected) : -1),
    [line.holders, selected],
  )
  const selectedUndatedIndex = useMemo(
    () => (selected && firstSelectedIndex < 0 ? undatedHolders.findIndex((holder) => holder.id === selected) : -1),
    [undatedHolders, selected, firstSelectedIndex],
  )
  const selectedHolder = firstSelectedIndex >= 0
    ? line.holders[firstSelectedIndex]
    : selectedUndatedIndex >= 0
      ? undatedHolders[selectedUndatedIndex]
      : null

  const [undatedOpen, setUndatedOpen] = useState(selectedUndatedIndex >= 0)
  const undatedPanelId = useId()
  useEffect(() => {
    if (selectedUndatedIndex >= 0) setUndatedOpen(true)
  }, [selectedUndatedIndex])

  const anchorMounted = firstSelectedIndex >= 0 || (selectedUndatedIndex >= 0 && undatedOpen)
  const { offscreen, jumpToSelected } = useSelectedScrollAnchor(
    line.id,
    selected,
    anchorMounted,
    selectedRowRef,
    clickedInListRef,
  )

  const handleSelectRow = (id: string) => {
    clickedInListRef.current = id
    onSelect(id)
  }

  return (
    <div className="mx-4 my-4 grid max-w-3xl gap-4 sm:mx-5">
      {line.precededBy && line.precededBy.length > 0 ? (
        <RegimeLinksBar direction="preceded" links={line.precededBy} onOpen={onOpenRegime} />
      ) : null}
      <table className="w-full text-left text-style-body">
        <thead>
          <tr className="text-style-meta text-study-muted">
            <th scope="col" className="py-1 pr-3 font-normal">Name</th>
            <th scope="col" className="py-1 pr-3 font-normal">Held</th>
            <th scope="col" className="py-1 font-normal">House</th>
          </tr>
        </thead>
        <tbody>
          {line.holders.map((holder, index) => {
            const primaryHouse = holderPrimaryHouse(holder)
            const mark = primaryHouse !== null ? marks.get(primaryHouse) ?? null : null
            const isSelected = selected === holder.id
            return (
              <tr
                key={`${holder.id}-${index}`}
                ref={index === firstSelectedIndex ? selectedRowRef : undefined}
                className={mergeClassNames(
                  'border-t panel-divider',
                  isSelected && 'border-l-[3.5px] border-l-study-accent bg-study-accent-soft/75',
                )}
              >
                <td className={mergeClassNames('py-1.5 pr-3', isSelected && 'pl-2')}>
                  <button
                    type="button"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => handleSelectRow(holder.id)}
                    className={LIST_NAME_CLASS}
                  >
                    {holder.label}
                  </button>
                  {holder.sex ? <SexBadge sex={holder.sex} className="ml-1 text-style-meta" /> : null}
                </td>
                <td className="py-1.5 pr-3 tabular-nums text-study-muted">{holderDates(holder, formatYear)}</td>
                <td className="py-1.5 text-study-muted">
                  {primaryHouse ? (
                    <span className="inline-flex items-center gap-1.5">
                      {mark !== null ? <HouseMark index={mark} /> : null}
                      <span>{primaryHouse}</span>
                    </span>
                  ) : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {undatedHolders.length > 0 ? (
        <section className="border-t panel-divider pt-3">
          <button
            type="button"
            aria-expanded={undatedOpen}
            aria-controls={undatedPanelId}
            onClick={() => setUndatedOpen((value) => !value)}
            className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-style-body font-medium text-study-muted hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <span>Undated claims (+{undatedHolders.length.toLocaleString('en-US')})</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={mergeClassNames(
                'size-4 shrink-0 fill-current transition-transform duration-150 motion-reduce:transition-none',
                undatedOpen && 'rotate-180',
              )}
            />
          </button>
          <table id={undatedPanelId} hidden={!undatedOpen} className="mt-2 w-full text-left text-style-body">
            <tbody>
              {undatedHolders.map((holder, index) => {
                const primaryHouse = holderPrimaryHouse(holder)
                const mark = primaryHouse !== null ? marks.get(primaryHouse) ?? null : null
                const isSelected = selected === holder.id
                return (
                  <tr
                    key={`${holder.id}-undated-${index}`}
                    ref={index === selectedUndatedIndex ? selectedRowRef : undefined}
                    className={mergeClassNames(
                      'border-t panel-divider',
                      isSelected && 'border-l-[3.5px] border-l-study-accent bg-study-accent-soft/75',
                    )}
                  >
                    <td className={mergeClassNames('py-1.5 pr-3', isSelected && 'pl-2')}>
                      <button
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => handleSelectRow(holder.id)}
                        className={LIST_NAME_CLASS}
                      >
                        {holder.label}
                      </button>
                      {holder.sex ? <SexBadge sex={holder.sex} className="ml-1 text-style-meta" /> : null}
                    </td>
                    <td className="py-1.5 pr-3 text-study-muted">Dates not recorded</td>
                    <td className="py-1.5 text-study-muted">
                      {primaryHouse ? (
                        <span className="inline-flex items-center gap-1.5">
                          {mark !== null ? <HouseMark index={mark} /> : null}
                          <span>{primaryHouse}</span>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      ) : null}
      {line.continuedBy && line.continuedBy.length > 0 ? (
        <RegimeLinksBar direction="continued" links={line.continuedBy} onOpen={onOpenRegime} />
      ) : null}
      <JumpToSelectedPill holder={selectedHolder} direction={offscreen} onJump={jumpToSelected} />
    </div>
  )
}

// The chart's links in words: each person with their parents and partners.
function PersonPanel(properties: {
  personId: string
  line: OfficeSuccession | null
  onSelect: (id: string) => void
  onOpenDescent?: (id: string) => void
  onOpenFamily?: (id: string) => void
  focused?: boolean
}) {
  const { worldId } = useLineageWorld()
  return isLineagePackPerson(properties.personId) || worldId !== 'earth'
    ? <WikidataPersonPanel {...properties} />
    : <BookPersonPanel personId={properties.personId} onSelect={properties.onSelect} treeShown={properties.focused} />
}

// A person a book names: the same card as on their own page, with its family opening in place.
function BookPersonPanel({ personId, onSelect, treeShown = false }: { personId: string; onSelect: (id: string) => void; treeShown?: boolean }) {
  const shell = useShell()
  // Following a relative replaces the panel, and the keyboard goes with it.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) top.current?.focus({ preventScroll: true })
  }, [personId])
  return (
    <div ref={top} tabIndex={-1} className="grid gap-3 focus:outline-none">
      <EntityObjectPanel entityId={personId} variant="compact" onOpenEntity={onSelect} treeShown={treeShown ? personId : undefined} />
      <div className="border-t panel-divider p-4 pt-3">
        <Button tone="secondary" size="compact" onClick={() => shell.openObject({ kind: 'entity', entityId: personId })}>Open page</Button>
      </div>
    </div>
  )
}

function activeOfficeTenure(
  offices: readonly { id: string; label: string; start?: LineageDate; end?: LineageDate }[],
  line: OfficeSuccession | null,
  personId: string,
): {
  tenure: { start?: LineageDate; end?: LineageDate } | undefined
  titles: readonly LineageTitleSpan[]
} {
  const holder = line
    ? (line.holders.find((candidate) => candidate.id === personId)
      ?? line.undatedHolders?.find((candidate) => candidate.id === personId))
    : undefined
  if (holder && (holder.start || holder.end || (holder.titles && holder.titles.length > 0))) {
    const titles = holder.titles ?? []
    return {
      tenure: holder.start || holder.end ? { ...(holder.start ? { start: holder.start } : {}), ...(holder.end ? { end: holder.end } : {}) } : undefined,
      titles,
    }
  }
  const dated = offices.filter((office) => office.start || office.end)
  const allowed = new Set<string>()
  if (line?.id) allowed.add(line.id)
  for (const stitched of line?.stitchedOffices ?? []) allowed.add(stitched.id)
  const matching = allowed.size > 0 ? dated.filter((office) => allowed.has(office.id)) : []
  const pool = matching.length > 0 ? matching : dated
  if (pool.length === 0) return { tenure: undefined, titles: [] }
  const starts = pool.map((office) => office.start).filter((date): date is LineageDate => Boolean(date))
  const ends = pool.map((office) => office.end).filter((date): date is LineageDate => Boolean(date))
  const start = starts.length > 0 ? starts.reduce((best, date) => (date.year < best.year ? date : best)) : undefined
  const end = ends.length > 0 ? ends.reduce((best, date) => (date.year > best.year ? date : best)) : undefined
  const titles: LineageTitleSpan[] = matching.length > 1
    ? matching.map((item) => ({
        officeId: item.id,
        label: item.label,
        ...(item.start ? { start: item.start } : {}),
        ...(item.end ? { end: item.end } : {}),
      }))
    : []
  return {
    tenure: { ...(start ? { start } : {}), ...(end ? { end } : {}) },
    titles,
  }
}

function WikidataPersonPanel({
  personId,
  line,
  onSelect,
  onOpenDescent,
  onOpenFamily,
  focused = false,
}: {
  personId: string
  line: OfficeSuccession | null
  onSelect: (id: string) => void
  onOpenDescent?: (id: string) => void
  onOpenFamily?: (id: string) => void
  focused?: boolean
}) {
  const shell = useShell()
  const { worldId, formatYear } = useLineageWorld()
  const isEarth = worldId === 'earth'
  const person = useLoaded((signal) => fetchLineagePerson(personId, signal, worldId), `${worldId}|${personId}`)
  const workTitles = useWorkTitles()
  const office = line?.id
  const onMap = useLoaded((signal) => fetchPersonOnMap(personId, office, signal, worldId), `${worldId}|${personId}|${office ?? ''}`)
  // Following a relative replaces the panel, and the keyboard goes with it.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (person.status === 'ready' && document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
  }, [person.status])
  if (person.status === 'loading') return <p role="status" className="p-4 text-style-body text-study-muted">Reading…</p>
  if (person.status === 'failed') return <Failure problem={person} onRetry={person.retry} />
  const data: LineagePerson = person.data
  // A second term sits later in the line, so before and after look past all of a person's terms.
  const holders = line?.holders ?? []
  const index = holders.findIndex((holder) => holder.id === personId)
  const others = (list: readonly LineageHolder[]) => list.find((holder) => holder.id !== personId) ?? null
  const before = index > 0 ? others(holders.slice(0, index).reverse()) : null
  const after = index === -1 ? null : others(holders.slice(holders.length - [...holders].reverse().findIndex((holder) => holder.id === personId)))
  const relatives = [
    ['Parents', data.parents],
    ['Partners', data.partners],
    ['Children', data.children],
  ] as const
  const books = data.books ?? []
  const life = lifeText(data.born, data.died, formatYear)
  const bioPlaces = formatBiographicalPlaces(data.birthplace, data.deathplace)
  const { tenure, titles: activeTitles } = activeOfficeTenure(data.offices, line, personId)
  const reignSpan = reignText(tenure, formatYear)
  const reignStart = tenure?.start?.year ?? null
  const reignMidpoint = tenure ? tenureYear(tenure) : null
  const activeOfficeId = office ?? data.offices.find((item) => item.start || item.end)?.id ?? data.offices[0]?.id
  const mapTarget = isEarth && onMap.status === 'ready' ? onMap.data.target : null
  const mapYear = reignStart ?? mapTarget?.year ?? reignMidpoint
  const canExploreReign = isEarth && isWikidataItem(personId) && (
    Boolean(mapTarget) || (onMap.status === 'ready' && onMap.data.mapReady && reignMidpoint !== null && Boolean(activeOfficeId))
  )
  const reignRoute = canExploreReign
    ? buildExploreReignRoute({ personId, officeId: activeOfficeId, mapTarget, reignStart, reignMidpoint })
    : null
  const unmappedRealmNote = isEarth && onMap.status === 'ready'
    ? formatUnmappedRealmNote(onMap.data, formatYear)
    : null

  return (
    <div className="grid gap-4 p-4">
      <div className="grid gap-1">
        <h2 ref={heading} tabIndex={-1} className="text-balance text-xl font-medium text-study-ink focus:outline-none">
          {data.label}
          {data.sex ? <SexBadge sex={data.sex} className="ml-1.5 text-base" /> : null}
        </h2>
        {life ? <p className="text-style-body text-study-muted">{life}</p> : null}
        {bioPlaces ? <p className="text-style-meta text-pretty text-study-muted">{bioPlaces}</p> : null}
        {data.summary ? <p className="text-style-body text-pretty text-study-text">{data.summary}</p> : null}
        {data.houses.length > 0 || data.primaryHouse ? (
          <p className="text-style-body text-study-muted">{data.houses.length > 0 ? data.houses.join(', ') : data.primaryHouse}</p>
        ) : null}
        {activeTitles.length > 1 && reignSpan ? (
          <div className="mt-1 grid gap-0.5 rounded-lg bg-study-surface/70 px-2.5 py-2 inset-ring inset-ring-study-ink/8">
            <p className="text-style-body font-medium tabular-nums text-study-ink">Reigned {reignSpan}</p>
            <p className="text-style-meta text-pretty text-study-muted">{formatTitleSpans(activeTitles, formatYear)}</p>
          </div>
        ) : null}
      </div>
      {data.offices.length > 0 ? (
        <ul role="list" className="grid gap-0.5">
          {data.offices.map((heldOffice, officeIndex) => (
            <li key={`${heldOffice.id}-${officeIndex}`} className="text-style-body text-study-text">
              <button
                type="button"
                onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: heldOffice.id, lineagePerson: personId })}
                className="rounded-sm text-left underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                {formatOfficeLabel(heldOffice.label)}{tenureLabel(heldOffice.start, heldOffice.end, formatYear) ? `, ${tenureLabel(heldOffice.start, heldOffice.end, formatYear)}` : ''}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-2 border-t panel-divider pt-3">
        {reignRoute && mapYear !== null ? (
          <Button tone="primary" size="compact" onClick={() => shell.openRoute(reignRoute)}>
            <GlobeAltIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            Explore reign on map ({reignSpan ?? formatYear(mapYear)})
          </Button>
        ) : null}
        {unmappedRealmNote ? (
          <p className="text-style-meta text-pretty text-study-muted">{unmappedRealmNote}</p>
        ) : null}
        {isEarth && onMap.status === 'ready' && !onMap.data.mapReady ? (
          <Button tone="secondary" size="compact" onClick={() => shell.openRoute({ view: 'library', libraryItem: 'world-history-atlas' })}>Download World history map</Button>
        ) : null}
        {line ? (
          <Button
            tone="secondary"
            size="compact"
            onClick={() => {
              if (onOpenDescent) onOpenDescent(personId)
              else shell.openRoute({ view: 'lineage', lineageOffice: line.id, lineageView: 'descent', lineagePerson: personId })
            }}
          >
            Open in Descent
          </Button>
        ) : null}
        {focused ? null : (
          <Button
            tone="secondary"
            size="compact"
            onClick={() => {
              if (line && onOpenFamily) onOpenFamily(personId)
              else if (line) shell.openRoute({ view: 'lineage', lineageOffice: line.id, lineageView: 'family', lineagePerson: personId })
              else shell.openRoute({ view: 'lineage', lineagePerson: personId })
            }}
          >
            See the family tree
          </Button>
        )}
      </div>
      {books.length > 0 ? (
        <div className="grid gap-2 border-t panel-divider pt-3">
          <h3 className="text-style-label">In your books</h3>
          <ul role="list" className="grid gap-2">
            {books.map((book) => {
              const workTitle = workTitles.get(book.workId) ?? book.workId
              const passages = typeof book.passages === 'number' && book.passages > 0
                ? `${book.passages.toLocaleString('en-US')} ${book.passages === 1 ? 'passage' : 'passages'}`
                : null
              const showAs = book.label.trim().toLocaleLowerCase('en-US') !== data.label.trim().toLocaleLowerCase('en-US')
              return (
                <li key={book.id} className="grid gap-1.5 rounded-lg bg-study-surface/70 p-2.5 inset-ring inset-ring-study-ink/8">
                  <div className="min-w-0">
                    <p className="truncate text-style-body font-medium text-study-ink">{workTitle}</p>
                    <p className="text-style-meta text-study-muted">
                      {[showAs ? `as ${book.label}` : null, book.role ?? null, passages].filter(Boolean).join(' · ') || book.label}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button tone={mapTarget ? 'secondary' : 'primary'} size="compact" onClick={() => shell.readSource({ kind: 'entity', entityId: book.id })}>
                      <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                      Read passages
                    </Button>
                    <Button tone="ghost" size="compact" onClick={() => shell.showOnMap({ kind: 'entity', entityId: book.id })}>
                      <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                      Show book mentions on map
                    </Button>
                    <Button tone="ghost" size="compact" onClick={() => shell.openObject({ kind: 'entity', entityId: book.id })}>
                      Open page
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
      {before || after ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t panel-divider pt-3 text-style-body">
          {before ? <><dt className="text-study-muted">Before</dt><dd><PersonLink person={before} onSelect={onSelect} /></dd></> : null}
          {after ? <><dt className="text-study-muted">After</dt><dd><PersonLink person={after} onSelect={onSelect} /></dd></> : null}
        </dl>
      ) : null}
      {relatives.filter(([, people]) => people.length > 0).map(([sectionHeading, people]) => (
        <div key={sectionHeading} className="grid gap-1 border-t panel-divider pt-3">
          <h3 className="text-style-label">{sectionHeading}</h3>
          <ul role="list" className="grid gap-0.5">
            {people.map((relative) => <li key={relative.id}><PersonLink person={relative} onSelect={onSelect} /></li>)}
          </ul>
        </div>
      ))}
      {data.referenceUrl ? (
        <div className="border-t panel-divider pt-3">
          <SourcePreviewLink
            href={data.referenceUrl}
            title={data.label}
            description={data.summary}
            className="inline-flex items-center gap-1.5 rounded-sm text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            {formatSiteLabel(data.referenceUrl)}
            <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3.5 fill-current" />
          </SourcePreviewLink>
        </div>
      ) : data.enwiki ? (
        <div className="border-t panel-divider pt-3">
          <SourcePreviewLink
            href={`https://en.wikipedia.org/wiki/${encodeURIComponent(data.enwiki.replaceAll(' ', '_'))}`}
            title={data.label}
            className="inline-flex items-center gap-1.5 rounded-sm text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            Wikipedia
            <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3.5 fill-current" />
          </SourcePreviewLink>
        </div>
      ) : null}
    </div>
  )
}

function PersonLink({ person, onSelect }: { person: { id: string; label: string; adopted?: boolean; disputed?: boolean }; onSelect: (id: string) => void }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-1.5">
      <button type="button" onClick={() => onSelect(person.id)} className="rounded-sm text-left text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent">
        {person.label}
      </button>
      {person.adopted ? (
        <span className="inline-flex items-center rounded-full border border-study-ink/14 bg-study-surface/80 px-1.5 py-0 text-[10px] font-medium leading-4 text-study-muted">
          adopted
        </span>
      ) : null}
      {person.disputed ? <span className="text-style-meta text-study-muted">(debated)</span> : null}
    </span>
  )
}
