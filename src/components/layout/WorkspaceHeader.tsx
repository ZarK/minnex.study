import type { ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'

export interface WorkspaceHeaderProperties {
  actions?: ReactNode
  className?: string
  // Renders the title in the serif display voice (Literata) for a designated story
  // moment — a reader-named thing like a Note title, not a place label.
  displayTitle?: boolean
  // Retired: a screen's header is one row whose title names the thing on screen, with no
  // label above it. Still accepted so screens that pass it keep compiling; never rendered.
  eyebrow?: string
  title: string
  toolbar?: ReactNode
}

export function WorkspaceHeader({
  actions,
  className,
  displayTitle = false,
  title,
  toolbar,
}: WorkspaceHeaderProperties) {
  return (
    <div className={mergeClassNames('grid gap-3 px-4 py-3 sm:px-5', className)}>
      <div className="flex min-w-0 flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <h1
            className={mergeClassNames(
              'text-reading text-balance text-study-ink sm:truncate',
              displayTitle ? 'text-style-display' : 'text-[1.5rem] leading-[1.2] font-medium tracking-[-0.015em]',
            )}
          >
            {title}
          </h1>
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2 max-sm:[&>*]:w-full">{actions}</div> : null}
      </div>
      {toolbar}
    </div>
  )
}
