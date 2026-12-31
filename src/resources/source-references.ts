// An ordered source as the list of things it refers to, in the source's own order. One
// loader serves both ways of going through a source: Reading steps through its passages
// with ‹ › (`in=`), and the atlas shows its located items in order (`show=`).
//
// Nothing here is stored. Every list is derived each time from data the reader already
// has: a Note's links in the order they appear, a folder's notes in their listed order, the
// search results in their displayed order, an entity's passages in reading order, and the
// single passage a chapter or verse names.

import { workIdOfAddress } from '../domain/corpus'
import type { Reference } from '../domain/corpus'
import { targetKey, uriToTarget, type NoteContext, type NoteTarget, type ResolvedNoteLink } from '../domain/notes'
import { parseLinkYear } from '../components/notes/capture'
import { compareReadingOrder, friendlyReferenceLabel, isReadingOrderSortable } from '../components/study/address-display'
import type { SourceRef } from '../screens/app-routes'
import { fetchEntityPassages } from './graph-api'
import { fetchCollections, fetchNoteContext, fetchNotes } from './notebook-api'
import { search } from './search-api'

export interface SourceItem {
  // The passage this item opens in Reading, or null for an item that is not a passage (a
  // person, place, or map object linked in a Note).
  reference: Reference | null
  // The link target when the item comes from a Note.
  target?: NoteTarget
  label: string
  // For a person, group, or place link: its kind from the connections data ('person',
  // 'place', ...), so the map only looks up a location for things that can have one.
  entityKind?: string
  // Optional per-stop historical year carried on a Note link (`?year=<int>`).
  year?: number
}

export interface SourceList {
  source: SourceRef
  // What the reader calls this source: the Note's title, "Search: Eden", the person's name.
  title: string
  // The name of the source's own order, said once wherever the order matters.
  orderLabel: 'Note order' | 'Folder order' | 'Result order' | 'Reading order'
  items: readonly SourceItem[]
  // When the source is larger than what was loaded: the full count, for "first 200 of 1,042".
  total: number
}

// Search sources and folder sources load at most this many items.
export const SOURCE_ITEM_LIMIT = 200

// Encodes an optional Markdown section heading inside a note source id (`<ulid>::<heading>`),
// keeping full compatibility with the route's `show=note:<noteId>` format.
export const NOTE_SECTION_SEPARATOR = '::'

export function parseNoteSourceId(rawNoteId: string): { noteId: string; section?: string } {
  const split = rawNoteId.indexOf(NOTE_SECTION_SEPARATOR)
  if (split <= 0) return { noteId: rawNoteId }
  const noteId = rawNoteId.slice(0, split)
  const section = rawNoteId.slice(split + NOTE_SECTION_SEPARATOR.length).trim()
  return section.length > 0 ? { noteId, section } : { noteId }
}

export function encodeNoteSectionSource(noteId: string, section?: string | null): { kind: 'note'; noteId: string } {
  const cleanNoteId = parseNoteSourceId(noteId).noteId
  const trimmed = section?.trim() ?? ''
  return { kind: 'note', noteId: trimmed.length > 0 ? `${cleanNoteId}${NOTE_SECTION_SEPARATOR}${trimmed}` : cleanNoteId }
}

export interface ParsedMarkdownLinkMeta {
  uri: string
  label: string
  target: NoteTarget
  key: string
  year?: number
  section: string | null
  sectionPath: readonly string[]
}

export interface NoteSectionSummary {
  title: string
  level: 1 | 2 | 3
  linkCount: number
  mappableCount: number
}

const MARKDOWN_LINK_PATTERN = /(?<!\\)\[((?:[^\]\\]|\\.)*)\]\(((?:minnex:\/\/|minnex:|memex:)[^)\s]+)\)/g

function parseAnyNoteUri(uri: string): NoteTarget | null {
  if (uri.startsWith('minnex://')) {
    const body = uri.slice('minnex://'.length)
    // Accept `minnex://passage/<corpus>/<start>/<end>` as an alias for `memex:reference/...`.
    const normalized = body.startsWith('passage/')
      ? `memex:reference/${body.slice('passage/'.length)}`
      : `memex:${body}`
    return uriToTarget(normalized)
  }
  if (uri.startsWith('minnex:')) return uriToTarget(`memex:${uri.slice('minnex:'.length)}`)
  return uriToTarget(uri)
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/(?<!\\)\[((?:[^\]\\]|\\.)*)\]\([^)\s]+\)/g, '$1')
    .replace(/\\(.)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim()
}

function normalizeSectionHeading(text: string): string {
  return stripInlineMarkdown(text).replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US')
}

// Walks a Note's Markdown outside fenced/inline code to capture every confirmed link's
// optional `?year=` query param and the `#`/`##`/`###` heading hierarchy it lives under.
export function parseMarkdownLinkMeta(markdown: string): ParsedMarkdownLinkMeta[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const links: ParsedMarkdownLinkMeta[] = []
  const headingStack: { level: 1 | 2 | 3; title: string }[] = []
  let inFence = false

  for (const rawLine of lines) {
    if (/^\s{0,3}```/.test(rawLine)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const headingMatch = /^(#{1,3})\s+(.*?)\s*#*\s*$/.exec(rawLine)
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3
      const title = stripInlineMarkdown(headingMatch[2])
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop()
      }
      if (title.length > 0) headingStack.push({ level, title })
    }
    const lineWithoutCode = rawLine.replace(/`[^`\n]*`/g, (segment) => ' '.repeat(segment.length))
    for (const match of lineWithoutCode.matchAll(MARKDOWN_LINK_PATTERN)) {
      const uri = match[2]
      const target = parseAnyNoteUri(uri)
      if (!target) continue
      const year = parseLinkYear(uri) ?? (target.kind === 'feature' ? target.year : undefined)
      const sectionPath = headingStack.map((entry) => entry.title)
      links.push({
        uri,
        label: match[1].replace(/\\(.)/g, '$1'),
        target,
        key: targetKey(target),
        ...(year !== undefined ? { year } : {}),
        section: sectionPath.at(-1) ?? null,
        sectionPath,
      })
    }
  }
  return links
}

// Summarizes every `#`/`##`/`###` section in a Note with how many mappable links lie under it
// (including its deeper subsections until the next heading of equal or higher level).
export function extractNoteSections(markdown: string, linkKinds?: ReadonlyMap<string, string>): NoteSectionSummary[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const sections: NoteSectionSummary[] = []
  const active: NoteSectionSummary[] = []
  let inFence = false

  for (const rawLine of lines) {
    if (/^\s{0,3}```/.test(rawLine)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const headingMatch = /^(#{1,3})\s+(.*?)\s*#*\s*$/.exec(rawLine)
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3
      const title = stripInlineMarkdown(headingMatch[2])
      while (active.length > 0 && active[active.length - 1].level >= level) active.pop()
      if (title.length > 0) {
        const entry: NoteSectionSummary = { title, level, linkCount: 0, mappableCount: 0 }
        sections.push(entry)
        active.push(entry)
      }
      continue
    }
    if (active.length === 0) continue
    const lineWithoutCode = rawLine.replace(/`[^`\n]*`/g, (segment) => ' '.repeat(segment.length))
    for (const match of lineWithoutCode.matchAll(MARKDOWN_LINK_PATTERN)) {
      const target = parseAnyNoteUri(match[2])
      if (!target) continue
      const key = targetKey(target)
      const entityKind = target.kind === 'entity' ? linkKinds?.get(key) : undefined
      const mappable = target.kind === 'reference'
        || target.kind === 'highlight'
        || target.kind === 'feature'
        || (target.kind === 'entity' && entityKind === 'place')
      for (const section of active) {
        section.linkCount += 1
        if (mappable) section.mappableCount += 1
      }
    }
  }
  return sections
}

function resolveLinkToSourceItem(link: ResolvedNoteLink, year?: number): SourceItem {
  const target = link.target
  const resolvedYear = typeof year === 'number' && Number.isSafeInteger(year)
    ? year
    : target.kind === 'feature' && typeof target.year === 'number' && Number.isSafeInteger(target.year)
      ? target.year
      : undefined
  if (target.kind === 'reference') {
    return {
      reference: { corpusId: target.corpusId, workId: target.workId, editionId: target.capturedFrom?.editionId ?? '', start: target.start, end: target.end, displayAddress: link.label },
      target,
      label: link.label,
      ...(resolvedYear !== undefined ? { year: resolvedYear } : {}),
    }
  }
  if (target.kind === 'highlight' && link.highlight) {
    const highlight = link.highlight
    return {
      reference: { corpusId: highlight.corpusId, workId: highlight.workId, editionId: highlight.editionId, start: highlight.canonicalStart, end: highlight.canonicalEnd, displayAddress: link.label },
      target,
      label: link.label,
      ...(resolvedYear !== undefined ? { year: resolvedYear } : {}),
    }
  }
  const item: SourceItem = { reference: null, target, label: link.label }
  if (link.entityKind) item.entityKind = link.entityKind
  if (resolvedYear !== undefined) item.year = resolvedYear
  return item
}

export function referenceItemsFromContext(context: NoteContext, options?: { section?: string }): SourceItem[] {
  const parsedLinks = parseMarkdownLinkMeta(context.note.markdown ?? '')
  // Match each inline link in context.links to its corresponding parsed Markdown occurrence in
  // document order, so repeated links retain their individual section and `?year=` override.
  const queuesByKey = new Map<string, ParsedMarkdownLinkMeta[]>()
  for (const parsed of parsedLinks) {
    const queue = queuesByKey.get(parsed.key)
    if (queue) queue.push(parsed)
    else queuesByKey.set(parsed.key, [parsed])
  }
  const wantedSection = options?.section ? normalizeSectionHeading(options.section) : null
  const items: SourceItem[] = []
  for (const link of context.links) {
    const key = targetKey(link.target)
    const meta = link.form === 'inline' ? queuesByKey.get(key)?.shift() : undefined
    if (wantedSection !== null) {
      const inSection = Boolean(meta?.sectionPath.some((heading) => normalizeSectionHeading(heading) === wantedSection))
      if (!inSection) continue
    }
    items.push(resolveLinkToSourceItem(link, meta?.year))
  }
  return items
}

export interface LoadNoteSourceOptions {
  signal?: AbortSignal
  section?: string
}

export async function loadNoteSource(noteId: string, options?: AbortSignal | LoadNoteSourceOptions): Promise<SourceList> {
  const parsed = parseNoteSourceId(noteId)
  const signal = options && typeof options === 'object' && 'aborted' in options ? options : options?.signal
  const section = options && typeof options === 'object' && !('aborted' in options) ? options.section ?? parsed.section : parsed.section
  const context = await fetchNoteContext(parsed.noteId, { signal })
  const items = referenceItemsFromContext(context, section ? { section } : undefined)
  const baseTitle = context.note.title || 'Untitled note'
  return {
    source: section ? encodeNoteSectionSource(parsed.noteId, section) : { kind: 'note', noteId: parsed.noteId },
    title: section ? `${baseTitle} · ${section}` : baseTitle,
    orderLabel: 'Note order',
    items,
    total: items.length,
  }
}

export async function loadFolderSource(folderId: string, signal?: AbortSignal): Promise<SourceList> {
  const [{ collections }, { notes }] = await Promise.all([fetchCollections(), fetchNotes({ signal })])
  const folder = collections.find((collection) => collection.id === folderId)
  // Include notes in this folder and any child sub-folders, matching NotesWorkspace's shelf.
  const folderIds = new Set([
    folderId,
    ...collections.filter((collection) => collection.parentId === folderId && !collection.archived).map((collection) => collection.id),
  ])
  // The folder's listed order: last changed first, as the Notes list shows it by default.
  const folderNotes = notes
    .filter((note) => note.collectionId !== null && folderIds.has(note.collectionId) && !note.archived)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  const contexts = await Promise.all(folderNotes.map((note) => fetchNoteContext(note.id, { signal })))
  const items = contexts.flatMap((context) => referenceItemsFromContext(context))
  return {
    source: { kind: 'folder', folderId },
    title: folder?.title ?? 'Folder',
    orderLabel: 'Folder order',
    items: items.slice(0, SOURCE_ITEM_LIMIT),
    total: items.length,
  }
}

async function loadSearchSource(query: string, signal?: AbortSignal): Promise<SourceList> {
  // Passages only, so every loaded item is readable and the total counts passages.
  const response = await search({ text: query, kind: 'passages', limit: SOURCE_ITEM_LIMIT }, { signal })
  const seen = new Set<string>()
  const items: SourceItem[] = []
  for (const result of response.results) {
    const corpusId = result.reference?.corpusId ?? result.corpusId
    const address = result.reference?.start ?? result.address
    if (!corpusId || !address) continue
    const key = `${corpusId}|${address}`
    if (seen.has(key)) continue
    seen.add(key)
    const label = result.reference?.displayAddress ?? result.displayAddress ?? address
    items.push({
      reference: result.reference ?? { corpusId, workId: result.workId ?? corpusId, editionId: result.editionId ?? '', start: address, end: address, displayAddress: label },
      label,
    })
  }
  return { source: { kind: 'search', query }, title: `Search: ${query}`, orderLabel: 'Result order', items, total: Math.max(items.length, response.total) }
}

async function loadEntitySource(entityId: string, signal?: AbortSignal): Promise<SourceList> {
  const passages = await fetchEntityPassages(entityId, { signal })
  const references = [...passages.references]
  // Reading order, whatever order the source data listed name forms in.
  if (references.every((reference) => isReadingOrderSortable(reference.address))) {
    references.sort((left, right) => compareReadingOrder(left.address, right.address))
  }
  const { corpusId, workId } = passages.entity
  const items = references.map((reference): SourceItem => ({
    reference: { corpusId, workId, editionId: '', start: reference.address, end: reference.address, displayAddress: reference.displayAddress },
    label: reference.displayAddress,
  }))
  return { source: { kind: 'entity', entityId }, title: passages.entity.label, orderLabel: 'Reading order', items, total: passages.counts.references }
}

function passageSource(corpusId: string, address: string): SourceList {
  // The reader-facing form of the address ("Genesis 2:14"), never the raw "GEN.2.14".
  const tail = address.split(':').pop() ?? address
  const label = friendlyReferenceLabel(address, tail)
  return {
    source: { kind: 'passage', corpusId, address },
    title: label,
    orderLabel: 'Reading order',
    items: [{ reference: { corpusId, workId: workIdOfAddress(corpusId, address), editionId: '', start: address, end: address, displayAddress: label }, label }],
    total: 1,
  }
}

export async function loadSourceList(source: SourceRef, options?: { signal?: AbortSignal }): Promise<SourceList> {
  switch (source.kind) {
    case 'note':
      return loadNoteSource(source.noteId, options?.signal)
    case 'folder':
      return loadFolderSource(source.folderId, options?.signal)
    case 'search':
      return loadSearchSource(source.query, options?.signal)
    case 'entity':
      return loadEntitySource(source.entityId, options?.signal)
    case 'passage':
      return passageSource(source.corpusId, source.address)
  }
}

// The passages of a source, in order: what Reading steps through. `item` in a reading route
// counts these, never the non-passage items.
export function readableItems(list: SourceList): readonly (SourceItem & { reference: Reference })[] {
  return list.items.filter((item): item is SourceItem & { reference: Reference } => item.reference !== null)
}
