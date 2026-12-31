// Pure parsers for chaptered prose. Each source format (Standard Ebooks XHTML, Project Gutenberg
// plain text, Wikisource page wikitext) becomes the same shared model: `books` are the reading
// divisions in canonical order, each keyed by its division path ("c20", "b1/p2/c3", "preface"),
// and `dividers` title the divisions above them. The parsers deliberately use small tokenizers
// instead of a browser DOM: installed corpus parsing must work in the server process and in
// validation without adding a dependency or accepting malformed structure silently.

import { createHash } from 'node:crypto'

import { spliceInsertAll } from '../array-safe.mjs'
import { parseEpub } from './formats/epub.mjs'
import { parseGutenbergHtml } from './formats/gutenberg-html.mjs'
import { parseHeimskringlaWiki } from './heimskringla-wiki.mjs'
import { parsePerseusTei } from './formats/perseus-tei.mjs'
import { parseProducedTextEdition } from './formats/produced-text.mjs'
import { parseRuneberg } from './formats/runeberg.mjs'
import { parseSfb } from './formats/sfb.mjs'
import { assertWikiPageProofread, expandWikiTemplates as expandTemplates, indexPageOrder, liftWikiFootnotes, parseWikisourceMainspace, parseWikisourcePageRun, wikiPlainText as plainWikiText } from './formats/wikisource.mjs'
import { decodeEditionText, decodeEntities } from './text-decoding.mjs'

function cleanText(markup, { verse = false } = {}) {
  const lineBreak = verse ? ' / ' : ' '
  // Inline markup goes without a trace: a space in its place would stand before the punctuation
  // that follows an italic word.
  return decodeEntities(markup.replace(/<br\b[^>]*\/?\s*>/giu, lineBreak).replace(/<[^>]+>/gu, ''))
    .replace(/\s+/gu, ' ')
    .trim()
    .normalize('NFC')
}

function attributeValue(markup, name) {
  const match = markup.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'iu'))
  return match?.[2] ?? null
}

function extractElement(markup, tagName) {
  const match = markup.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'iu'))
  return match?.[1] ?? null
}

// A file's outermost <section>, read with the sections nested in it: its opening tag, what it
// holds, and the sections directly inside it.
function outerSection(markup) {
  const open = markup.match(/<section\b[^>]*>/iu)
  if (!open) return null
  const start = open.index + open[0].length
  const children = []
  let depth = 1
  let childStart = null
  for (const tag of markup.slice(start).matchAll(/<(\/?)section\b[^>]*>/giu)) {
    const at = start + tag.index
    if (tag[1]) {
      depth -= 1
      if (depth === 1) children.push({ openTag: children.pending, start: childStart, inner: markup.slice(childStart + children.pending.length, at), end: at + tag[0].length })
      if (depth === 0) return { openTag: open[0], inner: markup.slice(start, at), head: markup.slice(start, children[0]?.start ?? at), children }
    } else {
      depth += 1
      if (depth === 2) {
        childStart = at
        children.pending = tag[0]
      }
    }
  }
  return null
}

const isPoem = (openTag) => /\bz3998:(?:poem|verse)\b/u.test(attributeValue(openTag, 'epub:type') ?? '')

function parseEndnotes(markup) {
  const notes = new Map()
  if (!markup) return notes

  for (const match of markup.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/giu)) {
    const id = attributeValue(match[1], 'id')
    const number = id?.match(/^note-(\d+)$/u)?.[1]
    if (!number) continue
    const withoutBacklink = match[2].replace(/<a\b[^>]*epub:type\s*=\s*(["'])backlink\1[^>]*>[\s\S]*?<\/a>/giu, '')
    const text = cleanText(withoutBacklink).replace(/[↩↵]\s*$/u, '').trim()
    if (text) notes.set(number, text)
  }
  return notes
}

function removeNoterefs(markup, noteNumbers) {
  return markup.replace(/<a\b([^>]*)epub:type\s*=\s*(["'])noteref\2([^>]*)>([\s\S]*?)<\/a>/giu, (anchor, before, quote, after, label) => {
    const attributes = `${before} ${after}`
    const href = attributeValue(attributes, 'href')
    const id = attributeValue(attributes, 'id')
    const number = href?.match(/#note-(\d+)/u)?.[1] ?? id?.match(/^noteref-(\d+)$/u)?.[1] ?? cleanText(label).match(/^\d+$/u)?.[0]
    if (number) noteNumbers.push(number)
    return ''
  })
}

function paragraphStyleOf(openingTag) {
  const type = attributeValue(openingTag, 'epub:type') ?? ''
  for (const style of ['letter', 'verse', 'song', 'poem']) {
    if (type.split(/\s+/u).includes(`z3998:${style}`)) return style
  }
  return null
}

// A glossary entry reads as one paragraph, the word and then its meaning.
function glossaryEntriesAsParagraphs(markup) {
  return markup.replace(/((?:<dt\b[^>]*>[\s\S]*?<\/dt>\s*)+)<dd\b[^>]*>([\s\S]*?)<\/dd>/giu, (_entry, terms, meaning) => {
    const word = [...terms.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>/giu)].map((term) => term[1].trim()).join(', ')
    if (!/<p\b/iu.test(meaning)) return `<p>${word}: ${meaning}</p>`
    return meaning.replace(/<p\b[^>]*>/iu, (opening) => `${opening}${word}: `)
  })
}

// `poem`: the section is a poem, so each of its paragraphs is a run of verse lines.
// `argument`: the summary printed under a heading (a bridgehead) is read as the first paragraph.
function parseUnits(sectionMarkup, endnotes, { headerText = false, glossaryEntries = false, poem = false, argument = false } = {}) {
  // The heading strip goes; a <header> inside the chapter is the text's own, a bill or a headline.
  // With `headerText`, what the heading's own <header> holds besides the heading (a chapter's
  // motto and whose it is, the address of a dedication) stays as well.
  const withoutHeading = sectionMarkup
    .replace(/<hgroup\b[^>]*>[\s\S]*?<\/hgroup>/giu, '')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/giu, (header) => {
      if (!/<h[1-6]\b/iu.test(header)) return header
      if (headerText) return header.replace(/<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>/giu, '')
      return (!argument ? [] : header.match(/<p\b[^>]*\bse:bridgehead\b[^>]*>[\s\S]*?<\/p>/giu) ?? []).join('')
    })
  const body = glossaryEntries ? glossaryEntriesAsParagraphs(withoutHeading) : withoutHeading
  // A <cite> standing on its own under a quotation names its source; one inside a paragraph is
  // read with that paragraph.
  const tokens = body.matchAll(/<blockquote\b[^>]*>|<\/blockquote\s*>|<tr\b[^>]*>[\s\S]*?<\/tr>|<p\b[^>]*>[\s\S]*?<\/p>|<cite\b[^>]*>[\s\S]*?<\/cite>/giu)
  const styles = []
  const units = []

  for (const token of tokens) {
    if (/^<blockquote\b/iu.test(token[0])) {
      styles.push(paragraphStyleOf(token[0]))
      continue
    }
    if (/^<\/blockquote/iu.test(token[0])) {
      styles.pop()
      continue
    }

    const noteNumbers = []
    // A table row reads as one line, its cells apart.
    const withoutNoterefs = removeNoterefs(token[0], noteNumbers).replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/giu, ' · ')
    // A poem's own paragraphs keep their lines; its argument and what it quotes read as before.
    const lines = poem && styles.length === 0 && /^<p\b/iu.test(token[0]) && !/^<p\b[^>]*\bse:bridgehead\b/iu.test(token[0])
    const paragraphStyle = lines ? 'verse' : [...styles].reverse().find(Boolean) ?? null
    const text = lines
      ? withoutNoterefs.split(/<br\b[^>]*\/?\s*>/giu).map((line) => cleanText(line)).filter(Boolean).join('\n')
      : cleanText(withoutNoterefs, { verse: paragraphStyle === 'verse' || paragraphStyle === 'song' || paragraphStyle === 'poem' })
    if (!text) continue

    const footnotes = noteNumbers.map((number) => endnotes.get(number)).filter(Boolean)
    units.push({
      unit: String(units.length + 1),
      text,
      ...(paragraphStyle ? { paragraphStyle } : {}),
      ...(footnotes.length > 0 ? { footnotes } : {}),
    })
  }
  return units
}

// A division's name as a reader sees it: "c20" is Chapter 20, "epilogue" is Epilogue.
const DIVISION_WORDS = { v: 'Volume', b: 'Book', p: 'Part', c: 'Chapter', s: 'Section' }

export function divisionLabel(segment) {
  const numbered = segment.match(/^([vbpcs])(\d+)([a-z]?)$/u)
  if (numbered) return `${DIVISION_WORDS[numbered[1]]} ${Number(numbered[2])}${numbered[3].toUpperCase()}`
  const words = segment.replace(/-/gu, ' ')
  return `${words[0].toUpperCase()}${words.slice(1)}`
}

// A named part of a nested path reads as a name: "Magnus the Good, Chapter 3".
const SMALL_NAME_WORDS = new Set(['and', 'of', 'the'])

function partLabel(segment) {
  return divisionLabel(segment).split(' ')
    .map((word, index) => (index > 0 && SMALL_NAME_WORDS.has(word) ? word : `${word[0].toUpperCase()}${word.slice(1)}`))
    .join(' ')
}

export function divisionPathLabel(path) {
  const segments = path.split('/')
  return segments.map(segments.length > 1 ? partLabel : divisionLabel).join(', ')
}

// The title a heading group prints under its number: "Book I" over "The Deified Julius".
function titleUnderNumber(hgroup, noteNumbers = []) {
  const titleMatch = hgroup?.match(/<p\b[^>]*epub:type\s*=\s*(["'])title\1[^>]*>([\s\S]*?)<\/p>/iu)
  return cleanText(removeNoterefs(titleMatch?.[2] ?? '', noteNumbers))
}

// A book, part or preface as its heading prints it: the number and the title under it.
function printedHeading(markup, noteNumbers = []) {
  const numbered = cleanText(removeNoterefs(extractElement(markup, 'h2') ?? '', noteNumbers))
  const hgroup = extractElement(markup, 'hgroup')
  const under = numbered && hgroup && /<h2\b/iu.test(hgroup) ? titleUnderNumber(hgroup, noteNumbers) : ''
  return under ? `${numbered}: ${under}` : numbered
}

// A note cited in a heading keeps its mark out of the title and goes to the first paragraph.
function headingFor(path, sectionMarkup, headTitle, noteNumbers = []) {
  const segment = path.split('/').at(-1)
  const number = segment.match(/^c(\d+)$/u)?.[1]
  if (!number) {
    const title = printedHeading(sectionMarkup, noteNumbers) || headTitle || divisionLabel(segment)
    return { title, heading: title }
  }
  const hgroup = extractElement(sectionMarkup, 'hgroup')
  const titleText = titleUnderNumber(hgroup, noteNumbers)
  const label = divisionLabel(segment)
  if (!titleText) return { title: label, heading: label }
  const ordinal = cleanText(extractElement(hgroup, 'h2') ?? '')
  return { title: `${label}: ${titleText}`, heading: ordinal ? `${ordinal}: ${titleText}` : titleText }
}

// The heading as the edition prints it, for an edition labelled by its printed titles: the
// division's own word ("Letter 2", "Appendix A") and the title set under it.
function printedHeadingFor(path, sectionTag, sectionMarkup, headTitle, noteNumbers = []) {
  const segment = path.split('/').at(-1)
  const number = segment.match(/^c(\d+)$/u)?.[1]
  const heading = sectionMarkup.match(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/iu)
  const printed = cleanText(removeNoterefs(heading?.[2] ?? '', noteNumbers))
  const word = cleanText(heading?.[2].match(/<span\b[^>]*epub:type\s*=\s*(["'])se:label\1[^>]*>([\s\S]*?)<\/span>/iu)?.[2] ?? '')
  const titleMatch = extractElement(sectionMarkup, 'hgroup')?.match(/<p\b[^>]*epub:type\s*=\s*(["'])title\1[^>]*>([\s\S]*?)<\/p>/iu)
  const titleText = cleanText(removeNoterefs(titleMatch?.[2] ?? '', noteNumbers))
  // A file numbered with the chapters may print a name of its own: "Concluding Chapter".
  const named = heading && /\btitle\b/u.test(attributeValue(heading[1], 'epub:type') ?? '')
  let name
  if (number && !named) {
    name = `${word || 'Chapter'} ${Number(number)}`
  } else if (printed && !word && /\bz3998:ordinal\b/u.test(heading[1])) {
    // A bare "A" over an appendix reads "Appendix A": the file says what kind of division it is.
    const kind = (attributeValue(sectionTag, 'epub:type') ?? '').split(/\s+/u)[0]
    name = /^[a-z]+$/u.test(kind) && !printed.toLowerCase().startsWith(kind) ? `${kind[0].toUpperCase()}${kind.slice(1)} ${printed}` : printed
  } else {
    name = printed || headTitle || divisionLabel(segment)
  }
  const title = titleText ? `${name}: ${titleText}` : name
  return { title, heading: title }
}

function editionFields(edition) {
  return {
    title: edition.title ?? '',
    author: edition.author ?? '',
    translator: edition.translator ?? '',
    language: edition.language ?? '',
    settingPeriod: edition.settingPeriod ?? null,
  }
}

// One model for every format. A path used twice, or a reading division nested under another
// reading division, is refused here rather than read as a shorter book.
function chapteredModel(edition, books, dividers, { printedLabels = false } = {}) {
  const paths = new Set()
  for (const book of books) {
    if (paths.has(book.slug)) throw new Error(`${book.slug} appears twice in the reading order.`)
    paths.add(book.slug)
  }
  for (const book of books) {
    const segments = book.slug.split('/')
    for (let depth = 1; depth < segments.length; depth += 1) {
      const parent = segments.slice(0, depth).join('/')
      if (paths.has(parent)) throw new Error(`${book.slug} sits inside ${parent}, which is itself a reading division.`)
    }
  }
  return { edition: editionFields(edition), books, dividers: [...dividers], entities: [], ...(printedLabels ? { printedLabels: true } : {}) }
}

/**
 * The labels an edition prints for its divisions, by path: a reading division's own title, and
 * the titles of the divisions above it, outermost first ("Book I: …, Chapter 3: …"). Editions read
 * from a source's own headings, and every edition not in English, carry them (`printedLabels`);
 * the others are labelled from their paths ("Book 1, Chapter 3").
 */
export function printedDivisionLabels(parsed) {
  if (!parsed?.printedLabels) return null
  const titles = new Map(parsed.dividers ?? [])
  for (const book of parsed.books) titles.set(book.slug, book.title)
  const labels = new Map()
  for (const book of parsed.books) {
    const segments = book.slug.split('/')
    // A container's opening paragraphs read under the container's own title.
    const visible = segments.at(-1) === 'opening' ? segments.slice(0, -1) : segments
    const parts = visible.map((_segment, index) => titles.get(segments.slice(0, index + 1).join('/')) ?? divisionLabel(segments[index]))
    labels.set(book.slug, parts.join(', '))
  }
  return labels
}

/**
 * Parse spine-ordered Standard Ebooks XHTML files into the shared reading model. A divider file
 * ("Book I", "Part I: 1805") names a division; paragraphs it holds are that division's opening.
 * `options.divisionPath(assetId)` places each file; without it the file's id is its path.
 * `options.headerText` keeps what stands with a heading in its <header>: a chapter's motto, the
 * summary a chapter prints under its number.
 * `options.glossaryEntries` reads each entry of a definition list as its word and its meaning.
 * `options.headingArguments` reads the summary printed under a heading as the first paragraph.
 * `options.printedTitles` labels each division as the edition prints it ("Letter 2", "Appendix A:
 * The Death of Bennen") in place of its path.
 */
export function parseStandardEbooksWork(files, options = {}) {
  if (!Array.isArray(files)) throw new Error('Standard Ebooks files must be an array.')
  const endnotes = parseEndnotes(options.endnotes)
  const divisionPath = options.divisionPath ?? ((assetId) => assetId)
  const dividerIds = new Set(options.dividerAssetIds ?? [])
  const books = []
  const dividers = new Map()
  // How every division of the edition is read, and what one division adds of its own.
  const reading = (own = {}) => ({ headerText: options.headerText, glossaryEntries: options.glossaryEntries, argument: options.headingArguments, ...own })

  for (const file of files) {
    const outer = outerSection(file.text)
    if (outer === null) throw new Error(`${file.assetId} has no <section>.`)
    const section = outer.inner
    const path = divisionPath(file.assetId)
    if (!path) throw new Error(`${file.assetId} has no place in the division tree.`)
    const headTitle = cleanText(extractElement(file.text, 'title') ?? '')
    if (dividerIds.has(file.assetId)) {
      const title = headTitle || divisionLabel(path.split('/').at(-1))
      dividers.set(path, title)
      // A divider that holds text of its own (a book that opens before its first chapter) keeps
      // it as the division's opening.
      const opening = parseUnits(section, endnotes, reading())
      if (opening.length > 0) books.push({ slug: `${path}/opening`, title, heading: title, units: opening })
      continue
    }
    // A file whose section holds sections of its own that the edition places is a container:
    // each of them is a reading division under it, titled by its own heading and placed by its
    // id. Where the edition places none of them, the file is one division, read whole.
    const placedChild = (child) => {
      const id = attributeValue(child.openTag, 'id')
      const childPath = id ? divisionPath(id) : null
      return Boolean(childPath) && childPath !== id && childPath.startsWith(`${path}/`)
    }
    if (outer.children.some(placedChild)) {
      dividers.set(path, printedHeading(outer.head) || headTitle || divisionLabel(path.split('/').at(-1)))
      const opening = parseUnits(outer.head, endnotes, reading())
      if (opening.length > 0) books.push({ slug: `${path}/opening`, title: dividers.get(path), heading: dividers.get(path), units: opening })
      for (const child of outer.children) {
        const id = attributeValue(child.openTag, 'id')
        const childPath = id ? divisionPath(id) : null
        if (!placedChild(child)) throw new Error(`${id ?? 'A section'} of ${file.assetId} has no place in the division tree.`)
        const childNotes = []
        const title = cleanText(removeNoterefs(child.inner.match(/<h[2-6]\b[^>]*>([\s\S]*?)<\/h[2-6]>/iu)?.[1] ?? '', childNotes)) || divisionLabel(childPath.split('/').at(-1))
        const units = parseUnits(child.inner.replace(/<h[2-6]\b[^>]*>[\s\S]*?<\/h[2-6]>/iu, ''), endnotes, reading({ poem: isPoem(child.openTag) }))
        if (units.length === 0) throw new Error(`${id} yields zero reading units.`)
        const notes = childNotes.map((number) => endnotes.get(number)).filter(Boolean)
        if (notes.length > 0) units[0].footnotes = [...notes, ...(units[0].footnotes ?? [])]
        books.push({ slug: childPath, title, heading: title, units })
      }
      continue
    }
    const units = parseUnits(section, endnotes, reading({ poem: isPoem(outer.openTag) }))
    if (units.length === 0) throw new Error(`${file.assetId} yields zero reading units.`)
    const headingNotes = []
    const heading = options.printedTitles
      ? printedHeadingFor(path, file.text.match(/<section\b[^>]*>/iu)[0], section, headTitle, headingNotes)
      : headingFor(path, section, headTitle, headingNotes)
    const notes = headingNotes.map((number) => endnotes.get(number)).filter(Boolean)
    if (notes.length > 0) units[0].footnotes = [...notes, ...(units[0].footnotes ?? [])]
    books.push({ slug: path, ...heading, units })
  }

  const edition = options.edition ?? (options.package ? parseStandardEbooksPackage(options.package) : options)
  return chapteredModel(edition, books, dividers, { printedLabels: options.printedTitles === true })
}

// ------------------------------------------------------------------------------------------
// Project Gutenberg plain text
// ------------------------------------------------------------------------------------------

const GUTENBERG_START_RE = /^\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b[^\n]*(?:\n[^\n]*)?\*\*\*\s*$/mu
const GUTENBERG_END_RE = /^(?:\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b[^\n]*(?:\n[^\n]*)?\*\*\*|End of (?:the )?Project Gutenberg\b.*)\s*$/mu

const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100 }

export function romanNumeralValue(numeral) {
  let total = 0
  for (let index = 0; index < numeral.length; index += 1) {
    const value = ROMAN_VALUES[numeral[index]]
    if (!value) return null
    const next = ROMAN_VALUES[numeral[index + 1]] ?? 0
    total += value < next ? -value : value
  }
  return total
}

function gutenbergBody(text) {
  const normalized = text.replace(/^﻿/u, '').replace(/\r\n?/gu, '\n')
  const start = normalized.match(GUTENBERG_START_RE)
  if (!start) throw new Error('The Project Gutenberg start marker is missing.')
  const after = normalized.slice(start.index + start[0].length)
  const end = after.match(GUTENBERG_END_RE)
  if (!end) throw new Error('The Project Gutenberg end marker is missing, so the text may be cut short.')
  return after.slice(0, end.index)
}

// `_italic_` markers go, and the typist's double hyphen becomes the dash it stands for.
function cleanGutenbergParagraph(lines, lineJoin = ' ') {
  return lines.join(lineJoin)
    .replace(/--/gu, '—')
    .replace(/(^|[\s("'“‘—])_([^_]+)_(?=$|[\s.,;:!?)"'”’—])/gu, '$1$2')
    .replace(/\s+/gu, ' ')
    .trim()
    .normalize('NFC')
}

// Where a note set in brackets stood in its paragraph, and a paragraph break inside a note.
const BRACKETED_NOTE = '\u0006'
const NOTE_PARAGRAPH = '\u0007'

// The bracket that closes the one opened just before `from`, brackets inside it counted.
function closingBracket(text, from) {
  let depth = 1
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '[') depth += 1
    else if (text[index] === ']' && (depth -= 1) === 0) return index
  }
  return -1
}

const STANDALONE_BRACKET_KIND = { opens: /^[ \t]*\[/u, closes: /\][ \t]*$/u, standalone: true }

function normalizeBracketedNoteKinds(rawKinds) {
  if (!rawKinds) return []
  const list = Array.isArray(rawKinds) ? rawKinds : [rawKinds]
  return list.map((kind) => (kind === 'standalone-brackets' ? STANDALONE_BRACKET_KIND : kind))
}

/**
 * Take the notes a transcription sets in square brackets out of the running text: each leaves a
 * mark where it stood and is read apart. A numbered footnote stays where it is, but one that runs
 * over several paragraphs is held together as one.
 */
function liftBracketedNotes(body, rawKinds) {
  const notes = []
  // A numbered note of several paragraphs: its bracket closes before the next note opens.
  let text = body
  const joins = []
  for (const match of body.matchAll(/^\[Footnote \d{1,4}:/gmu)) {
    const end = closingBracket(body, match.index + match[0].length)
    const next = body.indexOf('\n[Footnote ', match.index + match[0].length)
    if (end !== -1 && (next === -1 || end < next)) joins.push([match.index, end])
  }
  for (const [start, end] of joins.reverse()) {
    text = `${text.slice(0, start)}${text.slice(start, end).replace(/\n[ \t]*(?:\n[ \t]*)+/gu, ` ${NOTE_PARAGRAPH}\n`)}${text.slice(end)}`
  }
  const kinds = normalizeBracketedNoteKinds(rawKinds)
  if (kinds.length === 0) return { text, notes }
  const opener = new RegExp(kinds.map((kind) => `(?:${kind.opens.source})`).join('|'), 'gmu')
  const matchers = kinds.map((kind) => ({
    kind,
    opensAt: new RegExp(`^(?:${kind.opens.source})`, 'mu'),
    closesAt: kind.closes ? new RegExp(`^(?:${kind.closes.source})`, 'mu') : null,
  }))
  let lifted = ''
  let cursor = 0
  for (let match = opener.exec(text); match; match = opener.exec(text)) {
    const inside = match.index + match[0].length
    const entry = matchers.find((candidate) => {
      const m = candidate.opensAt.exec(text.slice(match.index, inside + 32))
      return Boolean(m && m[0].length === match[0].length)
    })
    if (!entry) {
      opener.lastIndex = inside
      continue
    }
    const { kind, closesAt } = entry
    if (kind.standalone && match.index > 0 && text[match.index - 1] !== '\n') {
      opener.lastIndex = inside
      continue
    }
    const end = closingBracket(text, inside)
    if (end === -1 || end - inside > 12_000) {
      if (kind.standalone || closesAt) {
        opener.lastIndex = inside
        continue
      }
      throw new Error(`The note that opens "${text.slice(match.index, match.index + 60).replace(/\s+/gu, ' ')}" does not close.`)
    }
    let closeLength = 1
    if (closesAt) {
      const closeMatch = closesAt.exec(text.slice(end))
      if (!closeMatch) {
        opener.lastIndex = inside
        continue
      }
      closeLength = closeMatch[0].length
    }
    if (kind.standalone && !/^\][ \t]*(?:\n[ \t]*(?:\n|\[|$)|$)/u.test(text.slice(end))) {
      opener.lastIndex = inside
      continue
    }
    notes.push({ margin: kind.margin === true, paragraphs: text.slice(inside, end).split(/\n[ \t]*(?:\n[ \t]*)+/u) })
    lifted += `${text.slice(cursor, match.index)} ${BRACKETED_NOTE}${notes.length - 1}${BRACKETED_NOTE} `
    cursor = end + closeLength
    opener.lastIndex = cursor
  }
  return { text: lifted + text.slice(cursor), notes }
}

// The signs of a page's notes: one star or more, or "v" for the fifth and "v*" for those after it.
const PAGE_NOTE_SIGN = String.raw`\*{1,13}|[vV]\*{0,7}`
const PAGE_NOTE_MARK_RE = new RegExp(String.raw`\s?\[(${PAGE_NOTE_SIGN})\]`, 'gu')
// A note opens with its sign, which a typist may set in brackets or close with a stop; stars may
// stand against the note's first word.
const PAGE_NOTE_RE = new RegExp(String.raw`^(\[?)(?:(\*{1,13})(\]?)\.?\s*(?=[^\s*\]])|([vV]\*{0,7})(\]?)\.?\s+)(\S.*)$`, 'su')

/**
 * Which mark each note of a group answers, for notes set under the paragraphs that cite them: the
 * signs of the marks not yet answered above the group, and the signs of its notes, both in the
 * order printed. Where the notes are as many as the marks they answer them one for one, whatever
 * sign the typist gave each (a page's second note typed with one star). Where they are not, the
 * transcription has lost a note or a mark: each note, from the last one up, answers the nearest
 * mark above it of its own sign that is still free, and a note with no such mark answers none
 * (-1): it is a note of the paragraph it stands under.
 */
export function notesUnderMarks(markSigns, noteSigns) {
  if (markSigns.length === noteSigns.length) return noteSigns.map((_sign, index) => index)
  const taken = new Set()
  return noteSigns.map((sign) => sign).reverse().map((sign) => {
    const mark = markSigns.findLastIndex((candidate, index) => candidate === sign && !taken.has(index))
    if (mark !== -1) taken.add(mark)
    return mark
  }).reverse()
}

/**
 * Parse a Project Gutenberg plain-text edition. `options.sections` lists the headings that open a
 * division: `{ pattern, path(match, part, count), title?, titled?, skip?, notes?, part? }`, tried in order. A `titled` heading takes
 * the next non-blank line as its title; a `skip` heading (a printed contents list) leaves its text
 * out, down to the line matching its `through` when the list repeats the book's own headings; a `notes` heading opens the collected footnotes, which rejoin the units that cite them; a
 * `part` heading names the part the divisions after it belong to; `part` and `partTitle` can be
 * functions of the match, the count of such headings and the part above, and a `titled` part takes
 * its name from the line below as a division does. `title` can be a function of the match. Text before the first heading is the producer's front matter and is left out. A paragraph
 * opening with `[12]` is the footnote of the unit that cites 12.
 *
 * A `leaveOutUntil` heading opens a stretch the reviewed Work leaves out whole (a second work
 * bound in the same volume): nothing is read until a line matches that pattern, and that line is
 * read as any other.
 *
 * `options.strayNotes` keeps a collected note that no mark cites (a transcription that numbers a
 * mark wrongly) with the note printed before it, instead of leaving it out.
 *
 * An `asPrinted` pattern reads the line with its indent, to tell a heading from a contents entry.
 * A `wraps` heading carries on over the lines below it until a blank one, and its `finishTitle`
 * function gives the title read that way its final form. An `eachLine` heading
 * opens a list set one entry to a line (a glossary), and each line is a paragraph of its own.
 * A `printing` heading is that printing of its line alone (2 for a title the half-title prints
 * first); the others are ordinary lines.
 * An `opensText` pattern reads the first words of a text printed under no heading: the division
 * opens there and the line stays in it.
 * `options.leaveOut` drops whole paragraphs that are the printer's, not the book's (a plate's
 * caption, a running head); `options.characters` rewrites a typist's marks for letters as
 * `[pattern, letter]` pairs. A `titled` section can be a function that reads the title.
 * `options.part` opens the text inside a part, for one volume of several; `options.lineJoin` is
 * what joins a paragraph's lines, which in Chinese is nothing.
 * `options.chapterNotes` is the label of notes printed at a division's end ("ENDNOTES:"), each
 * opening with `(1)` and cited that way. `options.verseIndent` keeps the lines of a paragraph
 * indented at least that far as lines of verse. `options.verseLines` keeps the lines of every
 * paragraph of more than one line, for a text that sets each prose paragraph on one line.
 * `options.starredNotes` reads a paragraph opening with a star as the note of the paragraph above
 * that cites it with a star. `options.everyCollectedNote` reads each numbered line among the collected notes as
 * a note of its own, and keeps one that nothing cites with the unit that carries the note before it.
 * `options.notesOverParagraphs` reads a "[Note: …]" or a numbered "[Footnote 3: …]" that runs over a
 * blank line as one note.
 * A `lines` section is a table, a list or verse (a chronology, a canto): each of its printed lines
 * stays a line. `lines` can be a function of the match, the part and the count, for a book that
 * prints its poem and its notes under the same headings. A section with `lines: false` runs on as
 * prose even where `options.verseIndent` would read its indented lines as verse (a glossary).
 * A `notes` heading with `untilHeading` collects the notes of one division only ("CANTO I.
 * ENDNOTES."): they stop at the next heading, and the text goes on.
 * An `opensText` heading is a line of the text itself ("2. There was a man named Thorvald"): it
 * opens its division and stays its first line. `options.begins` is the line the book begins at,
 * for a text whose contents list would read as its headings; nothing before it is read.
 * A `before` heading is a heading only where the next printed line is the one it names ("A" over
 * "GLOSSARY", not the "A" over the glossary's first letter).
 * `options.notesUnderParagraphs` reads the notes a page sets under its text behind the page's
 * signs, a star or more and after four stars a "v": the paragraphs opening with a sign ("* A pike.",
 * "[*] A pike.", "[* A pike.]") are the notes of the paragraphs above them, which cite them with the
 * sign in brackets ("[**]"). See `notesUnderMarks` for which note answers which mark.
 * `options.repeatedNoteNumbers` reads a number printed twice among a division's marks, and twice
 * among the notes at its end, as two notes: marks and notes of one number pair in the order
 * printed, and a mark whose note the division does not print takes no note of a later division.
 *
 * `options.rewrites` puts the transcriber's own marks right before anything is read, as
 * `[pattern, replacement]` pairs: a note labelled wrongly, a bracket typed as a parenthesis, a
 * heading broken over several lines, one mark typed two ways. `options.bracketedNotes` lists the
 * notes the transcription sets in square brackets where the page has them, as `{ opens, margin? }`:
 * `opens` matches the opening bracket and its label ("[Sidenote: ", "[Footnote: "), and the note
 * runs to the bracket that closes it. Each is a note of the paragraph it stands in; one printed
 * in the margin (`margin`) that stands alone goes to the paragraph under it, any other to the
 * paragraph above. A numbered note of several paragraphs set in one bracket is read as one note.
 */
export function parseGutenbergText(text, options = {}) {
  const sections = options.sections ?? []
  if (sections.length === 0) throw new Error('A Gutenberg edition needs its reviewed section headings.')
  const rewritten = (options.rewrites ?? []).reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), gutenbergBody(text))
  const bracketed = liftBracketedNotes(rewritten, options.bracketedNotes ?? [])
  const lines = bracketed.text.split('\n')
  const books = []
  const citedBy = new Map()
  const dividers = new Map(options.insertedDividers ?? [])
  const spelled = (text) => (options.characters ?? []).reduce((result, [pattern, letter]) => result.replace(pattern, letter), text)
  // How many times each heading has been met, for a book that misprints its own numbers.
  const sectionCounts = new Map()
  // How many times a heading that waits for one printing of its line has seen that line.
  const printings = new Map()
  // The unit a mark cites, to be found again by its note. Where an edition prints a number twice,
  // every unit that cites it waits in the order printed.
  const cite = (number, unit) => {
    if (!options.repeatedNoteNumbers) citedBy.set(number, unit)
    else if (citedBy.has(number)) citedBy.get(number).push(unit)
    else citedBy.set(number, [unit])
  }
  const citing = (number) => {
    const cited = citedBy.get(number)
    if (!options.repeatedNoteNumbers) {
      citedBy.delete(number)
      return cited
    }
    if (cited.length === 1) citedBy.delete(number)
    return cited.shift()
  }
  // The notes of a group set under the paragraphs that cite them, and how far down its division
  // the marks have been answered.
  const pageNotes = []
  let answered = { book: null, units: 0 }
  const closePageNotes = () => {
    if (!current) return
    const notes = pageNotes.splice(0)
    if (notes.length === 0) return
    const units = current.units.slice(answered.book === current ? answered.units : 0)
    answered = { book: current, units: current.units.length }
    const marks = units.flatMap((unit) => [...unit.text.matchAll(PAGE_NOTE_MARK_RE)].map((mark, index) => ({ unit, index, sign: mark[1].toLowerCase() })))
    const answers = notesUnderMarks(marks.map((mark) => mark.sign), notes.map((note) => note.sign))
    const gone = new Set()
    notes.forEach((note, index) => {
      const mark = marks[answers[index]]
      const cited = mark?.unit ?? current.units.at(-1)
      if (mark) gone.add(mark)
      // A note set straight under a heading waits for the division's first paragraph.
      if (cited) cited.footnotes = [...(cited.footnotes ?? []), note.text]
      else waitingNotes.push(note.text)
    })
    for (const unit of new Set([...gone].map((mark) => mark.unit))) {
      let index = -1
      unit.text = unit.text.replace(PAGE_NOTE_MARK_RE, (printed) => {
        index += 1
        return [...gone].some((mark) => mark.unit === unit && mark.index === index) ? '' : printed
      })
    }
  }
  // Notes cited in a heading, waiting for the division's first paragraph.
  const headingMarks = []
  let current = null
  let part = options.part ?? null
  let paragraph = []
  let verse = true
  let inNotes = false
  let chapterNotes = null
  let noteLabel = null
  let openNote = null
  let waitingNotes = []
  let openParagraph = null
  let lastNoted = null
  let leftOutUntil = null
  let keepLines = false
  let runsOn = false
  let notesUntilHeading = false
  let began = !options.begins
  const nextPrintedLine = (index) => {
    let next = index + 1
    while (next < lines.length && !lines[next].trim()) next += 1
    return lines[next]?.trim() ?? ''
  }

  // Each printed note goes to the unit that cites it, whose mark leaves the text. One nothing
  // cites goes to the division's last unit, and one the heading cites to its first.
  const closeChapterNotes = () => {
    const headingNotes = new Set(current.headingNotes)
    delete current.headingNotes
    for (const note of chapterNotes ?? []) {
      const mark = new RegExp(`\\s*\\(${note.number}\\)`, 'u')
      const citedByHeading = headingNotes.delete(note.number)
      const cited = citedByHeading ? current.units[0] : current.units.find((unit) => mark.test(unit.text)) ?? current.units.at(-1)
      cited.text = cited.text.replace(mark, '')
      cited.footnotes = [...(cited.footnotes ?? []), note.text]
    }
    chapterNotes = null
  }

  const closeParagraph = () => {
    const printed = (current || inNotes) && paragraph.length > 0 ? cleanGutenbergParagraph(paragraph, options.lineJoin) : ''
    // The bracketed notes that stood in this paragraph, in order; the text closes up behind them.
    const lifted = []
    const withoutNotes = (words) => words.replace(new RegExp(`\\s*${BRACKETED_NOTE}(\\d+)${BRACKETED_NOTE}\\s*([.,;:!?)]?)`, 'gu'), (_mark, number, stop) => {
      lifted.push(bracketed.notes[Number(number)])
      return stop || ' '
    }).trim()
    let body = bracketed.notes.length > 0 ? withoutNotes(printed) : printed
    const liftedWords = lifted.map((note) => spelled(note.paragraphs.map((piece) => cleanGutenbergParagraph(piece.split('\n'), options.lineJoin)).filter(Boolean).join('\n\n')))
    let lines = (options.verseIndent && verse && !runsOn) || ((options.verseLines || keepLines) && paragraph.length > 1) ? paragraph.map((line) => cleanGutenbergParagraph([line]).replace(new RegExp(`\\s*${BRACKETED_NOTE}\\d+${BRACKETED_NOTE}`, 'gu'), '')) : null
    paragraph = []
    verse = true
    // A paragraph that is only notes: a margin note belongs to the paragraph under it, any
    // other to the paragraph above.
    if (lifted.length > 0 && !body) {
      lifted.forEach((note, index) => {
        const above = note.margin ? null : current?.units.at(-1)
        if (above) above.footnotes = [...(above.footnotes ?? []), liftedWords[index]]
        else waitingNotes.push(liftedWords[index])
      })
      return
    }
    // A note in brackets that runs over a blank line is read with the paragraph it closes in.
    if (options.notesOverParagraphs && body) {
      if (openParagraph !== null) {
        body = `${openParagraph}\n\n${lines ? lines.join('\n') : body}`
        lines = null
        openParagraph = null
      }
      if (/\[Note:[^\]]*$/u.test(spelled(body)) || /^\[(?:Footnote|Voetnoot|Nota|Note) \d{1,4}:[^\]]*$/u.test(body)) {
        openParagraph = body
        return
      }
    }
    // A note in brackets inside a numbered note, or in a paragraph left out, has no paragraph.
    const noteOnly = () => {
      if (lifted.length > 0) throw new Error(`A note in brackets stands where no paragraph can take it: "${body.slice(0, 60)}".`)
    }
    // A note printed away from what it glosses goes back to the paragraph it glosses.
    const lateNotes = (options.lateNotes ?? []).filter(([printed]) => printed.test(body))
    for (const [printed, gloss] of lateNotes) {
      const cited = books.flatMap((book) => book.units).find((unit) => gloss.test(unit.text))
      if (!cited) throw new Error(`Nothing cites the note ${printed}.`)
      cited.footnotes = [...(cited.footnotes ?? []), spelled(body.match(printed)[0])]
    }
    if (lateNotes.length > 0) return noteOnly()
    if (!body || /^(?:\* ?)+$/u.test(body) || options.leaveOut?.test(body)) return noteOnly()
    if (options.notesUnderParagraphs && current && !inNotes) {
      const under = body.match(PAGE_NOTE_RE)
      if (under) {
        noteOnly()
        // A note the typist opens with a bracket and its sign closes with a bracket.
        const [sign, closed, words] = under[2] ? [under[2], under[3], under[6]] : [under[4], under[5], under[6]]
        const closes = under[1] && !closed && words.endsWith(']')
        pageNotes.push({ sign: sign.toLowerCase(), text: spelled(closes ? words.slice(0, -1).trimEnd() : words) })
        return
      }
      closePageNotes()
    }
    if (options.chapterNotes && (chapterNotes || body.startsWith(options.chapterNotes))) {
      chapterNotes ??= []
      const printed = body.startsWith(options.chapterNotes) ? body.slice(options.chapterNotes.length).replace(/^S?:\s*|^S\s+/u, '').trim() : body
      for (const piece of printed.split(/(?=(?:^|\s)\(\d{1,2}\)\s)/u)) {
        const note = piece.trim().match(/^\((\d{1,2})\)\s+(.+)$/u)
        if (note) chapterNotes.push({ number: note[1], text: note[2] })
        else if (chapterNotes.length > 0 && piece.trim()) chapterNotes.at(-1).text += ` ${piece.trim()}`
      }
      return
    }
    // A label can stand alone with its note in the paragraph below.
    const label = body.match(/^Footnote (\d{1,4}):$/u)
    if (label) {
      noteLabel = label[1]
      return
    }
    // A page's notes can stand under stars: one for its first, two for its second.
    const starred = body.match(/^(\[\*{1,3}\])\s+(.+)$/u)
    if (starred && current) {
      const cited = current.units.findLast((unit) => unit.text.includes(starred[1]))
      if (cited) {
        const mark = cited.text.indexOf(starred[1])
        cited.text = `${cited.text.slice(0, mark).trimEnd()}${cited.text.slice(mark + starred[1].length)}`
        cited.footnotes = [...(cited.footnotes ?? []), spelled(starred[2])]
        return
      }
    }
    // A note set under its paragraph behind a star ("* A pike.") goes to the paragraph that cites
    // it with one; the second note of a paragraph opens with two.
    const star = options.starredNotes && current ? body.match(/^(\*{1,3})\s*([^*\s].*)$/u) : null
    if (star) {
      const markOf = (stars) => new RegExp(`\\s?(?<!\\*)\\*{${stars}}(?![\\p{L}\\p{N}*])`, 'u')
      const mark = [markOf(star[1].length), markOf(1)].find((candidate) => current.units.some((unit) => candidate.test(unit.text)))
      const cited = mark ? current.units.findLast((unit) => mark.test(unit.text)) : null
      if (cited) {
        cited.text = cited.text.replace(mark, '')
        // A star left where the typist's lines broke is no mark of the note's own.
        cited.footnotes = [...(cited.footnotes ?? []), spelled(star[2].replace(/\s\*(?=\s|$)/gu, ''))]
        return
      }
    }
    const numbered = noteLabel ? [body, noteLabel, body] : body.match(/^(?:\[Footnote |\[Voetnoot |\[Nota |\[Note |Footnote |\[)(\d{1,4})[:\]]\s*(.+?)\]?$/su)
    // A note of several paragraphs was held together to be read here.
    const note = numbered ? [numbered[0], numbered[1], numbered[2].replace(new RegExp(`\\s*${NOTE_PARAGRAPH}\\s*`, 'gu'), '\n\n').trim()] : null
    if (note) noteOnly()
    noteLabel = null
    // A note set straight under a heading that cites it waits for the first paragraph.
    if (note && headingMarks.includes(note[1])) {
      headingMarks.splice(headingMarks.indexOf(note[1]), 1)
      waitingNotes.push(spelled(note[2]))
      return
    }
    if (note && citedBy.has(note[1])) {
      const cited = citing(note[1])
      cited.footnotes = [...(cited.footnotes ?? []), spelled(note[2])]
      openNote = cited
      lastNoted = cited
      return
    }
    // A collected note nothing cites stays beside the note printed before it.
    if (inNotes && note && options.everyCollectedNote) {
      if (!lastNoted) throw new Error(`Note ${note[1]} is cited nowhere and no note stands before it.`)
      lastNoted.footnotes.push(spelled(note[2]))
      openNote = lastNoted
      return
    }
    // A note can run on over paragraphs of its own.
    if (inNotes) {
      if (note && options.strayNotes && lastNoted) {
        lastNoted.footnotes.push(spelled(note[2]))
        openNote = lastNoted
      } else if (note) openNote = null
      else if (openNote) openNote.footnotes[openNote.footnotes.length - 1] += `\n\n${spelled(body)}`
      return
    }
    const inlineNotes = []
    const text = spelled(lines ? lines.join('\n') : body)
      .replace(/\s*\[\d{1,4}\]/gu, '')
      .replace(/\s*\[Note:\s*([^\]]+)\]/gu, (_mark, printed) => {
        inlineNotes.push(printed)
        return ''
      })
    // A mark alone on its line belongs to the paragraph above it.
    const unit = text ? { unit: String(current.units.length + 1), text, ...(lines && options.verseLines ? { paragraphStyle: 'verse' } : {}) } : current.units.at(-1)
    // The marks are read as the edition spells them, so a rewritten mark still finds its note.
    for (const mark of spelled(body).matchAll(/\[(\d{1,4})\]/gu)) cite(mark[1], unit)
    for (const mark of headingMarks.splice(0)) cite(mark, unit)
    const carried = [...waitingNotes.splice(0), ...liftedWords, ...inlineNotes]
    if (carried.length > 0) unit.footnotes = [...(unit.footnotes ?? []), ...carried]
    if (text) current.units.push(unit)
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!began && !options.begins.test(line)) continue
    began = true
    // Notes set one under another have no blank line between them.
    if (!line || (/^\s+\[\d{1,4}\] /u.test(lines[index]) && /^\[\d{1,4}\] /u.test(paragraph[0] ?? ''))) closeParagraph()
    // A collected note that follows the one above it with no blank line between is still its own note.
    if (inNotes && options.everyCollectedNote && paragraph.length > 0 && /^\[\d{1,4}\]\s/u.test(lines[index])) closeParagraph()
    if (!line) continue
    if (leftOutUntil) {
      if (!leftOutUntil.test(line)) continue
      leftOutUntil = null
    }
    let heading = sections.filter((section) => (!section.endsNotes || inNotes) && (!section.before || section.before.test(nextPrintedLine(index)))).map((section) => ({ section, match: (section.asPrinted ? lines[index] : line).match(section.pattern) })).find((candidate) => candidate.match)
    if (heading?.section.printing) {
      printings.set(heading.section, (printings.get(heading.section) ?? 0) + 1)
      if (printings.get(heading.section) !== heading.section.printing) heading = undefined
    }
    if (!heading) {
      if (current || inNotes) {
        paragraph.push(line)
        if (!options.verseIndent || lines[index].search(/\S/u) < options.verseIndent) verse = false
        // A list set one entry to a line (a glossary) keeps its lines apart.
        if (current?.eachLine) closeParagraph()
        // A note can sit straight above the next paragraph with no blank line.
        if (/^\[Nota \d{1,4}:[^\]]*\]$/u.test(line)) closeParagraph()
      }
      continue
    }
    closeParagraph()
    if (openParagraph !== null) throw new Error(`A note never closes: ${openParagraph.slice(0, 80)}`)
    closePageNotes()
    if (current) closeChapterNotes()
    keepLines = false
    runsOn = false
    if (inNotes && notesUntilHeading && !heading.section.notes) {
      inNotes = false
      openNote = null
      if (options.repeatedNoteNumbers) citedBy.clear()
    }
    // The title a `titled` heading prints on the line below it, or null when it prints none.
    const printedTitle = (section) => {
      if (!section.titled) return null
      let next = index + 1
      while (next < lines.length && !lines[next].trim()) next += 1
      // A chapter the printing leaves unnamed goes straight on to its text.
      if (section.titledWhen && !section.titledWhen.test(lines[next] ?? '')) return null
      index = next
      const titleLines = [lines[index] ?? '']
      while (section.wraps && lines[index + 1]?.trim()) {
        index += 1
        titleLines.push(lines[index])
      }
      const printed = cleanGutenbergParagraph(titleLines)
      for (const mark of printed.matchAll(/\[(\d{1,4})\]/gu)) headingMarks.push(mark[1])
      const named = printed.replace(/\s*\[\d{1,4}\]/gu, '')
      return typeof section.titled === 'function' ? section.titled(named) : named
    }
    if (heading.section.leaveOutUntil) {
      leftOutUntil = heading.section.leaveOutUntil
      current = null
      continue
    }
    if (heading.section.part) {
      // A part can be named by its heading ("BOOK II. THE REVOLUTION"), inside the part above it.
      sectionCounts.set(heading.section, (sectionCounts.get(heading.section) ?? 0) + 1)
      const partCount = sectionCounts.get(heading.section)
      const { part: namedPart, partTitle } = heading.section
      part = typeof namedPart === 'function' ? namedPart(heading.match, partCount, part) : namedPart
      const partName = printedTitle(heading.section)
      const numbered = typeof partTitle === 'function' ? partTitle(heading.match, partCount) : partTitle
      dividers.set(part, partName === null ? numbered : `${numbered}: ${partName}`)
      current = null
      // What an `opening` part prints before its first division (a motto, a foreword) is kept as
      // the part's opening, under the part's own title.
      if (heading.section.opening) {
        current = { slug: `${part}/opening`, title: dividers.get(part), heading: dividers.get(part), units: [], headingNotes: [], opening: true }
        books.push(current)
      }
      continue
    }
    if (heading.section.notes) {
      inNotes = true
      notesUntilHeading = Boolean(heading.section.untilHeading)
      continue
    }
    if (heading.section.endsNotes) {
      inNotes = false
      openNote = null
    }
    if (heading.section.skip || heading.section.endsNotes) {
      current = null
      // A contents list that repeats the book's headings is left out down to its last entry.
      if (heading.section.through) {
        do index += 1
        while (index < lines.length && !heading.section.through.test(lines[index].trim()))
        if (index >= lines.length) throw new Error(`The contents list under ${heading.match[0]} has no end.`)
      }
      continue
    }
    sectionCounts.set(heading.section, (sectionCounts.get(heading.section) ?? 0) + 1)
    const { lines: printedLines } = heading.section
    const keptLines = typeof printedLines === 'function' ? printedLines(heading.match, part, sectionCounts.get(heading.section)) : printedLines
    keepLines = Boolean(keptLines)
    runsOn = keptLines === false
    const path = heading.section.path(heading.match, part, sectionCounts.get(heading.section))
    const { title: namedTitle } = heading.section
    let title = (typeof namedTitle === 'function' ? namedTitle(heading.match, part, sectionCounts.get(heading.section)) : namedTitle) ?? divisionLabel(path.split('/').at(-1))
    let printedHeading = heading.match[0]
    const named = printedTitle(heading.section)
    if (named !== null) title = `${title}: ${named}`
    if (heading.section.wraps) {
      while (lines[index + 1]?.trim()) {
        index += 1
        title = `${title} ${lines[index].trim()}`
        printedHeading = `${printedHeading} ${lines[index].trim()}`
      }
      title = title.replace(/\.$/u, '')
    }
    // A heading that carries its title on its own lines gives the whole title its final form.
    if (heading.section.finishTitle) title = heading.section.finishTitle(title)
    const headingNotes = options.chapterNotes ? [...printedHeading.matchAll(/\((\d{1,2})\)/gu)].map((mark) => mark[1]) : []
    if (headingNotes.length > 0) title = title.replace(/\s*\(\d{1,2}\)/gu, '').replace(/\.$/u, '')
    current = {
      slug: path,
      title,
      heading: title,
      units: [],
      headingNotes,
      ...(heading.section.eachLine ? { eachLine: true } : {}),
      ...(heading.section.paratext ? { paratext: true } : {}),
    }
    books.push(current)
    if (heading.section.opensText) {
      paragraph.push(line)
      verse = false
    }
  }
  closeParagraph()
  if (openParagraph !== null) throw new Error(`A note never closes: ${openParagraph.slice(0, 80)}`)
  closePageNotes()
  if (current) closeChapterNotes()
  // A part this edition lacks, read from another source, goes in behind the first division.
  spliceInsertAll(books, 1, 0, options.insertedBooks)

  // A part that prints nothing before its first division has no opening.
  for (const empty of books.filter((book) => book.opening && book.units.length === 0)) books.splice(books.indexOf(empty), 1)
  for (const book of books) {
    delete book.eachLine
    delete book.opening
    if (book.units.length === 0) throw new Error(`${book.slug} yields zero reading units.`)
  }
  return chapteredModel(options.edition ?? {}, books, dividers)
}

// ------------------------------------------------------------------------------------------
// Wikisource page wikitext
// ------------------------------------------------------------------------------------------

// English Wikisource pages read through the shared Wikisource reader; a line break in the
// running text is a space.
const expandWikiTemplates = (wikitext, source) => expandTemplates(wikitext, source, { wiki: 'en' }).text
const wikiPlainText = (wikitext) => plainWikiText(wikitext).replace(/\u0006/gu, ' ')

// The chapter's printed heading: "Chapter III." with its title in the block after, or a named
// front section ("Preface."), with the book's own title above the first chapter. Titles are read
// from the page and never supplied by hand.
function splitWikiHeading(blocks, chapter) {
  const label = divisionLabel(chapter.path.split('/').at(-1))
  // The word itself is not trusted: the transcription prints "Chatpter VIII." as the scan does.
  const chapterLine = blocks.slice(0, 3).findIndex((block) => /^\S+\s+[ivxlc]+\.?$/iu.test(block))
  if (chapterLine !== -1 && blocks[chapterLine + 1]) {
    return { title: `${label}: ${blocks[chapterLine + 1].replace(/\.$/u, '')}`, body: blocks.slice(chapterLine + 2) }
  }
  if (blocks[0]?.replace(/\.$/u, '').toLowerCase() === label.toLowerCase()) return { title: label, body: blocks.slice(1) }
  throw new Error(`${chapter.path} has no printed heading.`)
}

const WIKI_RUNNING_CHAPTER_RE = /^Chap\w*\.?\s+([IVXLC]+)\.\s+\u0004([^\u0005]+)\u0005\s*(.*)$/isu

/**
 * A run of Wikisource pages whose chapters begin mid-page, as a part of a longer book: each
 * "Chapter IV. Of the people" heading opens `part/c4`.
 */
export function parseWikisourceRun(pages, { part, fromPage, toPage }) {
  let raw = ''
  for (let page = fromPage; page <= toPage; page += 1) {
    const wikitext = pages.get(page)
    if (typeof wikitext !== 'string') throw new Error(`Page ${page} of ${part} is missing.`)
    assertWikiPageProofread(wikitext, `Page ${page} of ${part}`)
    const body = wikitext.replace(/<noinclude>[\s\S]*?<\/noinclude>/gu, '').trim()
    // A word hyphenated across the page turn is one word.
    raw = /\p{L}-\s$/u.test(raw) && /^\p{Ll}/u.test(body) ? `${raw.trimEnd().slice(0, -1)}${body} ` : `${raw}${body} `
  }
  // A chapter's title is the bold run after its number, which a plain-text pass would lose.
  const expanded = expandWikiTemplates(raw, part).replace(/'''([\s\S]*?)'''/gu, '\u0004$1\u0005')
  const { text, notes } = liftWikiFootnotes(wikiPlainText(expanded))
  const books = []
  // Each stanza of a poem is marked before the blank lines between them part it from its poem.
  const marked = text.replace(/<poem>([\s\S]*?)<\/poem>/gu, (_whole, poem) => `\n\n${poem.trim().split(/\n\s*\n/u).map((stanza) => `\u0003${stanza}`).join('\n\n')}\n\n`)
  for (const block of marked.split(/\n\s*\n/u)) {
    const verse = block.includes('\u0003')
    const clean = block.replace(/\u0003|<\/?poem>/gu, '').replace(verse ? /[ \t]+/gu : /\s+/gu, ' ').replace(/^(["“]) /gmu, '$1').trim().normalize('NFC')
    if (!clean) continue
    const heading = clean.match(WIKI_RUNNING_CHAPTER_RE)
    let body = clean
    if (heading) {
      const number = romanNumeralValue(heading[1])
      const name = heading[2].replace(/\s*\u0001\d+\u0002/gu, '').replace(/\.\s*$/u, '')
      books.push({ slug: `${part}/c${number}`, title: `${number}. ${name}`, heading: name, units: [] })
      if (!heading[3]) continue
      body = heading[3]
    }
    const book = books.at(-1)
    if (!book) continue
    const footnotes = [...body.matchAll(/\u0001(\d+)\u0002/gu)].map((mark) => notes[Number(mark[1])])
    const unit = { unit: String(book.units.length + 1), text: body.replace(/\s*\u0001\d+\u0002/gu, '').replace(/[\u0004\u0005]/gu, '') }
    book.units.push(footnotes.length > 0 ? { ...unit, footnotes } : unit)
  }
  return books
}

/**
 * Parse Wikisource transcription pages. `options.chapters` lists each division's path and page
 * range; `pages` maps a page number to its raw wikitext. Pages join without a break unless {{nop}}
 * ends one, the convention for a paragraph that ends exactly at a page turn.
 */
export function parseWikisourcePages(pages, options = {}) {
  const chapters = options.chapters ?? []
  if (chapters.length === 0) throw new Error('A Wikisource edition needs its reviewed chapter list.')
  const books = []
  for (const chapter of chapters) {
    let raw = ''
    for (let page = chapter.fromPage; page <= chapter.toPage; page += 1) {
      const wikitext = pages.get(page)
      if (typeof wikitext !== 'string') throw new Error(`Page ${page} of ${chapter.path} is missing.`)
      assertWikiPageProofread(wikitext, `Page ${page} of ${chapter.path}`)
      raw += `${wikitext.replace(/<noinclude>[\s\S]*?<\/noinclude>/gu, '').trimEnd()} `
    }
    const { text, notes } = liftWikiFootnotes(wikiPlainText(expandWikiTemplates(raw, chapter.path)))
    const blocks = text
      .split(/\n\s*\n/u)
      .map((block) => block.replace(/\s+/gu, ' ').trim().normalize('NFC'))
      .filter(Boolean)
    const { title, body } = splitWikiHeading(blocks, chapter)
    if (body.length === 0) throw new Error(`${chapter.path} yields zero reading units.`)
    const units = body.map((block, index) => {
      const footnotes = [...block.matchAll(/\u0001(\d+)\u0002/gu)].map((mark) => notes[Number(mark[1])])
      const unit = { unit: String(index + 1), text: block.replace(/\s*\u0001\d+\u0002/gu, '') }
      return footnotes.length > 0 ? { ...unit, footnotes } : unit
    })
    books.push({ slug: chapter.path, title, heading: title, units })
  }
  return chapteredModel(options.edition ?? {}, books, [])
}

/** The nested division tree of a parsed edition: containers hold children, reading divisions hold units. */
export function chapteredDivisionTree(parsed) {
  const roots = []
  const byPath = new Map()
  const dividers = new Map(parsed.dividers ?? [])
  const ensure = (path) => {
    if (byPath.has(path)) return byPath.get(path)
    const segments = path.split('/')
    const division = { id: path, title: dividers.get(path) ?? divisionLabel(segments.at(-1)), children: [] }
    byPath.set(path, division)
    if (segments.length === 1) roots.push(division)
    else ensure(segments.slice(0, -1).join('/')).children.push(division)
    return division
  }
  for (const book of parsed.books) {
    const division = ensure(book.slug)
    division.title = book.title
    division.book = book.slug
    delete division.children
  }
  return roots
}

function requireAsset(assets, assetId) {
  const bytes = assets.get(assetId)
  if (!bytes) throw new Error(`The file ${assetId} is missing.`)
  return bytes
}

/**
 * Parse one edition of a Work table row from its installed files. The reading adapter and the
 * resource validator both come through here, so what validates is exactly what is read.
 *
 * @param {object} edition the edition's row (server/corpus/historical-literature-works.mjs)
 * @param {Map<string, Buffer>} assets the edition's files by asset id
 */
export function parseChapteredEdition(edition, assets) {
  const parsed = parseEditionFiles(edition, assets)
  // The path labels ("Chapter 3") are English: an edition in any other language is labelled with
  // the titles it prints ("Capítulo III", "第三回：…") whatever its format. So is an English one
  // whose divisions are not chapters (a poem's runes, laisses or cantos) when its row says so.
  if (!parsed.printedLabels && (edition.printedLabels || (edition.language && edition.language !== 'eng'))) parsed.printedLabels = true
  return parsed
}

function parseEditionFiles(edition, assets) {
  const decoding = { encoding: edition.encoding ?? 'utf8', damagedCharacters: edition.damagedCharacters ?? 0 }
  const text = (assetId) => decodeEditionText(requireAsset(assets, assetId), decoding)
  const found = { divisionLevels: edition.divisionLevels, leaveOutDivisions: edition.leaveOutDivisions, listsAreText: edition.listsAreText, headingLevels: edition.headingLevels, leaveOutClasses: edition.leaveOutClasses, keepDivisions: edition.keepDivisions, outermostDivisions: edition.outermostDivisions }
  if (edition.format === 'standard-ebooks') {
    const packageMetadata = edition.packageAssetId ? parseStandardEbooksPackage(text(edition.packageAssetId)) : edition
    return parseStandardEbooksWork(
      edition.textAssetIds.map((assetId) => ({ assetId, text: text(assetId) })),
      {
        endnotes: edition.endnotesAssetId ? text(edition.endnotesAssetId) : null,
        edition: packageMetadata,
        divisionPath: edition.divisionPath,
        dividerAssetIds: edition.dividerAssetIds,
        headerText: edition.headerText,
        glossaryEntries: edition.glossaryEntries,
        headingArguments: edition.headingArguments,
        printedTitles: edition.printedTitles,
      },
    )
  }
  if (edition.format === 'gutenberg-text') {
    if (edition.volumes) {
      // A volume is read as the edition says, or as the volume itself says where the set's
      // volumes were typed differently: its own headings, marks and encoding. A volume that
      // names no part adds none, and keeps the parts its own headings name.
      const volumeText = ({ assetId, encoding }) => (encoding ? decodeEditionText(requireAsset(assets, assetId), { ...decoding, encoding }) : text(assetId))
      const volumes = edition.volumes.map(({ assetId, part, title: _title, encoding, ...own }) => parseGutenbergText(volumeText({ assetId, encoding }), { part: edition.volumes.length > 1 ? part ?? null : null, leaveOut: edition.leaveOut, characters: edition.characters, lateNotes: edition.lateNotes, chapterNotes: edition.chapterNotes, verseIndent: edition.verseIndent, verseLines: edition.verseLines, starredNotes: edition.starredNotes, everyCollectedNote: edition.everyCollectedNote, notesOverParagraphs: edition.notesOverParagraphs, strayNotes: edition.strayNotes, repeatedNoteNumbers: edition.repeatedNoteNumbers, notesUnderParagraphs: edition.notesUnderParagraphs, sections: edition.sections, rewrites: edition.rewrites, bracketedNotes: edition.bracketedNotes, ...own }))
      const header = gutenbergHeader(volumeText(edition.volumes[0]))
      const dividers = edition.volumes.flatMap(({ part, title }, index) => (part ? [[part, title]] : volumes[index].dividers))
      return chapteredModel({ ...header, settingPeriod: null }, volumes.flatMap((volume) => volume.books), dividers)
    }
    const source = text(edition.textAssetId)
    const run = edition.wikisourceRun
    const insertedBooks = run ? parseWikisourceRun(new Map(edition.assetIds.filter((id) => id.startsWith('page-')).map((id) => [Number(id.replace('page-', '')), text(id)])), run) : []
    return parseGutenbergText(source, { rewrites: edition.rewrites, bracketedNotes: edition.bracketedNotes, leaveOut: edition.leaveOut, characters: edition.characters, lineJoin: edition.lineJoin, insertedBooks, insertedDividers: run ? [[run.part, run.title]] : [], chapterNotes: edition.chapterNotes, strayNotes: edition.strayNotes, verseIndent: edition.verseIndent, verseLines: edition.verseLines, starredNotes: edition.starredNotes, everyCollectedNote: edition.everyCollectedNote, notesOverParagraphs: edition.notesOverParagraphs, repeatedNoteNumbers: edition.repeatedNoteNumbers, notesUnderParagraphs: edition.notesUnderParagraphs, begins: edition.begins, edition: { ...gutenbergHeader(source), settingPeriod: null }, sections: edition.sections })
  }
  if (edition.format === 'wikisource-pages') {
    const pages = new Map(edition.assetIds.map((assetId) => [Number(assetId.replace('page-', '')), text(assetId)]))
    // A reviewed chapter list names each division's pages; without one, the divisions are found
    // in the pages themselves.
    if (edition.chapters) return parseWikisourcePages(pages, { edition: { language: edition.language }, chapters: edition.chapters })
    const run = parseWikisourcePageRun(pages, { wiki: edition.wiki, from: edition.fromPage, to: edition.toPage, ...found })
    return chapteredModel({ language: edition.language }, run.books, run.dividers, { printedLabels: true })
  }
  if (edition.format === 'wikisource-mainspace') {
    const titles = new Map(edition.pageTitles.map(([assetId, title]) => [title, assetId]))
    const pages = new Map([...titles].map(([title, assetId]) => [title, text(assetId)]))
    const transcludedIds = new Map((edition.transcludedPages ?? []).map(([assetId, index, page]) => [`${index}/${page}`, assetId]))
    const transcluded = (index, page) => (transcludedIds.has(`${index}/${page}`) ? text(transcludedIds.get(`${index}/${page}`)) : null)
    // Scans transcluded by name stand in the order their pinned index page lists them.
    const indexIds = new Map((edition.indexPages ?? []).map(([assetId, index]) => [index, assetId]))
    const orders = new Map()
    const pageOrder = (index) => {
      if (!indexIds.has(index)) return null
      if (!orders.has(index)) orders.set(index, indexPageOrder(text(indexIds.get(index))))
      return orders.get(index)
    }
    // A main page that shows the contents its index page gives reads them from the pinned index page.
    const indexPage = (index) => (indexIds.has(index) ? text(indexIds.get(index)) : null)
    const parsed = parseWikisourceMainspace({ index: pages.get(edition.title), pages, transcluded, pageOrder, indexPage }, { wiki: edition.wiki, title: edition.title, nestedContents: edition.nestedContents, spaceAtEmphasisTags: edition.spaceAtEmphasisTags, termHeadings: edition.termHeadings, openingTitle: edition.openingTitle, partHeadings: edition.partHeadings, leaveOutParagraphs: edition.leaveOutParagraphs, ...found })
    return chapteredModel({ language: edition.language }, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'gutenberg-html') {
    const reading = {
      ...found,
      divisionKindsNest: edition.divisionKindsNest,
      nestKinds: edition.nestKinds,
      returnNotes: edition.returnNotes,
      readFrom: edition.readFrom,
      readUntil: edition.readUntil,
      preformattedVerse: edition.preformattedVerse,
      noteParagraphs: edition.noteParagraphs,
      leaveOut: edition.leaveOut,
      marginLines: edition.marginLines,
      // What the reviewed edition says of lines its file sets where the book does not.
      leaveOutParagraphs: edition.leaveOutParagraphs,
      untitledDivisions: edition.untitledDivisions,
      partDivisions: edition.partDivisions,
      textHeadings: edition.textHeadings,
      openingLines: edition.openingLines,
      wholeNotes: edition.wholeNotes,
      rewrites: edition.rewrites,
    }
    // A work in several ebooks, one file each: each file divides by its own headings. A volume
    // with a `part` stands under it ("v2/c16") with the title the row gives; one without joins the
    // others as it is, for chapters numbered through the whole work. What a volume says of its own
    // reading (its heading levels, the titles it leaves out) holds for that volume.
    if (edition.volumes) {
      const volumes = edition.volumes.map(({ assetId, part, title, ...own }) => ({ part, title, ...parseGutenbergHtml(text(assetId), { ...reading, ...own, documentId: assetId }) }))
      const placed = (volume, path) => (volume.part ? `${volume.part}/${path}` : path)
      const books = volumes.flatMap((volume) => volume.books.map((book) => ({ ...book, slug: placed(volume, book.slug) })))
      const dividers = volumes.flatMap((volume) => [...(volume.part ? [[volume.part, volume.title]] : []), ...[...volume.dividers].map(([path, title]) => [placed(volume, path), title])])
      return chapteredModel(volumes[0].edition, books, [...new Map(dividers)], { printedLabels: true })
    }
    // An edition in several volumes can also name their files in order.
    const parsed = parseGutenbergHtml(edition.textAssetIds ? edition.textAssetIds.map(text) : text(edition.textAssetId), { ...reading, columnLines: edition.columnLines, outerDivisions: edition.outerDivisions, tableDivisions: edition.tableDivisions })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'epub') {
    const parsed = parseEpub(requireAsset(assets, edition.textAssetId), { ...found, ...(edition.encoding ? decoding : {}) })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'sfb') {
    const parsed = parseSfb(text(edition.textAssetId), { leaveOutDivisions: edition.leaveOutDivisions, leaveOutNotes: edition.leaveOutNotes, language: edition.language })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'produced-text') {
    const parsed = parseProducedTextEdition(text(edition.textAssetId), { leaveOutDivisions: edition.leaveOutDivisions, language: edition.language })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'perseus-tei') {
    const parsed = parsePerseusTei(text(edition.textAssetId), { ...found, unitLevel: edition.unitLevel })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'runeberg') {
    const pages = new Map(edition.assetIds.filter((assetId) => assetId.startsWith('page-')).map((assetId) => [assetId.replace('page-', ''), text(assetId)]))
    const parsed = parseRuneberg(text(edition.indexAssetId), pages, { ...found, unproofreadPages: edition.unproofreadPages })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  if (edition.format === 'heimskringla-wiki') {
    const pages = edition.pages
      ? edition.pages.map((page) => ({ ...page, raw: text(page.assetId) }))
      : [{ assetId: edition.textAssetId, raw: text(edition.textAssetId) }]
    const parsed = parseHeimskringlaWiki(pages, {
      edition: {
        title: edition.title ?? '',
        author: edition.author ?? '',
        translator: edition.translator ?? '',
        language: edition.language ?? '',
      },
      mode: edition.wikiMode,
      slug: edition.slug,
      title: edition.divisionTitle,
      chapterLabel: edition.chapterLabel,
      romanChapters: edition.romanChapters,
      boldSubheadings: edition.boldSubheadings,
      openingTitle: edition.openingTitle,
      stripPipePageMarkers: edition.stripPipePageMarkers,
      trailingSections: edition.trailingSections,
      leaveOutDivisions: edition.leaveOutDivisions,
      divisionLevels: edition.divisionLevels,
    })
    return chapteredModel(parsed.edition, parsed.books, parsed.dividers, { printedLabels: true })
  }
  throw new Error(`Unknown chaptered-prose format ${edition.format}.`)
}

// The bibliographic lines above the start marker, as Project Gutenberg prints them.
function gutenbergHeader(text) {
  const field = (name) => (text.match(new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'mu'))?.[1] ?? '').replace(/\s+/gu, ' ')
  return { title: field('Title'), author: field('Author'), translator: field('Translator'), language: field('Language') }
}

/**
 * A digest of the edition's divisions as it prints them: every path with its title, the
 * containers' titles included. The validator pins it for editions whose divisions are found in
 * the source, so a source that renames or regroups its divisions fails before it is read.
 */
export function chapteredDivisionDigest(parsed) {
  const lines = [
    ...(parsed.dividers ?? []).map(([path, title]) => `${path}\t${title}`),
    ...parsed.books.map((book) => `${book.slug}\t${book.title}`),
  ]
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

export function chapteredProseStructure(parsed) {
  let units = 0
  let words = 0
  let footnotes = 0
  for (const book of parsed.books) {
    for (const unit of book.units) {
      units += 1
      words += unit.text ? unit.text.split(/\s+/u).length : 0
      footnotes += unit.footnotes?.length ?? 0
    }
  }
  return { books: parsed.books.map((book) => book.slug), units, words, footnotes }
}

/**
 * The C1 control characters (U+0080 to U+009F) in a parsed text, each with where it stands. A
 * printed book has none: one in a title, a paragraph or a note is a letter of a file read in the
 * wrong encoding (the œ of a Windows-1252 file read as ISO-8859-1), invisible on the page.
 */
export function strayControlCharacters(parsed) {
  const found = []
  const look = (division, where, text) => {
    for (const [character] of String(text ?? '').matchAll(/[\u0080-\u009f]/gu)) {
      found.push({ division, where, character: `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}` })
    }
  }
  for (const [path, title] of parsed.dividers ?? []) look(path, 'title', title)
  for (const book of parsed.books) {
    look(book.slug, 'title', book.title)
    for (const unit of book.units) {
      look(book.slug, `paragraph ${unit.unit}`, unit.text)
      for (const note of unit.footnotes ?? []) look(book.slug, `note of paragraph ${unit.unit}`, typeof note === 'string' ? note : JSON.stringify(note))
    }
  }
  return found
}

function metadataElements(opfText, tagName) {
  const elements = []
  const pattern = new RegExp(`<${tagName}\\b([^>]*)>([\\s\\S]*?)<\\/${tagName}>`, 'giu')
  for (const match of opfText.matchAll(pattern)) {
    elements.push({ id: attributeValue(match[1], 'id'), text: cleanText(match[2]) })
  }
  return elements
}

// The refinements an OPF package gives its metadata elements, by element id and property
// (`<meta property="authority" refines="#subject-2">LCSH</meta>`).
function refinementsById(opfText, property) {
  const refinements = new Map()
  for (const match of opfText.matchAll(/<meta\b([^>]*)>([\s\S]*?)<\/meta>/giu)) {
    if (attributeValue(match[1], 'property') !== property) continue
    const refines = attributeValue(match[1], 'refines')
    if (refines?.startsWith('#') && !refinements.has(refines.slice(1))) refinements.set(refines.slice(1), cleanText(match[2]))
  }
  return refinements
}

// A closed span of years in a subject heading's period subdivision, as the Library of
// Congress writes it: "Louis XIII, 1610-1643", "Civil War, 1861-1865", "1789-1799", or before
// the common era "Republic, 510-30 B.C.". An open span ("1945-") or a century is no span.
const SUBJECT_PERIOD_RE = /^(?:(.*?),\s*)?(\d{1,4})\s*[-–]\s*(\d{1,4})(\s*B\.\s*C\.)?$/u

/**
 * The period a book is set in, read from its own subject headings: the first heading with a
 * History subdivision followed by a period subdivision that spans years
 * ("France--History--Louis XIII, 1610-1643--Fiction"). Years are astronomical (1 BCE is 0).
 * Null when no heading gives one: nothing is guessed from the text or the publication date.
 */
export function settingPeriodFromSubjects(subjects) {
  for (const subject of subjects ?? []) {
    const text = typeof subject === 'string' ? subject : subject?.text
    if (typeof text !== 'string') continue
    const parts = text.split('--').map((part) => part.trim())
    const history = parts.findIndex((part) => /^History\b/iu.test(part))
    if (history === -1) continue
    for (const part of parts.slice(history + 1)) {
      const match = part.match(SUBJECT_PERIOD_RE)
      if (!match) continue
      const beforeCommonEra = Boolean(match[4])
      const first = Number(match[2])
      const last = Number(match[3])
      const startYear = beforeCommonEra ? 1 - first : first
      const endYear = beforeCommonEra ? 1 - last : last
      if (!Number.isSafeInteger(startYear) || !Number.isSafeInteger(endYear) || endYear < startYear) continue
      return {
        startYear,
        endYear,
        place: history > 0 ? parts[0] : null,
        name: match[1]?.trim() || null,
        subject: text,
        authority: typeof subject === 'string' ? null : subject.authority ?? null,
      }
    }
  }
  return null
}

function roleById(opfText) {
  const roles = new Map()
  for (const match of opfText.matchAll(/<meta\b([^>]*)>([\s\S]*?)<\/meta>/giu)) {
    if (attributeValue(match[1], 'property') !== 'role') continue
    const refines = attributeValue(match[1], 'refines')
    if (refines?.startsWith('#')) {
      const id = refines.slice(1)
      const role = cleanText(match[2])
      if (!roles.has(id)) roles.set(id, new Set())
      roles.get(id).add(role)
    }
  }
  return roles
}

/** Read the bibliographic fields used by a chaptered-prose edition and its validator. */
export function parseStandardEbooksPackage(opfText) {
  const roles = roleById(opfText)
  const byRole = (tagName, role) => metadataElements(opfText, tagName)
    .find((element) => element.id && roles.get(element.id)?.has(role))?.text ?? ''
  const authorities = refinementsById(opfText, 'authority')
  const subjects = metadataElements(opfText, 'dc:subject')
    .map((subject) => ({ text: subject.text, authority: (subject.id && authorities.get(subject.id)) || null }))
  return {
    title: metadataElements(opfText, 'dc:title')[0]?.text ?? '',
    author: byRole('dc:creator', 'aut'),
    translator: byRole('dc:contributor', 'trl'),
    language: metadataElements(opfText, 'dc:language')[0]?.text ?? '',
    sources: metadataElements(opfText, 'dc:source').map((source) => source.text),
    subjects,
    settingPeriod: settingPeriodFromSubjects(subjects),
  }
}
