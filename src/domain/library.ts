// Portable-library domain contracts (spec 8.1, 8.3, 12). The library holds user-authored
// work — study lists, notes, saved views, and the preferences needed to restore the
// workspace — and is stored separately from downloaded resources and search indexes.

import type { Reference } from './corpus'

export const LIBRARY_FORMAT = 'memex-study-library'

export type StudyListMode = 'manual' | 'generated' | 'live'
export type StudyListOrdering = 'input' | 'canonical' | 'event-time' | 'composition-time' | 'spatial'

export interface StudyListEntry {
  id: string
  reference: Reference
  note: string | null
  noteFileId: string | null
  tags: readonly string[]
  addedAt: string
  why?: string
  // Every edition this passage matched in when the entry was saved from a search (one
  // deduped entry per passage, editions as chips). Absent on manual entries.
  editions?: readonly string[]
}

export interface StudyList {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  source: string
  mode: StudyListMode
  ordering: StudyListOrdering
  query: StudyListQuery | null
  note: string | null
  entries: readonly StudyListEntry[]
  archived?: boolean
  frozenFrom?: string
  availableViews?: readonly string[]
}

export interface StudyListQuery {
  predicates: readonly string[]
  ordering: StudyListOrdering
  sourceCoverage: readonly string[]
  text?: string
  filters?: Readonly<Record<string, readonly string[]>>
}

export interface StudyListSummary {
  id: string
  title: string
  mode: StudyListMode
  updatedAt: string
  entryCount: number
  corpusIds: readonly string[]
  // Each entry's corpus + canonical start address (server/library-store.mjs listLists), so
  // overview surfaces can resolve place/date anchors for a list without fetching it in full.
  // Optional: older callers and tests that build summaries without it stay valid.
  entryReferences?: readonly { corpusId: string; workId?: string; address: string }[]
  archived: boolean
  availableViews: readonly string[]
}

export interface NoteFile {
  id: string
  markdown: string
  updatedAt: string
  links?: readonly Reference[]
}

export interface NoteSaveResult {
  ok: boolean
  code?: 'version-conflict' | 'invalid-shape' | 'save-failure'
  note?: NoteFile
  current?: NoteFile
}

export interface ReadingState {
  corpusId: string | null
  // The book being read; older saved states name only their corpus, which is then the book.
  workId?: string | null
  editions: readonly string[]
  address: string | null
  baseEdition: string | null
  selection: { anchor: string; focus: string } | null
  scrollSync: boolean
  readingMode: 'continuous' | 'paged'
  // Whether installed entity spans render as interactive marks in the text. Absent (older
  // saved states) means on.
  entityMarks?: boolean
  // Each book remembers its own edition choice (mockup 18), keyed "corpusId:bookId";
  // a book never opened before gets the two-edition default. Absent in older states.
  editionsByBook?: Readonly<Record<string, readonly string[]>>
  inspector: {
    tab: 'note' | 'references' | 'entities' | 'provenance'
    noteId: string | null
  }
}

export interface SavedView {
  id: string
  label: string
  projection: 'reading' | 'list' | 'map' | 'timeline' | 'graph'
  state: Record<string, unknown>
}

export interface LibraryPreferences {
  readingState: ReadingState | null
}

export interface Library {
  format: typeof LIBRARY_FORMAT
  version: number
  id: string
  displayName: string
  preferences: LibraryPreferences
  installedResourceRequirements: readonly string[]
  lists: readonly string[]
  savedViews: readonly SavedView[]
}

export interface SaveResult {
  ok: boolean
  code?: 'save-failure' | 'version-conflict' | 'invalid-shape'
  message?: string
}
