import { useState } from 'react'
import { preferences } from '../../preferences.ts'

// A remembered collapsed/expanded choice, kept in the reader's preferences (src/preferences.ts) so the rail
// reopens the way the reader left it. Reads fall back transparently to legacy `memex-study-collapsed:` keys.

const COLLAPSE_STORAGE_PREFIX = 'minnex-study-collapsed:'

export function readCollapsePreference(storageKey: string): boolean {
  try {
    return preferences.getItem(`${COLLAPSE_STORAGE_PREFIX}${storageKey}`) === '1'
  } catch {
    return false
  }
}

export function writeCollapsePreference(storageKey: string, collapsed: boolean): void {
  try {
    if (collapsed) preferences.setItem(`${COLLAPSE_STORAGE_PREFIX}${storageKey}`, '1')
    else preferences.removeItem(`${COLLAPSE_STORAGE_PREFIX}${storageKey}`)
  } catch {
    // Storage unavailable: the toggle still works for this session.
  }
}

// The persisted preference paired with local state.
export function useCollapsePreference(storageKey: string): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && readCollapsePreference(storageKey))
  const update = (next: boolean) => {
    setCollapsed(next)
    writeCollapsePreference(storageKey, next)
  }
  return [collapsed, update]
}
