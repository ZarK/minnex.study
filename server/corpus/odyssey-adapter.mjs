// Odyssey corpus adapter: turns parsed Perseus CTS structures (server/corpus/perseus.mjs)
// into the corpus-neutral TOC/passage/alignment/resolve shapes corpus-service.mjs hands
// to the API layer.
//
// Address grammar (opaque, prefixed `odyssey:cts:` per src/domain/corpus.ts):
//   book   odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9
//   line   odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105
//   range  odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141   (same book)
//
// Design decision: the address body always uses the *work* URN (the edition-neutral
// (book, line) pivot), never a specific edition's URN. src/domain/corpus.ts's Reference
// type already tracks `editionId` as a field separate from its `start`/`end` Address, and
// the task brief itself describes "(book, line)" as the edition-neutral alignment pivot --
// so an Address that already varied per edition would be redundant with editionId and
// would break the simple address-equality check alignment relies on. A ReadingUnit's
// `address` is therefore the same pivot string regardless of which edition (Greek,
// Murray, or Butler) produced it; for card units the pivot line is the card's own
// startLine.

import { parsePerseusEdition } from './perseus.mjs'

export const corpusId = 'odyssey'
export const scheme = 'cts'
export const label = 'Odyssey'
export const workUrn = 'urn:cts:greekLit:tlg0012.tlg002'

const ADDRESS_PREFIX = `odyssey:cts:${workUrn}:`
const BOOK_COUNT = 24

// The work segment of workUrn with its `urn:cts:` scheme prefix stripped (e.g.
// "greekLit:tlg0012.tlg002"), used to recognize a raw CTS URN for this work or any of
// its editions/translations (whose URN appends ".perseus-<edition>" before the final colon).
const WORK_SEGMENT = workUrn.replace(/^urn:cts:/, '')

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const RAW_URN_PATTERN = new RegExp(`^urn:cts:${escapeRegExp(WORK_SEGMENT)}(?:\\.[a-z0-9-]+)?:(.+)$`)

// Maps each catalog validator edition URN's trailing segment to the reading-facing
// metadata the catalog itself does not carry (English labels, language codes). The
// suffix -> assetId correspondence mirrors resource-catalog.mjs's odyssey-editions assets.
const EDITION_ASSETS = [
  { suffix: 'perseus-grc2', assetId: 'greek', label: 'Greek (Perseus, ed. Allen)', language: 'grc' },
  { suffix: 'perseus-eng3', assetId: 'murray', label: 'Murray translation (Loeb Classical Library, 1919)', language: 'eng' },
  { suffix: 'perseus-eng4', assetId: 'butler', label: 'Butler translation (1900)', language: 'eng' },
]

// ---------------------------------------------------------------------------------
// Edition registry
// ---------------------------------------------------------------------------------

/**
 * @param {Array<object>} catalog releaseResourceCatalog (or an equivalent list)
 */
export function editionsMetadata(catalog) {
  const resource = catalog.find((candidate) => candidate.validator?.kind === 'perseus-odyssey')
  if (!resource) return []
  const editionUrns = resource.validator.editions ?? []
  return EDITION_ASSETS.map((entry) => {
    const urn = editionUrns.find((candidate) => candidate.endsWith(`.${entry.suffix}`)) ?? `${workUrn}.${entry.suffix}`
    return {
      id: urn,
      corpusId,
      label: entry.label,
      language: entry.language,
      scheme,
      rights: resource.rights,
      attribution: resource.attribution,
      sourceName: resource.sourceName,
      resourceId: resource.id,
      assetId: entry.assetId,
    }
  })
}

/** Parses one installed Perseus edition/translation document's bytes. */
export function parseEdition(bytes) {
  return parsePerseusEdition(bytes.toString('utf8'))
}

// ---------------------------------------------------------------------------------
// Table of contents
// ---------------------------------------------------------------------------------

/**
 * @param {ReturnType<typeof parseEdition>} parsedEdition
 * @returns {Array<{ book: string, title: string, units: number, firstAddress: string, lastAddress: string }>}
 */
export function tableOfContents(parsedEdition) {
  return parsedEdition.books.map((book) => {
    const units = book.units
    const first = units[0]
    const last = units[units.length - 1]
    return {
      book: book.book,
      title: `Book ${book.book}`,
      units: units.length,
      firstAddress: toAddress(book.book, anchorLine(first)),
      lastAddress: toAddress(book.book, anchorLine(last)),
      // The address to open when reading this book: the whole book of lines, not one line.
      readingAddress: toAddress(book.book),
    }
  })
}

function anchorLine(unit) {
  return unit.unit === 'line' ? unit.n : unit.startLine
}

// ---------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------

function toAddress(book, n) {
  return n === undefined || n === null ? `${ADDRESS_PREFIX}${book}` : `${ADDRESS_PREFIX}${book}.${n}`
}

function parseBody(address) {
  if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX)) return null
  const rest = address.slice(ADDRESS_PREFIX.length)

  let match = rest.match(/^(\d{1,2})\.(\d{1,4})-(\d{1,2})\.(\d{1,4})$/)
  if (match) {
    const [, book1, line1, book2, line2] = match
    if (book1 !== book2) return null
    return { book: book1, lineStart: Number(line1), lineEnd: Number(line2) }
  }

  match = rest.match(/^(\d{1,2})\.(\d{1,4})$/)
  if (match) {
    const [, book, line] = match
    return { book, lineStart: Number(line), lineEnd: Number(line) }
  }

  match = rest.match(/^(\d{1,2})$/)
  if (match) return { book: match[1] }

  return null
}

/**
 * Parses a canonical `odyssey:cts:...` address (book, line, or same-book range form)
 * into an address scope. When `endAddress` is given (the service's separate `range`
 * query parameter), it overrides the end boundary.
 *
 * @returns {{ book: string, lineStart?: number, lineEnd?: number }|null}
 */
export function parseAddress(address, endAddress) {
  const start = parseBody(address)
  if (!start) return null
  if (!endAddress) return start
  const end = parseBody(endAddress)
  if (!end || end.book !== start.book) return null
  // Mixed granularity (a line start with a whole-book end, or vice versa) has no
  // canonical form — reject it rather than emit an unparseable range address.
  if ((start.lineStart === undefined) !== (end.lineStart === undefined && end.lineEnd === undefined)) return null
  if (start.lineStart === undefined) return { book: start.book }
  return { book: start.book, lineStart: start.lineStart, lineEnd: end.lineEnd ?? end.lineStart }
}

export function toCanonicalAddress(scope) {
  if (scope.lineStart === undefined) return toAddress(scope.book)
  if (scope.lineStart === scope.lineEnd) return toAddress(scope.book, scope.lineStart)
  // The range's second half is bare `book.line` (no repeated prefix), so the result
  // stays round-trippable through parseAddress's own range grammar.
  return `${toAddress(scope.book, scope.lineStart)}-${scope.book}.${scope.lineEnd}`
}

export function describeScope(scope) {
  if (scope.lineStart === undefined) return `Book ${scope.book}`
  if (scope.lineStart === scope.lineEnd) return `Book ${scope.book}, line ${scope.lineStart}`
  return `Book ${scope.book}, lines ${scope.lineStart}–${scope.lineEnd}`
}

// ---------------------------------------------------------------------------------
// Passage
// ---------------------------------------------------------------------------------

/**
 * @param {ReturnType<typeof parseEdition>} parsedEdition
 * @param {ReturnType<typeof parseAddress>} scope
 * @returns {Array<{ address: string, displayAddress: string, text: string, entities: Array<object> }>}
 */
export function passageUnits(parsedEdition, scope) {
  if (!parsedEdition || !scope) return []
  const book = parsedEdition.books.find((candidate) => candidate.book === scope.book)
  if (!book) return []

  const units = scope.lineStart === undefined
    ? book.units
    : book.units.filter((unit) => unit.startLine <= scope.lineEnd && unit.endLine >= scope.lineStart)

  return units.map((unit) => toReadingUnit(book.book, unit))
}

function toReadingUnit(book, unit) {
  const displayAddress = unit.unit === 'line'
    ? String(unit.n)
    : unit.startLine === unit.endLine ? String(unit.startLine) : `${unit.startLine}–${unit.endLine}`
  return {
    address: toAddress(book, anchorLine(unit)),
    displayAddress,
    text: unit.text,
    entities: unit.entities ?? [],
  }
}

// ---------------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------------

/**
 * Widens a line-level scope to its containing whole book for reading context, reporting
 * the originally requested line range as a focus. A book-level scope is returned
 * unchanged with no focus. The focus addresses are (book, line) pivot addresses: they
 * match line-granular units exactly; a card-granular edition may not contain them, and a
 * client treats that as "no in-column focus" rather than guessing.
 *
 * @param {ReturnType<typeof parseAddress>} scope
 * @returns {{ scope: ReturnType<typeof parseAddress>, focus: { start: string, end: string } | null }}
 */
export function expandScope(scope) {
  if (!scope || scope.lineStart === undefined) return { scope, focus: null }
  return {
    scope: { book: scope.book },
    focus: {
      start: toAddress(scope.book, scope.lineStart),
      end: toAddress(scope.book, scope.lineEnd ?? scope.lineStart),
    },
  }
}

function bookTarget(book) {
  return { address: toAddress(book.book), label: `Book ${book.book}` }
}

/**
 * Book-level navigation context for a scope: the Odyssey's reading container is a whole
 * book, so `previous`/`next` are adjacent books (null at Books 1/24) and `nextWithinBook`
 * is always null — there is nothing to extend inside an already fully loaded book.
 *
 * @param {ReturnType<typeof parseEdition>} parsedEdition
 * @param {ReturnType<typeof parseAddress>} scope
 */
export function navigationContext(parsedEdition, scope) {
  if (!scope) return null
  const bookIndex = parsedEdition.books.findIndex((candidate) => candidate.book === scope.book)
  if (bookIndex === -1) return null
  const book = parsedEdition.books[bookIndex]
  return {
    book: book.book,
    bookTitle: `Book ${book.book}`,
    chapters: [],
    previous: bookIndex > 0 ? bookTarget(parsedEdition.books[bookIndex - 1]) : null,
    next: bookIndex < parsedEdition.books.length - 1 ? bookTarget(parsedEdition.books[bookIndex + 1]) : null,
    nextWithinBook: null,
  }
}

// ---------------------------------------------------------------------------------
// Search index enabling helpers
// ---------------------------------------------------------------------------------

/**
 * Every reading unit (line or card) of a parsed edition, flattened in book -> unit
 * (already document-order, which is line/card order) order, for corpus-service.mjs's
 * readAllUnits() to hand to the search index.
 *
 * @param {ReturnType<typeof parseEdition>} parsedEdition
 * @returns {Array<{ address: string, displayAddress: string, text: string, book: string }>}
 */
export function readAllUnits(parsedEdition) {
  const units = []
  for (const book of parsedEdition.books) {
    for (const unit of book.units) {
      const reading = toReadingUnit(book.book, unit)
      units.push({
        address: reading.address,
        displayAddress: `Book ${book.book}, ${unit.unit === 'line' ? 'line' : 'lines'} ${reading.displayAddress}`,
        text: reading.text,
        book: book.book,
      })
    }
  }
  return units
}

/**
 * Deterministic total-order sort key for a canonical `odyssey:cts:...` address: numeric
 * book, then starting line (0 for a bare book address). Both the book and line numbers
 * the address grammar accepts are already the edition-neutral (book, line) pivot (see this
 * file's header comment), so no catalog lookup is needed the way the Bible adapter's
 * book-name ordinal requires.
 *
 * @param {string} address
 * @returns {[number, number]|null}
 */
export function addressSortKey(address) {
  const scope = parseAddress(address)
  if (!scope) return null
  return [Number(scope.book), scope.lineStart ?? 0]
}

/**
 * Distinct inline entities (`<placeName>`/`<term>` spans carrying a `key` attribute --
 * server/corpus/perseus.mjs tokenizePerseusMarkup) found across a parsed edition, each with
 * every address it occurs at. An entity span with no `key` (perseus.mjs falls back to
 * `xml:lang` for a handful of untagged foreign words) is not a normalized identity and is
 * deliberately excluded here rather than fabricated one -- honest partial coverage, not a
 * best-guess grouping by surface text.
 *
 * @param {ReturnType<typeof parseEdition>} parsedEdition
 * @returns {Array<{ key: string, label: string, addresses: string[] }>}
 */
export function listEntities(parsedEdition) {
  const byKey = new Map()
  for (const book of parsedEdition.books) {
    for (const unit of book.units) {
      const address = toAddress(book.book, anchorLine(unit))
      for (const entity of unit.entities ?? []) {
        if (!entity.key) continue
        const existing = byKey.get(entity.key)
        if (existing) {
          if (!existing.addresses.includes(address)) existing.addresses.push(address)
        } else {
          byKey.set(entity.key, { key: entity.key, label: entity.label, addresses: [address] })
        }
      }
    }
  }
  return Array.from(byKey.values())
}

// ---------------------------------------------------------------------------------
// Resolve
// ---------------------------------------------------------------------------------

function parseQueryBody(trimmed) {
  const urnMatch = trimmed.match(RAW_URN_PATTERN)
  if (urnMatch) return parsePassageBody(urnMatch[1])
  if (trimmed.startsWith('urn:cts:')) return null
  return parsePassageBody(trimmed)
}

function parsePassageBody(body) {
  let match = body.match(/^(\d{1,2})\.(\d{1,4})-(?:\d{1,2}\.)?(\d{1,4})$/)
  if (match) return { book: Number(match[1]), line: Number(match[2]), endLine: Number(match[3]) }

  match = body.match(/^(\d{1,2})\.(\d{1,4})$/)
  if (match) return { book: Number(match[1]), line: Number(match[2]) }

  match = body.match(/^(\d{1,2})$/)
  if (match) return { book: Number(match[1]) }

  return null
}

/**
 * Resolves a free-form query ("9", "9.105", "9.105-141", "9.105-9.141", or a raw CTS
 * URN for this work) into an AddressResolution. Since resolveQuery has no parsed edition
 * to bounds-check line numbers against, it validates only the book range (1-24); an
 * address whose line does not actually exist surfaces later as an 'unknown-address'
 * error from passage()/alignment().
 */
export function resolveQuery(query) {
  const trimmed = (query ?? '').trim()
  if (!trimmed) return { ok: false, reason: 'unparseable' }

  const parsed = parseQueryBody(trimmed)
  if (!parsed) return { ok: false, reason: 'unparseable' }
  if (!Number.isInteger(parsed.book) || parsed.book < 1 || parsed.book > BOOK_COUNT) return { ok: false, reason: 'out-of-range' }

  const book = String(parsed.book)

  if (parsed.line === undefined) {
    return { ok: true, address: toAddress(book), displayAddress: `Book ${book}`, scope: 'book' }
  }

  if (parsed.endLine === undefined) {
    const scope = { book, lineStart: parsed.line, lineEnd: parsed.line }
    return { ok: true, address: toCanonicalAddress(scope), displayAddress: describeScope(scope), scope: 'line' }
  }

  if (parsed.endLine < parsed.line) return { ok: false, reason: 'out-of-range' }
  const scope = { book, lineStart: parsed.line, lineEnd: parsed.endLine }
  return { ok: true, address: toCanonicalAddress(scope), displayAddress: describeScope(scope), scope: 'range' }
}

// ---------------------------------------------------------------------------------
// issue #19: entity-span graph joins & line-anchored Odyssey reading decoration.
// Perseus Greek carries 0 <persName>/<placeName> tags and Murray/Butler carry 0 <persName>
// tags; line-anchored Recogito annotations (`odysseyEntityLookup`) supply attested Greek
// quotes and English reading forms across all three editions, merging cleanly with any
// pre-existing Perseus <placeName>/<term> XML spans.
// ---------------------------------------------------------------------------------

const GREEK_SCRIPT_RE = /[\u0370-\u03FF\u1F00-\u1FFF]/u
const COMBINING_MARK_RE = /\p{M}/u
const GREEK_APOSTROPHE_RE = /[\u02BC\u2019'\u1FBD\u1FBF]/u
const DISPLAY_LINE_RANGE_RE = /^(\d+)\s*[–-]\s*(\d+)$/

// English forms that collide with common lowercase words (e.g. the island "Same", "Dawn",
// "Sun", "Ocean", "Graces", "Furies", "Die") must appear capitalized in the text so lowercase
// prose words ("in the same way", "before dawn", "the sun set", "to die") are never marked.
const CAPITAL_REQUIRED_ENGLISH_FORMS = new Set([
  'same', 'dawn', 'sun', 'ocean', 'graces', 'furies', 'muse', 'muses',
  'spinners', 'fates', 'naiad', 'naiads', 'gorgon', 'die',
  'north wind', 'white rock', 'wandering rocks',
])

// For the final card of a multi-card translation book, Perseus card `endLine` is derived from
// the last interior `<milestone unit="line">` (which occurs every ~5 lines in Murray and ~12
// lines in Butler), so up to ~20 trailing lines can follow the last milestone in that card.
const FINAL_BOOK_CARD_LINE_TAIL = 20

function isGreekWordLetter(ch) {
  return Boolean(ch) && /[\p{L}\p{N}]/u.test(ch) && ch !== '\u02BC'
}

function isLatinWordChar(ch) {
  return Boolean(ch) && /[\p{L}\p{N}]/u.test(ch)
}

function buildGreekNormalizedView(text) {
  const source = String(text ?? '')
  const chars = []
  const origStarts = []
  const origEnds = []
  const extendPrev = (endOffset) => {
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

    if (COMBINING_MARK_RE.test(ch)) {
      extendPrev(next)
    } else if (GREEK_APOSTROPHE_RE.test(ch)) {
      emit('\u02BC', i, next)
    } else {
      const stripped = ch
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\p{M}+/gu, '')
        .replace(/ς/gu, 'σ')
        .toLowerCase()
      if (stripped) emit(stripped, i, next)
      else extendPrev(next)
    }
    i = next
  }

  return { norm: chars.join(''), origStarts, origEnds }
}

function buildLatinNormalizedView(text) {
  const source = String(text ?? '')
  const casedChars = []
  const lowerChars = []
  const origStarts = []
  const origEnds = []
  const extendPrev = (endOffset) => {
    if (origEnds.length > 0) origEnds[origEnds.length - 1] = endOffset
  }
  const emit = (str, startOffset, endOffset) => {
    const lower = str.toLowerCase()
    for (let k = 0; k < str.length; k += 1) {
      casedChars.push(str[k])
      lowerChars.push(lower[k] ?? str[k])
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

    if (COMBINING_MARK_RE.test(ch)) {
      extendPrev(next)
    } else {
      const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\p{M}+/gu, '')
      if (stripped) emit(stripped, i, next)
      else extendPrev(next)
    }
    i = next
  }

  return { normCased: casedChars.join(''), normLower: lowerChars.join(''), origStarts, origEnds }
}

function normalizeGreekForm(form) {
  return buildGreekNormalizedView(form).norm.replace(/\s+/gu, ' ').trim()
}

function normalizeLatinForm(form) {
  return buildLatinNormalizedView(form).normLower.replace(/\s+/gu, ' ').trim()
}

function resolveOdysseyLanguage(languageOrEdition, units) {
  const raw = String(languageOrEdition ?? '').trim().toLowerCase()
  if (raw === 'grc' || raw.endsWith('.perseus-grc2') || raw.includes('grc')) return 'grc'
  if (raw === 'eng' || raw.endsWith('.perseus-eng3') || raw.endsWith('.perseus-eng4') || raw.includes('eng')) return 'eng'
  for (const unit of units ?? []) {
    if (typeof unit?.text === 'string' && GREEK_SCRIPT_RE.test(unit.text)) return 'grc'
  }
  return 'eng'
}

/**
 * Extracts `{ book, startLine, endLine, isCard }` from an Odyssey reading unit using its
 * canonical `address`, optional `startLine`/`endLine`, and `displayAddress` (`"14"` or `"1–48"`).
 *
 * @param {object} unit
 * @returns {{ book: string, startLine: number, endLine: number, isCard: boolean }|null}
 */
export function unitLineBounds(unit) {
  if (!unit || typeof unit.address !== 'string') return null
  const scope = parseAddress(unit.address)
  if (!scope || scope.lineStart === undefined) return null

  const startLine = Number.isInteger(unit.startLine) ? unit.startLine : scope.lineStart
  let endLine = startLine
  let isCard = false

  if (Number.isInteger(unit.endLine) && unit.endLine >= startLine) {
    endLine = unit.endLine
    isCard = endLine > startLine
  } else if (scope.lineEnd !== undefined && scope.lineEnd > startLine) {
    endLine = scope.lineEnd
    isCard = true
  } else if (typeof unit.displayAddress === 'string') {
    const match = unit.displayAddress.trim().match(DISPLAY_LINE_RANGE_RE)
    if (match) {
      const displayStart = Number(match[1])
      const displayEnd = Number(match[2])
      if (displayStart === startLine && displayEnd >= startLine) {
        endLine = displayEnd
        isCard = displayEnd > startLine
      }
    }
  }

  return { book: scope.book, startLine, endLine, isCard }
}

/**
 * Matches attested Odyssey entity forms against one reading unit's text (Greek polytonic
 * diacritic-insensitive matching for `'grc'`, case-insensitive Unicode letter-boundary
 * matching for `'eng'` with initial-capital protection for common-word forms like `Same`/
 * `Dawn`/`Sun`), longest-form-first, non-overlapping, dropping forms ambiguous across
 * multiple distinct entities, and preserving exact UTF-16 `start`/`end` offsets in `text`.
 *
 * @param {string} text
 * @param {Array<{ key: string, label?: string, kind?: string, forms: string[] }>} entries
 * @param {'grc'|'eng'|string} [language]
 * @param {{ cap?: number }} [options]
 * @returns {Array<{ key: string, label: string, start: number, end: number, nodeId: string, kind?: string }>}
 */
export function matchOdysseyEntitySpans(text, entries, language = 'eng', { cap = 128 } = {}) {
  if (!text || !Array.isArray(entries) || entries.length === 0) return []
  const isGreek = resolveOdysseyLanguage(language, [{ text }]) === 'grc'

  const keysByNorm = new Map()
  const metaByKey = new Map()
  for (const entry of entries) {
    if (!entry?.key) continue
    metaByKey.set(entry.key, entry)
    for (const rawForm of entry.forms ?? []) {
      const norm = isGreek ? normalizeGreekForm(rawForm) : normalizeLatinForm(rawForm)
      if (!norm) continue
      let keys = keysByNorm.get(norm)
      if (!keys) { keys = new Set(); keysByNorm.set(norm, keys) }
      keys.add(entry.key)
    }
  }

  const candidates = []
  for (const [normForm, keys] of keysByNorm) {
    // Ambiguity is never guessed: drop any normalized form claimed by >= 2 distinct entities.
    if (keys.size !== 1) continue
    const key = [...keys][0]
    candidates.push({ normForm, key, kind: metaByKey.get(key)?.kind })
  }
  candidates.sort((left, right) => right.normForm.length - left.normForm.length || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))

  const occupied = []
  const overlaps = (start, end) => occupied.some((span) => start < span.end && end > span.start)
  const spans = []

  if (isGreek) {
    const view = buildGreekNormalizedView(text)
    const { norm, origStarts, origEnds } = view
    for (const candidate of candidates) {
      if (spans.length >= cap) break
      const { normForm, key, kind } = candidate
      let searchFrom = 0
      while (searchFrom <= norm.length - normForm.length) {
        const index = norm.indexOf(normForm, searchFrom)
        if (index === -1) break
        const endIndex = index + normForm.length
        if (!isGreekWordLetter(norm[index - 1]) && !isGreekWordLetter(norm[endIndex])) {
          const start = origStarts[index]
          const end = origEnds[endIndex - 1]
          if (end > start && !overlaps(start, end)) {
            occupied.push({ start, end })
            spans.push({ key, label: text.slice(start, end), start, end, nodeId: key, ...(kind ? { kind } : {}) })
            if (spans.length >= cap) break
          }
        }
        searchFrom = index + 1
      }
    }
  } else {
    const view = buildLatinNormalizedView(text)
    const { normCased, normLower, origStarts, origEnds } = view
    for (const candidate of candidates) {
      if (spans.length >= cap) break
      const { normForm, key, kind } = candidate
      const requireUpper = CAPITAL_REQUIRED_ENGLISH_FORMS.has(normForm)
      let searchFrom = 0
      while (searchFrom <= normLower.length - normForm.length) {
        const index = normLower.indexOf(normForm, searchFrom)
        if (index === -1) break
        const endIndex = index + normForm.length
        const boundaryOk = !isLatinWordChar(normLower[index - 1]) && !isLatinWordChar(normLower[endIndex])
        const caseOk = !requireUpper || /^\p{Lu}/u.test(normCased[index] ?? '')
        if (boundaryOk && caseOk) {
          const start = origStarts[index]
          const end = origEnds[endIndex - 1]
          if (end > start && !overlaps(start, end)) {
            occupied.push({ start, end })
            spans.push({ key, label: text.slice(start, end), start, end, nodeId: key, ...(kind ? { kind } : {}) })
            if (spans.length >= cap) break
          }
        }
        searchFrom = index + 1
      }
    }
  }

  spans.sort((left, right) => left.start - right.start || right.end - left.end)
  return spans.slice(0, cap)
}

function mergeOdysseyUnitSpans(existingEntities, matchedSpans) {
  const accepted = []
  const occupied = []
  const overlaps = (start, end) => occupied.some((span) => start < span.end && end > span.start)

  const resolvedExisting = []
  const unresolvedExisting = []
  for (const entity of existingEntities) {
    if (entity.nodeId) resolvedExisting.push(entity)
    else unresolvedExisting.push(entity)
  }

  // 1. Pre-existing XML spans that resolved to a graph node id claim their ranges first.
  for (const span of resolvedExisting) {
    if (overlaps(span.start, span.end)) continue
    occupied.push({ start: span.start, end: span.end })
    accepted.push({ key: span.key, label: span.label, start: span.start, end: span.end, nodeId: span.nodeId })
  }

  // 2. Line-anchored Recogito matches fill all remaining non-overlapping ranges. If a matched
  // place span aligns identically with an unresolved Perseus `<placeName>` span (e.g. `Argos`,
  // ambiguous in global label lookup but unambiguous on this line), keep the XML span's
  // geographic key while attaching the line-resolved `nodeId`.
  for (const span of matchedSpans) {
    if (overlaps(span.start, span.end)) continue
    const alignedPlaceXml = span.kind === 'place'
      ? unresolvedExisting.find((candidate) => candidate.start === span.start && candidate.end === span.end && /^(perseus|tgn),/i.test(String(candidate.key ?? '')))
      : null
    occupied.push({ start: span.start, end: span.end })
    accepted.push({
      key: alignedPlaceXml ? alignedPlaceXml.key : span.key,
      label: span.label,
      start: span.start,
      end: span.end,
      nodeId: span.nodeId,
    })
  }

  // 3. Remaining unresolved XML spans that do not overlap any resolved span stay intact without
  // a `nodeId` (honest absence, preserving backwards compatibility with existing tests).
  for (const span of unresolvedExisting) {
    if (overlaps(span.start, span.end)) continue
    occupied.push({ start: span.start, end: span.end })
    accepted.push({ key: span.key, label: span.label, start: span.start, end: span.end })
  }

  accepted.sort((left, right) => left.start - right.start || right.end - left.end)
  return accepted
}

/**
 * Decorates Odyssey reading units with graph-linked entity spans across all three editions
 * (Greek `perseus-grc2`, Murray `perseus-eng3`, Butler `perseus-eng4`):
 *   - Joins any pre-existing Perseus TEI `<placeName>`/`<term>` spans via `resolveOdysseyEntityId`
 *     (backwards-compatible single-lookup mode).
 *   - When `odysseyEntityLookup(book, startLine, endLine, language)` is also supplied (either as
 *     positional 3rd/4th arguments or `{ odysseyEntityLookup, language, editionId }`), matches
 *     line-anchored Recogito people & places directly against `unit.text` and merges them
 *     cleanly with any existing XML spans (preferring spans with a resolved `nodeId`, never
 *     overlapping).
 *   - When neither lookup is wired, returns `units` untouched.
 *
 * @param {Array<object>} units
 * @param {((label: string, key: string) => Promise<string|undefined>)|null} resolveOdysseyEntityId
 * @param {(((book: string, startLine: number, endLine: number, language: string) => Promise<Array<{ key: string, label: string, kind?: string, forms: string[] }>>) | { odysseyEntityLookup?: Function|null, language?: string, editionId?: string } | null)} [odysseyEntityLookupOrOptions]
 * @param {string} [languageOrEdition]
 */
export async function decorateOdysseyUnits(units, resolveOdysseyEntityId, odysseyEntityLookupOrOptions = null, languageOrEdition = undefined) {
  let odysseyEntityLookup = null
  let rawLanguage = languageOrEdition
  if (typeof odysseyEntityLookupOrOptions === 'function') {
    odysseyEntityLookup = odysseyEntityLookupOrOptions
  } else if (odysseyEntityLookupOrOptions && typeof odysseyEntityLookupOrOptions === 'object') {
    odysseyEntityLookup = typeof odysseyEntityLookupOrOptions.odysseyEntityLookup === 'function'
      ? odysseyEntityLookupOrOptions.odysseyEntityLookup
      : null
    rawLanguage = odysseyEntityLookupOrOptions.language ?? odysseyEntityLookupOrOptions.editionId ?? languageOrEdition
  }

  if (!resolveOdysseyEntityId && !odysseyEntityLookup) return units

  const language = odysseyEntityLookup ? resolveOdysseyLanguage(rawLanguage, units) : null
  const decorated = []

  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index]
    const existingEntities = []
    if (Array.isArray(unit.entities) && unit.entities.length > 0) {
      for (const entity of unit.entities) {
        const nodeId = resolveOdysseyEntityId ? await resolveOdysseyEntityId(entity.label, entity.key) : entity.nodeId
        existingEntities.push(nodeId ? { ...entity, nodeId } : { ...entity })
      }
    }

    let matchedSpans = []
    if (odysseyEntityLookup && typeof unit.text === 'string' && unit.text.length > 0) {
      const bounds = unitLineBounds(unit)
      if (bounds) {
        const isFinalBookCard = language !== 'grc'
          && bounds.isCard
          && units.length > 1
          && index === units.length - 1
          && bounds.startLine > 100
        const queryEndLine = isFinalBookCard ? bounds.endLine + FINAL_BOOK_CARD_LINE_TAIL : bounds.endLine
        const entries = await odysseyEntityLookup(bounds.book, bounds.startLine, queryEndLine, language)
        if (Array.isArray(entries) && entries.length > 0) {
          matchedSpans = matchOdysseyEntitySpans(unit.text, entries, language)
        }
      }
    }

    if (existingEntities.length === 0 && matchedSpans.length === 0) {
      decorated.push(unit)
      continue
    }

    const entities = matchedSpans.length > 0
      ? mergeOdysseyUnitSpans(existingEntities, matchedSpans)
      : existingEntities
    decorated.push({ ...unit, entities })
  }

  return decorated
}

// ---------------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------------

function confidenceIsHigh(unit, lineStart, lineEnd) {
  if (unit.unit === 'line') return true
  if (unit.anchors.length === 0) return false
  return unit.anchors.some((anchor) => anchor.line >= lineStart && anchor.line <= lineEnd)
}

function unavailableAlignment(baseAddress, targetEditionId, reason) {
  return {
    baseAddress,
    targetEditionId,
    targetAddresses: [],
    kind: 'unavailable',
    confidence: 'high',
    evidence: 'Perseus CTS line milestones',
    reason,
    alternatives: [],
  }
}

/**
 * Maps a base (book, line[-line]) selection to the reading unit(s) each target edition
 * covers it with. Greek targets (line granularity) yield an exact line-for-line
 * correspondence; Murray/Butler targets (card granularity) yield the card(s) whose
 * [startLine, endLine] overlaps the selection. Confidence is 'high' only when an
 * interior line milestone actually falls within the queried range (or the target is
 * itself line-granular); a card with no interior milestone in range is never claimed as
 * more than card-granularity, medium-confidence evidence.
 *
 * @param {string} baseAddress a canonical `odyssey:cts:...` address (line or range)
 * @param {Map<string, ReturnType<typeof parseEdition>>} targetEditions targetEditionId -> parsed edition
 */
export function alignment(baseAddress, targetEditions) {
  const pivot = parseAddress(baseAddress)
  const results = []

  for (const [targetEditionId, targetEdition] of targetEditions) {
    if (!pivot || pivot.lineStart === undefined) {
      results.push(unavailableAlignment(baseAddress, targetEditionId, 'Alignment requires a line-level or line-range address, not a whole-book selection.'))
      continue
    }

    const book = targetEdition.books.find((candidate) => candidate.book === pivot.book)
    if (!book) {
      results.push(unavailableAlignment(baseAddress, targetEditionId, `Book ${pivot.book} is not present in this edition.`))
      continue
    }

    const overlapping = book.units.filter((unit) => unit.startLine <= pivot.lineEnd && unit.endLine >= pivot.lineStart)
    if (overlapping.length === 0) {
      results.push(unavailableAlignment(baseAddress, targetEditionId, `No unit in this edition covers book ${pivot.book}, line ${pivot.lineStart}-${pivot.lineEnd}.`))
      continue
    }

    const targetAddresses = overlapping.map((unit) => toAddress(pivot.book, anchorLine(unit)))
    const lineGranularity = overlapping[0].unit === 'line'
    const kind = overlapping.length > 1 ? 'one-to-many' : (lineGranularity ? 'one-to-one' : 'many-to-one')
    const confidence = overlapping.every((unit) => confidenceIsHigh(unit, pivot.lineStart, pivot.lineEnd)) ? 'high' : 'medium'

    results.push({
      baseAddress,
      targetEditionId,
      targetAddresses,
      kind,
      confidence,
      evidence: 'Perseus CTS line milestones',
      alternatives: [],
    })
  }

  return results
}
