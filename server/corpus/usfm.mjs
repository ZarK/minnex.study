// USFM scanning and parsing shared by the acquisition validator and the reading feature.
//
// scanUsfm()/parseUsfmArchive() reproduce, line for line, the exact \c/\v counting
// algorithm server/validators.mjs has always used to validate the WEB and ASV USFM
// archives. Keeping that algorithm in one place means the address set the reading
// feature indexes can never drift from the address set the acquisition validator
// already counted and pinned.
//
// parseUsfmBook() builds the richer structure the reading UI needs (titles, chapters,
// verses, paragraph style hints, cleaned reading text) on top of the same \c/\v
// boundaries, so its chapter/verse counts always agree with scanUsfm's.

import { readZipEntry } from '../archive.mjs'

// Front matter, introductions, and glossaries are not canon books; the acquisition
// validator has always excluded them from the declared book list (though their
// \c/\v markers, if any, still count toward totals -- USFM front matter never has any).
const EXCLUDED_BOOK_IDS = new Set(['FRT', 'INT', 'GLO'])

// Paragraph/poetry markers that can carry verse-continuation text and are worth
// preserving as style hints for the reading UI. Any other backslash marker line
// (headings, titles, descriptive text, speaker labels, cross references, etc.) is
// structural paratext, not reading content, and is skipped when building verse text.
const PARAGRAPH_MARKERS = new Set([
  'p', 'm', 'mi', 'pc',
  'pi1', 'pi2', 'pi3', 'pi4',
  'li1', 'li2', 'li3', 'li4',
  'q1', 'q2', 'q3', 'q4', 'qc', 'qr', 'qm1', 'qm2', 'qm3',
  'b', 'nb', 'ib', 'cls',
])

/**
 * Low-level scan of a single USFM book source. This is byte-for-byte the same
 * algorithm server/validators.mjs's validateUsfm has always run per book file:
 * a plain per-line \c/\v regex scan with no other interpretation. Do not change this
 * without re-verifying every acquisition test, since the acquisition validator now
 * calls through this function.
 *
 * @param {string} source
 * @returns {{ book: string|null, chapters: number, verses: number, addresses: Set<string> }}
 */
export function scanUsfm(source) {
  const book = source.match(/^\\id\s+([A-Z0-9]+)/m)?.[1] ?? null
  let chapter = null
  let chapters = 0
  let verses = 0
  const addresses = new Set()

  for (const line of source.split(/\r?\n/)) {
    const chapterMatch = line.match(/^\\c\s+(\d+)/)
    if (chapterMatch) {
      chapter = Number(chapterMatch[1])
      chapters += 1
    }

    const verseMatch = line.match(/^\\v\s+(\d+)/)
    if (verseMatch && chapter !== null) {
      verses += 1
      addresses.add(`${book}.${chapter}.${Number(verseMatch[1])}`)
    }
  }

  return { book, chapters, verses, addresses }
}

/**
 * Scans every .usfm entry of a USFM zip archive and aggregates the canonical books (in
 * archive order, excluding front matter/introductions/glossaries), total chapters,
 * total verses, and the complete verse-address set. This is the single source of truth
 * both the acquisition validator's expectedBooks/expectedChapters/expectedVerses checks
 * and the reading feature's TOC/passage lookups are run against.
 *
 * @param {Buffer} archiveBytes
 * @param {Array<{ name: string }>} entries
 * @returns {{ books: string[], chapters: number, verses: number, addresses: Set<string> }}
 */
export function parseUsfmArchive(archiveBytes, entries) {
  const books = []
  let chapters = 0
  let verses = 0
  const addresses = new Set()

  for (const entry of entries.filter((candidate) => candidate.name.endsWith('.usfm'))) {
    const source = readZipEntry(archiveBytes, entry).toString('utf8')
    const scan = scanUsfm(source)
    if (!scan.book) continue
    if (!EXCLUDED_BOOK_IDS.has(scan.book)) books.push(scan.book)
    chapters += scan.chapters
    verses += scan.verses
    for (const address of scan.addresses) addresses.add(address)
  }

  return { books, chapters, verses, addresses }
}

/**
 * Parses a single USFM book source into the reading feature's structured shape:
 * book id, title, and chapters of verses carrying both a flat reading-text string and
 * a paragraph/style breakdown. Chapter and verse boundaries are the exact same \c/\v
 * markers scanUsfm() counts, so this structure's chapter/verse counts always agree
 * with the validated address set.
 *
 * @param {string} source
 * @returns {{ book: string|null, title: string|null, chapters: Array<{ chapter: number, verses: Array<{ verse: number, text: string, paragraphs: Array<{ style: string, text: string }>, footnotes: string[], crossReferences: string[] }> }> }}
 */
export function parseUsfmBook(source) {
  let book = null
  let title = null
  let fallbackTitle = null
  const chapters = []
  let currentChapter = null
  let currentVerse = null
  let pendingStyle = 'p'

  const finalizeVerse = () => {
    if (!currentVerse || !currentChapter) {
      currentVerse = null
      return
    }
    const footnotes = currentVerse.segments.flatMap((segment) => extractFootnotes(segment.raw))
    const crossReferences = currentVerse.segments.flatMap((segment) => extractCrossReferences(segment.raw))
    const paragraphs = currentVerse.segments
      .map((segment) => ({ style: segment.style, text: cleanInlineMarkup(segment.raw) }))
      .filter((segment) => segment.text.length > 0)
    const text = paragraphs.map((segment) => segment.text).join(' ').replace(/\s+/g, ' ').trim()
    currentChapter.verses.push({ verse: currentVerse.verse, text, paragraphs, footnotes, crossReferences })
    currentVerse = null
  }

  const finalizeChapter = () => {
    finalizeVerse()
    if (currentChapter) chapters.push({ chapter: currentChapter.chapter, verses: currentChapter.verses })
    currentChapter = null
  }

  for (const line of source.split(/\r?\n/)) {
    const idMatch = line.match(/^\\id\s+([A-Z0-9]+)/)
    if (idMatch) {
      book = idMatch[1]
      continue
    }

    const headingMatch = line.match(/^\\h\s+(.+?)\s*$/)
    if (headingMatch) {
      title = headingMatch[1]
      continue
    }

    const toc1Match = line.match(/^\\toc1\s+(.+?)\s*$/)
    if (toc1Match) {
      fallbackTitle = toc1Match[1]
      continue
    }

    const chapterMatch = line.match(/^\\c\s+(\d+)/)
    if (chapterMatch) {
      finalizeChapter()
      currentChapter = { chapter: Number(chapterMatch[1]), verses: [] }
      pendingStyle = 'p'
      continue
    }

    const verseMatch = line.match(/^\\v\s+(\d+)(?:-\d+)?\s*(.*)$/)
    if (verseMatch && currentChapter) {
      finalizeVerse()
      currentVerse = { verse: Number(verseMatch[1]), segments: [{ style: pendingStyle, raw: verseMatch[2] ?? '' }] }
      continue
    }

    const markerMatch = line.match(/^\\(\+?[A-Za-z][A-Za-z0-9]*)\b\s?(.*)$/)
    if (markerMatch && PARAGRAPH_MARKERS.has(markerMatch[1])) {
      pendingStyle = markerMatch[1]
      const rest = markerMatch[2] ?? ''
      if (currentVerse && rest.trim().length > 0) {
        currentVerse.segments.push({ style: pendingStyle, raw: rest })
      }
      continue
    }

    // Any other marker line (titles, descriptive headings, speaker labels, front
    // matter, section headings, etc.) is structural paratext -- not reading content.
  }

  finalizeChapter()

  return { book, title: title ?? fallbackTitle ?? book, chapters }
}

/**
 * Strips USFM inline markup down to plain reading text: footnotes and cross
 * references are dropped entirely, and character-style spans (\w word|attrs\w*,
 * \+w, \wj, \add, \bd, \it, \sc, \qs, ...) are unwrapped to their visible word,
 * discarding any |attribute payload.
 */
function cleanInlineMarkup(raw) {
  let text = raw ?? ''

  // A note that splits one character span right before a word stood where two words part:
  // `deg\qt*\f …\f*\qt du` (En Levende Bok, Matthew 21:9) reads "deg du" once the note is
  // gone, though the reopened marker's own space belongs to the marker (below).
  text = text.replace(/\\(\+?[A-Za-z][A-Za-z0-9]*)\*((?:\\([fx])\b[\s\S]*?\\\3\*)+)\\\1\s(?=[\p{L}\p{N}])/gu, (_match, tag, notes) => `\\${tag}*${notes} \\${tag} `)

  // Footnotes and cross references are translator apparatus, not reading text.
  text = text.replace(/\\f\b[\s\S]*?\\f\*/g, '')
  text = text.replace(/\\x\b[\s\S]*?\\x\*/g, '')

  // Repeatedly unwrap character-style spans so nested styles (e.g. \wj wrapping
  // \+w word|attrs\+w*) resolve fully: each pass peels one layer, from the
  // innermost pair outward, until no more paired markers remain. The one space after an
  // opening marker belongs to the marker, not the text: `didn’\w t|strong="G3588"\w*` reads
  // "didn’t", never "didn’ t".
  let previous
  do {
    previous = text
    text = text.replace(/\\(\+?[A-Za-z][A-Za-z0-9]*)(?:\s|\b)([^\\]*?)\\\1\*/g, (_match, _tag, inner) => {
      const pipeIndex = inner.indexOf('|')
      return pipeIndex >= 0 ? inner.slice(0, pipeIndex) : inner
    })
  } while (text !== previous)

  // Drop any leftover unpaired marker rather than leaking backslash codes into text.
  text = text.replace(/\\\+?[A-Za-z][A-Za-z0-9]*\*?/g, '')

  // Strip literal pilcrow paragraph-sign glyphs (¶, U+00B6) that older USFM sources such as
  // the 1769 KJV print inside verse text; paragraph breaks stay intact via USFM \p markers.
  text = text
    .replace(/(?<=[\p{L}\p{N}.,;:!?’”'")\]}])\u00b6+(?=[\p{L}\p{N}“‘"'(\[{])/gu, ' ')
    .replace(/\u00b6/g, '')

  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Extracts footnote bodies (\f ... \f*) from a raw USFM verse segment as cleaned
 * plain-text strings, dropping the caller symbol and footnote sub-markers
 * (\fr, \fq, \fqa, \fl, \fk, \fv, \ft).
 */
function extractFootnotes(raw) {
  const footnotes = []
  const pattern = /\\f\b([\s\S]*?)\\f\*/g
  let match
  while ((match = pattern.exec(raw ?? ''))) {
    let body = match[1].replace(/^\s*[+-]\s*/, '')
    body = body.replace(/\\fr\s+\S+\s*/g, '')
    body = body.replace(/\\(?:fq|fqa|fl|fk|fv|ft)\b\s*/g, '')
    const cleaned = cleanInlineMarkup(body)
    if (cleaned.length > 0) footnotes.push(cleaned)
  }
  return footnotes
}

/**
 * Extracts cross-reference apparatus (\x ... \x*) from a raw USFM verse segment as cleaned
 * plain-text display strings, dropping the caller symbol (+/-/*) and the \xo origin field --
 * keeping only the \xt target-reference payload. A single \xt payload commonly lists multiple
 * ";"-separated targets (e.g. "Exodus 30:12" or "2 Kings 23:21; 2 Chronicles 35:1") -- this
 * function keeps that raw text intact as ONE display string per \x span; splitting it into
 * individual targets and resolving each into an address is bible-adapter.mjs's job (it owns
 * BOOK_NAME_TO_OSIS and the natural-query grammar), not this corpus-neutral USFM layer's.
 */
function extractCrossReferences(raw) {
  const crossReferences = []
  const pattern = /\\x\b([\s\S]*?)\\x\*/g
  let match
  while ((match = pattern.exec(raw ?? ''))) {
    let body = match[1].replace(/^\s*[+\-*]\s*/, '')
    body = body.replace(/\\xo\s+\S+\s*/g, '')
    body = body.replace(/\\xt\*?\s*/g, '')
    const cleaned = cleanInlineMarkup(body)
    if (cleaned.length > 0) crossReferences.push(cleaned)
  }
  return crossReferences
}
