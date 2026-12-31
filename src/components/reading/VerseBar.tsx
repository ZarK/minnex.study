import { CheckIcon, ClipboardDocumentIcon, TrashIcon, XMarkIcon } from '@heroicons/react/16/solid'

import type { AppendNoteItem, Highlighter } from '../../domain/notes'
import { mergeClassNames } from '../merge-class-names'
import { AddToNoteButton } from '../notes/AddToNoteButton'
import { Button, IconButton } from '../primitives'

export interface VerseBarProperties {
  // What Add to note writes: the selected verse or range.
  addItems: readonly AppendNoteItem[]
  // The highlighters already marking the selected verses: their swatches show pressed, and
  // pressing one again takes that highlight off.
  appliedHighlighterIds: ReadonlySet<string>
  className?: string
  // How many highlights mark the selected verses; Remove highlight appears only then.
  highlightCount: number
  highlighters: readonly Highlighter[]
  // The selection's name ("Genesis 2:14"), so every control says what it acts on.
  label: string
  onClear: () => void
  onCopy: () => void
  onRemoveHighlights: () => void
  onToggleHighlighter: (highlighter: Highlighter) => void
  // Beside the selected verse on wider screens; a bar along the bottom on phones.
  placement: 'inline' | 'bottom'
}

// The few things to do with selected verses, shown only while verses are selected: a swatch
// per highlighter (pressed when it already marks them), Remove highlight when any does, Add
// to note, Copy, and the way out of the selection.
export function VerseBar({
  addItems,
  appliedHighlighterIds,
  className,
  highlightCount,
  highlighters,
  label,
  onClear,
  onCopy,
  onRemoveHighlights,
  onToggleHighlighter,
  placement,
}: VerseBarProperties) {
  const markControls = (
    <>
      {highlighters.map((highlighter) => {
        const applied = appliedHighlighterIds.has(highlighter.id)
        return (
          <button
            key={highlighter.id}
            type="button"
            aria-label={`Highlight ${label} as ${highlighter.label}`}
            aria-pressed={applied}
            title={applied ? `${highlighter.label}: press again to remove` : highlighter.label}
            onClick={() => onToggleHighlighter(highlighter)}
            className={mergeClassNames(
              'grid size-11 place-items-center rounded-md hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent @max-[16rem]:size-9 sm:size-9',
              applied && 'bg-study-ink/5 inset-ring inset-ring-study-ink/25',
            )}
          >
            <span aria-hidden="true" data-appearance={highlighter.appearanceId} className="highlighter-swatch grid size-[1.125rem] place-items-center">
              {applied ? <CheckIcon className="size-3.5 fill-study-ink" /> : null}
            </span>
          </button>
        )
      })}
      {highlightCount > 0 ? (
        <Button size="compact" tone="ghost" aria-label={`Remove ${highlightCount === 1 ? 'the highlight' : `${highlightCount} highlights`} on ${label}`} onClick={onRemoveHighlights}>
          <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          {/* Phones keep the swatches and Remove on one row. */}
          {placement === 'bottom' ? 'Remove' : highlightCount === 1 ? 'Remove highlight' : 'Remove highlights'}
        </Button>
      ) : null}
    </>
  )
  const noteControls = (
    <>
      <AddToNoteButton items={addItems} size="compact" tone="ghost" />
      <Button size="compact" tone="ghost" aria-label={`Copy ${label}`} onClick={onCopy}>
        <ClipboardDocumentIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        Copy
      </Button>
    </>
  )
  const clearControl = (
    <IconButton label={`Clear the selection of ${label}`} title="Clear selection (Esc)" onClick={onClear} className="sm:size-9">
      <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
    </IconButton>
  )
  const marking = highlighters.length > 0 || highlightCount > 0

  if (placement === 'bottom') {
    // Two rows along the bottom of a phone: marking the verses, then keeping them. At large text
    // sizes the swatches step down a size so they still share one row.
    return (
      <div
        role="group"
        aria-label={`Actions for ${label}`}
        data-verse-bar={placement}
        className={mergeClassNames('@container sticky bottom-0 z-20 grid min-w-0 gap-1 border-t panel-divider bg-study-elevated px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] font-sans', className)}
      >
        {marking ? <div className="flex min-w-0 flex-wrap items-center gap-1">{markControls}</div> : null}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {noteControls}
          <span className="ms-auto">{clearControl}</span>
        </div>
      </div>
    )
  }

  // Beside the verse: one row where the column is wide enough; in a narrow parallel column the
  // controls wrap under the swatches while the way out stays in the top corner.
  return (
    <div
      role="group"
      aria-label={`Actions for ${label}`}
      data-verse-bar={placement}
      className={mergeClassNames('relative mt-1.5 ms-2 flex w-fit max-w-full min-w-0 flex-wrap items-center gap-1 rounded-lg bg-study-elevated p-1 pe-11 font-sans shadow-sm ring-1 ring-study-ink/10', className)}
    >
      {markControls}
      {marking ? <span aria-hidden="true" className="mx-1 h-5 w-px bg-study-ink/10" /> : null}
      {noteControls}
      {/* Keeps the bar's top corner, so it never wraps onto a row alone. */}
      <span className="absolute end-1 top-1.5 flex">{clearControl}</span>
    </div>
  )
}
