import { ClockIcon, MapPinIcon } from '@heroicons/react/16/solid'

import type { ReferenceAnchor } from '../../domain/anchors'
import { mergeClassNames } from '../merge-class-names'

export interface AnchorBadgesProperties {
  // The row's anchors from useReferenceAnchors. Absent (still loading, or the row is simply not
  // anchored to anything) renders nothing at all — a quiet row, never a placeholder.
  anchor: ReferenceAnchor | null | undefined
  className?: string
  // 'sm' rides inline beside a row's reference text; 'md' suits a header or inspector line.
  size?: 'md' | 'sm'
}

// Quiet per-row chips telling a reader what a listed passage is anchored to: a map-pin chip when
// its places appear on the map, and a clock chip carrying the covering event's own time wording
// (e.g. "c. 27 CE (ministry begins)" — approximation and dispute wording travels with the label,
// never stripped). Purely informational; opening the map or the time period stays with the row's
// own actions.
export function AnchorBadges({ anchor, className, size = 'sm' }: AnchorBadgesProperties) {
  if (!anchor) return null
  const onMap = anchor.placeCount > 0
  const event = anchor.event
  if (!onMap && !event) return null
  const chipClasses = mergeClassNames(
    'inline-flex min-w-0 items-center rounded-full text-study-muted inset-ring inset-ring-study-ink/10',
    size === 'sm' ? 'gap-1 px-1.5 py-0.5 text-style-meta' : 'gap-1.5 px-2 py-1 text-style-meta',
  )
  const iconClasses = mergeClassNames('shrink-0 fill-study-faint', size === 'sm' ? 'size-3' : 'size-3.5')
  return (
    <span className={mergeClassNames('inline-flex min-w-0 flex-wrap items-center gap-1', className)}>
      {onMap ? (
        <span className={chipClasses} title="Appears on the map">
          <MapPinIcon aria-hidden="true" className={iconClasses} />
          {anchor.placeCount > 1 ? <span className="tabular-nums">{anchor.placeCount}</span> : null}
          <span className="sr-only">
            {anchor.placeCount > 1 ? `Appears on the map in ${anchor.placeCount} places` : 'Appears on the map'}
          </span>
        </span>
      ) : null}
      {event ? (
        <span className={chipClasses} title={event.label}>
          <ClockIcon aria-hidden="true" className={iconClasses} />
          {/* max-w bounds the nowrap label's INTRINSIC min-content too, so a long time label
              can never widen a min-content-sized ancestor (an inspector list, a grid track)
              past its panel — it truncates instead, with the full label in the tooltip. */}
          <span className="min-w-0 max-w-44 truncate">{event.timeLabel}</span>
          <span className="sr-only">{`, around the time of ${event.label}`}</span>
        </span>
      ) : null}
    </span>
  )
}
