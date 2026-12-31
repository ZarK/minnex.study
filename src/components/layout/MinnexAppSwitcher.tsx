import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'

import {
  FALLBACK_STUDY_APPS_RESPONSE,
  fetchInstalledApps,
  normalizeGatewayPath,
  openInstalledApp,
  readCachedInstalledApps,
  resolveAppSwitchAction,
  type InstalledAppsResponse,
  type InstalledMinnexApp,
} from '../../resources/apps-api'
import { mergeClassNames } from '../merge-class-names'
import { useThemePreference } from '../theme'
import { useShell } from './shell-context'

// Canonical W1.27 historical suite pigments (matching minnex.app/src/icons.mjs).
export const MINNEX_SUITE_PIGMENTS: Readonly<Record<string, string>> = {
  photos: '#a9761b',
  study: '#95421d',
  health: '#a53f5b',
  conversations: '#1f5b73',
  finance: '#3f7059',
  calendar: '#6a7043',
  studio: '#3f4e8c',
  contacts: '#3b6a9a',
}

// Canonical W1.27 Master M trail mark — identical across every Minnex app
// (viewBox 0 0 24 24, terracotta dot #95421d light / #d47a52 dark).
export function MinnexMarkSvg({
  size = 24,
  strokeWidth = 1.25,
  dotColor = '#95421d',
  className,
}: {
  size?: number
  strokeWidth?: number
  dotColor?: string
  className?: string
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      data-switcher-mark="minnex"
      className={className}
    >
      <circle cx="5" cy="19.5" r="0.62" fill="currentColor" />
      <path
        d="M5 19.5 V7.2 C5 5.4 6.2 4.6 7.4 6 L13.6 14 C14.6 15.5 14.05 17 12 17 C9.95 17 9.4 15.5 10.4 14 L16.6 6 C17.8 4.6 19 5.4 19 7.2 V16"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="19" cy="18.48" r="1.35" fill={dotColor} />
    </svg>
  )
}

// Canonical W1.27 Minnex Study open-book app mark for the top-left switcher trigger
// (24×24px, stroke-width 1.25, terracotta pigment dot #95421d light / #d47a52 dark,
// optically padded viewBox so the right-edge r=1.4 dot at cx=23.03 never clips).
export function MinnexStudyMarkSvg({
  size = 24,
  dotColor = '#95421d',
  className,
}: {
  size?: number
  dotColor?: string
  className?: string
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-0.8 -0.5 26 26"
      width={size}
      height={size}
      aria-hidden="true"
      data-switcher-mark="study"
      className={className}
    >
      <path
        d="M12.13 4.31 V19.28 M12.13 4.31 C13.7 2.9 16.6 2.2 19.2 2.3 C21.3 2.4 23 2.8 23.3 3.6 V15.2 M12.13 4.31 C10.6 2.9 7.6 2.2 5.2 2.3 C2.9 2.4 1 3 0.5 3.9 V17.68 C4.6 17.3 9.6 17.8 12.13 19.28 C14.5 20.2 14.4 22.7 12.13 22.7 C9.9 22.7 9.8 20.2 12.13 19.28 C14.4 17.8 18.2 17.4 20.38 17.81"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="23.03" cy="18.34" r="1.4" fill={dotColor} />
    </svg>
  )
}

// Canonical W1.27 inline SVG suite app glyphs (matching minnex.app/src/icons.mjs geometry & pigments).
export function MinnexAppGlyph({ appId, className }: { appId: string; className?: string }) {
  const id = appId.toLowerCase()
  const strokeProps = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }

  let body
  switch (id) {
    case 'photos':
      body = (
        <>
          <circle cx="2.5" cy="16.4" r="0.62" fill="currentColor" />
          <path
            d="M2.5 16.4 L8.6 11.6 C11.4 9.6 11.6 6.6 8.6 6.6 C5.6 6.6 5.8 9.6 8.6 11.6 L12.2 15 L15 12.3 L21.5 16.7 V17.2 Q21.5 19.8 18.9 19.8 H5.1 Q2.5 19.8 2.5 17.2 V6.6 Q2.5 4 5.1 4 H18.9 Q21.5 4 21.5 6.6 V10.9"
            {...strokeProps}
          />
          <circle cx="21.5" cy="13.6" r="1.4" fill="#a9761b" />
        </>
      )
      break
    case 'study':
      body = (
        <>
          <path
            d="M12.13 4.31 V19.28 M12.13 4.31 C13.7 2.9 16.6 2.2 19.2 2.3 C21.3 2.4 23 2.8 23.3 3.6 V15.2 M12.13 4.31 C10.6 2.9 7.6 2.2 5.2 2.3 C2.9 2.4 1 3 0.5 3.9 V17.68 C4.6 17.3 9.6 17.8 12.13 19.28 C14.5 20.2 14.4 22.7 12.13 22.7 C9.9 22.7 9.8 20.2 12.13 19.28 C14.4 17.8 18.2 17.4 20.38 17.81"
            {...strokeProps}
          />
          <circle cx="23.03" cy="18.34" r="1.4" fill="#95421d" />
        </>
      )
      break
    case 'health':
      body = (
        <>
          <circle cx="2" cy="16" r="0.62" fill="currentColor" />
          <path
            d="M2 16 H5 L6.6 13.4 L8.4 18.6 L11 14.6 C12.6 12.4 15.4 10.2 15.4 7.8 C15.4 6 14.2 5 12.9 5 C11.9 5 11.2 5.6 11 6.6 C10.8 5.6 10.1 5 9.1 5 C7.8 5 6.6 6 6.6 7.8 C6.6 10.2 9.4 12.4 11 14.6 L13.4 18.4 L14.8 16 H17.58"
            {...strokeProps}
          />
          <circle cx="20.28" cy="16" r="1.4" fill="#a53f5b" />
        </>
      )
      break
    case 'conversations':
      body = (
        <>
          <circle cx="13.4" cy="15.5" r="0.62" fill="currentColor" />
          <path
            d="M13.4 15.5 H9 Q4.8 15.5 4.8 11.3 V8.2 C4.8 4.4 4.3 2.4 2.9 2.4 C1.1 2.4 0.9 5.1 2.5 5.7 C3.6 6.1 5.5 5.5 7.6 5.5 H16.8 Q21 5.5 21 9.7 V11.3 Q21 15.5 16.8 15.5 H16.4 L18.08 18.02"
            {...strokeProps}
          />
          <circle cx="19.58" cy="20.26" r="1.4" fill="#1f5b73" />
        </>
      )
      break
    case 'finance':
      body = (
        <>
          <path
            d="M16.2 7.6 L17.6 4.8 L18.6 8.8 C19.4 9.6 20 10.4 20.4 11.4 H21.6 Q22.4 11.4 22.4 12.2 V14.2 Q22.4 15 21.6 15 H20.2 C19.8 16 19 16.9 18 17.6 V20 Q18 20.8 17.2 20.8 H15.8 Q15 20.8 15 20 V18.8 C13.6 19.2 11.4 19.4 9.4 19 V20 Q9.4 20.8 8.6 20.8 H7.2 Q6.4 20.8 6.4 20 V17.4 C4.6 16.2 3.6 14.4 3.6 12.4 C3.6 10.4 2.9 7.9 1.4 8 C-0.1 8.2 -0.3 10.4 1.2 11.1 C2.6 11.7 3.8 10.6 4.8 9.4"
            {...strokeProps}
          />
          <path
            d="M4.8 9.4 C6.2 7.6 8.2 6.6 11 6.6"
            {...strokeProps}
            strokeDasharray="4.34 999"
          />
          <path
            d="M16.2 7.6 C15 7 13.2 6.6 11 6.6"
            {...strokeProps}
            strokeDasharray="2.62 999"
          />
          <circle cx="11" cy="6.6" r="1.4" fill="#3f7059" />
        </>
      )
      break
    case 'calendar':
      body = (
        <>
          <path
            d="M3.6 7.8 V5.8 Q3.6 3.4 6 3.4 H18 Q20.4 3.4 20.4 5.8 V7.8 H3.6 V18.6 Q3.6 21 6 21 H18 Q20.4 21 20.4 18.6 V7.8 M6.8 11.8 C7 10 8.4 9.2 10 9.2 C11.8 9.2 13.2 10.4 13 12 C12.8 13.6 10.6 14.6 8.8 16 C7.4 17.1 5.8 18 5.4 16.8 C5 15.2 6.8 14.2 8.4 14.8 C9.8 15.4 10.3 16.4 11.08 16.4"
            {...strokeProps}
          />
          <circle cx="13.78" cy="16.42" r="1.4" fill="#6a7043" />
        </>
      )
      break
    case 'studio':
      body = (
        <>
          <path
            d="M12 2.6 V4.8 M6.0 4.8 H18.0 Q19.4 4.8 19.4 6.2 V14.8 H4.6 V6.2 Q4.6 4.8 6.0 4.8 M3.2 14.8 H20.8 M8.2 14.8 L6.2 20.6 M15.8 14.8 L16.82 17.64 M7.6 12.0 C9.8 12.2 14.0 10.6 14.0 8.3 C14.0 6.7 10.0 6.7 10.0 8.3 C10.0 10.6 13.8 11.9 16.4 11.5"
            {...strokeProps}
          />
          <circle cx="17.7" cy="20.24" r="1.4" fill="#3f4e8c" />
        </>
      )
      break
    case 'contacts':
      body = (
        <>
          <circle cx="3.8" cy="19.6" r="0.62" fill="currentColor" />
          <path
            d="M3.8 19.6 C3.8 14.8 7.6 13.0 12.0 12.4 C15.2 11.6 16.0 9.0 15.8 6.8 C15.6 4.4 14.0 3.2 12.0 3.2 C10.0 3.2 8.4 4.4 8.2 6.8 C8.0 9.0 8.8 11.6 12.0 12.4 C15.6 12.9 18.6 14.3 19.5 16.8"
            {...strokeProps}
          />
          <circle cx="20.1" cy="19.5" r="1.4" fill="#3b6a9a" />
        </>
      )
      break
    default:
      return <MinnexMarkSvg size={20} dotColor="#95421d" className={className} />
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-2 -1 28 26"
      width={20}
      height={20}
      aria-hidden="true"
      className={className}
    >
      {body}
    </svg>
  )
}

export type AppSwitcherPlacement = 'rail-expanded' | 'rail-collapsed' | 'mobile' | 'setup'

export interface MinnexAppSwitcherProperties {
  placement?: AppSwitcherPlacement
  hideSharingLink?: boolean
  className?: string
}

export function MinnexAppSwitcher({
  placement = 'rail-expanded',
  hideSharingLink = false,
  className,
}: MinnexAppSwitcherProperties) {
  const shell = useShell()
  const { resolvedTheme } = useThemePreference()
  const light = resolvedTheme === 'light'
  const menuId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const openedByKeyboardRef = useRef(false)

  const [open, setOpen] = useState(false)
  const [appsState, setAppsState] = useState<InstalledAppsResponse | null>(() => readCachedInstalledApps()?.data ?? null)
  const [loading, setLoading] = useState(false)
  const [openingAppId, setOpeningAppId] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false)
    setStatusMessage(null)
    setOpeningAppId(null)
    openedByKeyboardRef.current = false
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        if (triggerRef.current && document.contains(triggerRef.current)) triggerRef.current.focus()
      })
    }
  }, [])

  // Fetch /api/apps when opened (cached briefly, refreshed cleanly).
  useEffect(() => {
    if (!open) return
    const cached = readCachedInstalledApps()
    if (cached) {
      setAppsState(cached.data)
      if (cached.fresh) {
        setLoading(false)
        return
      }
    }
    const controller = new AbortController()
    setLoading(!cached)
    fetchInstalledApps({ signal: controller.signal })
      .then((result) => {
        setAppsState(result)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setAppsState((current) => current ?? FALLBACK_STUDY_APPS_RESPONSE)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [open])

  // Escape and outside-click close the switcher menu cleanly.
  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Node &&
        !wrapperRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        closeMenu(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(true)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [closeMenu, open])

  // Move focus into the menu once opened: highlight the first item only when opened
  // via keyboard, and focus the menu container silently on pointer clicks so Escape and
  // Arrow keys work immediately without painting a harsh focus ring on mouse click.
  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      if (openedByKeyboardRef.current) {
        const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
        first?.focus()
      } else {
        menuRef.current?.focus({ preventScroll: true })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, loading])

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    )
    if (items.length === 0) return
    const currentIndex = items.findIndex((item) => item === document.activeElement)
    let nextIndex: number | null = null
    if (event.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
    } else if (event.key === 'ArrowUp') {
      nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = items.length - 1
    } else if (event.key === 'Tab') {
      closeMenu(false)
      return
    }
    if (nextIndex === null) return
    event.preventDefault()
    items[nextIndex]?.focus()
  }

  const effectiveState = appsState ?? FALLBACK_STUDY_APPS_RESPONSE
  const apps = effectiveState.apps
  const showSharingFooter = !hideSharingLink && !effectiveState.remoteViewer

  const handleSelectApp = async (app: InstalledMinnexApp) => {
    if (openingAppId) return
    setStatusMessage(null)
    const action = resolveAppSwitchAction(app, effectiveState)
    switch (action.kind) {
      case 'current':
        closeMenu(true)
        return
      case 'navigate':
        closeMenu(false)
        window.location.assign(action.url)
        return
      case 'not-running':
        setStatusMessage(action.message)
        return
      case 'open-local': {
        setOpeningAppId(app.id)
        try {
          const result = await openInstalledApp(app.id)
          window.open(result.url, '_blank', 'noopener,noreferrer')
          closeMenu(false)
        } catch (error) {
          setStatusMessage(
            error instanceof Error
              ? error.message
              : `${app.name} could not be opened right now.`,
          )
        } finally {
          setOpeningAppId(null)
        }
      }
    }
  }

  const handleOpenSharing = () => {
    closeMenu(false)
    shell.openRoute({ view: 'settings', settingsTab: 'devices' })
  }

  const subtitleFor = (app: InstalledMinnexApp): string => {
    if (app.current || app.id === effectiveState.currentApp) return 'Current'
    if (openingAppId === app.id) return 'Opening\u2026'
    if (effectiveState.viaGateway) return 'Switch app'
    if (app.running) return 'Running'
    return 'Installed'
  }

  const mutedColorClass = light ? 'text-[#7d7367]' : 'text-[#a3988c]'
  const hairlineClass = light ? 'border-[#2a2118]/[0.10]' : 'border-[#f3ece0]/[0.12]'

  return (
    <div
      ref={wrapperRef}
      className={mergeClassNames(
        placement === 'setup'
          ? 'fixed top-[10px] left-[12px] z-40 inline-flex shrink-0 items-center'
          : 'relative inline-flex shrink-0 items-center',
        className,
      )}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label="Minnex apps"
        title="Minnex apps"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-app-switcher={placement}
        onPointerDown={() => {
          openedByKeyboardRef.current = false
        }}
        onClick={() => {
          if (open) {
            closeMenu(false)
            return
          }
          setOpen(true)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            openedByKeyboardRef.current = true
          } else if (!open && event.key === 'ArrowDown') {
            event.preventDefault()
            openedByKeyboardRef.current = true
            setOpen(true)
          }
        }}
        className={mergeClassNames(
          'relative inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[10px] border p-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
          "after:absolute after:-inset-[4px] after:content-[''] pointer-fine:after:hidden",
          light ? 'text-[#2a2118]' : 'text-[#ece7df]',
          open
            ? light
              ? 'border-[#2a2118]/[0.14] bg-[#fffdf8]'
              : 'border-[#f3ece0]/[0.16] bg-[#2d2823]'
            : light
              ? 'border-transparent bg-transparent hover:bg-[#2a2118]/[0.06]'
              : 'border-transparent bg-transparent hover:bg-[#f3ece0]/[0.08]',
        )}
      >
        <MinnexStudyMarkSvg size={24} dotColor={light ? '#95421d' : '#d47a52'} className="shrink-0" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label="Minnex apps"
          className={mergeClassNames(
            'fixed top-[52px] left-[12px] z-[60] flex max-h-[calc(100vh-64px)] w-[272px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[14px] border p-[8px] outline-none motion-safe:animate-[popover-rise_0.15s_ease-out]',
            light
              ? 'border-[#2a2118]/[0.12] bg-[#fffdf8] text-[#2a2118] shadow-[0_12px_32px_rgba(42,33,24,0.14),0_2px_6px_rgba(42,33,24,0.06)]'
              : 'border-[#f3ece0]/[0.14] bg-[#26221e] text-[#ece7df] shadow-[0_16px_36px_rgba(0,0,0,0.45),0_2px_8px_rgba(0,0,0,0.3)]',
          )}
          onKeyDown={handleMenuKeyDown}
        >
          <div className={mergeClassNames('flex items-baseline justify-between gap-2 border-b px-[10px] pt-[6px] pb-[8px]', hairlineClass)}>
            <span className={mergeClassNames('text-[12px] leading-none font-medium', mutedColorClass)}>
              Minnex apps
            </span>
            {effectiveState.computerName ? (
              <span className={mergeClassNames('min-w-0 truncate text-[11px] leading-none', mutedColorClass)}>
                {effectiveState.computerName}
              </span>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-col gap-[2px] overflow-y-auto overscroll-contain py-[4px]">
            {loading && !appsState ? (
              <p className={mergeClassNames('px-[10px] py-[8px] text-[12px]', mutedColorClass)}>
                Checking installed apps&hellip;
              </p>
            ) : (
              apps.map((app) => {
                const isCurrent = app.current || app.id === effectiveState.currentApp
                const pigment = MINNEX_SUITE_PIGMENTS[app.id.toLowerCase()] ?? '#95421d'
                const gatewayHref = effectiveState.viaGateway && !isCurrent
                  ? normalizeGatewayPath(app.gatewayPath, app.id)
                  : null
                const rowClassName = mergeClassNames(
                  'group flex min-h-[48px] w-full items-center gap-[10px] rounded-[10px] px-[10px] py-[6px] text-left text-inherit no-underline transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent',
                  isCurrent
                    ? light
                      ? 'bg-[#2a2118]/[0.05]'
                      : 'bg-[#f3ece0]/[0.07]'
                    : light
                      ? 'hover:bg-[#2a2118]/[0.05]'
                      : 'hover:bg-[#f3ece0]/[0.07]',
                )
                const rowContent = (
                  <>
                    <span
                      aria-hidden="true"
                      className={mergeClassNames(
                        'grid h-[32px] w-[32px] shrink-0 place-items-center rounded-[8px] border',
                        light
                          ? 'border-[#2a2118]/[0.10] bg-[#f4f1e9] text-[#2a2118]'
                          : 'border-[#f3ece0]/[0.12] bg-[#1e1b18] text-[#ece7df]',
                      )}
                    >
                      <MinnexAppGlyph appId={app.id} />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-[1px]">
                      <span className="truncate text-[14px] leading-snug font-medium">
                        {app.name}
                      </span>
                      <span className={mergeClassNames('truncate text-[12px] leading-snug', mutedColorClass)}>
                        {subtitleFor(app)}
                      </span>
                    </span>
                    {isCurrent ? (
                      <span
                        aria-hidden="true"
                        className="h-[6px] w-[6px] shrink-0 rounded-full"
                        style={{ backgroundColor: pigment }}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={mergeClassNames(
                          'shrink-0 text-[16px] leading-none opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
                          mutedColorClass,
                        )}
                      >
                        &#8250;
                      </span>
                    )}
                  </>
                )
                if (gatewayHref) {
                  return (
                    <a
                      key={app.id}
                      href={gatewayHref}
                      role="menuitem"
                      data-app-id={app.id}
                      onClick={() => closeMenu(false)}
                      className={rowClassName}
                    >
                      {rowContent}
                    </a>
                  )
                }
                return (
                  <button
                    key={app.id}
                    type="button"
                    role="menuitem"
                    aria-current={isCurrent ? 'page' : undefined}
                    data-app-id={app.id}
                    disabled={openingAppId !== null}
                    onClick={() => void handleSelectApp(app)}
                    className={rowClassName}
                  >
                    {rowContent}
                  </button>
                )
              })
            )}

            {!loading && apps.length <= 1 ? (
              <p className={mergeClassNames('px-[10px] py-[6px] text-[12px] leading-snug text-pretty', mutedColorClass)}>
                Other installed Minnex apps on this computer appear here.
              </p>
            ) : null}

            {statusMessage ? (
              <p
                role="status"
                className={mergeClassNames(
                  'mx-[2px] my-[4px] rounded-[8px] border px-[10px] py-[8px] text-[12px] leading-snug text-pretty',
                  light
                    ? 'border-[#2a2118]/[0.10] bg-[#f4f1e9] text-[#2a2118]'
                    : 'border-[#f3ece0]/[0.12] bg-[#1e1b18] text-[#ece7df]',
                )}
              >
                {statusMessage}
              </p>
            ) : null}
          </div>

          <div
            data-switcher-footer=""
            className={mergeClassNames(
              'mt-[4px] flex items-center justify-between gap-[8px] border-t pt-[8px] pr-[10px] pb-[4px] pl-[10px]',
              hairlineClass,
            )}
          >
            <span
              data-switcher-brand=""
              className={mergeClassNames(
                'inline-flex shrink-0 items-center gap-[5px] select-none',
                mutedColorClass,
              )}
            >
              <MinnexMarkSvg
                size={18}
                strokeWidth={1.35}
                dotColor={light ? '#95421d' : '#d47a52'}
                className="shrink-0"
              />
              <span className="text-reading text-[12px] leading-none font-medium tracking-[-0.01em]">
                minnex
              </span>
            </span>
            {showSharingFooter ? (
              <button
                type="button"
                role="menuitem"
                onClick={handleOpenSharing}
                className={mergeClassNames(
                  'inline-flex shrink-0 items-center rounded-[6px] py-[2px] text-right text-[12.5px] leading-[1.35] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                  light
                    ? 'text-[#7d7367] hover:text-[#2a2118]'
                    : 'text-[#a3988c] hover:text-[#ece7df]',
                )}
              >
                Devices &amp; sharing
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
