import type { HTMLAttributes, ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

type BadgeTone = 'neutral' | 'accent' | 'information' | 'success' | 'warning' | 'error'

export interface BadgeProperties extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  tone?: BadgeTone
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/10',
  accent: 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25',
  information: 'bg-study-info/12 text-study-info-text inset-ring inset-ring-study-info/25',
  success: 'bg-study-success/12 text-study-success-text inset-ring inset-ring-study-success/25',
  warning: 'bg-study-warning/12 text-study-warning-text inset-ring inset-ring-study-warning/25',
  error: 'bg-study-danger/12 text-study-danger-text inset-ring inset-ring-study-danger/25',
}

export function Badge({ children, className, tone = 'neutral', ...spanAttributes }: BadgeProperties) {
  return (
    <div
      className={mergeClassNames(
        'inline-flex min-h-5 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-style-meta font-medium',
        toneClasses[tone],
        className,
      )}
      {...spanAttributes}
    >
      {children}
    </div>
  )
}
