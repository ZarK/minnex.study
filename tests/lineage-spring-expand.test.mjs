// Unit tests for Phase 1 Elastic Spring Drag & Collision Physics (`lineage-spring.ts`,
// `use-spring-graph.ts`) and the Honest Steerable Expansion Engine (`use-family-graph.ts`).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  createIslandSpringSimulation,
  createLineageSpringSimulation,
} from '../src/domain/lineage-spring.ts'

const tsModuleUrl = import.meta.resolve('typescript')
const tsxLoader = `
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from ${JSON.stringify(tsModuleUrl)}

const STUB_PREFIX = 'data:text/javascript,'
function stub(source) {
  return { url: STUB_PREFIX + encodeURIComponent(source), shortCircuit: true }
}

function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.css')) return stub('export default {}')
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: decodeURIComponent(url.slice(STUB_PREFIX.length)), shortCircuit: true }
  }
  if (url.endsWith('.tsx') || url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(raw, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(tsxLoader), import.meta.url)

const {
  computeLiveUnionPositions,
  resolvePersonSpringLinks,
  useSpringGraph,
} = await import('../src/components/lineage/use-spring-graph.ts')

const {
  ALL_EXPANSION_DIRECTIONS,
  DEFAULT_EXPAND_CAP,
  DEFAULT_EXPANSION_DIRECTIONS,
  MAX_EXPAND_NODES,
  MAX_HARD_CAP,
  branchExpansionCandidates,
  clampSoftCap,
  computeCapReached,
  unseenRelativeIdsByDirections,
  useFamilyGraph,
} = await import('../src/components/lineage/use-family-graph.ts')

const CARD_W = 190
const CARD_H = 70

function rectDistance(a, b) {
  const gapX = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)))
  const gapY = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)))
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (overlapX > 0 && overlapY > 0) return -Math.min(overlapX, overlapY)
  return Math.hypot(gapX, gapY)
}

function makeRecord(id, overrides = {}) {
  return {
    id,
    label: id,
    houses: [],
    ruled: false,
    parents: [],
    children: [],
    partners: [],
    siblings: [],
    ...overrides,
  }
}

// ---- 1. Elastic Peek & Collision Physics (`lineage-spring.ts`) ----------------------------------

test('Elastic Peek: dragging tugs linked kin proportionally (couple > descent > sibling), stranger stays still, release springs all home', () => {
  const sim = createLineageSpringSimulation({
    nodes: [
      { id: 'harald', x: 300, y: 100, width: CARD_W, height: CARD_H },
      { id: 'gyda', x: 560, y: 100, width: CARD_W, height: CARD_H },
      { id: 'haakon', x: 300, y: 260, width: CARD_W, height: CARD_H },
      { id: 'brother', x: 40, y: 100, width: CARD_W, height: CARD_H },
      { id: 'stranger', x: 1100, y: 100, width: CARD_W, height: CARD_H },
    ],
    links: [
      { a: 'harald', b: 'gyda', kind: 'couple' },
      { a: 'harald', b: 'haakon', kind: 'descent' },
      { a: 'harald', b: 'brother', kind: 'sibling' },
    ],
  })

  assert.equal(sim.settled, true, 'starts settled at exact home anchors')
  assert.equal(sim.dragTether, null)
  assert.equal(sim.pinnedCount, 0)

  // Grab Harald and pull diagonally down-right by (+160, +90).
  sim.grab('harald', 300, 100)
  sim.move('harald', 460, 190)
  assert.equal(sim.settled, false)
  assert.ok(sim.alpha >= 0.35)
  assert.deepEqual(sim.dragTether, { id: 'harald', anchorX: 300, anchorY: 100, x: 460, y: 190 })

  for (let i = 0; i < 60; i++) sim.tick()

  const haraldPos = sim.getPosition('harald')
  const gydaPos = sim.getPosition('gyda')
  const haakonPos = sim.getPosition('haakon')
  const brotherPos = sim.getPosition('brother')
  const strangerPos = sim.getPosition('stranger')

  assert.deepEqual(haraldPos, { x: 460, y: 190 }, 'held node tracks pointer directly')

  const gydaLean = Math.hypot(gydaPos.x - 560, gydaPos.y - 100)
  const haakonLean = Math.hypot(haakonPos.x - 300, haakonPos.y - 260)
  const brotherLean = Math.hypot(brotherPos.x - 40, brotherPos.y - 100)
  const strangerLean = Math.hypot(strangerPos.x - 1100, strangerPos.y - 100)

  assert.ok(gydaLean > 20 && gydaLean < 140, `spouse leans noticeably without flying away (${gydaLean.toFixed(1)}px)`)
  assert.ok(haakonLean > 10 && haakonLean < gydaLean, `child leans medium, less than spouse (${haakonLean.toFixed(1)}px < ${gydaLean.toFixed(1)}px)`)
  assert.ok(brotherLean > 3 && brotherLean < haakonLean, `sibling leans gently, less than child (${brotherLean.toFixed(1)}px < ${haakonLean.toFixed(1)}px)`)
  assert.equal(strangerLean, 0, 'unlinked stranger does not move')
  assert.ok(gydaPos.x > 560 && gydaPos.y > 100, 'spouse leans toward the drag direction')
  assert.ok(haakonPos.x > 300 && haakonPos.y > 260, 'child leans toward the drag direction')

  // Default release (Elastic Peek): card and all leaning kin glide cleanly home.
  sim.release('harald', { pin: false })
  assert.equal(sim.dragTether, null)
  assert.equal(sim.pinnedCount, 0)
  assert.equal(sim.settled, false)

  const ticks = sim.settleAtOnce()
  assert.ok(ticks > 0 && ticks < 400, `settles smoothly in ${ticks} ticks`)
  assert.equal(sim.settled, true)
  assert.deepEqual(sim.getPosition('harald'), { x: 300, y: 100 })
  assert.deepEqual(sim.getPosition('gyda'), { x: 560, y: 100 })
  assert.deepEqual(sim.getPosition('haakon'), { x: 300, y: 260 })
  assert.deepEqual(sim.getPosition('brother'), { x: 40, y: 100 })
})

test('2-pass rounded-rectangle AABB repulsion keeps >= 14px clearance during drag and Option+drop pin, and tidy() springs all home', () => {
  const sim = createLineageSpringSimulation({
    nodes: [
      { id: 'a', x: 0, y: 0, width: CARD_W, height: CARD_H },
      { id: 'b', x: 240, y: 0, width: CARD_W, height: CARD_H },
      { id: 'c', x: 480, y: 0, width: CARD_W, height: CARD_H },
    ],
    padding: 14,
  })

  // Drag card A directly on top of card B's home slot (240, 0) and hold.
  sim.grab('a', 0, 0)
  sim.move('a', 240, 0)
  for (let i = 0; i < 40; i++) sim.tick()

  const aHeld = sim.getNode('a')
  const bYielded = sim.getNode('b')
  const cYielded = sim.getNode('c')
  assert.ok(rectDistance(aHeld, bYielded) >= 13.9, `B yields smoothly to >= 14px clearance (got ${rectDistance(aHeld, bYielded).toFixed(2)})`)
  assert.ok(rectDistance(bYielded, cYielded) >= 13.9, `B and C also never overlap (got ${rectDistance(bYielded, cYielded).toFixed(2)})`)

  // Pin A in place via Option+drop (`pin: true`).
  sim.release('a', { pin: true })
  assert.equal(sim.pinnedCount, 1)
  assert.equal(sim.pinnedIds.has('a'), true)

  sim.settleAtOnce()
  assert.equal(sim.settled, true)
  assert.deepEqual(sim.getPosition('a'), { x: 240, y: 0 }, 'pinned card stays locked where placed')
  assert.ok(rectDistance(sim.getNode('a'), sim.getNode('b')) >= 13.9, 'neighbor stays reflowed with >= 14px gap after settle')
  assert.ok(rectDistance(sim.getNode('b'), sim.getNode('c')) >= 13.9, 'chain neighbors remain non-overlapping')

  // Pin C explicitly, then unpin A alone.
  sim.pinNode('c', { x: 600, y: 50 })
  assert.equal(sim.pinnedCount, 2)
  sim.unpinNode('a')
  assert.equal(sim.pinnedCount, 1)
  assert.equal(sim.pinnedIds.has('a'), false)
  assert.equal(sim.pinnedIds.has('c'), true)
  sim.settleAtOnce()
  assert.deepEqual(sim.getPosition('a'), { x: 0, y: 0 }, 'unpinned A springs back home')
  assert.deepEqual(sim.getPosition('c'), { x: 600, y: 50 }, 'still-pinned C stays locked')

  // Tidy clears all pins, heats to >= 0.65, and springs everyone home.
  sim.tidy()
  assert.equal(sim.pinnedCount, 0)
  assert.ok(sim.alpha >= 0.65)
  assert.equal(sim.settled, false)

  sim.settleAtOnce()
  assert.equal(sim.settled, true)
  assert.deepEqual(sim.getPosition('a'), { x: 0, y: 0 })
  assert.deepEqual(sim.getPosition('b'), { x: 240, y: 0 })
  assert.deepEqual(sim.getPosition('c'), { x: 480, y: 0 })
})

test('setTargets with bloomFrom spawns new cards near originId and blooms them smoothly to final anchors', () => {
  const sim = createLineageSpringSimulation({
    nodes: [
      { id: 'root', x: 200, y: 80, width: CARD_W, height: CARD_H },
    ],
  })

  const expandedAnchors = [
    { id: 'root', x: 200, y: 80, width: CARD_W, height: CARD_H },
    { id: 'c1', x: 0, y: 260, width: CARD_W, height: CARD_H },
    { id: 'c2', x: 240, y: 260, width: CARD_W, height: CARD_H },
    { id: 'c3', x: 480, y: 260, width: CARD_W, height: CARD_H },
  ]

  sim.setTargets(expandedAnchors, {
    bloomFrom: { originId: 'root', addedIds: new Set(['c1', 'c2', 'c3']) },
    links: [
      { a: 'root', b: 'c1', kind: 'descent' },
      { a: 'root', b: 'c2', kind: 'descent' },
      { a: 'root', b: 'c3', kind: 'descent' },
    ],
  })

  assert.equal(sim.settled, false, 'bloom wakes the simulation')
  for (const childId of ['c1', 'c2', 'c3']) {
    const startPos = sim.getPosition(childId)
    const distFromOrigin = Math.hypot(startPos.x - 200, startPos.y - 80)
    assert.ok(distFromOrigin < 60, `${childId} spawns close to originId (${distFromOrigin.toFixed(1)}px)`)
    assert.ok(startPos.y < 140, `${childId} has not teleported to y=260 yet`)
  }

  // After a few ticks, cards are in flight between origin and final anchors, and root stays steady.
  for (let i = 0; i < 8; i++) sim.tick()
  assert.ok(sim.getPosition('c2').y > 110 && sim.getPosition('c2').y < 255, 'mid-bloom interpolation in progress')
  assert.deepEqual(sim.getPosition('root'), { x: 200, y: 80 }, 'origin card stays rock-steady while children bloom outward')

  // Full settlement lands every card crisply on its layout anchor with zero overlap.
  sim.settleAtOnce()
  assert.equal(sim.settled, true)
  assert.deepEqual(sim.getPosition('c1'), { x: 0, y: 260 })
  assert.deepEqual(sim.getPosition('c2'), { x: 240, y: 260 })
  assert.deepEqual(sim.getPosition('c3'), { x: 480, y: 260 })

  // Removing nodes on collapse drops them cleanly.
  sim.setTargets([{ id: 'root', x: 200, y: 80, width: CARD_W, height: CARD_H }])
  assert.equal(sim.nodes.length, 1)
  assert.equal(sim.getPosition('c1'), undefined)
})

test('AABB sweep-and-prune scales smoothly to 260 nodes with coincident spawn separation and zero NaN', () => {
  const nodes = []
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 20; col++) {
      nodes.push({
        id: `n_${row}_${col}`,
        x: col * (CARD_W + 30),
        y: row * (CARD_H + 50),
        width: CARD_W,
        height: CARD_H,
      })
    }
  }
  const sim = createLineageSpringSimulation({ nodes })
  sim.pinNode('n_5_5', { x: 6 * (CARD_W + 30), y: 5 * (CARD_H + 50) })

  const started = performance.now()
  sim.settleAtOnce()
  const elapsedMs = performance.now() - started

  assert.equal(sim.settled, true)
  assert.ok(elapsedMs < 500, `260-node collision settled fast (${elapsedMs.toFixed(1)}ms)`)
  for (const node of sim.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y), 'no NaN positions')
  }
  const pinned = sim.getNode('n_5_5')
  const displaced = sim.getNode('n_5_6')
  assert.ok(rectDistance(pinned, displaced) >= 13.9, 'exact coincident pin separates neighbor cleanly')
})

// ---- 2. Draggable Dynasty Islands Buoy Physics --------------------------------------------------

test('createIslandSpringSimulation: dragging an island parts neighbors like buoys, stays placed on drop, and tidy() springs archipelago home', () => {
  const sim = createIslandSpringSimulation({
    islands: [
      { id: 'fairhair', x: 0, y: 0, width: 280, height: 150 },
      { id: 'hardrada', x: 350, y: 0, width: 280, height: 150 },
      { id: 'sverre', x: 700, y: 0, width: 280, height: 150 },
    ],
    padding: 28,
  })

  assert.equal(sim.settled, true)
  assert.equal(sim.placedIds.size, 0)

  // Drag Fairhair island onto Hardrada's slot.
  sim.grab('fairhair', 0, 0)
  sim.move('fairhair', 350, 0)
  for (let i = 0; i < 40; i++) sim.tick()

  assert.ok(
    rectDistance(sim.getIsland('fairhair'), sim.getIsland('hardrada')) >= 27.5,
    'neighbor island glides politely aside with >= 28px gutter',
  )

  // Drop keeps Fairhair placed like a Minnex Photos group (`group.placed = true`).
  sim.release('fairhair')
  assert.equal(sim.placedIds.has('fairhair'), true)
  sim.settleAtOnce()
  assert.equal(sim.settled, true)
  assert.ok(sim.getPosition('fairhair').x > 250, 'placed island holds its new spot')
  assert.ok(rectDistance(sim.getIsland('fairhair'), sim.getIsland('hardrada')) >= 27.5)
  assert.ok(rectDistance(sim.getIsland('hardrada'), sim.getIsland('sverre')) >= 27.5)

  // Tidy resets all placed islands and springs the archipelago home.
  sim.tidy()
  assert.equal(sim.placedIds.size, 0)
  sim.settleAtOnce()
  assert.deepEqual(sim.getPosition('fairhair'), { x: 0, y: 0 })
  assert.deepEqual(sim.getPosition('hardrada'), { x: 350, y: 0 })
  assert.deepEqual(sim.getPosition('sverre'), { x: 700, y: 0 })

  // Explicit Elastic Peek drop (`keepPlaced: false`) glides an island back home too.
  sim.grab('hardrada', 350, 0)
  sim.moveBy('hardrada', 80, 120)
  sim.release('hardrada', { keepPlaced: false })
  assert.equal(sim.placedIds.has('hardrada'), false)
  sim.settleAtOnce()
  assert.deepEqual(sim.getPosition('hardrada'), { x: 350, y: 0 })
})

test('rounded-rectangle corner repulsion glides smoothly without NaN when cards meet corner-to-corner', () => {
  const sim = createLineageSpringSimulation({
    nodes: [
      { id: 'a', x: 0, y: 0, width: CARD_W, height: CARD_H },
      { id: 'b', x: 240, y: 120, width: CARD_W, height: CARD_H },
    ],
    padding: 14,
  })
  // Place A's bottom-right corner within 4px diagonally of B's top-left corner.
  sim.pinNode('a', { x: 240 - CARD_W - 4, y: 120 - CARD_H - 4 })
  sim.settleAtOnce()
  assert.equal(sim.settled, true)
  const a = sim.getNode('a')
  const b = sim.getNode('b')
  assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y))
  assert.ok(rectDistance(a, b) >= 13.9, `corner clearance maintained (${rectDistance(a, b).toFixed(2)}px)`)
})

// ---- 3. `useSpringGraph` Helpers, Dynamic Union Tracking & SSR ----------------------------------

test('resolvePersonSpringLinks translates union-mediated couple and descent edges into person-to-person springs', () => {
  const unions = [
    { id: 'union|p1|p2', x: 205, y: 30, partners: ['p1', 'p2'], inline: true },
  ]
  const links = [
    { from: 'p1', to: 'union|p1|p2', kind: 'couple' },
    { from: 'p2', to: 'union|p1|p2', kind: 'couple' },
    { from: 'union|p1|p2', to: 'c1', kind: 'descent' },
    { from: 'p3', to: 'c2', kind: 'descent' },
    { from: 'p1', to: 'sib1', kind: 'sibling' },
  ]
  const resolved = resolvePersonSpringLinks(links, unions)
  assert.deepEqual(resolved, [
    { a: 'p1', b: 'p2', kind: 'couple' },
    { a: 'p1', b: 'c1', kind: 'descent' },
    { a: 'p2', b: 'c1', kind: 'descent' },
    { a: 'p3', b: 'c2', kind: 'descent' },
    { a: 'p1', b: 'sib1', kind: 'sibling' },
  ])
})

test('computeLiveUnionPositions keeps marriage rings centered between live partner positions during drag (never stranded)', () => {
  const homePeople = new Map([
    ['p1', { id: 'p1', x: 0, y: 100, width: CARD_W, height: CARD_H }],
    ['p2', { id: 'p2', x: 230, y: 100, width: CARD_W, height: CARD_H }],
  ])
  const unions = [
    { id: 'union|p1|p2', x: 205, y: 130, partners: ['p1', 'p2'], inline: true },
  ]

  // At rest: exact layout coordinates preserved.
  const restPositions = new Map([
    ['p1', { x: 0, y: 100 }],
    ['p2', { x: 230, y: 100 }],
  ])
  assert.deepEqual(computeLiveUnionPositions(unions, restPositions, homePeople).get('union|p1|p2'), { x: 205, y: 130 })

  // Drag p1 by (+120, -60) while p2 leans (+40, -20): union shifts by average (+80, -40).
  const draggedPositions = new Map([
    ['p1', { x: 120, y: 40 }],
    ['p2', { x: 270, y: 80 }],
  ])
  assert.deepEqual(computeLiveUnionPositions(unions, draggedPositions, homePeople).get('union|p1|p2'), { x: 285, y: 90 })
})

test('useSpringGraph initializes cleanly in React and exposes full API contract', () => {
  let observed = null
  function Harness() {
    observed = useSpringGraph({
      placedPeople: [
        { id: 'p1', x: 0, y: 0, width: CARD_W, height: CARD_H },
        { id: 'p2', x: 230, y: 0, width: CARD_W, height: CARD_H },
      ],
      links: [
        { from: 'p1', to: 'union|p1|p2', kind: 'couple' },
        { from: 'p2', to: 'union|p1|p2', kind: 'couple' },
      ],
      unions: [{ id: 'union|p1|p2', x: 205, y: 30, partners: ['p1', 'p2'], inline: true }],
      reducedMotion: true,
    })
    return createElement('div', null, `${observed.positions.size}:${observed.unionPositions.size}`)
  }

  const html = renderToStaticMarkup(createElement(Harness))
  assert.equal(html, '<div>2:1</div>')
  assert.equal(observed.pinnedCount, 0)
  assert.equal(observed.pinnedIds.size, 0)
  assert.equal(observed.dragTether, null)
  assert.equal(observed.isAnimating, false)
  assert.deepEqual(observed.positions.get('p1'), { x: 0, y: 0 })
  assert.deepEqual(observed.unionPositions.get('union|p1|p2'), { x: 205, y: 30 })
  for (const fn of ['onDragStart', 'onDrag', 'onDragStop', 'pinNode', 'unpinNode', 'tidy']) {
    assert.equal(typeof observed[fn], 'function', `exposes ${fn}`)
  }
})

// ---- 4. Honest Steerable Expansion Engine (`use-family-graph.ts`) -------------------------------

test('Expansion defaults honor User Decision #2 (all 4 directions ON) and backward-compatible caps', () => {
  assert.equal(DEFAULT_EXPAND_CAP, 250)
  assert.equal(MAX_EXPAND_NODES, 250)
  assert.equal(MAX_HARD_CAP, 1000)
  assert.deepEqual(DEFAULT_EXPANSION_DIRECTIONS, {
    ancestors: true,
    descendants: true,
    spouses: true,
    extended: true,
  })
  assert.deepEqual(ALL_EXPANSION_DIRECTIONS, DEFAULT_EXPANSION_DIRECTIONS)
})

test('unseenRelativeIdsByDirections connects European houses by default and isolates direct bloodline when extended=false', () => {
  // Loaded royal web around Harald Fairhair:
  //   halfdan (father) -> harald (focus) <-> gyda (spouse)
  //                               |
  //                             haakon (child) <-> thora (in-law spouse)
  // Unloaded relatives:
  //   - gudrod: father of halfdan (direct ancestor)
  //   - ragnhild: partner of halfdan (ancestor's spouse)
  //   - harald_sib: sibling of harald (extended)
  //   - eirik_hordaland: father of gyda (in-law ancestor)
  //   - gyda_bro: sibling of gyda (in-law extended)
  //   - haakon_child: child of haakon (direct descendant)
  //   - thora_dad: father of thora (in-law ancestor)
  //   - harald_wife2: unloaded partner of harald (direct spouse)
  const records = new Map([
    ['harald', makeRecord('harald', {
      ruled: true,
      parents: ['halfdan'],
      children: ['haakon'],
      partners: ['gyda', 'harald_wife2'],
      siblings: ['harald_sib'],
    })],
    ['halfdan', makeRecord('halfdan', {
      parents: ['gudrod'],
      children: ['harald'],
      partners: ['ragnhild'],
    })],
    ['gyda', makeRecord('gyda', {
      parents: ['eirik_hordaland'],
      partners: ['harald'],
      siblings: ['gyda_bro'],
    })],
    ['haakon', makeRecord('haakon', {
      ruled: true,
      parents: ['harald'],
      children: ['haakon_child'],
      partners: ['thora'],
    })],
    ['thora', makeRecord('thora', {
      parents: ['thora_dad'],
      partners: ['haakon'],
    })],
  ])

  // Default (all 4 ON): connects across in-laws and siblings!
  const defaultIds = unseenRelativeIdsByDirections(records, DEFAULT_EXPANSION_DIRECTIONS, 'harald')
  assert.deepEqual(
    new Set(defaultIds),
    new Set(['harald_wife2', 'harald_sib', 'gudrod', 'ragnhild', 'eirik_hordaland', 'gyda_bro', 'haakon_child', 'thora_dad']),
  )
  // BFS focus ordering puts Harald's own immediate unloaded kin before 2-hop relatives.
  assert.ok(defaultIds.indexOf('harald_wife2') < defaultIds.indexOf('thora_dad'))

  // Extended OFF: stays strictly on Harald's direct bloodline + direct spouses (excludes in-law parents & siblings!).
  const bloodlineOnly = unseenRelativeIdsByDirections(
    records,
    { ancestors: true, descendants: true, spouses: true, extended: false },
    'harald',
  )
  assert.deepEqual(
    new Set(bloodlineOnly),
    new Set(['harald_wife2', 'gudrod', 'ragnhild', 'haakon_child']),
  )
  assert.ok(!bloodlineOnly.includes('eirik_hordaland'), 'excludes spouse father when extended=false')
  assert.ok(!bloodlineOnly.includes('gyda_bro'), 'excludes spouse sibling when extended=false')
  assert.ok(!bloodlineOnly.includes('thora_dad'), 'excludes child-in-law father when extended=false')
  assert.ok(!bloodlineOnly.includes('harald_sib'), 'excludes siblings when extended=false')

  // Single-direction filters work independently.
  assert.deepEqual(
    unseenRelativeIdsByDirections(records, { ancestors: true, descendants: false, spouses: false, extended: false }, 'harald'),
    ['gudrod'],
  )
  assert.deepEqual(
    unseenRelativeIdsByDirections(records, { ancestors: false, descendants: true, spouses: false, extended: false }, 'harald'),
    ['haakon_child'],
  )
  assert.deepEqual(
    unseenRelativeIdsByDirections(records, { ancestors: false, descendants: false, spouses: true, extended: false }, 'harald'),
    ['harald_wife2', 'ragnhild'],
  )
  assert.deepEqual(
    new Set(unseenRelativeIdsByDirections(records, { ancestors: false, descendants: false, spouses: false, extended: true }, 'harald')),
    new Set(['harald_sib', 'gyda_bro']),
  )
  assert.deepEqual(
    unseenRelativeIdsByDirections(records, { ancestors: false, descendants: false, spouses: false, extended: false }, 'harald'),
    [],
  )

  // Without focusId (e.g. Office Descent), `extended: false` anchors on non-bridging ruled holders.
  const descentFiltered = unseenRelativeIdsByDirections(
    records,
    { ancestors: true, descendants: true, spouses: true, extended: false },
  )
  assert.deepEqual(
    new Set(descentFiltered),
    new Set(['harald_wife2', 'gudrod', 'ragnhild', 'haakon_child']),
  )

  // Branch expansion around a clicked non-root node (`gyda`) focuses on gyda's ancestors + descendants + spouses!
  const gydaBranch = branchExpansionCandidates(records, 'gyda', 10)
  assert.deepEqual(gydaBranch, ['eirik_hordaland'])
  assert.deepEqual(branchExpansionCandidates(records, 'harald', 2).length, 2, 'strictly respects budget')
})

test('clampSoftCap and computeCapReached enforce honest soft cap and raiseCap semantics up to MAX_HARD_CAP', () => {
  assert.equal(clampSoftCap(250, 50), 300)
  assert.equal(clampSoftCap(250, 150), 400)
  assert.equal(clampSoftCap(920, 150), 1000)
  assert.equal(clampSoftCap(1000, 500), 1000)
  assert.equal(clampSoftCap(10, -50), 1)

  assert.equal(computeCapReached(250, 250, 42), true)
  assert.equal(computeCapReached(260, 250, 12), true)
  assert.equal(computeCapReached(249, 250, 42), false)
  assert.equal(computeCapReached(250, 250, 0), false)
  assert.equal(computeCapReached(250, clampSoftCap(250, 50), 42), false, 'raising cap immediately clears capReached')
})

test('useFamilyGraph exposes all new steerable expansion fields while preserving backward-compatible FamilyGraph contract', async () => {
  let observed = null
  const source = {
    key: 'test-source',
    load: async () => ({ records: [] }),
    relatives: async () => ({ total: 0, people: [] }),
  }
  function Harness() {
    observed = useFamilyGraph(source, 'Q1')
    return createElement('div', null, observed.phase)
  }

  const html = renderToStaticMarkup(createElement(Harness))
  assert.equal(html, '<div>loading</div>')
  assert.equal(observed.softCap, 250)
  assert.equal(observed.maxExpandNodes, 250)
  assert.equal(observed.maxHardCap, 1000)
  assert.equal(observed.capReached, false)
  assert.equal(observed.nearbyCount, 0)
  assert.equal(observed.totalNearbyCount, 0)
  assert.equal(observed.unseenCount, 0)
  assert.equal(observed.lastBloom, null)
  assert.deepEqual(observed.directions, DEFAULT_EXPANSION_DIRECTIONS)
  for (const fn of ['setDirections', 'raiseCap', 'expandOneGen', 'expandBranch', 'expandStep', 'expandAll', 'collapseAll', 'collapseNode']) {
    assert.equal(typeof observed[fn], 'function', `exposes ${fn}`)
  }

  // Verify `use-family-graph.ts` wires softCapRef & directionsRef cleanly for synchronous cap raises.
  const src = await readFile(new URL('../src/components/lineage/use-family-graph.ts', import.meta.url), 'utf8')
  assert.match(src, /softCapRef\.current = next/)
  assert.match(src, /directionsRef\.current = normalized/)
  assert.match(src, /recordBloom\(focusId, allAdded\)/)
})
