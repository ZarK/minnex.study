import { ExclamationTriangleIcon } from '@heroicons/react/16/solid'
import { createPortal } from 'react-dom'

import { mergeClassNames } from '../merge-class-names'
import { Toast } from '../primitives'
import { shellLayoutFlags, useShellLayoutMode } from './shell-layout'
import { dismissToast, useAppToast } from './toast-channel'

// Renders the newest one-time outcome from the app-wide channel ("Added to Rivers of Eden ·
// Open") with the shared Toast anatomy: bottom center on desktop, above the tab bar on
// phones. Mounted once for the whole session, so its live region exists before any message
// arrives and every message is announced exactly once.
export function ShellToasts() {
  const toast = useAppToast()
  const phoneChrome = shellLayoutFlags(useShellLayoutMode()).usesPhoneChrome
  if (typeof document === 'undefined') return null
  return (
    <>
      {createPortal(
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {toast ? <span key={toast.id}>{toast.message}</span> : null}
        </div>,
        document.body,
      )}
      {toast ? (
        <Toast
          key={toast.id}
          message={toast.message}
          action={toast.action ?? null}
          tone={toast.tone}
          icon={toast.tone === 'warning' ? <ExclamationTriangleIcon className="size-4 fill-current" /> : undefined}
          onClose={() => dismissToast(toast.id)}
          // The phone tab bar is 56px plus the home indicator (phone-portrait only); the toast
          // clears it, and rises further above Reading's docked verse bar (shell-toast in styles.css).
          className={mergeClassNames('shell-toast', phoneChrome && 'mb-[calc(3.5rem+env(safe-area-inset-bottom))]')}
        />
      ) : null}
    </>
  )
}
