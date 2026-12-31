// SFB: the plain structured text the Bulgarian library Chitanka keeps for each of its books, and
// the form its other downloads are made from. Every line opens with a mark and a tab: nothing for
// a paragraph, ">" to ">>>>>" for a heading of that depth, "|" for a line of the book's title,
// "@" for a signature and "@@" for a closing date. A line with a mark alone opens or closes a
// block: "P>" to "P$" verse, "C>" to "C$" a quoted letter, "M>" to "M$" lines set apart in a
// frame, and "I>" to "I$" the library's own record of where the text came from.

import { divisionsFromTree, treeFromHeadings } from '../division-detection.mjs'

const BLOCK_MARKS = new Map([['P', 'verse'], ['C', 'cite'], ['M', 'frame'], ['I', 'record']])
const HEADING_RE = /^>{1,5}$/u
// The star that cites a note stands straight after a word; the stars of a rule ("* * *") stand apart.
const NOTE_MARK_RE = /(?<=[^\s*])\*(?!\*)/u

// "__bold__" and "_italic_" mark emphasis; the words stay.
const plainWords = (text) => text
  .replace(/__(.+?)__/gu, '$1')
  .replace(/(?<![\p{L}\p{N}_])_([^_]+)_(?![\p{L}\p{N}_])/gu, '$1')
  .replace(/\s+/gu, ' ')
  .trim()
  .normalize('NFC')

/**
 * Parse an SFB text. Its headings divide it, as deep as they are marked. A paragraph set in
 * "[* …]" is the note of the paragraph above it that cites it with a star; `options.leaveOutNotes`
 * matches the notes the reviewed edition leaves out (a later publisher's, not the book's), and
 * their stars leave the text all the same. `options.leaveOutDivisions` names printed titles the
 * edition leaves out. A line whose mark the reader does not know stops the reading: nothing is
 * guessed.
 */
export function parseSfb(text, options = {}) {
  const lines = text.replace(/^﻿/u, '').replace(/\r\n?/gu, '\n').split('\n')
  const blocks = []
  const titleLines = []
  let block = null
  let held = []
  const paragraph = (words, extra = {}) => {
    if (!words) return
    blocks.push({ kind: 'paragraph', text: words, ids: [], chars: words.replace(/\s+/gu, '').length, linkChars: 0, ...extra })
  }
  // The lines of a stanza or of a frame stay lines of one paragraph.
  const closeLines = (extra) => {
    if (held.length > 0) paragraph(held.join('\n'), extra)
    held = []
  }
  const note = (words, number) => {
    const cited = blocks.findLast((candidate) => candidate.kind === 'paragraph' && NOTE_MARK_RE.test(candidate.text))
    if (!cited) throw new Error(`No paragraph cites the note at line ${number}.`)
    cited.text = cited.text.replace(NOTE_MARK_RE, '')
    if (!options.leaveOutNotes?.test(words)) cited.footnotes = [...(cited.footnotes ?? []), words]
  }
  lines.forEach((line, index) => {
    const number = index + 1
    const tab = line.indexOf('\t')
    const mark = tab === -1 ? line.trim() : line.slice(0, tab)
    const words = tab === -1 ? '' : plainWords(line.slice(tab + 1))
    const opens = mark.match(/^([A-Z])>$/u)
    const closes = mark.match(/^([A-Z])\$$/u)
    if (opens || closes) {
      const kind = BLOCK_MARKS.get((opens ?? closes)[1])
      if (!kind) throw new Error(`The line ${number} opens with “${mark}”, a mark the reader does not know.`)
      if (opens) {
        if (block) throw new Error(`The line ${number} opens a block inside another.`)
        block = { kind, number }
      } else {
        if (block?.kind !== kind) throw new Error(`The line ${number} closes a block that is not open.`)
        closeLines(block.kind === 'verse' ? { paragraphStyle: 'verse' } : {})
        block = null
      }
      return
    }
    if (block?.kind === 'record') return
    if (block?.kind === 'verse' || block?.kind === 'frame') {
      if (mark !== '') throw new Error(`The line ${number} opens with “${mark}” inside lines kept as lines.`)
      // A blank line parts the stanzas.
      if (words) held.push(words)
      else closeLines(block.kind === 'verse' ? { paragraphStyle: 'verse' } : {})
      return
    }
    if (tab === -1) {
      if (mark !== '') throw new Error(`The line ${number} opens with “${mark}”, a mark the reader does not know.`)
      return
    }
    if (mark === '|') titleLines.push(words)
    else if (HEADING_RE.test(mark)) blocks.push({ kind: 'heading', level: mark.length, text: words, ids: [], chars: words.length, linkChars: 0 })
    else if (mark === '' && /^\[\*\s.*\]$/u.test(words)) note(words.slice(2, -1).trim(), number)
    else if (mark === '' || mark === '@' || mark === '@@') paragraph(words)
    else throw new Error(`The line ${number} opens with “${mark}”, a mark the reader does not know.`)
  })
  if (block) throw new Error(`The block that opens at line ${block.number} never closes.`)
  const { books, dividers } = divisionsFromTree(treeFromHeadings(blocks), { leaveOut: options.leaveOutDivisions })
  // The title lines name the writer and then the book.
  const edition = { title: titleLines.at(-1) ?? '', author: titleLines.length > 1 ? titleLines[0] : '', translator: '', language: options.language ?? '', settingPeriod: null }
  return { books, dividers, edition }
}
