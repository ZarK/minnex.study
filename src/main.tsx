import { loadPreferences } from './preferences.ts'
import { advanceSplash, dismissSplash, failSplashOnError, openLibrary } from './splash.ts'

failSplashOnError()

// The splash stays until the workspace is on screen, and holds the page when Study cannot open.
const opened = await openLibrary()
if (!opened) await new Promise(() => undefined)

// The reader's preferences (theme, text size, panel side and more) come from Study's data folder before any
// module reads them, so the first render already uses them.
await loadPreferences()

const [{ StrictMode, useEffect }, { createRoot }, { QuickHover }, { restoreTextScale }, { StudyApplication }] = await Promise.all([
  import('react'),
  import('react-dom/client'),
  import('./components/layout/QuickHover'),
  import('./components/layout/text-scale'),
  import('./StudyApplication'),
  import('./index'),
])

// The saved text size applies before the first render, so the page never redraws at a new size.
restoreTextScale()

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error('The application root element is missing.')
}

function SplashDismissal() {
  useEffect(() => {
    advanceSplash(3)
    dismissSplash()
  }, [])
  return null
}

createRoot(rootElement).render(
  <StrictMode>
    <StudyApplication />
    <QuickHover />
    <SplashDismissal />
  </StrictMode>,
)
