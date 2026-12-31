// Shared, corpus-neutral helpers for BUILDING a corpus relationship graph (nodes, edges,
// curated groups, and derived co-mention edges). Each corpus's builder
// module (bible-graph.mjs, odyssey-graph.mjs, or a future corpus's own) composes these;
// graph-service.mjs re-exports the tested ones and stays the QUERY layer over the built
// graphs. Everything here is pure.

import { appendAll } from '../array-safe.mjs'
import { familyOf, isSymmetric, labelOf } from './relationship-kinds.mjs'

// The one honest empty-graph shape: what a corpus with no graph capability, or with its
// graph resource not installed, answers every graph query from.
export function emptyGraph() {
  return { nodes: [], edges: [], groups: [], memberships: [], events: [], warnings: [], entityIndex: new Map(), normalizedLabelIndex: new Map() }
}

/** One corpus graph from the graphs of its Works, which never share a node id. */
export function mergeWorkGraphs(graphs) {
  const merged = emptyGraph()
  for (const graph of graphs) {
    for (const field of ['nodes', 'edges', 'groups', 'memberships', 'events', 'warnings']) {
      appendAll(merged[field], graph[field])
    }
    for (const [label, nodeId] of graph.normalizedLabelIndex ?? []) {
      merged.normalizedLabelIndex.set(label, nodeId)
      // Two Works can name one place: a reading span resolves within its own Work.
      if (graph.workId) merged.normalizedLabelIndex.set(normalizeEntityLabel(`${graph.workId} ${label}`), nodeId)
    }
  }
  return merged
}

// Lowercase, diacritic-stripped, punctuation-collapsed form of a display name, used ONLY to join
// an Odyssey Perseus TEI entity span to a graph node by name (issue #19) -- never for Bible data,
// whose spans already carry the TIPNR node id as their own key. Two different node labels that
// happen to normalize to the same text are BOTH excluded from the join by buildNormalizedLabelIndex
// below (ambiguous), never guessed at.
const COMBINING_DIACRITICAL_MARKS_RE = /[̀-ͯ]/g

export function normalizeEntityLabel(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(COMBINING_DIACRITICAL_MARKS_RE, '') // strip diacritics, once NFD-decomposed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// normalized label -> node id, keeping ONLY normalized forms that resolve to exactly one node
// (a shared normalized label across two distinct nodes is dropped entirely -- an ambiguous join
// target is never guessed at, spec 4).
export function buildNormalizedLabelIndex(nodes) {
  const byNormalized = new Map()
  for (const node of nodes) {
    const normalized = normalizeEntityLabel(node.label)
    if (!normalized) continue
    if (!byNormalized.has(normalized)) byNormalized.set(normalized, new Set())
    byNormalized.get(normalized).add(node.id)
  }
  const resolved = new Map()
  for (const [normalized, ids] of byNormalized) {
    if (ids.size === 1) resolved.set(normalized, [...ids][0])
  }
  return resolved
}

function compareSortKeys(left, right) {
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const leftValue = left[index]
    const rightValue = right[index]
    if (leftValue === rightValue) continue
    if (leftValue === undefined) return -1
    if (rightValue === undefined) return 1
    return leftValue < rightValue ? -1 : 1
  }
  return 0
}

// Sorts each entity's references once when its corpus graph is built. The corpus adapter owns
// reading order because Bible book order and prose spine order are different address schemes.
export function sortEntityReferences(nodes, adapter, sortContext) {
  if (typeof adapter?.addressSortKey !== 'function') return nodes
  for (const node of nodes) {
    if (!Array.isArray(node.corpusRefs) || node.corpusRefs.length < 2) continue
    node.corpusRefs.sort((left, right) => {
      const ordered = compareSortKeys(
        adapter.addressSortKey(left.start, sortContext),
        adapter.addressSortKey(right.start, sortContext),
      )
      if (ordered !== 0) return ordered
      const leftAddress = String(left.start ?? '')
      const rightAddress = String(right.start ?? '')
      return leftAddress < rightAddress ? -1 : leftAddress > rightAddress ? 1 : 0
    })
  }
  return nodes
}

function normalizeName(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s*\(.*\)\s*$/, '').replace(/\s+\d+$/, '')
}

// The book segment of a canonical address: `bible:osis:1SA.18.3` -> '1sa'; an Odyssey CTS address
// `odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.113` -> '1'.
function refBook(reference) {
  const start = typeof reference?.start === 'string' ? reference.start : ''
  const tail = start.split(':').pop() ?? ''
  const book = tail.split('.')[0] ?? ''
  return book.toLowerCase()
}

// Resolves an authored-claim endpoint ({name, book} or {groupId}) to a concrete node. A group
// endpoint resolves to the group node; a person endpoint resolves by exact normalized name, then
// tolerant containment, disambiguated by the book hint and finally by pick-the-most-referenced
// with a deterministic id tie-break (so a same-count tie never flips with parse order). The book
// hint is a REQUIREMENT whenever the match is ambiguous or inexact -- a claim written against
// "Saul" in 1SA must never silently bind to a different figure of an overlapping name whose
// references live in other books. Returns null when nothing safely matches (caller drops + warns:
// an unresolved claim is honest; a wrongly-bound one invents a relationship, spec 6.5).
export function resolveEndpoint(endpoint, nodes, groups) {
  if (endpoint.groupId) return groups.find((group) => group.id === endpoint.groupId) ?? null
  const wanted = normalizeName(endpoint.name)
  if (!wanted) return null
  let exact = true
  let candidates = nodes.filter((node) => normalizeName(node.label) === wanted)
  if (candidates.length === 0) {
    exact = false
    candidates = nodes.filter((node) => {
      const label = normalizeName(node.label)
      return label.includes(wanted) || wanted.includes(label)
    })
  }
  if (candidates.length === 0) return null
  if (endpoint.book && (candidates.length > 1 || !exact)) {
    const book = endpoint.book.toLowerCase()
    const inBook = candidates.filter((node) => (node.corpusRefs ?? []).some((reference) => refBook(reference) === book))
    // No candidate is attested in the hinted book: refuse to resolve rather than fall through to
    // a substring/most-referenced pick that could bind the claim to the wrong figure.
    if (inBook.length === 0) return null
    candidates = inBook
  }
  return candidates.slice().sort((a, b) => (b.corpusRefs?.length ?? 0) - (a.corpusRefs?.length ?? 0) || String(a.id).localeCompare(String(b.id)))[0]
}

export function resolveAuthoredClaims(claims, nodes, groups) {
  const edges = []
  const warnings = []
  for (const claim of claims) {
    const from = resolveEndpoint(claim.from, nodes, groups)
    const to = resolveEndpoint(claim.to, nodes, groups)
    if (!from || !to) {
      warnings.push(`Dropped curated claim ${claim.id}: ${!from ? 'from' : 'to'} endpoint did not resolve to an installed entity.`)
      continue
    }
    edges.push({
      id: claim.id,
      from: from.id,
      to: to.id,
      family: familyOf(claim.kind),
      kind: claim.kind,
      symmetric: isSymmetric(claim.kind),
      label: labelOf(claim.kind),
      evidence: claim.evidence ?? [],
      confidence: claim.confidence ?? 'medium',
      status: claim.status ?? 'asserted',
      sourceNote: claim.note ?? '',
      authoredBy: 'curated',
    })
  }
  return { edges, warnings }
}

// Ensures a curated group is present both as a group record (for lanes/filters) and as a node (so
// it can be a graph endpoint and be rendered). Idempotent by id.
export function upsertGroupNode(nodes, groups, group) {
  if (!groups.some((existing) => existing.id === group.id)) {
    groups.push({
      id: group.id,
      kind: 'group',
      label: group.label,
      corpusId: group.corpusId,
      corpusCategory: group.corpusCategory ?? 'group',
      memberIds: [],
      provenance: group.evidence?.map((entry) => entry.source).filter(Boolean) ?? [],
    })
  }
  if (!nodes.some((node) => node.id === group.id)) {
    nodes.push({
      id: group.id,
      kind: 'group',
      label: group.label,
      corpusId: group.corpusId,
      corpusCategory: group.corpusCategory ?? 'group',
      corpusRefs: [],
      groupIds: [],
      provenance: group.evidence?.map((entry) => entry.source).filter(Boolean) ?? [],
      summary: group.note,
      alternatives: [],
    })
  }
}

// Populates all three representations of a resolved member-of edge -- the group's memberIds, the
// member node's groupIds, and a first-class GroupMembership record -- so a lane/filter over a
// group, a client reading membership off the node, and a scope's memberships array all agree
// (src/domain/graph.ts declares each of the three; leaving any unpopulated silently loses the
// membership for whichever consumer reads that representation).
export function linkMembershipsToGroups(edges, groups, nodes, memberships) {
  const groupsById = new Map(groups.map((group) => [group.id, group]))
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  for (const edge of edges) {
    if (edge.family !== 'containment-membership') continue
    const group = groupsById.get(edge.to)
    if (!group) continue
    if (!group.memberIds) group.memberIds = []
    if (!group.memberIds.includes(edge.from)) group.memberIds.push(edge.from)
    const member = nodesById.get(edge.from)
    if (member && !(member.groupIds ?? []).includes(group.id)) {
      member.groupIds = [...(member.groupIds ?? []), group.id]
    }
    if (!memberships.some((candidate) => candidate.entityId === edge.from && candidate.groupId === group.id)) {
      memberships.push({
        id: `membership-${edge.id}`,
        entityId: edge.from,
        groupId: group.id,
        confidence: edge.confidence ?? 'medium',
        status: edge.status ?? 'asserted',
        evidence: edge.evidence ?? [],
        sourceNote: edge.sourceNote,
      })
    }
  }
}

// Evidence entries carried per derived co-mention edge. The first shared passages (in the nodes'
// own stored reference order) are cited; a pair co-attested in more units than this stays one
// edge with these real citations rather than an unbounded evidence list.
const CO_MENTION_EVIDENCE_CAP = 8

// Fallback provenance for a derived co-mention edge whose endpoints carry none of their own (no
// current parser produces such a node; defense-in-depth so an evidence entry never lacks a source).
const CO_MENTION_FALLBACK_PROVENANCE = Object.freeze({
  id: 'installed-attestation',
  label: 'Installed attestation data',
  kind: 'derived',
})

// Honest co-attestation edges, derived ONLY from the installed attestation data every node
// already carries (its own corpusRefs): two entities attested at the same reading unit -- the
// same Bible verse, or the same Odyssey line (a Recogito span expands to its cited lines via
// expandReferenceAddresses) -- are genuinely "mentioned with" each other in the source, and that
// association is exactly what the reference-derivation family exists for. Nothing is inferred
// beyond the shared unit itself: no kinship, no alliance, no direction, and a pair never
// co-attested yields no edge, so a genuinely isolated entity honestly stays isolated.
//
// Two bounds keep this a repair for relationship-less entities rather than a hairball generator:
// a pair that ALREADY has any parsed/curated edge is skipped (the co-mention would only
// double-draw a connection the graph shows with a more specific meaning), and a pair where BOTH
// endpoints already carry parsed/curated edges of their own is skipped too -- without that second
// bound, hub figures (Moses shares a verse with hundreds of people) drag every verse lookup
// straight into the scope cap. What remains is exactly the honest fix item 7 needs: every
// otherwise-isolated entity opens into the real company its own passages attest. Each derived
// pair yields exactly ONE symmetric edge (never one per shared unit) whose evidence cites the
// first CO_MENTION_EVIDENCE_CAP shared passages with their real Reference objects, so every
// citation opens in reading. Deterministic: node order and per-node reference order are the
// stored orders, and from/to are the pair's ids in ascending order.
export function deriveCoMentionEdges(nodes, existingEdges = []) {
  const pairKeyOf = (a, b) => (a < b ? `${a} ${b}` : `${b} ${a}`)
  const existingPairs = new Set(existingEdges.map((edge) => pairKeyOf(edge.from, edge.to)))
  const connectedIds = new Set()
  for (const edge of existingEdges) {
    connectedIds.add(edge.from)
    connectedIds.add(edge.to)
  }

  // unit address -> [{ node, reference }], each node at most once per unit (a duplicate
  // annotation of the same span must not double-cite the pair).
  const byUnit = new Map()
  for (const node of nodes) {
    const seenUnits = new Set()
    for (const reference of node.corpusRefs ?? []) {
      for (const address of expandReferenceAddresses(reference)) {
        if (seenUnits.has(address)) continue
        seenUnits.add(address)
        if (!byUnit.has(address)) byUnit.set(address, [])
        byUnit.get(address).push({ node, reference })
      }
    }
  }

  const byPair = new Map()
  for (const entries of byUnit.values()) {
    if (entries.length < 2) continue
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const [first, second] = entries[i].node.id < entries[j].node.id
          ? [entries[i], entries[j]]
          : [entries[j], entries[i]]
        const key = pairKeyOf(first.node.id, second.node.id)
        if (existingPairs.has(key)) continue
        if (connectedIds.has(first.node.id) && connectedIds.has(second.node.id)) continue
        let record = byPair.get(key)
        if (!record) {
          record = { from: first.node, to: second.node, references: [], seenReferences: new Set() }
          byPair.set(key, record)
        }
        // One spanning reference can cover several shared units (an Odyssey multi-line span);
        // cite it once, not once per line.
        const referenceKey = `${first.reference.start}|${first.reference.end ?? ''}`
        if (record.references.length < CO_MENTION_EVIDENCE_CAP && !record.seenReferences.has(referenceKey)) {
          record.seenReferences.add(referenceKey)
          record.references.push(first.reference)
        }
      }
    }
  }

  const edges = []
  for (const key of [...byPair.keys()].sort()) {
    const { from, to, references } = byPair.get(key)
    const source = from.provenance?.[0] ?? to.provenance?.[0] ?? CO_MENTION_FALLBACK_PROVENANCE
    edges.push({
      id: `co-mention:${from.id}|${to.id}`,
      from: from.id,
      to: to.id,
      family: familyOf('mentions'),
      kind: 'mentions',
      symmetric: true,
      label: labelOf('mentions'),
      evidence: references.map((reference) => ({
        citation: reference.displayAddress ?? reference.start,
        reference,
        source,
      })),
      // The co-attestation itself is a certain fact of the installed text (both names stand in
      // the same verse/line); what it MEANS is deliberately not asserted beyond "mentioned with".
      confidence: 'high',
      status: 'asserted',
    })
  }
  return edges
}

// Longest cited line range expandReferenceAddresses enumerates (the longest real route citation,
// Circe's 10.133-10.574, is 441 lines); anything longer keeps its start address alone.
const EVENT_RANGE_UNIT_CAP = 600

// Expands one Reference's cited span into exact unit addresses for the dated-event grouping and
// overlap checks graph-service performs: a single-unit reference is itself, and an Odyssey
// `book.line` range enumerates its own cited lines (the citation covers every one of them), so an
// entity mentioned mid-range still counts as attested by the event's citation. Anything
// unparseable -- or a range beyond EVENT_RANGE_UNIT_CAP -- falls back to the start address alone,
// never a guessed expansion.
export function expandReferenceAddresses(reference) {
  const start = reference?.start
  if (!start) return []
  const end = reference.end
  if (typeof end !== 'string' || end === start) return [start]
  const splitAt = start.lastIndexOf(':')
  if (splitAt === -1 || end.lastIndexOf(':') !== splitAt || start.slice(0, splitAt) !== end.slice(0, splitAt)) return [start]
  const startMatch = start.slice(splitAt + 1).match(/^(\d+)\.(\d+)$/)
  const endMatch = end.slice(splitAt + 1).match(/^(\d+)\.(\d+)$/)
  if (!startMatch || !endMatch || startMatch[1] !== endMatch[1]) return [start]
  const first = Number(startMatch[2])
  const last = Number(endMatch[2])
  if (!(last > first) || last - first > EVENT_RANGE_UNIT_CAP) return [start]
  const addresses = []
  for (let line = first; line <= last; line += 1) addresses.push(`${start.slice(0, splitAt + 1)}${startMatch[1]}.${line}`)
  return addresses
}
