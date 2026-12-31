// Theme preference store: one module-level source of truth for the Light / Dark /
// System choice, mirrored to <html data-theme> (which src/styles.css switches on),
// to the reader's preferences in Study's data folder (src/preferences.ts), and to
// localStorage so public/theme-boot.js applies the saved theme before first paint.
//
// Fresh installs default to 'light' (warm parchment); choosing 'dark' or 'system'
// persists explicitly, and 'system' follows the OS via prefers-color-scheme live.

import { useSyncExternalStore } from 'react'
import { preferences } from '../preferences.ts'

export type ThemePreference = 'dark' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'light'

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'light'

const STORAGE_KEY = 'minnex-study-theme'
const LEGACY_STORAGE_KEY = 'memex-study-theme'

const lightSchemeQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null

export function readStoredThemePreference(value: string | null | undefined): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') return value
  return DEFAULT_THEME_PREFERENCE
}

export function resolveThemePreference(
  themePreference: ThemePreference,
  systemPrefersLight: boolean,
): ResolvedTheme {
  if (themePreference === 'system') return systemPrefersLight ? 'light' : 'dark'
  return themePreference
}

function mirrorThemeToLocalStorage(next: ThemePreference) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(STORAGE_KEY, next)
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Storage unavailable (private mode, disabled): ignore.
  }
}

function storedPreference(): ThemePreference {
  try {
    const value = preferences.getItem(STORAGE_KEY)
    if (value === 'light' || value === 'dark' || value === 'system') {
      mirrorThemeToLocalStorage(value)
      return value
    }
  } catch {
    // Storage unavailable (private mode, disabled): fall through to parchment light.
  }
  return DEFAULT_THEME_PREFERENCE
}

let preference: ThemePreference = typeof window !== 'undefined' ? storedPreference() : DEFAULT_THEME_PREFERENCE

const listeners = new Set<() => void>()

function resolveTheme(themePreference: ThemePreference): ResolvedTheme {
  return resolveThemePreference(themePreference, lightSchemeQuery?.matches === true)
}

function applyResolvedTheme() {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolveTheme(preference)
  }
  for (const listener of listeners) listener()
}

// A 'system' preference follows live OS scheme changes.
lightSchemeQuery?.addEventListener('change', () => {
  if (preference === 'system') applyResolvedTheme()
})

// The pre-paint script already stamped data-theme; re-stamping from the same stored
// preference keeps the attribute and this store consistent even if one of them was
// tampered with between paint and hydration.
if (typeof document !== 'undefined') {
  document.documentElement.dataset.theme = resolveTheme(preference)
}

export function themePreference(): ThemePreference {
  return preference
}

export function resolvedTheme(): ResolvedTheme {
  return resolveTheme(preference)
}

export function setThemePreference(next: ThemePreference) {
  preference = next
  try {
    preferences.setItem(STORAGE_KEY, next)
  } catch {
    // Storage unavailable: the choice still applies for this session.
  }
  mirrorThemeToLocalStorage(next)
  applyResolvedTheme()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export interface ThemeState {
  preference: ThemePreference
  resolvedTheme: ResolvedTheme
  setPreference: (preference: ThemePreference) => void
}

export function useThemePreference(): ThemeState {
  const currentPreference = useSyncExternalStore(subscribe, themePreference)
  const currentResolved = useSyncExternalStore(subscribe, resolvedTheme)
  return { preference: currentPreference, resolvedTheme: currentResolved, setPreference: setThemePreference }
}
