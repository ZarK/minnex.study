import { Square3Stack3DIcon } from '@heroicons/react/16/solid'
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode } from 'react'

import { mergeClassNames } from '../../merge-class-names'

export interface LayersPopoverHandle {
  // Opens the popover and moves focus into it (the map key's rows use this).
  open: () => void
  // Closes the popover programmatically when needed.
  close?: () => void
}

function isInsideModalDialog(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('[role="dialog"], [data-source-preview-open]'))
}

// The labelled "Layers" button over the map and the wider Map Studio panel it opens. Not a
// modal: the map stays usable around it, Tab may leave it, and it closes on Escape (focus
// returns to the button), on a press outside it, or when focus moves elsewhere (except into a
// citation preview dialog opened from inside the panel). The panel itself takes focus when a
// press lands on its text or padding: otherwise the browser hands focus to the nearest
// focusable container (the page's main region), which would read as focus moving away and
// close the panel mid-click.
export const LayersPopover = forwardRef<LayersPopoverHandle, {
  children: ReactNode
  className?: string
  ariaLabel?: string
}>(function LayersPopover({ ariaLabel = 'Map studio', children, className }, reference) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const panelId = useId()

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) window.requestAnimationFrame(() => trigger.current?.focus())
  }, [])

  useImperativeHandle(reference, () => ({
    open: () => setOpen(true),
    close: () => close(false),
  }), [close])

  useEffect(() => {
    if (!open) return
    panel.current?.focus({ preventScroll: true })
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!wrapper.current?.contains(document.activeElement)) return
      event.preventDefault()
      close(true)
    }
    const handlePointer = (event: PointerEvent) => {
      if (isInsideModalDialog(event.target)) return
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) close(false)
    }
    const handleFocus = (event: FocusEvent) => {
      if (isInsideModalDialog(event.target)) return
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) close(false)
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('focusin', handleFocus)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('focusin', handleFocus)
    }
  }, [open, close])

  return (
    <div ref={wrapper} className={mergeClassNames('relative', className)}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? close(false) : setOpen(true))}
        className={mergeClassNames(
          'inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-style-body font-medium shadow-sm inset-ring backdrop-blur transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
          open
            ? 'bg-study-accent-soft text-study-accent-text inset-ring-study-accent/30'
            : 'bg-study-base/92 text-study-ink inset-ring-study-ink/10 hover:bg-study-overlay',
        )}
      >
        <Square3Stack3DIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        {/* Where the map's controls are narrow (a phone at a large text size) the icon stands alone
            so Layers shares the line with Map | List; the name stays for assistive technology. */}
        <span className="@max-[13.5rem]:sr-only">Layers</span>
      </button>
      {open ? (
        <section
          ref={panel}
          id={panelId}
          aria-label={ariaLabel}
          data-map-studio-panel="true"
          tabIndex={-1}
          className="fixed inset-x-3 top-14 z-30 flex max-h-[min(42rem,calc(100dvh-9.5rem))] flex-col overflow-hidden rounded-xl bg-study-overlay shadow-[0_8px_30px_rgb(42_33_24/.16)] inset-ring inset-ring-study-ink/12 outline-none animate-[popover-rise_180ms_ease-out] motion-reduce:animate-none sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-[min(35rem,calc(100vw-1.5rem))] @container"
        >
          {children}
        </section>
      ) : null}
    </div>
  )
})
