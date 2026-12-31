// The keyboard follows a search choice to what it opened: the heading of the card or page
// drawn under the chosen name ("Edo" on the atlas card, the query on the results page, the
// title of a note), once it is on screen. Object cards, the results page and the note title
// mark that heading for this (data-object-title). A passage opens Reading, whose heading names
// where the reader is ("Genesis 2") rather than what was chosen: it marks its heading as the
// view's (data-view-heading), and the keyboard goes there once Reading shows the new place.
// A reader who moved focus into the content, or pressed on the page, meanwhile keeps it
// there; a newer choice replaces an older one; nothing is focused when no such heading
// appears.

// How long a choice waits for the card or page it opened to draw its heading. The first map
// opened after a start can take several seconds while the map's records load.
const ARRIVAL_FOCUS_MS = 20_000
// How long the view must stay unchanged after the address moved before its heading, unchanged
// in its words (from Genesis 2:1 to Genesis 2:14), counts as the place it opened.
const VIEW_SETTLE_MS = 400

let cancelPending: (() => void) | null = null

// The words an arrival heading shows: a title field's value, else its text.
function shownText(element: HTMLElement): string {
  const text = element instanceof HTMLInputElement ? element.value : element.textContent
  return (text ?? '').trim().toLocaleLowerCase()
}

function visible(element: HTMLElement): boolean {
  return element.getClientRects().length > 0 && !element.closest('[inert]')
}

// Waits for an arrival heading `find` returns, then focuses it, unless the reader has taken
// focus somewhere of their own in the meantime. A view that draws its heading again as it
// finishes loading (Reading after its passage arrives) takes the keyboard to the new heading,
// until the view has stayed unchanged for a moment.
function followArrival(find: () => HTMLElement | null): void {
  cancelPending?.()
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return
  let frame = 0
  let settle = 0
  let focused: HTMLElement | null = null
  let lastChange = Date.now()
  const observer = new MutationObserver(() => {
    lastChange = Date.now()
    schedule()
  })
  const timer = window.setTimeout(() => stop(), ARRIVAL_FOCUS_MS)
  const stop = () => {
    observer.disconnect()
    window.clearTimeout(timer)
    window.clearTimeout(settle)
    window.cancelAnimationFrame(frame)
    window.removeEventListener('pointerdown', stop, true)
    if (cancelPending === stop) cancelPending = null
  }
  const attempt = () => {
    frame = 0
    const active = document.activeElement
    if (focused && active === focused && focused.isConnected) {
      // Arrived: done once the view has stopped changing.
      if (Date.now() - lastChange >= VIEW_SETTLE_MS) stop()
      return
    }
    // Focus left on the page, its main area or a navigation link is the reader's to hand on;
    // a field they are typing in (the search field in the rail) is not.
    const typing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)
    const unclaimed = !(active instanceof HTMLElement) || active === document.body || active.tagName === 'MAIN' || (Boolean(active.closest('nav')) && !typing)
    if (!unclaimed) {
      stop()
      return
    }
    const heading = find()
    if (!heading) return
    heading.focus({ preventScroll: true })
    focused = heading
  }
  function schedule() {
    if (frame === 0) frame = window.requestAnimationFrame(attempt)
    // A view that is done changing is looked at once more.
    window.clearTimeout(settle)
    settle = window.setTimeout(() => schedule(), VIEW_SETTLE_MS)
  }
  cancelPending = stop
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['inert', 'hidden', 'class', 'style', 'value'] })
  window.addEventListener('pointerdown', stop, true)
  schedule()
}

/** Focuses the card or page heading drawn under `label` once it appears. */
export function focusOpenedHeading(label: string): void {
  const wanted = label.trim().toLocaleLowerCase()
  if (!wanted) {
    cancelPending?.()
    return
  }
  followArrival(() => Array.from(document.querySelectorAll<HTMLElement>('[data-object-title]')).find((element) => (
    shownText(element) === wanted && visible(element)
  )) ?? null)
}

/**
 * Focuses the heading of the view a choice opened (Reading at a passage): a view heading that
 * was not on screen when the choice was made or now says something else, or, once the address
 * has moved and the view has settled, the view's heading as it is.
 */
export function focusOpenedView(): void {
  if (typeof document === 'undefined') return
  const before = new Map(Array.from(document.querySelectorAll<HTMLElement>('[data-view-heading]')).map((element) => [element, shownText(element)]))
  const startedAt = window.location.href
  let movedAt: number | null = null
  followArrival(() => {
    const headings = Array.from(document.querySelectorAll<HTMLElement>('[data-view-heading]')).filter(visible)
    const changed = headings.find((element) => !before.has(element) || before.get(element) !== shownText(element))
    if (changed) return changed
    if (window.location.href === startedAt) return null
    movedAt ??= Date.now()
    return Date.now() - movedAt >= VIEW_SETTLE_MS ? headings[0] ?? null : null
  })
}
