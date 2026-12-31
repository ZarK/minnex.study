import { ArrowLeftIcon, ArrowTopRightOnSquareIcon, MapIcon, PencilSquareIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'

import type { Highlighter, NoteDocument, NoteSummary, NoteTarget } from '../../domain/notes'
import { NotebookRequestError, createNote, fetchHighlighters, fetchNote, fetchNotes, onNotebookChange } from '../../resources/notebook-api'
import { encodeNoteSectionSource } from '../../resources/source-references'
import { useShell } from '../layout/shell-context'
import { mergeClassNames } from '../merge-class-names'
import { Button, IconButton } from '../primitives'
import { countMappableNoteLinks } from './capture'
import { usePublishedNoteTargets } from './note-action'
import { NoteEditor, type NoteEditorHandle } from './NoteEditor'
import { linkSetSignature, noteLinkUris, parseNoteLinkUri } from './note-markdown'
import { useNoteContext } from './use-note-context'
import { preferences } from '../../preferences.ts'

export interface NotePaneHandle {
  // Writes any pending edit of the docked Note now.
  flush: () => Promise<void>
}

export interface NotePaneProperties {
  // True when the reader explicitly opened Note mode or chose a Note: the panel takes
  // keyboard focus then, and reports it handled. It never takes focus when it merely
  // reappears after a change of place.
  focusRequested: boolean
  onFocusHandled: () => void
  // The Note being written, or null while the reader chooses one.
  noteId: string | null
  onChooseNote: (noteId: string | null) => void
  onClose: () => void
  onOpenInNotes: (noteId: string) => void
  onOpenTarget: (target: NoteTarget) => void
  // True when hosted inside the Atlas's unified Note | Stops drawer (the drawer owns close).
  embedded?: boolean
  // Hides the "Map (N)" button when this exact Note is already plotted on the Atlas beside it.
  hideMapButton?: boolean
  // Current Atlas year or book setting to auto-seed onto newly inserted place/passage links.
  defaultCaptureYear?: number | null
}

const LAST_NOTE_KEY = 'minnex-study-note-pane-note'
const LEGACY_LAST_NOTE_KEY = 'memex-study-note-pane-note'
const RECENT_COUNT = 6

// The docked Note: the real Note editor beside whatever the reader is doing, in the right
// panel (or a sheet on narrow screens; ApplicationShell decides). With no Note chosen it
// offers to continue the last one, start a new one, or pick from recent notes. It stays open
// across places until it is closed. What another place adds to this Note ("Add to note")
// arrives as new lines at the end of its text, and the open editor shows them at once.
export const NotePane = forwardRef<NotePaneHandle, NotePaneProperties>(function NotePane(
  { defaultCaptureYear = null, embedded = false, focusRequested, hideMapButton = false, noteId, onChooseNote, onClose, onFocusHandled, onOpenInNotes, onOpenTarget },
  reference,
) {
  const shell = useShell()
  const published = usePublishedNoteTargets()
  const [note, setNote] = useState<NoteDocument | null>(null)
  // The note just started here and not written in yet: it has no file, so it is shown from
  // memory rather than loaded, and it has nowhere to open in Notes until its first save.
  const [draftId, setDraftId] = useState<string | null>(null)
  const [recent, setRecent] = useState<readonly NoteSummary[] | null>(null)
  const [lastNote, setLastNote] = useState<{ id: string; title: string } | null>(null)
  const [filter, setFilter] = useState('')
  const [highlighters, setHighlighters] = useState<readonly Highlighter[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const editor = useRef<NoteEditorHandle>(null)
  const pane = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const noteReference = useRef<NoteDocument | null>(null)
  noteReference.current = note

  useImperativeHandle(reference, () => ({
    flush: async () => {
      await editor.current?.flush()
    },
  }), [])

  const loadRecent = useCallback(() => {
    fetchNotes().then((response) => setRecent(response.notes)).catch(() => setRecent([]))
  }, [])

  // The chosen Note, loaded fresh whenever the choice changes (a draft started here is
  // already in hand).
  useEffect(() => {
    if (!noteId) {
      // A problem that sent the reader back to the chooser stays visible there.
      setNote(null)
      setDraftId(null)
      return
    }
    if (noteReference.current?.id === noteId) return
    setProblem(null)
    setDraftId(null)
    let cancelled = false
    fetchNote(noteId)
      .then((loaded) => {
        if (cancelled) return
        rememberLastNote(loaded.id)
        setNote(loaded)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setNote(null)
        // A note that is gone (deleted, or a new note left without a word, which is never
        // saved) simply gives way to the chooser; anything else is said.
        if (!(error instanceof NotebookRequestError && error.status === 404)) {
          setProblem(error instanceof Error ? error.message : 'Could not open note.')
        }
        onChooseNote(null)
      })
    return () => { cancelled = true }
    // onChooseNote is read once per failure; the choice itself is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  useEffect(() => {
    fetchHighlighters().then((response) => setHighlighters(response.highlighters)).catch(() => setHighlighters([]))
  }, [])

  // The chooser's lists: recent notes and the one last written here.
  useEffect(() => {
    if (noteId) return
    loadRecent()
    const lastId = readLastNote()
    if (!lastId) {
      setLastNote(null)
      return
    }
    let cancelled = false
    fetchNote(lastId)
      .then((last) => { if (!cancelled) setLastNote({ id: last.id, title: last.title || 'Untitled note' }) })
      .catch(() => { if (!cancelled) setLastNote(null) })
    return () => { cancelled = true }
  }, [loadRecent, noteId])

  // Another place changed the notebook. A newer version of this Note goes to its editor, which
  // adds lines appended elsewhere at the end of the text beside any unsaved typing, and asks
  // the reader only when the two really differ.
  useEffect(() => onNotebookChange((change) => {
    if (change === 'highlighters') {
      fetchHighlighters().then((response) => setHighlighters(response.highlighters)).catch(() => undefined)
      return
    }
    if (change !== 'notes') return
    const current = noteReference.current
    if (!current) {
      loadRecent()
      return
    }
    fetchNote(current.id)
      .then((fresh) => { if (noteReference.current?.id === fresh.id) editor.current?.receive(fresh) })
      // A draft started here has no file until its first words; nothing newer exists.
      .catch(() => undefined)
  }), [loadRecent])

  // Focus moves into the panel when the reader opens it, never when it merely reappears.
  useEffect(() => {
    if (!focusRequested) return
    heading.current?.focus()
    onFocusHandled()
    // The request is the trigger; the handler only clears it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequested])

  // Escape closes the panel from anywhere inside it, unless something inside (the link
  // picker, a menu) already handled it. When embedded inside Atlas's unified drawer, the
  // drawer itself owns Escape.
  useEffect(() => {
    if (embedded) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !pane.current?.contains(document.activeElement)) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [embedded, onClose])

  // A new note is shown at once, with the caret in its title. It is only written to disk with
  // its first words; a note started and left empty leaves nothing behind.
  const startNote = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const created = await createNote({ origin: { kind: 'blank' } })
      setDraftId(created.id)
      setNote(created)
      onChooseNote(created.id)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not create note.')
    } finally {
      setBusy(false)
    }
  }

  const chooseAnother = async () => {
    await editor.current?.flush()
    onChooseNote(null)
  }

  const visibleRecent = useMemo(() => {
    const text = filter.trim().toLowerCase()
    // Unfiltered, the note offered as "Continue" is not listed a second time.
    const matching = (recent ?? []).filter((candidate) => text.length === 0
      ? candidate.id !== lastNote?.id
      : (candidate.title || 'Untitled note').toLowerCase().includes(text) || candidate.excerpt.toLowerCase().includes(text))
    return matching.slice(0, text.length === 0 ? RECENT_COUNT : RECENT_COUNT * 2)
  }, [filter, lastNote, recent])

  // What the note links, as a set: its resolved links (for chip glyphs) reload only when this
  // changes, never on a save that only changed words.
  const signature = useMemo(() => (note ? linkSetSignature(note.markdown) : null), [note])
  const saved = note !== null && note.id !== draftId
  const noteContext = useNoteContext(saved ? note.id : null, saved ? signature : null)

  // Live count of mappable links for the header's "Map (N)" button.
  const mappableLinkCount = useMemo(() => {
    if (!note) return 0
    if (noteContext.context) return countMappableNoteLinks(noteContext.context.links)
    const parsed = noteLinkUris(note.markdown)
      .map((uri) => parseNoteLinkUri(uri))
      .filter((target): target is NoteTarget => target !== null)
      .map((target) => ({ target }))
    return countMappableNoteLinks(parsed)
  }, [note, noteContext.context])

  const showOnMap = () => {
    if (!note) return
    void editor.current?.flush().then(() => shell.showOnMap({ kind: 'note', noteId: note.id }))
  }

  const mapSection = (section: string) => {
    if (!note) return
    void editor.current?.flush().then(() => shell.showOnMap(encodeNoteSectionSource(note.id, section)))
  }

  const title = note ? note.title || 'Untitled note' : noteId ? 'Opening note…' : 'Note'

  // The note's own title field sits at the top of its text, so the bar above says just "Note"
  // while that field is in view, and names the note once it has scrolled away.
  const scroller = useRef<HTMLDivElement>(null)
  const [titleInView, setTitleInView] = useState(true)
  const openNoteId = note?.id ?? null
  useEffect(() => {
    const root = scroller.current
    const field = root?.querySelector('[aria-label="Note title"]')
    if (!root || !field) {
      setTitleInView(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => setTitleInView(entry?.isIntersecting ?? true), { root, threshold: 0 })
    observer.observe(field)
    return () => observer.disconnect()
  }, [openNoteId])
  const barTitle = note && titleInView ? 'Note' : title

  return (
    <div ref={pane} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b panel-divider px-2 py-1.5">
        {note && !embedded ? (
          <IconButton label="Choose another note" title="Choose another note" onClick={() => void chooseAnother()}>
            <ArrowLeftIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        ) : null}
        <h2 ref={heading} tabIndex={-1} data-object-title="" className="min-w-0 flex-1 truncate px-2 text-style-section text-study-ink outline-none">
          {barTitle}
          {barTitle !== title ? <span className="sr-only">: {title}</span> : null}
        </h2>
        {note && saved && !hideMapButton && mappableLinkCount > 0 ? (
          <Button
            size="compact"
            tone="ghost"
            aria-label={`Show on map (${mappableLinkCount})`}
            title="Show on map"
            onClick={showOnMap}
            className="shrink-0"
          >
            <MapIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            <span className="tabular-nums">Map ({mappableLinkCount})</span>
          </Button>
        ) : null}
        {note && saved ? (
          <IconButton label="Open in Notes" title="Open in Notes" onClick={() => { void editor.current?.flush().then(() => onOpenInNotes(note.id)) }}>
            <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        ) : null}
        {embedded ? null : (
          <IconButton label="Close the note" title="Close" onClick={onClose}>
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        )}
      </div>

      {problem ? <p role="alert" className="mx-4 mt-3 rounded-lg bg-study-danger/10 p-3 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">{problem}</p> : null}

      {note ? (
        <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4">
          <NoteEditor
            key={note.id}
            ref={editor}
            note={note}
            autoFocusTitle={note.id === draftId}
            defaultCaptureYear={defaultCaptureYear}
            highlighters={highlighters}
            contextSuggestions={published.targets}
            linkKinds={noteContext.linkKinds}
            unavailableKeys={noteContext.unavailableKeys}
            onMapSection={saved ? mapSection : undefined}
            onOpenTarget={onOpenTarget}
            onSaved={(next) => {
              if (noteReference.current?.id !== next.id) return
              setNote(next)
              // Its first words give a new note a file: from now on it is the note to continue.
              if (next.id === draftId) rememberLastNote(next.id)
              setDraftId((current) => (current === next.id ? null : current))
            }}
          />
        </div>
      ) : noteId ? (
        <div role="status" aria-label="Opening the note" className="grid gap-3 px-4 py-4">
          {[0, 1, 2].map((row) => <div key={row} className="h-6 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
          <div className="grid gap-2">
            {lastNote ? (
              <Button tone="primary" className="w-full" disabled={busy} onClick={() => onChooseNote(lastNote.id)}>
                <span className="min-w-0 truncate">Continue {lastNote.title}</span>
              </Button>
            ) : null}
            <Button tone={lastNote ? 'secondary' : 'primary'} className="w-full" disabled={busy} onClick={() => void startNote()}>
              <PencilSquareIcon aria-hidden="true" className="size-4 fill-current" />
              New note
            </Button>
          </div>

          <section aria-label="Your notes" className="mt-6">
            <h3 className="text-style-label">Recent notes</h3>
            <input
              type="search"
              aria-label="Filter notes"
              placeholder="Filter notes"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="mt-2 w-full rounded-md bg-study-surface px-2.5 py-1.5 text-style-body text-study-ink placeholder:text-study-faint inset-ring inset-ring-study-ink/10 focus:outline-2 focus:outline-study-accent"
            />
            {recent === null ? (
              <div role="status" aria-label="Loading your notes" className="mt-3 grid gap-2">
                {[0, 1, 2].map((row) => <div key={row} className="h-10 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
              </div>
            ) : visibleRecent.length === 0 ? (
              <p className="mt-3 text-pretty text-style-body text-study-muted">{recent.length === 0 ? 'No notes yet.' : filter.trim().length > 0 ? `No note matches “${filter.trim()}”.` : 'No other notes yet.'}</p>
            ) : (
              <ul role="list" className="mt-2">
                {visibleRecent.map((candidate) => (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onChooseNote(candidate.id)}
                      className={mergeClassNames('grid w-full gap-0.5 border-b panel-divider py-2.5 text-left hover:bg-study-ink/3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent disabled:opacity-60')}
                    >
                      <span className="truncate text-reading text-base font-medium text-study-ink">{candidate.title || 'Untitled note'}</span>
                      {candidate.excerpt ? <span className="line-clamp-1 text-style-meta">{candidate.excerpt}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
})

function readLastNote(): string | null {
  try {
    return preferences.getItem(LAST_NOTE_KEY) ?? preferences.getItem(LEGACY_LAST_NOTE_KEY)
  } catch {
    return null
  }
}

function rememberLastNote(noteId: string) {
  try {
    preferences.setItem(LAST_NOTE_KEY, noteId)
  } catch {
    // Storage is a convenience; the chooser works without it.
  }
}
