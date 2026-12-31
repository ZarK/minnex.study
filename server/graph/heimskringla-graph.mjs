// The people and places the reviewed name list finds in the installed Heimskringla. A person's
// Wikidata id ties them to the lineage records, which supply their family and who succeeded whom; every other connection
// is a derived co-mention (two names standing in the same paragraph) and nothing more.

import { gunzipSync } from 'node:zlib'

import { historicalLiteratureAdapter } from '../corpus/historical-literature-adapter.mjs'
import { HEIMSKRINGLA_WORK_ID, NAME_REVIEW_SOURCE, WIKIDATA_SOURCE } from '../corpus/heimskringla-names.mjs'
import { readWorkEdition } from '../corpus/three-musketeers-edition.mjs'
import { LINEAGE_ASSET_ID, LINEAGE_RESOURCE_ID } from '../lineage/lineage-pack.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, sortEntityReferences } from './corpus-graph.mjs'
import { familyOf, isSymmetric, labelOf } from './relationship-kinds.mjs'
import { deriveThreeMusketeersNodes } from './three-musketeers-graph.mjs'

const KIN_KINDS = new Set(['parent-of', 'partner-of'])

async function readLineagePack(resourceStore) {
  if (!(await resourceStore.readActiveManifest(LINEAGE_RESOURCE_ID))) return null
  const { bytes } = await resourceStore.readInstalledAsset(LINEAGE_RESOURCE_ID, LINEAGE_ASSET_ID)
  return JSON.parse(gunzipSync(bytes).toString('utf8'))
}

// The family links among the saga's people, from the lineage records when they are installed:
// the sagas name these people, and Wikidata records how they were related.
async function lineageKinship(resourceStore, nodes) {
  // Family is an addition: records that cannot be read now leave the saga's people as they are.
  const pack = await readLineagePack(resourceStore).catch(() => null)
  if (!pack) return []
  const nodeByQid = new Map(nodes.flatMap((node) => (node.authorityIds ?? []).map((id) => [id.replace('wikidata:', ''), node])))
  const edgeOf = (kind, from, to) => ({
    id: `${kind}:${from.id}|${to.id}`,
    from: from.id,
    to: to.id,
    family: familyOf(kind),
    kind,
    symmetric: isSymmetric(kind),
    label: labelOf(kind),
    evidence: [{ citation: 'Wikidata', source: WIKIDATA_SOURCE }],
    confidence: 'high',
    status: 'asserted',
  })
  const kin = pack.edges.flatMap((edge) => {
    const [from, to] = [nodeByQid.get(edge.subject), nodeByQid.get(edge.object)]
    return KIN_KINDS.has(edge.kind) && from && to ? [edgeOf(edge.kind, from, to)] : []
  })
  // Who followed whom in an office, between two people the saga names: "Eirik Bloodaxe succeeds Harald
  // Fairhair". Each pair once, whichever tenure records it.
  const succession = new Map()
  for (const tenure of pack.tenures ?? []) {
    for (const [heir, predecessor] of [[tenure.person, tenure.replaces], [tenure.replacedBy, tenure.person]]) {
      const [from, to] = [nodeByQid.get(heir), nodeByQid.get(predecessor)]
      if (from && to && from !== to && !succession.has(`${from.id}|${to.id}`)) succession.set(`${from.id}|${to.id}`, edgeOf('succeeds', from, to))
    }
  }
  return [...kin, ...succession.values()]
}

export async function buildHeimskringlaGraph(resourceStore) {
  const { parsed, edition } = await readWorkEdition(resourceStore, HEIMSKRINGLA_WORK_ID)
  const nodes = deriveThreeMusketeersNodes(parsed, edition.id, { workId: HEIMSKRINGLA_WORK_ID, reviewSource: NAME_REVIEW_SOURCE })
  sortEntityReferences(nodes, historicalLiteratureAdapter)
  const kinship = await lineageKinship(resourceStore, nodes)
  return {
    workId: HEIMSKRINGLA_WORK_ID,
    nodes,
    edges: [...kinship, ...deriveCoMentionEdges(nodes, kinship)],
    groups: [],
    memberships: [],
    events: [],
    warnings: [],
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
  }
}
