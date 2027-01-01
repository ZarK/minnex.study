import {
  ArrowLeftIcon,
  ChevronDownIcon,
  FolderIcon,
  MapIcon,
  PencilSquareIcon,
  StarIcon,
  XMarkIcon,
} from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { ApplicationShell, showToast, useShell } from '../components/layout'
import { mergeClassNames } from '../components/merge-class-names'
import { HighlightLibrary } from '../components/notes/HighlightLibrary'
import { NoteEditor, type NoteEditorHandle } from '../components/notes/NoteEditor'
import { linkSetSignature, noteLinkUris, parseNoteLinkUri } from '../components/notes/note-markdown'
import { LinkedFrom, PeopleInPassages, ProjectionSkeleton, ReadView } from '../components/notes/NoteProjections'
import {
  NOTE_SORT_LABELS,
  NOTHING_ON_MAP_REASON,
  folderLabel,
  folderTree,
  hasTag,
  noteHasPlaceOnMap,
  noteMatchesFilter,
  notesCountLabel,
  originLines,
  sameShelf,
  shelfFromRoute,
  shelfNotes,
  shelfRouteFields,
  shelfTitle,
  sortNotes,
  tagsInUse,
  type NoteSortOrder,
  type NotesShelf,
  type ReadEntry,
} from '../components/notes/notes-home'
import { useNoteContext } from '../components/notes/use-note-context'
import { ObjectActionButton, ObjectOverflowMenu, type ObjectMenuItem } from '../components/objects/ObjectCard'
import { Button, IconButton, PopoverCard, SearchField, SegmentedControl } from '../components/primitives'
import type { Highlighter, NoteCollection, NoteDocument, NotePatch, NoteSummary, NoteTarget } from '../domain/notes'
import { objectRefFromNoteTarget } from '../domain/object-ref'
import { useCorpora } from '../resources/corpus-api'
import {
  NotebookRequestError,
  announceNotebookChange,
  createCollection,
  createNote,
  deleteCollection,
  deleteNote,
  fetchCollections,
  fetchHighlighters,
  fetchNote,
  fetchNotes,
  onNotebookChange,
  restoreNote,
  saveNote,
  updateCollection,
} from '../resources/notebook-api'
import { encodeNoteSectionSource, parseNoteSourceId } from '../resources/source-references'
import type { AppRoute, NoteView, SourceRef } from './app-routes'
import { readViewState, writeViewState } from './view-state'
import type { WorkspaceProperties } from './workspace-contract'
import { preferences } from '../preferences.ts'

// Notes: the reader's own text, in which everything they collect is a visible line. One header
// row (the folder picker as its title, and New note), a list column (Notes | Highlights, Filter
// notes, the order, the rows), and the open note: its title, one meta line, Write | Read with
// Show on map, then the text. There is no right panel here; the docked Note waits while Notes
// itself is the editor.
//
// The route names the open note and its view (`#/note/<id>?view=read`) or the listed folder
// (`#/notes?folder=<id>`, `?shelf=highlights|archived`). A note just started is a draft with no
// file and no address until the reader writes in it; an untouched draft is never saved.

const SORT_STORAGE_KEY = 'minnex-study-notes-sort'
const LEGACY_SORT_STORAGE_KEY = 'memex-study-notes-sort'
// Which folder the list showed when a note was opened, kept with that history entry so Back
// shows the same list beside it.
const SHELF_VIEW_KEY = 'notes-shelf'
const FILTER_DELAY_MS = 160

const VIEW_OPTIONS: readonly { label: string; value: NoteView }[] = [
  { label: 'Write', value: 'write' },
  { label: 'Read', value: 'read' },
]
const LIST_OPTIONS: readonly { label: string; value: 'notes' | 'highlights' }[] = [
  { label: 'Notes', value: 'notes' },
  { label: 'Highlights', value: 'highlights' },
]

function readSortPreference(): NoteSortOrder {
  try {
    const stored = preferences.getItem(SORT_STORAGE_KEY) ?? preferences.getItem(LEGACY_SORT_STORAGE_KEY)
    return stored === 'created' || stored === 'title' ? stored : 'updated'
  } catch {
    return 'updated'
  }
}

function writeSortPreference(order: NoteSortOrder) {
  try {
    preferences.setItem(SORT_STORAGE_KEY, order)
  } catch {
    // The order still applies for this visit.
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
}

function noteTitle(note: { title: string }): string {
  return note.title.trim() || 'Untitled note'
}

function listRoute(shelf: NotesShelf): AppRoute {
  return { view: 'notes', ...shelfRouteFields(shelf) }
}

function rememberedShelf(): NotesShelf | null {
  const stored = readViewState<{ folderId?: string; shelf?: 'highlights' | 'archived' }>(SHELF_VIEW_KEY)
  return stored && typeof stored === 'object' ? shelfFromRoute(stored) : null
}

export function NotesWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  const corporaState = useCorpora()
  const [notes, setNotes] = useState<readonly NoteSummary[] | null>(null)
  const [unreadable, setUnreadable] = useState(0)
  const [folders, setFolders] = useState<readonly NoteCollection[]>([])
  const [highlighters, setHighlighters] = useState<readonly Highlighter[]>([])
  const [listProblem, setListProblem] = useState<string | null>(null)
  const [shelf, setShelf] = useState<NotesShelf>(() => (route.noteId ? rememberedShelf() : null) ?? shelfFromRoute(route))
  const [filter, setFilter] = useState('')
  const [fullTextMatches, setFullTextMatches] = useState<ReadonlySet<string> | null>(null)
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [sortOrder, setSortOrder] = useState<NoteSortOrder>(readSortPreference)
  const [openNote, setOpenNote] = useState<NoteDocument | null>(null)
  // The open note while it is a draft with no file: the folder it was started in is saved with
  // its first words.
  const [draft, setDraft] = useState<{ id: string; collectionId: string | null } | null>(null)
  const [openProblem, setOpenProblem] = useState<string | null>(null)
  // What the open note links, as a set; its resolved links reload only when this changes.
  const [signature, setSignature] = useState<string | null>(null)
  const [panel, setPanel] = useState<'tags' | 'folder' | 'details' | null>(null)
  const editor = useRef<NoteEditorHandle>(null)
  // The folder name on the meta line: focus returns here when a details panel closes.
  const metaAnchor = useRef<HTMLButtonElement>(null)

  const noteId = route.noteId ? parseNoteSourceId(route.noteId).noteId : null
  const view: NoteView = route.noteView === 'read' ? 'read' : 'write'
  const routeReference = useRef(route)
  routeReference.current = route
  const openNoteReference = useRef(openNote)
  openNoteReference.current = openNote
  const draftReference = useRef(draft)
  draftReference.current = draft
  const shelfReference = useRef(shelf)
  shelfReference.current = shelf

  // --- the notebook ----------------------------------------------------------------------

  const refreshNotes = useCallback(async () => {
    try {
      const response = await fetchNotes({ archived: true })
      setNotes(response.notes)
      setUnreadable(response.unreadable)
      setListProblem(null)
    } catch (error) {
      setListProblem(error instanceof Error ? error.message : 'Your notes could not be listed.')
      setNotes((current) => current ?? [])
    }
  }, [])

  const refreshFolders = useCallback(() => {
    fetchCollections().then((response) => setFolders(response.collections)).catch(() => undefined)
  }, [])

  const refreshHighlighters = useCallback(() => {
    fetchHighlighters().then((response) => setHighlighters(response.highlighters)).catch(() => undefined)
  }, [])

  useEffect(() => {
    void refreshNotes()
    refreshFolders()
    refreshHighlighters()
  }, [refreshFolders, refreshHighlighters, refreshNotes])

  // Another place (or this one) changed the notebook. The list follows; the open note takes in
  // a newer saved version (lines added from elsewhere) through its editor, which keeps the
  // reader's caret and any unsaved typing.
  useEffect(() => onNotebookChange((change) => {
    if (change === 'collections') { refreshFolders(); return }
    if (change === 'highlighters') { refreshHighlighters(); return }
    if (change !== 'notes') return
    void refreshNotes()
    const current = openNoteReference.current
    if (!current || draftReference.current?.id === current.id) return
    fetchNote(current.id)
      .then((fresh) => { if (openNoteReference.current?.id === fresh.id) editor.current?.receive(fresh) })
      .catch(() => undefined)
  }), [refreshFolders, refreshHighlighters, refreshNotes])

  // --- the route ---------------------------------------------------------------------------

  // The note the route names opens here, after any pending typing in the one before it is
  // saved. A route without a note closes a saved note; a draft stays, since it has no address.
  const loadSequence = useRef(0)
  useEffect(() => {
    const current = openNoteReference.current
    if (noteId && current?.id === noteId) return
    if (!noteId) {
      if (current && draftReference.current?.id !== current.id) {
        void editor.current?.flush()
        setOpenNote(null)
        setOpenProblem(null)
      }
      return
    }
    const sequence = ++loadSequence.current
    setOpenProblem(null)
    void (async () => {
      await editor.current?.flush()
      try {
        const loaded = await fetchNote(noteId)
        if (sequence !== loadSequence.current) return
        setOpenNote(loaded)
        setDraft(null)
        setSignature(linkSetSignature(loaded.markdown))
        setPanel(null)
      } catch (error) {
        if (sequence !== loadSequence.current) return
        setOpenNote(null)
        setDraft(null)
        setOpenProblem(error instanceof NotebookRequestError && error.status === 404
          ? 'That note is not here any more. It may have been deleted.'
          : error instanceof Error ? error.message : 'This note could not be opened.')
      }
    })()
  }, [noteId])

  // The listed folder follows the route: a list route names it; a note's entry remembers the
  // list that was beside it.
  const shelfRouteKey = noteId ? `note:${noteId}` : JSON.stringify(shelfRouteFields(shelfFromRoute(route)))
  useEffect(() => {
    const next = routeReference.current.noteId ? rememberedShelf() : shelfFromRoute(routeReference.current)
    if (next && !sameShelf(next, shelfReference.current)) setShelf(next)
  }, [shelfRouteKey])

  // Full-text matches for "Filter notes" come from the server (the whole text, not only the
  // excerpt); titles, excerpts, and tags also match locally at once.
  useEffect(() => {
    const text = filter.trim()
    if (text.length === 0) { setFullTextMatches(null); return }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetchNotes({ archived: true, query: text, signal: controller.signal })
        .then((response) => setFullTextMatches(new Set(response.notes.map((note) => note.id))))
        .catch(() => { if (!controller.signal.aborted) setFullTextMatches(null) })
    }, FILTER_DELAY_MS)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [filter, notes])

  // --- opening and leaving notes -------------------------------------------------------------

  const pushNote = (id: string, title?: string) => {
    onNavigate({ view: 'notes', noteId: id }, { mode: 'push', title })
    writeViewState(SHELF_VIEW_KEY, shelfRouteFields(shelfReference.current))
  }

  // Pending typing is saved first: a draft's first save gives it its own entry, and the note
  // asked for must open after that, never be overtaken by it.
  const openNoteInPlace = async (id: string, title?: string) => {
    await editor.current?.flush()
    pushNote(id, title)
  }

  const selectShelf = async (next: NotesShelf) => {
    await editor.current?.flush()
    // An untouched draft is left behind with the list it was started in.
    if (draftReference.current) {
      setDraft(null)
      setOpenNote(null)
    }
    setShelf(next)
    setTagFilter(null)
    onNavigate(listRoute(next), { mode: 'push', title: shelfTitle(next, folders) })
  }

  const backToList = async () => {
    await editor.current?.flush()
    if (draftReference.current) {
      setDraft(null)
      setOpenNote(null)
    }
    if (routeReference.current.noteId) onNavigate(listRoute(shelfReference.current), { mode: 'push', title: shelfTitle(shelfReference.current, folders) })
  }

  // "New note" shows a selected "Untitled note · Draft" row at once with the caret in its title.
  // An untouched draft is reused rather than stacked.
  const startNote = async () => {
    await editor.current?.flush()
    const currentDraft = draftReference.current
    if (currentDraft && openNoteReference.current?.id === currentDraft.id) {
      document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note title"]')?.focus()
      return
    }
    const listed = shelfReference.current
    const startShelf: NotesShelf = listed.kind === 'archived' || listed.kind === 'highlights' ? { kind: 'all' } : listed
    try {
      const note = await createNote({ origin: { kind: 'blank' } })
      setDraft({ id: note.id, collectionId: startShelf.kind === 'folder' ? startShelf.folderId : null })
      setOpenNote(note)
      setOpenProblem(null)
      setSignature(null)
      setPanel(null)
      setShelf(startShelf)
      const current = routeReference.current
      if (current.noteId || !sameShelf(startShelf, shelfFromRoute(current))) onNavigate(listRoute(startShelf), { mode: 'push', title: shelfTitle(startShelf, folders) })
    } catch (error) {
      showToast({ message: error instanceof Error ? error.message : 'A new note could not be started.', tone: 'warning' })
    }
  }

  // Every saved version of the open note passes through here: its first save gives a draft its
  // address, a new title renames the history entry, a new set of links reloads what they are.
  const adoptSaved = (saved: NoteDocument) => {
    if (openNoteReference.current?.id !== saved.id) return
    const previous = openNoteReference.current
    setOpenNote(saved)
    setSignature(linkSetSignature(saved.markdown))
    if (draftReference.current?.id === saved.id) {
      setDraft(null)
      draftReference.current = null
      pushNote(saved.id, noteTitle(saved))
      return
    }
    if (previous && previous.title !== saved.title && routeReference.current.noteId === saved.id) {
      onNavigate(routeReference.current, { mode: 'replace', title: noteTitle(saved) })
    }
  }

  // Changes to the note's details (folder, tags, pin, archive) are written beside the text;
  // the editor takes the new version so its next save builds on it.
  const patchOpenNote = async (patch: NotePatch): Promise<NoteDocument | null> => {
    const current = openNoteReference.current
    if (!current) return null
    try {
      await editor.current?.flush()
      const saved = await saveNote(current.id, patch)
      editor.current?.receive(saved)
      adoptSaved(saved)
      announceNotebookChange('notes')
      return saved
    } catch (error) {
      showToast({ message: error instanceof Error ? error.message : 'That change could not be saved.', tone: 'warning' })
      return null
    }
  }

  const removeOpenNote = async () => {
    const removed = openNoteReference.current
    if (!removed) return
    await editor.current?.flush()
    const listed = shelfReference.current
    if (draftReference.current?.id === removed.id) {
      // A draft has no file: leaving it is all there is to deleting it.
      setDraft(null)
      setOpenNote(null)
      return
    }
    try {
      await deleteNote(removed.id)
      setOpenNote(null)
      announceNotebookChange('notes')
      // The deleted note's entry becomes the list, so Back never lands on a note that is gone.
      onNavigate(listRoute(listed), { mode: 'replace', title: shelfTitle(listed, folders) })
      showToast({
        message: `“${noteTitle(removed)}” was deleted`,
        action: {
          label: 'Undo',
          onAct: () => {
            restoreNote(removed.id)
              .then((note) => { announceNotebookChange('notes'); shell.openObject({ kind: 'note', noteId: note.id }) })
              .catch(() => showToast({ message: 'The note could not be brought back.', tone: 'warning' }))
          },
        },
      })
    } catch (error) {
      showToast({ message: error instanceof Error ? error.message : 'The note could not be deleted.', tone: 'warning' })
    }
  }

  const toggleArchived = async () => {
    const current = openNoteReference.current
    if (!current) return
    const archiving = !current.archived
    const saved = await patchOpenNote({ archived: archiving })
    if (!saved) return
    showToast(archiving
      ? { message: `“${noteTitle(saved)}” is archived`, action: { label: 'Undo', onAct: () => { void saveNote(saved.id, { archived: false }).then((restored) => { editor.current?.receive(restored); adoptSaved(restored); announceNotebookChange('notes') }) } } }
      : { message: `“${noteTitle(saved)}” is back with your notes` })
  }

  const closePanel = () => {
    setPanel(null)
    window.requestAnimationFrame(() => metaAnchor.current?.focus())
  }

  const switchView = (next: NoteView) => {
    const current = openNoteReference.current
    if (!current || next === view) return
    // The saved text is what Read shows; saving reloads the links when they changed.
    void editor.current?.flush()
    const from = routeReference.current
    onNavigate(
      { view: 'notes', noteId: current.id, noteView: next === 'read' ? 'read' : undefined, from: from.from, fromLabel: from.fromLabel },
      { mode: 'replace', title: noteTitle(current) },
    )
  }

  // --- opening what the note links ------------------------------------------------------------

  const noteSource = (id: string): SourceRef => ({ kind: 'note', noteId: id })

  const openTarget = (target: NoteTarget) => {
    const current = openNoteReference.current
    if (target.kind === 'note') {
      void openNoteInPlace(target.noteId)
      return
    }
    void editor.current?.flush()
    // A passage or highlight opened from a note steps through that note in Reading.
    const stepping = current && (target.kind === 'reference' || target.kind === 'highlight') ? { source: noteSource(current.id) } : undefined
    shell.openObject(objectRefFromNoteTarget(target), stepping)
  }

  const readEntry = (entry: ReadEntry) => {
    const current = openNoteReference.current
    if (!current) return
    void editor.current?.flush().then(() => {
      if (entry.link.target.kind === 'highlight') shell.openObject({ kind: 'highlight', highlightId: entry.link.target.highlightId }, { source: noteSource(current.id), item: entry.item })
      else shell.readSource(noteSource(current.id), entry.item)
    })
  }

  const readAll = () => {
    const current = openNoteReference.current
    if (current) void editor.current?.flush().then(() => shell.readSource(noteSource(current.id), 1))
  }

  const showNoteOnMap = () => {
    const current = openNoteReference.current
    if (current) void editor.current?.flush().then(() => shell.showOnMap(noteSource(current.id)))
  }

  const showSectionOnMap = (section: string) => {
    const current = openNoteReference.current
    if (current) void editor.current?.flush().then(() => shell.showOnMap(encodeNoteSectionSource(current.id, section)))
  }

  const showFolderOnMap = (folderId: string) => {
    void editor.current?.flush().then(() => shell.showOnMap({ kind: 'folder', folderId }))
  }

  // --- what the list shows -----------------------------------------------------------------

  const savedOpenId = openNote && draft?.id !== openNote.id ? openNote.id : null
  const noteContext = useNoteContext(savedOpenId, savedOpenId ? signature : null)
  const activeNotes = useMemo(() => (notes ?? []).filter((note) => !note.archived), [notes])
  const archivedCount = (notes ?? []).length - activeNotes.length
  const listed = useMemo(() => shelfNotes(notes ?? [], folders, shelf), [folders, notes, shelf])
  const tags = useMemo(() => {
    const inUse = tagsInUse(listed)
    return tagFilter && !inUse.some((tag) => tag.toLowerCase() === tagFilter.toLowerCase()) ? [...inUse, tagFilter] : inUse
  }, [listed, tagFilter])
  const rows = useMemo(() => sortNotes(listed.filter((note) =>
    (filter.trim().length === 0 || noteMatchesFilter(note, filter) || fullTextMatches?.has(note.id) === true)
    && (!tagFilter || hasTag(note, tagFilter)),
  ), sortOrder), [filter, fullTextMatches, listed, sortOrder, tagFilter])
  const title = shelfTitle(shelf, folders)
  const firstUse = notes !== null && notes.length === 0 && !openNote && !noteId && listProblem === null && shelf.kind !== 'highlights'
  const noteOpen = openNote !== null || noteId !== null

  const mappable = useMemo(() => {
    if (!openNote) return false
    if (noteContext.context) return noteHasPlaceOnMap(noteContext.context.links)
    return noteHasPlaceOnMap(noteLinkUris(openNote.markdown).map((uri) => parseNoteLinkUri(uri)).filter((target) => target !== null).map((target) => ({ target })))
  }, [noteContext.context, openNote])

  // --- the header row --------------------------------------------------------------------------

  const header = (
    <div className="flex min-w-0 items-center gap-3 px-4 py-3 sm:px-5">
      <h1 className="min-w-0 flex-1">
        <FolderPicker
          title={shelf.kind === 'highlights' ? 'Highlights' : title}
          shelf={shelf}
          folders={folders}
          notes={notes ?? []}
          archivedCount={archivedCount}
          onSelect={(next) => void selectShelf(next)}
          onShowFolderOnMap={showFolderOnMap}
        />
      </h1>
      {shelf.kind === 'folder' && listed.length > 0 ? (
        <Button tone="secondary" size="compact" aria-label={`Show folder ${title} on map`} onClick={() => showFolderOnMap(shelf.folderId)}>
          <MapIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          <span className="max-sm:sr-only">Show folder on map</span>
        </Button>
      ) : null}
      {firstUse ? null : (
        <Button tone="primary" aria-label="New note" onClick={() => void startNote()}>
          <PencilSquareIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          <span className="max-sm:sr-only">New note</span>
        </Button>
      )}
    </div>
  )

  const listSwitch = (value: 'notes' | 'highlights') => (
    <SegmentedControl
      label="Show notes or highlights"
      className="w-fit flex-wrap self-start justify-self-start"
      options={LIST_OPTIONS}
      value={value}
      onChange={(next) => {
        if (next === value) return
        void selectShelf(next === 'highlights' ? { kind: 'highlights' } : { kind: 'all' })
      }}
    />
  )

  // The first visit: one sentence and one New note. Highlights made while reading stay one
  // switch away.
  if (firstUse) {
    return (
      <ApplicationShell header={header} inspector={null}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="px-4 pt-4 sm:px-6">{listSwitch('notes')}</div>
          <div className="grid min-h-0 flex-1 place-items-center p-8">
            <div className="grid max-w-sm justify-items-center gap-4 text-center">
              <p className="text-pretty text-style-body text-study-muted">Notes collect what you write and the passages, people and places you add from anywhere.</p>
              <Button tone="primary" onClick={() => void startNote()}>
                <PencilSquareIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                New note
              </Button>
            </div>
          </div>
        </div>
      </ApplicationShell>
    )
  }

  // --- the list column ---------------------------------------------------------------------------

  if (shelf.kind === 'highlights' && !noteOpen) {
    return (
      <ApplicationShell header={header} inspector={null}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="px-4 pt-4 sm:px-6">{listSwitch('highlights')}</div>
          <div className="flex min-h-0 flex-1">
            <HighlightLibrary
              corpora={corporaState.corpora}
              highlighters={highlighters}
              onOpenNote={(id) => {
                // The note opens beside the list of notes, not the highlights.
                shelfReference.current = { kind: 'all' }
                setShelf({ kind: 'all' })
                void openNoteInPlace(id)
              }}
              onOpenTarget={(target) => shell.openObject(objectRefFromNoteTarget(target))}
              onProblem={(message) => showToast({ message, tone: 'warning' })}
            />
          </div>
        </div>
      </ApplicationShell>
    )
  }

  const hasVisibleDraft = Boolean(draft && openNote?.id === draft.id && filter.trim().length === 0 && !tagFilter)
  const draftRow = hasVisibleDraft && openNote ? (
    <li>
      <button
        type="button"
        aria-current="true"
        onClick={() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note title"]')?.focus()}
        className="grid w-full gap-1 border-b border-l-2 border-l-study-accent panel-divider bg-study-elevated px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
      >
        <span className="truncate text-reading text-base font-medium text-study-ink">{noteTitle(openNote)}</span>
        <span className="text-style-meta">Draft · not saved yet</span>
      </button>
    </li>
  ) : null

  const listColumn = (
    <section aria-label={title} className={mergeClassNames('min-h-0 w-full shrink-0 flex-col overflow-y-auto overscroll-contain border-r panel-divider lg:flex lg:w-80', noteOpen ? 'hidden' : 'flex')}>
      <div className="grid grid-cols-1 gap-3 px-4 pt-4 pb-3">
        {listSwitch('notes')}
        <SearchField label="Filter notes" name="notes-filter" placeholder="Filter notes" value={filter} onChange={setFilter} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 truncate text-style-meta">{notes === null ? '' : notesCountLabel(rows.length, hasVisibleDraft)}</p>
          <label className="sr-only" htmlFor="notes-sort">Order notes by</label>
          <select
            id="notes-sort"
            value={sortOrder}
            onChange={(event) => {
              const next = event.target.value as NoteSortOrder
              setSortOrder(next)
              writeSortPreference(next)
            }}
            className="rounded-md bg-transparent py-1 pr-6 pl-2 text-style-meta hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            {(Object.keys(NOTE_SORT_LABELS) as NoteSortOrder[]).map((order) => <option key={order} value={order}>{NOTE_SORT_LABELS[order]}</option>)}
          </select>
        </div>
        {tags.length > 0 ? (
          <ul role="list" aria-label="Tags" className="flex flex-wrap gap-1.5">
            {tags.map((tag) => {
              const active = tagFilter !== null && tag.toLowerCase() === tagFilter.toLowerCase()
              return (
                <li key={tag}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTagFilter(active ? null : tag)}
                    className={mergeClassNames(
                      'inline-flex min-h-7 items-center rounded-md px-2 py-0.5 text-style-meta font-medium focus-visible:outline-2 focus-visible:outline-study-accent',
                      active ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent' : 'bg-study-elevated text-study-text inset-ring inset-ring-study-ink/8 hover:bg-study-ink/5',
                    )}
                  >
                    {tag}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>
      {listProblem ? (
        <div role="alert" className="mx-4 mb-2 flex items-center gap-2 rounded-lg bg-study-danger/10 p-3 text-study-danger-text inset-ring inset-ring-study-danger/20">
          <p className="min-w-0 flex-1 text-pretty text-style-body">{listProblem}</p>
          <Button size="compact" tone="secondary" onClick={() => void refreshNotes()}>Try again</Button>
        </div>
      ) : null}
      {unreadable > 0 ? <p role="status" className="mx-4 mb-2 text-pretty text-style-meta text-study-warning-text">{unreadable} note file{unreadable === 1 ? '' : 's'} could not be read and {unreadable === 1 ? 'is' : 'are'} left untouched on disk.</p> : null}
      {notes === null ? <div className="px-4 py-2"><ProjectionSkeleton rows={5} /></div> : (
        <ul role="list">
          {draftRow}
          {rows.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                aria-current={openNote?.id === note.id ? 'true' : undefined}
                onClick={() => { if (openNote?.id !== note.id || routeReference.current.noteId !== note.id) void openNoteInPlace(note.id, noteTitle(note)) }}
                className={mergeClassNames(
                  'grid w-full grid-cols-[minmax(0,1fr)] gap-1 border-b border-l-2 panel-divider px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent',
                  openNote?.id === note.id ? 'border-l-study-accent bg-study-elevated' : 'border-l-transparent hover:bg-study-ink/3',
                )}
              >
                <span className="flex min-w-0 items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    {note.pinned ? <StarIcon role="img" aria-label="Pinned" className="size-3.5 shrink-0 translate-y-0.5 fill-study-muted" /> : null}
                    <span className="min-w-0 truncate text-reading text-base font-medium text-study-ink">{noteTitle(note)}</span>
                  </span>
                  <span className="shrink-0 text-style-meta">{formatDate(note.updatedAt)}</span>
                </span>
                {note.excerpt ? <span className="line-clamp-2 text-pretty text-style-body text-study-muted">{note.excerpt}</span> : null}
                {note.linkCount > 0 || (shelf.kind !== 'folder' && note.collectionId) ? (
                  <span className="flex min-w-0 items-center gap-3 text-style-meta">
                    {note.linkCount > 0 ? <span className="shrink-0">{note.linkCount} link{note.linkCount === 1 ? '' : 's'}</span> : null}
                    {shelf.kind !== 'folder' && note.collectionId ? (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <FolderIcon aria-hidden="true" className="size-3 shrink-0 fill-current" />
                        <span className="truncate">{folderLabel(folders, note.collectionId)}</span>
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
          {rows.length === 0 && !draftRow ? (
            <li className="grid justify-items-start gap-3 px-4 py-6">
              <p className="text-pretty text-style-body text-study-muted">
                {filter.trim().length > 0 ? `No note here matches “${filter.trim()}”.`
                  : tagFilter ? `No note here is tagged “${tagFilter}”.`
                    : shelf.kind === 'folder' ? 'No notes in this folder yet.'
                      : shelf.kind === 'no-folder' ? 'All notes are in folders.'
                        : shelf.kind === 'archived' ? 'No archived notes.'
                          : 'No notes yet.'}
              </p>
              {filter.trim().length > 0 || tagFilter ? (
                <Button size="compact" tone="ghost" onClick={() => { setFilter(''); setTagFilter(null) }}>Clear the filter</Button>
              ) : null}
            </li>
          ) : null}
        </ul>
      )}
    </section>
  )

  // --- the open note -------------------------------------------------------------------------------

  let noteArea: ReactNode
  if (openNote && (!noteId || openNote.id === noteId)) {
    const isDraft = draft?.id === openNote.id
    const folderId = isDraft && draft ? draft.collectionId : openNote.collectionId
    // A draft has no file yet: it can be filed or let go; the rest waits for its first words.
    const menuItems: ObjectMenuItem[] = isDraft
      ? [
          { label: 'Move to folder', onSelect: () => setPanel('folder') },
          { label: 'Delete', onSelect: () => void removeOpenNote() },
        ]
      : [
          { label: openNote.pinned ? 'Unpin' : 'Pin', onSelect: () => void patchOpenNote({ pinned: !openNote.pinned }) },
          { label: 'Tags', onSelect: () => setPanel('tags') },
          { label: 'Move to folder', onSelect: () => setPanel('folder') },
          { label: openNote.archived ? 'Restore from archive' : 'Archive', onSelect: () => void toggleArchived() },
          { label: 'Delete', onSelect: () => void removeOpenNote() },
          { label: 'Details', onSelect: () => setPanel('details') },
        ]
    const metaLine = (
      <div className="@container mt-1 grid gap-3">
        {/* One line at every width: the folder name and the tags give way first, so ⋯ stays in reach.
            Only where the line is narrower than 18rem (a phone at a large text size) does it wrap. */}
        <div className="flex min-w-0 items-center gap-x-2 gap-y-1 text-style-meta whitespace-nowrap @max-[18rem]:flex-wrap">
          <button
            ref={metaAnchor}
            type="button"
            aria-expanded={panel === 'folder'}
            aria-label={`Folder: ${folderLabel(folders, folderId)}. Move to folder`}
            onClick={() => setPanel(panel === 'folder' ? null : 'folder')}
            className="-mx-1 inline-flex min-h-8 min-w-10 items-center gap-1 rounded-md px-1 text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            <span className="truncate">{folderLabel(folders, folderId)}</span>
            <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          </button>
          <span aria-hidden="true" className="shrink-0">·</span>
          <span className="shrink-0">{isDraft ? 'Draft' : `Edited ${formatDate(openNote.updatedAt)}`}</span>
          {openNote.pinned ? <><span aria-hidden="true" className="shrink-0">·</span><span className="inline-flex shrink-0 items-center gap-1"><StarIcon aria-hidden="true" className="size-3 fill-current" />Pinned</span></> : null}
          {openNote.archived ? <><span aria-hidden="true" className="shrink-0">·</span><span className="shrink-0">Archived</span></> : null}
          {openNote.tags.length > 0 ? <><span aria-hidden="true" className="shrink-0">·</span><span className="min-w-0 truncate">{openNote.tags.join(', ')}</span></> : null}
          <div className="shrink-0"><ObjectOverflowMenu items={menuItems} label={`More for ${noteTitle(openNote)}`} /></div>
        </div>
        {panel ? (
          <NoteDetailsPanel
            key={`${openNote.id}-${panel}`}
            panel={panel}
            note={openNote}
            folders={folders}
            folderId={folderId}
            onClose={closePanel}
            onMove={(collectionId) => {
              closePanel()
              if (isDraft && draftReference.current) {
                setDraft({ ...draftReference.current, collectionId })
                return
              }
              void patchOpenNote({ collectionId })
            }}
            onTags={(nextTags) => void patchOpenNote({ tags: nextTags })}
          />
        ) : null}
        {isDraft ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl label="Write or read this note" className="w-fit" options={VIEW_OPTIONS} value={view} onChange={switchView} />
            <ObjectActionButton icon={MapIcon} label="Show on map" disabled={!mappable} disabledReason={NOTHING_ON_MAP_REASON} onSelect={showNoteOnMap} />
          </div>
        )}
      </div>
    )
    const links = noteContext.context?.links ?? []
    noteArea = (
      <section aria-label={noteTitle(openNote)} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-5 sm:px-8 sm:py-6">
          <div className="flex min-h-0 flex-1 flex-col">
            <Button size="compact" tone="ghost" className="-ml-3 self-start lg:hidden" onClick={() => void backToList()}>
              <ArrowLeftIcon aria-hidden="true" className="size-4 fill-current" />
              {title}
            </Button>
            <NoteEditor
              key={openNote.id}
              ref={editor}
              note={openNote}
              autoFocusTitle={isDraft}
              belowTitle={metaLine}
              draftPatch={isDraft ? { collectionId: draft.collectionId } : undefined}
              highlighters={highlighters}
              linkKinds={noteContext.linkKinds}
              unavailableKeys={noteContext.unavailableKeys}
              hideBody={view === 'read' && !isDraft}
              onMapSection={!isDraft ? showSectionOnMap : undefined}
              onOpenTarget={openTarget}
              onSaved={adoptSaved}
            />
            {view === 'read' && !isDraft ? (
              <div className="pt-5">
                {noteContext.context ? (
                  <ReadView
                    links={links}
                    corpora={corporaState.corpora}
                    corporaLoading={corporaState.loading}
                    highlighters={highlighters}
                    onRead={readEntry}
                    onReadAll={readAll}
                  />
                ) : noteContext.problem ? (
                  <div role="alert" className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 text-style-body text-study-danger-text">{noteContext.problem}</p>
                    <Button size="compact" tone="secondary" onClick={noteContext.reload}>Try again</Button>
                  </div>
                ) : <ProjectionSkeleton rows={4} />}
              </div>
            ) : null}
          </div>
          {noteContext.context ? (
            <div className="grid gap-2">
              <LinkedFrom backlinks={noteContext.context.backlinks} onOpenNote={(id) => openTarget({ kind: 'note', noteId: id })} />
              <PeopleInPassages links={links} onOpen={openTarget} />
            </div>
          ) : null}
        </div>
      </section>
    )
  } else if (noteId) {
    noteArea = (
      <div className="flex min-w-0 flex-1 flex-col px-4 py-5 sm:px-8">
        <Button size="compact" tone="ghost" className="-ml-3 self-start lg:hidden" onClick={() => void backToList()}>
          <ArrowLeftIcon aria-hidden="true" className="size-4 fill-current" />
          {title}
        </Button>
        {openProblem ? (
          <div role="alert" className="grid max-w-prose justify-items-start gap-3 pt-6">
            <p className="text-pretty text-style-body text-study-danger-text">{openProblem}</p>
            <Button size="compact" tone="secondary" onClick={() => void backToList()}>Back to {title}</Button>
          </div>
        ) : <div className="mx-auto w-full max-w-3xl pt-4"><ProjectionSkeleton rows={6} /></div>}
      </div>
    )
  } else {
    noteArea = (
      <div className="hidden min-w-0 flex-1 place-items-center p-8 lg:grid">
        <p className="max-w-sm text-center text-pretty text-style-body text-study-muted">Choose a note, or start one with New note.</p>
      </div>
    )
  }

  return (
    <ApplicationShell header={header} inspector={null}>
      <div className="flex h-full min-h-0">
        {listColumn}
        {noteArea}
      </div>
    </ApplicationShell>
  )
}

// --- the folder picker ---------------------------------------------------------------------------

// The header's title is the folder picker: All notes, each folder (one level of smaller
// folders), No folder, Archived when anything is, and New folder…. The folder being listed can
// also be renamed, given a smaller folder, or removed here; removing one keeps its notes.
function FolderPicker({ archivedCount, folders, notes, onSelect, onShowFolderOnMap, shelf, title }: {
  archivedCount: number
  folders: readonly NoteCollection[]
  notes: readonly NoteSummary[]
  onSelect: (shelf: NotesShelf) => void
  onShowFolderOnMap?: (folderId: string) => void
  shelf: NotesShelf
  title: string
}) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<{ kind: 'list' } | { kind: 'new'; parentId: string | null } | { kind: 'rename'; folder: NoteCollection } | { kind: 'remove'; folder: NoteCollection }>({ kind: 'list' })
  const close = useCallback(() => { setOpen(false); setMode({ kind: 'list' }) }, [])
  const tree = folderTree(folders)
  const count = (next: NotesShelf) => shelfNotes(notes, folders, next).length
  const current = shelf.kind === 'folder' ? folders.find((folder) => folder.id === shelf.folderId) ?? null : null
  const choose = (next: NotesShelf) => {
    close()
    onSelect(next)
  }
  const fail = (fallback: string) => (error: unknown) => showToast({ message: error instanceof Error ? error.message : fallback, tone: 'warning' })

  const row = (label: string, next: NotesShelf, depth = 0) => {
    const selected = sameShelf(next, shelf)
    return (
      <li key={label + JSON.stringify(next)}>
        <button
          type="button"
          aria-current={selected ? 'true' : undefined}
          onClick={() => choose(next)}
          className={mergeClassNames(
            'flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-style-body focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
            depth === 1 && 'pl-7',
            selected ? 'bg-study-accent-soft text-study-ink' : 'text-study-text hover:bg-study-ink/5 hover:text-study-ink',
          )}
        >
          <span className="min-w-0 truncate">{label}</span>
          <span className="shrink-0 text-style-meta tabular-nums">{count(next)}</span>
        </button>
      </li>
    )
  }

  const actionClass = 'flex min-h-10 w-full items-center rounded-md px-2 py-1.5 text-left text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent'

  return (
    <PopoverCard
      label="Folders"
      align="start"
      open={open}
      onClose={close}
      className="max-h-[min(32rem,75dvh)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-2"
      trigger={(
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
          className="relative -left-2 inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 font-serif text-xl font-medium text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          <span className="min-w-0 truncate">{title}</span>
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
        </button>
      )}
    >
      {mode.kind === 'list' ? (
        <div className="grid gap-1">
          <ul role="list" className="grid gap-0.5">
            {row('All notes', { kind: 'all' })}
            {tree.map(({ depth, folder }) => row(folder.title, { kind: 'folder', folderId: folder.id }, depth))}
            {row('No folder', { kind: 'no-folder' })}
            {archivedCount > 0 ? row(`Archived (${archivedCount})`, { kind: 'archived' }) : null}
          </ul>
          <div className="grid gap-0.5 border-t panel-divider pt-1">
            <button type="button" className={actionClass} onClick={() => setMode({ kind: 'new', parentId: null })}>New folder…</button>
            {current ? (
              <>
                {onShowFolderOnMap && count({ kind: 'folder', folderId: current.id }) > 0 ? (
                  <button
                    type="button"
                    className={actionClass}
                    onClick={() => {
                      close()
                      onShowFolderOnMap(current.id)
                    }}
                  >
                    Show “{current.title}” on map
                  </button>
                ) : null}
                {current.parentId === null ? <button type="button" className={actionClass} onClick={() => setMode({ kind: 'new', parentId: current.id })}>New folder inside “{current.title}”…</button> : null}
                <button type="button" className={actionClass} onClick={() => setMode({ kind: 'rename', folder: current })}>Rename “{current.title}”…</button>
                <button type="button" className={actionClass} onClick={() => setMode({ kind: 'remove', folder: current })}>Remove “{current.title}”…</button>
              </>
            ) : null}
          </div>
        </div>
      ) : mode.kind === 'remove' ? (
        <div role="alertdialog" aria-label={`Remove ${mode.folder.title}`} className="grid gap-3 p-2">
          <p className="text-pretty text-style-body text-study-text">Remove “{mode.folder.title}”? Its notes are kept and stay with your notes.</p>
          <div className="flex justify-end gap-2">
            <Button size="compact" tone="ghost" onClick={() => setMode({ kind: 'list' })}>Keep it</Button>
            <Button
              size="compact"
              tone="secondary"
              onClick={() => {
                const removed = mode.folder
                deleteCollection(removed.id)
                  .then((result) => {
                    announceNotebookChange('collections')
                    announceNotebookChange('notes')
                    choose({ kind: 'all' })
                    showToast({ message: result.unfiledNotes > 0 ? `“${removed.title}” is removed. Its ${result.unfiledNotes} note${result.unfiledNotes === 1 ? ' is' : 's are'} now in No folder.` : `“${removed.title}” is removed.` })
                  })
                  .catch(fail('The folder could not be removed.'))
              }}
            >
              Remove folder
            </Button>
          </div>
        </div>
      ) : (
        <FolderNameForm
          label={mode.kind === 'rename' ? `New name for ${mode.folder.title}` : mode.parentId ? 'Name of the smaller folder' : 'Name of the new folder'}
          initial={mode.kind === 'rename' ? mode.folder.title : ''}
          submitLabel={mode.kind === 'rename' ? 'Rename' : 'Add folder'}
          onCancel={() => setMode({ kind: 'list' })}
          onSubmit={(name) => {
            if (mode.kind === 'rename') {
              updateCollection(mode.folder.id, { title: name })
                .then(() => { announceNotebookChange('collections'); setMode({ kind: 'list' }) })
                .catch(fail('The folder could not be renamed.'))
              return
            }
            createCollection({ title: name, parentId: mode.parentId })
              .then((created) => { announceNotebookChange('collections'); choose({ kind: 'folder', folderId: created.id }) })
              .catch(fail('The folder could not be made.'))
          }}
        />
      )}
    </PopoverCard>
  )
}

function FolderNameForm({ initial, label, onCancel, onSubmit, submitLabel }: { initial: string; label: string; onCancel: () => void; onSubmit: (name: string) => void; submitLabel: string }) {
  const [name, setName] = useState(initial)
  const id = useId()
  return (
    <form
      className="grid gap-2 p-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (name.trim().length > 0) onSubmit(name.trim())
      }}
    >
      <label htmlFor={id} className="text-style-meta">{label}</label>
      <input
        id={id}
        autoFocus
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        className="min-h-10 rounded-md bg-study-surface px-2 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus:outline-2 focus:outline-study-accent"
      />
      <div className="flex justify-end gap-2">
        <Button size="compact" tone="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="compact" tone="secondary" type="submit" disabled={name.trim().length === 0}>{submitLabel}</Button>
      </div>
    </form>
  )
}

// --- the note's details --------------------------------------------------------------------------

// What ⋯ opens under the meta line: the note's tags, its folder, or where it came from. One at
// a time, closed with ✕ or Escape.
function NoteDetailsPanel({ folderId, folders, note, onClose, onMove, onTags, panel }: {
  folderId: string | null
  folders: readonly NoteCollection[]
  note: NoteDocument
  onClose: () => void
  onMove: (collectionId: string | null) => void
  onTags: (tags: readonly string[]) => void
  panel: 'tags' | 'folder' | 'details'
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const headingText = panel === 'tags' ? 'Tags' : panel === 'folder' ? 'Move to folder' : 'Details'
  useEffect(() => { heading.current?.focus() }, [])
  const optionClass = (selected: boolean) => mergeClassNames(
    'flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-style-body focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
    selected ? 'bg-study-accent-soft text-study-ink' : 'text-study-text hover:bg-study-ink/5 hover:text-study-ink',
  )
  return (
    <section
      aria-labelledby={`note-panel-${panel}`}
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose() } }}
      className="grid gap-2 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/10"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 ref={heading} id={`note-panel-${panel}`} tabIndex={-1} className="text-style-section text-study-ink outline-none">{headingText}</h2>
        <IconButton label={`Close ${headingText.toLowerCase()}`} onClick={onClose}>
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
      {panel === 'tags' ? <TagEditor tags={note.tags} onChange={onTags} /> : null}
      {panel === 'folder' ? (
        <ul role="list" className="grid gap-0.5">
          <li>
            <button type="button" aria-current={folderId === null ? 'true' : undefined} className={optionClass(folderId === null)} onClick={() => onMove(null)}>No folder</button>
          </li>
          {folderTree(folders).map(({ depth, folder }) => (
            <li key={folder.id}>
              <button type="button" aria-current={folderId === folder.id ? 'true' : undefined} className={mergeClassNames(optionClass(folderId === folder.id), depth === 1 && 'pl-7')} onClick={() => onMove(folder.id)}>
                <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                <span className="min-w-0 truncate">{folder.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {panel === 'details' ? (
        <dl className="grid gap-2 text-style-body">
          <div>
            <dt className="text-style-meta">Origin</dt>
            {originLines(note.origin, note.createdAt, formatDate).map((line) => <dd key={line} className="text-pretty text-study-ink">{line}</dd>)}
          </div>
          <div>
            <dt className="text-style-meta">Last edited</dt>
            <dd className="text-study-ink">{formatDate(note.updatedAt)}</dd>
          </div>
        </dl>
      ) : null}
    </section>
  )
}

function TagEditor({ onChange, tags }: { onChange: (tags: readonly string[]) => void; tags: readonly string[] }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const tag = draft.trim().replace(/,+$/, '')
    setDraft('')
    if (tag.length === 0 || tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return
    onChange([...tags, tag])
  }
  return (
    <div className="grid gap-2">
      {tags.length > 0 ? (
        <ul role="list" className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag} className="inline-flex items-center gap-1 rounded-md bg-study-base py-0.5 pr-1 pl-2 text-style-meta text-study-text inset-ring inset-ring-study-ink/10">
              {tag}
              <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(tags.filter((existing) => existing !== tag))} className="rounded-sm px-1 text-study-faint hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent">×</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-style-meta">No tags yet. Tags show as filters above your notes.</p>}
      <input
        aria-label="Add a tag"
        placeholder="Add a tag"
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); add() } }}
        onBlur={add}
        className="min-h-10 w-full rounded-md bg-study-base px-2 py-1.5 text-style-body text-study-ink placeholder:text-study-faint inset-ring inset-ring-study-ink/10 focus:outline-2 focus:outline-study-accent"
      />
    </div>
  )
}
