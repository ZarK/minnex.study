import type { HTMLAttributes } from 'react'

import { mergeClassNames } from '../merge-class-names'

type StatusTone = 'neutral' | 'information' | 'success' | 'warning' | 'error'

export interface StatusIndicatorProperties extends HTMLAttributes<HTMLDivElement> {
  label: string
  tone?: StatusTone
}

const dotClasses: Record<StatusTone, string> = {
  neutral: 'bg-study-faint',
  information: 'bg-study-info',
  success: 'bg-study-success',
  warning: 'bg-study-warning',
  error: 'bg-study-danger',
}

export function StatusIndicator({
  className,
  label,
  tone = 'neutral',
  ...spanAttributes
}: StatusIndicatorProperties) {
  return (
    <div
      className={mergeClassNames(
        'inline-flex items-center gap-2 text-style-body text-study-text',
        className,
      )}
      {...spanAttributes}
    >
      <span aria-hidden="true" className={mergeClassNames('size-2 shrink-0 rounded-full', dotClasses[tone])} />
      {label}
    </div>
  )
}
