import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { formatHistoricalYear } from './components/atlas/world/year-format'
import { dockedNoteSlot } from './components/layout/docked-note-slot'
import { clearRailActivity, setRailActivity } from './components/layout/rail-activity'
import { openGlobalSearch } from './components/layout/search-opener'
import { ShellContext, type OpenOptions, type ShellContextValue, type ShellOrigin, type ShellPlace } from './components/layout/shell-context'
import { ShellToasts } from './components/layout/ShellToasts'
import { AppUpdateBanner } from './components/layout/AppUpdateBanner'
import { showToast } from './components/layout/toast-channel'
import { NotePane, type NotePaneHandle } from './components/notes/NotePane'
import { formatOriginLabel, friendlyReferenceLabel } from './components/study/address-display'
import { featureSelection, objectRefFromNoteTarget, type ObjectRef } from './domain/object-ref'
import { fetchGraphNode } from './resources/graph-api'
import { listCorpora } from './resources/corpus-api'
import { fetchInstalledWorlds, getActiveWorldContext, setActiveWorldContext } from './resources/worlds-api'
import { fetchHouse, fetchSuccession, fetchTreePeople } from './resources/lineage-api'
import { fetchHighlight, fetchNote, onNotebookChange } from './resources/notebook-api'
import { useResourceLibrary } from './resources/resource-api'
import {
  countOfflineResources,
  deriveRailActivity,
  fetchPreferences,
  readSetupCompletedFastPath,
  shouldAutoOpenSetup,
  writeSetupCompletedFastPath,
} from './resources/settings-api'
import { loadSourceList, readableItems, type SourceList } from './resources/source-references'
import { addressDisplayLabel, originOf, parseAppRoute, routesEqual, serializeAppRoute, serializeSource, withOrigin, withoutOrigin, type AppRoute, type SourceRef } from './screens/app-routes'
import { FirstRunSetupWorkspace } from './screens/FirstRunSetupWorkspace'
import { SettingsWorkspace } from './screens/SettingsWorkspace'
import { AtlasPlace } from './screens/places/AtlasPlace'
import { LibraryPlace } from './screens/places/LibraryPlace'
import { NotesPlace } from './screens/places/NotesPlace'
import { LineagePlace } from './screens/places/LineagePlace'
import { PeoplePlace } from './screens/places/PeoplePlace'
import { ReadingPlace } from './screens/places/ReadingPlace'
import { SearchPlace } from './screens/places/SearchPlace'
import { fetchLegacyListNote, fetchNotesMigration, migrationNoticeShown, rememberMigrationNotice } from './screens/notes-migration'
import {
  LAST_ROUTES_STORAGE_KEY,
  PLACE_TITLES,
  backAction,
  fallbackRouteTitle,
  parseRememberedRoutes,
  railRoute,
  rememberRoute,
  resolveItemIndex,
  serializeRememberedRoutes,
  stepTarget,
  withoutContext,
  type RememberedRoutes,
} from './screens/shell-routing'
import { pushedEntryState, readEntryMeta, mergedEntryState, writeEntryMeta } from './screens/view-state'
import type { WorkspaceProperties } from './screens/workspace-contract'
import { preferences } from './preferences.ts'

// The router. The URL is the durable record of where the reader is: every place's state
// serializes into the hash (src/screens/app-routes.ts), discrete changes push a history entry,
// settles and scrubs replace the current one, and Back/Forward deliver a route that the place
// applies in place. Each entry also carries its human title and the entry it was opened from
// (history.state, src/screens/view-state.ts), so the back chip and browser Back agree.
//
// Places receive `route` and report through `onNavigate` (src/screens/workspace-contract.ts).
// Opening something in another place goes through the frame (ShellContext): openObject,
// showOnMap, readSource, search, navigate, openRoute. Each of those records the origin.

interface NoteMode {
  open: boolean
  noteId: string | null
}

const NOTE_MODE_KEY = 'memex-study-note-mode'
// The exact Highlight a reading visit should reveal, handed across the view switch.
const HIGHLIGHT_FOCUS_KEY = 'memex-study-focus-highlight'
// Rapid scrubbing must not trip the browsers' rate limits on history writes.
const REPLACE_DELAY_MS = 250
const REMEMBER_DELAY_MS = 400
const SOURCE_CACHE_SIZE = 12

function canonicalRoute(route: AppRoute): AppRoute {
  return parseAppRoute(serializeAppRoute(route)) ?? route
}

function routeTitle(route: AppRoute): string {
  return fallbackRouteTitle(route, {
    passage: (address) => friendlyReferenceLabel(address, addressDisplayLabel(address)),
    year: formatHistoricalYear,
  })
}

function readRemembered(): RememberedRoutes {
  try {
    return parseRememberedRoutes(preferences.getItem(LAST_ROUTES_STORAGE_KEY))
  } catch {
    return parseRememberedRoutes(null)
  }
}

function writeRemembered(store: RememberedRoutes) {
  try {
    preferences.setItem(LAST_ROUTES_STORAGE_KEY, serializeRememberedRoutes(store))
  } catch {
    // Without storage the next launch opens the Atlas; everything else works.
  }
}

// A launch without a link reopens where the reader last was, without the context it was
// opened with. The very first launch opens the world.
function launchRoute(store: RememberedRoutes): AppRoute {
  const hash = store.place ? store.routes[store.place] : undefined
  const remembered = hash ? parseAppRoute(hash) : null
  return remembered && !remembered.legacyListId && remembered.view !== 'setup' ? withoutContext(remembered) : { view: 'atlas' }
}

function readNoteMode(): NoteMode {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(NOTE_MODE_KEY) ?? 'null')
    if (value && typeof value === 'object') {
      const record = value as { open?: unknown; noteId?: unknown }
      return { open: record.open === true, noteId: typeof record.noteId === 'string' ? record.noteId : null }
    }
  } catch {
    // A fresh session starts with the Note closed.
  }
  return { open: false, noteId: null }
}

function writeNoteMode(mode: NoteMode) {
  try {
    window.sessionStorage.setItem(NOTE_MODE_KEY, JSON.stringify(mode))
  } catch {
    // The docked Note still works for this page; it just will not reopen after a reload.
  }
}

function rememberHighlightFocus(highlightId: string) {
  try {
    window.sessionStorage.setItem(HIGHLIGHT_FOCUS_KEY, highlightId)
  } catch {
    // Reading still opens at the right passage without the reveal.
  }
}

// People's names for back chips, looked up once per person.
const entityTitles = new Map<string, Promise<string | null>>()

function entityTitle(entityId: string): Promise<string | null> {
  let lookup = entityTitles.get(entityId)
  if (!lookup) {
    lookup = fetchGraphNode(entityId, 1).then((scope) => scope.nodes.find((node) => node.id === entityId)?.label ?? null)
    entityTitles.set(entityId, lookup)
    lookup.catch(() => entityTitles.delete(entityId))
  }
  return lookup
}

// Human-readable Lineage route titles ("Louis XIII · Monarchs of France", "Monarchs of Norway",
// "House of Bourbon") so browser history and Atlas's BackChip never show generic "Lineage".
export function formatLineageRouteTitle(parts: {
  personLabel?: string | null
  officeLabel?: string | null
  houseLabel?: string | null
}): string | null {
  const person = parts.personLabel?.trim() || null
  const office = parts.officeLabel?.trim() || null
  const house = parts.houseLabel?.trim() || null
  if (person && office) return `${person} · ${office}`
  if (office) return office
  if (person) return person
  if (house) return house
  return null
}

const lineageOfficeTitles = new Map<string, Promise<{ label: string; holders: ReadonlyMap<string, string> } | null>>()
const lineagePersonTitles = new Map<string, Promise<string | null>>()
const lineageHouseTitles = new Map<string, Promise<string | null>>()

function lineageOfficeInfo(officeId: string): Promise<{ label: string; holders: ReadonlyMap<string, string> } | null> {
  let lookup = lineageOfficeTitles.get(officeId)
  if (!lookup) {
    lookup = fetchSuccession(officeId, {}).then((line) => {
      const holders = new Map<string, string>()
      for (const holder of line.holders) holders.set(holder.id, holder.label)
      for (const holder of line.undatedHolders ?? []) holders.set(holder.id, holder.label)
      return { label: line.label, holders }
    })
    lineageOfficeTitles.set(officeId, lookup)
    lookup.catch(() => lineageOfficeTitles.delete(officeId))
  }
  return lookup
}

function lineagePersonTitle(personId: string): Promise<string | null> {
  let lookup = lineagePersonTitles.get(personId)
  if (!lookup) {
    lookup = fetchTreePeople([personId]).then((people) => people[0]?.label ?? null)
    lineagePersonTitles.set(personId, lookup)
    lookup.catch(() => lineagePersonTitles.delete(personId))
  }
  return lookup
}

function lineageHouseTitle(houseId: string): Promise<string | null> {
  let lookup = lineageHouseTitles.get(houseId)
  if (!lookup) {
    lookup = fetchHouse(houseId).then((house) => house.label || null)
    lineageHouseTitles.set(houseId, lookup)
    lookup.catch(() => lineageHouseTitles.delete(houseId))
  }
  return lookup
}

async function lineageRouteTitle(target: AppRoute): Promise<string | null> {
  if (target.lineageOffice) {
    const info = await lineageOfficeInfo(target.lineageOffice).catch(() => null)
    let personLabel: string | null = null
    if (target.lineagePerson) {
      personLabel = info?.holders.get(target.lineagePerson) ?? await lineagePersonTitle(target.lineagePerson).catch(() => null)
    }
    return formatLineageRouteTitle({ personLabel, officeLabel: info?.label })
  }
  if (target.lineagePerson) {
    const personLabel = await lineagePersonTitle(target.lineagePerson).catch(() => null)
    return formatLineageRouteTitle({ personLabel })
  }
  if (target.lineageHouse) {
    const houseLabel = await lineageHouseTitle(target.lineageHouse).catch(() => null)
    return formatLineageRouteTitle({ houseLabel })
  }
  return null
}

// Sources whose own content carries a historical era (an entity's lifetime/setting, a passage's
// book setting, or a note's dated links) must not inherit whatever stale atlas year the reader
// last visited; leaving `year` unset lets AtlasWorkspace resolve the source's target era first.
export function resolveShowOnMapRoute(
  source: SourceRef,
  currentAtlasYear: number | undefined,
  options?: { stop?: number; year?: number },
): AppRoute {
  const carriesOwnEra = source.kind === 'entity' || source.kind === 'passage' || source.kind === 'note'
  const year = typeof options?.year === 'number'
    ? options.year
    : carriesOwnEra
      ? undefined
      : currentAtlasYear
  return { view: 'atlas', source, stop: options?.stop, year }
}

function readingRoute(corpusId: string, start: string, end: string | undefined, options?: OpenOptions): AppRoute {
  const route: AppRoute = { view: 'reading', corpusId, address: start }
  if (end && end !== start) route.endAddress = end
  if (options?.source) {
    route.source = options.source
    if (options.item) route.item = options.item
  }
  return route
}

// Where the way back leads when a reading route names its source but not its origin (a
// copied link): the source's own home.
function sourceHome(source: SourceRef): AppRoute | null {
  switch (source.kind) {
    case 'note':
      return { view: 'notes', noteId: source.noteId }
    case 'folder':
      return { view: 'notes', folderId: source.folderId }
    case 'search':
      return { view: 'search', query: source.query }
    case 'entity':
      return { view: 'people', entityId: source.entityId }
    case 'passage':
      return null
  }
}

interface StartState {
  route: AppRoute
  title: string
  titleIsFallback: boolean
  remembered: RememberedRoutes
  hadExplicitHash: boolean
}

function computeStart(): StartState {
  const remembered = readRemembered()
  const parsed = parseAppRoute(window.location.hash)
  if (parsed) {
    const meta = readEntryMeta()
    return { route: parsed, title: meta.title ?? routeTitle(parsed), titleIsFallback: !meta.title, remembered, hadExplicitHash: true }
  }
  const route = launchRoute(remembered)
  return { route, title: routeTitle(route), titleIsFallback: true, remembered, hadExplicitHash: false }
}

export function StudyApplication() {
  const start = useRef<StartState | null>(null)
  if (start.current === null) start.current = computeStart()

  const [route, setRoute] = useState<AppRoute>(start.current.route)
  const routeReference = useRef<AppRoute>(start.current.route)
  // The current entry's human title, and whether it is still a stand-in awaiting a lookup.
  const titleReference = useRef(start.current.title)
  const titleIsFallback = useRef(start.current.titleIsFallback)
  const remembered = useRef<RememberedRoutes>(start.current.remembered)
  // Counts real moves (pushes and Back/Forward), so a slow open can tell the reader moved on.
  const navigationCount = useRef(0)
  const scheduledReplace = useRef<AppRoute | null>(null)
  const replaceTimer = useRef<number | null>(null)
  const rememberTimer = useRef<number | null>(null)

  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  const resourceLibrary = useResourceLibrary()
  const trackedDownloadIds = useRef(new Set<string>())
  const setupGateChecked = useRef(false)
  const [serverSetupCompleted, setServerSetupCompleted] = useState<boolean | null>(() =>
    readSetupCompletedFastPath(preferences.getItem('setupCompleted')) ? true : null,
  )
  const [noteMode, setNoteMode] = useState<NoteMode>(readNoteMode)
  const noteModeReference = useRef(noteMode)
  noteModeReference.current = noteMode
  // Set when the reader opens Note mode or chooses a Note, until the panel has taken focus.
  const [noteFocusRequested, setNoteFocusRequested] = useState(false)
  const notePane = useRef<NotePaneHandle>(null)
  const noteTrigger = useRef<HTMLElement | null>(null)

  // Ordered sources loaded for stepping, shared by every open and reloaded when the notebook
  // changes (a Note's links are its order).
  const sourceCache = useRef(new Map<string, Promise<SourceList>>())
  const [sourceVersion, setSourceVersion] = useState(0)
  const [stepList, setStepList] = useState<{ key: string; list: SourceList } | null>(null)
  const stepListReference = useRef(stepList)
  stepListReference.current = stepList

  // --- history ---------------------------------------------------------------------------

  const writeScheduledReplace = () => {
    if (replaceTimer.current !== null) {
      window.clearTimeout(replaceTimer.current)
      replaceTimer.current = null
    }
    const pending = scheduledReplace.current
    scheduledReplace.current = null
    if (!pending) return
    try {
      window.history.replaceState(mergedEntryState({ title: titleReference.current }), '', serializeAppRoute(pending))
    } catch {
      // Rate-limited: the next write carries the latest route.
    }
  }

  const scheduleReplace = (target: AppRoute) => {
    scheduledReplace.current = target
    if (replaceTimer.current === null) replaceTimer.current = window.setTimeout(writeScheduledReplace, REPLACE_DELAY_MS)
  }

  // A pending replace belongs to the entry the browser just left; writing it now would
  // overwrite the entry it moved to.
  const cancelScheduledReplace = () => {
    if (replaceTimer.current !== null) window.clearTimeout(replaceTimer.current)
    replaceTimer.current = null
    scheduledReplace.current = null
  }

  const rememberPlace = (target: AppRoute) => {
    if (target.legacyListId || target.view === 'setup') return
    remembered.current = rememberRoute(remembered.current, target.view, serializeAppRoute(target))
    if (rememberTimer.current !== null) return
    rememberTimer.current = window.setTimeout(() => {
      rememberTimer.current = null
      writeRemembered(remembered.current)
    }, REMEMBER_DELAY_MS)
  }

  // A note's title, a person's name, or a Lineage office/person replaces the stand-in title once
  // it is known, as long as the reader is still on that entry and no place has named it meanwhile.
  const resolveTitle = (target: AppRoute) => {
    let lookup: Promise<string | null> | null = null
    if (target.view === 'notes' && target.noteId) lookup = fetchNote(target.noteId).then((note) => note.title || 'Untitled note')
    else if (target.view === 'people' && target.entityId) lookup = entityTitle(target.entityId)
    else if (target.view === 'lineage' && (target.lineageOffice || target.lineagePerson || target.lineageHouse)) lookup = lineageRouteTitle(target)
    if (!lookup) return
    const key = serializeAppRoute(target)
    lookup
      .then((title) => {
        if (!title || !titleIsFallback.current || serializeAppRoute(routeReference.current) !== key) return
        titleReference.current = title
        titleIsFallback.current = false
        // A pending replace writes the title with it; otherwise the entry is updated now.
        if (!scheduledReplace.current) writeEntryMeta({ title })
      })
      .catch(() => undefined)
  }

  // Every change of route goes through here. A push creates a new entry that remembers the
  // entry it came from; a replace refines the current one in place.
  const commitRoute = (next: AppRoute, mode: 'push' | 'replace', title?: string) => {
    const target = canonicalRoute(next)
    const current = routeReference.current
    const same = routesEqual(target, current)
    const nextTitle = title ?? (same ? titleReference.current : routeTitle(target))
    const stillFallback = title === undefined && (!same || titleIsFallback.current)
    if (mode === 'push' && !same) {
      writeScheduledReplace()
      navigationCount.current += 1
      try {
        window.history.pushState(pushedEntryState({ title: nextTitle, previous: serializeAppRoute(withoutOrigin(current)) }), '', serializeAppRoute(target))
      } catch {
        // Rate-limited: the place still changes; only this history entry is lost.
      }
    } else if (!same || title !== undefined) {
      scheduleReplace(target)
    }
    routeReference.current = target
    titleReference.current = nextTitle
    titleIsFallback.current = stillFallback
    if (!same) {
      setRoute(target)
      rememberPlace(target)
      if (stillFallback) resolveTitle(target)
    }
  }

  // Opens a route and records the current entry as its origin.
  const openWithOrigin = (target: AppRoute, title?: string) => {
    const current = routeReference.current
    if (routesEqual(withoutOrigin(canonicalRoute(target)), withoutOrigin(current))) return
    commitRoute(withOrigin(target, current, formatOriginLabel(titleReference.current)), 'push', title)
  }

  const atlasYear = (): number | undefined => {
    const current = routeReference.current
    if (current.view === 'atlas') return current.year
    const hash = remembered.current.routes.atlas
    return hash ? parseAppRoute(hash)?.year : undefined
  }

  const loadSource = (source: SourceRef): Promise<SourceList> => {
    const key = serializeSource(source)
    const cache = sourceCache.current
    let pending = cache.get(key)
    if (!pending) {
      const loading = loadSourceList(source)
      pending = loading
      cache.set(key, loading)
      loading.catch(() => {
        if (cache.get(key) === loading) cache.delete(key)
      })
      while (cache.size > SOURCE_CACHE_SIZE) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
    }
    return pending
  }

  // --- the frame's actions -----------------------------------------------------------------

  const navigate = (place: ShellPlace) => {
    const hash = remembered.current.routes[place]
    commitRoute(railRoute(place, routeReference.current, hash ? parseAppRoute(hash) : null), 'push')
  }

  const openObject = (ref: ObjectRef, options?: OpenOptions) => {
    switch (ref.kind) {
      case 'entity':
        openWithOrigin({ view: 'people', entityId: ref.entityId })
        return
      case 'feature':
        // The name it was found or saved under rides along, so the map names it the same way.
        openWithOrigin({ view: 'atlas', selection: featureSelection(ref.featureKind, ref.featureId), selectionName: ref.label?.trim() || undefined, year: ref.year ?? atlasYear() })
        return
      case 'passage':
        openWithOrigin(readingRoute(ref.corpusId, ref.start, ref.end, options))
        return
      case 'note':
        openWithOrigin({ view: 'notes', noteId: ref.noteId })
        return
      case 'highlight':
        fetchHighlight(ref.highlightId)
          .then((highlight) => {
            rememberHighlightFocus(highlight.id)
            openWithOrigin(readingRoute(highlight.corpusId, highlight.canonicalStart, highlight.canonicalEnd, options))
          })
          .catch(() => showToast({ message: 'That highlight could not be opened. It may have been removed.', tone: 'warning' }))
    }
  }

  const syncWorldContextForCorpus = (corpusId: string) => {
    void Promise.all([listCorpora(), fetchInstalledWorlds()])
      .then(([{ corpora }, worlds]) => {
        const entry = corpora.find((candidate) => candidate.id === corpusId) as ({ id: string; worldId?: string } | undefined)
        const targetWorldId = entry?.worldId?.trim() || 'earth'
        if (targetWorldId === getActiveWorldContext().worldId) return
        const matched = worlds.find((world) => world.worldId === targetWorldId)
        if (matched) {
          setActiveWorldContext({ worldId: matched.worldId, surfaceId: matched.defaultSurfaceId, levelId: null })
        } else if (targetWorldId === 'earth') {
          setActiveWorldContext({ worldId: 'earth', surfaceId: 'earth-globe', levelId: null })
        }
      })
      .catch(() => undefined)
  }

  const showOnMap = (source: SourceRef, options?: { stop?: number; year?: number }) => {
    if (source.kind === 'passage') {
      syncWorldContextForCorpus(source.corpusId)
    }
    openWithOrigin(resolveShowOnMapRoute(source, atlasYear(), options))
  }

  const readSource = (source: SourceRef, item = 1) => {
    const count = navigationCount.current
    loadSource(source)
      .then((list) => {
        const readable = readableItems(list)
        if (readable.length === 0) {
          showToast({ message: `Nothing in ${list.title} opens in Reading yet` })
          return
        }
        // The reader moved on while the list loaded: opening it now would surprise them.
        if (navigationCount.current !== count) return
        const index = Math.min(Math.max(1, Math.trunc(item)), readable.length)
        const entry = readable[index - 1]
        openWithOrigin(readingRoute(entry.reference.corpusId, entry.reference.start, entry.reference.end, { source, item: index }), entry.label)
      })
      .catch(() => showToast({ message: 'That could not be opened in Reading. Try again.', tone: 'warning' }))
  }

  const search = (query: string) => {
    const text = query.trim()
    if (text.length > 0) openWithOrigin({ view: 'search', query: text }, `Search: ${text}`)
  }

  const goBack = () => {
    const current = routeReference.current
    const action = backAction(current.from, readEntryMeta().previous)
    if (action === 'history-back') {
      writeScheduledReplace()
      window.history.back()
      return
    }
    const target = action === 'open-origin' ? originOf(current) : null
    if (target) commitRoute(target, 'push', current.fromLabel)
  }

  // ✕ on the back chip: the view stays, the way back (and in Reading the stepping) goes.
  const dismissOrigin = () => {
    const current = withoutOrigin(routeReference.current)
    commitRoute(current.view === 'reading' ? { ...current, source: undefined, item: undefined } : current, 'replace', titleReference.current)
  }

  const stepTo = (index: number) => {
    const current = routeReference.current
    const loaded = stepListReference.current
    if (current.view !== 'reading' || !current.source || !loaded || loaded.key !== serializeSource(current.source)) return
    const entry = readableItems(loaded.list)[index - 1]
    if (!entry) return
    const reference = entry.reference
    commitRoute({
      ...current,
      corpusId: reference.corpusId,
      address: reference.start,
      endAddress: reference.end !== reference.start ? reference.end : undefined,
      item: index,
    }, 'replace', entry.label)
  }

  const openNoteMode = (noteId?: string | null) => {
    // On Notes the screen itself is the editor: the Note opens there.
    if (routeReference.current.view === 'notes' && noteId) {
      commitRoute({ view: 'notes', noteId }, 'push')
      return
    }
    if (!noteModeReference.current.open) noteTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const next: NoteMode = { open: true, noteId: noteId === undefined ? noteModeReference.current.noteId : noteId }
    noteModeReference.current = next
    setNoteMode(next)
    writeNoteMode(next)
    setNoteFocusRequested(true)
  }

  const closeNoteMode = () => {
    if (!noteModeReference.current.open) return
    const next: NoteMode = { open: false, noteId: noteModeReference.current.noteId }
    noteModeReference.current = next
    setNoteMode(next)
    writeNoteMode(next)
    const trigger = noteTrigger.current
    noteTrigger.current = null
    window.requestAnimationFrame(() => {
      if (trigger && document.contains(trigger) && !trigger.closest('[inert]')) trigger.focus()
    })
  }

  // The frame's actions keep one identity for the whole session, so places can depend on
  // them in effects; each call runs the latest version.
  const actions = {
    navigate, openObject, showOnMap, readSource, search, openNoteMode, closeNoteMode,
    openRoute: (target: AppRoute) => openWithOrigin(target),
    onNavigate: (target: AppRoute, options: { mode: 'push' | 'replace'; title?: string }) => commitRoute(target, options.mode, options.title),
    goBack, dismissOrigin, stepTo,
  }
  const latestActions = useRef(actions)
  latestActions.current = actions
  const stable = useMemo(() => ({
    navigate: (place: ShellPlace) => latestActions.current.navigate(place),
    openObject: (ref: ObjectRef, options?: OpenOptions) => latestActions.current.openObject(ref, options),
    showOnMap: (source: SourceRef, options?: { stop?: number }) => latestActions.current.showOnMap(source, options),
    readSource: (source: SourceRef, item?: number) => latestActions.current.readSource(source, item),
    search: (query: string) => latestActions.current.search(query),
    openNoteMode: (noteId?: string | null) => latestActions.current.openNoteMode(noteId),
    closeNoteMode: () => latestActions.current.closeNoteMode(),
    openRoute: (target: AppRoute) => latestActions.current.openRoute(target),
    onNavigate: (target: AppRoute, options: { mode: 'push' | 'replace'; title?: string }) => latestActions.current.onNavigate(target, options),
    goBack: () => latestActions.current.goBack(),
    dismissOrigin: () => latestActions.current.dismissOrigin(),
    stepTo: (index: number) => latestActions.current.stepTo(index),
    focusSearch: openGlobalSearch,
    flushDockedNote: () => notePane.current?.flush() ?? Promise.resolve(),
  }), [])

  // --- startup, Back/Forward, and leaving ------------------------------------------------------

  useEffect(() => {
    // The first entry always names a real route, written in its current form (older link
    // forms are rewritten), and carries its title.
    const initial = routeReference.current
    const hash = serializeAppRoute(initial)
    if (window.location.hash !== hash || readEntryMeta().title !== titleReference.current) writeEntryMeta({ title: titleReference.current }, hash)
    rememberPlace(initial)
    if (titleIsFallback.current) resolveTitle(initial)

    const handlePopState = () => {
      cancelScheduledReplace()
      navigationCount.current += 1
      const parsed = parseAppRoute(window.location.hash)
      const next = parsed ?? launchRoute(remembered.current)
      const meta = readEntryMeta()
      routeReference.current = next
      titleReference.current = meta.title ?? routeTitle(next)
      titleIsFallback.current = !meta.title
      setRoute(next)
      rememberPlace(next)
      const nextHash = serializeAppRoute(next)
      if (window.location.hash !== nextHash || !meta.title) writeEntryMeta({ title: titleReference.current }, nextHash)
      if (titleIsFallback.current) resolveTitle(next)
    }
    const handlePageHide = () => {
      writeScheduledReplace()
      writeRemembered(remembered.current)
    }
    window.addEventListener('popstate', handlePopState)
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.removeEventListener('popstate', handlePopState)
      window.removeEventListener('pagehide', handlePageHide)
    }
    // Mount-only: the handlers read everything they need through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  useEffect(() => onNotebookChange(() => {
    sourceCache.current.clear()
    setSourceVersion((value) => value + 1)
  }), [])

  // Confirm first-run setup preference from /api/preferences only on a bare launch where the
  // local fast-path hasn't already marked setup completed.
  useEffect(() => {
    if (start.current?.hadExplicitHash || serverSetupCompleted !== null) return
    const controller = new AbortController()
    fetchPreferences({ signal: controller.signal })
      .then(({ preferences: loaded }) => setServerSetupCompleted(loaded.setupCompleted))
      .catch(() => {
        if (!controller.signal.aborted) setServerSetupCompleted(false)
      })
    return () => controller.abort()
  }, [serverSetupCompleted])

  // Auto-open First-Run Setup once on initial boot when 0 offline resources are downloaded
  // and setupCompleted is not true; never blocks direct deep links.
  useEffect(() => {
    if (setupGateChecked.current) return
    if (start.current?.hadExplicitHash) {
      setupGateChecked.current = true
      return
    }
    if (readSetupCompletedFastPath(preferences.getItem('setupCompleted'))) {
      setupGateChecked.current = true
      return
    }
    if (resourceLibrary.loading || serverSetupCompleted === null) return
    setupGateChecked.current = true
    if (navigationCount.current > 0) return

    if (countOfflineResources(resourceLibrary.entries) > 0) {
      writeSetupCompletedFastPath(true)
      return
    }

    if (
      shouldAutoOpenSetup({
        hadExplicitHash: false,
        fastPathCompleted: readSetupCompletedFastPath(preferences.getItem('setupCompleted')),
        serverSetupCompleted,
        entries: resourceLibrary.entries,
        libraryProblem: resourceLibrary.problem,
      })
    ) {
      commitRoute({ view: 'setup' }, 'replace')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceLibrary.entries, resourceLibrary.loading, resourceLibrary.problem, serverSetupCompleted])

  // Mirror active resource downloads and offline index builds into the navigation rail slot
  // across every workspace.
  useEffect(() => {
    for (const entry of resourceLibrary.entries) {
      if (
        entry.resource.delivery === 'download' &&
        (entry.state.status === 'queued' ||
          entry.state.status === 'downloading' ||
          entry.state.status === 'verifying' ||
          entry.state.status === 'activating' ||
          entry.state.status === 'indexing' ||
          entry.state.updateComparison?.staging === true)
      ) {
        trackedDownloadIds.current.add(entry.resource.id)
      }
    }

    const activity = deriveRailActivity(resourceLibrary.entries, {
      trackedIds: trackedDownloadIds.current,
      onOpenLibrary: (resourceId) => {
        if (resourceId) stable.openRoute({ view: 'library', libraryItem: resourceId })
        else stable.navigate('library')
      },
      onRetryFailed: (resourceIds) => {
        for (const id of resourceIds) void resourceLibrary.runAction(id, 'retry').catch(() => undefined)
      },
    })

    if (activity) {
      setRailActivity(activity)
    } else {
      trackedDownloadIds.current.clear()
      clearRailActivity()
    }
  }, [resourceLibrary.entries, resourceLibrary.runAction, stable])

  useEffect(() => () => clearRailActivity(), [])

  // The move into Notes is announced once, with the way to its summary.
  useEffect(() => {
    const controller = new AbortController()
    fetchNotesMigration(controller.signal)
      .then((outcome) => {
        const summaryNoteId = outcome.summaryNoteId
        if (outcome.status !== 'migrated' || !summaryNoteId || migrationNoticeShown(summaryNoteId)) return
        rememberMigrationNotice(summaryNoteId)
        showToast({
          message: 'Your study lists and reading notes are now notes',
          action: { label: 'Open summary', onAct: () => latestActions.current.openObject({ kind: 'note', noteId: summaryNoteId }) },
        })
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  // A link to a retired study list opens the Note it became, in place of the old link.
  const legacyListId = route.legacyListId
  useEffect(() => {
    if (!legacyListId) return
    const controller = new AbortController()
    const stillAsked = () => routeReference.current.legacyListId === legacyListId
    fetchLegacyListNote(legacyListId, controller.signal)
      .then((noteId) => {
        if (!stillAsked()) return
        if (noteId) {
          commitRoute({ view: 'notes', noteId }, 'replace')
          return
        }
        commitRoute({ view: 'notes' }, 'replace')
        showToast({ message: 'That saved list has moved into Notes' })
      })
      .catch(() => {
        if (controller.signal.aborted || !stillAsked()) return
        commitRoute({ view: 'notes' }, 'replace')
        showToast({ message: 'That saved list has moved into Notes' })
      })
    return () => controller.abort()
    // commitRoute reads refs only; the list id is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legacyListId])

  // The ordered source Reading steps through, loaded for the back chip's "n of m ‹ ›".
  const stepSource = route.view === 'reading' ? route.source : undefined
  const stepSourceKey = stepSource ? serializeSource(stepSource) : null
  useEffect(() => {
    if (!stepSource || !stepSourceKey) return
    let cancelled = false
    loadSource(stepSource)
      .then((list) => { if (!cancelled) setStepList({ key: stepSourceKey, list }) })
      .catch(() => { if (!cancelled) setStepList(null) })
    return () => { cancelled = true }
    // Keyed on the source itself (its object identity changes with every route).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepSourceKey, sourceVersion])

  const readable = useMemo(() => (stepList ? readableItems(stepList.list) : []), [stepList])

  const origin = useMemo((): ShellOrigin | null => {
    let step: ShellOrigin['step']
    if (route.view === 'reading' && route.source && stepList && stepList.key === serializeSource(route.source)) {
      const index = resolveItemIndex(
        route.item,
        readable.map((entry) => ({ corpusId: entry.reference.corpusId, start: entry.reference.start })),
        route.corpusId && route.address ? { corpusId: route.corpusId, address: route.address } : undefined,
      )
      if (index !== null) {
        const previous = stepTarget(index, readable.length, -1)
        const next = stepTarget(index, readable.length, 1)
        step = {
          index,
          total: readable.length,
          onPrevious: previous === null ? undefined : () => stable.stepTo(previous),
          onNext: next === null ? undefined : () => stable.stepTo(next),
        }
      }
    }
    if (route.from) {
      const originRoute = originOf(route)
      return {
        label: route.fromLabel
          ? formatOriginLabel(route.fromLabel)
          : (originRoute ? routeTitle(originRoute) : PLACE_TITLES[route.view]),
        onBack: stable.goBack,
        onDismiss: stable.dismissOrigin,
        step,
      }
    }
    // A reading route that names its source but not where it was opened from (a copied
    // link): the way back is the source itself.
    if (step && route.source && stepList) {
      const home = sourceHome(route.source)
      if (home) return { label: stepList.list.title, onBack: () => stable.openRoute(home), onDismiss: stable.dismissOrigin, step }
    }
    return null
  }, [readable, route, stable, stepList])

  const shellValue = useMemo((): ShellContextValue => ({
    activePlace: route.view,
    navigate: stable.navigate,
    origin,
    openObject: stable.openObject,
    showOnMap: stable.showOnMap,
    readSource: stable.readSource,
    search: stable.search,
    noteMode,
    openNoteMode: stable.openNoteMode,
    closeNoteMode: stable.closeNoteMode,
    online,
    openRoute: stable.openRoute,
    focusSearch: stable.focusSearch,
    searchQuery: route.view === 'search' ? route.query ?? '' : '',
    flushDockedNote: stable.flushDockedNote,
  }), [noteMode, online, origin, route.query, route.view, stable])

  const workspace: WorkspaceProperties = { route, onNavigate: stable.onNavigate }
  let place: ReactNode
  switch (route.view) {
    case 'reading':
      place = <ReadingPlace {...workspace} />
      break
    case 'atlas':
      place = <AtlasPlace {...workspace} />
      break
    case 'people':
      place = <PeoplePlace {...workspace} />
      break
    case 'lineage':
      place = <LineagePlace {...workspace} />
      break
    case 'notes':
      place = <NotesPlace {...workspace} />
      break
    case 'search':
      place = <SearchPlace {...workspace} />
      break
    case 'library':
      place = <LibraryPlace {...workspace} />
      break
    case 'settings':
      place = <SettingsWorkspace {...workspace} library={resourceLibrary} />
      break
    case 'setup':
      place = (
        <FirstRunSetupWorkspace
          {...workspace}
          library={resourceLibrary}
          onComplete={(destination, queuedResourceIds) => {
            setupGateChecked.current = true
            setServerSetupCompleted(true)
            if (queuedResourceIds.length > 0) {
              for (const id of queuedResourceIds) trackedDownloadIds.current.add(id)
              const live = deriveRailActivity(resourceLibrary.entries, {
                trackedIds: trackedDownloadIds.current,
                onOpenLibrary: (resourceId) => {
                  if (resourceId) stable.openRoute({ view: 'library', libraryItem: resourceId })
                  else stable.navigate('library')
                },
              })
              setRailActivity(
                live ?? {
                  state: 'active',
                  title: 'Downloading',
                  summary: `0 of ${queuedResourceIds.length} ready`,
                  detail: 'Starting downloads\u2026',
                  progress: null,
                  onOpen: () => stable.navigate('library'),
                },
              )
              void resourceLibrary.refresh()
            }
            commitRoute(destination, 'replace')
          }}
        />
      )
      break
  }

  // The docked Note renders once, into the element the shell on screen holds, so it survives
  // every change of place. Notes is itself the editor, so the Note waits there; First-Run Setup
  // stays clear of floating panes.
  const dockedNoteId = noteMode.noteId
  const dockedNote = noteMode.open && route.view !== 'notes' && route.view !== 'setup' && typeof document !== 'undefined'
    ? createPortal(
        <NotePane
          ref={notePane}
          focusRequested={noteFocusRequested}
          onFocusHandled={() => setNoteFocusRequested(false)}
          noteId={dockedNoteId}
          onChooseNote={(noteId) => stable.openNoteMode(noteId)}
          onClose={stable.closeNoteMode}
          onOpenInNotes={(noteId) => {
            stable.closeNoteMode()
            stable.openObject({ kind: 'note', noteId })
          }}
          // A passage opened from the docked Note steps through that Note in Reading.
          onOpenTarget={(target) => stable.openObject(objectRefFromNoteTarget(target), dockedNoteId ? { source: { kind: 'note', noteId: dockedNoteId } } : undefined)}
        />,
        dockedNoteSlot(),
      )
    : null

  return (
    <ShellContext.Provider value={shellValue}>
      {place}
      {dockedNote}
      {route.view !== 'setup' ? (
        <AppUpdateBanner
          onOpenUpdatesSettings={() => stable.openRoute({ view: 'settings', settingsTab: 'updates' })}
        />
      ) : null}
      <ShellToasts />
    </ShellContext.Provider>
  )
}
