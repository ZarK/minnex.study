// Which side of the screen the side panel opens on: the selected thing's details, the docked
// Note, and the atlas's card all share it. One module-level choice, kept per device in
// the reader's preferences like the theme, so Settings and every open panel change together.
// Right by default, leaving the navigation rail clean on the left, unless the reader moves it.

import { useSyncExternalStore } from 'react'
import { preferences } from '../../preferences.ts'

export type PanelSide = 'left' | 'right'

const STORAGE_KEY = 'minnex-study-panel-side'
export const DEFAULT_PANEL_SIDE: PanelSide = 'right'

export function parsePanelSide(value: unknown): PanelSide {
  return value === 'left' || value === 'right' ? value : DEFAULT_PANEL_SIDE
}

function storedPanelSide(): PanelSide {
  try {
    return parsePanelSide(preferences.getItem(STORAGE_KEY))
  } catch {
    // Storage unavailable (private mode, disabled): the default side.
    return DEFAULT_PANEL_SIDE
  }
}

let side: PanelSide = typeof window !== 'undefined' ? storedPanelSide() : DEFAULT_PANEL_SIDE

const listeners = new Set<() => void>()

export function panelSide(): PanelSide {
  return side
}

export function setPanelSide(next: PanelSide) {
  if (next === side) return
  side = next
  try {
    if (next === DEFAULT_PANEL_SIDE) preferences.removeItem(STORAGE_KEY)
    else preferences.setItem(STORAGE_KEY, next)
  } catch {
    // Storage unavailable: the choice still applies for this session.
  }
  for (const listener of listeners) listener()
}

export function otherPanelSide(current: PanelSide): PanelSide {
  return current === 'left' ? 'right' : 'left'
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePanelSide(): [PanelSide, (side: PanelSide) => void] {
  const current = useSyncExternalStore(subscribe, panelSide, () => DEFAULT_PANEL_SIDE)
  return [current, setPanelSide]
}
