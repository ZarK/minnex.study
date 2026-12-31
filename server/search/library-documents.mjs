// The text a reader's own writing is searched by, and the small naming rules search shares
// with the rest of the server. Kept apart from search-service.mjs so each rule is a plain
// function with its own tests.

import { createHash } from 'node:crypto'

import { tokenize } from './tokenize.mjs'

/**
 * A Note body as the words a reader sees: every link reduced to its visible label (a
 * `[Genesis 2:14](memex:reference/...)` chip is searched and shown as "Genesis 2:14"),
 * highlighter marks and other inline HTML reduced to their text, Markdown escapes and line
 * markers (headings, quotes, bullets, numbered items) removed, and whitespace collapsed so a
 * snippet reads as one line.
 */
export function noteSearchText(markdown) {
  if (typeof markdown !== 'string' || markdown.length === 0) return ''
  return markdown
    .replace(/\r\n?/gu, '\n')
    // Fence lines only; the code inside a fence is still the reader's text.
    .replace(/^[ \t]*(?:```|~~~).*$/gmu, ' ')
    .replace(/<[^>\n]+>/gu, '')
    // Links and images keep their label: [label](destination) and ![alt](source).
    .replace(/(?<!\\)!?\[((?:[^\]\\]|\\.)*)\]\((?:[^()\s]|\([^()\s]*\))*\)/gu, '$1')
    .replace(/^[ \t]*(?:>[ \t]?|#{1,6}[ \t]+|[-*+][ \t]+|\d{1,9}[.)][ \t]+)+/gmu, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/gu, '$1')
    .replace(/\*\*|__|~~|[*`]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * The words of a title in their searchable form (accents folded, lowercase, punctuation
 * dropped), joined by single spaces: "d’Artagnan" and "D'Artagnan" both become "d artagnan".
 * Two titles that read the same to a reader compare equal.
 */
export function titleKey(text) {
  return tokenize(typeof text === 'string' ? text : '').map((entry) => entry.token).join(' ')
}

// Bounds the sanitized filename of a per-verse Reading note, exactly as
// server/library-store.mjs's referenceNoteKey does.
const REFERENCE_KEY_MAX_LENGTH = 120

/**
 * The on-disk key of a per-verse Reading note saved before Notes existed
 * (library/notes/ref-<key>.md), computed from a canonical address with the same rule
 * server/library-store.mjs's private referenceNoteKey uses (lowercase; every run of characters
 * outside [a-z0-9.-] becomes one "-"; long keys end in a content hash). The key is lossy, so
 * search never reverses it: it computes the key of every installed passage and accepts a
 * legacy note only when exactly one passage produces its key.
 */
export function legacyReferenceKey(canonicalAddress) {
  if (typeof canonicalAddress !== 'string' || canonicalAddress.trim().length === 0) return null
  const sanitized = canonicalAddress.toLowerCase().replaceAll(/[^a-z0-9.-]+/g, '-').replaceAll(/^-+|-+$/g, '')
  if (sanitized.length === 0) return null
  if (sanitized.length <= REFERENCE_KEY_MAX_LENGTH) return sanitized
  const digest = createHash('sha256').update(canonicalAddress).digest('hex').slice(0, 16)
  return `${sanitized.slice(0, REFERENCE_KEY_MAX_LENGTH - digest.length - 1)}-${digest}`
}

// The reader's word for each kind of name in the books, matching the client's object card
// (src/components/objects/object-card-model.ts OBJECT_KIND_LABELS).
const ENTITY_KIND_LABELS = {
  person: 'Person',
  place: 'Place',
  group: 'Group',
  event: 'Event',
  object: 'Object',
  concept: 'Concept',
  work: 'Work',
  passage: 'Passage',
  period: 'Period',
}

/** "Place · 12 passages", "Person · 1 passage", or just "Place" before the count is known. */
export function entityDetail(entityKind, passageCount) {
  const kindLabel = ENTITY_KIND_LABELS[entityKind] ?? 'Name'
  if (!Number.isInteger(passageCount) || passageCount <= 0) return kindLabel
  const count = `${passageCount.toLocaleString('en-US')} ${passageCount === 1 ? 'passage' : 'passages'}`
  return `${kindLabel} · ${count}`
}
