// The portable Note file format and the `memex:` link grammar
// (docs/M6-notes-links-and-highlights.md: Note document, Note links).
//
// A Note is one CommonMark file with a front-matter block whose every line is `key: <JSON>`,
// the same dependency-free convention server/library-store.mjs uses for its note files. Inline
// links live in the body as ordinary Markdown links with a `memex:` destination, so the body
// stays readable anywhere; collected links (links with no prose anchor) live in front matter.
// Unknown front-matter keys survive every read/write round trip.
//
// src/domain/notes.ts mirrors the link grammar for the client, which cannot import this
// Node-side module; tests/notes-format.test.mjs holds the two copies together.

import { workIdOfAddress } from '../corpus/work-address.mjs'

export const NOTE_FORMAT = 'memex-study-note'
export const NOTE_VERSION = 2

const KNOWN_KEYS = ['id', 'format', 'version', 'title', 'collectionId', 'tags', 'pinned', 'archived', 'origin', 'createdAt', 'updatedAt', 'links']

export function parseNoteFile(text) {
  const normalized = text.replace(/\r\n?/gu, '\n')
  const match = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/u.exec(normalized)
  if (!match) return { frontMatter: {}, body: normalized }
  const frontMatter = {}
  for (const line of match[1].split('\n')) {
    const separatorIndex = line.indexOf(':')
    if (separatorIndex === -1) continue
    const key = line.slice(0, separatorIndex).trim()
    const rawValue = line.slice(separatorIndex + 1).trim()
    if (key.length === 0 || rawValue.length === 0) continue
    try {
      frontMatter[key] = JSON.parse(rawValue)
    } catch {
      frontMatter[key] = rawValue
    }
  }
  return { frontMatter, body: match[2] }
}

// Known keys are written first in a fixed order so files diff cleanly; every other key the
// file carried follows untouched.
export function renderNoteFile(frontMatter, body) {
  const lines = ['---']
  for (const key of KNOWN_KEYS) {
    if (frontMatter[key] !== undefined) lines.push(`${key}: ${JSON.stringify(frontMatter[key])}`)
  }
  for (const [key, value] of Object.entries(frontMatter)) {
    if (!KNOWN_KEYS.includes(key) && value !== undefined) lines.push(`${key}: ${JSON.stringify(value)}`)
  }
  lines.push('---', '')
  return `${lines.join('\n')}\n${body}`
}

// --- typed targets -----------------------------------------------------------------------

export const FEATURE_KINDS = new Set(['realm', 'city', 'find', 'landscape'])
export const TARGET_KINDS = new Set(['reference', 'highlight', 'note', 'entity', 'feature'])

// A canonical reference never carries an edition in its identity; `capturedFrom` is
// provenance only and is deliberately left out of the key.
export function targetKey(target) {
  switch (target?.kind) {
    case 'reference':
      return `reference|${target.corpusId}|${target.start}|${target.end}`
    case 'highlight':
      return `highlight|${target.highlightId}`
    case 'note':
      return `note|${target.noteId}`
    case 'entity':
      return `entity|${target.entityId}`
    case 'feature':
      return `feature|${target.featureKind}|${target.featureId}|${target.year ?? ''}`
    default:
      return null
  }
}

export function isValidTarget(target) {
  if (!target || typeof target !== 'object' || !TARGET_KINDS.has(target.kind)) return false
  const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512
  if (target.kind === 'reference') {
    if (!text(target.corpusId) || !text(target.workId) || !text(target.start) || !text(target.end)) return false
    if (target.workId !== workIdOfAddress(target.corpusId, target.start)) return false
    if (target.capturedFrom !== undefined && !text(target.capturedFrom?.editionId)) return false
    return true
  }
  if (target.kind === 'highlight') return text(target.highlightId)
  if (target.kind === 'note') return text(target.noteId)
  if (target.kind === 'entity') return text(target.entityId)
  return FEATURE_KINDS.has(target.featureKind)
    && text(target.featureId)
    && text(target.label)
    && (target.year === undefined || Number.isInteger(target.year))
}

export function targetToUri(target) {
  const part = encodeURIComponent
  switch (target.kind) {
    case 'reference': {
      const query = new URLSearchParams()
      // A corpus of one Work needs no second name for it; every older link reads the same way.
      if (target.workId !== target.corpusId) query.set('work', target.workId)
      if (target.capturedFrom?.editionId) query.set('from', target.capturedFrom.editionId)
      const suffix = query.size > 0 ? `?${query.toString()}` : ''
      return `memex:reference/${part(target.corpusId)}/${part(target.start)}/${part(target.end)}${suffix}`
    }
    case 'highlight':
      return `memex:highlight/${part(target.highlightId)}`
    case 'note':
      return `memex:note/${part(target.noteId)}`
    case 'entity':
      return `memex:entity/${part(target.entityId)}`
    case 'feature': {
      const query = new URLSearchParams()
      query.set('label', target.label)
      if (typeof target.year === 'number') query.set('year', String(target.year))
      return `memex:feature/${part(target.featureKind)}/${part(target.featureId)}?${query.toString()}`
    }
    default:
      return null
  }
}

// Returns null for anything that is not a well-formed internal target; the caller then treats
// the link as ordinary text rather than guessing. Accepts both `minnex:` and legacy `memex:` URIs.
export function uriToTarget(uri) {
  if (typeof uri !== 'string') return null
  const prefixLength = uri.startsWith('minnex:') ? 'minnex:'.length : uri.startsWith('memex:') ? 'memex:'.length : 0
  if (prefixLength === 0) return null
  const [path, query = ''] = uri.slice(prefixLength).split('?', 2)
  let segments
  try {
    segments = path.split('/').map((segment) => decodeURIComponent(segment))
  } catch {
    return null
  }
  const [kind, ...rest] = segments
  let target = null
  if (kind === 'reference' && rest.length === 3) {
    const params = new URLSearchParams(query)
    target = { kind, corpusId: rest[0], workId: workIdOfAddress(rest[0], rest[1]), start: rest[1], end: rest[2] }
    const from = params.get('from')
    if (from) target.capturedFrom = { editionId: from }
  } else if (kind === 'highlight' && rest.length === 1) target = { kind, highlightId: rest[0] }
  else if (kind === 'note' && rest.length === 1) target = { kind, noteId: rest[0] }
  else if (kind === 'entity' && rest.length === 1) target = { kind, entityId: rest[0] }
  else if (kind === 'feature' && rest.length === 2 && FEATURE_KINDS.has(rest[0])) {
    const params = new URLSearchParams(query)
    const label = params.get('label')
    if (!label) return null
    target = { kind, featureKind: rest[0], featureId: rest[1], label }
    const year = params.get('year')
    if (year !== null && Number.isInteger(Number(year))) target.year = Number(year)
  }
  return target && isValidTarget(target) ? target : null
}

// Captures are ordinary Markdown, so the Note stays useful outside the application. This
// writer is also used by migration when older collected links move into the Note body.
export function renderNoteAppend({ items, heading } = {}) {
  const lines = []
  if (heading) lines.push(`**${escapeMarkdownText(singleLine(heading))}**`)
  for (const item of items ?? []) {
    if (item.quote !== undefined) {
      for (const line of item.quote.replace(/\r\n?/gu, '\n').split('\n')) lines.push(`> ${line}`)
    }
    lines.push(`- [${escapeLinkLabel(singleLine(item.label))}](${targetToUri(item.target)})`)
  }
  return lines.join('\n')
}

// A capture of plain link lines right after a bulleted list continues that list, so a Note
// that collects passage after passage keeps one list instead of a run of one-line lists.
// Anything else (a heading, a quote, prose before it) starts its own block after a blank line.
export function appendNoteMarkdown(markdown, input) {
  const block = renderNoteAppend(input)
  const existing = markdown.replace(/\n(?:[ \t]*\n)*[ \t]*$/u, '')
  if (!existing) return block
  return `${existing}${block.startsWith('- ') && endsWithBulletItem(existing) ? '\n' : '\n\n'}${block}`
}

// True when the text's last line is a "- " list item outside a code fence.
function endsWithBulletItem(markdown) {
  const lines = markdown.split('\n')
  const fences = lines.filter((line) => /^[ \t]{0,3}```/u.test(line)).length
  return fences % 2 === 0 && /^[ \t]{0,3}-[ \t]+\S/u.test(lines.at(-1) ?? '')
}

function singleLine(value) {
  return String(value).replace(/\r\n?|\n/gu, ' ')
}

function escapeLinkLabel(value) {
  return value.replace(/[\\\[\]]/gu, '\\$&')
}

function escapeMarkdownText(value) {
  return value.replace(/[\\`*_[\]{}<>#+.!|~-]/gu, '\\$&')
}

// Every confirmed inline link in a body, in first-occurrence order. The label is the visible
// text the user may have edited; the destination alone is the identity. Links inside fenced or
// inline code are text, not links, and an opening bracket that is itself escaped is prose the
// reader typed, never the start of a link.
const INLINE_LINK_PATTERN = /(?<!\\)\[((?:[^\]\\]|\\.)*)\]\(((?:minnex|memex):[^)\s]+)\)/gu

export function extractInlineLinks(body) {
  const links = []
  const withoutCode = body.replace(/```[\s\S]*?```/gu, (block) => ' '.repeat(block.length)).replace(/`[^`\n]*`/gu, (code) => ' '.repeat(code.length))
  for (const match of withoutCode.matchAll(INLINE_LINK_PATTERN)) {
    const target = uriToTarget(match[2])
    if (!target) continue
    links.push({ target, label: match[1].replace(/\\(.)/gu, '$1'), position: match.index })
  }
  return links
}

// Note-text Highlighter marks: `<mark data-highlighter="ID">text</mark>`, a CommonMark-legal
// inline HTML construct, so a plain Markdown reader still shows the words.
const NOTE_MARK_PATTERN = /<mark data-highlighter="([0-9A-HJKMNP-TV-Z]{26})">([\s\S]*?)<\/mark>/gu

export function extractNoteMarks(body) {
  const marks = []
  for (const match of body.matchAll(NOTE_MARK_PATTERN)) {
    marks.push({ highlighterId: match[1], text: match[2].replace(/<[^>]+>/gu, ''), position: match.index })
  }
  return marks
}

export function excerptOf(body, length = 160) {
  const plain = body
    .replace(/```[\s\S]*?```/gu, ' ')
    .replace(/<[^>]+>/gu, '')
    .replace(/(?<!\\)\[((?:[^\]\\]|\\.)*)\]\([^)]*\)/gu, '$1')
    .replace(/\\([[\]])/gu, '$1')
    .replace(/^[#>\-*+\d.\s]+/gmu, '')
    .replace(/[*_`]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  return plain.length > length ? `${plain.slice(0, length - 1).trimEnd()}…` : plain
}
