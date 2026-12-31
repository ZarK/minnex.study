import type { ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { CategoryIcon, type CategoryIconName } from '../icons/CategoryIcon'

// The identity medallion (design/COMPONENTS.md): a round cream disc carrying a serif
// monogram — identity is a monogram, categories are icons — with a thin ring that
// turns terracotta when the entity is selected or scoping the view, and an optional
// 24px kind-glyph badge sitting on the disc's edge. When rights-cleared artwork
// exists the caller renders it inside the disc instead of the monogram; absence of
// artwork is the design, never an apology.

export type MedallionState = 'rest' | 'selected' | 'scope'

export interface MedallionProperties {
  /** The monogram (usually two initials) or rights-cleared artwork. */
  children: ReactNode
  state?: MedallionState
  /** `small` is for rows of people: 40px, with no room for a badge. */
  size?: 'regular' | 'small'
  /** The entity's category glyph, shown as a small badge on the disc's edge. */
  badgeIcon?: CategoryIconName
  /** Spoken meaning of the badge ("Person", "Place") for assistive technology. */
  badgeLabel?: string
  className?: string
}

const RING_CLASSES: Record<MedallionState, string> = {
  rest: 'border-study-ink/20',
  selected: 'border-study-accent',
  scope: 'border-study-accent',
}

export function Medallion({ children, state = 'rest', size = 'regular', badgeIcon, badgeLabel, className }: MedallionProperties) {
  return (
    <span className={mergeClassNames('relative inline-flex shrink-0', size === 'small' ? 'size-10' : 'size-16', className)}>
      <span
        className={mergeClassNames(
          'flex size-full items-center justify-center overflow-hidden rounded-full border-2 bg-study-overlay font-serif text-study-ink',
          size === 'small' ? 'text-base' : 'text-xl',
          RING_CLASSES[state],
        )}
      >
        {children}
      </span>
      {badgeIcon ? (
        // The kind-glyph badge: the glyph renders at 24px (design/ICONS.md's medallion
        // size) inside a size-8 disc on the medallion's edge.
        <span className="absolute -right-1 -bottom-1 flex size-8 items-center justify-center rounded-full border border-study-ink/15 bg-study-elevated text-study-text">
          <CategoryIcon name={badgeIcon} size={24} label={badgeLabel} />
        </span>
      ) : null}
    </span>
  )
}
