import type { ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface InspectorSectionProperties {
  children: ReactNode
  className?: string
  heading: string
}

export function InspectorSection({
  children,
  className,
  heading,
}: InspectorSectionProperties) {
  return (
    <section id={heading.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')} className={mergeClassNames('grid gap-3 p-4', className)}>
      <h3 className="text-style-section text-study-ink">{heading}</h3>
      {children}
    </section>
  )
}

