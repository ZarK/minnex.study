import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, PaintBrushIcon, Squares2X2Icon, ViewColumnsIcon } from '@heroicons/react/16/solid'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { queryFocusable, trapTabKey } from '../focus-trap'
import { mergeClassNames } from '../merge-class-names'
import { IconButton } from '../primitives'

export interface ReadingPlaceTarget {
  address: string
  label: string
}

export interface ReadingHeaderProperties {
  // How many editions are shown side by side ("Editions 2").
  editionCount: number
  // The editions popover's body; `close` closes the popover.
  editions: (close: () => void) => ReactNode
  // The highlights menu, while this book has highlights: `count` is how many mark the part
  // of the text in view, and the menu shows them, hides them, or removes them all.
  highlights?: { count: number; menu: (close: () => void) => ReactNode }
  // The location popover's body (books, filter, chapters).
  location: (close: () => void) => ReactNode
  next: ReadingPlaceTarget | null
  // Reading's home, the list of every book: always one press away from inside a book.
  onHome: () => void
  onNavigate: (target: ReadingPlaceTarget) => void
  onTogglePanel: () => void
  panelOpen: boolean
  previous: ReadingPlaceTarget | null
  // The Aa menu's body; phones also find the editions there.
  readingView: (close: () => void) => ReactNode
  // Where the reader is ("Genesis 2"): the location button's text and the screen's title.
  title: string
}

// Reading's one toolbar row: ‹ · the location ("Genesis 2 ▾", which is also the title) · › ·
// Editions · Highlights (while there are any) · Aa · the side panel. Nothing else sits above
// the text; phones keep the same row and find the editions inside Aa. Where the row is too narrow
// for all of it (below 22rem, or 31rem once Editions shows: large text) the tools move to a
// second line, so the title keeps its room and may wrap rather than shrink to a letter.
export function ReadingHeader({ editionCount, editions, highlights, location, next, onHome, onNavigate, onTogglePanel, panelOpen, previous, readingView, title }: ReadingHeaderProperties) {
  const [openMenu, setOpenMenu] = useState<'location' | 'editions' | 'highlights' | 'view' | null>(null)
  const close = () => setOpenMenu(null)
  const menuHandler = (menu: 'location' | 'editions' | 'highlights' | 'view') => (open: boolean) => setOpenMenu((current) => (open ? menu : current === menu ? null : current))

  return (
    <div className="@container">
      <div className="reading-header-bar flex min-h-12 min-w-0 items-center gap-0.5 px-1.5 @max-[22rem]:flex-wrap sm:gap-1 sm:px-3 md:@max-[31rem]:flex-wrap">
        {/* Where the reader is: a passage chosen in search hands the keyboard here. */}
        <h1 tabIndex={-1} data-view-heading="" className="sr-only">{title}</h1>
        <div className="flex min-w-0 flex-1 items-center gap-0.5 @max-[22rem]:basis-full sm:gap-1 md:@max-[31rem]:basis-full">
          <IconButton label="All books" title="All your books" onClick={onHome}>
            <Squares2X2Icon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
          <IconButton
            label={previous ? `Previous: ${previous.label}` : 'No previous passage'}
            disabled={!previous}
            onClick={() => { if (previous) onNavigate(previous) }}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
          <HeaderMenu
            variant="title"
            align="left"
            label="Choose where to read"
            open={openMenu === 'location'}
            onOpenChange={menuHandler('location')}
            className="min-w-0"
            trigger={<span className="min-w-0 truncate @max-[22rem]:line-clamp-2 @max-[22rem]:whitespace-normal @max-[22rem]:break-words">{title}</span>}
          >
            {location(close)}
          </HeaderMenu>
          <IconButton
            label={next ? `Next: ${next.label}` : 'No next passage'}
            disabled={!next}
            onClick={() => { if (next) onNavigate(next) }}
          >
            <ChevronRightIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          <HeaderMenu
            label="Editions"
            open={openMenu === 'editions'}
            onOpenChange={menuHandler('editions')}
            className="max-md:hidden"
            trigger={<span className="whitespace-nowrap">Editions {editionCount}</span>}
          >
            {editions(close)}
          </HeaderMenu>
          {highlights ? (
            <HeaderMenu
              variant="icon"
              label={highlights.count > 0 ? `Highlights, ${highlights.count} here` : 'Highlights'}
              open={openMenu === 'highlights'}
              onOpenChange={menuHandler('highlights')}
              trigger={(
                <>
                  <PaintBrushIcon aria-hidden="true" className="size-4 fill-current" />
                  {highlights.count > 0 ? (
                    <span aria-hidden="true" className="absolute top-1.5 right-1 min-w-4 rounded-full bg-study-ink/10 px-1 text-center font-sans text-[0.6875rem]/4 font-medium text-study-ink tabular-nums">
                      {highlights.count}
                    </span>
                  ) : null}
                </>
              )}
            >
              {highlights.menu(close)}
            </HeaderMenu>
          ) : null}
          <HeaderMenu
            variant="icon"
            label="Reading view"
            open={openMenu === 'view'}
            onOpenChange={menuHandler('view')}
            trigger={<span aria-hidden="true" className="font-serif text-base/none font-medium">Aa</span>}
          >
            {readingView(close)}
          </HeaderMenu>
          <IconButton label="Side panel" title={panelOpen ? 'Hide the side panel' : 'Show the side panel'} aria-pressed={panelOpen} selected={panelOpen} onClick={onTogglePanel}>
            <ViewColumnsIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        </div>
      </div>
    </div>
  )
}

const PANEL_WIDTH_REM = 22

// Popover with real dialog focus behavior: opening moves focus into the panel (to an element
// marked data-autofocus, else the first control), Tab is trapped within it, and Escape closes
// and restores focus to the trigger. The panel is placed against the viewport, clamped to its
// edges, so it never makes a narrow screen scroll sideways. An outside press also closes it,
// leaving focus to the browser so a click through to another control keeps its focus.
export function HeaderMenu({
  align = 'right',
  children,
  className,
  label,
  onOpenChange,
  open,
  trigger,
  triggerLabel,
  variant = 'button',
}: {
  align?: 'left' | 'right'
  children: ReactNode
  className?: string
  label: string
  onOpenChange: (open: boolean) => void
  open: boolean
  trigger: ReactNode
  triggerLabel?: ReactNode
  // button: a labelled control with ▾; title: the screen's title as the control; icon: a
  // square control named by `label`.
  variant?: 'button' | 'title' | 'icon'
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const [position, setPosition] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null)
  const onOpenChangeReference = useRef(onOpenChange)
  onOpenChangeReference.current = onOpenChange

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      // 22rem of the current text size, so the menu's words have the same room at every size.
      const rem = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
      const width = Math.min(PANEL_WIDTH_REM * rem, window.innerWidth - 16)
      const preferred = align === 'right' ? rect.right - width : rect.left
      const left = Math.max(8, Math.min(preferred, window.innerWidth - width - 8))
      const top = rect.bottom + 6
      setPosition({ left, top, width, maxHeight: Math.max(160, window.innerHeight - top - 12) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [align, open])

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const frame = window.requestAnimationFrame(() => {
      const preferred = panel?.querySelector<HTMLElement>('[data-autofocus]')
      ;(preferred ?? queryFocusable(panel)[0] ?? panel)?.focus()
    })
    const handlePointer = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) onOpenChangeReference.current(false)
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return
        event.preventDefault()
        onOpenChangeReference.current(false)
        window.requestAnimationFrame(() => triggerRef.current?.focus())
        return
      }
      trapTabKey(event, panel)
    }
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const shared = {
    ref: triggerRef,
    type: 'button' as const,
    'aria-expanded': open,
    'aria-haspopup': 'dialog' as const,
    'aria-controls': open ? menuId : undefined,
    onClick: () => onOpenChange(!open),
  }

  return (
    <div ref={containerRef} className={mergeClassNames('relative', className)}>
      {variant === 'icon' ? (
        <IconButton {...shared} label={label} selected={open}>
          {trigger}
        </IconButton>
      ) : variant === 'title' ? (
        <button
          {...shared}
          className="flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-style-section text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {trigger}
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
        </button>
      ) : (
        <button
          {...shared}
          className="flex min-h-11 items-center gap-2 rounded-lg bg-study-elevated px-3 py-2 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 hover:bg-study-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {trigger}
          {triggerLabel}
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
        </button>
      )}
      {open ? (
        <div
          ref={panelRef}
          id={menuId}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          style={{
            position: 'fixed',
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            width: position?.width ?? `${PANEL_WIDTH_REM}rem`,
            maxHeight: position?.maxHeight,
            visibility: position ? 'visible' : 'hidden',
          }}
          className="z-40 overflow-auto overscroll-contain rounded-lg bg-study-elevated p-3 shadow-2xl inset-ring inset-ring-study-ink/10 outline-none"
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}
