// Applies the saved theme before first paint so neither theme ever flashes.
// Preference lives in localStorage ('light' | 'dark' | 'system'; unset defaults
// to 'light' for the warm parchment palette); src/components/theme.ts owns it after hydration.
;(() => {
  let resolved = 'light'
  try {
    const stored = localStorage.getItem('minnex-study-theme') ?? localStorage.getItem('memex-study-theme')
    if (stored === 'light' || stored === 'dark') resolved = stored
    else if (stored === 'system') resolved = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  } catch {
    /* storage unavailable: keep the parchment light default */
  }
  document.documentElement.dataset.theme = resolved
})()

// The last word of the splash: if the app's own code never loaded or never finished, the page
// says so and offers the way back instead of waiting for ever.
window.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    const splash = document.getElementById('study-splash')
    if (!splash || splash.dataset.state === 'failed') return
    splash.dataset.state = 'failed'
    const status = splash.querySelector('[data-splash-status]')
    if (status) status.textContent = 'Minnex Study is taking too long to open. Try again, or restart the app.'
    const retry = splash.querySelector('[data-splash-retry]')
    if (retry) {
      retry.hidden = false
      retry.addEventListener('click', () => window.location.reload(), { once: true })
    }
  }, 60000)
})
