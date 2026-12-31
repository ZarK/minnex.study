// Shared keyboard focus-trap primitives for aria-modal drawers (ApplicationShell) and
// dialog-role popovers (ReadingHeader's Menu) — spec: Tab must never escape an open
// dialog/panel, and closing it must restore focus to the control that opened it.
//
// The selector matches every element type that can be a Tab stop: the historical
// a/button/input/tabindex set, plus <textarea> (e.g. the reading inspector's Study note
// field), <select>, and contenteditable regions. Anything narrower silently lets Tab walk
// out of the trap the moment such a control appears inside it.
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ')

export function queryFocusable(container: HTMLElement | null): HTMLElement[] {
  return [...(container?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [])]
}

// Handles a keydown event's Tab key by wrapping focus at the first/last focusable
// descendant of `container`. No-ops for any other key. When `container` has no focusable
// descendants, keeps focus pinned on `container` itself (which must be reachable, e.g. via
// tabIndex={-1}) rather than letting Tab escape to the page behind it.
export function trapTabKey(event: KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== 'Tab') return
  const controls = queryFocusable(container)
  if (controls.length === 0) {
    event.preventDefault()
    container?.focus()
    return
  }
  const first = controls[0]
  const last = controls.at(-1)
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
