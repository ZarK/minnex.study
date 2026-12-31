// The two Edda corpora's relationship-graph builders: each parses its installed
// edition asset (the same bytes the reading adapter parses), derives apparatus
// entities/kinship/groups through edda-entities.mjs, and layers the shared derived
// co-mention edges on top. Declared as each corpus's `graph.build` hook in
// server/corpus/corpus-registry.mjs; graph-service.mjs only memoizes and queries what
// these return.

import * as poeticAdapter from '../corpus/poetic-edda-adapter.mjs'
import * as proseAdapter from '../corpus/prose-edda-adapter.mjs'
import { deriveEddaGraph } from './edda-entities.mjs'
import { appendAll } from '../array-safe.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, linkMembershipsToGroups, sortEntityReferences, upsertGroupNode } from './corpus-graph.mjs'

const EDDA_RESOURCE_ID = 'edda-editions'

const POETIC_SOURCE = Object.freeze({ id: 'bellows-pronouncing-index', label: 'Pronouncing Index of Proper Names', kind: 'edition apparatus (Bellows, 1923)' })
const PROSE_SOURCE = Object.freeze({ id: 'anderson-vocabulary', label: 'Vocabulary', kind: 'edition apparatus (Anderson, 1880)' })

async function buildEddaCorpusGraph(resourceStore, adapter, assetId, editionId, source) {
  const { bytes } = await resourceStore.readInstalledAsset(EDDA_RESOURCE_ID, assetId)
  const parsed = adapter.parseEdition(bytes)
  const derived = deriveEddaGraph(parsed, {
    corpusId: adapter.corpusId,
    editionId,
    unitAddress: adapter.unitAddress,
    unitDisplayAddress: adapter.unitDisplayAddress,
    source,
  })
  const nodes = [...derived.nodes]
  sortEntityReferences(nodes, adapter)
  const edges = [...derived.edges]
  const groups = []
  const memberships = []
  for (const group of derived.groups) upsertGroupNode(nodes, groups, group)
  linkMembershipsToGroups(edges, groups, nodes, memberships)
  // Same-unit co-attestation (both names stand in the same stanza/section): the honest
  // association that keeps apparatus figures without a parsed kinship line from opening
  // as relationship-less singletons. The parsed kinship/membership edges are passed in
  // so already-connected pairs are never double-drawn (see deriveCoMentionEdges).
  appendAll(edges, deriveCoMentionEdges(nodes, edges))
  return {
    nodes,
    edges,
    groups,
    memberships,
    events: [],
    warnings: derived.warnings,
    // normalized node label -> node id, for corpus-service's reading-span join
    // (the same mechanism as the Odyssey's Perseus TEI key join).
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
  }
}

export async function buildPoeticEddaGraph(resourceStore) {
  return buildEddaCorpusGraph(resourceStore, poeticAdapter, 'poetic', 'bellows-1923', POETIC_SOURCE)
}

export async function buildProseEddaGraph(resourceStore) {
  return buildEddaCorpusGraph(resourceStore, proseAdapter, 'prose', 'anderson-1880', PROSE_SOURCE)
}
