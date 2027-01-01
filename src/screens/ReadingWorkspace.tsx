import { BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, ExclamationTriangleIcon, TrashIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ApplicationShell } from '../components/layout'
import { useShell } from '../components/layout/shell-context'
import { useScaledMinWidth } from '../components/layout/text-scale'
import { showToast } from '../components/layout/toast-channel'
import { EmptyViewPackPrompt } from '../components/library/EmptyViewPackPrompt'
import { mergeClassNames } from '../components/merge-class-names'
import { passageItem } from '../components/notes/capture'
import { publishNoteTargets } from '../components/notes/note-action'
import { ReadingAnnotations, useReadingAnnotationsModel } from '../components/notes/ReadingAnnotations'
import { EntityObjectPanel } from '../components/objects/EntityObjectPanel'
import { entityNameFromId } from '../components/objects/object-card-model'
import { BackChip, Button, IconButton, SegmentedControl, Toggle } from '../components/primitives'
import {
  appliedHighlighterIds,
  chapterEntityRows,
  chapterOf,
  chapterScopes,
  chapterUnits,
  adjacentPlaces,
  bookNameSuggestions,
  compressRangeLabel,
  findUnit,
  highlightRemovalMessage,
  highlightsMenuSummary,
  highlightsTouching,
  linkedHighlightCount,
  notesCovering,
  notesInChapter,
  passageEntityRows,
  passageShows,
  selectedAddresses,
  selectionCopyText,
  selectionFromLocation,
  selectionLocation,
  unitsOf,
  type AttestedEntity,
  type EntityRow,
  type ReadingSelection,
} from '../components/reading/reading-selection'
import {
  EMPTY_READING_SESSION,
  defaultEditions,
  editionsForCorpus,
  sessionWorkId,
  hasInstalledEdition,
  openCorpus,
  rememberedPlace,
  withCurrentPlace,
  withLeadEdition,
  type ReadingSession,
} from '../components/reading/reading-session'
import {
  bibleTocEditionOrder,
  fallbackEditionForBook,
  mergeBibleTablesOfContents,
  osisBookOfAddress,
  type MergedBibleTableOfContents,
} from '../components/reading/bible-toc'
import { VerseBar } from '../components/reading/VerseBar'
import { formatOriginLabel, friendlyReferenceLabel, stripAddressPrefix } from '../components/study/address-display'
import { EditionsPicker } from '../components/study/CorpusEditionPicker'
import { ReadingHome } from '../components/study/ReadingHome'
import { editionChipLabel } from '../components/study/edition-chip-label'
import { editionBookKey, planBookTransition } from '../components/study/edition-defaults'
import { ParallelReadingPanel, type ReadingColumnData } from '../components/study/ParallelReadingPanel'
import { PassageNavigator, type ReferenceProblem } from '../components/study/PassageNavigator'
import type { ReadingUnitState } from '../components/study/ReadingColumn'
import { ReadingHeader, type ReadingPlaceTarget } from '../components/study/ReadingHeader'
import { ReadingChapterPanel, ReadingPassagePanel, type ReadingMissingEvidence } from '../components/study/ReadingInspector'
import { readingBooks, workIdOfAddress } from '../domain/corpus'
import type { Address, Alignment, Corpus, CorpusTableOfContents, EntityReference, Passage, PassageContext, ReadingUnit } from '../domain/corpus'
import type { ReadingState } from '../domain/library'
import type { Highlighter, LinkSuggestion } from '../domain/notes'
import type { CorpusApiProblem } from '../resources/corpus-api'
import { fetchAlignment, fetchPassage, fetchTableOfContents, resolveAddress, useCorpora } from '../resources/corpus-api'
import { fetchInstalledWorlds, getActiveWorldContext, setActiveWorldContext } from '../resources/worlds-api'
import { fetchEntitiesAt } from '../resources/graph-api'
import { fetchReadingState, saveReadingState } from '../resources/library-api'
import { announceNotebookChange, appendToNote, createNote, deleteNote } from '../resources/notebook-api'
import { useResourceLibrary } from '../resources/resource-api'
import {
  fetchPreferences,
  readCachedStudyPreferences,
  subscribeStudyPreferences,
  type StudyPreferences,
} from '../resources/settings-api'
import { formatBytes, isOnDevice, sanitizeLibraryError } from './library-shelf'
import type { AppRoute } from './app-routes'
import type { WorkspaceProperties } from './workspace-contract'
import { preferences } from '../preferences.ts'

// Reading: the text first. One toolbar row, the editions side by side on the paper surface,
// and everything else only on request — a verse bar while verses are selected, a side panel
// named for its subject (the selected passage, a person or place, the chapter).
//
// The route is where the reader is: `corpus` + `at` name the selected verse (with `end` for a
// range) or, with nothing selected, the chapter. Every selection and jump is reported through
// onNavigate, so a reload or Back restores exactly that verse, selected and in view. The
// session saved on the server remembers the rest: the place in each book, its editions in
// column order, and how the reader likes to read.

// Upper bound on chapters kept in one continuous-reading window (bounded DOM on long
// books like Psalms). Past it, the continue affordance becomes a fresh jump instead of a
// further extension.
const MAX_LOADED_CHAPTERS = 12
// The connections are asked about at most this many selected verses at once.
const ATTESTED_UNIT_LIMIT = 12
const PANEL_PREFERENCE_KEY = 'minnex-study-reading-panel'
const LEGACY_PANEL_PREFERENCE_KEY = 'memex-study-reading-panel'
const NO_UNITS: readonly ReadingUnit[] = []
// The side panel docks beside the text from 80rem of the current text size, as the shell's does.
const WIDE_PANEL_REM = 80

interface ReadingLocation {
  corpusId: string
  address: string
  endAddress?: string
}

// A route asking for an edition (`edition=`) differs from the same place without it; the
// place this workspace reports never carries one.
function locationKey(corpusId: string | undefined, address: string | undefined, endAddress: string | undefined, edition?: string): string {
  return `${corpusId ?? ''}|${address ?? ''}|${endAddress ?? ''}|${edition ?? ''}`
}

// Whether one edition has words at a place: the passage around it, read in that edition
// alone, has units. The server answers `unknown-address` when the edition lacks the place
// (a New Testament edition asked for Genesis 2); anything else that goes wrong (offline, a
// failed request) counts as having it, so the reader still lands where they left the book.
// True when the first column's edition has no words in a loaded passage that another column
// does have words in.
function firstColumnIsEmpty(passage: Passage, editions: readonly string[]): boolean {
  const [first] = editions
  const units = (editionId: string) => passage.editions.find((edition) => edition.editionId === editionId)?.units.length ?? 0
  return first !== undefined && units(first) === 0 && editions.some((editionId) => units(editionId) > 0)
}

async function editionHasPlace(corpusId: string, editionId: string, address: string): Promise<boolean> {
  try {
    const passage = await fetchPassage(corpusId, [editionId], address, { expand: 'container' })
    return passage.editions.some((edition) => edition.editionId === editionId && edition.units.length > 0)
  } catch (error) {
    return (error as { problem?: { code?: string } }).problem?.code !== 'unknown-address'
  }
}

type SessionAction =
  | { type: 'restore'; session: ReadingSession }
  | { type: 'open-corpus'; corpusId: string; workId: string; editions: readonly string[] }
  | { type: 'set-address'; address: string }
  | { type: 'set-editions'; editions: readonly string[]; bookKey?: string }
  | { type: 'set-scroll-sync'; scrollSync: boolean }
  | { type: 'set-reading-mode'; readingMode: ReadingState['readingMode'] }
  | { type: 'set-entity-marks'; entityMarks: boolean }

function sessionReducer(session: ReadingSession, action: SessionAction): ReadingSession {
  switch (action.type) {
    case 'restore':
      return action.session
    case 'open-corpus':
      return openCorpus(session, action.corpusId, action.editions, action.workId)
    case 'set-address':
      return session.address === action.address ? session : { ...session, address: action.address }
    case 'set-editions':
      // A Bible book remembers its own choice (mockup 18); the book-transition effect reads it
      // back when the reader returns to that book.
      return {
        ...session,
        editions: action.editions,
        baseEdition: action.editions[0] ?? null,
        editionsByBook: action.bookKey ? { ...session.editionsByBook, [action.bookKey]: action.editions } : session.editionsByBook,
      }
    case 'set-scroll-sync':
      return { ...session, scrollSync: action.scrollSync }
    case 'set-reading-mode':
      return { ...session, readingMode: action.readingMode }
    case 'set-entity-marks':
      return { ...session, entityMarks: action.entityMarks }
    default:
      return session
  }
}

// The saved session with only what is still on this device: a book that is gone is
// forgotten as the current one, and the current book's missing editions are counted.
function hydrateSession(saved: ReadingSession | null, corpora: readonly Corpus[]): { session: ReadingSession; missing: number } {
  const session: ReadingSession = saved ? { ...EMPTY_READING_SESSION, ...saved, selection: null } : EMPTY_READING_SESSION
  if (!session.corpusId) return { session, missing: 0 }
  const workId = sessionWorkId(session)
  const corpus = readingBooks(corpora).find((candidate) => candidate.workId === workId && hasInstalledEdition(candidate))
  if (!corpus) return { session: { ...session, corpusId: null, workId: null, address: null, editions: [], baseEdition: null }, missing: 0 }
  const { editions, missing } = editionsForCorpus(session, corpus)
  return { session: { ...session, workId, editions, baseEdition: editions[0] ?? null }, missing }
}

function toProblem(error: unknown): CorpusApiProblem {
  const withProblem = error as Error & { problem?: CorpusApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

// A save superseded by a newer one rejects with an AbortError: an intentional supersession,
// never a failed save.
function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function readPanelPreference(): boolean {
  try {
    const stored = preferences.getItem(PANEL_PREFERENCE_KEY) ?? preferences.getItem(LEGACY_PANEL_PREFERENCE_KEY)
    return stored === 'open'
  } catch {
    return false
  }
}

function writePanelPreference(open: boolean) {
  try {
    preferences.setItem(PANEL_PREFERENCE_KEY, open ? 'open' : 'closed')
  } catch {
    // The panel still opens and closes; it just will not be remembered.
  }
}

// The first-column verse button for an address, to give focus back after Escape.
function focusVerse(editionId: string, address: string) {
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-reading-edition="${CSS.escape(editionId)}"] [data-verse-button="${CSS.escape(address)}"]`)?.focus()
  })
}

// The verse bar the reader can see (beside the verse, or along the bottom on phones).
function focusVerseBar() {
  window.requestAnimationFrame(() => {
    const bars = [...document.querySelectorAll<HTMLElement>('[data-verse-bar]')]
    const visible = bars.find((bar) => bar.offsetParent !== null)
    visible?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
  })
}

export function ReadingWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  const corporaState = useCorpora()
  const resourceLibrary = useResourceLibrary()
  const allBooks = useMemo(() => readingBooks(corporaState.corpora), [corporaState.corpora])
  const installedCorpora = useMemo(() => allBooks.filter(hasInstalledEdition), [allBooks])

  // --- the session ---------------------------------------------------------------------
  const [session, dispatchSession] = useReducer(sessionReducer, EMPTY_READING_SESSION)
  // Kept in step synchronously, so a jump right after an edition choice (the first-run
  // chooser) reads the session it just changed.
  const sessionRef = useRef(session)
  const applySession = useCallback((action: SessionAction) => {
    sessionRef.current = sessionReducer(sessionRef.current, action)
    dispatchSession(action)
  }, [])
  const [hydrated, setHydrated] = useState(false)
  const [hydrationProblem, setHydrationProblem] = useState<string | null>(null)
  const [missingEditions, setMissingEditions] = useState(0)
  const ready = hydrated && !corporaState.loading

  const corpus = installedCorpora.find((candidate) => candidate.workId === sessionWorkId(session)) ?? null
  const editions = session.editions
  const editionsKey = editions.join(',')
  const baseEditionId = editions[0] ?? null

  // --- where the reader is ---------------------------------------------------------------
  const [location, setLocation] = useState<ReadingLocation | null>(null)
  const locationRef = useRef<ReadingLocation | null>(null)
  const [selection, setSelection] = useState<ReadingSelection | null>(null)
  const selectionRef = useRef<ReadingSelection | null>(null)
  selectionRef.current = selection
  const [needsFirstRunChoice, setNeedsFirstRunChoice] = useState(false)
  const [unavailableBook, setUnavailableBook] = useState<string | null>(null)
  // The route this place last reported or applied; a route equal to it needs nothing.
  const reportedKey = useRef<string | null>(null)
  const routeRef = useRef(route)
  routeRef.current = route
  const applyToken = useRef(0)
  // An edition chosen to open the book in, until the passage it opens has loaded (see the
  // book-transition effect). `stalePassage` is the passage on screen when it was chosen;
  // `editionsBefore` the columns before it joined, which the book being left keeps.
  const pendingLeadEdition = useRef<{ workId: string; editionId: string; stalePassage: Passage | null; editionsBefore: readonly string[] } | null>(null)
  // Asks for the route to be applied again (Try again after a book could not be opened).
  const [routeAttempt, setRouteAttempt] = useState(0)

  // --- the loaded passage ----------------------------------------------------------------
  // `scope` is the address a passage was asked for (a new object per request, so asking
  // again reloads); the continuous-reading window widens it past that chapter.
  const [scope, setScope] = useState<{ start: Address } | null>(null)
  const [extendedRange, setExtendedRange] = useState<{ start: Address; end: Address } | null>(null)
  const [passage, setPassage] = useState<Passage | null>(null)
  const passageRef = useRef<Passage | null>(null)
  const loadedFor = useRef<string | null>(null)
  const [passageLoading, setPassageLoading] = useState(false)
  const [passageProblem, setPassageProblem] = useState<CorpusApiProblem | null>(null)
  const pendingReveal = useRef<boolean | null>(null)
  const [revealUnit, setRevealUnit] = useState<{ address: string | null; nonce: number } | null>(null)
  const revealNonce = useRef(0)
  const [toc, setToc] = useState<CorpusTableOfContents | null>(null)
  const [bibleTocMeta, setBibleTocMeta] = useState<Pick<MergedBibleTableOfContents, 'editionsByBook' | 'primaryBooks'> | null>(null)
  const bibleTocMetaRef = useRef(bibleTocMeta)
  bibleTocMetaRef.current = bibleTocMeta
  const tocCacheRef = useRef(new Map<string, CorpusTableOfContents>())

  const [announcement, setAnnouncementState] = useState({ id: 0, text: '' })
  const announce = (text: string) => setAnnouncementState((current) => ({ id: current.id + 1, text }))

  // --- the side panel --------------------------------------------------------------------
  const wide = useScaledMinWidth(WIDE_PANEL_REM)
  const [panelPreference, setPanelPreference] = useState(readPanelPreference)
  const [panelVisible, setPanelVisible] = useState(panelPreference)
  const openedBySelection = useRef(false)
  const [narrowPanelOpen, setNarrowPanelOpen] = useState(false)
  const [entitySubject, setEntitySubject] = useState<{ entityId: string; label: string } | null>(null)
  const panelState = useRef({ wide, panelVisible, panelPreference })
  panelState.current = { wide, panelVisible, panelPreference }
  // On wide screens the panel opens with a new selection and closes again with it, unless
  // the reader had it open already. Read through a ref: route changes apply selections from
  // callbacks bound earlier.
  const panelFollowsSelection = useCallback((next: ReadingSelection | null, previous: ReadingSelection | null) => {
    const state = panelState.current
    if (!state.wide) return
    if (next && !previous && !state.panelVisible) {
      setPanelVisible(true)
      state.panelVisible = true
      openedBySelection.current = true
    }
    if (!next && previous && openedBySelection.current) {
      setPanelVisible(state.panelPreference)
      state.panelVisible = state.panelPreference
      openedBySelection.current = false
    }
  }, [])

  // --- hydration: the saved session, once the books on this device are known --------------
  useEffect(() => {
    if (hydrated || corporaState.loading) return
    let cancelled = false
    void (async () => {
      let saved: ReadingSession | null = null
      try {
        saved = (await fetchReadingState()).readingState as ReadingSession | null
      } catch {
        // A failed read degrades to a fresh session rather than blocking reading.
        saved = null
      }
      if (cancelled) return
      const result = hydrateSession(saved, corporaState.corpora)
      applySession({ type: 'restore', session: result.session })
      setMissingEditions(result.missing)
      setHydrationProblem(null)
      setHydrated(true)
    })()
    return () => { cancelled = true }
  }, [applySession, corporaState.corpora, corporaState.loading, hydrated])

  // --- labels --------------------------------------------------------------------------
  // Bible addresses name themselves ("Genesis 2:14"); other books ask the server once per
  // address and keep the answer.
  const labelCache = useRef(new Map<string, string>())
  const [labelVersion, setLabelVersion] = useState(0)
  const labelOf = useCallback((address: string): string => {
    const cached = labelCache.current.get(address)
    if (cached) return cached
    if (!corpus) return formatOriginLabel(address)
    if (corpus.scheme === 'osis') return friendlyReferenceLabel(address, stripAddressPrefix(address, corpus))
    const chapter = passage?.context?.chapters.find((candidate) => candidate.address === address)
    if (chapter) return chapter.label
    if (passage && passage.address === address) return passage.displayAddress
    const unit = findUnit(passage, address)
    if (unit && passage) return `${passage.context?.bookTitle ?? passage.displayAddress} · ${unit.displayAddress}`
    return stripAddressPrefix(address, corpus)
    // labelVersion: a resolved label arrived in the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corpus, passage, labelVersion])
  const locationLabel = useCallback((next: { address: string; endAddress?: string }) => (
    next.endAddress ? compressRangeLabel(labelOf(next.address), labelOf(next.endAddress)) : labelOf(next.address)
  ), [labelOf])

  // --- reporting to the route ------------------------------------------------------------
  // Applies a location this place chose itself and tells the application. `keepSource` keeps
  // the ordered source being stepped through (a selection inside the same passage, the
  // chapter scrolled into); a jump elsewhere leaves it, while the way back stays.
  const report = (next: ReadingLocation, mode: 'push' | 'replace', options: { keepSource: boolean; title?: string; leaveHome?: boolean }) => {
    // At Home nothing the book does on its own (a pending scroll, Escape on a selection) takes the reader out of it.
    if (routeRef.current.readingHome && !options.leaveHome) return
    locationRef.current = next
    setLocation(next)
    applySession({ type: 'set-address', address: next.address })
    const base = routeRef.current
    const nextRoute: AppRoute = {
      ...base,
      view: 'reading',
      corpusId: next.corpusId,
      address: next.address,
      endAddress: next.endAddress,
      edition: undefined,
      ...(options.keepSource ? {} : { source: undefined, item: undefined }),
    }
    reportedKey.current = locationKey(next.corpusId, next.address, next.endAddress)
    onNavigate(nextRoute, { mode, title: options.title ?? locationLabelReference.current(next) })
  }
  const locationLabelReference = useRef(locationLabel)
  locationLabelReference.current = locationLabel

  // What a location selects in the loaded passage, and what to bring into view. `inPlace`
  // means the passage on screen already showed it (no new load).
  const applySelection = useCallback((loaded: Passage, next: ReadingLocation, reveal: boolean, inPlace: boolean) => {
    const order = sessionRef.current.editions
    const derived = selectionFromLocation(loaded, order, next.address, next.endAddress, loadedFor.current)
    const previous = selectionRef.current
    setSelection(derived)
    selectionRef.current = derived
    panelFollowsSelection(derived, previous)
    if (!routeRef.current.readingHome && derived && derived.anchor !== next.address && loadedFor.current === next.address) {
      // A typed range or a line inside a card: the route names the verses it selected.
      const addresses = selectedAddresses(unitsOf(loaded, derived.editionId), derived)
      const exact = selectionLocation(addresses)
      if (exact) {
        const normalized = { corpusId: next.corpusId, ...exact }
        locationRef.current = normalized
        setLocation(normalized)
        applySession({ type: 'set-address', address: normalized.address })
        reportedKey.current = locationKey(normalized.corpusId, normalized.address, normalized.endAddress)
        onNavigate({ ...routeRef.current, view: 'reading', corpusId: normalized.corpusId, address: normalized.address, endAddress: normalized.endAddress, edition: undefined }, { mode: 'replace', title: locationLabelReference.current(normalized) })
      }
    }
    if (!reveal) return
    let target: string | null = null
    if (derived) target = derived.anchor
    else {
      const chapter = loaded.context?.chapters.find((candidate) => candidate.address === next.address)
      // Back from a verse to its own chapter keeps the reader's place on the page.
      const base = unitsOf(loaded, order[0] ?? '')
      if (inPlace && previous && chapter && chapterOf(loaded, base, previous.anchor)?.address === chapter.address) return
      if (chapter && chapter.address !== loaded.context?.chapters[0]?.address) target = chapter.firstUnitAddress
    }
    setRevealUnit({ address: target, nonce: ++revealNonce.current })
    // onNavigate is the application's stable action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applySession, panelFollowsSelection])

  // Opens a location here: in place when the loaded passage already shows it, otherwise by
  // loading the chapter (or book) around it. Another book switches to its own editions.
  // `leadEdition` (the Library's Read on one edition) becomes the first column.
  const open = (next: ReadingLocation, reveal: boolean, leadEdition?: string) => {
    locationRef.current = next
    setLocation(next)
    setEntitySubject(null)
    setNeedsFirstRunChoice(false)
    setUnavailableBook(null)
    const nextWorkId = workIdOfAddress(next.corpusId, next.address)
    if (nextWorkId !== sessionWorkId(sessionRef.current)) {
      const target = installedCorpora.find((candidate) => candidate.workId === nextWorkId)
      if (!target) return
      const { editions: remembered, missing } = editionsForCorpus(sessionRef.current, target)
      const nextEditions = leadEdition ? withLeadEdition(target, remembered, leadEdition) : remembered
      if (leadEdition) pendingLeadEdition.current = { workId: target.workId, editionId: leadEdition, stalePassage: passageRef.current, editionsBefore: remembered }
      applySession({ type: 'open-corpus', corpusId: next.corpusId, workId: target.workId, editions: nextEditions })
      setMissingEditions(missing)
      applySession({ type: 'set-address', address: next.address })
      passageRef.current = null
      setPassage(null)
      setSelection(null)
      selectionRef.current = null
      setToc(null)
      setBibleTocMeta(null)
      setExtendedRange(null)
      pendingReveal.current = reveal
      setScope({ start: next.address })
      return
    }
    applySession({ type: 'set-address', address: next.address })
    const sameBook = installedCorpora.find((candidate) => candidate.workId === nextWorkId)
    if (sameBook && leadEdition) {
      const led = withLeadEdition(sameBook, sessionRef.current.editions, leadEdition)
      pendingLeadEdition.current = { workId: sameBook.workId, editionId: leadEdition, stalePassage: passageRef.current, editionsBefore: sessionRef.current.editions }
      if (led.join(',') !== sessionRef.current.editions.join(',')) applySession({ type: 'set-editions', editions: led })
    } else if (sameBook && sameBook.scheme === 'osis') {
      const targetBook = osisBookOfAddress(next.address)
      const autoLead = fallbackEditionForBook({
        bookId: targetBook,
        openEditionIds: sessionRef.current.editions,
        editionsByBook: bibleTocMetaRef.current?.editionsByBook,
      })
      if (autoLead && targetBook) {
        const installedIds = new Set(sameBook.editions.filter((edition) => edition.installed).map((edition) => edition.id))
        const carrying = (bibleTocMetaRef.current?.editionsByBook.get(targetBook) ?? [autoLead])
          .filter((editionId) => installedIds.has(editionId))
          .slice(0, 2)
        if (carrying.length > 0) {
          pendingLeadEdition.current = {
            workId: sameBook.workId,
            editionId: carrying[0],
            stalePassage: passageRef.current,
            editionsBefore: sessionRef.current.editions,
          }
          applySession({ type: 'set-editions', editions: carrying })
        }
      }
    }
    const loaded = passageRef.current
    if (loaded && loaded.corpusId === next.corpusId && passageShows(loaded, next.address)) {
      applySelection(loaded, next, reveal, true)
      return
    }
    setExtendedRange(null)
    pendingReveal.current = reveal
    setScope({ start: next.address })
  }

  // A discrete jump the reader made here: a chapter, a book, a typed reference, a related
  // passage. It becomes a history entry.
  const jumpTo = (next: ReadingLocation, title?: string, leadEdition?: string) => {
    open(next, true, leadEdition)
    report(next, 'push', { keepSource: false, title, leaveHome: true })
    announce(`Showing ${title ?? locationLabel(next)}.`)
  }

  // --- applying the route ----------------------------------------------------------------
  // A route from outside (a link, Back/Forward, another place, stepping through a source) is
  // applied in place. One this place reported itself needs nothing.
  const atHome = route.readingHome === true
  const routeKey = atHome ? 'home' : locationKey(route.corpusId, route.address, route.endAddress, route.edition)
  useEffect(() => {
    // Home shows every book and opens none: the book in hand stays as it was, for Continue.
    if (!ready || atHome || reportedKey.current === routeKey) return
    const token = ++applyToken.current
    const current = routeRef.current
    const routeWorkId = current.workId ?? (current.corpusId && current.address ? workIdOfAddress(current.corpusId, current.address) : current.corpusId)
    const soloWorkId = !routeWorkId && !sessionWorkId(sessionRef.current) && installedCorpora.length === 1
      ? installedCorpora[0].workId
      : null
    const workId = routeWorkId ?? sessionWorkId(sessionRef.current) ?? soloWorkId
    const leadEdition = current.corpusId ? current.edition : undefined
    if (!workId) {
      reportedKey.current = routeKey
      setNeedsFirstRunChoice(installedCorpora.length > 0)
      return
    }
    const target = installedCorpora.find((candidate) => candidate.workId === workId)
    if (!target) {
      reportedKey.current = routeKey
      setUnavailableBook(allBooks.find((candidate) => candidate.workId === workId)?.label ?? 'That book')
      return
    }
    const corpusId = target.id
    if (current.corpusId && current.address) {
      reportedKey.current = routeKey
      open({ corpusId, address: current.address, endAddress: current.endAddress }, true, leadEdition)
      if (leadEdition) {
        // The edition is shown; the link names the place without asking for it again.
        reportedKey.current = locationKey(corpusId, current.address, current.endAddress)
        onNavigate({ ...current, edition: undefined }, { mode: 'replace', title: locationLabelReference.current({ address: current.address, endAddress: current.endAddress }) })
      }
      return
    }
    // A book without a place ("#/reading?corpus=odyssey", or the rail on a first visit):
    // where the reader left it, else its first book.
    void (async () => {
      let address = rememberedPlace(withCurrentPlace(sessionRef.current), workId)?.address ?? null
      // An edition chosen to read in opens where the reader left the book only when it has that
      // place: a New Testament edition opened while the reader was in Genesis starts at its
      // own first book instead of showing an empty column.
      if (address && leadEdition && !(await editionHasPlace(corpusId, leadEdition, address))) address = null
      if (!address) {
        const firstEdition = leadEdition ?? editionsForCorpus(sessionRef.current, target).editions[0] ?? defaultEditions(target)[0]
        try {
          address = firstEdition ? (await fetchTableOfContents(corpusId, firstEdition)).books[0]?.readingAddress ?? null : null
        } catch {
          address = null
        }
      }
      if (token !== applyToken.current) return
      if (!address) {
        reportedKey.current = routeKey
        setPassageProblem({ code: 'unknown', message: `${target.label} could not be opened.` })
        return
      }
      const next = { corpusId, address }
      open(next, true, leadEdition)
      // The link now names the place it opened.
      report(next, 'replace', { keepSource: true })
    })()
    // Keyed on the location the route names; everything else is read fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routeKey, routeAttempt])

  const [studyPrefs, setStudyPrefs] = useState<StudyPreferences>(() => readCachedStudyPreferences())
  const [dismissedEvidenceCorpora, setDismissedEvidenceCorpora] = useState<ReadonlySet<string>>(() => new Set())
  const requestedEvidenceInstallRef = useRef<string | null>(null)
  useEffect(() => {
    const unsubscribe = subscribeStudyPreferences(setStudyPrefs)
    const controller = new AbortController()
    fetchPreferences({ signal: controller.signal })
      .then(({ preferences: loaded }) => setStudyPrefs(loaded))
      .catch(() => undefined)
    return () => {
      unsubscribe()
      controller.abort()
    }
  }, [])
  const online = shell.online && resourceLibrary.online
  const offlineOnly = studyPrefs.offlineOnly
  const canInstallEvidence = online && !offlineOnly

  // Automatically align the active Atlas world context to the currently open book's worldId
  // (defaulting back to Earth for Earth works) so switching to Atlas or clicking "Show on map"
  // lands directly on that book's world.
  const activeBookWorldId = (corpus as { worldId?: string } | null)?.worldId ?? 'earth'
  useEffect(() => {
    if (!corpus) return
    const targetWorldId = activeBookWorldId.trim() || 'earth'
    if (targetWorldId === getActiveWorldContext().worldId) return
    if (targetWorldId === 'earth') {
      setActiveWorldContext({ worldId: 'earth', surfaceId: 'earth-globe', levelId: null })
      return
    }
    const controller = new AbortController()
    fetchInstalledWorlds(controller.signal)
      .then((worlds) => {
        if (controller.signal.aborted) return
        const matched = worlds.find((world) => world.worldId === targetWorldId)
        if (matched) {
          setActiveWorldContext({ worldId: matched.worldId, surfaceId: matched.defaultSurfaceId, levelId: null })
        }
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [corpus, activeBookWorldId])

  const companionEvidenceId = session.corpusId === 'odyssey'
    ? 'odyssey-annotations'
    : session.corpusId === 'bible'
      ? 'bible-evidence'
      : null
  const companionEvidenceEntry = useMemo(
    () => (companionEvidenceId ? resourceLibrary.entries.find((entry) => entry.resource.id === companionEvidenceId) ?? null : null),
    [companionEvidenceId, resourceLibrary.entries],
  )
  // Gate on isOnDevice so indexing must complete before switching versions and re-fetching
  // the open passage (activeVersion is set before the indexing phase finishes).
  const companionEvidenceReady = Boolean(companionEvidenceEntry && isOnDevice(companionEvidenceEntry))
  const companionEvidenceStatus = companionEvidenceEntry?.state.status ?? null
  const companionEvidenceVersion = companionEvidenceReady ? (companionEvidenceEntry?.state.activeVersion ?? '') : ''
  useEffect(() => {
    if (!companionEvidenceReady || !companionEvidenceEntry) return
    if (requestedEvidenceInstallRef.current !== companionEvidenceEntry.resource.id) return
    requestedEvidenceInstallRef.current = null
    showToast({ message: `${companionEvidenceEntry.resource.title} is ready` })
    announce(`${companionEvidenceEntry.resource.title} is ready. Names and places are now highlighted.`)
  }, [companionEvidenceEntry, companionEvidenceReady])
  const missingEvidence: ReadingMissingEvidence | null = useMemo(() => {
    if (!companionEvidenceEntry || companionEvidenceReady) return null
    const { resource, state } = companionEvidenceEntry
    const installing = resourceLibrary.busyResource === resource.id
      || ['queued', 'downloading', 'verifying', 'activating', 'indexing'].includes(state.status)
    return {
      resourceId: resource.id,
      title: resource.title,
      sizeLabel: formatBytes(resource.estimatedDownloadBytes) ?? undefined,
      installing,
      onInstall: () => {
        if (!canInstallEvidence) {
          showToast({
            message: offlineOnly ? 'Offline-only mode is on' : 'Downloading needs a connection',
            tone: 'warning',
          })
          return
        }
        requestedEvidenceInstallRef.current = resource.id
        const action = state.status === 'available' ? 'acquire' : 'retry'
        void resourceLibrary.runAction(resource.id, action).catch((error) => {
          requestedEvidenceInstallRef.current = null
          showToast({
            message: sanitizeLibraryError(error instanceof Error ? error.message : String(error), `Could not install ${resource.title}.`),
            tone: 'warning',
          })
        })
      },
    }
  }, [canInstallEvidence, companionEvidenceEntry, companionEvidenceReady, offlineOnly, resourceLibrary])

  // --- loading the passage ---------------------------------------------------------------
  // `expand=container` always applies: a verse- or line-level address loads its whole chapter
  // or book, with the requested units reported back as its focus.
  useEffect(() => {
    const corpusId = session.corpusId
    if (!ready || !corpusId || !scope || editions.length === 0) return
    let cancelled = false
    let recovering = false
    const start = extendedRange?.start ?? scope.start
    setPassageLoading(true)
    setPassageProblem(null)
    fetchPassage(corpusId, editions, start, { range: extendedRange?.end, expand: 'container' })
      .then((result) => {
        if (cancelled) return
        loadedFor.current = extendedRange ? null : scope.start
        passageRef.current = result
        setPassage(result)
        const reveal = pendingReveal.current ?? false
        pendingReveal.current = null
        const current = locationRef.current
        if (current && current.corpusId === result.corpusId) applySelection(result, current, reveal, false)
      })
      .catch((error) => {
        if (cancelled) return
        const problem = toProblem(error)
        if (problem.code === 'unknown-address' && corpus?.scheme === 'osis') {
          const openSet = new Set(editions)
          const otherInstalled = corpus.editions
            .filter((edition) => edition.installed && !openSet.has(edition.id))
            .map((edition) => edition.id)
          if (otherInstalled.length > 0) {
            recovering = true
            void fetchPassage(corpusId, otherInstalled, start, { range: extendedRange?.end, expand: 'container' })
              .then((fallback) => {
                if (cancelled) return
                const carrying = fallback.editions
                  .filter((entry) => entry.units.length > 0)
                  .map((entry) => entry.editionId)
                if (carrying.length === 0) {
                  passageRef.current = null
                  setPassage(null)
                  setPassageProblem(problem)
                  setPassageLoading(false)
                  return
                }
                const nextEditions = carrying.slice(0, 2)
                pendingLeadEdition.current = {
                  workId: corpus.workId,
                  editionId: nextEditions[0],
                  stalePassage: passageRef.current,
                  editionsBefore: sessionRef.current.editions,
                }
                applySession({ type: 'set-editions', editions: nextEditions })
              })
              .catch(() => {
                if (cancelled) return
                passageRef.current = null
                setPassage(null)
                setPassageProblem(problem)
                setPassageLoading(false)
              })
            return
          }
        }
        passageRef.current = null
        setPassage(null)
        setPassageProblem(problem)
      })
      .finally(() => { if (!cancelled && !recovering) setPassageLoading(false) })
    return () => { cancelled = true }
    // editionsKey stands for the editions array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, session.corpusId, editionsKey, scope, extendedRange, applySelection, companionEvidenceVersion])

  const installedEditionIdsKey = corpus
    ? corpus.editions.filter((edition) => edition.installed).map((edition) => edition.id).join(',')
    : ''

  // The book's table of contents, for the location popover. For the Bible, merge across
  // every installed edition (open columns first in column order, then remaining installed
  // editions) so Old Testament and Apocrypha / Deuterocanon books remain visible even when
  // Column 1 is a shorter canon (e.g. an NT-only or 66-book edition).
  useEffect(() => {
    if (!ready || !session.corpusId || !baseEditionId) {
      setToc(null)
      setBibleTocMeta(null)
      return
    }
    let cancelled = false
    const corpusId = session.corpusId
    const fetchCached = async (editionId: string): Promise<CorpusTableOfContents | null> => {
      const key = `${corpusId}:${editionId}`
      const cached = tocCacheRef.current.get(key)
      if (cached) return cached
      try {
        const loaded = await fetchTableOfContents(corpusId, editionId)
        tocCacheRef.current.set(key, loaded)
        return loaded
      } catch {
        return null
      }
    }
    if (corpus?.scheme === 'osis') {
      const installedIds = installedEditionIdsKey ? installedEditionIdsKey.split(',') : []
      const orderedEditionIds = bibleTocEditionOrder(editions, installedIds)
      void Promise.all(orderedEditionIds.map(fetchCached)).then((results) => {
        if (cancelled) return
        const loaded = results.filter((entry): entry is CorpusTableOfContents => entry !== null)
        const merged = mergeBibleTablesOfContents(loaded)
        setToc(merged?.toc ?? null)
        setBibleTocMeta(merged ? { editionsByBook: merged.editionsByBook, primaryBooks: merged.primaryBooks } : null)
      })
    } else {
      setBibleTocMeta(null)
      void fetchCached(baseEditionId).then((result) => {
        if (!cancelled) setToc(result)
      })
    }
    return () => { cancelled = true }
    // editionsKey and installedEditionIdsKey stand for the edition lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, session.corpusId, corpus?.scheme, baseEditionId, editionsKey, installedEditionIdsKey])

  // --- each Bible book remembers its own editions (mockup 18) -----------------------------
  // Crossing into another book records the outgoing book's columns and applies the incoming
  // book's saved ones, or the two-edition default for a book never opened before. The key
  // requires the loaded passage to belong to the current book collection: during a switch
  // the old passage lingers while its replacement loads.
  const currentBookKey = corpus && passage && passage.corpusId === corpus.id && passage.workId === corpus.workId
    ? editionBookKey(corpus.workId, passage.context?.book ?? null)
    : null
  const previousBookKey = useRef<string | null>(null)
  useEffect(() => {
    if (!corpus || !currentBookKey) return
    const previous = previousBookKey.current
    previousBookKey.current = currentBookKey
    // An edition the reader just chose to read in (the Library's Read) stays first in the
    // book it opened, whatever that book remembered. It applies once, to the first passage
    // loaded after the choice.
    const pending = pendingLeadEdition.current
    const lead = pending && pending.workId === corpus.workId && passage !== pending.stalePassage ? pending : null
    if (lead) pendingLeadEdition.current = null
    // A book opened as Reading starts (a link from a note, the map or search) whose first
    // column has no words here, such as Genesis after reading Matthew in a New Testament
    // edition, takes this book's own columns as crossing into it would.
    const freshWithEmptyFirst = previous === null && !lead && passage !== null && firstColumnIsEmpty(passage, sessionRef.current.editions)
    if ((previous === null || previous === currentBookKey) && !freshWithEmptyFirst) return
    // The book being left keeps the columns it had before the chosen edition joined: a New
    // Testament edition opened from Genesis never becomes Genesis's empty first column.
    const before = lead ? lead.editionsBefore : sessionRef.current.editions
    const bookId = passage?.context?.book ?? null
    const passageCarryingEditions = passage && firstColumnIsEmpty(passage, sessionRef.current.editions)
      ? passage.editions.filter((entry) => entry.units.length > 0).map((entry) => entry.editionId)
      : undefined
    const bookEditions = (corpus.scheme === 'osis' && bookId
      ? bibleTocMetaRef.current?.editionsByBook.get(bookId)
      : undefined) ?? passageCarryingEditions
    const plan = planBookTransition({
      corpus,
      currentBookKey,
      // Nothing is recorded for a book Reading did not show before.
      previousBookKey: previous ?? '',
      currentEditions: before,
      editionsByBook: sessionRef.current.editionsByBook,
      bookEditions,
    })
    if (plan.record) applySession({ type: 'set-editions', editions: plan.record.editions, bookKey: plan.record.bookKey })
    const incoming = lead ? withLeadEdition(corpus, plan.apply ?? before, lead.editionId) : plan.apply
    if (incoming && incoming.join(',') !== sessionRef.current.editions.join(',')) applySession({ type: 'set-editions', editions: incoming, bookKey: currentBookKey })
    // The transition itself is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentBookKey, corpus])

  // --- saving the session ----------------------------------------------------------------
  // Debounced and latest-wins: a newer save aborts an older one still in flight, and a
  // failure says so once, with the way to try again.
  const saveAbort = useRef<AbortController | null>(null)
  const saveNonce = useRef(0)
  const savePending = useRef(false)
  const saveFailed = useRef(false)
  const persistSession = useCallback(async () => {
    saveAbort.current?.abort()
    const controller = new AbortController()
    saveAbort.current = controller
    const nonce = ++saveNonce.current
    savePending.current = false
    try {
      const result = await saveReadingState(withCurrentPlace(sessionRef.current), { signal: controller.signal })
      if (saveNonce.current !== nonce) return
      if (!result.ok) throw new Error(result.message ?? 'save failed')
      saveFailed.current = false
    } catch (error) {
      if (saveNonce.current !== nonce || isAbortError(error)) return
      if (saveFailed.current) return
      saveFailed.current = true
      showToast({ message: 'Your reading place could not be saved.', tone: 'warning', action: { label: 'Try again', onAct: () => void persistSession() } })
    }
  }, [])
  useEffect(() => {
    if (!hydrated) return
    savePending.current = true
    const timer = window.setTimeout(() => void persistSession(), 400)
    return () => window.clearTimeout(timer)
  }, [hydrated, persistSession, session])
  useEffect(() => () => {
    // Leaving Reading mid-debounce still keeps the latest place.
    if (savePending.current) void saveReadingState(withCurrentPlace(sessionRef.current)).catch(() => undefined)
  }, [])

  // --- the selection ---------------------------------------------------------------------
  const selectionUnits = selection ? unitsOf(passage, selection.editionId) : NO_UNITS
  const selectionAddresses = useMemo(() => selectedAddresses(selectionUnits, selection), [selectionUnits, selection])
  const selectedSet = useMemo(() => new Set(selectionAddresses), [selectionAddresses])
  const selectionStart = selectionAddresses[0] ?? null
  const selectionEnd = selectionAddresses[selectionAddresses.length - 1] ?? null
  const selectionLabel = selectionStart && selectionEnd ? (selectionStart === selectionEnd ? labelOf(selectionStart) : compressRangeLabel(labelOf(selectionStart), labelOf(selectionEnd))) : null

  const baseUnits = useMemo(() => {
    if (!passage) return NO_UNITS
    for (const editionId of editions) {
      const units = unitsOf(passage, editionId)
      if (units.length > 0) return units
    }
    return NO_UNITS
    // editionsKey stands for the editions array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passage, editionsKey])
  const currentChapter = chapterOf(passage, baseUnits, selectionStart ?? location?.address ?? null)
  const chapterAddress = currentChapter?.address ?? passage?.address ?? null
  const chapterLabel = currentChapter?.label ?? passage?.displayAddress ?? corpus?.label ?? 'Reading'

  const commitSelection = (next: ReadingSelection | null, mode: 'push' | 'replace') => {
    const loaded = passageRef.current
    if (!loaded || !corpus) return
    const previous = selectionRef.current
    setSelection(next)
    selectionRef.current = next
    setEntitySubject(null)
    panelFollowsSelection(next, previous)
    if (next) {
      const exact = selectionLocation(selectedAddresses(unitsOf(loaded, next.editionId), next))
      if (exact) report({ corpusId: corpus.id, ...exact }, mode, { keepSource: true })
      return
    }
    const chapter = chapterOf(loaded, unitsOf(loaded, sessionRef.current.editions[0] ?? ''), previous ? previous.anchor : null)
    report({ corpusId: corpus.id, address: chapter?.address ?? loaded.address }, mode, { keepSource: true })
  }

  const handleSelectUnit = (editionId: string, address: string, extend: boolean, via: 'pointer' | 'keyboard') => {
    const current = selectionRef.current
    if (!extend && current && current.editionId === editionId && current.anchor === address && current.focus === address) return
    const next: ReadingSelection = extend && current && current.editionId === editionId
      ? { editionId, anchor: current.anchor, focus: address }
      : { editionId, anchor: address, focus: address }
    // A click is a step the reader may want to go back to; arrowing through verses settles.
    commitSelection(next, via === 'pointer' ? 'push' : 'replace')
  }

  const clearSelection = () => {
    const current = selectionRef.current
    if (!current) return
    commitSelection(null, 'push')
    focusVerse(current.editionId, current.anchor)
  }

  // A verse chosen in the text. Pressing the one selected verse again lets it go, as its
  // pressed number button promises.
  const handleChooseUnit = (editionId: string, address: string, extend: boolean, via: 'pointer' | 'keyboard') => {
    const current = selectionRef.current
    if (via === 'pointer' && !extend && current && current.editionId === editionId && current.anchor === address && current.focus === address) {
      clearSelection()
      return
    }
    handleSelectUnit(editionId, address, extend, via)
  }

  // Escape lets the selection go from anywhere on the reading page (the text, its toolbar),
  // not only from a focused verse: after a pointer click the focus is usually on nothing at
  // all. Typing, the side columns, a dialog, a menu, or a card that used the key first keeps
  // it; that is only known once the whole dispatch has run, so the decision waits a task.
  const clearSelectionReference = useRef(clearSelection)
  clearSelectionReference.current = clearSelection
  const hasSelection = selection !== null
  useEffect(() => {
    if (!hasSelection) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target && target !== document.body) {
        if (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"], aside')) return
      }
      window.setTimeout(() => {
        if (!event.defaultPrevented) clearSelectionReference.current()
      }, 0)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [hasSelection])

  // --- matching verses in the other columns ----------------------------------------------
  const [alignmentLinks, setAlignmentLinks] = useState<readonly Alignment[]>([])
  const [alignmentError, setAlignmentError] = useState(false)
  const [alignmentRetry, setAlignmentRetry] = useState(0)
  useEffect(() => {
    const targets = editions.filter((editionId) => editionId !== selection?.editionId)
    if (!session.corpusId || !selection || targets.length === 0) {
      setAlignmentLinks([])
      setAlignmentError(false)
      return
    }
    let cancelled = false
    setAlignmentError(false)
    fetchAlignment(session.corpusId, selection.editionId, targets, selection.anchor)
      .then((result) => { if (!cancelled) setAlignmentLinks(result.links) })
      .catch(() => { if (!cancelled) { setAlignmentLinks([]); setAlignmentError(true) } })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.corpusId, selection?.editionId, selection?.anchor, editionsKey, alignmentRetry])

  const alignedByEdition = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const link of alignmentLinks) {
      if (link.kind === 'unavailable') continue
      const set = map.get(link.targetEditionId) ?? new Set<string>()
      for (const target of link.targetAddresses) set.add(target)
      map.set(link.targetEditionId, set)
    }
    return map
  }, [alignmentLinks])

  const unitState = (editionId: string, address: string): ReadingUnitState => {
    if (!selection) return { selected: false, aligned: false }
    if (editionId === selection.editionId) return { selected: selectedSet.has(address), aligned: false }
    return { selected: false, aligned: alignedByEdition.get(editionId)?.has(address) ?? false }
  }

  // --- keeping the columns in step while scrolling, and following the chapter --------------
  const [scrollTargets, setScrollTargets] = useState<ReadonlyMap<string, readonly string[]> | null>(null)
  const scrollTimer = useRef<number | null>(null)
  const scrollToken = useRef(0)
  const chapterTimer = useRef<number | null>(null)
  const followRef = useRef({ scrollSync: session.scrollSync, corpusId: session.corpusId, editions })
  followRef.current = { scrollSync: session.scrollSync, corpusId: session.corpusId, editions }
  const reportRef = useRef(report)
  reportRef.current = report
  const handleBaseUnitVisible = useCallback((address: string) => {
    const { scrollSync, corpusId, editions: shown } = followRef.current
    if (scrollSync && corpusId && shown.length > 1) {
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      scrollTimer.current = window.setTimeout(() => {
        // Nonce-gated so a slower answer for an earlier scroll position never wins.
        const token = ++scrollToken.current
        fetchAlignment(corpusId, shown[0], shown.slice(1), address)
          .then((result) => {
            if (scrollToken.current !== token) return
            const targets = new Map<string, readonly string[]>()
            for (const link of result.links) if (link.kind !== 'unavailable') targets.set(link.targetEditionId, link.targetAddresses)
            setScrollTargets(targets)
          })
          .catch(() => { /* keeping in step is best-effort; a failed lookup skips this step */ })
      }, 150)
    }
    // With nothing selected, the location follows the chapter being read through a
    // continuous window, so the title and a reload agree with what is on screen.
    if (selectionRef.current) return
    const loaded = passageRef.current
    if (!loaded || (loaded.context?.chapters.length ?? 0) < 2 || !corpusId) return
    if (chapterTimer.current !== null) window.clearTimeout(chapterTimer.current)
    chapterTimer.current = window.setTimeout(() => {
      const chapter = chapterOf(loaded, unitsOf(loaded, shown[0] ?? ''), address)
      const current = locationRef.current
      if (!chapter || !current || current.address === chapter.address || selectionRef.current) return
      reportRef.current({ corpusId, address: chapter.address }, 'replace', { keepSource: true, title: chapter.label })
    }, 250)
  }, [])
  useEffect(() => {
    setScrollTargets(null)
    scrollToken.current += 1
    return () => {
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      if (chapterTimer.current !== null) window.clearTimeout(chapterTimer.current)
    }
  }, [session.scrollSync, session.corpusId, editionsKey])

  // --- the people and places of the selection ----------------------------------------------
  const [attested, setAttested] = useState<ReadonlyMap<string, readonly AttestedEntity[]> | null>(null)
  const attestedKey = selectionAddresses.slice(0, ATTESTED_UNIT_LIMIT).join('|')
  useEffect(() => {
    const corpusId = session.corpusId
    if (!corpusId || attestedKey === '') {
      setAttested(null)
      return
    }
    let cancelled = false
    setAttested(null)
    const addresses = attestedKey.split('|')
    Promise.all(addresses.map((address) => fetchEntitiesAt(corpusId, address)
      .then((result) => [address, result.entities.map((entity) => ({ id: entity.id, label: entity.label, kind: entity.kind }))] as const)
      .catch(() => [address, [] as AttestedEntity[]] as const)))
      .then((entries) => { if (!cancelled) setAttested(new Map(entries)) })
    return () => { cancelled = true }
  }, [session.corpusId, attestedKey, companionEvidenceVersion])

  const passageEntities: readonly EntityRow[] | null = selection
    ? (attested === null ? null : passageEntityRows({ passage, selection, addresses: selectionAddresses, editionOrder: editions, alignedByEdition, attested }))
    : null
  const chapterUnitList = chapterUnits(passage, baseUnits, currentChapter)
  const chapterEntities = useMemo(
    () => chapterEntityRows(passage, editions, chapterUnitList.map((unit) => unit.address)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [passage, editionsKey, currentChapter?.address],
  )

  // --- annotations ---------------------------------------------------------------------------
  const shownEditionUnits = useMemo(
    () => (passage ? editions.map((editionId) => ({ editionId, units: unitsOf(passage, editionId) })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [passage, editionsKey],
  )
  const showEdition = useCallback((editionId: string) => {
    if (sessionRef.current.editions.includes(editionId)) return
    applySession({ type: 'set-editions', editions: [...sessionRef.current.editions, editionId] })
  }, [applySession])
  const annotations = useReadingAnnotationsModel({
    corpus,
    editions: shownEditionUnits,
    labelOf,
    onShowEdition: showEdition,
    visibleEditionIds: editions,
  })

  // --- resolving labels the server knows better ----------------------------------------------
  useEffect(() => {
    if (!corpus || corpus.scheme === 'osis' || !location || location.corpusId !== corpus.id) return
    const wanted = [location.address, location.endAddress].filter((address): address is string => Boolean(address) && !labelCache.current.has(address!))
    if (wanted.length === 0) return
    let cancelled = false
    Promise.all(wanted.map((address) => resolveAddress(corpus.id, stripAddressPrefix(address, corpus), corpus.workId)
      .then((resolution) => [address, resolution.ok && resolution.displayAddress ? resolution.displayAddress : null] as const)
      .catch(() => [address, null] as const)))
      .then((results) => {
        if (cancelled) return
        let changed = false
        for (const [address, label] of results) {
          if (!label) continue
          labelCache.current.set(address, label)
          changed = true
        }
        if (!changed) return
        setLabelVersion((version) => version + 1)
        // The history entry takes the better name too, for any back chip that shows it.
        const current = locationRef.current
        if (current && !routeRef.current.readingHome && reportedKey.current === locationKey(current.corpusId, current.address, current.endAddress)) {
          const title = current.endAddress
            ? compressRangeLabel(labelCache.current.get(current.address) ?? current.address, labelCache.current.get(current.endAddress) ?? current.endAddress)
            : labelCache.current.get(current.address) ?? current.address
          onNavigate({ ...routeRef.current }, { mode: 'replace', title })
        }
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corpus, location])

  // --- the link picker's "Here" -------------------------------------------------------------
  // Tells the Note editors what is in view: the selected verses first, then the chapter.
  useEffect(() => {
    if (!corpus || !passage) { publishNoteTargets({ surface: 'reading', targets: [] }); return }
    const bookLabel = corpus.label
    const targets: LinkSuggestion[] = []
    if (selection && selectionStart && selectionEnd && selectionLabel) {
      targets.push({
        target: { kind: 'reference', corpusId: corpus.id, workId: corpus.workId, start: selectionStart, end: selectionEnd, capturedFrom: { editionId: selection.editionId } },
        group: 'passages',
        label: selectionLabel,
        detail: `Selected · ${bookLabel}`,
        linkedNoteCount: 0,
      })
    }
    if (chapterAddress) {
      targets.push({
        target: { kind: 'reference', corpusId: corpus.id, workId: corpus.workId, start: chapterAddress, end: chapterAddress, ...(baseEditionId ? { capturedFrom: { editionId: baseEditionId } } : {}) },
        group: 'passages',
        label: chapterLabel,
        detail: `Open now · ${bookLabel}`,
        linkedNoteCount: 0,
      })
    }
    publishNoteTargets({ surface: 'reading', targets })
  }, [baseEditionId, chapterAddress, chapterLabel, corpus, passage, selection, selectionEnd, selectionLabel, selectionStart])

  // --- actions -------------------------------------------------------------------------------
  const addItems = corpus && selection && selectionStart && selectionEnd && selectionLabel
    ? [passageItem({ corpusId: corpus.id, start: selectionStart, end: selectionEnd, label: selectionLabel, editionId: selection.editionId })]
    : []

  const copySelection = () => {
    if (!selection || !selectionLabel || !corpus) return
    const units = unitsOf(passage, selection.editionId).filter((unit) => selectedSet.has(unit.address))
    const editionLabel = corpus.editions.find((edition) => edition.id === selection.editionId)?.label ?? ''
    const text = selectionCopyText(selectionLabel, editionLabel, units.map((unit) => unit.text))
    const label = selectionLabel
    navigator.clipboard?.writeText(text)
      .then(() => showToast({ message: `Copied ${label}` }))
      .catch(() => showToast({ message: 'Copying failed. Try again.', tone: 'warning' }))
  }

  // "Write a note" when no note links the selection yet: a note titled with the passage,
  // holding its chip, opened beside the text.
  const [writingNote, setWritingNote] = useState(false)
  const writeNote = async () => {
    if (writingNote || addItems.length === 0 || !selectionLabel) return
    setWritingNote(true)
    const title = selectionLabel
    const items = addItems
    try {
      const note = await createNote({ title, origin: { kind: 'context', surface: 'reading', capturedAt: new Date().toISOString() } })
      try {
        await appendToNote(note.id, { items })
      } catch (error) {
        // Nothing half-written is left behind.
        await deleteNote(note.id).catch(() => undefined)
        throw error
      }
      announceNotebookChange('notes')
      shell.openNoteMode(note.id)
    } catch {
      showToast({ message: `A note on ${title} could not be started.`, tone: 'warning', action: { label: 'Try again', onAct: () => void writeNote() } })
    } finally {
      setWritingNote(false)
    }
  }

  const openEntity = (entityId: string, label: string) => {
    setEntitySubject({ entityId, label })
    if (wide) setPanelVisible(true)
    else setNarrowPanelOpen(true)
  }

  const handleActivateEntity = (_editionId: string, _address: string, entity: EntityReference, _mark: HTMLElement) => {
    if (!entity.nodeId) return
    openEntity(entity.nodeId, entity.label)
  }

  const togglePanel = () => {
    if (!wide) {
      setNarrowPanelOpen(!narrowPanelOpen)
      return
    }
    const next = !(panelVisible || entitySubject)
    setPanelVisible(next)
    setPanelPreference(next)
    writePanelPreference(next)
    openedBySelection.current = false
    if (!next) setEntitySubject(null)
  }

  const closePanel = () => {
    setEntitySubject(null)
    if (!wide) {
      setNarrowPanelOpen(false)
      return
    }
    setPanelVisible(false)
    setPanelPreference(false)
    writePanelPreference(false)
    openedBySelection.current = false
    if (selectionRef.current) commitSelection(null, 'push')
  }

  const readAddress = (address: string, label: string) => {
    if (!corpus) return
    jumpTo({ corpusId: corpus.id, address }, label)
  }

  const switchBook = async (workId: string) => {
    const target = installedCorpora.find((candidate) => candidate.workId === workId)
    if (!target) return
    const corpusId = target.id
    let address = rememberedPlace(withCurrentPlace(sessionRef.current), workId)?.address ?? null
    if (!address) {
      const firstEdition = editionsForCorpus(sessionRef.current, target).editions[0]
      try {
        address = firstEdition ? (await fetchTableOfContents(corpusId, firstEdition)).books[0]?.readingAddress ?? null : null
      } catch {
        address = null
      }
    }
    if (!address) {
      showToast({ message: `${target.label} could not be opened. Try again.`, tone: 'warning' })
      return
    }
    jumpTo({ corpusId, address })
  }

  const submitReference = async (text: string): Promise<ReferenceProblem | null> => {
    if (!corpus) return null
    const bookLabel = corpus.label
    const query = text.trim()
    const exactBook = toc?.books.find((book) => book.title.toLowerCase() === query.toLowerCase())
    if (exactBook) {
      jumpTo({ corpusId: corpus.id, address: exactBook.readingAddress }, exactBook.title)
      return null
    }
    try {
      const resolution = await resolveAddress(corpus.id, query, corpus.workId)
      if (resolution.ok && resolution.address) {
        jumpTo({ corpusId: corpus.id, address: resolution.address }, resolution.displayAddress)
        return null
      }
      // Fallback for deuterocanon/localized book titles in the merged TOC (e.g. "Susanna 1")
      // whose title is present in an installed edition even if not in the English alias table.
      const chapterMatch = /^(.+?)\s+(\d+)$/.exec(query)
      if (chapterMatch && toc) {
        const [, typedTitle, chapterText] = chapterMatch
        const chapterNumber = Number(chapterText)
        const matchedBook = toc.books.find((book) => book.title.toLowerCase() === typedTitle.trim().toLowerCase())
        const matchedChapter = matchedBook?.chapters?.find((chapter) => chapter.chapter === chapterNumber)
        if (matchedBook && matchedChapter) {
          jumpTo({ corpusId: corpus.id, address: matchedChapter.address }, `${matchedBook.title} ${matchedChapter.chapter}`)
          return null
        }
      }
      return {
        message: resolution.reason === 'out-of-range'
          ? `${query} is past the end of this book.`
          : resolution.reason === 'unknown-edition'
            ? 'None of these editions can open that passage.'
            : `${query} is not a passage in ${bookLabel}.`,
        suggestions: resolution.suggestions && resolution.suggestions.length > 0
          ? resolution.suggestions
          : (resolution.reason === 'out-of-range' ? [] : bookNameSuggestions(query, toc?.books.map((book) => book.title) ?? [])),
      }
    } catch {
      return { message: 'That passage could not be looked up. Try again.', suggestions: [] }
    }
  }

  const handleExtendRange = () => {
    const context = passage?.context
    if (!context?.nextWithinBook || passageLoading) return
    if (context.chapters.length >= MAX_LOADED_CHAPTERS) return
    const start = extendedRange?.start ?? context.chapters[0]?.address
    if (!start) return
    setExtendedRange({ start, end: context.nextWithinBook.address })
    announce(`Loading ${context.nextWithinBook.label}.`)
  }

  const handleEditionsChange = (next: readonly string[]) => {
    if (next.length === 0) return
    // The columns are rebuilt; a selected verse is brought back into view in them.
    if (selectionRef.current) pendingReveal.current = true
    applySession({ type: 'set-editions', editions: next, bookKey: currentBookKey ?? undefined })
  }

  // --- the side panel's subject --------------------------------------------------------------
  const panelShown = wide ? panelVisible || Boolean(entitySubject) : narrowPanelOpen
  const shownEditions = corpus ? editions.map((editionId) => corpus.editions.find((edition) => edition.id === editionId)).filter((edition): edition is NonNullable<typeof edition> => edition !== undefined) : []
  const linkedNotes = annotations.referenceLinks
  const backLabel = selectionLabel ?? chapterLabel

  let inspector: ReactNode = null
  let inspectorLabel: string | undefined
  if (panelShown && corpus && passage && !atHome) {
    if (entitySubject) {
      inspectorLabel = entitySubject.label
      inspector = (
        <div className="grid min-w-0 content-start">
          <div className="px-3 pt-3">
            <BackChip label={backLabel} onBack={() => setEntitySubject(null)} />
          </div>
          <EntityObjectPanel
            entityId={entitySubject.entityId}
            variant="compact"
            onOpenEntity={(entityId) => setEntitySubject({ entityId, label: entityNameFromId(entityId) })}
            onOpenConnections={() => shell.openRoute({ view: 'people', entityId: entitySubject.entityId, peopleView: 'connections' })}
          />
        </div>
      )
    } else if (selection && selectionLabel && selectionStart) {
      inspectorLabel = selectionLabel
      const anchorUnit = findUnit(passage, selection.anchor, [selection.editionId])
      const single = selectionStart === selectionEnd
      inspector = (
        <ReadingPassagePanel
          addItems={addItems}
          corpus={corpus}
          crossReferences={anchorUnit?.crossReferences ?? []}
          entities={passageEntities}
          label={selectionLabel}
          matching={{ baseEditionId: selection.editionId, error: alignmentError, links: alignmentLinks, onRetry: () => setAlignmentRetry((value) => value + 1), passage }}
          missingEvidence={missingEvidence}
          notes={notesCovering(linkedNotes, selectionUnits, selectionAddresses)}
          onOpenEntity={(row) => openEntity(row.id, row.label)}
          onOpenNote={(noteId) => shell.openNoteMode(noteId)}
          onReadAddress={readAddress}
          onShowOnMap={() => shell.showOnMap({ kind: 'passage', corpusId: corpus.id, address: single ? selectionStart : chapterAddress ?? selectionStart })}
          showOnMapLabel={single ? undefined : `Show ${chapterLabel} on the map`}
          onWriteNote={() => void writeNote()}
          rangeNotice={single ? undefined : `Following ${labelOf(selection.anchor)}, where the selection starts.`}
          shownEditions={shownEditions}
          writingNote={writingNote}
        />
      )
    } else {
      inspectorLabel = chapterLabel
      inspector = (
        <ReadingChapterPanel
          corpus={corpus}
          entities={chapterEntities}
          label={chapterLabel}
          missingEvidence={missingEvidence}
          notes={notesInChapter(linkedNotes, chapterAddress, chapterUnitList)}
          onOpenEntity={(row) => openEntity(row.id, row.label)}
          onOpenNote={(noteId) => shell.openNoteMode(noteId)}
          onShowOnMap={() => { if (chapterAddress) shell.showOnMap({ kind: 'passage', corpusId: corpus.id, address: chapterAddress }) }}
          shownEditions={shownEditions}
        />
      )
    }
  }

  // --- the header ------------------------------------------------------------------------------
  const places = adjacentPlaces(passage, currentChapter)
  // Every highlight painted in the part of the text the reader is in, for the highlights
  // menu's Remove all.
  const chapterHighlights = highlightsTouching(annotations.resolvedHighlights, chapterScopes(passage, editions, chapterUnitList.map((unit) => unit.address)))
  // The highlights button appears once the reader has highlights, and then stays for this visit:
  // removing the last ones (Remove all, with its Undo) never takes the open menu away with them.
  const highlightsHere = annotations.hasHighlights || chapterHighlights.length > 0
  const [highlightsOffered, setHighlightsOffered] = useState(false)
  useEffect(() => {
    if (highlightsHere) setHighlightsOffered(true)
  }, [highlightsHere])
  const readingViewMenu = (close: () => void) => (
    <div className="grid gap-4">
      {corpus && installedCorpora.length > 0 ? (
        // Phones choose editions here; wider screens have their own Editions menu.
        <div className="grid gap-2 border-b panel-divider pb-4 md:hidden">
          <p className="text-style-body font-medium text-study-ink">Editions</p>
          <EditionsPicker corpus={corpus} shownEditionIds={editions} onChange={handleEditionsChange} onOpenLibrary={() => { close(); shell.navigate('library') }} />
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <p className="text-style-body font-medium text-study-ink">Reading mode</p>
        <SegmentedControl
          label="Reading mode"
          value={session.readingMode}
          onChange={(value) => applySession({ type: 'set-reading-mode', readingMode: value })}
          options={[{ label: 'Continuous', value: 'continuous' }, { label: 'Paged', value: 'paged' }] as const}
        />
      </div>
      {editions.length > 1 ? (
        <Toggle
          name="keep-columns-in-step"
          label="Keep columns in step"
          description="Scrolling the first column brings the matching text into view in the others."
          checked={session.scrollSync}
          onChange={(checked) => applySession({ type: 'set-scroll-sync', scrollSync: checked })}
        />
      ) : null}
      <Toggle
        name="mark-people-and-places"
        label="Mark people and places"
        description="Names with their own page are underlined; choose one to see who or what it is."
        checked={session.entityMarks !== false}
        onChange={(checked) => applySession({ type: 'set-entity-marks', entityMarks: checked })}
      />
    </div>
  )
  // The highlights menu beside Aa: what marks the part of the text in view, whether the words
  // show their highlights, Remove all (with Undo), and the way to every highlight.
  const highlightsMenu = (close: () => void) => (
    <div className="grid gap-4">
      <div className="grid justify-items-start gap-2">
        <div className="min-w-0">
          <p className="text-style-body font-medium text-study-ink">Highlights in {chapterLabel}</p>
          <p className="text-style-body text-pretty text-study-muted">{highlightsMenuSummary(chapterHighlights)}</p>
        </div>
        {chapterHighlights.length > 0 ? (
          <Button
            size="compact"
            onClick={(event) => {
              // The menu stays open on its own panel while this button goes away with the
              // highlights, so the focus is never dropped on the page.
              event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
              annotations.removeHighlights(chapterHighlights, highlightRemovalMessage(chapterHighlights.length, chapterLabel, 'chapter', linkedHighlightCount(chapterHighlights)))
            }}
          >
            <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {chapterHighlights.length === 1 ? 'Remove the highlight' : `Remove all ${chapterHighlights.length}`}
          </Button>
        ) : null}
      </div>
      <Toggle
        name="show-my-highlights"
        label="Show my highlights"
        description="When off, the words read clean and the margin counts the highlights instead."
        checked={annotations.value.showHighlights}
        onChange={annotations.setShowHighlights}
      />
      <div className="border-t panel-divider pt-3">
        <Button size="compact" tone="ghost" onClick={() => { close(); shell.openRoute({ view: 'notes', shelf: 'highlights' }) }}>
          See all your highlights
        </Button>
      </div>
    </div>
  )

  // Gentle edition markers for Bible books not present in the first column.
  const bookNotes = useMemo(() => {
    if (!corpus || corpus.scheme !== 'osis' || !bibleTocMeta || !toc) return undefined
    const notes = new Map<string, { shortLabel: string; fullLabel: string }>()
    for (const book of toc.books) {
      if (bibleTocMeta.primaryBooks.has(book.book)) continue
      const holders = bibleTocMeta.editionsByBook.get(book.book) ?? []
      const editionId = holders[0]
      const edition = editionId ? corpus.editions.find((candidate) => candidate.id === editionId) : undefined
      if (!edition) continue
      const shortLabel = editionChipLabel(edition.label)
      const extraCount = holders.length - 1
      const fullLabel = extraCount > 0
        ? `Not in first column · in ${edition.label} (+${extraCount} more)`
        : `Not in first column · in ${edition.label}`
      notes.set(book.book, { shortLabel, fullLabel })
    }
    return notes.size > 0 ? notes : undefined
  }, [bibleTocMeta, corpus, toc])

  // Arriving Home by keyboard or screen reader says so: the heading takes the focus.
  useEffect(() => {
    if (atHome && ready) document.querySelector<HTMLElement>('[data-view-heading]')?.focus({ preventScroll: true })
  }, [atHome, ready])
  const goHome = () => onNavigate({ view: 'reading', readingHome: true }, { mode: 'push', title: 'Reading' })
  // The page names itself ("Your books"); the title is for the keyboard and screen readers.
  const homeHeader = <h1 tabIndex={-1} data-view-heading="" className="sr-only">Reading: your books</h1>
  const header = atHome ? homeHeader : corpus ? (
    <ReadingHeader
      onHome={goHome}
      title={chapterLabel}
      previous={places.previous}
      next={places.next}
      onNavigate={(target: ReadingPlaceTarget) => jumpTo({ corpusId: corpus.id, address: target.address }, target.label)}
      editionCount={editions.length}
      highlights={highlightsHere || highlightsOffered ? { count: chapterHighlights.length, menu: highlightsMenu } : undefined}
      location={(close) => (
        <PassageNavigator
          corpora={installedCorpora}
          workId={corpus.workId}
          currentBook={passage?.context?.book ?? null}
          currentChapter={currentChapter?.chapter ?? null}
          toc={toc}
          bookNotes={bookNotes}
          onChooseBook={(workId) => { close(); void switchBook(workId) }}
          onHome={() => { close(); goHome() }}
          onOpenLibrary={() => { close(); shell.navigate('library') }}
          onNavigate={(address, label) => { close(); jumpTo({ corpusId: corpus.id, address }, label) }}
          onSubmitReference={async (text) => {
            const problem = await submitReference(text)
            if (!problem) close()
            return problem
          }}
        />
      )}
      editions={(close) => (
        <EditionsPicker corpus={corpus} shownEditionIds={editions} onChange={handleEditionsChange} onOpenLibrary={() => { close(); shell.navigate('library') }} />
      )}
      readingView={readingViewMenu}
      panelOpen={panelShown}
      onTogglePanel={togglePanel}
    />
  ) : (
    <div className="flex min-h-12 items-center px-4 sm:px-5">
      <h1 tabIndex={-1} data-view-heading="" className="font-serif text-xl font-medium text-balance text-study-ink outline-none">
        {unavailableBook ? `${unavailableBook} is not on this device` : 'Reading'}
      </h1>
    </div>
  )

  // --- the reading area ---------------------------------------------------------------------
  const columns: ReadingColumnData[] = corpus && passage
    ? editions
      .map((editionId): ReadingColumnData | null => {
        const editionPassage = passage.editions.find((entry) => entry.editionId === editionId)
        const edition = corpus.editions.find((entry) => entry.id === editionId)
        if (!editionPassage || !edition) return null
        return { editionId, heading: edition.label, language: edition.language, units: editionPassage.units, emptyNote: `${passage.displayAddress} isn’t in this edition.` }
      })
      .filter((column): column is ReadingColumnData => column !== null)
    : []

  // The highlights on the selected verses: the verse bar's pressed swatches and its Remove
  // highlight act on exactly these.
  const selectionHighlights = selection ? highlightsTouching(annotations.resolvedHighlights, [{ editionId: selection.editionId, addresses: selectionAddresses }]) : []
  const verseBarProps = selection && selectionLabel && selectionEnd ? {
    addItems,
    appliedHighlighterIds: appliedHighlighterIds(selectionHighlights),
    highlightCount: selectionHighlights.length,
    highlighters: annotations.activeHighlighters,
    label: selectionLabel,
    onClear: clearSelection,
    onCopy: copySelection,
    onRemoveHighlights: () => {
      annotations.removeHighlights(selectionHighlights, highlightRemovalMessage(selectionHighlights.length, selectionLabel, 'selection', linkedHighlightCount(selectionHighlights)))
      // Remove highlight leaves the bar with the highlights; the focus stays in the bar.
      focusVerseBar()
    },
    onToggleHighlighter: (highlighter: Highlighter) => {
      const applied = selectionHighlights.filter((highlight) => highlight.highlighterId === highlighter.id)
      if (applied.length > 0) annotations.removeHighlights(applied, highlightRemovalMessage(applied.length, selectionLabel, 'selection', linkedHighlightCount(applied)))
      else if (selectionStart && selectionEnd) annotations.highlightUnits(selection.editionId, selectionStart, selectionEnd, highlighter)
    },
  } : null

  let mainContent: ReactNode
  if (ready && atHome && installedCorpora.length > 0) {
    mainContent = (
      <ReadingHome
        books={installedCorpora}
        currentWorkId={corpus?.workId ?? null}
        onOpenBook={(workId) => { void switchBook(workId) }}
        onOpenLibrary={() => shell.navigate('library')}
      />
    )
  } else if (!ready) {
    mainContent = (
      <div role="status" className="grid min-h-64 place-items-center text-style-body text-study-muted">
        Opening your books…
      </div>
    )
  } else if (!corpus && (corporaState.problem || hydrationProblem)) {
    // A failed load is a failed load — never the first-use "nothing here yet" screen, which
    // would send someone whose books are on this device off to add them again.
    mainContent = (
      <div role="alert" className="grid min-h-64 place-items-center px-6 text-center">
        <div className="grid max-w-md gap-3">
          <h2 className="text-balance text-xl font-medium text-study-ink">Your books could not be opened</h2>
          <p className="text-pretty text-style-body text-study-muted">{corporaState.problem?.message ?? hydrationProblem}</p>
          <Button
            className="mx-auto"
            onClick={() => {
              setHydrationProblem(null)
              setHydrated(false)
              void corporaState.reload()
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    )
  } else if (unavailableBook) {
    mainContent = (
      <div className="grid min-h-64 place-items-center px-6 text-center">
        <div className="grid max-w-md gap-3">
          <p className="text-pretty text-style-body text-study-muted">Download it from Library to read offline.</p>
          <Button className="mx-auto" tone="primary" onClick={() => shell.navigate('library')}>Browse Library</Button>
        </div>
      </div>
    )
  } else if (!corpus && needsFirstRunChoice) {
    mainContent = (
      <ReadingHome
        books={installedCorpora}
        currentWorkId={null}
        onOpenBook={(workId) => { void switchBook(workId) }}
        onOpenLibrary={() => shell.navigate('library')}
      />
    )
  } else if (!corpus && installedCorpora.length === 0) {
    mainContent = (
      <FirstUseEmptyState
        onInstalled={() => void corporaState.reload()}
        onOpenLibrary={(item) => shell.openRoute(item ? { view: 'library', libraryItem: item } : { view: 'library', libraryTab: 'get' })}
      />
    )
  } else if (passageProblem) {
    mainContent = (
      <div role="alert" className="grid min-h-64 place-items-center px-6 text-center">
        <div className="grid max-w-md gap-3">
          <h2 className="text-balance text-xl font-medium text-study-ink">This passage could not be loaded</h2>
          <p className="text-pretty text-style-body text-study-muted">{passageProblem.message}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              tone="primary"
              onClick={() => {
                if (scope) {
                  setScope({ start: scope.start })
                  return
                }
                reportedKey.current = null
                setPassageProblem(null)
                setRouteAttempt((attempt) => attempt + 1)
              }}
            >
              Try again
            </Button>
            {toc?.books[0] && corpus ? (
              <Button onClick={() => jumpTo({ corpusId: corpus.id, address: toc.books[0].readingAddress }, toc.books[0].title)}>
                Go to {toc.books[0].title}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    )
  } else if (!corpus || !passage) {
    const bookLabel = corpus?.label
    mainContent = (
      <div role="status" className="grid min-h-64 place-items-center text-style-body text-study-muted">
        {bookLabel ? `Opening ${bookLabel}…` : 'Opening your books…'}
      </div>
    )
  } else {
    mainContent = (
      <>
        <ParallelReadingPanel
          className="min-h-0 flex-1"
          columns={columns}
          unitState={unitState}
          onSelectUnit={handleChooseUnit}
          onActivateUnit={() => focusVerseBar()}
          onClearSelection={selection ? clearSelection : undefined}
          scrollSync={session.scrollSync}
          onBaseUnitVisible={handleBaseUnitVisible}
          scrollTargets={scrollTargets}
          revealUnit={revealUnit}
          preferredEditionId={selection?.editionId ?? null}
          entityMarks={session.entityMarks !== false}
          onActivateEntity={handleActivateEntity}
          verseBar={verseBarProps && selection && selectionEnd ? {
            editionId: selection.editionId,
            afterAddress: selectionEnd,
            content: <VerseBar placement="inline" className="max-md:hidden" {...verseBarProps} />,
          } : null}
          baseFooter={passage.context ? (
            <ReadingFlowFooter
              mode={session.readingMode}
              context={passage.context}
              bookLabel={corpus.label}
              canExtend={Boolean(passage.context.nextWithinBook) && passage.context.chapters.length < MAX_LOADED_CHAPTERS}
              loading={passageLoading}
              onExtend={handleExtendRange}
              onNavigate={(address, label) => jumpTo({ corpusId: corpus.id, address }, label)}
            />
          ) : null}
        />
        {verseBarProps ? <VerseBar placement="bottom" className="md:hidden" {...verseBarProps} /> : null}
      </>
    )
  }

  const multiColumn = columns.length > 1

  return (
    <ReadingAnnotations model={annotations}>
      <ApplicationShell
        header={header}
        inspector={inspector}
        inspectorLabel={inspectorLabel}
        onCloseInspector={closePanel}
      >
        {/* Announcements portal to the document body so the shell's inert state cannot
            suppress them. */}
        {typeof document !== 'undefined'
          ? createPortal(
              <div className="sr-only" aria-live="polite" aria-atomic="true"><span key={announcement.id}>{announcement.text}</span></div>,
              document.body,
            )
          : null}
        {/* Bounded only where every column scrolls on its own (several editions from 64rem);
            elsewhere the page scrolls. Every wrapper keeps min-h-0/min-w-0 so the height
            chain from the shell reaches the columns. */}
        <div
          className={mergeClassNames(
            'flex min-h-full min-w-0 flex-col',
            multiColumn && 'lg:h-full lg:min-h-0 lg:overflow-hidden',
          )}
        >
          {corpus && !atHome && missingEditions > 0 ? (
            <div className="shrink-0 px-4 pt-3 sm:px-6">
              <div role="status" className="flex items-start gap-3 rounded-xl bg-study-warning/10 p-3 text-study-warning-text inset-ring inset-ring-study-warning/20">
                <ExclamationTriangleIcon aria-hidden="true" className="size-4 h-lh shrink-0 fill-study-warning-text" />
                <p className="min-w-0 flex-1 text-pretty text-style-body">
                  {missingEditions === 1 ? 'An edition you read last time is' : `${missingEditions} editions you read last time are`} not on this device any more.
                </p>
                <button
                  type="button"
                  onClick={() => shell.navigate('library')}
                  className="shrink-0 rounded-md text-style-body font-medium text-study-ink underline decoration-study-ink/40 underline-offset-2 hover:decoration-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                >
                  Open Library
                </button>
                <IconButton label="Dismiss" className="-m-2 size-9" onClick={() => setMissingEditions(0)}>
                  <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
                </IconButton>
              </div>
            </div>
          ) : null}
          {corpus && passage && !atHome && missingEvidence && !dismissedEvidenceCorpora.has(corpus.id) && (
            missingEvidence.installing
            || !canInstallEvidence
            || companionEvidenceStatus === 'error'
            || companionEvidenceStatus === 'paused'
          ) ? (
            <div className="shrink-0 px-4 pt-3 sm:px-6">
              {missingEvidence.installing ? (
                <div
                  role="status"
                  data-reading-missing-evidence={missingEvidence.resourceId}
                  data-evidence-state="installing"
                  className="inline-flex max-w-full items-center gap-2 rounded-full bg-study-elevated py-1 ps-3.5 pe-2 text-style-meta text-study-muted inset-ring inset-ring-study-ink/10"
                >
                  <span className="truncate">
                    {companionEvidenceStatus === 'indexing'
                      ? `Indexing ${missingEvidence.title}…`
                      : `Adding ${missingEvidence.title}…`}
                  </span>
                  <IconButton
                    label="Dismiss"
                    className="-my-1 size-7"
                    onClick={() => {
                      setDismissedEvidenceCorpora((current) => new Set(current).add(corpus.id))
                    }}
                  >
                    <XMarkIcon aria-hidden="true" className="size-3.5 fill-current" />
                  </IconButton>
                </div>
              ) : (
                <div
                  role="status"
                  data-reading-missing-evidence={missingEvidence.resourceId}
                  data-evidence-state={companionEvidenceStatus === 'error' || companionEvidenceStatus === 'paused' ? companionEvidenceStatus : 'offline'}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-study-elevated px-3.5 py-2.5 text-study-text inset-ring inset-ring-study-ink/10"
                >
                  <p className="min-w-0 flex-1 text-pretty text-style-body text-study-muted">
                    {companionEvidenceStatus === 'paused' ? (
                      <>
                        <span className="font-medium text-study-ink">{missingEvidence.title}</span> download is paused — resume to highlight people and map journeys.
                      </>
                    ) : companionEvidenceStatus === 'error' ? (
                      <>
                        Names and places aren’t highlighted yet — couldn’t add{' '}
                        <span className="font-medium text-study-ink">{missingEvidence.title}</span>
                        {missingEvidence.sizeLabel ? ` (${missingEvidence.sizeLabel})` : ''}.
                      </>
                    ) : (
                      <>
                        Names and places aren’t highlighted yet — add{' '}
                        <span className="font-medium text-study-ink">{missingEvidence.title}</span>
                        {missingEvidence.sizeLabel ? ` (${missingEvidence.sizeLabel})` : ''} when online to highlight people and map journeys.
                      </>
                    )}
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="compact"
                      tone="secondary"
                      disabled={!canInstallEvidence}
                      title={offlineOnly ? 'Offline-only mode is on' : !online ? 'Downloading needs a connection' : undefined}
                      onClick={missingEvidence.onInstall}
                    >
                      {companionEvidenceStatus === 'paused'
                        ? 'Resume'
                        : companionEvidenceStatus === 'error'
                          ? 'Retry'
                          : 'Add people & places'}
                    </Button>
                    <IconButton
                      label="Dismiss"
                      className="-me-1.5 size-9"
                      onClick={() => {
                        setDismissedEvidenceCorpora((current) => new Set(current).add(corpus.id))
                      }}
                    >
                      <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
                    </IconButton>
                  </div>
                </div>
              )}
            </div>
          ) : null}
          {mainContent}
        </div>
      </ApplicationShell>
    </ReadingAnnotations>
  )
}

function FirstUseEmptyState({ onInstalled, onOpenLibrary }: { onInstalled: () => void; onOpenLibrary: (item?: string) => void }) {
  return (
    <EmptyViewPackPrompt
      icon={<BookOpenIcon aria-hidden="true" className="size-9 fill-current" />}
      heading="No books downloaded yet"
      explanation="Reading is empty because no books are on this device yet. Download a classic work right here or browse the full catalog in Library."
      suggestedPacks={[
        { id: 'arrian-anabasis-of-alexander', note: 'Arrian — Alexander’s campaign, with indexed people, places, and routes' },
        { id: 'odyssey-editions', note: 'Homer — Greek original and two English translations side by side' },
        { id: 'three-musketeers', note: 'Alexandre Dumas — complete English text with indexed people and places' },
      ]}
      onInstalled={onInstalled}
      onOpenLibrary={onOpenLibrary}
    />
  )
}

// End-of-scope reading flow controls, rendered inside the first column's own scroll region
// on the paper surface. Continuous mode: an auto-extend sentinel plus an explicit continue
// button (the keyboard-reachable equivalent) that extends within the book, or jumps to the
// next book when the current one (or the loaded-window cap) ends. Paged mode:
// previous/next page controls over the same server-provided adjacency.
function ReadingFlowFooter({ bookLabel, canExtend, context, loading, mode, onExtend, onNavigate }: {
  bookLabel: string
  canExtend: boolean
  context: PassageContext
  loading: boolean
  mode: ReadingState['readingMode']
  onExtend: () => void
  onNavigate: (address: Address, label: string) => void
}) {
  const sentinelRef = useRef<HTMLDivElement>(null)
  const extendRef = useRef(onExtend)
  extendRef.current = onExtend

  const autoExtend = mode === 'continuous' && canExtend && !loading
  useEffect(() => {
    if (!autoExtend) return
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) extendRef.current()
    }, { rootMargin: '0px 0px 40% 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [autoExtend, context.chapters.length])

  const pageButtonClasses = 'flex min-h-11 max-w-full items-center gap-2 rounded-lg bg-study-paper-ink/5 px-3 py-2 text-style-body text-study-paper-ink/80 inset-ring inset-ring-study-paper-ink/15 hover:bg-study-paper-ink/10 hover:text-study-paper-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'

  if (mode === 'paged') {
    return (
      <nav aria-label="Page navigation" className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-study-paper-ink/20 pt-5">
        {context.previous ? (
          <button type="button" className={pageButtonClasses} onClick={() => onNavigate(context.previous!.address, context.previous!.label)}>
            <ChevronLeftIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {context.previous.label}
          </button>
        ) : <span aria-hidden="true" />}
        {context.next ? (
          <button type="button" className={pageButtonClasses} onClick={() => onNavigate(context.next!.address, context.next!.label)}>
            {context.next.label}
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          </button>
        ) : (
          <p className="text-style-body text-study-paper-ink/60">End of {bookLabel}.</p>
        )}
      </nav>
    )
  }

  return (
    <div className="mt-8 grid gap-3 border-t border-study-paper-ink/20 pt-5">
      {autoExtend ? <div ref={sentinelRef} aria-hidden="true" /> : null}
      {canExtend && context.nextWithinBook ? (
        <button type="button" className={mergeClassNames(pageButtonClasses, 'justify-self-start')} disabled={loading} onClick={onExtend}>
          {loading ? 'Loading…' : `Continue reading · ${context.nextWithinBook.label}`}
        </button>
      ) : context.next ? (
        <button type="button" className={mergeClassNames(pageButtonClasses, 'justify-self-start')} onClick={() => onNavigate(context.next!.address, context.next!.label)}>
          Continue to {context.next.label}
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        </button>
      ) : (
        <p className="text-style-body text-study-paper-ink/60">End of {bookLabel}.</p>
      )}
    </div>
  )
}
