import type { HTMLAttributes } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface SegmentOption<Value extends string> {
  label: string
  value: Value
}

export interface SegmentedControlProperties<Value extends string>
  extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  label: string
  options: readonly SegmentOption<Value>[]
  value: Value
  onChange: (value: Value) => void
}

export function SegmentedControl<Value extends string>({
  className,
  label,
  onChange,
  options,
  value,
  ...divAttributes
}: SegmentedControlProperties<Value>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={mergeClassNames(
        'inline-flex w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-study-surface p-0.5 inset-ring inset-ring-study-ink/12',
        className,
      )}
      {...divAttributes}
    >
      {options.map((option) => {
        const selected = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={mergeClassNames(
              'min-h-7 shrink-0 rounded-full px-3 py-1 text-[13px] font-medium text-study-muted transition-colors hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent max-sm:min-h-9 pointer-coarse:min-h-9',
              selected && 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

