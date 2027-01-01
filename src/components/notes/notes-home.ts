// The pure decisions behind the Notes place: which notes a folder shows and in what order,
// what "Filter notes" matches, what a folder is called, which of a note's links Read stacks
// (and the position Reading steps to for each), whether anything in a note can be shown on
// the map, and how a note's origin is told. Kept free of React and the browser so it can be
// tested directly (tests/notes-home.test.mjs).

import type { NoteCollection, NoteOrigin, NoteSummary, NoteTarget, ResolvedNoteLink } from '../../domain/notes'
import { targetKey } from '../../domain/notes'

// --- folders -------------------------------------------------------------------------------

// What the list column shows: every note, one folder (with its smaller folders), the notes in
// no folder, the archived notes, or the highlights.
export type NotesShelf =
  | { kind: 'all' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'no-folder' }
  | { kind: 'archived' }
  | { kind: 'highlights' }

// "No folder" in a link (`#/notes?folder=none`). Folder ids are ULIDs, so this never collides.
export const NO_FOLDER_ID = 'none'

export function shelfFromRoute(route: { folderId?: string; shelf?: 'highlights' | 'archived' }): NotesShelf {
  if (route.shelf === 'highlights') return { kind: 'highlights' }
  if (route.shelf === 'archived') return { kind: 'archived' }
  if (route.folderId === NO_FOLDER_ID) return { kind: 'no-folder' }
  if (route.folderId) return { kind: 'folder', folderId: route.folderId }
  return { kind: 'all' }
}

export function shelfRouteFields(shelf: NotesShelf): { folderId?: string; shelf?: 'highlights' | 'archived' } {
  switch (shelf.kind) {
    case 'folder': return { folderId: shelf.folderId }
    case 'no-folder': return { folderId: NO_FOLDER_ID }
    case 'archived': return { shelf: 'archived' }
    case 'highlights': return { shelf: 'highlights' }
    default: return {}
  }
}

export function sameShelf(left: NotesShelf, right: NotesShelf): boolean {
  return left.kind === right.kind && (left.kind !== 'folder' || (right.kind === 'folder' && left.folderId === right.folderId))
}

// Folders the reader still uses, as the picker lists them: each top-level folder followed by
// its smaller folders (one level of nesting), each level by its own order.
export function folderTree(folders: readonly NoteCollection[]): { folder: NoteCollection; depth: 0 | 1 }[] {
  const active = folders.filter((folder) => !folder.archived)
  const byOrder = (left: NoteCollection, right: NoteCollection) => left.sortKey.localeCompare(right.sortKey) || left.title.localeCompare(right.title)
  const rows: { folder: NoteCollection; depth: 0 | 1 }[] = []
  for (const root of active.filter((folder) => folder.parentId === null).sort(byOrder)) {
    rows.push({ folder: root, depth: 0 })
    for (const child of active.filter((folder) => folder.parentId === root.id).sort(byOrder)) rows.push({ folder: child, depth: 1 })
  }
  return rows
}

// "Genesis class", or "Genesis class / Week 2" for a smaller folder; "No folder" when the note
// is in none (or in one that is gone).
export function folderLabel(folders: readonly NoteCollection[], folderId: string | null): string {
  const folder = folderId ? folders.find((candidate) => candidate.id === folderId) : undefined
  if (!folder) return 'No folder'
  const parent = folder.parentId ? folders.find((candidate) => candidate.id === folder.parentId) : undefined
  return parent ? `${parent.title} / ${folder.title}` : folder.title
}

export function shelfTitle(shelf: NotesShelf, folders: readonly NoteCollection[]): string {
  switch (shelf.kind) {
    case 'folder': return folders.find((folder) => folder.id === shelf.folderId)?.title ?? 'Folder'
    case 'no-folder': return 'No folder'
    case 'archived': return 'Archived'
    case 'highlights': return 'Highlights'
    default: return 'All notes'
  }
}

// The notes a shelf lists. A folder includes the notes in its smaller folders; archived
// notes appear only under Archived.
export function shelfNotes(notes: readonly NoteSummary[], folders: readonly NoteCollection[], shelf: NotesShelf): NoteSummary[] {
  if (shelf.kind === 'archived') return notes.filter((note) => note.archived)
  const active = notes.filter((note) => !note.archived)
  if (shelf.kind === 'no-folder') {
    const known = new Set(folders.map((folder) => folder.id))
    return active.filter((note) => note.collectionId === null || !known.has(note.collectionId))
  }
  if (shelf.kind === 'folder') {
    const ids = new Set([shelf.folderId, ...folders.filter((folder) => folder.parentId === shelf.folderId).map((folder) => folder.id)])
    return active.filter((note) => note.collectionId !== null && ids.has(note.collectionId))
  }
  return active
}

// --- order and filter ---------------------------------------------------------------------

export type NoteSortOrder = 'updated' | 'created' | 'title'

export const NOTE_SORT_LABELS: Record<NoteSortOrder, string> = { updated: 'Last changed', created: 'Newest', title: 'Title' }

// Pinned notes float to the top; within each part the chosen order decides.
export function sortNotes(notes: readonly NoteSummary[], order: NoteSortOrder): NoteSummary[] {
  const untitled = (note: NoteSummary) => note.title.trim() || 'Untitled note'
  return [...notes].sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    if (order === 'title') return untitled(left).localeCompare(untitled(right)) || left.id.localeCompare(right.id)
    const key = order === 'created' ? 'createdAt' : 'updatedAt'
    return right[key].localeCompare(left[key]) || left.id.localeCompare(right.id)
  })
}

function folded(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
}

// "Filter notes" matches every typed word somewhere in the title, the excerpt, or a tag.
// (The full text is searched on the server as well; see NotesWorkspace.)
export function noteMatchesFilter(note: NoteSummary, filter: string): boolean {
  const words = folded(filter).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = folded([note.title, note.excerpt, ...note.tags].join('\n'))
  return words.every((word) => haystack.includes(word))
}

// Every tag in use, once, in alphabetical order.
export function tagsInUse(notes: readonly NoteSummary[]): string[] {
  const seen = new Map<string, string>()
  for (const note of notes) {
    for (const tag of note.tags) {
      const key = folded(tag)
      if (!seen.has(key)) seen.set(key, tag)
    }
  }
  return [...seen.values()].sort((left, right) => left.localeCompare(right))
}

export function hasTag(note: NoteSummary, tag: string): boolean {
  const wanted = folded(tag)
  return note.tags.some((candidate) => folded(candidate) === wanted)
}

// --- a note's links --------------------------------------------------------------------------

export interface ReadEntry {
  key: string
  // The 1-based position Reading steps to for this entry: it counts the note's passages and
  // highlights in text order, exactly as the ordered source does (src/resources/
  // source-references.ts, readableItems), repeats included.
  item: number
  link: ResolvedNoteLink
}

// What Read stacks: the note's passages and highlights in text order, each once.
export function readEntries(links: readonly ResolvedNoteLink[]): ReadEntry[] {
  const entries: ReadEntry[] = []
  const seen = new Set<string>()
  let item = 0
  for (const link of links) {
    const readable = link.target.kind === 'reference' || (link.target.kind === 'highlight' && link.highlight !== undefined)
    if (!readable) continue
    item += 1
    const key = targetKey(link.target)
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({ key, item, link })
  }
  return entries
}

// Show on map has something to show when the note links a passage, a highlight, a place, or
// a map object. A link whose kind is not known yet (a name before the note's links have
// loaded) does not count.
export function noteHasPlaceOnMap(links: readonly { target: NoteTarget; entityKind?: string }[]): boolean {
  return links.some((link) => link.target.kind === 'reference'
    || link.target.kind === 'highlight'
    || link.target.kind === 'feature'
    || (link.target.kind === 'entity' && link.entityKind === 'place'))
}

export const NOTHING_ON_MAP_REASON = 'Nothing in this note has a place on the map yet'

// --- where a note came from ----------------------------------------------------------------

const SURFACE_NAMES: Record<Extract<NoteOrigin, { kind: 'context' }>['surface'], string> = {
  reading: 'Reading',
  atlas: 'the Atlas',
  connections: 'People & places',
  search: 'Search',
  library: 'the Library',
  notes: 'Notes',
}

// Consistent count line above the Notes list so an open unsaved draft row never sits beneath "0 notes".
export function notesCountLabel(savedCount: number, hasVisibleDraft: boolean): string {
  const safeCount = Math.max(0, Math.floor(savedCount))
  if (hasVisibleDraft) {
    if (safeCount === 0) return '1 draft'
    return `${safeCount.toLocaleString('en-US')} note${safeCount === 1 ? '' : 's'} · 1 draft`
  }
  return `${safeCount.toLocaleString('en-US')} note${safeCount === 1 ? '' : 's'}`
}

// The lines of ⋯ Details: where the note came from, in plain words. `formatDate` turns an
// ISO time into the reader's date.
export function originLines(origin: NoteOrigin | null, createdAt: string, formatDate: (iso: string) => string): string[] {
  const lines: string[] = []
  if (origin?.kind === 'search') {
    const count = origin.resultCount.toLocaleString('en-US')
    lines.push(`Saved from a search for “${origin.query}” on ${formatDate(origin.capturedAt)}, when it found ${count} result${origin.resultCount === 1 ? '' : 's'}.`)
  } else if (origin?.kind === 'context') {
    lines.push(`Started from ${SURFACE_NAMES[origin.surface]} on ${formatDate(origin.capturedAt)}.`)
  } else {
    lines.push(`Started on ${formatDate(createdAt)}.`)
  }
  return lines
}
