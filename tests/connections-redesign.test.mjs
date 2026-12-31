// The connections view of a person or place (src/screens/people/connections-model.ts): who is
// linked with whom, in which words and order, how the diagram is laid out, and the one count
// line. Also the two line styles (src/components/graph/edge-classes.ts) and the chip labels
// (src/domain/category-icons.ts). The records are pinned from the installed books: STEPBible
// TIPNR's Abraham, Terah, Sarah, Hagar and Isaac (with the derived "mentioned together" links
// the server adds), and the curated Odyssey relationships of Odysseus.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  DIAGRAM_LIMIT,
  RING_MIN_WIDTH,
  connectionsOf,
  countLine,
  defaultIncludeMentioned,
  egoLayout,
  filterConnections,
  mentionedOnlyCount,
  neighbourLinks,
  relationshipWords,
  sortConnections,
  sourceWords,
} = await import('../src/screens/people/connections-model.ts')
const { edgeClassDash, edgeVisibleClass } = await import('../src/components/graph/edge-classes.ts')
const { categoryChipLabel } = await import('../src/domain/category-icons.ts')

const TIPNR = { id: 'stepbible-tipnr', label: 'STEPBible TIPNR (Translators Individualised Proper Names with all References)', kind: 'lexicon' }
const ORC = { id: 'odyssey-relationship-claims', label: 'Curated Odyssey relationships', kind: 'curated' }

function node(id, label, kind, corpusCategory, references = 1) {
  return {
    id,
    kind,
    label,
    corpusId: id.split(':')[0],
    corpusCategory,
    corpusRefs: Array.from({ length: references }, (_, index) => ({ corpusId: 'bible', editionId: '', start: `ref-${index}`, end: `ref-${index}`, displayAddress: `ref ${index}` })),
    groupIds: [],
    provenance: [TIPNR],
    alternatives: [],
  }
}

function edge(id, from, to, kind, citations, extra = {}) {
  const family = kind === 'mentions' ? 'reference-derivation' : ['ally-of', 'opposes', 'serves', 'host-of'].includes(kind) ? 'alliance-service' : 'kinship-household'
  return {
    id,
    from,
    to,
    family,
    kind,
    label: kind.replace(/-/g, ' '),
    evidence: citations.map((citation) => ({ citation, source: extra.source ?? TIPNR })),
    confidence: extra.confidence ?? 'high',
    status: extra.status ?? 'asserted',
    ...(extra.symmetric ? { symmetric: true } : {}),
  }
}

const ABRAHAM = 'bible:tipnr:Abraham@Gen.11.26-1Pe'
const TERAH = 'bible:tipnr:Terah@Gen.11.24-Luk'
const SARAH = 'bible:tipnr:Sarah@Gen.11.29-1Pe'
const HAGAR = 'bible:tipnr:Hagar@Gen.16.1-Gal'
const ISAAC = 'bible:tipnr:Isaac@Gen.17.19-Jas'
const ISRAEL = 'bible:tipnr-collective:people-of-israel'

const abrahamScope = {
  nodes: [
    node(ABRAHAM, 'Abraham', 'person', 'Male', 299),
    node(TERAH, 'Terah', 'person', 'Male', 10),
    node(SARAH, 'Sarah', 'person', 'Female', 48),
    node(HAGAR, 'Hagar', 'person', 'Female', 12),
    node(ISAAC, 'Isaac', 'person', 'Male', 133),
    node(ISRAEL, 'People of Israel', 'group', 'people-group', 2472),
  ],
  edges: [
    edge('bible:tipnr:edge:242', TERAH, ABRAHAM, 'parent-of', ['Genesis 17:5']),
    edge('bible:tipnr:edge:245', ABRAHAM, SARAH, 'sibling-of', ['Genesis 17:5'], { symmetric: true }),
    edge('bible:tipnr:edge:246', ABRAHAM, SARAH, 'partner-of', ['Genesis 17:5'], { symmetric: true }),
    edge('bible:tipnr:edge:247', ABRAHAM, HAGAR, 'partner-of', ['Genesis 17:5'], { symmetric: true }),
    edge('bible:tipnr:edge:250', ABRAHAM, ISAAC, 'parent-of', ['Genesis 17:5']),
    edge('bible:tipnr:edge:3045', SARAH, ISAAC, 'parent-of', ['Genesis 17:19']),
    edge('bible:tipnr:edge:4553', TERAH, SARAH, 'parent-of', ['Genesis 17:15']),
    edge(`co-mention:${ISRAEL}|${ABRAHAM}`, ISRAEL, ABRAHAM, 'mentions', ['Exodus 3:15', '2 Chronicles 30:6', 'Romans 11:1', '2 Corinthians 11:22'], { symmetric: true }),
    edge(`co-mention:${ISRAEL}|${ISAAC}`, ISRAEL, ISAAC, 'mentions', ['Exodus 3:15', '2 Chronicles 30:6'], { symmetric: true }),
    edge(`co-mention:${ABRAHAM}|${ISAAC}`, ABRAHAM, ISAAC, 'mentions', ['Sirach 44:22', 'Baruch 2:34', 'Sirach 44:22'], { symmetric: true }),
  ],
}

const ODYSSEUS = 'odyssey:person:odysseus'
const odysseusScope = {
  nodes: [
    node(ODYSSEUS, 'Odysseus', 'person', undefined, 598),
    node('odyssey:person:penelope', 'Penelope', 'person', undefined, 83),
    node('odyssey:person:telemachus', 'Telemachus', 'person', undefined, 246),
    node('odyssey:person:athena', 'Athena', 'person', undefined, 160),
    node('odyssey:person:poseidon', 'Poseidon', 'person', undefined, 43),
  ],
  edges: [
    edge('orc-odysseus-parent-telemachus', ODYSSEUS, 'odyssey:person:telemachus', 'parent-of', ['Odyssey 1.113-1.135; 16.186-16.219 (father and son)'], { source: ORC }),
    edge('orc-odysseus-partner-penelope', ODYSSEUS, 'odyssey:person:penelope', 'partner-of', ['Odyssey 23.205-23.240 (the recognition of husband and wife)'], { source: ORC, symmetric: true }),
    edge('orc-athena-ally-odysseus', 'odyssey:person:athena', ODYSSEUS, 'ally-of', ['Odyssey 13.287-13.310 (Athena declares her aid to Odysseus)'], { source: ORC, symmetric: true, confidence: 'literary' }),
    edge('orc-poseidon-opposes-odysseus', 'odyssey:person:poseidon', ODYSSEUS, 'opposes', ['Odyssey 1.68-1.75; 5.282-5.290 (Poseidon’s wrath over Polyphemus)'], { source: ORC, symmetric: true, confidence: 'literary', status: 'disputed' }),
  ],
}

test('stated relationships come first, family in order: parents, partners, then children', () => {
  const connections = connectionsOf(abrahamScope, ABRAHAM)
  assert.deepEqual(connections.map((connection) => connection.name), ['Terah', 'Sarah', 'Hagar', 'Isaac', 'People of Israel'])
  assert.deepEqual(connections.map((connection) => connection.closeness), [0, 1, 2, 3, 4])
  assert.equal(connections.find((connection) => connection.id === ISRAEL).stated, false)
  assert.equal(connections.find((connection) => connection.id === ISAAC).stated, true)
})

test('relationship words read from the other name to the centre, gendered only by the source', () => {
  const byName = new Map(connectionsOf(abrahamScope, ABRAHAM).map((connection) => [connection.name, connection]))
  assert.equal(relationshipWords(byName.get('Terah'), 'Abraham'), 'Father of Abraham')
  assert.equal(relationshipWords(byName.get('Sarah'), 'Abraham'), 'Wife of Abraham · Sister of Abraham')
  assert.equal(relationshipWords(byName.get('Isaac'), 'Abraham'), 'Son of Abraham')
  assert.equal(relationshipWords(byName.get('People of Israel'), 'Abraham'), 'Mentioned together')
  // The Odyssey's people carry no Male/Female category, so the words stay neutral.
  const odyssey = new Map(connectionsOf(odysseusScope, ODYSSEUS).map((connection) => [connection.name, connection]))
  assert.equal(relationshipWords(odyssey.get('Penelope'), 'Odysseus'), 'Partner of Odysseus')
  assert.equal(relationshipWords(odyssey.get('Telemachus'), 'Odysseus'), 'Child of Odysseus')
  assert.equal(relationshipWords(odyssey.get('Poseidon'), 'Odysseus'), 'Opponent of Odysseus')
  for (const connection of [...byName.values(), ...odyssey.values()]) {
    assert.ok(!/inverse|\(/.test(relationshipWords(connection, 'X')), 'never "(inverse)" or bracketed notation')
  }
})

test('debated links and how sure the sources are travel with each name', () => {
  const odyssey = new Map(connectionsOf(odysseusScope, ODYSSEUS).map((connection) => [connection.name, connection]))
  assert.equal(odyssey.get('Poseidon').debated, true)
  assert.equal(odyssey.get('Athena').debated, false)
  assert.equal(odyssey.get('Athena').confidence, 'literary')
  assert.equal(odyssey.get('Penelope').confidence, 'high')
})

test('where a link is told never overstates a capped count of shared passages', () => {
  const byName = new Map(connectionsOf(abrahamScope, ABRAHAM).map((connection) => [connection.name, connection]))
  assert.equal(sourceWords(byName.get('Terah')), 'Genesis 17:5')
  // Isaac's stated link is cited once; the shared passages are cited only up to a limit.
  assert.equal(sourceWords(byName.get('Isaac')), 'Genesis 17:5 and other passages')
  assert.equal(sourceWords(byName.get('People of Israel')), 'Exodus 3:15 and other passages')
  const odyssey = connectionsOf(odysseusScope, ODYSSEUS)
  assert.equal(sourceWords(odyssey[0]), 'Odyssey 23.205-23.240 (the recognition of husband and wife)')
})

test('people only mentioned together stay out until asked for, unless they are all there is', () => {
  const connections = connectionsOf(abrahamScope, ABRAHAM)
  assert.equal(defaultIncludeMentioned(connections), false)
  assert.deepEqual(filterConnections(connections, { kind: null, includeMentioned: false }).map((connection) => connection.name), ['Terah', 'Sarah', 'Hagar', 'Isaac'])
  assert.equal(filterConnections(connections, { kind: null, includeMentioned: true }).length, 5)
  assert.equal(mentionedOnlyCount(connections, null), 1)
  assert.equal(mentionedOnlyCount(connections, 'person'), 0)
  assert.deepEqual(filterConnections(connections, { kind: 'group', includeMentioned: true }).map((connection) => connection.name), ['People of Israel'])
  // Someone the sources link to no one by a stated relationship (d’Artagnan, in a novel with
  // no family records) shows the names mentioned with them from the start.
  const onlyMentioned = connectionsOf({ nodes: abrahamScope.nodes, edges: abrahamScope.edges.filter((item) => item.id.startsWith('co-mention:')) }, ISRAEL)
  assert.equal(defaultIncludeMentioned(onlyMentioned), true)
})

test('the count line states one number and offers See all only when the diagram leaves names out', () => {
  assert.deepEqual(countLine({ mode: 'diagram', shown: 12, total: 51, mentionedHidden: 0, partial: false }), { text: 'Showing the 12 closest of 51', seeAll: true, more: null })
  assert.deepEqual(countLine({ mode: 'diagram', shown: 12, total: 14, mentionedHidden: 37, partial: false }), { text: 'Showing the 12 closest of 14', seeAll: true, more: '37 more only mentioned together' })
  assert.deepEqual(countLine({ mode: 'diagram', shown: 6, total: 6, mentionedHidden: 22, partial: false }), { text: 'Showing all 6', seeAll: false, more: '22 more only mentioned together' })
  assert.deepEqual(countLine({ mode: 'diagram', shown: 12, total: 199, mentionedHidden: 0, partial: true }), { text: 'Showing the 12 closest of 199+', seeAll: true, more: null })
  assert.deepEqual(countLine({ mode: 'list', shown: 12, total: 51, mentionedHidden: 0, partial: false }), { text: '51 connections', seeAll: false, more: null })
  assert.equal(countLine({ mode: 'diagram', shown: 0, total: 0, mentionedHidden: 0, partial: false }), null)
  assert.equal(countLine({ mode: 'diagram', shown: 0, total: 0, mentionedHidden: 52, partial: false }), null)
  for (const line of [countLine({ mode: 'diagram', shown: 12, total: 199, mentionedHidden: 3, partial: true }), countLine({ mode: 'list', shown: 1, total: 1, mentionedHidden: 0, partial: false })]) {
    assert.ok(!/node|scope|neighbourhood|circle|of \d+ shown/i.test(line.text), `plain words only: ${line.text}`)
  }
})

test('lines between two names appear only for stated relationships of the active name', () => {
  const shown = new Set([TERAH, SARAH, HAGAR, ISAAC, ISRAEL])
  const sarah = neighbourLinks(abrahamScope, shown, SARAH, ABRAHAM)
  assert.deepEqual(sarah.map((link) => link.words).sort(), ['Daughter of Terah', 'Mother of Isaac'])
  // Isaac and the People of Israel only share passages: no line.
  assert.deepEqual(neighbourLinks(abrahamScope, shown, ISRAEL, ABRAHAM), [])
  // Nothing active, or the centre itself: no lines between names.
  assert.deepEqual(neighbourLinks(abrahamScope, shown, null, ABRAHAM), [])
  assert.deepEqual(neighbourLinks(abrahamScope, shown, ABRAHAM, ABRAHAM), [])
  // A name not on the diagram draws no line.
  assert.deepEqual(neighbourLinks(abrahamScope, new Set([SARAH]), SARAH, ABRAHAM), [])
})

test('the List sorts by any column and falls back to closeness', () => {
  const connections = connectionsOf(abrahamScope, ABRAHAM)
  assert.deepEqual(sortConnections(connections, 'name', 'ascending', 'Abraham').map((connection) => connection.name), ['Hagar', 'Isaac', 'People of Israel', 'Sarah', 'Terah'])
  assert.deepEqual(sortConnections(connections, 'name', 'descending', 'Abraham').map((connection) => connection.name), ['Terah', 'Sarah', 'People of Israel', 'Isaac', 'Hagar'])
  const odyssey = connectionsOf(odysseusScope, ODYSSEUS)
  assert.equal(sortConnections(odyssey, 'debated', 'ascending', 'Odysseus')[0].name, 'Poseidon')
  assert.deepEqual(sortConnections(odyssey, 'confidence', 'ascending', 'Odysseus').map((connection) => connection.confidence), ['high', 'high', 'literary', 'literary'])
})

test('the diagram holds at most twelve names, inside its box, on a ring or in rows on a phone', () => {
  const wide = egoLayout(40, 900, 560)
  assert.equal(wide.mode, 'ring')
  assert.equal(wide.points.length, DIAGRAM_LIMIT)
  for (const point of wide.points) {
    assert.ok(point.x >= 0 && point.x <= 900 && point.y >= 0 && point.y <= 560, `inside the box: ${JSON.stringify(point)}`)
  }
  // The closest name sits at the top, straight above the centre.
  assert.ok(Math.abs(wide.points[0].x - wide.focus.x) < 1e-6 && wide.points[0].y < wide.focus.y)
  assert.ok(RING_MIN_WIDTH > 375)

  const phone = egoLayout(12, 343, 0)
  assert.equal(phone.mode, 'fan')
  assert.equal(phone.points.length, 12)
  assert.ok(phone.points.every((point) => point.y > phone.focus.y && point.x > 0 && point.x < 343))
  assert.ok(phone.height > Math.max(...phone.points.map((point) => point.y)), 'tall enough for the last row and its names')
  assert.ok(phone.labelWidth <= 343 / 3, 'names in a row never overlap')
  // A short last row is centred under the others.
  const seven = egoLayout(7, 343, 0)
  assert.ok(Math.abs(seven.points[6].x - 343 / 2) < 1e-6)
  assert.deepEqual(egoLayout(0, 900, 560).points, [])
})

test('every relationship family maps to exactly one line style; unknown falls back to dashed', () => {
  assert.equal(edgeVisibleClass('kinship-household'), 'belongs-with')
  assert.equal(edgeVisibleClass('containment-membership'), 'belongs-with')
  assert.equal(edgeVisibleClass('alliance-service'), 'belongs-with')
  assert.equal(edgeVisibleClass('claim-succession'), 'belongs-with')
  assert.equal(edgeVisibleClass('location-participation'), 'belongs-with')
  assert.equal(edgeVisibleClass('reference-derivation'), 'mentioned-together')
  assert.equal(edgeVisibleClass('never-heard-of-it'), 'mentioned-together')
  assert.deepEqual(edgeClassDash('kinship-household'), [])
  assert.ok(edgeClassDash('reference-derivation').length > 0)
})

test('raw category tokens read as titles; human labels pass through', () => {
  assert.equal(categoryChipLabel('suitor-group'), 'Suitor group')
  assert.equal(categoryChipLabel('people-group'), 'People group')
  assert.equal(categoryChipLabel('Supernatural'), 'Supernatural')
  assert.equal(categoryChipLabel('house/dynasty'), 'House/dynasty')
})

// The calm connections view keeps none of the old controls and speaks the reader's words.
test('the connections view has Diagram | List, kind chips, one toggle and a Key, and nothing older', async () => {
  const view = await readFile(new URL('../src/screens/people/ConnectionsView.tsx', import.meta.url), 'utf8')
  for (const required of ['Diagram', 'List', 'Include people only mentioned together', 'Key', 'See all', 'onCenter', 'variant="compact"']) {
    assert.ok(view.includes(required), `connections view keeps ${required}`)
  }
  const sources = [
    view,
    await readFile(new URL('../src/screens/people/ConnectionsDiagram.tsx', import.meta.url), 'utf8'),
    await readFile(new URL('../src/screens/people/ConnectionsList.tsx', import.meta.url), 'utf8'),
  ].join('\n')
  for (const retired of ['Look up a reference', 'Search this scope', 'Closest circle', 'Wider circle', 'Path:', 'Journey', 'All passages', 'As a list', 'Temporal confidence', 'Study List', 'Compare interpretations', 'Add your interpretation', 'Dated', 'Undated']) {
    assert.ok(!sources.includes(retired), `retired control is gone: ${retired}`)
  }
  const strings = [...sources.replace(/\/\/[^\n]*/g, '').matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map((match) => match[2])
  const visible = strings.filter((text) => /\s/.test(text.trim()) && /^[A-Z]/.test(text.trim()))
  for (const text of visible) {
    assert.ok(!/\b(node|nodes|scope|neighbourhood|circle|inverse|TIPNR)\b/i.test(text), `reader words only: ${text}`)
  }
})
