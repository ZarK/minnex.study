// The authoritative concrete-kind -> RelationshipFamily table (src/domain/graph.ts). A
// RelationshipKind is an OPEN string so a future resource package can introduce a new concrete
// kind without a domain change; this module is the single place that decides which of the six
// families a given kind belongs to, plus the human label and whether it is symmetric. Every edge
// the graph emits -- whether parsed from installed data (TIPNR kinship, Recogito mentions),
// authored as a curated seed claim, or added by the user -- runs through familyOf() so the shared
// non-color legend, filter, and structured view treat all corpora uniformly (spec 8.5, criterion
// 4/6). An unknown kind resolves to 'reference-derivation' (the most neutral family: "these two
// entities are associated in a source") rather than throwing, so a new kind degrades to a visible,
// filterable edge instead of breaking the graph.

/**
 * @typedef {import('../../src/domain/graph').RelationshipFamily} RelationshipFamily
 * @typedef {{ family: RelationshipFamily, label: string, symmetric: boolean, inverse?: string }} KindDefinition
 */

/** @type {Record<string, KindDefinition>} */
export const RELATIONSHIP_KINDS = {
  // -- containment-membership: an entity belongs to / is part of a group or larger whole ---------
  'member-of': { family: 'containment-membership', label: 'member of', symmetric: false, inverse: 'has-member' },
  'has-member': { family: 'containment-membership', label: 'has member', symmetric: false, inverse: 'member-of' },
  'part-of': { family: 'containment-membership', label: 'part of', symmetric: false, inverse: 'contains' },
  'contains': { family: 'containment-membership', label: 'contains', symmetric: false, inverse: 'part-of' },
  'tribe-of': { family: 'containment-membership', label: 'of the tribe/nation', symmetric: false },

  // -- kinship-household: family relationships (TIPNR parents/siblings/partners/offspring) --------
  'parent-of': { family: 'kinship-household', label: 'parent of', symmetric: false, inverse: 'child-of' },
  'child-of': { family: 'kinship-household', label: 'child of', symmetric: false, inverse: 'parent-of' },
  'sibling-of': { family: 'kinship-household', label: 'sibling of', symmetric: true },
  'partner-of': { family: 'kinship-household', label: 'partner of', symmetric: true },
  'kin-of': { family: 'kinship-household', label: 'kin of', symmetric: true },

  // -- alliance-service: allegiance, service, command, hospitality (authored from narrative) ------
  'ally-of': { family: 'alliance-service', label: 'allied with', symmetric: true },
  'opposes': { family: 'alliance-service', label: 'opposes', symmetric: true },
  'serves': { family: 'alliance-service', label: 'serves', symmetric: false, inverse: 'commands' },
  'commands': { family: 'alliance-service', label: 'commands', symmetric: false, inverse: 'serves' },
  'guest-of': { family: 'alliance-service', label: 'guest of (xenia)', symmetric: false, inverse: 'host-of' },
  'host-of': { family: 'alliance-service', label: 'host of (xenia)', symmetric: false, inverse: 'guest-of' },

  // -- claim-succession: descent claims, succession, rule over a place/group ----------------------
  'descended-from': { family: 'claim-succession', label: 'descended from', symmetric: false, inverse: 'ancestor-of' },
  'ancestor-of': { family: 'claim-succession', label: 'ancestor of', symmetric: false, inverse: 'descended-from' },
  'succeeds': { family: 'claim-succession', label: 'succeeds', symmetric: false, inverse: 'succeeded-by' },
  'succeeded-by': { family: 'claim-succession', label: 'succeeded by', symmetric: false, inverse: 'succeeds' },
  'rules': { family: 'claim-succession', label: 'rules', symmetric: false },
  'founder-of': { family: 'claim-succession', label: 'founder of', symmetric: false },

  // -- location-participation: an entity is at a place / participates in an event -----------------
  'located-at': { family: 'location-participation', label: 'located at', symmetric: false },
  'participates-in': { family: 'location-participation', label: 'participates in', symmetric: false },
  'travels-to': { family: 'location-participation', label: 'travels to', symmetric: false },
  'born-at': { family: 'location-participation', label: 'born at', symmetric: false },
  'dies-at': { family: 'location-participation', label: 'dies at', symmetric: false },

  // -- reference-derivation: source-level association / identity (also the unknown-kind fallback) --
  'mentions': { family: 'reference-derivation', label: 'mentioned with', symmetric: true },
  'same-as': { family: 'reference-derivation', label: 'identified with', symmetric: true },
  'derived-from': { family: 'reference-derivation', label: 'derived from', symmetric: false },
  'associated-with': { family: 'reference-derivation', label: 'associated with', symmetric: true },
}

const FALLBACK_FAMILY = 'reference-derivation'

/**
 * The family a concrete relationship kind belongs to. Unknown kinds degrade to
 * 'reference-derivation' (see this module's header) rather than throwing.
 * @param {string} kind
 * @returns {RelationshipFamily}
 */
export function familyOf(kind) {
  return RELATIONSHIP_KINDS[kind]?.family ?? FALLBACK_FAMILY
}

/**
 * The human label for a kind (falls back to the raw kind string, hyphens spaced out).
 * @param {string} kind
 */
export function labelOf(kind) {
  return RELATIONSHIP_KINDS[kind]?.label ?? String(kind).replace(/-/g, ' ')
}

/**
 * Whether a kind is symmetric (undirected) -- used to decide arrowheads and to avoid emitting
 * two mirror-image directed edges for one symmetric relationship.
 * @param {string} kind
 */
export function isSymmetric(kind) {
  return Boolean(RELATIONSHIP_KINDS[kind]?.symmetric)
}

/**
 * The inverse kind, if this kind has a directional inverse (e.g. parent-of <-> child-of). Returns
 * null for symmetric or inverse-less kinds.
 * @param {string} kind
 */
export function inverseOf(kind) {
  return RELATIONSHIP_KINDS[kind]?.inverse ?? null
}

export const RELATIONSHIP_FAMILIES = [
  'containment-membership',
  'kinship-household',
  'alliance-service',
  'claim-succession',
  'location-participation',
  'reference-derivation',
]
