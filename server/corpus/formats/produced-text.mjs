// The produced-text format: the text of a work made from scans, as one UTF-8 file.
//
//   Memex produced text 1
//   Title: Kransen
//   Author: Sigrid Undset
//   Language: nob
//   Edition: Kristiania: H. Aschehoug & Co. (W. Nygaard), 1920
//   Source: https://...                      (one line per scan source)
//   Character error rate: 1 in 4100 (3 errors in 12300 characters on 12 checked pages)
//
//   # FØRSTE DEL                              a division; the number of # is its depth
//
//   ## I                                      a division inside it
//
//   A paragraph is one line.[^1]
//
//   [^1]: A footnote follows the paragraph that cites it.
//
//       A line set off from the prose (verse, a letter heading)
//       starts with four spaces and keeps its line breaks.
//
// The file starts with a UTF-8 byte order mark, so that a browser that opens a download shows the
// letters right; readers skip it.
//
// Blocks are separated by one empty line. The header ends at the first empty line. The text
// keeps the spelling and punctuation of the print; words divided at line ends are joined and
// page headers and page numbers are gone. A paragraph that would begin with "#", "[^" or four
// spaces has a backslash before it.

import { appendAll } from '../../array-safe.mjs'
import { divisionsFromTree, treeFromHeadings } from '../division-detection.mjs'

export const PRODUCED_TEXT_MARK = 'Memex produced text 1'

// An edition with a measured character error rate above 1 in 2000 is not released (M7 requirement 8),
// and the sample the rate is measured on is at least this many characters.
export const PRODUCED_TEXT_BAR = 2000
export const PRODUCED_TEXT_SMALLEST_SAMPLE = 20000

/**
 * The measured statement of a header: "1 in 4100 (3 errors in 12300 characters on 12 pages checked
 * word by word against the scan)" or "0 errors in 20361 characters on 14 pages checked ...".
 * Returns the errors and characters it counts, or null when the header states no measurement.
 */
export function measuredErrorRate(statement) {
  const counted = String(statement ?? '').match(/(\d+) errors? in (\d+) characters/u)
  return counted ? { errors: Number(counted[1]), characters: Number(counted[2]) } : null
}

function escapeParagraph(text) {
  return /^(?:#|\[\^|\\| {4})/u.test(text) ? `\\${text}` : text
}

/** Writes divisions as a produced text. Blocks: { kind: 'paragraph'|'verse'|'footnote', text|lines, id }. */
export function formatProducedText(header, divisions) {
  const out = [PRODUCED_TEXT_MARK]
  for (const [name, value] of header) out.push(`${name}: ${String(value).replace(/\s+/gu, ' ').trim()}`)
  for (const division of divisions) {
    if (division.title !== null) out.push('', `${'#'.repeat(division.level)} ${division.title}`)
    for (const block of division.blocks) {
      if (block.kind === 'paragraph') out.push('', escapeParagraph(block.text))
      else if (block.kind === 'verse') {
        out.push('')
        appendAll(out, block.lines.map((line) => `    ${line}`))
      }
      else if (block.kind === 'footnote') out.push('', `[^${block.id}]: ${block.text}`)
      else throw new Error(`Unknown block kind ${block.kind}.`)
    }
  }
  return `\uFEFF${out.join('\n')}\n`
}

/**
 * Reads a produced text. Returns the header fields and the divisions in reading order; each
 * division has its depth, its printed title and its blocks. Text before the first division
 * heading belongs to a division with a null title. Throws when the file breaks the format.
 */
export function parseProducedText(text) {
  const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n').split('\n')
  if (lines[0] !== PRODUCED_TEXT_MARK) throw new Error(`A produced text starts with the line "${PRODUCED_TEXT_MARK}".`)
  const header = []
  let index = 1
  for (; index < lines.length && lines[index] !== ''; index += 1) {
    const field = lines[index].match(/^([A-Z][A-Za-z ]*): (.+)$/u)
    if (!field) throw new Error(`Line ${index + 1} of the header is not "Name: value".`)
    header.push([field[1], field[2]])
  }
  const divisions = []
  let division = null
  const cited = new Set()
  const notes = new Set()
  const open = () => { if (!division) { division = { level: 0, title: null, blocks: [] }; divisions.push(division) } return division }
  while (index < lines.length) {
    if (lines[index] === '') { index += 1; continue }
    const start = index
    const block = []
    for (; index < lines.length && lines[index] !== ''; index += 1) block.push(lines[index])
    const heading = block[0].match(/^(#{1,6}) (.+)$/u)
    if (heading) {
      if (block.length > 1) throw new Error(`The heading on line ${start + 1} must stand alone between empty lines.`)
      division = { level: heading[1].length, title: heading[2], blocks: [] }
      divisions.push(division)
      continue
    }
    const footnote = block[0].match(/^\[\^([^\]\s]+)\]: (.+)$/u)
    if (footnote) {
      if (block.length > 1) throw new Error(`The footnote on line ${start + 1} must be one line.`)
      if (notes.has(footnote[1])) throw new Error(`Footnote ${footnote[1]} is given twice.`)
      notes.add(footnote[1])
      open().blocks.push({ kind: 'footnote', id: footnote[1], text: footnote[2] })
      continue
    }
    if (block.every((line) => line.startsWith('    '))) {
      open().blocks.push({ kind: 'verse', lines: block.map((line) => line.slice(4)) })
      continue
    }
    if (block.length > 1) throw new Error(`The paragraph on line ${start + 1} runs over ${block.length} lines; a paragraph is one line.`)
    const paragraph = block[0].startsWith('\\') ? block[0].slice(1) : block[0]
    for (const [, id] of paragraph.matchAll(/\[\^([^\]\s]+)\]/gu)) cited.add(id)
    open().blocks.push({ kind: 'paragraph', text: paragraph })
  }
  for (const id of cited) if (!notes.has(id)) throw new Error(`Footnote ${id} is cited but not given.`)
  for (const id of notes) if (!cited.has(id)) throw new Error(`Footnote ${id} is given but not cited.`)
  return { header: Object.fromEntries(header), headerFields: header, divisions }
}

/** Counts used by the validator of a pinned text: divisions per depth, paragraphs, words. */
export function producedTextCounts(parsed) {
  const divisions = {}
  let paragraphs = 0
  let words = 0
  for (const division of parsed.divisions) {
    if (division.title !== null) divisions[division.level] = (divisions[division.level] ?? 0) + 1
    for (const block of division.blocks) {
      if (block.kind === 'paragraph') paragraphs += 1
      const text = block.kind === 'verse' ? block.lines.join(' ') : block.text
      words += text.split(/\s+/u).filter(Boolean).length
    }
  }
  return { divisions, paragraphs, words }
}

/**
 * Reads a produced text as an edition of chaptered prose: the same parsed shape as the other
 * formats. Its headings divide it as deep as they go; a paragraph stands as it is printed, a
 * block set in four spaces is verse and keeps its lines, and a note ([^n]) goes with the
 * paragraph that cites it, its mark leaving the text. A heading that holds paragraphs before
 * its first smaller heading opens that division (the first chapter of a part, printed without a
 * number). Text before the first heading would be dropped by the division reader, so it stops
 * the reading instead.
 */
export function parseProducedTextEdition(text, options = {}) {
  const parsed = parseProducedText(text)
  const notes = new Map()
  for (const division of parsed.divisions) for (const block of division.blocks) if (block.kind === 'footnote') notes.set(block.id, block.text)
  const blocks = []
  for (const division of parsed.divisions) {
    if (division.title === null) {
      if (division.blocks.length > 0) throw new Error('A produced text keeps its text under headings; the lines before the first heading belong to no division.')
      continue
    }
    blocks.push({ kind: 'heading', level: division.level, text: division.title, ids: [], chars: division.title.length, linkChars: 0 })
    for (const block of division.blocks) {
      if (block.kind === 'footnote') continue
      if (block.kind === 'verse') {
        const lines = block.lines.join('\n')
        blocks.push({ kind: 'paragraph', text: lines, paragraphStyle: 'verse', ids: [], chars: lines.replace(/\s+/gu, '').length, linkChars: 0 })
        continue
      }
      const footnotes = [...block.text.matchAll(/\[\^([^\]\s]+)\]/gu)].map((match) => notes.get(match[1]))
      const words = block.text.replace(/\[\^[^\]\s]+\]/gu, '')
      blocks.push({ kind: 'paragraph', text: words, ids: [], chars: words.replace(/\s+/gu, '').length, linkChars: 0, ...(footnotes.length > 0 ? { footnotes } : {}) })
    }
  }
  const { books, dividers } = divisionsFromTree(treeFromHeadings(blocks), { leaveOut: options.leaveOutDivisions })
  const edition = { title: parsed.header.Title ?? '', author: parsed.header.Author ?? '', translator: '', language: parsed.header.Language ?? options.language ?? '', settingPeriod: null }
  return { books, dividers, edition, header: parsed.header }
}
