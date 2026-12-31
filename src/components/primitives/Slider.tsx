import { useId } from 'react'

import { mergeClassNames } from '../merge-class-names'

// The studio's slider atom (design/COMPONENTS.md §2): thin track with an accent fill up
// to the thumb, round thumb, and the percentage as a Data value at the right. Native
// range input underneath — live preview IS the input event — with the fill drawn as a
// track gradient so the value reads at a glance.

export interface SliderProperties {
  label: string
  /** 0..1 */
  value: number
  onChange: (value: number) => void
  className?: string
  disabled?: boolean
}

export function Slider({ className, disabled = false, label, onChange, value }: SliderProperties) {
  const id = useId()
  const percentage = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div className={mergeClassNames('flex min-w-0 items-center gap-3', className)}>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={percentage}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={`${percentage} percent`}
        onChange={(event) => onChange(Number(event.target.value) / 100)}
        className="h-5 min-w-0 flex-1 cursor-pointer appearance-auto accent-study-accent disabled:cursor-not-allowed"
        style={{
          background: `linear-gradient(to right, var(--color-study-accent) ${percentage}%, color-mix(in srgb, var(--color-study-ink) 12%, transparent) ${percentage}%)`,
          borderRadius: '9999px',
          height: '4px',
          alignSelf: 'center',
        }}
      />
      <output htmlFor={id} className="w-10 shrink-0 text-right text-style-meta tabular-nums text-study-text">
        {percentage}%
      </output>
    </div>
  )
}
