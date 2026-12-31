// Phase 3 Hourglass Focus Mode (entitree-flex) + Pedigree-Collapse Jump Badges + Companion Radial Fan tests.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'

import {
  HOURGLASS_CARD_HEIGHT,
  HOURGLASS_CARD_WIDTH,
  buildHourglassLayout,
  buildRadialFanLayout,
  missingHourglassIds,
  missingRadialFanIds,
} from '../src/domain/lineage-hourglass.ts'
import { treeRecord } from '../server/lineage/lineage-pack.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const date = (year, precision = 9) => ({ year, precision })
const house = (id, label = id) => ({ id, label })

function makeRecord(id, label, extra = {}) {
  return {
    id,
    label,
    houses: [],
    ruled: false,
    parents: [],
    children: [],
    partners: [],
    ...extra,
  }
}

/**
 * Napoleon III royal intermarriage graph:
 * - Ancestors: Louis Bonaparte + Hortense de Beauharnais -> Carlo Bonaparte + Letizia Ramolino,
 *   Alexandre de Beauharnais + Joséphine de Beauharnais (plus unloaded great-grandparents!)
 * - Pedigree-collapse royal loop: Joséphine is ALSO spouse of Napoleon I (Louis Bonaparte's brother /
 *   Carlo & Letizia's son — Napoleon III's uncle!).
 * - Docked spouse rail: Empress Eugénie (primary) + Eléonore Vergeot (parentless mistress, must stay
 *   on Napoleon III's focal row — NEVER hoisted above Carlo Bonaparte!).
 * - Focal siblings: Napoléon Louis Bonaparte & Charles Louis Bonaparte.
 * - Descendants: Napoléon, Prince Imperial (with Eugénie), Alexandre Bure & Eugène Bure (with Vergeot),
 *   plus a 2nd-generation grandchild (and an unloaded 3rd-gen great-grandchild).
 */
function buildNapoleonFixture() {
  const bonaparte = house('Q112581', 'House of Bonaparte')
  const beauharnais = house('Q168421', 'House of Beauharnais')
  const montijo = house('Q200001', 'House of Montijo')

  const list = [
    makeRecord('nap3', 'Napoleon III', {
      born: date(1808),
      died: date(1873),
      ruled: true,
      reign: { start: date(1848), end: date(1852) },
      houses: [bonaparte],
      parents: ['louis', 'hortense'],
      partners: ['eugenie', 'vergeot', 'unloaded-partner'],
      children: ['prince-imperial', 'alexandre-bure', 'eugene-bure'],
    }),
    makeRecord('eugenie', 'Empress Eugénie', {
      born: date(1826),
      died: date(1920),
      houses: [montijo],
      partners: ['nap3'],
      children: ['prince-imperial'],
    }),
    makeRecord('vergeot', 'Eléonore Vergeot', {
      born: date(1820),
      died: date(1886),
      houses: [],
      // Deliberately 0 parents — in topological layouts this hoisted her into 1716!
      parents: [],
      partners: ['nap3'],
      children: ['alexandre-bure', 'eugene-bure'],
    }),
    makeRecord('nap-louis', 'Napoléon Louis Bonaparte', {
      born: date(1804),
      died: date(1831),
      houses: [bonaparte],
      parents: ['louis', 'hortense'],
    }),
    makeRecord('charles-louis', 'Napoléon Charles Bonaparte', {
      born: date(1802),
      died: date(1807),
      houses: [bonaparte],
      parents: ['louis', 'hortense'],
    }),
    makeRecord('louis', 'Louis Bonaparte', {
      born: date(1778),
      died: date(1846),
      ruled: true,
      houses: [bonaparte],
      parents: ['carlo', 'letizia'],
      partners: ['hortense'],
      children: ['charles-louis', 'nap-louis', 'nap3'],
    }),
    makeRecord('hortense', 'Hortense de Beauharnais', {
      born: date(1783),
      died: date(1837),
      houses: [beauharnais],
      parents: ['alexandre', 'josephine'],
      partners: ['louis'],
      children: ['charles-louis', 'nap-louis', 'nap3'],
    }),
    makeRecord('carlo', 'Carlo Bonaparte', {
      born: date(1746),
      died: date(1785),
      houses: [bonaparte],
      parents: ['giuseppe-bonaparte', 'maria-saveria'], // unloaded great-grandparents!
      partners: ['letizia'],
      children: ['nap1', 'louis'],
    }),
    makeRecord('letizia', 'Letizia Ramolino', {
      born: date(1750),
      died: date(1836),
      houses: [bonaparte],
      parents: ['giovanni-ramolino', 'angela-pietrasanta'],
      partners: ['carlo'],
      children: ['nap1', 'louis'],
    }),
    makeRecord('alexandre', 'Alexandre de Beauharnais', {
      born: date(1760),
      died: date(1794),
      houses: [beauharnais],
      parents: ['francois-beauharnais', 'marie-henriette'],
      partners: ['josephine'],
      children: ['hortense'],
    }),
    makeRecord('josephine', 'Joséphine de Beauharnais', {
      born: date(1763),
      died: date(1814),
      houses: [beauharnais],
      parents: ['joseph-tascher', 'rose-claire'],
      partners: ['alexandre', 'nap1'],
      children: ['hortense'],
    }),
    makeRecord('nap1', 'Napoleon I', {
      born: date(1769),
      died: date(1821),
      ruled: true,
      houses: [bonaparte],
      parents: ['carlo', 'letizia'],
      partners: ['josephine'],
      children: ['nap2'],
    }),
    makeRecord('prince-imperial', 'Napoléon, Prince Imperial', {
      born: date(1856),
      died: date(1879),
      houses: [bonaparte],
      parents: ['nap3', 'eugenie'],
      children: [],
    }),
    makeRecord('alexandre-bure', 'Alexandre Bure', {
      born: date(1845),
      died: date(1882),
      houses: [],
      parents: ['nap3', 'vergeot'],
      children: ['georges-bure'],
    }),
    makeRecord('eugene-bure', 'Eugène Bure', {
      born: date(1843),
      died: date(1910),
      houses: [],
      parents: ['nap3', 'vergeot'],
      children: ['unloaded-grandchild'],
    }),
    makeRecord('georges-bure', 'Georges Bure', {
      born: date(1878),
      died: date(1950),
      houses: [],
      parents: ['alexandre-bure'],
      children: ['unloaded-great-grandchild'],
    }),
  ]
  return new Map(list.map((rec) => [rec.id, rec]))
}

// Geometry helpers to verify zero overlaps and zero edge crossings.
function assertNoCardOverlaps(layout, context) {
  for (let i = 0; i < layout.nodes.length; i += 1) {
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const a = layout.nodes[i]
      const b = layout.nodes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.ok(
        !(overlapX && overlapY),
        `${context}: overlap between ${a.record.label} (${a.x},${a.y}) and ${b.record.label} (${b.x},${b.y})`,
      )
    }
  }
}

function edgePolylineSegments(layout) {
  const nodeById = new Map(layout.nodes.map((n) => [n.id, n]))
  const unionById = new Map(layout.unions.map((u) => [u.id, u]))

  const anchorOf = (id, side) => {
    const u = unionById.get(id)
    if (u) {
      const cx = u.x + u.size / 2
      const cy = u.y + u.size / 2
      if (side === 'l') return { x: u.x, y: cy }
      if (side === 'r') return { x: u.x + u.size, y: cy }
      if (side === 't') return { x: cx, y: u.y }
      return { x: cx, y: u.y + u.size }
    }
    const n = nodeById.get(id)
    assert.ok(n, `missing endpoint ${id}`)
    if (side === 'l') return { x: n.x, y: n.y + n.height / 2 }
    if (side === 'r') return { x: n.x + n.width, y: n.y + n.height / 2 }
    if (side === 't') return { x: n.x + n.width / 2, y: n.y }
    return { x: n.x + n.width / 2, y: n.y + n.height }
  }

  const segments = []
  for (const edge of layout.edges) {
    const horizontal = edge.kind === 'couple' || edge.kind === 'partner-rail' || edge.kind === 'sibling-rail'
    if (horizontal) {
      const p0 = anchorOf(edge.from, 'r')
      const p1 = anchorOf(edge.to, 'l')
      segments.push({ edge, a: p0, b: p1 })
    } else {
      const p0 = anchorOf(edge.from, 'b')
      const p3 = anchorOf(edge.to, 't')
      const midY = edge.channelY ?? (p0.y + p3.y) / 2
      if (Math.abs(p0.x - p3.x) < 0.5) {
        segments.push({ edge, a: p0, b: p3 })
      } else {
        const p1 = { x: p0.x, y: midY }
        const p2 = { x: p3.x, y: midY }
        segments.push({ edge, a: p0, b: p1 }, { edge, a: p1, b: p2 }, { edge, a: p2, b: p3 })
      }
    }
  }
  return segments
}

// Strict interior crossing between an orthogonal horizontal and vertical segment (shared bus /
// shared endpoint junctions from the same source node are allowed tree forks, never crossings).
function strictlyCrosses(s1, s2) {
  if (s1.edge.id === s2.edge.id) return false
  if (s1.edge.from === s2.edge.from || s1.edge.to === s2.edge.to) return false
  const eps = 0.5
  const h1 = Math.abs(s1.a.y - s1.b.y) < eps
  const v1 = Math.abs(s1.a.x - s1.b.x) < eps
  const h2 = Math.abs(s2.a.y - s2.b.y) < eps
  const v2 = Math.abs(s2.a.x - s2.b.x) < eps

  if (h1 && v2) {
    const minX = Math.min(s1.a.x, s1.b.x)
    const maxX = Math.max(s1.a.x, s1.b.x)
    const minY = Math.min(s2.a.y, s2.b.y)
    const maxY = Math.max(s2.a.y, s2.b.y)
    return s2.a.x > minX + eps && s2.a.x < maxX - eps && s1.a.y > minY + eps && s1.a.y < maxY - eps
  }
  if (v1 && h2) return strictlyCrosses(s2, s1)
  return false
}

function assertZeroEdgeCrossings(layout, context) {
  const segs = edgePolylineSegments(layout)
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      assert.equal(
        strictlyCrosses(segs[i], segs[j]),
        false,
        `${context}: edge crossing between ${segs[i].edge.id} and ${segs[j].edge.id}`,
      )
    }
  }
}

test('buildHourglassLayout on Napoleon III: docked spouse rail, zero crossings, no root hoisting, and Joséphine pedigree loop badge', () => {
  const records = buildNapoleonFixture()

  // Default mode: primary partner inline, secondary partner collapsed into spouseRail.hiddenPartners.
  const compact = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 2, downGenerations: 2 })
  assertNoCardOverlaps(compact, 'nap3 compact')
  assertZeroEdgeCrossings(compact, 'nap3 compact')

  const focal = compact.nodes.find((n) => n.role === 'focal')
  const eugenie = compact.nodes.find((n) => n.personId === 'eugenie')
  const louis = compact.nodes.find((n) => n.personId === 'louis')
  const carlo = compact.nodes.find((n) => n.personId === 'carlo')
  const josephine = compact.nodes.find((n) => n.personId === 'josephine')
  const prince = compact.nodes.find((n) => n.personId === 'prince-imperial')
  const alexBure = compact.nodes.find((n) => n.personId === 'alexandre-bure')
  const georgesBure = compact.nodes.find((n) => n.personId === 'georges-bure')

  assert.ok(focal && eugenie && louis && carlo && josephine && prince && alexBure && georgesBure)
  assert.equal(focal.personId, 'nap3')
  assert.equal(eugenie.role, 'partner')
  assert.equal(eugenie.isPrimaryPartner, true)
  assert.equal(eugenie.y, focal.y, 'primary partner sits on focal row')
  assert.ok(eugenie.x > focal.x + HOURGLASS_CARD_WIDTH, 'primary partner sits to the right of focal')
  assert.ok(compact.unions.some((u) => u.isFocalUnion && u.partnerPersonIds.includes('nap3') && u.partnerPersonIds.includes('eugenie')))

  // Secondary partner Eléonore Vergeot is collapsed into spouseRail.hiddenPartners, NOT hoisted.
  assert.equal(compact.nodes.some((n) => n.personId === 'vergeot'), false)
  assert.deepEqual(compact.spouseRail.hiddenPartners.map((p) => p.id), ['vergeot'])
  assert.deepEqual(compact.spouseRail.unloadedPartnerIds, ['unloaded-partner'])
  assert.equal(compact.spouseRail.totalPartnerCount, 3)

  // Secondary-partner children carry clean `via Eléonore Vergeot` annotation without crossing lines.
  assert.equal(alexBure.viaPartner?.id, 'vergeot')
  assert.equal(alexBure.viaPartner?.label, 'Eléonore Vergeot')
  assert.equal(prince.viaPartner, undefined)

  // Siblings collapsed into left sibling chip metadata.
  assert.equal(compact.siblingRail.visibleSiblings.length, 0)
  assert.equal(compact.siblingRail.hiddenSiblings.length, 2)
  assert.equal(compact.siblingRail.totalSiblingCount, 2)

  // Ancestors sit strictly above focal; descendants strictly below focal.
  assert.ok(carlo.y < louis.y && louis.y < focal.y, 'strictly ordered upward ancestor rows')
  assert.ok(focal.y < prince.y && prince.y < georgesBure.y, 'strictly ordered downward descendant rows')

  // Pedigree-collapse loop detected on Joséphine de Beauharnais -> Napoleon I (aunt/uncle)!
  assert.ok(josephine.pedigreeLoops.length >= 1, 'Joséphine must carry a pedigree-collapse loop badge')
  const nap1Loop = josephine.pedigreeLoops.find((loop) => loop.targetPersonId === 'nap1')
  assert.ok(nap1Loop, 'Joséphine loop badge targets Napoleon I')
  assert.match(nap1Loop.label, /Napoleon I/i)
  assert.match(nap1Loop.label, /aunt\/uncle/i)
  assert.equal(nap1Loop.targetNodeId, louis.id, 'anchors to Louis Bonaparte on the paternal branch')

  // Verify NO diagonal edge connects Joséphine to Napoleon I / Carlo / Letizia / Louis.
  assert.equal(
    compact.edges.some((e) => e.from.includes('nap1') || e.to.includes('nap1')),
    false,
    'no crossing diagonal edge drawn to off-spine Napoleon I',
  )

  // Expanded spouse & sibling rails: Eléonore Vergeot docks on Napoleon III's EXACT Y row, NEVER above ancestors!
  const expanded = buildHourglassLayout(records, {
    focalId: 'nap3',
    upGenerations: 2,
    downGenerations: 2,
    showAllPartners: true,
    showSiblings: true,
  })
  assertNoCardOverlaps(expanded, 'nap3 expanded rails')
  assertZeroEdgeCrossings(expanded, 'nap3 expanded rails')

  const expandedFocal = expanded.nodes.find((n) => n.role === 'focal')
  const vergeotNode = expanded.nodes.find((n) => n.personId === 'vergeot')
  const expandedEugenie = expanded.nodes.find((n) => n.personId === 'eugenie')
  const expandedAncestors = expanded.nodes.filter((n) => n.generation < 0)
  const expandedSiblings = expanded.nodes.filter((n) => n.role === 'sibling')

  assert.ok(vergeotNode, 'Eléonore Vergeot placed when showAllPartners is true')
  assert.equal(vergeotNode.role, 'partner')
  assert.equal(vergeotNode.y, expandedFocal.y, 'Eléonore Vergeot sits on exact same Y as Napoleon III')
  assert.ok(vergeotNode.x > expandedEugenie.x + HOURGLASS_CARD_WIDTH, 'Eléonore Vergeot docks right of Empress Eugénie')
  for (const anc of expandedAncestors) {
    assert.ok(vergeotNode.y > anc.y + HOURGLASS_CARD_HEIGHT, `Eléonore Vergeot must never float above ancestor ${anc.record.label}`)
  }
  assert.equal(expandedSiblings.length, 2, 'both brothers expand onto focal row left rail')
  for (const sib of expandedSiblings) {
    assert.equal(sib.y, expandedFocal.y, 'siblings sit on exact same Y as focal')
    assert.ok(sib.x + HOURGLASS_CARD_WIDTH < expandedFocal.x, 'siblings sit cleanly left of focal')
  }
})

test('buildHourglassLayout respects ↑/↓ generation limits (1..5), clamps bounds, and stays deterministic across calls', () => {
  const records = buildNapoleonFixture()

  const gen11 = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 1, downGenerations: 1 })
  assertNoCardOverlaps(gen11, 'gen 1/1')
  assertZeroEdgeCrossings(gen11, 'gen 1/1')

  assert.equal(gen11.upGenerations, 1)
  assert.equal(gen11.downGenerations, 1)
  assert.equal(gen11.nodes.filter((n) => n.generation === -1).length, 2, 'parents included at upGen=1')
  assert.equal(gen11.nodes.filter((n) => n.generation <= -2).length, 0, 'grandparents excluded at upGen=1')
  assert.equal(gen11.nodes.filter((n) => n.generation === 1).length, 3, 'children included at downGen=1')
  assert.equal(gen11.nodes.filter((n) => n.generation >= 2).length, 0, 'grandchildren excluded at downGen=1')

  // Clipped parents and children report accurate hiddenParents / hiddenChildren counts.
  const louisGen1 = gen11.nodes.find((n) => n.personId === 'louis')
  const alexBureGen1 = gen11.nodes.find((n) => n.personId === 'alexandre-bure')
  assert.equal(louisGen1.hiddenParents, 2, 'Louis reports 2 hidden parents when upGen=1')
  assert.equal(alexBureGen1.hiddenChildren, 1, 'Alexandre Bure reports 1 hidden child when downGen=1')

  // Out-of-range generation counts clamp safely into [1, 5].
  const clampedLow = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 0, downGenerations: -3 })
  assert.equal(clampedLow.upGenerations, 1)
  assert.equal(clampedLow.downGenerations, 1)
  const clampedHigh = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 99, downGenerations: 12 })
  assert.equal(clampedHigh.upGenerations, 5)
  assert.equal(clampedHigh.downGenerations, 5)

  // Missing focalId degrades cleanly without throwing.
  const missing = buildHourglassLayout(records, { focalId: 'does-not-exist' })
  assert.equal(missing.nodes.length, 0)
  assert.equal(missing.edges.length, 0)

  // Determinism across consecutive calls with varying tree shapes (verifies entitree-flex contour isolation!).
  const wideTree = new Map([
    makeRecord('root', 'Root', { parents: ['p1', 'p2'] }),
    makeRecord('p1', 'P1', { parents: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], children: ['root'] }),
    makeRecord('p2', 'P2', { children: ['root'] }),
    ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id) => makeRecord(id, id, { children: ['p1'] })),
  ].map((r) => [r.id, r]))

  const firstRun = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 2, downGenerations: 2 })
  buildHourglassLayout(wideTree, { focalId: 'root', upGenerations: 3, downGenerations: 1 })
  const secondRun = buildHourglassLayout(records, { focalId: 'nap3', upGenerations: 2, downGenerations: 2 })

  assert.deepEqual(
    firstRun.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
    secondRun.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
    'entitree-flex layout coordinates stay 100% deterministic across calls',
  )
})

test('buildHourglassLayout detects Ahnentafel double-ancestor pedigree collapse without crossings or infinite recursion', () => {
  // First-cousin marriage: Focal's parents share the exact same parents (grandparents repeated!).
  const records = new Map([
    makeRecord('child', 'Carlos II', { parents: ['father', 'mother'] }),
    makeRecord('father', 'Philip IV', { parents: ['shared-gp1', 'shared-gp2'], partners: ['mother'], children: ['child'] }),
    makeRecord('mother', 'Mariana', { parents: ['shared-gp1', 'shared-gp2'], partners: ['father'], children: ['child'] }),
    makeRecord('shared-gp1', 'Shared Ancestor A', { parents: ['gg1'], partners: ['shared-gp2'], children: ['father', 'mother'] }),
    makeRecord('shared-gp2', 'Shared Ancestor B', { partners: ['shared-gp1'], children: ['father', 'mother'] }),
    makeRecord('gg1', 'Great-Grandparent', { children: ['shared-gp1'] }),
  ].map((r) => [r.id, r]))

  const layout = buildHourglassLayout(records, { focalId: 'child', upGenerations: 3, downGenerations: 1 })
  assertNoCardOverlaps(layout, 'double-ancestor pedigree collapse')
  assertZeroEdgeCrossings(layout, 'double-ancestor pedigree collapse')

  const gp1Slots = layout.nodes.filter((n) => n.personId === 'shared-gp1')
  assert.equal(gp1Slots.length, 2, 'shared grandparent appears in both paternal and maternal pedigree slots')
  assert.equal(gp1Slots.filter((n) => !n.isDuplicate).length, 1, 'one canonical slot')
  assert.equal(gp1Slots.filter((n) => n.isDuplicate).length, 1, 'one duplicate leaf slot')

  // Great-grandparent expands only once (under canonical slot), preventing exponential blowup.
  assert.equal(layout.nodes.filter((n) => n.personId === 'gg1').length, 1)

  // Both occurrences carry reciprocal clickable pedigree-collapse jump badges pointing to each other.
  assert.ok(gp1Slots[0].pedigreeLoops.some((loop) => loop.targetNodeId === gp1Slots[1].id && loop.targetPersonId === 'shared-gp1'))
  assert.ok(gp1Slots[1].pedigreeLoops.some((loop) => loop.targetNodeId === gp1Slots[0].id && loop.targetPersonId === 'shared-gp1'))
})

test('missingHourglassIds and missingRadialFanIds identify unloaded relatives cleanly per depth', () => {
  const records = buildNapoleonFixture()

  // At upGen=1, downGen=1: parents (louis, hortense) and children (prince, alex, eugene) are loaded,
  // so only focal's unloaded partner ('unloaded-partner') is missing — NOT depth-2 parents or depth-2 children!
  const depth1 = missingHourglassIds(records, 'nap3', 1, 1)
  assert.deepEqual(depth1, ['unloaded-partner'])

  // At upGen=2, downGen=2: Carlo/Letizia/Alexandre/Joséphine are loaded (at depth 2), so their parents
  // are depth 3 (still NOT requested!), while Eugène Bure's unloaded child IS depth 2 (requested!).
  const depth2 = missingHourglassIds(records, 'nap3', 2, 2)
  assert.ok(depth2.includes('unloaded-partner'))
  assert.ok(depth2.includes('unloaded-grandchild'))
  assert.equal(depth2.includes('giuseppe-bonaparte'), false, 'depth-3 parent not fetched at upGen=2')
  assert.equal(depth2.includes('unloaded-great-grandchild'), false, 'depth-3 child not fetched at downGen=2')

  // At upGen=3, downGen=3: now great-grandparents & great-grandchildren ARE surfaced cleanly!
  const depth3 = missingHourglassIds(records, 'nap3', 3, 3)
  assert.ok(depth3.includes('giuseppe-bonaparte'))
  assert.ok(depth3.includes('joseph-tascher'))
  assert.ok(depth3.includes('unloaded-great-grandchild'))
  assert.equal(new Set(depth3).size, depth3.length, 'deduplicated IDs')

  // Unloaded focal returns [focalId].
  assert.deepEqual(missingHourglassIds(records, 'unknown-qid', 2, 2), ['unknown-qid'])

  // Radial fan missing IDs respect generation depth.
  assert.deepEqual(missingRadialFanIds(records, 'nap3', 2), [])
  const fan3 = missingRadialFanIds(records, 'nap3', 3)
  assert.ok(fan3.includes('giuseppe-bonaparte'))
  assert.ok(fan3.includes('rose-claire'))
  assert.equal(fan3.includes('unloaded-grandchild'), false, 'radial fan never requests descendants')
})

test('buildRadialFanLayout produces valid SVG arc geometry, supports 6+ generations, flags duplicates, and handles cycles safely', () => {
  // Build a 6-generation ancestor tree with a deliberate pedigree-collapse duplicate at gen 2.
  const houseA = house('H1', 'House Alpha')
  const houseB = house('H2', 'House Beta')
  const records = new Map()
  const add = (id, label, parents, houses = []) => {
    records.set(id, makeRecord(id, label, { parents, houses }))
  }

  add('p0', 'Focal Ruler', ['p1', 'p2'], [houseA])
  add('p1', 'Father', ['g1', 'g2'], [houseA])
  add('p2', 'Mother', ['g2', 'g3'], [houseB]) // g2 repeated -> pedigree collapse!
  add('g1', 'Grandparent 1', ['gg1', 'gg2'], [houseA])
  add('g2', 'Shared Grandparent', ['gg3', 'gg4'], [houseB])
  add('g3', 'Grandparent 3', [], [houseB])
  add('gg1', 'Great-GP 1', ['ggg1', 'ggg2'], [houseA])
  add('gg2', 'Great-GP 2', [], [houseA])
  add('gg3', 'Great-GP 3', [], [houseB])
  add('gg4', 'Great-GP 4', [], [houseB])
  add('ggg1', '2nd Great-GP', ['gggg1'], [houseA])
  add('ggg2', '2nd Great-GP B', [], [houseA])
  add('gggg1', '3rd Great-GP', ['ggggg1'], [houseA])
  add('ggggg1', '4th Great-GP (Gen 6)', [], [houseA])

  const fan6 = buildRadialFanLayout(records, 'p0', 6)
  assert.equal(fan6.maxGenerations, 6)
  assert.equal(fan6.totalSlots, 1 + 2 + 4 + 8 + 16 + 32 + 64, '127 total sectors across gen 0..6')
  assert.equal(fan6.sectors.length, 127)
  assert.ok(fan6.outerRadius > fan6.centerRadius)

  // Every single sector has valid SVG arc path, finite coordinates, monotonic angles, and valid radii.
  for (const sector of fan6.sectors) {
    assert.ok(sector.pathD.startsWith('M '), `sector ${sector.ahnentafel} starts with M`)
    assert.ok(sector.pathD.includes(' A '), `sector ${sector.ahnentafel} contains SVG arc command`)
    assert.ok(sector.pathD.endsWith(' Z'), `sector ${sector.ahnentafel} closes path`)
    assert.equal(/NaN|Infinity|undefined/u.test(sector.pathD), false, `sector ${sector.ahnentafel} has no NaN/Infinity`)
    assert.ok(Number.isFinite(sector.labelPos.x) && Number.isFinite(sector.labelPos.y) && Number.isFinite(sector.labelPos.angle))
    assert.ok(sector.innerRadius < sector.outerRadius)
    assert.ok(sector.startAngle >= -Math.PI - 1e-9 && sector.endAngle <= 1e-9 && sector.endAngle > sector.startAngle)
  }

  // Gen 6 ancestor reached cleanly.
  const gen6Person = fan6.sectors.find((s) => s.generation === 6 && s.person?.id === 'ggggg1')
  assert.ok(gen6Person, 'generation 6 ancestor placed in ring 6')
  assert.equal(gen6Person.houseId, 'H1')

  // Duplicate ancestor flagged properly.
  const g2Sectors = fan6.sectors.filter((s) => s.person?.id === 'g2')
  assert.equal(g2Sectors.length, 2)
  assert.equal(g2Sectors[0].isDuplicate, false)
  assert.equal(g2Sectors[1].isDuplicate, true)
  assert.equal(g2Sectors[1].duplicateOfAhnentafel, g2Sectors[0].ahnentafel)
  assert.ok(fan6.duplicateCount >= 1)

  // Cycle resilience: cyclic parent pointers never loop infinitely.
  const cyclic = new Map([
    makeRecord('a', 'A', { parents: ['b'] }),
    makeRecord('b', 'B', { parents: ['a'] }),
  ].map((r) => [r.id, r]))
  const cyclicFan = buildRadialFanLayout(cyclic, 'a', 5)
  assert.equal(cyclicFan.sectors.length, 1 + 2 + 4 + 8 + 16 + 32)
  assert.equal(cyclicFan.sectors.filter((s) => s.person?.id === 'a').length, 1, 'cycle cut cleanly along ancestor path')
})

test('real Wikidata lineage pack smoke test: Napoleon III (Q7721) builds overlap-free hourglass and radial fan', () => {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
  assert.ok(resource, 'lineage resource catalog entry present')
  const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
  const pack = JSON.parse(gunzipSync(bytes).toString('utf8'))

  // Gather a 3-hop neighborhood around Napoleon III (Q7721) straight from the real pack.
  const loaded = new Map()
  const queue = [{ id: 'Q7721', depth: 0 }]
  while (queue.length > 0) {
    const { id, depth } = queue.shift()
    if (loaded.has(id) || !pack.people[id]) continue
    const rec = treeRecord(pack, id)
    loaded.set(id, rec)
    if (depth < 3) {
      for (const nextId of [...rec.parents, ...rec.children, ...rec.partners]) {
        if (!loaded.has(nextId)) queue.push({ id: nextId, depth: depth + 1 })
      }
    }
  }
  assert.ok(loaded.has('Q7721'), 'Napoleon III loaded from real lineage pack')

  const layout = buildHourglassLayout(loaded, {
    focalId: 'Q7721',
    upGenerations: 2,
    downGenerations: 2,
    showAllPartners: true,
    showSiblings: true,
  })
  assertNoCardOverlaps(layout, 'real Q7721 hourglass')
  assertZeroEdgeCrossings(layout, 'real Q7721 hourglass')

  const focal = layout.nodes.find((n) => n.role === 'focal')
  assert.equal(focal.personId, 'Q7721')
  const partners = layout.nodes.filter((n) => n.role === 'partner')
  assert.ok(partners.some((p) => p.record.label.includes('Vergeot')), 'real Wikidata co-parent Eléonore Vergeot docks in spouse rail')
  for (const partner of partners) {
    assert.equal(partner.y, focal.y, `real partner ${partner.record.label} docked on focal Y row`)
  }
  const realJosephine = layout.nodes.find((n) => n.record.label.includes('Joséphine'))
  assert.ok(realJosephine && realJosephine.pedigreeLoops.length >= 1, 'real Wikidata Joséphine carries pedigree-collapse loop badge')

  const fan = buildRadialFanLayout(loaded, 'Q7721', 5)
  assert.ok(fan.recordedCount >= 5, `expected >= 5 recorded ancestors in real Q7721 fan, got ${fan.recordedCount}`)
  for (const sector of fan.sectors) {
    assert.equal(/NaN|Infinity/u.test(sector.pathD), false)
  }
})

test('HourglassView and RadialFanChart satisfy integration prop contracts, controls, and accessibility hooks', async () => {
  const [hourglassSrc, radialSrc] = await Promise.all([
    readFile(new URL('../src/components/lineage/HourglassView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/RadialFanChart.tsx', import.meta.url), 'utf8'),
  ])

  // HourglassView props contract & controls.
  assert.match(hourglassSrc, /export interface HourglassViewProperties/)
  assert.match(hourglassSrc, /export function HourglassView/)
  assert.match(hourglassSrc, /renderTopLeftToolbar\?:\s*ReactNode/)
  assert.match(hourglassSrc, /renderTopLeftBanner\?:\s*ReactNode/)
  assert.match(hourglassSrc, /renderRightCard\?:\s*ReactNode/)
  assert.match(hourglassSrc, /onEnsurePeople\?:/)
  assert.match(hourglassSrc, /Radial Fan/)
  assert.match(hourglassSrc, /Decrease ancestor generations/)
  assert.match(hourglassSrc, /Increase ancestor generations/)
  assert.match(hourglassSrc, /Decrease descendant generations/)
  assert.match(hourglassSrc, /Increase descendant generations/)
  assert.match(hourglassSrc, /Center hourglass on/)
  assert.match(hourglassSrc, /useReducedMotion/)
  assert.match(hourglassSrc, /pedigreeLoops/)

  // Bug #2 invariants: bands never block pointer clicks, person/chip nodes stay clickable,
  // crosshair pivot button is subtly visible on non-focal cards (never opacity-0), and dimmed cards stay legible.
  assert.match(hourglassSrc, /const DIMMED = 0\.62/)
  assert.match(hourglassSrc, /id,\s*type:\s*'band'[\s\S]*?style:\s*\{\s*pointerEvents:\s*'none'\s*\}/)
  assert.match(hourglassSrc, /id:\s*node\.id,\s*type:\s*'person'[\s\S]*?style:\s*\{\s*pointerEvents:\s*'all'\s*\}/)
  assert.match(hourglassSrc, /type:\s*'railChip'[\s\S]*?style:\s*\{\s*pointerEvents:\s*'all'\s*\}/)
  assert.match(hourglassSrc, /'group relative grid cursor-pointer/)
  assert.match(hourglassSrc, /opacity-55 group-hover:opacity-100 group-focus-within:opacity-100/)
  assert.doesNotMatch(hourglassSrc, /opacity-0 group-hover:opacity-100/)
  assert.match(hourglassSrc, /title=\{`Center hourglass on \$\{record\.label\}`\}/)

  // RadialFanChart contract & accessibility.
  assert.match(radialSrc, /export interface RadialFanChartProperties/)
  assert.match(radialSrc, /export function RadialFanChart/)
  assert.match(radialSrc, /buildRadialFanLayout/)
  assert.match(radialSrc, /useReducedMotion/)
  assert.match(radialSrc, /Pedigree collapse/)
  assert.match(radialSrc, /Center fan on/)
})

test('real Wikidata pack: Eystein Glumra (Jarls of Møre) hourglass places non-house relatives without overlaps', () => {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
  const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
  const pack = JSON.parse(gunzipSync(bytes).toString('utf8'))

  const loaded = new Map()
  const queue = [{ id: 'Q5423032', depth: 0 }]
  while (queue.length > 0) {
    const { id, depth } = queue.shift()
    if (loaded.has(id) || !pack.people[id]) continue
    const rec = treeRecord(pack, id)
    loaded.set(id, rec)
    if (depth < 2) {
      for (const nextId of [...rec.parents, ...rec.children, ...rec.partners]) {
        if (!loaded.has(nextId)) queue.push({ id: nextId, depth: depth + 1 })
      }
    }
  }
  const layout = buildHourglassLayout(loaded, { focalId: 'Q5423032', upGenerations: 2, downGenerations: 2 })
  assertNoCardOverlaps(layout, 'Eystein Glumra hourglass')
  assertZeroEdgeCrossings(layout, 'Eystein Glumra hourglass')
  assert.ok(layout.nodes.some((n) => n.personId === 'Q5423032' && n.role === 'focal'))
  assert.ok(layout.nodes.length >= 3, 'includes spouse and descendant cards beside Eystein Glumra')
})
