import { ArrowLeftIcon, XMarkIcon } from '@heroicons/react/16/solid'

import { mergeClassNames } from '../merge-class-names'
import { IconButton } from './IconButton'

// The one context statement: what is applied to the surface, its honest count, the
// way back to where it came from, and the control that clears it. Replaces stacked
// "now viewing" blocks and duplicated pane headers; a screen renders at most one.

export interface ContextBarProperties {
  /** Present only when the context arrived from another view; replays that route. */
  back?: { label: string; onNavigate: () => void }
  className?: string
  /** Honest scope note beside the title ("51 mapped", "41 passages"). */
  count?: string
  onClear: () => void
  /** Names the clear control: "Clear places for Jesus". */
  title: string
}

export function ContextBar({ back, className, count, onClear, title }: ContextBarProperties) {
  return (
    <div
      role="status"
      className={mergeClassNames(
        // min-w-0 keeps the bar shrinkable as a grid item: without it the nowrap title's
        // full width becomes the track's min-content and a narrow host pane (the atlas
        // structured panel) grows a horizontal scrollbar instead of truncating.
        'flex min-h-11 min-w-0 items-center gap-2 rounded-lg bg-study-overlay py-1 ps-2 pe-1 inset-ring inset-ring-study-ink/10',
        className,
      )}
    >
      {back ? (
        <>
          <button
            type="button"
            onClick={back.onNavigate}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-style-body font-medium text-study-accent-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {back.label}
          </button>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-study-ink/10" />
        </>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-style-body text-study-ink" title={title}>
        <span className="font-medium">{title}</span>
        {count ? <span className="text-study-muted tabular-nums"> — {count}</span> : null}
      </span>
      <IconButton label={`Clear ${title}`} onClick={onClear} className="size-9 shrink-0">
        <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
    </div>
  )
}
