// Project Gutenberg HTML: the producer's own HTML file of an ebook ("12345-h.htm"). The book is
// what stands between the Gutenberg start and end markers; its divisions are its own headings.

import { divisionsFromTree, treeFromHeadings } from '../division-detection.mjs'
import { htmlBlocks, resolveBlocks } from '../html-blocks.mjs'
import { decodeEntities } from '../text-decoding.mjs'

const START_RE = /\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG E(?:BOOK|TEXT)\b[\s\S]{0,400}?\*\*\*/iu
// The older files close with a line of their own before the marker: "End of the Project
// Gutenberg EBook of …", or one that names the book itself ("End of Project Gutenberg's A Voyage
// to New Holland, by William Dampier").
const END_RE = /\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG E(?:BOOK|TEXT)\b|End of (?:the |this )?Project Gutenberg\b/iu

/** The book's own markup: what the start and end markers enclose. */
export function gutenbergHtmlBody(markup) {
  const start = markup.match(START_RE)
  if (!start) throw new Error('The Project Gutenberg start marker is missing.')
  const after = markup.slice(start.index + start[0].length)
  const end = after.match(END_RE)
  if (!end) throw new Error('The Project Gutenberg end marker is missing, so the text may be cut short.')
  // The tag the start marker stood in closes in what follows; the rest is the book.
  return after.slice(0, end.index).replace(/^[^<]*<\/[a-z]+>/iu, '')
}

// The bibliographic lines Project Gutenberg prints in the header, or the document's metadata.
function gutenbergHtmlHeader(markup) {
  const head = markup.slice(0, markup.search(START_RE) === -1 ? 20_000 : markup.search(START_RE))
  const plain = decodeEntities(head.replace(/<br\s*\/?>/giu, '\n').replace(/<\/(?:p|div|li|tr|h\d)>/giu, '\n').replace(/<[^>]+>/gu, ' '))
  const field = (name) => (plain.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, 'mu'))?.[1] ?? '').replace(/\s+/gu, ' ')
  const meta = (name) => decodeEntities(markup.match(new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`, 'iu'))?.[1] ?? '')
  return {
    title: field('Title') || meta('dc.title') || decodeEntities(markup.match(/<title>([\s\S]*?)<\/title>/iu)?.[1] ?? '').replace(/\s+/gu, ' ').trim(),
    author: field('Author') || meta('dc.creator'),
    translator: field('Translator'),
    language: field('Language') || meta('dc.language') || (markup.match(/<html\b[^>]*?\blang="([^"]+)"/iu)?.[1] ?? ''),
  }
}

const plainTitle = (title) => title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// The blocks from the line `from` (with it) to the line `until` (without it): a heading, or a
// paragraph that says nothing else ("THE END."). A file that lacks either line is not the
// reviewed one and is refused.
function blocksBetween(blocks, { from, until }) {
  const line = (words, after) => blocks.findIndex((block, index) => index >= after && plainTitle(block.text) === plainTitle(words))
  const start = from ? line(from, 0) : 0
  if (start === -1) throw new Error(`The line “${from}” the edition reads from is missing.`)
  const end = until ? line(until, start + 1) : blocks.length
  if (end === -1) throw new Error(`The line “${until}” the edition reads up to is missing.`)
  return blocks.slice(start, end)
}

const sameLine = (text) => text.replace(/\s+/gu, ' ').trim()

/**
 * The file's lines as the reviewed edition reads them. A paragraph named in `leaveOutParagraphs`
 * is left out: by its whole text, or by its opening words when the name ends in "…". A division
 * of `untitledDivisions`, `{ opensWith, title }`, starts at the paragraph that opens with those
 * words, under the title the edition gives it, and stands outside what was open before it. Every
 * name must be found: a file that no longer holds the line fails before it is read.
 */
function reviewedLines(blocks, { leaveOutParagraphs = [], untitledDivisions = [] }) {
  if (leaveOutParagraphs.length === 0 && untitledDivisions.length === 0) return blocks
  const leftOut = leaveOutParagraphs.map((name) => ({ name, words: sameLine(name.replace(/…$/u, '')), opening: name.endsWith('…'), found: false }))
  const untitled = untitledDivisions.map((division) => ({ ...division, words: sameLine(division.opensWith), found: false }))
  const lines = []
  for (const block of blocks) {
    if (block.kind !== 'paragraph') {
      lines.push(block)
      continue
    }
    const text = sameLine(block.text)
    const dropped = leftOut.find((entry) => (entry.opening ? text.startsWith(entry.words) : text === entry.words))
    if (dropped) {
      dropped.found = true
      continue
    }
    const division = untitled.find((entry) => !entry.found && text.startsWith(entry.words))
    if (division) {
      division.found = true
      // Set at the smallest heading size, so that any division after it stands outside it.
      lines.push({ kind: 'heading', level: 6, text: division.title, ids: [], chars: division.title.length, linkChars: 0 })
    }
    lines.push(block)
  }
  const missing = [...leftOut.filter((entry) => !entry.found).map((entry) => entry.name), ...untitled.filter((entry) => !entry.found).map((entry) => entry.opensWith)]
  if (missing.length > 0) throw new Error(`The edition names lines its file does not hold: ${missing.join(' | ')}`)
  return lines
}

// The book's markup with the edition's rewrites made. Each must find its line: a file that no
// longer holds it is not the reviewed one.
function rewrittenBody(body, rewrites = []) {
  return rewrites.reduce((markup, [pattern, replacement]) => {
    const rewritten = markup.replace(pattern, replacement)
    if (rewritten === markup) throw new Error(`The edition rewrites a line its file does not hold: ${pattern}`)
    return rewritten
  }, body)
}

/**
 * Parse a Project Gutenberg HTML edition: one file, or the files of its volumes in order, each
 * read from its own first division. `options.divisionLevels` names the heading levels
 * that divide the book when its own headings do not say it plainly, and `options.headingLevels`
 * the level of headings the file marks at another rank than they print; `options.leaveOutDivisions`
 * the printed titles the reviewed edition leaves out; `options.divisionKindsNest` reads a book
 * that sets its parts and chapters in headings of one size, and `options.outerDivisions` names
 * the titles that stand outside the book or part open before them. `options.readFrom` and
 * `options.readUntil` name the lines the Work starts at and stops before, in a file that
 * holds more than the Work (other tales, the publisher's list). `options.preformattedVerse`
 * keeps the lines of text set in <pre>; `options.noteParagraphs` reads a block that
 * holds all the notes as one note for each target in it; `options.leaveOut` drops whole paragraphs that are the
 * producer's, not the book's (a transcriber's note on a plate). `options.nestKinds` nests
 * headings of one level by the kind of division they name; `options.returnNotes` reads notes
 * printed as paragraphs with a link back to the text. `options.listsAreText` keeps divisions made
 * of short lines that close on numbers, which otherwise read as an index, and
 * `options.tableDivisions` names the divisions that are tables of the book's own figures, kept
 * though their lines end in numbers; `options.columnLines` reads text set in <pre> as a
 * plain-text page, where a table keeps its lines; `options.marginLines` sets a note printed in
 * the margin before its paragraph as a line of its own.
 *
 * A reviewed edition can also name lines the file sets where the book does not. What the ebook's
 * maker added, or the running heads of the printed pages, is left out by the class of its block
 * (`options.leaveOutClasses`) or as single
 * paragraphs (`options.leaveOutParagraphs`); `options.untitledDivisions` gives a title to a
 * division the book prints under no heading; `options.partDivisions`, `options.textHeadings` and
 * `options.openingLines` say where a heading stands (see `treeFromHeadings`); and
 * `options.wholeNotes` reads each printed note whole, with the notes it cites.
 * `options.keepDivisions` names the printed titles the edition reads whole though they look like
 * lists of pages, and `options.outermostDivisions` the printed titles that divide the book at its
 * outermost level though the file marks them smaller.
 *
 * `options.rewrites` puts the file's own markup right before anything is read, as
 * `[pattern, replacement]` pairs, the way a plain-text edition's rewrites do: a chapter line the
 * file sets as a centred paragraph becomes the heading it prints, a title broken over several
 * headings becomes one, the opening letter a file sets as a picture becomes the letter the
 * picture is named for. A pair that finds nothing stops the reading.
 */
export function parseGutenbergHtml(markup, options = {}) {
  const files = Array.isArray(markup) ? markup : [markup]
  const untitled = options.untitledDivisions ?? []
  const tree = files.flatMap((file, index) => {
    const { blocks, notes } = htmlBlocks(rewrittenBody(gutenbergHtmlBody(file), options.rewrites), { documentId: files.length > 1 ? `text-${index + 1}` : options.documentId ?? 'text', preformattedVerse: options.preformattedVerse, noteParagraphs: options.noteParagraphs, returnNotes: options.returnNotes, columnLines: options.columnLines, leaveOutClasses: options.leaveOutClasses, wholeNotes: options.wholeNotes, marginLines: options.marginLines })
    const read = blocksBetween(reviewedLines(resolveBlocks(blocks, notes, { keepUncitedNotes: true }), options), { from: options.readFrom, until: options.readUntil })
      .filter((block) => !(block.kind === 'paragraph' && options.leaveOut?.test(block.text)))
    return treeFromHeadings(read, {
      levels: options.divisionLevels,
      headingLevels: options.headingLevels,
      leaveOut: options.leaveOutDivisions,
      kindsNest: options.divisionKindsNest,
      nestKinds: options.nestKinds,
      outerDivisions: [...(options.outerDivisions ?? []), ...untitled.map((division) => division.title)],
      partDivisions: options.partDivisions,
      textHeadings: options.textHeadings,
      openingLines: options.openingLines,
      carryHeadingNotes: options.wholeNotes,
      outermost: options.outermostDivisions,
    })
  })
  const { books, dividers } = divisionsFromTree(tree, { leaveOut: options.leaveOutDivisions, listsAreText: options.listsAreText, tables: options.tableDivisions, keep: options.keepDivisions })
  return { books, dividers, edition: { ...gutenbergHtmlHeader(files[0]), settingPeriod: null } }
}
