import { BookOpenIcon, GlobeAltIcon, UsersIcon } from '@heroicons/react/16/solid'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { appendAll } from '../../domain/array-safe.ts'
import { NODE_KIND_ICONS } from '../../domain/category-icons'
import type { NodeKind } from '../../domain/graph'
import { displayPlaceName } from '../../components/atlas/place-display'
import { nodeInitials, nodeKindStyle } from '../../components/graph/relationship-style'
import { ApplicationShell, WorkspaceHeader } from '../../components/layout'
import { useShell } from '../../components/layout/shell-context'
import { useTextScale } from '../../components/layout/text-scale'
import { EmptyViewPackPrompt } from '../../components/library/EmptyViewPackPrompt'
import { mergeClassNames } from '../../components/merge-class-names'
import { Button, Medallion, SearchField } from '../../components/primitives'
import { friendlyReferenceLabel } from '../../components/study/address-display'
import { resolveAddress, useCorpora } from '../../resources/corpus-api'
import { fetchGraphEntities, useGraphShelf, type GraphShelfEntry } from '../../resources/graph-api'
import { readViewState, writeViewState } from '../view-state'
import type { WorkspaceProperties } from '../workspace-contract'
import { FilterChips } from './FilterChips'
import {
  booksWithEntries,
  directoryDetail,
  matchingAlias,
  directoryHeading,
  filterDirectory,
  hasName,
  kindFilterOf,
  mayBeReference,
  presentKindFilters,
  sortAtoZ,
  unnamedLabel,
  KIND_FILTER_LABELS,
  type DirectoryEntry,
  type KindFilter,
} from './people-directory'

// The server's largest page of names: the whole list arrives in the fewest requests.
const PAGE_SIZE = 200
// Every row has exactly this height (3.5rem of the current text size), so which rows are on
// screen is a division, not a measurement.
const ROW_HEIGHT_REM = 3.5
// Rows kept beyond each edge of the viewport, so fast scrolling never shows blank space.
const OVERSCAN_ROWS = 6
const SHELF_LIMIT = 6
const VIEW_KEY = 'people.home'

interface Book {
  id: string
  corpusId: string
  label: string
}

interface HomeViewState {
  query: string
  kind: KindFilter | null
  bookId: string | null
  scrollTop: number
}

// The row height in pixels. The text size sets the root font size read here, so a new size
// measures it again.
function useRowHeight(): number {
  const [textScale] = useTextScale()
  return useMemo(() => {
    const rem = typeof document === 'undefined' ? 16 : Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
    return ROW_HEIGHT_REM * rem
  }, [textScale])
}

// The view this history entry left (Back, a reload), else a fresh one: on the book a link
// asked for (the Library's Open on a book's people and places), or on every book.
function readHomeView(requestedBookId: string | null): HomeViewState {
  const saved = readViewState<Partial<HomeViewState>>(VIEW_KEY)
  if (saved === undefined && requestedBookId) return { query: '', kind: null, bookId: requestedBookId, scrollTop: 0 }
  return {
    query: typeof saved?.query === 'string' ? saved.query : '',
    kind: saved?.kind === 'person' || saved?.kind === 'place' || saved?.kind === 'group' || saved?.kind === 'other' ? saved.kind : null,
    bookId: typeof saved?.bookId === 'string' ? saved.bookId : null,
    scrollTop: typeof saved?.scrollTop === 'number' && saved.scrollTop > 0 ? saved.scrollTop : 0,
  }
}

// --- everyone in every book --------------------------------------------------------------

interface DirectoryState {
  entries: readonly DirectoryEntry[]
  loadedCount: number
  loading: boolean
  // Books whose names could not be read; the rest still list.
  failedBooks: readonly string[]
}

// Complete lists, per set of books, for this session: coming back to the home is instant. A
// newly added or removed book is a different set, so it loads afresh.
const completeDirectories = new Map<string, readonly DirectoryEntry[]>()

function entryName(entity: { kind: NodeKind; label: string }): string {
  if (!hasName(entity.label)) return unnamedLabel(entity.kind)
  return entity.kind === 'place' ? displayPlaceName(entity.label) : entity.label
}

function useDirectory(books: readonly Book[], booksReady: boolean, attempt: number): DirectoryState {
  const key = books.map((book) => book.id).join('\n')
  const [state, setState] = useState<DirectoryState>(() => {
    const cached = completeDirectories.get(key)
    return cached ? { entries: cached, loadedCount: cached.length, loading: false, failedBooks: [] } : { entries: [], loadedCount: 0, loading: true, failedBooks: [] }
  })

  useEffect(() => {
    if (!booksReady) return
    const cached = completeDirectories.get(key)
    if (cached) {
      setState({ entries: cached, loadedCount: cached.length, loading: false, failedBooks: [] })
      return
    }
    if (books.length === 0) {
      setState({ entries: [], loadedCount: 0, loading: false, failedBooks: [] })
      return
    }
    const controller = new AbortController()
    const collected: DirectoryEntry[] = []
    const failedBooks: string[] = []
    setState({ entries: [], loadedCount: 0, loading: true, failedBooks: [] })

    const load = async () => {
      for (const book of books) {
        const fromBook: DirectoryEntry[] = []
        try {
          let offset = 0
          for (;;) {
            const page = await fetchGraphEntities(book.corpusId, { work: book.id, cap: PAGE_SIZE, offset, signal: controller.signal })
            for (const entity of page.entities) {
              fromBook.push({
                id: entity.id,
                label: entryName(entity),
                kind: entity.kind,
                bookId: book.id,
                bookLabel: book.label,
                firstAt: entity.anchor ? friendlyReferenceLabel(entity.anchor, entity.anchor) : undefined,
                ...(entity.aliases?.length ? { aliases: entity.aliases } : {}),
              })
            }
            offset += page.entities.length
            if (controller.signal.aborted) return
            const progress = collected.length + fromBook.length
            setState((current) => ({ ...current, loadedCount: progress }))
            if (!page.truncated || page.entities.length === 0) break
          }
          appendAll(collected, fromBook)
        } catch (error) {
          if (controller.signal.aborted) return
          failedBooks.push(book.label)
        }
        if (controller.signal.aborted) return
        // Each book joins the list in one A to Z pass once all its pages are in.
        const sorted = sortAtoZ(collected)
        setState({ entries: sorted, loadedCount: sorted.length, loading: true, failedBooks: [...failedBooks] })
      }
      const sorted = sortAtoZ(collected)
      if (failedBooks.length === 0) completeDirectories.set(key, sorted)
      setState({ entries: sorted, loadedCount: sorted.length, loading: false, failedBooks })
    }
    void load()
    return () => controller.abort()
    // `key` is the content of `books`; the array itself changes identity on every load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, booksReady, attempt])

  return state
}

// --- a typed reference --------------------------------------------------------------------

interface ReferenceOffer {
  corpusId: string
  bookId: string
  bookLabel: string
  address: string
  label: string
}

// "Exodus 2:10" typed into the filter is a passage, not a name: offer to read it, in every
// book that knows the address.
function useReferenceOffers(query: string, books: readonly Book[]): readonly ReferenceOffer[] {
  const [offers, setOffers] = useState<{ query: string; offers: readonly ReferenceOffer[] }>({ query: '', offers: [] })
  const key = books.map((book) => book.id).join('\n')
  const text = query.trim()
  useEffect(() => {
    if (!mayBeReference(text) || books.length === 0) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      Promise.all(books.map((book) => resolveAddress(book.corpusId, text, book.id)
        .then((resolution): ReferenceOffer | null => (resolution.ok && resolution.address
          ? { corpusId: book.corpusId, bookId: book.id, bookLabel: book.label, address: resolution.address, label: friendlyReferenceLabel(resolution.address, resolution.displayAddress ?? resolution.address) }
          : null))
        .catch(() => null)))
        .then((results) => {
          if (!cancelled) setOffers({ query: text, offers: results.filter((offer): offer is ReferenceOffer => offer !== null) })
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
    // `key` is the content of `books`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, key])
  return offers.query === text && mayBeReference(text) ? offers.offers : []
}

// --- the home ----------------------------------------------------------------------------

export interface PeopleHomeProperties {
  onNavigate: WorkspaceProperties['onNavigate']
  // The book whose names the list opens on (`#/people?book=`), unless this entry already has a
  // view of its own. A one-time request: once the list holds it, onRequestApplied names the
  // place without it, so the reader's own chip choices are what Back and a reload restore.
  requestedBookId?: string | null
  onRequestApplied?: () => void
  // Optional 1-click Atlas shortcut handler; defaults to shell.showOnMap.
  onShowOnMap?: (entity: { id: string; label: string }) => void
}

// #/people: everyone the books name. One filter across every book (a typed reference offers
// to read it), the names the books mention most, and everyone A to Z with where they first
// appear. Choosing a name opens its page.
export function PeopleHome({ onNavigate, onRequestApplied, onShowOnMap, requestedBookId = null }: PeopleHomeProperties) {
  const shell = useShell()
  const corpora = useCorpora()
  const books = useMemo(() => corpora.corpora.flatMap((corpus) => corpus.works.map((work) => ({ id: work.id, corpusId: corpus.id, label: work.title }))), [corpora.corpora])
  const booksReady = !corpora.loading && corpora.problem === null
  const [attempt, setAttempt] = useState(0)
  const directory = useDirectory(books, booksReady, attempt)
  const shelf = useGraphShelf()
  const rowHeight = useRowHeight()

  const initial = useRef<HomeViewState | null>(null)
  if (initial.current === null) initial.current = readHomeView(requestedBookId)
  const [query, setQuery] = useState(initial.current.query)
  const [kind, setKind] = useState<KindFilter | null>(initial.current.kind)
  const [bookId, setBookId] = useState<string | null>(initial.current.bookId)
  const offers = useReferenceOffers(query, books)

  const namedBooks = useMemo(() => booksWithEntries(books, directory.entries), [books, directory.entries])
  const showBook = namedBooks.length > 1
  // Every chip shows something under the other chip row's choice: the kinds are those of the
  // chosen book, the books those with names of the chosen kind. A remembered choice that has
  // nothing to show (a book removed since) is ignored rather than emptying the list.
  const activeBook = bookId && showBook && namedBooks.some((book) => book.id === bookId) ? bookId : null
  const kindFilters = useMemo(
    () => presentKindFilters(new Set(directory.entries.filter((entry) => activeBook === null || entry.bookId === activeBook).map((entry) => entry.kind))),
    [directory.entries, activeBook],
  )
  const activeKind = kind && kindFilters.includes(kind) ? kind : null
  const bookChips = useMemo(
    () => booksWithEntries(namedBooks, activeKind === null ? directory.entries : directory.entries.filter((entry) => kindFilterOf(entry.kind) === activeKind)),
    [namedBooks, directory.entries, activeKind],
  )
  const visible = useMemo(
    () => filterDirectory(directory.entries, { query, kind: activeKind, bookId: activeBook }),
    [directory.entries, query, activeKind, activeBook],
  )
  const filtering = query.trim().length > 0 || activeKind !== null || activeBook !== null

  // --- the windowed list ---------------------------------------------------------------
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(480)
  const [activeIndex, setActiveIndex] = useState(0)
  const focusRequested = useRef(false)
  const rowButtons = useRef(new Map<number, HTMLButtonElement>())
  const scrollWrite = useRef<number | null>(null)
  const scrollRestored = useRef(initial.current.scrollTop === 0)
  const listPresent = visible.length > 0

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => setViewportHeight(element.clientHeight || 480)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [listPresent])

  // Back to the home lands where the reader was in the list.
  useLayoutEffect(() => {
    const element = scroller.current
    if (scrollRestored.current || !element || directory.entries.length === 0) return
    scrollRestored.current = true
    element.scrollTop = initial.current?.scrollTop ?? 0
    setScrollTop(element.scrollTop)
  }, [directory.entries.length])

  // The view belongs to this history entry, so Back from a page restores the filter and the
  // place in the list. The scroll position is written once scrolling settles.
  const writeView = (scrollPosition?: number) => {
    // Before the list has appeared, the remembered position still stands.
    const scrollTop = scrollPosition ?? scroller.current?.scrollTop ?? initial.current?.scrollTop ?? 0
    writeViewState(VIEW_KEY, { query, kind, bookId, scrollTop } satisfies HomeViewState)
  }
  useEffect(() => {
    writeView()
    // Written whenever the filter changes; writeView reads the rest itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, kind, bookId])
  // After the view above is written, so the entry keeps the requested book once the address
  // no longer names it.
  useEffect(() => {
    if (requestedBookId) onRequestApplied?.()
    // Once per visit: the request is read at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => () => {
    if (scrollWrite.current !== null) window.clearTimeout(scrollWrite.current)
  }, [])

  const handleScroll = (position: number) => {
    setScrollTop(position)
    if (scrollWrite.current !== null) window.clearTimeout(scrollWrite.current)
    scrollWrite.current = window.setTimeout(() => {
      scrollWrite.current = null
      writeView(position)
    }, 250)
  }

  // A filter change starts the list from its top. Keyed on the reader's own choices, not on what
  // is in effect, so the list arriving (which can turn a remembered chip on) keeps the place.
  const filterKey = `${query}|${kind}|${bookId}`
  const previousFilterKey = useRef(filterKey)
  useEffect(() => {
    if (previousFilterKey.current === filterKey) return
    previousFilterKey.current = filterKey
    setActiveIndex(0)
    if (scroller.current) scroller.current.scrollTop = 0
    setScrollTop(0)
  }, [filterKey])

  const rovingIndex = Math.min(activeIndex, Math.max(visible.length - 1, 0))

  useLayoutEffect(() => {
    if (!focusRequested.current) return
    focusRequested.current = false
    rowButtons.current.get(rovingIndex)?.focus({ preventScroll: true })
  })

  const moveTo = (index: number) => {
    if (visible.length === 0) return
    const target = Math.min(Math.max(index, 0), visible.length - 1)
    const element = scroller.current
    if (element) {
      const top = target * rowHeight
      if (top < element.scrollTop) element.scrollTop = top
      else if (top + rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = top + rowHeight - element.clientHeight
      setScrollTop(element.scrollTop)
    }
    setActiveIndex(target)
    // A row already on screen takes focus now; one about to render takes it once it exists.
    const button = rowButtons.current.get(target)
    if (button) button.focus({ preventScroll: true })
    else focusRequested.current = true
  }

  const handleListKey = (event: ReactKeyboardEvent<HTMLUListElement>) => {
    const page = Math.max(1, Math.floor(viewportHeight / rowHeight) - 1)
    const moves: Record<string, number> = {
      ArrowDown: rovingIndex + 1,
      ArrowUp: rovingIndex - 1,
      PageDown: rovingIndex + page,
      PageUp: rovingIndex - page,
      Home: 0,
      End: visible.length - 1,
    }
    if (!(event.key in moves)) return
    event.preventDefault()
    moveTo(moves[event.key])
  }

  const openEntity = (entity: { id: string; label: string }) => {
    if (scrollWrite.current !== null) window.clearTimeout(scrollWrite.current)
    scrollWrite.current = null
    writeView()
    onNavigate({ view: 'people', entityId: entity.id }, { mode: 'push', title: entity.label })
  }

  const openEntityOnMap = (entity: { id: string; label: string }) => {
    if (scrollWrite.current !== null) window.clearTimeout(scrollWrite.current)
    scrollWrite.current = null
    writeView()
    if (onShowOnMap) onShowOnMap(entity)
    else shell.showOnMap({ kind: 'entity', entityId: entity.id })
  }

  const readOffer = (offer: ReferenceOffer) => {
    shell.openObject({ kind: 'passage', corpusId: offer.corpusId, start: offer.address, end: offer.address })
  }

  const handleFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (offers[0]) readOffer(offers[0])
      else if (visible[0]) openEntity(visible[0])
    } else if (event.key === 'ArrowDown' && visible.length > 0) {
      event.preventDefault()
      moveTo(rovingIndex)
    }
  }

  const clearFilters = () => {
    setQuery('')
    setKind(null)
    setBookId(null)
  }

  // --- the shelf -------------------------------------------------------------------------
  const shelfEntries = useMemo(() => shelf.entries
    .filter((entry) => (activeKind === null || kindFilterOf(entry.kind as NodeKind) === activeKind) && (activeBook === null || entry.workId === activeBook))
    .slice(0, SHELF_LIMIT), [shelf.entries, activeKind, activeBook])
  const showShelf = query.trim().length === 0 && (shelf.problem !== null || shelfEntries.length > 0)

  // --- states ------------------------------------------------------------------------------
  const nothingInstalled = booksReady && !directory.loading && directory.entries.length === 0 && directory.failedBooks.length === 0
  const heading = directoryHeading({ query, kind: activeKind, count: directory.loading ? null : visible.length })

  let list
  if (corpora.problem) {
    list = (
      <div role="alert" className="grid justify-items-center gap-3 rounded-xl bg-study-elevated p-6 text-center inset-ring inset-ring-study-ink/8">
        <p className="max-w-md text-style-body text-pretty text-study-text">Your books could not be read just now.</p>
        <Button tone="secondary" onClick={() => void corpora.reload()}>Try again</Button>
      </div>
    )
  } else if (directory.entries.length === 0 && directory.failedBooks.length > 0 && !directory.loading) {
    list = (
      <div role="alert" className="grid justify-items-center gap-3 rounded-xl bg-study-elevated p-6 text-center inset-ring inset-ring-study-ink/8">
        <p className="max-w-md text-style-body text-pretty text-study-text">The names in your books could not be read just now.</p>
        <Button tone="secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
      </div>
    )
  } else if (visible.length === 0 && !directory.loading && filtering) {
    list = (
      <div className="grid justify-items-center gap-3 rounded-xl bg-study-elevated p-6 text-center inset-ring inset-ring-study-ink/8">
        <p className="max-w-md text-style-body text-pretty text-study-text">
          {query.trim() ? `No one in your books is called “${query.trim()}”.` : 'No one matches these choices.'}
        </p>
        <Button tone="secondary" onClick={clearFilters}>Show everyone</Button>
      </div>
    )
  } else if (visible.length === 0) {
    list = directory.loading || !booksReady
      ? <div aria-hidden="true" className="h-[max(20rem,60dvh)] animate-pulse rounded-xl bg-study-elevated motion-reduce:animate-none lg:h-full" />
      : null
  } else {
    const firstIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS)
    const lastIndex = Math.min(visible.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + OVERSCAN_ROWS)
    const indexes: number[] = []
    for (let index = firstIndex; index < lastIndex; index += 1) indexes.push(index)
    // The row that holds the list's one tab stop always exists, even scrolled out of view.
    if (rovingIndex < firstIndex || rovingIndex >= lastIndex) indexes.push(rovingIndex)
    list = (
      <div
        ref={scroller}
        onScroll={(event) => handleScroll(event.currentTarget.scrollTop)}
        // Phones have no height-limited column (the page scrolls), so the list takes a height of
        // its own; without one it would grow to every row and defeat the windowing.
        className="min-h-0 overflow-y-auto overscroll-contain rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/8 max-lg:h-[max(20rem,60dvh)] lg:h-full"
      >
        <ul role="list" aria-label={heading} onKeyDown={handleListKey} style={{ height: visible.length * rowHeight, position: 'relative' }}>
          {indexes.map((index) => {
            const entry = visible[index]
            const KindIcon = nodeKindStyle(entry.kind).icon
            const canMap = entry.kind === 'place' || Boolean(entry.firstAt)
            return (
              <li key={entry.id} style={{ position: 'absolute', top: index * rowHeight, left: 0, right: 0, height: rowHeight }}>
                <div className="group flex h-full w-full items-center hover:bg-study-ink/5">
                  <button
                    ref={(element) => {
                      if (element) rowButtons.current.set(index, element)
                      else rowButtons.current.delete(index)
                    }}
                    type="button"
                    tabIndex={index === rovingIndex ? 0 : -1}
                    onFocus={() => setActiveIndex(index)}
                    onClick={() => openEntity(entry)}
                    className="flex h-full min-w-0 flex-1 items-center gap-3 px-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
                  >
                    <KindIcon aria-hidden="true" className="size-4 shrink-0 text-study-faint" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-serif text-base text-study-ink">{entry.label}</span>
                      <span className="block truncate text-style-meta">{directoryDetail(entry, showBook, matchingAlias(entry, query))}</span>
                    </span>
                  </button>
                  {canMap ? (
                    <button
                      type="button"
                      aria-label={`Show ${entry.label} on map`}
                      title={`Show ${entry.label} on map`}
                      onClick={() => openEntityOnMap(entry)}
                      className="mr-2 grid size-8 shrink-0 place-items-center rounded-md text-study-muted opacity-70 transition-opacity hover:bg-study-ink/8 hover:text-study-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-study-accent sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                    >
                      <GlobeAltIcon aria-hidden="true" className="size-4 fill-current" />
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  const header = (
    <WorkspaceHeader
      title="People & places"
      actions={nothingInstalled ? undefined : (
        <SearchField
          className="w-full sm:w-80"
          label="Filter people and places"
          name="people-filter"
          placeholder="Filter people and places"
          value={query}
          onChange={setQuery}
          inputProps={{ onKeyDown: handleFieldKey, autoComplete: 'off' }}
        />
      )}
    />
  )

  if (nothingInstalled) {
    return (
      <ApplicationShell header={header} inspector={null}>
        <EmptyViewPackPrompt
          icon={<UsersIcon aria-hidden="true" className="size-9 fill-current" />}
          heading="No people or places yet"
          explanation="People & places lists everyone named in your downloaded books. Download books with indexed names or the Rulers and families pack from Library."
          libraryLabel="Browse Library"
          suggestedPacks={[
            { id: 'arrian-anabasis-of-alexander' },
            { id: 'odyssey-editions' },
            { id: 'lineage' },
          ]}
          onInstalled={() => {
            void corpora.reload()
            setAttempt((value) => value + 1)
          }}
          onOpenLibrary={(item) => shell.openRoute(item ? { view: 'library', libraryItem: item } : { view: 'library', libraryTab: 'get' })}
        />
      </ApplicationShell>
    )
  }

  return (
    <ApplicationShell header={header} inspector={null}>
      <div
        className={mergeClassNames(
          'mx-auto grid w-full max-w-5xl min-w-0 gap-6 px-4 py-4 sm:px-5 lg:h-full',
          offers.length > 0 || showShelf ? 'lg:grid-rows-[auto_minmax(18rem,1fr)]' : 'lg:grid-rows-[minmax(18rem,1fr)]',
        )}
      >
        {offers.length > 0 || showShelf ? (
          <div className="grid min-w-0 gap-6">
            {offers.length > 0 ? (
              <div className="flex min-w-0 flex-wrap gap-2">
                {offers.map((offer) => (
                  <Button key={offer.bookId} tone="secondary" onClick={() => readOffer(offer)}>
                    <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    {offers.length > 1 ? `Read ${offer.label} · ${offer.bookLabel}` : `Read ${offer.label}`}
                  </Button>
                ))}
              </div>
            ) : null}
            {showShelf ? <OftenMentioned entries={shelfEntries} failed={shelf.problem !== null} onOpen={openEntity} onShowOnMap={openEntityOnMap} /> : null}
          </div>
        ) : null}

        <section aria-labelledby="people-everyone-heading" className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] gap-3">
          <div className="grid min-w-0 gap-2">
            <h2 id="people-everyone-heading" className="text-balance text-xl font-medium text-study-ink tabular-nums">{heading}</h2>
            <FilterChips
              label="Show"
              options={kindFilters.map((value) => ({ value, label: KIND_FILTER_LABELS[value] }))}
              value={activeKind}
              onChange={setKind}
            />
            {showBook ? (
              <FilterChips
                label="Books"
                options={bookChips.map((book) => ({ value: book.id, label: book.label }))}
                value={activeBook}
                onChange={setBookId}
              />
            ) : null}
            {directory.loading ? (
              <p role="status" className="text-style-meta tabular-nums">{`Loading names… ${directory.loadedCount.toLocaleString('en-US')} so far`}</p>
            ) : null}
            {directory.failedBooks.length > 0 && directory.entries.length > 0 ? (
              <div role="alert" className="flex min-w-0 flex-wrap items-center gap-2">
                <p className="text-style-body text-pretty text-study-warning-text">{`The names in ${directory.failedBooks.join(' and ')} could not be read, so this list is missing them.`}</p>
                <Button tone="ghost" size="compact" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
              </div>
            ) : null}
          </div>
          {list}
        </section>
      </div>
    </ApplicationShell>
  )
}

// The names the books mention most, computed from the books themselves (how often a name
// appears times how many others it is linked with), never chosen by hand. Full names, one line
// about each.
function OftenMentioned({ entries, failed, onOpen, onShowOnMap }: {
  entries: readonly GraphShelfEntry[]
  failed: boolean
  onOpen: (entry: { id: string; label: string }) => void
  onShowOnMap: (entry: { id: string; label: string }) => void
}) {
  return (
    <section aria-labelledby="people-often-mentioned-heading" className="grid min-w-0 gap-3">
      <h2 id="people-often-mentioned-heading" className="text-style-section text-study-ink">Often mentioned</h2>
      {failed && entries.length === 0 ? (
        <p className="text-style-body text-pretty text-study-muted">The most mentioned names could not be worked out just now. Everyone is listed below.</p>
      ) : (
        <ul role="list" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] gap-3">
          {entries.map((entry) => {
            const kind = entry.kind as NodeKind
            const name = entryName({ kind, label: entry.label })
            const firstAt = entry.anchor ? friendlyReferenceLabel(entry.anchor, entry.anchor) : null
            const line = entry.summary ?? [nodeKindStyle(kind).label, firstAt ? `first at ${firstAt}` : null].filter(Boolean).join(', ')
            const canMap = kind === 'place' || Boolean(entry.anchor)
            return (
              <li key={entry.id} className="group relative grid min-w-0">
                <button
                  type="button"
                  onClick={() => onOpen({ id: entry.id, label: name })}
                  className="grid min-w-0 content-start justify-items-center gap-2 rounded-xl bg-study-overlay p-4 text-center inset-ring inset-ring-study-ink/10 hover:inset-ring-study-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                >
                  <Medallion badgeIcon={NODE_KIND_ICONS[kind]} badgeLabel={nodeKindStyle(kind).label}>
                    {nodeInitials(name)}
                  </Medallion>
                  <span className="max-w-full font-serif text-lg text-balance break-words text-study-ink">{name}</span>
                  <span className="line-clamp-1 max-w-full text-style-meta">{line}</span>
                </button>
                {canMap ? (
                  <button
                    type="button"
                    aria-label={`Show ${name} on map`}
                    title={`Show ${name} on map`}
                    onClick={() => onShowOnMap({ id: entry.id, label: name })}
                    className="absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-study-base/85 text-study-muted opacity-70 shadow-xs transition-opacity hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-study-accent sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  >
                    <GlobeAltIcon aria-hidden="true" className="size-3.5 fill-current" />
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
