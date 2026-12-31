// Search contracts. The search indexes are a rebuildable projection over the installed
// books, their people and places, the installed world map, and the reader's Notes; they are
// never the source of truth and live in application data, not the portable library.

import type { Reference } from './corpus'
import type { AppendNoteItem, FeatureKind } from './notes'
import type { ObjectRef } from './object-ref'

// What a search answer says about the passage index behind it: 'ready' when complete,
// 'building' while a book is still being added (the answer then holds what is ready so far),
// 'error' when the last build failed. The status endpoint also reports 'empty' before the
// first build and 'stale' when an edition changed and the next search will rebuild.
export type IndexStatus = 'empty' | 'building' | 'ready' | 'stale' | 'error'

// One kind of result. A passage is one verse or line, whatever editions it matched in; a
// feature is a realm, country, city or landmark on the world map.
export type SearchResultKind = 'passage' | 'entity' | 'feature' | 'note'

// The `kind` filter a search can carry, in the route's own words (#/search?kind=…).
export type SearchKindFilter = 'entities' | 'map' | 'notes' | 'passages'

// What a search says about the world map: 'ready', 'building' while its names are being read
// (or the map itself is being prepared), 'unavailable' when no world map is installed, and
// 'error' when its names could not be read.
export type SearchMapStatus = 'ready' | 'building' | 'unavailable' | 'error'

export interface SearchOccurrence {
  // Offsets into the result's own `snippet`, so a highlight always lands on the matched
  // words, accent-folded matches included ("Treville" highlights "Tréville").
  start: number
  length: number
}

export interface SearchResult {
  kind: SearchResultKind
  // Stable across pages and editions: "passage:<corpus>:<address>", "entity:<id>",
  // "feature:<world map feature id>", "note:<id>".
  key: string
  // A passage's reference label ("Genesis 2:14"), a person's or place's name, the name a map
  // feature was found by ("Constantinople"), a note's title.
  title: string
  snippet: string
  occurrences: readonly SearchOccurrence[]
  score: number

  // A passage, and a Reading note saved before Notes that has not moved yet: where it opens
  // in Reading. A passage's reference names the edition its snippet comes from.
  reference?: Reference
  corpusId?: string
  workId?: string
  address?: string
  displayAddress?: string
  editionId?: string
  // Every edition the passage matched in, in the book's edition order (ids).
  editions?: readonly string[]
  // The installed book a passage, person or place belongs to ("Bible", "The Three Musketeers").
  bookLabel?: string

  // A person, place or map feature whose name (or another name of it) is exactly what was
  // typed: the field and the results page put an exact map name ahead of loose book matches.
  exactName?: boolean

  // A person, group or place.
  entityId?: string
  entityKind?: string
  // "Place · 12 passages"
  detail?: string
  passageCount?: number | null
  // Where the books first mention them ("Genesis 11:26").
  firstPassage?: string | null

  // A realm, country, city or landmark on the world map. It opens the atlas at `year` (null
  // keeps the reader's year: an undated place) with `featureKind:featureId` selected, under
  // `title`. `detail` reads "City · Turkey · name used 330 CE – 1922 CE · now Istanbul";
  // `kindLabel`, `place` (where it is today) and `timeLabel` are its parts, `presentName`
  // names a city shown under an older name ("Istanbul"), `matchedName` the other name it was
  // found by when that is not the name it is shown under ("Leningrad" for Saint Petersburg,
  // "Persian Empire" for the Achaemenid Empire), and `ruledFrom` the city a realm was found
  // through as its capital ("Constantinople" for the Ottoman Empire) with `capitalYears`, the
  // years it was ("1453 CE – 1922 CE"; null when they are all the realm's own).
  featureId?: string
  featureKind?: FeatureKind
  kindLabel?: string
  timeLabel?: string | null
  place?: string | null
  presentName?: string | null
  matchedName?: string | null
  ruledFrom?: string | null
  capitalYears?: string | null
  year?: number | null
  startYear?: number | null
  endYear?: number | null

  // A note. A note result without `noteId` is a per-verse Reading note from before Notes
  // existed (`readingNote`); it opens Reading at its `reference`.
  noteId?: string
  readingNote?: boolean
  folder?: string | null
  tags?: readonly string[]
  archived?: boolean
  updatedAt?: string
}

// One installed book with passages that match, for the "Book" menu. Counts are taken before
// any book filter, so every book there is to choose stays listed.
export interface SearchBookOption {
  id: string
  label: string
  count: number
}

export interface SearchCounts {
  entities: number
  // Realms, countries, cities and landmarks on the world map.
  map: number
  notes: number
  passages: number
}

export interface SearchResponse {
  query: string
  indexStatus: IndexStatus
  // While a build runs: the book being added, or null when the build has no single book.
  building: { bookLabel: string | null } | null
  mapStatus: SearchMapStatus
  // Every result after the kind and book filters; results page over this list.
  total: number
  // Per kind, before the kind filter, so every kind chip can show what it holds.
  counts: SearchCounts
  books: readonly SearchBookOption[]
  results: readonly SearchResult[]
}

export interface SearchRequest {
  text: string
  kind?: SearchKindFilter
  // An installed book's title or id ("The Three Musketeers").
  book?: string
  // Includes archived notes.
  archived?: boolean
  offset?: number
  limit?: number
}

// GET /api/search/status: the passage index's state without starting a build.
export interface SearchStatus {
  indexStatus: IndexStatus
  documentCount: number
  corpusCoverage: readonly { corpusId: string; editionId: string }[]
  libraryEpoch: number
  builtAt: string | null
  building: { bookLabel: string | null } | null
  mapStatus?: SearchMapStatus
}

// Mirrors server/search/search-service.mjs's suggest() contract exactly (kind priority order
// field > reference > book > entity > token, capped at 10, deterministic).
export type SearchSuggestionKind = 'field' | 'reference' | 'book' | 'entity' | 'token'

export interface SearchSuggestion {
  kind: SearchSuggestionKind
  value: string
  label: string
  detail?: string
}

export interface SearchSuggestResponse {
  suggestions: readonly SearchSuggestion[]
}

// The complete `field:value` restriction grammar GET /api/search recognizes -- a literal
// copy of server/search/query-parser.mjs's KNOWN_FIELDS Set, in the same declaration order.
// A Vite-bundled client module cannot import that Node-only server module directly (this
// project's tsconfig.json scopes the TS project to src/ and disables allowJs), so this
// constant is asserted character-for-character against KNOWN_FIELDS by
// tests/search-suggest.test.mjs instead -- the one place these two lists are allowed to be
// two separate literals rather than one shared import.
export const SEARCH_QUERY_FIELDS = ['note', 'folder', 'tag', 'book', 'edition', 'entity', 'address'] as const

// The thing a result opens, for the shell's openObject: a passage or an older Reading note
// opens Reading at its verse, a person or place their page, a map feature the atlas at its
// year with it selected, a note the note.
export function searchResultObject(result: SearchResult): ObjectRef | null {
  if (result.kind === 'entity') return result.entityId ? { kind: 'entity', entityId: result.entityId } : null
  if (result.kind === 'feature') {
    if (!result.featureId || !result.featureKind) return null
    const ref: ObjectRef = { kind: 'feature', featureKind: result.featureKind, featureId: result.featureId, label: result.title }
    return typeof result.year === 'number' ? { ...ref, year: result.year } : ref
  }
  if (result.kind === 'note' && result.noteId) return { kind: 'note', noteId: result.noteId }
  const corpusId = result.reference?.corpusId ?? result.corpusId
  const start = result.reference?.start ?? result.address
  if (!corpusId || !start) return null
  return { kind: 'passage', corpusId, start, end: result.reference?.end ?? start }
}

// The line "Add to note" writes for a result: a passage as its reference chip (recording
// the edition the reader saw), a person or place as their chip, a note as a link to it.
export function searchResultNoteItem(result: SearchResult): AppendNoteItem | null {
  if (result.kind === 'entity') {
    return result.entityId ? { target: { kind: 'entity', entityId: result.entityId }, label: result.title } : null
  }
  if (result.kind === 'note' && result.noteId) {
    return { target: { kind: 'note', noteId: result.noteId }, label: result.title }
  }
  const corpusId = result.reference?.corpusId ?? result.corpusId
  const start = result.reference?.start ?? result.address
  if (!corpusId || !start) return null
  const editionId = result.reference?.editionId ?? result.editionId
  return {
    target: {
      kind: 'reference',
      corpusId,
      workId: result.reference?.workId ?? result.workId ?? corpusId,
      start,
      end: result.reference?.end ?? start,
      ...(editionId ? { capturedFrom: { editionId } } : {}),
    },
    label: result.displayAddress ?? result.title,
  }
}

// The heading a set of results is written under in a note: "Eden — search results".
export function searchResultsHeading(query: string): string {
  return `${query.trim()} — search results`
}
