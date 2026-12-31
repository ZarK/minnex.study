// Project Runeberg: a work's index page (https://runeberg.org/<work>/) and one HTML page per
// printed page. The index's table of contents names each division and the pages it covers; a
// division that starts partway down a page starts at its printed heading there.

import { appendAll } from '../../array-safe.mjs'
import { divisionsFromTree } from '../division-detection.mjs'
import { decodeEntities } from '../text-decoding.mjs'

const TOC_ENTRY_RE = /<br>((?:&nbsp;)*)<a href="(\d{4})\.html"\s+style="text-decoration: none; color: black">([\s\S]*?)<\/a>([\s\S]*?)(?=<br>|<br clear|<hr|$)/gu

/** The table of contents on a Runeberg index page: `{ title, depth, pages }` in order. */
export function runebergContents(indexHtml) {
  const start = indexHtml.search(/<h2>[^<]*Table of Contents<\/h2>/iu)
  if (start === -1) throw new Error('The Runeberg index page has no table of contents.')
  const end = indexHtml.indexOf('<br clear=all>', start)
  const section = indexHtml.slice(start, end === -1 ? undefined : end)
  const entries = []
  for (const match of section.matchAll(TOC_ENTRY_RE)) {
    const [, indent, firstPage, rawTitle, rest] = match
    const pages = [firstPage, ...[...rest.matchAll(/<a href="(\d{4})\.html"/gu)].map((link) => link[1])]
    entries.push({
      title: decodeEntities(rawTitle.replace(/<[^>]+>/gu, '')).replace(/\s+/gu, ' ').trim().normalize('NFC'),
      depth: indent.length / '&nbsp;'.length / 4,
      pages: [...new Set(pages)],
    })
  }
  if (entries.length === 0) throw new Error('The Runeberg table of contents lists no divisions.')
  return entries
}

/** Whether Runeberg says a page has been proofread. */
export function runebergProofread(pageHtml) {
  if (/This page has <b>never<\/b> been proofread/iu.test(pageHtml)) return false
  if (/This page has been proofread/iu.test(pageHtml)) return true
  throw new Error('The Runeberg page states no proofreading status.')
}

/**
 * The text of one printed page as lines, blank lines (a paragraph ends) and printed headings.
 * Plates and their captions are not the text.
 */
export function runebergPageTokens(pageHtml) {
  const start = pageHtml.indexOf('<!-- mode=normal -->')
  const end = pageHtml.indexOf('<!-- NEWIMAGE2 -->', start)
  if (start === -1 || end === -1) throw new Error('The Runeberg page has no text section.')
  let body = pageHtml.slice(start + '<!-- mode=normal -->'.length, end)
  body = body.replace(/<table class="ic">[\s\S]*?<\/table>/giu, '')
  const tokens = []
  const headingMark = (inner) => {
    const text = decodeEntities(inner.replace(/<br>/giu, ' ').replace(/<[^>]+>/gu, '')).replace(/\s+/gu, ' ').trim()
    return text ? `<br>\u0004${text}<br>` : '<br>'
  }
  body = body.replace(/<table class="o">([\s\S]*?)<\/table>/giu, (_whole, inner) => headingMark([...inner.matchAll(/<h\d>([\s\S]*?)<\/h\d>/giu)].map((match) => match[1]).join(' ')))
  // A heading set outside a table (an appendix's <h1>) is a heading too.
  body = body.replace(/<h\d>([\s\S]*?)<\/h\d>/giu, (_whole, inner) => headingMark(inner))
  // Lines end at <br>; a <br> with nothing before the next one is a blank line.
  const lines = body.split(/<br>/iu)
  lines.forEach((rawLine, index) => {
    if (rawLine.startsWith('\u0004')) {
      tokens.push({ type: 'heading', text: rawLine.slice(1).normalize('NFC') })
      return
    }
    const text = decodeEntities(rawLine.replace(/<[^>]+>/gu, '')).replace(/\s+/gu, ' ').trim().normalize('NFC')
    if (text) tokens.push({ type: 'line', text })
    else if (index > 0) tokens.push({ type: 'break' })
  })
  return collapseBreaks(tokens)
}

function collapseBreaks(tokens) {
  const result = []
  for (const token of tokens) {
    if (token.type === 'break' && (result.length === 0 || result.at(-1).type === 'break')) continue
    result.push(token)
  }
  while (result.at(-1)?.type === 'break') result.pop()
  return result
}

// Lines become paragraphs: a word broken at a line end is one word again.
function joinLines(lines) {
  let text = ''
  for (const line of lines) {
    if (!text) text = line
    else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line)) text = `${text.slice(0, -1)}${line}`
    else text = `${text} ${line}`
  }
  return text
}

const comparable = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index)
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1))
    }
    previous = current
  }
  return previous[right.length]
}

// Whether a printed line opens with a division's title as the contents gives it. The contents
// and the page may spell a word apart ("krafter", "kræfter"), so a few letters may differ.
function printsTitle(line, title) {
  const printed = comparable(line)
  const wanted = comparable(title).slice(0, 24)
  const length = Math.min(printed.length, wanted.length)
  if (printed.length < 4 || length < 4) return false
  return editDistance(printed.slice(0, length), wanted.slice(0, length)) <= Math.max(1, Math.floor(length / 8))
}

/**
 * Parse a Runeberg edition. `pages` maps a page id ("0017") to its HTML. Every page must be
 * proofread unless `options.unproofreadPages` lists it; `options.leaveOutDivisions` names
 * printed titles the reviewed edition leaves out (title pages, plates).
 */
export function parseRuneberg(indexHtml, pages, options = {}) {
  const leftOut = new Set((options.leaveOutDivisions ?? []).map(comparable))
  const allowed = new Set(options.unproofreadPages ?? [])
  const contents = runebergContents(indexHtml).filter((entry) => !leftOut.has(comparable(entry.title)))
  const readPage = (id) => {
    const html = pages.get(id)
    if (typeof html !== 'string') throw new Error(`Page ${id} is missing.`)
    if (!runebergProofread(html) && !allowed.has(id)) throw new Error(`Page ${id} has not been proofread.`)
    return runebergPageTokens(html)
  }

  // One stream of the book's pages in reading order, each division starting at its first page,
  // or at its printed heading on a page the division before it also covers.
  const stream = []
  const pageStart = new Map()
  const starts = []
  const order = [...new Set(contents.flatMap((entry) => entry.pages))].sort()
  for (const id of order) {
    pageStart.set(id, stream.length)
    stream.push({ type: 'page' })
    appendAll(stream, readPage(id))
  }
  const claimed = new Set()
  for (const entry of contents) {
    const firstPage = entry.pages[0]
    let position = pageStart.get(firstPage)
    if (claimed.has(firstPage)) {
      const pageEnd = order.indexOf(firstPage) + 1 < order.length ? pageStart.get(order[order.indexOf(firstPage) + 1]) : stream.length
      const heading = stream.findIndex((token, index) => index > position && index < pageEnd && token.type !== 'break' && token.type !== 'page' && printsTitle(token.text, entry.title))
      if (heading === -1) throw new Error(`${entry.title} starts on page ${firstPage}, where its heading is not printed.`)
      position = heading
    }
    for (const id of entry.pages) claimed.add(id)
    starts.push(position)
  }

  const nodes = contents.map((entry, index) => {
    const from = starts[index]
    const to = starts.slice(index + 1).find((next) => next > from) ?? stream.length
    let tokens = stream.slice(from, to)
    // The division's printed heading is its title; it is not a paragraph.
    const firstText = tokens.findIndex((token) => token.type === 'heading' || token.type === 'line')
    if (tokens[firstText]?.type === 'heading' || (tokens[firstText] && printsTitle(tokens[firstText].text, entry.title) && comparable(tokens[firstText].text).length <= comparable(entry.title).length + 2)) tokens = tokens.slice(firstText + 1)
    const units = []
    let lines = []
    const close = () => {
      if (lines.length > 0) units.push({ text: joinLines(lines) })
      lines = []
    }
    for (const token of tokens) {
      if (token.type === 'line') lines.push(token.text)
      else if (token.type === 'break') close()
      else if (token.type === 'heading') {
        close()
        units.push({ text: token.text })
      }
      // A page turn continues the paragraph.
    }
    close()
    return { title: entry.title, depth: entry.depth, units, children: [] }
  })
  // Nesting from the indentation of the contents.
  const roots = []
  const stack = []
  for (const node of nodes) {
    while (stack.length > 0 && stack.at(-1).depth >= node.depth) stack.pop()
    if (stack.length === 0) roots.push(node)
    else stack.at(-1).children.push(node)
    stack.push(node)
  }
  const { books, dividers } = divisionsFromTree(roots, { leaveOut: options.leaveOutDivisions })
  const title = decodeEntities(indexHtml.match(/<title>([\s\S]*?)<\/title>/iu)?.[1] ?? '').replace(/\s+/gu, ' ').trim()
  return { books, dividers, edition: { title, author: '', translator: '', language: '', settingPeriod: null } }
}
