// Multi-edition Bible table-of-contents merging and canon ordering.
//
// When a reader has several Bible editions installed (for example, an NT-only Norwegian
// edition in Column 1 alongside King James Version with Apocrypha in Column 2, or a
// 66-book Bible open while an 80-book edition is installed), the book picker merges every
// installed edition's books in canonical order (Old Testament, Apocrypha / Deuterocanon,
// New Testament). Primary/open editions supply localized titles for books they carry, and
// books absent from Column 1 fall back to the first edition in priority order that carries
// them.
//
// Kept dependency-free on purpose: tests/bible-toc.test.mjs imports this module directly
// under Node's type stripping, so only erasable TypeScript syntax and type-only imports
// may appear here.

import type { CorpusTableOfContents, Division } from '../../domain/corpus'

export type BibleCanonSection = 'old-testament' | 'apocrypha' | 'new-testament'

const OLD_TESTAMENT_BOOKS: readonly string[] = [
  'GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI',
  '2KI', '1CH', '2CH', 'EZR', 'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG',
  'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS', 'JOL', 'AMO', 'OBA', 'JON', 'MIC',
  'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL',
]

// Order-preserving supersequence of the deuterocanon / Apocrypha arrangements across
// KJV (14 books), WEB (15 books), Brenton Septuagint (16 books), Douay-Rheims & Vulgate
// (7 books), and USFM 3.0 canonical deuterocanonical identifiers.
const APOCRYPHA_BOOKS: readonly string[] = [
  'TOB', 'JDT', 'ESG', 'WIS', 'SIR', 'BAR', 'LJE', 'S3Y', 'SUS', 'BEL',
  '1MA', '2MA', '1ES', 'MAN', 'PS2', '3MA', '2ES', '4MA', 'DAG', 'ODA',
  'PSS', 'EZA', '5EZ', '6EZ', 'PS3', '2BA', 'LBA', 'JUB', 'ENO',
]

const NEW_TESTAMENT_BOOKS: readonly string[] = [
  'MAT', 'MRK', 'LUK', 'JHN', 'ACT', 'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP',
  'COL', '1TH', '2TH', '1TI', '2TI', 'TIT', 'PHM', 'HEB', 'JAS', '1PE', '2PE',
  '1JN', '2JN', '3JN', 'JUD', 'REV',
]

export const BIBLE_CANONICAL_BOOK_ORDER: readonly string[] = [
  ...OLD_TESTAMENT_BOOKS,
  ...APOCRYPHA_BOOKS,
  ...NEW_TESTAMENT_BOOKS,
]

const CANON_INDEX = new Map<string, number>(
  BIBLE_CANONICAL_BOOK_ORDER.map((book, index) => [book, index]),
)
const OLD_TESTAMENT_SET = new Set(OLD_TESTAMENT_BOOKS)
const APOCRYPHA_SET = new Set(APOCRYPHA_BOOKS)
const NEW_TESTAMENT_SET = new Set(NEW_TESTAMENT_BOOKS)

const SECTION_LABELS: Readonly<Record<BibleCanonSection, string>> = {
  'old-testament': 'Old Testament',
  apocrypha: 'Apocrypha / Deuterocanon',
  'new-testament': 'New Testament',
}

export function bibleCanonSection(bookId: string): BibleCanonSection | null {
  if (OLD_TESTAMENT_SET.has(bookId)) return 'old-testament'
  if (APOCRYPHA_SET.has(bookId)) return 'apocrypha'
  if (NEW_TESTAMENT_SET.has(bookId)) return 'new-testament'
  return null
}

// Orders installed edition ids for TOC fetching and merging: currently open columns first
// in column order, followed by any remaining installed editions in catalog order.
export function bibleTocEditionOrder(
  openEditionIds: readonly string[],
  installedEditionIds: readonly string[],
): readonly string[] {
  const installed = new Set(installedEditionIds)
  const ordered: string[] = []
  const seen = new Set<string>()
  for (const id of openEditionIds) {
    if (installed.has(id) && !seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  for (const id of installedEditionIds) {
    if (!seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  return ordered
}

export type BibleTocBook = CorpusTableOfContents['books'][number]

export interface MergedBibleTableOfContents {
  toc: CorpusTableOfContents
  // OSIS book id -> edition ids (in priority order) that contain that book.
  editionsByBook: ReadonlyMap<string, readonly string[]>
  // Books carried by the primary (first) TOC.
  primaryBooks: ReadonlySet<string>
}

// Merges Bible tables of contents supplied in priority order (Column 1 first, then other
// open columns, then remaining installed editions). The first TOC that carries a book
// provides its display title and chapter/address metadata; all books are ordered in
// canonical Bible order (OT, Apocrypha / Deuterocanon, NT).
export function mergeBibleTablesOfContents(
  tocs: readonly CorpusTableOfContents[],
): MergedBibleTableOfContents | null {
  if (tocs.length === 0) return null
  const primary = tocs[0]
  const primaryBooks = new Set(primary.books.map((book) => book.book))
  const booksById = new Map<string, BibleTocBook>()
  const encounterOrder = new Map<string, number>()
  const editionsByBook = new Map<string, string[]>()

  for (const toc of tocs) {
    for (const book of toc.books) {
      if (!booksById.has(book.book)) {
        booksById.set(book.book, book)
        encounterOrder.set(book.book, encounterOrder.size)
      }
      const holders = editionsByBook.get(book.book) ?? []
      if (!holders.includes(toc.editionId)) holders.push(toc.editionId)
      editionsByBook.set(book.book, holders)
    }
  }

  const books = [...booksById.values()].sort((left, right) => {
    const leftCanon = CANON_INDEX.get(left.book)
    const rightCanon = CANON_INDEX.get(right.book)
    if (leftCanon !== undefined && rightCanon !== undefined) return leftCanon - rightCanon
    if (leftCanon !== undefined) return -1
    if (rightCanon !== undefined) return 1
    return (encounterOrder.get(left.book) ?? 0) - (encounterOrder.get(right.book) ?? 0)
  })

  const sectionBuckets = new Map<BibleCanonSection, BibleTocBook[]>()
  const unsectioned: BibleTocBook[] = []
  for (const book of books) {
    const section = bibleCanonSection(book.book)
    if (!section) {
      unsectioned.push(book)
      continue
    }
    const list = sectionBuckets.get(section) ?? []
    list.push(book)
    sectionBuckets.set(section, list)
  }

  const presentSections: BibleCanonSection[] = (['old-testament', 'apocrypha', 'new-testament'] as const)
    .filter((section) => (sectionBuckets.get(section)?.length ?? 0) > 0)

  const divisions: Division[] = presentSections.length > 1 || sectionBuckets.has('apocrypha')
    ? [
        ...presentSections.map((section) => ({
          id: section,
          title: SECTION_LABELS[section],
          children: (sectionBuckets.get(section) ?? []).map((book) => ({
            id: book.book,
            book: book.book,
            title: book.title,
            address: book.readingAddress,
          })),
        })),
        ...unsectioned.map((book) => ({
          id: book.book,
          book: book.book,
          title: book.title,
          address: book.readingAddress,
        })),
      ]
    : books.map((book) => ({
        id: book.book,
        book: book.book,
        title: book.title,
        address: book.readingAddress,
      }))

  return {
    toc: {
      editionId: primary.editionId,
      workId: primary.workId,
      scheme: primary.scheme,
      books,
      divisions,
    },
    editionsByBook,
    primaryBooks,
  }
}

// Extracts the OSIS book code from a canonical `bible:osis:BOOK...` address, or null.
export function osisBookOfAddress(address: string | null | undefined): string | null {
  if (!address || !address.startsWith('bible:osis:')) return null
  const body = address.slice('bible:osis:'.length)
  const match = /^([A-Z0-9]{2,4})(?:\.|$)/.exec(body)
  return match ? match[1] : null
}

// Chooses which edition to lead with when navigating to a Bible book that none of the
// currently open editions carries — returns undefined when an already-open edition has
// the book (the book-transition plan then adjusts columns if Column 1 lacks it).
export function fallbackEditionForBook(input: {
  bookId: string | null
  openEditionIds: readonly string[]
  editionsByBook?: ReadonlyMap<string, readonly string[]>
}): string | undefined {
  const { bookId, openEditionIds, editionsByBook } = input
  if (!bookId || !editionsByBook) return undefined
  const holders = editionsByBook.get(bookId)
  if (!holders || holders.length === 0) return undefined
  const holderSet = new Set(holders)
  if (openEditionIds.some((editionId) => holderSet.has(editionId))) return undefined
  return holders[0]
}
