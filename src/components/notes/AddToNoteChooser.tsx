import { DocumentTextIcon, PlusIcon, XMarkIcon } from '@heroicons/react/16/solid'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type SyntheticEvent,
} from 'react'
import { createRoot } from 'react-dom/client'

import type { AppendNoteItem, NoteDocument, NoteOrigin, NoteSummary } from '../../domain/notes'
import {
  NotebookRequestError,
  announceNotebookChange,
  appendToNote,
  createNote,
  deleteNote,
  fetchNote,
  fetchNotes,
} from '../../resources/notebook-api'
import { trapTabKey } from '../focus-trap'
import type { ShellContextValue } from '../layout/shell-context'
import { showToast } from '../layout/toast-channel'
import { mergeClassNames } from '../merge-class-names'
import { Button, IconButton, SearchField } from '../primitives'
import {
  EMPTY_CAPTURE_EXPLANATION,
  addedToNoteMessage,
  addingFailedMessage,
  addingFailedNotice,
  capCapture,
  captureAppendRequest,
  captureChooserEntries,
  captureOrigin,
  captureSubject,
  defaultNoteTitle,
  placeChooser,
  type CaptureChooserEntry,
  type CaptureCurrentNote,
  type CaptureItems,
  type ChooserPlacement,
} from './capture'
import { deliverAppendedNote, flushOpenNoteEditors } from './note-action'

// The "Add to note" chooser: the note docked in Note mode, the three most recently changed
// notes, "New note…", and a field that filters every note by title. Picking one writes the
// capture's lines at the end of that note's text and says so in a toast with one action,
// Open. It is an anchored popover on wider screens and a bottom sheet on phones, and it never
// takes over the right panel.

export interface ChooserRequest {
  items: CaptureItems
  heading?: string
  newNoteTitle?: string
  origin?: NoteOrigin
  // The control the chooser is anchored to; focus returns to it when the chooser closes.
  anchor: HTMLElement
  // The Add to note button that opened it, so that button can say it is expanded.
  openerId?: string
  // The frame of the component that asked, read when the chooser acts so it is never stale.
  shell: () => ShellContextValue
}

interface OpenChooser extends ChooserRequest {
  id: number
}

// --- one chooser at a time -------------------------------------------------------------

let openChooser: OpenChooser | null = null
let nextChooserId = 1
const chooserListeners = new Set<() => void>()

function subscribeToChooser(listener: () => void) {
  chooserListeners.add(listener)
  return () => { chooserListeners.delete(listener) }
}

function emitChooser() {
  chooserListeners.forEach((listener) => listener())
}

export function openAddToNoteChooser(request: ChooserRequest) {
  mountChooserHost()
  openChooser = { ...request, id: nextChooserId++ }
  emitChooser()
}

export function closeAddToNoteChooser() {
  if (openChooser === null) return
  openChooser = null
  emitChooser()
}

// The id of the button whose chooser is open, or null.
export function useOpenAddToNoteChooser(): string | null {
  return useSyncExternalStore(subscribeToChooser, () => openChooser?.openerId ?? null, () => null)
}

// The chooser lives in its own small root on document.body rather than inside whatever opened
// it. A name popover or a menu that closes on the next click must not take the chooser, and
// the reader's pick, with it; and the chooser's clicks and keys must never reach the opener's
// own handlers (a verse row that selects on click, a page that moves the verse on ↑ ↓).
let hostMounted = false

function mountChooserHost() {
  if (hostMounted || typeof document === 'undefined') return
  hostMounted = true
  const container = document.createElement('div')
  container.className = 'add-to-note-host'
  document.body.append(container)
  // Its own id prefix, so ids made here (the title, the filter's label) never repeat one the
  // application root has made.
  createRoot(container, { identifierPrefix: 'add-to-note-' }).render(<ChooserHost />)
}

function ChooserHost() {
  const request = useSyncExternalStore(subscribeToChooser, () => openChooser, () => null)
  return request ? <AddToNoteChooser key={request.id} request={request} /> : null
}

// --- the chooser -----------------------------------------------------------------------

const WIDE_QUERY = '(min-width: 40rem)'

function useWideViewport(): boolean {
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia(WIDE_QUERY).matches)
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY)
    const update = () => setWide(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return wide
}

const GROUP_LABELS: Record<'current' | 'recent' | 'match', string> = {
  current: 'Current note',
  recent: 'Recent',
  match: 'Matching notes',
}

// Clicks and keys inside the chooser stop here, so a popover or drawer behind it never reads
// them as a click outside or as its own Escape.
function stopAtChooser(event: SyntheticEvent) {
  event.stopPropagation()
}

function AddToNoteChooser({ request }: { request: OpenChooser }) {
  const wide = useWideViewport()
  const titleId = useId()
  const groupId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const filterBox = useRef<HTMLDivElement>(null)
  const lastAnchorRect = useRef<DOMRect | null>(null)
  const restoreFocus = useRef(true)
  const mounted = useRef(true)
  const resolvedItems = useRef<Promise<readonly AppendNoteItem[]> | null>(null)
  const focusedFirst = useRef(false)

  // The docked note is read once: the chooser is short-lived and answers for the moment it
  // was opened.
  const [dockedId] = useState(() => {
    const { noteMode } = request.shell()
    return noteMode.open ? noteMode.noteId : null
  })
  const [placement, setPlacement] = useState<ChooserPlacement | null>(null)
  const [notes, setNotes] = useState<readonly NoteSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [current, setCurrent] = useState<CaptureCurrentNote | null>(null)
  const [filter, setFilter] = useState('')
  const [filterFocused, setFilterFocused] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [empty, setEmpty] = useState(false)

  const close = useCallback((returnFocus: boolean) => {
    restoreFocus.current = returnFocus
    closeAddToNoteChooser()
  }, [])

  // A phone sheet is modal: the page behind it is inert until the sheet closes. Declared
  // before the focus effect below so the page is live again before focus returns to it.
  useEffect(() => {
    if (wide) return
    const applicationRoot = document.getElementById('root')
    const wasInert = applicationRoot?.hasAttribute('inert') ?? false
    applicationRoot?.setAttribute('inert', '')
    return () => {
      if (applicationRoot && !wasInert) applicationRoot.removeAttribute('inert')
    }
  }, [wide])

  useEffect(() => {
    mounted.current = true
    dialog.current?.focus()
    const anchor = request.anchor
    return () => {
      mounted.current = false
      if (restoreFocus.current && anchor.isConnected) anchor.focus()
    }
  }, [request.anchor])

  useEffect(() => {
    const controller = new AbortController()
    setLoadFailed(false)
    fetchNotes({ signal: controller.signal })
      .then((response) => setNotes(response.notes))
      .catch(() => {
        if (controller.signal.aborted) return
        setNotes((loaded) => loaded ?? [])
        setLoadFailed(true)
      })
    return () => controller.abort()
  }, [loadAttempt])

  // The docked note's title. A note the reader has just started and not typed in yet has no
  // saved file, so it is not listed; it is still the current note.
  useEffect(() => {
    if (dockedId === null || notes === null) return
    const listed = notes.find((note) => note.id === dockedId)
    if (listed) {
      setCurrent({ noteId: dockedId, title: listed.title })
      return
    }
    let cancelled = false
    fetchNote(dockedId)
      .then((note) => { if (!cancelled) setCurrent({ noteId: dockedId, title: note.title }) })
      .catch(() => { if (!cancelled) setCurrent({ noteId: dockedId, title: '' }) })
    return () => { cancelled = true }
  }, [dockedId, notes])

  const { entries, matchCount } = useMemo(
    () => captureChooserEntries({ notes: notes ?? [], current, filter }),
    [current, filter, notes],
  )
  const ready = notes !== null && (dockedId === null || current !== null)
  const tabStop = entries.some((entry) => entry.key === activeKey) ? activeKey : entries[0]?.key ?? null
  const subject = captureSubject(request.items, request.heading)
  const busy = adding !== null
  const filtering = filter.trim().length > 0
  const listedMatches = entries.filter((entry) => entry.kind === 'note').length

  // Anchored below (or above) the control on wider screens, kept inside the viewport while the
  // page scrolls or the chooser grows. A control that has gone away keeps its last place; one
  // that was already gone when the chooser opened (a retry from a toast) centres it.
  const place = useCallback(() => {
    const card = dialog.current
    if (!card || !wide) return
    const size = { width: card.offsetWidth, height: card.offsetHeight }
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    if (request.anchor.isConnected) lastAnchorRect.current = request.anchor.getBoundingClientRect()
    const anchorRect = lastAnchorRect.current ?? {
      top: viewport.height / 2 - size.height / 2 - 8,
      bottom: viewport.height / 2 - size.height / 2 - 8,
      left: viewport.width / 2 - size.width / 2,
      right: viewport.width / 2 + size.width / 2,
    }
    const next = placeChooser(anchorRect, size, viewport)
    setPlacement((previous) => (previous && previous.top === next.top && previous.left === next.left && previous.side === next.side ? previous : next))
  }, [request.anchor, wide])

  useLayoutEffect(() => {
    place()
  }, [place])

  useEffect(() => {
    if (!wide) return
    let frame = 0
    const schedule = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(place)
    }
    const observer = new ResizeObserver(schedule)
    if (dialog.current) observer.observe(dialog.current)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [place, wide])

  // A press anywhere else closes the popover and leaves focus where the reader pressed. The
  // control that opened it toggles it itself.
  useEffect(() => {
    if (!wide) return
    const handlePointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (dialog.current?.contains(event.target) || request.anchor.contains(event.target)) return
      close(false)
    }
    document.addEventListener('pointerdown', handlePointer)
    return () => document.removeEventListener('pointerdown', handlePointer)
  }, [close, request.anchor, wide])

  const optionElements = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
  const focusOption = (index: number) => optionElements()[index]?.focus()
  const focusFilter = () => filterBox.current?.querySelector('input')?.focus()

  // Once the notes are listed, the first entry takes focus, so Enter adds to the current note
  // (or the most recent one) straight away. A reader who has already moved on keeps focus.
  useEffect(() => {
    if (!ready || focusedFirst.current) return
    focusedFirst.current = true
    if (document.activeElement === dialog.current) focusOption(0)
  }, [ready])

  const resolveItems = (): Promise<readonly AppendNoteItem[]> => {
    if (resolvedItems.current === null) {
      const source = request.items
      const pending = Promise.resolve()
        .then(() => (typeof source === 'function' ? source() : source))
        .then((items): readonly AppendNoteItem[] => [...items])
      // A set that failed to load is loaded again on the next pick.
      pending.catch(() => { if (resolvedItems.current === pending) resolvedItems.current = null })
      resolvedItems.current = pending
    }
    return resolvedItems.current
  }

  async function capture(key: string, title: string, write: (capture: { items: readonly AppendNoteItem[]; heading?: string }) => Promise<{ note: NoteDocument; created: boolean }>) {
    setAdding(key)
    setFailure(null)
    try {
      const resolved = await resolveItems()
      if (resolved.length === 0) {
        if (mounted.current) setEmpty(true)
        return
      }
      const { note, created } = await write(capCapture(resolved, request.heading))
      announceNotebookChange('notes')
      deliverAppendedNote(note)
      if (mounted.current) close(true)
      if (created) request.shell().openNoteMode(note.id)
      showToast({ message: addedToNoteMessage(note.title), action: { label: 'Open', onAct: () => request.shell().openNoteMode(note.id) } })
    } catch {
      if (mounted.current) {
        setFailure({ key, message: addingFailedMessage(title) })
      } else {
        // The reader closed the chooser while it was still adding; the outcome still reaches them.
        showToast({ message: addingFailedNotice(title), tone: 'warning', action: { label: 'Try again', onAct: () => openAddToNoteChooser(request) } })
      }
    } finally {
      if (mounted.current) setAdding(null)
    }
  }

  const addToExistingNote = (entry: Extract<CaptureChooserEntry, { kind: 'note' }>) => capture(entry.key, entry.title, async ({ items, heading }) => {
    // Pending typing in an editor showing this note is saved first, so the append lands after it.
    await flushOpenNoteEditors(entry.noteId)
    const listed = notes?.find((note) => note.id === entry.noteId)
    const append = async (baseUpdatedAt?: string) => (await appendToNote(entry.noteId, captureAppendRequest({ items, heading, baseUpdatedAt }))).note
    try {
      return { note: await append(listed?.updatedAt), created: false }
    } catch (error) {
      if (!(error instanceof NotebookRequestError)) throw error
      // The note changed since the chooser listed it (often the save just made above): append
      // to the version saved now, once.
      if (error.problem.code === 'version-conflict') {
        const latest = error.current ?? await fetchNote(entry.noteId)
        return { note: await append(latest.updatedAt), created: false }
      }
      // The docked note is a draft with no saved file yet; this capture is what saves it.
      if (error.status === 404 && entry.group === 'current') {
        await createNote({ id: entry.noteId, origin: request.origin ?? captureOrigin(request.shell().activePlace, new Date()) })
        return { note: await append(), created: false }
      }
      throw error
    }
  })

  const addToNewNote = () => capture('new', 'a new note', async ({ items, heading }) => {
    // Titled by the set's own heading, never by the "first 200 of …" line written under it.
    const title = request.newNoteTitle?.trim() || defaultNoteTitle(items, request.heading)
    const created = await createNote({ title, origin: request.origin ?? captureOrigin(request.shell().activePlace, new Date()) })
    try {
      const { note } = await appendToNote(created.id, captureAppendRequest({ items, heading, noteTitle: title }))
      return { note, created: true }
    } catch (error) {
      // Nothing half-written: the empty note this capture just started is removed again.
      await deleteNote(created.id).catch(() => undefined)
      throw error
    }
  })

  const pick = (entry: CaptureChooserEntry) => {
    if (busy || empty) return
    void (entry.kind === 'new' ? addToNewNote() : addToExistingNote(entry))
  }

  const handleOptionKey = (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
    const last = entries.length - 1
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (index >= last) focusFilter()
      else focusOption(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (index <= 0) focusFilter()
      else focusOption(index - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusOption(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusOption(last)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      pick(entries[index])
    } else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // Typing on the list goes to the filter.
      event.preventDefault()
      setFilter((text) => text + event.key)
      focusFilter()
    }
  }

  const handleFilterKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusOption(0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusOption(entries.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (entries[0]) pick(entries[0])
    }
  }

  const handleDialogKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
      return
    }
    trapTabKey(event.nativeEvent, dialog.current)
  }

  const renderOption = (entry: CaptureChooserEntry, index: number) => {
    const isNew = entry.kind === 'new'
    const Icon = isNew ? PlusIcon : DocumentTextIcon
    const meta = adding === entry.key ? 'Adding…' : isNew ? null : entry.excerpt || null
    // While the reader types in the filter, the entry Enter will pick is marked.
    const enterPicks = filterFocused && index === 0
    return (
      <div
        key={entry.key}
        role="option"
        tabIndex={entry.key === tabStop ? 0 : -1}
        aria-selected={entry.key === tabStop}
        aria-disabled={busy || empty || undefined}
        onFocus={() => setActiveKey(entry.key)}
        onClick={() => pick(entry)}
        onKeyDown={(event) => handleOptionKey(event, index)}
        className={mergeClassNames(
          'flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 hover:bg-study-ink/5 focus-visible:bg-study-accent-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent aria-disabled:cursor-default aria-disabled:hover:bg-transparent',
          adding !== null && adding !== entry.key && 'opacity-60',
          enterPicks && 'bg-study-accent-soft',
          isNew && entries.length > 1 && 'mt-1',
        )}
      >
        <Icon aria-hidden="true" className={mergeClassNames('size-4 shrink-0', isNew ? 'fill-study-accent-text' : 'fill-study-muted')} />
        <span className="grid min-w-0 flex-1">
          <span className={mergeClassNames('truncate text-style-body', isNew ? 'font-medium text-study-accent-text' : 'text-study-ink')}>
            {isNew ? 'New note…' : entry.title}
          </span>
          {meta ? <span className="truncate text-style-meta">{meta}</span> : null}
        </span>
      </div>
    )
  }

  // Consecutive entries of the same group share one label; "New note…" stands on its own.
  const sections: { group: 'current' | 'recent' | 'match' | null; entries: { entry: CaptureChooserEntry; index: number }[] }[] = []
  entries.forEach((entry, index) => {
    const group = entry.kind === 'note' ? entry.group : null
    const previous = sections.at(-1)
    if (previous && previous.group === group) previous.entries.push({ entry, index })
    else sections.push({ group, entries: [{ entry, index }] })
  })

  const card = (
    <div
      ref={dialog}
      role="dialog"
      aria-labelledby={titleId}
      aria-modal={wide ? undefined : true}
      tabIndex={-1}
      onKeyDown={handleDialogKey}
      style={wide ? { top: placement?.top ?? 0, left: placement?.left ?? 0 } : undefined}
      className={wide
        ? 'fixed z-[60] flex max-h-[min(30rem,calc(100dvh-1rem))] w-80 flex-col overflow-hidden rounded-lg bg-study-overlay shadow-lg ring-1 ring-study-ink/10 outline-none motion-safe:animate-[popover-rise_0.15s_ease-out]'
        : 'flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-study-elevated pb-[env(safe-area-inset-bottom)] shadow-xl inset-ring inset-ring-study-ink/10 outline-none'}
    >
      <div className={mergeClassNames('flex items-center gap-2 pl-4', wide ? 'pt-3 pr-4 pb-1' : 'border-b panel-divider py-2 pr-2')}>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-style-section text-study-ink">Add to note</h2>
          {subject ? <p className="truncate text-style-meta">{subject}</p> : null}
        </div>
        {wide ? null : (
          <IconButton label="Close" onClick={() => close(true)}>
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1">
        {notes === null ? (
          <div role="status" aria-label="Loading your notes" className="grid gap-1.5 px-2.5 py-2">
            {[0, 1, 2].map((row) => <div key={row} className="h-7 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
          </div>
        ) : null}
        {filtering && listedMatches === 0 && notes !== null ? (
          <p role="status" className="px-2.5 pt-2 pb-1 text-pretty text-style-meta">No note matches “{filter.trim()}”.</p>
        ) : null}

        <div ref={list} role="listbox" aria-labelledby={titleId} aria-busy={busy || undefined}>
          {sections.map((section) => section.group === null
            ? section.entries.map(({ entry, index }) => renderOption(entry, index))
            : (
                <div key={section.group} role="group" aria-labelledby={`${groupId}-${section.group}`}>
                  <div id={`${groupId}-${section.group}`} role="presentation" className="px-2.5 pt-2 pb-1 text-style-label">{GROUP_LABELS[section.group]}</div>
                  {section.entries.map(({ entry, index }) => renderOption(entry, index))}
                </div>
              ))}
        </div>

        {filtering && matchCount > listedMatches ? (
          <p className="px-2.5 pt-1 pb-2 text-style-meta">Showing {listedMatches} of {matchCount.toLocaleString('en-US')}. Keep typing to narrow them down.</p>
        ) : null}
      </div>

      {failure ? (
        <p role="alert" className="mx-3 mb-2 rounded-lg bg-study-danger/10 px-3 py-2 text-pretty text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">{failure.message}</p>
      ) : null}
      {empty ? (
        <p role="status" className="mx-3 mb-2 rounded-lg bg-study-surface px-3 py-2 text-pretty text-style-body text-study-text inset-ring inset-ring-study-ink/10">{EMPTY_CAPTURE_EXPLANATION}</p>
      ) : null}
      {loadFailed ? (
        <div role="alert" className="mx-3 mb-2 flex items-center gap-2">
          <p className="min-w-0 flex-1 text-pretty text-style-meta text-study-danger-text">Your notes could not be listed.</p>
          <Button size="compact" tone="ghost" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</Button>
        </div>
      ) : null}
      <p role="status" className="sr-only">{busy ? 'Adding…' : ''}</p>

      <div ref={filterBox} className="border-t panel-divider p-2">
        <SearchField
          label="Filter notes"
          name="add-to-note-filter"
          placeholder="Filter notes"
          value={filter}
          onChange={setFilter}
          inputProps={{
            autoComplete: 'off',
            spellCheck: false,
            onKeyDown: handleFilterKey,
            onFocus: () => setFilterFocused(true),
            onBlur: () => setFilterFocused(false),
          }}
        />
      </div>
    </div>
  )

  if (wide) {
    return (
      <div onPointerDown={stopAtChooser} onMouseDown={stopAtChooser} onClick={stopAtChooser}>
        {card}
      </div>
    )
  }
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end bg-study-scrim/70"
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) close(true)
      }}
      onMouseDown={stopAtChooser}
      onClick={stopAtChooser}
    >
      {card}
    </div>
  )
}
