// The one set of edges every lineage view reads, whatever the source: the Wikidata pack writes
// them directly, and a book's relationship graph (TIPNR for the Bible, the sagas when they arrive)
// maps onto them here. Kinds come from server/graph/relationship-kinds.mjs. An inverse statement
// becomes its forward kind, so "child of" and "parent of" never count as two facts.

const FORWARD_KINDS = new Map([
  ['parent-of', { kind: 'parent-of', flip: false }],
  ['child-of', { kind: 'parent-of', flip: true }],
  ['partner-of', { kind: 'partner-of', flip: false }],
  ['sibling-of', { kind: 'sibling-of', flip: false }],
  ['succeeds', { kind: 'succeeds', flip: false }],
  ['succeeded-by', { kind: 'succeeds', flip: true }],
  ['ancestor-of', { kind: 'ancestor-of', flip: false }],
  ['descended-from', { kind: 'ancestor-of', flip: true }],
])

const SYMMETRIC_KINDS = new Set(['partner-of', 'sibling-of'])

/** The lineage edges of a relationship graph, each once, keeping the source's own doubts. */
export function lineageEdgesFromGraph(graph) {
  const edges = new Map()
  for (const edge of graph.edges ?? []) {
    const forward = FORWARD_KINDS.get(edge.kind)
    if (!forward) continue
    let [subject, object] = forward.flip ? [edge.to, edge.from] : [edge.from, edge.to]
    if (SYMMETRIC_KINDS.has(forward.kind) && object < subject) [subject, object] = [object, subject]
    const key = `${forward.kind}|${subject}|${object}`
    if (edges.has(key)) continue
    edges.set(key, {
      kind: forward.kind,
      subject,
      object,
      ...(edge.disputed ? { disputed: true } : {}),
      ...(edge.evidence ? { evidence: edge.evidence } : {}),
    })
  }
  return [...edges.values()]
}
