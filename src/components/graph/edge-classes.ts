// The two kinds of line a link is drawn with: solid "belongs with" for a relationship a source
// states (kinship, membership, alliance, succession, a place or event someone belongs to) and
// dashed "mentioned together" for names that share a passage. How sure a link is and whether it
// is debated are said separately, so two line styles never hide an honest signal.
//
// Dependency-free on purpose: tests import this module directly under Node's type stripping,
// so only erasable TypeScript syntax may appear here.

import type { RelationshipFamily } from '../../domain/graph'

export type EdgeVisibleClass = 'belongs-with' | 'mentioned-together'

export const EDGE_CLASS_LABELS: Readonly<Record<EdgeVisibleClass, string>> = {
  'belongs-with': 'belongs with',
  'mentioned-together': 'mentioned together',
}

const EDGE_CLASS_BY_FAMILY: Readonly<Record<RelationshipFamily, EdgeVisibleClass>> = {
  'kinship-household': 'belongs-with',
  'containment-membership': 'belongs-with',
  'alliance-service': 'belongs-with',
  'claim-succession': 'belongs-with',
  'location-participation': 'belongs-with',
  'reference-derivation': 'mentioned-together',
}

// A family this map has never heard of reads as dashed company, never as an invisible
// or solid-certain line.
export function edgeVisibleClass(family: RelationshipFamily): EdgeVisibleClass {
  return EDGE_CLASS_BY_FAMILY[family] ?? 'mentioned-together'
}

const MENTIONED_TOGETHER_DASH: readonly number[] = [6, 4]

export function edgeClassDash(family: RelationshipFamily): readonly number[] {
  return edgeVisibleClass(family) === 'belongs-with' ? [] : [...MENTIONED_TOGETHER_DASH]
}
