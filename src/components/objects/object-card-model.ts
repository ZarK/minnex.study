// The words and rules behind the one object card: the meta line, family in words, the
// connection lists, the passage grouping, and which sections show. Everything here is pure and
// free of React so tests/object-card.test.mjs can import it directly under Node's type
// stripping (only erasable TypeScript syntax may appear in this file).
//
// Nothing here invents a fact. Every phrase is a reading of an explicit relationship, a
// sourced date span, or a count of the passages a book really has.

import type { EntityEra, GraphEdge, NodeKind } from '../../domain/graph'
import { compareReadingOrder, friendlyReferenceLabel, isReadingOrderSortable, referenceBookLabel } from '../study/address-display'

// --- numbers and lists --------------------------------------------------------------------

export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : plural}`
}

// "Terah", "Ishmael and Isaac", "Ishmael, Isaac and Zimran", "Ishmael, Isaac, Zimran and 5
// others". Past the limit the rest are counted rather than dropped silently.
export function joinNames(names: readonly string[], limit = 3): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length <= limit) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const rest = names.length - limit
  return `${names.slice(0, limit).join(', ')} and ${rest.toLocaleString('en-US')} ${rest === 1 ? 'other' : 'others'}`
}

function capitalize(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text
}

// The name part of an id for someone outside the loaded connections
// ("bible:tipnr:Mary@Act.12.12" → "Mary"): opening it shows the real record and its real name.
export function entityNameFromId(id: string): string {
  const tail = (id.split(':').pop() ?? id).split('@')[0].replace(/[_-]+/g, ' ').trim()
  return tail ? capitalize(tail) : id
}

// --- kinds and time ----------------------------------------------------------------------

export const OBJECT_KIND_LABELS: Readonly<Record<NodeKind, string>> = {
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

// Internal astronomical years (0 = 1 BCE) as reader years.
function readerYear(year: number): { value: number; era: 'BCE' | 'CE' } {
  return year <= 0 ? { value: 1 - year, era: 'BCE' } : { value: year, era: 'CE' }
}

// "about 2000–1700 BCE", "about 5 BCE–100 CE", "about 1050 BCE". The spans these come from
// are conventional and approximate by construction, so the wording always says "about".
export function approximateSpan(startYear: number | undefined, endYear: number | undefined): string | null {
  const start = Number.isInteger(startYear) ? startYear as number : null
  const end = Number.isInteger(endYear) ? endYear as number : null
  if (start === null && end === null) return null
  if (start === null || end === null || start === end) {
    const only = readerYear((start ?? end) as number)
    return `about ${only.value} ${only.era}`
  }
  const from = readerYear(Math.min(start, end))
  const to = readerYear(Math.max(start, end))
  if (from.era === to.era) return `about ${from.value}–${to.value} ${to.era}`
  return `about ${from.value} ${from.era}–${to.value} ${to.era}`
}

// An era as the meta line says it: the source's own span words ("c. 2000-1700 BCE
// (traditional)") read as "about 2000–1700 BCE". The qualifier in brackets stays in Key facts
// and Sources & details; a debated span also gets the Debated badge. Falls back to the
// era's years when its label is not a span.
export function eraSpanWords(era: EntityEra): string | null {
  const words = era.timeLabel.replace(/\s*\([^)]*\)\s*$/, '').trim()
  const span = /^c\.\s*(\d[\d,]*(?:\s*(?:BCE|CE))?)\s*[-–]\s*(\d[\d,]*\s*(?:BCE|CE))$/i.exec(words)
  if (span) return `about ${span[1].trim()}–${span[2].trim()}`
  const single = /^c\.\s*(\d[\d,]*\s*(?:BCE|CE))$/i.exec(words)
  if (single) return `about ${single[1].trim()}`
  return approximateSpan(era.startYear, era.endYear)
}

// The installed era tables mark contested spans in their own words ("dating disputed").
export function eraIsDebated(era: EntityEra | undefined): boolean {
  return Boolean(era && /disputed|debated/i.test(era.timeLabel))
}

export interface EntityMetaInput {
  kind: NodeKind
  bookLabel?: string | null
  era?: EntityEra
  // A sourced date label for anything without a narrative era (a place's known span).
  timeLabel?: string | null
  passageCount: number
  firstPassageLabel?: string | null
}

// The one meta line: kind · book · time · count.
// "Person · Bible · lived about 2000–1700 BCE · 299 passages, first in Genesis 11:26"
export function entityMetaParts(input: EntityMetaInput): string[] {
  const parts: string[] = [OBJECT_KIND_LABELS[input.kind] ?? 'Name']
  if (input.bookLabel) parts.push(input.bookLabel)
  const span = input.era ? eraSpanWords(input.era) : null
  if (span) parts.push(input.kind === 'person' ? `lived ${span}` : span)
  else if (input.timeLabel) parts.push(input.timeLabel)
  if (input.passageCount > 0) {
    const count = countLabel(input.passageCount, 'passage')
    parts.push(input.firstPassageLabel ? `${count}, first in ${input.firstPassageLabel}` : count)
  }
  return parts
}

export function yourNotesLabel(count: number): string {
  return `${count.toLocaleString('en-US')} of your notes`
}

// --- relationships in words --------------------------------------------------------------

export type Gender = 'female' | 'male' | null

// Only an explicit source category says whether someone is a man or a woman (the Bible's
// name index types people Male or Female). Anything else keeps the neutral words.
export function genderOf(category: string | undefined): Gender {
  const value = (category ?? '').trim().toLowerCase()
  if (value === 'male') return 'male'
  if (value === 'female') return 'female'
  return null
}

interface Worded {
  neutral: string
  male?: string
  female?: string
  // Lower comes first: parents, partners, siblings, children, then wider family, then others.
  rank: number
}

interface KindWords {
  // The phrase for the person at the edge's `from` end ("from parent-of to": Parent of).
  from: Worded
  // The phrase for the person at the `to` end (Child of).
  to: Worded
  family: boolean
}

const parent: Worded = { neutral: 'Parent of', male: 'Father of', female: 'Mother of', rank: 4 }
const child: Worded = { neutral: 'Child of', male: 'Son of', female: 'Daughter of', rank: 1 }
const partner: Worded = { neutral: 'Partner of', male: 'Husband of', female: 'Wife of', rank: 2 }
const sibling: Worded = { neutral: 'Sibling of', male: 'Brother of', female: 'Sister of', rank: 3 }
const relative: Worded = { neutral: 'Relative of', rank: 5 }
const descendant: Worded = { neutral: 'Descendant of', rank: 6 }
const ancestor: Worded = { neutral: 'Ancestor of', rank: 7 }
const memberOf: Worded = { neutral: 'Member of', rank: 10 }
const includes: Worded = { neutral: 'Includes', rank: 11 }
const partOf: Worded = { neutral: 'Part of', rank: 12 }
const contains: Worded = { neutral: 'Includes', rank: 13 }
const words = (neutral: string, rank: number): Worded => ({ neutral, rank })

// Every concrete relationship kind the books use (server/graph/relationship-kinds.mjs), read
// from either end. A kind not listed here still reads honestly through its own label.
const KIND_WORDS: Readonly<Record<string, KindWords>> = {
  'parent-of': { from: parent, to: child, family: true },
  'child-of': { from: child, to: parent, family: true },
  'partner-of': { from: partner, to: partner, family: true },
  'sibling-of': { from: sibling, to: sibling, family: true },
  'kin-of': { from: relative, to: relative, family: true },
  'descended-from': { from: descendant, to: ancestor, family: true },
  'ancestor-of': { from: ancestor, to: descendant, family: true },
  'member-of': { from: memberOf, to: includes, family: false },
  'has-member': { from: includes, to: memberOf, family: false },
  'tribe-of': { from: memberOf, to: includes, family: false },
  'part-of': { from: partOf, to: contains, family: false },
  'contains': { from: contains, to: partOf, family: false },
  'rules': { from: words('Ruler of', 14), to: words('Ruled by', 14), family: false },
  'founder-of': { from: words('Founder of', 15), to: words('Founded by', 15), family: false },
  'succeeds': { from: words('Successor of', 16), to: words('Succeeded by', 16), family: false },
  'succeeded-by': { from: words('Succeeded by', 16), to: words('Successor of', 16), family: false },
  'serves': { from: words('Serves', 17), to: words('Served by', 17), family: false },
  'commands': { from: words('Commands', 17), to: words('Commanded by', 17), family: false },
  'ally-of': { from: words('Ally of', 18), to: words('Ally of', 18), family: false },
  'opposes': { from: words('Opponent of', 18), to: words('Opponent of', 18), family: false },
  'guest-of': { from: words('Guest of', 19), to: words('Host of', 19), family: false },
  'host-of': { from: words('Host of', 19), to: words('Guest of', 19), family: false },
  'born-at': { from: words('Born at', 20), to: words('Birthplace of', 20), family: false },
  'dies-at': { from: words('Died at', 20), to: words('Place of death of', 20), family: false },
  'located-at': { from: words('Located at', 21), to: words('Location of', 21), family: false },
  'travels-to': { from: words('Travels to', 21), to: words('Visited by', 21), family: false },
  'participates-in': { from: words('Takes part in', 22), to: words('Includes', 22), family: false },
  'same-as': { from: words('Identified with', 23), to: words('Identified with', 23), family: false },
  'associated-with': { from: words('Associated with', 24), to: words('Associated with', 24), family: false },
  'derived-from': { from: words('Derived from', 25), to: words('Source of', 25), family: false },
  'mentions': { from: words('Mentioned with', 30), to: words('Mentioned with', 30), family: false },
}

const UNKNOWN_RANK = 40

// Derived "mentioned together" links (two names in the same verse or line) are kept apart from
// the relationships a source states; they feed "Often mentioned with", never family words.
export function isCoMentionEdge(edge: Pick<GraphEdge, 'id'>): boolean {
  return edge.id.startsWith('co-mention:')
}

export interface Relation {
  edgeId: string
  otherId: string
  // The focus person's side, ready to precede the other name: "Son of", "Founder of".
  phrase: string
  family: boolean
  rank: number
  debated: boolean
}

type RelationEdge = Pick<GraphEdge, 'id' | 'from' | 'to' | 'kind' | 'label' | 'status'> & { symmetric?: boolean }

function wordFor(worded: Worded, gender: Gender): string {
  if (gender === 'male' && worded.male) return worded.male
  if (gender === 'female' && worded.female) return worded.female
  return worded.neutral
}

// Reads one explicit relationship from the focus's side. Null for a derived co-mention, a
// self-link, or an edge that does not touch the focus.
export function describeRelation(edge: RelationEdge, focusId: string, focusGender: Gender = null): Relation | null {
  if (isCoMentionEdge(edge) || edge.from === edge.to) return null
  const focusIsFrom = edge.from === focusId
  if (!focusIsFrom && edge.to !== focusId) return null
  const otherId = focusIsFrom ? edge.to : edge.from
  const debated = edge.status === 'disputed'
  const known = KIND_WORDS[edge.kind]
  if (known) {
    const worded = focusIsFrom ? known.from : known.to
    return { edgeId: edge.id, otherId, phrase: wordFor(worded, focusGender), family: known.family, rank: worded.rank, debated }
  }
  // A kind a newer book introduced: its own label reads forward; read from the far end it
  // stays a plain link rather than a guessed inverse.
  const label = capitalize(edge.label.trim() || edge.kind.replace(/-/g, ' '))
  const phrase = focusIsFrom || edge.symmetric ? label : 'Linked with'
  return { edgeId: edge.id, otherId, phrase, family: false, rank: UNKNOWN_RANK, debated }
}

// Every explicit relationship of the focus, family first in a fixed order, one row per
// (person, phrase) pair.
export function relationsOf(edges: readonly RelationEdge[], focusId: string, focusGender: Gender = null): Relation[] {
  const seen = new Set<string>()
  const relations: Relation[] = []
  for (const edge of edges) {
    const relation = describeRelation(edge, focusId, focusGender)
    if (!relation) continue
    const key = `${relation.otherId}|${relation.phrase}`
    if (seen.has(key)) continue
    seen.add(key)
    relations.push(relation)
  }
  // Array.prototype.sort is stable, so equal ranks keep the source's own order.
  return relations.sort((left, right) => left.rank - right.rank)
}

// "Closest people": up to `limit` explicit relationships, one per person, family first.
export function closestRelations(relations: readonly Relation[], limit = 8): { family: Relation[]; others: Relation[] } {
  const seen = new Set<string>()
  const chosen: Relation[] = []
  for (const relation of relations) {
    if (seen.has(relation.otherId)) continue
    seen.add(relation.otherId)
    chosen.push(relation)
    if (chosen.length === limit) break
  }
  return { family: chosen.filter((relation) => relation.family), others: chosen.filter((relation) => !relation.family) }
}

// Family in words: "Son of Terah · Husband of Sarah, Hagar and Keturah · Father of Ishmael,
// Isaac, Zimran and 5 others". Null when the sources state no family.
export function familyInWords(relations: readonly Relation[], nameOf: (id: string) => string, namesPerPhrase = 3): string | null {
  const byPhrase = new Map<string, string[]>()
  for (const relation of relations) {
    if (!relation.family) continue
    const names = byPhrase.get(relation.phrase) ?? []
    names.push(nameOf(relation.otherId))
    byPhrase.set(relation.phrase, names)
  }
  if (byPhrase.size === 0) return null
  return [...byPhrase].map(([phrase, names]) => `${phrase} ${joinNames(names, namesPerPhrase)}`).join(' · ')
}

// "Often mentioned with": the names that share the most verses or lines with the focus,
// counted by the shared passages each derived link cites.
export function oftenMentionedWith(edges: readonly (Pick<GraphEdge, 'id' | 'from' | 'to'> & { evidence: readonly unknown[] })[], focusId: string, limit = 5): { otherId: string; sharedCount: number }[] {
  const ranked: { otherId: string; sharedCount: number }[] = []
  const seen = new Set<string>()
  for (const edge of edges) {
    if (!isCoMentionEdge(edge)) continue
    if (edge.from !== focusId && edge.to !== focusId) continue
    const otherId = edge.from === focusId ? edge.to : edge.from
    if (otherId === focusId || seen.has(otherId)) continue
    seen.add(otherId)
    ranked.push({ otherId, sharedCount: edge.evidence.length })
  }
  return ranked.sort((left, right) => right.sharedCount - left.sharedCount).slice(0, limit)
}

// How many different people and places the focus is connected with, by any link.
export function connectionCount(edges: readonly Pick<GraphEdge, 'from' | 'to'>[], focusId: string): number {
  const others = new Set<string>()
  for (const edge of edges) {
    if (edge.from === focusId && edge.to !== focusId) others.add(edge.to)
    else if (edge.to === focusId && edge.from !== focusId) others.add(edge.from)
  }
  return others.size
}

// --- passages ----------------------------------------------------------------------------

export interface PassageRow {
  address: string
  displayAddress: string
  // 1-based position in the full ordered list: what Reading steps through for this entity
  // (src/resources/source-references.ts orders an entity's passages exactly the same way).
  item: number
}

// A record's references as its list of passages: one per address, first mention kept, the
// same list the server's entity passages answer (server/graph/graph-service.mjs).
export function passagesOfRecord(references: readonly { start: string; displayAddress?: string }[]): { address: string; displayAddress: string }[] {
  const seen = new Set<string>()
  const passages: { address: string; displayAddress: string }[] = []
  for (const reference of references) {
    if (!reference.start || seen.has(reference.start)) continue
    seen.add(reference.start)
    passages.push({ address: reference.start, displayAddress: reference.displayAddress ?? reference.start })
  }
  return passages
}

// The entity's passages in reading order with the label Reading shows ("Genesis 17:5", never
// "Gen.17.5"). References that cannot be keyed keep the order the book gave them.
export function orderPassages(references: readonly { address: string; displayAddress: string }[]): PassageRow[] {
  const ordered = references.every((reference) => isReadingOrderSortable(reference.address))
    ? [...references].sort((left, right) => compareReadingOrder(left.address, right.address))
    : [...references]
  return ordered.map((reference, index) => ({
    address: reference.address,
    displayAddress: friendlyReferenceLabel(reference.address, reference.displayAddress),
    item: index + 1,
  }))
}

export interface BookGroup {
  book: string
  rows: PassageRow[]
}

// Passages under their book, books in first-appearance (reading) order.
export function groupPassagesByBook(rows: readonly PassageRow[]): BookGroup[] {
  const groups: BookGroup[] = []
  for (const row of rows) {
    const book = referenceBookLabel(row.displayAddress)
    const group = groups.find((candidate) => candidate.book === book)
    if (group) group.rows.push(row)
    else groups.push({ book, rows: [row] })
  }
  return groups
}

export const OPEN_ALL_BOOKS_LIMIT = 30

// A short list opens every book; a long one opens only the first, so the section stays a
// table of contents instead of a wall of rows.
export function initiallyOpenBooks(groups: readonly BookGroup[], limit = OPEN_ALL_BOOKS_LIMIT): Set<string> {
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0)
  if (total <= limit) return new Set(groups.map((group) => group.book))
  return new Set(groups.length > 0 ? [groups[0].book] : [])
}

// --- summary -----------------------------------------------------------------------------

// The first paragraph's first few sentences lead; the rest stays one "Read more" away, so
// nothing the source says is cut.
export function splitSummary(text: string, maxSentences = 3): { lead: string; rest: string } {
  const trimmed = text.trim()
  if (!trimmed) return { lead: '', rest: '' }
  const paragraphBreak = trimmed.search(/\n\s*\n/)
  const firstParagraph = paragraphBreak === -1 ? trimmed : trimmed.slice(0, paragraphBreak).trim()
  // Cut only where a sentence end meets a space, and keep every piece: a reference such as
  // "(Act.28.16; Rom. 1:7)" has stops with no space after them, and must never lose the words
  // before it.
  const sentences: string[] = []
  let sentenceStart = 0
  for (const end of firstParagraph.matchAll(/[.!?]+["'”’)]*\s+/g)) {
    const next = (end.index ?? 0) + end[0].length
    sentences.push(firstParagraph.slice(sentenceStart, next))
    sentenceStart = next
  }
  if (sentenceStart < firstParagraph.length) sentences.push(firstParagraph.slice(sentenceStart))
  // A break only after a sentence end followed by a capital or a quote; "c. 2000" stays whole.
  const merged: string[] = []
  for (const sentence of sentences) {
    const previous = merged[merged.length - 1]
    if (previous !== undefined && !/^["'“‘(]?[A-Z]/.test(sentence.trimStart())) merged[merged.length - 1] = previous + sentence
    else merged.push(sentence)
  }
  const lead = merged.slice(0, maxSentences).join('').trim()
  const rest = trimmed.slice(trimmed.indexOf(lead) + lead.length).trim()
  return { lead, rest }
}

// --- sources differ ----------------------------------------------------------------------

export interface SavedChoice {
  id: string
  targetId: string
  sourceNote: string
}

// Which reading is in use where sources differ: 'default' when the reader chose nothing, the
// key of the reading whose saved choice is preferred, or null when the preferred choice is
// something else the reader saved (none of these readings is then marked in use).
export function readingInUse(input: {
  preferredId: string | null
  choices: readonly SavedChoice[]
  readings: readonly { key: string; choiceNote: string }[]
  targetId: string
}): string | null {
  if (!input.preferredId) return 'default'
  const preferred = input.choices.find((choice) => choice.id === input.preferredId)
  if (!preferred || preferred.targetId !== input.targetId) return null
  return input.readings.find((reading) => reading.choiceNote === preferred.sourceNote)?.key ?? null
}

// The reader's saved choice for one reading, so choosing it again reuses it.
export function savedChoiceFor(choices: readonly SavedChoice[], targetId: string, choiceNote: string): SavedChoice | null {
  return choices.find((choice) => choice.targetId === targetId && choice.sourceNote === choiceNote) ?? null
}

// --- sections ----------------------------------------------------------------------------

export type EntitySection = 'key-facts' | 'appears-in' | 'connections' | 'your-notes' | 'sources'

export interface EntitySectionContent {
  keyFacts: number
  passages: number
  connections: number
  notes: number
}

// The fixed order of the object anatomy. A section shows only when it has something to say,
// so there is never an empty heading; "Sources & details" is always present and always last.
export function visibleEntitySections(content: EntitySectionContent): EntitySection[] {
  const sections: EntitySection[] = []
  if (content.keyFacts > 0) sections.push('key-facts')
  if (content.passages > 0) sections.push('appears-in')
  if (content.connections > 0) sections.push('connections')
  if (content.notes > 0) sections.push('your-notes')
  sections.push('sources')
  return sections
}

export const KEY_FACTS_LIMIT = 5

export interface KeyFact {
  label: string
  value: string
}

export interface EntityKeyFactsInput {
  kind: NodeKind
  family?: string | null
  era?: EntityEra
  timeLabel?: string | null
  memberOf?: readonly string[]
  memberCount?: number
  typeLabel?: string | null
}

// At most five rows, each from data the source states.
export function entityKeyFacts(input: EntityKeyFactsInput): KeyFact[] {
  const facts: KeyFact[] = []
  if (input.family) facts.push({ label: 'Family', value: input.family })
  if (input.era) facts.push({ label: 'When', value: `${capitalize(input.era.label)}, ${input.era.timeLabel}` })
  else if (input.timeLabel) facts.push({ label: 'When', value: input.timeLabel })
  if (input.typeLabel && input.kind !== 'person') facts.push({ label: 'Type', value: input.typeLabel })
  if (input.memberOf && input.memberOf.length > 0) facts.push({ label: 'Member of', value: joinNames(input.memberOf, 3) })
  if (input.kind === 'group' && typeof input.memberCount === 'number' && input.memberCount > 0) {
    facts.push({ label: 'Members', value: countLabel(input.memberCount, 'member') })
  }
  return facts.slice(0, KEY_FACTS_LIMIT)
}
