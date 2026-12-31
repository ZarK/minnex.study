// Wave B2 + B3 + B4 Atlas Reign Mode, Reign-Scoped Timeline, Start-of-Reign Ghost Border
// Compare, Toggleable Books Overlay, and Upgraded RecordedRulers tests.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { personConcurrentRealms, reignContext } from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const tsModuleUrl = import.meta.resolve('typescript')

// Transpile .tsx/.ts via the installed TypeScript compiler and stub Vite-only CSS/asset/MapLibre
// imports so we execute the real exported helpers directly from the React modules under Node.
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
  if (specifier === 'maplibre-gl/dist/maplibre-gl-csp') {
    return stub('export default { setWorkerUrl() {}, addProtocol() {} }')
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
  ReignLensBar,
  buildReignPins,
  buildReignSnapshotSteps,
  formatCompactReignSpan,
  formatCompareYearCompact,
  formatLifeSpan,
  formatReignAreaDelta,
  formatReignSnapshotSummary,
  formatStepperYears,
  houseColorIndex,
  primaryReignBook,
  reignSnapshotTickYears,
  resolveReignBounds,
  resolveReignInitialYear,
  selectReignSnapshotForYear,
} = await import('../src/components/atlas/world/ReignLensBar.tsx')

const {
  WorldTimelineBar,
  formatReignSnapshotStepTooltip,
  formatReignTimelineCaption,
  nextReignPlayYear,
  reignSliderMax,
  reignTimelineShowsSteppers,
  reignYearToSliderPosition,
  reignYearToTrackPercent,
  resolveActiveReignStepIndex,
  resolveReignPlayTick,
  resolveReignTimelineStepAction,
  sliderPositionToReignYear,
  worldTrackReignBand,
} = await import('../src/components/atlas/world/WorldTimelineBar.tsx')

const {
  buildPrefetchTileUrls,
  reignBaselineCollection,
  reignPinDisplayLabel,
  reignPinsCollection,
  tileSelectionFilterForTarget,
  visibleTileCoordsForBounds,
} = await import('../src/components/atlas/world/WorldMap.tsx')
const { TILE_SELECTION_TARGETS } = await import('../src/components/atlas/world/map-interactions.ts')

const { buildRecordedRulerActionTargets } = await import('../src/components/atlas/world/RecordedRulers.tsx')
const { ReignInspector } = await import('../src/components/atlas/world/ReignInspector.tsx')
const {
  combineReignFrameBounds,
  resolveReignPrefetchYears,
  resolveReignScrubSelection,
  resolveReignSecondaryFeatureIds,
  sanitizeFrameBounds,
  topBarCenterFitsInline,
} = await import('../src/screens/AtlasWorkspace.tsx')

const readSrc = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

// --- ReignLensBar pure helpers -----------------------------------------------------------

test('ReignLensBar helpers format CE, BCE, BCE->CE crossing, single-year, and open-ended spans cleanly', () => {
  assert.equal(formatCompactReignSpan({ year: 1610 }, { year: 1643 }), '1610–1643 CE')
  assert.equal(formatCompactReignSpan({ year: 924 }, { year: 924 }), '924 CE')
  // Internal astronomical year: 0 = 1 BCE, -26 = 27 BCE, 14 = 14 CE (Augustus).
  assert.equal(formatCompactReignSpan({ year: -26 }, { year: 14 }), '27 BCE–14 CE')
  assert.equal(formatCompactReignSpan({ year: -48 }, { year: -43 }), '49–44 BCE')
  assert.equal(formatCompactReignSpan({ year: 1991 }, undefined), 'from 1991 CE')
  assert.equal(formatCompactReignSpan(undefined, { year: -43 }), 'until 44 BCE')
  assert.equal(formatCompactReignSpan(undefined, undefined), null)

  assert.equal(formatLifeSpan({ year: 1601 }, { year: 1643 }), '1601–1643 CE')
  assert.equal(formatLifeSpan({ year: 1937 }, undefined), 'Born 1937 CE')
  assert.equal(formatLifeSpan(undefined, { year: 933 }), 'Died 933 CE')

  assert.equal(houseColorIndex('House of Bourbon'), houseColorIndex('  house of bourbon '))

  // Compact stepper micro-captions keep BCE explicit and omit redundant "CE" on CE ranges.
  assert.equal(formatStepperYears({ year: 840 }, { year: 855 }), '840–855')
  assert.equal(formatStepperYears({ year: 877 }, { year: 879 }), '877–879')
  assert.equal(formatStepperYears({ year: 1905 }, { year: 1957 }), '1905–1957')
  assert.equal(formatStepperYears({ year: 924 }, { year: 924 }), '924 CE')
  assert.equal(formatStepperYears({ year: -26 }, { year: 14 }), '27 BCE–14 CE')
  assert.equal(formatStepperYears({ year: -48 }, { year: -43 }), '49–44 BCE')
  assert.equal(formatStepperYears({ year: 1991 }, undefined), 'from 1991')
  assert.equal(formatStepperYears(undefined, { year: -43 }), 'until 44 BCE')
  assert.equal(formatStepperYears(undefined, undefined), null)

  // Compact Compare pill year keeps BCE explicit and drops "CE" for CE years.
  assert.equal(formatCompareYearCompact(855), '855')
  assert.equal(formatCompareYearCompact(1610), '1610')
  assert.equal(formatCompareYearCompact(-26), '27 BCE')
  assert.equal(formatCompareYearCompact(0), '1 BCE')
})

test('ReignLensBar renders full ruler names, two-row prev/next steppers with reign years, and compact icon-first controls', () => {
  const lothairII = {
    person: {
      id: 'Q212937',
      label: 'Lothair II of Lotharingia',
      born: { year: 835 },
      died: { year: 869 },
      houses: [{ id: 'Q133602', label: 'Carolingian dynasty' }],
      primaryHouse: 'Carolingian dynasty',
      birthplace: null,
      deathplace: { id: 'Q13329', label: 'Piacenza', point: [9.69, 45.05] },
      enwiki: 'Lothair II',
    },
    office: { id: 'Q22923081', label: 'king of Franks', stitched: false },
    reign: { start: { year: 855 }, end: { year: 869 }, midpoint: 862, titles: [] },
    before: { id: 'Q150735', label: 'Lothair I', start: { year: 840 }, end: { year: 855 } },
    after: { id: 'Q153586', label: 'Louis the Stammerer', start: { year: 877 }, end: { year: 879 } },
    realm: {
      wikidataId: 'Q31929',
      name: 'Carolingian Empire',
      initialTarget: { id: 'territory:3196', name: 'Carolingian Empire', year: 862 },
      snapshots: [
        { id: 'territory:3195', name: 'Carolingian Empire', startYear: 855, endYear: 860, areaSqKm: 1100000 },
        { id: 'territory:3196', name: 'Carolingian Empire', startYear: 860, endYear: 865, areaSqKm: 950000 },
      ],
      capitals: [],
    },
    books: [
      { id: 'b1:person:lothair', label: 'Lothair II', workId: 'chronicle-a', passages: 5 },
      { id: 'b2:person:lothair', label: 'Lothair II', workId: 'chronicle-b', passages: 2 },
      { id: 'b3:person:lothair', label: 'Lothair II', workId: 'chronicle-c', passages: 1 },
    ],
    mapReady: true,
  }

  const noop = () => {}
  const html = renderToStaticMarkup(createElement(ReignLensBar, {
    reign: lothairII,
    loading: false,
    error: null,
    detailsOpen: false,
    onToggleDetails: noop,
    onStepReign: noop,
    booksActive: false,
    activeBookEntityId: null,
    onToggleBooks: noop,
    compareStart: false,
    compareStartYear: 855,
    onToggleCompareStart: noop,
    onOpenLineage: noop,
    onClose: noop,
  }))

  // Active ruler two-row identity shows full name + office/years micro-line.
  assert.match(html, /data-reign-identity-name="true"[^>]*>Lothair II of Lotharingia<\/span>/)
  assert.match(html, /data-reign-identity-subtitle="true"[^>]*>king of Franks · 855–869 CE<\/span>/)

  // Two-row prev/next steppers display reign years micro-caption AND full names without truncation.
  assert.match(html, /data-reign-step="before"[\s\S]*?←[\s\S]*?840–855[\s\S]*?Lothair I/)
  assert.match(html, /data-reign-step="after"[\s\S]*?877–879[\s\S]*?→[\s\S]*?Louis the Stammerer/)

  // Compact Compare pill shows dashed-outline SVG + bare year with full accessible aria-label & title.
  assert.match(html, /data-reign-compare-toggle="true"[^>]*aria-label="Compare with 855 CE borders"/)
  assert.match(html, /data-reign-compare-toggle="true"[^>]*title="Compare with 855 CE borders"/)
  assert.match(html, /stroke-dasharray="2\.5 2"[\s\S]*?<span>855<\/span>/)
  assert.doesNotMatch(html, />Compare 855 CE</)

  // Compact Books pill shows icon + count badge with accessible label.
  assert.match(html, /data-reign-books-toggle="true"[^>]*aria-label="Toggle book mentions \(3\)"/)
  assert.match(html, /data-reign-books-toggle="true"[\s\S]*?<span>3<\/span>/)
  assert.doesNotMatch(html, />Books \(3\)</)

  // Direct 1-click Lineage button on ReignLensBar.
  assert.match(html, /data-reign-lineage-button="true"[^>]*title="Open Lothair II of Lotharingia in Lineage"/)
  assert.match(html, /data-reign-lineage-button="true"[\s\S]*?>Lineage<\/span>/)

  // Compact Details icon button exposes aria-label & aria-pressed without redundant visible prose.
  assert.match(html, /aria-label="Reign details"[^>]*aria-pressed="false"[^>]*data-reign-details-toggle="true"/)
  assert.doesNotMatch(html, /data-reign-details-toggle="true"[\s\S]*?>Details</)

  // Undated neighbors fall back cleanly to "Previous" / "Next", and BCE Compare year preserves "BCE".
  const undatedHtml = renderToStaticMarkup(createElement(ReignLensBar, {
    reign: {
      ...lothairII,
      before: { id: 'Q1', label: 'Harald Fairhair' },
      after: { id: 'Q2', label: 'Eric Bloodaxe' },
    },
    loading: false,
    error: null,
    detailsOpen: true,
    onToggleDetails: noop,
    onStepReign: noop,
    booksActive: true,
    activeBookEntityId: 'b1:person:lothair',
    onToggleBooks: noop,
    onSelectBook: noop,
    compareStart: true,
    compareStartYear: -26,
    onToggleCompareStart: noop,
    onClose: noop,
  }))
  assert.match(undatedHtml, /data-reign-step="before"[\s\S]*?Previous[\s\S]*?Harald Fairhair/)
  assert.match(undatedHtml, /data-reign-step="after"[\s\S]*?Next[\s\S]*?Eric Bloodaxe/)
  assert.match(undatedHtml, /data-reign-compare-toggle="true"[^>]*aria-pressed="true"[^>]*aria-label="Hide 27 BCE border comparison"/)
  assert.match(undatedHtml, /<span>27 BCE<\/span>/)
  assert.match(undatedHtml, /data-reign-book-select="true"/)
})

test('resolveReignBounds and resolveReignInitialYear always initialize to Period 1 (start of reign), never mid-reign', () => {
  const louisXIII = {
    reign: { start: { year: 1610 }, end: { year: 1643 }, midpoint: 1627, titles: [] },
    realm: { wikidataId: 'Q70972', name: 'Kingdom of France', initialTarget: { id: 'territory:fr-1621', name: 'Kingdom of France', year: 1627 }, snapshots: [], capitals: [] },
  }
  assert.deepEqual(resolveReignBounds(louisXIII, 2026), { startYear: 1610, endYear: 1643 })
  assert.equal(resolveReignInitialYear(louisXIII), 1610)

  // Alexander the Great (336–323 BCE, internal -335..-322): even when initialTarget sits at
  // midpoint 329 BCE (-328, snapshot 3), Period 1 initializes to 336 BCE (-335, snapshot 1).
  const alexander = {
    reign: { start: { year: -335 }, end: { year: -322 }, midpoint: -328, titles: [] },
    realm: {
      wikidataId: 'Q83958',
      name: 'Macedonian Empire',
      initialTarget: { id: 'territory:469', name: 'Macedonian Empire', year: -328 },
      snapshots: [
        { id: 'territory:453', name: 'Macedonian Empire', startYear: -336, endYear: -333, areaSqKm: 218219 },
        { id: 'territory:462', name: 'Macedonian Empire', startYear: -332, endYear: -331, areaSqKm: 584874 },
        { id: 'territory:467', name: 'Macedonian Empire', startYear: -330, endYear: -326, areaSqKm: 1441104 },
        { id: 'territory:484', name: 'Macedonian Empire', startYear: -325, endYear: -323, areaSqKm: 5047824 },
      ],
      capitals: [],
    },
  }
  assert.deepEqual(resolveReignBounds(alexander, 2026), { startYear: -335, endYear: -322 })
  assert.equal(resolveReignInitialYear(alexander), -335)

  // When the first mapped snapshot begins after reign.start, initializes to that 1st border snapshot.
  const lateFirstSnapshot = {
    reign: { start: { year: 1605 }, end: { year: 1643 }, midpoint: 1624, titles: [] },
    realm: {
      wikidataId: 'Q70972',
      name: 'Kingdom of France',
      initialTarget: { id: 'territory:fr-2', name: 'Kingdom of France', year: 1624 },
      snapshots: [
        { id: 'territory:fr-1', name: 'Kingdom of France', startYear: 1610, endYear: 1620, areaSqKm: 500000 },
        { id: 'territory:fr-2', name: 'Kingdom of France', startYear: 1621, endYear: 1648, areaSqKm: 520000 },
      ],
      capitals: [],
    },
  }
  assert.equal(resolveReignInitialYear(lateFirstSnapshot), 1610)

  const singleYear = {
    reign: { start: { year: 1905 }, end: { year: 1905 }, midpoint: 1905, titles: [] },
    realm: null,
  }
  assert.deepEqual(resolveReignBounds(singleYear, 2026), { startYear: 1905, endYear: 1905 })
  assert.equal(resolveReignInitialYear(singleYear), 1905)

  // Modern reigning monarch without end date (e.g. Harald V from 1991 to present).
  const haraldV = {
    reign: { start: { year: 1991 }, end: undefined, midpoint: null, titles: [] },
    realm: null,
  }
  assert.deepEqual(resolveReignBounds(haraldV, 2026), { startYear: 1991, endYear: 2026 })
  assert.equal(resolveReignInitialYear(haraldV, 2000), 1991)
})

test('formatReignSnapshotSummary, reignSnapshotTickYears, primaryReignBook, and buildReignPins stay honest', () => {
  // Single-snapshot short reign (Harald Fairhair 924-930 CE).
  const fairhair = formatReignSnapshotSummary(
    [{ id: 'territory:nor-900', name: 'Old Kingdom of Norway', startYear: 872, endYear: 950, areaSqKm: 185000 }],
    { startYear: 924, endYear: 930 },
  )
  assert.equal(fairhair.count, 1)
  assert.equal(fairhair.areaDeltaLabel, null)
  assert.equal(fairhair.inspectorSummary, '1 border map covers 924–930 CE')
  assert.equal(fairhair.timelineCaption, '1 border map covers 924–930 CE')

  // Multi-snapshot expanding reign (Augustus / Louis XIV).
  const multi = formatReignSnapshotSummary(
    [
      { id: 'territory:fr-2', name: 'Kingdom of France', startYear: 1620, endYear: 1635, areaSqKm: 525000 },
      { id: 'territory:fr-1', name: 'Kingdom of France', startYear: 1600, endYear: 1620, areaSqKm: 511000 },
      { id: 'territory:fr-3', name: 'Kingdom of France', startYear: 1635, endYear: 1648, areaSqKm: 540000 },
    ],
    { startYear: 1610, endYear: 1643 },
  )
  assert.equal(multi.count, 3)
  assert.equal(multi.areaDeltaSqKm, 29000)
  assert.equal(multi.areaDeltaLabel, '+29,000 km²')
  assert.equal(multi.inspectorSummary, '3 border maps in this reign · +29,000 km²')
  assert.equal(multi.timelineCaption, '3 border maps · +29,000 km²')

  assert.deepEqual(formatReignAreaDelta(500000, 415000), { deltaSqKm: -85000, label: '−85,000 km²' })
  assert.deepEqual(formatReignAreaDelta(500000, null), null)

  // Tick years clamp the opening polygon start to reignStart and keep subsequent transitions.
  assert.deepEqual(
    reignSnapshotTickYears(
      [
        { id: 'territory:fr-1', name: 'Kingdom of France', startYear: 1600, endYear: 1620, areaSqKm: 511000 },
        { id: 'territory:fr-2', name: 'Kingdom of France', startYear: 1620, endYear: 1635, areaSqKm: 525000 },
        { id: 'territory:fr-3', name: 'Kingdom of France', startYear: 1635, endYear: 1648, areaSqKm: 540000 },
      ],
      1610,
      1643,
    ),
    [1610, 1620, 1635],
  )

  // Highest passage count book wins as default when toggling Books ON.
  const pickedBook = primaryReignBook([
    { id: 'cinq-mars:person:louis-xiii', label: 'Louis XIII', workId: 'cinq-mars', passages: 26 },
    { id: 'vicomte:person:louis-xiii', label: 'Louis XIII', workId: 'vicomte-de-bragelonne', passages: 49 },
    { id: 'musketeers:person:louis-xiii', label: 'Louis XIII', workId: 'three-musketeers', passages: 26 },
  ])
  assert.equal(pickedBook?.id, 'vicomte:person:louis-xiii')

  // Ruler geography pins include capital, birthplace, and deathplace when coordinates exist.
  const pins = buildReignPins({
    person: {
      id: 'Q737533',
      label: 'Louis XIII',
      born: { year: 1601 },
      died: { year: 1643 },
      houses: [{ id: 'Q58389', label: 'House of Bourbon' }],
      primaryHouse: 'House of Bourbon',
      birthplace: { id: 'Q182872', label: 'Fontainebleau', point: [2.7016, 48.4047] },
      deathplace: { id: 'Q189153', label: 'Saint-Germain-en-Laye', point: [2.0938, 48.8989] },
      enwiki: 'Louis XIII',
    },
    office: { id: 'Q18384454', label: 'King of France', stitched: true },
    reign: { start: { year: 1610 }, end: { year: 1643 }, midpoint: 1627, titles: [] },
    before: null,
    after: null,
    realm: {
      wikidataId: 'Q70972',
      name: 'Kingdom of France',
      initialTarget: null,
      snapshots: [],
      capitals: [{ id: 'settlement:paris', name: 'Paris', longitude: 2.3522, latitude: 48.8566 }],
    },
    books: [],
    mapReady: true,
  })
  assert.deepEqual(
    pins.map((pin) => [pin.kind, pin.label, pin.subtitle]),
    [
      ['capital', 'Paris', 'Capital · Kingdom of France'],
      ['birth', 'Fontainebleau', 'Born 1601 CE'],
      ['death', 'Saint-Germain-en-Laye', 'Died 1643 CE'],
    ],
  )
})

// --- WorldTimelineBar reign-clamped math -------------------------------------------------

test('WorldTimelineBar reign-clamped linear math handles normal reigns, 1-year reigns, and BCE->CE spans', () => {
  // Normal 33-year reign: Louis XIII (1610–1643 CE), 1-year linear steps.
  assert.equal(reignSliderMax(1610, 1643), 33)
  assert.equal(reignYearToSliderPosition(1610, 1610, 1643), 0)
  assert.equal(reignYearToSliderPosition(1627, 1610, 1643), 17)
  assert.equal(reignYearToSliderPosition(1643, 1610, 1643), 33)
  assert.equal(sliderPositionToReignYear(0, 1610, 1643), 1610)
  assert.equal(sliderPositionToReignYear(17, 1610, 1643), 1627)
  assert.equal(sliderPositionToReignYear(33, 1610, 1643), 1643)
  assert.equal(reignYearToTrackPercent(1610, 1610, 1643), 0)
  assert.equal(reignYearToTrackPercent(1643, 1610, 1643), 100)
  assert.ok(Math.abs(reignYearToTrackPercent(1620, 1610, 1643) - (10 / 33) * 100) < 0.001)

  // Single-year reign: never divides by zero or produces NaN!
  assert.equal(reignSliderMax(924, 924), 0)
  assert.equal(reignYearToSliderPosition(924, 924, 924), 0)
  assert.equal(sliderPositionToReignYear(0, 924, 924), 924)
  assert.equal(reignYearToTrackPercent(924, 924, 924), 50)
  assert.deepEqual(nextReignPlayYear(924, 924, 924), { year: 924, reachedEnd: true })

  // BCE -> CE reign: Augustus (27 BCE = -26 to 14 CE = 14, span = 40 years).
  assert.equal(reignSliderMax(-26, 14), 40)
  assert.equal(reignYearToSliderPosition(-6, -26, 14), 20)
  assert.equal(sliderPositionToReignYear(20, -26, 14), -6)
  assert.equal(reignYearToTrackPercent(-6, -26, 14), 50)

  // Smooth reign playback advances 1 year at a time and stops cleanly at endYear.
  assert.deepEqual(nextReignPlayYear(1610, 1610, 1643), { year: 1611, reachedEnd: false })
  assert.deepEqual(nextReignPlayYear(1642, 1610, 1643), { year: 1643, reachedEnd: true })
  assert.deepEqual(nextReignPlayYear(1600, 1610, 1643), { year: 1610, reachedEnd: false })

  // World-scope track highlight band always keeps a visible minimum width for short reigns.
  const shortBand = worldTrackReignBand(924, 930, -9999, 2026)
  assert.ok(shortBand.leftPercent > 0 && shortBand.leftPercent < 100)
  assert.ok(shortBand.widthPercent >= 0.6)

  // Honest timeline captions.
  assert.equal(
    formatReignTimelineCaption({ startYear: 1610, endYear: 1643, snapshotYears: [1610, 1620], areaDeltaLabel: '+14,000 km²' }),
    '2 border maps · +14,000 km²',
  )
  assert.equal(
    formatReignTimelineCaption({ startYear: 924, endYear: 930, snapshotYears: [924] }),
    '1 border map covers 924–930 CE',
  )
})

// --- WorldMap Reign Mode GeoJSON helpers -------------------------------------------------

test('WorldMap Reign Mode GeoJSON helpers build dashed baseline and pin feature collections cleanly', () => {
  assert.equal(reignBaselineCollection(null).features.length, 0)
  const baseline = reignBaselineCollection({
    type: 'Feature',
    id: 'territory:fr-1610',
    geometry: { type: 'Polygon', coordinates: [[[0, 45], [5, 45], [5, 50], [0, 50], [0, 45]]] },
    properties: { name: 'Kingdom of France' },
  })
  assert.equal(baseline.features.length, 1)
  assert.equal(baseline.features[0].id, 'territory:fr-1610')

  assert.equal(reignPinDisplayLabel({ kind: 'capital', label: 'Paris' }), '● Paris')
  assert.equal(reignPinDisplayLabel({ kind: 'birth', label: 'Fontainebleau' }), '★ Born: Fontainebleau')
  assert.equal(reignPinDisplayLabel({ kind: 'death', label: 'Saint-Germain-en-Laye' }), '† Died: Saint-Germain-en-Laye')

  const pins = reignPinsCollection([
    { id: 'capital:paris', kind: 'capital', label: 'Paris', subtitle: 'Capital', longitude: 2.35, latitude: 48.85 },
    { id: 'birth:bad', kind: 'birth', label: 'Unknown', longitude: Number.NaN, latitude: 48 },
    { id: 'death:st-germain', kind: 'death', label: 'Saint-Germain-en-Laye', subtitle: 'Died 1643 CE', longitude: 2.09, latitude: 48.9 },
  ])
  assert.equal(pins.features.length, 2)
  assert.equal(pins.features[0].properties.displayLabel, '● Paris')
  assert.equal(pins.features[1].properties.displayLabel, '† Died: Saint-Germain-en-Laye')
})

// --- RecordedRulers Wave B4 action targets -----------------------------------------------

test('RecordedRulers launches Reign Mode inline, turns Before/After into Reign targets, and passes active ruler to footer Lineage/Descent', () => {
  const targets = buildRecordedRulerActionTargets(
    'Q18384454',
    [{ id: 'Q737533' }, { id: 'Q936976' }],
    { id: 'Q936976', label: 'Henry IV' },
    { id: 'Q7742', label: 'Louis XIV' },
  )
  assert.equal(targets.activeRulerId, 'Q737533')
  assert.deepEqual(targets.rows[0].reignTarget, { personId: 'Q737533', officeId: 'Q18384454' })
  assert.deepEqual(targets.rows[0].lineageRoute, { view: 'lineage', lineageOffice: 'Q18384454', lineagePerson: 'Q737533' })
  assert.deepEqual(targets.rows[0].descentRoute, { view: 'lineage', lineageOffice: 'Q18384454', lineageView: 'descent', lineagePerson: 'Q737533' })
  assert.deepEqual(targets.beforeTarget, { personId: 'Q936976', officeId: 'Q18384454', label: 'Henry IV' })
  assert.deepEqual(targets.afterTarget, { personId: 'Q7742', officeId: 'Q18384454', label: 'Louis XIV' })
  // Footer buttons MUST pass the active ruler (never omit lineagePerson / fall back to holder #1).
  assert.deepEqual(targets.footerLineageRoute, { view: 'lineage', lineageOffice: 'Q18384454', lineagePerson: 'Q737533' })
  assert.deepEqual(targets.footerDescentRoute, { view: 'lineage', lineageOffice: 'Q18384454', lineageView: 'descent', lineagePerson: 'Q737533' })
})

// --- AtlasWorkspace Reign Mode snapshot auto-selection (incl. Norway continuity) ---------

test('resolveReignScrubSelection seamlessly transitions polygons across Norway continuous crown and abutting borders', () => {
  const norwaySnapshots = [
    { id: 'territory:nor-old', name: 'Old Kingdom of Norway', startYear: 872, endYear: 1397, areaSqKm: 320000 },
    { id: 'territory:kalmar', name: 'Kalmar Union', startYear: 1397, endYear: 1523, areaSqKm: 1100000 },
    { id: 'territory:den-nor', name: 'Denmark–Norway', startYear: 1523, endYear: 1814, areaSqKm: 480000 },
    { id: 'territory:swe-nor', name: 'Sweden–Norway', startYear: 1814, endYear: 1905, areaSqKm: 770000 },
    { id: 'territory:nor-mod', name: 'Kingdom of Norway', startYear: 1905, endYear: 2026, areaSqKm: 324000 },
  ]

  // Abutting boundary year 1905 prefers the new Kingdom of Norway polygon over Sweden-Norway.
  assert.equal(selectReignSnapshotForYear(norwaySnapshots, 1905)?.id, 'territory:nor-mod')
  assert.equal(selectReignSnapshotForYear(norwaySnapshots, 1814)?.id, 'territory:swe-nor')
  assert.equal(selectReignSnapshotForYear(norwaySnapshots, 1523)?.id, 'territory:den-nor')
  assert.equal(selectReignSnapshotForYear(norwaySnapshots, 1397)?.id, 'territory:kalmar')

  // Scrubbing from Sweden-Norway (1904) into Kingdom of Norway (1905) switches selection cleanly
  // and returns the newly active snapshot so the camera smoothly frames it.
  const transition = resolveReignScrubSelection({
    inReignMode: true,
    snapshots: norwaySnapshots,
    realmName: 'Kingdom of Norway',
    year: 1905,
    currentSelection: { kind: 'feature', featureKind: 'realm', featureId: 'territory:swe-nor' },
    steppingBorders: false,
  })
  assert.deepEqual(transition, {
    selection: 'realm:territory:nor-mod',
    name: 'Kingdom of Norway',
    snapshot: norwaySnapshots[4],
  })

  // Clicking a realm OUTSIDE the active reign (e.g. Carthage / Roman Empire) must NEVER be
  // hijacked back to the ruler's own realm!
  assert.equal(
    resolveReignScrubSelection({
      inReignMode: true,
      snapshots: norwaySnapshots,
      realmName: 'Kingdom of Norway',
      year: 1920,
      currentSelection: { kind: 'feature', featureKind: 'realm', featureId: 'territory:outside-carthage' },
      steppingBorders: false,
    }),
    null,
  )
  assert.equal(
    resolveReignScrubSelection({
      inReignMode: true,
      snapshots: norwaySnapshots,
      realmName: 'Kingdom of Norway',
      year: 1905,
      currentSelection: { kind: 'feature', featureKind: 'realm', featureId: 'territory:swe-nor' },
      steppingBorders: false,
      inspectingFeature: true,
    }),
    null,
  )

  // Already on the matching snapshot: no redundant replace.
  assert.equal(
    resolveReignScrubSelection({
      inReignMode: true,
      snapshots: norwaySnapshots,
      realmName: 'Kingdom of Norway',
      year: 1920,
      currentSelection: { kind: 'feature', featureKind: 'realm', featureId: 'territory:nor-mod' },
      steppingBorders: false,
    }),
    null,
  )

  // If the user explicitly clicked a city/landmark while in Reign Mode, scrubbing does not clobber it.
  assert.equal(
    resolveReignScrubSelection({
      inReignMode: true,
      snapshots: norwaySnapshots,
      realmName: 'Kingdom of Norway',
      year: 1920,
      currentSelection: { kind: 'feature', featureKind: 'city', featureId: 'settlement:oslo' },
      steppingBorders: false,
    }),
    null,
  )

  // Outside Reign Mode: always null.
  assert.equal(
    resolveReignScrubSelection({
      inReignMode: false,
      snapshots: norwaySnapshots,
      realmName: 'Kingdom of Norway',
      year: 1920,
      currentSelection: null,
      steppingBorders: false,
    }),
    null,
  )
})

test('sanitizeFrameBounds keeps healthy regional bboxes intact and prevents ocean-flinging oversized bboxes when reignPins sit tightly', () => {
  // Healthy European / Nordic bboxes (<= 70° lon && <= 45° lat) pass through untouched.
  assert.deepEqual(
    sanitizeFrameBounds([-2.84, 41.26, 19.24, 54.34], [{ kind: 'death', longitude: 9.69, latitude: 45.05 }]),
    [-2.84, 41.26, 19.24, 54.34],
  )
  assert.deepEqual(
    sanitizeFrameBounds([4.5, 58.0, 31.1, 71.2], [{ kind: 'capital', longitude: 10.75, latitude: 59.91 }]),
    [4.5, 58.0, 31.1, 71.2],
  )

  // Overseas colonial bbox (> 70° lon & > 45° lat) tightens cleanly around mainland French pins.
  const franceTight = sanitizeFrameBounds(
    [-150, -22, 168, 51],
    [
      { kind: 'capital', longitude: 2.35, latitude: 48.86 },
      { kind: 'birth', longitude: 2.7, latitude: 48.4 },
      { kind: 'death', longitude: 2.09, latitude: 48.9 },
    ],
  )
  assert.ok(franceTight)
  assert.ok(franceTight[2] - franceTight[0] < 25, `expected tight lon span, got ${franceTight}`)
  assert.ok(franceTight[3] - franceTight[1] < 20, `expected tight lat span, got ${franceTight}`)
  assert.ok(franceTight[0] <= 2.09 && franceTight[2] >= 2.7)
  assert.ok(franceTight[1] <= 48.4 && franceTight[3] >= 48.9)

  // Wide Denmark–Norway + Greenland bbox (> 70° lon) tightens around Scandinavian capitals.
  const nordicTight = sanitizeFrameBounds(
    [-73, 54, 31, 83],
    [
      { kind: 'capital', longitude: 10.75, latitude: 59.91 },
      { kind: 'capital', longitude: 12.57, latitude: 55.68 },
    ],
  )
  assert.ok(nordicTight)
  assert.ok(nordicTight[0] > 0 && nordicTight[2] < 25, `expected Greenland dropped, got ${nordicTight}`)
  assert.ok(nordicTight[1] >= 54 && nordicTight[3] < 70)

  // Tall latitude-spanning sliver (> 45° lat, <= 70° lon) also tightens around pins.
  const tallTight = sanitizeFrameBounds(
    [-5, -15, 20, 55],
    [{ kind: 'capital', longitude: 2.35, latitude: 48.86 }],
  )
  assert.ok(tallTight)
  assert.ok(tallTight[1] > 40 && tallTight[3] <= 55)

  // Faraway exile deathplace (e.g. Napoleon on St. Helena) falls back to tight capital pins.
  const napoleonTight = sanitizeFrameBounds(
    [-150, -22, 168, 51],
    [
      { kind: 'capital', longitude: 2.35, latitude: 48.86 },
      { kind: 'birth', longitude: 8.74, latitude: 41.92 },
      { kind: 'death', longitude: -5.7, latitude: -15.9 },
    ],
  )
  assert.ok(napoleonTight)
  assert.ok(napoleonTight[1] > 40 && napoleonTight[0] > -10 && napoleonTight[2] < 15)

  // Oversized bbox with no pins passes through intact (never breaks pinless giant empires).
  assert.deepEqual(sanitizeFrameBounds([20, 20, 130, 60], []), [20, 20, 130, 60])

  // Invalid / missing / inverted bboxes return null safely.
  assert.equal(sanitizeFrameBounds(null), null)
  assert.equal(sanitizeFrameBounds(undefined), null)
  assert.equal(sanitizeFrameBounds([Number.NaN, 40, 10, 50]), null)
  assert.equal(sanitizeFrameBounds([20, 40, 10, 50]), null)
})

// --- Source contract checks across the 6 owned frontend files ----------------------------

test('ReignLensBar, ReignInspector, WorldTimelineBar, WorldMap, RecordedRulers, and AtlasWorkspace satisfy all 4 approved UX defaults', async () => {
  const [bar, inspector, timeline, map, rulers, atlas] = await Promise.all([
    readSrc('components/atlas/world/ReignLensBar.tsx'),
    readSrc('components/atlas/world/ReignInspector.tsx'),
    readSrc('components/atlas/world/WorldTimelineBar.tsx'),
    readSrc('components/atlas/world/WorldMap.tsx'),
    readSrc('components/atlas/world/RecordedRulers.tsx'),
    readSrc('screens/AtlasWorkspace.tsx'),
  ])

  // ReignLensBar: two-row identity block, two-row prev/next steppers, compact icon-first Compare, Books, Lineage, Details, Close.
  assert.match(bar, /data-reign-lens-bar="true"/)
  assert.match(bar, /data-reign-identity="true"/)
  assert.match(bar, /data-reign-identity-name="true"/)
  assert.match(bar, /data-reign-identity-subtitle="true"/)
  assert.match(bar, /data-reign-step="before"/)
  assert.match(bar, /data-reign-step="after"/)
  assert.match(bar, /max-w-\[14rem\]/)
  assert.match(bar, /data-reign-books-toggle="true"/)
  assert.match(bar, /aria-label=\{`Toggle book mentions \(\$\{books\.length\}\)`\}/)
  assert.match(bar, /data-reign-compare-toggle="true"/)
  assert.match(bar, /Compare with \$\{compareStartFullYear\} borders/)
  assert.match(bar, /strokeDasharray="2\.5 2"/)
  assert.match(bar, /data-reign-lineage-button="true"/)
  assert.match(bar, /data-reign-details-toggle="true"/)
  assert.match(bar, /aria-label="Reign details"/)
  assert.match(bar, /data-reign-close="true"/)

  // ReignInspector: stitched titles, HouseMark, birth/death places, snapshots, capitals, unified Lineage/Descent/Family buttons,
  // quiet Preceded by / Continued by regime links, In your books Show/Hide on map, About <Realm>.
  assert.match(inspector, /data-reign-inspector="true"/)
  assert.match(inspector, /HouseMark/)
  assert.match(inspector, /Territory in this reign/)
  assert.match(inspector, /Preceded by/)
  assert.match(inspector, /Continued by/)
  assert.match(inspector, /data-reign-open-lineage="true"[\s\S]*?>\s*Lineage\s*<\/Button>/)
  assert.doesNotMatch(inspector, /onClick=\{\(\) => openLineageView\(\)\}>\s*Succession\s*<\/Button>/)
  assert.match(inspector, /Descent/)
  assert.match(inspector, /Family/)
  assert.match(inspector, /Hide on map/)
  assert.match(inspector, /Show on map/)
  assert.match(inspector, /About \{activeRealmName\}/)

  // WorldTimelineBar: reignRange prop, [ Reign | World ] scope pill, snapshot ticks, world reign band.
  assert.match(timeline, /reignRange\?: WorldTimelineReignRange \| null/)
  assert.match(timeline, /data-reign-scope-toggle="true"/)
  assert.match(timeline, /data-reign-snapshot-ticks="true"/)
  assert.match(timeline, /data-reign-world-band="true"/)

  // WorldMap: dashed start-of-reign contour placed beneath active realm selection, plus geography pins & theme recolor.
  assert.match(map, /id: 'reign-baseline-outline'[\s\S]*?'line-dasharray': \[4, 3\]/)
  assert.ok(map.indexOf("id: 'reign-baseline-outline'") < map.indexOf("id: 'selection-fill-tint'"))
  assert.match(map, /\['reign-baseline-outline', 'line-color', colors\.markInk\]/)
  assert.match(map, /id: 'reign-pins-ring'/)
  assert.match(map, /id: 'reign-pins-dot'/)
  assert.match(map, /id: 'reign-pins-labels'/)

  // RecordedRulers: inline Explore reign primary button, Lineage/Descent links, clickable Before/After chips.
  assert.match(rulers, /ReignLaunchContext/)
  assert.match(rulers, /Explore reign/)
  assert.match(rulers, /data-recorded-ruler-explore-reign=/)
  assert.match(rulers, /data-recorded-ruler-before=/)
  assert.match(rulers, /data-recorded-ruler-after=/)
  assert.doesNotMatch(rulers, /onClick=\{\(\) => openLineage\(\)\}/)

  // AtlasWorkspace: details collapsed by default (Decision #2), Books OFF by default & non-hijacking (Decision #3),
  // start-of-reign fetchWorldFeature for ghost border (Decision #4), ReignLaunchContext provider, reignRange passed,
  // smooth camera framing on ruler steps with sanitizeFrameBounds guard, and no camera yank on snapshot clicks.
  assert.match(atlas, /const \[reignDetailsOpen, setReignDetailsOpen\] = useState\(false\)/)
  assert.match(atlas, /fetchReignContext\(personId, officeId, controller\.signal\)/)
  assert.match(atlas, /fetchWorldFeature\(reignBaselineSnapshotId/)
  assert.match(atlas, /reignBaselineGeoJson=\{inReignMode && reignCompareStart \? reignBaselineGeoJson : null\}/)
  assert.match(atlas, /reignPins=\{reignPins\}/)
  assert.match(atlas, /reignRange=\{timelineReignRange\}/)
  assert.match(atlas, /<ReignLaunchContext\.Provider value=\{handleExploreReign\}>/)
  assert.match(atlas, /hasSource: shownSourceKey !== null && !inReignMode/)
  assert.match(atlas, /&& !inReignMode[\s\S]*?&& route\.source/)
  assert.match(atlas, /const safeBounds = combineReignFrameBounds\(targetSnapshot\?\.bbox, secondaryBounds, reignPins\)/)
  assert.match(atlas, /arrival: !steppedBetweenReigns/)
  assert.match(atlas, /steppedBetweenReigns \? \{ smoothFit: true \} : undefined/)
  const jumpHandlerMatch = atlas.match(/const handleJumpToReignSnapshot = useCallback\([\s\S]*?\n  \}, \[[^\]]+\]\)/)
  assert.ok(jumpHandlerMatch, 'handleJumpToReignSnapshot should exist')
  assert.match(jumpHandlerMatch[0], /frameReignSnapshot\(/, 'jumping to a reign snapshot smoothly adjusts camera zoom')
  const stepHandlerMatch = atlas.match(/const handleSelectTimelineSnapshotStep = useCallback\([\s\S]*?\n  \}, \[[^\]]+\]\)/)
  assert.ok(stepHandlerMatch, 'handleSelectTimelineSnapshotStep should exist')
  assert.match(stepHandlerMatch[0], /frameReignSnapshot\(/, 'stepping timeline periods smoothly adjusts camera zoom')
  assert.match(atlas, /pendingReignBookFrame\.current = serializeSource\(nextSource\)/, 'selecting/switching a Reign book frames the journey')
  assert.match(atlas, /onOpenLineage=\{reignContext \? \(\) => shell\.openRoute\(/, 'ReignLensBar wires direct 1-click Lineage link')

  // Single-row top bar uses real measured ResizeObserver + topBarCenterFitsInline (never blocked by showWorldSwitcher or hardcoded breakpoints).
  assert.match(atlas, /data-atlas-top-bar="true"/)
  assert.match(atlas, /data-atlas-top-center="true"/)
  assert.match(atlas, /data-atlas-top-center-inline=/)
  assert.match(atlas, /topBarCenterFitsInline\(/)
  assert.match(atlas, /const renderTopCenterInline = hasTopCenterBar && topBarCenterInline\b/)
  assert.doesNotMatch(atlas, /topBarCenterInline && !showWorldSwitcher/)
  assert.doesNotMatch(atlas, /@\[58rem\]:order-2/)
  assert.doesNotMatch(atlas, /@\[48rem\]:order-2/)
  assert.match(atlas, /const primaryLensBar = showMapChrome \? \([\s\S]*?<ReignLensBar[\s\S]*?<CompactJourneyBar/)
  assert.match(atlas, /data-atlas-top-bar="true"[\s\S]*?\{primaryLensBar\}/)
  assert.match(atlas, /resolveReignPlayTick\(/)
  assert.match(atlas, /edge\?: 'start' \| 'end' \| 'mid'; keepPlaying\?: boolean/)
})

test('buildReignSnapshotSteps preserves every overlapping snapshot (including boundary and end-of-reign steps) with rich tooltips', () => {
  // Overlapping snapshots at startYear (995-1000 and 1000-1006) plus end-of-reign transition (1014) all get distinct steps.
  const steps = buildReignSnapshotSteps(
    [
      { id: 'territory:s1', name: 'Norway', startYear: 995, endYear: 1000, areaSqKm: 240000 },
      { id: 'territory:s2', name: 'Norway', startYear: 1000, endYear: 1013, areaSqKm: 286998 },
      { id: 'territory:s3', name: 'Norway', startYear: 1014, endYear: 1020, areaSqKm: 310500 },
    ],
    1000,
    1014,
  )
  assert.equal(steps.length, 3)

  // Non-overlapping snapshot from an earlier separate reign (e.g. Swein Forkbeard 980-989 vs 1000-1014)
  // is excluded from both the summary caption and step dots so caption count and visible dots always agree.
  const sweinSummary = formatReignSnapshotSummary(
    [
      { id: 'territory:3970', name: 'Old Kingdom of Norway', startYear: 980, endYear: 989, areaSqKm: 282612 },
      { id: 'territory:4054', name: 'Old Kingdom of Norway', startYear: 990, endYear: 1002, areaSqKm: 294853 },
      { id: 'territory:4113', name: 'Old Kingdom of Norway', startYear: 1003, endYear: 1014, areaSqKm: 286998 },
    ],
    { startYear: 1000, endYear: 1014 },
  )
  assert.equal(sweinSummary.count, 2)
  assert.equal(sweinSummary.timelineCaption, '2 border maps · −7,855 km²')
  assert.deepEqual(steps.map((step) => [step.id, step.year, step.index, step.total]), [
    ['territory:s1', 1000, 1, 3],
    ['territory:s2', 1001, 2, 3],
    ['territory:s3', 1014, 3, 3],
  ])
  assert.equal(
    formatReignSnapshotStepTooltip(steps[1]),
    '1001 CE · Border map 2 of 3 (1000–1013 CE) · 286,998 km²',
  )
  assert.equal(
    formatReignSnapshotStepTooltip(steps[2]),
    '1014 CE · Border map 3 of 3 · 310,500 km²',
  )
  // Step 3 sits at 100% on the track and still renders cleanly inside the mx-2 rail.
  assert.equal(reignYearToTrackPercent(steps[2].year, 1000, 1014), 100)
})

test('reign timeline steppers stay visible on 1-map rulers and step seamlessly across predecessor/successor rulers', () => {
  const before = { id: 'Q1', label: 'Olaf Tryggvason', startYear: 995, endYear: 1000, spanLabel: '995–1000' }
  const after = { id: 'Q3', label: 'Olaf II of Norway', startYear: 1015, endYear: 1028, spanLabel: '1015–1028' }
  const threeSteps = buildReignSnapshotSteps(
    [
      { id: 'territory:a', name: 'Norway', startYear: 995, endYear: 1002, areaSqKm: 240000 },
      { id: 'territory:b', name: 'Norway', startYear: 1003, endYear: 1006, areaSqKm: 286998 },
      { id: 'territory:c', name: 'Norway', startYear: 1007, endYear: 1014, areaSqKm: 310500 },
    ],
    1000,
    1014,
  )

  // Active step resolution across start, middle, and final border maps.
  assert.equal(resolveActiveReignStepIndex(threeSteps, 1000), 0)
  assert.equal(resolveActiveReignStepIndex(threeSteps, 1005), 1)
  assert.equal(resolveActiveReignStepIndex(threeSteps, 1012), 2)

  // Mid-reign stepping moves between border maps; edge stepping advances seamlessly to neighbor rulers.
  assert.deepEqual(resolveReignTimelineStepAction('after', 1000, threeSteps, after)?.kind, 'snapshot')
  assert.equal(resolveReignTimelineStepAction('after', 1000, threeSteps, after)?.label, 'Later border map (1003 CE)')
  const stepToNextRuler = resolveReignTimelineStepAction('after', 1012, threeSteps, after)
  assert.deepEqual(stepToNextRuler, {
    kind: 'neighbor',
    direction: 'after',
    edge: 'start',
    neighbor: after,
    label: 'Next ruler: Olaf II of Norway (1015–1028)',
  })
  const stepToPrevRuler = resolveReignTimelineStepAction('before', 1001, threeSteps, before)
  assert.deepEqual(stepToPrevRuler, {
    kind: 'neighbor',
    direction: 'before',
    edge: 'end',
    neighbor: before,
    label: 'Previous ruler: Olaf Tryggvason (995–1000)',
  })

  // A 1-border-map ruler STILL shows < and > whenever a neighbor exists, and steps directly to neighbors.
  const oneStep = buildReignSnapshotSteps(
    [{ id: 'territory:olaf2', name: 'Norway', startYear: 1015, endYear: 1030, areaSqKm: 290000 }],
    1015,
    1028,
  )
  assert.equal(reignTimelineShowsSteppers({ scope: 'reign', snapshotSteps: oneStep, beforeNeighbor: before, afterNeighbor: after }), true)
  assert.equal(reignTimelineShowsSteppers({ scope: 'reign', snapshotSteps: oneStep, beforeNeighbor: null, afterNeighbor: null }), false)
  assert.equal(resolveReignTimelineStepAction('before', 1022, oneStep, before)?.kind, 'neighbor')
  assert.equal(resolveReignTimelineStepAction('after', 1022, oneStep, after)?.kind, 'neighbor')
  assert.equal(resolveReignTimelineStepAction('after', 1022, oneStep, null), null)

  // Continuous Play ticks across reign endYear (lingering 1 beat) and advances to the next ruler,
  // stopping only when there is no successor.
  assert.deepEqual(resolveReignPlayTick(1013, 1000, 1014, true), { kind: 'year', year: 1014, stopAfter: false })
  assert.deepEqual(resolveReignPlayTick(1014, 1000, 1014, true), { kind: 'advance-ruler' })
  assert.deepEqual(resolveReignPlayTick(1905, 1905, 1905, true), { kind: 'advance-ruler' })
  assert.deepEqual(resolveReignPlayTick(1013, 1000, 1014, false), { kind: 'year', year: 1014, stopAfter: true })
  assert.deepEqual(resolveReignPlayTick(1905, 1905, 1905, false), { kind: 'stop' })

  // SSR render of WorldTimelineBar verifies all step dots, tooltips, mx-2 rail, and 1-map neighbor steppers.
  const noop = () => {}
  const multiHtml = renderToStaticMarkup(createElement(WorldTimelineBar, {
    year: 1007,
    yearLabel: '1007 CE',
    minimumYear: -9999,
    maximumYear: 2026,
    moments: [],
    playing: false,
    onTogglePlay: noop,
    onYearChange: noop,
    onSelectMoment: noop,
    reignRange: {
      startYear: 1000,
      endYear: 1014,
      label: 'Sweyn Forkbeard',
      snapshotSteps: threeSteps,
      scope: 'reign',
      onScopeChange: noop,
      beforeNeighbor: before,
      afterNeighbor: after,
      onStepNeighbor: noop,
      onSelectSnapshotStep: noop,
    },
  }))
  assert.match(multiHtml, /data-reign-snapshot-ticks="true"[^>]*class="relative mx-2 h-3\.5"/)
  assert.match(multiHtml, /data-reign-snapshot-step="1"[^>]*title="1000 CE · Border map 1 of 3 \(1000–1002 CE\) · 240,000 km²"/)
  assert.match(multiHtml, /data-reign-snapshot-step="2"[^>]*title="1003 CE · Border map 2 of 3 \(1003–1006 CE\) · 286,998 km²"/)
  assert.match(multiHtml, /data-reign-snapshot-step="3"[^>]*title="1007 CE · Border map 3 of 3 \(1007–1014 CE\) · 310,500 km²"/)
  assert.match(multiHtml, /aria-label="Next ruler: Olaf II of Norway \(1015–1028\)"/)

  // 1-border-map ruler still renders both enabled < and > buttons AND enabled Play when afterNeighbor exists.
  const singleHtml = renderToStaticMarkup(createElement(WorldTimelineBar, {
    year: 1905,
    yearLabel: '1905 CE',
    minimumYear: -9999,
    maximumYear: 2026,
    moments: [],
    playing: false,
    onTogglePlay: noop,
    onYearChange: noop,
    onSelectMoment: noop,
    reignRange: {
      startYear: 1905,
      endYear: 1905,
      label: 'Short Reign Ruler',
      snapshotSteps: [{ id: 'territory:x', year: 1905, startYear: 1905, endYear: 1905, clampedStartYear: 1905, clampedEndYear: 1905, areaSqKm: 320000, index: 1, total: 1 }],
      scope: 'reign',
      onScopeChange: noop,
      beforeNeighbor: before,
      afterNeighbor: after,
      onStepNeighbor: noop,
      onSelectSnapshotStep: noop,
    },
  }))
  assert.match(singleHtml, /data-timeline-step="prev"/)
  assert.match(singleHtml, /data-timeline-step="next"/)
  assert.match(singleHtml, /aria-label="Play through reigns"/)
  assert.doesNotMatch(singleHtml, /aria-label="Play through reigns"[^>]*\sdisabled(?:=|[\s>])/)
})

// --- Multi-Realm Monarch Highlighting (Backend + Service + UI + Framing) ----------------

const lineageResource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const lineagePackBytes = readFileSync(new URL(`../${lineageResource.assets[0].reviewedSource}`, import.meta.url))
const lineagePack = JSON.parse(gunzipSync(lineagePackBytes).toString('utf8'))

test('personConcurrentRealms and reignContext discover concurrent sovereign realms across multi-crown monarchs while excluding subordinate & co-offices', () => {
  // Rudolf I of Bohemia (1306–1307): King of Bohemia + King of Poland (excludes subordinate Prince-Elector).
  const rudolf = reignContext(lineagePack, 'Q168254', 'Q45341328')
  assert.equal(rudolf.office.id, 'Q45341328')
  assert.deepEqual(rudolf.concurrentRealmQueries.map((q) => q.officeId), ['Q3273712'])
  assert.equal(rudolf.concurrentRealmQueries[0].officeLabel, 'King of Poland')
  assert.ok(rudolf.concurrentRealmQueries[0].wikidataIds.includes('Q577867'))

  // Swein Forkbeard (Norway 1000–1014): concurrently ruled Denmark (986–1014) and England (1013–1014).
  const swein = reignContext(lineagePack, 'Q181896', 'Q1294765')
  assert.deepEqual(swein.concurrentRealmQueries.map((q) => q.officeId), ['Q18341329', 'Q18810062'])
  assert.equal(swein.concurrentRealmQueries[0].from, 1000)
  assert.equal(swein.concurrentRealmQueries[0].to, 1014)
  assert.equal(swein.concurrentRealmQueries[1].from, 1013)
  assert.equal(swein.concurrentRealmQueries[1].to, 1014)

  // Cnut the Great (Denmark 1018–1035): concurrently ruled England (1016–1035) and Norway (1028–1035).
  const cnut = personConcurrentRealms(lineagePack, 'Q134128', 'Q18341329', { start: { year: 1018 }, end: { year: 1035 } })
  assert.deepEqual(cnut.map((q) => q.officeId).sort(), ['Q1294765', 'Q18810062'])

  // Charles V (Holy Roman Emperor 1519–1556): Castile + Aragon collapse into curated Monarch of Spain (Q3847454).
  const charlesHre = reignContext(lineagePack, 'Q32500', 'Q181765')
  assert.ok(charlesHre.concurrentRealmQueries.some((q) => q.officeId === 'Q3847454'))
  assert.equal(charlesHre.concurrentRealmQueries.some((q) => q.officeId === 'Q58005590' || q.officeId === 'Q58631963'), false)

  // Charles V (Monarch of Spain 1516–1556): does NOT duplicate component Castile/Aragon; includes Holy Roman Emperor.
  const charlesSpain = reignContext(lineagePack, 'Q32500', 'Q3847454')
  assert.ok(charlesSpain.concurrentRealmQueries.some((q) => q.officeId === 'Q181765'))
  assert.equal(charlesSpain.concurrentRealmQueries.some((q) => q.officeId === 'Q58005590' || q.officeId === 'Q58631963'), false)

  // Louis XIII & Jacques Chirac: ex-officio French co-prince of Andorra is excluded.
  const chirac = reignContext(lineagePack, 'Q2105', 'Q191954')
  assert.deepEqual(chirac.concurrentRealmQueries, [])
})

test('LineageService.reign() resolves deduplicated otherRealms (capped at 6) with realm snapshots and bboxes', async () => {
  const territories = {
    Q42585: {
      snapshots: [{ id: 'territory:6076', name: 'Kingdom of Bohemia', wikidataId: 'Q42585', startYear: 1305, endYear: 1313, areaSqKm: 75000, bbox: [12.1, 48.5, 18.9, 51.1] }],
      initialTarget: { id: 'territory:6076', name: 'Kingdom of Bohemia', year: 1307 },
      capitals: [],
    },
    Q577867: {
      snapshots: [{ id: 'territory:6114', name: 'Kingdom of Poland', wikidataId: 'Q577867', startYear: 1305, endYear: 1313, areaSqKm: 220000, bbox: [14.5, 49.2, 23.8, 54.6] }],
      initialTarget: { id: 'territory:6114', name: 'Kingdom of Poland', year: 1307 },
      capitals: [],
    },
    Q3281269: {
      snapshots: [{ id: 'territory:4262', name: 'North Sea Empire', wikidataId: 'Q3281269', startYear: 1018, endYear: 1035, areaSqKm: 420000, bbox: [-5.5, 50.0, 15.0, 58.0] }],
      initialTarget: { id: 'territory:4262', name: 'North Sea Empire', year: 1028 },
      capitals: [],
    },
    Q2196956: {
      snapshots: [{ id: 'territory:4205', name: 'Old Kingdom of Norway', wikidataId: 'Q2196956', startYear: 1015, endYear: 1039, areaSqKm: 290000, bbox: [4.6, 58.0, 29.0, 70.5] }],
      initialTarget: { id: 'territory:4205', name: 'Old Kingdom of Norway', year: 1031 },
      capitals: [],
    },
  }
  const worldAtlasService = {
    realmSnapshotsIn: async ({ wikidataIds }) => {
      for (const qid of wikidataIds) {
        if (territories[qid]) return territories[qid]
      }
      return { snapshots: [], initialTarget: null, capitals: [] }
    },
    realmsNamed: async () => [],
  }
  const service = new LineageService(
    { readActiveManifest: async () => ({ sourceVersion: '2026-12-28' }), readInstalledAsset: async () => ({ bytes: lineagePackBytes }) },
    { corpusGraph: async () => ({ nodes: [], edges: [] }) },
    { worldAtlasService },
  )

  // Rudolf I of Bohemia: primary Kingdom of Bohemia + concurrent Kingdom of Poland.
  const rudolf = await service.reign({ personId: 'Q168254', officeId: 'Q45341328' })
  assert.equal(rudolf.realm.name, 'Kingdom of Bohemia')
  assert.equal(rudolf.otherRealms.length, 1)
  assert.equal(rudolf.otherRealms[0].officeId, 'Q3273712')
  assert.equal(rudolf.otherRealms[0].officeLabel, 'King of Poland')
  assert.equal(rudolf.otherRealms[0].name, 'Kingdom of Poland')
  assert.equal(rudolf.otherRealms[0].snapshots[0].id, 'territory:6114')

  // Cnut the Great (Denmark): England resolves to the same North Sea Empire polygon as Denmark,
  // so it deduplicates cleanly and only Old Kingdom of Norway remains in otherRealms.
  const cnut = await service.reign({ personId: 'Q134128', officeId: 'Q18341329' })
  assert.equal(cnut.realm.name, 'North Sea Empire')
  assert.deepEqual(cnut.otherRealms.map((r) => r.name), ['Old Kingdom of Norway'])
})

test('resolveReignSecondaryFeatureIds and combineReignFrameBounds preserve concurrent realms and origin realm safely across years', () => {
  // Swein Forkbeard (Norway 1000–1014): Denmark is active all along; England lights up only in 1013–1014.
  const sweinOtherRealms = [
    {
      officeId: 'Q18341329',
      officeLabel: 'Monarch of Denmark',
      name: 'Kingdom of Denmark',
      wikidataId: 'Q756617',
      start: { year: 986 },
      end: { year: 1014 },
      snapshots: [{ id: 'territory:4122', name: 'Kingdom of Denmark', wikidataId: 'Q756617', startYear: 1003, endYear: 1014, areaSqKm: 52000, bbox: [8.0, 54.5, 15.2, 57.8] }],
    },
    {
      officeId: 'Q18810062',
      officeLabel: 'Monarchs of England and the United Kingdom',
      name: 'Kingdom of England',
      wikidataId: 'Q179876',
      start: { year: 1013 },
      end: { year: 1014 },
      snapshots: [{ id: 'territory:3990', name: 'Kingdom of England', wikidataId: 'Q179876', startYear: 980, endYear: 1014, areaSqKm: 130000, bbox: [-5.7, 49.9, 1.8, 55.8] }],
    },
  ]
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:4113',
      otherRealms: sweinOtherRealms,
      year: 1005,
    }),
    ['territory:4122'],
  )
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:4113',
      otherRealms: sweinOtherRealms,
      year: 1013,
    }),
    ['territory:4122', 'territory:3990'],
  )

  // Rudolf I of Bohemia launched from House of Habsburg (territory:6056) in 1307:
  // keeps BOTH Poland (otherRealms) AND House of Habsburg (originRealm) highlighted!
  const habsburgOrigin = {
    personId: 'Q168254',
    featureId: 'territory:6056',
    name: 'House of Habsburg',
    wikidataId: 'Q65968',
    startYear: 1305,
    endYear: 1313,
    bbox: [6.89, 45.89, 16.99, 48.99],
    borderVersions: [],
  }
  const bohemiaSnaps = [{ id: 'territory:6076', name: 'Kingdom of Bohemia', wikidataId: 'Q42585', startYear: 1305, endYear: 1313, areaSqKm: 75000, bbox: [12.1, 48.5, 18.9, 51.1] }]
  const polandOther = [{
    officeId: 'Q3273712',
    officeLabel: 'King of Poland',
    name: 'Kingdom of Poland',
    wikidataId: 'Q577867',
    start: { year: 1306 },
    end: { year: 1307 },
    snapshots: [{ id: 'territory:6114', name: 'Kingdom of Poland', wikidataId: 'Q577867', startYear: 1305, endYear: 1313, areaSqKm: 220000, bbox: [14.5, 49.2, 23.8, 54.6] }],
  }]
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:6076',
      primaryRealmWikidataId: 'Q42585',
      primarySnapshots: bohemiaSnaps,
      otherRealms: polandOther,
      originRealm: habsburgOrigin,
      personId: 'Q168254',
      year: 1307,
    }),
    ['territory:6114', 'territory:6056'],
  )

  // Split-row snapshot extraIds (e.g. Alexander's European Macedonia + Asian/Egyptian Macedonian Empire)
  // highlight together alongside primaryFeatureId.
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:484',
      primaryRealmWikidataId: 'Q83958',
      primarySnapshots: [
        { id: 'territory:484', extraIds: ['territory:485'], name: 'Macedonian Empire', wikidataId: 'Q83958', startYear: -325, endYear: -323, areaSqKm: 5047824 },
      ],
      otherRealms: [],
      year: -324,
    }),
    ['territory:485'],
  )

  // If the user switches person (stepping to neighbor), stale originRealm is ignored.
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:6076',
      primarySnapshots: bohemiaSnaps,
      otherRealms: [],
      originRealm: habsburgOrigin,
      personId: 'Q275408',
      year: 1307,
    }),
    [],
  )

  // If the origin realm IS the primary realm itself, it is never duplicated.
  assert.deepEqual(
    resolveReignSecondaryFeatureIds({
      inReignMode: true,
      primaryFeatureId: 'territory:6076',
      primaryRealmWikidataId: 'Q42585',
      primarySnapshots: bohemiaSnaps,
      otherRealms: [],
      originRealm: { ...habsburgOrigin, featureId: 'territory:6076', wikidataId: 'Q42585' },
      personId: 'Q168254',
      year: 1307,
    }),
    [],
  )

  // combineReignFrameBounds unions Bohemia + Poland + Habsburg into one regional frame,
  // while rejecting distant overseas colonial bboxes that would blow out to the whole planet.
  assert.deepEqual(
    combineReignFrameBounds(
      [12.1, 48.5, 18.9, 51.1],
      [[14.5, 49.2, 23.8, 54.6], [6.89, 45.89, 16.99, 48.99]],
      [],
    ),
    [6.89, 45.89, 23.8, 54.6],
  )
  assert.deepEqual(
    combineReignFrameBounds(
      [-10, 36, 4, 44],
      [[-150, -20, 165, 50], [-95, 10, -70, 25]],
      [{ kind: 'capital', longitude: -3.7, latitude: 40.4 }],
    ),
    [-10, 36, 4, 44],
  )
})

test('ReignLensBar shows concise +N realms badge with tooltip and ReignInspector lists Also ruled during this reign', () => {
  const rudolfReign = {
    person: {
      id: 'Q168254',
      label: 'Rudolf I of Bohemia',
      born: { year: 1281 },
      died: { year: 1307 },
      houses: [{ id: 'Q65968', label: 'House of Habsburg' }],
      primaryHouse: 'House of Habsburg',
      birthplace: null,
      deathplace: null,
    },
    office: { id: 'Q45341328', label: 'King of Bohemia', stitched: false },
    reign: { start: { year: 1306 }, end: { year: 1307 }, midpoint: 1307, titles: [] },
    before: { id: 'Q54040', label: 'Wenceslaus III of Bohemia', start: { year: 1305 }, end: { year: 1306 } },
    after: { id: 'Q275408', label: 'Henry of Bohemia', start: { year: 1307 }, end: { year: 1310 } },
    realm: {
      wikidataId: 'Q42585',
      name: 'Kingdom of Bohemia',
      initialTarget: { id: 'territory:6076', name: 'Kingdom of Bohemia', year: 1307 },
      snapshots: [{ id: 'territory:6076', name: 'Kingdom of Bohemia', wikidataId: 'Q42585', startYear: 1305, endYear: 1313, areaSqKm: 75000 }],
      capitals: [],
    },
    otherRealms: [
      {
        officeId: 'Q3273712',
        officeLabel: 'King of Poland',
        name: 'Kingdom of Poland',
        wikidataId: 'Q577867',
        start: { year: 1306 },
        end: { year: 1307 },
        snapshots: [{ id: 'territory:6114', name: 'Kingdom of Poland', wikidataId: 'Q577867', startYear: 1305, endYear: 1313, areaSqKm: 220000 }],
      },
    ],
    books: [],
    mapReady: true,
  }
  const noop = () => {}

  const barHtml = renderToStaticMarkup(createElement(ReignLensBar, {
    reign: rudolfReign,
    loading: false,
    error: null,
    detailsOpen: false,
    onToggleDetails: noop,
    onStepReign: noop,
    concurrentRealms: [
      { id: 'territory:6114', name: 'Kingdom of Poland', officeLabel: 'King of Poland' },
      { id: 'territory:6056', name: 'House of Habsburg' },
    ],
    booksActive: false,
    activeBookEntityId: null,
    onToggleBooks: noop,
    compareStart: false,
    compareStartYear: null,
    onToggleCompareStart: noop,
    onClose: noop,
  }))
  assert.match(barHtml, /data-reign-concurrent-badge="true"/)
  assert.match(barHtml, /\+2 realms/)
  assert.match(barHtml, /Also ruled: Kingdom of Poland \(King of Poland\), House of Habsburg/)

  const inspectorHtml = renderToStaticMarkup(createElement(ReignInspector, {
    reign: rudolfReign,
    currentYear: 1307,
    compareStart: false,
    compareStartYear: null,
    onToggleCompareStart: noop,
    onJumpToSnapshot: noop,
    onFocusLocation: noop,
    onStepReign: noop,
    originRealm: { featureId: 'territory:6056', name: 'House of Habsburg', startYear: 1305, endYear: 1313 },
    onSwitchReignOffice: noop,
    onInspectFeature: noop,
    activeBookEntityId: null,
    onToggleBookOnMap: noop,
  }))
  assert.match(inspectorHtml, /data-reign-other-realms="true"/)
  assert.match(inspectorHtml, /Also ruled during this reign/)
  assert.match(inspectorHtml, /data-reign-other-realm="Q3273712"[\s\S]*?Kingdom of Poland[\s\S]*?King of Poland · 1306–1307 CE/)
  assert.match(inspectorHtml, /data-reign-origin-realm="territory:6056"[\s\S]*?House of Habsburg/)
})

// --- Dynamic Row-1 Top Bar Fit (Requirement 2) ------------------------------------------

test('topBarCenterFitsInline keeps ReignLensBar on Row 1 whenever measured widths fit and uses hysteresis to avoid flicker', () => {
  // 1440px laptop with left rail (240px) + docked right pane (320px) => stage ~856px:
  // Left [Map|List] (108px) + ReignLensBar (450px) + Right [Layers][+-^] (210px) + 16px gaps = 784px <= 856px -> INLINE!
  assert.equal(topBarCenterFitsInline(856, 108, 450, 210, true), true)
  assert.equal(topBarCenterFitsInline(856, 108, 450, 210, false), true)

  // 1280px laptop with BackChip (210px) + ReignLensBar (460px) + Right (210px) + 16px = 896px on 1016px stage -> INLINE!
  assert.equal(topBarCenterFitsInline(1016, 210, 460, 210, true), true)
  assert.equal(topBarCenterFitsInline(1016, 210, 460, 210, false), true)

  // Narrower stage (760px) where 108 + 450 + 210 + 16 = 784px > 760px -> WRAPS to Row 2!
  assert.equal(topBarCenterFitsInline(760, 108, 450, 210, true), false)
  assert.equal(topBarCenterFitsInline(760, 108, 450, 210, false), false)

  // Hysteresis band (12px): at 786px (only +2px over required 784px),
  // if already inline -> stays inline; if wrapped -> waits until >= 796px before promoting back.
  assert.equal(topBarCenterFitsInline(786, 108, 450, 210, true), true)
  assert.equal(topBarCenterFitsInline(786, 108, 450, 210, false), false)
  assert.equal(topBarCenterFitsInline(795, 108, 450, 210, false), false)
  assert.equal(topBarCenterFitsInline(796, 108, 450, 210, false), true)

  // Invalid / unmeasured widths never report inline.
  assert.equal(topBarCenterFitsInline(0, 108, 450, 210, true), false)
  assert.equal(topBarCenterFitsInline(Number.NaN, 108, 450, 210, true), false)
  assert.equal(topBarCenterFitsInline(900, -1, 450, 210, true), false)
})

test('tileSelectionFilterForTarget highlights single and multi-realm selections using MapLibre in/== filters', async () => {
  const territoriesTarget = TILE_SELECTION_TARGETS.find((t) => t.id === 'territories')
  const landUseTarget = TILE_SELECTION_TARGETS.find((t) => t.id === 'landuse')

  assert.deepEqual(tileSelectionFilterForTarget(territoriesTarget, null, []), ['==', ['get', 'id'], ''])
  assert.deepEqual(
    tileSelectionFilterForTarget(territoriesTarget, 'territory:6076', []),
    ['==', ['get', 'id'], 'territory:6076'],
  )
  // Rudolf I of Bohemia in 1307 CE: Bohemia + Poland + House of Habsburg highlighted together!
  assert.deepEqual(
    tileSelectionFilterForTarget(territoriesTarget, 'territory:6076', ['territory:6114', 'territory:6056', 'territory:6076']),
    ['in', ['get', 'id'], ['literal', ['territory:6076', 'territory:6114', 'territory:6056']]],
  )
  assert.deepEqual(
    tileSelectionFilterForTarget(landUseTarget, 'territory:6076', ['territory:6114', 'territory:6056']),
    ['==', ['get', 'id'], ''],
  )

  // Clicking a city while in Reign Mode still keeps the ruler's realm polygons highlighted.
  assert.deepEqual(
    tileSelectionFilterForTarget(territoriesTarget, 'settlement:prague', ['territory:6076', 'territory:6114']),
    ['in', ['get', 'id'], ['literal', ['territory:6076', 'territory:6114']]],
  )

  // AtlasWorkspace wires secondarySelectedFeatureIds and prefetchYears through WorldMapCompare.
  const [atlas, compare] = await Promise.all([
    readSrc('screens/AtlasWorkspace.tsx'),
    readSrc('components/atlas/world/WorldMapCompare.tsx'),
  ])
  assert.match(atlas, /secondarySelectedFeatureIds=\{isCustomWorld \? \[\] : reignSecondaryFeatureIds\}/)
  assert.match(atlas, /prefetchYears=\{isCustomWorld \? \[\] : reignPrefetchYears\}/)
  assert.doesNotMatch(atlas, /TODO\(coordinator\): pass reignSecondaryFeatureIds/)
  assert.match(compare, /prefetchYears=\{undefined\}/)
})

test('resolveReignPrefetchYears, visibleTileCoordsForBounds, and buildPrefetchTileUrls bound background prefetching cleanly', () => {
  // Bahram I (271–274 CE): after Bahram II (274–293, mid 284), before Hormizd I (270–271, mid 271).
  assert.deepEqual(
    resolveReignPrefetchYears({
      inReignMode: true,
      currentYear: 273,
      before: { id: 'Q1', label: 'Hormizd I', start: { year: 270 }, end: { year: 271 } },
      after: { id: 'Q2', label: 'Bahram II', start: { year: 274 }, end: { year: 293 } },
      snapshotSteps: [{ year: 271 }],
    }),
    [284, 271, 274],
  )
  // Multi-snapshot reign caps at 4 unique adjacent years excluding currentYear.
  const multiYears = resolveReignPrefetchYears({
    inReignMode: true,
    currentYear: 1620,
    before: { id: 'Q1', label: 'Henry IV', start: { year: 1589 }, end: { year: 1610 } },
    after: { id: 'Q2', label: 'Louis XIV', start: { year: 1643 }, end: { year: 1715 } },
    snapshotSteps: [{ year: 1610 }, { year: 1620 }, { year: 1635 }],
  })
  assert.deepEqual(multiYears, [1679, 1600, 1635, 1610])
  assert.deepEqual(resolveReignPrefetchYears({ inReignMode: false, currentYear: 273 }), [])

  // Sasanian viewport at z=4.3 resolves the 6 tiles 4/9/5..4/11/6, capped at <= 12 tiles/year and <= 24 total.
  const sasanianBounds = { west: 32, south: 23, east: 68, north: 42 }
  const coords = visibleTileCoordsForBounds(sasanianBounds, 4.3)
  assert.equal(coords.length, 6)
  assert.equal(coords.every((c) => c.z === 4), true)

  const urls = buildPrefetchTileUrls(
    sasanianBounds,
    4.3,
    [284, 271, 274, 273],
    273,
    { territories: true, settlements: true },
    { resolveUrl: (layer, year, c) => `/${layer}/${c.z}/${c.x}/${c.y}?year=${year}` },
  )
  // 3 adjacent years * 6 tiles = 18 territory tiles first, then 6 settlement tiles up to the 24-request cap!
  assert.equal(urls.length, 24)
  assert.equal(urls.slice(0, 18).every((u) => u.startsWith('/territories/')), true)
  assert.equal(urls.slice(18).every((u) => u.startsWith('/settlements/')), true)
  assert.equal(urls.some((u) => u.includes('year=273')), false, 'currentYear is excluded')
})
