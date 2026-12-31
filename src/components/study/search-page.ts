// The words and choices of the search results page (src/screens/SearchWorkspace.tsx), free
// of React so they are unit-tested (tests/search-page.test.mjs): the count line under the
// query, which kind chips and book menu to offer, the way back from a filter that found
// nothing, the "Add to note" wording for the whole set, a passage's meta line, the
// highlighted parts of a snippet, and which result a passage is in the ordered set Reading
// steps through.

import type { SearchBookOption, SearchCounts, SearchKindFilter, SearchOccurrence } from '../../domain/search'
import { CAPTURE_SET_LIMIT, addToNoteLabel, cappedSetHeading, searchResultsHeading } from '../notes/capture'

// The People & places, On the map and Notes groups show this many before "See all".
export const SEARCH_GROUP_LIMIT = 3
// Results per page; "Show more" (or scrolling to the end) loads the next page.
export const SEARCH_PAGE_SIZE = 40
// The most results one restored page asks for at once (the server's own page cap).
export const SEARCH_RESTORE_LIMIT = 500

function formatCount(count: number): string {
  return count.toLocaleString('en-US')
}

function counted(count: number, singular: string, plural: string): string {
  return `${formatCount(count)} ${count === 1 ? singular : plural}`
}

// An answer that says nothing about the map has nothing on it.
function mapCount(counts: SearchCounts): number {
  return counts.map ?? 0
}

export function searchResultCount(counts: SearchCounts): number {
  return counts.entities + mapCount(counts) + counts.notes + counts.passages
}

// "2 people & places · 3 on the map · 1 note · 47 passages": every kind that matched, in the
// page's order.
export function searchCountLine(counts: SearchCounts): string {
  const parts: string[] = []
  if (counts.entities > 0) parts.push(counted(counts.entities, 'person or place', 'people & places'))
  if (mapCount(counts) > 0) parts.push(`${formatCount(mapCount(counts))} on the map`)
  if (counts.notes > 0) parts.push(counted(counts.notes, 'note', 'notes'))
  if (counts.passages > 0) parts.push(counted(counts.passages, 'passage', 'passages'))
  return parts.length > 0 ? parts.join(' · ') : 'No results'
}

export type SearchKindChoice = SearchKindFilter | 'all'

export interface SearchKindChip {
  value: SearchKindChoice
  label: string
}

const KIND_LABELS: Readonly<Record<SearchKindFilter, string>> = {
  entities: 'People & places',
  map: 'On the map',
  notes: 'Notes',
  passages: 'Passages',
}

const KIND_ORDER: readonly SearchKindFilter[] = ['entities', 'map', 'notes', 'passages']

// The chip row: All, then only the kinds that matched (and the chosen kind, even when it
// matched nothing, so the reader sees what is chosen). With fewer than two kinds there is
// nothing to choose between and the row is left out.
export function searchKindChips(counts: SearchCounts, active: SearchKindFilter | undefined): readonly SearchKindChip[] {
  const kinds = KIND_ORDER.filter((kind) => (counts[kind] ?? 0) > 0 || kind === active)
  if (kinds.length < 2 && active === undefined) return []
  return [{ value: 'all', label: 'All' }, ...kinds.map((kind) => ({ value: kind, label: KIND_LABELS[kind] }))]
}

// The installed book a route's `book` names, by id or by title, among the books that matched.
export function resolveSearchBook(books: readonly SearchBookOption[], book: string | undefined): SearchBookOption | null {
  const wanted = book?.trim().toLocaleLowerCase()
  if (!wanted) return null
  return books.find((option) => option.id.toLocaleLowerCase() === wanted || option.label.toLocaleLowerCase() === wanted) ?? null
}

// "Book: All ▾" only when more than one book matched, or a book is already chosen (so it can
// be set back to all).
export function showSearchBookMenu(books: readonly SearchBookOption[], book: string | undefined): boolean {
  return books.length > 1 || Boolean(book?.trim())
}

export interface SearchRecovery {
  headline: string
  // What still matches without the filter: "47 passages match without this filter".
  line: string
  action: { label: string; kind: SearchKindChoice }
}

const EMPTY_HEADLINES: Readonly<Record<SearchKindFilter, string>> = {
  entities: 'No people or places match',
  map: 'Nothing on the map matches',
  notes: 'No notes match',
  passages: 'No passages match',
}

const SHOW_LABELS: Readonly<Record<SearchKindFilter, string>> = {
  entities: 'Show people & places',
  map: 'Show places on the map',
  notes: 'Show notes',
  passages: 'Show passages',
}

const MATCH_WORDS: Readonly<Record<SearchKindFilter, [string, string]>> = {
  entities: ['person or place matches', 'people & places match'],
  map: ['place on the map matches', 'places on the map match'],
  notes: ['note matches', 'notes match'],
  passages: ['passage matches', 'passages match'],
}

// A kind chip that found nothing says so, says what does match without it (passages first,
// the usual bulk of a search), and offers the one way back. Null when the chosen kind has
// results, or when nothing matches at all (that is "No results", not a filter problem).
export function searchFilterRecovery(kind: SearchKindFilter | undefined, counts: SearchCounts): SearchRecovery | null {
  if (kind === undefined || (counts[kind] ?? 0) > 0) return null
  const other = (['passages', 'entities', 'map', 'notes'] as const).find((candidate) => candidate !== kind && (counts[candidate] ?? 0) > 0)
  if (!other) return null
  const [singular, plural] = MATCH_WORDS[other]
  return {
    headline: EMPTY_HEADLINES[kind],
    line: `${formatCount(counts[other] ?? 0)} ${counts[other] === 1 ? singular : plural} without this filter`,
    action: { label: SHOW_LABELS[other], kind: other },
  }
}

// "Showing 40 of 1,042 passages" while more are still to load; nothing once every one is on
// screen (the count line already says how many there are).
export function searchShownLine(shown: number, total: number, plural = 'passages'): string | null {
  if (shown >= total) return null
  return `Showing ${formatCount(shown)} of ${formatCount(total)} ${plural}`
}

// "Add 47 passages to a note". A set larger than one capture says that only its first part is
// saved ("Save to note (200)"); the note's heading says "first 200 of 1,042".
export function searchCaptureLabel(passageCount: number): string {
  if (passageCount > CAPTURE_SET_LIMIT) return `Save to note (${formatCount(CAPTURE_SET_LIMIT)})`
  return addToNoteLabel(passageCount)
}

// The heading the set is written under: "Eden — search results", "garden in Odyssey — search
// results" with a book chosen, and "· first 200 of 1,042" when the set was cut.
export function searchCaptureHeading(query: string, passageCount: number, bookLabel?: string): string {
  const subject = bookLabel ? `${query.trim()} in ${bookLabel}` : query
  return cappedSetHeading(searchResultsHeading(subject), Math.min(passageCount, CAPTURE_SET_LIMIT), passageCount)
}

// A passage's meta line: its book when the results span books, the editions it matched in
// (short names, "ASV, WEB"), and how many places it names on the map. "ASV, WEB · 4 places".
export function passageMetaLine(meta: { bookLabel?: string | null; editions: readonly string[]; placeCount?: number | null }): string {
  const parts: string[] = []
  if (meta.bookLabel) parts.push(meta.bookLabel)
  if (meta.editions.length > 0) parts.push(meta.editions.join(', '))
  if (typeof meta.placeCount === 'number' && meta.placeCount > 0) parts.push(counted(meta.placeCount, 'place', 'places'))
  return parts.join(' · ')
}

export interface SnippetSegment {
  text: string
  match: boolean
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// The snippet split into plain and matched parts. The server reports where the matched words
// sit in the snippet itself (accent-folded, so "Treville" marks "Tréville"); a snippet that
// came without them is matched against the typed words instead.
export function snippetSegments(snippet: string, occurrences: readonly SearchOccurrence[], query: string): readonly SnippetSegment[] {
  if (!snippet) return []
  const spans = occurrences
    .filter((occurrence) => occurrence.length > 0 && occurrence.start >= 0 && occurrence.start + occurrence.length <= snippet.length)
    .map((occurrence) => ({ start: occurrence.start, end: occurrence.start + occurrence.length }))
    .sort((left, right) => left.start - right.start)
  if (spans.length === 0) return wordSegments(snippet, query)
  const segments: SnippetSegment[] = []
  let cursor = 0
  for (const span of spans) {
    if (span.end <= cursor) continue
    const start = Math.max(span.start, cursor)
    if (start > cursor) segments.push({ text: snippet.slice(cursor, start), match: false })
    segments.push({ text: snippet.slice(start, span.end), match: true })
    cursor = span.end
  }
  if (cursor < snippet.length) segments.push({ text: snippet.slice(cursor), match: false })
  return segments
}

function wordSegments(snippet: string, query: string): readonly SnippetSegment[] {
  const words = [...new Set(Array.from(query.matchAll(/[\p{L}\p{N}]+/gu), (match) => match[0].toLocaleLowerCase()).filter((word) => word.length >= 2))]
  if (words.length === 0) return [{ text: snippet, match: false }]
  const pattern = new RegExp(`(${words.map(escapeRegExp).join('|')})`, 'giu')
  return snippet
    .split(pattern)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: words.includes(part.toLocaleLowerCase()) }))
}

// Which item of the search's ordered set a passage row is, for Reading's ‹ › stepping. The set
// Reading steps through is every passage result in this order, without a book filter, up to
// `limit`; with a book chosen the row's position differs, so Reading finds the passage in the
// set by its address instead (undefined).
export function searchItemNumber(index: number, options: { book?: string; limit: number }): number | undefined {
  if (options.book?.trim()) return undefined
  return index >= 0 && index < options.limit ? index + 1 : undefined
}
