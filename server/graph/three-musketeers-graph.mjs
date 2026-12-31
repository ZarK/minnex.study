// The relationship graph of The Three Musketeers: the people and places the reviewed name list
// finds in the installed text, connected only by what the text itself shows.
//
// Every node is a name the edition prints, with each paragraph that names it as a reference a
// reader can open. A person's category says whether the novel depicts a historical figure, a
// character Dumas built on one, or a character he invented, and a node's Wikidata identity
// rides along as an authority id. Connections are derived co-mentions (two names standing in the
// same paragraph) and nothing more: no kinship, service, or allegiance is asserted here, because
// the edition carries no apparatus that states one.

import { historicalLiteratureAdapter } from '../corpus/historical-literature-adapter.mjs'
import { readThreeMusketeersEdition, THREE_MUSKETEERS_WORK_ID } from '../corpus/three-musketeers-edition.mjs'
import { NAME_REVIEW_SOURCE, WIKIDATA_SOURCE } from '../corpus/three-musketeers-names.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, sortEntityReferences } from './corpus-graph.mjs'

export function deriveThreeMusketeersNodes(parsed, editionId, { workId = THREE_MUSKETEERS_WORK_ID, reviewSource = NAME_REVIEW_SOURCE } = {}) {
  const corpusId = historicalLiteratureAdapter.corpusId
  const nodes = []
  for (const entity of parsed.entities) {
    if ((entity.attestations?.length ?? 0) === 0) continue
    const provenance = [reviewSource]
    if (entity.qid) provenance.push({ ...WIKIDATA_SOURCE, url: `https://www.wikidata.org/wiki/${entity.qid}` })
    const node = {
      id: `${workId}:${entity.kind}:${entity.key}`,
      kind: entity.kind,
      label: entity.label,
      corpusId,
      workId,
      corpusRefs: entity.attestations.map((attestation) => {
        const address = historicalLiteratureAdapter.unitAddress(workId, attestation.book, attestation.unit)
        return {
          corpusId,
          workId,
          editionId,
          start: address,
          end: address,
          displayAddress: historicalLiteratureAdapter.unitDisplayAddress(attestation.book, attestation.unit),
        }
      }),
      groupIds: [],
      provenance,
      alternatives: [],
    }
    if (entity.corpusCategory) node.corpusCategory = entity.corpusCategory
    if (entity.qid) node.authorityIds = [`wikidata:${entity.qid}`]
    // A character drawn from a real person says whom, so the reader is never left to assume
    // the novel's d'Artagnan is the historical one.
    const summary = entity.basedOn ? `${entity.description} Drawn from ${entity.basedOn.label}.` : entity.description
    if (summary) node.summary = summary
    nodes.push(node)
  }
  return nodes
}

export async function buildThreeMusketeersGraph(resourceStore) {
  const { parsed, edition } = await readThreeMusketeersEdition(resourceStore)
  const nodes = deriveThreeMusketeersNodes(parsed, edition.id)
  sortEntityReferences(nodes, historicalLiteratureAdapter)
  const edges = deriveCoMentionEdges(nodes, [])
  return {
    workId: THREE_MUSKETEERS_WORK_ID,
    nodes,
    edges,
    groups: [],
    memberships: [],
    events: [],
    warnings: [],
    // normalized node label -> node id, for the reading-span join in corpus-service.
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
  }
}
