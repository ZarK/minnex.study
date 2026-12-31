import type { ReactNode } from 'react'

import { CategoryIcon, type CategoryIconName } from '../icons/CategoryIcon'
import { mergeClassNames } from '../merge-class-names'

// A welcome beat (issue #47, mockups 17 and 23): one icon, a serif title, a
// sentence of body copy, and optionally one quiet action. The atlas first-run
// overlay and the reading empty state share this anatomy so the two front
// doors speak with one voice.

export interface WelcomeCardProperties {
  icon: CategoryIconName
  title: string
  children: ReactNode
  action?: ReactNode
  className?: string
}

export function WelcomeCard({ icon, title, children, action, className }: WelcomeCardProperties) {
  return (
    <div
      className={mergeClassNames(
        'grid content-start justify-items-center gap-2.5 rounded-2xl bg-study-surface p-6 text-center shadow-sm inset-ring inset-ring-study-ink/12',
        className,
      )}
    >
      <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-study-accent-soft text-study-accent-text">
        <CategoryIcon name={icon} size={24} />
      </span>
      <h3 className="text-reading text-lg/6 font-medium text-balance text-study-ink">{title}</h3>
      <p className="text-style-body text-pretty text-study-muted">{children}</p>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}
