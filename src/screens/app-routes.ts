// Hash-route contract for browser history: every place's essential location serializes
// into `#/view?params`, so back/forward steps through real transitions and reloading a URL
// lands on the same state. Hash routing keeps the local server's plain static-file serving
// working without any SPA fallback. Pure and dependency-free so the whole contract is
// unit-testable (tests/app-routes.test.mjs).
//
// What belongs in a route: the place, the thing selected in it, the ordered source being
// read or shown, and where the reader came from. Continuous view state (map cameras,
// scroll positions, open sections) lives in history.state, never in the URL.
//
// Old links keep working: parseAppRoute accepts the earlier route forms (#/graph, #/lists,
// #/list/<id>, atlas journey=/entity=/list=, reading journey=/stop=/list=, the retired note
// views) and maps each onto the current model or drops what no longer exists.

import { formatOriginLabel } from '../components/study/address-display.ts'

export type AppRouteView = 'reading' | 'atlas' | 'people' | 'lineage' | 'notes' | 'search' | 'library' | 'settings' | 'setup'

export const SETTINGS_TABS = ['storage', 'appearance', 'updates', 'devices', 'privacy', 'about'] as const
export type SettingsTab = typeof SETTINGS_TABS[number]

export function isSettingsTab(value: string | null | undefined): value is SettingsTab {
  return typeof value === 'string' && (SETTINGS_TABS as readonly string[]).includes(value)
}

// A Note shows its text (write) or its linked passages in order (read). Map and connections
// are reached from the note through Show on map and the people pages, never as note views.
export const NOTE_VIEWS = ['write', 'read'] as const
export type NoteView = typeof NOTE_VIEWS[number]

// An ordered list of located references the reader can step through in Reading (`in=`) or
// see in order on the map (`show=`). Never stored: each kind is derived from data the reader
// already has (a note's links, a folder's notes, search results, an entity's passages, the
// places of one passage).
export type SourceRef =
  | { kind: 'note'; noteId: string }
  | { kind: 'folder'; folderId: string }
  | { kind: 'search'; query: string }
  | { kind: 'entity'; entityId: string }
  | { kind: 'passage'; corpusId: string; address: string }

export type JourneyOrder = 'source' | 'time'

// What the atlas can be asked to show as it opens: one of its world layers, the ancient places of
// the installed gazetteer (drawn among the places, where and when they are known), the map art of
// the engraved world map, or the online live historical detail.
export const ATLAS_LAYER_REQUESTS = ['territories', 'settlements', 'landmarks', 'ancient-places', 'biomes', 'periodlanduse', 'activity', 'landuse', 'map-art', 'decorations', 'terrain', 'live'] as const
export type AtlasLayerRequest = typeof ATLAS_LAYER_REQUESTS[number]

export function isAtlasLayerRequest(value: string | null | undefined): value is AtlasLayerRequest {
  return typeof value === 'string' && (ATLAS_LAYER_REQUESTS as readonly string[]).includes(value)
}

export type LineageView = 'succession' | 'descent' | 'family'

export interface AppRoute {
  view: AppRouteView
  /** Lineage: the office shown, the way it is drawn, a span of years, and the person in the panel. */
  lineageOffice?: string
  lineageView?: LineageView
  lineageList?: boolean
  lineageFrom?: number
  lineageTo?: number
  lineagePerson?: string
  // Lineage: a house (dynasty) shown as a graph of its own.
  lineageHouse?: string
  /** Reading: canonical corpus + address (the selected verse, or the chapter when none is selected). */
  corpusId?: string
  // Names the book of a corpus of several Works when the route has no address to name it.
  workId?: string
  /** Reading: the home of all the books on this device, instead of a book. */
  readingHome?: boolean
  address?: string
  /** Reading: the end of a multi-unit selection when it differs from the start. */
  endAddress?: string
  /**
   * Reading: an edition to show as the first column when the book opens (`edition=`), with the
   * reader's other columns after it. A one-time request (the Library's Read on one edition):
   * Reading applies it, then names the place without it.
   */
  edition?: string
  /** Reading: the ordered source being stepped through (`in=`). Atlas: the source shown on the map (`show=`). */
  source?: SourceRef
  /** Reading: 1-based position of the current passage within `source`. */
  item?: number
  /** Serialized route of the place the reader came from (never itself carrying a `from`). */
  from?: string
  /** Human label of the origin, shown on the back chip ("Rivers of Eden", "Genesis 2:14"). */
  fromLabel?: string
  /** Atlas: the selected historical year (internal astronomical numbering, 0 = 1 BCE). */
  year?: number
  /** Atlas: local navigable grain when finer than a year. */
  grain?: 'year' | 'month' | 'day' | 'hour'
  /** Atlas: millisecond offset from 1 January of `year` while in fine grain. */
  offsetMs?: number
  /**
   * The selected thing, opaque to the router (`sel=`). Atlas: `<kind>:<world map feature id>`
   * for a map object ("realm:territory:1234", "city:settlement:rome") or `place:<atlas place id>`
   * for a place from a book. People connections: the selected node id.
   */
  selection?: string
  /**
   * Atlas: the name the selection was chosen by (`as=`), when it differs from what the map
   * calls it in that year: a city found in search under an older name ("Edo") is named so
   * on the map and its card. Only alongside `selection`.
   */
  selectionName?: string
  /**
   * Atlas with a source: the stop order the reader chose. Absent means the default: Time order
   * when every located stop has a real date, otherwise the source's own order.
   */
  order?: JourneyOrder
  /** Atlas with a source: 1-based selected stop. */
  stop?: number
  /** Atlas: active Reign Mode ruler QID (`reign=`) and optional office QID (`office=`). */
  reign?: string
  reignOffice?: string
  /** Atlas: the structured list instead of the map (`view=list`). */
  atlasMode?: 'list'
  /**
   * Atlas: a map layer to turn on and show as the atlas opens (`layer=`), one of
   * ATLAS_LAYER_REQUESTS. A one-time request (the Library's Show on atlas): the atlas applies
   * it to the reader's own layers, then names the place without it.
   */
  layer?: AtlasLayerRequest
  /** People: the person, group, or place whose page is open. */
  entityId?: string
  /** People: the connections view of `entityId`. */
  peopleView?: 'connections'
  /** Notes: the open Note and which of its views is showing (absent = write). */
  noteId?: string
  noteView?: NoteView
  /** Notes home: the folder being listed, or the highlights/archived shelf. */
  folderId?: string
  shelf?: 'highlights' | 'archived'
  /** Notes: a link to a retired Study List (#/list/<id>), resolved to its migrated Note. */
  legacyListId?: string
  /** Search: the query text, and the optional kind and book filters. People home: the book whose names the list opens on (`book=`), a one-time request like `edition=`. */
  query?: string
  kind?: 'entities' | 'map' | 'notes' | 'passages'
  book?: string
  /** Library: the "Get more" tab instead of "On this device". */
  libraryTab?: 'get'
  /** Library: one book or map to open, by resource id, wherever it is shelved. A one-time request like `edition=`. */
  libraryItem?: string
  /** Settings: which tab is active (absent = 'storage', the default Library & storage tab). */
  settingsTab?: SettingsTab
}

// --- sources --------------------------------------------------------------------------

export function serializeSource(source: SourceRef): string {
  switch (source.kind) {
    case 'note':
      return `note:${source.noteId}`
    case 'folder':
      return `folder:${source.folderId}`
    case 'search':
      return `search:${source.query}`
    case 'entity':
      return `entity:${source.entityId}`
    case 'passage':
      return `passage:${source.corpusId}:${source.address}`
  }
}

export function parseSource(value: string | null | undefined): SourceRef | undefined {
  if (!value) return undefined
  const colon = value.indexOf(':')
  if (colon <= 0) return undefined
  const kind = value.slice(0, colon)
  const rest = value.slice(colon + 1)
  if (rest.length === 0) return undefined
  switch (kind) {
    case 'note':
      return { kind: 'note', noteId: rest }
    case 'folder':
      return { kind: 'folder', folderId: rest }
    case 'search':
      return { kind: 'search', query: rest }
    case 'entity':
    // Earlier links named an entity's passages as `person:`.
    case 'person':
      return { kind: 'entity', entityId: rest }
    case 'passage': {
      const split = rest.indexOf(':')
      if (split <= 0 || split === rest.length - 1) return undefined
      return { kind: 'passage', corpusId: rest.slice(0, split), address: rest.slice(split + 1) }
    }
    default:
      return undefined
  }
}

export function sourcesEqual(left: SourceRef | undefined, right: SourceRef | undefined): boolean {
  if (!left || !right) return left === right
  return serializeSource(left) === serializeSource(right)
}

// --- origins --------------------------------------------------------------------------

// Writes `route`'s way back: the origin route serialized without its own origin (origins
// never nest), plus the label the back chip shows.
export function withOrigin(route: AppRoute, origin: AppRoute, label: string): AppRoute {
  return { ...route, from: serializeAppRoute({ ...origin, from: undefined, fromLabel: undefined }), fromLabel: formatOriginLabel(label) }
}

export function originOf(route: AppRoute): AppRoute | null {
  return route.from ? parseAppRoute(route.from) : null
}

export function withoutOrigin(route: AppRoute): AppRoute {
  const { from: _from, fromLabel: _fromLabel, ...rest } = route
  return rest
}

// --- serialize ------------------------------------------------------------------------

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString()
  return query.length > 0 ? `${path}?${query}` : path
}

function positiveInteger(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function setOrigin(params: URLSearchParams, route: AppRoute) {
  if (route.from) {
    params.set('from', route.from)
    if (route.fromLabel) params.set('fl', route.fromLabel)
  }
}

export function serializeAppRoute(route: AppRoute): string {
  const params = new URLSearchParams()
  switch (route.view) {
    case 'reading': {
      if (route.readingHome && !route.corpusId) params.set('home', '1')
      if (route.corpusId) params.set('corpus', route.corpusId)
      if (route.corpusId && route.workId && route.workId !== route.corpusId && !route.address) params.set('work', route.workId)
      if (route.corpusId && route.address) {
        params.set('at', route.address)
        if (route.endAddress && route.endAddress !== route.address) params.set('end', route.endAddress)
      }
      if (route.corpusId && route.edition) params.set('edition', route.edition)
      if (route.source) {
        params.set('in', serializeSource(route.source))
        if (positiveInteger(route.item)) params.set('item', String(route.item))
      }
      setOrigin(params, route)
      return withQuery('#/reading', params)
    }
    case 'atlas': {
      if (typeof route.year === 'number' && Number.isInteger(route.year)) params.set('year', String(route.year))
      if (route.grain && route.grain !== 'year') params.set('grain', route.grain)
      if (positiveInteger(route.offsetMs)) params.set('offset', String(route.offsetMs))
      if (route.source) {
        params.set('show', serializeSource(route.source))
        if (route.order === 'time') params.set('order', 'time')
        if (positiveInteger(route.stop)) params.set('stop', String(route.stop))
      }
      if (route.selection) params.set('sel', route.selection)
      if (route.selection && route.selectionName) params.set('as', route.selectionName)
      if (route.reign) {
        params.set('reign', route.reign)
        if (route.reignOffice) params.set('office', route.reignOffice)
      }
      if (route.atlasMode === 'list') params.set('view', 'list')
      if (route.layer) params.set('layer', route.layer)
      setOrigin(params, route)
      return withQuery('#/atlas', params)
    }
    case 'lineage': {
      if (route.lineageView === 'descent' || route.lineageView === 'family') params.set('view', route.lineageView)
      if (route.lineageList) params.set('list', '1')
      if (route.lineageFrom !== undefined) params.set('since', String(route.lineageFrom))
      if (route.lineageTo !== undefined) params.set('until', String(route.lineageTo))
      if (route.lineagePerson) params.set('person', route.lineagePerson)
      if (route.lineageHouse) params.set('house', route.lineageHouse)
      setOrigin(params, route)
      return withQuery(route.lineageOffice ? `#/lineage/${encodeURIComponent(route.lineageOffice)}` : '#/lineage', params)
    }
    case 'people': {
      if (!route.entityId) {
        if (route.book) params.set('book', route.book)
        setOrigin(params, route)
        return withQuery('#/people', params)
      }
      if (route.peopleView === 'connections' && route.selection) params.set('sel', route.selection)
      setOrigin(params, route)
      const base = `#/people/${encodeURIComponent(route.entityId)}`
      return withQuery(route.peopleView === 'connections' ? `${base}/connections` : base, params)
    }
    case 'notes': {
      if (!route.noteId) {
        if (route.legacyListId) params.set('list', route.legacyListId)
        else if (route.shelf) params.set('shelf', route.shelf)
        else if (route.folderId) params.set('folder', route.folderId)
        setOrigin(params, route)
        return withQuery('#/notes', params)
      }
      if (route.noteView === 'read') params.set('view', 'read')
      setOrigin(params, route)
      return withQuery(`#/note/${encodeURIComponent(route.noteId)}`, params)
    }
    case 'search': {
      if (route.query) params.set('q', route.query)
      if (route.kind) params.set('kind', route.kind)
      if (route.book) params.set('book', route.book)
      setOrigin(params, route)
      return withQuery('#/search', params)
    }
    case 'library':
      if (route.libraryTab === 'get') params.set('tab', 'get')
      if (route.libraryItem) params.set('item', route.libraryItem)
      setOrigin(params, route)
      return withQuery('#/library', params)
    case 'settings':
      if (route.settingsTab && route.settingsTab !== 'storage') params.set('tab', route.settingsTab)
      setOrigin(params, route)
      return withQuery('#/settings', params)
    case 'setup':
      return '#/setup'
  }
}

// --- parse ----------------------------------------------------------------------------

function readOrigin(params: URLSearchParams, route: AppRoute) {
  const from = params.get('from')
  // An origin must itself be a route; anything else is dropped rather than replayed.
  if (from && from.startsWith('#/') && parseAppRoute(from)) {
    route.from = from
    const label = params.get('fl')
    if (label) route.fromLabel = formatOriginLabel(label)
  }
}

function readPositiveInteger(params: URLSearchParams, key: string): number | undefined {
  const value = params.get(key)
  if (value === null) return undefined
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

// Parses a location hash back into a route. Unknown or empty paths return null (the caller
// falls back to its default); malformed parameter values are dropped rather than invented.
export function parseAppRoute(hash: string): AppRoute | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  const path = raw.startsWith('/') ? raw.slice(1) : raw
  if (path.length === 0) return null
  const queryIndex = path.indexOf('?')
  const segmentsPart = queryIndex === -1 ? path : path.slice(0, queryIndex)
  const params = new URLSearchParams(queryIndex === -1 ? '' : path.slice(queryIndex + 1))
  const segments = segmentsPart.split('/').filter((segment) => segment.length > 0).map((segment) => {
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  })
  const head = segments[0]
  const maxSegments: Readonly<Record<string, number>> = { lineage: 2, list: 2, note: 2, people: 3 }
  if (segments.length > (maxSegments[head] ?? 1)) return null
  switch (head) {
    case 'reading': {
      const route: AppRoute = { view: 'reading' }
      const corpusId = params.get('corpus')
      if (!corpusId && params.get('home') === '1') route.readingHome = true
      if (corpusId) {
        route.corpusId = corpusId
        const workId = params.get('work')
        if (workId) route.workId = workId
        const address = params.get('at')
        if (address) {
          route.address = address
          const end = params.get('end')
          if (end && end !== address) route.endAddress = end
        }
        const edition = params.get('edition')
        if (edition) route.edition = edition
      }
      const source = parseSource(params.get('in'))
      if (source) {
        route.source = source
        const item = readPositiveInteger(params, 'item')
        if (item) route.item = item
      }
      // Retired: journey=, stop= (authored journeys) and list= (Study Lists) are dropped.
      readOrigin(params, route)
      return route
    }
    case 'atlas': {
      const route: AppRoute = { view: 'atlas' }
      const year = params.get('year')
      if (year !== null) {
        const parsed = Number(year)
        if (Number.isInteger(parsed)) route.year = parsed
      }
      const grain = params.get('grain')
      if (grain === 'month' || grain === 'day' || grain === 'hour') route.grain = grain
      const offset = readPositiveInteger(params, 'offset')
      if (offset) route.offsetMs = offset
      let source = parseSource(params.get('show'))
      // Earlier atlas links: a Note over the map (list=note:<id>), an entity's places
      // (entity=<id>), a passage's places (corpus=&at=). A Study List id and journey= have
      // no current meaning and are dropped.
      if (!source) {
        const list = params.get('list')
        const entity = params.get('entity')
        const corpus = params.get('corpus')
        const at = params.get('at')
        if (list && list.startsWith('note:') && list.length > 'note:'.length) source = { kind: 'note', noteId: list.slice('note:'.length) }
        else if (entity) source = { kind: 'entity', entityId: entity }
        else if (corpus && at) source = { kind: 'passage', corpusId: corpus, address: at }
      }
      if (source) {
        route.source = source
        if (params.get('order') === 'time') route.order = 'time'
        const stop = readPositiveInteger(params, 'stop')
        if (stop) route.stop = stop
      }
      const selection = params.get('sel')
      if (selection) {
        route.selection = selection
        const name = params.get('as')?.trim()
        if (name) route.selectionName = name
      }
      const reign = params.get('reign')?.trim()
      if (reign) {
        route.reign = reign
        const reignOffice = params.get('office')?.trim()
        if (reignOffice) route.reignOffice = reignOffice
      }
      if (params.get('view') === 'list') route.atlasMode = 'list'
      const layer = params.get('layer')
      if (isAtlasLayerRequest(layer)) route.layer = layer
      readOrigin(params, route)
      return route
    }
    case 'lineage': {
      const route: AppRoute = { view: 'lineage' }
      if (segments[1]) route.lineageOffice = segments[1]
      const lView = params.get('view')
      if (lView === 'descent' || lView === 'family') route.lineageView = lView
      if (params.get('list') === '1') route.lineageList = true
      for (const [name, field] of [['since', 'lineageFrom'], ['until', 'lineageTo']] as const) {
        const year = Number(params.get(name) ?? '')
        if (params.get(name) && Number.isSafeInteger(year)) route[field] = year
      }
      const person = params.get('person')
      if (person) route.lineagePerson = person
      const house = params.get('house')
      if (house) route.lineageHouse = house
      readOrigin(params, route)
      return route
    }
    case 'people': {
      if (!segments[1]) {
        const home: AppRoute = { view: 'people' }
        const book = params.get('book')
        if (book) home.book = book
        readOrigin(params, home)
        return home
      }
      const route: AppRoute = { view: 'people', entityId: segments[1] }
      if (segments[2] === 'connections') {
        route.peopleView = 'connections'
        const selection = params.get('sel')
        if (selection) route.selection = selection
      } else if (segments[2]) {
        return null
      }
      readOrigin(params, route)
      return route
    }
    // Earlier Connections links: a focused node opens that page; a passage lookup or a bare
    // visit opens the People & places home.
    case 'graph': {
      const node = params.get('node')
      return node ? { view: 'people', entityId: node } : { view: 'people' }
    }
    case 'notes': {
      const route: AppRoute = { view: 'notes' }
      const legacyList = params.get('list')
      const shelf = params.get('shelf')
      const folder = params.get('folder')
      if (legacyList) route.legacyListId = legacyList
      else if (shelf === 'highlights' || shelf === 'archived') route.shelf = shelf
      else if (folder) route.folderId = folder
      readOrigin(params, route)
      return route
    }
    case 'note': {
      if (!segments[1]) return { view: 'notes' }
      const route: AppRoute = { view: 'notes', noteId: segments[1] }
      // The retired views (linked, map, time, connections, highlights) open the text.
      if (params.get('view') === 'read') route.noteView = 'read'
      readOrigin(params, route)
      return route
    }
    // Retired Study Lists: the overview opens Notes; a list opens the Note it became.
    case 'lists':
      return { view: 'notes' }
    case 'list':
      return segments[1] ? { view: 'notes', legacyListId: segments[1] } : { view: 'notes' }
    case 'search': {
      const route: AppRoute = { view: 'search' }
      const query = params.get('q')
      if (query) route.query = query
      const kind = params.get('kind')
      if (kind === 'entities' || kind === 'map' || kind === 'notes' || kind === 'passages') route.kind = kind
      const book = params.get('book')
      if (book) route.book = book
      readOrigin(params, route)
      return route
    }
    case 'library': {
      const route: AppRoute = params.get('tab') === 'get' ? { view: 'library', libraryTab: 'get' } : { view: 'library' }
      const item = params.get('item')
      if (item) route.libraryItem = item
      readOrigin(params, route)
      return route
    }
    case 'settings': {
      const route: AppRoute = { view: 'settings' }
      const tab = params.get('tab')
      if (isSettingsTab(tab) && tab !== 'storage') route.settingsTab = tab
      readOrigin(params, route)
      return route
    }
    case 'setup':
      return { view: 'setup' }
    default:
      return null
  }
}

export function routesEqual(left: AppRoute, right: AppRoute): boolean {
  return serializeAppRoute(left) === serializeAppRoute(right)
}

// True when the only difference between two same-view routes is a continuous control: the
// atlas year or the search query text. Those update the URL in place (so a reload keeps
// them) but never accumulate history entries.
export function isContinuousRouteChange(previous: AppRoute, next: AppRoute): boolean {
  if (previous.view !== next.view) return false
  if (next.view === 'atlas') {
    if (previous.grain !== next.grain) return false
    return !routesEqual(previous, next) && routesEqual(
      { ...previous, year: undefined, offsetMs: undefined },
      { ...next, year: undefined, offsetMs: undefined },
    )
  }
  if (next.view === 'search') return !routesEqual(previous, next) && routesEqual({ ...previous, query: undefined }, { ...next, query: undefined })
  return false
}

// The human-facing tail of a canonical address ("bible:osis:John.3.16" → "John.3.16"), used
// when a route restored from a URL needs a label before a place has resolved the real one.
export function addressDisplayLabel(address: string): string {
  const tail = address.split(':').pop()
  return tail && tail.length > 0 ? tail : address
}
