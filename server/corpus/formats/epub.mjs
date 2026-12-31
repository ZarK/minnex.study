// EPUB: one .epub file, read through the zip reader the app already has. The package names the
// reading order (the spine) and the book's own table of contents (the EPUB 3 navigation document,
// or the NCX of EPUB 2); the divisions are that table's entries, in its nesting.

import { posix } from 'node:path'

import { appendAll } from '../../array-safe.mjs'
import { listZipEntries, readZipEntry } from '../../archive.mjs'
import { divisionsFromTree, treeFromHeadings } from '../division-detection.mjs'
import { htmlAttribute, htmlBlocks, resolveBlocks } from '../html-blocks.mjs'
import { decodeEditionText, decodeEntities } from '../text-decoding.mjs'

// Content documents that are the publisher's, not the book's.
const PUBLISHER_TYPES = /(?:^|\s)(?:cover|titlepage|halftitlepage|imprint|colophon|copyright-page|toc|loi|lot|landmarks|seriespage|errata)(?:\s|$)/iu
const EPUB_LIMITS = Object.freeze({ archiveBytes: 64 * 1024 * 1024, entryBytes: 64 * 1024 * 1024, entries: 20_000, expandedBytes: 512 * 1024 * 1024 })

function readArchive(bytes) {
  const entries = new Map(listZipEntries(bytes, EPUB_LIMITS).map((entry) => [entry.name, entry]))
  const read = (name) => {
    const entry = entries.get(name)
    if (!entry) throw new Error(`The EPUB has no ${name}.`)
    return readZipEntry(bytes, entry)
  }
  return { has: (name) => entries.has(name), read }
}

const resolveHref = (base, href) => posix.normalize(posix.join(posix.dirname(base), decodeURIComponent(href.split('#')[0]))) + (href.includes('#') ? `#${href.split('#')[1]}` : '#')

function elements(markup, tag) {
  return [...markup.matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>)`, 'giu'))].map((match) => ({ attributes: match[1], inner: match[2] ?? '' }))
}

const plain = (markup) => decodeEntities(markup.replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim().normalize('NFC')

function packageOf(archive) {
  const container = archive.read('META-INF/container.xml').toString('utf8')
  const rootfile = htmlAttribute(elements(container, 'rootfile')[0]?.attributes ?? '', 'full-path')
  if (!rootfile) throw new Error('The EPUB container names no package.')
  const opf = decodeEditionText(archive.read(rootfile), { encoding: 'declared' })
  const manifest = new Map()
  for (const item of elements(opf, 'item')) {
    const id = htmlAttribute(item.attributes, 'id')
    const href = htmlAttribute(item.attributes, 'href')
    if (id && href) manifest.set(id, { href: resolveHref(rootfile, href).replace(/#$/u, ''), mediaType: htmlAttribute(item.attributes, 'media-type') ?? '', properties: htmlAttribute(item.attributes, 'properties') ?? '' })
  }
  const spineElement = elements(opf, 'spine')[0]
  const spine = elements(spineElement?.inner ?? '', 'itemref')
    .filter((itemref) => htmlAttribute(itemref.attributes, 'linear') !== 'no')
    .map((itemref) => manifest.get(htmlAttribute(itemref.attributes, 'idref')))
    .filter((item) => item && /x?html/iu.test(item.mediaType))
  if (spine.length === 0) throw new Error('The EPUB spine holds no reading documents.')
  const metadata = (tag) => elements(opf, `dc:${tag}`).map((element) => plain(element.inner)).filter(Boolean)
  const nav = [...manifest.values()].find((item) => item.properties.split(/\s+/u).includes('nav'))
  const ncx = manifest.get(htmlAttribute(spineElement?.attributes ?? '', 'toc') ?? '') ?? [...manifest.values()].find((item) => item.mediaType === 'application/x-dtbncx+xml')
  return {
    spine,
    nav,
    ncx,
    edition: { title: metadata('title')[0] ?? '', author: metadata('creator')[0] ?? '', translator: '', language: metadata('language')[0] ?? '', settingPeriod: null },
  }
}

// The table of contents as a tree of { title, target, children }.
function navigationTree(archive, { nav, ncx }) {
  if (nav) {
    const markup = decodeEditionText(archive.read(nav.href), { encoding: 'declared' })
    const tocNav = elements(markup, 'nav').find((element) => /(?:^|\s)toc(?:\s|$)/iu.test(htmlAttribute(element.attributes, 'epub:type') ?? '')) ?? elements(markup, 'nav')[0]
    if (tocNav) return listTree(tocNav.inner, nav.href)
  }
  if (ncx) {
    const markup = decodeEditionText(archive.read(ncx.href), { encoding: 'declared' })
    return ncxTree(markup, ncx.href)
  }
  throw new Error('The EPUB has no table of contents.')
}

// Nested <ol><li><a href>…</a><ol>…</ol></li></ol>, read with a small stack.
function listTree(markup, base) {
  const roots = []
  const stack = [{ children: roots }]
  let currentItem = null
  for (const match of markup.matchAll(/<(\/?)(ol|li|a|span)\b([^>]*)>|([^<]+)/giu)) {
    const [, closing, rawTag, attributes, text] = match
    const tag = rawTag?.toLowerCase()
    if (text !== undefined) {
      if (currentItem?.reading) currentItem.titleParts.push(decodeEntities(text))
      continue
    }
    if (tag === 'li' && !closing) {
      currentItem = { title: '', titleParts: [], target: null, children: [], reading: false }
      stack.at(-1).children.push(currentItem)
      stack.push(currentItem)
    } else if (tag === 'li' && closing) {
      stack.pop()
      currentItem = stack.at(-1).titleParts ? stack.at(-1) : null
    } else if ((tag === 'a' || tag === 'span') && !closing && currentItem && !currentItem.target && currentItem.titleParts.length === 0) {
      const href = htmlAttribute(attributes, 'href')
      if (href) currentItem.target = resolveHref(base, href)
      currentItem.reading = true
    } else if ((tag === 'a' || tag === 'span') && closing && currentItem) {
      currentItem.reading = false
    }
  }
  const finish = (items) => items.map((item) => ({ title: item.titleParts.join('').replace(/\s+/gu, ' ').trim().normalize('NFC'), target: item.target, children: finish(item.children) }))
  return finish(roots)
}

function ncxTree(markup, base) {
  const roots = []
  const stack = [{ children: roots }]
  for (const match of markup.matchAll(/<(\/?)navPoint\b[^>]*>|<text>([\s\S]*?)<\/text>|<content\b([^>]*)\/?>/giu)) {
    const [whole, closing, label, contentAttributes] = match
    if (whole.toLowerCase().startsWith('<navpoint')) {
      const point = { title: '', target: null, children: [] }
      stack.at(-1).children.push(point)
      stack.push(point)
    } else if (closing !== undefined && whole.toLowerCase().startsWith('</navpoint')) {
      stack.pop()
    } else if (label !== undefined && stack.length > 1 && !stack.at(-1).title) {
      stack.at(-1).title = plain(label)
    } else if (contentAttributes !== undefined && stack.length > 1) {
      const src = htmlAttribute(contentAttributes, 'src')
      if (src) stack.at(-1).target = resolveHref(base, src)
    }
  }
  return roots
}

/**
 * Parse an EPUB edition. Every reading document of the spine becomes blocks; each entry of the
 * book's table of contents opens a division where it points, and runs to where the next entry
 * points. A document the publisher marks as its own (cover, title page, imprint, colophon) holds
 * no reading text. `options.leaveOutDivisions` names printed titles the reviewed edition leaves out.
 */
export function parseEpub(bytes, options = {}) {
  const archive = readArchive(bytes)
  const pack = packageOf(archive)
  const allBlocks = []
  const notes = new Map()
  const skippedIds = new Set()
  for (const item of pack.spine) {
    const markup = decodeEditionText(archive.read(item.href), { encoding: options.encoding ?? 'declared', damagedCharacters: options.damagedCharacters })
    const bodyTypes = [...markup.matchAll(/<(?:body|section)\b([^>]*)>/giu)].slice(0, 2).map((match) => htmlAttribute(match[1], 'epub:type') ?? '').join(' ')
    const { blocks, notes: documentNotes, skippedIds: documentSkipped } = htmlBlocks(markup, { documentId: item.href, leaveOutClasses: options.leaveOutClasses })
    for (const [id, note] of documentNotes) notes.set(id, note)
    for (const id of documentSkipped) skippedIds.add(id)
    if (PUBLISHER_TYPES.test(bodyTypes)) {
      // The document keeps its place, so an entry that points into it has somewhere to land.
      allBlocks.push({ kind: 'anchor', text: '', ids: [`${item.href}#`, ...blocks.flatMap((block) => block.ids)] })
      continue
    }
    appendAll(allBlocks, blocks)
  }
  // resolveBlocks keeps each block's ids array, so it finds its finished block again.
  const resolved = new Map(resolveBlocks(allBlocks.filter((block) => block.kind !== 'anchor'), notes).map((block) => [block.ids, block]))
  // Anchors carry ids alone; they stay between the blocks so entries can point at them.
  const blocks = []
  let pendingIds = []
  for (const block of allBlocks) {
    if (block.kind === 'anchor') {
      appendAll(pendingIds, block.ids)
      continue
    }
    const finished = resolved.get(block.ids)
    if (!finished) {
      appendAll(pendingIds, block.ids)
      continue
    }
    blocks.push(pendingIds.length > 0 ? { ...finished, ids: [...pendingIds, ...finished.ids] } : finished)
    pendingIds = []
  }
  if (pendingIds.length > 0) blocks.push({ kind: 'end', text: '', ids: pendingIds })

  const position = new Map()
  blocks.forEach((block, index) => {
    for (const id of block.ids) if (!position.has(id)) position.set(id, index)
  })

  // Every entry in reading order, with where it starts.
  const flat = []
  // An entry that points into the printing's apparatus (the Project Gutenberg licence) has no
  // text to read and is left out with what it holds.
  const readable = (items) => items.filter((item) => !skippedIds.has(item.target)).map((item) => ({ ...item, children: readable(item.children) }))
  const toc = readable(navigationTree(archive, pack))
  const place = (items) => {
    for (const item of items) {
      const start = item.target ? position.get(item.target) ?? position.get(item.target.replace(/#.*$/u, '#')) : undefined
      if (start === undefined && item.target) throw new Error(`The table of contents points at ${item.target}, which is not in the reading order.`)
      const node = { title: item.title, units: [], children: [], start }
      flat.push(node)
      item.node = node
      place(item.children)
    }
  }
  place(toc)
  const linked = (items) => items.map((item) => Object.assign(item.node, { children: linked(item.children) }))
  const roots = linked(toc)
  // A node takes the blocks from its start to the next start after it in reading order.
  const starts = flat.filter((node) => node.start !== undefined).sort((left, right) => left.start - right.start)
  starts.forEach((node, index) => {
    const end = starts.slice(index + 1).find((next) => next.start > node.start)?.start ?? blocks.length
    let chunk = blocks.slice(node.start, end).filter((block) => block.kind === 'heading' || block.kind === 'paragraph')
    // The printed heading the entry points at is its title, not its first paragraph. A heading
    // that is itself a link to elsewhere in the book is a line of a printed contents page.
    while (chunk[0]?.kind === 'heading') {
      if (chunk[0].linkChars * 2 >= chunk[0].chars) node.linkedTitle = true
      chunk = chunk.slice(1)
    }
    node.units = chunk.map((block) => (block.kind === 'heading' ? { text: block.text, chars: block.chars, linkChars: block.linkChars, ...(block.footnotes ? { footnotes: block.footnotes } : {}) } : block))
  })
  // A table of contents that names nothing to read (an ebook made from plain text lists only
  // its licence) leaves the book's own printed headings to divide it.
  const tree = starts.length > 0 && !options.divisionLevels ? roots : treeFromHeadings(blocks.filter((block) => block.kind === 'heading' || block.kind === 'paragraph'), { levels: options.divisionLevels })
  const { books, dividers } = divisionsFromTree(tree, { leaveOut: options.leaveOutDivisions })
  return { books, dividers, edition: pack.edition }
}
