// One app-wide channel for one-time outcomes ("Added to Rivers of Eden · Open", "Note
// deleted · Undo"). Any component calls showToast; the shell renders the newest toast with
// the shared Toast anatomy and announces it once through its live region. A new toast
// replaces the previous one, so outcomes never stack.

import { useSyncExternalStore } from 'react'

export interface AppToast {
  // Unique per event, so the same message twice still restarts the toast's lifetime.
  id: number
  message: string
  action?: { label: string; onAct: () => void }
  tone?: 'neutral' | 'warning'
}

let current: AppToast | null = null
let nextId = 1
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

// Returns the toast's id, so whoever showed it can take it back (dismissToast) when its
// action stops making sense.
export function showToast(toast: Omit<AppToast, 'id'>): number {
  current = { ...toast, id: nextId++ }
  emit()
  return current.id
}

export function dismissToast(id?: number) {
  if (current === null || (id !== undefined && current.id !== id)) return
  current = null
  emit()
}

export function useAppToast(): AppToast | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    () => current,
    () => null,
  )
}
