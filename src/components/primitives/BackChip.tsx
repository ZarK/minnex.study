import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useLayoutEffect, useRef } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { IconButton } from './IconButton'

// The way back: "← Rivers of Eden", the place the current view was opened from. When the view
// steps through an ordered source it also says where in it the reader is ("2 of 5") with
// ‹ › to step, and ✕ dismisses the way back for this view. The label gives way first in a
// tight row (it truncates, never the screen's own title), so the chip states its origin
// without crowding out what is on screen.

export interface BackChipStep {
  // 1-based position in the source and its length.
  index: number
  total: number
  // Absent at either end, where the control is disabled.
  onNext?: () => void
  onPrevious?: () => void
}

export interface BackChipProperties {
  className?: string
  // The origin's own title: "Rivers of Eden", "Genesis 2:14", "Search: Eden".
  label: string
  onBack: () => void
  onDismiss?: () => void
  step?: BackChipStep
  // On a row of its own (phones): when the name and the step controls do not fit on one line,
  // the name takes the whole first line (wrapping onto a second if it must) and the controls
  // move under it, so the origin's name is never cut to its first letters.
  wrapLabel?: boolean
}

export function BackChip({ className, label, onBack, onDismiss, step, wrapLabel = false }: BackChipProperties) {
  const backButton = useRef<HTMLButtonElement>(null)
  const previousButton = useRef<HTMLButtonElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  // The arrow last used to step. When that step reaches either end of the source the arrow turns
  // off, and the keyboard moves to the other arrow (or the way back) instead of falling to the page.
  const steppedWith = useRef<HTMLButtonElement | null>(null)
  const stepIndex = step?.index ?? null
  useLayoutEffect(() => {
    const arrow = steppedWith.current
    if (!arrow) return
    steppedWith.current = null
    if (!arrow.disabled) return
    const active = document.activeElement
    if (active !== arrow && active !== document.body && active !== null) return
    const other = arrow === nextButton.current ? previousButton.current : nextButton.current
    const target = other && !other.disabled ? other : backButton.current
    target?.focus()
  }, [stepIndex])
  const stepWith = (arrow: HTMLButtonElement | null, move: (() => void) | undefined) => {
    if (!move) return
    steppedWith.current = arrow
    move()
  }
  return (
    <div
      role="group"
      aria-label={step ? `Opened from ${label}, ${step.index} of ${step.total}` : `Opened from ${label}`}
      className={mergeClassNames(
        // min-w-0 lets the chip shrink inside a flex row; the label is what gives way.
        'inline-flex min-h-10 max-w-full min-w-0 items-center gap-0.5 rounded-lg bg-study-overlay p-0.5 inset-ring inset-ring-study-ink/10',
        wrapLabel && 'flex-wrap',
        className,
      )}
    >
      <button
        ref={backButton}
        type="button"
        onClick={onBack}
        aria-label={`Back to ${label}`}
        title={`Back to ${label}`}
        className={mergeClassNames(
          'inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-md px-2 text-style-body font-medium text-study-accent-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent',
          wrapLabel && 'grow py-1 text-left',
        )}
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        <span className={wrapLabel ? 'min-w-0 line-clamp-2 break-words' : 'min-w-0 truncate'}>{label}</span>
      </button>
      {/* The step and dismiss controls stay together; when the name wraps they move under it
          as one group, to the end of the line. */}
      <span className={wrapLabel ? 'ms-auto flex shrink-0 items-center gap-0.5' : 'contents'}>
        {step ? (
          <>
            <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-study-ink/10" />
            <span aria-hidden="true" className="shrink-0 px-1 text-style-meta tabular-nums">
              {step.index} of {step.total}
            </span>
            <IconButton ref={previousButton} label="Previous" title="Previous" disabled={!step.onPrevious} onClick={() => stepWith(previousButton.current, step.onPrevious)} className="size-9 shrink-0">
              <ChevronLeftIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
            <IconButton ref={nextButton} label="Next" title="Next" disabled={!step.onNext} onClick={() => stepWith(nextButton.current, step.onNext)} className="size-9 shrink-0">
              <ChevronRightIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          </>
        ) : null}
        {onDismiss ? (
          <IconButton label={`Dismiss the way back to ${label}`} title="Dismiss" onClick={onDismiss} className="size-9 shrink-0">
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        ) : null}
      </span>
    </div>
  )
}
