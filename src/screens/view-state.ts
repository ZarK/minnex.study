// Continuous view state of the current history entry: the map camera, which sections are
// open, a scroll anchor. It belongs to the entry rather than the URL, so Back restores it
// exactly while links and reloads stay short and stable.
//
// Everything lives in `history.state`, which the browser keeps per entry (also across a
// reload). Two parts share it:
//   view   what places write here through writeViewState, merged key by key
//   entry  what the application keeps about the entry itself: its human title, and the
//          origin key of the entry it was opened from (StudyApplication owns this part)
// A pushed entry starts with an empty `view`; replacing an entry always merges, never drops
// what is already there.

export interface HistoryEntryMeta {
  // The human label of this entry ("Genesis 2:14", "Rivers of Eden"), shown on a back chip
  // when another entry records this one as its origin.
  title?: string
  // The entry this one was pushed from, serialized without its own origin: the form an
  // origin (`from=`) takes, so "is the previous entry my origin?" is a string comparison.
  previous?: string
}

interface HistoryEntryState {
  view?: Record<string, unknown>
  entry?: HistoryEntryMeta
}

function currentState(): HistoryEntryState {
  if (typeof window === 'undefined') return {}
  const state: unknown = window.history.state
  return state !== null && typeof state === 'object' ? state as HistoryEntryState : {}
}

// Writes the current entry's state in place. Browsers rate-limit history writes and some
// throw past the limit; losing one write of view state is harmless, so it never surfaces.
function replaceCurrentState(state: HistoryEntryState, url?: string) {
  try {
    window.history.replaceState(state, '', url ?? window.location.href)
  } catch {
    // The entry keeps its previous state.
  }
}

export function readViewState<T>(key: string): T | undefined {
  const view = currentState().view
  return view && Object.hasOwn(view, key) ? view[key] as T : undefined
}

// Call once the view settles (a camera after a pan ends, a section after it toggles), not on
// every animation frame. `undefined` removes the key.
export function writeViewState(key: string, value: unknown) {
  if (typeof window === 'undefined') return
  const state = currentState()
  const view = { ...state.view }
  if (value === undefined) delete view[key]
  else view[key] = value
  replaceCurrentState({ ...state, view })
}

// --- the application's own part (StudyApplication) ------------------------------------

export function readEntryMeta(): HistoryEntryMeta {
  return currentState().entry ?? {}
}

// The state a newly pushed entry starts with: its own meta and no view state.
export function pushedEntryState(meta: HistoryEntryMeta): HistoryEntryState {
  return { entry: meta }
}

// The current entry's state with its meta updated, keeping its view state and everything
// else already stored.
export function mergedEntryState(meta: HistoryEntryMeta): HistoryEntryState {
  const state = currentState()
  return { ...state, entry: { ...state.entry, ...meta } }
}

export function writeEntryMeta(meta: HistoryEntryMeta, url?: string) {
  if (typeof window === 'undefined') return
  replaceCurrentState(mergedEntryState(meta), url)
}
