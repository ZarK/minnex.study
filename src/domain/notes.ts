// Note-centered study contracts (docs/M6-notes-links-and-highlights.md). A Note is the one
// durable document a reader authors. What used to be a Study List is a view over a Note's
// links, never a second object. These types are also the wire contract of the
// /api/library/notebook routes (server/notes/notes-store.mjs).
import { workIdOfAddress } from './corpus'

export const NOTE_FORMAT = 'memex-study-note'

// --- typed link targets ----------------------------------------------------------------

// A passage link is edition-agnostic: corpus + address range is its whole identity. The
// edition it was captured from is provenance and never forces later reading into it. `start`
// is the canonical address the corpus adapter produced (a range stays one opaque address);
// `end` is the last unit of a multi-unit selection, equal to `start` otherwise.
export interface ReferenceTarget {
  kind: 'reference'
  corpusId: string
  workId: string
  start: string
  end: string
  capturedFrom?: { editionId: string }
}

// A thing drawn on the world map rather than named in a book: a realm, a city, an
// archaeological find, a landscape. Its identity is the Wikidata QID when the map data has
// one, otherwise the map pack's own id. The label and the year it was captured at travel
// with the link, so a link stays readable when its map pack is not installed, and the year
// is a known time for Time order.
export const FEATURE_KINDS = ['realm', 'city', 'find', 'landscape'] as const
export type FeatureKind = typeof FEATURE_KINDS[number]

export interface FeatureTarget {
  kind: 'feature'
  featureKind: FeatureKind
  featureId: string
  label: string
  year?: number
}

export type NoteTarget =
  | ReferenceTarget
  | { kind: 'highlight'; highlightId: string }
  | { kind: 'note'; noteId: string }
  // A person, place, group, event, period, or work from the installed connections data.
  | { kind: 'entity'; entityId: string }
  | FeatureTarget

export type NoteTargetKind = NoteTarget['kind']

export function targetKey(target: NoteTarget): string {
  switch (target.kind) {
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
  }
}

// The `memex:` destination of an inline Markdown link. Mirrors server/notes/note-format.mjs.
export function targetToUri(target: NoteTarget): string {
  const part = encodeURIComponent
  switch (target.kind) {
    case 'reference': {
      const query = new URLSearchParams()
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
  }
}

export function uriToTarget(uri: string): NoteTarget | null {
  if (!uri.startsWith('memex:')) return null
  const [path, query = ''] = uri.slice('memex:'.length).split('?', 2)
  let segments: string[]
  try {
    segments = path.split('/').map((segment) => decodeURIComponent(segment))
  } catch {
    return null
  }
  const [kind, ...rest] = segments
  if (rest.some((segment) => segment.length === 0)) return null
  if (kind === 'reference' && rest.length === 3) {
    const target: ReferenceTarget = { kind, corpusId: rest[0], workId: workIdOfAddress(rest[0], rest[1]), start: rest[1], end: rest[2] }
    const from = new URLSearchParams(query).get('from')
    if (from) target.capturedFrom = { editionId: from }
    return target
  }
  if (kind === 'highlight' && rest.length === 1) return { kind, highlightId: rest[0] }
  if (kind === 'note' && rest.length === 1) return { kind, noteId: rest[0] }
  if (kind === 'entity' && rest.length === 1) return { kind, entityId: rest[0] }
  if (kind === 'feature' && rest.length === 2 && (FEATURE_KINDS as readonly string[]).includes(rest[0])) {
    const params = new URLSearchParams(query)
    const label = params.get('label')
    if (!label) return null
    const target: FeatureTarget = { kind, featureKind: rest[0] as FeatureKind, featureId: rest[1], label }
    const year = params.get('year')
    if (year !== null && Number.isInteger(Number(year))) target.year = Number(year)
    return target
  }
  return null
}

// --- capture: appending lines to a note -------------------------------------------------

// One line a capture writes into a Note's text. A passage, person, place, or map object is
// written as a bullet with its link chip; a highlight is written as a quote followed by its
// chip. The label is the text the chip shows.
export interface AppendNoteItem {
  target: NoteTarget
  label: string
  // A highlight's exact words, written as a quote line above its chip.
  quote?: string
}

// POST /api/library/notebook/notes/:id/append. The server writes an optional short heading
// line and then one line per item at the end of the Note's text, in order, atomically. With
// `baseUpdatedAt`, a newer saved version answers 409 with the current document and nothing is
// written. Answers `{ note: NoteDocument }`.
export interface AppendNoteRequest {
  items: readonly AppendNoteItem[]
  // A set captured at once ("Eden — search results"); written as one heading line.
  heading?: string
  baseUpdatedAt?: string
}

// --- notes and collections -------------------------------------------------------------

export type NoteOrigin =
  | { kind: 'blank' }
  | { kind: 'search'; query: string; behavior: 'snapshot'; capturedAt: string; resultCount: number }
  | { kind: 'context'; surface: 'reading' | 'atlas' | 'connections' | 'search' | 'library' | 'notes'; capturedAt: string }

export type CollectedLinkOrigin =
  | { kind: 'authored' }
  | { kind: 'selection' }
  | { kind: 'search'; query: string; capturedAt: string }
  | { kind: 'highlight'; highlightId: string }

// A link with no place in the prose. Stored in the Note's front matter, in the reader's order.
export interface CollectedNoteLink {
  id: string
  target: NoteTarget
  // The label shown when the link was made; keeps the link understandable when its target
  // is no longer installed.
  label: string
  annotation?: string
  origin: CollectedLinkOrigin
  createdAt: string
}

export interface NoteDocument {
  id: string
  format: typeof NOTE_FORMAT
  version: 2
  title: string
  markdown: string
  collectionId: string | null
  tags: readonly string[]
  pinned: boolean
  archived: boolean
  origin: NoteOrigin | null
  links: readonly CollectedNoteLink[]
  createdAt: string
  updatedAt: string
}

export interface NoteSummary {
  id: string
  title: string
  excerpt: string
  collectionId: string | null
  tags: readonly string[]
  pinned: boolean
  archived: boolean
  linkCount: number
  createdAt: string
  updatedAt: string
}

export interface NoteCollection {
  id: string
  title: string
  parentId: string | null
  sortKey: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

// What a client may change on a Note. `baseUpdatedAt` guards against overwriting a newer
// save; a mismatch answers 409 with the current document and nothing is written.
export interface NotePatch {
  title?: string
  markdown?: string
  collectionId?: string | null
  tags?: readonly string[]
  pinned?: boolean
  archived?: boolean
  baseUpdatedAt?: string
}

// --- a note's links, resolved ----------------------------------------------------------

export type LinkAvailability = 'available' | 'unavailable'

// One explicit link of a Note, inline or collected, with everything a row needs to render.
export interface ResolvedNoteLink {
  // Collected links carry their stored id; inline links use `inline:<first position>`.
  id: string
  form: 'inline' | 'collected'
  target: NoteTarget
  label: string
  // Scope and source context for the row: a corpus label, "Note", a Highlighter name.
  detail: string
  availability: LinkAvailability
  // Why an unavailable target cannot open, in reader language.
  unavailableReason?: string
  annotation?: string
  // Present for entity targets: the node kind, for the row icon.
  entityKind?: string
  // Present for reference targets: how many installed editions can show it.
  editionCount?: number
  // Present for highlight targets.
  highlight?: CorpusHighlight
}

export interface NoteBacklink {
  noteId: string
  title: string
  form: 'inline' | 'collected'
}

export interface NoteContext {
  note: NoteDocument
  links: readonly ResolvedNoteLink[]
  backlinks: readonly NoteBacklink[]
  // Marks made with a Highlighter inside the Note's own text.
  noteMarks: readonly { highlighterId: string; text: string }[]
}

// --- highlighters and highlights -------------------------------------------------------

// The curated appearances a Highlighter may wear. Each maps to one set of --highlighter-*
// values in src/styles.css; label and appearance are independent.
export const HIGHLIGHTER_APPEARANCES = ['amber', 'moss', 'sky', 'clay', 'rose', 'plum'] as const
export type HighlighterAppearance = typeof HIGHLIGHTER_APPEARANCES[number]

export interface Highlighter {
  id: string
  label: string
  appearanceId: HighlighterAppearance
  sortKey: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface HighlightPosition {
  address: string
  // Unicode code points into the unit's normalized text; an end offset is exclusive.
  codePointOffset: number
}

export type HighlightStatus = 'resolved' | 'edition-unavailable' | 'needs-review'

export interface CorpusHighlight {
  id: string
  highlighterId: string
  corpusId: string
  workId: string
  editionId: string
  editionVersion: string
  canonicalStart: string
  canonicalEnd: string
  start: HighlightPosition
  end: HighlightPosition
  quote: { exact: string; prefix: string; suffix: string }
  textFingerprint: string
  // Every unit address the Highlight covers, in order. Lets another edition show a
  // verse-level "highlighted in …" indicator without ever painting character offsets.
  coveredAddresses: readonly string[]
  status: HighlightStatus
  // How many Notes link this exact Highlight (derived, never stored).
  linkedNoteCount: number
  // Where it starts and ends, named as Reading names them ("Chapter 49, paragraph 3"), when
  // asked for (fetchHighlights labels).
  startLabel?: string
  endLabel?: string
  createdAt: string
  updatedAt: string
}

export interface HighlightSelection {
  corpusId: string
  editionId: string
  highlighterId: string
  start: HighlightPosition
  end: HighlightPosition
}

export const HIGHLIGHT_MAX_CODE_POINTS = 10_000
export const HIGHLIGHT_MAX_UNITS = 100

// --- the universal link picker ---------------------------------------------------------

export type LinkSuggestionGroup = 'passages' | 'highlights' | 'notes' | 'people' | 'places' | 'more'

export interface LinkSuggestion {
  target: NoteTarget
  group: LinkSuggestionGroup
  label: string
  // Corpus, work, or collection context that tells same-named results apart.
  detail: string
  entityKind?: string
  editionCount?: number
  // How many Notes already link this target.
  linkedNoteCount: number
}

export interface LinkSuggestResponse {
  query: string
  suggestions: readonly LinkSuggestion[]
  // True while the installed connections data is still being prepared, so "no results"
  // is not mistaken for "does not exist".
  indexing: boolean
}
