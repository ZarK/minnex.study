// HTML and XHTML as a run of blocks a reader reads: headings and paragraphs in document order,
// with the notes the page prints moved to the paragraphs that cite them. A small tolerant
// tokenizer, not a browser DOM: installed corpus parsing must work in the server process and in
// validation without adding a dependency. Shared by Project Gutenberg HTML and EPUB.

import { appendAll } from '../array-safe.mjs'
import { decodeEntities } from './text-decoding.mjs'

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'div', 'dl', 'dt', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'html', 'li', 'main', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul',
])
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
// Elements whose content is never the book's text.
const SKIPPED_TAGS = new Set(['head', 'script', 'style', 'svg', 'math', 'nav', 'figure', 'figcaption', 'img', 'template', 'noscript', 'object', 'iframe'])
// Classes a printing's apparatus wears: page numbers, plates and their captions, transcriber's
// notes, the links an ebook sets beside a heading to lead back to its contents, and the Project
// Gutenberg wrapper. A file may style its page numbers in several ways and number the classes:
// "pagenum2" in the running text, "pagenum3" in a table.
const SKIPPED_CLASSES = /(?:^|\s)(?:pagenum\d*|pageno|page-?num(?:ber)?|pgnum|figcenter|figleft|figright|figure|caption|illus(?:tration)?|transnotes?|tnotes?|pg-boilerplate|toc|totoc|totop)(?:\s|$)/iu
const SKIPPED_IDS = new Set(['pg-header', 'pg-footer', 'pg-machine-header', 'pg-start-separator', 'pg-end-separator'])
const SKIPPED_EPUB_TYPES = /(?:^|\s)(?:pagebreak|toc|landmarks|loi|lot|page-list)(?:\s|$)/iu
const NOTE_CLASSES = /(?:^|\s)(?:foot-?notes?|end-?notes?|docutils footnote)(?:\s|$)/iu
// A note set as a plain "foot" paragraph under an empty paragraph that holds only its anchor.
const SET_PIECE_TAGS = new Set(['pre', 'blockquote', 'table'])
const ANCHORED_NOTE_CLASSES = /(?:^|\s)foot(?:\s|$)/iu
// A bracketed note that runs over several paragraphs: how far below it its closing bracket is
// looked for, and how the paragraph that closes it ends.
const NOTE_PIECES_LIMIT = 40
const NOTE_CLOSE_RE = /\][\s"”’'.)]*$/u
const NOTE_EPUB_TYPES = /(?:^|\s)(?:footnotes?|endnotes?|rearnotes?|note)(?:\s|$)/iu
// A note printed in the margin beside the paragraph it belongs to, set in the middle of a sentence.
const MARGIN_NOTE_CLASSES = /(?:^|\s)(?:sidenote[lr]?|sni)(?:\s|$)/iu
// Marks the place of a margin note; no id a file writes can hold it.
const MARGIN_NOTE_ID = '\u0005margin-'
const VERSE_CLASSES = /(?:^|\s)(?:poem|poetry|stanza|verse|lg)(?:\s|$)/iu
const STANZA_CLASSES = /(?:^|\s)(?:stanza|lg)(?:\s|$)/iu
// Inside a note, the mark that leads back to the text is not the note's words.
// A note set as a paragraph of its own after the anchor its mark in the text points at:
// `<a name="link2note-12"></a>` and then `<p class="foot">12 (<a href="#link2noteref-12">return</a>) [ the note ]</p>`.
const RETURN_NOTE_ANCHOR_RE = /^link\w*note-\d+$/u
const RETURN_NOTE_CLASSES = /(?:^|\s)foot(?:note)?(?:\s|$)/u
const RETURN_NOTE_RE = /^\d{1,4}[a-z]?\s*\(\s*return\s*\)\s*(?:\[\s*([\s\S]*?)\s*\]|([\s\S]*))$/u
const NOTES_HEAD_RE = /^[\p{Lu}\d ]{0,40}FOOTNOTES:?$/u
const NOTE_LABEL_CLASSES = /(?:^|\s)(?:label|fn-?backref|backlink|footnote-back|fnarrow)(?:\s|$)/iu

const TOKEN_RE = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)|</gu

export function htmlAttribute(attributes, name) {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name.replace(/[.]/gu, '\\$&')}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'iu'))
  if (!match) return null
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '')
}

// An anchor that marks a page and prints that page's number, <a name="12">{12}</a>: the anchor
// stays, so a contents list can point at it, and the number is no word of the text.
const PAGE_ANCHOR_RE = /(<a\s+(?:name|id)\s*=\s*["']?(?:p(?:age|g)?[_.-]?)?([0-9]{1,4}|[ivxlcdm]{1,7})["']?(?:\s+(?:name|id)\s*=\s*["']?[\w.-]+["']?)?\s*>)\s*[{[(](?:p(?:age|g)?\.?\s*)?\2[}\])]\s*<\/a>/giu

// Where the file prints its page numbers in braces inside their anchors, a number in braces with
// no anchor round it is a page number too.
const BRACED_PAGE_ANCHOR_RE = /<a\s+(?:name|id)\s*=\s*["']?[\w.-]+["']?\s*>\s*\{(?:\d{1,4}|[ivxlcdm]{1,7})\}\s*<\/a>/iu
const BRACED_PAGE_RE = /\{(?:\d{1,4}|[ivxlcdm]{1,7})\}/giu
// A note printed as a paragraph of its own after the paragraph that cites it, "[Footnote 3: …]",
// with nothing but its number to tie it to the mark "[Footnote 3]" in the text. The bracket that
// closes the last note of a paragraph may be missing.
const NUMBERED_NOTE_RE = /\[Footnote\s+(\d+):\s*([\s\S]*?)(?:\]\s*(?=\[Footnote\s+\d+:|$)|$)/gu
const numberedNoteMark = (number) => new RegExp(`\\s*\\[Footnote\\s+${number}:?\\s*\\]`, 'u')

const LINK_START = '\u0001'
const HEADING_LINE = '\u0004'
const LINK_LABEL = '\u0002'
const LINK_END = '\u0003'

// Han, kana and their punctuation: a line break between two of them is no space.
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef'
const CJK_GAP_RE = new RegExp(`([${CJK}])[ \\t]*\\n\\s*(?=[${CJK}])`, 'gu')
const CJK_LINE_RE = new RegExp(`^[${CJK}]{2,40}$`, 'u')

function isCjkVerse(raw) {
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.length >= 2 && lines.every((line) => CJK_LINE_RE.test(line))
}

// A heading set on two lines, "CHAPTER IV" over "THE SIEGE", reads "CHAPTER IV: THE SIEGE".
function joinHeadingLines(raw) {
  const lines = raw.split(HEADING_LINE).map((line) => line.replace(/\s+/gu, ' ').trim()).filter((line) => line.replace(/[\u0001-\u0003]/gu, '').trim())
  return lines.reduce((joined, line) => {
    if (!joined) return line
    const plain = joined.replace(/[\u0001-\u0003]/gu, '')
    // "CHAPTER IV" over its title takes a colon; any other broken line runs on.
    const numbered = plain.split(' ').length <= 3 && /(?:^|\s)(?:[ivxlcdm]+|\d+)$/iu.test(plain)
    return `${joined}${numbered ? ': ' : ' '}${line}`
  }, '')
}

/**
 * The blocks of one HTML document. `documentId` names the file, so ids become "file#id" and a
 * link "other.xhtml#n3" or "#n3" can be matched to a note anywhere in the book.
 *
 * Returns `{ blocks, notes }`: blocks are `{ kind: 'heading', level, text, ids }` or
 * `{ kind: 'paragraph', text, ids, verse }` with link marks still in the text, and `notes` maps
 * every id inside a printed note to the note's words; `skippedIds` are the ids inside what is
 * not the book's text (page numbers, plates, the Project Gutenberg wrapper). `resolveBlocks`
 * finishes the blocks. With `preformattedVerse`, text set in <pre> keeps its lines: the way an
 * older file sets the verse a chapter opens with. With `noteParagraphs`, a block
 * of notes that holds several note targets is read as that many notes, each from its target to
 * the next, for a file that sets all its notes in one block. `returnNotes` reads the notes a file
 * sets as paragraphs of their own, each after its anchor and opening with its number and a link
 * back to the text. With `columnLines`, text set in <pre> is read as a plain-text page: a blank
 * line parts its paragraphs, and a paragraph set in columns (a table of bearings, a list of
 * positions, a list of short lines) keeps its lines. `leaveOutClasses` names the classes of blocks
 * the reviewed edition leaves out whole (the note of an ebook's transcriber, the running heads of
 * the printed pages). With `wholeNotes` a
 * printed note is read whole: a number of its own after its mark stays ("1. The Will is made…"),
 * so do words set as a link to another page of the book, and a mark that cites a further note
 * stays as a link for `resolveBlocks` to follow. A note printed in the margin inside a
 * paragraph's own text is a note of that paragraph; with `marginLines` it stands before the
 * paragraph as a line of its own.
 */
// A note printed in the margin beside a paragraph (a date, a running summary), set in the file
// inside the paragraph's own text.
const MARGIN_NOTE_OPEN_RE = /<span\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?(?:sidenote[lr]?|sni)(?:\s[^"']*)?["'][^>]*>/iu
const SPAN_TAG_RE = /<(\/?)span\b[^>]*>/giu
// The bars some files set, unseen, around such a note for readers that cannot float it.
const UNSEEN_BAR_RE = /<span\b[^>]*\bclass\s*=\s*["']hidev["'][^>]*>[^<]*<\/span>/giu

const HAS_MARGIN_NOTE_RE = /<span\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?(?:sidenote[lr]?|sni)[\s"']/iu

// Takes the margin notes out of a paragraph's markup, each to its own closing tag: a note may hold
// spans of its own (a corrected word, a date in small capitals).
function takeMarginNotes(paragraph, notes) {
  let rest = paragraph
  let text = ''
  for (;;) {
    const open = rest.match(MARGIN_NOTE_OPEN_RE)
    if (!open) return text + rest
    const from = open.index + open[0].length
    let depth = 1
    let end = -1
    SPAN_TAG_RE.lastIndex = from
    for (let tag = SPAN_TAG_RE.exec(rest); tag; tag = SPAN_TAG_RE.exec(rest)) {
      depth += tag[1] ? -1 : 1
      if (depth === 0) { end = tag.index; break }
    }
    if (end === -1) return text + rest
    notes.push(rest.slice(from, end))
    text += `${rest.slice(0, open.index)} `
    rest = rest.slice(end + '</span>'.length)
  }
}

// The margin notes of a paragraph stand before it as lines of their own, where they would run
// into its words.
function marginNotesApart(markup) {
  if (!HAS_MARGIN_NOTE_RE.test(markup)) return markup
  return markup.replace(UNSEEN_BAR_RE, '').replace(/<p\b[^>]*>(?:(?!<p\b)[\s\S])*?<\/p>/giu, (paragraph) => {
    const notes = []
    const text = takeMarginNotes(paragraph, notes)
    return notes.length === 0 ? paragraph : `${notes.map((note) => `<p class="sidenote">${note}</p> `).join('')}${text}`
  })
}

// A note whose words stand in brackets and are closed: "[ Pæne omnes … c. 5.]", not the labels "[677B] [677C]".
const closedNote = (text) => /\]$/u.test(text) && !/^(?:\[[\w.]+\]\s*)+$/u.test(text)

export function htmlBlocks(sourceMarkup, { documentId = '', preformattedVerse = false, noteParagraphs = false, returnNotes = false, columnLines = false, leaveOutClasses = [], wholeNotes = false, marginLines = false } = {}) {
  const leftOutClasses = new Set(leaveOutClasses)
  const bracedPages = BRACED_PAGE_ANCHOR_RE.test(sourceMarkup)
  const withoutPageNumbers = sourceMarkup.replace(PAGE_ANCHOR_RE, '$1</a>')
  const markup = marginLines ? marginNotesApart(withoutPageNumbers) : HAS_MARGIN_NOTE_RE.test(withoutPageNumbers) ? withoutPageNumbers.replace(UNSEEN_BAR_RE, '') : withoutPageNumbers
  const qualify = (id) => `${documentId}#${id}`
  const blocks = []
  const notes = new Map()
  const skippedIds = new Set()
  const numberedNotes = []
  const stack = []
  let current = null
  let pendingIds = [`${documentId}#`]
  // The anchor of the returning note that comes next.
  let noteAnchor = null
  let lastReturningId = null
  let marginNotes = 0

  const skipping = () => stack.some((entry) => entry.skip)
  // Verse, tables and other set pieces, and the last note that stands as a block of its own.
  const setPieces = new WeakSet()
  let lastNote = null
  const openNote = () => [...stack].reverse().find((entry) => entry.note)?.note ?? null
  const inVerse = () => stack.some((entry) => entry.verse)
  const headingLevel = () => [...stack].reverse().find((entry) => entry.heading)?.heading ?? null

  // A paragraph of a plain-text page is running prose when its lines are filled to the margin
  // and hold no wide gaps; anything else (a table, a list of short lines) is set line by line.
  const setInLines = (lines) => {
    if (lines.length < 2) return false
    const gapped = lines.filter((line) => /\S {3,}\S/u.test(line.trim())).length
    const filled = lines.slice(0, -1).filter((line) => line.trim().length >= 50).length
    return gapped * 10 > lines.length || filled * 3 < (lines.length - 1) * 2
  }

  const flush = () => {
    if (!current) return
    if (current.pre) {
      const page = current
      current = null
      let ids = page.ids
      for (const paragraph of page.parts.join('').replace(/\r\n?/gu, '\n').split(/\n[ \t]*\n/u)) {
        const lines = paragraph.split('\n').filter((line) => line.replace(/[\u0001-\u0003]/gu, '').trim())
        if (lines.length === 0) continue
        const columns = setInLines(lines)
        const text = lines.map((line) => line.replace(/\s+/gu, ' ').trim()).join(columns ? '\n' : ' ')
        blocks.push({ kind: 'paragraph', text: text.normalize('NFC'), ids, ...(columns ? { verse: true } : {}) })
        ids = []
      }
      appendAll(pendingIds, ids)
      return
    }
    const raw = current.kind === 'heading' ? joinHeadingLines(current.parts.join('')) : current.parts.join('')
    // A paragraph of short Chinese or Japanese lines is a poem set line by line.
    const markedVerse = current.verse
    if (current.kind === 'paragraph' && !current.verse && isCjkVerse(raw)) current.verse = true
    const text = current.verse
      ? raw.split('\n').map((line) => line.replace(/[ \t ]+/gu, ' ').trim()).filter(Boolean).join('\n')
      : raw.replace(CJK_GAP_RE, '$1').replace(/\s+/gu, ' ').trim().replace(/(?:\s·)+(?=\s·)/gu, '').replace(/^(?:·\s*)+|(?:\s*·)+$/gu, '')
    // A paragraph that is nothing but a link to another Project Gutenberg ebook ("Next Volume") or
    // to a picture file ("Larger map") is the ebook's own, not a line of the book.
    const ebookLinkOnly = current.kind === 'paragraph' && current.ebookLinkChars > 0 && current.ebookLinkChars === raw.replace(new RegExp(`${LINK_START}[^${LINK_LABEL}]*${LINK_LABEL}|${LINK_END}`, 'gu'), '').replace(/\s+/gu, '').length
    if (current.headsNotes && NOTES_HEAD_RE.test(text)) {
      appendAll(pendingIds, current.ids)
    } else if (!ebookLinkOnly && text.replace(new RegExp(`[${LINK_START}${LINK_LABEL}${LINK_END}]`, 'gu'), '').trim()) {
      // The first of several printed lines may be a heading the source did not mark.
      const lines = current.kind === 'paragraph' && !markedVerse ? raw.split('\n').map((line) => line.replace(/\s+/gu, ' ').trim()).filter(Boolean) : []
      const firstLine = lines.length > 1 && lines[0].length <= 60 ? { firstLine: lines[0].normalize('NFC') } : {}
      blocks.push({ kind: current.kind, ...(current.level ? { level: current.level } : {}), text: text.normalize('NFC'), ids: current.ids, ...(current.verse ? { verse: true } : {}), ...firstLine, ...(current.placedNotes ? { placedNotes: current.placedNotes } : {}) })
      if (current.setPiece || current.verse) setPieces.add(blocks.at(-1))
    } else {
      appendAll(pendingIds, current.ids)
    }
    current = null
  }

  const open = () => {
    if (current) return current
    const level = headingLevel()
    current = { kind: level ? 'heading' : 'paragraph', level, parts: [], ids: pendingIds, verse: !level && inVerse(), setPiece: !level && stack.some((entry) => SET_PIECE_TAGS.has(entry.tag)), pre: columnLines && !level && !inVerse() && stack.some((entry) => entry.tag === 'pre') }
    pendingIds = []
    return current
  }

  const write = (text) => {
    if (skipping() || !text) return
    const note = openNote()
    if (note) {
      if (stack.some((entry) => entry.noteLabel)) note.labelled = true
      else note.parts.push(text)
      return
    }
    const block = open()
    block.parts.push(text)
    if (stack.some((entry) => entry.ebookLink)) block.ebookLinkChars = (block.ebookLinkChars ?? 0) + text.replace(/\s+/gu, '').length
  }

  const storeNote = (note) => {
    const printed = note.parts.join('').replace(/\s+/gu, ' ').trim()
    const returned = note.returning ? printed.match(RETURN_NOTE_RE) : null
    // The stop a note prints after its number goes with the number: "9. La flûte." What follows it
    // is the note's own, though it opens on a number ("1. Apaji; 2. Tukuji").
    const unlabelled = returned ? returned[1] ?? returned[2] : printed
    const afterStop = note.labelled ? unlabelled.replace(/^[.)\]:]\s+/u, '') : unlabelled
    const words = note.margin ? printed.normalize('NFC') : afterStop.replace((wholeNotes && note.labelled) || afterStop !== unlabelled ? /^$/u : /^(?:\d{1,4}[a-z]?\]?\s*\(\s*\)\s*|\[\d{1,4}\]\s*|(?:\[\s*[\p{L}\d*†‡§]{1,4}\s*\]|\(\s*[\p{L}\d*†‡§]{1,4}\s*\)|[*†‡§]+|\d{1,3}[.)])\s+)/u, '').normalize('NFC')
    if (!words) return
    // A note of several paragraphs closes its bracket in the last.
    if (note.continues) {
      notes.set(note.continues, `${notes.get(note.continues) ?? ''} ${words}`.trim().replace(/^\[\s*([\s\S]*?)\s*\]$/u, '$1'))
      return
    }
    // A paragraph with no id of its own among gathered notes carries on the note before it.
    if (note.carriesOn && note.ids.length === 0) {
      for (const id of note.carriesOn.ids) if (notes.has(id)) notes.set(id, `${notes.get(id)} ${words}`)
      return
    }
    if (note.gatheredIn) note.gatheredIn.lastNote = note
    // "[Footnote 3: …]" with nothing but its number to tie it to its mark waits for the end.
    if (note.ids.length === 0 && !note.margin && !note.returning && /^\[Footnote\s+\d+:/u.test(words)) {
      flush()
      const printedNotes = [...words.matchAll(NUMBERED_NOTE_RE)]
      // Anything the pattern does not account for stays a paragraph, so no word is lost.
      if (printedNotes.map((numbered) => numbered[0]).join('').length !== words.length) numberedNotes.push({ words, before: blocks.length })
      else for (const numbered of printedNotes) numberedNotes.push({ number: numbered[1], words: numbered[2].trim(), all: numbered[0].trim(), before: blocks.length })
      return
    }
    // A list of notes inside a notes section: each keeps its own words.
    for (const id of note.ids) if (!note.holdsNotes || !notes.has(id)) notes.set(id, words)
    // A note in the margin or one that links back to the text is always cited where it stands.
    if (note.margin || note.returning) return
    // The note keeps its place too, for when nothing cites it.
    const slot = { words: words.replace(/^\[(?:Note|Footnote):\s*([\s\S]*)\]$/u, '$1'), noteIds: [...note.ids] }
    if (note.holdsNotes) slot.noteIds = null
    else if (current) (current.placedNotes ??= []).push(slot)
    else blocks.push({ kind: 'note', text: slot.words, noteIds: slot.noteIds, ids: [] })
    if (!note.holdsNotes && !current) lastNote = blocks.at(-1)
  }
  const noteIdsFor = (attributes, tag) => {
    const ids = []
    const id = htmlAttribute(attributes, 'id')
    if (id) ids.push(qualify(id))
    if (tag === 'a') {
      const name = htmlAttribute(attributes, 'name')
      if (name) ids.push(qualify(name))
    }
    return ids
  }

  for (const match of markup.matchAll(TOKEN_RE)) {
    const [whole, cdata, closing, rawTag, attributes = '', selfClosing, text] = match
    if (text !== undefined || cdata !== undefined) {
      const value = cdata ?? decodeEntities(text)
      write(bracedPages ? value.replace(BRACED_PAGE_RE, '') : value)
      continue
    }
    if (!rawTag) {
      if (whole === '<') write('<')
      continue
    }
    const tag = rawTag.toLowerCase().replace(/^.*:/u, '')

    if (closing) {
      const index = stack.findLastIndex((entry) => entry.tag === tag)
      if (index === -1) continue
      const closed = stack.splice(index)
      for (const entry of closed.reverse()) {
        if (entry.marginLink) openNote()?.parts.push(LINK_END)
        else if (entry.link) {
          if (!entry.skip && !openNote()) write(LINK_END)
        }
        if (entry.noteLink) openNote()?.parts.push(LINK_END)
        if (entry.note?.continuesBlock) {
          // The rest of the note above: its verse or table, set between, belongs to it as well.
          const note = entry.note.continuesBlock
          const between = blocks.splice(blocks.indexOf(note) + 1)
          const rest = entry.note.parts.join('').replace(/\s+/gu, ' ').trim().normalize('NFC')
          note.text = [note.text, ...between.map((piece) => piece.text.replace(/\s+/gu, ' ')), rest].filter(Boolean).join(' ')
          for (const id of note.noteIds ?? []) notes.set(id, note.text)
        } else if (entry.note) {
          storeNote(entry.note)
        }
        if (entry.block && !entry.inline) flush()
        else if (entry.lineBreak && current?.verse) current.parts.push('\n')
        else if (entry.lineBreak && current) current.parts.push(' ')
      }
      continue
    }

    const id = htmlAttribute(attributes, 'id')
    const classes = htmlAttribute(attributes, 'class') ?? ''
    const epubType = htmlAttribute(attributes, 'epub:type') ?? ''
    const role = htmlAttribute(attributes, 'role') ?? ''

    if (tag === 'br') {
      if (current?.kind === 'heading') current.parts.push(HEADING_LINE)
      else if (openNote()?.margin) openNote().parts.push(' ')
      else if (current) current.parts.push(current.verse ? '\n' : ' ')
      else if (openNote()) openNote().parts.push(' ')
      continue
    }

    const skip = SKIPPED_TAGS.has(tag) || SKIPPED_CLASSES.test(classes) || (leftOutClasses.size > 0 && classes.split(/\s+/u).some((name) => leftOutClasses.has(name))) || SKIPPED_EPUB_TYPES.test(epubType) || (id !== null && SKIPPED_IDS.has(id)) || /(?:^|\s)hidden(?:\s|=|$)/iu.test(attributes.replace(/"[^"]*"|'[^']*'/gu, ''))
    const anchorName = returnNotes && tag === 'a' ? htmlAttribute(attributes, 'name') ?? id : null
    if (anchorName && RETURN_NOTE_ANCHOR_RE.test(anchorName)) {
      noteAnchor = qualify(anchorName)
      // The line the anchor stands in or under ("WAR BOOK 1 FOOTNOTES") heads the notes and is not
      // the book's text.
      if (current?.parts.join('').trim()) current.headsNotes = true
      else if (blocks.at(-1)?.kind === 'paragraph' && NOTES_HEAD_RE.test(blocks.at(-1).text)) appendAll(pendingIds, blocks.pop().ids)
    }
    // A further paragraph of the note before it has no anchor of its own.
    const returning = returnNotes && !skip && tag === 'p' && (noteAnchor ?? lastReturningId) !== null && RETURN_NOTE_CLASSES.test(classes)
    // A margin note is read where it stands, as a note of the paragraph around it.
    const margin = !skip && !skipping() && !openNote() && headingLevel() === null && !BLOCK_TAGS.has(tag) && MARGIN_NOTE_CLASSES.test(classes)
    // A link that wears a note's class is the note's mark, not the note: its paragraph is found
    // by the links (`backLinkedNotes`).
    const noteMark = tag === 'a' && (htmlAttribute(attributes, 'href') ?? '').startsWith('#')
    let isNote = margin || returning || !skip && !noteMark && (NOTE_CLASSES.test(classes) || NOTE_EPUB_TYPES.test(epubType) || /doc-(?:foot|end)note/iu.test(role))
    const verse = VERSE_CLASSES.test(classes) || /z3998:(?:verse|poem|song)/iu.test(epubType) || (preformattedVerse && tag === 'pre')
    const insideVerse = inVerse()
    const heading = /^h[1-6]$/u.test(tag) ? Number(tag[1]) : null
    // Inside a poem only a stanza (or a paragraph) is a unit; its lines are lines.
    const block = BLOCK_TAGS.has(tag)
    // A table row reads as one line, its cells apart, whatever blocks the cells hold.
    const insideRow = stack.some((open) => open.tag === 'tr')
    const inline = block && ((insideVerse && !(tag === 'p' || STANZA_CLASSES.test(classes) || heading)) || (insideRow && tag !== 'tr'))
    const entry = { tag, skip, verse, heading, block, inline, lineBreak: inline }


    if (block && !inline && !openNote()) {
      flush()
      // Text between a note and the next one ends the note.
      if (!returning) lastReturningId = null
    }
    // The anchors of the empty blocks just above: a note with no id of its own is found by them.
    const anchorsAbove = current || openNote() ? [] : pendingIds.filter((pending) => pending !== `${documentId}#`)
    if (!skip && !isNote && anchorsAbove.length > 0 && ANCHORED_NOTE_CLASSES.test(classes)) isNote = true
    if ((tag === 'td' || tag === 'th') && current?.parts.join('').trim()) current.parts.push(' · ')

    // Ids mark where a table of contents can point; one inside the printing's apparatus points
    // at nothing to read.
    if (skip || skipping()) for (const skippedId of noteIdsFor(attributes, tag)) skippedIds.add(skippedId)
    const ownIds = !skip && !skipping() && !openNote() ? noteIdsFor(attributes, tag) : []
    // A paragraph set as a note with no anchor of its own, straight after a note: the note goes on.
    const noteAbove = !skip && !isNote && !current && !openNote() && ownIds.length === 0 && anchorsAbove.length === 0 && ANCHORED_NOTE_CLASSES.test(classes) && blocks.includes(lastNote) && blocks.slice(blocks.indexOf(lastNote) + 1).every((piece) => setPieces.has(piece))
      ? lastNote
      : null
    // Set as a note with its anchor somewhere else, inside it or at the end of the paragraph above:
    // a note all the same.
    if (!noteAbove && !skip && !isNote && !current && !openNote() && ANCHORED_NOTE_CLASSES.test(classes)) isNote = true
    if (noteAbove) {
      entry.note = { ids: [], parts: [], wrapperIds: [], continuesBlock: noteAbove }
    } else if (isNote) {
      const parentNote = openNote()
      const anchored = !margin && !returning && ownIds.length === 0 && !parentNote
      entry.note = { ids: anchored ? anchorsAbove : ownIds, parts: [], wrapperIds: [] }
      if (anchored) pendingIds = pendingIds.filter((pending) => !anchorsAbove.includes(pending))
      if (returning) {
        entry.note = noteAnchor ? { ids: [noteAnchor], parts: [], wrapperIds: [], returning: true } : { ids: [], parts: [], wrapperIds: [], continues: lastReturningId }
        lastReturningId = noteAnchor ?? lastReturningId
        noteAnchor = null
      }
      if (margin) {
        marginNotes += 1
        const marginId = qualify(`${MARGIN_NOTE_ID}${marginNotes}`)
        entry.note = { ids: [marginId], parts: [], wrapperIds: [], margin: true }
        if (current) appendAll(current.ids, ownIds)
        else appendAll(pendingIds, ownIds)
        // The note leaves the sentence whole: the words on either side of it stay apart.
        open().parts.push(` ${LINK_START}${marginId}${LINK_LABEL}${LINK_END} `)
      }
      if (parentNote) {
        appendAll(parentNote.ids, ownIds)
        parentNote.holdsNotes = true
        // A note with words of its own holds the notes it cites; they keep their own ids.
        if (!returning && parentNote.parts.join('').trim()) parentNote.wrapperIds = []
        else if (!returning) {
          // Notes gathered in one block: a note takes its own id and the ids of the wrappers opened
          // round it; a paragraph with neither, and with no target inside it, carries on the note
          // before it.
          entry.note.ids = [...parentNote.wrapperIds, ...noteIdsFor(attributes, tag)]
          parentNote.wrapperIds = []
          entry.note.gatheredIn = parentNote
          if (entry.note.ids.length === 0 && parentNote.lastNote) entry.note.carriesOn = parentNote.lastNote
          else parentNote.lastNote = entry.note
        }
      }
    } else if (openNote()?.margin && !skip) {
      // A margin note may cite a footnote or point at a chapter; the link is kept for the end.
      const href = tag === 'a' && !selfClosing ? htmlAttribute(attributes, 'href') : null
      if (href !== null && !/^[a-z][a-z0-9+.-]*:/iu.test(href)) {
        const [file, fragment] = href.split('#')
        entry.marginLink = true
        openNote().parts.push(`${LINK_START}${file || documentId}#${fragment ?? ''}${LINK_LABEL}`)
      }
    } else if (openNote() && !skip) {
      const innerIds = noteIdsFor(attributes, tag)
      // A target at the end of a note that is already closed with its bracket marks the note after it; a run of
      // bracketed labels ("[677B] [677C]") is no closed note, those targets are all of the note that follows.
      if (!noteParagraphs && tag === 'a' && innerIds.length > 0 && htmlAttribute(attributes, 'href') === null && openNote().ids.length > 0 && closedNote(openNote().parts.join('').trim())) {
        appendAll(pendingIds, innerIds)
      } else {
        // One block holds every note of the book: a new target inside it opens the next note, and
        // what follows without a target of its own still belongs to the note before it.
        if (noteParagraphs && innerIds.length > 0 && openNote().ids.length > 0 && openNote().parts.join('').trim()) {
          storeNote(openNote())
          openNote().ids = []
          openNote().parts = []
        }
        if (!openNote().parts.join('').trim()) appendAll(openNote().wrapperIds, innerIds)
        appendAll(openNote().ids, innerIds)
      }
      // The mark leading back to the text stands before the note's words.
      // "12 (return)" leads back too: the note's number, then the link in brackets.
      // A note read by its link back keeps the link's word, which tells where its text begins.
      // A note read whole has one such mark: a link after it is the note's own words.
      const written = openNote().parts.join('').trim()
      const leading = (openNote().returning || 'continues' in openNote() ? !written : /^[[(]?(?:\d{1,4}[a-z]?)?[\])]?\s*\(?$/u.test(written)) && !openNote().labelled
      const href = tag === 'a' ? htmlAttribute(attributes, 'href') : null
      if (NOTE_LABEL_CLASSES.test(classes) || (leading && (href ?? '').includes('#'))) {
        entry.noteLabel = true
      } else if (wholeNotes && href !== null && !selfClosing && !skipping() && !stack.some((open) => open.noteLabel || open.noteLink) && !/^[a-z][a-z0-9+.-]*:/iu.test(href)) {
        const [file, fragment] = href.split('#')
        entry.noteLink = true
        openNote().parts.push(`${LINK_START}${file || documentId}#${fragment ?? ''}${LINK_LABEL}`)
      }
    } else if (ownIds.length > 0) {
      if (current) appendAll(current.ids, ownIds)
      else appendAll(pendingIds, ownIds)
    }

    if (tag === 'a' && !skip && !openNote() && !selfClosing && !skipping()) {
      const href = htmlAttribute(attributes, 'href')
      if (href !== null && (/^https?:\/\/(?:www\.)?gutenberg\.org\/(?:files|ebooks|cache)\//iu.test(href) || /^[^#:]+\.(?:jpe?g|png|gif)$/iu.test(href))) entry.ebookLink = true
      if (href !== null && !/^[a-z][a-z0-9+.-]*:/iu.test(href)) {
        const [file, fragment] = href.split('#')
        const target = `${file || documentId}#${fragment ?? ''}`
        entry.link = true
        open().parts.push(`${LINK_START}${target}${LINK_LABEL}`)
      }
    }

    if (!VOID_TAGS.has(tag) && !selfClosing) stack.push(entry)
    else if (entry.block && !entry.inline && !openNote()) flush()
  }
  flush()
  // Each numbered note joins the nearest paragraph before it that prints its mark; one whose mark
  // is nowhere to be found stays where it is printed, a note of the paragraph it stands under.
  const unmarked = []
  numberedNotes.forEach((note, index) => {
    const mark = note.number ? numberedNoteMark(note.number) : null
    const cited = mark ? blocks.findLastIndex((block, at) => at < note.before && mark.test(block.text)) : -1
    if (cited === -1 || !note.words) {
      unmarked.push({ before: note.before, text: note.words || note.all })
      return
    }
    const id = `${documentId}#[footnote-${index}]`
    blocks[cited].text = blocks[cited].text.replace(mark, `${LINK_START}${id}${LINK_LABEL}${LINK_END}`)
    notes.set(id, note.words)
  })
  for (const note of unmarked.reverse()) blocks.splice(note.before, 0, { kind: 'note', text: note.text, noteIds: [], ids: [], unmarked: true })
  // A note printed in brackets ends at its closing bracket. One still open goes on through what
  // is set below it, verse and plain paragraphs alike, to the paragraph that closes the bracket;
  // a heading, another note or a paragraph with notes of its own ends the search, and a note the
  // page never closes takes only the verse or table set between it and the next note.
  const depth = (words) => words.split('[').length - words.split(']').length
  const plain = (words) => words.replace(new RegExp(`${LINK_START}[^${LINK_LABEL}]*${LINK_LABEL}|${LINK_END}`, 'gu'), '').replace(/\s+/gu, ' ').trim()
  const continuesNote = (piece) => piece?.kind === 'paragraph' && !piece.placedNotes
  const closesNote = (words) => depth(words) < 0 && NOTE_CLOSE_RE.test(words)
  for (let index = 0; index < blocks.length; index += 1) {
    const note = blocks[index]
    if (note.kind !== 'note' || !note.text.startsWith('[')) continue
    const take = (count) => {
      const pieces = blocks.splice(index + 1, count)
      note.text = [note.text, ...pieces.map((piece) => plain(piece.text))].join(' ')
      for (const id of note.noteIds ?? []) notes.set(id, note.text)
    }
    let open = depth(note.text)
    if (open > 0) {
      let last = index
      for (let ahead = index + 1; ahead <= index + NOTE_PIECES_LIMIT && continuesNote(blocks[ahead]); ahead += 1) {
        const words = plain(blocks[ahead].text)
        open += depth(words)
        if (open > 0 || !closesNote(words)) continue
        last = ahead
        break
      }
      if (last === index) {
        // Never closed: its verse belongs to it only where the notes go on below.
        let ahead = index + 1
        while (setPieces.has(blocks[ahead])) ahead += 1
        if (ahead === blocks.length || blocks[ahead].kind === 'note') last = ahead - 1
      }
      take(last - index)
    }
    // A page may close a note and go on with it all the same: a paragraph straight below that
    // closes a bracket it never opened is the note's too.
    while (continuesNote(blocks[index + 1]) && closesNote(plain(blocks[index + 1].text))) take(1)
  }
  return { blocks, notes, skippedIds }
}

const LINK_RE = new RegExp(`${LINK_START}([^${LINK_LABEL}]*)${LINK_LABEL}([^${LINK_END}]*)(?:${LINK_END}|$)`, 'gu')
// What may stand before a note's link back to the text: its printed number or mark, no words.
const NOTE_LEAD_RE = new RegExp(`^([^${LINK_START}\\p{L}]{0,8})${LINK_START}([^${LINK_LABEL}]*)${LINK_LABEL}([^${LINK_END}]{0,12})${LINK_END}\\)?\\s*`, 'u')

/**
 * Printed notes that no markup names: plain paragraphs, gathered under a closing heading, each
 * opening with a link back to the place in the text that links to it. The two links say what the
 * paragraph is. Such a paragraph leaves the blocks and its words join `notes`, so the link that
 * cites it resolves like any other note.
 */
const BACK_LINK_LABEL_RE = /^[[(]?(?:[\p{L}\d]{1,4}|[*†‡§]{1,3})[\])]?[.:]?$/u
const BACK_LINKED_MARK_RE = /^(?:[[(][\p{L}\d]{1,4}[\])]|\d{1,4}|[*†‡§]{1,3})$/u

function backLinkedNotes(blocks, notes) {
  const home = new Map()
  const citing = new Map()
  blocks.forEach((block, index) => {
    for (const id of block.ids) if (!home.has(id)) home.set(id, index)
    for (const link of block.text.matchAll(LINK_RE)) {
      // Only a note's mark cites a note: a link that stands on words of the text (a corrected
      // word that points at the transcriber's list of corrections) does not.
      if (!BACK_LINKED_MARK_RE.test(link[2].trim())) continue
      if (!citing.has(link[1])) citing.set(link[1], new Set())
      citing.get(link[1]).add(index)
    }
  })
  const found = new Map()
  blocks.forEach((block, index) => {
    if (block.kind !== 'paragraph') return
    const lead = block.text.match(NOTE_LEAD_RE)
    // "Note 1.—" under a chapter or an inscription is the book's own line, printed where it stands.
    if (!lead || !BACK_LINK_LABEL_RE.test(lead[3].trim())) return
    const cited = home.get(lead[2])
    if (cited === undefined || cited >= index || !block.ids.some((id) => citing.get(id)?.has(cited))) return
    const words = block.text.slice(lead[0].length).replace(LINK_RE, '$2').replace(/\s+/gu, ' ').trim().normalize('NFC')
    if (!words) return
    found.set(index, { ids: block.ids.filter((id) => citing.get(id)?.has(cited)), words, cited })
  })
  const plain = (block) => block.text.replace(LINK_RE, '$2').replace(/\s+/gu, ' ').trim().normalize('NFC')
  // Notes gathered in one place, all of them citing text that stands before the first: between
  // two of them a paragraph with no anchor of its own carries on the note above it. A paragraph
  // there with an anchor nothing cites is a note the text never marks; it joins no other note.
  for (let start = 0; start < blocks.length; start += 1) {
    if (!found.get(start)) continue
    let end = start
    let gathered = true
    for (let next = start; next < blocks.length && blocks[next].kind !== 'heading'; next += 1) {
      if (!found.get(next)) continue
      if (found.get(next).cited >= start) gathered = false
      end = next
    }
    if (gathered) {
      let note = null
      for (let next = start; next < end; next += 1) {
        if (found.get(next)) note = found.get(next)
        else if (found.has(next)) continue
        else if (blocks[next].ids.length > 0) note = null
        else if (note && blocks[next].kind === 'paragraph') {
          note.words = `${note.words} ${plain(blocks[next])}`
          found.set(next, null)
        }
      }
    }
    start = end
  }
  // Under a heading that opens with such a note stand the book's notes and nothing else: a
  // paragraph there with no link of its own carries on the note above it.
  blocks.forEach((block, index) => {
    if (block.kind !== 'heading' || !found.has(index + 1)) return
    let note = null
    for (let next = index + 1; next < blocks.length && blocks[next].kind !== 'heading'; next += 1) {
      if (found.get(next)) note = found.get(next)
      else if (!found.has(next) && blocks[next].kind === 'paragraph') {
        note.words = `${note.words} ${plain(blocks[next])}`
        found.set(next, null)
      }
    }
  })
  for (const note of found.values()) if (note) for (const id of note.ids) notes.set(id, note.words)
  return found.size === 0 ? blocks : blocks.filter((_block, index) => !found.has(index))
}

// The mark that cites a note: "[A]", "12", "*".
const NOTE_MARK_RE = /^[[(]?(?:[\p{L}\d]{1,4}|[*†‡§]{1,3})[\])]?$/u

/**
 * Finish blocks against every note of the book: a link to a printed note leaves the text and its
 * note joins the paragraph's footnotes; any other link keeps its words, which count toward how
 * much of the paragraph points elsewhere (a table of contents, an index). A note printed in the
 * margin joins the footnotes where it stood, and a footnote it cites follows it. A note that
 * cites a further note (`wholeNotes`) is followed by it, and the mark leaves the note's words.
 */
export function resolveBlocks(sourceBlocks, notes, { keepUncitedNotes = false } = {}) {
  const blocks = backLinkedNotes(sourceBlocks, notes)
  const linkPattern = () => new RegExp(`${LINK_START}([^${LINK_LABEL}]*)${LINK_LABEL}([^${LINK_END}]*)(?:${LINK_END}|$)`, 'gu')
  // The note a mark cites, and after it the notes it cites in turn, each once (iterative to stay stack-safe).
  const notesFrom = (initialTarget, seen) => {
    const out = []
    const stack = [initialTarget]
    while (stack.length > 0) {
      const target = stack.pop()
      const words = notes.get(target)
      if (!words.includes(LINK_START)) {
        out.push(words)
        continue
      }
      const nextTargets = []
      const text = words.replace(linkPattern(), (_whole, inner, label) => {
        // A reference to the page of another note ("see p. 77, footnote") is the note's own words.
        if (!notes.has(inner) || !NOTE_MARK_RE.test(label.trim())) return label
        if (!seen.has(inner)) {
          seen.add(inner)
          nextTargets.push(inner)
        }
        return ''
      }).replace(new RegExp(`[${LINK_START}${LINK_LABEL}${LINK_END}]`, 'gu'), '').replace(/\s{2,}/gu, ' ').trim()
      out.push(text)
      for (let index = nextTargets.length - 1; index >= 0; index -= 1) {
        stack.push(nextTargets[index])
      }
    }
    return out
  }
  const cited = new Set()
  for (const block of blocks) for (const link of block.text.matchAll(linkPattern())) if (notes.has(link[1])) cited.add(link[1])
  // A note can cite a further note too: one printed in the margin, or one read whole.
  for (const words of notes.values()) for (const link of words.matchAll(linkPattern())) if (notes.has(link[1])) cited.add(link[1])
  const uncited = (note) => keepUncitedNotes && !note.noteIds.some((id) => cited.has(id))
  // The paragraph a note with nothing citing it stands under, until a heading comes between.
  let above = null
  return blocks.map((block) => {
    if (block.kind === 'note') {
      if (!uncited(block) && !block.unmarked) return null
      if (above) {
        above.footnotes = [...(above.footnotes ?? []), block.text]
        return null
      }
      return { kind: 'paragraph', text: block.text, ids: block.ids, chars: block.text.replace(/\s+/gu, '').length, linkChars: 0 }
    }
    const footnotes = []
    let linkChars = 0
    const text = block.text.replace(linkPattern(), (_whole, target, label) => {
      if (notes.has(target)) {
        appendAll(footnotes, notesFrom(target, new Set([target])))
        return ''
      }
      linkChars += label.replace(/\s+/gu, '').length
      return label
    }).replace(new RegExp(`[${LINK_START}${LINK_LABEL}${LINK_END}]`, 'gu'), '')
    const clean = block.verse ? text.split('\n').map((line) => line.trim()).filter(Boolean).join('\n') : text.replace(/\s+([.,;:!?])/gu, (whole, mark, offset, all) => (footnotes.length > 0 && /\S/u.test(all[offset - 1] ?? '') ? mark : whole)).replace(/\s{2,}/gu, ' ').trim()
    const resolved = { kind: block.kind, ...(block.level ? { level: block.level } : {}), text: clean, ids: block.ids, chars: clean.replace(/\s+/gu, '').length, linkChars }
    if (block.verse) resolved.paragraphStyle = 'verse'
    if (block.firstLine && !/[\u0001-\u0003]/u.test(block.firstLine)) {
      // The line as the finished text prints it.
      const printed = block.verse ? clean.split('\n')[0] : clean.slice(0, block.firstLine.length)
      if (printed.replace(/\s+/gu, ' ') === block.firstLine) resolved.firstLine = printed
    }
    for (const note of block.placedNotes ?? []) if (uncited(note)) footnotes.push(note.words)
    if (footnotes.length > 0) resolved.footnotes = footnotes
    above = resolved.kind === 'paragraph' && resolved.text ? resolved : null
    return resolved
  }).filter((block) => block?.text)
}
