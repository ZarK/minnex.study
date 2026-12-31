// The reader's UI preferences: theme, text size, panel side, collapsed and opened panels, the last note. They are
// kept in Study's data folder (~/Minnex/Study/preferences.json, through GET and PUT /api/preferences), with the
// notes, not in the browser's local storage: Study's address changes at every start, and local storage belongs to
// one address. Reads are synchronous from a copy that loadPreferences() fills before the first render; a change
// applies at once and is saved in the background.
//
// Keys were renamed from `memex-study-*` to `minnex-study-*`. Reading a `minnex-study-*` key seamlessly falls
// back to the legacy `memex-study-*` key (in saved preferences and localStorage) so existing user choices survive;
// writing or clearing the new key retires the legacy key so the two never drift apart.

import { apiUrl } from './resources/api-url.ts'

const SAVE_DELAY_MS = 250
const RETRY_DELAY_MS = 5_000
const CURRENT_KEY_PREFIX = 'minnex-study-'
const LEGACY_KEY_PREFIX = 'memex-study-'

const values = new Map<string, string>()
const unsaved = new Map<string, string | null>()
const listeners = new Set<() => void>()
let loaded = false
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> | null = null

function emit(): void {
  for (const listener of listeners) listener()
}

/** Subscribes to in-memory preference changes across screens without reloading. */
export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Updates the in-memory preference cache directly from a server read or PUT response
 * without scheduling a duplicate background PUT. Passing null clears the key from cache.
 */
export function syncPreferenceValues(entries: Record<string, string | null>): void {
  let changed = false
  for (const [key, value] of Object.entries(entries)) {
    unsaved.delete(key)
    if (value === null) {
      if (values.delete(key)) changed = true
    } else {
      const text = String(value)
      if (values.get(key) !== text) {
        values.set(key, text)
        changed = true
      }
    }
  }
  if (changed) emit()
}

function legacyKey(key: string): string | null {
  return key.startsWith(CURRENT_KEY_PREFIX) ? `${LEGACY_KEY_PREFIX}${key.slice(CURRENT_KEY_PREFIX.length)}` : null
}

function browserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) return null
    const storage = window.localStorage
    return typeof storage?.getItem === 'function' ? storage : null
  } catch {
    return null
  }
}

export const preferences = {
  getItem(key: string): string | null {
    if (values.has(key)) return values.get(key)!
    const legacy = legacyKey(key)
    if (legacy && values.has(legacy)) return values.get(legacy)!
    const storage = browserStorage()
    if (storage) {
      try {
        const direct = storage.getItem(key)
        if (direct !== null) return direct
        if (legacy) {
          const fallback = storage.getItem(legacy)
          if (fallback !== null) return fallback
        }
      } catch {
        // Storage unavailable (private mode, disabled).
      }
    }
    return null
  },
  setItem(key: string, value: string): void {
    const text = String(value)
    values.set(key, text)
    remember(key, text)
    const legacy = legacyKey(key)
    if (legacy) {
      if (values.has(legacy)) {
        values.delete(legacy)
        remember(legacy, null)
      }
      const storage = browserStorage()
      if (storage) {
        try {
          storage.removeItem(legacy)
        } catch {
          // Ignore storage cleanup errors.
        }
      }
    }
    emit()
  },
  removeItem(key: string): void {
    values.delete(key)
    remember(key, null)
    const legacy = legacyKey(key)
    if (legacy && values.has(legacy)) {
      values.delete(legacy)
      remember(legacy, null)
    }
    const storage = browserStorage()
    if (storage) {
      try {
        storage.removeItem(key)
        if (legacy) storage.removeItem(legacy)
      } catch {
        // Ignore storage cleanup errors.
      }
    }
    emit()
  },
}

function remember(key: string, value: string | null) {
  unsaved.set(key, value)
  scheduleSave(SAVE_DELAY_MS)
}

function scheduleSave(delay: number) {
  // Before the preferences are read from Study (or when Study cannot be reached), changes stay in this page.
  if (!loaded || saveTimer !== null || typeof window === 'undefined') return
  saveTimer = setTimeout(() => {
    saveTimer = null
    void savePreferences()
  }, delay)
}

/** Saves the changes that are not saved yet. A failed save is tried again; nothing is dropped. */
export async function savePreferences(options: { keepalive?: boolean } = {}): Promise<void> {
  if (saving) await saving
  if (unsaved.size === 0) return
  const batch = Object.fromEntries(unsaved)
  unsaved.clear()
  saving = (async () => {
    try {
      const response = await fetch(apiUrl('/api/preferences'), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ values: batch }),
        keepalive: options.keepalive === true,
      })
      if (!response.ok) throw new Error(`Saving preferences answered HTTP ${response.status}.`)
    } catch {
      // A newer change to the same preference wins over the batch that failed.
      for (const [key, value] of Object.entries(batch)) if (!unsaved.has(key)) unsaved.set(key, value)
      scheduleSave(RETRY_DELAY_MS)
    } finally {
      saving = null
    }
  })()
  await saving
}

/** Reads the preferences from Study once, before the first render. A page that cannot reach Study keeps defaults. */
export async function loadPreferences(timeoutMs = 3_000): Promise<void> {
  try {
    const response = await fetch(apiUrl('/api/preferences'), { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return
    const body = (await response.json()) as { values?: Record<string, unknown> }
    for (const [key, value] of Object.entries(body.values ?? {})) {
      // A change made while the read was on its way is newer.
      if (typeof value === 'string' && !unsaved.has(key)) values.set(key, value)
    }
    loaded = true
    emit()
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => void savePreferences({ keepalive: true }))
    }
    scheduleSave(0)
  } catch {
    // Study did not answer in time: the defaults apply for this page.
  }
}
