import { ClipboardDocumentIcon, DocumentTextIcon, TrashIcon } from '@heroicons/react/16/solid'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import type { Corpus } from '../../domain/corpus'
import { HIGHLIGHT_MAX_UNITS, type CorpusHighlight, type Highlighter, type HighlightPosition, type NoteBacklink } from '../../domain/notes'
import {
  NotebookRequestError,
  announceNotebookChange,
  createHighlight,
  fetchBacklinks,
  fetchHighlighters,
  fetchHighlights,
  fetchReferenceLinks,
  onNotebookChange,
  recolorHighlight,
  removeHighlights as removeSavedHighlights,
  restoreHighlights as restoreSavedHighlights,
  type NoteReferenceLink,
  type RestorableHighlight,
} from '../../resources/notebook-api'
import { useShell } from '../layout/shell-context'
import { dismissToast, showToast } from '../layout/toast-channel'
import { Button } from '../primitives'
import { compressRangeLabel, highlightRemovalMessage, linkedHighlightCount, notesByUnit, type LinkedNote, type UnitLike } from '../reading/reading-selection'
import { AddToNoteButton } from './AddToNoteButton'
import { highlightItem, passageItem } from './capture'
import { preferences } from '../../preferences.ts'

// What the reading columns need to draw annotations. Provided once around the reading
// screen; ReadingColumn reads it, so annotation state never threads through layout props.
export interface ReadingAnnotationsValue {
  focusHighlightId: string | null
  highlighterOf: (highlighterId: string) => Highlighter | undefined
  // Resolved Highlights made in this edition that cover this unit.
  highlightsFor: (editionId: string, address: string) => readonly CorpusHighlight[]
  // Highlights made in ANOTHER edition whose span covers this unit: shown as a gutter note
  // only, never painted onto this edition's characters.
  highlightsElsewhere: (editionId: string, address: string) => readonly CorpusHighlight[]
  // The reader-facing name of a unit ("Genesis 2:14").
  labelOf: (address: string) => string
  // The notes that link this unit, each once.
  notesFor: (address: string) => readonly LinkedNote[]
  onOpenUnitAnnotations: (editionId: string, address: string, anchor: HTMLElement) => void
  onActivateHighlight: (highlight: CorpusHighlight, anchor: HTMLElement) => void
  // "Show my highlights": when off, the words read clean and the gutter counts them instead.
  showHighlights: boolean
}

const ReadingAnnotationsContext = createContext<ReadingAnnotationsValue | null>(null)

export function useReadingAnnotations(): ReadingAnnotationsValue | null {
  return useContext(ReadingAnnotationsContext)
}

// Everything Reading's own controls need from the reader's annotations: the toggle in the Aa
// menu, the highlighters for the verse bar, the note links for the side panel.
export interface ReadingAnnotationsModel {
  value: ReadingAnnotationsValue
  activeHighlighters: readonly Highlighter[]
  // True when this book has highlights at all ("Show my highlights" appears only then).
  hasHighlights: boolean
  setShowHighlights: (show: boolean) => void
  referenceLinks: readonly NoteReferenceLink[]
  // Highlights whole verses of one edition (the verse bar's swatches).
  highlightUnits: (editionId: string, start: string, end: string, highlighter: Highlighter) => void
  // Takes highlights off the page, saying so in a toast that offers Undo.
  removeHighlights: (highlights: readonly CorpusHighlight[], message: string) => void
  // Every highlight painted in this book (resolved), for the verse bar and the Aa menu.
  resolvedHighlights: readonly CorpusHighlight[]
  overlays: ReactNode
}

export interface ReadingAnnotationsInput {
  corpus: Corpus | null
  // The loaded units of each shown edition, so note links and whole-verse highlights can be
  // placed without reading the page.
  editions: readonly { editionId: string; units: readonly UnitLike[] }[]
  labelOf: (address: string) => string
  // Shows an edition that is on this device but not currently in a column.
  onShowEdition: (editionId: string) => void
  visibleEditionIds: readonly string[]
}

interface TextSelection {
  editionId: string
  start: HighlightPosition
  end: HighlightPosition
  text: string
  rect: DOMRect
}

type Popover =
  | { kind: 'highlight'; highlight: CorpusHighlight; rect: DOMRect }
  | { kind: 'unit'; editionId: string; address: string; rect: DOMRect }

const FOCUS_KEY = 'minnex-study-focus-highlight'
const LEGACY_FOCUS_KEY = 'memex-study-focus-highlight'
const CLEAN_KEY = 'minnex-study-clean-reading'
const LEGACY_CLEAN_KEY = 'memex-study-clean-reading'

// "edition · address" for every unit the highlights cover.
function coveredKeys(highlights: readonly Pick<CorpusHighlight, 'editionId' | 'coveredAddresses'>[]): string[] {
  return highlights.flatMap((highlight) => highlight.coveredAddresses.map((address) => `${highlight.editionId}\u0000${address}`))
}

function codePointLength(text: string): number {
  return Array.from(text).length
}

// Converts a browser selection into unit addresses and code-point offsets against the
// normalized unit text. Only text inside [data-unit-text] counts, so verse numbers, gutter
// controls, and apparatus never shift an offset.
function readSelection(): TextSelection | { problem: string } | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const editionOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-reading-edition]') ?? null
  const startEdition = editionOf(range.startContainer)
  const endEdition = editionOf(range.endContainer)
  if (!startEdition && !endEdition) return null
  if (!startEdition || !endEdition || startEdition !== endEdition) {
    return { problem: 'A highlight stays inside one edition. Select words within a single column.' }
  }
  const units = Array.from(startEdition.querySelectorAll<HTMLElement>('[data-unit-text]')).filter((unit) => range.intersectsNode(unit))
  if (units.length === 0) return null
  if (units.length > HIGHLIGHT_MAX_UNITS) {
    return { problem: `A highlight can cover up to ${HIGHLIGHT_MAX_UNITS} verses, lines, or paragraphs. Select a shorter stretch.` }
  }
  const offsetWithin = (unit: HTMLElement, container: Node, offset: number, fallback: number): number => {
    if (!unit.contains(container)) return fallback
    const measure = document.createRange()
    measure.selectNodeContents(unit)
    measure.setEnd(container, offset)
    return codePointLength(measure.toString())
  }
  let start = offsetWithin(units[0], range.startContainer, range.startOffset, 0)
  let end = offsetWithin(units[units.length - 1], range.endContainer, range.endOffset, codePointLength(units[units.length - 1].textContent ?? ''))
  // A drag that begins after a unit's last character, or ends before another's first, only
  // touches that unit: the Highlight starts and ends on words that were actually selected.
  while (units.length > 1 && start >= codePointLength(units[0].textContent ?? '')) { units.shift(); start = 0 }
  while (units.length > 1 && end === 0) { units.pop(); end = codePointLength(units[units.length - 1].textContent ?? '') }
  const first = units[0]
  const last = units[units.length - 1]
  if (first === last && end <= start) return null
  return {
    editionId: startEdition.dataset.readingEdition ?? '',
    start: { address: first.dataset.unitText ?? '', codePointOffset: start },
    end: { address: last.dataset.unitText ?? '', codePointOffset: end },
    text: selection.toString().replace(/\s+/g, ' ').trim(),
    rect: range.getBoundingClientRect(),
  }
}

function readCleanPreference(): boolean {
  try {
    return (preferences.getItem(CLEAN_KEY) ?? preferences.getItem(LEGACY_CLEAN_KEY)) === 'true'
  } catch {
    return false
  }
}

function writeCleanPreference(clean: boolean) {
  try {
    preferences.setItem(CLEAN_KEY, String(clean))
  } catch {
    // The choice lasts for this visit.
  }
}

// The reader's highlights and note links for the book being read, and the small cards that
// work with them: the palette over selected words, a highlight's card, and the card listing
// what a verse's gutter badge counts.
export function useReadingAnnotationsModel({ corpus, editions, labelOf, onShowEdition, visibleEditionIds }: ReadingAnnotationsInput): ReadingAnnotationsModel {
  const shell = useShell()
  const corpusId = corpus?.id ?? null
  const [highlights, setHighlights] = useState<readonly CorpusHighlight[]>([])
  const [highlighters, setHighlighters] = useState<readonly Highlighter[]>([])
  const [referenceLinks, setReferenceLinks] = useState<readonly NoteReferenceLink[]>([])
  const [selection, setSelection] = useState<TextSelection | null>(null)
  const [popover, setPopover] = useState<Popover | null>(null)
  const [focusHighlightId, setFocusHighlightId] = useState<string | null>(null)
  const [showHighlights, setShowHighlightsState] = useState(() => !readCleanPreference())
  const popoverTrigger = useRef<HTMLElement | null>(null)
  // The Undo toast still showing for removed highlights, with the words they covered. Marking
  // any of those words again takes the Undo back, so it can never stack a second highlight on
  // words that are highlighted already.
  const pendingUndo = useRef<{ toastId: number; covered: ReadonlySet<string> } | null>(null)
  // Latest values for the listeners and callbacks below, which are bound once.
  const labelOfReference = useRef(labelOf)
  labelOfReference.current = labelOf
  const editionsReference = useRef(editions)
  editionsReference.current = editions

  const refresh = useCallback(async () => {
    if (!corpusId) {
      setHighlights([])
      setReferenceLinks([])
      return
    }
    try {
      const [highlightResponse, highlighterResponse, linkResponse] = await Promise.all([
        fetchHighlights({ corpusId }),
        fetchHighlighters(),
        fetchReferenceLinks(corpusId),
      ])
      setHighlights(highlightResponse.highlights)
      setHighlighters(highlighterResponse.highlighters)
      setReferenceLinks(linkResponse.links)
    } catch {
      showToast({ message: 'Your highlights and note links could not be loaded. The text itself is unaffected.', tone: 'warning', action: { label: 'Try again', onAct: () => void refresh() } })
    }
  }, [corpusId])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => onNotebookChange(() => { void refresh() }), [refresh])

  const setShowHighlights = useCallback((show: boolean) => {
    setShowHighlightsState(show)
    writeCleanPreference(!show)
  }, [])

  // A visit that came from a Highlight link reveals that exact Highlight once.
  useEffect(() => {
    let wanted: string | null = null
    try {
      wanted = window.sessionStorage.getItem(FOCUS_KEY) ?? window.sessionStorage.getItem(LEGACY_FOCUS_KEY)
    } catch {
      wanted = null
    }
    if (!wanted || !corpus) return
    const highlight = highlights.find((candidate) => candidate.id === wanted)
    if (!highlight) return
    try {
      window.sessionStorage.removeItem(FOCUS_KEY)
      window.sessionStorage.removeItem(LEGACY_FOCUS_KEY)
    } catch { /* the reveal simply repeats once */ }
    setShowHighlightsState(true)
    setFocusHighlightId(highlight.id)
    if (!visibleEditionIds.includes(highlight.editionId)) {
      const edition = corpus.editions.find((candidate) => candidate.id === highlight.editionId)
      if (edition?.installed) onShowEdition(highlight.editionId)
      else showToast({ message: `These words were highlighted in ${edition?.label ?? 'an edition'}, which is not on this device. The passage is shown without the exact marks.` })
    }
    const timer = window.setTimeout(() => setFocusHighlightId(null), 4000)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlights])

  // Watch for a finished text selection inside a reading column.
  useEffect(() => {
    const settle = () => {
      const result = readSelection()
      if (result === null) { setSelection(null); return }
      if ('problem' in result) { setSelection(null); showToast({ message: result.problem }); return }
      setPopover(null)
      setSelection(result)
    }
    const handlePointerUp = () => window.setTimeout(settle, 0)
    const handleKeyUp = (event: KeyboardEvent) => { if (event.shiftKey || event.key === 'Shift') settle() }
    document.addEventListener('pointerup', handlePointerUp)
    document.addEventListener('keyup', handleKeyUp)
    return () => {
      document.removeEventListener('pointerup', handlePointerUp)
      document.removeEventListener('keyup', handleKeyUp)
    }
  }, [])

  const highlighterOf = useCallback((id: string) => highlighters.find((highlighter) => highlighter.id === id), [highlighters])
  const resolved = useMemo(() => highlights.filter((highlight) => highlight.status === 'resolved'), [highlights])

  // Every edition's units place the links captured from that edition (a Bible verse shares
  // its address across editions; an Odyssey translation card has its own).
  const noteIndex = useMemo(() => {
    const merged = new Map<string, LinkedNote[]>()
    for (const edition of editions) {
      for (const [address, notes] of notesByUnit(referenceLinks, edition.units)) {
        const existing = merged.get(address) ?? []
        for (const note of notes) if (!existing.some((candidate) => candidate.noteId === note.noteId)) existing.push(note)
        merged.set(address, existing)
      }
    }
    return merged
  }, [editions, referenceLinks])

  const value = useMemo<ReadingAnnotationsValue>(() => ({
    focusHighlightId,
    highlighterOf,
    highlightsFor: (editionId, address) => resolved.filter((highlight) => highlight.editionId === editionId && highlight.coveredAddresses.includes(address)),
    highlightsElsewhere: (editionId, address) => resolved.filter((highlight) => highlight.editionId !== editionId && highlight.coveredAddresses.includes(address)),
    labelOf: (address) => labelOfReference.current(address),
    notesFor: (address) => noteIndex.get(address) ?? [],
    onOpenUnitAnnotations: (editionId, address, anchor) => {
      popoverTrigger.current = anchor
      setSelection(null)
      setPopover({ kind: 'unit', editionId, address, rect: anchor.getBoundingClientRect() })
    },
    onActivateHighlight: (highlight, anchor) => {
      popoverTrigger.current = anchor
      setSelection(null)
      setPopover({ kind: 'highlight', highlight, rect: anchor.getBoundingClientRect() })
    },
    showHighlights,
    // labelOf is read through its ref; the gutter re-renders with the passage anyway.
  }), [focusHighlightId, highlighterOf, noteIndex, resolved, showHighlights])

  const closePopover = useCallback(() => {
    setPopover(null)
    const back = popoverTrigger.current
    if (back && document.contains(back)) window.requestAnimationFrame(() => back.focus())
  }, [])

  const openNote = (noteId: string) => {
    setPopover(null)
    shell.openNoteMode(noteId)
  }

  const applyHighlighter = useCallback(async (pending: { editionId: string; start: HighlightPosition; end: HighlightPosition }, highlighter: Highlighter) => {
    if (!corpusId) return
    try {
      const created = await createHighlight({ corpusId, editionId: pending.editionId, highlighterId: highlighter.id, start: pending.start, end: pending.end })
      const undo = pendingUndo.current
      if (undo && coveredKeys([created]).some((key) => undo.covered.has(key))) {
        dismissToast(undo.toastId)
        pendingUndo.current = null
      }
      window.getSelection()?.removeAllRanges()
      setSelection(null)
      setShowHighlights(true)
      announceNotebookChange('highlights')
    } catch (error) {
      showToast({ message: error instanceof NotebookRequestError || error instanceof Error ? error.message : 'The highlight could not be saved.', tone: 'warning' })
    }
  }, [corpusId, setShowHighlights])

  // Whole verses, from the first character of the first to the last of the last.
  const highlightUnits = useCallback((editionId: string, start: string, end: string, highlighter: Highlighter) => {
    const units = editionsReference.current.find((edition) => edition.editionId === editionId)?.units ?? []
    const last = units.find((unit) => unit.address === end)
    if (!last) {
      showToast({ message: 'That selection is not on screen any more. Select it again.' })
      return
    }
    void applyHighlighter({ editionId, start: { address: start, codePointOffset: 0 }, end: { address: end, codePointOffset: codePointLength(last.text) } }, highlighter)
  }, [applyHighlighter])

  // Puts removed highlights back under their own ids, so the Notes that link them find them.
  const restoreHighlights = useCallback(async (records: readonly RestorableHighlight[]) => {
    try {
      await restoreSavedHighlights(records)
      announceNotebookChange('highlights')
      showToast({ message: records.length === 1 ? 'Your highlight is back' : `Your ${records.length} highlights are back` })
    } catch {
      showToast({ message: records.length === 1 ? 'The highlight could not be put back.' : 'The highlights could not be put back.', tone: 'warning', action: { label: 'Try again', onAct: () => void restoreHighlights(records) } })
    }
  }, [])

  // The words read clean at once; the toast says what went and offers Undo while it lasts.
  const removeHighlights = useCallback(async (targets: readonly CorpusHighlight[], message: string) => {
    if (targets.length === 0) return
    try {
      const { removed } = await removeSavedHighlights(targets.map((highlight) => highlight.id))
      const gone = new Set(targets.map((highlight) => highlight.id))
      setHighlights((current) => current.filter((highlight) => !gone.has(highlight.id)))
      announceNotebookChange('highlights')
      if (removed.length > 0) {
        const toastId = showToast({ message, action: { label: 'Undo', onAct: () => { pendingUndo.current = null; void restoreHighlights(removed) } } })
        pendingUndo.current = { toastId, covered: new Set(coveredKeys(targets)) }
      }
    } catch {
      showToast({ message: targets.length === 1 ? 'The highlight could not be removed.' : 'The highlights could not be removed.', tone: 'warning', action: { label: 'Try again', onAct: () => void removeHighlights(targets, message) } })
    }
  }, [restoreHighlights])

  const editionLabel = (editionId: string) => corpus?.editions.find((edition) => edition.id === editionId)?.label ?? editionId
  const rangeLabel = (start: string, end: string) => compressRangeLabel(labelOf(start), labelOf(end))
  const activeHighlighters = useMemo(() => highlighters.filter((highlighter) => !highlighter.archived), [highlighters])

  const overlays = corpus ? (
    <>
      {selection && typeof document !== 'undefined' ? createPortal(
        <Floating rect={selection.rect} label="Selected words" onDismiss={() => setSelection(null)}>
          <div className="flex flex-wrap items-center gap-1">
            {/* Keeps the words selected while the note chooser opens. */}
            <span onMouseDown={(event) => event.preventDefault()}>
              <AddToNoteButton
                size="compact"
                tone="ghost"
                items={[passageItem({ corpusId: corpus.id, start: selection.start.address, end: selection.end.address, label: rangeLabel(selection.start.address, selection.end.address), editionId: selection.editionId })]}
              />
            </span>
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-study-ink/10" />
            {activeHighlighters.map((highlighter) => (
              <button
                key={highlighter.id}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void applyHighlighter(selection, highlighter)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 py-1 text-style-body text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                <span aria-hidden="true" data-appearance={highlighter.appearanceId} className="highlighter-swatch size-[1.125rem]" />
                {highlighter.label}
              </button>
            ))}
            {activeHighlighters.length === 0 ? <span className="px-1 text-style-meta">No highlighters yet. Add one under Notes, Highlights.</span> : null}
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-study-ink/10" />
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const text = selection.text
                setSelection(null)
                navigator.clipboard?.writeText(text)
                  .then(() => showToast({ message: 'Copied' }))
                  .catch(() => showToast({ message: 'Copying failed. Try again.', tone: 'warning' }))
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 py-1 text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <ClipboardDocumentIcon aria-hidden="true" className="size-4 fill-current" />
              Copy
            </button>
          </div>
        </Floating>,
        document.body,
      ) : null}

      {popover?.kind === 'highlight' && typeof document !== 'undefined' ? createPortal(
        <Floating rect={popover.rect} label="Highlight" onDismiss={closePopover} focusFirst>
          <HighlightCard
            highlight={highlights.find((candidate) => candidate.id === popover.highlight.id) ?? popover.highlight}
            highlighters={activeHighlighters}
            highlighterOf={highlighterOf}
            label={rangeLabel(popover.highlight.canonicalStart, popover.highlight.canonicalEnd)}
            editionLabel={editionLabel(popover.highlight.editionId)}
            onOpenNote={openNote}
            onRecolor={(highlighterId) => recolorHighlight(popover.highlight.id, highlighterId).then(() => announceNotebookChange('highlights')).catch(() => showToast({ message: 'The highlighter could not be changed.', tone: 'warning' }))}
            onRemove={() => {
              const highlight = highlights.find((candidate) => candidate.id === popover.highlight.id) ?? popover.highlight
              closePopover()
              void removeHighlights([highlight], highlightRemovalMessage(1, rangeLabel(highlight.canonicalStart, highlight.canonicalEnd), 'selection', linkedHighlightCount([highlight])))
            }}
          />
        </Floating>,
        document.body,
      ) : null}

      {popover?.kind === 'unit' && typeof document !== 'undefined' ? createPortal(
        <Floating rect={popover.rect} label={`Notes and highlights for ${labelOf(popover.address)}`} onDismiss={closePopover} focusFirst>
          <UnitCard
            label={labelOf(popover.address)}
            notes={value.notesFor(popover.address)}
            hidden={showHighlights ? [] : value.highlightsFor(popover.editionId, popover.address)}
            elsewhere={value.highlightsElsewhere(popover.editionId, popover.address)}
            editionLabel={editionLabel}
            highlighterOf={highlighterOf}
            onOpenNote={openNote}
            onOpenHighlight={(highlight) => setPopover({ kind: 'highlight', highlight, rect: popover.rect })}
            onShowEdition={(editionId) => { setPopover(null); onShowEdition(editionId) }}
            installedEditionIds={corpus.editions.filter((edition) => edition.installed).map((edition) => edition.id)}
          />
        </Floating>,
        document.body,
      ) : null}
    </>
  ) : null

  return {
    value,
    activeHighlighters,
    hasHighlights: resolved.length > 0,
    setShowHighlights,
    referenceLinks,
    highlightUnits,
    removeHighlights: (targets, message) => { void removeHighlights(targets, message) },
    resolvedHighlights: resolved,
    overlays,
  }
}

// Provides the annotations to the reading columns and renders the cards that float over the
// text. It adds no element of its own, so the reading layout's height chain stays intact.
export function ReadingAnnotations({ children, model }: { children: ReactNode; model: ReadingAnnotationsModel }) {
  return (
    <ReadingAnnotationsContext.Provider value={model.value}>
      {children}
      {model.overlays}
    </ReadingAnnotationsContext.Provider>
  )
}

// A small floating card anchored to a rectangle in the reading text. It is not modal: the
// text stays readable and selectable around it, Escape or an outside press dismisses it.
function Floating({ children, focusFirst = false, label, onDismiss, rect }: { children: ReactNode; focusFirst?: boolean; label: string; onDismiss: () => void; rect: DOMRect }) {
  const card = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    const element = card.current
    if (!element) return
    const width = element.offsetWidth
    const height = element.offsetHeight
    const below = rect.bottom + 8
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 8) : below
    setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top })
    if (focusFirst) element.querySelector<HTMLElement>('button, select, a[href]')?.focus()
  }, [focusFirst, rect])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onDismiss() } }
    const handlePointer = (event: PointerEvent) => { if (card.current && !card.current.contains(event.target as Node)) onDismiss() }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
    }
  }, [onDismiss])

  return (
    <div
      ref={card}
      role="dialog"
      aria-label={label}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
      className="fixed z-[60] max-w-[calc(100vw-1rem)] rounded-xl bg-study-elevated p-1.5 shadow-xl ring-1 ring-study-ink/10 sm:max-w-[34rem]"
    >
      {children}
    </div>
  )
}

function HighlightCard({ editionLabel, highlight, highlighterOf, highlighters, label, onOpenNote, onRecolor, onRemove }: {
  editionLabel: string
  highlight: CorpusHighlight
  highlighterOf: (id: string) => Highlighter | undefined
  highlighters: readonly Highlighter[]
  label: string
  onOpenNote: (noteId: string) => void
  onRecolor: (highlighterId: string) => void
  onRemove: () => void
}) {
  const [backlinks, setBacklinks] = useState<readonly NoteBacklink[] | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetchBacklinks({ kind: 'highlight', highlightId: highlight.id }, { signal: controller.signal })
      .then((response) => setBacklinks(response.backlinks))
      .catch(() => { if (!controller.signal.aborted) setBacklinks([]) })
    return () => controller.abort()
  }, [highlight.id, highlight.linkedNoteCount])
  const current = highlighterOf(highlight.highlighterId)
  const quote = highlight.quote.exact.replace(/\s+/g, ' ').trim()

  return (
    <div className="grid w-80 max-w-full gap-2 p-2">
      <p className="line-clamp-3 text-reading text-base/7 text-study-text">
        <mark data-appearance={current?.appearanceId} className="highlighter-mark">{quote}</mark>
      </p>
      <p className="text-style-meta">{editionLabel} · {label}</p>
      <label className="flex items-center gap-2 text-style-meta">
        Highlighter
        <select value={highlight.highlighterId} onChange={(event) => onRecolor(event.target.value)} className="min-h-9 min-w-0 flex-1 rounded-md bg-study-surface px-2 py-1 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent">
          {!highlighters.some((candidate) => candidate.id === highlight.highlighterId) && current ? <option value={current.id}>{current.label}</option> : null}
          {highlighters.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
        </select>
      </label>
      {backlinks && backlinks.length > 0 ? (
        <ul role="list" aria-label="Notes with this highlight" className="grid gap-0.5">
          {backlinks.map((backlink) => (
            <li key={`${backlink.noteId}-${backlink.form}`}>
              <button type="button" onClick={() => onOpenNote(backlink.noteId)} className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-sm text-left text-style-body text-study-ink hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent">
                <DocumentTextIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                <span className="truncate">{backlink.title || 'Untitled note'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-1 border-t panel-divider pt-2">
        <AddToNoteButton size="compact" items={[highlightItem({ highlightId: highlight.id, label, quote })]} />
        <Button size="compact" tone="ghost" onClick={onRemove}>
          <TrashIcon aria-hidden="true" className="size-4 fill-current" />
          Remove
        </Button>
      </div>
      {backlinks && backlinks.length > 0 ? (
        <p className="px-1 text-pretty text-style-meta">Removing it never deletes a note. {backlinks.length === 1 ? 'The note that links it keeps the link and says the highlight is gone.' : 'Notes that link it keep the link and say the highlight is gone.'}</p>
      ) : null}
    </div>
  )
}

// What a verse's gutter badge counts: the notes that link it (each opens beside the text),
// highlights the words are not showing right now, and highlights made in another edition.
function UnitCard({ editionLabel, elsewhere, hidden, highlighterOf, installedEditionIds, label, notes, onOpenHighlight, onOpenNote, onShowEdition }: {
  editionLabel: (editionId: string) => string
  elsewhere: readonly CorpusHighlight[]
  hidden: readonly CorpusHighlight[]
  highlighterOf: (id: string) => Highlighter | undefined
  installedEditionIds: readonly string[]
  label: string
  notes: readonly LinkedNote[]
  onOpenHighlight: (highlight: CorpusHighlight) => void
  onOpenNote: (noteId: string) => void
  onShowEdition: (editionId: string) => void
}) {
  const rowClass = 'flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-style-body text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent'
  return (
    <div className="grid w-80 max-w-full gap-1 p-1">
      {notes.length > 0 ? (
        <section aria-label="Notes">
          <h3 className="px-2 pt-1 text-style-label">Notes on {label}</h3>
          <ul role="list">
            {notes.map((note) => (
              <li key={note.noteId}>
                <button type="button" className={rowClass} onClick={() => onOpenNote(note.noteId)}>
                  <DocumentTextIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                  <span className="truncate">{note.title || 'Untitled note'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {hidden.length > 0 ? (
        <section aria-label="Your highlights here">
          <h3 className="px-2 pt-1 text-style-label">Your highlights here</h3>
          <ul role="list">
            {hidden.map((highlight) => (
              <li key={highlight.id}>
                <button type="button" className={rowClass} onClick={() => onOpenHighlight(highlight)}>
                  <span aria-hidden="true" data-appearance={highlighterOf(highlight.highlighterId)?.appearanceId} className="highlighter-swatch size-[1.125rem] shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{highlight.quote.exact.replace(/\n/g, ' ')}</span>
                  <span className="shrink-0 text-style-meta">{highlighterOf(highlight.highlighterId)?.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {elsewhere.length > 0 ? (
        <section aria-label="Highlighted in another edition">
          <h3 className="px-2 pt-1 text-style-label">Highlighted in another edition</h3>
          <ul role="list">
            {elsewhere.map((highlight) => (
              <li key={highlight.id} className="px-2 py-1.5">
                <p className="text-style-body text-study-text">{editionLabel(highlight.editionId)} · {highlighterOf(highlight.highlighterId)?.label ?? 'Highlight'}</p>
                <p className="text-pretty text-style-meta">The exact words belong to that edition, so they are not marked here.</p>
                {installedEditionIds.includes(highlight.editionId) ? <Button size="compact" tone="ghost" className="mt-1" onClick={() => onShowEdition(highlight.editionId)}>Show that edition</Button> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
