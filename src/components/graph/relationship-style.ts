// Shared styling words for people, places, and the links between them: each kind's icon and
// label, how sure a relationship is in plain words, and the monogram a name wears when no
// rights-cleared artwork exists. Kept in one place so the object card, the People & places
// home, and the connections view never drift apart.

import type { ComponentType, SVGProps } from 'react'

import type { ConfidenceLevel } from '../../domain/atlas'
import type { NodeKind } from '../../domain/graph'
import { NODE_KIND_ICONS } from '../../domain/category-icons'
import { categoryIconComponent } from '../icons/CategoryIcon'

// The two visible kinds of link live in edge-classes.ts (dependency-free for direct testing)
// and re-export here so every existing import path keeps working.
export { EDGE_CLASS_LABELS, edgeClassDash, edgeVisibleClass, type EdgeVisibleClass } from './edge-classes'

// How sure the sources are about a relationship or a person's dating, in words that suit
// people rather than map positions ("Well placed" reads wrong on a family tie).
export const GRAPH_CONFIDENCE_LABELS: Readonly<Record<ConfidenceLevel, string>> = {
  high: 'Well supported',
  medium: 'Likely',
  low: 'Approximate',
  disputed: 'Debated',
  literary: 'In the story only',
}

export function graphConfidenceLabel(level: ConfidenceLevel): string {
  return GRAPH_CONFIDENCE_LABELS[level]
}

export interface NodeKindStyle {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  label: string
}

const kindIcon = (kind: NodeKind) => categoryIconComponent(NODE_KIND_ICONS[kind])

// Each kind's category icon (design/ICONS.md) and its label. Icons name kinds, never
// individuals; a name's identity is its monogram.
export const NODE_KIND_STYLES: Readonly<Record<NodeKind, NodeKindStyle>> = {
  person: { icon: kindIcon('person'), label: 'Person' },
  place: { icon: kindIcon('place'), label: 'Place' },
  group: { icon: kindIcon('group'), label: 'Group' },
  event: { icon: kindIcon('event'), label: 'Event' },
  object: { icon: kindIcon('object'), label: 'Object' },
  concept: { icon: kindIcon('concept'), label: 'Concept' },
  work: { icon: kindIcon('work'), label: 'Work' },
  passage: { icon: kindIcon('passage'), label: 'Passage' },
  period: { icon: kindIcon('period'), label: 'Period' },
}

export function nodeKindStyle(kind: NodeKind): NodeKindStyle {
  return NODE_KIND_STYLES[kind] ?? NODE_KIND_STYLES.concept
}

// Up to two initials from a name's first two words: the monogram shown whenever a name has no
// installed artwork with recorded rights (the usual case for ancient figures, never a gap).
// Letters and digits only, so an apostrophe or a bracket never stands in for a letter:
// "d’Artagnan" → "DA", "Herod (Antipas)" → "HA".
export function nodeInitials(label: string): string {
  const words = label.trim().split(/\s+/).map((word) => word.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}

// True only when artwork may be shown: a local copy AND recorded rights must both be present.
// Without them the monogram shows instead, which says nothing about the record itself.
export function hasRenderableArtwork(visualIdentity: { localUri?: string; rights?: string } | undefined): boolean {
  return Boolean(visualIdentity?.localUri && visualIdentity.rights)
}
