import type { ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface InspectorPanelProperties {
  children: ReactNode
  className?: string
  heading: string
  status?: ReactNode
}

export function InspectorPanel({
  children,
  className,
  heading,
  status,
}: InspectorPanelProperties) {
  return (
    <section id="inspector-panel" className={mergeClassNames('min-w-0', className)}>
      <header className="flex min-h-14 items-center gap-3 border-b panel-divider px-4 py-3">
        <h2 className="min-w-0 flex-1 truncate text-reading text-lg font-medium text-study-ink">{heading}</h2>
        {status}
      </header>
      <div className="divide-y divide-study-ink/8">{children}</div>
    </section>
  )
}

