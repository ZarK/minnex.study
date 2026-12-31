import { MagnifyingGlassIcon } from '@heroicons/react/16/solid'
import { useId, type ComponentPropsWithoutRef } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface SearchFieldProperties {
  className?: string
  // Escape hatch for a caller that needs to turn this field into something richer than a
  // plain text input -- e.g. src/components/study/SearchSuggestField.tsx wiring up
  // WAI-ARIA combobox attributes (role, aria-expanded/-controls/-activedescendant) and an
  // onKeyDown for arrow/enter/escape handling -- without forking the field itself. Never
  // overrides id/name/onChange/placeholder/type/value, which stay owned by SearchField.
  inputProps?: Omit<ComponentPropsWithoutRef<'input'>, 'className' | 'id' | 'name' | 'onChange' | 'placeholder' | 'type' | 'value'>
  label: string
  name: string
  onChange: (value: string) => void
  placeholder: string
  value: string
}

export function SearchField({
  className,
  inputProps,
  label,
  name,
  onChange,
  placeholder,
  value,
}: SearchFieldProperties) {
  const identifier = useId()

  return (
    <div className={mergeClassNames('relative min-w-0', className)}>
      <label htmlFor={identifier} className="sr-only">
        {label}
      </label>
      <MagnifyingGlassIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 fill-study-faint"
      />
      <input
        id={identifier}
        name={name}
        type="search"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        {...inputProps}
        className="min-h-9 w-full rounded-lg bg-study-surface py-1.5 pr-3 pl-9 text-style-body text-study-ink inset-ring inset-ring-study-ink/12 placeholder:text-study-faint focus:outline-2 focus:-outline-offset-1 focus:outline-study-accent max-sm:min-h-11 max-sm:py-2 pointer-coarse:min-h-11 pointer-coarse:py-2"
      />
    </div>
  )
}

