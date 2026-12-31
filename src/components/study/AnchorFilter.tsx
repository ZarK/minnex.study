import { ClockIcon, MapPinIcon } from '@heroicons/react/16/solid'
import type { ComponentType, SVGProps } from 'react'

import type { AnchorFilterValue } from '../../domain/anchors'
import { mergeClassNames } from '../merge-class-names'

export interface AnchorFilterOption<Value extends string = AnchorFilterValue> {
  icon?: ComponentType<SVGProps<SVGSVGElement>>
  label: string
  value: Value
}

export interface AnchorFilterProperties<Value extends string = AnchorFilterValue> {
  className?: string
  // Accessible name for the whole control; override when two lists on one screen each carry a
  // filter (e.g. "Filter passages by place and time").
  label?: string
  onChange: (value: Value) => void
  // The chips to offer; defaults to the shared anchor vocabulary. A list with no dated rows
  // passes its own options without "With a date", so the chip never empties the list.
  options?: readonly AnchorFilterOption<Value>[]
  // 'sm' fits a dense toolbar; 'md' is the comfortable default row height.
  size?: 'md' | 'sm'
  value: Value
}

const OPTIONS: readonly AnchorFilterOption[] = [
  { value: 'all', label: 'All' },
  { value: 'on-map', label: 'On the map', icon: MapPinIcon },
  { value: 'with-date', label: 'With a date', icon: ClockIcon },
]

// The compact segmented filter that pairs with AnchorBadges: show every row, only rows that
// appear on the map, or only rows with a date. Selection semantics live in
// matchesAnchorFilter (src/domain/anchors.ts) so every list narrows identically. Follows
// OrderingTabs' segmented styling; plain toggle buttons with aria-pressed keep ordinary
// Tab/Enter keyboard use.
export function AnchorFilter<Value extends string = AnchorFilterValue>({ className, label = 'Filter by place and time', onChange, options = OPTIONS as unknown as readonly AnchorFilterOption<Value>[], size = 'md', value }: AnchorFilterProperties<Value>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={mergeClassNames(
        'inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-study-elevated p-1 inset-ring inset-ring-study-ink/8',
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={mergeClassNames(
              'inline-flex shrink-0 items-center rounded-md text-study-muted hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
              size === 'sm' ? 'min-h-7 gap-1 px-2 py-1 text-style-meta' : 'min-h-8 gap-1.5 px-3 py-1.5 text-style-body',
              selected && 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/20 hover:text-study-accent-text',
            )}
          >
            {Icon ? <Icon aria-hidden="true" className={mergeClassNames('shrink-0 fill-current', size === 'sm' ? 'size-3' : 'size-3.5')} /> : null}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
