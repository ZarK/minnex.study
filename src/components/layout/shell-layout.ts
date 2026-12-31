// Unified 4-state responsive layout mode matrix for Minnex Study (aligned with Minnex Photos).
//
//   phone-portrait   width < 720px (and not short landscape)
//                    PhoneTopBar (56px) + PhoneTabBar (56px) + full-screen sheets
//   phone-landscape  height <= 500px && width > height && width < 1024px (e.g. 844×390)
//                    No top/bottom bars; compact 56px left icon rail with safe-area padding
//   tablet-portrait  720px <= width < 1024px && height > 500px (e.g. 768×1024, 1000×1500)
//                    Left rail defaulting collapsed at 56px (expandable to 240px without
//                    overwriting the desktop collapse preference); non-blocking side overlay panel
//   desktop          width >= 1024px (e.g. 1024×768, 1280×800, 1440×900+)
//                    Collapsible left rail (240px / 56px); side panel always docks in-flow as a
//                    real split column from 64rem (1024px) so laptop/trackpad flows stay clear.

import { useEffect, useState } from 'react'

export type ShellLayoutMode = 'phone-portrait' | 'phone-landscape' | 'tablet-portrait' | 'desktop'

export const TABLET_MIN_WIDTH_PX = 720
export const DESKTOP_MIN_WIDTH_PX = 1024
export const PHONE_LANDSCAPE_MAX_HEIGHT_PX = 500
export const DOCKED_PANEL_MIN_WIDTH_REM = 64

export const PHONE_LANDSCAPE_MEDIA_QUERY =
  '(max-height: 500px) and (orientation: landscape) and (max-width: 1023.98px)'
export const TABLET_OR_WIDER_MEDIA_QUERY = '(min-width: 720px)'
export const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)'

export interface ShellLayoutFlags {
  // PhoneTopBar, PhoneTabBar, and PhoneSearchScreen are only shown in phone-portrait.
  usesPhoneChrome: boolean
  // NavigationRail is shown in phone-landscape, tablet-portrait, and desktop.
  usesRail: boolean
  // Phone landscape uses tighter vertical rail spacing so all places fit cleanly in 390px height.
  compactRail: boolean
  // Tablet portrait and desktop can toggle between 56px and 240px; phone landscape stays compact 56px.
  railCanToggle: boolean
  // Tablet portrait and phone landscape start collapsed at 56px.
  railDefaultCollapsed: boolean
}

export function resolveShellLayoutMode(width: number, height: number): ShellLayoutMode {
  if (height <= PHONE_LANDSCAPE_MAX_HEIGHT_PX && width > height && width < DESKTOP_MIN_WIDTH_PX) {
    return 'phone-landscape'
  }
  if (width >= DESKTOP_MIN_WIDTH_PX) {
    return 'desktop'
  }
  if (width >= TABLET_MIN_WIDTH_PX) {
    return 'tablet-portrait'
  }
  return 'phone-portrait'
}

export function shellLayoutFlags(mode: ShellLayoutMode): ShellLayoutFlags {
  const usesPhoneChrome = mode === 'phone-portrait'
  return {
    usesPhoneChrome,
    usesRail: !usesPhoneChrome,
    compactRail: mode === 'phone-landscape',
    railCanToggle: mode === 'tablet-portrait' || mode === 'desktop',
    railDefaultCollapsed: mode === 'phone-landscape' || mode === 'tablet-portrait',
  }
}

// Effective rail collapse state across modalities:
// - phone-landscape is always compact collapsed (56px)
// - tablet-portrait defaults collapsed (56px) unless explicitly expanded this session, without
//   overwriting desktop's persisted collapse preference
// - desktop follows the user's persisted collapse preference
export function resolveEffectiveRailCollapsed(
  mode: ShellLayoutMode,
  desktopCollapsedPreference: boolean,
  tabletPortraitExpanded: boolean,
): boolean {
  if (mode === 'phone-landscape') return true
  if (mode === 'tablet-portrait') return !tabletPortraitExpanded
  if (mode === 'desktop') return desktopCollapsedPreference
  return false
}

// Atlas details panel presentation:
// - docked in-flow beside the map on desktop (>= 1024px / 64rem) or whenever wideDocked fits
// - bottom sheet in phone-portrait (preserving 390×844 phone ergonomics)
// - non-blocking side overlay panel (no scrim) in phone-landscape and tablet-portrait
export function resolveAtlasDetailsPresentation(
  mode: ShellLayoutMode,
  wideDocked: boolean,
): 'docked' | 'drawer' | 'sheet' {
  if (mode === 'desktop' || wideDocked) return 'docked'
  if (mode === 'phone-portrait') return 'sheet'
  return 'drawer'
}

function readCurrentShellLayoutMode(): ShellLayoutMode {
  if (typeof window === 'undefined') return 'desktop'
  return resolveShellLayoutMode(window.innerWidth, window.innerHeight)
}

export function useShellLayoutMode(): ShellLayoutMode {
  const [mode, setMode] = useState<ShellLayoutMode>(readCurrentShellLayoutMode)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const update = () => {
      const next = readCurrentShellLayoutMode()
      setMode((current) => (current === next ? current : next))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    const queries = typeof window.matchMedia === 'function'
      ? [
          window.matchMedia(PHONE_LANDSCAPE_MEDIA_QUERY),
          window.matchMedia(TABLET_OR_WIDER_MEDIA_QUERY),
          window.matchMedia(DESKTOP_MEDIA_QUERY),
        ]
      : []
    for (const media of queries) media.addEventListener('change', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      for (const media of queries) media.removeEventListener('change', update)
    }
  }, [])

  return mode
}
