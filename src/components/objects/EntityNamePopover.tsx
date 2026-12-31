import { useEffect, useRef } from 'react'

import { useEntityPassages } from '../../resources/graph-api'
import { displayPlaceName } from '../atlas/place-display'
import { queryFocusable, trapTabKey } from '../focus-trap'
import { useShell } from '../layout/shell-context'
import { AddToNoteButton } from '../notes/AddToNoteButton'
import { useOpenAddToNoteChooser } from '../notes/AddToNoteChooser'
import { entityItem } from '../notes/capture'
import { Button } from '../primitives'
import { countLabel, OBJECT_KIND_LABELS, splitSummary } from './object-card-model'

export interface EntityNamePopoverProperties {
  // The viewport rectangle of the clicked name; the card opens beneath it (above when the
  // space below is too tight).
  anchor: { top: number; bottom: number; left: number; width: number }
  entityId: string
  // The marked words, shown until the record loads.
  label: string
  onClose: () => void
  // Open: the person's or place's compact card (Reading shows it in its side panel).
  onOpen: () => void
  // The element focus returns to on close: the clicked name.
  returnFocusTo: HTMLElement | null
}

// 19rem of the current text size, so the card keeps its shape at every text size.
const CARD_WIDTH_REM = 19

// The answer at the word: a marked name opens this small card with the name, "Place · 136
// passages", one line about it, and Open · Show on map · Add to note. It closes on Esc, a
// press elsewhere, or the reader scrolling the text, and gives focus back to the name. Only
// names with a record are marked, so every card has a record behind it.
export function EntityNamePopover({ anchor, entityId, label, onClose, onOpen, returnFocusTo }: EntityNamePopoverProperties) {
  const card = useRef<HTMLDivElement>(null)
  const shell = useShell()
  const { passages, loading, problem } = useEntityPassages(entityId)
  const entity = passages?.entity.id === entityId ? passages.entity : null
  const chooserOpen = useOpenAddToNoteChooser() !== null
  // Read inside the document listeners, which are bound once per opening.
  const chooserOpenReference = useRef(chooserOpen)
  chooserOpenReference.current = chooserOpen
  const onCloseReference = useRef(onClose)
  onCloseReference.current = onClose

  useEffect(() => {
    // Focus enters the card after the click's own selection settles (the reading column
    // focuses the selected verse in the same gesture; the card must win).
    const focusFrame = requestAnimationFrame(() => requestAnimationFrame(() => {
      queryFocusable(card.current)[0]?.focus()
    }))
    const close = () => onCloseReference.current()
    // While the note chooser is open it owns Esc and the pointer; the card stays put so the
    // reader's pick is not lost.
    const handleKey = (event: KeyboardEvent) => {
      if (chooserOpenReference.current) return
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      trapTabKey(event, card.current)
    }
    const handlePointer = (event: PointerEvent) => {
      if (chooserOpenReference.current || !(event.target instanceof Element)) return
      if (card.current?.contains(event.target)) return
      // A press inside another dialog (the note chooser, a source preview) is not "elsewhere".
      if (event.target.closest('[role="dialog"]')) return
      close()
    }
    // Wheel and touch are the reader's scrolling; the app's own scroll alignment fires only
    // scroll events and must never close the card it just opened.
    const handleUserScroll = (event: Event) => {
      if (chooserOpenReference.current) return
      if (card.current && event.target instanceof Node && card.current.contains(event.target)) return
      close()
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('wheel', handleUserScroll, { capture: true, passive: true })
    document.addEventListener('touchmove', handleUserScroll, { capture: true, passive: true })
    window.addEventListener('resize', handleUserScroll)
    return () => {
      cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('wheel', handleUserScroll, true)
      document.removeEventListener('touchmove', handleUserScroll, true)
      window.removeEventListener('resize', handleUserScroll)
      returnFocusTo?.focus()
    }
    // The card exists per opening; its dismiss wiring never re-binds mid-life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const name = entity ? (entity.kind === 'place' ? displayPlaceName(entity.label) : entity.label) : label
  const meta = entity
    ? [OBJECT_KIND_LABELS[entity.kind] ?? 'Name', ...(passages && passages.counts.references > 0 ? [countLabel(passages.counts.references, 'passage')] : [])].join(' · ')
    : null
  const line = entity?.description ? splitSummary(entity.description, 1).lead : null

  const rem = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
  const cardWidth = Math.min(CARD_WIDTH_REM * rem, window.innerWidth - 16)
  const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - cardWidth / 2, window.innerWidth - cardWidth - 8))
  const opensUp = anchor.bottom + 12.5 * rem > window.innerHeight

  return (
    <div
      ref={card}
      role="dialog"
      aria-label={name}
      style={{
        position: 'fixed',
        left,
        width: cardWidth,
        ...(opensUp ? { bottom: window.innerHeight - anchor.top + 8 } : { top: anchor.bottom + 8 }),
      }}
      className="z-40 grid gap-1 rounded-xl bg-study-elevated/98 p-3.5 shadow-xl inset-ring inset-ring-study-ink/12 backdrop-blur motion-safe:animate-[popover-rise_0.15s_ease-out]"
    >
      <p className="min-w-0 text-reading text-lg font-medium text-pretty text-study-ink">{name}</p>
      {meta ? (
        <p className="text-style-meta tabular-nums">{meta}</p>
      ) : loading ? (
        <div role="status" aria-label="Loading" className="h-4 w-1/2 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
      ) : problem ? (
        <p className="text-style-meta">More about this name could not be loaded just now.</p>
      ) : null}
      {line ? <p className="line-clamp-2 text-style-body text-pretty text-study-text">{line}</p> : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t panel-divider pt-2.5">
        <Button size="compact" tone="primary" onClick={() => { onClose(); onOpen() }}>Open</Button>
        <Button size="compact" tone="secondary" onClick={() => { onClose(); shell.showOnMap({ kind: 'entity', entityId }) }}>Show on map</Button>
        <AddToNoteButton items={[entityItem({ entityId, name })]} newNoteTitle={name} size="compact" tone="ghost" />
      </div>
    </div>
  )
}
