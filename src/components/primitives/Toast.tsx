import { XMarkIcon } from '@heroicons/react/16/solid'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { mergeClassNames } from '../merge-class-names'
import { Button } from './Button'

// The one creation-toast anatomy (design/COMPONENTS.md; mockup 14): icon + message +
// at most one action + ✕, on the overlay card surface. It persists eight seconds or
// until acted on, and the clock holds while the pointer or keyboard focus is on the
// card so the action stays reachable at any reading speed. Mount one per event with a
// changing key — the lifetime belongs to the mounted instance. The card itself carries
// no live-region role: the hosting screen announces the message through its own
// persistent announcer, so screen readers hear it exactly once. What a screen floats along
// the bottom (marked data-toast-floor, such as the atlas's time bar or its bottom sheet) stays
// uncovered: the card rises above it. A column docked along a side (marked data-toast-wall,
// such as the atlas's details card) does too: the card moves aside, into the open part.

export interface ToastAction {
  label: string
  onAct: () => void
}

export interface ToastProperties {
  action?: ToastAction | null
  className?: string
  icon?: ReactNode
  message: string
  onClose: () => void
  tone?: 'neutral' | 'warning'
}

const TOAST_LIFETIME_MS = 8000
// Room left between the card and what it keeps clear of.
const CLEAR_GAP_PX = 8
const KEPT_CLEAR = '[data-toast-floor], [data-toast-wall]'

interface Box {
  top: number
  right: number
  bottom: number
  left: number
}

const isDrawn = (box: DOMRect) => box.width > 0 && box.height > 0

// How far the card at `card` must move sideways to clear every wall it overlaps: to the right
// of one on the left half of the window, to the left of one on the right half, kept inside the
// window.
function shiftOffWalls(card: Box, walls: readonly DOMRect[], windowWidth: number): number {
  let shift = 0
  for (const wall of walls) {
    if (!isDrawn(wall)) continue
    const left = card.left + shift
    const right = card.right + shift
    if (wall.right <= left || wall.left >= right || wall.bottom <= card.top || wall.top >= card.bottom) continue
    shift += wall.left + wall.right < windowWidth ? wall.right + CLEAR_GAP_PX - left : wall.left - CLEAR_GAP_PX - right
  }
  const width = card.right - card.left
  return Math.min(Math.max(card.left + shift, CLEAR_GAP_PX), windowWidth - CLEAR_GAP_PX - width) - card.left
}

// How far the card at `card` must rise to clear every floor it would overlap.
function riseAboveFloors(card: Box, floors: readonly DOMRect[]): number {
  let rise = 0
  for (const floor of floors) {
    if (!isDrawn(floor)) continue
    if (floor.right <= card.left || floor.left >= card.right) continue
    rise = Math.max(rise, card.bottom - (floor.top - CLEAR_GAP_PX))
  }
  return rise
}

export function Toast({ action = null, className, icon, message, onClose, tone = 'neutral' }: ToastProperties) {
  const card = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const remaining = useRef(TOAST_LIFETIME_MS)
  const startedAt = useRef(0)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    const start = () => {
      startedAt.current = Date.now()
      timer.current = window.setTimeout(() => closeRef.current(), remaining.current)
    }
    const hold = () => {
      if (timer.current === null) return
      window.clearTimeout(timer.current)
      timer.current = null
      remaining.current = Math.max(1000, remaining.current - (Date.now() - startedAt.current))
    }
    const resume = () => {
      if (timer.current === null) start()
    }
    const node = card.current
    node?.addEventListener('pointerenter', hold)
    node?.addEventListener('pointerleave', resume)
    const handleFocusIn = () => hold()
    const handleFocusOut = (event: FocusEvent) => {
      if (node && event.relatedTarget instanceof Node && node.contains(event.relatedTarget)) return
      resume()
    }
    node?.addEventListener('focusin', handleFocusIn)
    node?.addEventListener('focusout', handleFocusOut)
    start()
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      node?.removeEventListener('pointerenter', hold)
      node?.removeEventListener('pointerleave', resume)
      node?.removeEventListener('focusin', handleFocusIn)
      node?.removeEventListener('focusout', handleFocusOut)
    }
  }, [])

  // Measured where the card rests, then moved aside from the walls and lifted above the floors,
  // again whenever the window or those change size, or one appears or goes (a screen still
  // opening when the toast arrives, a card opening or closing). Pages changing otherwise cost
  // only a look for marked elements, once a frame at most.
  useLayoutEffect(() => {
    const node = card.current
    if (!node) return
    let watched: readonly HTMLElement[] = []
    let frame: number | null = null
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place())
    const markedChanged = (marked: readonly HTMLElement[]) => marked.length !== watched.length || marked.some((element, index) => element !== watched[index])
    const place = () => {
      const marked = [...document.querySelectorAll<HTMLElement>(KEPT_CLEAR)]
      if (markedChanged(marked)) {
        resized?.disconnect()
        marked.forEach((element) => resized?.observe(element))
        watched = marked
      }
      node.style.removeProperty('translate')
      const rest = node.getBoundingClientRect()
      const boxes = (attribute: string) => marked.filter((element) => element.hasAttribute(attribute)).map((element) => element.getBoundingClientRect())
      const shift = shiftOffWalls(rest, boxes('data-toast-wall'), document.documentElement.clientWidth)
      const rise = riseAboveFloors({ top: rest.top, right: rest.right + shift, bottom: rest.bottom, left: rest.left + shift }, boxes('data-toast-floor'))
      if (shift !== 0 || rise > 0) node.style.translate = `${Math.round(shift)}px ${-Math.ceil(rise)}px`
    }
    const placeWhenMarkedChange = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        if (markedChanged([...document.querySelectorAll<HTMLElement>(KEPT_CLEAR)])) place()
      })
    }
    const placeSoon = () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => { frame = null; place() })
    }
    place()
    const added = new MutationObserver(placeWhenMarkedChange)
    added.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', placeSoon)
    return () => {
      resized?.disconnect()
      added.disconnect()
      window.removeEventListener('resize', placeSoon)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div
        ref={card}
        className={mergeClassNames(
          'pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl bg-study-overlay py-2.5 pr-2.5 pl-4 shadow-lg inset-ring inset-ring-study-ink/10 motion-safe:animate-[popover-rise_0.15s_ease-out]',
          className,
        )}
      >
        {icon ? (
          <span
            aria-hidden="true"
            className={mergeClassNames('shrink-0', tone === 'warning' ? 'text-study-warning-text' : 'text-study-muted')}
          >
            {icon}
          </span>
        ) : null}
        <p className="min-w-0 flex-1 text-pretty font-serif text-base text-study-ink">{message}</p>
        {action ? (
          <Button
            size="compact"
            onClick={() => {
              action.onAct()
              onClose()
            }}
          >
            {action.label}
          </Button>
        ) : null}
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onClose}
          className="grid size-8 shrink-0 place-items-center rounded-md text-study-faint hover:bg-study-ink/8 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
        >
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </button>
      </div>
    </div>,
    document.body,
  )
}
