// Phase 1+2 Timeline layout core tests:
// topological root hoisting fix, inline couple rings + safe non-inline union clearance,
// component-safe wrapWideRows, single-row horizontal sibling rails, editorial era swimlanes,
// ELK Sugiyama layered layout across 'chronological' | 'compact' | 'dynasty' presets,
// orthogonal routePoints extraction, and Web Worker request/response protocol.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  COLUMN_GAP,
  FAMILY_CARD_HEIGHT,
  FAMILY_CARD_WIDTH,
  computeGenerations,
} = await import('../src/domain/lineage.ts')
const {
  RAIL_CHIP_WIDTH,
  ROW_LIMIT,
  UNION_SIZE,
  computeEraBands,
  placeGraph,
  wrapWideRows,
} = await import('../src/domain/lineage-graph.ts')
const { layoutGraphWithElk } = await import('../src/domain/lineage-elk.ts')
const { handleElkWorkerRequest } = await import('../src/components/lineage/lineage-elk.worker.ts')
const { useElkLayout } = await import('../src/components/lineage/use-elk-layout.ts')
const { releaseResourceCatalog } = await import('../server/resource-catalog.mjs')
const { houseMembers, officeHolders, treePeople, treeStart } = await import('../server/lineage/lineage-pack.mjs')

const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const pack = JSON.parse(gunzipSync(readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))).toString('utf8'))

const date = (year, precision = 9) => ({ year, precision })
const rec = (id, extra = {}) => ({
  id,
  label: extra.label ?? id,
  houses: [],
  ruled: false,
  parents: [],
  children: [],
  partners: [],
  ...extra,
})

function assertNoCardOverlaps(people, context) {
  for (let i = 0; i < people.length; i += 1) {
    for (let j = i + 1; j < people.length; j += 1) {
      const a = people[i]
      const b = people[j]
      const overlapX = Math.abs(a.x - b.x) < FAMILY_CARD_WIDTH - 0.5
      const overlapY = Math.abs(a.y - b.y) < FAMILY_CARD_HEIGHT - 0.5
      assert.ok(!(overlapX && overlapY), `${context}: overlap between ${a.record?.id ?? a.id} and ${b.record?.id ?? b.id}`)
    }
  }
}

function minRectClearance(union, card) {
  const dx = Math.max(card.x - (union.x + UNION_SIZE), union.x - (card.x + FAMILY_CARD_WIDTH), 0)
  const dy = Math.max(card.y - (union.y + UNION_SIZE), union.y - (card.y + FAMILY_CARD_HEIGHT), 0)
  return Math.max(dx, dy)
}

function assertUnionGeometry(graph, context) {
  const byId = new Map(graph.people.map((person) => [person.record.id, person]))
  for (const union of graph.unions) {
    const [a, b] = union.partners.map((id) => byId.get(id))
    assert.ok(a && b, `${context}: union ${union.id} partners exist`)
    // Existing compatibility invariant: union.y > card top y for both partners.
    assert.ok(union.y > a.y && union.y > b.y, `${context}: union ${union.id} sits below card tops`)
    if (union.inline) {
      const [left, right] = a.x <= b.x ? [a, b] : [b, a]
      assert.ok(Math.abs(left.y - right.y) < 1, `${context}: inline union ${union.id} spouses share row`)
      const expectedX = (left.x + FAMILY_CARD_WIDTH + right.x) / 2 - UNION_SIZE / 2
      const expectedY = left.y + FAMILY_CARD_HEIGHT / 2 - UNION_SIZE / 2
      assert.ok(Math.abs(union.x - expectedX) < 1, `${context}: inline union ${union.id} centered horizontally`)
      assert.ok(Math.abs(union.y - expectedY) < 1, `${context}: inline union ${union.id} centered at mid-card height`)
      // Inline ring sits strictly inside the gap between the two partner cards (zero overlap with any card).
      for (const card of graph.people) {
        const overlapX = union.x + UNION_SIZE > card.x && union.x < card.x + FAMILY_CARD_WIDTH
        const overlapY = union.y + UNION_SIZE > card.y && union.y < card.y + FAMILY_CARD_HEIGHT
        assert.ok(!(overlapX && overlapY), `${context}: inline union ${union.id} overlaps card ${card.record.id}`)
      }
    } else {
      // Non-inline union sits in safe gap below both cards with >= 16px clearance from every card rect.
      assert.ok(union.y >= Math.max(a.y, b.y) + FAMILY_CARD_HEIGHT + 16, `${context}: non-inline union ${union.id} below both cards`)
      for (const card of graph.people) {
        const clearance = minRectClearance(union, card)
        assert.ok(clearance >= 16 - 0.1, `${context}: non-inline union ${union.id} clearance ${clearance}px < 16px from ${card.record.id}`)
      }
    }
  }
}

function assertEraBandInvariants(graph, context) {
  const bands = graph.eraBands ?? []
  for (let i = 0; i < bands.length; i += 1) {
    const band = bands[i]
    assert.ok(band.id.length > 0 && band.label.length > 0, `${context}: band ${i} has id & label`)
    assert.ok(band.startYear <= band.endYear, `${context}: band ${band.label} startYear <= endYear`)
    assert.ok(band.height > 0, `${context}: band ${band.label} has positive height`)
    assert.doesNotMatch(band.label, /(?:^|–)-\d|\b0 CE\b/, `${context}: band label ${band.label} uses clean BCE/CE formatting`)
    if (i > 0) {
      assert.ok(bands[i - 1].y + bands[i - 1].height <= band.y + 0.5, `${context}: band ${i - 1} does not overlap band ${i}`)
    }
  }
  if (bands.length > 0 && graph.undatedY !== undefined) {
    const last = bands[bands.length - 1]
    assert.ok(last.y + last.height <= graph.undatedY, `${context}: last era band stops above undatedY`)
  }
}

test('generations() fixes topological root hoisting via iterative partner/co-parent alignment and chronological gravity', () => {
  // Napoleon III's 1820 mistress Eléonore Vergeot (parentless, no partner-of edge — co-parent only)
  // and Napoleon I's 1787 mistress Marie Walewska must NEVER hoist above Carlo Bonaparte (1746) or Charles III (1716).
  const bonapartes = new Map([
    rec('charles3', { label: 'Charles III of Spain', born: date(1716), died: date(1788), children: ['charles4'] }),
    rec('charles4', { label: 'Charles IV', born: date(1748), died: date(1819), parents: ['charles3'], children: ['ferdinand'] }),
    rec('ferdinand', { label: 'Ferdinand', born: date(1784), parents: ['charles4'], partners: ['bride'] }),
    rec('carlo', { label: 'Carlo Bonaparte', born: date(1746), died: date(1785), partners: ['letizia'], children: ['nap1', 'louis'] }),
    rec('letizia', { label: 'Letizia Ramolino', born: date(1750), died: date(1836), partners: ['carlo'], children: ['nap1', 'louis'] }),
    rec('nap1', { label: 'Napoleon I', born: date(1769), died: date(1821), parents: ['carlo', 'letizia'], children: ['alexandre'] }),
    rec('walewska', { label: 'Marie Walewska', born: date(1787), died: date(1817), children: ['alexandre'] }),
    rec('alexandre', { label: 'Alexandre Walewski', born: date(1810), parents: ['nap1', 'walewska'] }),
    rec('louis', { label: 'Louis Bonaparte', born: date(1778), died: date(1846), parents: ['carlo', 'letizia'], children: ['nap3'] }),
    rec('nap3', { label: 'Napoleon III', born: date(1808), died: date(1873), parents: ['louis'], partners: ['eugenie'], children: ['eugene', 'loulou'] }),
    rec('eugenie', { label: 'Empress Eugénie', born: date(1826), died: date(1920), partners: ['nap3'], children: ['loulou'] }),
    rec('loulou', { label: 'Prince Imperial', born: date(1856), parents: ['nap3', 'eugenie'] }),
    // Parentless mistress with NO partner-of edge and an additional unlinked child of her own.
    rec('vergeot', { label: 'Eléonore Vergeot', born: date(1820), died: date(1886), children: ['eugene', 'other_kid'] }),
    rec('eugene', { label: 'Eugène Bure', born: date(1843), parents: ['nap3', 'vergeot'] }),
    rec('other_kid', { label: 'Later Child', born: date(1850), parents: ['vergeot'] }),
    // Connect the Spanish and Bonaparte lines via marriage.
    rec('bride', { label: 'Bonaparte Kinswoman', born: date(1788), parents: ['carlo', 'letizia'], partners: ['ferdinand'] }),
  ].map((entry) => [entry.id, entry]))

  bonapartes.get('carlo').children.push('bride')
  bonapartes.get('letizia').children.push('bride')

  const placed = placeGraph(bonapartes)
  const at = (id) => placed.people.find((person) => person.record.id === id)

  assert.ok(at('vergeot').y > at('carlo').y, 'Eléonore Vergeot sits strictly below Carlo Bonaparte')
  assert.ok(at('vergeot').y > at('louis').y, 'Eléonore Vergeot sits strictly below Louis Bonaparte')
  assert.equal(at('vergeot').y, at('nap3').y, 'Eléonore Vergeot aligns on Napoleon III\'s row')
  assert.equal(at('eugenie').y, at('nap3').y, 'Empress Eugénie aligns on Napoleon III\'s row')
  assert.equal(at('walewska').y, at('nap1').y, 'Marie Walewska aligns on Napoleon I\'s row')
  assert.ok(at('carlo').y > at('charles3').y, 'Carlo Bonaparte (1746) drops chronologically below Charles III (1716)')
  assert.ok(at('other_kid').y > at('vergeot').y, 'Eléonore\'s own child stays strictly below her')

  // Verify strict parent-child invariant on every single edge.
  for (const record of bonapartes.values()) {
    for (const child of record.children) {
      assert.ok(at(record.id).y < at(child).y, `${record.id} must stand strictly above ${child}`)
    }
  }

  // Multi-hop partner chain: 3 consecutive parentless partners all align to row 3.
  const chainPeople = [
    { id: 'r0', label: 'r0', born: 1000, houses: [], ruled: false },
    { id: 'r1', label: 'r1', born: 1030, houses: [], ruled: false },
    { id: 'r2', label: 'r2', born: 1060, houses: [], ruled: false },
    { id: 'r3', label: 'r3', born: 1090, houses: [], ruled: false },
    { id: 'p1', label: 'p1', houses: [], ruled: false },
    { id: 'p2', label: 'p2', houses: [], ruled: false },
    { id: 'p3', label: 'p3', houses: [], ruled: false },
  ]
  const chainEdges = [
    { kind: 'parent-of', subject: 'r0', object: 'r1' },
    { kind: 'parent-of', subject: 'r1', object: 'r2' },
    { kind: 'parent-of', subject: 'r2', object: 'r3' },
    { kind: 'partner-of', subject: 'r3', object: 'p1' },
    { kind: 'partner-of', subject: 'p1', object: 'p2' },
    { kind: 'partner-of', subject: 'p2', object: 'p3' },
  ]
  const chainRows = computeGenerations(chainPeople, chainEdges)
  assert.equal(chainRows.get('p1'), 3)
  assert.equal(chainRows.get('p2'), 3)
  assert.equal(chainRows.get('p3'), 3)

  // Real pack Napoleon III + Eléonore Vergeot check.
  const napStart = treeStart(pack, 'Q7721', 2)
  const napMap = new Map(treePeople(pack, [...napStart.ids, 'Q3051932']).map((entry) => [entry.id, entry]))
  const napPlaced = placeGraph(napMap)
  const byId = new Map(napPlaced.people.map((person) => [person.record.id, person]))
  assert.ok(byId.get('Q3051932').y > byId.get('Q151869').y, 'real pack: Eléonore Vergeot sits below Carlo Bonaparte')
  assert.equal(byId.get('Q3051932').y, byId.get('Q7721').y, 'real pack: Eléonore Vergeot aligns with Napoleon III')
})

test('inline couple rings sit between adjacent spouses and non-inline unions maintain >= 16px clearance from every card', async () => {
  // Adjacent monogamous couple uses inline ring in both sync placeGraph and ELK.
  const monogamous = new Map([
    rec('a', { born: date(1000), partners: ['b'], children: ['k1'] }),
    rec('b', { born: date(1002), partners: ['a'], children: ['k1'] }),
    rec('k1', { born: date(1030), parents: ['a', 'b'] }),
  ].map((entry) => [entry.id, entry]))

  for (const [label, placed] of [
    ['sync monogamous', placeGraph(monogamous)],
    ['ELK monogamous', await layoutGraphWithElk(monogamous)],
  ]) {
    assert.equal(placed.unions.length, 1, `${label}: 1 union`)
    assert.equal(placed.unions[0].inline, true, `${label}: adjacent couple uses inline marriage ring`)
    assertUnionGeometry(placed, label)
  }

  // 3-person spouse chain [b, a, c]: ELK centers hub `a` so BOTH unions are inline marriage rings.
  const chain = new Map([
    rec('a', { born: date(1000), partners: ['b', 'c'], children: ['k1', 'k2'] }),
    rec('b', { born: date(1002), partners: ['a'], children: ['k1'] }),
    rec('c', { born: date(1004), partners: ['a'], children: ['k2'] }),
    rec('k1', { born: date(1030), parents: ['a', 'b'] }),
    rec('k2', { born: date(1032), parents: ['a', 'c'] }),
  ].map((entry) => [entry.id, entry]))

  const elkChain = await layoutGraphWithElk(chain)
  assert.equal(elkChain.unions.length, 2)
  assert.ok(elkChain.unions.every((union) => union.inline === true), 'ELK centers hub spouse so both marriages are inline')
  assertUnionGeometry(elkChain, 'ELK 3-person spouse chain')
  assertUnionGeometry(placeGraph(chain), 'sync 3-person spouse chain')

  // Cross-row couple (uncle marries niece, plus grandfather partnered with grandchild): non-inline safe clearance.
  const crossRow = new Map([
    rec('gf', { born: date(1000), children: ['u', 'm'], partners: ['ch'] }),
    rec('u', { born: date(1030), parents: ['gf'], partners: ['n'], children: ['ch'] }),
    rec('m', { born: date(1032), parents: ['gf'], children: ['n'] }),
    rec('n', { born: date(1060), parents: ['m'], partners: ['u'], children: ['ch'] }),
    rec('ch', { born: date(1085), parents: ['u', 'n'], partners: ['gf'] }),
  ].map((entry) => [entry.id, entry]))

  const placedCross = placeGraph(crossRow)
  const crossUnion = placedCross.unions.find((union) => union.partners.includes('gf') && union.partners.includes('ch'))
  assert.ok(crossUnion, 'cross-row union created')
  assert.equal(crossUnion.inline, false, 'cross-row union is non-inline')
  assertUnionGeometry(placedCross, 'cross-row unions')
})

test('wrapWideRows never merges disconnected horizontal clusters across empty space', () => {
  const clusterA = Array.from({ length: 4 }, (_, index) => ({ id: `a${index}`, x: index * (FAMILY_CARD_WIDTH + COLUMN_GAP), y: 0 }))
  const clusterB = Array.from({ length: 5 }, (_, index) => ({ id: `b${index}`, x: 2400 + index * (FAMILY_CARD_WIDTH + COLUMN_GAP), y: 0 }))
  const wrapped = wrapWideRows([...clusterA, ...clusterB])
  // Neither cluster exceeds ROW_LIMIT=7 on its own, so neither should fold or shift toward the middle!
  assert.ok(wrapped.every((person) => person.y === 0), 'two small disconnected clusters stay on y=0 instead of folding together')
  assert.deepEqual(
    wrapped.filter((p) => p.id.startsWith('a')).map((p) => p.x),
    clusterA.map((p) => p.x),
    'left cluster stays untouched',
  )
  assert.deepEqual(
    wrapped.filter((p) => p.id.startsWith('b')).map((p) => p.x),
    clusterB.map((p) => p.x),
    'right cluster stays untouched',
  )
})

test('wide sibling sets stay on ONE honest generation row with collapsible SiblingRail metadata', async () => {
  // 12 children of a couple (1 ruler + 1 child with a grandchild + 10 leaf siblings).
  const kids = Array.from({ length: 12 }, (_, index) =>
    rec(`k${index}`, {
      label: `Child ${index}`,
      born: date(900 + index),
      ruled: index === 9,
      parents: ['p1', 'p2'],
      children: index === 11 ? ['gk'] : [],
    }),
  )
  const records = new Map([
    rec('p1', { label: 'King', born: date(860), ruled: true, partners: ['p2'], children: kids.map((k) => k.id) }),
    rec('p2', { label: 'Queen', born: date(865), partners: ['p1'], children: kids.map((k) => k.id) }),
    ...kids,
    rec('gk', { label: 'Grandchild', born: date(940), parents: ['k11'] }),
  ].map((entry) => [entry.id, entry]))

  for (const [label, run] of [
    ['placeGraph', (expanded) => Promise.resolve(placeGraph(records, expanded ? { expandedRails: expanded } : undefined))],
    ['layoutGraphWithElk(chronological)', (expanded) => layoutGraphWithElk(records, { preset: 'chronological', expandedRails: expanded })],
    ['layoutGraphWithElk(compact)', (expanded) => layoutGraphWithElk(records, { preset: 'compact', expandedRails: expanded })],
  ]) {
    const collapsed = await run(undefined)
    assert.equal(collapsed.siblingRails.length, 1, `${label}: creates 1 sibling rail`)
    const rail = collapsed.siblingRails[0]
    assert.equal(rail.visibleIds.length, ROW_LIMIT, `${label}: shows ROW_LIMIT (7) visible siblings`)
    assert.equal(rail.hiddenIds.length, 5, `${label}: collapses 5 excess leaf siblings`)
    assert.ok(rail.visibleIds.includes('k11'), `${label}: keeps child with loaded grandchild visible`)
    assert.ok(rail.visibleIds.includes('k9'), `${label}: prioritizes ruled child into visibleIds`)

    // Every visible sibling stands on ONE honest generation row (identical Y).
    const siblingYs = new Set(rail.visibleIds.map((id) => collapsed.people.find((p) => p.record.id === id).y))
    assert.equal(siblingYs.size, 1, `${label}: all visible siblings share ONE honest generation row`)

    // Rail chip sits cleanly without overlapping any card.
    assertNoCardOverlaps(collapsed.people, `${label} collapsed`)
    for (const card of collapsed.people) {
      const overlapsRailX = rail.x + RAIL_CHIP_WIDTH > card.x && rail.x < card.x + FAMILY_CARD_WIDTH
      const overlapsRailY = rail.y + FAMILY_CARD_HEIGHT > card.y && rail.y < card.y + FAMILY_CARD_HEIGHT
      assert.ok(!(overlapsRailX && overlapsRailY), `${label}: rail chip overlaps card ${card.record.id}`)
    }

    // Expanding the rail reveals ALL 12 children on ONE single generation row (no stacked rows!).
    const expanded = await run(new Set([rail.id]))
    assert.equal(expanded.siblingRails.length, 0, `${label}: expanded rail disappears`)
    assert.equal(expanded.people.length, records.size, `${label}: all 12 children + parents + grandchild shown`)
    const allChildYs = new Set(kids.map((k) => expanded.people.find((p) => p.record.id === k.id).y))
    assert.equal(allChildYs.size, 1, `${label}: expanded 12 children stay on ONE honest generation row`)
    assertNoCardOverlaps(expanded.people, `${label} expanded`)
  }

  // Real pack Harald Fairhair (24 children in treeStart): verify single-row rail & zero union collisions!
  const haraldStart = treeStart(pack, 'Q206123', 1)
  const haraldRecords = new Map(treePeople(pack, haraldStart.ids).map((entry) => [entry.id, entry]))
  const haraldPlaced = await layoutGraphWithElk(haraldRecords, { preset: 'chronological' })
  assert.ok(haraldPlaced.siblingRails.length >= 1, 'Harald Fairhair produces sibling rail(s) for his wide brood')
  assertNoCardOverlaps(haraldPlaced.people, 'Harald Fairhair ELK')
  assertUnionGeometry(haraldPlaced, 'Harald Fairhair ELK')
})

test('eraBands groups dated cards into clean non-overlapping BCE/CE editorial swimlanes and respects undatedY', async () => {
  // King of Kings spans 559 BCE to 628 CE plus undated shelf.
  const kingPage = officeHolders(pack, 'Q938153', {}, 0, 40)
  const kingRecords = new Map(kingPage.people.map((entry) => [entry.id, entry]))
  const syncKing = placeGraph(kingRecords)
  const elkKing = await layoutGraphWithElk(kingRecords, { preset: 'chronological' })

  for (const [label, graph] of [['sync King of Kings', syncKing], ['ELK King of Kings', elkKing]]) {
    assert.ok(graph.eraBands.length >= 2 && graph.eraBands.length <= 8, `${label}: calm band count (${graph.eraBands.length})`)
    assert.ok(graph.eraBands.some((band) => band.label.includes('BCE')), `${label}: formats BCE bands`)
    assert.ok(graph.eraBands.some((band) => band.label.includes('CE')), `${label}: formats CE bands`)
    assertEraBandInvariants(graph, label)
  }

  // All-undated graph has no era bands.
  const undated = new Map([rec('u1', { children: ['u2'] }), rec('u2', { parents: ['u1'] })].map((entry) => [entry.id, entry]))
  assert.deepEqual(computeEraBands(placeGraph(undated).people), [])
})

test('layoutGraphWithElk supports chronological, compact, and dynasty presets with routePoints and zero overlaps', async () => {
  // Empty and single-node edge cases.
  const empty = await layoutGraphWithElk(new Map())
  assert.deepEqual(empty.people, [])
  assert.deepEqual(empty.eraBands, [])

  const single = await layoutGraphWithElk(new Map([['only', rec('only', { born: date(900) })]]))
  assert.equal(single.people.length, 1)
  assert.equal(single.eraBands.length, 1)

  // Real Monarch of Norway page 0 (multi-dynasty, multiple houses, bridging relatives, couples).
  const norwayPage = officeHolders(pack, 'Q1294765', {}, 0, 40)
  const norwayRecords = new Map(norwayPage.people.map((entry) => [entry.id, entry]))

  const chrono = await layoutGraphWithElk(norwayRecords, { preset: 'chronological' })
  const compact = await layoutGraphWithElk(norwayRecords, { preset: 'compact' })
  const dynasty = await layoutGraphWithElk(norwayRecords, { preset: 'dynasty' })

  for (const [label, graph] of [['chronological', chrono], ['compact', compact], ['dynasty', dynasty]]) {
    assert.ok(graph.people.length > 0, `${label}: places people`)
    assertNoCardOverlaps(graph.people, `Norway ${label}`)
    assertUnionGeometry(graph, `Norway ${label}`)
    assertEraBandInvariants(graph, `Norway ${label}`)

    // Every descent link carries valid orthogonal routePoints.
    const descentLinks = graph.links.filter((link) => link.kind === 'descent')
    assert.ok(descentLinks.length > 0, `${label}: has descent links`)
    for (const link of descentLinks) {
      assert.ok(Array.isArray(link.routePoints) && link.routePoints.length >= 2, `${label}: descent link ${link.id} has routePoints`)
      for (const pt of link.routePoints) {
        assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `${label}: finite routePoint on ${link.id}`)
      }
    }
  }

  // Compact preset uses strictly tighter area than chronological.
  assert.ok(
    compact.width * compact.height < chrono.width * chrono.height,
    `compact area (${Math.round(compact.width * compact.height)}) should be smaller than chronological (${Math.round(chrono.width * chrono.height)})`,
  )

  // Dynasty preset clusters members of each house cleanly in distinct non-overlapping house boxes.
  const twoHouses = new Map([
    rec('a1', { born: date(900), houses: [{ id: 'H1', label: 'House Alpha' }], children: ['a2', 'b2'] }),
    rec('a2', { born: date(930), houses: [{ id: 'H1', label: 'House Alpha' }], parents: ['a1'] }),
    rec('b1', { born: date(905), houses: [{ id: 'H2', label: 'House Beta' }], children: ['b2'] }),
    rec('b2', { born: date(935), houses: [{ id: 'H2', label: 'House Beta' }], parents: ['a1', 'b1'] }),
    rec('u1', { label: 'Undated Lone', houses: [] }),
  ].map((entry) => [entry.id, entry]))

  const dynastyTwo = await layoutGraphWithElk(twoHouses, { preset: 'dynasty' })
  assertNoCardOverlaps(dynastyTwo.people, 'twoHouses dynasty')
  assertUnionGeometry(dynastyTwo, 'twoHouses dynasty')
  assert.ok(dynastyTwo.undatedY !== undefined, 'dynasty preset places undated components on shelf with undatedY')
  const byIdTwo = new Map(dynastyTwo.people.map((person) => [person.record.id, person]))
  assert.ok(byIdTwo.get('u1').y >= dynastyTwo.undatedY, 'undated card sits on or below undatedY')
  assert.ok(byIdTwo.get('a1').y < byIdTwo.get('a2').y, 'House Alpha keeps parent above child')
  assert.ok(byIdTwo.get('b1').y < byIdTwo.get('b2').y, 'House Beta keeps parent above child')
  // House Alpha and House Beta members occupy disjoint horizontal spans since they are contemporary dynasties.
  const alphaXs = [byIdTwo.get('a1').x, byIdTwo.get('a2').x]
  const betaXs = [byIdTwo.get('b1').x, byIdTwo.get('b2').x]
  const alphaMax = Math.max(...alphaXs) + FAMILY_CARD_WIDTH
  const betaMin = Math.min(...betaXs)
  const betaMax = Math.max(...betaXs) + FAMILY_CARD_WIDTH
  const alphaMin = Math.min(...alphaXs)
  assert.ok(alphaMax <= betaMin || betaMax <= alphaMin, 'contemporary dynasty subgraphs stay cleanly separated horizontally')
})

test('lineage-elk.worker handleElkWorkerRequest round-trips records, preset, and expandedRails cleanly', async () => {
  const kids = Array.from({ length: 9 }, (_, i) => rec(`c${i}`, { born: date(1130 + i), parents: ['p'] }))
  const records = [rec('p', { born: date(1100), children: kids.map((k) => k.id) }), ...kids]

  const collapsedRes = await handleElkWorkerRequest({
    requestId: 7,
    records,
    preset: 'chronological',
    expandedRails: [],
  })
  assert.equal(collapsedRes.requestId, 7)
  assert.equal(collapsedRes.error, undefined)
  assert.equal(collapsedRes.placed.siblingRails.length, 1)

  const railId = collapsedRes.placed.siblingRails[0].id
  const expandedRes = await handleElkWorkerRequest({
    requestId: 8,
    records,
    preset: 'compact',
    expandedRails: [railId],
  })
  assert.equal(expandedRes.requestId, 8)
  assert.equal(expandedRes.error, undefined)
  assert.equal(expandedRes.placed.siblingRails.length, 0)
  assert.equal(expandedRes.placed.people.length, 10)
})

test('useElkLayout returns immediate frame-0 synchronous placeGraph() in SSR/Node without blank flash', () => {
  const family = new Map([
    rec('p1', { label: 'Parent 1', born: date(900), partners: ['p2'], children: ['c1'] }),
    rec('p2', { label: 'Parent 2', born: date(904), partners: ['p1'], children: ['c1'] }),
    rec('c1', { label: 'Child 1', born: date(930), parents: ['p1', 'p2'] }),
  ].map((entry) => [entry.id, entry]))

  let captured = null
  function Probe() {
    captured = useElkLayout(family, { preset: 'chronological' })
    return React.createElement('div', { 'data-count': captured.placed.people.length })
  }

  const html = renderToStaticMarkup(React.createElement(Probe))
  assert.match(html, /data-count="3"/)
  assert.ok(captured !== null)
  assert.equal(captured.placed.people.length, 3, 'frame 0 already has all 3 placed people')
  assert.equal(captured.placed.unions.length, 1, 'frame 0 already has inline couple union')
  assert.equal(captured.placed.unions[0].inline, true)
  assert.equal(captured.isElk, false, 'frame 0 starts with synchronous fallback before async ELK')
})

test('Fairhair dynasty multi-partner sibling rails have strictly unique IDs and expand/collapse cleanly in placeGraph, ELK, and worker', async () => {
  const fairhairHouse = houseMembers(pack, 'Q2628452', 0, 100)
  assert.ok(fairhairHouse && fairhairHouse.people.length >= 30)
  const records = new Map(fairhairHouse.people.map((entry) => [entry.id, entry]))

  const syncCollapsed = placeGraph(records)
  const syncRailIds = syncCollapsed.siblingRails.map((rail) => rail.id)
  assert.equal(new Set(syncRailIds).size, syncRailIds.length, 'placeGraph emits strictly unique sibling rail IDs')

  const haraldRail = syncCollapsed.siblingRails.find((rail) => rail.id === 'rail|Q206123')
  assert.ok(haraldRail, 'Harald Fairhair produces a single merged sibling rail')
  assert.ok(haraldRail.hiddenIds.length >= 10, `expected merged hidden siblings >= 10, got ${haraldRail.hiddenIds.length}`)
  const hiddenCount = haraldRail.hiddenIds.length

  // Expanding in placeGraph increases visible people by exact hiddenCount and reveals every hidden sibling.
  const syncExpanded = placeGraph(records, { expandedRails: new Set([haraldRail.id]) })
  assert.equal(syncExpanded.people.length, syncCollapsed.people.length + hiddenCount)
  assert.equal(syncExpanded.siblingRails.some((rail) => rail.id === haraldRail.id), false)
  for (const hiddenId of haraldRail.hiddenIds) {
    assert.ok(syncExpanded.people.some((person) => person.record.id === hiddenId), `placeGraph reveals ${hiddenId}`)
  }
  assertNoCardOverlaps(syncExpanded.people, 'Fairhair placeGraph expanded')

  // Expanding & collapsing in layoutGraphWithElk across all 3 presets matches exact rail IDs and counts.
  for (const preset of ['chronological', 'compact', 'dynasty']) {
    const elkCollapsed = await layoutGraphWithElk(records, { preset })
    const elkRailIds = elkCollapsed.siblingRails.map((rail) => rail.id)
    assert.equal(new Set(elkRailIds).size, elkRailIds.length, `ELK(${preset}) emits strictly unique sibling rail IDs`)
    assert.deepEqual([...elkRailIds].sort(), [...syncRailIds].sort(), `ELK(${preset}) rail IDs match placeGraph exactly`)

    const elkHaraldRail = elkCollapsed.siblingRails.find((rail) => rail.id === haraldRail.id)
    assert.ok(elkHaraldRail)
    assert.equal(elkHaraldRail.hiddenIds.length, hiddenCount)

    const elkExpanded = await layoutGraphWithElk(records, { preset, expandedRails: new Set([haraldRail.id]) })
    assert.equal(elkExpanded.people.length, elkCollapsed.people.length + hiddenCount, `ELK(${preset}) expands by +${hiddenCount}`)
    assert.equal(elkExpanded.siblingRails.some((rail) => rail.id === haraldRail.id), false)
    for (const hiddenId of haraldRail.hiddenIds) {
      assert.ok(elkExpanded.people.some((person) => person.record.id === hiddenId), `ELK(${preset}) reveals ${hiddenId}`)
    }
    assertNoCardOverlaps(elkExpanded.people, `Fairhair ELK(${preset}) expanded`)

    // Collapsing back restores exact collapsed count and rail.
    const elkReCollapsed = await layoutGraphWithElk(records, { preset, expandedRails: new Set() })
    assert.equal(elkReCollapsed.people.length, elkCollapsed.people.length)
    assert.ok(elkReCollapsed.siblingRails.some((rail) => rail.id === haraldRail.id))
  }

  // Worker round-trip expands Harald's rail cleanly too.
  const workerRes = await handleElkWorkerRequest({
    requestId: 99,
    records: [...records.values()],
    preset: 'chronological',
    expandedRails: [haraldRail.id],
  })
  assert.equal(workerRes.error, undefined)
  assert.equal(workerRes.placed.people.length, syncCollapsed.people.length + hiddenCount)
  assert.equal(workerRes.placed.siblingRails.some((rail) => rail.id === haraldRail.id), false)
})
