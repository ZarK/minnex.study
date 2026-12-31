import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { queryFocusable, trapTabKey } from '../focus-trap'

// The anchored floating card: the confidence/provenance detail behind the info
// control, and the base for at-the-click entity answers. The trigger and card share
// one wrapper so positioning needs no measuring; the card dismisses on Escape and on
// pointer use outside, and focus returns to the trigger on close. A `pinned` card is measured
// from the trigger once, as it opens, and then stays at that spot on the window whatever happens
// to the layout behind it (the text size control lives in one); it brings its own padding.

// The room left between a pinned card and its trigger, and under it at the window's foot.
export const PINNED_GAP = 8

// Where a pinned card sits: taken once as it opens, and again only when the window itself
// changes size. Until then it is laid out unseen, still able to take focus.
export function usePinnedPlace(open: boolean, measure: () => CSSProperties | null): CSSProperties {
  const [place, setPlace] = useState<CSSProperties | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const update = () => setPlace(measure())
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [measure, open])
  return place ?? { opacity: 0 }
}

export interface PopoverCardProperties {
  children: ReactNode
  className?: string
  /** Where the card opens relative to the trigger. */
  align?: 'start' | 'end'
  /** Accessible name for the floating card region. */
  label: string
  /** Hold the card's top corner where it opened (and let it scroll within the window). */
  pinned?: boolean
  onClose: () => void
  open: boolean
  trigger: ReactNode
}

export function PopoverCard({
  align = 'end',
  children,
  className,
  label,
  onClose,
  open,
  pinned = false,
  trigger,
}: PopoverCardProperties) {
  const wrapper = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const cardId = useId()
  const measurePlace = useCallback((): CSSProperties | null => {
    const box = wrapper.current?.getBoundingClientRect()
    if (!box) return null
    const top = box.bottom + PINNED_GAP
    return {
      top,
      maxHeight: window.innerHeight - top - PINNED_GAP,
      ...(align === 'end' ? { right: window.innerWidth - box.right } : { left: box.left }),
    }
  }, [align])
  const pinnedPlace = usePinnedPlace(open && pinned, measurePlace)

  useEffect(() => {
    if (!open) return
    queryFocusable(card.current)[0]?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      trapTabKey(event, wrapper.current)
    }
    const handlePointer = (event: PointerEvent) => {
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) onClose()
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
      queryFocusable(wrapper.current)[0]?.focus()
    }
  }, [open, onClose])

  return (
    <div ref={wrapper} className="relative inline-flex">
      {trigger}
      {open ? (
        <div
          ref={card}
          id={cardId}
          role="dialog"
          aria-label={label}
          style={pinned ? pinnedPlace : undefined}
          className={mergeClassNames(
            'z-30 w-72 rounded-lg bg-study-overlay shadow-lg ring-1 ring-study-ink/10 motion-safe:animate-[popover-rise_0.15s_ease-out]',
            pinned ? 'fixed' : ['absolute top-full mt-2 p-4', align === 'end' ? 'right-0' : 'left-0'],
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}

export interface PopoverTriggerState {
  open: boolean
  setOpen: (open: boolean) => void
}

export function usePopoverTrigger(): PopoverTriggerState {
  const [open, setOpen] = useState(false)
  return { open, setOpen }
}
