import type { HTMLAttributes, ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

// The quiet text chip: kind labels ("Realm", "Place"), edition marks, counts, and
// preset choices. Distinct from Badge, which carries semantic state tones; a Chip is
// always calm. `active` marks a chosen preset with the accent outline.

export interface ChipProperties extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode
  active?: boolean
}

export function Chip({ active = false, children, className, ...spanAttributes }: ChipProperties) {
  return (
    <span
      className={mergeClassNames(
        'inline-flex min-h-5 items-center gap-1 rounded-md bg-study-elevated px-1.5 py-0.5 text-style-meta font-medium tabular-nums',
        active ? 'inset-ring inset-ring-study-accent text-study-accent-text' : 'inset-ring inset-ring-study-ink/8 text-study-text',
        className,
      )}
      {...spanAttributes}
    >
      {children}
    </span>
  )
}
