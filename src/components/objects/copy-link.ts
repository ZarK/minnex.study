// "Copy link" for any object: the app address of the object's own home (a person's page, a
// realm's card on the map), copied with one toast that says what happened.

import { serializeAppRoute, type AppRoute } from '../../screens/app-routes'
import { showToast } from '../layout/toast-channel'

export function appLinkFor(route: AppRoute): string {
  return `${window.location.origin}${window.location.pathname}${serializeAppRoute(route)}`
}

// The clipboard API needs a focused page in a secure context; the local app normally is one.
// Older engines and blocked permissions fall back to a selected hidden field.
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the selection copy below.
  }
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    previouslyFocused?.focus()
  }
}

export async function copyAppLink(route: AppRoute): Promise<void> {
  const copied = await writeClipboard(appLinkFor(route))
  showToast(copied
    ? { message: 'Link copied' }
    : { message: 'The browser did not allow copying. Open the page and copy the address instead.', tone: 'warning' })
}
