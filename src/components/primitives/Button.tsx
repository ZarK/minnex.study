import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

type ButtonTone = 'primary' | 'secondary' | 'ghost'
type ButtonSize = 'tight' | 'compact' | 'regular'

export interface ButtonProperties extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode
  tone?: ButtonTone
  size?: ButtonSize
}

const toneClasses: Record<ButtonTone, string> = {
  primary:
    'bg-study-accent text-study-accent-ink ring-1 ring-study-accent hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent disabled:bg-study-subtle disabled:text-study-faint disabled:ring-study-subtle disabled:hover:brightness-100',
  secondary:
    'bg-study-surface text-study-ink inset-ring inset-ring-study-ink/14 hover:bg-study-overlay hover:inset-ring-study-ink/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent disabled:text-study-dim',
  ghost:
    'bg-transparent text-study-text hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent disabled:text-study-dim',
}

const sizeClasses: Record<ButtonSize, string> = {
  tight:
    'min-h-7 gap-1 px-2 py-0.5 text-xs leading-snug max-sm:min-h-10 max-sm:py-1.5 pointer-coarse:min-h-10 pointer-coarse:py-1.5',
  compact:
    'min-h-8 gap-2 px-3 py-1.5 text-[13px] leading-snug max-sm:min-h-11 max-sm:py-2 pointer-coarse:min-h-11 pointer-coarse:py-2',
  regular:
    'min-h-9 gap-2 px-3.5 py-2 text-style-body max-sm:min-h-11 pointer-coarse:min-h-11',
}

export function Button({
  children,
  className,
  tone = 'secondary',
  size = 'regular',
  type = 'button',
  ...buttonAttributes
}: ButtonProperties) {
  return (
    <button
      type={type}
      className={mergeClassNames(
        'relative inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:cursor-not-allowed',
        toneClasses[tone],
        sizeClasses[size],
        className,
      )}
      {...buttonAttributes}
    >
      {children}
    </button>
  )
}

