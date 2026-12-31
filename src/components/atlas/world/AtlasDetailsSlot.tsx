import { ChevronDoubleLeftIcon, ChevronDoubleRightIcon, ChevronUpIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

import type { PanelSide } from '../../layout/panel-side'
import { PanelSideButton } from '../../layout/PanelSideButton'
import { mergeClassNames } from '../../merge-class-names'
import { IconButton } from '../../primitives'

// The atlas's details card: the one place a selected thing (a realm, a city, a place from the
// reader's books) or a shown journey is described. On desktop (>= 64rem / 1024px) it docks
// in-flow as a real split column beside the map stage so the map, controls, and time bar never
// collide with it; on tablet portrait / phone landscape it opens as a non-blocking side panel
// (no scrim); on phone portrait it opens as a bottom sheet.
//
//   beside  (64rem and wider) docked full height in-flow on the reader's side (panel-side.ts:
//           right unless moved). Minimizing it leaves a slim strip with the subject's name, and
//           the choice is remembered; the content stays mounted, so an open stop or a scroll
//           position survives.
//   sheet   (phone-portrait) a bottom sheet whose peek shows the top of the card (name, meta
//           line, first actions); "More" opens it to most of the map's height
//
// ✕ and Escape close it, which clears the selection. Whatever is put inside owns its own
// headings; the card adds only its control row. The atlas renders exactly one of these, and
// only while something is selected or shown.
//
// The element carries data-atlas-panel with data-atlas-panel-side (left, right, or bottom for
// the sheet) and data-atlas-panel-layout (docked or sheet), so the atlas can measure what it
// covers. A toast keeps clear of it (Toast.tsx): beside the docked card, above the sheet.

export interface AtlasDetailsSlotProperties {
  // The subject's name ("Roman Empire", "Rivers of Eden"): names the card and its ✕.
  label: string
  layout: 'beside' | 'sheet'
  // When true in beside layout, renders as a side overlay drawer (below 80rem on rail layouts).
  overlay?: boolean
  onClose: () => void
  // Where the docked card sits, and whether it is minimized to its strip (beside only).
  side?: PanelSide
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  // Bumped to open the sheet fully (the at-the-click card's ⓘ); ignored beside the map.
  expandSignal?: number
  // Bumped to fold the sheet back to its peek (a stop chosen from inside it, so the map
  // shows the stop above it); ignored beside the map.
  collapseSignal?: number
  children: ReactNode
  className?: string
}

export function AtlasDetailsSlot({
  children,
  className,
  collapsed = false,
  collapseSignal = 0,
  expandSignal = 0,
  label,
  layout,
  onClose,
  onCollapsedChange,
  overlay = false,
  side = 'left',
}: AtlasDetailsSlotProperties) {
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (expandSignal > 0) setExpanded(true)
  }, [expandSignal])
  // Folded in the same render that asks for it, so whatever measures the sheet right after
  // (the atlas framing a stop above it) finds it at its peek.
  const [collapseSeen, setCollapseSeen] = useState(collapseSignal)
  if (collapseSignal !== collapseSeen) {
    setCollapseSeen(collapseSignal)
    setExpanded(false)
  }

  // Minimizing or expanding replaces the button that was pressed, so focus moves to the one
  // that takes its place.
  const minimizeButton = useRef<HTMLButtonElement>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const focusAfterToggle = useRef(false)
  useEffect(() => {
    if (!focusAfterToggle.current) return
    focusAfterToggle.current = false
    ;(collapsed ? expandButton : minimizeButton).current?.focus()
  }, [collapsed])
  const changeCollapsed = (next: boolean) => {
    focusAfterToggle.current = true
    onCollapsedChange?.(next)
  }

  // Escape closes the card unless something inside it (a menu, a chooser) used the key first,
  // which is only known once the whole dispatch has run.
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    const native = event.nativeEvent
    window.setTimeout(() => {
      if (!native.defaultPrevented) onClose()
    }, 0)
  }

  const close = (
    <IconButton label={`Close ${label}`} title="Close" onClick={onClose}>
      <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
    </IconButton>
  )

  if (layout === 'beside' && overlay) {
    const onLeft = side === 'left'
    return (
      <aside
        aria-label={label}
        onKeyDown={handleKeyDown}
        data-atlas-panel=""
        data-atlas-panel-side={side}
        data-atlas-panel-layout="drawer"
        data-toast-wall=""
        className={mergeClassNames(
          'pointer-events-auto flex h-full min-h-0 w-72 max-w-[min(86vw,22rem)] shrink-0 flex-col bg-study-elevated shadow-2xl panel-divider',
          onLeft ? 'border-r' : 'border-l',
          className,
        )}
      >
        <div className="flex min-h-14 shrink-0 items-center justify-end gap-1 border-b panel-divider px-2">
          <PanelSideButton />
          {close}
        </div>
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{children}</div>
      </aside>
    )
  }

  if (layout === 'beside') {
    const onLeft = side === 'left'
    // The chevrons point the way the card goes: toward its edge to minimize, out to expand.
    const MinimizeIcon = onLeft ? ChevronDoubleLeftIcon : ChevronDoubleRightIcon
    const ExpandIcon = onLeft ? ChevronDoubleRightIcon : ChevronDoubleLeftIcon
    return (
      <aside
        aria-label={label}
        onKeyDown={handleKeyDown}
        data-atlas-panel=""
        data-atlas-panel-side={side}
        data-atlas-panel-layout="docked"
        data-atlas-panel-collapsed={collapsed ? 'true' : undefined}
        data-toast-wall=""
        className={mergeClassNames(
          'pointer-events-auto flex h-full min-h-0 shrink-0 flex-col bg-study-elevated panel-divider',
          onLeft ? 'border-r' : 'border-l',
          collapsed ? 'w-11' : 'w-72 max-w-[42vw] xl:w-80 2xl:w-[22rem]',
          className,
        )}
      >
        {collapsed ? (
          <div className="flex min-h-0 flex-1 flex-col items-center">
            <div className="flex min-h-14 w-full shrink-0 items-center justify-center border-b panel-divider">
              <IconButton ref={expandButton} label={`Expand ${label}`} title="Expand" aria-expanded="false" onClick={() => changeCollapsed(false)}>
                <ExpandIcon aria-hidden="true" className="size-4 fill-current" />
              </IconButton>
            </div>
            <div className="shrink-0 py-1">{close}</div>
            {/* The name, written down the strip; a press on it expands the card too. */}
            <div
              aria-hidden="true"
              onClick={() => changeCollapsed(false)}
              className="flex min-h-0 w-full flex-1 cursor-pointer justify-center overflow-hidden py-3 text-study-muted hover:bg-study-ink/5 hover:text-study-ink"
            >
              {/* Turned on its side as a whole, so every character (an apostrophe too) reads
                  as it does on a line. */}
              <span className="max-h-full truncate text-style-meta font-medium [text-orientation:sideways] [writing-mode:vertical-rl]">{label}</span>
            </div>
          </div>
        ) : (
          // As tall as the navigation's name row, so the two dividers run as one line.
          <div className="flex min-h-14 shrink-0 items-center gap-1 border-b panel-divider px-1">
            <IconButton ref={minimizeButton} label="Minimize the panel" title="Minimize" aria-expanded="true" onClick={() => changeCollapsed(true)}>
              <MinimizeIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
            <PanelSideButton />
            <div className="min-w-0 flex-1" />
            {close}
          </div>
        )}
        <div hidden={collapsed} className="min-h-0 flex-1 overflow-auto overscroll-contain">{children}</div>
      </aside>
    )
  }

  return (
    <aside
      aria-label={label}
      onKeyDown={handleKeyDown}
      data-atlas-panel=""
      data-atlas-panel-side="bottom"
      data-atlas-panel-layout="sheet"
      data-toast-floor=""
      className={mergeClassNames(
        'pointer-events-auto flex w-full flex-col overflow-hidden rounded-t-xl bg-study-elevated shadow-2xl inset-ring inset-ring-study-ink/10',
        expanded ? 'h-full' : 'max-h-[min(45%,22rem)]',
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-1 border-b panel-divider px-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="flex min-h-9 flex-1 items-center gap-2 rounded-md px-2 text-style-meta text-study-muted hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
        >
          <ChevronUpIcon aria-hidden="true" className={mergeClassNames('size-4 shrink-0 fill-current transition-transform duration-150 motion-reduce:transition-none', expanded && 'rotate-180')} />
          {expanded ? 'Less' : 'More'}
        </button>
        {close}
      </div>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{children}</div>
    </aside>
  )
}
