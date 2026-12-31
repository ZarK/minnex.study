// Offline basemap style presets for the worldwide atlas. Every preset recolors the SAME
// installed data (Natural Earth land and coastline the physical route serves, the opt-in
// present-day admin-0 line from /api/atlas/world/basemap, lakes and rivers, and the
// historical overlay sources) — none of them claims data the installation does not have. Terrain relief and
// satellite imagery remain separate background-map sources with their own credits, never a
// preset's invention; each preset only carries the tint the hillshade wears when the reader
// turns terrain on. Each preset also carries matching overlay-contrast colors so territories,
// journeys, chronology lines, labels, and list overlays stay legible on light and dark
// grounds alike.
//
// Kept dependency-free on purpose: tests/world-atlas-basemap.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear here.

export type WorldBasemapId = 'midnight' | 'parchment' | 'daylight'

// Parchment is the first impression: the atlas opens as a warm hand-drawn plate, and
// readers who prefer a dark or neutral ground switch presets in the map controls.
export const DEFAULT_WORLD_BASEMAP_ID: WorldBasemapId = 'parchment'

export interface WorldBasemapColors {
  // Ground
  water: string
  land: string
  landOpacity: number
  boundary: string
  boundaryOpacity: number
  // Physical water features (installed Natural Earth lakes and rivers)
  lakeFill: string
  lakeEdge: string
  riverLine: string
  riverOpacity: number
  // Handcrafted copperplate atlas craft (world-map-ground.ts & atlas-craft-overlays.ts)
  coastShallow: string
  coastRipple: string
  coastInk: string
  graticule: string
  waterLaidInk: string
  // Tint the optional terrain hillshade wears on this ground
  hillshadeShadow: string
  hillshadeHighlight: string
  hillshadeAccent: string
  // The globe's surrounding sky/atmosphere
  skyColor: string
  horizonColor: string
  fogColor: string
  // Whether the ground draws the procedural paper-grain texture
  paperGrain: boolean
  // World-layer text
  territoryLabel: string
  territoryLabelHalo: string
  riverLabel: string
  labelHalo: string
  // The Copperplate marks for cities and places (settlement-marks.ts): ink symbols on the
  // plate, each with a paper edge, and their names in the same ink on a paper halo. On a dark
  // ground the inks swap: the ink turns to parchment light and the paper to a warm umber (never
  // green-black), so towns stay hollow rings and nothing reads as the retired dark disc with a
  // mint ring. Never the journey's terracotta.
  markInk: string
  markPaper: string
  markLabel: string
  markLabelHalo: string
  // The selected place from the reader's books: an accent ring around a light wash of it
  corpusAccent: string
  corpusAccentWash: string
  corpusStopFill: string
  corpusStopText: string
  corpusLabel: string
  // Places from the reader's books (every located installed place): a small solid warm mark
  // with its name at full strength, never faded, and unlike both a city's ink dot and a
  // journey's numbered disc.
  contextFill: string
  contextRing: string
  contextLabel: string
  // The journey ink language (design/08-era-jump.png): sepia arcs and numbered terracotta
  // discs, shared by journeys and the story-order chronology overlays.
  journeyLine: string
  // A journey stop's place name: the map's label ink warmed a little toward the sepia, at no less
  // contrast against the label halo than the city names it takes precedence over.
  journeyStopLabel: string
  stopDiscFill: string
  stopDiscRing: string
  stopDiscNumber: string
  // Traces from digs (trace-areas.ts): soft dotted areas in a muted plum, apart from the marks'
  // ink, the journey's terracotta and every realm colour.
  traceInk: string
  selectionHalo: string
  selectionSoft: string
}

export interface WorldBasemapStyle {
  id: WorldBasemapId
  label: string
  // Plain-English description of what actually changes — colors only, never data.
  description: string
  colors: WorldBasemapColors
}

export const WORLD_BASEMAP_STYLES: readonly WorldBasemapStyle[] = [
  {
    id: 'midnight',
    label: 'Midnight',
    description: 'Deep, dark ground that lets the historical layers glow.',
    colors: {
      water: '#0a1417',
      land: '#1d2a29',
      landOpacity: 0.65,
      boundary: '#71817a',
      boundaryOpacity: 0.38,
      lakeFill: '#0b161b',
      lakeEdge: 'rgba(113,129,122,0.35)',
      riverLine: '#3d5c66',
      riverOpacity: 0.55,
      coastShallow: '#13262b',
      coastRipple: '#3d5c66',
      coastInk: '#7b8e87',
      graticule: 'rgba(113,146,150,0.18)',
      waterLaidInk: '#35535c',
      hillshadeShadow: '#000000',
      hillshadeHighlight: '#8aa39d',
      hillshadeAccent: '#3a524e',
      skyColor: '#071013',
      horizonColor: '#233c43',
      fogColor: '#14262b',
      paperGrain: false,
      territoryLabel: '#f7ecdb',
      territoryLabelHalo: 'rgba(22,16,10,.8)',
      riverLabel: '#c8e9df',
      labelHalo: '#18120c',
      markInk: '#efe1c4',
      markPaper: '#2a241e',
      markLabel: '#f5ead6',
      markLabelHalo: 'rgba(26,22,18,.92)',
      corpusAccent: '#e3a65a',
      corpusAccentWash: 'rgba(227,166,90,0.18)',
      corpusStopFill: '#35271a',
      corpusStopText: '#f6e6cc',
      corpusLabel: '#f0d4a8',
      contextFill: '#e0a85a',
      contextRing: '#18120c',
      contextLabel: '#f0d4a8',
      journeyLine: '#c8a06b',
      journeyStopLabel: '#fcecd2',
      stopDiscFill: '#b65c39',
      stopDiscRing: '#f3ddc4',
      stopDiscNumber: '#fff3e6',
      traceInk: '#c9b4d4',
      selectionHalo: '#d47a52',
      selectionSoft: 'rgba(212, 122, 82, 0.25)',
    },
  },
  {
    id: 'parchment',
    label: 'Parchment',
    description: 'Warm old-book cream and sepia, like an atlas plate.',
    colors: {
      // The sea is the plate's pale sage watercolor wash (design/02-canvas.png), not a
      // warm tan: land stays cream, water reads unmistakably as water.
      water: '#ccd8cf',
      land: '#f1e7ca',
      landOpacity: 0.92,
      boundary: '#8a7a5c',
      boundaryOpacity: 0.55,
      lakeFill: '#c2d0c6',
      lakeEdge: 'rgba(106,127,116,0.5)',
      riverLine: '#6a7f74',
      riverOpacity: 0.7,
      coastShallow: '#b7c9be',
      coastRipple: '#6b7e74',
      coastInk: '#5c4934',
      graticule: 'rgba(78,94,84,0.24)',
      waterLaidInk: '#436460',
      hillshadeShadow: '#6b5334',
      hillshadeHighlight: '#fbf3dc',
      hillshadeAccent: '#8a7a5c',
      skyColor: '#efe6cd',
      horizonColor: '#e0d2ab',
      fogColor: '#d6c497',
      paperGrain: true,
      territoryLabel: '#463517',
      territoryLabelHalo: 'rgba(243,234,209,.85)',
      riverLabel: '#1f5c46',
      labelHalo: 'rgba(243,234,209,.9)',
      markInk: '#4a3420',
      markPaper: '#f6eedb',
      markLabel: '#33261a',
      markLabelHalo: 'rgba(243,234,209,.92)',
      corpusAccent: '#95421d',
      corpusAccentWash: 'rgba(149,66,29,0.14)',
      corpusStopFill: '#f6efd8',
      corpusStopText: '#5f2a12',
      corpusLabel: '#7c3a1d',
      contextFill: '#b57a2a',
      contextRing: '#f8f0da',
      contextLabel: '#6b4317',
      journeyLine: '#7a5230',
      journeyStopLabel: '#4a3010',
      stopDiscFill: '#a34324',
      stopDiscRing: '#f8eed6',
      stopDiscNumber: '#fdf5e4',
      traceInk: '#6e5a7a',
      selectionHalo: '#8a3016',
      selectionSoft: 'rgba(149,66,29,0.18)',
    },
  },
  {
    id: 'daylight',
    label: 'Daylight',
    description: 'Soft blue water and pale land for bright rooms.',
    colors: {
      water: '#b3d1de',
      land: '#e9ecdf',
      landOpacity: 0.94,
      boundary: '#77878d',
      boundaryOpacity: 0.55,
      lakeFill: '#a9cbd9',
      lakeEdge: 'rgba(105,130,140,0.45)',
      riverLine: '#7ea3b5',
      riverOpacity: 0.7,
      coastShallow: '#9dc2d2',
      coastRipple: '#5e8294',
      coastInk: '#4b616c',
      graticule: 'rgba(66,94,108,0.22)',
      waterLaidInk: '#486e80',
      hillshadeShadow: '#4c5a61',
      hillshadeHighlight: '#ffffff',
      hillshadeAccent: '#7f97a1',
      skyColor: '#dcebf2',
      horizonColor: '#cfe1e9',
      fogColor: '#c3d8e1',
      paperGrain: false,
      territoryLabel: '#37342c',
      territoryLabelHalo: 'rgba(250,250,246,.85)',
      riverLabel: '#175c48',
      labelHalo: 'rgba(250,250,248,.9)',
      markInk: '#3b3833',
      markPaper: '#fbfbf7',
      markLabel: '#2e2c28',
      markLabelHalo: 'rgba(250,250,246,.92)',
      corpusAccent: '#0e7490',
      corpusAccentWash: 'rgba(14,116,144,0.14)',
      corpusStopFill: '#f2f7f8',
      corpusStopText: '#134e4a',
      corpusLabel: '#155e75',
      contextFill: '#b06f2c',
      contextRing: '#ffffff',
      contextLabel: '#6a4318',
      journeyLine: '#7a5c37',
      journeyStopLabel: '#3b2f22',
      stopDiscFill: '#ab4d2c',
      stopDiscRing: '#ffffff',
      stopDiscNumber: '#fdf3ea',
      traceInk: '#5e587e',
      selectionHalo: '#95421d',
      selectionSoft: 'rgba(149, 66, 29, 0.2)',
    },
  },
]

// Resolves a persisted (possibly stale or unknown) style id to a real preset, defaulting to
// the parchment plate so an old saved view can never leave the map ungrounded.
export function worldBasemapStyle(basemapId: string | null | undefined): WorldBasemapStyle {
  return WORLD_BASEMAP_STYLES.find((style) => style.id === basemapId)
    ?? WORLD_BASEMAP_STYLES.find((style) => style.id === DEFAULT_WORLD_BASEMAP_ID)
    ?? WORLD_BASEMAP_STYLES[0]
}

// ---- River prominence -----------------------------------------------------------------
//
// Natural Earth ranks every river with `scalerank`: lower rank = a more important river.
// The map draws that hierarchy directly — the Nile and the Amazon read as wide strokes
// while minor tributaries stay hairlines — using the same arithmetic in the pure helper
// (unit-testable) and the MapLibre expression (what the GPU evaluates per feature).

export const RIVER_RANK_FALLBACK = 9
const RIVER_PROMINENCE_FLOOR = 0.35

// (11 - scalerank) / 6, clamped: rank 4 (a great river) ≈ 1.17, rank 9 (minor) hits the
// 0.35 floor. Missing or malformed ranks fall back to minor rather than prominent.
export function riverProminence(scalerank: number | null | undefined): number {
  const rank = typeof scalerank === 'number' && Number.isFinite(scalerank)
    ? Math.min(Math.max(scalerank, 0), 12)
    : RIVER_RANK_FALLBACK
  return Math.max(RIVER_PROMINENCE_FLOOR, (11 - rank) / 6)
}

// The same prominence arithmetic as a MapLibre data expression, scaled across zoom so the
// whole network thickens together as the reader approaches.
export function riverWidthExpression(): unknown[] {
  const clampedRank = ['min', ['max', ['coalesce', ['get', 'scalerank'], RIVER_RANK_FALLBACK], 0], 12]
  const prominence = ['max', RIVER_PROMINENCE_FLOOR, ['/', ['-', 11, clampedRank], 6]]
  return [
    'interpolate', ['linear'], ['zoom'],
    1, ['*', 0.5, prominence],
    5, ['*', 2, prominence],
    9, ['*', 4, prominence],
  ]
}

// A slightly wider copy sits beneath the pale river core. Repeating the top-level zoom
// curve keeps the expression valid while preserving Natural Earth's prominence hierarchy.
export function riverCasingWidthExpression(): unknown[] {
  const clampedRank = ['min', ['max', ['coalesce', ['get', 'scalerank'], RIVER_RANK_FALLBACK], 0], 12]
  const prominence = ['max', RIVER_PROMINENCE_FLOOR, ['/', ['-', 11, clampedRank], 6]]
  return [
    'interpolate', ['linear'], ['zoom'],
    1, ['*', 0.9, prominence],
    5, ['*', 2.8, prominence],
    9, ['*', 5.5, prominence],
  ]
}
