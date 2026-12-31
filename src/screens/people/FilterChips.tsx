import { mergeClassNames } from '../../components/merge-class-names'

export interface FilterChipsProperties<Value extends string> {
  // Names the row for assistive technology; shown before the chips when `showLabel` is set
  // ("Show: People · Places · Groups").
  label: string
  onChange: (value: Value | null) => void
  options: readonly { label: string; value: Value }[]
  showLabel?: boolean
  value: Value | null
}

// One row of filter chips where at most one is on: choosing a chip shows only that, choosing
// it again shows everything. The People & places home and the connections view share it, so
// "People · Places · Groups" means the same in both.
export function FilterChips<Value extends string>({ label, onChange, options, showLabel = false, value }: FilterChipsProperties<Value>) {
  if (options.length === 0) return null
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {showLabel ? <span aria-hidden="true" className="me-0.5 text-style-body text-study-muted">{label}</span> : null}
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? null : option.value)}
            className={mergeClassNames(
              'inline-flex min-h-9 shrink-0 items-center rounded-md px-3 py-1 text-style-body focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
              active ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/20' : 'bg-study-ink/5 text-study-text hover:text-study-ink',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
