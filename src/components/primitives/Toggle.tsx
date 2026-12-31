import { useId, type ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface ToggleProperties {
  checked: boolean
  className?: string
  description?: string
  // A leading icon, inside the label so a press on it toggles too.
  icon?: ReactNode
  label: string
  name: string
  onChange: (checked: boolean) => void
}

// A labelled switch. The whole label is the control; Space and Enter toggle it.
export function Toggle({
  checked,
  className,
  description,
  icon,
  label,
  name,
  onChange,
}: ToggleProperties) {
  const identifier = useId()

  return (
    <label
      htmlFor={identifier}
      className={mergeClassNames('flex cursor-pointer items-start justify-between gap-4', className)}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {icon}
        <div className="min-w-0">
          <p className="text-style-body font-medium text-study-ink">{label}</p>
          {description ? (
            <p className="text-style-body text-pretty text-study-faint">{description}</p>
          ) : null}
        </div>
      </div>
      <span className="group relative inline-flex w-11 shrink-0 rounded-full bg-study-subtle p-0.5 inset-ring inset-ring-study-ink/10 outline-offset-2 has-checked:bg-study-success has-focus-visible:outline-2 has-focus-visible:outline-study-success sm:w-9">
        <span className="aspect-square w-1/2 rounded-full bg-[#fffdf8] ring-1 ring-study-ink/10 transition-transform duration-200 ease-in-out group-has-checked:translate-x-full" />
        <input
          id={identifier}
          name={name}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            onChange(!checked)
          }}
          className="absolute inset-0 size-full appearance-none focus:outline-hidden"
        />
      </span>
    </label>
  )
}
