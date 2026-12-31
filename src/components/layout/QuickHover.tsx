import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// One quick hover card for everything that has more behind it: a sample on a strip, a border
// map on a realm's timeline, a material, a tick on the timeline. An element opts in with
// data-quick-hover and says what the card holds:
//   data-quick-hover="Title"        the card's first line
//   data-quick-hover-detail="…"     a second, quieter line (optional)
//   data-quick-hover-image="url"    a small picture above the lines (optional)
// The card shows a moment after the pointer arrives (at once while a card was just shown, so
// sweeping along a strip reads like scrubbing), on keyboard focus, and on a long press on touch.
// It never takes the pointer and never hides what it describes: it sits above or below.

const SHOW_DELAY_MS = 110
const WARM_MS = 400
const LONG_PRESS_MS = 450
const SELECTOR = '[data-quick-hover]'

interface QuickHoverContent {
  title: string
  detail: string | null
  image: string | null
  anchor: DOMRect
}

function contentOf(element: Element): QuickHoverContent | null {
  const title = element.getAttribute('data-quick-hover')?.trim()
  if (!title) return null
  return {
    title,
    detail: element.getAttribute('data-quick-hover-detail')?.trim() || null,
    image: element.getAttribute('data-quick-hover-image') || null,
    anchor: element.getBoundingClientRect(),
  }
}

export function QuickHover() {
  const [content, setContent] = useState<QuickHoverContent | null>(null)
  const card = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let target: Element | null = null
    let timer = 0
    let warmUntil = 0
    let shown = false
    const show = (element: Element) => {
      const next = contentOf(element)
      if (target !== element) return
      shown = next !== null
      setContent(next)
    }
    const hide = () => {
      if (shown) warmUntil = performance.now() + WARM_MS
      shown = false
      target = null
      window.clearTimeout(timer)
      setContent(null)
    }
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const element = (event.target as Element | null)?.closest?.(SELECTOR) ?? null
      if (element === target) return
      window.clearTimeout(timer)
      if (!element) {
        hide()
        return
      }
      target = element
      const warm = shown || performance.now() < warmUntil
      timer = window.setTimeout(() => show(element), warm ? 0 : SHOW_DELAY_MS)
    }
    const onPointerDown = (event: PointerEvent) => {
      hide()
      if (event.pointerType !== 'touch') return
      const element = (event.target as Element | null)?.closest?.(SELECTOR) ?? null
      if (!element) return
      timer = window.setTimeout(() => {
        target = element
        show(element)
      }, LONG_PRESS_MS)
    }
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch' && !shown) window.clearTimeout(timer)
    }
    const onFocusIn = (event: FocusEvent) => {
      const focused = event.target as Element | null
      const element = focused?.closest?.(SELECTOR) ?? null
      if (!element || !focused?.matches(':focus-visible')) return
      target = element
      show(element)
    }
    document.addEventListener('pointerover', onPointerOver)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointermove', onPointerMove)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', hide)
    document.addEventListener('scroll', hide, true)
    document.addEventListener('keydown', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerover', onPointerOver)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('keydown', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // Placed above the element, or below it where there is no room above, kept on screen.
  useLayoutEffect(() => {
    const element = card.current
    if (!content || !element) return
    const place = () => {
      const size = element.getBoundingClientRect()
      const gap = 8
      let x = content.anchor.left + content.anchor.width / 2 - size.width / 2
      let y = content.anchor.top - gap - size.height
      if (y < 8) y = content.anchor.bottom + gap
      x = Math.min(window.innerWidth - size.width - 8, Math.max(8, x))
      y = Math.min(window.innerHeight - size.height - 8, Math.max(8, y))
      element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    }
    place()
    const image = element.querySelector('img')
    image?.addEventListener('load', place, { once: true })
    return () => image?.removeEventListener('load', place)
  }, [content])

  if (!content) return null
  return (
    <div
      ref={card}
      role="tooltip"
      className="pointer-events-none fixed top-0 left-0 z-50 grid max-w-72 gap-1 rounded-lg bg-study-elevated px-2.5 py-1.5 text-study-ink shadow-lg inset-ring inset-ring-study-ink/12"
    >
      {content.image ? <img src={content.image} alt="" className="max-h-28 w-full rounded-md object-contain" /> : null}
      <p className="text-style-body font-medium text-pretty">{content.title}</p>
      {content.detail ? <p className="text-style-meta text-pretty text-study-text">{content.detail}</p> : null}
    </div>
  )
}
