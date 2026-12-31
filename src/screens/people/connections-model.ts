// The connections view of one person or place: who they are linked with, in what words, in
// which order, and where each name sits around them on the diagram. Pure and free of React so
// tests/connections-redesign.test.mjs can import it directly under Node's type stripping (only
// erasable TypeScript syntax may appear in this file).
//
// Two kinds of link exist. A stated relationship is one a source records ("Abraham, father of
// Isaac"). "Mentioned together" is derived: two names that share a verse or a line. Both are
// real, but they are different testimony, so the view keeps them apart: stated relationships
// always come first, and the names linked only by shared passages are optional.

import type { ConfidenceLevel } from '../../domain/atlas'
import type { GraphEdge, GraphNode, GraphScope, NodeKind } from '../../domain/graph'
import { displayPlaceName } from '../../components/atlas/place-display'
import { edgeVisibleClass } from '../../components/graph/edge-classes'
import { describeRelation, entityNameFromId, genderOf, isCoMentionEdge, joinNames } from '../../components/objects/object-card-model'
import { kindFilterOf, type KindFilter } from './people-directory'

// At most this many names around the person at the centre; the List has everyone.
export const DIAGRAM_LIMIT = 12

// The name a reader sees: a place without the gazetteer's numbering ("Kiriathaim 1").
export function displayName(node: Pick<GraphNode, 'kind' | 'label'>): string {
  return node.kind === 'place' ? displayPlaceName(node.label) : node.label
}

// A relationship a source states, as opposed to two names sharing a passage.
export function isStatedRelationship(edge: Pick<GraphEdge, 'id' | 'family'>): boolean {
  return !isCoMentionEdge(edge) && edgeVisibleClass(edge.family) === 'belongs-with'
}

export interface Connection {
  id: string
  name: string
  kind: NodeKind
  // What this name is to the person at the centre, from this name's side and ready to be
  // followed by the centre's name: "Wife of", "Son of". Empty when only mentioned together.
  phrases: string[]
  stated: boolean
  // Passages cited for the derived "mentioned together" link, 0 when none. The books keep
  // only the first few of these per pair, so this orders names but is never shown as a count.
  sharedPassages: number
  debated: boolean
  // How sure the sources are: the strongest stated relationship's confidence, or the shared
  // passages' when there is no stated one.
  confidence: ConfidenceLevel | null
  // The passages the links cite, first one first, without repeats.
  citations: string[]
  // False when shared passages are among them: those are cited only up to a limit, so the
  // number of citations is not the number of passages.
  citationsComplete: boolean
  // Lower is closer: the order the diagram picks from and the List starts in.
  closeness: number
}

const CONFIDENCE_ORDER: readonly ConfidenceLevel[] = ['high', 'medium', 'low', 'literary', 'disputed']

function strongerConfidence(current: ConfidenceLevel | null, next: ConfidenceLevel): ConfidenceLevel {
  if (current === null) return next
  return CONFIDENCE_ORDER.indexOf(next) < CONFIDENCE_ORDER.indexOf(current) ? next : current
}

const collator = new Intl.Collator('en', { sensitivity: 'base', ignorePunctuation: true })

interface Gathered {
  id: string
  phrases: { phrase: string; rank: number }[]
  focusRank: number
  stated: boolean
  sharedPassages: number
  statedEvidence: number
  // How often the name itself appears: what separates names that share equally many cited
  // passages with the focus.
  prominence: number
  citationsComplete: boolean
  debated: boolean
  statedConfidence: ConfidenceLevel | null
  mentionConfidence: ConfidenceLevel | null
  citations: string[]
}

// Everyone linked with the focus, closest first: people with a stated relationship before
// people only mentioned together; among the stated, family in a fixed order (parents,
// partners, siblings, children, then wider family and everything else), then the
// relationship with the most cited passages; among the mentioned, the most shared passages.
export function connectionsOf(scope: Pick<GraphScope, 'nodes' | 'edges'>, focusId: string): Connection[] {
  const nodesById = new Map(scope.nodes.map((node) => [node.id, node]))
  const focus = nodesById.get(focusId)
  const focusGender = genderOf(focus?.corpusCategory)
  const gathered = new Map<string, Gathered>()

  for (const edge of scope.edges) {
    if (edge.from === edge.to) continue
    const otherId = edge.from === focusId ? edge.to : edge.to === focusId ? edge.from : null
    if (otherId === null) continue
    const entry = gathered.get(otherId) ?? {
      id: otherId,
      phrases: [],
      focusRank: Number.POSITIVE_INFINITY,
      stated: false,
      sharedPassages: 0,
      statedEvidence: 0,
      prominence: nodesById.get(otherId)?.corpusRefs.length ?? 0,
      citationsComplete: true,
      debated: false,
      statedConfidence: null,
      mentionConfidence: null,
      citations: [],
    }
    if (edge.status === 'disputed' || edge.confidence === 'disputed') entry.debated = true
    for (const evidence of edge.evidence) {
      if (evidence.citation && !entry.citations.includes(evidence.citation)) entry.citations.push(evidence.citation)
    }
    if (isStatedRelationship(edge)) {
      entry.stated = true
      entry.statedEvidence += edge.evidence.length
      entry.statedConfidence = strongerConfidence(entry.statedConfidence, edge.confidence)
      // The words are read from the other name's side ("Sarah: Wife of Abraham"); the order
      // from the focus's side, so the focus's parents lead.
      const other = nodesById.get(otherId)
      const fromOther = describeRelation(edge, otherId, genderOf(other?.corpusCategory))
      if (fromOther && !entry.phrases.some((known) => known.phrase === fromOther.phrase)) entry.phrases.push({ phrase: fromOther.phrase, rank: fromOther.rank })
      const fromFocus = describeRelation(edge, focusId, focusGender)
      if (fromFocus) entry.focusRank = Math.min(entry.focusRank, fromFocus.rank)
    } else {
      if (isCoMentionEdge(edge)) {
        entry.sharedPassages += edge.evidence.length
        entry.citationsComplete = false
      }
      entry.mentionConfidence = strongerConfidence(entry.mentionConfidence, edge.confidence)
      // A non-derived link of the "mentioned together" kind still has words of its own.
      if (!isCoMentionEdge(edge)) {
        const other = nodesById.get(otherId)
        const fromOther = describeRelation(edge, otherId, genderOf(other?.corpusCategory))
        if (fromOther && !entry.phrases.some((known) => known.phrase === fromOther.phrase)) entry.phrases.push({ phrase: fromOther.phrase, rank: fromOther.rank })
      }
    }
    gathered.set(otherId, entry)
  }

  const connections = [...gathered.values()].map((entry): Connection => {
    const node = nodesById.get(entry.id)
    return {
      id: entry.id,
      name: node ? displayName(node) : entityNameFromId(entry.id),
      kind: node?.kind ?? 'person',
      // Closest words first: "Wife of" before "Sister of".
      phrases: [...entry.phrases].sort((left, right) => left.rank - right.rank).map((known) => known.phrase),
      stated: entry.stated,
      sharedPassages: entry.sharedPassages,
      debated: entry.debated,
      confidence: entry.statedConfidence ?? entry.mentionConfidence,
      citations: entry.citations,
      citationsComplete: entry.citationsComplete,
      closeness: 0,
    }
  })
  const byId = new Map([...gathered.values()].map((entry) => [entry.id, entry]))
  connections.sort((left, right) => {
    const a = byId.get(left.id)!
    const b = byId.get(right.id)!
    if (a.stated !== b.stated) return a.stated ? -1 : 1
    if (a.stated) {
      if (a.focusRank !== b.focusRank) return a.focusRank - b.focusRank
      if (a.statedEvidence !== b.statedEvidence) return b.statedEvidence - a.statedEvidence
    }
    if (a.sharedPassages !== b.sharedPassages) return b.sharedPassages - a.sharedPassages
    if (a.prominence !== b.prominence) return b.prominence - a.prominence
    return collator.compare(left.name, right.name) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  })
  connections.forEach((connection, index) => { connection.closeness = index })
  return connections
}

export interface ConnectionsFilter {
  // The one kind shown (the same chips as the People & places home); null shows every kind.
  kind: KindFilter | null
  includeMentioned: boolean
}

export function filterConnections(connections: readonly Connection[], filter: ConnectionsFilter): Connection[] {
  return connections.filter((connection) =>
    (filter.includeMentioned || connection.stated)
    && (filter.kind === null || kindFilterOf(connection.kind) === filter.kind))
}

// Names linked only by shared passages, among the kind shown: what the toggle would add.
export function mentionedOnlyCount(connections: readonly Connection[], kind: KindFilter | null): number {
  return connections.filter((connection) => !connection.stated && (kind === null || kindFilterOf(connection.kind) === kind)).length
}

// The toggle starts off (shared passages turn a well-known name into a web of hundreds), unless
// the sources state no relationship at all: then the names mentioned together are the only
// connections there are, and an empty diagram would hide them.
export function defaultIncludeMentioned(connections: readonly Connection[]): boolean {
  return !connections.some((connection) => connection.stated)
}

// What the name is to the person at the centre, in the reader's direction:
// "Wife of Abraham · Sister of Abraham", or "Mentioned together".
export function relationshipWords(connection: Pick<Connection, 'phrases'>, focusName: string): string {
  if (connection.phrases.length > 0) return connection.phrases.map((phrase) => `${phrase} ${focusName}`).join(' · ')
  return 'Mentioned together'
}

// Where the link is told: "Genesis 17:5", "Genesis 17:5 and 3 more", or, when shared passages
// are cited only up to a limit, "Exodus 3:15 and other passages".
export function sourceWords(connection: Pick<Connection, 'citations' | 'citationsComplete'>): string {
  const [first, ...rest] = connection.citations
  if (!first) return ''
  if (rest.length === 0) return first
  return connection.citationsComplete ? `${first} and ${rest.length.toLocaleString('en-US')} more` : `${first} and other passages`
}

export interface CountLine {
  text: string
  // "See all" follows the count and switches to the List, which has everyone.
  seeAll: boolean
  // The names the toggle would add, said after the count, so the page's "See all 51
  // connections" and a shorter count here never seem to disagree.
  more: string | null
}

// The one count line. `partial` means the loaded connections stopped at their size limit, so
// the total is a floor ("199+"), never presented as the whole. Nothing shown at all is the
// empty state's to explain, so it has no count line.
export function countLine(input: { mode: 'diagram' | 'list'; shown: number; total: number; mentionedHidden: number; partial: boolean }): CountLine | null {
  if (input.total === 0) return null
  const total = `${input.total.toLocaleString('en-US')}${input.partial ? '+' : ''}`
  const more = input.mentionedHidden > 0 ? `${input.mentionedHidden.toLocaleString('en-US')} more only mentioned together` : null
  if (input.mode === 'list') return { text: input.total === 1 && !input.partial ? '1 connection' : `${total} connections`, seeAll: false, more }
  if (input.shown >= input.total && !input.partial) return { text: `Showing ${input.total === 1 ? 'the only one' : `all ${total}`}`, seeAll: false, more }
  return { text: `Showing the ${input.shown.toLocaleString('en-US')} closest of ${total}`, seeAll: true, more }
}

export interface NeighbourLink {
  edgeId: string
  from: string
  to: string
  // From the active name's side: "Mother of Isaac".
  words: string
  debated: boolean
}

// Lines between two names around the centre, drawn only while one of them is hovered or
// selected, and only for relationships a source states (two names merely sharing passages
// would join everyone to everyone).
export function neighbourLinks(scope: Pick<GraphScope, 'nodes' | 'edges'>, shownIds: ReadonlySet<string>, activeId: string | null, focusId: string): NeighbourLink[] {
  if (!activeId || activeId === focusId || !shownIds.has(activeId)) return []
  const nodesById = new Map(scope.nodes.map((node) => [node.id, node]))
  const active = nodesById.get(activeId)
  const links: NeighbourLink[] = []
  const seen = new Set<string>()
  for (const edge of scope.edges) {
    if (!isStatedRelationship(edge) || edge.from === edge.to) continue
    if (edge.from === focusId || edge.to === focusId) continue
    const otherId = edge.from === activeId ? edge.to : edge.to === activeId ? edge.from : null
    if (otherId === null || !shownIds.has(otherId)) continue
    const relation = describeRelation(edge, activeId, genderOf(active?.corpusCategory))
    if (!relation) continue
    const other = nodesById.get(otherId)
    const key = `${otherId}|${relation.phrase}`
    if (seen.has(key)) continue
    seen.add(key)
    links.push({
      edgeId: edge.id,
      from: activeId,
      to: otherId,
      words: `${relation.phrase} ${other ? displayName(other) : entityNameFromId(otherId)}`,
      debated: edge.status === 'disputed' || edge.confidence === 'disputed',
    })
  }
  return links
}

// --- the List's columns ----------------------------------------------------------------

export type ConnectionSortKey = 'closeness' | 'name' | 'relationship' | 'source' | 'confidence' | 'debated'

export function sortConnections(connections: readonly Connection[], key: ConnectionSortKey, direction: 'ascending' | 'descending', focusName: string): Connection[] {
  const sign = direction === 'ascending' ? 1 : -1
  const compare = (left: Connection, right: Connection): number => {
    switch (key) {
      case 'name':
        return collator.compare(left.name, right.name)
      case 'relationship':
        return collator.compare(relationshipWords(left, focusName), relationshipWords(right, focusName))
      case 'source':
        return left.citations.length - right.citations.length
      case 'confidence':
        return CONFIDENCE_ORDER.indexOf(left.confidence ?? 'disputed') - CONFIDENCE_ORDER.indexOf(right.confidence ?? 'disputed')
      case 'debated':
        return Number(right.debated) - Number(left.debated)
      case 'closeness':
        return 0
    }
  }
  return [...connections].sort((left, right) => sign * compare(left, right) || left.closeness - right.closeness)
}

// "Terah, Sarah and 10 others": the names around the centre, for the diagram's spoken summary.
export function diagramSummary(focusName: string, shown: readonly Pick<Connection, 'name'>[]): string {
  if (shown.length === 0) return `${focusName}, with no one shown around them.`
  return `${focusName} at the centre, with ${joinNames(shown.map((connection) => connection.name), 3)} around them.`
}

// --- the diagram's layout ----------------------------------------------------------------

export interface DiagramPoint {
  x: number
  y: number
}

export interface DiagramLayout {
  mode: 'ring' | 'fan'
  width: number
  height: number
  // How wide a name may run under its disc before it wraps.
  labelWidth: number
  focus: DiagramPoint
  points: DiagramPoint[]
}

// Below this width the names sit in rows under the centre instead of around it.
export const RING_MIN_WIDTH = 560
const RING_SIDE_MARGIN = 84
const RING_TOP_MARGIN = 44
const RING_BOTTOM_MARGIN = 84
const RING_LABEL_WIDTH = 144
const FAN_FOCUS_Y = 52
const FAN_FIRST_ROW_Y = 176
const FAN_ROW_GAP = 108

// Places the focus and up to DIAGRAM_LIMIT names in a box `width` wide. Wide boxes put the
// names on an ellipse around the focus, starting at the top and going clockwise in closeness
// order, so the closest sit where the eye starts. Narrow boxes (phones) put the focus at the top
// and the names in rows of three (two below 300px) underneath, and say how tall that needs to
// be. Every point stays inside the box, and names keep their label room below them.
export function egoLayout(count: number, width: number, height: number): DiagramLayout {
  const shown = Math.max(0, Math.min(count, DIAGRAM_LIMIT))
  if (width >= RING_MIN_WIDTH) {
    const focus = { x: width / 2, y: (RING_TOP_MARGIN + height - RING_BOTTOM_MARGIN) / 2 }
    const radiusX = Math.max(0, Math.min(width / 2 - RING_SIDE_MARGIN, 380))
    const radiusY = Math.max(0, Math.min((height - RING_TOP_MARGIN - RING_BOTTOM_MARGIN) / 2, 240))
    const points: DiagramPoint[] = []
    for (let index = 0; index < shown; index += 1) {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / shown
      points.push({ x: focus.x + radiusX * Math.cos(angle), y: focus.y + radiusY * Math.sin(angle) })
    }
    return { mode: 'ring', width, height, labelWidth: RING_LABEL_WIDTH, focus, points }
  }
  const columns = width < 300 ? 2 : 3
  const rows = Math.ceil(shown / columns)
  const columnWidth = width / columns
  const points: DiagramPoint[] = []
  for (let index = 0; index < shown; index += 1) {
    const row = Math.floor(index / columns)
    // The last row, when short, is centred under the others.
    const inRow = row === rows - 1 ? shown - row * columns : columns
    const offset = ((columns - inRow) * columnWidth) / 2
    const column = index % columns
    points.push({ x: offset + columnWidth * (column + 0.5), y: FAN_FIRST_ROW_Y + row * FAN_ROW_GAP })
  }
  const fanHeight = rows > 0 ? FAN_FIRST_ROW_Y + (rows - 1) * FAN_ROW_GAP + RING_BOTTOM_MARGIN : FAN_FIRST_ROW_Y
  return { mode: 'fan', width, height: fanHeight, labelWidth: Math.max(0, Math.min(RING_LABEL_WIDTH, columnWidth - 8)), focus: { x: width / 2, y: FAN_FOCUS_Y }, points }
}
