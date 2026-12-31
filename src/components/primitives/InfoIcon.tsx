import { InformationCircleIcon } from '@heroicons/react/16/solid'
import type { ReactNode } from 'react'

import { IconButton } from './IconButton'
import { PopoverCard, usePopoverTrigger } from './PopoverCard'

// The one quiet doorway to confidence and provenance detail. Titles never carry
// confidence badges; every entity surface carries exactly one of these instead, and
// the ladder, coordinates, and sourcing live in the card it opens.

export interface InfoIconProperties {
  /** Accessible name for the control ("Details for Gethsemane"). */
  label: string
  children: ReactNode
  className?: string
}

export function InfoIcon({ children, className, label }: InfoIconProperties) {
  const { open, setOpen } = usePopoverTrigger()
  return (
    <PopoverCard
      align="end"
      label={label}
      open={open}
      onClose={() => setOpen(false)}
      className={className}
      trigger={
        <IconButton label={label} aria-expanded={open} onClick={() => setOpen(!open)} className="size-8">
          <InformationCircleIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      }
    >
      {children}
    </PopoverCard>
  )
}
