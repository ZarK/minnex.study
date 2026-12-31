// The People & places home: the words and rules behind the A to Z list, its chips, and the
// offer to read a typed reference. Pure and free of React so tests/people-home.test.mjs can
// import it directly under Node's type stripping (only erasable TypeScript syntax may appear
// in this file).

import { minNumber } from '../../domain/array-safe.ts'
import type { NodeKind } from '../../domain/graph'
import { OBJECT_KIND_LABELS } from '../../components/objects/object-card-model'

// One person, group, or place as the A to Z list shows it.
export interface DirectoryEntry {
  id: string
  label: string
  kind: NodeKind
  bookId: string
  bookLabel: string
  // Where the name first appears ("Exodus 4:14"): how a reader tells six people named Mary
  // apart.
  firstAt?: string
  // The other names the books give the same one ("Roman", "Romans" for Rome): the filter
  // finds it by any of them.
  aliases?: readonly string[]
}

// The kind chips. People, places, and groups are what the books mostly name; everything else
// (the LORD, the Sabbath, Sheol) shares one chip so the row stays short.
export type KindFilter = 'person' | 'place' | 'group' | 'other'

export const KIND_FILTERS: readonly KindFilter[] = ['person', 'place', 'group', 'other']

export const KIND_FILTER_LABELS: Readonly<Record<KindFilter, string>> = {
  person: 'People',
  place: 'Places',
  group: 'Groups',
  other: 'Other',
}

export function kindFilterOf(kind: NodeKind): KindFilter {
  return kind === 'person' || kind === 'place' || kind === 'group' ? kind : 'other'
}

// Only the chips that would show something, in the fixed order. One kind alone gets no chips:
// a single chip could only empty the list.
export function presentKindFilters(kinds: Iterable<NodeKind>): KindFilter[] {
  const present = new Set<KindFilter>()
  for (const kind of kinds) present.add(kindFilterOf(kind))
  const ordered = KIND_FILTERS.filter((filter) => present.has(filter))
  return ordered.length > 1 ? ordered : []
}

// The books that name anyone, in the order given. The book chips appear only when there are
// at least two of them.
export function booksWithEntries<Book extends { id: string }>(books: readonly Book[], entries: readonly Pick<DirectoryEntry, 'bookId'>[]): Book[] {
  const named = new Set(entries.map((entry) => entry.bookId))
  return books.filter((book) => named.has(book.id))
}

// Case, accents, and the curly apostrophe never decide a match: "dartagnan", "d'Artagnan" and
// "d’Artagnan" all find d’Artagnan.
export function foldForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .trim()
}

const collator = new Intl.Collator('en', { sensitivity: 'base', ignorePunctuation: true })

// The name index marks a person the text never names (Herodias's daughter, Matthew 14:6) with
// a bracketed placeholder. Such an entry has no letters to sort or show by.
export function hasName(label: string): boolean {
  return /[\p{L}\p{N}]/u.test(label)
}

export function unnamedLabel(kind: NodeKind): string {
  if (kind === 'place') return 'Unnamed place'
  if (kind === 'group') return 'Unnamed group'
  if (kind === 'person') return 'Unnamed person'
  return 'Unnamed'
}

const UNNAMED_LABELS = new Set(['Unnamed person', 'Unnamed place', 'Unnamed group', 'Unnamed'])

// Everyone in one A to Z order across books, the unnamed after everyone named; the same name
// in two books keeps the books' own order, and the id settles anything left so the order
// never flickers.
export function sortAtoZ<Entry extends DirectoryEntry>(entries: readonly Entry[]): Entry[] {
  const unnamed = (entry: Entry) => !hasName(entry.label) || UNNAMED_LABELS.has(entry.label)
  return [...entries].sort((left, right) =>
    Number(unnamed(left)) - Number(unnamed(right))
    || collator.compare(left.label, right.label)
    || collator.compare(left.bookLabel, right.bookLabel)
    || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

function matchRank(label: string, query: string): number {
  const folded = foldForMatch(label)
  if (folded === query) return 0
  if (folded.startsWith(query)) return 1
  if (folded.split(/[\s'-]+/).some((word) => word.startsWith(query))) return 2
  if (folded.replace(/'/g, '').includes(query.replace(/'/g, ''))) return 3
  return -1
}

// The best rank among the entry's names: its own name first, then its other names, each a
// step after the same kind of match on the name itself.
function entryRank(entry: Pick<DirectoryEntry, 'label' | 'aliases'>, query: string): number {
  const own = matchRank(entry.label, query)
  if (own >= 0) return own
  const ranks = (entry.aliases ?? []).map((alias) => matchRank(alias, query)).filter((rank) => rank >= 0)
  return ranks.length > 0 ? minNumber(ranks) + 0.5 : -1
}

// The other name the typed text found when the entry's own name does not match it, so the row
// can say "also called Rome"; null when the name itself matches or nothing does.
export function matchingAlias(entry: Pick<DirectoryEntry, 'label' | 'aliases'>, text: string): string | null {
  const query = foldForMatch(text)
  if (!query || matchRank(entry.label, query) >= 0) return null
  let best: { alias: string; rank: number } | null = null
  for (const alias of entry.aliases ?? []) {
    const rank = matchRank(alias, query)
    if (rank >= 0 && (!best || rank < best.rank)) best = { alias, rank }
  }
  return best?.alias ?? null
}

export interface DirectoryFilter {
  query?: string
  kind?: KindFilter | null
  bookId?: string | null
}

// The list under the chips and the filter. Without typed text it keeps A to Z order; with
// text, the names that are the text come first, then names starting with it, then names with
// a word starting with it, then any other name containing it, each group still A to Z. Other
// names count too, each just after the same kind of match on a name itself.
export function filterDirectory<Entry extends DirectoryEntry>(entries: readonly Entry[], filter: DirectoryFilter): Entry[] {
  const kind = filter.kind ?? null
  const bookId = filter.bookId ?? null
  const scoped = entries.filter((entry) => (kind === null || kindFilterOf(entry.kind) === kind) && (bookId === null || entry.bookId === bookId))
  const query = foldForMatch(filter.query ?? '')
  if (!query) return scoped
  const ranked: { entry: Entry; rank: number; index: number }[] = []
  scoped.forEach((entry, index) => {
    const rank = entryRank(entry, query)
    if (rank >= 0) ranked.push({ entry, rank, index })
  })
  return ranked.sort((left, right) => left.rank - right.rank || left.index - right.index).map((item) => item.entry)
}

// "Person, first at Exodus 4:14 · Bible". The book is named only when more than one book
// names anyone, so a single-book library reads without it.
// While filtering by another name it goes by, the line says that name instead of where it
// first appears: "Place, also called Rome".
export function directoryDetail(entry: Pick<DirectoryEntry, 'kind' | 'firstAt' | 'bookLabel'>, showBook: boolean, alias: string | null = null): string {
  const kind = OBJECT_KIND_LABELS[entry.kind] ?? 'Name'
  const head = alias ? `${kind}, also called ${alias}` : entry.firstAt ? `${kind}, first at ${entry.firstAt}` : kind
  return showBook ? `${head} · ${entry.bookLabel}` : head
}

// The one heading over the list, carrying the one count: "Everyone A to Z · 4,588",
// "Places A to Z · 1,204", or, while filtering, "Matching “mos” · 12". Without a count (the
// list is still arriving) the heading names the list alone.
export function directoryHeading(input: { query?: string; kind?: KindFilter | null; count: number | null }): string {
  const count = input.count === null ? '' : ` · ${input.count.toLocaleString('en-US')}`
  const query = (input.query ?? '').trim()
  if (query) return `Matching “${query}”${count}`
  const noun = input.kind ? KIND_FILTER_LABELS[input.kind] : 'Everyone'
  return `${noun} A to Z${count}`
}

// Text that could be a passage ("Exodus 2:10", "9.1", "Genesis 2") is worth asking the books
// about; a name never carries a digit. Long text is a sentence, not a reference.
export function mayBeReference(text: string): boolean {
  const trimmed = text.trim()
  return trimmed.length > 0 && trimmed.length <= 40 && /\d/.test(trimmed)
}

// "Abraham's connections", "Moses' connections".
export function possessive(name: string): string {
  const trimmed = name.trim()
  return /s$/i.test(trimmed) ? `${trimmed}’` : `${trimmed}’s`
}
