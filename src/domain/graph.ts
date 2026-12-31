// Relationship-graph + claim-comparison domain contracts (docs/spec.md 7.7, 8.4-8.9). The graph
// is corpus-neutral: Bible entities key through OSIS references and Odyssey entities through CTS
// references, and both share a single confidence ladder, claim-status vocabulary, provenance, and
// temporal-claim shape with the atlas -- imported from ./atlas rather than re-declared -- so one
// legend, filter, structured-view, and evidence inspector works across corpora with no
// corpus-specific branches (spec 7.7 criterion 4). Every relationship, identity, and grouping
// carries its evidence, confidence, source, and status; no node is given a relationship, a date,
// or an identity the installed data (or an explicitly-sourced authored/user claim) does not
// support, and machine-generated descriptions stay labelled (spec 4, 6.3).

import type { Reference } from './corpus'
import type { ClaimStatus, ConfidenceLevel, EvidenceRef, Provenance, TemporalClaim } from './atlas'

// The nine general node kinds (spec 8.4). A corpus category (house, tribe, crew, suitor-group,
// kingdom, deity, ...) is metadata ON a node (`corpusCategory`), never a kind of its own, so a
// shared renderer/filter treats every corpus's groups and people uniformly.
export type NodeKind = 'person' | 'place' | 'group' | 'event' | 'object' | 'concept' | 'work' | 'passage' | 'period'

// The six general relationship families (spec 8.5). Every concrete RelationshipKind maps to one
// of these, so shared filters/legends/renderers/structured-views work without corpus-specific
// branches (criterion 4).
export type RelationshipFamily =
  | 'containment-membership'
  | 'kinship-household'
  | 'alliance-service'
  | 'claim-succession'
  | 'location-participation'
  | 'reference-derivation'

// Deliberately an OPEN string, not a closed union: a future resource package must be able to
// introduce a new concrete kind under an existing family without a type change (spec 8.9). The
// authoritative kind -> family mapping lives server-side (server/graph/relationship-kinds.mjs).
export type RelationshipKind = string

// A node's visual identity. Absent entirely => the client renders the accessible initials/symbol
// fallback (spec 7.7 criterion 10) -- which, for ancient Bible/Odyssey figures with no installed
// artwork, is the EXPECTED state, not a degraded one. Artwork is shown ONLY with recorded rights.
export interface VisualIdentity {
  assetKind: 'portrait' | 'emblem' | 'illustration' | 'symbol' | 'color'
  localUri?: string
  sourceUri?: string
  rights?: string
  attribution?: string
  source?: Provenance
}

export interface GraphNode {
  id: string
  kind: NodeKind
  label: string
  aliases?: readonly string[]
  // Optional ids in a shared name authority. Corpus-local ids remain the public
  // identity so opening a scan or translation never jumps to a different shelf.
  authorityIds?: readonly string[]
  corpusId: string
  // The Work the node belongs to, when its corpus holds several.
  workId?: string
  corpusCategory?: string
  corpusRefs: readonly Reference[]
  groupIds: readonly string[]
  visualIdentity?: VisualIdentity
  temporalExtent?: TemporalClaim
  provenance: readonly Provenance[]
  // Set when the surfaced text (e.g. TIPNR's @Brief/@Article fields, adapted from an AI model in
  // the CC BY dataset) is machine-generated, so the UI labels it and never presents it as an
  // unqualified sourced fact (spec 6.3).
  generatedBy?: 'machine'
  summary?: string
  // The person's narrative era from TIPNR's own dating vocabulary ("living at the time of the
  // New Testament"), resolved to a conventional approximate span of internal astronomical years.
  // Approximate by construction — timeLabel always carries the "c." qualifier.
  era?: EntityEra
  alternatives: readonly GraphNode[]
}

export interface EntityEra {
  label: string
  startYear: number
  endYear: number
  timeLabel: string
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  family: RelationshipFamily
  kind: RelationshipKind
  symmetric?: boolean
  label: string
  evidence: readonly EvidenceRef[]
  confidence: ConfidenceLevel
  status: ClaimStatus
  // Required + non-empty when this edge is user/authored (mirrors AtlasClaim.sourceNote). authoredBy
  // distinguishes a shipped curated claim ('curated') and a user claim ('user') from installed data
  // (absent), so authored relationships are never confused with source-attested ones.
  sourceNote?: string
  authoredBy?: 'user' | 'curated'
  alternatives?: readonly GraphEdge[]
}

export interface GroupMembership {
  id: string
  entityId: string
  groupId: string
  role?: string
  allegianceStrength?: 'primary' | 'secondary' | 'contested'
  temporalExtent?: TemporalClaim
  confidence: ConfidenceLevel
  status: ClaimStatus
  evidence: readonly EvidenceRef[]
  sourceNote?: string
}

export interface Group {
  id: string
  kind: 'group'
  label: string
  corpusId: string
  corpusCategory: string
  memberIds: readonly string[]
  provenance: readonly Provenance[]
}

export interface GraphEvent {
  id: string
  kind: 'event'
  label: string
  participantIds: readonly string[]
  placeIds: readonly string[]
  temporalClaim: TemporalClaim | null
  corpusRefs: readonly Reference[]
  provenance: readonly Provenance[]
}

// A scoped subgraph returned for one entry point (a reference, a focused node's neighbourhood, a
// Study List). The graph never renders the whole corpus at once (spec 11 large-result state).
export interface GraphScope {
  nodes: readonly GraphNode[]
  edges: readonly GraphEdge[]
  groups: readonly Group[]
  memberships: readonly GroupMembership[]
  events: readonly GraphEvent[]
  truncated?: boolean // set when the scope hit a size cap -> the client shows a narrow-your-filter state
}

// A user-authored graph claim: a proposed identity, relationship, or membership, requiring a
// non-empty source note and stamped authoredBy:'user' (mirrors AtlasClaim exactly, sharing the
// library-store persistence). targetKind widens the atlas set to node/edge/group-membership.
export interface GraphClaim {
  id: string
  targetKind: 'node' | 'edge' | 'group-membership'
  targetId: string
  authoredBy: 'user'
  sourceNote: string
  value?: string
  confidence?: ConfidenceLevel
  status: ClaimStatus
  createdAt: string
  updatedAt: string
}

// Records which competing interpretation the user prefers for a target, without deleting the
// alternatives (clearing it is the undo). Shares preferences.atlasPreferences storage.
export interface GraphPreference {
  targetId: string
  preferredClaimId: string
  updatedAt: string
}

export interface GraphSelection {
  kind: 'node' | 'edge' | 'group' | 'event' | 'time-range' | 'reference'
  id: string
  reference?: Reference
}

// Everything an entity is mentioned in (spec 5.6, 7.3): the complete passage
// list for one node, in reading order, plus any dated events the entity takes
// part in — the bridge from "who is this?" to "read every mention", "see the
// period", and "show them on the map".
export interface EntityPassageReference {
  address: string
  displayAddress: string
}

export interface EntityDatedEvent {
  id: string
  label: string
  timeLabel: string
  startYear?: number
  endYear?: number
  addresses: readonly string[]
  placeIds: readonly string[]
}

export interface EntityPassages {
  entity: {
    id: string
    label: string
    kind: NodeKind
    corpusId: string
    workId: string
    description?: string
    era?: EntityEra
  }
  references: readonly EntityPassageReference[]
  datedEvents: readonly EntityDatedEvent[]
  counts: { references: number; datedEvents: number }
}
