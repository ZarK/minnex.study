import {
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  BoldIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  ItalicIcon,
  LinkIcon,
  ListBulletIcon,
  MapIcon,
  NumberedListIcon,
  PaintBrushIcon,
} from '@heroicons/react/16/solid'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import type { Highlighter, LinkSuggestion, NoteDocument, NotePatch, NoteTarget } from '../../domain/notes'
import { targetKey, targetToUri } from '../../domain/notes'
import { NotebookRequestError, announceNotebookChange, saveNote } from '../../resources/notebook-api'
import { formatHistoricalYear } from '../atlas/world/year-format'
import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import { parseLinkYear, parseNoteLinkYearInput, resolveSeededCaptureYear, withLinkYear } from './capture'
import { registerOpenNoteEditor } from './note-action'
import {
  appendedTail,
  chipEntityKind,
  editorToMarkdown,
  endsWithLinkTrigger,
  escapeHtml,
  joinAppendedList,
  linkInsertionPoint,
  linkSpacing,
  markdownToEditorHtml,
  noteLinkMarkup,
  parseNoteLinkUri,
  sanitizePastedHtml,
  wholeWordSpan,
  type LinkSpacing,
} from './note-markdown'
import { UniversalLinkPicker } from './UniversalLinkPicker'

export type NoteSaveStatus = 'saved' | 'saving' | 'unsaved' | 'failed' | 'conflict'

export interface NoteEditorHandle {
  // Writes any pending edit now; resolves once the Note is saved or the save has failed.
  flush: () => Promise<void>
  // A newer saved version of this Note: lines added from another place, or a change of its
  // details. Lines added at the end join the text at once, even beside unsaved typing; any
  // other difference with unsaved typing asks the reader which version to keep.
  receive: (note: NoteDocument) => void
}

export interface NoteEditorProperties {
  // A Note that was just started opens with the caret in its title.
  autoFocusTitle?: boolean
  // Between the title and the toolbar: the host's meta line and view switch.
  belowTitle?: ReactNode
  className?: string
  // Host targets offered by the link picker before anything is typed.
  contextSuggestions?: readonly LinkSuggestion[]
  // Saved together with the first save of a draft (the folder a new note was started in), so
  // a draft the reader never writes in never becomes a file.
  draftPatch?: Pick<NotePatch, 'collectionId'>
  highlighters: readonly Highlighter[]
  // True while the host shows another view of the note (Read) in place of the text. The text
  // stays mounted behind it, so an unsaved caret, undo history, and pending save are never
  // lost by looking at another view.
  hideBody?: boolean
  // The kind of each linked person, place, or group (keyed by targetKey), so its chip shows
  // the right glyph.
  linkKinds?: ReadonlyMap<string, string>
  note: NoteDocument
  onOpenTarget: (target: NoteTarget) => void
  // Reports every successful save and every newer version taken in, so lists and details
  // stay current without refetching.
  onSaved: (note: NoteDocument) => void
  onStatusChange?: (status: NoteSaveStatus) => void
  // Targets whose material is no longer available; their links render as unavailable.
  unavailableKeys?: ReadonlySet<string>
  // Optional Atlas year or book setting year auto-seeded onto newly linked places/passages.
  defaultCaptureYear?: number | null
  // Plots all mappable links under a Markdown heading (`#`, `##`, `###`) on the Atlas.
  onMapSection?: (sectionTitle: string) => void
}

type BlockStyle = 'p' | 'h1' | 'h2' | 'h3' | 'blockquote'

const BLOCK_STYLE_LABELS: Record<BlockStyle, string> = { p: 'Paragraph', h1: 'Heading', h2: 'Subheading', h3: 'Small heading', blockquote: 'Quote' }
const AUTOSAVE_DELAY_MS = 700
// "Saved" shows briefly after a save, then the status line is quiet again.
const SAVED_NOTICE_MS = 2000
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'PRE'])

interface PickerAnchor {
  left: number
  top: number
  // trigger: the typed `[[`, replaced by the chip (or removed when nothing is chosen).
  // selection: words the chip will carry as its label. caret: a point between words.
  kind: 'trigger' | 'selection' | 'caret'
  range: Range
  selectedText: string
  spacing: LinkSpacing
  linkedKeys: ReadonlySet<string>
}

interface LinkMenu {
  element: HTMLAnchorElement
  left: number
  top: number
  mode: 'actions' | 'rename' | 'year'
}

interface HoveredLinkChip {
  element: HTMLAnchorElement
  left: number
  top: number
  year?: number
  label: string
}

interface HeadingMapTrigger {
  key: string
  title: string
  top: number
  count: number
}

function textBefore(range: Range): string | undefined {
  const node = range.startContainer
  return node.nodeType === Node.TEXT_NODE && range.startOffset > 0 ? (node.textContent ?? '')[range.startOffset - 1] : undefined
}

function textAfter(range: Range): string | undefined {
  const node = range.endContainer
  const text = node.nodeType === Node.TEXT_NODE ? node.textContent ?? '' : ''
  return node.nodeType === Node.TEXT_NODE && range.endOffset < text.length ? text[range.endOffset] : undefined
}

// The complete Note editor: title, rich CommonMark body, the universal link picker behind
// `[[` and the toolbar, Note-text Highlighter marks, and conflict-aware autosave. The same
// component is the Notes editor and the docked Note beside every other place. Whatever is
// added to the Note from elsewhere ("Add to note") arrives as new lines at the end of its text.
export const NoteEditor = forwardRef<NoteEditorHandle, NoteEditorProperties>(function NoteEditor(
  { autoFocusTitle = false, belowTitle, className, contextSuggestions, defaultCaptureYear = null, draftPatch, hideBody = false, highlighters, linkKinds, note, onMapSection, onOpenTarget, onSaved, onStatusChange, unavailableKeys },
  reference,
) {
  const body = useRef<HTMLDivElement>(null)
  const bodyWrapper = useRef<HTMLDivElement>(null)
  const titleField = useRef<HTMLTextAreaElement>(null)
  const [title, setTitle] = useState(note.title)
  const [status, setStatusState] = useState<NoteSaveStatus>('saved')
  const [savedNotice, setSavedNotice] = useState(false)
  const [conflict, setConflict] = useState<NoteDocument | null>(null)
  const [blockStyle, setBlockStyle] = useState<BlockStyle>('p')
  const [picker, setPicker] = useState<PickerAnchor | null>(null)
  const [linkMenu, setLinkMenu] = useState<LinkMenu | null>(null)
  const [hoveredChip, setHoveredChip] = useState<HoveredLinkChip | null>(null)
  const hoverHideTimer = useRef<number | null>(null)
  const [sectionTriggers, setSectionTriggers] = useState<readonly HeadingMapTrigger[]>([])
  const [highlighterMenuOpen, setHighlighterMenuOpen] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [empty, setEmpty] = useState(note.markdown.trim().length === 0)

  // Save bookkeeping lives in refs: a save must always read the latest text and base
  // version, including from timers and unmount, without re-creating its callbacks.
  const titleReference = useRef(note.title)
  const baseUpdatedAt = useRef(note.updatedAt)
  // The text and title as the server last had them, so a newer version can be recognised
  // as "the same text with lines added at the end".
  const savedMarkdown = useRef(note.markdown)
  const savedTitle = useRef(note.title)
  // The host's latest draft details (the reader may file the draft elsewhere before writing),
  // sent only until the first save lands.
  const draftPatchReference = useRef(draftPatch ?? null)
  draftPatchReference.current = draftPatch ?? null
  const firstSaveLanded = useRef(false)
  const dirty = useRef(false)
  const inFlight = useRef<Promise<void> | null>(null)
  const timer = useRef<number | null>(null)
  const savedNoticeTimer = useRef<number | null>(null)
  const conflictReference = useRef<NoteDocument | null>(null)
  conflictReference.current = conflict
  const lastCaret = useRef<Range | null>(null)
  const onSavedReference = useRef(onSaved)
  onSavedReference.current = onSaved
  const onStatusReference = useRef(onStatusChange)
  onStatusReference.current = onStatusChange

  const setStatus = useCallback((next: NoteSaveStatus) => {
    setStatusState(next)
    onStatusReference.current?.(next)
  }, [])

  const refreshSectionTriggers = useCallback(() => {
    const root = body.current
    const wrapper = bodyWrapper.current
    if (!root || !wrapper || !onMapSection || hideBody) {
      setSectionTriggers([])
      return
    }
    const wrapperRect = wrapper.getBoundingClientRect()
    const blocks = Array.from(root.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
    const headingLevel = (el: HTMLElement): 1 | 2 | 3 | null => (
      el.tagName === 'H1' ? 1 : el.tagName === 'H2' ? 2 : el.tagName === 'H3' ? 3 : null
    )
    const isMappableAnchor = (link: HTMLAnchorElement): boolean => {
      const target = parseNoteLinkUri(link.dataset.memex ?? link.dataset.minnex ?? '')
      if (!target) return false
      if (target.kind === 'reference' || target.kind === 'highlight' || target.kind === 'feature') return true
      if (target.kind === 'entity') {
        const kind = linkKinds?.get(targetKey(target)) ?? link.dataset.entityKind
        return kind === 'place'
      }
      return false
    }
    const triggers: HeadingMapTrigger[] = []
    for (let i = 0; i < blocks.length; i += 1) {
      const level = headingLevel(blocks[i])
      if (level === null) continue
      const titleText = (blocks[i].textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!titleText) continue
      let mappableCount = 0
      for (let j = i + 1; j < blocks.length; j += 1) {
        const nextLevel = headingLevel(blocks[j])
        if (nextLevel !== null && nextLevel <= level) break
        blocks[j].querySelectorAll<HTMLAnchorElement>('a.note-link').forEach((link) => {
          if (isMappableAnchor(link)) mappableCount += 1
        })
      }
      if (mappableCount === 0) continue
      const rect = blocks[i].getBoundingClientRect()
      triggers.push({
        key: `${i}:${titleText}`,
        title: titleText,
        top: Math.max(0, rect.top - wrapperRect.top + Math.max(0, (rect.height - 26) / 2)),
        count: mappableCount,
      })
    }
    setSectionTriggers(triggers)
  }, [hideBody, linkKinds, onMapSection])

  const decorate = useCallback(() => {
    const root = body.current
    if (!root) return
    const appearances = new Map(highlighters.map((highlighter) => [highlighter.id, highlighter]))
    root.querySelectorAll<HTMLElement>('mark[data-highlighter]').forEach((mark) => {
      const highlighter = appearances.get(mark.dataset.highlighter ?? '')
      if (highlighter) {
        mark.dataset.appearance = highlighter.appearanceId
        mark.title = highlighter.label
      } else {
        delete mark.dataset.appearance
      }
    })
    root.querySelectorAll<HTMLAnchorElement>('a.note-link').forEach((link) => {
      link.tabIndex = 0
      const uri = link.dataset.memex ?? link.dataset.minnex ?? ''
      const target = parseNoteLinkUri(uri)
      const key = target ? targetKey(target) : null
      if (key && unavailableKeys?.has(key)) link.dataset.unavailable = 'true'
      else delete link.dataset.unavailable
      if (target?.kind === 'entity' && key) {
        const kind = chipEntityKind(linkKinds?.get(key))
        if (kind) link.dataset.entityKind = kind
      }
      const year = parseLinkYear(uri) ?? (target?.kind === 'feature' ? target.year : undefined)
      if (year !== undefined) {
        link.dataset.year = String(year)
        link.dataset.yearLabel = formatHistoricalYear(year)
      } else {
        delete link.dataset.year
        delete link.dataset.yearLabel
      }
      const canHaveYear = target !== null && (
        target.kind === 'reference'
        || target.kind === 'feature'
        || (target.kind === 'entity' && (link.dataset.entityKind === 'place' || !link.dataset.entityKind))
      )
      if (canHaveYear) link.dataset.yearEditable = 'true'
      else delete link.dataset.yearEditable
    })
    refreshSectionTriggers()
  }, [highlighters, linkKinds, refreshSectionTriggers, unavailableKeys])

  // The body is set once per Note; afterwards the browser owns it and React never
  // re-renders into it (the component is keyed by Note id by its callers). Newer versions
  // arrive through `receive`.
  useLayoutEffect(() => {
    if (!body.current) return
    body.current.innerHTML = markdownToEditorHtml(note.markdown)
    document.execCommand('defaultParagraphSeparator', false, 'p')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  useEffect(() => { decorate() }, [decorate])

  useEffect(() => {
    const root = body.current
    if (!root || !onMapSection || hideBody || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => refreshSectionTriggers())
    observer.observe(root)
    return () => observer.disconnect()
  }, [hideBody, onMapSection, refreshSectionTriggers])

  useEffect(() => () => {
    if (hoverHideTimer.current !== null) window.clearTimeout(hoverHideTimer.current)
  }, [])

  // The title wraps onto as many lines as it needs, so a long one is never cut short in a narrow
  // docked pane; it is fitted again whenever its words or its width change.
  useLayoutEffect(() => {
    const field = titleField.current
    if (!field) return
    let width = -1
    const fit = () => {
      width = field.clientWidth
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
    }
    fit()
    const observer = new ResizeObserver(() => { if (field.clientWidth !== width) fit() })
    observer.observe(field)
    return () => observer.disconnect()
  }, [title])

  useEffect(() => {
    if (autoFocusTitle) titleField.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  useEffect(() => () => {
    if (savedNoticeTimer.current !== null) window.clearTimeout(savedNoticeTimer.current)
  }, [])

  const showSavedNotice = useCallback(() => {
    setSavedNotice(true)
    if (savedNoticeTimer.current !== null) window.clearTimeout(savedNoticeTimer.current)
    savedNoticeTimer.current = window.setTimeout(() => {
      savedNoticeTimer.current = null
      setSavedNotice(false)
    }, SAVED_NOTICE_MS)
  }, [])

  // Takes in a newer saved version that is this text with lines added at its end (what "Add
  // to note" writes): the new lines join the end of the body, the caret and any unsaved
  // typing stay. Anything else is not absorbed.
  const absorb = useCallback((incoming: NoteDocument): boolean => {
    const root = body.current
    if (!root) return false
    const tail = appendedTail(savedMarkdown.current, incoming.markdown)
    if (tail === null) return false
    if (tail.trim().length > 0) {
      const lastBefore = root.lastElementChild
      root.insertAdjacentHTML('beforeend', markdownToEditorHtml(tail))
      joinAppendedList(lastBefore ? lastBefore.nextElementSibling : root.firstElementChild)
      setEmpty(false)
    }
    baseUpdatedAt.current = incoming.updatedAt
    savedMarkdown.current = incoming.markdown
    // A title changed elsewhere is taken unless the reader is changing it here.
    if (titleReference.current === savedTitle.current && incoming.title !== savedTitle.current) {
      titleReference.current = incoming.title
      setTitle(incoming.title)
    }
    savedTitle.current = incoming.title
    decorate()
    return true
  }, [decorate])

  const persist = useCallback(async (override?: { baseUpdatedAt: string }, attempt = 0): Promise<void> => {
    if (inFlight.current) {
      await inFlight.current
      if (dirty.current) return persist(override, attempt)
      return
    }
    if (!dirty.current && !override) return
    const root = body.current
    if (!root) return
    dirty.current = false
    setStatus('saving')
    // Only a successful save may chain into another; a failure or a conflict waits for
    // the reader instead of retrying in a loop. The one exception: a newer version that only
    // added lines is absorbed and the save is tried once more on top of it.
    let succeeded = false
    let retry = false
    const run = (async () => {
      try {
        const markdown = editorToMarkdown(root)
        const patch: NotePatch = {
          title: titleReference.current.trim(),
          markdown,
          baseUpdatedAt: override?.baseUpdatedAt ?? baseUpdatedAt.current,
        }
        const draft = firstSaveLanded.current ? null : draftPatchReference.current
        if (draft && (patch.title || markdown.trim())) Object.assign(patch, draft)
        const saved = await saveNote(note.id, patch)
        baseUpdatedAt.current = saved.updatedAt
        savedMarkdown.current = saved.markdown
        savedTitle.current = saved.title
        firstSaveLanded.current = true
        succeeded = true
        setConflict(null)
        setStatus(dirty.current ? 'unsaved' : 'saved')
        if (!dirty.current) showSavedNotice()
        onSavedReference.current(saved)
        announceNotebookChange('notes')
      } catch (error) {
        dirty.current = true
        if (error instanceof NotebookRequestError && error.problem.code === 'version-conflict' && error.current) {
          if (attempt === 0 && !override && absorb(error.current)) {
            retry = true
          } else {
            setConflict(error.current)
            setStatus('conflict')
          }
        } else {
          setStatus('failed')
        }
      }
    })()
    inFlight.current = run
    await run
    inFlight.current = null
    if (retry) return persist(undefined, attempt + 1)
    if (succeeded && dirty.current && timer.current === null) schedule()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absorb, note.id, setStatus, showSavedNotice])

  const schedule = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void persist()
    }, AUTOSAVE_DELAY_MS)
  }, [persist])

  const markChanged = useCallback(() => {
    const root = body.current
    if (root) setEmpty((root.textContent ?? '').trim().length === 0 && root.querySelector('a, li, pre') === null)
    dirty.current = true
    setStatus('unsaved')
    // A conflict waits for the reader's decision; typing on never overwrites the other side.
    if (!conflictReference.current) schedule()
  }, [schedule, setStatus])

  const flush = useCallback(async () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null }
    await persist()
  }, [persist])

  const receive = useCallback((incoming: NoteDocument) => {
    if (incoming.id !== note.id || incoming.updatedAt <= baseUpdatedAt.current) return
    // A save of this editor's own is on its way; decide once it has landed (it may be this
    // very version).
    if (inFlight.current) {
      void inFlight.current.then(() => receiveReference.current(incoming))
      return
    }
    if (conflictReference.current) {
      setConflict(incoming)
      return
    }
    if (absorb(incoming)) {
      if (dirty.current && timer.current === null) schedule()
      if (!dirty.current) setStatus('saved')
      onSavedReference.current(incoming)
      return
    }
    if (!dirty.current && timer.current === null) {
      if (body.current) body.current.innerHTML = markdownToEditorHtml(incoming.markdown)
      titleReference.current = incoming.title
      setTitle(incoming.title)
      baseUpdatedAt.current = incoming.updatedAt
      savedMarkdown.current = incoming.markdown
      savedTitle.current = incoming.title
      setEmpty(incoming.markdown.trim().length === 0)
      setStatus('saved')
      decorate()
      onSavedReference.current(incoming)
      return
    }
    setConflict(incoming)
    setStatus('conflict')
  }, [absorb, decorate, note.id, schedule, setStatus])
  const receiveReference = useRef(receive)
  receiveReference.current = receive

  // Leaving the editor (closing the pane, switching Notes, closing the window) writes any
  // pending edit immediately.
  useEffect(() => {
    const flushNow = () => {
      if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null }
      if (dirty.current) void persist()
    }
    window.addEventListener('pagehide', flushNow)
    return () => {
      window.removeEventListener('pagehide', flushNow)
      flushNow()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  // "Add to note" saves this editor's pending typing before it writes into this Note, then
  // hands the result here, so the added lines appear at once and the next save never meets
  // a conflict.
  const flushReference = useRef(flush)
  flushReference.current = flush
  useEffect(() => registerOpenNoteEditor({
    noteId: note.id,
    flush: () => flushReference.current(),
    receive: (saved) => receiveReference.current(saved),
  }), [note.id])

  // --- selection bookkeeping --------------------------------------------------------------

  const caretInsideBody = useCallback((): Range | null => {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || !body.current) return null
    const range = selection.getRangeAt(0)
    return body.current.contains(range.commonAncestorContainer) ? range : null
  }, [])

  const rangeInsideBody = useCallback((range: Range | null): range is Range => {
    const root = body.current
    return Boolean(range && root && root.contains(range.startContainer) && root.contains(range.endContainer))
  }, [])

  useEffect(() => {
    const handleSelectionChange = () => {
      const range = caretInsideBody()
      if (!range) return
      lastCaret.current = range.cloneRange()
      let node: Node | null = range.startContainer
      let style: BlockStyle = 'p'
      while (node && node !== body.current) {
        if (node instanceof HTMLElement) {
          const tag = node.tagName.toLowerCase()
          if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'blockquote') { style = tag; break }
        }
        node = node.parentNode
      }
      setBlockStyle(style)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => document.removeEventListener('selectionchange', handleSelectionChange)
  }, [caretInsideBody])

  // Puts the caret back into the body: at `range`, or where the reader last had it. With
  // neither, the body only takes focus; nothing is ever placed at its end on the reader's
  // behalf.
  const restoreCaret = useCallback((range?: Range | null) => {
    const root = body.current
    if (!root) return
    root.focus()
    const selection = window.getSelection()
    if (!selection) return
    const wanted = range ?? lastCaret.current
    if (wanted && rangeInsideBody(wanted)) {
      selection.removeAllRanges()
      selection.addRange(wanted)
    }
  }, [rangeInsideBody])

  const command = (name: string, value?: string) => {
    restoreCaret()
    document.execCommand(name, false, value)
    markChanged()
  }

  // The nearest block around a node inside the body: a paragraph, list item, heading, quote.
  const blockOf = (node: Node): Node => {
    let current: Node | null = node
    while (current && current !== body.current) {
      if (current instanceof HTMLElement && BLOCK_TAGS.has(current.tagName)) return current
      if (current.parentNode === body.current) return current
      current = current.parentNode
    }
    return body.current ?? node
  }

  // --- links ------------------------------------------------------------------------------

  const linkedKeysInBody = (): ReadonlySet<string> => {
    const keys = new Set<string>()
    body.current?.querySelectorAll<HTMLAnchorElement>('a.note-link').forEach((link) => {
      const target = parseNoteLinkUri(link.dataset.memex ?? link.dataset.minnex ?? '')
      if (target) keys.add(targetKey(target))
    })
    return keys
  }

  const openPicker = (kind: PickerAnchor['kind'], range: Range, selectedText: string, spacing: LinkSpacing) => {
    const rect = range.getBoundingClientRect()
    const fallback = body.current?.getBoundingClientRect()
    const measured = rect.width > 0 || rect.height > 0
    const anchorLeft = measured ? rect.left : fallback?.left ?? 24
    const anchorTop = measured ? rect.bottom : (fallback?.top ?? 24) + 32
    setLinkMenu(null)
    setHint(null)
    setPicker({
      left: Math.max(16, Math.min(anchorLeft, window.innerWidth - 560)),
      top: Math.max(16, Math.min(anchorTop + 8, window.innerHeight - 420)),
      kind,
      range,
      selectedText,
      spacing,
      linkedKeys: linkedKeysInBody(),
    })
  }

  const handleInput = () => {
    markChanged()
    refreshSectionTriggers()
    const range = caretInsideBody()
    if (!range || !range.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE) return
    const container = range.startContainer
    const offset = range.startOffset
    if (offset < 2 || (container.textContent ?? '').slice(offset - 2, offset) !== '[[') return
    // `[[` opens the picker only at the start of a word, never right after letters.
    const probe = document.createRange()
    probe.setStart(blockOf(container), 0)
    probe.setEnd(container, offset)
    if (!endsWithLinkTrigger(probe.toString())) return
    const typed = document.createRange()
    typed.setStart(container, offset - 2)
    typed.setEnd(container, offset)
    const text = container.textContent ?? ''
    openPicker('trigger', typed, '', linkSpacing(probe.toString().slice(0, -2).at(-1), text[offset]))
  }

  const handleToolbarLink = () => {
    const root = body.current
    if (!root) return
    const current = caretInsideBody() ?? (rangeInsideBody(lastCaret.current) ? lastCaret.current : null)
    if (!current) {
      // An empty note has one place a link can go; any other note waits for the reader to
      // say where.
      if ((root.textContent ?? '').trim().length > 0 || root.querySelector('a, li, pre')) {
        setHint('Put the cursor where the link should go, then choose Link.')
        root.focus()
        return
      }
      const start = document.createRange()
      start.setStart(root, 0)
      start.collapse(true)
      openPicker('caret', start, '', { spaceBefore: false, spaceAfter: true })
      return
    }
    const range = current.cloneRange()
    if (!range.collapsed) {
      // Linked words become the chip's label, widened to whole words.
      if (range.startContainer.nodeType === Node.TEXT_NODE && range.startContainer === range.endContainer) {
        const span = wholeWordSpan(range.startContainer.textContent ?? '', range.startOffset, range.endOffset)
        range.setStart(range.startContainer, span.start)
        range.setEnd(range.endContainer, span.end)
      }
      openPicker('selection', range, range.toString().trim(), linkSpacing(textBefore(range), textAfter(range)))
      return
    }
    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      const point = linkInsertionPoint(range.startContainer.textContent ?? '', range.startOffset)
      range.setStart(range.startContainer, point.offset)
      range.collapse(true)
      openPicker('caret', range, '', { spaceBefore: point.spaceBefore, spaceAfter: point.spaceAfter })
      return
    }
    openPicker('caret', range, '', linkSpacing(undefined, undefined))
  }

  // The chosen link replaces exactly what opened the picker: its own `[[`, the selected
  // words, or the caret's point. If that place no longer exists (the text changed meanwhile),
  // nothing is inserted anywhere else.
  const handleChoose = (suggestion: LinkSuggestion) => {
    const anchor = picker
    setPicker(null)
    if (!anchor) return
    const intact = rangeInsideBody(anchor.range) && (anchor.kind !== 'trigger' || anchor.range.toString() === '[[')
    if (!intact) {
      setHint('The text changed while you were choosing, so the link was not added. Put the cursor where it should go and choose Link.')
      restoreCaret()
      return
    }
    const label = anchor.selectedText.length > 0 ? anchor.selectedText : suggestion.label
    restoreCaret(anchor.range)
    if (!anchor.range.collapsed) document.execCommand('delete', false)
    let uri = targetToUri(suggestion.target)
    const shouldSeedYear = suggestion.target.kind === 'reference'
      || (suggestion.target.kind === 'entity' && suggestion.entityKind === 'place')
    if (shouldSeedYear && parseLinkYear(uri) === undefined) {
      const seededYear = resolveSeededCaptureYear(defaultCaptureYear)
      if (seededYear !== undefined) uri = withLinkYear(uri, seededYear)
    }
    const chip = noteLinkMarkup(uri, label, suggestion.target.kind, suggestion.entityKind)
    document.execCommand('insertHTML', false, `${anchor.spacing.spaceBefore ? '&nbsp;' : ''}${chip}${anchor.spacing.spaceAfter ? '&nbsp;' : ''}`)
    decorate()
    markChanged()
  }

  // Closing without a choice: a typed `[[` was only ever the way to open the picker, so it
  // goes; the caret returns to where it was.
  const closePicker = () => {
    const anchor = picker
    setPicker(null)
    if (!anchor || !rangeInsideBody(anchor.range)) {
      restoreCaret()
      return
    }
    if (anchor.kind === 'trigger' && anchor.range.toString() === '[[') {
      restoreCaret(anchor.range)
      document.execCommand('delete', false)
      markChanged()
      return
    }
    const after = anchor.range.cloneRange()
    after.collapse(false)
    restoreCaret(after)
  }

  const openLinkMenu = (element: HTMLAnchorElement, mode: LinkMenu['mode'] = 'actions') => {
    const rect = element.getBoundingClientRect()
    setHoveredChip(null)
    setLinkMenu({
      element,
      left: Math.max(16, Math.min(rect.left, window.innerWidth - 300)),
      top: Math.min(rect.bottom + 6, window.innerHeight - 240),
      mode,
    })
  }

  const updateLinkYear = (element: HTMLAnchorElement, nextYear: number | null) => {
    const currentUri = element.dataset.memex ?? element.dataset.minnex ?? ''
    if (!currentUri) return
    const nextUri = withLinkYear(currentUri, nextYear)
    if (element.dataset.minnex && !element.dataset.memex) element.dataset.minnex = nextUri
    else element.dataset.memex = nextUri
    decorate()
    markChanged()
  }

  const cancelHoverHide = () => {
    if (hoverHideTimer.current !== null) {
      window.clearTimeout(hoverHideTimer.current)
      hoverHideTimer.current = null
    }
  }

  const scheduleHoverHide = () => {
    cancelHoverHide()
    hoverHideTimer.current = window.setTimeout(() => {
      hoverHideTimer.current = null
      setHoveredChip(null)
    }, 180)
  }

  const showYearChipForLink = (link: HTMLAnchorElement) => {
    if (linkMenu || picker || link.dataset.yearEditable !== 'true') return
    cancelHoverHide()
    const rect = link.getBoundingClientRect()
    const uri = link.dataset.memex ?? link.dataset.minnex ?? ''
    const year = parseLinkYear(uri)
    setHoveredChip({
      element: link,
      left: Math.max(8, Math.min(rect.right + 4, window.innerWidth - 110)),
      top: Math.max(8, rect.top - 2),
      year,
      label: link.textContent ?? 'link',
    })
  }

  // --- moving lines -----------------------------------------------------------------------

  // Alt+↑ / Alt+↓ move the line the caret is on (a list item, or a paragraph, heading, or
  // quote) above the one before it or below the one after it: the note text is the order of
  // everything collected in it.
  const moveLine = (direction: -1 | 1) => {
    const root = body.current
    const range = caretInsideBody()
    if (!root || !range) return
    let line: Node | null = range.startContainer
    while (line && line.parentNode !== root && !(line instanceof HTMLLIElement)) line = line.parentNode
    if (!(line instanceof HTMLElement)) return
    const sibling = direction < 0 ? line.previousElementSibling : line.nextElementSibling
    if (!sibling || !line.parentNode) return
    const saved = { startContainer: range.startContainer, startOffset: range.startOffset, endContainer: range.endContainer, endOffset: range.endOffset }
    line.parentNode.insertBefore(line, direction < 0 ? sibling : sibling.nextSibling)
    const selection = window.getSelection()
    if (selection) {
      const restored = document.createRange()
      restored.setStart(saved.startContainer, saved.startOffset)
      restored.setEnd(saved.endContainer, saved.endOffset)
      selection.removeAllRanges()
      selection.addRange(restored)
    }
    line.scrollIntoView({ block: 'nearest' })
    markChanged()
  }

  // --- Note-text Highlighter marks --------------------------------------------------------

  const closestBlock = (node: Node | null): Node | null => {
    let current = node
    while (current && current.parentNode !== body.current) current = current.parentNode
    return current
  }

  const applyHighlighter = (highlighter: Highlighter | null) => {
    setHighlighterMenuOpen(false)
    const range = lastCaret.current
    if (!range || range.collapsed || !body.current?.contains(range.commonAncestorContainer)) {
      setHint('Select some of your text first, then choose a highlighter.')
      return
    }
    if (closestBlock(range.startContainer) !== closestBlock(range.endContainer)) {
      setHint('Mark text inside one paragraph at a time.')
      return
    }
    setHint(null)
    restoreCaret(range)
    const holder = document.createElement('div')
    holder.append(range.cloneContents())
    // Re-marking replaces any mark already inside the selection rather than nesting them.
    holder.querySelectorAll('mark').forEach((mark) => mark.replaceWith(...Array.from(mark.childNodes)))
    const inner = holder.innerHTML
    document.execCommand('insertHTML', false, highlighter ? `<mark data-highlighter="${highlighter.id}">${inner}</mark>` : inner)
    if (!highlighter) {
      // Clearing a selection that sits wholly inside one mark unwraps that mark.
      const node = window.getSelection()?.anchorNode ?? null
      const enclosing = node instanceof HTMLElement ? node.closest('mark') : node?.parentElement?.closest('mark')
      if (enclosing && body.current.contains(enclosing)) enclosing.replaceWith(...Array.from(enclosing.childNodes))
    }
    decorate()
    markChanged()
  }

  // --- imperative surface for hosts --------------------------------------------------------

  useImperativeHandle(reference, () => ({ flush, receive }), [flush, receive])

  const resolveConflict = (choice: 'mine' | 'theirs') => {
    if (!conflict) return
    if (choice === 'mine') {
      void persist({ baseUpdatedAt: conflict.updatedAt })
      return
    }
    if (body.current) body.current.innerHTML = markdownToEditorHtml(conflict.markdown)
    titleReference.current = conflict.title
    setTitle(conflict.title)
    baseUpdatedAt.current = conflict.updatedAt
    savedMarkdown.current = conflict.markdown
    savedTitle.current = conflict.title
    dirty.current = false
    setConflict(null)
    setStatus('saved')
    setEmpty(conflict.markdown.trim().length === 0)
    decorate()
    onSavedReference.current(conflict)
  }

  const toolbarButton = (label: string, icon: ReactNode, onPress: () => void, pressed?: boolean) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className="grid size-8 shrink-0 place-items-center rounded-md text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
    >
      {icon}
    </button>
  )

  const activeHighlighters = highlighters.filter((highlighter) => !highlighter.archived)
  const selfKey = useMemo(() => new Set([targetKey({ kind: 'note', noteId: note.id })]), [note.id])

  return (
    <div className={mergeClassNames('flex min-h-0 flex-col', className)}>
      <textarea
        ref={titleField}
        rows={1}
        aria-label="Note title"
        // A note chosen in search hands the keyboard to its title.
        data-object-title=""
        placeholder="Untitled note"
        value={title}
        maxLength={300}
        onChange={(event) => {
          // A title is one line: pasted line breaks become spaces.
          const next = event.target.value.replace(/\s*[\r\n]+\s*/g, ' ')
          titleReference.current = next
          setTitle(next)
          markChanged()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); restoreCaret() }
        }}
        className="block w-full min-w-0 shrink-0 resize-none overflow-hidden bg-transparent text-reading text-2xl/9 font-medium text-pretty text-study-ink placeholder:text-study-faint focus:outline-none sm:text-[1.75rem]/10"
      />

      {belowTitle}

      <div role="toolbar" aria-label="Formatting" className={mergeClassNames('sticky top-0 z-10 mt-2 flex flex-wrap items-center gap-0.5 border-y panel-divider bg-study-base py-1', hideBody && 'hidden')}>
        <label className="sr-only" htmlFor={`note-block-style-${note.id}`}>Text style</label>
        <select
          id={`note-block-style-${note.id}`}
          value={blockStyle}
          onChange={(event) => command('formatBlock', event.target.value)}
          className="mr-1 h-8 shrink-0 rounded-md bg-transparent pr-7 pl-2 text-style-body text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
        >
          {(Object.keys(BLOCK_STYLE_LABELS) as BlockStyle[]).map((style) => <option key={style} value={style}>{BLOCK_STYLE_LABELS[style]}</option>)}
        </select>
        {toolbarButton('Bold (Ctrl+B)', <BoldIcon aria-hidden="true" className="size-4 fill-current" />, () => command('bold'))}
        {toolbarButton('Italic (Ctrl+I)', <ItalicIcon aria-hidden="true" className="size-4 fill-current" />, () => command('italic'))}
        {toolbarButton('Link (type [[)', <LinkIcon aria-hidden="true" className="size-4 fill-current" />, handleToolbarLink)}
        {toolbarButton('Bulleted list', <ListBulletIcon aria-hidden="true" className="size-4 fill-current" />, () => command('insertUnorderedList'))}
        {toolbarButton('Numbered list', <NumberedListIcon aria-hidden="true" className="size-4 fill-current" />, () => command('insertOrderedList'))}
        <div className="relative shrink-0">
          {toolbarButton('Highlighter', <PaintBrushIcon aria-hidden="true" className="size-4 fill-current" />, () => setHighlighterMenuOpen((open) => !open), highlighterMenuOpen)}
        </div>
        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-study-ink/10" />
        {toolbarButton('Undo (Ctrl+Z)', <ArrowUturnLeftIcon aria-hidden="true" className="size-4 fill-current" />, () => command('undo'))}
        {toolbarButton('Redo (Ctrl+Shift+Z)', <ArrowUturnRightIcon aria-hidden="true" className="size-4 fill-current" />, () => command('redo'))}
        {hideBody ? null : <SaveStatus status={status} savedNotice={savedNotice} />}
      </div>
      {/* With the text hidden the title can still change; its saving status stays in view. */}
      {hideBody ? <div className="flex min-h-5"><SaveStatus status={status} savedNotice={savedNotice} /></div> : null}

      {highlighterMenuOpen && !hideBody ? (
        <div role="menu" aria-label="Highlighters" className="mt-1 flex flex-wrap items-center gap-1 rounded-lg bg-study-elevated p-1.5 ring-1 ring-study-ink/10">
          {activeHighlighters.map((highlighter) => (
            <button
              key={highlighter.id}
              type="button"
              role="menuitem"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyHighlighter(highlighter)}
              className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-style-body text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <span aria-hidden="true" data-appearance={highlighter.appearanceId} className="highlighter-swatch size-4" />
              {highlighter.label}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => applyHighlighter(null)}
            className="rounded-md px-2 py-1 text-style-body text-study-muted hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            Clear mark
          </button>
        </div>
      ) : null}
      {hint && !hideBody ? <p role="status" className="mt-2 text-style-meta">{hint}</p> : null}

      {status === 'failed' ? (
        <div role="alert" className="mt-3 flex items-start gap-3 rounded-lg bg-study-danger/10 p-3 text-study-danger-text inset-ring inset-ring-study-danger/20">
          <ExclamationTriangleIcon aria-hidden="true" className="size-4 h-lh shrink-0 fill-current" />
          <p className="min-w-0 flex-1 text-pretty text-style-body">This note was not saved. Your text is still here.</p>
          <Button size="compact" tone="secondary" onClick={() => void persist()}>Try again</Button>
        </div>
      ) : null}
      {conflict ? (
        <div role="alert" className="mt-3 grid gap-3 rounded-lg bg-study-warning/10 p-3 text-study-warning-text inset-ring inset-ring-study-warning/20">
          <p className="text-pretty text-style-body">
            This note was changed somewhere else while you were writing. Nothing has been overwritten. Choose which version to keep.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="compact" tone="primary" onClick={() => resolveConflict('mine')}>Keep what I wrote here</Button>
            <Button size="compact" tone="secondary" onClick={() => resolveConflict('theirs')}>Use the other version</Button>
          </div>
        </div>
      ) : null}

      <div ref={bodyWrapper} className={mergeClassNames('relative mt-5 flex flex-1 flex-col', hideBody && 'hidden')}>
        <div
          ref={body}
          role="textbox"
          aria-multiline="true"
          aria-label="Note text"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          contentEditable
          suppressContentEditableWarning
          spellCheck
          data-empty={empty}
          data-placeholder="Write what you noticed. Type [[ to link a passage, a person, a place, or another note."
          onInput={handleInput}
          onMouseOver={(event) => {
            const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.note-link[data-year-editable="true"]')
            if (link && body.current?.contains(link)) showYearChipForLink(link)
          }}
          onMouseOut={(event) => {
            const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.note-link[data-year-editable="true"]')
            if (link) scheduleHoverHide()
          }}
          onFocusCapture={(event) => {
            const link = event.target instanceof HTMLAnchorElement && event.target.matches('a.note-link[data-year-editable="true"]') ? event.target : null
            if (link) showYearChipForLink(link)
          }}
          onBlurCapture={(event) => {
            if (event.target instanceof HTMLAnchorElement && event.target.classList.contains('note-link')) scheduleHoverHide()
          }}
          onPaste={(event) => {
            event.preventDefault()
            const html = event.clipboardData.getData('text/html')
            const text = event.clipboardData.getData('text/plain')
            if (html) document.execCommand('insertHTML', false, sanitizePastedHtml(html))
            else document.execCommand('insertHTML', false, escapeHtml(text).replace(/\r?\n/g, '<br>'))
            decorate()
            markChanged()
          }}
          onClick={(event) => {
            const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.note-link')
            if (link) { event.preventDefault(); openLinkMenu(link) } else if ((event.target as HTMLElement).closest('a')) event.preventDefault()
          }}
          onKeyDown={(event) => {
            if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault()
              moveLine(event.key === 'ArrowUp' ? -1 : 1)
              return
            }
            const link = event.target instanceof HTMLAnchorElement && event.target.classList.contains('note-link') ? event.target : null
            if (link && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openLinkMenu(link) }
          }}
          className={mergeClassNames(
            'note-prose min-h-48 flex-1 pb-24',
            '[&_a.note-link[data-year-label]::after]:content-[attr(data-year-label)]',
            '[&_a.note-link[data-year-label]::after]:ml-1.5',
            '[&_a.note-link[data-year-label]::after]:inline-block',
            '[&_a.note-link[data-year-label]::after]:rounded-full',
            '[&_a.note-link[data-year-label]::after]:bg-study-accent-soft',
            '[&_a.note-link[data-year-label]::after]:px-1.5',
            '[&_a.note-link[data-year-label]::after]:py-0.5',
            '[&_a.note-link[data-year-label]::after]:text-[0.72em]',
            '[&_a.note-link[data-year-label]::after]:leading-none',
            '[&_a.note-link[data-year-label]::after]:font-medium',
            '[&_a.note-link[data-year-label]::after]:tabular-nums',
            '[&_a.note-link[data-year-label]::after]:text-study-accent-text',
            '[&_a.note-link[data-year-label]::after]:no-underline',
            onMapSection && '[&_h1]:pr-20 [&_h2]:pr-20 [&_h3]:pr-20',
          )}
        />

        {onMapSection && sectionTriggers.length > 0 ? (
          <div aria-label="Section map actions" className="pointer-events-none absolute inset-0">
            {sectionTriggers.map((trigger) => (
              <button
                key={trigger.key}
                type="button"
                style={{ top: trigger.top }}
                aria-label={`Map section ${trigger.title} (${trigger.count})`}
                title={`Map section (${trigger.count})`}
                onClick={() => { void flush().then(() => onMapSection(trigger.title)) }}
                className="pointer-events-auto absolute right-0 inline-flex h-6 items-center gap-1 rounded-full bg-study-elevated/90 px-2 text-xs font-medium text-study-muted shadow-xs inset-ring inset-ring-study-ink/10 hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                <MapIcon aria-hidden="true" className="size-3 shrink-0 fill-current" />
                <span>Map</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {hoveredChip && !linkMenu && !picker ? createPortal(
        <button
          type="button"
          data-note-year-chip="true"
          style={{ left: hoveredChip.left, top: hoveredChip.top }}
          aria-label={hoveredChip.year !== undefined
            ? `Edit year ${formatHistoricalYear(hoveredChip.year)} for ${hoveredChip.label}`
            : `Add year to ${hoveredChip.label}`}
          onMouseEnter={cancelHoverHide}
          onMouseLeave={scheduleHoverHide}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openLinkMenu(hoveredChip.element, 'year')}
          className="fixed z-[65] inline-flex h-6 items-center gap-1 rounded-full bg-study-elevated px-2 text-xs font-medium tabular-nums text-study-accent-text shadow-sm ring-1 ring-study-accent/30 hover:bg-study-accent-soft focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          <ClockIcon aria-hidden="true" className="size-3 shrink-0 fill-current" />
          <span>{hoveredChip.year !== undefined ? formatHistoricalYear(hoveredChip.year) : '+ Year'}</span>
        </button>,
        document.body,
      ) : null}

      {picker ? createPortal(
        <div className="fixed inset-0 z-[70]" onMouseDown={(event) => { if (event.target === event.currentTarget) closePicker() }}>
          <div className="absolute max-sm:inset-x-4 max-sm:bottom-4" style={window.innerWidth >= 640 ? { left: picker.left, top: picker.top } : undefined}>
            <UniversalLinkPicker
              className="max-sm:w-full"
              contextSuggestions={contextSuggestions}
              excludedKeys={selfKey}
              linkedKeys={picker.linkedKeys}
              onChoose={handleChoose}
              onClose={closePicker}
            />
          </div>
        </div>,
        document.body,
      ) : null}

      {linkMenu ? createPortal(
        <div className="fixed inset-0 z-[70]" onMouseDown={(event) => { if (event.target === event.currentTarget) setLinkMenu(null) }}>
          <LinkMenuCard
            menu={linkMenu}
            onClose={() => setLinkMenu(null)}
            onOpen={() => {
              const target = parseNoteLinkUri(linkMenu.element.dataset.memex ?? linkMenu.element.dataset.minnex ?? '')
              setLinkMenu(null)
              if (target) onOpenTarget(target)
            }}
            onRename={(label) => {
              linkMenu.element.textContent = label
              setLinkMenu(null)
              markChanged()
            }}
            onSetYear={(nextYear) => {
              updateLinkYear(linkMenu.element, nextYear)
              setLinkMenu(null)
            }}
            onRemove={() => {
              linkMenu.element.replaceWith(document.createTextNode(linkMenu.element.textContent ?? ''))
              setLinkMenu(null)
              markChanged()
            }}
            onStartRename={() => setLinkMenu({ ...linkMenu, mode: 'rename' })}
            onStartYear={() => setLinkMenu({ ...linkMenu, mode: 'year' })}
          />
        </div>,
        document.body,
      ) : null}
    </div>
  )
})

// Quiet unless something is happening: "Saving…" while a change is on its way, "Saved" for a
// moment after it lands, and a word when it needs the reader. The live region itself is always
// present so each change is announced once.
function SaveStatus({ savedNotice, status }: { savedNotice: boolean; status: NoteSaveStatus }) {
  const text = status === 'saving' || status === 'unsaved' ? 'Saving…'
    : status === 'failed' ? 'Not saved'
      : status === 'conflict' ? 'Needs your choice'
        : savedNotice ? 'Saved' : ''
  return (
    <span role="status" className={mergeClassNames('ml-auto shrink-0 px-2 text-style-meta', (status === 'failed' || status === 'conflict') && 'text-study-warning-text')}>
      {text}
    </span>
  )
}

function LinkMenuCard({ menu, onClose, onOpen, onRemove, onRename, onSetYear, onStartRename, onStartYear }: {
  menu: LinkMenu
  onClose: () => void
  onOpen: () => void
  onRemove: () => void
  onRename: (label: string) => void
  onSetYear: (year: number | null) => void
  onStartRename: () => void
  onStartYear: () => void
}) {
  const currentUri = menu.element.dataset.memex ?? menu.element.dataset.minnex ?? ''
  const currentYear = parseLinkYear(currentUri)
  const canEditYear = menu.element.dataset.yearEditable === 'true'
  const [label, setLabel] = useState(menu.element.textContent ?? '')
  const [yearDraft, setYearDraft] = useState(currentYear !== undefined ? formatHistoricalYear(currentYear) : '')
  const [yearError, setYearError] = useState<string | null>(null)
  const first = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const yearField = useRef<HTMLInputElement>(null)
  const unavailable = menu.element.dataset.unavailable === 'true'

  useEffect(() => {
    if (menu.mode === 'rename') field.current?.focus()
    else if (menu.mode === 'year') {
      yearField.current?.focus()
      yearField.current?.select()
    } else first.current?.focus()
  }, [menu.mode])

  const rowClass = 'w-full rounded-md px-3 py-1.5 text-left text-style-body text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent disabled:text-study-dim'
  return (
    <div
      role="menu"
      aria-label={`Link: ${menu.element.textContent ?? ''}`}
      style={{ left: menu.left, top: menu.top }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }}
      className="absolute w-64 rounded-xl bg-study-elevated p-1.5 shadow-xl ring-1 ring-study-ink/10"
    >
      {menu.mode === 'rename' ? (
        <form
          className="grid gap-2 p-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (label.trim().length > 0) onRename(label.trim())
          }}
        >
          <label className="grid gap-1 text-style-meta">
            Shown as
            <input ref={field} value={label} maxLength={200} onChange={(event) => setLabel(event.target.value)} className="rounded-md bg-study-surface px-2 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus:outline-2 focus:outline-study-accent" />
          </label>
          <div className="flex justify-end gap-2">
            <Button size="compact" tone="ghost" onClick={onClose}>Cancel</Button>
            <Button size="compact" tone="primary" type="submit" disabled={label.trim().length === 0}>Rename</Button>
          </div>
        </form>
      ) : menu.mode === 'year' ? (
        <form
          className="grid gap-2 p-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            const parsed = parseNoteLinkYearInput(yearDraft)
            if (parsed.kind === 'empty') { onSetYear(null); return }
            if (parsed.kind === 'ok') { onSetYear(parsed.year); return }
            setYearError(parsed.kind === 'out-of-range' ? 'Enter a year from 10,000 BCE to today.' : 'Try e.g. 528 BCE, 117 CE, or -527.')
          }}
        >
          <label className="grid gap-1 text-style-meta">
            Stop year on map
            <input
              ref={yearField}
              value={yearDraft}
              placeholder="e.g. 528 BCE, 117 CE"
              maxLength={32}
              onChange={(event) => { setYearDraft(event.target.value); setYearError(null) }}
              className="rounded-md bg-study-surface px-2 py-1.5 text-style-body tabular-nums text-study-ink placeholder:text-study-faint inset-ring inset-ring-study-ink/10 focus:outline-2 focus:outline-study-accent"
            />
          </label>
          {yearError ? <p role="alert" className="text-style-meta text-study-warning-text">{yearError}</p> : null}
          <div className="flex items-center justify-end gap-1.5">
            {currentYear !== undefined ? (
              <Button size="compact" tone="ghost" className="mr-auto" onClick={() => onSetYear(null)}>Clear</Button>
            ) : null}
            <Button size="compact" tone="ghost" onClick={onClose}>Cancel</Button>
            <Button size="compact" tone="primary" type="submit">Save</Button>
          </div>
        </form>
      ) : (
        <>
          {unavailable ? <p className="px-3 pt-1.5 pb-1 text-pretty text-style-meta">This link’s material is not available right now. The link is kept.</p> : null}
          <button ref={first} type="button" role="menuitem" className={rowClass} disabled={unavailable} onClick={onOpen}>Open</button>
          {canEditYear ? (
            <button type="button" role="menuitem" className={rowClass} onClick={onStartYear}>
              {currentYear !== undefined ? `Edit year (${formatHistoricalYear(currentYear)})` : 'Set year for map'}
            </button>
          ) : null}
          <button type="button" role="menuitem" className={rowClass} onClick={onStartRename}>Change the words shown</button>
          <button type="button" role="menuitem" className={rowClass} onClick={onRemove}>Remove link, keep the words</button>
        </>
      )}
    </div>
  )
}
