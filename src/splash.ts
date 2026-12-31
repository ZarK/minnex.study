// The opening splash (index.html holds its markup, so it shows before any script runs). The
// waypoint moves on real signals only: the server answered, the library read, the first render.
// When a step fails the splash says so and offers the way back; it never leaves a blank page.

import { apiUrl } from './resources/api-url.ts'

const SPLASH_ID = 'study-splash'
const STEPS = 3
const REQUEST_TIMEOUT_MS = 15_000

function splash(): HTMLElement | null {
  return document.getElementById(SPLASH_ID)
}

export function advanceSplash(stepsDone: number): void {
  splash()?.style.setProperty('--splash-progress', String(Math.min(stepsDone, STEPS) / STEPS))
}

export function failSplash(message: string): void {
  const element = splash()
  if (!element) return
  element.dataset.state = 'failed'
  const status = element.querySelector<HTMLElement>('[data-splash-status]')
  if (status) {
    status.textContent = message
    status.setAttribute('role', 'alert')
  }
  const retry = element.querySelector<HTMLButtonElement>('[data-splash-retry]')
  if (retry) {
    retry.hidden = false
    retry.addEventListener('click', () => window.location.reload(), { once: true })
    retry.focus()
  }
}

/** The workspace is on screen: the splash goes at once, and the keyboard lands in the workspace. */
export function dismissSplash(): void {
  const element = splash()
  if (!element) return
  element.remove()
  document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true })
}

/** While the splash stands, anything that goes wrong shows on it rather than leaving it waiting. */
export function failSplashOnError(): void {
  const fail = () => failSplash("Couldn't open Minnex Study. Try again or restart.")
  window.addEventListener('error', fail)
  window.addEventListener('unhandledrejection', fail)
}

/** Reads what the first render needs, moving the waypoint. False when Study cannot open. */
export async function openLibrary(fetchImplementation: typeof fetch = fetch): Promise<boolean> {
  advanceSplash(0)
  try {
    const health = await fetchImplementation(apiUrl('/health'), { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!health.ok) throw new Error('server')
  } catch {
    failSplash("Couldn't reach Minnex Study. Try again or restart.")
    return false
  }
  advanceSplash(1)
  try {
    const library = await fetchImplementation(apiUrl('/api/resources'), { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    // Not signed in is the page's own to show; only a failing library stops the opening.
    if (library.status >= 500) throw new Error('library')
  } catch {
    failSplash("Couldn't open your library. Try again or restart.")
    return false
  }
  advanceSplash(2)
  return true
}
