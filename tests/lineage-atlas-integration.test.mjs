// End-to-end integration tests for the Unified Living Lineage Atlas:
// - Unified Lens Switcher (Timeline | Hourglass | Dynasty Map) + Semantic Zoom hysteresis
// - ELK Web Worker layout + Auto-organize presets + Rounded polyline routing
// - Elastic Peek spring drag + Dotted terracotta tether + Option-to-pin + Tidy (Cmd+Shift+L)
// - Honest Steerable Expansion Capsule (never vanishes at soft cap, all 4 directions ON by default)
// - Editorial Era Swimlanes + Single-Row Sibling Rails
// - Dynasty Map archipelago + Island buoy physics + Focus-to-Bloom + OfficeSkeleton hydration
// - Hourglass infinite click-to-pivot surfing + Radial Fan + FamilyView onEnsurePeople wiring

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { officeHolders, officeSkeleton } from '../server/lineage/lineage-pack.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { FAMILY_CARD_HEIGHT, FAMILY_CARD_WIDTH } from '../src/domain/lineage.ts'
import { layoutGraphWithElk } from '../src/domain/lineage-elk.ts'
import { buildDynastyArchipelago, islandsOverlap } from '../src/domain/lineage-islands.ts'
import { createLineageSpringSimulation } from '../src/domain/lineage-spring.ts'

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
  if (specifier.endsWith('?url') || /\\.(?:png|svg|webp|jpg|jpeg|woff2?)(?:\\?.*)?$/i.test(specifier)) {
    return stub('export default "/stub-asset"')
  }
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
  DYNASTY_SUGGEST_ZOOM,
  LineageGraph,
  MACRO_ENTER_ZOOM,
  MACRO_EXIT_ZOOM,
  buildRoundedPolylinePath,
  computeMesoFontSize,
  resolveLineageEscapeAction,
  resolveSemanticMacroTransition,
  shouldSuggestDynastyMap,
} = await import('../src/components/lineage/LineageGraph.tsx')
const { SiblingRailNode } = await import('../src/components/lineage/SiblingRailNode.tsx')
const { useElkLayout } = await import('../src/components/lineage/use-elk-layout.ts')
const { ExpansionCapsule, formatBudgetPillLabel } = await import('../src/components/lineage/ExpansionCapsule.tsx')
const { computeLiveUnionPositions, resolvePersonSpringLinks } = await import('../src/components/lineage/use-spring-graph.ts')
const { DEFAULT_EXPANSION_DIRECTIONS } = await import('../src/components/lineage/use-family-graph.ts')

const noop = () => undefined

function makeSampleRecords() {
  return new Map([
    ['Q206123', {
      id: 'Q206123',
      label: 'Harald Fairhair',
      born: { year: 851, precision: 9 },
      died: { year: 933, precision: 9 },
      reign: { start: { year: 872, precision: 9 }, end: { year: 930, precision: 9 } },
      houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
      ruled: true,
      parents: ['Q504932'],
      partners: ['Q237161'],
      children: ['Q206124', 'Q206125'],
      siblings: [],
    }],
    ['Q237161', {
      id: 'Q237161',
      label: 'Gyda Eiriksdatter',
      born: { year: 852, precision: 9 },
      houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
      ruled: false,
      parents: [],
      partners: ['Q206123'],
      children: ['Q206124'],
      siblings: [],
    }],
    ['Q206124', {
      id: 'Q206124',
      label: 'Eric Bloodaxe',
      born: { year: 895, precision: 9 },
      died: { year: 954, precision: 9 },
      reign: { start: { year: 930, precision: 9 }, end: { year: 934, precision: 9 } },
      houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
      ruled: true,
      parents: ['Q206123', 'Q237161'],
      partners: ['Q206130'],
      children: ['Q9991'],
      siblings: [],
    }],
    ['Q206130', {
      id: 'Q206130',
      label: 'Gunnhild Gormsdóttir',
      born: { year: 910, precision: 9 },
      died: { year: 980, precision: 9 },
      houses: [{ id: 'H_KNYTLINGA', label: 'House of Knýtlinga' }],
      ruled: false,
      parents: ['Q9992'],
      partners: ['Q206124'],
      children: ['Q9991'],
      siblings: [],
    }],
    ['Q206125', {
      id: 'Q206125',
      label: 'Haakon the Good',
      born: { year: 918, precision: 9 },
      died: { year: 961, precision: 9 },
      reign: { start: { year: 933, precision: 9 }, end: { year: 961, precision: 9 } },
      houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
      ruled: true,
      parents: ['Q206123'],
      partners: [],
      children: [],
      siblings: [],
    }],
  ])
}

function makeMockGraph(overrides = {}) {
  const records = overrides.records ?? makeSampleRecords()
  return {
    key: 'test-atlas',
    records,
    phase: 'ready',
    retry: noop,
    progress: null,
    restFailed: false,
    retryRest: noop,
    pager: null,
    showMore: noop,
    canExpand: true,
    expand: noop,
    unseenCount: 12,
    maxExpandNodes: 250,
    expandStep: noop,
    expandAll: noop,
    directions: { ...DEFAULT_EXPANSION_DIRECTIONS },
    setDirections: noop,
    softCap: 250,
    maxHardCap: 1000,
    raiseCap: noop,
    capReached: false,
    nearbyCount: 12,
    totalNearbyCount: 12,
    expandOneGen: noop,
    expandBranch: noop,
    lastBloom: null,
    canCollapseAll: false,
    collapseAll: noop,
    collapsibleIds: new Set(),
    collapseNode: noop,
    busy: null,
    problem: null,
    fit: { request: 1, target: 'all' },
    ...overrides,
  }
}

test('zooming out NEVER force-switches into Dynasty Map and only surfaces a quiet optional suggestion below 0.25', () => {
  assert.equal(MACRO_ENTER_ZOOM, 0.28)
  assert.equal(MACRO_EXIT_ZOOM, 0.34)
  assert.equal(DYNASTY_SUGGEST_ZOOM, 0.25)

  // Manual-only lens switching: resolveSemanticMacroTransition always returns false.
  for (const zoom of [0.08, 0.15, 0.24, 0.25, 0.30, 0.34, 0.8]) {
    assert.equal(resolveSemanticMacroTransition({ currentAutoMacro: false, zoom, canAutoMacro: true, stayInCards: false }), false)
    assert.equal(resolveSemanticMacroTransition({ currentAutoMacro: true, zoom, canAutoMacro: true, stayInCards: false }), false)
    assert.equal(resolveSemanticMacroTransition({ currentAutoMacro: false, zoom, canAutoMacro: true, stayInCards: true }), false)
  }

  // Quiet optional suggestion chip appears only below 0.25 on multi-house graphs.
  assert.equal(shouldSuggestDynastyMap({ zoom: 0.18, canOpenDynastyMap: true }), true)
  assert.equal(shouldSuggestDynastyMap({ zoom: 0.249, canOpenDynastyMap: true }), true)
  assert.equal(shouldSuggestDynastyMap({ zoom: 0.25, canOpenDynastyMap: true }), false)
  assert.equal(shouldSuggestDynastyMap({ zoom: 0.45, canOpenDynastyMap: true }), false)
  assert.equal(shouldSuggestDynastyMap({ zoom: 0.12, canOpenDynastyMap: false }), false)
  assert.equal(shouldSuggestDynastyMap({ zoom: Number.NaN, canOpenDynastyMap: true }), false)
})

test('cascading Escape priority chain yields to dialogs/inputs, closes card -> branch -> house filter, and never toggles back on', () => {
  // 1. Open dialog/popover or editable input always consumes Escape first.
  assert.equal(
    resolveLineageEscapeAction({
      hasOpenDialogOrPopover: true,
      isEditableTarget: false,
      hasSelectedCard: true,
      hasFocusedBranch: true,
      hasPinnedHouse: true,
    }),
    'none',
  )
  assert.equal(
    resolveLineageEscapeAction({
      hasOpenDialogOrPopover: false,
      isEditableTarget: true,
      hasSelectedCard: true,
      hasFocusedBranch: true,
      hasPinnedHouse: true,
    }),
    'none',
  )

  // 2. Repeated Escape presses cascade cleanly: card -> branch filter -> house filter -> none (never re-opens!).
  const state = {
    hasOpenDialogOrPopover: false,
    isEditableTarget: false,
    hasSelectedCard: true,
    hasFocusedBranch: true,
    hasPinnedHouse: true,
  }
  const trace = []
  for (let i = 0; i < 5; i += 1) {
    const action = resolveLineageEscapeAction(state)
    trace.push(action)
    if (action === 'close-card') state.hasSelectedCard = false
    else if (action === 'clear-branch') state.hasFocusedBranch = false
    else if (action === 'clear-house') state.hasPinnedHouse = false
  }
  assert.deepEqual(trace, ['close-card', 'clear-branch', 'clear-house', 'none', 'none'])

  // 3. House page with no card selected immediately clears pinned house on first Escape.
  assert.equal(
    resolveLineageEscapeAction({
      hasOpenDialogOrPopover: false,
      isEditableTarget: false,
      hasSelectedCard: false,
      hasFocusedBranch: false,
      hasPinnedHouse: true,
    }),
    'clear-house',
  )
})

test('LineageGraph renders dismissible House filter pill in BOTH Timeline and Hourglass and interactive SiblingRailNode pills', () => {
  const graph = makeMockGraph()
  const renderCard = (id) => React.createElement('div', { 'data-card': id }, `Inspector for ${id}`)

  for (const initialLens of ['timeline', 'hourglass']) {
    const html = renderToStaticMarkup(
      React.createElement(LineageGraph, {
        graph,
        root: 'Q206123',
        selected: null,
        onSelect: noop,
        renderCard,
        focusHouse: 'H_FAIRHAIR',
        initialLens,
      }),
    )
    assert.match(html, /data-house-filter="H_FAIRHAIR"/, `${initialLens}: renders house filter pill when focusHouse is pinned`)
    assert.match(html, /Highlighting[\s\S]*Fairhair dynasty/, `${initialLens}: names highlighted house`)
    assert.match(html, /Show all/, `${initialLens}: includes clickable Show all clear action`)
    assert.match(html, /\(Esc\)/, `${initialLens}: indicates Esc shortcut`)
  }

  // SiblingRailNode renders clickable pointer-events-auto button in both collapsed and expanded states.
  const collapsedRailHtml = renderToStaticMarkup(
    React.createElement(SiblingRailNode, {
      id: 'rail|Q206123',
      type: 'rail',
      data: { railId: 'rail|Q206123', hiddenCount: 6, expanded: false, onToggle: noop },
      selected: false,
      draggable: false,
      selectable: false,
      deletable: false,
      isConnectable: false,
      zIndex: 12,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      dragging: false,
    }),
  )
  assert.match(collapsedRailHtml, /\+6 more siblings/)
  assert.match(collapsedRailHtml, /aria-expanded="false"/)
  assert.match(collapsedRailHtml, /pointer-events-auto/)

  const expandedRailHtml = renderToStaticMarkup(
    React.createElement(SiblingRailNode, {
      id: 'rail|Q206123|collapse',
      type: 'rail',
      data: { railId: 'rail|Q206123', hiddenCount: 6, expanded: true, onToggle: noop },
      selected: false,
      draggable: false,
      selectable: false,
      deletable: false,
      isConnectable: false,
      zIndex: 12,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      dragging: false,
    }),
  )
  assert.match(expandedRailHtml, /Show fewer/)
  assert.match(expandedRailHtml, /aria-expanded="true"/)
  assert.match(expandedRailHtml, /pointer-events-auto/)

  // React integration loop: clicking SiblingRailNode's button toggles expandedRails,
  // increases visible people in useElkLayout by exact hiddenCount, switches pill to "Show fewer",
  // and clicking "Show fewer" collapses them cleanly back.
  const manyKids = Array.from({ length: 13 }, (_, idx) => ({
    id: `KID_${idx}`,
    label: `Sibling ${idx}`,
    born: { year: 900 + idx, precision: 9 },
    houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
    ruled: idx === 0,
    parents: ['PARENT_1'],
    partners: [],
    children: [],
    siblings: [],
  }))
  const railRecords = new Map([
    ['PARENT_1', {
      id: 'PARENT_1',
      label: 'Harald Fairhair',
      born: { year: 851, precision: 9 },
      houses: [{ id: 'H_FAIRHAIR', label: 'Fairhair dynasty' }],
      ruled: true,
      parents: [],
      partners: [],
      children: manyKids.map((k) => k.id),
      siblings: [],
    }],
    ...manyKids.map((k) => [k.id, k]),
  ])

  let expandedRails = new Set()
  const toggleRail = (railId) => {
    const next = new Set(expandedRails)
    if (next.has(railId)) next.delete(railId)
    else next.add(railId)
    expandedRails = next
  }

  const probeLayout = () => {
    let result = null
    function Probe() {
      result = useElkLayout(railRecords, { preset: 'chronological', expandedRails })
      return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    return result.placed
  }

  const beforePlaced = probeLayout()
  assert.equal(beforePlaced.siblingRails.length, 1)
  const rail = beforePlaced.siblingRails[0]
  assert.equal(rail.hiddenIds.length, 6)

  // Invoke the actual button onClick handler from SiblingRailNode (collapsed state).
  const collapsedTree = SiblingRailNode({
    id: rail.id,
    type: 'rail',
    data: { railId: rail.id, hiddenCount: rail.hiddenIds.length, expanded: false, onToggle: toggleRail },
    selected: false,
    draggable: false,
    selectable: false,
    deletable: false,
    isConnectable: false,
    zIndex: 12,
    positionAbsoluteX: rail.x,
    positionAbsoluteY: rail.y,
    dragging: false,
  })
  const collapsedBtn = collapsedTree.props.children
  let stopped = false
  collapsedBtn.props.onClick({ stopPropagation() { stopped = true } })
  assert.equal(stopped, true, 'clicking +N more siblings stops event propagation')
  assert.equal(expandedRails.has(rail.id), true, 'clicking +N more siblings adds rail.id to expandedRails')

  const afterExpandPlaced = probeLayout()
  assert.equal(afterExpandPlaced.people.length, beforePlaced.people.length + 6, 'visible people increase by +6')
  assert.equal(afterExpandPlaced.siblingRails.length, 0, 'collapsed rail disappears when expanded')

  // Invoke the button onClick handler in expanded ("Show fewer") state.
  const expandedTree = SiblingRailNode({
    id: `${rail.id}|collapse`,
    type: 'rail',
    data: { railId: rail.id, hiddenCount: rail.hiddenIds.length, expanded: true, onToggle: toggleRail },
    selected: false,
    draggable: false,
    selectable: false,
    deletable: false,
    isConnectable: false,
    zIndex: 12,
    positionAbsoluteX: rail.x,
    positionAbsoluteY: rail.y,
    dragging: false,
  })
  assert.match(renderToStaticMarkup(expandedTree), /Show fewer/)
  expandedTree.props.children.props.onClick({ stopPropagation() {} })
  assert.equal(expandedRails.has(rail.id), false, 'clicking Show fewer removes rail.id from expandedRails')

  const afterCollapsePlaced = probeLayout()
  assert.equal(afterCollapsePlaced.people.length, beforePlaced.people.length, 'collapsing restores original count')
  assert.equal(afterCollapsePlaced.siblingRails.length, 1)
  assert.equal(afterCollapsePlaced.siblingRails[0].hiddenIds.length, 6)
})

test('Dark-mode React Flow CSS tokens and floating pills avoid blinding white fills across all lineage canvases', async () => {
  const [cssSrc, graphSrc, hourglassSrc, dynastySrc] = await Promise.all([
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/LineageGraph.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/HourglassView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/DynastyMapCanvas.tsx', import.meta.url), 'utf8'),
  ])

  // Theme tokens override React Flow defaults for Controls, MiniMap, Panels, Attribution, and Dots.
  assert.match(cssSrc, /\.react-flow\s*\{[\s\S]*--xy-controls-button-background-color:\s*var\(--color-study-elevated\)/)
  assert.match(cssSrc, /--xy-controls-button-background-color-hover:\s*var\(--color-study-surface\)/)
  assert.match(cssSrc, /--xy-controls-button-color:\s*var\(--color-study-text\)/)
  assert.match(cssSrc, /--xy-minimap-background-color:\s*var\(--color-study-elevated\)/)
  assert.match(cssSrc, /--xy-minimap-mask-background-color:/)
  assert.match(cssSrc, /--xy-minimap-node-background-color:/)
  assert.match(cssSrc, /\.react-flow \.react-flow__controls\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__controls-button:hover\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__minimap\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__minimap-mask\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__minimap-node\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__panel\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__attribution\b/)
  assert.match(cssSrc, /\.react-flow \.react-flow__background-pattern\.dots\b/)

  // No harsh bright-white bg-study-ink pills in dark mode, and no competing Islands|Cards|Full bar.
  for (const [name, src] of [['LineageGraph', graphSrc], ['HourglassView', hourglassSrc], ['DynastyMapCanvas', dynastySrc]]) {
    assert.doesNotMatch(src, /bg-study-ink\s+[^"'\n]*text-study-(?:base|bg)/, `${name}: no harsh bg-study-ink pill fills`)
    assert.doesNotMatch(src, /ZoomTierPill/, `${name}: competing ZoomTierPill removed`)
  }
})

test('meso ribbon font clamping keeps text crisp and bounded, and rounded polyline builder produces smooth Q fillets', () => {
  for (const zoom of [0.35, 0.45, 0.55, 0.59]) {
    const px = computeMesoFontSize(zoom)
    assert.ok(px >= 12.5 && px <= 26, `meso font size ${px} bounded at zoom ${zoom}`)
    if (zoom >= 0.43) {
      assert.ok(px * zoom >= 11, `effective screen font size ${(px * zoom).toFixed(1)}px >= 11px at zoom ${zoom}`)
    }
  }

  const path = buildRoundedPolylinePath([
    { x: 100, y: 70 },
    { x: 100, y: 110 },
    { x: 240, y: 110 },
    { x: 240, y: 150 },
  ], 7)
  assert.match(path, /^M 100 70 /)
  assert.match(path, /Q 100 110 /)
  assert.match(path, /Q 240 110 /)
  assert.match(path, /L 240 150$/)
  assert.doesNotMatch(path, /NaN/)

  // Collinear and short inputs stay clean with zero NaN.
  assert.equal(buildRoundedPolylinePath([]), '')
  assert.equal(buildRoundedPolylinePath([{ x: 10, y: 20 }]), 'M 10 20')
  assert.equal(buildRoundedPolylinePath([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 0, y: 100 }]), 'M 0 0 L 0 50 L 0 100')
})

test('ExpansionCapsule formats honest budget pills and NEVER vanishes when soft cap is reached', () => {
  assert.equal(formatBudgetPillLabel(48, 250, 192, false), '48 / 250 · 192 nearby')
  assert.equal(formatBudgetPillLabel(250, 250, 342, true), '250 / 250 cap · 342 nearby')

  const normalHtml = renderToStaticMarkup(
    React.createElement(ExpansionCapsule, {
      graph: makeMockGraph({ nearbyCount: 12, totalNearbyCount: 18 }),
      focusTargetId: 'Q206123',
      busy: false,
    }),
  )
  assert.match(normalHtml, /\+1 gen \(\+12\)/)
  assert.match(normalHtml, /Expand branch/)
  assert.match(normalHtml, /5 \/ 250 · 12 nearby/)

  const cappedRecords = new Map(
    Array.from({ length: 250 }, (_, idx) => [
      `P${idx}`,
      {
        id: `P${idx}`,
        label: `Ruler ${idx}`,
        houses: [],
        ruled: true,
        parents: [],
        children: ['UNSEEN'],
        partners: [],
      },
    ]),
  )
  const cappedHtml = renderToStaticMarkup(
    React.createElement(ExpansionCapsule, {
      graph: makeMockGraph({
        records: cappedRecords,
        softCap: 250,
        capReached: true,
        nearbyCount: 342,
        totalNearbyCount: 342,
      }),
      focusTargetId: 'P0',
      busy: false,
    }),
  )
  // Honest capsule NEVER disappears at 250/250: disabled +1 gen + highlighted cap pill stay visible!
  assert.match(cappedHtml, /\+1 gen/)
  assert.match(cappedHtml, /disabled=""/)
  assert.match(cappedHtml, /250 \/ 250 cap · 342 nearby/)
})

test('LineageGraph renders all 3 unified lenses (Timeline, Hourglass, Dynasty Map) cleanly in SSR', () => {
  const graph = makeMockGraph()
  const renderCard = (id) => React.createElement('div', { 'data-card': id }, `Inspector for ${id}`)

  // 1. Timeline lens (default)
  const timelineHtml = renderToStaticMarkup(
    React.createElement(LineageGraph, {
      graph,
      root: 'Q206123',
      selected: 'Q206123',
      onSelect: noop,
      renderCard,
      initialLens: 'timeline',
    }),
  )
  assert.match(timelineHtml, /data-lens="timeline"/)
  assert.match(timelineHtml, /Timeline/)
  assert.match(timelineHtml, /Hourglass/)
  assert.match(timelineHtml, /Dynasty Map/)
  assert.match(timelineHtml, /\+1 gen \(\+12\)/)
  assert.match(timelineHtml, /Expand branch/)
  assert.match(timelineHtml, /Tidy/)
  assert.match(timelineHtml, /Auto-organize/)
  assert.match(timelineHtml, /Fit all/)
  assert.match(timelineHtml, /Inspector for Q206123/)

  // 2. Hourglass lens
  const hourglassHtml = renderToStaticMarkup(
    React.createElement(LineageGraph, {
      graph,
      root: 'Q206123',
      selected: 'Q206123',
      onSelect: noop,
      renderCard,
      initialLens: 'hourglass',
    }),
  )
  assert.match(hourglassHtml, /data-lens="hourglass"/)
  assert.match(hourglassHtml, /data-view="hourglass"/)
  assert.match(hourglassHtml, /Timeline/)
  assert.match(hourglassHtml, /Hourglass/)
  assert.match(hourglassHtml, /Dynasty Map/)
  assert.match(hourglassHtml, /Radial Fan/)
  assert.match(hourglassHtml, /Inspector for Q206123/)

  // 3. Dynasty Map lens
  const dynastyHtml = renderToStaticMarkup(
    React.createElement(LineageGraph, {
      graph,
      root: 'Q206123',
      selected: 'Q206123',
      onSelect: noop,
      renderCard,
      initialLens: 'dynasty',
    }),
  )
  assert.match(dynastyHtml, /data-lens="dynasty"/)
  assert.match(dynastyHtml, /data-view="dynasty-map"/)
  assert.match(dynastyHtml, /Timeline/)
  assert.match(dynastyHtml, /Hourglass/)
  assert.match(dynastyHtml, /Dynasty Map/)
  assert.match(dynastyHtml, /3 rulers in 2 dynasties/)
  assert.match(dynastyHtml, /Tidy/)
  assert.match(dynastyHtml, /Inspector for Q206123/)
})

test('real Monarch of Norway pack flows cleanly through OfficeSkeleton -> DynastyArchipelago -> ELK -> Spring + RoutedEdge', async () => {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
  assert.ok(resource, 'lineage resource catalog entry exists')
  const rawBytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
  const pack = JSON.parse(rawBytes[0] === 0x1f && rawBytes[1] === 0x8b ? gunzipSync(rawBytes).toString('utf8') : rawBytes.toString('utf8'))

  const skeleton = officeSkeleton(pack, 'Q1294765')
  assert.ok(skeleton, 'Monarch of Norway officeSkeleton resolves')
  assert.ok(skeleton.islands.length >= 4, `expected >= 4 Norway dynasties, got ${skeleton.islands.length}`)

  // Build Dynasty Map archipelago directly from OfficeSkeleton and confirm zero overlaps.
  const arch = buildDynastyArchipelago({ skeleton })
  assert.equal(arch.islands.length, skeleton.islands.length)
  assert.ok(arch.bridges.length >= 3, 'Norway archipelago has labeled transition bridges')
  for (let i = 0; i < arch.islands.length; i += 1) {
    for (let j = i + 1; j < arch.islands.length; j += 1) {
      assert.equal(islandsOverlap(arch.islands[i], arch.islands[j], 10), false)
    }
  }

  // Load real Norway office holders into ELK layout across all 3 presets.
  const page = officeHolders(pack, 'Q1294765', {}, 0, 40)
  assert.ok(page && page.people.length > 10)
  const recordMap = new Map(page.people.map((person) => [person.id, person]))

  for (const preset of ['chronological', 'compact', 'dynasty']) {
    const placed = await layoutGraphWithElk(recordMap, { preset })
    assert.ok(placed.people.length > 0, `ELK ${preset} placed people`)
    assert.ok((placed.eraBands?.length ?? 0) > 0, `ELK ${preset} emitted editorial era bands`)
    for (const link of placed.links) {
      if (link.routePoints && link.routePoints.length >= 2) {
        const d = buildRoundedPolylinePath(link.routePoints, 7)
        assert.match(d, /^M /)
        assert.doesNotMatch(d, /NaN/)
      }
    }
  }

  // Wire ELK placement into spring simulation: Elastic Peek -> Tether -> Release -> Pin -> Tidy.
  const placed = await layoutGraphWithElk(recordMap, { preset: 'chronological' })
  const springNodes = placed.people.map((person) => ({
    id: person.record.id,
    x: person.x,
    y: person.y,
    width: FAMILY_CARD_WIDTH,
    height: FAMILY_CARD_HEIGHT,
  }))
  const springLinks = resolvePersonSpringLinks(placed.links, placed.unions)
  const sim = createLineageSpringSimulation({ nodes: springNodes, links: springLinks })
  const sample = placed.people[0]
  const home = { x: sample.x, y: sample.y }

  // Elastic Peek drag produces dragTether and springs cleanly back home on release.
  sim.grab(sample.record.id, home.x, home.y)
  sim.move(sample.record.id, home.x + 120, home.y + 45)
  assert.ok(sim.dragTether, 'dragTether active while dragging')
  assert.equal(sim.dragTether.anchorX, home.x)
  assert.equal(sim.dragTether.x, home.x + 120)

  const homeById = new Map(springNodes.map((n) => [n.id, n]))
  const liveUnions = computeLiveUnionPositions(placed.unions, sim.getPositions(), homeById)
  assert.equal(liveUnions.size, placed.unions.length, 'all union rings track live partner positions')

  sim.release(sample.record.id, { pin: false })
  sim.settleAtOnce()
  assert.equal(sim.dragTether, null)
  assert.ok(Math.hypot(sim.getPosition(sample.record.id).x - home.x, sim.getPosition(sample.record.id).y - home.y) < 1)

  // Option+drop pins node, and tidy() springs it back cleanly.
  sim.grab(sample.record.id, home.x, home.y)
  sim.move(sample.record.id, home.x + 90, home.y + 30)
  sim.release(sample.record.id, { pin: true })
  assert.equal(sim.pinnedCount, 1)
  sim.tidy()
  sim.settleAtOnce()
  assert.equal(sim.pinnedCount, 0)
  assert.ok(Math.hypot(sim.getPosition(sample.record.id).x - home.x, sim.getPosition(sample.record.id).y - home.y) < 1)
})

test('Unified Living Lineage Atlas source files wire all 4 Wave 1 engines and confirmed User Decisions', async () => {
  const [graphSrc, capsuleSrc, dynastySrc, familySrc, workspaceSrc] = await Promise.all([
    readFile(new URL('../src/components/lineage/LineageGraph.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/ExpansionCapsule.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/DynastyMapCanvas.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/FamilyView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/screens/LineageWorkspace.tsx', import.meta.url), 'utf8'),
  ])

  // Decision 1: Elastic Peek default + dotted terracotta tether + Option-to-pin + Tidy (Cmd+Shift+L)
  assert.match(graphSrc, /useSpringGraph\(/)
  assert.match(graphSrc, /altKey/)
  assert.match(graphSrc, /DragTetherOverlay/)
  assert.match(graphSrc, /ViewportPortal/)
  assert.match(graphSrc, /Release to spring back · Hold ⌥ Option to pin/)
  assert.match(graphSrc, /event\.key\.toLowerCase\(\) === 'l'/)
  assert.match(graphSrc, /Tidy \(\$\{spring\.pinnedCount\} pinned\)/)

  // Decision 2: Honest Expansion Capsule with all 4 direction checkboxes + cap raising
  assert.match(capsuleSrc, /Ancestors/)
  assert.match(capsuleSrc, /Descendants/)
  assert.match(capsuleSrc, /Spouses/)
  assert.match(capsuleSrc, /Extended kin & European houses/)
  assert.match(capsuleSrc, /European royal lines connect thousands of people across centuries/)
  assert.match(capsuleSrc, /\+50 nearest/)
  assert.match(capsuleSrc, /\+150 more/)
  assert.match(capsuleSrc, /Collapse to start/)

  // Decision 3: Unified Lens switcher + manual-only Dynasty Map + quiet zoom-out suggestion + cascading Escape
  assert.match(graphSrc, /label: 'Timeline'/)
  assert.match(graphSrc, /label: 'Hourglass'/)
  assert.match(graphSrc, /label: 'Dynasty Map'/)
  assert.match(graphSrc, /Zoomed far out/)
  assert.match(graphSrc, /Open Dynasty Map/)
  assert.match(graphSrc, /const effectiveLens: AtlasLens = lens/)
  assert.match(graphSrc, /resolveLineageEscapeAction\(/)
  assert.match(graphSrc, /window\.addEventListener\('keydown', handleEscape, true\)/)
  assert.match(graphSrc, /style:\s*\{\s*pointerEvents:\s*'none'\s*\}/)
  assert.match(graphSrc, /style:\s*\{\s*pointerEvents:\s*'all'\s*\}/)

  // ELK layout + Era swimlanes + Sibling rails + Inline couple rings + RoutedEdge
  assert.match(graphSrc, /useElkLayout\(/)
  assert.match(graphSrc, /EraSwimlaneNode/)
  assert.match(graphSrc, /SiblingRailNode/)
  assert.match(graphSrc, /buildRoundedPolylinePath/)
  assert.match(graphSrc, /Chronological/)
  assert.match(graphSrc, /Compact/)
  assert.match(graphSrc, /By Dynasty/)

  // Dynasty Map + Island Buoy Physics + Hourglass + OfficeSkeleton + onEnsurePeople
  assert.match(dynastySrc, /buildDynastyArchipelago/)
  assert.match(dynastySrc, /createIslandSpringSimulation/)
  assert.match(dynastySrc, /DYNASTY_ISLAND_DRAG_HANDLE/)
  assert.match(graphSrc, /<HourglassView\b/)
  assert.match(graphSrc, /<DynastyMapCanvas\b/)
  assert.match(familySrc, /const ensurePeople = useCallback/)
  assert.match(familySrc, /onEnsurePeople=\{ensurePeople\}/)
  assert.match(familySrc, /officeSkeleton=\{officeSkeleton\}/)
  assert.match(workspaceSrc, /fetchOfficeSkeleton\(/)
  assert.match(workspaceSrc, /officeSkeleton=\{descentSkeleton\}/)
})
