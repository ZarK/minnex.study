// App-wide slot for calm background activity in the navigation rail (pack downloads,
// verification, index builds). Mirrors toast-channel.ts so any workspace or controller
// can publish live progress without prop-drilling through ApplicationShell; hidden
// automatically when null or idle.

import { useSyncExternalStore } from 'react'

export type RailActivityState = 'idle' | 'active' | 'failed'

export interface RailActivityBatch {
  readyCount: number
  totalCount: number
  completedBytes: number
  totalBytes: number
  activeResourceId?: string
  activeTitle?: string
  activeStep?: string
  indexingOnly?: boolean
}

export interface RailActivity {
  state: RailActivityState
  /** Short heading, e.g. "Downloading" or "Indexing library". */
  title: string
  /** Concise status line, e.g. "2 of 5 ready (42 of 81 MB)". */
  summary?: string
  /** Optional active item detail, e.g. "World history atlas · 64%". */
  detail?: string
  /** Optional 0..1 completion fraction; omit or pass null for indeterminate activity. */
  progress?: number | null
  /** Live batch breakdown so hero cards stay 100% synchronized with the rail slot. */
  batch?: RailActivityBatch
  /** Clicking the card or collapsed indicator opens its destination (e.g. Library). */
  onOpen?: () => void
  /** Optional recovery or follow-up action (e.g. Retry). */
  action?: { label: string; onAct: () => void }
}

let current: RailActivity | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function railActivity(): RailActivity | null {
  return current
}

export function setRailActivity(next: RailActivity | null): void {
  current = next && next.state !== 'idle' ? next : null
  emit()
}

export function clearRailActivity(): void {
  if (current === null) return
  current = null
  emit()
}

export function useRailActivity(): RailActivity | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    railActivity,
    () => null,
  )
}
