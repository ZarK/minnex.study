// Authentic-gated integration coverage for GraphService (docs/spec.md 7.7, 8.4-8.9; issue #5):
// traverses the real installed Bible (STEPBible TIPNR) and Odyssey (Recogito) evidence through the
// INTEGRATED service -- the pure parsers + resource-store + curated relationship claims + route-
// derived events -- not just the individual parsers (those have their own tests/graph-*.test.mjs).
// Mirrors tests/atlas-data-coverage.test.mjs. Skipped unless MEMEX_STUDY_AUTHENTIC_DATA_ROOT points
// at the installed resources.

import assert from 'node:assert/strict'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import {
  countEntities,
  deriveCoMentionEdges,
  GraphService,
  buildBibleEntityIndex,
  buildNormalizedLabelIndex,
  matchEntities,
  normalizeEntityLabel,
  scopeAround,
  scopeByHops,
} from '../server/graph/graph-service.mjs'
import { RELATIONSHIP_FAMILIES } from '../server/graph/relationship-kinds.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }

// ---------------------------------------------------------------------------
// Synthetic scope-bounding tests (always run): the multi-model review confirmed the cap
// originally bounded only neighbour expansion, never the seed set, and that an edge to a node
// missing from graph.nodes entirely could be emitted dangling. These pin the fixed behavior.
// ---------------------------------------------------------------------------

function syntheticGraph(nodeCount, edges) {
  const nodes = Array.from({ length: nodeCount }, (_, index) => ({
    id: `n${index}`, kind: 'person', label: `Node ${index}`, corpusId: 'bible',
    corpusRefs: [], groupIds: [], provenance: [], alternatives: [],
  }))
  return { nodes, edges, groups: [], memberships: [], events: [] }
}

test('scopeAround bounds the seed set itself and reports truncation honestly', () => {
  const graph = syntheticGraph(250, [])
  const scope = scopeAround(graph, graph.nodes, { cap: 200 })
  assert.equal(scope.nodes.length, 200, 'the cap bounds seed nodes, not only neighbours')
  assert.equal(scope.truncated, true, 'dropping seed nodes is reported as truncation')

  const small = scopeAround(graph, graph.nodes.slice(0, 10), { cap: 200 })
  assert.equal(small.nodes.length, 10)
  assert.equal(small.truncated, undefined, 'an unbounded scope is not marked truncated')
})

test('scopeAround never emits an edge whose far endpoint is not in the scope', () => {
  const graph = syntheticGraph(2, [
    { id: 'e1', from: 'n0', to: 'n1', family: 'kinship-household', kind: 'sibling-of', evidence: [], confidence: 'high', status: 'asserted', label: 'sibling of' },
    { id: 'e2', from: 'n0', to: 'missing', family: 'kinship-household', kind: 'sibling-of', evidence: [], confidence: 'high', status: 'asserted', label: 'sibling of' },
  ])
  const scope = scopeAround(graph, [graph.nodes[0]], { cap: 200 })
  const ids = new Set(scope.nodes.map((node) => node.id))
  assert.ok(scope.edges.some((edge) => edge.id === 'e1'), 'a resolvable edge is kept')
  for (const edge of scope.edges) {
    assert.ok(ids.has(edge.from) && ids.has(edge.to), `edge ${edge.id} has both endpoints in scope`)
  }
})

test('scopeByHops floors the cap at the start node and truncates neighbour growth', () => {
  const star = syntheticGraph(12, Array.from({ length: 11 }, (_, index) => ({
    id: `e${index}`, from: 'n0', to: `n${index + 1}`, family: 'kinship-household', kind: 'parent-of', evidence: [], confidence: 'high', status: 'asserted', label: 'parent of',
  })))
  const capped = scopeByHops(star, star.nodes[0], { depth: 1, cap: 5 })
  assert.equal(capped.nodes.length, 5)
  assert.equal(capped.truncated, true)
  const floored = scopeByHops(star, star.nodes[0], { depth: 1, cap: 0 })
  assert.equal(floored.nodes.length, 1, 'a focused-node scope always contains the start node')
})

// UX wave 2 item 7: deriveCoMentionEdges -- synthetic, no installed data required.

function attestedNode(id, label, addresses, { provenance } = {}) {
  return {
    id,
    kind: 'person',
    label,
    corpusId: 'bible',
    corpusRefs: addresses.map((address) => ({
      corpusId: 'bible', editionId: 'osis', start: address, end: address, displayAddress: address,
    })),
    groupIds: [],
    provenance: provenance ?? [{ id: 'test-source', label: 'Test source', kind: 'test' }],
    alternatives: [],
  }
}

function kinshipEdge(id, from, to) {
  return { id, from, to, family: 'kinship-household', kind: 'sibling-of', symmetric: true, label: 'sibling of', evidence: [], confidence: 'high', status: 'asserted' }
}

test('deriveCoMentionEdges links entities attested at the same unit with one symmetric cited edge per pair', () => {
  const nodes = [
    attestedNode('a', 'Alpha', ['bible:osis:GEN.1.1', 'bible:osis:GEN.2.2']),
    attestedNode('b', 'Beta', ['bible:osis:GEN.1.1', 'bible:osis:GEN.2.2']),
    attestedNode('c', 'Gamma', ['bible:osis:GEN.9.9']), // shares no unit -> honestly stays isolated
  ]
  const edges = deriveCoMentionEdges(nodes, [])
  assert.equal(edges.length, 1, 'two shared units still yield exactly one edge for the pair')
  const [edge] = edges
  assert.equal(edge.from, 'a')
  assert.equal(edge.to, 'b')
  assert.equal(edge.symmetric, true)
  assert.equal(edge.family, 'reference-derivation')
  assert.equal(edge.kind, 'mentions')
  assert.equal(edge.authoredBy, undefined, 'a derived edge is installed data, never authored')
  assert.equal(edge.evidence.length, 2, 'each shared unit is cited once')
  assert.equal(edge.evidence[0].citation, 'bible:osis:GEN.1.1')
  assert.ok(edge.evidence[0].reference, 'every citation carries a real openable Reference')
  assert.ok(edge.evidence[0].source, 'every citation carries a provenance source')
  assert.ok(!edges.some((candidate) => candidate.from === 'c' || candidate.to === 'c'))
})

test('deriveCoMentionEdges skips pairs that already have an edge and pairs where both endpoints are already connected', () => {
  const nodes = [
    attestedNode('a', 'Alpha', ['bible:osis:GEN.1.1']),
    attestedNode('b', 'Beta', ['bible:osis:GEN.1.1']),
    attestedNode('c', 'Gamma', ['bible:osis:GEN.1.1']),
    attestedNode('d', 'Delta', ['bible:osis:GEN.1.1']),
  ]
  // a-b are directly related; c is connected elsewhere (to a); d is isolated.
  const existing = [kinshipEdge('k1', 'b', 'a'), kinshipEdge('k2', 'a', 'c')]
  const edges = deriveCoMentionEdges(nodes, existing)
  const pairs = edges.map((edge) => `${edge.from}|${edge.to}`).sort()
  // a-b: direct edge exists (either direction) -> skipped. a-c: direct edge -> skipped.
  // b-c: BOTH already connected -> skipped. d (isolated) links to all three.
  assert.deepEqual(pairs, ['a|d', 'b|d', 'c|d'])
})

test('deriveCoMentionEdges caps evidence per pair and never cites one spanning reference twice', () => {
  const manyShared = Array.from({ length: 12 }, (_, index) => `bible:osis:PSA.1.${index + 1}`)
  const nodes = [
    attestedNode('a', 'Alpha', manyShared),
    attestedNode('b', 'Beta', manyShared),
  ]
  const [edge] = deriveCoMentionEdges(nodes, [])
  assert.equal(edge.evidence.length, 8, 'evidence is capped per derived edge')

  // A single multi-line Odyssey span expands to many units but is one citation.
  const span = {
    corpusId: 'odyssey',
    editionId: 'urn:cts:greekLit:tlg0012.tlg002.perseus-grc2',
    start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.1',
    end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.4',
    displayAddress: 'Book 9, lines 1-4',
  }
  const spanNodes = [
    { ...attestedNode('s1', 'Spanner', []), corpusRefs: [span] },
    { ...attestedNode('s2', 'Companion', []), corpusRefs: [span] },
  ]
  const [spanEdge] = deriveCoMentionEdges(spanNodes, [])
  assert.equal(spanEdge.evidence.length, 1, 'four shared lines under one spanning reference cite it once')
  assert.equal(spanEdge.evidence[0].citation, 'Book 9, lines 1-4')
})

test('deriveCoMentionEdges is deterministic regardless of node order', () => {
  const build = (order) => deriveCoMentionEdges(order, []).map((edge) => `${edge.id}:${edge.evidence.length}`)
  const nodes = [
    attestedNode('a', 'Alpha', ['bible:osis:GEN.1.1', 'bible:osis:GEN.3.3']),
    attestedNode('b', 'Beta', ['bible:osis:GEN.1.1']),
    attestedNode('c', 'Gamma', ['bible:osis:GEN.1.1', 'bible:osis:GEN.3.3']),
  ]
  assert.deepEqual(build(nodes), build([...nodes].reverse()))
})

test('scopeAround with expandThroughCoMentions:false keeps co-mention edges among included nodes but never recruits through them', () => {
  const nodes = [
    attestedNode('seed1', 'Seed One', []),
    attestedNode('seed2', 'Seed Two', []),
    attestedNode('kin', 'Kin', []),
    attestedNode('far', 'Far', []),
  ]
  const graph = {
    nodes,
    edges: [
      kinshipEdge('k1', 'seed1', 'kin'),
      { ...kinshipEdge('c1', 'seed1', 'seed2'), id: 'co-mention:seed1|seed2', family: 'reference-derivation', kind: 'mentions', label: 'mentioned with' },
      { ...kinshipEdge('c2', 'seed1', 'far'), id: 'co-mention:seed1|far', family: 'reference-derivation', kind: 'mentions', label: 'mentioned with' },
    ],
    groups: [],
    memberships: [],
    events: [],
  }
  const scope = scopeAround(graph, [nodes[0], nodes[1]], { cap: 200, expandThroughCoMentions: false })
  const ids = new Set(scope.nodes.map((node) => node.id))
  assert.deepEqual([...ids].sort(), ['kin', 'seed1', 'seed2'], 'kinship expands; co-mention does not recruit "far"')
  assert.ok(scope.edges.some((edge) => edge.id === 'co-mention:seed1|seed2'), 'a co-mention edge between included nodes is kept')
  assert.ok(!scope.edges.some((edge) => edge.id === 'co-mention:seed1|far'))

  const expanded = scopeAround(graph, [nodes[0]], { cap: 200 })
  assert.ok(expanded.nodes.some((node) => node.id === 'far'), 'the default still expands through co-mention edges')
})

// issue #21: matchEntities/countEntities -- synthetic, no installed data required.

function entityNode(id, label, kind, corpusCategory) {
  const node = { id, kind, label, corpusId: 'bible', corpusRefs: [], groupIds: [], provenance: [], alternatives: [] }
  if (corpusCategory) node.corpusCategory = corpusCategory
  return node
}

test('matchEntities ranks a prefix match before any other substring match, then lexicographically by label then id, case-insensitively', () => {
  const nodes = [
    entityNode('n1', 'Great Sea', 'place'),
    entityNode('n2', 'Moses', 'person'),
    entityNode('n3', 'mosaic law', 'concept'), // substring "mos" but not a prefix of the query term itself -- still matches the query "mo"
    entityNode('n4', 'Moab', 'place'),
    entityNode('n5', 'Amos', 'person'), // "mo" is a substring, not a prefix -- ranks after the prefix matches
    entityNode('n6', 'moses (alternate)', 'person'), // ties Moses on label case-insensitively different case; id tie-break applies after case-sensitive label compare
  ]
  const result = matchEntities(nodes, { query: 'MO' }) // uppercase query exercises case-insensitivity
  const labels = result.entities.map((entity) => entity.label)
  // Prefix matches (Moab, Moses, moses (alternate), mosaic law) all precede the substring-only
  // match (Amos), and within the prefix bucket the order is lexicographic by label then id.
  assert.deepEqual(labels, ['Moab', 'Moses', 'mosaic law', 'moses (alternate)', 'Amos'])
  assert.equal(result.total, 5, '"Great Sea" does not contain "mo" and is excluded from the match count entirely')
  assert.equal(result.truncated, false)
})

test('matchEntities with no query returns every node in plain lexicographic order by label', () => {
  const nodes = [entityNode('c', 'Charlie', 'person'), entityNode('a', 'Alpha', 'person'), entityNode('b', 'Bravo', 'place')]
  const result = matchEntities(nodes, {})
  assert.deepEqual(result.entities.map((entity) => entity.id), ['a', 'b', 'c'])
})

test('matchEntities filters by kind (the GraphNode.kind general kinds), independent of the query', () => {
  const nodes = [entityNode('n1', 'Moses', 'person'), entityNode('n2', 'Moab', 'place'), entityNode('n3', 'Levites', 'group')]
  const result = matchEntities(nodes, { kind: 'place' })
  assert.deepEqual(result.entities.map((entity) => entity.id), ['n2'])
  assert.equal(result.total, 1)
})

test('matchEntities caps the result and reports total (pre-cap) and truncated honestly; a requested cap above the max is clamped', () => {
  const nodes = Array.from({ length: 10 }, (_, index) => entityNode(`n${index}`, `Entity ${index}`, 'person'))
  const capped = matchEntities(nodes, { cap: 3 })
  assert.equal(capped.entities.length, 3)
  assert.equal(capped.total, 10)
  assert.equal(capped.truncated, true)

  const uncapped = matchEntities(nodes, { cap: 20 })
  assert.equal(uncapped.entities.length, 10)
  assert.equal(uncapped.truncated, false)

  const overMax = matchEntities(Array.from({ length: 250 }, (_, index) => entityNode(`m${index}`, `Item ${index}`, 'person')), { cap: 10_000 })
  assert.equal(overMax.entities.length, 200, 'cap is clamped at the ENTITY_LIST_MAX_CAP ceiling regardless of what the caller asks for')
  assert.equal(overMax.truncated, true)

  const defaulted = matchEntities(Array.from({ length: 60 }, (_, index) => entityNode(`d${index}`, `Item ${index}`, 'person')))
  assert.equal(defaulted.entities.length, 50, 'an omitted cap defaults to 50')
})

test('matchEntities pages the full ranked match set via offset without ever raising the per-request cap', () => {
  const nodes = Array.from({ length: 45 }, (_, index) => entityNode(`p${String(index).padStart(2, '0')}`, `Item ${String(index).padStart(2, '0')}`, 'person'))
  const page1 = matchEntities(nodes, { cap: 20, offset: 0 })
  const page2 = matchEntities(nodes, { cap: 20, offset: 20 })
  const page3 = matchEntities(nodes, { cap: 20, offset: 40 })
  assert.equal(page1.entities.length, 20)
  assert.equal(page2.entities.length, 20)
  assert.equal(page3.entities.length, 5)
  assert.equal(page1.truncated, true)
  assert.equal(page2.truncated, true)
  assert.equal(page3.truncated, false, 'the final page honestly reports nothing beyond it')
  assert.equal(page1.total, 45)
  assert.equal(page3.total, 45, 'total stays the full match count on every page')
  const ids = [...page1.entities, ...page2.entities, ...page3.entities].map((entity) => entity.id)
  assert.equal(new Set(ids).size, 45, 'pages tile the full set with no overlap or gap')

  const negative = matchEntities(nodes, { cap: 20, offset: -5 })
  assert.deepEqual(negative.entities.map((e) => e.id), page1.entities.map((e) => e.id), 'a negative offset clamps to 0')
  const past = matchEntities(nodes, { cap: 20, offset: 500 })
  assert.equal(past.entities.length, 0)
  assert.equal(past.truncated, false)
})

test('matchEntities returns the {id,label,kind,corpusCategory?} shape, carrying corpusCategory only when the node has one', () => {
  const nodes = [entityNode('n1', 'Israel', 'group', 'tribe-or-nation'), entityNode('n2', 'David', 'person')]
  const result = matchEntities(nodes, {})
  const israel = result.entities.find((entity) => entity.id === 'n1')
  const david = result.entities.find((entity) => entity.id === 'n2')
  assert.deepEqual(israel, { id: 'n1', label: 'Israel', kind: 'group', corpusCategory: 'tribe-or-nation' })
  assert.deepEqual(david, { id: 'n2', label: 'David', kind: 'person' })
  assert.equal('corpusCategory' in david, false, 'a node with no corpusCategory omits the key entirely, never null/undefined')
})

test('matchEntities finds a name by its other names and lists them with it', () => {
  const rome = { ...entityNode('bible:tipnr:Rome@Jhn.11.48-Phm', 'Rome', 'place', 'Place'), aliases: ['Roman', 'Rome', 'Roman colony', 'Romans'] }
  const nodes = [rome, entityNode('n2', 'Drome', 'place')]
  const result = matchEntities(nodes, { query: 'roman' })
  assert.deepEqual(result.entities.map((entity) => [entity.label, entity.aliases]), [['Rome', ['Roman', 'Roman colony', 'Romans']]])
  // A node without other names carries no aliases key.
  assert.equal('aliases' in matchEntities(nodes, { query: 'drome' }).entities[0], false)
})

test('countEntities tallies every node by its own kind, coherent with what the same kind filter lists, and never invents a zero-valued kind', () => {
  const nodes = [
    entityNode('n1', 'David', 'person'),
    entityNode('n2', 'Saul', 'person'),
    entityNode('n3', 'Jerusalem', 'place'),
    entityNode('n4', 'Levites', 'group'),
  ]
  const counts = countEntities(nodes)
  assert.deepEqual(counts.byKind, { person: 2, place: 1, group: 1 })
  assert.equal(counts.total, 4)
  assert.equal('event' in counts.byKind, false, 'a kind with zero entities is never zero-padded into byKind')
  // Coherence contract: every displayed count equals the total the same kind filter lists.
  for (const [kind, count] of Object.entries(counts.byKind)) {
    assert.equal(matchEntities(nodes, { kind }).total, count)
  }
})

test('countEntities omits absent kinds entirely (never group: 0)', () => {
  const nodes = [entityNode('n1', 'David', 'person')]
  const counts = countEntities(nodes)
  assert.deepEqual(counts.byKind, { person: 1 })
  assert.equal(counts.total, 1)
})

test('GraphService.listEntities and entityCounts reject an unrecognized corpus id as a 404-shaped problem before touching the resource store', async () => {
  const graph = new GraphService({}) // never read: the unknown-corpus check short-circuits first
  await assert.rejects(graph.listEntities('not-a-corpus', { query: 'x' }), (error) => error.resourceFailure?.code === 'unknown-corpus')
  await assert.rejects(graph.entityCounts('not-a-corpus'), (error) => error.resourceFailure?.code === 'unknown-corpus')
})

// issue #19: Bible in-text entity index / Odyssey normalized-name join -- synthetic, no installed
// data required.

test('buildBibleEntityIndex keys by exact verse address, carrying each node\'s attested name forms (falling back to the bare label when no forms map entry exists)', () => {
  const nodes = [
    { id: 'bible:tipnr:God@Gen.1.1', label: 'God', corpusRefs: [{ start: 'bible:osis:GEN.1.1' }, { start: 'bible:osis:GEN.1.3' }] },
    { id: 'bible:tipnr:Adam@Gen.2.7', label: 'Adam', corpusRefs: [{ start: 'bible:osis:GEN.2.7' }] },
    { id: 'bible:tipnr:group', label: 'Suitors', corpusRefs: [] }, // never indexed: no corpusRefs
  ]
  const nameFormsByNodeId = new Map([['bible:tipnr:God@Gen.1.1', ['God', 'LORD']]]) // Adam absent -> falls back to label

  const index = buildBibleEntityIndex(nodes, nameFormsByNodeId)
  assert.deepEqual(index.get('bible:osis:GEN.1.1'), [{ key: 'bible:tipnr:God@Gen.1.1', forms: ['God', 'LORD'] }])
  assert.deepEqual(index.get('bible:osis:GEN.1.3'), [{ key: 'bible:tipnr:God@Gen.1.1', forms: ['God', 'LORD'] }])
  assert.deepEqual(index.get('bible:osis:GEN.2.7'), [{ key: 'bible:tipnr:Adam@Gen.2.7', forms: ['Adam'] }])
  assert.equal(index.get('bible:osis:GEN.1.2'), undefined) // a verse no entity attests is honestly absent, not []
  assert.equal(index.has('bible:osis:GEN.1.1'), true)
})

test('normalizeEntityLabel lowercases, strips diacritics, and collapses punctuation', () => {
  assert.equal(normalizeEntityLabel('Athena'), 'athena')
  assert.equal(normalizeEntityLabel('  Hades-Underworld  '), 'hades underworld')
  assert.equal(normalizeEntityLabel('Kalypsó'), 'kalypso') // combining acute accent stripped
  assert.equal(normalizeEntityLabel(undefined), '')
})

test('buildNormalizedLabelIndex joins by normalized label ONLY when exactly one node shares it; an ambiguous normalized label resolves to no node at all', () => {
  const nodes = [
    { id: 'odyssey:person:athena', label: 'Athena' },
    { id: 'odyssey:person:odysseus', label: 'Odysseus' },
    { id: 'odyssey:person:helios-a', label: 'Helios' },
    { id: 'odyssey:person:helios-b', label: 'helios' }, // same normalized form as helios-a -> ambiguous
  ]
  const index = buildNormalizedLabelIndex(nodes)
  assert.equal(index.get('athena'), 'odyssey:person:athena')
  assert.equal(index.get('odysseus'), 'odyssey:person:odysseus')
  assert.equal(index.has('helios'), false, 'a normalized label shared by two distinct nodes must never resolve to either')
})

test('GraphService.entitiesAtAddress rejects an unrecognized corpus id as a 404-shaped problem before touching the resource store', async () => {
  const graph = new GraphService({}) // never read: the unknown-corpus check short-circuits first
  await assert.rejects(
    graph.entitiesAtAddress('not-a-corpus', 'whatever:1'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})

let cached = null
async function graphService() {
  if (!cached) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Graph coverage tests must not use the network.') },
    })
    await store.initialize({ deferInstalledValidation: true })
    cached = new GraphService(store)
  }
  return cached
}

// Every edge in a scope must reference a node present in that same scope -- the service must never
// emit a dangling edge (a curated claim whose endpoint did not resolve is dropped, not drawn).
function assertNoDanglingEdges(scope) {
  const ids = new Set(scope.nodes.map((node) => node.id))
  for (const edge of scope.edges) {
    assert.ok(ids.has(edge.from), `edge ${edge.id} from ${edge.from} must be in the scope`)
    assert.ok(ids.has(edge.to), `edge ${edge.id} to ${edge.to} must be in the scope`)
    assert.ok(RELATIONSHIP_FAMILIES.includes(edge.family), `edge ${edge.id} family ${edge.family} is one of the six`)
  }
}

test('all graph corpora report installed', gate, async () => {
  const graph = await graphService()
  assert.deepEqual(await graph.installedStatus(), { historicalMap: true, bibleEvidence: true, odysseyAnnotations: true })
})

test('Odysseus\' neighbourhood integrates parsed entities with cited curated relationships', gate, async () => {
  const graph = await graphService()
  const scope = await graph.nodesAndEdgesForNode('odyssey:person:odysseus', { depth: 1, cap: 500 })
  assert.ok(scope.nodes.length > 3, 'Odysseus has a neighbourhood')
  assertNoDanglingEdges(scope)
  // The curated seed resolves by name to the parsed Recogito entities.
  const labels = new Set(scope.nodes.map((node) => node.label.toLowerCase()))
  assert.ok(labels.has('telemachus') && labels.has('penelope'), 'kinship endpoints resolved')
  const curated = scope.edges.filter((edge) => edge.authoredBy === 'curated')
  assert.ok(curated.length >= 3, 'several curated relationships are present')
  // Every curated edge carries a non-empty cited source note and a real family/kind.
  for (const edge of curated) {
    assert.ok(typeof edge.sourceNote === 'string' && edge.sourceNote.length > 0, `${edge.id} has a source note`)
    assert.ok(Array.isArray(edge.evidence) && edge.evidence.length > 0, `${edge.id} carries evidence`)
  }
  const kinds = new Set(curated.map((edge) => edge.kind))
  assert.ok(kinds.has('ally-of') || kinds.has('opposes'), 'divine allegiance/enmity is represented')
})

test('Achilles opens into a real multi-node neighbourhood through derived same-line co-mentions (UX wave 2 item 7)', gate, async () => {
  const graph = await graphService()
  const scope = await graph.nodesAndEdgesForNode('odyssey:person:achilles', { depth: 1 })
  assert.ok(scope.nodes.length >= 3, 'Achilles is not a singleton: the installed lines attest real company')
  assertNoDanglingEdges(scope)
  const labels = new Set(scope.nodes.map((node) => node.label.toLowerCase()))
  // Measured against the installed Recogito data: Achilles shares annotated lines with
  // Odysseus (11.467-11.470), Peleus (11.478 among others), and Ajax (3.109).
  assert.ok(labels.has('odysseus') && labels.has('peleus'), 'the co-attested figures are in the neighbourhood')
  const coMentions = scope.edges.filter((edge) => edge.id.startsWith('co-mention:'))
  assert.ok(coMentions.length >= 3, 'the neighbourhood is connected by derived co-mention edges')
  for (const edge of coMentions) {
    assert.equal(edge.family, 'reference-derivation')
    assert.equal(edge.symmetric, true)
    assert.equal(edge.authoredBy, undefined, 'derived from installed data, never authored')
    assert.ok(edge.evidence.length > 0, `${edge.id} cites at least one shared passage`)
    for (const entry of edge.evidence) {
      assert.ok(entry.reference?.start, `${edge.id} citation carries an openable reference`)
      assert.ok(entry.source?.id, `${edge.id} citation carries provenance`)
    }
  }
})

test('a previously edge-less Bible place opens into its co-attested company (UX wave 2 item 7)', gate, async () => {
  const graph = await graphService()
  // Places carry no TIPNR kinship, so before co-mention derivation every one opened as a
  // singleton. Any first-page place will do; the assertion is structural, not name-specific.
  const places = await graph.listEntities('bible', { kind: 'place', cap: 3 })
  assert.ok(places.entities.length > 0, 'the installed data has place entities')
  const scope = await graph.nodesAndEdgesForNode(places.entities[0].id, { depth: 1 })
  assert.ok(scope.nodes.length > 1, `${places.entities[0].label} is no longer a singleton`)
  assert.ok(scope.edges.some((edge) => edge.id.startsWith('co-mention:')), 'connected through derived co-mentions')
  assertNoDanglingEdges(scope)
})

test('a Bible chapter reference surfaces the people named there with parsed kinship, honestly truncated', gate, async () => {
  const graph = await graphService()
  // 1 Samuel 17 (a chapter-level address): David, Goliath, Saul, Jesse...
  const scope = await graph.nodesAndEdgesForReference('bible', 'bible:osis:1SA.17')
  assert.ok(scope.nodes.length > 0, 'the chapter references located entities')
  assertNoDanglingEdges(scope)
  const labels = new Set(scope.nodes.map((node) => node.label.toLowerCase()))
  assert.ok(labels.has('david'), 'David is among the referenced entities')
  // TIPNR kinship is parsed installed data -> no authoredBy.
  const parsedKin = scope.edges.filter((edge) => edge.family === 'kinship-household' && !edge.authoredBy)
  assert.ok(parsedKin.length > 0, 'parsed kinship edges are present')
  // The cap bounds every scope unconditionally (seed set included), and a dense chapter that hits
  // it is honestly reported as truncated (large-result state).
  assert.ok(scope.nodes.length <= 200, 'every scope respects the cap')
  // At least one node carries a machine-generated summary, correctly flagged (spec 6.3).
  assert.ok(scope.nodes.some((node) => node.generatedBy === 'machine'), 'TIPNR AI descriptions are flagged generatedBy machine')
})

test('a Bible VERSE reference scopes to the verse-exact entities plus their neighbours, agreeing with entitiesAtAddress', gate, async () => {
  const graph = await graphService()
  // A single looked-up verse must never routinely land on the whole chapter's cap-hitting tangle
  // -- it seeds from the same verse-exact attestation truth entitiesAtAddress answers with. (A
  // verse naming a hub figure like David can still honestly truncate through 1-hop expansion;
  // this one, 1 Samuel 17:4 -- Goliath, Gath, Philistia -- stays comfortably drawable.)
  const atVerse = await graph.entitiesAtAddress('bible', 'bible:osis:1SA.17.4')
  assert.ok(atVerse.length > 0, 'the verse attests entities (Goliath and Gath are named at 1 Samuel 17:4)')
  const scope = await graph.nodesAndEdgesForReference('bible', 'bible:osis:1SA.17.4')
  assertNoDanglingEdges(scope)
  const scopeIds = new Set(scope.nodes.map((node) => node.id))
  for (const entity of atVerse) {
    assert.ok(scopeIds.has(entity.id), `${entity.label} at the verse is in the verse scope`)
  }
  assert.ok(!scope.truncated, 'this verse-exact scope does not hit the cap')
  assert.ok(scope.nodes.length < 50, 'a far smaller scope than the whole chapter produces')
})

test('an unknown corpus rejects for scope exactly like the sibling endpoints (404-shaped, never an empty scope)', gate, async () => {
  const graph = await graphService()
  await assert.rejects(
    () => graph.nodesAndEdgesForReference('atlantis', 'bible:osis:GEN.1.1'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})

test('curated Bible relationships resolve by name onto the parsed TIPNR figures', gate, async () => {
  const graph = await graphService()
  // Find the major David node, then read his neighbourhood and confirm at least one curated
  // narrative relationship (succession/allegiance/service) attached to him -- proving the authored
  // Bible claims resolve, not only the Odyssey ones.
  const seed = await graph.nodesAndEdgesForReference('bible', 'bible:osis:2SA.5.3')
  const david = seed.nodes.find((node) => node.label.toLowerCase() === 'david')
  assert.ok(david, 'the David node is reachable')
  const scope = await graph.nodesAndEdgesForNode(david.id, { depth: 1, cap: 1000 })
  assertNoDanglingEdges(scope)
  const curatedForDavid = scope.edges.filter((edge) => edge.authoredBy === 'curated' && (edge.from === david.id || edge.to === david.id))
  assert.ok(curatedForDavid.length > 0, 'at least one curated relationship resolves onto David')
  const families = new Set(curatedForDavid.map((edge) => edge.family))
  assert.ok(
    families.has('claim-succession') || families.has('alliance-service'),
    'David carries a curated succession or allegiance relationship',
  )
})

test('an authored group membership is represented on all three sides (group, node, membership record)', gate, async () => {
  const graph = await graphService()
  // Antinous is a curated member of the suitors (odyssey-relationship-claims.mjs).
  const scope = await graph.nodesAndEdgesForNode('odyssey:person:antinous', { depth: 1, cap: 500 })
  const antinous = scope.nodes.find((node) => node.label.toLowerCase() === 'antinous')
  assert.ok(antinous, 'Antinous resolves')
  assert.ok(antinous.groupIds.includes('odyssey-suitors'), "the member node's groupIds carries the group")
  const suitors = scope.groups.find((group) => group.id === 'odyssey-suitors')
  assert.ok(suitors && suitors.memberIds.includes(antinous.id), "the group's memberIds carries the member")
  const membership = scope.memberships.find((candidate) => candidate.entityId === antinous.id && candidate.groupId === 'odyssey-suitors')
  assert.ok(membership, 'a first-class GroupMembership record is present in the scope')
  assert.ok(Array.isArray(membership.evidence) && membership.evidence.length > 0, 'the membership carries its citation')
})

test('groups remain available and graph events answer honestly empty', gate, async () => {
  const graph = await graphService()
  const bibleGroups = await graph.groupsForCorpus('bible')
  assert.ok(bibleGroups.length > 0, 'TIPNR tribes and nations are surfaced as groups')
  assert.ok(bibleGroups.some((group) => group.memberCount > 0), 'a group has resolved members')

  assert.deepEqual(await graph.eventsForCorpus('bible'), [])
  assert.deepEqual(await graph.eventsForCorpus('odyssey'), [])
})

test('a book-level reference (the cross-nav handoff shape) surfaces the entities of that book', gate, async () => {
  const graph = await graphService()
  // ReadingWorkspace hands the graph a work-URN, book-level address (no edition, no line) when a
  // whole Odyssey book is open -- it must light up the book's entities, honestly capped.
  const scope = await graph.nodesAndEdgesForReference('odyssey', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1')
  assert.ok(scope.nodes.length > 0, 'book 1 yields entities from a book-level address')
  const labels = new Set(scope.nodes.map((node) => node.label.toLowerCase()))
  assert.ok(labels.has('telemachus') || labels.has('athena'), 'book-1 principals are present')
  assert.ok(scope.nodes.length <= 200, 'the cap still bounds the book-level scope')
})

test('an Odyssey CTS reference surfaces the entities mentioned there', gate, async () => {
  const graph = await graphService()
  // Book 1 introduces Odysseus, Telemachus, Athena, Zeus... scan the opening lines for any entity.
  let found = false
  for (let line = 1; line <= 100 && !found; line += 10) {
    const scope = await graph.nodesAndEdgesForReference('odyssey', `odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.${line}`)
    if (scope.nodes.length > 0) { assertNoDanglingEdges(scope); found = true }
  }
  assert.ok(found, 'book 1 references at least one graph entity')
})

// ---------------------------------------------------------------------------
// issue #19 (entity-linked reading): entities-at endpoint, Bible in-text entity index, and the
// Odyssey normalized-name join, exercised against the real installed TIPNR/Recogito data.
// ---------------------------------------------------------------------------

test('entitiesAtAddress returns the {id,label,kind,corpusCategory?} shape, independent of in-text matching, for a real Bible and Odyssey reference, and an honest empty array for a never-attested address', gate, async () => {
  const graph = await graphService()

  const bible = await graph.entitiesAtAddress('bible', 'bible:osis:GEN.1.1')
  assert.ok(Array.isArray(bible) && bible.length > 0)
  for (const entity of bible) {
    assert.equal(typeof entity.id, 'string')
    assert.equal(typeof entity.label, 'string')
    assert.equal(typeof entity.kind, 'string')
    if ('corpusCategory' in entity) assert.equal(typeof entity.corpusCategory, 'string')
  }
  assert.ok(bible.some((entity) => entity.label === 'LORD'), 'the entity TIPNR attests at GEN.1.1 is present')

  const odyssey = await graph.entitiesAtAddress('odyssey', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1')
  assert.ok(Array.isArray(odyssey))

  // A syntactically valid address no TIPNR record references (Genesis has no chapter 999) is an
  // honest empty array, not an error.
  assert.deepEqual(await graph.entitiesAtAddress('bible', 'bible:osis:GEN.999.1'), [])
})

test('entitiesAtAddress rejects an unknown corpus even against the real store (404-shaped, not a crash)', gate, async () => {
  const graph = await graphService()
  await assert.rejects(
    graph.entitiesAtAddress('nonexistent-corpus', 'bible:osis:GEN.1.1'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})

test('bibleEntityLookup returns real TIPNR name forms attested at an exact verse address, empty for an unattested one', gate, async () => {
  const graph = await graphService()
  const entries = await graph.bibleEntityLookup('bible:osis:GEN.1.1')
  assert.ok(entries.length > 0)
  for (const entry of entries) {
    assert.equal(typeof entry.key, 'string')
    assert.ok(Array.isArray(entry.forms) && entry.forms.length > 0)
  }
  // Genesis 1:1 prints "God" — that is the attested form there; with the collective
  // editions installed, the "LORD" form belongs to the verses that print it, such as
  // Genesis 2:4's "LORD God".
  assert.ok(entries.some((entry) => entry.forms.includes('God')))
  const lordVerse = await graph.bibleEntityLookup('bible:osis:GEN.2.4')
  assert.ok(lordVerse.some((entry) => entry.forms.includes('LORD')))

  assert.deepEqual(await graph.bibleEntityLookup('bible:osis:GEN.999.1'), [])
})

test('resolveOdysseyEntityId joins a real span label to its graph node id, and honestly returns undefined for an unresolvable name', gate, async () => {
  const graph = await graphService()
  assert.equal(await graph.resolveOdysseyEntityId('Odysseus', 'anything'), 'odyssey:person:odysseus')
  // A normalized-form variant of a real label (diacritics/case) still resolves.
  assert.equal(await graph.resolveOdysseyEntityId('ODYSSEUS', 'anything'), 'odyssey:person:odysseus')
  assert.equal(await graph.resolveOdysseyEntityId('Definitely Not A Real Name', 'also-not-real'), undefined)
})

// ---------------------------------------------------------------------------
// issue #21 (graph entity browsing and lookup autocomplete): listEntities/entityCounts against the
// real installed TIPNR/Recogito data. Exact counts measured against the installed resource copy
// (a stable, versioned download) -- see graph-tipnr.test.mjs/graph-odyssey-entities.test.mjs for
// the underlying parse counts these are built from.
// ---------------------------------------------------------------------------

test('Bible listEntities finds the Moses node by a lowercase query, with the {id,label,kind,corpusCategory?,anchor?} shape', gate, async () => {
  const graph = await graphService()
  const result = await graph.listEntities('bible', { query: 'moses' })
  assert.equal(result.total, 1, 'exactly one TIPNR record is named Moses')
  assert.equal(result.truncated, false)
  assert.deepEqual(result.entities, [
    // `anchor` is the node's own first reference in the consumer display form -- the pick-time
    // disambiguator for same-named figures (six TIPNR records are all labelled plain "Mary").
    { id: 'bible:tipnr:Moses@Exo.2.10-Rev', label: 'Moses', kind: 'person', corpusCategory: 'Male', anchor: 'Exodus 2:10' },
  ])
})

test('Odyssey listEntities finds the Odysseus node by query', gate, async () => {
  const graph = await graphService()
  const result = await graph.listEntities('odyssey', { query: 'odysseus' })
  assert.equal(result.total, 1)
  assert.deepEqual(result.entities, [{ id: 'odyssey:person:odysseus', label: 'Odysseus', kind: 'person', anchor: 'Book 1, line 21' }])
})

test('Bible listEntities with no query is capped and honestly truncated over the full built-graph corpus', gate, async () => {
  const graph = await graphService()
  const result = await graph.listEntities('bible', { cap: 3 })
  assert.equal(result.entities.length, 3)
  // 4,258 merged TIPNR records (tests/graph-tipnr.test.mjs; issue #51's sibling dedupe)
  // plus the built graph's own layers over the installed roots — collective senses,
  // curated groups, and collective-edition references — measured at 4,309 against the
  // pinned resource set with the collective editions installed.
  assert.equal(result.total, 4309)
  assert.equal(result.truncated, true)
})

// listEntities' `kind` filter operates on the GraphNode.kind field directly (every node whose own
// kind is 'group', 89 of them per graph-tipnr.test.mjs's byKind breakdown) -- a DIFFERENT, larger
// set than entityCounts' byKind.group (38, sourced from groupsForCorpus; see that function's own
// comment for why). This is a deliberate, documented divergence between the two endpoints, not a
// bug: listEntities lists nodes by their own kind, entityCounts summarizes the browsable directory.
// Pinning both here so the divergence cannot silently drift.
test('Bible listEntities(kind: "group") lists the raw kind:group nodes (89 TIPNR + 4 curated), not the smaller groupsForCorpus browsable-group count entityCounts reports', gate, async () => {
  const graph = await graphService()
  const result = await graph.listEntities('bible', { kind: 'group', cap: 5 })
  assert.equal(result.total, 93)
  assert.equal(result.truncated, true)
  for (const entity of result.entities) assert.equal(entity.kind, 'group')
})

test('Odyssey listEntities(kind: "group") lists the single curated suitors group', gate, async () => {
  const graph = await graphService()
  const result = await graph.listEntities('odyssey', { kind: 'group' })
  assert.deepEqual(result, {
    entities: [{ id: 'odyssey-suitors', label: 'The suitors of Penelope', kind: 'group', corpusCategory: 'suitor-group' }],
    total: 1,
    truncated: false,
  })
})

test('Bible entityCounts totals match the measured TIPNR parse counts and stay coherent with the kind-filtered listing', gate, async () => {
  const graph = await graphService()
  const counts = await graph.entityCounts('bible')
  // Raw per-kind tallies over the BUILT graph's nodes (merged TIPNR records plus the
  // collective-sense, curated-group, and collective-edition layers): every displayed
  // count describes the exact list the same kind filter browses to. The formal
  // membership-bearing group list stays a separate surface via groupsForCorpus.
  assert.deepEqual(counts, { total: 4309, byKind: { person: 3096, group: 93, place: 1020, concept: 100 } })
  const grouped = await graph.listEntities('bible', { kind: 'group', cap: 1 })
  assert.equal(grouped.total, counts.byKind.group, 'the group count equals what the group filter lists')
})

test('Odyssey entityCounts totals: 216 parsed person entities, 108 places, plus the single curated suitors group', gate, async () => {
  const graph = await graphService()
  const counts = await graph.entityCounts('odyssey')
  assert.deepEqual(counts, { total: 325, byKind: { person: 216, place: 108, group: 1 } })
})

// ---------------------------------------------------------------------------
// Targeted invalidation: updating an unrelated chaptered-prose book (mhudi / egils-saga)
// must never wipe the cached Bible graph or its activeKeyCache entry.
// ---------------------------------------------------------------------------

test('GraphService.markResourceDirty for mhudi or egils-saga preserves cached Bible graph while clearing historical-literature', () => {
  const service = new GraphService({
    async readActiveManifest() { return null },
  })
  const bibleGraph = Promise.resolve(syntheticGraph(2, []))
  const histGraph = Promise.resolve(syntheticGraph(3, []))
  const odysseyGraph = Promise.resolve(syntheticGraph(1, []))

  service.cache.set('bible:bible-evidence@v1', bibleGraph)
  service.cache.set('historical-literature:mhudi@v1+egils-saga@v1', histGraph)
  service.cache.set('odyssey:odyssey-annotations@v1', odysseyGraph)
  service.activeKeyCache.set('bible', { keyPromise: Promise.resolve('bible:bible-evidence@v1'), at: Date.now() })
  service.activeKeyCache.set('historical-literature', { keyPromise: Promise.resolve('historical-literature:mhudi@v1+egils-saga@v1'), at: Date.now() })
  service.activeKeyCache.set('odyssey', { keyPromise: Promise.resolve('odyssey:odyssey-annotations@v1'), at: Date.now() })

  service.markResourceDirty('mhudi')
  assert.equal(service.cache.get('bible:bible-evidence@v1'), bibleGraph, 'updating mhudi keeps cached Bible graph')
  assert.equal(service.activeKeyCache.has('bible'), true, 'updating mhudi keeps Bible activeKeyCache')
  assert.equal(service.cache.get('odyssey:odyssey-annotations@v1'), odysseyGraph, 'updating mhudi keeps cached Odyssey graph')
  assert.equal(service.cache.has('historical-literature:mhudi@v1+egils-saga@v1'), false, 'updating mhudi evicts historical-literature graph')
  assert.equal(service.activeKeyCache.has('historical-literature'), false, 'updating mhudi evicts historical-literature activeKeyCache')

  // Repopulate historical-literature and test egils-saga too.
  service.cache.set('historical-literature:mhudi@v2+egils-saga@v1', histGraph)
  service.activeKeyCache.set('historical-literature', { keyPromise: Promise.resolve('historical-literature:mhudi@v2+egils-saga@v1'), at: Date.now() })
  service.markResourceDirty('egils-saga')
  assert.equal(service.cache.get('bible:bible-evidence@v1'), bibleGraph, 'updating egils-saga keeps cached Bible graph')
  assert.equal(service.cache.has('historical-literature:mhudi@v2+egils-saga@v1'), false, 'updating egils-saga evicts historical-literature graph')

  // Updating bible-evidence evicts bible while keeping odyssey intact.
  service.markResourceDirty('bible-evidence')
  assert.equal(service.cache.has('bible:bible-evidence@v1'), false, 'updating bible-evidence evicts cached Bible graph')
  assert.equal(service.activeKeyCache.has('bible'), false, 'updating bible-evidence evicts Bible activeKeyCache')
  assert.equal(service.cache.get('odyssey:odyssey-annotations@v1'), odysseyGraph, 'updating bible-evidence keeps Odyssey graph')
})
