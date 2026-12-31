import { BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, DocumentPlusIcon, MapPinIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

import type { Reference } from '../../../domain/corpus'
import {
  journeyCountsLabel,
  journeyReadable,
  type JourneyEra,
  type JourneyNotOnMapEntry,
  type JourneyPlace,
  type JourneyReadable,
  type JourneyStop,
} from '../../../domain/journey'
import { fetchPassage } from '../../../resources/corpus-api'
import { preferredEditions } from '../../../resources/journey-api'
import type { JourneyOrder } from '../../../screens/app-routes'
import { mergeClassNames } from '../../merge-class-names'
import { BackChip, Button, CappedList, Disclosure, IconButton, SegmentedControl, Toggle } from '../../primitives'
import {
  JOURNEY_BOOK_PILL_FOLD,
  derivePlaceGroups,
  formatSimplifiedSubStopNote,
  journeyBookPillCount,
  journeyCanSimplify,
  journeyHasLines,
  journeyStopRoute,
  journeyTripsPhrase,
  partitionJourneyBookPills,
  resolveDefaultJourneyGraphMode,
  resolveDefaultJourneyViewMode,
  simplifyJourneyGraph,
  spatialGranularity,
  visibleJourneyBooks,
  type DerivedPlaceGroup,
  type EnrichedJourneyStop,
  type EnrichedJourneyView,
  type JourneyBookOption,
  type JourneyGraphMode,
  type JourneyPresenceFilter,
  type JourneyRouteLeg,
  type JourneyStopAnnotation,
  type JourneyStopRoute,
  type JourneyViewMode,
  type SimplifiedJourneyGraph,
} from './journey-map'
import { quotedPassage } from './PassagePreviewPopup'
import { preferences } from '../../../preferences.ts'

// The stops of a journey, in order: the structured equivalent of the numbered markers and
// lines on the map. Docked beside the map (about 360px wide) it scrolls inside itself, so its
// header and "Read these in order" stay in view. In a phone's bottom sheet it scrolls as one
// with the sheet, and a chosen stop's row comes to the top, so the sheet's peek shows that
// stop and its passage, with Read and ‹ › pinned at the foot of the peek, rather than only the
// header.
//
// Choosing a row selects that stop (the map selects and frames it too) and opens the row in
// place, with the passage's first lines, Read, About <place>, how often the road into and out
// of it is travelled, and ‹ › to walk on to the stop before or after. The list never gives way
// to a detail view. Rows use a roving tabindex: Up/Down, Home/End move between stops, Enter or
// Space chooses one.

export interface JourneyPanelProperties {
  journey: EnrichedJourneyView | null
  selectedStop: number | null
  // Selecting the open row again closes it (null).
  onSelectStop: (stop: number | null) => void
  onRead: (passage: JourneyReadable) => void
  onReadAll: () => void
  onOpenPlace: (place: JourneyPlace) => void
  showLines: boolean
  onShowLinesChange: (show: boolean) => void
  // Simplified forward route vs full graph mode in Stops view.
  graphMode?: JourneyGraphMode
  canSimplify?: boolean
  onGraphModeChange?: (mode: JourneyGraphMode) => void
  // Entity view mode: unique Places grouped with mention counts, or chronological/reading Stops.
  viewMode?: JourneyViewMode
  onViewModeChange?: (mode: JourneyViewMode) => void
  // Multi-book anthology selector (shown only when 2+ books exist).
  books?: readonly JourneyBookOption[]
  selectedBookId?: string | null
  onSelectBook?: (bookId: string | null) => void
  // Presence filter when both likely-present and mentioned-only stops exist.
  presenceFilter?: JourneyPresenceFilter
  onPresenceFilterChange?: (filter: JourneyPresenceFilter) => void
  presenceCounts?: { present: number; mentioned: number; total: number; hasSplit: boolean }
  // One-click "Save as journey note" for curating/editing an auto-derived journey.
  onSaveAsNote?: () => void
  savingNote?: boolean
  // Sub-view for "About <place>" kept inside JourneyPanel so returning restores the list intact.
  placeSubView?: { place: JourneyPlace; content: ReactNode; onBack: () => void } | null
  // The time the source belongs to when its stops carry no date of their own, said with where
  // it comes from.
  era?: JourneyEra | null
  // What the panel says when nothing dates the source: its years are unknown, so the map keeps the year it shows.
  unknownYears?: string | null
  order: JourneyOrder
  onOrderChange: (order: JourneyOrder) => void
  // "Clear map" (✕) in the panel's own header. A container with its own close control (the
  // atlas's floating card) leaves it out and clears the map from that control instead.
  onClear?: () => void
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  // Opens a person, group, or Note listed under "Not on the map".
  onOpenItem?: (entry: JourneyNotOnMapEntry) => void
  // The edition each book's preview lines are read from (book id → edition id). Without
  // one, an installed English edition is used when there is one.
  previewEditions?: Readonly<Record<string, string>>
  // The title to show while the journey is still loading.
  title?: string
  // Docked beside the map (the default) or in a phone's bottom sheet.
  layout?: 'beside' | 'sheet'
  className?: string
}

const LINES_STORAGE_KEY = 'minnex-study-journey-lines'
const LEGACY_LINES_STORAGE_KEY = 'memex-study-journey-lines'
const NO_STOPS: readonly EnrichedJourneyStop[] = []
// Room kept between an open stop and the edges of the list it is scrolled into view in.
const REVEAL_MARGIN_PX = 4
// How long an open stop keeps itself in view while its passage arrives and the row grows.
const ROW_SETTLE_MS = 2000

function readStoredLines(): boolean {
  try {
    const stored = preferences.getItem(LINES_STORAGE_KEY) ?? preferences.getItem(LEGACY_LINES_STORAGE_KEY)
    return stored !== '0'
  } catch {
    return true
  }
}

// Whether the lines between stops are shown: on by default, remembered on this device.
export function useJourneyLinesPreference(): [boolean, (show: boolean) => void] {
  const [showLines, setShowLines] = useState(() => (typeof window === 'undefined' ? true : readStoredLines()))
  const change = useCallback((show: boolean) => {
    setShowLines(show)
    try {
      preferences.setItem(LINES_STORAGE_KEY, show ? '1' : '0')
    } catch {
      // Storage unavailable: the choice still holds for this visit.
    }
  }, [])
  return [showLines, change]
}

const PREVIEW_CHARACTER_LIMIT = 220
// Address-keyed preview lines. null = read, but there is no text to show.
const previewCache = new Map<string, string | null>()

function trimPreview(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= PREVIEW_CHARACTER_LIMIT) return collapsed
  const cut = collapsed.slice(0, PREVIEW_CHARACTER_LIMIT)
  const lastSpace = cut.lastIndexOf(' ')
  return `${cut.slice(0, lastSpace > 80 ? lastSpace : PREVIEW_CHARACTER_LIMIT).trimEnd()}…`
}

async function loadPreview(reference: Reference, chosenEditionId: string | null): Promise<string | null> {
  const editionId = chosenEditionId || (await preferredEditions()).get(reference.workId)
  if (!editionId) return null
  const cacheKey = `${reference.corpusId}|${editionId}|${reference.start}|${reference.end}`
  if (previewCache.has(cacheKey)) return previewCache.get(cacheKey) ?? null
  const range = reference.end && reference.end !== reference.start ? { range: reference.end } : undefined
  const passage = await fetchPassage(reference.corpusId, [editionId], reference.start, range)
  const units = passage.editions.find((edition) => edition.editionId === editionId)?.units ?? passage.editions[0]?.units ?? []
  const text = units.map((unit) => unit.text).join(' ').trim()
  const preview = text.length > 0 ? trimPreview(text) : null
  previewCache.set(cacheKey, preview)
  return preview
}

// The first lines of a stop's passage, read from the installed text. Nothing is shown when
// no edition of that book is installed or the text cannot be read.
function usePassagePreview(reference: Reference | null, editionId: string | null): { text: string | null; loading: boolean } {
  const key = reference ? `${reference.corpusId}|${editionId ?? ''}|${reference.start}|${reference.end}` : null
  const [state, setState] = useState<{ key: string | null; text: string | null; loading: boolean }>({ key: null, text: null, loading: false })
  useEffect(() => {
    if (!key || !reference) {
      setState({ key, text: null, loading: false })
      return
    }
    let current = true
    setState({ key, text: null, loading: true })
    loadPreview(reference, editionId)
      .then((preview) => {
        if (current) setState({ key, text: preview, loading: false })
      })
      .catch(() => {
        // Not kept: a passing failure may succeed the next time the row opens.
        if (current) setState({ key, text: null, loading: false })
      })
    return () => {
      current = false
    }
    // `key` captures every input that changes the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state.key === key ? { text: state.text, loading: state.loading } : { text: null, loading: Boolean(key) }
}

function sharedMarkerLine(stop: JourneyStop): string | null {
  const others = stop.sharesMarkerWith ?? []
  if (others.length === 0) return null
  if (others.length === 1) return `Same spot as stop ${others[0]}`
  const last = others[others.length - 1]
  return `Same spot as stops ${others.slice(0, -1).join(', ')} and ${last}`
}

function subStopNote(annotation: JourneyStopAnnotation, stop: EnrichedJourneyStop): string | null {
  const anchorLower = annotation.anchorName.trim().toLowerCase()
  const matchedContainer = annotation.matchedContainerName?.trim() || null
  const isContainerReason = annotation.subReason === 'container' || annotation.subReason === 'container-return'
  const stopPlaceName = (isContainerReason && matchedContainer)
    ? matchedContainer
    : stop.place?.name
      ?? (isContainerReason
        ? (stop.cluster.find((member) => spatialGranularity(member) >= 1)?.name ?? stop.cluster[0]?.name)
        : stop.cluster.find((member) => member.name.trim().toLowerCase() === anchorLower)?.name)
      ?? null
  return formatSimplifiedSubStopNote(annotation, stopPlaceName)
}

export function JourneyPanel({
  books,
  canSimplify,
  className,
  era = null,
  unknownYears = null,
  error,
  graphMode,
  journey,
  loading = false,
  onClear,
  onGraphModeChange,
  onOpenItem,
  onOpenPlace,
  onOrderChange,
  onPresenceFilterChange,
  onRead,
  onReadAll,
  onRetry,
  onSaveAsNote,
  onSelectBook,
  onSelectStop,
  onShowLinesChange,
  onViewModeChange,
  placeSubView = null,
  presenceCounts,
  presenceFilter = 'all',
  layout = 'beside',
  order,
  previewEditions,
  savingNote = false,
  selectedBookId = null,
  selectedStop,
  showLines,
  title,
  viewMode,
}: JourneyPanelProperties) {
  const inSheet = layout === 'sheet'
  const titleId = useId()
  const stops = journey?.stops ?? NO_STOPS
  const isEntityJourney = journey?.source.kind === 'entity'
  const effectiveViewMode: JourneyViewMode = viewMode ?? resolveDefaultJourneyViewMode(journey)
  const effectiveGraphMode: JourneyGraphMode = graphMode ?? resolveDefaultJourneyGraphMode(journey)
  const simplified: SimplifiedJourneyGraph | null = useMemo(
    () => (journey && effectiveViewMode === 'stops' ? simplifyJourneyGraph(journey) : null),
    [journey, effectiveViewMode],
  )
  const effectiveCanSimplify = canSimplify ?? journeyCanSimplify(journey)
  const useSimplified = effectiveViewMode === 'stops' && effectiveGraphMode === 'simplified' && simplified !== null
  const placeGroups = useMemo(() => (journey ? derivePlaceGroups(journey) : []), [journey])
  const [booksExpanded, setBooksExpanded] = useState(false)
  const bookResetKey = `${journey?.source.kind ?? ''}:${journey?.title ?? ''}:${presenceFilter}`
  useEffect(() => { setBooksExpanded(false) }, [bookResetKey])
  const hasPresentBooks = useMemo(() => (books ?? []).some((book) => book.presentCount > 0), [books])
  const displayedBooks = useMemo(
    () => visibleJourneyBooks(books ?? [], presenceFilter, selectedBookId),
    [books, presenceFilter, selectedBookId],
  )
  const partitionedBooks = useMemo(
    () => partitionJourneyBookPills(displayedBooks, selectedBookId, booksExpanded, JOURNEY_BOOK_PILL_FOLD),
    [displayedBooks, selectedBookId, booksExpanded],
  )
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  const selectedIndex = selectedStop === null ? -1 : stops.findIndex((stop) => stop.number === selectedStop)
  // The roving tabindex follows keyboard focus, not selection, so arrow keys can walk the
  // whole list without moving the map. It realigns to the selected row (or the first row)
  // whenever the selection or the stops change.
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex === -1 ? 0 : selectedIndex)
  useEffect(() => { setFocusedIndex(selectedIndex >= 0 ? selectedIndex : 0) }, [selectedIndex, stops])
  const rovingIndex = Math.min(focusedIndex, Math.max(stops.length - 1, 0))

  // A chosen stop's row and what opens under it (its passage, Read, ‹ ›) scroll into view, also
  // as the passage's text arrives and the row grows. One reached with ‹ › keeps focus on the
  // same step in the newly opened row (or on the row, at either end of the stops), and that
  // focused step stays in sight even when the open stop is taller than the list. In the phone's
  // sheet the row comes to the top, its Read and ‹ › pinned at the foot of the peek.
  const listReference = useRef<HTMLOListElement>(null)
  const stepFocus = useRef<'previous' | 'next' | null>(null)
  useEffect(() => {
    if (selectedIndex < 0) return
    const row = rowRefs.current[selectedIndex]
    const entry = row?.parentElement ?? null
    let observer: ResizeObserver | null = null
    let settled: number | null = null
    const following = new AbortController()
    const step = stepFocus.current
    if (step) {
      stepFocus.current = null
      const target = listReference.current?.querySelector<HTMLElement>(`[data-journey-step="${step}"]`) ?? rowRefs.current[selectedIndex]
      target?.focus({ preventScroll: true })
    }
    const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    if (row && inSheet) scrollToTop(row)
    else if (row && entry) {
      revealEntry(row, entry, focused())
      // Until the reader scrolls the list themselves, or the row has settled.
      const container = scrollingAncestor(entry)
      observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => revealEntry(row, entry, focused()))
      observer?.observe(entry)
      const stopFollowing = () => observer?.disconnect()
      container?.addEventListener('wheel', stopFollowing, { passive: true, signal: following.signal })
      container?.addEventListener('touchstart', stopFollowing, { passive: true, signal: following.signal })
      settled = window.setTimeout(stopFollowing, ROW_SETTLE_MS)
    }
    return () => {
      observer?.disconnect()
      following.abort()
      if (settled !== null) window.clearTimeout(settled)
    }
  }, [selectedIndex, inSheet])
  const stepTo = (stop: number, step: 'previous' | 'next') => {
    stepFocus.current = step
    onSelectStop(stop)
  }

  const focusIndex = (index: number) => {
    const clamped = Math.min(Math.max(index, 0), stops.length - 1)
    setFocusedIndex(clamped)
    rowRefs.current[clamped]?.focus()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLOListElement>) => {
    // Only the rows themselves move with the arrow keys; Read and About inside an open row
    // keep ordinary keyboard behaviour.
    if (!(event.target instanceof HTMLElement) || event.target.dataset.journeyStopRow !== 'true') return
    if (event.key === 'ArrowDown') { event.preventDefault(); focusIndex(rovingIndex + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusIndex(rovingIndex - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusIndex(0) }
    else if (event.key === 'End') { event.preventDefault(); focusIndex(stops.length - 1) }
  }

  const heading = journey?.title ?? title ?? 'Places on the map'
  const effectiveOrder = journey?.order ?? order
  const readableCount = journey ? new Set([...journey.stops, ...journey.notOnMap].map((entry) => entry.readItem).filter((item) => item !== null)).size : 0
  const firstUndatedIndex = effectiveOrder === 'time' ? stops.findIndex((stop) => stop.year === undefined) : -1
  const subtitle = journey
    ? [
        journeyCountsLabel(journey),
        journey.total > journey.itemCount ? `first ${journey.itemCount.toLocaleString('en-US')} of ${journey.total.toLocaleString('en-US')}` : null,
      ].filter(Boolean).join(' · ')
    : loading ? 'Finding the places…' : null

  // Escape first returns from the place sub-view, then folds the open stop; only another Escape
  // reaches whatever holds the panel (the atlas card clears the map on it).
  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (placeSubView) {
      event.preventDefault()
      placeSubView.onBack()
      return
    }
    if (selectedStop === null) return
    event.preventDefault()
    onSelectStop(null)
    rowRefs.current[selectedIndex]?.focus()
  }

  return (
    <section
      aria-labelledby={titleId}
      aria-busy={loading || undefined}
      onKeyDown={handlePanelKeyDown}
      className={mergeClassNames(inSheet ? 'flex w-full flex-col' : 'flex max-h-full min-h-0 w-full flex-col overflow-hidden', className)}
    >
      {placeSubView ? (
        <div className={mergeClassNames(inSheet ? 'flex w-full flex-col' : 'flex min-h-0 flex-1 flex-col overflow-hidden')}>
          <div className="shrink-0 border-b panel-divider px-3 py-2.5">
            <BackChip label={`Back to ${heading}`} onBack={placeSubView.onBack} />
          </div>
          <div className={inSheet ? undefined : 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}>
            {placeSubView.content}
          </div>
        </div>
      ) : null}

      <div hidden={Boolean(placeSubView)} className={mergeClassNames(placeSubView ? 'hidden' : inSheet ? 'flex w-full flex-col' : 'flex min-h-0 flex-1 flex-col overflow-hidden')}>
      <header className="grid gap-2 border-b panel-divider p-3">
        <div className="flex items-start gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 pt-2 text-style-section text-pretty break-words text-study-ink">{heading}</h2>
          {onClear ? (
            <IconButton label="Clear map" title="Clear map" onClick={onClear} className="-my-1 -mr-2 shrink-0">
              <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          ) : null}
        </div>
        {subtitle ? <p role="status" className="text-style-meta tabular-nums">{subtitle}</p> : null}
        {era ? (
          <p className="text-style-meta text-pretty">
            <span className="block text-study-text">{era.label}</span>
            <span className="block">{era.note}</span>
          </p>
        ) : null}
        {!era && unknownYears ? <p className="text-style-meta text-pretty">{unknownYears}</p> : null}
        {journey && journey.stops.length > 0 ? (
          <>
            {isEntityJourney && onViewModeChange ? (
              <SegmentedControl
                label="View as places or stops"
                value={effectiveViewMode}
                onChange={onViewModeChange}
                options={[
                  { value: 'places', label: `Places (${placeGroups.length.toLocaleString('en-US')})` },
                  { value: 'stops', label: `Stops (${stops.length.toLocaleString('en-US')})` },
                ]}
              />
            ) : null}
            {displayedBooks.length >= 2 && onSelectBook ? (
              <div
                role="group"
                aria-label="Filter by book"
                data-journey-book-filter="true"
                className="flex flex-wrap gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={selectedBookId === null}
                  onClick={() => onSelectBook(null)}
                  className={mergeClassNames(
                    'inline-flex min-h-7 items-center rounded-full px-2.5 py-0.5 text-style-meta font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-study-accent',
                    selectedBookId === null
                      ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                      : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5',
                  )}
                >
                  All books
                </button>
                {partitionedBooks.visible.map((book) => {
                  const active = selectedBookId === book.id
                  const count = journeyBookPillCount(book, presenceFilter, hasPresentBooks)
                  return (
                    <button
                      key={book.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectBook(book.id)}
                      className={mergeClassNames(
                        'inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 py-0.5 text-style-meta font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-study-accent',
                        active
                          ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                          : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5',
                      )}
                    >
                      <span>{book.label}</span>
                      <span className={active ? 'text-study-accent-text/80' : 'text-study-muted'}>{count.toLocaleString('en-US')}</span>
                    </button>
                  )
                })}
                {partitionedBooks.hiddenCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={false}
                    data-journey-book-overflow="true"
                    onClick={() => setBooksExpanded(true)}
                    className="inline-flex min-h-7 items-center rounded-full bg-study-surface px-2.5 py-0.5 text-style-meta font-medium tabular-nums text-study-muted inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    +{partitionedBooks.hiddenCount.toLocaleString('en-US')} more
                  </button>
                ) : booksExpanded && displayedBooks.length > JOURNEY_BOOK_PILL_FOLD ? (
                  <button
                    type="button"
                    aria-expanded={true}
                    data-journey-book-overflow="true"
                    onClick={() => setBooksExpanded(false)}
                    className="inline-flex min-h-7 items-center rounded-full bg-study-surface px-2.5 py-0.5 text-style-meta font-medium text-study-muted inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    Show less
                  </button>
                ) : null}
              </div>
            ) : null}
            {presenceCounts?.hasSplit && onPresenceFilterChange ? (
              <div role="group" aria-label="Filter mentions" className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={presenceFilter === 'present'}
                  onClick={() => onPresenceFilterChange('present')}
                  className={mergeClassNames(
                    'inline-flex min-h-7 items-center rounded-full px-2.5 py-0.5 text-style-meta font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-study-accent',
                    presenceFilter === 'present'
                      ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                      : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5',
                  )}
                >
                  Likely here ({presenceCounts.present.toLocaleString('en-US')})
                </button>
                <button
                  type="button"
                  aria-pressed={presenceFilter === 'all'}
                  onClick={() => onPresenceFilterChange('all')}
                  className={mergeClassNames(
                    'inline-flex min-h-7 items-center rounded-full px-2.5 py-0.5 text-style-meta font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-study-accent',
                    presenceFilter === 'all'
                      ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                      : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-ink/5',
                  )}
                >
                  All mentions ({presenceCounts.total.toLocaleString('en-US')})
                </button>
              </div>
            ) : null}
            {effectiveViewMode === 'stops' ? (
              journey.timeOrderAvailable ? (
                <SegmentedControl
                  label="Order of the stops"
                  value={effectiveOrder}
                  onChange={onOrderChange}
                  options={[
                    { value: 'source', label: journey.orderLabel },
                    { value: 'time', label: 'Time order' },
                  ]}
                />
              ) : (
                <p className="text-style-meta">{journey.orderLabel}</p>
              )
            ) : null}
            {journeyHasLines(journey) ? (
              <Toggle
                name="journey-lines"
                label="Lines"
                description="Arrows join each stop to the next"
                checked={effectiveViewMode === 'places' ? false : showLines}
                onChange={onShowLinesChange}
              />
            ) : null}
            {effectiveViewMode === 'stops' && showLines && effectiveCanSimplify && onGraphModeChange && simplified ? (
              <div className="grid gap-1" data-journey-graph-mode="true">
                <SegmentedControl
                  label="Route detail"
                  value={effectiveGraphMode}
                  onChange={onGraphModeChange}
                  options={[
                    { value: 'simplified', label: 'Simplified' },
                    { value: 'full', label: 'Full' },
                  ]}
                />
                <p className="text-style-meta text-pretty">
                  {effectiveGraphMode === 'simplified'
                    ? simplified.returnSummary
                      ? `Forward route · ${simplified.primaryCount.toLocaleString('en-US')} ${simplified.primaryCount === 1 ? 'map stop' : 'map stops'} + return to ${simplified.returnSummary.toName}`
                      : `Forward route · ${simplified.primaryCount.toLocaleString('en-US')} ${simplified.primaryCount === 1 ? 'map stop' : 'map stops'} (returns & nearby stops listed as 2a, 2b)`
                    : `Every passage and return leg (${stops.length.toLocaleString('en-US')} ${stops.length === 1 ? 'stop' : 'stops'})`}
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </header>

      <div className={inSheet ? undefined : 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}>
        {error ? (
          <div role="alert" className="m-3 grid gap-2 rounded-lg bg-study-warning/8 px-3 py-2 text-style-meta text-pretty text-study-warning-text">
            <p>{error}</p>
            {onRetry ? <Button size="compact" tone="secondary" className="justify-self-start" onClick={onRetry}>Try again</Button> : null}
          </div>
        ) : loading && !journey ? (
          <div aria-hidden="true" className="grid gap-1.5 p-3">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="flex items-center gap-2 px-2 py-1.5">
                <div className="size-6 shrink-0 animate-pulse rounded-full bg-study-ink/8 motion-reduce:animate-none" />
                <div className="h-4 flex-1 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
              </div>
            ))}
          </div>
        ) : journey ? (
          <>
            {journey.uncheckedCount > 0 ? (
              <div className="m-3 mb-0 grid gap-2 rounded-lg bg-study-warning/8 px-3 py-2 text-style-meta text-pretty text-study-warning-text">
                <p>
                  {journey.uncheckedCount === 1 ? 'One item' : `${journey.uncheckedCount.toLocaleString('en-US')} items`} could not be checked for a place.
                </p>
                {onRetry ? <Button size="compact" tone="secondary" className="justify-self-start" onClick={onRetry}>Try again</Button> : null}
              </div>
            ) : null}
            {stops.length === 0 ? (
              <p className="p-4 text-style-body text-pretty text-study-faint">
                {journey.itemCount === 0 ? 'There is nothing here to show on the map yet.' : 'None of these can be shown on the map.'}
              </p>
            ) : effectiveViewMode === 'places' ? (
              <ul aria-label="Places on the map" className="grid gap-0.5 p-2">
                {placeGroups.map((group) => (
                  <PlaceGroupRow
                    key={group.key}
                    group={group}
                    stops={stops}
                    selectedStop={selectedStop}
                    previewEditions={previewEditions}
                    onSelectStop={onSelectStop}
                    onRead={onRead}
                    onOpenPlace={onOpenPlace}
                  />
                ))}
              </ul>
            ) : (
              <ol ref={listReference} aria-label="Stops in order" onKeyDown={handleKeyDown} className="grid gap-0.5 p-2">
                {stops.map((stop, index) => {
                  const selected = stop.number === selectedStop
                  const detailsId = `${titleId}-stop-${stop.number}`
                  const ann = useSimplified ? simplified.annotationByStop.get(stop.number) : undefined
                  const isSubStop = Boolean(ann && !ann.isPrimary)
                  const displayLabel = ann ? ann.displayLabel : String(stop.number)
                  const subNote = ann && !ann.isPrimary ? subStopNote(ann, stop) : null
                  const sharedLine = useSimplified ? null : sharedMarkerLine(stop)
                  const hint = stop.place?.distinction ?? null
                  return (
                    <li key={stop.number}>
                      {index === firstUndatedIndex ? (
                        <p className="px-2 pt-3 pb-1 text-style-meta">No date</p>
                      ) : null}
                      <button
                        ref={(node) => { rowRefs.current[index] = node }}
                        type="button"
                        data-journey-stop-row="true"
                        data-journey-stop-tier={isSubStop ? 'sub' : 'primary'}
                        tabIndex={index === rovingIndex ? 0 : -1}
                        aria-expanded={selected}
                        aria-controls={selected ? detailsId : undefined}
                        onFocus={() => setFocusedIndex(index)}
                        onClick={() => onSelectStop(selected ? null : stop.number)}
                        className={mergeClassNames(
                          'flex min-h-11 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                          selected ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/20' : 'text-study-text hover:bg-study-ink/5 hover:text-study-ink',
                        )}
                      >
                        {isSubStop ? (
                          <span
                            aria-hidden="true"
                            className={mergeClassNames(
                              'mt-1 flex h-5 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] leading-none font-medium tabular-nums inset-ring',
                              selected
                                ? 'bg-study-accent/15 text-study-accent-text inset-ring-study-accent/30'
                                : 'bg-study-surface text-study-muted inset-ring-study-ink/15',
                            )}
                          >
                            {displayLabel}
                          </span>
                        ) : (
                          /* Primary stops wear the same crisp terracotta-ink disc as the map. */
                          <span
                            aria-hidden="true"
                            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-study-accent/25 text-style-meta font-medium tabular-nums text-study-accent-text inset-ring inset-ring-study-accent/40"
                          >
                            {displayLabel}
                          </span>
                        )}
                        <span className="sr-only">Stop {displayLabel}:</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-style-body text-pretty break-words">{stop.label}</span>
                          {stop.detail ? <span className="block text-style-meta text-pretty break-words">{stop.detail}</span> : null}
                          {hint ? <span className="block text-style-meta">{hint}</span> : null}
                          {/* The map rings these stops' discs: an area, river, or realm, not one spot. */}
                          {stop.place?.precision === 'approximate' ? <span className="block text-style-meta">Approximate location</span> : null}
                          {/* Each of these places is a disc with this stop's number on the map. */}
                          {!stop.place && stop.cluster.length > 0 ? <span className="block text-style-meta">Mentions several places</span> : null}
                          {stop.yearLabel ? <span className="block text-style-meta tabular-nums">{stop.yearLabel}</span> : null}
                          {subNote ? <span className="block text-style-meta">{subNote}</span> : null}
                          {sharedLine ? <span className="block text-style-meta">{sharedLine}</span> : null}
                        </span>
                      </button>
                      {selected ? (
                        <StopDetails
                          id={detailsId}
                          short={inSheet}
                          stop={stop}
                          route={journeyStopRoute(journey, stop.number, { graphMode: effectiveGraphMode })}
                          annotationByStop={useSimplified ? simplified.annotationByStop : undefined}
                          editionId={stop.reference ? previewEditions?.[stop.reference.corpusId] || stop.reference.editionId || null : null}
                          onRead={onRead}
                          onOpenPlace={onOpenPlace}
                          onStep={stepTo}
                        />
                      ) : null}
                    </li>
                  )
                })}
              </ol>
            )}
            {journey.notOnMap.length > 0 ? (
              <Disclosure heading="Not on the map" count={journey.notOnMap.length} storageKey="journey-not-on-map" className="border-t panel-divider">
                <CappedList
                  items={journey.notOnMap}
                  itemsLabel="items"
                  className="gap-1"
                  renderItem={(entry) => <NotOnMapRow key={entry.itemIndex} entry={entry} onRead={onRead} onOpenItem={onOpenItem} />}
                />
              </Disclosure>
            ) : null}
            {journey.otherPlaces.length > 0 ? (
              <Disclosure heading="Other places in these passages" count={journey.otherPlaces.length} storageKey="journey-other-places" className="border-t panel-divider">
                <CappedList
                  items={journey.otherPlaces}
                  itemsLabel="places"
                  className="gap-1"
                  renderItem={(place) => (
                    <button
                      key={place.id}
                      type="button"
                      onClick={() => onOpenPlace(place)}
                      aria-label={`About ${place.name}`}
                      className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {place.name}
                        {place.distinction ? <span className="text-study-faint"> · {place.distinction}</span> : null}
                      </span>
                    </button>
                  )}
                />
              </Disclosure>
            ) : null}
          </>
        ) : null}
      </div>

      {journey && (readableCount > 0 || (onSaveAsNote && stops.length > 0)) ? (
        <footer className="grid gap-2 border-t panel-divider p-3">
          {onSaveAsNote && stops.length > 0 ? (
            <Button tone="secondary" className="w-full" disabled={savingNote} onClick={onSaveAsNote}>
              <DocumentPlusIcon aria-hidden="true" className="size-4 fill-current" />
              {savingNote ? 'Saving note…' : 'Save as journey note'}
            </Button>
          ) : null}
          {readableCount > 0 ? (
            <Button tone="secondary" className="w-full" onClick={onReadAll}>
              <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
              Read these in order
            </Button>
          ) : null}
        </footer>
      ) : null}
      </div>
    </section>
  )
}

// The nearest ancestor that scrolls the list (the docked card's list, or the bottom sheet).
function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  let container = element.parentElement
  while (container && !(container.scrollHeight > container.clientHeight && /(auto|scroll)/.test(window.getComputedStyle(container).overflowY))) {
    container = container.parentElement
  }
  return container
}

// Brings a row to the top of whatever scrolls it (the bottom sheet), leaving the page alone.
function scrollToTop(row: HTMLElement) {
  const container = scrollingAncestor(row)
  if (!container) return
  container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - 4
}

// Scrolls the list as little as it takes to show an open stop whole (`entry`: the row with its
// passage, Read and ‹ › under it), never so far that the row's own top leaves the view, except
// to keep keyboard focus inside the stop (`focused`, a ‹ › step at the foot of a stop taller
// than the list) in sight.
function revealEntry(row: HTMLElement, entry: HTMLElement, focused: HTMLElement | null) {
  const container = scrollingAncestor(entry)
  if (!container) return
  const view = container.getBoundingClientRect()
  const top = view.top + REVEAL_MARGIN_PX
  const bottom = view.bottom - REVEAL_MARGIN_PX
  const rowTop = row.getBoundingClientRect().top
  const entryBottom = entry.getBoundingClientRect().bottom
  let shift = 0
  if (rowTop < top) shift = rowTop - top
  else if (entryBottom > bottom) shift = Math.min(entryBottom - bottom, rowTop - top)
  if (focused && focused !== row && entry.contains(focused)) {
    const box = focused.getBoundingClientRect()
    if (box.bottom - shift > bottom) shift = box.bottom - bottom
    if (box.top - shift < top) shift = box.top - top
  }
  if (shift !== 0) container.scrollTop += shift
}

interface StopDetailsProperties {
  id: string
  stop: EnrichedJourneyStop
  // The stops before and after, and the roads into and out of this one.
  route: JourneyStopRoute | null
  annotationByStop?: ReadonlyMap<number, JourneyStopAnnotation>
  editionId: string | null
  onRead: (passage: JourneyReadable) => void
  onOpenPlace: (place: JourneyPlace) => void
  onStep: (stop: number, step: 'previous' | 'next') => void
  // In the phone's sheet the passage keeps to its first three lines (Read opens all of it), and
  // Read and ‹ › stay pinned in one row at the foot of the sheet's peek, clear of the time bar
  // below the sheet, while the rest of the stop scrolls under them.
  short?: boolean
}

function PlaceGroupRow({
  group,
  onOpenPlace,
  onRead,
  onSelectStop,
  previewEditions,
  selectedStop,
  stops,
}: {
  group: DerivedPlaceGroup
  stops: readonly EnrichedJourneyStop[]
  selectedStop: number | null
  previewEditions?: Readonly<Record<string, string>>
  onSelectStop: (stop: number | null) => void
  onRead: (passage: JourneyReadable) => void
  onOpenPlace: (place: JourneyPlace) => void
}) {
  const activeStopNumber = selectedStop !== null && group.stopNumbers.includes(selectedStop) ? selectedStop : null
  const expanded = activeStopNumber !== null
  const activeStop = activeStopNumber !== null ? stops[activeStopNumber - 1] ?? null : stops[group.firstStopNumber - 1] ?? null
  const readable = activeStop ? journeyReadable(activeStop) : null
  const editionId = activeStop?.reference ? previewEditions?.[activeStop.reference.corpusId] || activeStop.reference.editionId || null : null
  const serverExcerpt = activeStop?.excerpt?.trim() || null
  const fetchedPreview = usePassagePreview(expanded && !serverExcerpt ? activeStop?.reference ?? null : null, editionId)
  const previewText = serverExcerpt ?? fetchedPreview.text
  const countLine = group.presentCount > 0 && group.presentCount < group.totalCount
    ? `${group.presentCount.toLocaleString('en-US')} likely here · ${group.totalCount.toLocaleString('en-US')} mentions`
    : `${group.totalCount.toLocaleString('en-US')} ${group.totalCount === 1 ? 'mention' : 'mentions'}`

  return (
    <li>
      <button
        type="button"
        data-journey-place-row="true"
        aria-expanded={expanded}
        onClick={() => onSelectStop(expanded ? null : group.firstStopNumber)}
        className={mergeClassNames(
          'flex min-h-11 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
          expanded ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/20' : 'text-study-text hover:bg-study-ink/5 hover:text-study-ink',
        )}
      >
        <span
          aria-hidden="true"
          className={mergeClassNames(
            'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-style-meta font-medium tabular-nums',
            group.precision === 'approximate'
              ? 'bg-study-surface text-study-muted ring-1 ring-study-ink/25 ring-offset-1 ring-offset-study-elevated'
              : 'bg-study-accent/20 text-study-accent-text inset-ring inset-ring-study-accent/35',
          )}
        >
          {group.totalCount}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-style-body text-pretty break-words">
            <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-faint" />
            <span className="min-w-0 flex-1">{group.label}</span>
          </span>
          <span className="block text-style-meta tabular-nums">{countLine}</span>
          {group.precision === 'approximate' ? <span className="block text-style-meta">Approximate location</span> : null}
        </span>
      </button>
      {expanded && activeStop ? (
        <div className="grid gap-2 pt-1 pr-2 pb-3 pl-10">
          {!serverExcerpt && fetchedPreview.loading ? (
            <div aria-hidden="true" className="grid gap-1">
              <div className="h-3.5 w-full animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
              <div className="h-3.5 w-2/3 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
            </div>
          ) : previewText ? (
            <p className="text-style-body text-pretty text-study-text">{quotedPassage(previewText)}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {readable ? (
              <Button size="compact" tone="secondary" onClick={() => onRead(readable)}>
                <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
                Read
              </Button>
            ) : null}
            {group.place ? (
              <Button size="compact" tone="ghost" onClick={() => { if (group.place) onOpenPlace(group.place) }}>
                About {group.place.name}
              </Button>
            ) : null}
          </div>
          {group.stopNumbers.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-style-meta">Passages:</span>
              {group.stopNumbers.slice(0, 8).map((num) => {
                const candidate = stops[num - 1]
                const isCurrent = num === activeStopNumber
                return (
                  <button
                    key={num}
                    type="button"
                    aria-pressed={isCurrent}
                    onClick={() => onSelectStop(num)}
                    className={mergeClassNames(
                      'rounded px-1.5 py-0.5 text-style-meta tabular-nums focus-visible:outline-2 focus-visible:outline-study-accent',
                      isCurrent ? 'bg-study-accent-soft font-medium text-study-accent-text' : 'bg-study-surface text-study-muted hover:text-study-ink',
                    )}
                  >
                    {candidate?.reference?.displayAddress ?? `#${num}`}
                  </button>
                )
              })}
              {group.stopNumbers.length > 8 ? <span className="text-style-meta">+{group.stopNumbers.length - 8} more</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

function StopDetails({ annotationByStop, editionId, id, onOpenPlace, onRead, onStep, route, short = false, stop }: StopDetailsProperties) {
  const noPassageId = useId()
  const readable = journeyReadable(stop)
  const serverExcerpt = stop.excerpt?.trim() || null
  const fetchedPreview = usePassagePreview(serverExcerpt ? null : stop.reference, editionId)
  const preview = serverExcerpt ? { text: serverExcerpt, loading: false } : fetchedPreview
  const actionsReference = useRef<HTMLDivElement>(null)
  const legs = route?.legs.filter((leg) => leg.trips > 1) ?? []
  const read = (
    <Button
      size="compact"
      tone="secondary"
      disabled={!readable}
      aria-describedby={readable ? undefined : noPassageId}
      onClick={() => { if (readable) onRead(readable) }}
      className="shrink-0"
    >
      <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
      Read
    </Button>
  )
  const about = stop.place ? (
    <Button size="compact" tone="ghost" onClick={() => { if (stop.place) onOpenPlace(stop.place) }}>
      About {stop.place.name}
    </Button>
  ) : null
  const steps = route && (route.previous || route.next) ? <StopSteps route={route} annotationByStop={annotationByStop} onStep={onStep} /> : null

  // In the sheet, something focused under the pinned Read and ‹ › (About, from the keyboard)
  // scrolls up clear of them.
  const keepClearOfActions = (event: ReactFocusEvent<HTMLDivElement>) => {
    const actions = actionsReference.current
    if (!actions || !(event.target instanceof HTMLElement) || actions.contains(event.target)) return
    const covered = event.target.getBoundingClientRect().bottom - actions.getBoundingClientRect().top + REVEAL_MARGIN_PX
    const container = scrollingAncestor(event.currentTarget)
    if (container && covered > 0) container.scrollTop += covered
  }

  return (
    <div id={id} onFocus={short ? keepClearOfActions : undefined} className={mergeClassNames('grid gap-2 pt-1 pr-2 pl-10', short ? 'pb-0' : 'pb-3')}>
      {preview.loading ? (
        <div aria-hidden="true" className="grid gap-1">
          <div className="h-3.5 w-full animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
        </div>
      ) : preview.text ? (
        <p className={mergeClassNames('text-style-body text-pretty text-study-text', short && 'line-clamp-3')}>{quotedPassage(preview.text)}</p>
      ) : null}
      {short ? (about ? <div className="flex flex-wrap gap-2">{about}</div> : null) : <div className="flex flex-wrap gap-2">{read}{about}</div>}
      {readable ? null : <p id={noPassageId} className="text-style-meta">No passage for this stop</p>}
      {stop.cluster.length > 0 ? (
        <div className="grid gap-1">
          <p className="text-style-meta text-pretty">This passage names {stop.cluster.length} places:</p>
          <ul className="flex flex-wrap gap-1">
            {stop.cluster.map((member) => (
              <li key={member.id}>
                <Button size="compact" tone="ghost" onClick={() => onOpenPlace(member)}>
                  About {member.name}
                  {member.distinction ? <span className="sr-only"> ({member.distinction})</span> : null}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {short ? (
        <>
          {legs.length > 0 ? <StopLegs legs={legs} /> : null}
          <div ref={actionsReference} className="sticky bottom-0 -mr-2 -ml-10 flex items-center gap-1 border-t panel-divider bg-study-elevated pt-2 pr-1 pb-3 pl-2">
            {read}
            {steps ? <div className="min-w-0 flex-1">{steps}</div> : null}
          </div>
        </>
      ) : legs.length > 0 || steps ? (
        <div className="grid gap-1">
          {legs.length > 0 ? <StopLegs legs={legs} /> : null}
          {steps}
        </div>
      ) : null}
    </div>
  )
}

// How often the roads the map draws into and out of the stop are travelled, for those travelled
// more than once (and how often against the way the road is named).
function StopLegs({ legs }: { legs: readonly JourneyRouteLeg[] }) {
  return (
    <div className="grid gap-1">
      {legs.map((leg) => (
        <p key={leg.name} className="text-style-meta text-pretty">
          {leg.name} · {journeyTripsPhrase(leg.trips, leg.otherWay)}
        </p>
      ))}
    </div>
  )
}

// ‹ › to the stop before and after.
function StopSteps({ annotationByStop, onStep, route }: {
  route: JourneyStopRoute
  annotationByStop?: ReadonlyMap<number, JourneyStopAnnotation>
  onStep: (stop: number, step: 'previous' | 'next') => void
}) {
  const previousLabel = route.previous
    ? annotationByStop?.get(route.previous.stop)?.displayLabel ?? String(route.previous.stop)
    : null
  const nextLabel = route.next
    ? annotationByStop?.get(route.next.stop)?.displayLabel ?? String(route.next.stop)
    : null
  return (
    // The stop before on the left, the stop after on the right, each name cut short rather than
    // wrapping, so the pair stays one row in the narrow card.
    <div role="group" aria-label="Walk the stops" className="grid grid-cols-2 gap-1">
      {route.previous && previousLabel ? (
        <Button
          size="compact"
          tone="ghost"
          data-journey-step="previous"
          aria-label={`Previous stop: ${previousLabel}, ${route.previous.name}`}
          onClick={() => { if (route.previous) onStep(route.previous.stop, 'previous') }}
          className="w-full min-w-0"
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          <span className="min-w-0 flex-1 truncate text-left">{previousLabel} · {route.previous.name}</span>
        </Button>
      ) : null}
      {route.next && nextLabel ? (
        <Button
          size="compact"
          tone="ghost"
          data-journey-step="next"
          aria-label={`Next stop: ${nextLabel}, ${route.next.name}`}
          onClick={() => { if (route.next) onStep(route.next.stop, 'next') }}
          className="col-start-2 w-full min-w-0"
        >
          <span className="min-w-0 flex-1 truncate text-right">{nextLabel} · {route.next.name}</span>
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        </Button>
      ) : null}
    </div>
  )
}

interface NotOnMapRowProperties {
  entry: JourneyNotOnMapEntry
  onRead: (passage: JourneyReadable) => void
  onOpenItem?: (entry: JourneyNotOnMapEntry) => void
}

function NotOnMapRow({ entry, onOpenItem, onRead }: NotOnMapRowProperties) {
  const readable = journeyReadable(entry)
  const openable = !readable && onOpenItem && (entry.target?.kind === 'entity' || entry.target?.kind === 'note' || entry.target?.kind === 'feature')
  return (
    <div className="flex min-h-11 items-center gap-2">
      <span className="min-w-0 flex-1">
        <span className="block text-style-body text-pretty break-words text-study-text">{entry.label}</span>
        {entry.unchecked ? <span className="block text-style-meta text-study-warning-text">Could not be checked</span> : null}
      </span>
      {readable ? (
        <Button size="compact" tone="ghost" className="shrink-0" aria-label={`Read ${entry.label}`} onClick={() => onRead(readable)}>
          Read
        </Button>
      ) : openable ? (
        <Button size="compact" tone="ghost" className="shrink-0" aria-label={`Open ${entry.label}`} onClick={() => onOpenItem?.(entry)}>
          Open
        </Button>
      ) : null}
    </div>
  )
}

export interface JourneyStopsTableProperties {
  journey: EnrichedJourneyView
  selectedStop: number | null
  // A stop's name: selects that stop and shows it on the map.
  onSelectStop: (stop: number) => void
  graphMode?: JourneyGraphMode
}

// The stops as a table in the atlas's List: the structured equivalent of the numbered markers,
// with each stop's places and date. The stop's name is the row's one action.
export function JourneyStopsTable({ graphMode, journey, onSelectStop, selectedStop }: JourneyStopsTableProperties) {
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  const stops = journey.stops
  const effectiveGraphMode: JourneyGraphMode = graphMode ?? resolveDefaultJourneyGraphMode(journey)
  const simplified = useMemo(
    () => (effectiveGraphMode === 'simplified' ? simplifyJourneyGraph(journey) : null),
    [journey, effectiveGraphMode],
  )
  const selectedIndex = selectedStop === null ? -1 : stops.findIndex((stop) => stop.number === selectedStop)
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex === -1 ? 0 : selectedIndex)
  useEffect(() => { setFocusedIndex(selectedIndex >= 0 ? selectedIndex : 0) }, [selectedIndex, stops])
  const rovingIndex = Math.min(focusedIndex, Math.max(stops.length - 1, 0))
  const dated = stops.some((stop) => stop.yearLabel)

  const focusIndex = (index: number) => {
    const clamped = Math.min(Math.max(index, 0), stops.length - 1)
    setFocusedIndex(clamped)
    rowRefs.current[clamped]?.focus()
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusIndex(rovingIndex + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusIndex(rovingIndex - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusIndex(0) }
    else if (event.key === 'End') { event.preventDefault(); focusIndex(stops.length - 1) }
  }

  if (stops.length === 0) {
    return <p className="text-style-body text-pretty text-study-faint">None of these can be shown on the map.</p>
  }
  return (
    <div className="overflow-x-auto">
      <table className="mt-3 w-full min-w-max text-left">
        <caption className="sr-only">
          {journey.title}: every stop in {journey.order === 'time' ? 'time order' : journey.orderLabel.toLowerCase()}. Choosing one shows it on the map.
        </caption>
        <thead>
          <tr className="border-b panel-divider text-style-body text-study-muted">
            <th scope="col" className="py-2 pr-3 whitespace-nowrap">Stop</th>
            <th scope="col" className="py-2 pr-3 whitespace-nowrap">Passage or place</th>
            <th scope="col" className="py-2 pr-3 whitespace-nowrap">Places</th>
            {dated ? <th scope="col" className="py-2 pr-3 whitespace-nowrap">When</th> : null}
          </tr>
        </thead>
        <tbody onKeyDown={handleKeyDown} className="divide-y divide-study-ink/8">
          {stops.map((stop, index) => {
            const ann = simplified?.annotationByStop.get(stop.number)
            const isSubStop = Boolean(ann && !ann.isPrimary)
            const displayLabel = ann ? ann.displayLabel : String(stop.number)
            const subNote = ann && !ann.isPrimary ? subStopNote(ann, stop) : null
            return (
              <tr
                key={stop.number}
                aria-selected={stop.number === selectedStop}
                className={stop.number === selectedStop ? 'bg-study-accent-soft' : index % 2 === 1 ? 'bg-study-ink/2' : undefined}
              >
                <td className={mergeClassNames('py-2 pr-3 text-style-body tabular-nums', isSubStop ? 'text-study-muted' : 'text-study-text')}>
                  {displayLabel}
                </td>
                <td className="py-1 pr-3">
                  <button
                    ref={(node) => { rowRefs.current[index] = node }}
                    type="button"
                    tabIndex={index === rovingIndex ? 0 : -1}
                    aria-label={`Stop ${displayLabel}, ${stop.label} — show on the map`}
                    onFocus={() => setFocusedIndex(index)}
                    onClick={() => onSelectStop(stop.number)}
                    className="flex min-h-11 w-full items-center rounded-sm text-left text-style-body text-study-ink underline decoration-study-ink/20 underline-offset-2 hover:decoration-study-ink/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {stop.label}
                  </button>
                </td>
                <td className="py-2 pr-3 text-style-body text-study-text">
                  <span>
                    {stop.place
                      ? `${stop.place.name}${stop.place.distinction ? ` (${stop.place.distinction})` : ''}`
                      : stop.cluster.map((member) => member.name).join(', ')}
                  </span>
                  {subNote ? <span className="block text-style-meta text-study-muted">{subNote}</span> : null}
                </td>
                {dated ? <td className="py-2 pr-3 text-style-body tabular-nums text-study-text">{stop.yearLabel ?? 'No date'}</td> : null}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
