// Bible corpus adapter: turns parsed USFM structures (server/corpus/usfm.mjs) into the
// corpus-neutral TOC/passage/alignment/resolve shapes corpus-service.mjs hands to the API
// layer. All Bible-specific knowledge -- the OSIS address grammar, book-name/abbreviation
// resolution, and versification-based alignment -- lives here; corpus-service.mjs only
// orchestrates installed-asset reads, parsing, and memoization.
//
// Address grammar (opaque, prefixed `bible:osis:` per src/domain/corpus.ts):
//   chapter  bible:osis:JHN.3
//   verse    bible:osis:JHN.3.16
//   range    bible:osis:JHN.3.16-JHN.3.18   (same book; may span chapters)

import { readZipEntry, listZipEntries } from '../archive.mjs'
import { parseBibleJson } from './bible-json.mjs'
import { parseUsfmBook } from './usfm.mjs'

export const corpusId = 'bible'
export const scheme = 'osis'
export const label = 'Bible'

const ADDRESS_PREFIX = 'bible:osis:'

// Front matter/introductions/glossaries are not canon books (mirrors usfm.mjs's own
// EXCLUDED_BOOK_IDS, documented there as "the acquisition validator has always excluded
// them"). usfm.mjs does not export that constant, so it is restated here as the same
// small, stable data fact rather than threading it through an extra export.
const EXCLUDED_BOOK_IDS = new Set(['FRT', 'INT', 'GLO'])

// ---------------------------------------------------------------------------------
// Edition registry
// ---------------------------------------------------------------------------------

/**
 * Derives Bible edition descriptors from the reviewed resource catalog: every catalog
 * resource whose validator is 'usfm' is a Bible edition with a single 'usfm' asset. This
 * stays correct if a future catalog entry adds another USFM translation without any
 * change here.
 *
 * @param {Array<object>} catalog releaseResourceCatalog (or an equivalent list)
 * @returns {Array<{ id: string, corpusId: string, label: string, language: string, scheme: string, rights: string, attribution: string, sourceName: string, resourceId: string, assetId: string }>}
 */
export function editionsMetadata(catalog) {
  return catalog
    .filter((resource) => (
      resource.validator?.kind === 'usfm'
      || resource.validator?.kind === 'usfm-structural'
      || resource.validator?.kind === 'bible-json'
    ))
    .map((resource) => ({
      id: resource.id,
      corpusId,
      label: resource.title,
      // Catalog entries carry their ISO 639-3 language code; the two original English
      // resources predate that field, so English stays the explicit fallback.
      language: resource.language ?? 'eng',
      scheme,
      rights: resource.rights,
      attribution: resource.attribution,
      sourceName: resource.sourceName,
      resourceId: resource.id,
      assetId: resource.validator?.kind === 'bible-json' ? 'bible-json' : 'usfm',
    }))
}

/**
 * Parses an installed Bible edition's bytes (either an eBible USFM zip archive or a
 * pinned public-domain Bible JSON file) into an ordered array of parsed books
 * (parseUsfmBook's shape), excluding front matter/introductions/glossaries, in archive
 * order. This is the single place corpus-service.mjs calls to turn installed-asset bytes
 * into the structure every other export in this module consumes.
 *
 * @param {Buffer} bytes
 * @param {{ assetId?: string, language?: string }} [descriptor]
 * @returns {Array<{ book: string, title: string, chapters: Array<{ chapter: number, verses: Array<{ verse: number, text: string, paragraphs: Array<{ style: string, text: string }>, footnotes: string[] }> }> }>}
 */
export function parseEdition(bytes, descriptor) {
  if (descriptor?.assetId === 'bible-json') {
    return parseBibleJson(bytes, { language: descriptor.language })
  }
  const entries = listZipEntries(bytes)
  const books = []
  // Follow the publisher's numbered file-name order (02-GEN…, 90-1PE…) rather than raw
  // archive order: a few eBible archives store entries physically out of order, and the
  // acquisition validator's structural scan sorts the same way (server/validators.mjs).
  const bookEntries = entries
    .filter((candidate) => candidate.name.endsWith('.usfm'))
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  for (const entry of bookEntries) {
    const source = readZipEntry(bytes, entry).toString('utf8')
    const parsed = parseUsfmBook(source)
    if (!parsed.book || EXCLUDED_BOOK_IDS.has(parsed.book)) continue
    books.push(parsed)
  }
  return books
}

/** Finds a single parsed book by OSIS id within a parsed edition's book array. */
export function findBook(parsedBooks, bookId) {
  return parsedBooks.find((book) => book.book === bookId) ?? null
}

// ---------------------------------------------------------------------------------
// Table of contents
// ---------------------------------------------------------------------------------

/**
 * @param {ReturnType<typeof parseEdition>} parsedBooks
 * @returns {Array<{ book: string, title: string, units: number, firstAddress: string, lastAddress: string, readingAddress: string, chapters: Array<{ chapter: number, address: string }> }>}
 */
export function tableOfContents(parsedBooks) {
  return parsedBooks.map((book) => {
    const firstChapter = book.chapters[0]
    const lastChapter = book.chapters[book.chapters.length - 1]
    const firstVerse = firstChapter.verses[0]
    const lastVerse = lastChapter.verses[lastChapter.verses.length - 1]
    return {
      book: book.book,
      title: bookDisplayTitle(book),
      units: book.chapters.length,
      firstAddress: toAddress(book.book, firstChapter.chapter, firstVerse.verse),
      lastAddress: toAddress(book.book, lastChapter.chapter, lastVerse.verse),
      // The address to open when reading this book: a full chapter, not a single verse.
      readingAddress: toAddress(book.book, firstChapter.chapter),
      // Actual chapter numbers, not an assumed 1..N sequence, so a book with a
      // non-contiguous chapter run still gets an honest quick-jump list.
      chapters: book.chapters.map((chapter) => ({ chapter: chapter.chapter, address: toAddress(book.book, chapter.chapter) })),
    }
  })
}

// A book's name as readers see it. A source that writes its book names in capitals ("MATTEUS",
// "1. KORINTER", "APOSTLENES GJERNINGER" in En Levende Bok) shows them in title case
// ("Matteus", "1. Korinter", "Apostlenes Gjerninger"), with Roman numerals kept ("II KINGS" →
// "II Kings"); the source text is unchanged. A name with any lower-case letter stays exactly
// as the source writes it, and a book without a name of its own keeps its code.
export function bookDisplayTitle(book) {
  const title = book.title
  if (!title) return book.book
  if (!/\p{Lu}/u.test(title) || /\p{Ll}/u.test(title)) return title
  return title.replace(/\p{L}+/gu, (word) => (/^[IVXL]+$/.test(word) ? word : word.charAt(0) + word.slice(1).toLowerCase()))
}

/**
 * Builds a lightweight index (book -> title + per-chapter max verse number) used to
 * bounds-check and label resolveQuery results, without keeping the full parsed text in
 * scope. Keyed by actual chapter number (not array position) and by the highest verse
 * *number* seen in that chapter (not a verse count), so this stays correct even for a
 * book whose chapters, or a chapter's verses, are ever non-contiguous.
 */
export function buildTocIndex(parsedBooks) {
  const index = new Map()
  for (const book of parsedBooks) {
    index.set(book.book, {
      title: bookDisplayTitle(book),
      chapterMaxVerse: new Map(book.chapters.map((chapter) => [
        chapter.chapter,
        chapter.verses.reduce((max, verse) => Math.max(max, verse.verse), 0),
      ])),
    })
  }
  return index
}

// ---------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------

function toAddress(book, chapter, verse) {
  return verse === undefined || verse === null ? `${ADDRESS_PREFIX}${book}.${chapter}` : `${ADDRESS_PREFIX}${book}.${chapter}.${verse}`
}

function parseBody(address) {
  if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX)) return null
  const rest = address.slice(ADDRESS_PREFIX.length)

  let match = rest.match(/^([A-Z0-9]{2,4})\.(\d+)\.(\d+)-([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/)
  if (match) {
    const [, book1, ch1, vs1, book2, ch2, vs2] = match
    if (book1 !== book2) return null
    return { book: book1, chapterStart: Number(ch1), verseStart: Number(vs1), chapterEnd: Number(ch2), verseEnd: Number(vs2) }
  }

  // Whole-chapter range (`JHN.5-JHN.6`): the canonical form of a multi-chapter continuous
  // reading window, verse bounds open on both ends.
  match = rest.match(/^([A-Z0-9]{2,4})\.(\d+)-([A-Z0-9]{2,4})\.(\d+)$/)
  if (match) {
    const [, book1, ch1, book2, ch2] = match
    if (book1 !== book2) return null
    return { book: book1, chapterStart: Number(ch1), verseStart: null, chapterEnd: Number(ch2), verseEnd: null }
  }

  match = rest.match(/^([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/)
  if (match) {
    const [, book, ch, vs] = match
    return { book, chapterStart: Number(ch), verseStart: Number(vs), chapterEnd: Number(ch), verseEnd: Number(vs) }
  }

  match = rest.match(/^([A-Z0-9]{2,4})\.(\d+)$/)
  if (match) {
    const [, book, ch] = match
    return { book, chapterStart: Number(ch), verseStart: null, chapterEnd: Number(ch), verseEnd: null }
  }

  return null
}

/**
 * Parses a canonical `bible:osis:...` address (chapter, verse, or same-book range form)
 * into an address scope. When `endAddress` is given (the service's separate `range`
 * query parameter), it overrides the end boundary, letting the API accept either the
 * embedded-dash range form or two discrete addresses.
 *
 * @returns {{ book: string, chapterStart: number, verseStart: number|null, chapterEnd: number, verseEnd: number|null }|null}
 */
export function parseAddress(address, endAddress) {
  const start = parseBody(address)
  if (!start) return null
  if (!endAddress) return start
  const end = parseBody(endAddress)
  if (!end || end.book !== start.book) return null
  // Mixed granularity (a verse start with a chapter end, or vice versa) has no canonical
  // form in the address grammar — rejecting it keeps every scope this function returns
  // round-trippable through toCanonicalAddress.
  if ((start.verseStart === null) !== (end.verseEnd === null)) return null
  return { book: start.book, chapterStart: start.chapterStart, verseStart: start.verseStart, chapterEnd: end.chapterEnd, verseEnd: end.verseEnd }
}

export function toCanonicalAddress(scope) {
  if (scope.verseStart === null) {
    if (scope.chapterStart === scope.chapterEnd) return toAddress(scope.book, scope.chapterStart)
    // The range's second half is bare `BOOK.ch` (no repeated `bible:osis:` prefix), so
    // the result stays round-trippable through parseAddress's own range grammar.
    return `${toAddress(scope.book, scope.chapterStart)}-${scope.book}.${scope.chapterEnd}`
  }
  if (scope.chapterStart === scope.chapterEnd && scope.verseStart === scope.verseEnd) {
    return toAddress(scope.book, scope.chapterStart, scope.verseStart)
  }
  return `${toAddress(scope.book, scope.chapterStart, scope.verseStart)}-${scope.book}.${scope.chapterEnd}.${scope.verseEnd}`
}

export function describeScope(scope, bookTitle) {
  const title = bookTitle ?? scope.book
  if (scope.verseStart === null) {
    if (scope.chapterStart === scope.chapterEnd) return `${title} ${scope.chapterStart}`
    return `${title} ${scope.chapterStart}–${scope.chapterEnd}`
  }
  if (scope.chapterStart === scope.chapterEnd && scope.verseStart === scope.verseEnd) return `${title} ${scope.chapterStart}:${scope.verseStart}`
  if (scope.chapterStart === scope.chapterEnd) return `${title} ${scope.chapterStart}:${scope.verseStart}-${scope.verseEnd}`
  return `${title} ${scope.chapterStart}:${scope.verseStart}-${scope.chapterEnd}:${scope.verseEnd}`
}

// ---------------------------------------------------------------------------------
// Passage
// ---------------------------------------------------------------------------------

/**
 * @param {ReturnType<typeof parseEdition>[number]} parsedBook a single parsed book
 * @param {ReturnType<typeof parseAddress>} addressScope
 * @returns {Array<{ address: string, displayAddress: string, text: string, paragraphStyle?: string, footnotes?: string[], crossReferences?: Array<{ display: string, address: string|null }> }>}
 */
export function passageUnits(parsedBook, addressScope) {
  if (!parsedBook || !addressScope) return []
  const { chapterStart, verseStart, chapterEnd, verseEnd } = addressScope
  const singleChapter = chapterStart === chapterEnd
  const units = []

  for (const chapter of parsedBook.chapters) {
    if (chapter.chapter < chapterStart || chapter.chapter > chapterEnd) continue
    for (const verse of chapter.verses) {
      if (chapter.chapter === chapterStart && verseStart !== null && verse.verse < verseStart) continue
      if (chapter.chapter === chapterEnd && verseEnd !== null && verse.verse > verseEnd) continue
      const crossReferences = resolveCrossReferences(verse.crossReferences)
      units.push({
        address: toAddress(parsedBook.book, chapter.chapter, verse.verse),
        displayAddress: singleChapter ? String(verse.verse) : `${chapter.chapter}:${verse.verse}`,
        text: verse.text,
        paragraphStyle: verse.paragraphs[0]?.style,
        footnotes: verse.footnotes,
        ...(crossReferences.length > 0 ? { crossReferences } : {}),
      })
    }
  }
  return units
}

// ---------------------------------------------------------------------------------
// Cross-references (\x ... \x* raw display strings -> resolved addresses)
// ---------------------------------------------------------------------------------

// The same book-token grammar resolveQuery's natural-language forms use (NATURAL_QUERY_PATTERN
// below): an optional leading ordinal digit, then letters/spaces/periods, so "2 Chronicles",
// "Song of Solomon", and "Gen." all parse as a book token the same way a reading query does.
const XREF_BOOK_TOKEN = '[1-4]?\\s?[A-Za-z][A-Za-z .]*?'
const XREF_FULL_VERSE_RE = new RegExp(`^(${XREF_BOOK_TOKEN})\\s+(\\d+):(\\d+)(?:-(\\d+))?$`)
const XREF_FULL_CHAPTER_RE = new RegExp(`^(${XREF_BOOK_TOKEN})\\s+(\\d+)$`)
const XREF_BARE_CHAPTER_VERSE_RE = /^(\d+):(\d+)$/
const XREF_BARE_VERSE_RE = /^(\d+)$/

/**
 * Resolves ONE raw \x display string (usfm.mjs's crossReferences: string[] entry, e.g. "Exodus
 * 30:12" or "2 Kings 23:21; 2 Chronicles 35:1") into one { display, address } entry per
 * ";"-separated target, using BOOK_NAME_TO_OSIS and the same "book chapter:verse" grammar
 * resolveQuery's natural-language forms use. A bare "chapter:verse" or bare "verse" segment (no
 * book name of its own) inherits the book/chapter most recently resolved earlier IN THIS SAME raw
 * string -- the common USFM cross-reference convention ("Ezra 4:24; 5:1" means Ezra 4:24 and Ezra
 * 5:1; real installed data also carries "Deuteronomy 17:6; 19:15" meaning Deuteronomy 19:15).
 * Deliberately conservative: only full "Book C:V(-V)", full "Book C", bare "C:V", and bare "V"
 * resolve; anything else (comma-separated verse lists, ranges spanning books, prose notes like
 * "See Isaiah 9:1") keeps a null address rather than guessing.
 *
 * @param {string} raw
 * @returns {Array<{ display: string, address: string|null }>}
 */
function resolveCrossReferenceTargets(raw) {
  const results = []
  let currentBook = null
  let currentChapter = null

  for (const rawSegment of (raw ?? '').split(';')) {
    const display = rawSegment.trim()
    if (!display) continue
    let address = null
    let match = display.match(XREF_FULL_VERSE_RE)

    if (match) {
      const osisBook = BOOK_NAME_TO_OSIS.get(normalizeBookToken(match[1]))
      if (osisBook) {
        const chapter = Number(match[2])
        const verse = Number(match[3])
        const endVerse = match[4] !== undefined ? Number(match[4]) : verse
        currentBook = osisBook
        currentChapter = chapter
        address = endVerse === verse
          ? toAddress(osisBook, chapter, verse)
          : toCanonicalAddress({ book: osisBook, chapterStart: chapter, verseStart: verse, chapterEnd: chapter, verseEnd: endVerse })
      }
    } else if ((match = display.match(XREF_FULL_CHAPTER_RE))) {
      const osisBook = BOOK_NAME_TO_OSIS.get(normalizeBookToken(match[1]))
      if (osisBook) {
        const chapter = Number(match[2])
        currentBook = osisBook
        currentChapter = chapter
        address = toAddress(osisBook, chapter)
      }
    } else if ((match = display.match(XREF_BARE_CHAPTER_VERSE_RE)) && currentBook) {
      const chapter = Number(match[1])
      const verse = Number(match[2])
      currentChapter = chapter
      address = toAddress(currentBook, chapter, verse)
    } else if ((match = display.match(XREF_BARE_VERSE_RE)) && currentBook && currentChapter !== null) {
      const verse = Number(match[1])
      address = toAddress(currentBook, currentChapter, verse)
    }

    results.push({ display, address })
  }

  return results
}

/**
 * Resolves every raw \x display string a verse carries (usfm.mjs's crossReferences: string[])
 * into passageUnits' { display, address }[] shape, flattening each raw string's ";"-separated
 * targets into its own entry.
 *
 * @param {string[]|undefined} rawList
 * @returns {Array<{ display: string, address: string|null }>}
 */
function resolveCrossReferences(rawList) {
  return (rawList ?? []).flatMap((raw) => resolveCrossReferenceTargets(raw))
}

// ---------------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------------

/**
 * Widens a verse-level scope to its containing whole chapter(s) for reading context,
 * reporting the originally requested verse range as a focus. A chapter-level scope is
 * returned unchanged with no focus — expansion is idempotent for the shapes the reading
 * workspace fetches.
 *
 * @param {ReturnType<typeof parseAddress>} scope
 * @returns {{ scope: ReturnType<typeof parseAddress>, focus: { start: string, end: string } | null }}
 */
export function expandScope(scope) {
  if (!scope || scope.verseStart === null) return { scope, focus: null }
  return {
    scope: { book: scope.book, chapterStart: scope.chapterStart, verseStart: null, chapterEnd: scope.chapterEnd, verseEnd: null },
    focus: {
      start: toAddress(scope.book, scope.chapterStart, scope.verseStart),
      end: toAddress(scope.book, scope.chapterEnd, scope.verseEnd ?? scope.verseStart),
    },
  }
}

function chapterTarget(book, chapter) {
  const title = bookDisplayTitle(book)
  return { address: toAddress(book.book, chapter.chapter), label: `${title} ${chapter.chapter}` }
}

/**
 * Chapter-level navigation context for a scope, computed against the parsed edition's own
 * canonical book order: adjacent chapters cross book boundaries (the chapter before
 * Exodus 1 is Genesis 50), while `nextWithinBook` stays inside the scope's book (null at
 * a book end) because the address grammar cannot express a cross-book range — it is the
 * extend target for continuous reading. `chapters` lists each chapter the scope covers
 * with its first unit's address, so a client can anchor scroll position to a chapter
 * without ever parsing addresses.
 *
 * @param {ReturnType<typeof parseEdition>} parsedBooks
 * @param {ReturnType<typeof parseAddress>} scope
 */
export function navigationContext(parsedBooks, scope) {
  if (!scope) return null
  const bookIndex = parsedBooks.findIndex((candidate) => candidate.book === scope.book)
  if (bookIndex === -1) return null
  const book = parsedBooks[bookIndex]
  const title = bookDisplayTitle(book)

  const coveredChapters = book.chapters
    // An empty chapter has no unit to anchor to and nothing to read — honest omission
    // beats crashing on `verses[0]`.
    .filter((chapter) => chapter.chapter >= scope.chapterStart && chapter.chapter <= scope.chapterEnd && chapter.verses.length > 0)
    .map((chapter) => ({
      chapter: chapter.chapter,
      address: toAddress(book.book, chapter.chapter),
      label: `${title} ${chapter.chapter}`,
      firstUnitAddress: toAddress(book.book, chapter.chapter, chapter.verses[0].verse),
    }))
  if (coveredChapters.length === 0) return null

  const firstCoveredIndex = book.chapters.findIndex((chapter) => chapter.chapter === coveredChapters[0].chapter)
  const lastCoveredIndex = book.chapters.findIndex((chapter) => chapter.chapter === coveredChapters[coveredChapters.length - 1].chapter)

  let previous = null
  if (firstCoveredIndex > 0) {
    previous = chapterTarget(book, book.chapters[firstCoveredIndex - 1])
  } else if (bookIndex > 0) {
    const previousBook = parsedBooks[bookIndex - 1]
    previous = chapterTarget(previousBook, previousBook.chapters[previousBook.chapters.length - 1])
  }

  const nextWithinBook = lastCoveredIndex < book.chapters.length - 1
    ? chapterTarget(book, book.chapters[lastCoveredIndex + 1])
    : null

  let next = nextWithinBook
  if (!next && bookIndex < parsedBooks.length - 1) {
    const nextBook = parsedBooks[bookIndex + 1]
    next = chapterTarget(nextBook, nextBook.chapters[0])
  }

  return {
    book: book.book,
    bookTitle: title,
    chapterStart: coveredChapters[0].chapter,
    chapterEnd: coveredChapters[coveredChapters.length - 1].chapter,
    chapters: coveredChapters,
    previous,
    next,
    nextWithinBook,
  }
}

// ---------------------------------------------------------------------------------
// Search index enabling helpers
// ---------------------------------------------------------------------------------

/**
 * Every reading unit (verse) of a parsed edition, flattened in canonical book -> chapter
 * -> verse order, for corpus-service.mjs's readAllUnits() to hand to the search index.
 *
 * @param {ReturnType<typeof parseEdition>} parsedBooks
 * @returns {Array<{ address: string, displayAddress: string, text: string, book: string }>}
 */
export function readAllUnits(parsedBooks) {
  const units = []
  for (const book of parsedBooks) {
    const title = bookDisplayTitle(book)
    for (const chapter of book.chapters) {
      for (const verse of chapter.verses) {
        units.push({
          address: toAddress(book.book, chapter.chapter, verse.verse),
          displayAddress: `${title} ${chapter.chapter}:${verse.verse}`,
          text: verse.text,
          book: book.book,
        })
      }
    }
  }
  return units
}

/**
 * Builds a book -> canonical-ordinal map from the reviewed resource catalog's declared
 * canon order (validator.expectedBooks), taking the longest such list found (the WEB
 * Updated 81-book canon is a strict superset of every other Bible edition's book list,
 * with every shared book at the same relative position -- see resource-catalog.mjs's
 * webUpdatedBooks/bibleCoreBooks) so every book of every installed edition gets a stable,
 * single, edition-independent ordinal.
 *
 * @param {Array<object>} catalog releaseResourceCatalog (or an equivalent list)
 * @returns {Map<string, number>}
 */
export function buildBookOrderIndex(catalog) {
  let longest = null
  for (const resource of catalog) {
    if (resource.validator?.kind !== 'usfm') continue
    const books = resource.validator.expectedBooks
    if (!Array.isArray(books)) continue
    if (!longest || books.length > longest.length) longest = books
  }
  const order = new Map()
  for (const [index, book] of (longest ?? []).entries()) order.set(book, index)
  return order
}

/**
 * Deterministic total-order sort key for a canonical `bible:osis:...` address: canonical
 * book ordinal (from `bookOrder`, buildBookOrderIndex's output), then chapter, then verse
 * (0 for a bare chapter address). A book absent from `bookOrder` sorts after every known
 * book rather than throwing, so an address from a not-yet-cataloged edition still orders
 * deterministically (just last).
 *
 * @param {string} address
 * @param {Map<string, number>} bookOrder
 * @returns {[number, number, number]|null}
 */
export function addressSortKey(address, bookOrder) {
  const scope = parseAddress(address)
  if (!scope) return null
  const bookIndex = bookOrder?.get(scope.book) ?? Number.MAX_SAFE_INTEGER
  return [bookIndex, scope.chapterStart, scope.verseStart ?? 0]
}

// ---------------------------------------------------------------------------------
// Resolve
// ---------------------------------------------------------------------------------

function resolveParsed({ book, chapter, verse, endChapter, endVerse }, tocIndex) {
  const entry = tocIndex.get(book)
  if (!entry) return { ok: false, reason: 'unparseable' }
  if (!Number.isInteger(chapter) || !entry.chapterMaxVerse.has(chapter)) {
    return { ok: false, reason: 'out-of-range' }
  }

  if (verse === undefined) {
    // A whole-chapter range ("John 5-6") — the same form continuous reading displays.
    if (endChapter !== undefined) {
      if (!Number.isInteger(endChapter) || !entry.chapterMaxVerse.has(endChapter) || endChapter < chapter) {
        return { ok: false, reason: 'out-of-range' }
      }
      const scope = { book, chapterStart: chapter, verseStart: null, chapterEnd: endChapter, verseEnd: null }
      return { ok: true, address: toCanonicalAddress(scope), displayAddress: describeScope(scope, entry.title), scope: 'range' }
    }
    return { ok: true, address: toAddress(book, chapter), displayAddress: describeScope({ book, chapterStart: chapter, verseStart: null, chapterEnd: chapter, verseEnd: null }, entry.title), scope: 'chapter' }
  }

  const maxVerse = entry.chapterMaxVerse.get(chapter)
  if (!Number.isInteger(verse) || verse < 1 || verse > maxVerse) return { ok: false, reason: 'out-of-range' }

  if (endVerse === undefined) {
    const scope = { book, chapterStart: chapter, verseStart: verse, chapterEnd: chapter, verseEnd: verse }
    return { ok: true, address: toCanonicalAddress(scope), displayAddress: describeScope(scope, entry.title), scope: 'verse' }
  }

  const resolvedEndChapter = endChapter ?? chapter
  if (!Number.isInteger(resolvedEndChapter) || !entry.chapterMaxVerse.has(resolvedEndChapter)) {
    return { ok: false, reason: 'out-of-range' }
  }
  const endMaxVerse = entry.chapterMaxVerse.get(resolvedEndChapter)
  if (!Number.isInteger(endVerse) || endVerse < 1 || endVerse > endMaxVerse) return { ok: false, reason: 'out-of-range' }
  if (resolvedEndChapter < chapter || (resolvedEndChapter === chapter && endVerse < verse)) return { ok: false, reason: 'out-of-range' }

  const scope = { book, chapterStart: chapter, verseStart: verse, chapterEnd: resolvedEndChapter, verseEnd: endVerse }
  return { ok: true, address: toCanonicalAddress(scope), displayAddress: describeScope(scope, entry.title), scope: 'range' }
}

function parseCanonicalOsisQuery(input) {
  const upper = input.toUpperCase()

  let match = upper.match(/^([A-Z0-9]{2,4})\.(\d+)\.(\d+)-([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/)
  if (match) {
    const [, book1, ch1, vs1, book2, ch2, vs2] = match
    if (book1 !== book2) return null
    return { book: book1, chapter: Number(ch1), verse: Number(vs1), endChapter: Number(ch2), endVerse: Number(vs2) }
  }

  match = upper.match(/^([A-Z0-9]{2,4})\.(\d+)\.(\d+)-(\d+)$/)
  if (match) {
    const [, book, ch, vs, endVs] = match
    return { book, chapter: Number(ch), verse: Number(vs), endChapter: Number(ch), endVerse: Number(endVs) }
  }

  match = upper.match(/^([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/)
  if (match) {
    const [, book, ch, vs] = match
    return { book, chapter: Number(ch), verse: Number(vs) }
  }

  match = upper.match(/^([A-Z0-9]{2,4})\.(\d+)-([A-Z0-9]{2,4})\.(\d+)$/)
  if (match) {
    const [, book1, ch1, book2, ch2] = match
    if (book1 !== book2) return null
    return { book: book1, chapter: Number(ch1), endChapter: Number(ch2) }
  }

  match = upper.match(/^([A-Z0-9]{2,4})\.(\d+)$/)
  if (match) {
    const [, book, ch] = match
    return { book, chapter: Number(ch) }
  }

  return null
}

const NATURAL_QUERY_PATTERN = /^([1-4]?\s?[A-Za-z][A-Za-z .]*?)\s+(\d+)(?::(\d+)(?:-(\d+))?)?$/
// "John 5-6" / "John 5–6": the whole-chapter range form the reading header itself
// displays for a continuous-reading window, accepted back as a query.
const NATURAL_CHAPTER_RANGE_PATTERN = /^([1-4]?\s?[A-Za-z][A-Za-z .]*?)\s+(\d+)\s*[-–]\s*(\d+)$/

function normalizeBookToken(token) {
  return token.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
}

function parseNaturalQuery(input) {
  const match = input.match(NATURAL_QUERY_PATTERN)
  if (match) {
    const [, bookToken, chapter, verse, endVerse] = match
    return {
      bookToken,
      chapter: Number(chapter),
      verse: verse === undefined ? undefined : Number(verse),
      endVerse: endVerse === undefined ? undefined : Number(endVerse),
    }
  }
  const rangeMatch = input.match(NATURAL_CHAPTER_RANGE_PATTERN)
  if (rangeMatch) {
    const [, bookToken, chapter, endChapter] = rangeMatch
    return { bookToken, chapter: Number(chapter), endChapter: Number(endChapter) }
  }
  return null
}

/**
 * Resolves a free-form query ("John 3", "Jn 3:16", "JHN.3.16", "John 3:16-18",
 * "JHN.3.16-JHN.3.18") into an AddressResolution against the given tocIndex
 * (buildTocIndex's output for the installed edition being resolved against).
 */
export function resolveQuery(query, tocIndex) {
  const trimmed = (query ?? '').trim()
  if (!trimmed) return { ok: false, reason: 'unparseable' }

  const canonical = parseCanonicalOsisQuery(trimmed)
  if (canonical) return resolveParsed(canonical, tocIndex)

  const natural = parseNaturalQuery(trimmed)
  if (natural) {
    const osisBook = BOOK_NAME_TO_OSIS.get(normalizeBookToken(natural.bookToken))
    if (!osisBook) return { ok: false, reason: 'unparseable' }
    return resolveParsed({ ...natural, book: osisBook }, tocIndex)
  }

  return { ok: false, reason: 'unparseable' }
}

// ---------------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------------

/** The set of every `bible:osis:BOOK.chapter.verse` address a parsed edition contains. */
export function buildAddressSet(parsedBooks) {
  const addresses = new Set()
  for (const book of parsedBooks) {
    for (const chapter of book.chapters) {
      for (const verse of chapter.verses) {
        addresses.add(toAddress(book.book, chapter.chapter, verse.verse))
      }
    }
  }
  return addresses
}

/**
 * Structural verse alignment: a base verse aligns one-to-one, high confidence, to any
 * target edition that has the identical OSIS address (shared eBible USFM versification).
 * If a target lacks the address (e.g. a WEB-only deuterocanon verse against ASV), the
 * alignment is 'unavailable' with a reason rather than a fuzzy guess.
 *
 * @param {Array<{ address: string }>} baseUnits
 * @param {Map<string, Set<string>>} targetEditionAddressSets targetEditionId -> address set
 */
export function alignment(baseUnits, targetEditionAddressSets) {
  const results = []
  for (const unit of baseUnits) {
    for (const [targetEditionId, addressSet] of targetEditionAddressSets) {
      if (addressSet.has(unit.address)) {
        results.push({
          baseAddress: unit.address,
          targetEditionId,
          targetAddresses: [unit.address],
          kind: 'one-to-one',
          confidence: 'high',
          evidence: 'Shared eBible USFM versification',
          alternatives: [],
        })
      } else {
        results.push({
          baseAddress: unit.address,
          targetEditionId,
          targetAddresses: [],
          kind: 'unavailable',
          confidence: 'high',
          evidence: 'Shared eBible USFM versification',
          reason: `${targetEditionId} does not contain a verse at ${unit.address}.`,
          alternatives: [],
        })
      }
    }
  }
  return results
}

// ---------------------------------------------------------------------------------
// Book name -> OSIS id map (protocanon + WEB deuterocanon)
// ---------------------------------------------------------------------------------

const ROMAN_NUMERAL = { 1: 'i', 2: 'ii', 3: 'iii', 4: 'iv' }
const ORDINAL_WORD = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' }

// [OSIS id, full name (without any leading number), optional short abbreviation stem,
// extra freeform aliases]. Numbered books (Samuel, Kings, ...) carry `number` and get
// "1 samuel"/"i samuel"/"first samuel"/"1sa"/"1 sa" generated automatically.
const BOOK_TABLE = [
  ['GEN', 'genesis', 'gen', ['ge', 'gn']],
  ['EXO', 'exodus', 'exod', ['exo', 'ex']],
  ['LEV', 'leviticus', 'lev', ['le', 'lv']],
  ['NUM', 'numbers', 'num', ['nu', 'nm']],
  ['DEU', 'deuteronomy', 'deut', ['deu', 'dt']],
  ['JOS', 'joshua', 'josh', ['jos', 'jsh']],
  ['JDG', 'judges', 'judg', ['jdg', 'jg']],
  ['RUT', 'ruth', 'ruth', ['rut', 'ru']],
  ['1SA', 'samuel', 'sam', ['sa'], 1],
  ['2SA', 'samuel', 'sam', ['sa'], 2],
  ['1KI', 'kings', 'kgs', ['ki'], 1],
  ['2KI', 'kings', 'kgs', ['ki'], 2],
  ['1CH', 'chronicles', 'chr', ['ch'], 1],
  ['2CH', 'chronicles', 'chr', ['ch'], 2],
  ['EZR', 'ezra', 'ezra', ['ezr']],
  ['NEH', 'nehemiah', 'neh', ['ne']],
  ['EST', 'esther', 'esth', ['est']],
  ['JOB', 'job', 'job', []],
  ['PSA', 'psalms', 'ps', ['psa', 'pss', 'psalm']],
  ['PRO', 'proverbs', 'prov', ['pro', 'pr']],
  ['ECC', 'ecclesiastes', 'eccl', ['ecc', 'ec']],
  ['SNG', 'song of solomon', 'song', ['sos', 'canticles', 'song of songs']],
  ['ISA', 'isaiah', 'isa', ['is']],
  ['JER', 'jeremiah', 'jer', ['je']],
  ['LAM', 'lamentations', 'lam', ['la']],
  ['EZK', 'ezekiel', 'ezek', ['eze', 'ezk']],
  ['DAN', 'daniel', 'dan', ['da']],
  ['HOS', 'hosea', 'hos', ['ho']],
  ['JOL', 'joel', 'joel', ['jl']],
  ['AMO', 'amos', 'amos', ['am']],
  ['OBA', 'obadiah', 'obad', ['oba', 'ob']],
  ['JON', 'jonah', 'jonah', ['jnh', 'jon']],
  ['MIC', 'micah', 'mic', ['mi']],
  ['NAM', 'nahum', 'nah', ['nam']],
  ['HAB', 'habakkuk', 'hab', []],
  ['ZEP', 'zephaniah', 'zeph', ['zep']],
  ['HAG', 'haggai', 'hag', []],
  ['ZEC', 'zechariah', 'zech', ['zec']],
  ['MAL', 'malachi', 'mal', []],
  ['MAT', 'matthew', 'matt', ['mat', 'mt']],
  ['MRK', 'mark', 'mrk', ['mk', 'mr']],
  ['LUK', 'luke', 'luke', ['luk', 'lk']],
  ['JHN', 'john', 'jn', ['jhn']],
  ['ACT', 'acts', 'acts', ['act']],
  ['ROM', 'romans', 'rom', []],
  ['1CO', 'corinthians', 'cor', ['co'], 1],
  ['2CO', 'corinthians', 'cor', ['co'], 2],
  ['GAL', 'galatians', 'gal', []],
  ['EPH', 'ephesians', 'eph', []],
  ['PHP', 'philippians', 'phil', ['php']],
  ['COL', 'colossians', 'col', []],
  ['1TH', 'thessalonians', 'thess', ['th'], 1],
  ['2TH', 'thessalonians', 'thess', ['th'], 2],
  ['1TI', 'timothy', 'tim', ['ti'], 1],
  ['2TI', 'timothy', 'tim', ['ti'], 2],
  ['TIT', 'titus', 'titus', ['tit']],
  ['PHM', 'philemon', 'phlm', ['phm']],
  ['HEB', 'hebrews', 'heb', []],
  ['JAS', 'james', 'jas', ['jm']],
  ['1PE', 'peter', 'pet', ['pe'], 1],
  ['2PE', 'peter', 'pet', ['pe'], 2],
  ['1JN', 'john', 'jn', [], 1],
  ['2JN', 'john', 'jn', [], 2],
  ['3JN', 'john', 'jn', [], 3],
  ['JUD', 'jude', 'jude', ['jud', 'jd']],
  ['REV', 'revelation', 'rev', ['revelation of john', 'apocalypse']],
  // WEB deuterocanon
  ['TOB', 'tobit', 'tob', []],
  ['JDT', 'judith', 'jdt', []],
  ['ESG', 'esther greek', 'esg', ['additions to esther', 'greek esther']],
  ['WIS', 'wisdom of solomon', 'wis', ['wisdom']],
  ['SIR', 'sirach', 'sir', ['ecclesiasticus']],
  ['BAR', 'baruch', 'bar', []],
  ['1MA', 'maccabees', 'macc', ['mac'], 1],
  ['2MA', 'maccabees', 'macc', ['mac'], 2],
  ['3MA', 'maccabees', 'macc', ['mac'], 3],
  ['4MA', 'maccabees', 'macc', ['mac'], 4],
  ['1ES', 'esdras', 'esd', [], 1],
  ['2ES', 'esdras', 'esd', [], 2],
  ['MAN', 'prayer of manasseh', 'man', ['manasseh']],
  ['PS2', 'psalm 151', 'ps151', []],
  ['DAG', 'daniel greek', 'dag', ['additions to daniel', 'greek daniel']],
]

function buildBookNameMap() {
  const map = new Map()
  const add = (alias, id) => {
    const normalized = normalizeBookToken(alias)
    if (normalized) map.set(normalized, id)
  }

  for (const [id, name, abbrev, aliases, number] of BOOK_TABLE) {
    add(id, id)
    if (number === undefined) {
      add(name, id)
      if (abbrev) add(abbrev, id)
      for (const alias of aliases) add(alias, id)
    } else {
      add(`${number} ${name}`, id)
      add(`${ROMAN_NUMERAL[number]} ${name}`, id)
      add(`${ORDINAL_WORD[number]} ${name}`, id)
      if (abbrev) {
        add(`${number}${abbrev}`, id)
        add(`${number} ${abbrev}`, id)
      }
      for (const alias of aliases) {
        add(`${number}${alias}`, id)
        add(`${number} ${alias}`, id)
      }
    }
  }
  return map
}

const LOWERCASE_BOOK_TITLE_WORDS = new Set(['of'])

function formatCanonicalBookLabel(name, number) {
  const titled = name
    .split(' ')
    .map((word, index) => (index > 0 && LOWERCASE_BOOK_TITLE_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
  return number === undefined ? titled : `${number} ${titled}`
}

export const OSIS_TO_BOOK_LABEL = new Map(
  BOOK_TABLE.map(([id, name, _abbrev, _aliases, number]) => [id, formatCanonicalBookLabel(name, number)]),
)

/** Canonical English display label for a 3-letter OSIS book code (e.g. `'MRK'` -> `'Mark'`). */
export function bookLabelForOsis(bookId) {
  if (typeof bookId !== 'string' || !bookId) return ''
  return OSIS_TO_BOOK_LABEL.get(bookId) ?? bookId
}

/** Formats a canonical `bible:osis:...` address into a reader-facing display address (e.g. `'Mark 7:31'`). */
export function formatOsisDisplayAddress(address) {
  const scope = parseAddress(address)
  if (!scope) return String(address ?? '')
  return describeScope(scope, bookLabelForOsis(scope.book))
}

export const BOOK_NAME_TO_OSIS = buildBookNameMap()

// ---------------------------------------------------------------------------------
// issue #19: Bible in-text entity spans (name-form matching against attested verses only).
// Bible-specific matching rules, so they live in this adapter; corpus-registry.mjs declares
// decorateBibleUnits as the Bible's decorateUnits hook, and corpus-service.mjs re-exports
// these for its pre-existing test imports.
// ---------------------------------------------------------------------------------

// A Unicode letter, number, or combining mark counts as a "word" character for boundary
// purposes -- a form only matches when neither the character immediately before nor
// immediately after it is one, so "Ur" never matches inside "Urim" and "Jose" never
// matches inside a decomposed "Jose" + combining accent, while still matching at
// punctuation, whitespace, or text boundaries.
const WORD_CHARACTER_RE = /[\p{L}\p{N}\p{M}]/u

function isWordCharacter(character) {
  return character !== undefined && WORD_CHARACTER_RE.test(character)
}

// Every case-sensitive, word-boundary occurrence of `form` in `text`, left to right.
function findFormOccurrences(text, form) {
  const occurrences = []
  if (!form) return occurrences
  let searchFrom = 0
  while (searchFrom <= text.length - form.length) {
    const start = text.indexOf(form, searchFrom)
    if (start === -1) break
    const end = start + form.length
    if (!isWordCharacter(text[start - 1]) && !isWordCharacter(text[end])) {
      occurrences.push({ start, end })
    }
    searchFrom = start + 1
  }
  return occurrences
}

// Generic geographic headwords that Early Modern Bibles frequently print in lowercase inside
// multi-word place names ("the sea of Galile", "the land of Israel", "the riuer Iordan").
const LOWERCASEABLE_GEO_HEADWORDS = new Set([
  'Sea', 'Mount', 'River', 'Land', 'City', 'Valley', 'Lake', 'Brook',
  'Wilderness', 'Plains', 'Desert', 'Island', 'Coast', 'Borders',
])

/**
 * 1-to-1 UTF-16-preserving Early Modern letter normalization (`J <-> I`, `V <-> U`).
 * Because every mapped code unit stays a single UTF-16 code unit, any `[start, end)` match
 * found in `normalizeEarlyModernLetters(text)` maps to the exact same slice in `text`.
 */
export function normalizeEarlyModernLetters(text) {
  return String(text ?? '').replace(/[JjVv]/gu, (ch) => {
    if (ch === 'J') return 'I'
    if (ch === 'j') return 'i'
    if (ch === 'V') return 'U'
    return 'u'
  })
}

// 1-to-1 single-code-unit folding for acute/grave/circumflex/diaeresis Latin vowels found in
// European/Nordic Bible orthography (e.g. Norwegian "Kyréne" -> "Kyrene"). Preserves Nordic
// letters (æ, ø, å) and UTF-16 code-unit length so match offsets slice the original text verbatim.
const FOLDED_LATIN_VOWELS = new Map([
  ['Á', 'A'], ['À', 'A'], ['Â', 'A'], ['á', 'a'], ['à', 'a'], ['â', 'a'],
  ['É', 'E'], ['È', 'E'], ['Ê', 'E'], ['Ë', 'E'], ['é', 'e'], ['è', 'e'], ['ê', 'e'], ['ë', 'e'],
  ['Í', 'I'], ['Ì', 'I'], ['Î', 'I'], ['Ï', 'I'], ['í', 'i'], ['ì', 'i'], ['î', 'i'], ['ï', 'i'],
  ['Ó', 'O'], ['Ò', 'O'], ['Ô', 'O'], ['ó', 'o'], ['ò', 'o'], ['ô', 'o'],
  ['Ú', 'U'], ['Ù', 'U'], ['Û', 'U'], ['ú', 'u'], ['ù', 'u'], ['û', 'u'],
  ['Ý', 'Y'], ['ý', 'y'], ['ÿ', 'y'],
])

function normalizeBiblicalMatchLetters(text) {
  return normalizeEarlyModernLetters(text).replace(/[ÁÀÂáàâÉÈÊËéèêëÍÌÎÏíìîïÓÒÔóòôÚÙÛúùûÝýÿ]/gu, (ch) => FOLDED_LATIN_VOWELS.get(ch) ?? ch)
}

// Established irregular biblical localizations (Norwegian / Nordic / European spellings that
// cannot be derived purely by regular letter substitution). Applied strictly to attested
// canonical forms under the same case-sensitive, word-boundary, and ambiguity-dropping rules.
const CANONICAL_BIBLICAL_LOCALIZATIONS = new Map([
  // Multi-word places and epithets
  ['Christ', [
    'Kristus', 'Krist', 'Messias', 'Messiah', 'Christus', 'Cristo', 'Christos',
    'Mesías', 'Messie', 'Messia', 'Chrystus', 'Mesjasz', 'Mesiáš', 'Kristur', 'Messías',
    'Mesih', 'Mesias', 'Kristo', 'Masihi',
    'Мессия', 'Месія', 'Христос', 'Μεσσίας', 'Χριστός', 'المسيح', 'مسيح', 'مسيا', 'مسیح', 'משיח',
    '弥赛亚', '彌賽亞', '基督', 'メシア', 'キリスト', '메시아', '그리스도',
  ]],
  ['Messiah', [
    'Messias', 'Christ', 'Kristus', 'Krist', 'Christus', 'Cristo', 'Christos',
    'Mesías', 'Messie', 'Messia', 'Chrystus', 'Mesjasz', 'Mesiáš', 'Kristur', 'Messías',
    'Mesih', 'Mesias', 'Kristo', 'Masihi',
    'Мессия', 'Месія', 'Христос', 'Μεσσίας', 'Χριστός', 'المسيح', 'مسيح', 'مسيا', 'مسیح', 'משיח',
    '弥赛亚', '彌賽亞', '基督', 'メシア', 'キリスト', '메시아', '그리스도',
  ]],
  ['Messias', ['Messiah', 'Christ', 'Kristus', 'Krist', 'Christus', 'Cristo', 'Mesías', 'Messie', 'Messia']],
  ['Mount of Olives', ['Oljeberget', 'Olivenberget', 'Oljefjellet']],
  ['Sea of Galilee', ['Galileasjøen', 'Gennesaretsjøen', 'Gennesaret-sjøen', 'Galilea-sjøen', 'Tiberiassjøen']],
  ['Caesarea Philippi', ['Cæsarea Filippi', 'Kesarea Filippi']],
  ['John the Baptist', ['Johannes døperen', 'Døperen Johannes']],
  ['Dead Sea', ['Dødehavet']],
  ['Red Sea', ['Rødehavet', 'Sivhavet']],
  ['Garden of Eden', ['Edens hage']],
  ['Mount Sinai', ['Sinaifjellet', 'Sinai-fjellet']],
  ['Mount Zion', ['Sions berg', 'Sionfjellet']],
  ['Mount Carmel', ['Karmelfjellet']],
  ['Mount Hermon', ['Hermonfjellet']],
  ['Jordan River', ['Jordanelven', 'Jordanelva']],
  // People
  ['James', ['Jakob']],
  ['Jacob', ['Jakob']],
  ['John', ['Johannes']],
  ['Paul', ['Paulus']],
  ['Saul', ['Saulus']],
  ['Mary', ['Maria']],
  ['Andrew', ['Andreas']],
  ['Elijah', ['Elia', 'Elias']],
  ['Elisha', ['Elisja', 'Elisa']],
  ['Isaiah', ['Jesaja', 'Esaias']],
  ['Jeremiah', ['Jeremia', 'Jeremias']],
  ['Ezekiel', ['Esekiel']],
  ['Joshua', ['Josva']],
  ['Jonah', ['Jona', 'Jonas']],
  ['Solomon', ['Salomo']],
  ['Herod', ['Herodes']],
  ['Pilate', ['Pilatus']],
  ['Philip', ['Filip']],
  ['Stephen', ['Stefanus']],
  ['Mark', ['Markus']],
  ['Luke', ['Lukas']],
  ['Matthew', ['Matteus']],
  ['Timothy', ['Timoteus']],
  ['Zechariah', ['Sakarias', 'Sakarja']],
  ['Zacharias', ['Sakarias', 'Sakarja']],
  ['Caiaphas', ['Kaifas']],
  ['Cephas', ['Kefas']],
  ['Joseph', ['Josef']],
  ['Isaac', ['Isak']],
  ['Thomas', ['Tomas']],
  ['Martha', ['Marta']],
  ['Lazarus', ['Lasarus']],
  ['Cornelius', ['Kornelius']],
  ['Zebedee', ['Sebedeus']],
  ['Bartholomew', ['Bartolomeus']],
  ['Thaddaeus', ['Taddeus']],
  ['Nicodemus', ['Nikodemus']],
  ['Zacchaeus', ['Sakkeus']],
  ['Matthias', ['Mattias']],
  ['Sapphira', ['Saffira']],
  ['Aquila', ['Akvila']],
  ['Priscilla', ['Priskilla']],
  ['Philemon', ['Filemon']],
  ['Epaphras', ['Epafras']],
  ['Epaphroditus', ['Epafroditus']],
  ['Tychicus', ['Tykikus']],
  ['Felix', ['Feliks']],
  ['Quirinius', ['Kvirinius']],
  ['Claudius', ['Klaudius']],
  ['Archelaus', ['Arkelaus']],
  ['Elizabeth', ['Elisabet']],
  ['Elisabeth', ['Elisabet']],
  ['Bartimaeus', ['Bartimeus']],
  ['Malchus', ['Malkus']],
  ['Dorcas', ['Dorkas']],
  ['Tabitha', ['Tabita']],
  ['Aeneas', ['Eneas']],
  ['Eutychus', ['Evtykus']],
  ['Crispus', ['Krispus']],
  ['Sosthenes', ['Sostenes']],
  ['Aristarchus', ['Aristarkus']],
  ['Gaius', ['Gajus']],
  ['Jude', ['Judas']],
  ['Noah', ['Noa']],
  ['Aaron', ['Aron']],
  ['Miriam', ['Mirjam']],
  ['Sarah', ['Sara']],
  ['Rebekah', ['Rebekka']],
  ['Rebecca', ['Rebekka']],
  ['Rachel', ['Rakel']],
  ['Leah', ['Lea']],
  ['Judah', ['Juda']],
  ['Reuben', ['Ruben']],
  ['Ephraim', ['Efraim']],
  ['Manasseh', ['Manasse']],
  ['Ruth', ['Rut']],
  ['Hannah', ['Hanna']],
  ['Jonathan', ['Jonatan']],
  ['Bathsheba', ['Batseba']],
  ['Rehoboam', ['Rehabeam']],
  ['Ahab', ['Akab']],
  ['Jezebel', ['Jesabel']],
  ['Hezekiah', ['Hiskia']],
  ['Josiah', ['Josjia']],
  ['Nehemiah', ['Nehemja']],
  ['Ezra', ['Esra']],
  ['Esther', ['Ester']],
  ['Mordecai', ['Mordekai']],
  ['Nebuchadnezzar', ['Nebukadnesar']],
  ['Cyrus', ['Kyros']],
  ['Darius', ['Dareios']],
  ['Obadiah', ['Obadja']],
  ['Micah', ['Mika']],
  ['Zephaniah', ['Sefanja']],
  ['Malachi', ['Malaki']],
  ['Melchizedek', ['Melkisedek']],
  ['Enoch', ['Enok']],
  ['Methuselah', ['Metusalah', 'Metusalem']],
  ['Boaz', ['Boas']],
  ['Jesse', ['Isai']],
  ['Pharaoh', ['Farao']],
  ['Magdalene', ['Magdalena']],
  // Places
  ['Bethany', ['Betania']],
  ['Bethphage', ['Betfage']],
  ['Bethlehem', ['Betlehem']],
  ['Bethsaida', ['Betsaida']],
  ['Nazareth', ['Nasaret']],
  ['Capernaum', ['Kapernaum']],
  ['Galilee', ['Galilea']],
  ['Jericho', ['Jeriko']],
  ['Damascus', ['Damaskus']],
  ['Antioch', ['Antiokia', 'Antiochia']],
  ['Ephesus', ['Efesos']],
  ['Corinth', ['Korint']],
  ['Athens', ['Athen', 'Aten']],
  ['Rome', ['Roma']],
  ['Cyprus', ['Kypros']],
  ['Crete', ['Kreta']],
  ['Macedonia', ['Makedonia']],
  ['Golgotha', ['Golgata']],
  ['Gethsemane', ['Getsemane']],
  ['Cana', ['Kana']],
  ['Canaan', ['Kanaan']],
  ['Zion', ['Sion']],
  ['Ethiopia', ['Etiopia']],
  ['Sodom', ['Sodoma']],
  ['Gomorrah', ['Gomorra']],
  ['Nineveh', ['Ninive']],
  ['Tyre', ['Tyrus']],
  ['Caesarea', ['Cæsarea', 'Kesarea']],
  ['Thessalonica', ['Tessalonika', 'Tessaloniki']],
  ['Philippi', ['Filippi']],
  ['Colossae', ['Kolossai', 'Kolosse']],
  ['Cappadocia', ['Kappadokia']],
  ['Bithynia', ['Bitynia']],
  ['Cilicia', ['Kilikia']],
  ['Pamphylia', ['Pamfylia']],
  ['Phrygia', ['Frygia']],
  ['Pergamum', ['Pergamon']],
  ['Perga', ['Perge']],
  ['Thyatira', ['Tyatira']],
  ['Sardis', ['Sardes']],
  ['Philadelphia', ['Filadelfia']],
  ['Laodicea', ['Laodikea']],
  ['Joppa', ['Joppe', 'Jaffa']],
  ['Achaia', ['Akaia']],
  ['Berea', ['Berøa']],
  ['Beroea', ['Berøa']],
  ['Cyrene', ['Kyrene']],
  ['Phoenicia', ['Fønikia']],
  ['Decapolis', ['Dekapolis']],
  ['Chorazin', ['Korasin']],
  ['Cenchreae', ['Kenkreæ', 'Kenkrea']],
  ['Iconium', ['Ikonium']],
  ['Paphos', ['Pafos']],
  ['Seleucia', ['Seleukia']],
  ['Amphipolis', ['Amfipolis']],
  ['Areopagus', ['Areopagos']],
  ['Miletus', ['Milet']],
  ['Tarsus', ['Tarsos']],
  ['Syracuse', ['Syrakus']],
  ['Melita', ['Malta']],
  ['Sychar', ['Sykar']],
  ['Siloam', ['Siloa']],
  ['Bethesda', ['Betesda']],
  ['Kidron', ['Kedron']],
  ['Shechem', ['Sikem']],
  ['Sichem', ['Sikem']],
  ['Bethel', ['Betel']],
  ['Beersheba', ['Beersjeba', 'Berseba']],
  ['Chaldea', ['Kaldea']],
  ['Euphrates', ['Eufrat']],
  ['Nile', ['Nilen']],
  ['Lebanon', ['Libanon']],
  ['Carmel', ['Karmel']],
  ['Bashan', ['Basan']],
  ['Midian', ['Midjan']],
  ['Cush', ['Kusj']],
  ['Tarshish', ['Tarsis']],
  ['Ophir', ['Ofir']],
  ['Trachonitis', ['Trakonitis']],
  ['Syrophoenicia', ['Syro-Fønikia']],
  ['Dalmanutha', ['Dalmanuta']],
  ['Greece', ['Hellas', 'Grekenland']],
  ['Italy', ['Italia']],
  ['Spain', ['Spania']],
  ['Lycaonia', ['Lykaonia']],
  ['Lycia', ['Lykia']],
  ['Rhodes', ['Rhodos']],
  ['Chios', ['Kios']],
  ['Sharon', ['Saron']],
  ['Azotus', ['Asjdod']],
  ['Ashdod', ['Asjdod']],
  ['Ashkelon', ['Asjkelon']],
  ['Gaza', ['Gasa']],
  ['Zarephath', ['Sarepta']],
  ['Shunem', ['Sjunem']],
  ['Shiloh', ['Sjilo']],
  ['Kadesh', ['Kadesj']],
])

/**
 * Systematic Nordic/European biblical transliteration helper derived from a single proper-noun
 * token: `qu->kv`, `ph->f`, `th->t`, `ch->k`, `c->k`, `z->s`, `x->ks`, `oe->ø`, plus Latin/
 * Greek/Nordic ending correspondences (`-us->-os`, `-um->-on`, `-e->-a`, `-a->-e`, `-ae->-ai/-e`,
 * `-ns->-n`). Bounded per token so it never causes combinatorial explosion.
 */
function deriveNordicBiblicalTransliterations(w) {
  if (w.length < 4) return []
  const out = []
  const full = w
    .replace(/Qu/gu, 'Kv').replace(/qu/gu, 'kv')
    .replace(/Ph/gu, 'F').replace(/ph/gu, 'f')
    .replace(/Th/gu, 'T').replace(/th/gu, 't')
    .replace(/Ch/gu, 'K').replace(/ch/gu, 'k')
    .replace(/C/gu, 'K').replace(/c/gu, 'k')
    .replace(/Z/gu, 'S').replace(/z/gu, 's')
    .replace(/x/gu, 'ks')
    .replace(/oe/gu, 'ø')
  if (full !== w) out.push(full)

  // Consonant-only pass keeping z/x intact (e.g. Nazareth -> Nazaret, Gaz- kept).
  const withoutZ = w
    .replace(/Qu/gu, 'Kv').replace(/qu/gu, 'kv')
    .replace(/Ph/gu, 'F').replace(/ph/gu, 'f')
    .replace(/Th/gu, 'T').replace(/th/gu, 't')
    .replace(/Ch/gu, 'K').replace(/ch/gu, 'k')
    .replace(/C/gu, 'K').replace(/c/gu, 'k')
    .replace(/oe/gu, 'ø')
  if (withoutZ !== w && withoutZ !== full) out.push(withoutZ)

  for (const base of [w, ...out]) {
    if (base.length >= 5 && base.endsWith('us')) out.push(`${base.slice(0, -2)}os`)
    if (base.length >= 5 && base.endsWith('um')) out.push(`${base.slice(0, -2)}on`)
    if (base.length >= 5 && base.endsWith('e') && !base.endsWith('ee')) out.push(`${base.slice(0, -1)}a`)
    if (base.length >= 5 && base.endsWith('a') && !base.endsWith('ia')) out.push(`${base.slice(0, -1)}e`)
    if (base.length >= 5 && base.endsWith('ae')) out.push(`${base.slice(0, -2)}ai`, `${base.slice(0, -2)}e`)
    if (base.length >= 5 && base.endsWith('ns')) out.push(base.slice(0, -1))
  }
  return out
}

/**
 * Systematic Early Modern English + Nordic/European biblical orthographic variant generator for
 * a single proper-noun word token: handles `ae/æ <-> e`, `Cae- <-> Ce-`, `Jer- <-> Hier-`,
 * `-ee <-> -e/-ea`, `-hem <-> -em`, `Beth-` hyphenation/de-hyphenation, `-y <-> -ia/-ie`,
 * `-e <-> -us` / consonant `-us`, trailing `-ah -> -a`, and Nordic transliteration rules
 * (`th->t`, `ph->f`, `ch->k`, `c->k`, `z->s`, `qu->kv`, `oe->ø`, `-us->-os`, etc.).
 */
function generateEarlyModernWordVariants(word) {
  if (!/\p{Script=Latin}/u.test(word)) return [word]
  const variants = new Set([word])
  const expand = (derive) => {
    for (const current of [...variants]) {
      for (const next of derive(current)) {
        if (next) variants.add(next)
      }
    }
  }

  // æ / ae / e & Cae- <-> Ce- (Caesarea <-> Cesarea / Cæsarea, Judaea <-> Judea)
  expand((w) => {
    const out = []
    if (w.includes('æ')) {
      out.push(w.replace(/æ/gu, 'ae'), w.replace(/æ/gu, 'e'))
    }
    if (w.includes('Æ')) {
      out.push(w.replace(/Æ/gu, 'Ae'), w.replace(/Æ/gu, 'E'))
    }
    if (/ae/u.test(w)) {
      out.push(w.replace(/ae/gu, 'e'), w.replace(/ae/gu, 'æ'))
    }
    if (/Ae/u.test(w)) {
      out.push(w.replace(/Ae/gu, 'E'), w.replace(/Ae/gu, 'Æ'))
    }
    if (w.length >= 5 && /^Ce(?=[a-z])/u.test(w)) {
      out.push(`Cae${w.slice(2)}`)
    }
    if (w.length >= 5 && /ea$/u.test(w) && !/aea$/u.test(w)) {
      out.push(`${w.slice(0, -2)}aea`)
    }
    return out
  })

  // Jer- <-> Hier- (Jerusalem <-> Hierusalem, Jericho <-> Hiericho)
  expand((w) => {
    const out = []
    if (w.length >= 5 && /^[JI]er/u.test(w)) out.push(`Hier${w.slice(3)}`)
    if (w.length >= 6 && /^Hier/u.test(w)) out.push(`Jer${w.slice(4)}`, `Ier${w.slice(4)}`)
    return out
  })

  // -ee <-> -e / -ea (Galilee <-> Galile / Galilea)
  expand((w) => {
    const out = []
    if (w.length >= 4 && w.endsWith('ee')) out.push(w.slice(0, -1), `${w.slice(0, -2)}ea`)
    else if (w.length >= 5 && w.endsWith('e')) out.push(`${w}e`)
    return out
  })

  // -hem <-> -em (Bethlehem <-> Bethleem)
  expand((w) => {
    const out = []
    if (w.length >= 5 && w.endsWith('hem')) out.push(`${w.slice(0, -3)}em`)
    else if (w.length >= 5 && w.endsWith('em')) out.push(`${w.slice(0, -2)}hem`)
    return out
  })

  // Optional Beth- hyphenation and de-hyphenation (Bethlehem -> Beth-lehem / Beth-leem, Bar-Jesus -> Barjesus)
  expand((w) => {
    const out = []
    if (w.includes('-')) {
      out.push(w.replace(/-/gu, ''))
      const parts = w.split('-').filter(Boolean)
      if (parts.length > 1) {
        out.push(parts.map((part, index) => (index === 0 ? part : part.toLowerCase())).join(''))
      }
    }
    if (w.length >= 6 && /^Beth(?=[A-Za-z])/u.test(w)) out.push(`Beth-${w.slice(4)}`)
    return out
  })

  // -y <-> -ia / -ie (Bethany <-> Bethania, Italy <-> Italia / Italie)
  expand((w) => {
    const out = []
    if (w.length >= 4 && w.endsWith('y')) out.push(`${w.slice(0, -1)}ia`, `${w.slice(0, -1)}ie`)
    else if (w.length >= 5 && w.endsWith('ia')) out.push(`${w.slice(0, -2)}y`)
    else if (w.length >= 5 && w.endsWith('ie')) out.push(`${w.slice(0, -2)}y`)
    return out
  })

  // -e <-> -us and consonant + -us (Tyre <-> Tyrus, Corinth <-> Corinthus)
  expand((w) => {
    const out = []
    if (w.length >= 4 && w.endsWith('e') && !w.endsWith('ee')) out.push(`${w.slice(0, -1)}us`)
    else if (w.length >= 5 && w.endsWith('us')) out.push(`${w.slice(0, -2)}e`, w.slice(0, -2))
    else if (w.length >= 5 && /[b-df-hj-np-rt-z]$/u.test(w)) out.push(`${w}us`)
    return out
  })

  // Optional trailing -h after a (Judah -> Juda / Iuda, Jonah -> Jona, Ramah -> Rama)
  expand((w) => {
    if (w.length >= 4 && w.endsWith('ah')) return [w.slice(0, -1)]
    return []
  })

  // Nordic/European systematic transliterations applied cleanly over derived variants
  // (e.g. Bethany -> Bethania -> Betania, Bethlehem -> Betlehem, Nazareth -> Nasaret,
  // Bethphage -> Betfage, Cyprus -> Kypros, Jericho -> Jeriko, Lazarus -> Lasarus).
  expand(deriveNordicBiblicalTransliterations)

  // Canonical single-word irregular localizations (e.g. James -> Jakob, John -> Johannes,
  // Paul -> Paulus, Herod -> Herodes, Pilate -> Pilatus, Elijah -> Elia, Isaiah -> Jesaja).
  for (const localized of CANONICAL_BIBLICAL_LOCALIZATIONS.get(word) ?? []) {
    if (localized) variants.add(localized)
  }

  return [...variants]
}

// Cleans TIPNR line-break slash markers ("Sergius/ Paulus" -> "Sergius Paulus", "Adami/-nekeb" -> "Adami-nekeb").
function cleanTipnrSlashForm(form) {
  return String(form ?? '')
    .trim()
    .replace(/\s*\/-\s*/gu, '-')
    .replace(/\s*\/\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Generates Early Modern + Nordic/European biblical orthographic spelling variants (letter-
 * normalized via `normalizeBiblicalMatchLetters`) for a canonical entity form, preserving
 * proper-noun capitalization discipline (plus ALL-CAPS for forms of length >= 3, e.g.
 * `Jesus` -> `Iesus`, `IESUS` matching `IESVS`).
 *
 * @param {string} form
 * @returns {string[]}
 */
export function generateEarlyModernOrthographicForms(form) {
  const trimmed = cleanTipnrSlashForm(form)
  if (!trimmed) return []

  const tokens = trimmed.split(/\s+/u)
  const perToken = tokens.map((token, index) => {
    // Only expand proper-noun tokens (initial uppercase) so lowercase connectors stay intact.
    if (!/^\p{Lu}/u.test(token)) return [token]
    const variants = generateEarlyModernWordVariants(token)
    if (index === 0 && tokens.length > 1 && LOWERCASEABLE_GEO_HEADWORDS.has(token)) {
      variants.push(token.toLowerCase())
    }
    return variants
  })

  // Bounded cartesian product (most forms have 1-3 words, so this stays tiny).
  let phrases = ['']
  for (let index = 0; index < perToken.length; index += 1) {
    const next = []
    const sep = index === 0 ? '' : ' '
    for (const prefix of phrases) {
      for (const wordVariant of perToken[index]) {
        next.push(`${prefix}${sep}${wordVariant}`)
        if (next.length >= 96) break
      }
      if (next.length >= 96) break
    }
    phrases = next
  }

  // Always include whole-phrase canonical localizations (e.g. "Mount of Olives" -> "Oljeberget",
  // "Sea of Galilee" -> "Galileasjøen", "Bethany" -> "Betania") so they are never truncated.
  const wholeLocalizations = CANONICAL_BIBLICAL_LOCALIZATIONS.get(trimmed)
  if (wholeLocalizations) {
    phrases = [...wholeLocalizations, ...phrases]
  }

  const normalized = new Set()
  for (const phrase of phrases) {
    if (!/\p{Script=Latin}/u.test(phrase)) continue
    const norm = normalizeBiblicalMatchLetters(phrase)
    if (norm) normalized.add(norm)
    if (phrase.length >= 3 && /\p{L}/u.test(phrase)) {
      const upperNorm = normalizeBiblicalMatchLetters(phrase.toUpperCase())
      if (upperNorm) normalized.add(upperNorm)
    }
  }
  return [...normalized]
}

// ---------------------------------------------------------------------------------
// Script-aware biblical proper-name matching across all 49 Study catalog languages
// (Hebrew niqqud + proclitic prefixes, Arabic/Persian/Urdu tashkeel + alef/yeh/kaf
// normalization + proclitics, polytonic Greek + declensions, Cyrillic declensions,
// spaceless CJK/Thai/Myanmar, Korean Hangul + particles, Indic/Dravidian agglutinative
// suffixes, and Latin diacritic-insensitive + conservative case-inflection matching).
// Every normalized match maps back to exact original UTF-16 code-unit offsets so
// `text.slice(span.start, span.end) === span.label` always holds verbatim.
// ---------------------------------------------------------------------------------

const HEBREW_CHAR_RE = /[\u0590-\u05FF]/u
const HEBREW_LETTER_RE = /[\u05D0-\u05EA]/u
// Hebrew cantillation + niqqud combining marks ONLY (excludes U+05BE maqqef, U+05C0 paseq,
// U+05C3 sof pasuq punctuation `׃`, and U+05C6 nun hafukha).
const HEBREW_MARK_RE = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/u

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u
const ARABIC_LETTER_RE = /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3\u06D5]/u
const ARABIC_MARK_RE = /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/u

const GREEK_CHAR_RE = /[\u0370-\u03FF\u1F00-\u1FFF]/u
const CYRILLIC_CHAR_RE = /[\u0400-\u04FF]/u
const HANGUL_CHAR_RE = /\p{Script=Hangul}/u
const SPACELESS_SCRIPT_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Myanmar}\p{M}\s·・ー]+$/u
const SPACELESS_CORE_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Myanmar}]/u
const INDIC_SCRIPT_RE = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Tamil}\p{Script=Telugu}]/u
const INDIC_VIRAMA_END_RE = /[\u094D\u09CD\u0A4D\u0ACD\u0BCD\u0C4D\u0CCD\u0D4D]$/u
const COMBINING_MARK_RE = /\p{M}/u

const HEBREW_PROCLITIC_PREFIX_RE = /^(?:[ובלמכהש]|ו[בלמכהש]|ש[בלמכה]|מ[ה]|[בלכ]ה)$/u
const ARABIC_PROCLITIC_PREFIX_RE = /^(?:[وبلفك]|ال|لل|وال|بال|فال|كال|ولل|وب|ول|وف|وك|وبال|ولال|وفال|وكال)$/u

// Standard Korean postpositional particles attaching directly to proper nouns (with optional
// royal title `왕` before the particle, e.g. `히스기야왕이`, `다윗왕이`, and 1-2 chained particles).
const KOREAN_PARTICLE_UNIT = '(?:께서|께|에게로|에게서|에게|에서|으로|로|부터|까지|보다|처럼|같이|만큼|마다|이라도|라도|이나마|이나|나|이라|라|이며|며|이시요|이요|요|이여|여|은|는|이|가|을|를|의|에|와|과|도|만|뿐|야|아)'
const KOREAN_PARTICLE_TAIL_RE = new RegExp(`^(?:왕)?${KOREAN_PARTICLE_UNIT}{1,2}$`, 'u')

const ARABIC_LETTER_FOLD = new Map([
  ['أ', 'ا'], ['إ', 'ا'], ['آ', 'ا'], ['ٱ', 'ا'],
  ['ى', 'ي'], ['ی', 'ي'], ['ئ', 'ي'], ['ے', 'ي'], ['ێ', 'ي'],
  ['ک', 'ك'], ['ة', 'ه'], ['ؤ', 'و'],
])

const LATIN_SPECIAL_FOLD = new Map([
  ['Đ', 'D'], ['đ', 'd'], ['Ł', 'L'], ['ł', 'l'], ['İ', 'I'], ['ı', 'i'],
  ['Ø', 'O'], ['ø', 'o'],
])

/**
 * Normalizes `text` for a given script mode while recording exact original UTF-16 code-unit
 * `[origStarts[i], origEnds[i])` bounds for every character `i` in `norm`. Dropped combining
 * marks (Hebrew niqqud/cantillation, Arabic tashkeel/tatweel, Greek/Latin diacritics) extend
 * the preceding emitted character's `origEnds` so sliced spans never truncate trailing marks.
 *
 * @param {string} text
 * @param {'hebrew'|'arabic'|'greek'|'cyrillic'|'latin'} mode
 * @returns {{ norm: string, origStarts: number[], origEnds: number[] }}
 */
export function buildNormalizedTextView(text, mode) {
  const source = String(text ?? '')
  const chars = []
  const origStarts = []
  const origEnds = []
  const appendMarkToPrev = (endOffset) => {
    if (origEnds.length > 0) origEnds[origEnds.length - 1] = endOffset
  }
  const emit = (str, startOffset, endOffset) => {
    for (let k = 0; k < str.length; k += 1) {
      chars.push(str[k])
      origStarts.push(startOffset)
      origEnds.push(endOffset)
    }
  }

  let i = 0
  while (i < source.length) {
    const cp = source.codePointAt(i)
    const charLen = cp > 0xffff ? 2 : 1
    const ch = source.slice(i, i + charLen)
    const next = i + charLen

    if (mode === 'hebrew') {
      if (HEBREW_MARK_RE.test(ch)) {
        appendMarkToPrev(next)
      } else if (ch === '\u05BE') {
        emit(' ', i, next)
      } else {
        emit(ch, i, next)
      }
    } else if (mode === 'arabic') {
      if (ARABIC_MARK_RE.test(ch)) {
        appendMarkToPrev(next)
      } else if (ch === '\u200C') {
        emit(' ', i, next)
      } else {
        emit(ARABIC_LETTER_FOLD.get(ch) ?? ch, i, next)
      }
    } else if (mode === 'greek') {
      if (COMBINING_MARK_RE.test(ch)) {
        appendMarkToPrev(next)
      } else {
        const stripped = ch.normalize('NFD').replace(/\p{M}+/gu, '').replace(/ς/gu, 'σ')
        if (stripped) emit(stripped, i, next)
        else appendMarkToPrev(next)
      }
    } else if (mode === 'cyrillic') {
      if (COMBINING_MARK_RE.test(ch)) {
        appendMarkToPrev(next)
      } else if (ch === 'ё') {
        emit('е', i, next)
      } else if (ch === 'Ё') {
        emit('Е', i, next)
      } else {
        emit(ch, i, next)
      }
    } else if (mode === 'latin') {
      if (COMBINING_MARK_RE.test(ch)) {
        appendMarkToPrev(next)
      } else {
        const mapped = LATIN_SPECIAL_FOLD.get(ch)
        const stripped = mapped ?? ch.normalize('NFD').replace(/\p{M}+/gu, '')
        if (stripped) emit(stripped, i, next)
        else appendMarkToPrev(next)
      }
    } else {
      emit(ch, i, next)
    }

    i = next
  }

  return { norm: chars.join(''), origStarts, origEnds }
}

function normalizeForScript(value, mode) {
  return buildNormalizedTextView(value, mode).norm.replace(/\s+/gu, ' ').trim()
}

function isSpacelessScriptForm(form) {
  return typeof form === 'string'
    && form.length >= 2
    && SPACELESS_CORE_RE.test(form)
    && SPACELESS_SCRIPT_RE.test(form)
}

function isHangulForm(form) {
  return typeof form === 'string'
    && form.length >= 2
    && HANGUL_CHAR_RE.test(form)
    && /^[\p{Script=Hangul}\s]+$/u.test(form)
}

function findSpacelessOccurrences(text, form) {
  const occurrences = []
  if (!form || form.length < 2) return occurrences
  let searchFrom = 0
  while (searchFrom <= text.length - form.length) {
    const start = text.indexOf(form, searchFrom)
    if (start === -1) break
    occurrences.push({ start, end: start + form.length })
    searchFrom = start + 1
  }
  return occurrences
}

function findHangulOccurrences(text, form) {
  const occurrences = []
  if (!form || form.length < 2) return occurrences
  let searchFrom = 0
  while (searchFrom <= text.length - form.length) {
    const start = text.indexOf(form, searchFrom)
    if (start === -1) break
    const end = start + form.length
    if (!isWordCharacter(text[start - 1])) {
      if (!isWordCharacter(text[end])) {
        occurrences.push({ start, end })
      } else {
        let tailEnd = end
        while (tailEnd < text.length && HANGUL_CHAR_RE.test(text[tailEnd]) && tailEnd - end <= 5) {
          tailEnd += 1
        }
        if (!isWordCharacter(text[tailEnd])) {
          const tail = text.slice(end, tailEnd)
          if (KOREAN_PARTICLE_TAIL_RE.test(tail)) {
            occurrences.push({ start, end })
          }
        }
      }
    }
    searchFrom = start + 1
  }
  return occurrences
}

function findIndicOccurrences(text, form) {
  const occurrences = []
  const trimmed = String(form ?? '').trim()
  if (!trimmed) return occurrences
  const baseCount = [...trimmed.replace(/\p{M}+/gu, '')].length
  if (baseCount < 3) return occurrences
  const stems = [trimmed]
  if (baseCount >= 4 && INDIC_VIRAMA_END_RE.test(trimmed)) {
    stems.push(trimmed.replace(INDIC_VIRAMA_END_RE, ''))
  }
  const seen = new Set()
  for (const stem of stems) {
    let searchFrom = 0
    while (searchFrom <= text.length - stem.length) {
      const start = text.indexOf(stem, searchFrom)
      if (start === -1) break
      if (!isWordCharacter(text[start - 1])) {
        let wordEnd = start + stem.length
        while (wordEnd < text.length && isWordCharacter(text[wordEnd]) && wordEnd - (start + stem.length) <= 6) {
          wordEnd += 1
        }
        if (!isWordCharacter(text[wordEnd])) {
          const key = `${start}:${wordEnd}`
          if (!seen.has(key)) {
            seen.add(key)
            occurrences.push({ start, end: wordEnd })
          }
        }
      }
      searchFrom = start + 1
    }
  }
  return occurrences
}

function findViewWordOccurrences(view, normForm) {
  const occurrences = []
  if (!normForm) return occurrences
  const { norm, origStarts, origEnds } = view
  let searchFrom = 0
  while (searchFrom <= norm.length - normForm.length) {
    const start = norm.indexOf(normForm, searchFrom)
    if (start === -1) break
    const end = start + normForm.length
    if (!isWordCharacter(norm[start - 1]) && !isWordCharacter(norm[end])) {
      occurrences.push({ start: origStarts[start], end: origEnds[end - 1] })
    }
    searchFrom = start + 1
  }
  return occurrences
}

function findProcliticViewOccurrences(view, normForm, letterRe, prefixRe, allowPersianEzafe = false) {
  const occurrences = []
  if (!normForm) return occurrences
  const { norm, origStarts, origEnds } = view
  const allowPrefix = normForm.length >= 3
  const allowEzafe = allowPersianEzafe && normForm.length >= 4 && /[اوه]$/u.test(normForm)
  let searchFrom = 0
  while (searchFrom <= norm.length - normForm.length) {
    const start = norm.indexOf(normForm, searchFrom)
    if (start === -1) break
    let end = start + normForm.length
    let rightOk = !letterRe.test(norm[end] ?? '') && !isWordCharacter(norm[end])
    if (!rightOk && allowEzafe && norm[end] === 'ي' && !letterRe.test(norm[end + 1] ?? '') && !isWordCharacter(norm[end + 1])) {
      rightOk = true
    }
    if (rightOk) {
      let leftOk = !letterRe.test(norm[start - 1] ?? '') && !isWordCharacter(norm[start - 1])
      if (!leftOk && allowPrefix) {
        let wordStart = start
        while (wordStart > 0 && letterRe.test(norm[wordStart - 1]) && start - wordStart <= 4) {
          wordStart -= 1
        }
        if (!isWordCharacter(norm[wordStart - 1])) {
          const prefix = norm.slice(wordStart, start)
          if (prefixRe.test(prefix)) leftOk = true
        }
      }
      if (leftOk) {
        occurrences.push({ start: origStarts[start], end: origEnds[end - 1] })
      }
    }
    searchFrom = start + 1
  }
  return occurrences
}

// Conservative Ancient/Modern Greek proper-noun declension variants on diacritic-stripped,
// final-sigma-folded (`ς -> σ`) capitalized Greek forms (length >= 4).
function expandGreekInflections(normForm) {
  const out = new Set([normForm])
  if (normForm.length < 4 || /\s/u.test(normForm) || !/^\p{Lu}/u.test(normForm)) return [...out]
  const add = (...items) => { for (const item of items) if (item.length >= 3) out.add(item) }

  if (normForm.endsWith('ουσ')) {
    const stem = normForm.slice(0, -3)
    add(`${stem}ου`, `${stem}ουν`)
  } else if (normForm.endsWith('οσ')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}ου`, `${stem}ω`, `${stem}ον`, `${stem}ε`, `${stem}οι`, `${stem}ων`, `${stem}οισ`, `${stem}ουσ`)
  } else if (normForm.endsWith('ασ')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}α`, `${stem}ου`, `${stem}αν`)
  } else if (normForm.endsWith('ησ')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}ου`, `${stem}η`, `${stem}ην`, `${stem}εωσ`, `${stem}ει`, `${stem}εα`)
  } else if (normForm.endsWith('ισ')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}εωσ`, `${stem}ει`, `${stem}ιν`, `${stem}ιδοσ`, `${stem}ιδι`, `${stem}ιδα`)
  } else if (normForm.endsWith('υσ')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}υοσ`, `${stem}υι`, `${stem}υν`)
  } else if (normForm.endsWith('α')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}ασ`, `${stem}αν`, `${stem}ων`, `${stem}οισ`)
  } else if (normForm.endsWith('η')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}ησ`, `${stem}ην`)
  } else if (normForm.endsWith('ων')) {
    add(`${normForm}οσ`, `${normForm}ι`, `${normForm}α`)
  } else if (normForm.endsWith('ον')) {
    const stem = normForm.slice(0, -2)
    add(`${stem}ου`, `${stem}ω`, `${stem}α`, `${stem}ων`, `${stem}οισ`)
  }
  return [...out]
}

// Conservative Russian/Ukrainian Cyrillic proper-noun case declensions (capitalized, length >= 4).
function expandCyrillicInflections(normForm) {
  const out = new Set([normForm])
  if (normForm.length < 4 || /\s/u.test(normForm) || !/^\p{Lu}/u.test(normForm)) return [...out]
  const add = (...items) => { for (const item of items) if (item.length >= 3) out.add(item) }

  if (normForm.endsWith('ия') || normForm.endsWith('ія')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}и`, `${stem}ю`, `${stem}ей`, `${stem}ею`, `${stem}ї`, `${stem}єю`)
  } else if (normForm.endsWith('я')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}и`, `${stem}е`, `${stem}ю`, `${stem}ей`, `${stem}ею`, `${stem}ї`, `${stem}є`, `${stem}єю`)
  } else if (normForm.endsWith('а')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}ы`, `${stem}и`, `${stem}е`, `${stem}у`, `${stem}ой`, `${stem}ою`, `${stem}ей`, `${stem}ею`, `${stem}і`, `${stem}о`)
  } else if (normForm.endsWith('й')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}я`, `${stem}ю`, `${stem}ем`, `${stem}е`, `${stem}и`, `${stem}є`, `${stem}єм`, `${stem}ї`)
  } else if (normForm.endsWith('ь')) {
    const stem = normForm.slice(0, -1)
    add(`${stem}я`, `${stem}ю`, `${stem}ем`, `${stem}е`, `${stem}и`, `${stem}і`, `${stem}єм`)
  } else if (/[бвгджзклмнпрстфхцчшщ]$/u.test(normForm)) {
    add(`${normForm}а`, `${normForm}у`, `${normForm}ом`, `${normForm}е`, `${normForm}ем`, `${normForm}і`, `${normForm}ові`, `${normForm}еві`)
    // Fleeting-vowel biblical stems: Христос -> Христа/Христу/..., Павел -> Павла/Павлу/...
    if (normForm.endsWith('стос')) {
      const stem = normForm.slice(0, -2)
      add(`${stem}а`, `${stem}у`, `${stem}ом`, `${stem}е`, `${stem}і`)
    } else if (normForm.endsWith('вел')) {
      const stem = `${normForm.slice(0, -2)}л`
      add(`${stem}а`, `${stem}у`, `${stem}ом`, `${stem}е`, `${stem}і`)
    }
  }
  return [...out]
}

// Conservative Latin-script inflections for capitalized single-word proper nouns (length >= 4):
// Germanic/Nordic genitive `-s`, Latin `-us`/`-a` declensions, Polish/Czech/Finnish case suffixes.
function expandLatinInflections(normForm) {
  const out = new Set([normForm])
  if (normForm.length < 4 || /\s/u.test(normForm) || !/^\p{Lu}/u.test(normForm)) return [...out]
  const add = (...items) => { for (const item of items) if (item.length >= 4) out.add(item) }

  if (!normForm.endsWith('s')) add(`${normForm}s`)
  if (normForm.endsWith('us') && normForm.length >= 5) {
    const stem = normForm.slice(0, -2)
    add(`${stem}i`, `${stem}o`, `${stem}um`, `${stem}e`, `${stem}a`, `${stem}em`, `${stem}owi`, `${stem}ie`)
    // Finnish `-us -> -uks-` stem (Jeesus -> Jeesuksen/Jeesukselle/Jeesusta, Kristus -> Kristuksen)
    add(`${stem}uksen`, `${stem}ukselle`, `${stem}ukseen`, `${stem}uksessa`, `${stem}uksesta`, `${stem}usta`)
    if (normForm.endsWith('sus')) add(`${stem}u`) // Jesu / Iesu
  } else if (normForm.endsWith('a') && normForm.length >= 5) {
    const stem = normForm.slice(0, -1)
    add(`${stem}ae`, `${stem}am`, `${stem}y`, `${stem}e`, `${stem}i`, `${stem}ii`, `${stem}an`, `${stem}aan`, `${stem}assa`, `${stem}asta`)
  } else if (/[bcdfghjklmnpqrstvwxz]$/u.test(normForm)) {
    add(`${normForm}a`, `${normForm}u`, `${normForm}em`, `${normForm}ie`, `${normForm}owi`, `${normForm}in`, `${normForm}iin`, `${normForm}issa`, `${normForm}ista`, `${normForm}ille`)
  }
  return [...out]
}

// Expands a form with any canonical localizations (e.g. `Christ` -> `Messias`/`Χριστός`/`المسيح`/...)
// for script-aware matching even when called directly without the multilingual JSON pack.
function scriptCandidateForms(rawForm) {
  const trimmed = cleanTipnrSlashForm(rawForm)
  if (!trimmed) return []
  const localized = CANONICAL_BIBLICAL_LOCALIZATIONS.get(trimmed)
  return localized ? [trimmed, ...localized] : [trimmed]
}

/**
 * Finds non-overlapping word-boundary occurrences of `form` in `text` via Early Modern &
 * localized biblical orthographic normalization (`I/J`, `U/V`, `Hier-`, `Beth-leem`, `Galile`,
 * `IESVS`, `Betania`, `Nasaret`, `Oljeberget`, etc.). Exact matches always take priority;
 * orthographic matches only fill unclaimed spans.
 *
 * @param {string} text
 * @param {string} form
 * @returns {Array<{ start: number, end: number, label: string }>}
 */
export function findEarlyModernOccurrences(text, form) {
  const source = String(text ?? '')
  const trimmed = String(form ?? '').trim()
  if (!source || !trimmed) return []

  const exact = findFormOccurrences(source, trimmed)
  if (exact.length > 0) {
    return exact.map(({ start, end }) => ({ start, end, label: source.slice(start, end) }))
  }

  const normText = normalizeBiblicalMatchLetters(source)
  const variants = generateEarlyModernOrthographicForms(trimmed).sort((a, b) => b.length - a.length)
  const occupied = []
  const matches = []
  const overlaps = (start, end) => occupied.some((span) => start < span.end && end > span.start)

  for (const variant of variants) {
    for (const { start, end } of findFormOccurrences(normText, variant)) {
      if (overlaps(start, end)) continue
      occupied.push({ start, end })
      matches.push({ start, end, label: source.slice(start, end) })
    }
  }
  matches.sort((a, b) => a.start - b.start)
  return matches
}

/**
 * Matches attested-entity name forms against one reading unit's text, honestly: only entities
 * passed in `entries` are candidates -- an empty entries list always returns `[]`.
 * Matching rules (issue #19):
 *   1. Verse-attested (primary, `!entry.fallback`) entries always claim spans before any
 *      chapter-context fallback (`entry.fallback`) entries, and fallback entries can never
 *      override or introduce ambiguity against primary entries.
 *   2. Within each tier, case-sensitive exact word-boundary match runs first; for remaining
 *      unclaimed spans, Early Modern + localized Nordic/European biblical orthographic matching
 *      runs under the exact same strict word-boundary, case-discipline, and ambiguity-drop rules.
 *   3. A form (exact or orthographic) matching more than one distinct entity is dropped entirely
 *      (ambiguity is never guessed); among unambiguous forms, longest-first wins; accepted spans
 *      never overlap; the final list is left-to-right reading order, capped at 32 spans per unit.
 *
 * @param {string} text
 * @param {Array<{ key: string, forms: string[], fallback?: boolean }>} entries
 * @param {{ cap?: number }} [options]
 * @returns {Array<{ key: string, label: string, start: number, end: number }>}
 */
export function matchEntitySpans(text, entries, { cap = 32 } = {}) {
  if (!text || !Array.isArray(entries) || entries.length === 0) return []

  const primaryEntries = entries.filter((entry) => !entry.fallback)
  const fallbackEntries = entries.filter((entry) => entry.fallback)

  const occupied = []
  const overlapsAccepted = (start, end) => occupied.some((span) => start < span.end && end > span.start)
  const spans = []
  let cachedNormText = null
  const getNormText = () => {
    if (cachedNormText === null) cachedNormText = normalizeBiblicalMatchLetters(text)
    return cachedNormText
  }
  const viewCache = new Map()
  const getView = (mode) => {
    let view = viewCache.get(mode)
    if (!view) {
      view = buildNormalizedTextView(text, mode)
      viewCache.set(mode, view)
    }
    return view
  }

  const runExactPass = (tierEntries, ambiguityEntries) => {
    if (tierEntries.length === 0 || spans.length >= cap) return
    const keysByForm = new Map()
    for (const entry of ambiguityEntries) {
      for (const form of entry.forms ?? []) {
        if (!form) continue
        if (!keysByForm.has(form)) keysByForm.set(form, new Set())
        keysByForm.get(form).add(entry.key)
      }
    }
    const allowedForms = new Set()
    for (const entry of tierEntries) {
      for (const form of entry.forms ?? []) {
        if (form) allowedForms.add(form)
      }
    }
    const candidates = []
    for (const form of allowedForms) {
      const keys = keysByForm.get(form)
      if (!keys || keys.size !== 1) continue
      candidates.push({ form, key: [...keys][0] })
    }
    // Longest form first (stable sort preserves a deterministic tie-break for equal-length forms).
    candidates.sort((a, b) => b.form.length - a.form.length)

    for (const { form, key } of candidates) {
      if (spans.length >= cap) break // the cap bounds matching work, not just the returned list
      const hits = isSpacelessScriptForm(form)
        ? findSpacelessOccurrences(text, form)
        : findFormOccurrences(text, form)
      for (const { start, end } of hits) {
        if (overlapsAccepted(start, end)) continue
        occupied.push({ start, end })
        spans.push({ key, label: text.slice(start, end), start, end })
        if (spans.length >= cap) break
      }
    }
  }

  const runOrthoPass = (tierEntries, ambiguityEntries) => {
    if (tierEntries.length === 0 || spans.length >= cap) return
    const keysByOrthoForm = new Map()
    for (const entry of ambiguityEntries) {
      for (const form of entry.forms ?? []) {
        if (!form) continue
        for (const variant of generateEarlyModernOrthographicForms(form)) {
          if (!keysByOrthoForm.has(variant)) keysByOrthoForm.set(variant, new Set())
          keysByOrthoForm.get(variant).add(entry.key)
        }
      }
    }
    const allowedVariants = new Set()
    for (const entry of tierEntries) {
      for (const form of entry.forms ?? []) {
        if (!form) continue
        for (const variant of generateEarlyModernOrthographicForms(form)) {
          allowedVariants.add(variant)
        }
      }
    }
    const orthoCandidates = []
    for (const variant of allowedVariants) {
      const keys = keysByOrthoForm.get(variant)
      if (!keys || keys.size !== 1) continue
      orthoCandidates.push({ variant, key: [...keys][0] })
    }
    orthoCandidates.sort((a, b) => b.variant.length - a.variant.length)

    if (orthoCandidates.length > 0) {
      const normText = getNormText()
      for (const { variant, key } of orthoCandidates) {
        if (spans.length >= cap) break
        for (const { start, end } of findFormOccurrences(normText, variant)) {
          if (overlapsAccepted(start, end)) continue
          occupied.push({ start, end })
          spans.push({ key, label: text.slice(start, end), start, end })
          if (spans.length >= cap) break
        }
      }
    }
  }

  const collectScriptDescriptors = (rawForm) => {
    const out = []
    for (const form of scriptCandidateForms(rawForm)) {
      if (isSpacelessScriptForm(form)) {
        out.push({ kind: 'spaceless', value: form, token: `spaceless\0${form}` })
      } else if (isHangulForm(form)) {
        out.push({ kind: 'hangul', value: form, token: `hangul\0${form}` })
      } else if (HEBREW_CHAR_RE.test(form)) {
        const norm = normalizeForScript(form, 'hebrew')
        if (norm.length >= 2) out.push({ kind: 'hebrew', value: norm, token: `hebrew\0${norm}` })
      } else if (ARABIC_CHAR_RE.test(form)) {
        const norm = normalizeForScript(form, 'arabic')
        if (norm.length >= 2) out.push({ kind: 'arabic', value: norm, token: `arabic\0${norm}` })
      } else if (GREEK_CHAR_RE.test(form)) {
        const norm = normalizeForScript(form, 'greek')
        if (norm.length >= 2) {
          for (const inflected of expandGreekInflections(norm)) {
            out.push({ kind: 'greek', value: inflected, token: `greek\0${inflected}` })
          }
        }
      } else if (CYRILLIC_CHAR_RE.test(form)) {
        const norm = normalizeForScript(form, 'cyrillic')
        if (norm.length >= 2) {
          for (const inflected of expandCyrillicInflections(norm)) {
            out.push({ kind: 'cyrillic', value: inflected, token: `cyrillic\0${inflected}` })
          }
        }
      } else if (INDIC_SCRIPT_RE.test(form)) {
        out.push({ kind: 'indic', value: form, token: `indic\0${form}` })
      } else if (/\p{Script=Latin}/u.test(form)) {
        const norm = normalizeForScript(form, 'latin')
        if (norm.length >= 3 && /^\p{Lu}/u.test(norm)) {
          for (const inflected of expandLatinInflections(norm)) {
            out.push({ kind: 'latin', value: inflected, token: `latin\0${inflected}` })
          }
        }
      }
    }
    return out
  }

  const runScriptAwarePass = (tierEntries, ambiguityEntries) => {
    if (tierEntries.length === 0 || spans.length >= cap) return
    const keysByToken = new Map()
    for (const entry of ambiguityEntries) {
      for (const form of entry.forms ?? []) {
        if (!form) continue
        for (const desc of collectScriptDescriptors(form)) {
          let keys = keysByToken.get(desc.token)
          if (!keys) { keys = new Set(); keysByToken.set(desc.token, keys) }
          keys.add(entry.key)
        }
      }
    }
    const allowedByToken = new Map()
    for (const entry of tierEntries) {
      for (const form of entry.forms ?? []) {
        if (!form) continue
        for (const desc of collectScriptDescriptors(form)) {
          if (!allowedByToken.has(desc.token)) allowedByToken.set(desc.token, desc)
        }
      }
    }
    const candidates = []
    for (const [token, desc] of allowedByToken) {
      const keys = keysByToken.get(token)
      if (!keys || keys.size !== 1) continue
      candidates.push({ ...desc, key: [...keys][0] })
    }
    candidates.sort((a, b) => b.value.length - a.value.length)

    for (const candidate of candidates) {
      if (spans.length >= cap) break
      let hits = []
      if (candidate.kind === 'spaceless') {
        hits = findSpacelessOccurrences(text, candidate.value)
      } else if (candidate.kind === 'hangul') {
        hits = findHangulOccurrences(text, candidate.value)
      } else if (candidate.kind === 'hebrew') {
        hits = findProcliticViewOccurrences(getView('hebrew'), candidate.value, HEBREW_LETTER_RE, HEBREW_PROCLITIC_PREFIX_RE)
      } else if (candidate.kind === 'arabic') {
        hits = findProcliticViewOccurrences(getView('arabic'), candidate.value, ARABIC_LETTER_RE, ARABIC_PROCLITIC_PREFIX_RE, true)
      } else if (candidate.kind === 'greek') {
        hits = findViewWordOccurrences(getView('greek'), candidate.value)
      } else if (candidate.kind === 'cyrillic') {
        hits = findViewWordOccurrences(getView('cyrillic'), candidate.value)
      } else if (candidate.kind === 'indic') {
        hits = findIndicOccurrences(text, candidate.value)
      } else if (candidate.kind === 'latin') {
        hits = findViewWordOccurrences(getView('latin'), candidate.value)
      }
      for (const { start, end } of hits) {
        if (overlapsAccepted(start, end)) continue
        occupied.push({ start, end })
        spans.push({ key: candidate.key, label: text.slice(start, end), start, end })
        if (spans.length >= cap) break
      }
    }
  }

  // Primary (exact-verse attested) passes always run first without interference from fallback.
  runExactPass(primaryEntries, primaryEntries)
  runOrthoPass(primaryEntries, primaryEntries)
  runScriptAwarePass(primaryEntries, primaryEntries)

  // Secondary (chapter-context fallback) passes only fill unclaimed spans and drop any form
  // ambiguous across all entries (primary + fallback).
  if (fallbackEntries.length > 0 && spans.length < cap) {
    runExactPass(fallbackEntries, entries)
    runOrthoPass(fallbackEntries, entries)
    runScriptAwarePass(fallbackEntries, entries)
  }

  spans.sort((a, b) => a.start - b.start)
  return spans.slice(0, cap)
}

/**
 * Decorates Bible reading units with in-text entity spans, via graph-service's per-address
 * lookup (constructor-injected into CorpusService -- see that class's own doc comment). Builds
 * fresh unit/entity objects rather than mutating adapter output; `bibleEntityLookup` absent (not
 * wired) leaves `units` untouched, exactly matching passageUnits' own pre-existing contract.
 *
 * @param {Array<object>} units
 * @param {((address: string) => Promise<Array<{ key: string, forms: string[] }>>)|null} bibleEntityLookup
 */
export async function decorateBibleUnits(units, bibleEntityLookup) {
  if (!bibleEntityLookup) return units
  const decorated = []
  for (const unit of units) {
    const entries = await bibleEntityLookup(unit.address)
    const spans = entries.length > 0 ? matchEntitySpans(unit.text, entries) : []
    // nodeId is the TIPNR key itself for Bible spans -- the uniform entities[].nodeId contract
    // client code opens the graph with, matching Odyssey's own nodeId field
    // (odyssey-adapter.mjs decorateOdysseyUnits).
    decorated.push({ ...unit, entities: spans.map((span) => ({ ...span, nodeId: span.key })) })
  }
  return decorated
}
