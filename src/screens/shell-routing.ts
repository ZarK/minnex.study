// The shell's routing decisions, free of React and the browser so they are unit-testable
// (tests/shell-routing.test.mjs). StudyApplication wires them to history and storage.
//
//   rail          what a rail item opens: the place's own last state, never the context it
//                 was opened with; on the place already, its home
//   way back      whether the back chip can step back in history or must open the origin
//   stepping      the neighbour of the current item in an ordered source
//   last routes   each place's last route, remembered per device for the next visit and the
//                 next launch
//   titles        the human label of a route before a place has named it

import type { AppRoute, AppRouteView } from './app-routes'

export const PLACE_TITLES: Readonly<Record<AppRouteView, string>> = {
  reading: 'Reading',
  atlas: 'Atlas',
  people: 'People & places',
  lineage: 'Lineage',
  notes: 'Notes',
  search: 'Search',
  library: 'Library',
  settings: 'Settings',
  setup: 'Welcome',
}

const PLACES: readonly AppRouteView[] = ['reading', 'atlas', 'people', 'lineage', 'notes', 'search', 'library', 'settings', 'setup']

function isPlace(value: unknown): value is AppRouteView {
  return typeof value === 'string' && (PLACES as readonly string[]).includes(value)
}

// --- the rail ---------------------------------------------------------------------------

// A route without what it was opened with: the way back, the ordered source Reading steps
// through, and the source, stop, order and selection shown over the map. What remains is the
// place's own state: the book and verse, the year, the open note, the person.
export function withoutContext(route: AppRoute): AppRoute {
  const { from: _from, fromLabel: _fromLabel, ...rest } = route
  if (rest.view === 'reading') {
    const { source: _source, item: _item, ...reading } = rest
    return reading
  }
  if (rest.view === 'atlas') {
    // The atlas opens with no overlay and nothing selected.
    const { source: _source, stop: _stop, order: _order, selection: _selection, reign: _reign, reignOffice: _reignOffice, ...atlas } = rest
    return atlas
  }
  return rest
}

// A place's home: the list a reader browses from. Reading's home lists the installed books; the Atlas
// has no separate home, so its home is its own state without context.
export function placeHome(route: AppRoute): AppRoute {
  switch (route.view) {
    case 'people':
      return { view: 'people' }
    case 'lineage':
      return { view: 'lineage' }
    case 'notes':
      return { view: 'notes' }
    case 'library':
      return { view: 'library' }
    case 'settings':
      return { view: 'settings' }
    case 'setup':
      return { view: 'setup' }
    // Reading's home lists every book; from inside a book the rail goes there.
    case 'reading':
      return { view: 'reading', readingHome: true }
    default:
      return withoutContext(route)
  }
}

// What a rail item opens. From another place: that place's last route without its context,
// or the bare place on a first visit. On the place already: its home, so the rail item is a
// dependable way back to the list of people, the list of notes, a clean map.
export function railRoute(place: AppRouteView, current: AppRoute, remembered: AppRoute | null): AppRoute {
  if (current.view === place) return placeHome(current)
  return withoutContext(remembered && remembered.view === place ? remembered : { view: place })
}

// --- the way back -----------------------------------------------------------------------

// The back chip returns to the origin. When the entry just behind this one in history is the
// origin, stepping back is exact and keeps history clean (the chip and browser Back agree);
// otherwise (a reload of a pasted link, an origin reached by other means) the origin opens as
// a new entry. Both keys are routes serialized without their own origin.
export function backAction(from: string | undefined, previousEntry: string | undefined): 'history-back' | 'open-origin' | 'none' {
  if (!from) return 'none'
  return previousEntry !== undefined && previousEntry === from ? 'history-back' : 'open-origin'
}

// --- stepping through an ordered source -------------------------------------------------

// The 1-based neighbour of `index` among `total` items, or null at either end.
export function stepTarget(index: number, total: number, direction: -1 | 1): number | null {
  const next = index + direction
  return next >= 1 && next <= total ? next : null
}

// The 1-based position of the current passage in the source's readable items. A route that
// names its item keeps it while it is in range; one that does not (a passage opened from a
// list that did not count) is found by its address. Null when the passage is not in the list.
export function resolveItemIndex(
  item: number | undefined,
  items: readonly { corpusId: string; start: string }[],
  at?: { corpusId: string; address: string },
): number | null {
  if (typeof item === 'number' && Number.isInteger(item) && item >= 1 && item <= items.length) return item
  if (!at) return null
  const index = items.findIndex((candidate) => candidate.corpusId === at.corpusId && candidate.start === at.address)
  return index >= 0 ? index + 1 : null
}

// --- last routes ------------------------------------------------------------------------

export const LAST_ROUTES_STORAGE_KEY = 'memex-study-last-routes'

// Each place's last route as a hash, and the place the reader was last in.
export interface RememberedRoutes {
  place: AppRouteView | null
  routes: Partial<Record<AppRouteView, string>>
}

export const NO_REMEMBERED_ROUTES: RememberedRoutes = { place: null, routes: {} }

// Reads what storage held. Anything unreadable is forgotten rather than half-trusted: the
// worst case is a first-visit landing.
export function parseRememberedRoutes(text: string | null): RememberedRoutes {
  if (!text) return NO_REMEMBERED_ROUTES
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== 'object') return NO_REMEMBERED_ROUTES
    const record = value as { place?: unknown; routes?: unknown }
    const routes: Partial<Record<AppRouteView, string>> = {}
    if (record.routes !== null && typeof record.routes === 'object') {
      for (const [place, hash] of Object.entries(record.routes as Record<string, unknown>)) {
        if (isPlace(place) && typeof hash === 'string' && hash.startsWith('#/')) routes[place] = hash
      }
    }
    return { place: isPlace(record.place) ? record.place : null, routes }
  } catch {
    return NO_REMEMBERED_ROUTES
  }
}

export function rememberRoute(store: RememberedRoutes, place: AppRouteView, hash: string): RememberedRoutes {
  if (store.place === place && store.routes[place] === hash) return store
  return { place, routes: { ...store.routes, [place]: hash } }
}

export function serializeRememberedRoutes(store: RememberedRoutes): string {
  return JSON.stringify(store)
}

// --- titles -----------------------------------------------------------------------------

export interface RouteTitleFormatters {
  // "bible:osis:Gen.2.14" → "Genesis 2:14"
  passage: (address: string) => string
  // 48 → "48 CE"
  year: (year: number) => string
}

// The label a route carries until its place names it: a passage's friendly reference, the
// year on the map, a search's query, otherwise the place's name. A note's title and a
// person's name need a lookup, so they start as the place's name.
export function fallbackRouteTitle(route: AppRoute, format: RouteTitleFormatters): string {
  switch (route.view) {
    case 'reading':
      return route.address ? format.passage(route.address) : PLACE_TITLES.reading
    case 'atlas':
      return typeof route.year === 'number' ? `Map · ${format.year(route.year)}` : PLACE_TITLES.atlas
    case 'search':
      return route.query ? `Search: ${route.query}` : PLACE_TITLES.search
    case 'notes':
      return route.noteId ? 'Note' : PLACE_TITLES.notes
    default:
      return PLACE_TITLES[route.view]
  }
}

// --- the search shortcut ----------------------------------------------------------------

// Ctrl/Cmd+K opens the search field from anywhere; "/" does too, unless the reader is typing.
export function isSearchShortcut(key: string, modifiers: { alt: boolean; ctrl: boolean; meta: boolean }, typing: boolean): boolean {
  if (modifiers.alt) return false
  if (modifiers.ctrl || modifiers.meta) return key.toLowerCase() === 'k'
  return key === '/' && !typing
}
