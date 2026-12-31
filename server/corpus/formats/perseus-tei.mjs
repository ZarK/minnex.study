// Perseus TEI: an EpiDoc/TEI edition from the Perseus Digital Library's canonical repositories
// (canonical-latinLit, canonical-greekLit). The edition marks its own structure as nested
// <div type="textpart" subtype="book|chapter|section…" n="…">; that structure is the book's.

import { maxBy } from '../../array-safe.mjs'
import { divisionsFromTree } from '../division-detection.mjs'
import { htmlAttribute } from '../html-blocks.mjs'
import { decodeEntities } from '../text-decoding.mjs'

const TOKEN_RE = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gu

// Elements whose words are not the text: the apparatus, page and line marks. A line break and a
// milestone (where a paragraph or a page of another edition begins) stand between words.
const SILENT = new Set(['teiHeader', 'app', 'rdg', 'sic', 'orig', 'abbr', 'pb', 'lb', 'cb', 'milestone', 'figure', 'graphic', 'bibl', 'ref'])
// Within <choice>, the corrected and expanded readings are read; the others are silent.
const LINE_ELEMENTS = new Set(['l'])
const UNIT_ELEMENTS = new Set(['p', 'lg', 'l', 'sp', 'ab'])
const SUBTYPE_LETTERS = { volume: 'v', book: 'b', part: 'p', chapter: 'c', letter: 'c', poem: 'c', ode: 'c', epigram: 'c', satire: 'c', elegy: 'c', speech: 'c', oration: 'c' }

function teiTree(markup) {
  const root = { tag: '#root', attributes: '', children: [] }
  const stack = [root]
  for (const match of markup.matchAll(TOKEN_RE)) {
    const [, cdata, closing, rawTag, attributes = '', selfClosing, text] = match
    if (text !== undefined || cdata !== undefined) {
      stack.at(-1).children.push(cdata ?? decodeEntities(text))
      continue
    }
    if (!rawTag) continue
    const tag = rawTag.replace(/^tei:/u, '')
    if (closing) {
      const index = stack.findLastIndex((element) => element.tag === tag)
      if (index > 0) stack.length = index
      continue
    }
    const element = { tag, attributes, children: [] }
    stack.at(-1).children.push(element)
    if (!selfClosing) stack.push(element)
  }
  return root
}

const find = (element, test) => {
  if (typeof element === 'string') return null
  if (test(element)) return element
  for (const child of element.children) {
    const found = find(child, test)
    if (found) return found
  }
  return null
}

const findAll = (element, test, found = []) => {
  if (typeof element === 'string') return found
  if (test(element)) found.push(element)
  for (const child of element.children) findAll(child, test, found)
  return found
}

const isTextpart = (element) => typeof element !== 'string' && element.tag === 'div' && htmlAttribute(element.attributes, 'type') === 'textpart'

// The words of an element as a reader reads them, with its notes apart.
function wordsOf(element, notes) {
  if (typeof element === 'string') return element
  if (SILENT.has(element.tag)) return element.tag === 'lb' || element.tag === 'milestone' ? ' ' : ''
  if (element.tag === 'note') {
    const note = clean(element.children.map((child) => wordsOf(child, [])).join(''))
    if (note) notes.push(note)
    return ''
  }
  if (element.tag === 'gap') return ' … '
  // Words the editor judges not the author's are printed in square brackets, as the page prints them.
  if (element.tag === 'del') {
    const deleted = element.children.map((child) => wordsOf(child, notes)).join('').trim()
    return deleted ? `[${deleted}]` : ''
  }
  if (element.tag === 'choice') {
    const preferred = element.children.find((child) => typeof child !== 'string' && ['corr', 'reg', 'expan'].includes(child.tag))
    return preferred ? wordsOf(preferred, notes) : element.children.map((child) => wordsOf(child, notes)).join('')
  }
  if (element.tag === 'head' || isTextpart(element)) return ''
  const inner = element.children.map((child) => wordsOf(child, notes)).join('')
  if (LINE_ELEMENTS.has(element.tag)) return `${inner.trim()}\n`
  if (element.tag === 'lg' || element.tag === 'p') return `${inner}\n`
  return inner
}

function clean(text) {
  return text.replace(/[^\S\n]+/gu, ' ').replace(/ *\n */gu, '\n').trim().normalize('NFC')
}

function unitFrom(element) {
  const notes = []
  const raw = wordsOf(element, notes)
  const verse = element.tag === 'lg' || element.tag === 'l' || findAll(element, (child) => child.tag === 'l').length > 0
  const text = verse ? clean(raw) : clean(raw).replace(/\s*\n\s*/gu, ' ')
  if (!text) return null
  return { text, ...(verse ? { paragraphStyle: 'verse' } : {}), ...(notes.length > 0 ? { footnotes: notes } : {}) }
}

// The paragraphs (or verse groups) directly in a division, not in its sub-divisions.
function unitsIn(division) {
  const units = []
  const visit = (element) => {
    for (const child of element.children) {
      if (typeof child === 'string' || isTextpart(child) || child.tag === 'head') continue
      if (UNIT_ELEMENTS.has(child.tag) && !(child.tag === 'l' && element.tag === 'lg')) {
        const unit = unitFrom(child)
        if (unit) units.push(unit)
      } else if (!SILENT.has(child.tag) && child.tag !== 'note') {
        visit(child)
      }
    }
  }
  visit(division)
  return units
}

const depthOf = (division) => {
  const children = division.children.filter(isTextpart)
  return children.length === 0 ? 1 : 1 + maxBy(children, depthOf)
}

const capitalized = (word) => word.charAt(0).toUpperCase() + word.slice(1)

function nodeOf(division, unitDepth) {
  const subtype = htmlAttribute(division.attributes, 'subtype') ?? ''
  const n = htmlAttribute(division.attributes, 'n') ?? ''
  // A division headed twice ("Book I" over "The Earliest Legends") is titled by both.
  const heads = division.children.filter((child) => typeof child !== 'string' && child.tag === 'head')
  const printed = heads.map((head) => clean(wordsOf({ ...head, tag: 'span' }, [])).replace(/\s+/gu, ' ')).filter(Boolean).join(': ')
  const letter = SUBTYPE_LETTERS[subtype.toLowerCase()]
  // "121A" is a division of its own between 121 and 122, and keeps that number.
  const numbered = n.match(/^(\d{1,4})([A-Za-z]?)$/u)
  const segment = letter && numbered ? `${letter}${Number(numbered[1])}${numbered[2].toLowerCase()}` : undefined
  const title = printed || [capitalized(subtype), n].filter(Boolean).join(' ')
  const children = division.children.filter(isTextpart)
  if (depthOf(division) === unitDepth) {
    // The finest marked division holds the reading units: each of its parts is one unit.
    const units = children.length > 0
      ? children.map((part) => {
        const pieces = unitsIn(part)
        if (pieces.length === 0) return null
        const verse = pieces.some((piece) => piece.paragraphStyle === 'verse')
        const notes = pieces.flatMap((piece) => piece.footnotes ?? [])
        return { text: pieces.map((piece) => piece.text).join(verse ? '\n' : ' '), ...(verse ? { paragraphStyle: 'verse' } : {}), ...(notes.length > 0 ? { footnotes: notes } : {}) }
      }).filter(Boolean)
      : unitsIn(division)
    return { title, segment, units, children: [] }
  }
  return { title, segment, units: unitsIn(division), children: children.map((child) => nodeOf(child, unitDepth)) }
}

/**
 * Parse a Perseus TEI edition. With two or more levels of marked divisions the finest level
 * (sections, lines) are the reading units and the level above them the reading divisions; with
 * one level its paragraphs are the units. `options.unitLevel: 'paragraph'` reads paragraphs as
 * units even when finer divisions are marked.
 */
export function parsePerseusTei(markup, options = {}) {
  const tree = teiTree(markup)
  const header = find(tree, (element) => element.tag === 'teiHeader')
  const titleStmt = header ? find(header, (element) => element.tag === 'titleStmt') : null
  const field = (tag) => {
    const element = titleStmt ? find(titleStmt, (candidate) => candidate.tag === tag) : null
    return element ? clean(wordsOf({ ...element, tag: 'span' }, [])) : ''
  }
  // A translation is marked as one; it is the edition all the same.
  const edition = find(tree, (element) => element.tag === 'div' && ['edition', 'translation'].includes(htmlAttribute(element.attributes, 'type')))
    ?? find(tree, (element) => element.tag === 'body')
  if (!edition) throw new Error('The TEI document has no edition text.')
  const top = edition.children.filter(isTextpart)
  if (top.length === 0) throw new Error('The TEI edition marks no divisions.')
  const depth = maxBy(top, depthOf)
  const unitDepth = depth >= 2 && options.unitLevel !== 'paragraph' ? 2 : 1
  const roots = top.map((division) => nodeOf(division, unitDepth))
  const { books, dividers } = divisionsFromTree(roots, { leaveOut: options.leaveOutDivisions })
  const language = htmlAttribute(edition.attributes, 'xml:lang') ?? htmlAttribute(find(tree, (element) => element.tag === 'text')?.attributes ?? '', 'xml:lang') ?? ''
  return { books, dividers, edition: { title: field('title'), author: field('author'), translator: '', editor: field('editor'), language, settingPeriod: null } }
}
