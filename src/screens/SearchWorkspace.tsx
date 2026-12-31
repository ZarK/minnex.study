import { ArrowPathIcon, BookOpenIcon, ClockIcon, ExclamationTriangleIcon, MagnifyingGlassIcon, MapPinIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ApplicationShell } from '../components/layout'
import { focusOpenedHeading } from '../components/layout/arrival-focus'
import { mapFirst } from '../components/layout/global-search-options'
import { useShell } from '../components/layout/shell-context'
import { AddToNoteButton } from '../components/notes/AddToNoteButton'
import { CAPTURE_SET_LIMIT } from '../components/notes/capture'
import { Button, SegmentedControl } from '../components/primitives'
import { editionChipLabel } from '../components/study/edition-chip-label'
import { searchBanner, searchMapBanner, type SearchBanner } from '../components/study/search-banner'
import {
  SEARCH_GROUP_LIMIT,
  SEARCH_PAGE_SIZE,
  SEARCH_RESTORE_LIMIT,
  passageMetaLine,
  resolveSearchBook,
  searchCaptureHeading,
  searchCaptureLabel,
  searchCountLine,
  searchFilterRecovery,
  searchItemNumber,
  searchKindChips,
  searchResultCount,
  searchShownLine,
  showSearchBookMenu,
  type SearchKindChoice,
} from '../components/study/search-page'
import { SearchLineageGroup, lineageFoundCount, useLineageFound } from '../components/study/SearchLineageGroup'
import { SearchEntityCard, SearchMapCard, SearchNoteRow, SearchPassageRow } from '../components/study/SearchResultRow'
import { useAnchorsByCorpus } from '../components/study/use-anchors-by-corpus'
import type { AppendNoteItem, NoteOrigin } from '../domain/notes'
import { searchResultNoteItem, searchResultObject, type SearchCounts, type SearchKindFilter, type SearchResponse, type SearchResult } from '../domain/search'
import { useCorpora } from '../resources/corpus-api'
import { retryMapSearch, search, useSearch, type UseSearchResult } from '../resources/search-api'
import { SOURCE_ITEM_LIMIT } from '../resources/source-references'
import { readViewState, writeViewState } from './view-state'
import type { WorkspaceProperties } from './workspace-contract'

// The search results page (#/search?q=&kind=&book=). The one search field in the rail holds
// the query; this page shows what it found, grouped: people & places first, then what is on
// the world map (each opens the atlas in its own time), then notes, then one row per passage
// (every edition it matched in listed on it), with the true total and more on scroll. The
// header acts on the whole set of passages: Add to note, Show on map, and Read these in
// order, which steps through them in Reading with ‹ ›.

const NO_COUNTS: SearchCounts = { entities: 0, map: 0, notes: 0, passages: 0 }
const NO_RESULTS: readonly SearchResult[] = []

// Where the reader was in the results, kept on the history entry so Back from a passage
// lands on the same row with the same pages loaded.
const VIEW_STATE_KEY = 'search-results'
const VIEW_SAVE_DELAY_MS = 250

interface SavedSearchView {
  query: string
  kind: string | null
  book: string | null
  loaded: number
  scrollTop: number
}

function savedViewFor(query: string, kind: SearchKindFilter | undefined, book: string | undefined): SavedSearchView | null {
  const saved = readViewState<SavedSearchView>(VIEW_STATE_KEY)
  if (!saved || typeof saved !== 'object') return null
  if (saved.query !== query || saved.kind !== (kind ?? null) || saved.book !== (book ?? null)) return null
  return Number.isFinite(saved.loaded) && Number.isFinite(saved.scrollTop) ? saved : null
}

// One answer belongs to the query on screen only when the server echoes that query: while a
// new query loads, the hook still holds the previous answer.
function freshResponse(state: UseSearchResult, query: string): SearchResponse | null {
  return state.response && state.response.query === query ? state.response : null
}

function formatChanged(value: string | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : `Edited ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)}`
}

function noteMeta(result: SearchResult): string {
  return [result.readingNote ? 'Reading note' : result.folder ?? null, formatChanged(result.updatedAt), result.archived ? 'Archived' : null]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
}

// Roving focus over a list's rows: one row's opening control is in the tab order, the arrow
// keys (and Home and End) move between rows, and the row that took focus last stays the one.
function useRovingRows(count: number) {
  const rows = useRef<(HTMLLIElement | null)[]>([])
  const [active, setActive] = useState(0)
  const current = Math.min(active, Math.max(0, count - 1))
  const focusRow = (index: number) => {
    const target = Math.max(0, Math.min(index, count - 1))
    const control = rows.current[target]?.querySelector<HTMLButtonElement>('button:not([disabled])')
    if (!control) return
    setActive(target)
    control.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const moves: Record<string, number> = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: count - 1 }
    if (!(event.key in moves)) return
    event.preventDefault()
    focusRow(moves[event.key])
  }
  return {
    onKeyDown,
    rowRef: (index: number) => (node: HTMLLIElement | null) => { rows.current[index] = node },
    tabIndex: (index: number) => (index === current ? 0 : -1),
    focused: (index: number) => () => setActive(index),
  }
}

function ResultSection({ action, children, heading, id }: { action?: ReactNode; children: ReactNode; heading: string; id: string }) {
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 id={id} className="text-style-section text-study-ink">{heading}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export function SearchWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  const query = route.query?.trim() ?? ''
  const kind = route.kind
  const book = route.book?.trim() || undefined
  const viewKey = `${query}\u0000${kind ?? ''}\u0000${book ?? ''}`
  // Read once per query, kind, and book: a Back to this entry restores how far the reader had
  // scrolled and how many results were loaded.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const restored = useMemo(() => savedViewFor(query, kind, book), [viewKey])
  const pageSize = restored ? Math.min(Math.max(restored.loaded, SEARCH_PAGE_SIZE), SEARCH_RESTORE_LIMIT) : SEARCH_PAGE_SIZE

  // One request per kind: people & places, the map, and notes in the search engine's own
  // order (a few under "All", every one when that kind is chosen), and the passages page by
  // page. A kind the page does not show asks for nothing.
  const everything = kind === undefined
  const entities = useSearch(everything || kind === 'entities' ? query : '', { kind: 'entities', book, limit: kind === 'entities' ? pageSize : SEARCH_GROUP_LIMIT, debounceMs: 0 })
  const map = useSearch(everything || kind === 'map' ? query : '', { kind: 'map', book, limit: kind === 'map' ? pageSize : SEARCH_GROUP_LIMIT, debounceMs: 0 })
  const notes = useSearch(everything || kind === 'notes' ? query : '', { kind: 'notes', book, limit: kind === 'notes' ? pageSize : SEARCH_GROUP_LIMIT, debounceMs: 0 })
  const passages = useSearch(everything || kind === 'passages' ? query : '', { kind: 'passages', book, limit: pageSize, debounceMs: 0 })
  const lead = kind === 'entities' ? entities : kind === 'map' ? map : kind === 'notes' ? notes : passages
  const shown = everything ? [entities, map, notes, passages] : [lead]

  // Counts (every kind, before the kind filter) and books come with every answer.
  const answer = [lead, ...shown].map((state) => freshResponse(state, query)).find((response) => response !== null) ?? null
  const counts = answer?.counts ?? NO_COUNTS
  const books = answer?.books ?? []
  const chosenBook = resolveSearchBook(books, book)
  const freshResults = (state: UseSearchResult) => (freshResponse(state, query) ? state.results : NO_RESULTS)
  const entityResults = freshResults(entities)
  // Rulers and offices come from Lineage and add to the page; they are not one of its kinds.
  const lineageFound = useLineageFound(everything ? query : '')
  const lineageCount = lineageFoundCount(lineageFound)
  const mapResults = freshResults(map)
  const noteResults = freshResults(notes)
  const passageResults = freshResults(passages)
  const leadResults = freshResults(lead)
  const leadTotal = freshResponse(lead, query)?.total ?? 0
  const anyResults = entityResults.length + mapResults.length + noteResults.length + passageResults.length + lineageCount > 0
  const waiting = query.length > 0 && answer === null && shown.some((state) => state.loading || !state.error)
  const failure = query.length > 0 && answer === null && shown.every((state) => state.error !== null)

  // The editions a passage matched in, by their short names; only for books with more than
  // one edition installed, where it tells the reader something.
  const corpora = useCorpora().corpora
  const editionNames = useMemo(() => {
    const names = new Map<string, string>()
    const several = new Set<string>()
    for (const corpus of corpora) {
      const installed = corpus.editions.filter((edition) => edition.installed)
      for (const edition of installed) {
        if (installed.some((other) => other.id !== edition.id && other.workId === edition.workId)) several.add(edition.workId)
        names.set(`${corpus.id}|${edition.id}`, editionChipLabel(edition.label))
      }
    }
    return { names, several }
  }, [corpora])
  const anchorSources = useMemo(
    () => passageResults.flatMap((result) => (result.corpusId && result.address ? [{ corpusId: result.corpusId, address: result.address }] : [])),
    [passageResults],
  )
  const { anchors } = useAnchorsByCorpus(anchorSources)
  const passageMeta = (result: SearchResult) => passageMetaLine({
    bookLabel: books.length > 1 ? result.bookLabel : null,
    editions: result.corpusId && editionNames.several.has(result.workId ?? result.corpusId)
      ? (result.editions ?? []).flatMap((editionId) => {
          const name = editionNames.names.get(`${result.corpusId}|${editionId}`)
          return name ? [name] : []
        })
      : [],
    placeCount: result.address ? anchors.get(result.address)?.placeCount : null,
  })

  // --- where the reader was ------------------------------------------------------------
  const root = useRef<HTMLDivElement>(null)
  const scroller = () => root.current?.closest('main') ?? null
  const leadCount = leadResults.length
  const saveView = useCallback(() => {
    const main = root.current?.closest('main')
    if (!main || !query) return
    writeViewState(VIEW_STATE_KEY, { query, kind: kind ?? null, book: book ?? null, loaded: leadCount, scrollTop: Math.round(main.scrollTop) } satisfies SavedSearchView)
  }, [book, kind, leadCount, query])

  // Saved as the reader scrolls, once the scrolling settles. A save still waiting when the
  // reader has already moved on (a new history entry) is dropped, never written to the entry
  // they moved to.
  useEffect(() => {
    const main = root.current?.closest('main')
    if (!main) return
    let timer: number | null = null
    const handleScroll = () => {
      if (timer !== null) window.clearTimeout(timer)
      const hash = window.location.hash
      timer = window.setTimeout(() => {
        timer = null
        if (window.location.hash === hash) saveView()
      }, VIEW_SAVE_DELAY_MS)
    }
    main.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      main.removeEventListener('scroll', handleScroll)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [saveView])

  // A new query, kind, or book starts at the top, unless Back is restoring this entry: then
  // the scroll position applies once the rows it was measured over are loaded again.
  const restoredFor = useRef<string | null>(null)
  useLayoutEffect(() => {
    restoredFor.current = null
    if (!restored) scroller()?.scrollTo({ top: 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey])
  useLayoutEffect(() => {
    if (!restored || restoredFor.current === viewKey || leadTotal === 0) return
    if (leadCount < Math.min(restored.loaded, leadTotal)) return
    restoredFor.current = viewKey
    const main = scroller()
    if (main) main.scrollTop = restored.scrollTop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadCount, leadTotal, restored, viewKey])

  // --- what the reader can do -------------------------------------------------------------
  const setKind = (next: SearchKindChoice) => {
    const chosen = next === 'all' ? undefined : next
    if (chosen === kind) return
    onNavigate({ ...route, kind: chosen }, { mode: 'replace', title: `Search: ${query}` })
  }
  const setBook = (next: string) => {
    onNavigate({ ...route, book: next || undefined }, { mode: 'replace', title: `Search: ${query}` })
  }

  // A passage opens in Reading as one item of the results, so ‹ › steps through them and the
  // back chip returns here; anything else opens at its own home.
  const openResult = (result: SearchResult, passageIndex?: number) => {
    const ref = searchResultObject(result)
    if (!ref) return
    saveView()
    if (result.kind === 'passage' && ref.kind === 'passage') {
      shell.openObject(ref, { source: { kind: 'search', query }, item: searchItemNumber(passageIndex ?? -1, { book, limit: SOURCE_ITEM_LIMIT }) })
      return
    }
    shell.openObject(ref)
    if (ref.kind === 'feature' || ref.kind === 'entity') focusOpenedHeading(result.title)
  }
  const showEntityOnMap = (result: SearchResult) => {
    if (!result.entityId) return
    saveView()
    shell.showOnMap({ kind: 'entity', entityId: result.entityId })
  }
  const retry = () => shown.forEach((state) => state.refetch())

  // The whole set of passages, as lines for a note: loaded when the reader picks the note,
  // waiting for a running build, at most one capture's worth.
  const passageCount = counts.passages
  const capturedAt = useMemo(() => new Date().toISOString(), [viewKey, passageCount]) // eslint-disable-line react-hooks/exhaustive-deps
  const captureOrigin: NoteOrigin = { kind: 'search', query, behavior: 'snapshot', capturedAt, resultCount: Math.min(passageCount, CAPTURE_SET_LIMIT) }
  const capturePassages = async (): Promise<readonly AppendNoteItem[]> => {
    const response = await search({ text: query, kind: 'passages', book, limit: CAPTURE_SET_LIMIT })
    return response.results.flatMap((result) => {
      const item = searchResultNoteItem(result)
      return item ? [item] : []
    })
  }

  // --- announcements ----------------------------------------------------------------------
  const [announcement, setAnnouncement] = useState({ id: 0, text: '' })
  const announcedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!answer || announcedFor.current === viewKey) return
    announcedFor.current = viewKey
    setAnnouncement((current) => ({ id: current.id + 1, text: `${searchCountLine(answer.counts)} for “${query}”.` }))
  }, [answer, query, viewKey])

  // --- the header -----------------------------------------------------------------------
  const setActions = query.length > 0 && passageCount > 0 && (everything || kind === 'passages')
  // The map and Reading go through the search's passages in every book (an ordered search
  // source names no book), so with a book narrowing the page they would show other passages
  // than these, and are left out until the book is set back to all.
  const wholeSearchShown = !book || books.length <= 1
  const header = (
    // The actions move under the title when both do not fit beside it (narrow screens, large text).
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-5">
      <div className="min-w-[min(100%,18rem)] flex-1">
        {/* Focusable from script only: Enter in the search field hands the keyboard here. */}
        <h1 tabIndex={-1} data-object-title="" className="font-serif text-xl font-medium text-balance text-study-ink outline-none sm:truncate">{query || 'Search'}</h1>
        {answer ? <p className="text-style-body text-study-muted tabular-nums">{searchCountLine(counts)}</p> : null}
      </div>
      {setActions ? (
        <div className="flex flex-wrap items-center gap-2">
          <AddToNoteButton
            label={searchCaptureLabel(passageCount)}
            heading={searchCaptureHeading(query, passageCount, chosenBook?.label)}
            origin={captureOrigin}
            items={capturePassages}
          />
          {wholeSearchShown ? (
            <>
              <Button onClick={() => { saveView(); shell.showOnMap({ kind: 'search', query }) }}>
                <MapPinIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                Show on map
              </Button>
              <Button tone="primary" onClick={() => { saveView(); shell.readSource({ kind: 'search', query }) }}>
                <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                Read these in order
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  // --- the content ------------------------------------------------------------------------
  const entityRoving = useRovingRows(entityResults.length)
  const mapRoving = useRovingRows(mapResults.length)
  const noteRoving = useRovingRows(noteResults.length)
  const passageRoving = useRovingRows(passageResults.length)

  const banner = searchBanner(answer, anyResults)
  // The map's own line, from the map's own answer: shown with All and with On the map.
  const mapAnswer = everything || kind === 'map' ? freshResponse(map, query) : null
  const mapBanner = query.length > 0 ? searchMapBanner(mapAnswer?.mapStatus, mapResults.length > 0) : null
  const bannerLine = (line: SearchBanner | null, onRetry: () => void) => (line?.kind === 'building' ? (
    <div role="status" className="flex items-center gap-3 rounded-xl bg-study-elevated p-4 text-study-muted inset-ring inset-ring-study-ink/8">
      <ClockIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
      <p className="min-w-0 flex-1 text-pretty text-style-body">{line.message}</p>
    </div>
  ) : line?.kind === 'error' ? (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-study-warning/10 p-4 text-study-warning-text inset-ring inset-ring-study-warning/20">
      <ExclamationTriangleIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
      <p className="min-w-0 flex-1 text-pretty text-style-body">{line.message}</p>
      <Button size="compact" onClick={onRetry}>
        <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        Try again
      </Button>
    </div>
  ) : null)
  const bannerElement = bannerLine(banner, retry)
  // Try again asks the server to read the map's names now (it otherwise pauses after a failed
  // read), then searches the map again.
  const retryMap = () => {
    void retryMapSearch().catch(() => undefined).finally(() => map.refetch())
  }
  const mapBannerElement = bannerLine(mapBanner, retryMap)

  const chips = searchKindChips(counts, kind)
  const bookMenu = showSearchBookMenu(books, book) ? (
    <label className="inline-flex min-h-11 max-w-full min-w-0 items-center gap-2 text-style-body text-study-muted">
      Book
      <select
        value={chosenBook?.id ?? book ?? ''}
        onChange={(event) => setBook(event.target.value)}
        className="min-h-9 max-w-56 min-w-0 rounded-md bg-study-surface px-2 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        <option value="">All</option>
        {book && !chosenBook ? <option value={book}>{book}</option> : null}
        {books.map((option) => (
          <option key={option.id} value={option.id}>{`${option.label} (${option.count.toLocaleString('en-US')})`}</option>
        ))}
      </select>
    </label>
  ) : null
  const filters = chips.length > 0 || bookMenu ? (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {chips.length > 0 ? <SegmentedControl label="Show results" options={chips} value={kind ?? 'all'} onChange={setKind} /> : <span />}
      {bookMenu}
    </div>
  ) : null

  const seeAll = (target: SearchKindFilter, count: number, plural: string) => (count > SEARCH_GROUP_LIMIT ? (
    <Button tone="ghost" size="compact" aria-label={`See all ${count.toLocaleString('en-US')} ${plural}`} onClick={() => setKind(target)}>
      {`See all ${count.toLocaleString('en-US')}`}
    </Button>
  ) : null)

  const loadMoreArea = <LoadMore state={lead} shown={leadCount} total={leadTotal} plural={kind === 'entities' ? 'people & places' : kind === 'map' ? 'places on the map' : kind === 'notes' ? 'notes' : 'passages'} />

  const entitySection = entityResults.length > 0 ? (
    <ResultSection id="search-people" heading="People & places" action={everything ? seeAll('entities', counts.entities, 'people & places') : undefined}>
      <ol role="list" aria-label="People & places" onKeyDown={entityRoving.onKeyDown} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(everything ? entityResults.slice(0, SEARCH_GROUP_LIMIT) : entityResults).map((result, index) => (
          <SearchEntityCard
            key={result.key}
            result={result}
            rowRef={entityRoving.rowRef(index)}
            tabIndex={entityRoving.tabIndex(index)}
            onFocus={entityRoving.focused(index)}
            onOpen={() => openResult(result)}
            onShowOnMap={result.passageCount === 0 ? undefined : () => showEntityOnMap(result)}
          />
        ))}
      </ol>
    </ResultSection>
  ) : null

  const mapSection = mapResults.length > 0 ? (
    <ResultSection id="search-map" heading="On the map" action={everything ? seeAll('map', counts.map, 'places on the map') : undefined}>
      <ol role="list" aria-label="On the map" onKeyDown={mapRoving.onKeyDown} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(everything ? mapResults.slice(0, SEARCH_GROUP_LIMIT) : mapResults).map((result, index) => (
          <SearchMapCard
            key={result.key}
            result={result}
            rowRef={mapRoving.rowRef(index)}
            tabIndex={mapRoving.tabIndex(index)}
            onFocus={mapRoving.focused(index)}
            onOpen={() => openResult(result)}
          />
        ))}
      </ol>
    </ResultSection>
  ) : null

  const lineageSection = lineageCount > 0 ? (
    <ResultSection id="search-lineage" heading="Rulers & offices">
      <SearchLineageGroup
        found={lineageFound}
        onOpenPerson={(id) => { saveView(); shell.openRoute({ view: 'lineage', lineagePerson: id }) }}
        onOpenOffice={(office) => { saveView(); shell.openRoute({ view: 'lineage', lineageOffice: office.id }) }}
      />
    </ResultSection>
  ) : null

  const noteSection = noteResults.length > 0 ? (
    <ResultSection id="search-notes" heading="Notes" action={everything ? seeAll('notes', counts.notes, 'notes') : undefined}>
      <ol role="list" aria-label="Notes" onKeyDown={noteRoving.onKeyDown} className="grid">
        {(everything ? noteResults.slice(0, SEARCH_GROUP_LIMIT) : noteResults).map((result, index) => (
          <SearchNoteRow
            key={result.key}
            result={result}
            query={query}
            meta={noteMeta(result)}
            rowRef={noteRoving.rowRef(index)}
            tabIndex={noteRoving.tabIndex(index)}
            onFocus={noteRoving.focused(index)}
            onOpen={() => openResult(result)}
          />
        ))}
      </ol>
    </ResultSection>
  ) : null

  const passageSection = passageResults.length > 0 ? (
    <ResultSection id="search-passages" heading="Passages">
      <ol role="list" aria-label="Passages" onKeyDown={passageRoving.onKeyDown} className="grid">
        {passageResults.map((result, index) => (
          <SearchPassageRow
            key={result.key}
            result={result}
            query={query}
            meta={passageMeta(result)}
            rowRef={passageRoving.rowRef(index)}
            tabIndex={passageRoving.tabIndex(index)}
            onFocus={passageRoving.focused(index)}
            onOpen={() => openResult(result, index)}
          />
        ))}
      </ol>
    </ResultSection>
  ) : null

  let content: ReactNode
  if (!query) {
    content = (
      <section className="grid min-h-64 place-items-center py-12 text-center">
        <div className="grid max-w-md gap-3">
          <MagnifyingGlassIcon aria-hidden="true" className="mx-auto size-8 fill-study-dim" />
          <p className="text-pretty text-style-body text-study-muted">
            Search books, notes, people, and places.
          </p>
        </div>
      </section>
    )
  } else if (failure) {
    content = (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-study-danger/10 p-4 text-study-danger-text inset-ring inset-ring-study-danger/20">
        <p className="min-w-0 flex-1 text-pretty text-style-body">Search failed. Try again.</p>
        <Button size="compact" onClick={retry}>
          <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Try again
        </Button>
      </div>
    )
  } else if (waiting || !answer) {
    content = <div role="status" className="grid min-h-64 place-items-center text-style-body text-study-muted">Searching…</div>
  } else if (searchResultCount(counts) === 0 && lineageCount === 0) {
    const otherBooks = book ? books.reduce((sum, option) => sum + option.count, 0) : 0
    content = (
      <section className="grid min-h-64 place-items-center py-12 text-center">
        <div className="grid max-w-md gap-3">
          <h2 className="text-balance text-xl font-medium text-study-ink">
            {book && otherBooks > 0 ? `Nothing in ${chosenBook?.label ?? book} matches` : `No results for “${query}”`}
          </h2>
          {book && otherBooks > 0 ? (
            <>
              <p className="text-pretty text-style-body text-study-muted">{`${otherBooks.toLocaleString('en-US')} ${otherBooks === 1 ? 'passage matches' : 'passages match'} in other books`}</p>
              <Button tone="ghost" size="compact" className="mx-auto" onClick={() => setBook('')}>Show all books</Button>
            </>
          ) : (
            <p className="text-pretty text-style-body text-study-muted">Try another name, place, phrase, or chapter reference.</p>
          )}
        </div>
      </section>
    )
  } else {
    const recovery = searchFilterRecovery(kind, counts)
    content = (
      <>
        {filters}
        {recovery ? (
          <section className="grid min-h-48 place-items-center py-10 text-center">
            <div className="grid max-w-md gap-2">
              <h2 className="text-balance text-xl font-medium text-study-ink">{recovery.headline}</h2>
              <p className="text-pretty text-style-body text-study-muted">{recovery.line}</p>
              <Button tone="ghost" size="compact" className="mx-auto" onClick={() => setKind(recovery.action.kind)}>{recovery.action.label}</Button>
            </div>
          </section>
        ) : (
          <>
            {/* An exact map name leads loose book matches ("Mexico City" before the City of Salt). */}
            {everything && mapFirst(entityResults, mapResults) ? mapSection : null}
            {everything || kind === 'entities' ? entitySection : null}
            {(everything && !mapFirst(entityResults, mapResults)) || kind === 'map' ? mapSection : null}
            {everything ? lineageSection : null}
            {everything || kind === 'notes' ? noteSection : null}
            {everything || kind === 'passages' ? passageSection : null}
            {leadResults.length > 0 ? loadMoreArea : null}
          </>
        )}
      </>
    )
  }

  return (
    <ApplicationShell header={header} inspector={null}>
      {typeof document !== 'undefined'
        ? createPortal(
            <div className="sr-only" aria-live="polite" aria-atomic="true"><span key={announcement.id}>{announcement.text}</span></div>,
            document.body,
          )
        : null}
      <div ref={root} className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-6 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        {bannerElement}
        {mapBannerElement}
        {content}
      </div>
    </ApplicationShell>
  )
}

// More of the list: the next page loads when its end scrolls into view, or with "Show more";
// a page that failed to load says so with Try again.
function LoadMore({ plural, shown, state, total }: { plural: string; shown: number; state: UseSearchResult; total: number }) {
  const sentinel = useRef<HTMLDivElement>(null)
  const { hasMore, loadMore, loadingMore } = state
  const failed = state.error !== null && state.response !== null
  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasMore || loadingMore || failed || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore()
    }, { rootMargin: '240px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [failed, hasMore, loadMore, loadingMore, shown])

  const line = searchShownLine(shown, total, plural)
  if (!line && !failed) return null
  return (
    <div ref={sentinel} className="flex flex-wrap items-center justify-between gap-3 py-2">
      <p className="text-style-body text-study-muted tabular-nums">{failed ? 'The next results did not load.' : line}</p>
      {hasMore || failed ? (
        <Button size="compact" onClick={loadMore} disabled={loadingMore}>
          {failed ? 'Try again' : loadingMore ? 'Loading…' : 'Show more'}
        </Button>
      ) : null}
    </div>
  )
}
