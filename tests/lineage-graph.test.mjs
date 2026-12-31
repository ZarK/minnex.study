// The family graph: every line ends on a person or on the joint point of a couple, children hang
// from the right partner, relatives not yet drawn are counted, and dates are said as the source gives them.

import assert from 'node:assert/strict'
import test from 'node:test'

import { ROW_LIMIT, lifeText, loadUnseenRelatives, namedRelatives, placeGraph, wrapWideRows } from '../src/domain/lineage-graph.ts'
import { houseMembers, houseSummary, treePeople, treeRelatives, treeStart } from '../server/lineage/lineage-pack.mjs'

const record = (id, extra = {}) => ({ id, label: id.toUpperCase(), houses: [], ruled: false, parents: [], children: [], partners: [], ...extra })
const date = (year, precision = 9) => ({ year, precision })

// One man, two partners, and a child of each; the second child's other parent is not recorded.
const family = new Map([
  record('a', { partners: ['b', 'c'], children: ['d', 'e'] }),
  record('b', { partners: ['a'], children: ['d'] }),
  record('c', { partners: ['a'], children: ['e'] }),
  record('d', { parents: ['a', 'b'] }),
  record('e', { parents: ['a', 'c'] }),
  record('f', { parents: ['a'] }),
].map((entry) => [entry.id, entry]))
family.get('a').children.push('f')

test('each child hangs from the couple that are its parents, and a person with two partners has two couples', () => {
  const graph = placeGraph(family)
  assert.equal(graph.unions.length, 2)
  const unionOf = (one, other) => graph.unions.find((union) => union.partners.includes(one) && union.partners.includes(other))
  const [ab, ac] = [unionOf('a', 'b'), unionOf('a', 'c')]
  assert.ok(ab && ac)
  const links = new Set(graph.links.map((link) => `${link.from}>${link.to}`))
  assert.ok(links.has(`${ab.id}>d`) && links.has(`${ac.id}>e`))
  assert.ok(!links.has(`${ab.id}>e`) && !links.has(`${ac.id}>d`))
  // A child with one parent drawn hangs from that parent.
  assert.ok(links.has('a>f'))
})

test('every line starts and ends on a drawn person or a couple point, and none joins two people sideways', () => {
  const graph = placeGraph(family)
  const ids = new Set([...graph.people.map((person) => person.record.id), ...graph.unions.map((union) => union.id)])
  for (const link of graph.links) assert.ok(ids.has(link.from) && ids.has(link.to), link.id)
  // A couple's line goes to its joint point, never person to person.
  assert.ok(graph.links.filter((link) => link.kind === 'couple').every((link) => link.to.startsWith('union|')))
  // The joint point sits below both partners, between the generations.
  const rowOf = new Map(graph.people.map((person) => [person.record.id, person.y]))
  for (const union of graph.unions) assert.ok(union.partners.every((id) => union.y > rowOf.get(id)))
})

test('unrecorded co-parents form a couple union only for opposite recorded sex; same-sex, unknown-sex, or three parents are never guessed as spouses', () => {
  const oppositeSex = placeGraph(new Map([
    record('p', { sex: 'male', children: ['r'] }),
    record('q', { sex: 'female', children: ['r'] }),
    record('r', { parents: ['p', 'q'] }),
  ].map((entry) => [entry.id, entry])))
  assert.equal(oppositeSex.unions.length, 1)

  const sameSex = placeGraph(new Map([
    record('aethelstan', { label: 'Æthelstan', sex: 'male', children: ['haakon'] }),
    record('harald', { label: 'Harald Fairhair', sex: 'male', children: ['haakon'] }),
    record('haakon', { label: 'Haakon the Good', sex: 'male', parents: ['aethelstan', 'harald'] }),
  ].map((entry) => [entry.id, entry])))
  assert.equal(sameSex.unions.length, 0)
  assert.equal(sameSex.links.filter((link) => link.to === 'haakon').length, 2)

  const unknownSex = placeGraph(new Map([
    record('p', { children: ['r'] }),
    record('q', { children: ['r'] }),
    record('r', { parents: ['p', 'q'] }),
  ].map((entry) => [entry.id, entry])))
  assert.equal(unknownSex.unions.length, 0)

  const three = placeGraph(new Map([
    record('p', { sex: 'male', children: ['s'] }),
    record('q', { sex: 'female', children: ['s'] }),
    record('t', { sex: 'male', children: ['s'] }),
    record('s', { parents: ['p', 'q', 't'] }),
  ].map((entry) => [entry.id, entry])))
  assert.equal(three.unions.length, 0)
  assert.equal(three.links.filter((link) => link.to === 's').length, 3)
})

test('relatives not yet drawn are counted by relation, and counted down as they arrive', () => {
  const start = new Map([record('a', { parents: ['x', 'y'], children: ['d', 'e', 'f'], partners: ['b'] }), record('d', { parents: ['a'] })].map((entry) => [entry.id, entry]))
  const person = placeGraph(start).people.find((found) => found.record.id === 'a')
  assert.deepEqual(person.remaining, { parents: 2, children: 2, partners: 1, siblings: 0 })
  start.set('x', record('x', { children: ['a'] }))
  assert.equal(placeGraph(start).people.find((found) => found.record.id === 'a').remaining.parents, 1)
})

test('ids holding the old separator keep their couples and lines apart', () => {
  const graph = placeGraph(new Map([
    record('a|b', { partners: ['c'], children: ['k1'] }), record('c', { partners: ['a|b'], children: ['k1'] }),
    record('a', { partners: ['b|c'], children: ['k2'] }), record('b|c', { partners: ['a'], children: ['k2'] }),
    record('k1', { parents: ['a|b', 'c'] }), record('k2', { parents: ['a', 'b|c'] }),
  ].map((entry) => [entry.id, entry])))
  assert.equal(graph.unions.length, 2)
  assert.equal(new Set(graph.unions.map((union) => union.id)).size, 2)
  assert.equal(new Set(graph.links.map((link) => link.id)).size, graph.links.length)
  assert.deepEqual(graph.unions.map((union) => [...union.partners].sort().join(' + ')).sort(), ['a + b|c', 'a|b + c'])
  const childOf = (child) => graph.unions.find((union) => graph.links.some((link) => link.from === union.id && link.to === child)).partners
  assert.deepEqual([...childOf('k1')].sort(), ['a|b', 'c'])
  assert.deepEqual([...childOf('k2')].sort(), ['a', 'b|c'])
})

test('a sibling with no other kin drawn stands on the row of their sibling, joined by a line, and is counted until drawn', () => {
  const start = new Map([
    record('p', { children: ['r'] }),
    record('r', { parents: ['p'], siblings: ['s', 't'] }),
  ].map((entry) => [entry.id, entry]))
  assert.equal(placeGraph(start).people.find((person) => person.record.id === 'r').remaining.siblings, 2)
  start.set('s', record('s', { siblings: ['r'], disputed: ['r'] }))
  const graph = placeGraph(start)
  const at = (id) => graph.people.find((person) => person.record.id === id)
  assert.equal(at('r').remaining.siblings, 1)
  assert.equal(at('s').y, at('r').y)
  assert.ok(at('s').x > at('r').x)
  // No two cards of a row overlap.
  for (const one of graph.people) for (const other of graph.people) if (one !== other && one.y === other.y) assert.ok(Math.abs(one.x - other.x) >= 168)
  const link = graph.links.find((found) => found.kind === 'sibling')
  assert.deepEqual([link.from, link.to, link.debated], ['r', 's', true])
})

test('a person whose only kin are siblings can reach them, and siblings alone share one row', () => {
  const graph = placeGraph(new Map([record('x', { siblings: ['y', 'z'] }), record('y', { siblings: ['x'] }), record('z', { siblings: ['x'] })].map((entry) => [entry.id, entry])))
  assert.equal(new Set(graph.people.map((person) => person.y)).size, 1)
  assert.equal(graph.links.filter((link) => link.kind === 'sibling').length, 2)
  assert.equal(placeGraph(new Map([['x', record('x', { siblings: ['y'] })]])).people[0].remaining.siblings, 1)
})

test('a tie the source calls debated is marked on its line, from either side', () => {
  const graph = placeGraph(new Map([record('p', { children: ['c'] }), record('c', { parents: ['p'], disputed: ['p'] })].map((entry) => [entry.id, entry])))
  assert.equal(graph.links.find((link) => link.to === 'c').debated, true)
  assert.equal(placeGraph(family).links.some((link) => link.debated), false)
})

test('loading more relatives always gets further: pages of people already drawn are passed over', async () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((id) => record(id))
  const asked = []
  const fetchPage = async (offset) => {
    asked.push(offset)
    return { total: all.length, people: all.slice(offset, offset + 2) }
  }
  const drawn = new Set(['a', 'b', 'c'])
  const first = await loadUnseenRelatives(fetchPage, 0, (id) => drawn.has(id))
  assert.deepEqual(first.people.map((person) => person.id), ['d'])
  assert.equal(first.offset, 4)
  assert.deepEqual(asked, [0, 2])
  // Everyone drawn: the list ends, with no one new and the offset at its end.
  const none = await loadUnseenRelatives(fetchPage, 0, () => true)
  assert.deepEqual([none.people.length, none.offset], [0, 5])
  // An empty page ends it even when the total says more.
  const empty = await loadUnseenRelatives(async () => ({ total: 9, people: [] }), 3, () => false)
  assert.deepEqual([empty.people.length, empty.offset], [0, 3])
  await assert.rejects(loadUnseenRelatives(async () => { throw new Error('offline') }, 0, () => false))
})

test('a list names the relatives that are loaded and counts the rest', () => {
  const loaded = new Map([record('a', { parents: ['x', 'y'], partners: ['b'], disputed: ['x'] }), record('x', { label: 'X' }), record('b')].map((entry) => [entry.id, entry]))
  const parents = namedRelatives(loaded.get('a'), 'parents', loaded)
  assert.deepEqual(parents.named, [{ id: 'x', label: 'X', debated: true }])
  assert.equal(parents.unnamed, 1)
  assert.deepEqual(namedRelatives(loaded.get('a'), 'siblings', loaded), { named: [], unnamed: 0 })
})

test('a life is said as the source gives it: coarse dates are about, impossible ones are not said', () => {
  const year = (value) => `${value}`
  assert.equal(lifeText(date(851), date(933), year), '851 to 933')
  assert.equal(lifeText(date(800, 7), date(800, 7), year), 'about 800')
  assert.equal(lifeText(date(800), date(800), year), '800')
  assert.equal(lifeText(date(1200, 7), date(1300, 7), year), 'about 1200 to about 1300')
  assert.equal(lifeText(date(700), date(675), year), null)
  assert.equal(lifeText(date(1136), undefined, year), 'born 1136')
  assert.equal(lifeText(undefined, undefined, year), null)
})

// A small pack: a dynasty of two houses, and a record whose death is before its birth.
const pack = {
  people: {
    Q1: { label: 'Founder', born: date(800), died: date(850), houses: ['H1'] },
    Q2: { label: 'Heir', born: date(830), died: date(880), houses: ['H1'] },
    Q3: { label: 'Wife', born: date(700), died: date(675), houses: ['H2'] },
    Q4: { label: 'Cousin', houses: ['H1'] },
  },
  houses: { H1: { label: 'House One' }, H2: { label: 'House Two' } },
  offices: { O1: { label: 'Duke', realms: { R1: 'head of state' } } },
  realms: { R1: { label: 'Dukedom' } },
  tenures: [{ person: 'Q2', office: 'O1', start: date(850), end: date(880) }],
  edges: [
    { kind: 'parent-of', subject: 'Q1', object: 'Q2' },
    { kind: 'partner-of', subject: 'Q1', object: 'Q3' },
    { kind: 'parent-of', subject: 'Q3', object: 'Q2' },
  ],
}

test('a record whose death is before its birth is given no dates, and says why', () => {
  const [wife] = treePeople(pack, ['Q3'])
  assert.equal(wife.born, undefined)
  assert.equal(wife.died, undefined)
  assert.match(wife.dateIssue, /after/)
  assert.deepEqual(treePeople(pack, ['Q2'])[0].parents.sort(), ['Q1', 'Q3'])
})

test('the first view holds the person and every id reachable, so nothing is cut without a way on', () => {
  const start = treeStart(pack, 'Q2', 1)
  assert.equal(start.root, 'Q2')
  assert.deepEqual([...start.ids].sort(), ['Q1', 'Q2', 'Q3'])
  assert.equal(start.total, 3)
  assert.equal(treeStart(pack, 'Q9'), null)
  assert.deepEqual(treeRelatives(pack, 'Q1', 'children', 0, 10).people.map((person) => person.id), ['Q2'])
  assert.equal(treeRelatives(pack, 'Q1', 'children', 5, 10).people.length, 0)
  assert.equal(treeRelatives(pack, 'Q1', 'cousins', 0, 10), null)
  assert.equal(treeRelatives(pack, 'Q1', 'disputed', 0, 10), null)
  assert.deepEqual(treeRelatives(pack, 'Q1', 'siblings', 0, 10), { total: 0, people: [] })
})

test('pack records carry siblings and the ties the source calls debated', () => {
  const withSiblings = { ...pack, edges: [...pack.edges, { kind: 'sibling-of', subject: 'Q2', object: 'Q4', disputed: true }] }
  const [heir] = treePeople(withSiblings, ['Q2'])
  assert.deepEqual(heir.siblings, ['Q4'])
  assert.deepEqual(heir.disputed, ['Q4'])
  assert.deepEqual(treeRelatives(withSiblings, 'Q4', 'siblings', 0, 10).people.map((person) => person.id), ['Q2'])
  assert.equal(treePeople(pack, ['Q2'])[0].disputed, undefined)
})

test('a house lists its members rulers first, and says who ruled where', () => {
  const summary = houseSummary(pack, 'H1')
  assert.equal(summary.members, 3)
  assert.equal(summary.rulers, 1)
  assert.deepEqual(summary.realms, [{ id: 'R1', label: 'Dukedom' }])
  assert.deepEqual(summary.firstRulers, [{ id: 'Q2', label: 'Heir' }])
  assert.equal(houseMembers(pack, 'H1', 0, 10).people[0].id, 'Q2')
  assert.equal(houseSummary(pack, 'H9'), null)
})

test('a generation too wide folds into lines, keeps its couples together, and moves the next generation down', () => {
  const row = Array.from({ length: 15 }, (_, index) => ({ id: `c${index}`, x: index * 196, y: 0 }))
  const below = [{ id: 'g', x: 0, y: 114 }]
  const placed = wrapWideRows([...row, ...below], new Set([`c${ROW_LIMIT - 1} c${ROW_LIMIT}`]))
  const lines = new Map()
  for (const person of placed.filter((found) => found.id.startsWith('c'))) lines.set(person.y, (lines.get(person.y) ?? 0) + 1)
  assert.ok(lines.size >= 2)
  assert.ok([...lines.values()].every((count) => count <= ROW_LIMIT + 3))
  const together = (id) => placed.find((found) => found.id === id).y
  assert.equal(together(`c${ROW_LIMIT - 1}`), together(`c${ROW_LIMIT}`))
  assert.ok(placed.find((found) => found.id === 'g').y > Math.max(...placed.filter((found) => found.id.startsWith('c')).map((found) => found.y)))
  // No two cards of a line share a place.
  const seats = new Set(placed.map((found) => `${found.x}|${found.y}`))
  assert.equal(seats.size, placed.length)
  // A row that fits stays as it was.
  assert.deepEqual(wrapWideRows(row.slice(0, 5)).map((found) => found.x), row.slice(0, 5).map((found) => found.x))
})
