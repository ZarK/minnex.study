import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface IconButtonProperties
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  label: string
  children: ReactNode
  selected?: boolean
  size?: 'compact' | 'regular'
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProperties>(function IconButton({
  children,
  className,
  label,
  selected = false,
  size = 'regular',
  type = 'button',
  ...buttonAttributes
}: IconButtonProperties, reference) {
  return (
    <button
      ref={reference}
      type={type}
      aria-label={label}
      aria-pressed={selected || undefined}
      className={mergeClassNames(
        'study-icon-button relative inline-flex items-center justify-center rounded-lg text-study-muted hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent disabled:pointer-events-none disabled:text-study-dim',
        size === 'compact' ? 'size-7' : 'size-11',
        selected && 'bg-study-accent-soft text-study-accent-text',
        className,
      )}
      {...buttonAttributes}
    >
      {children}
      <span
        aria-hidden="true"
        className="study-icon-button-hit absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </button>
  )
})

