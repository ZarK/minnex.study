// The map's one mark language for cities and places: the Copperplate symbols the reader chose
// (Direction A). Ink symbols sized by the year's own rank, each with a paper edge, and their
// names in a serif set in the same ink on a paper halo. No glow.
//
//   capital      open paper ring with an ink dot, whatever its size
//   great city   filled ink disc with a paper edge (among the year's twenty largest and at
//                least a quarter of its largest; settlement-tiers.mjs)
//   city         a smaller filled ink disc (among the year's 150 largest)
//   town         an open ring (any other settlement with a published size)
//   place        a small ink dot: a settlement with no published size, and every other
//                notable place; close views only for settlements
//   dig site     a small open diamond: an archaeological site or ruins
//   uncertain    a dashed, hatched area: a place the gazetteer locates only roughly. Its size is
//                drawn, not measured, and it is never a pin.
//
// The same shapes appear in the map key, the List and the Layers popover (MapMarkSymbol), so a
// reader learns them once. Colours come from the basemap preset (markInk and markPaper); on a
// dark ground the two swap their parts and every shape stays the same.
//
// Names claim the map's room in one order: a journey's stops and their names (the journey
// layers sit above every installed layer), then capitals, great cities largest first, cities,
// towns and places. Each name tries eight spots around its mark, right first. A capital's or
// great city's mark keeps its room clear of every name; a smaller mark under a larger city's
// name waits for a closer zoom. A name that cannot fit is left out, never shrunk or stacked.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

import type { WorldBasemapColors } from './basemap-styles'

export type SettlementTier = 'great' | 'city' | 'town' | 'place'
export type SettlementMarkId = 'capital' | SettlementTier
export type PlaceMarkId = 'place' | 'dig' | 'uncertain'
export type MapMarkId = SettlementMarkId | 'dig' | 'uncertain'

export interface MapMarkShape {
  shape: 'circle' | 'diamond' | 'area'
  // As the boards draw it, to the middle of the edge: a circle's radius, half a diamond's
  // diagonal, half the width of an area's swatch in the key. The map fills to the inside of the
  // edge (fillRadius), since MapLibre draws a circle's edge and an icon's halo outside the fill.
  radius: number
  fill: 'ink' | 'paper'
  stroke: 'ink' | 'paper' | null
  strokeWidth: number
  // A capital's ink dot inside its ring.
  dotRadius?: number
}

export const MAP_MARKS: Readonly<Record<MapMarkId, MapMarkShape>> = {
  capital: { shape: 'circle', radius: 5.6, fill: 'paper', stroke: 'ink', strokeWidth: 1.6, dotRadius: 2.3 },
  great: { shape: 'circle', radius: 4.4, fill: 'ink', stroke: 'paper', strokeWidth: 1.5 },
  city: { shape: 'circle', radius: 3.4, fill: 'ink', stroke: 'paper', strokeWidth: 1.3 },
  town: { shape: 'circle', radius: 2.9, fill: 'paper', stroke: 'ink', strokeWidth: 1.3 },
  place: { shape: 'circle', radius: 1.9, fill: 'ink', stroke: null, strokeWidth: 0 },
  dig: { shape: 'diamond', radius: 3.5, fill: 'paper', stroke: 'ink', strokeWidth: 1.1 },
  uncertain: { shape: 'area', radius: 12, fill: 'paper', stroke: 'ink', strokeWidth: 1.1 },
}

// What each mark is called in the key, the List and the hover card.
export const MAP_MARK_LABELS: Readonly<Record<MapMarkId, string>> = {
  capital: 'Capital',
  great: 'Great city',
  city: 'City',
  town: 'Town',
  place: 'Place, size not recorded',
  dig: 'Known from digs',
  uncertain: 'Place not found exactly',
}

// Among notable places (the Places layer) the small dot simply marks a place.
export const PLACE_MARK_LABELS: Readonly<Record<PlaceMarkId, string>> = {
  place: 'Notable place',
  dig: MAP_MARK_LABELS.dig,
  uncertain: MAP_MARK_LABELS.uncertain,
}

export const SETTLEMENT_MARKS: readonly SettlementMarkId[] = ['capital', 'great', 'city', 'town', 'place']

// Where the fill of a mark ends and where its edge ends, in pixels from its centre.
export function fillRadius(shape: MapMarkShape): number {
  const inset = shape.shape === 'diamond' ? (shape.strokeWidth / 2) * Math.SQRT2 : shape.strokeWidth / 2
  return round(shape.radius - inset)
}

export function outerRadius(shape: MapMarkShape): number {
  const outset = shape.shape === 'diamond' ? (shape.strokeWidth / 2) * Math.SQRT2 : shape.strokeWidth / 2
  return round(shape.radius + outset)
}
export const PLACE_MARKS: readonly PlaceMarkId[] = ['place', 'dig', 'uncertain']

// How big each tier's name is set, in pixels, and whether it is set in the semibold.
export const MAP_MARK_LABEL_SIZES: Readonly<Record<SettlementMarkId, number>> = {
  capital: 15,
  great: 14,
  city: 13,
  town: 12.5,
  place: 11.5,
}
export const PLACE_LABEL_SIZE = 12

// A place the gazetteer locates only roughly is drawn as an area this wide around its point.
// The figure is a drawing convention for "somewhere about here", stated as such in the key.
export const UNCERTAIN_AREA_RADIUS_METRES = 20_000

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === 'true'
}

export function settlementTierOf(properties: Readonly<Record<string, unknown>>): SettlementTier {
  const tier = properties.tier
  return tier === 'great' || tier === 'city' || tier === 'town' ? tier : 'place'
}

export function settlementMarkOf(properties: Readonly<Record<string, unknown>>): SettlementMarkId {
  if (truthy(properties.isCapital) || truthy(properties.capital)) return 'capital'
  return settlementTierOf(properties)
}

export function placeMarkOf(properties: Readonly<Record<string, unknown>>): PlaceMarkId {
  if (properties.locationPrecision === 'rough') return 'uncertain'
  return properties.mark === 'dig' ? 'dig' : 'place'
}

// The map layers that draw a city's or a place's mark (the collision-spaced globe marks,
// the circles of capitals and great cities at regional/close views, the collision-placed
// smaller marks, and the areas of roughly located places), for the key's legend.
export const SETTLEMENT_MARK_LAYER_IDS: readonly string[] = ['settlements-globe-marks', 'settlements-points', 'settlements-marks']
export const PLACE_MARK_LAYER_IDS: readonly string[] = ['landmarks-points', 'landmarks-points-minor', 'gazetteer-points', 'gazetteer-areas-fill']

export interface DrawnMarks {
  settlements: readonly SettlementMarkId[]
  places: readonly PlaceMarkId[]
}

export const NO_DRAWN_MARKS: DrawnMarks = { settlements: [], places: [] }

// The marks the map has actually drawn in view, read from what MapLibre placed, in the key's
// order: a mark hidden under a larger city's name is not drawn, so the key does not name it.
export function drawnMarks(features: readonly { layerId: string; properties: Readonly<Record<string, unknown>> | null | undefined }[]): DrawnMarks {
  const settlements = new Set<SettlementMarkId>()
  const places = new Set<PlaceMarkId>()
  for (const feature of features) {
    const properties = feature.properties ?? {}
    if (SETTLEMENT_MARK_LAYER_IDS.includes(feature.layerId)) settlements.add(settlementMarkOf(properties))
    else if (PLACE_MARK_LAYER_IDS.includes(feature.layerId)) places.add(placeMarkOf(properties))
  }
  return {
    settlements: SETTLEMENT_MARKS.filter((mark) => settlements.has(mark)),
    places: PLACE_MARKS.filter((mark) => places.has(mark)),
  }
}

export function drawnMarksKey(marks: DrawnMarks): string {
  return `${marks.settlements.join(',')}|${marks.places.join(',')}`
}

// The mark a listed feature wears on the map, or null for features drawn without one.
export function mapMarkOfFeature(feature: { id: string | number; properties: Readonly<Record<string, unknown>> }): MapMarkId | null {
  const id = String(feature.id)
  if (id.startsWith('settlement:') || feature.properties.kind === 'settlement') return settlementMarkOf(feature.properties)
  if (id.startsWith('landmark:') || id.startsWith('pleiades:')) return placeMarkOf(feature.properties)
  return null
}

// The hover card's plain words for a settlement: "City, about 71,000 people".
export function settlementSizePhrase(properties: Readonly<Record<string, unknown>>): string {
  const tier = settlementTierOf(properties)
  const population = typeof properties.population === 'number' && Number.isFinite(properties.population) ? properties.population : null
  if (tier === 'place' || population === null) return 'Settlement, size not recorded for this year'
  const rounded = population >= 10_000 ? Math.round(population / 1_000) * 1_000 : Math.round(population / 100) * 100
  return `${MAP_MARK_LABELS[tier]}, about ${rounded.toLocaleString('en-US')} people`
}

// ---- MapLibre expressions -----------------------------------------------------------------

type Expression = unknown[]

export const IS_CAPITAL: Expression = ['any', ['==', ['get', 'isCapital'], true], ['==', ['get', 'isCapital'], 1], ['==', ['get', 'capital'], true], ['==', ['get', 'capital'], 1]]
const TIER: Expression = ['match', ['get', 'tier'], ['great', 'city', 'town'], ['get', 'tier'], 'place']
export const SETTLEMENT_MARK: Expression = ['case', IS_CAPITAL, 'capital', TIER]
const HOVERED: Expression = ['boolean', ['feature-state', 'hover'], false]

// Below this zoom (globe overview), capitals and great cities render through a single
// collision-aware symbol layer (`settlements-globe-marks`) ordered by population/importance
// so dense regions like Europe, West Africa, and the Caribbean never pile up overlapping
// bullseyes; zooming past 2.8 reveals every capital and great city with full Copperplate detail.
export const GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM = 2.8
export const GLOBE_CAPITAL_MARK_IMAGE_ID = 'settlement-globe-capital'
export const GLOBE_GREAT_MARK_IMAGE_ID = 'settlement-globe-great'

// Capitals and great cities are drawn as circles at regional/close zooms (z >= 2.8);
// at globe zoom (z < 2.8), `GLOBE_MAJOR_SETTLEMENT_FILTER` keeps great cities, major
// capitals (top 300 by global rank or population >= 500,000), and historical capitals with
// no recorded population, dropping tiny modern micro-state capitals until zoomed in.
export const MAJOR_SETTLEMENT_FILTER: Expression = ['any', IS_CAPITAL, ['==', ['get', 'tier'], 'great']]
export const MINOR_SETTLEMENT_FILTER: Expression = ['all', ['!', IS_CAPITAL], ['!=', ['get', 'tier'], 'great']]
export const CAPITAL_FILTER: Expression = IS_CAPITAL
export const GLOBE_MAJOR_SETTLEMENT_FILTER: Expression = [
  'any',
  ['==', ['get', 'tier'], 'great'],
  [
    'all',
    IS_CAPITAL,
    [
      'any',
      ['<=', ['coalesce', ['get', 'globalRank'], 999_999], 300],
      ['>=', ['coalesce', ['get', 'population'], 0], 500_000],
      ['all', ['!', ['has', 'population']], ['<', ['coalesce', ['get', 'startYear'], 0], 1950]],
    ],
  ],
]

// Marks keep the boards' sizes through the regional view, a little smaller over the whole
// world and a little larger close in, so they stay crisp and never crowd.
const ZOOM_SCALES: readonly (readonly [number, number])[] = [[1, 0.85], [5, 1], [9, 1.12]]

function overZoom(value: (scale: number) => unknown): Expression {
  return ['interpolate', ['linear'], ['zoom'], ...ZOOM_SCALES.flatMap(([zoom, scale]) => [zoom, value(scale)])]
}

function byMark(values: (mark: SettlementMarkId) => number, mark: Expression = SETTLEMENT_MARK): Expression {
  return ['match', mark, 'capital', values('capital'), 'great', values('great'), 'city', values('city'), 'town', values('town'), values('place')]
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function ink(colors: WorldBasemapColors, part: 'ink' | 'paper' | null): string {
  return part === 'paper' ? colors.markPaper : colors.markInk
}

// ---- Names --------------------------------------------------------------------------------

// Right first, then the other seven spots around the mark (MapLibre names the side of the text
// that touches the mark).
export const LABEL_SPOTS = ['left', 'bottom-left', 'top-left', 'right', 'bottom', 'top', 'bottom-right', 'top-right'] as const

// How far a name starts from its mark's centre, in pixels, as the boards set them: two to four
// pixels clear of the mark's edge.
const LABEL_OFFSETS: Readonly<Record<SettlementMarkId, number>> = { capital: 8.4, great: 8.4, city: 7.4, town: 7.4, place: 6 }

// The room kept clear around every name, in pixels.
const LABEL_PADDING = 2

// MapLibre sets a name that chooses among spots one padding further out than its radial offset,
// and a name at one fixed spot (namesTakeFirstSpot) at the offset itself. The fixed spot adds the
// padding back, so a name sits as far from its mark either way, clear of the room a capital's or
// great city's mark keeps.
function fixedSpotOffset(fixedSpot: boolean, textSize: number): number {
  return fixedSpot ? LABEL_PADDING / textSize : 0
}

// A settlement's offset in ems of its name, as MapLibre reads a radial offset.
export function settlementLabelRadialOffset(fixedSpot = false): Expression {
  return byMark((mark) => round(LABEL_OFFSETS[mark] / MAP_MARK_LABEL_SIZES[mark] + fixedSpotOffset(fixedSpot, MAP_MARK_LABEL_SIZES[mark])))
}

// The name a settlement wears: the period name the tiles chose, set in the serif, which can
// draw every letter of it.
const SETTLEMENT_NAME: Expression = ['get', 'name']

interface LabelFonts { semibold: string; regular: string }

function settlementTextLayout(fonts: LabelFonts, textField: unknown) {
  return {
    'text-field': textField,
    'text-font': ['match', SETTLEMENT_MARK, ['town', 'place'], ['literal', [fonts.regular]], ['literal', [fonts.semibold]]],
    'text-size': byMark((mark) => MAP_MARK_LABEL_SIZES[mark]),
    'text-variable-anchor': [...LABEL_SPOTS],
    'text-radial-offset': settlementLabelRadialOffset(),
    'text-justify': 'auto',
    // Never stacked onto two lines.
    'text-max-width': 40,
    'text-padding': LABEL_PADDING,
    'symbol-sort-key': ['coalesce', ['get', 'mapPriority'], ['get', 'globalRank'], 9_999_999],
  }
}

export function settlementLabelPaint(colors: WorldBasemapColors) {
  return {
    'text-color': colors.markLabel,
    'text-halo-color': colors.markLabelHalo,
    'text-halo-width': 1.5,
  }
}

// Capitals and great cities: the names, placed after the room their marks keep.
export function majorSettlementLabelLayout(fonts: LabelFonts) {
  return settlementTextLayout(fonts, SETTLEMENT_NAME)
}

// Globe-zoom (z < 2.8) collision-spaced capitals and great cities: each icon and its label
// claim room together (`icon-allow-overlap: false`, `text-optional: false`) in population /
// importance order, giving the zoomed-out globe crisp editorial spacing with zero overlapping
// bullseye clusters.
export function globeMajorSettlementLayout(fonts: LabelFonts) {
  return {
    'icon-image': ['case', IS_CAPITAL, GLOBE_CAPITAL_MARK_IMAGE_ID, GLOBE_GREAT_MARK_IMAGE_ID],
    'icon-size': 1,
    'icon-allow-overlap': false,
    'icon-ignore-placement': false,
    'icon-optional': false,
    'icon-padding': 10,
    'text-field': SETTLEMENT_NAME,
    'text-font': ['literal', [fonts.semibold]],
    'text-size': ['case', IS_CAPITAL, 13, 12],
    'text-variable-anchor': [...LABEL_SPOTS],
    'text-radial-offset': 0.72,
    'text-justify': 'auto',
    'text-max-width': 40,
    'text-padding': 6,
    'text-optional': false,
    'symbol-sort-key': ['coalesce', ['get', 'mapPriority'], ['get', 'globalRank'], 9_999_999],
  }
}

// ---- Capitals and great cities (always drawn) ---------------------------------------------

export function majorSettlementMarkPaint(colors: WorldBasemapColors) {
  const radius = (mark: SettlementMarkId, scale: number) => round(fillRadius(MAP_MARKS[mark]) * scale)
  return {
    'circle-radius': overZoom((scale) => ['case', HOVERED,
      ['match', SETTLEMENT_MARK, 'capital', round(radius('capital', scale) * 1.2), round(radius('great', scale) * 1.22)],
      ['match', SETTLEMENT_MARK, 'capital', radius('capital', scale), radius('great', scale)]]),
    'circle-color': ['match', SETTLEMENT_MARK, 'capital', colors.markPaper, colors.markInk],
    'circle-stroke-color': ['match', SETTLEMENT_MARK, 'capital', colors.markInk, colors.markPaper],
    'circle-stroke-width': ['match', SETTLEMENT_MARK, 'capital', MAP_MARKS.capital.strokeWidth, MAP_MARKS.great.strokeWidth],
  }
}

export function capitalDotPaint(colors: WorldBasemapColors) {
  const dot = MAP_MARKS.capital.dotRadius ?? 2.3
  return {
    'circle-radius': overZoom((scale) => ['case', HOVERED, round(dot * scale * 1.2), round(dot * scale)]),
    'circle-color': colors.markInk,
  }
}

// The room a capital's or great city's mark keeps clear of every name: an invisible square as
// wide as the mark with its edge, always placed before any name.
export const MARK_ROOM_IMAGE_ID = 'settlement-mark-room'
export const MARK_ROOM_IMAGE_SIZE = 18

export function majorSettlementRoomLayout() {
  const size = (mark: SettlementMarkId, scale: number) => round((outerRadius(MAP_MARKS[mark]) * 2 * scale) / MARK_ROOM_IMAGE_SIZE)
  return {
    'icon-image': MARK_ROOM_IMAGE_ID,
    'icon-size': overZoom((scale) => ['match', SETTLEMENT_MARK, 'capital', size('capital', scale), size('great', scale)]),
    'icon-allow-overlap': true,
    'icon-ignore-placement': false,
    'icon-padding': 1,
  }
}

// ---- Cities, towns and places (drawn in the collision pass) -------------------------------

// One disc drawn as a distance field serves every small mark: MapLibre fills it with
// icon-color and edges it with icon-halo-color, so a city's disc, a town's ring and a place's
// dot are the same image in every preset.
export const MARK_DISC_IMAGE_ID = 'map-mark-disc'
export const MARK_DIAMOND_IMAGE_ID = 'map-mark-diamond'
// Drawn about as large as the marks themselves, so MapLibre keeps their edges crisp: a distance
// field shrunk far below its own size softens into a faint square around the mark.
const MARK_IMAGE_SIZE = 16
const MARK_IMAGE_RADIUS = 3
// MapLibre reads an icon's distance field with the edge at 0.75 and one eighth per pixel.
const DISTANCE_FIELD_EDGE = 0.75
const DISTANCE_FIELD_PIXEL = 1 / 8

function distanceFieldImage(distance: (x: number, y: number) => number): { width: number; height: number; data: Uint8Array } {
  const size = MARK_IMAGE_SIZE
  const centre = size / 2
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = DISTANCE_FIELD_EDGE - distance(x + 0.5 - centre, y + 0.5 - centre) * DISTANCE_FIELD_PIXEL
      const offset = (y * size + x) * 4
      data[offset] = 255
      data[offset + 1] = 255
      data[offset + 2] = 255
      data[offset + 3] = Math.round(Math.max(0, Math.min(1, value)) * 255)
    }
  }
  return { width: size, height: size, data }
}

export function markDiscImage() {
  return distanceFieldImage((x, y) => Math.hypot(x, y) - MARK_IMAGE_RADIUS)
}

// A square standing on its corner, half its diagonal as wide as the disc's radius.
export function markDiamondImage() {
  return distanceFieldImage((x, y) => (Math.abs(x) + Math.abs(y) - MARK_IMAGE_RADIUS) / Math.SQRT2)
}

function minorTextField(): Expression {
  // A city is drawn but unnamed over the whole world; the world view names only capitals and
  // great cities. Towns and places only arrive with closer views.
  return ['step', ['zoom'], ['match', TIER, 'city', '', SETTLEMENT_NAME], 3, SETTLEMENT_NAME]
}

export function minorSettlementLayout(fonts: LabelFonts) {
  const size = (mark: SettlementMarkId, scale: number) => round((fillRadius(MAP_MARKS[mark]) * scale) / MARK_IMAGE_RADIUS)
  return {
    ...settlementTextLayout(fonts, minorTextField()),
    'icon-image': MARK_DISC_IMAGE_ID,
    'icon-size': overZoom((scale) => ['match', TIER, 'city', size('city', scale), 'town', size('town', scale), size('place', scale)]),
    'icon-allow-overlap': false,
    'icon-padding': 1,
    'icon-optional': false,
    'text-optional': true,
  }
}

export function minorSettlementPaint(colors: WorldBasemapColors) {
  return {
    ...settlementLabelPaint(colors),
    'icon-color': ['match', TIER, 'town', ink(colors, MAP_MARKS.town.fill), ink(colors, MAP_MARKS.city.fill)],
    'icon-halo-color': ['match', TIER, 'city', ink(colors, MAP_MARKS.city.stroke), ink(colors, MAP_MARKS.town.stroke)],
    'icon-halo-width': ['match', TIER, 'city', MAP_MARKS.city.strokeWidth, 'town', MAP_MARKS.town.strokeWidth, 0],
  }
}

// The pointed-at small mark, drawn a little larger above its symbol.
export function minorSettlementHoverPaint(colors: WorldBasemapColors) {
  const radius = (mark: SettlementMarkId, scale: number) => round(fillRadius(MAP_MARKS[mark]) * scale * 1.25)
  return {
    'circle-radius': overZoom((scale) => ['match', TIER, 'city', radius('city', scale), 'town', radius('town', scale), radius('place', scale)]),
    'circle-color': ['match', TIER, 'town', ink(colors, MAP_MARKS.town.fill), ink(colors, MAP_MARKS.city.fill)],
    'circle-stroke-color': ['match', TIER, 'city', ink(colors, MAP_MARKS.city.stroke), ink(colors, MAP_MARKS.town.stroke)],
    'circle-stroke-width': ['match', TIER, 'city', 1.4, 'town', 1.4, 0],
    'circle-opacity': ['case', HOVERED, 1, 0],
    'circle-stroke-opacity': ['case', HOVERED, 1, 0],
  }
}

// A faint ink wash around the pointed-at mark.
export function settlementHoverHaloPaint(colors: WorldBasemapColors) {
  return {
    'circle-radius': byMark((mark) => round(outerRadius(MAP_MARKS[mark]) + 5)),
    'circle-color': colors.markInk,
    'circle-opacity': ['case', HOVERED, 0.1, 0],
  }
}

// ---- Places (curated sights and the gazetteer) -----------------------------------------------

// Notable places show from a regional view on. Gazetteer places are many and unranked, so they
// wait for a close view (a few hundred kilometres across).
export const PLACE_MARKS_MIN_ZOOM = 2.6
export const GAZETTEER_MIN_ZOOM = 7.5

export const ROUGH_PLACE_FILTER: Expression = ['any']
// Every gazetteer place is drawn as a small mark: a place located only roughly says so on its
// card, not with a drawn area, which grew over whole regions as the view widened.
export const LOCATED_PLACE_FILTER: Expression = ['all']

const PLACE_DOT_EDGE = 0.6
// A place's name is about this size, in pixels, over the zooms where names take a fixed spot.
const PLACE_NAME_SIZE_WHILE_UNROLLING = 12

// How far a notable place's name sits from its mark, in ems: a little further from a dig site's
// diamond than from a dot.
export function placeLabelRadialOffset(fixedSpot = false): Expression {
  const extra = fixedSpotOffset(fixedSpot, PLACE_NAME_SIZE_WHILE_UNROLLING)
  return ['match', ['get', 'mark'], 'dig', round(0.62 + extra), round(0.5 + extra)]
}

export function gazetteerLabelRadialOffset(fixedSpot = false): number {
  return round(0.55 + fixedSpotOffset(fixedSpot, PLACE_NAME_SIZE_WHILE_UNROLLING))
}

export function placeLabelTextLayout(regularFont: string, textField: unknown) {
  return {
    'text-field': textField,
    'text-font': [regularFont],
    'text-size': ['interpolate', ['linear'], ['zoom'], 2.6, 11.5, 8, 12.5],
    'text-variable-anchor': [...LABEL_SPOTS],
    'text-radial-offset': gazetteerLabelRadialOffset(),
    'text-justify': 'auto',
    'text-max-width': 40,
    'text-padding': LABEL_PADDING,
  }
}

// A notable place: its mark (a small ink dot, or a small open diamond for a dig site) placed
// together with its name, after every city, so a place's mark never sits on a city's mark or
// under a city's name; where it would, it waits for a closer zoom. The name may be left out
// where there is no room for it.
export function placeMarkLayout(regularFont: string, textField: unknown) {
  const mark: Expression = ['get', 'mark']
  const size = (shape: MapMarkShape, scale: number) => round((fillRadius(shape) * scale) / MARK_IMAGE_RADIUS)
  return {
    ...placeLabelTextLayout(regularFont, textField),
    'icon-image': ['match', mark, 'dig', MARK_DIAMOND_IMAGE_ID, MARK_DISC_IMAGE_ID],
    'icon-size': overZoom((scale) => ['match', mark, 'dig', size(MAP_MARKS.dig, scale), size(MAP_MARKS.place, scale * 1.1)]),
    'text-radial-offset': placeLabelRadialOffset(),
    'icon-allow-overlap': false,
    'icon-padding': 1,
    'icon-optional': false,
    'text-optional': true,
  }
}

export function placeMarkPaintFor(colors: WorldBasemapColors) {
  const mark: Expression = ['get', 'mark']
  return {
    ...placeLabelPaintFor(colors),
    'icon-color': ['match', mark, 'dig', colors.markPaper, colors.markInk],
    'icon-halo-color': ['match', mark, 'dig', colors.markInk, colors.markPaper],
    'icon-halo-width': ['match', mark, 'dig', MAP_MARKS.dig.strokeWidth, PLACE_DOT_EDGE],
  }
}

export function placeLabelPaintFor(colors: WorldBasemapColors) {
  return { 'text-color': colors.markLabel, 'text-halo-color': colors.markLabelHalo, 'text-halo-width': 1.4 }
}

// A gazetteer place located precisely: a small ink dot drawn only together with its name.
export function gazetteerDotLayout(regularFont: string) {
  return {
    ...placeLabelTextLayout(regularFont, ['get', 'label']),
    'icon-image': MARK_DISC_IMAGE_ID,
    'icon-size': ['interpolate', ['linear'], ['zoom'], 7.5, round(MAP_MARKS.place.radius / MARK_IMAGE_RADIUS), 11, round((MAP_MARKS.place.radius * 1.25) / MARK_IMAGE_RADIUS)],
    'icon-optional': false,
    'text-optional': false,
  }
}

export function gazetteerDotPaint(colors: WorldBasemapColors) {
  return {
    ...placeLabelPaintFor(colors),
    'icon-color': colors.markInk,
    'icon-halo-color': colors.markPaper,
    'icon-halo-width': PLACE_DOT_EDGE,
  }
}

// Which of several places the gazetteer puts on one rough spot is named, and draws the area
// they share: a place recorded under a name of its own time before one known only by a modern
// English label (a survey area; modernNameOnly, server/atlas/atlas-service.mjs), and among
// those the place recorded under more names. Lower comes first.
const MODERN_NAME_RANK = 1_000

export function roughPlaceRank(properties: Readonly<Record<string, unknown>>): number {
  const names = typeof properties.nameCount === 'number' ? Math.min(properties.nameCount, MODERN_NAME_RANK - 1) : 0
  return (properties.modernNameOnly === true ? MODERN_NAME_RANK : 0) - names
}

const ROUGH_PLACE_RANK: Expression = ['-',
  ['case', ['==', ['get', 'modernNameOnly'], true], MODERN_NAME_RANK, 0],
  ['min', ['coalesce', ['get', 'nameCount'], 0], MODERN_NAME_RANK - 1]]

// A roughly located place: its name in the middle of its hatched area, set in the order above.
export function roughPlaceLabelLayout(regularFont: string) {
  return {
    'text-field': ['get', 'label'],
    'text-font': [regularFont],
    'text-size': PLACE_LABEL_SIZE,
    'text-anchor': 'center',
    'text-max-width': 40,
    'text-padding': 2,
    'symbol-sort-key': ROUGH_PLACE_RANK,
  }
}

export const HATCH_IMAGE_ID = 'map-mark-hatch'
const HATCH_PIXEL_RATIO = 2
const HATCH_SPACING = 6

// How strongly the hatching's lines show: about a third of the ink on the paper.
const HATCH_INK_SHARE = 0.34

// Diagonal hatching, 6 px apart, for an uncertain area. Drawn at twice the pixel density and
// tileable in both directions. The lines are a solid mix of ink and paper rather than see-through
// ink: the pattern is laid on the map's own grid, so where two areas overlap their lines fall on
// the same pixels and the overlap reads as one area, never as darker, doubled hatching.
export function hatchImage(inkHex: string, paperHex: string): { image: { width: number; height: number; data: Uint8Array }; pixelRatio: number } {
  const size = HATCH_SPACING * HATCH_PIXEL_RATIO
  const ink = hexChannels(inkHex)
  const paper = hexChannels(paperHex)
  const [red, green, blue] = ink.map((channel, index) => Math.round(paper[index] + (channel - paper[index]) * HATCH_INK_SHARE))
  const data = new Uint8Array(size * size * 4)
  const lineHalfWidth = 0.5 * HATCH_PIXEL_RATIO
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Distance to the nearest line x + y = k * size, measured across the line.
      const along = (x + y + 1) % size
      const distance = Math.min(along, size - along) / Math.SQRT2
      const coverage = Math.max(0, Math.min(1, lineHalfWidth + 0.5 - distance))
      const offset = (y * size + x) * 4
      data[offset] = red
      data[offset + 1] = green
      data[offset + 2] = blue
      data[offset + 3] = Math.round(coverage * 255)
    }
  }
  return { image: { width: size, height: size, data }, pixelRatio: HATCH_PIXEL_RATIO }
}

function hexChannels(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return [74, 52, 32]
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function roughPlaceAreaLinePaint(colors: WorldBasemapColors) {
  return {
    'line-color': colors.markInk,
    'line-width': 1.2,
    // Dash lengths are in line widths: 4 px of ink, 3 px of gap.
    'line-dasharray': [3.3, 2.5],
  }
}

// An area's oval: a little wider than tall, as the boards draw it.
const UNCERTAIN_AREA_WIDTH_RATIO = 1.12
const METRES_PER_DEGREE = 111_320

interface AreaOval {
  centre: readonly [number, number]
  // Half its width and half its height, in degrees.
  longitudeRadius: number
  latitudeRadius: number
}

function areaOval(longitude: number, latitude: number, radiusMetres = UNCERTAIN_AREA_RADIUS_METRES): AreaOval {
  const latitudeRadius = radiusMetres / METRES_PER_DEGREE
  const longitudeRadius = (latitudeRadius / Math.max(Math.cos((latitude * Math.PI) / 180), 0.01)) * UNCERTAIN_AREA_WIDTH_RATIO
  return { centre: [longitude, latitude], longitudeRadius, latitudeRadius }
}

function ovalPoint(oval: AreaOval, angle: number): [number, number] {
  return [round(oval.centre[0] + Math.cos(angle) * oval.longitudeRadius), round(oval.centre[1] + Math.sin(angle) * oval.latitudeRadius)]
}

function insideOval(oval: AreaOval, point: readonly [number, number]): boolean {
  const east = (point[0] - oval.centre[0]) / oval.longitudeRadius
  const north = (point[1] - oval.centre[1]) / oval.latitudeRadius
  return east * east + north * north < 1 - 1e-9
}

// A ring around a roughly located place's point, as a polygon the map can fill and outline.
export function uncertainAreaRing(longitude: number, latitude: number, radiusMetres = UNCERTAIN_AREA_RADIUS_METRES, steps = 48): [number, number][] {
  const oval = areaOval(longitude, latitude, radiusMetres)
  const ring: [number, number][] = []
  for (let step = 0; step <= steps; step += 1) ring.push(ovalPoint(oval, (step / steps) * Math.PI * 2))
  return ring
}

function groundDistanceMetres(first: readonly [number, number], second: readonly [number, number]): number {
  const north = (second[1] - first[1]) * METRES_PER_DEGREE
  const east = (second[0] - first[0]) * METRES_PER_DEGREE * Math.cos((((first[1] + second[1]) / 2) * Math.PI) / 180)
  return Math.hypot(north, east)
}

interface PointPlace {
  id: string | number
  geometry: { type: string; coordinates: unknown }
  properties: Readonly<Record<string, unknown>>
}

function roughPlacePoint(place: PointPlace): readonly [number, number] | null {
  if (place.properties.locationPrecision !== 'rough' || place.geometry.type !== 'Point') return null
  const coordinates = place.geometry.coordinates
  if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return null
  return [coordinates[0], coordinates[1]]
}

// The places that draw an area, each with its oval, in the order roughPlaceRank gives (and
// otherwise in the order given). A place closer to an area's centre than the area's own reach
// shares that area (whose oval holds it), so a crowd of places at one rough spot draws one area.
function roughAreaFounders(places: readonly PointPlace[]): { place: PointPlace; oval: AreaOval }[] {
  const rough = places.flatMap((place) => {
    const point = roughPlacePoint(place)
    return point ? [{ place, point }] : []
  })
  const ordered = rough
    .map((entry, index) => ({ ...entry, index, rank: roughPlaceRank(entry.place.properties) }))
    .sort((first, second) => first.rank - second.rank || first.index - second.index)
  const founders: { place: PointPlace; oval: AreaOval }[] = []
  for (const { place, point } of ordered) {
    if (founders.some(({ oval }) => groundDistanceMetres(oval.centre, point) < UNCERTAIN_AREA_RADIUS_METRES)) continue
    founders.push({ place, oval: areaOval(point[0], point[1]) })
  }
  return founders
}

// The areas of the places the gazetteer locates only roughly, as polygons with each place's id,
// so a click inside one opens it. Each place keeps its own name, set at its own point.
export function roughPlaceAreas(places: readonly PointPlace[]): { type: 'Feature'; id: string | number; geometry: { type: 'Polygon'; coordinates: [number, number][][] }; properties: Record<string, unknown> }[] {
  return roughAreaFounders(places).map(({ place, oval }) => ({
    type: 'Feature',
    id: place.id,
    geometry: { type: 'Polygon', coordinates: [uncertainAreaRing(oval.centre[0], oval.centre[1])] },
    properties: { ...place.properties },
  }))
}

const OUTLINE_STEPS = 48

// The dashed edge of the rough areas: each oval's edge where no other area covers it, so areas
// that overlap share one outline around them all, like the single area the boards draw, and no
// dashed line crosses the inside of another area.
export function roughPlaceAreaOutlines(places: readonly PointPlace[]): { type: 'Feature'; geometry: { type: 'LineString'; coordinates: [number, number][] }; properties: Record<string, unknown> }[] {
  const ovals = roughAreaFounders(places).map(({ oval }) => oval)
  const outlines: ReturnType<typeof roughPlaceAreaOutlines> = []
  for (const [index, oval] of ovals.entries()) {
    const reach = 2 * Math.max(oval.longitudeRadius, oval.latitudeRadius)
    const others = ovals.filter((other, otherIndex) => otherIndex !== index
      && Math.abs(other.centre[0] - oval.centre[0]) < reach + other.longitudeRadius
      && Math.abs(other.centre[1] - oval.centre[1]) < reach + other.latitudeRadius)
    const covered = (angle: number) => {
      const point = ovalPoint(oval, angle)
      return others.some((other) => insideOval(other, point))
    }
    const angles = Array.from({ length: OUTLINE_STEPS }, (_, step) => (step / OUTLINE_STEPS) * Math.PI * 2)
    const firstCovered = angles.findIndex(covered)
    if (firstCovered === -1) {
      outlines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: uncertainAreaRing(oval.centre[0], oval.centre[1]) }, properties: {} })
      continue
    }
    // Walk once round the oval from a covered step, keeping the uncovered runs, each ended where
    // it meets another area's edge.
    const step = (Math.PI * 2) / OUTLINE_STEPS
    let run: [number, number][] = []
    for (let offset = 1; offset <= OUTLINE_STEPS; offset += 1) {
      const previousAngle = firstCovered * step + (offset - 1) * step
      const angle = previousAngle + step
      const previousCovered = covered(previousAngle)
      const nowCovered = covered(angle)
      if (previousCovered && !nowCovered) run = [ovalPoint(oval, edgeAngle(covered, angle, previousAngle))]
      if (!nowCovered) run.push(ovalPoint(oval, angle))
      if (!previousCovered && nowCovered) {
        run.push(ovalPoint(oval, edgeAngle(covered, previousAngle, angle)))
        if (run.length >= 2) outlines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run }, properties: {} })
        run = []
      }
    }
  }
  return outlines
}

// Where, between an uncovered and a covered angle, the oval's edge enters another area.
function edgeAngle(covered: (angle: number) => boolean, uncoveredAngle: number, coveredAngle: number): number {
  let open = uncoveredAngle
  let shut = coveredAngle
  for (let iteration = 0; iteration < 14; iteration += 1) {
    const middle = (open + shut) / 2
    if (covered(middle)) shut = middle
    else open = middle
  }
  return (open + shut) / 2
}

// ---- Selection (a double ink ring, never terracotta) -------------------------------------------

export function selectionOuterRingPaint(colors: WorldBasemapColors) {
  return {
    'circle-radius': 14.9,
    'circle-color': colors.markInk,
    'circle-opacity': 0.08,
    'circle-stroke-color': colors.markInk,
    'circle-stroke-width': 1.2,
  }
}

export function selectionPaperRingPaint(colors: WorldBasemapColors) {
  return {
    'circle-radius': 8.5,
    'circle-opacity': 0,
    'circle-stroke-color': colors.markPaper,
    'circle-stroke-width': 5,
  }
}

export function selectionInkRingPaint(colors: WorldBasemapColors) {
  return {
    'circle-radius': 10,
    'circle-opacity': 0,
    'circle-stroke-color': colors.markInk,
    'circle-stroke-width': 2,
  }
}

// The zooms over which the world map's projection unrolls the globe into the flat map. MapLibre
// 5.6 sets a name that chooses among several spots by the globe's own geometry rather than the
// unrolling one it draws marks with, so over these zooms such a name drifts away from its mark.
// There each name takes the first spot, right of its mark, which MapLibre draws together with
// the mark: upright and at its own size, as everywhere else. A name with no room on the right
// waits for a zoom past the unrolling.
export const GLOBE_UNROLL_ZOOMS = [4.5, 6] as const

export function namesTakeFirstSpot(zoom: number): boolean {
  return zoom > GLOBE_UNROLL_ZOOMS[0] && zoom < GLOBE_UNROLL_ZOOMS[1]
}

// A same-named place this close to the selected one is the same place drawn by another source
// (a notable place, a gazetteer place, a place from the reader's books), and gives up its name
// while the selection names it.
export const SAME_PLACE_REACH_METRES = 25_000

// Which features give up their own name while a point is selected: the selected feature itself,
// and features of the same name within reach of it. Same-named places elsewhere keep theirs.
export function selectedNameCondition(id: string | null, name: string | null, point: readonly [number, number] | null): Expression {
  const conditions: Expression[] = []
  if (id) conditions.push(['==', ['get', 'id'], id])
  if (name && point) {
    conditions.push(['all',
      ['any', ['==', ['get', 'name'], name], ['==', ['get', 'label'], name]],
      ['<', ['distance', { type: 'Point', coordinates: [point[0], point[1]] }], SAME_PLACE_REACH_METRES]])
  }
  return conditions.length === 1 ? conditions[0] : ['any', ...conditions]
}

const SELECTION_LABEL_SIZE = 15

// Clear of the selection's outer ring, in ems of its name.
export function selectionLabelRadialOffset(fixedSpot = false): number {
  return round(1.25 + fixedSpotOffset(fixedSpot, SELECTION_LABEL_SIZE))
}

export function selectionLabelLayout(semiboldFont: string) {
  return {
    'text-field': ['get', 'name'],
    'text-font': [semiboldFont],
    'text-size': SELECTION_LABEL_SIZE,
    'text-variable-anchor': [...LABEL_SPOTS],
    'text-radial-offset': selectionLabelRadialOffset(),
    'text-justify': 'auto',
    'text-max-width': 40,
  }
}

// The keyboard's place (the one Enter opens): a dashed ink ring on a paper edge, as an image,
// since a map circle cannot be dashed.
export const FOCUS_RING_IMAGE_ID = 'map-mark-focus-ring'
const FOCUS_RING_PIXEL_RATIO = 2

export function focusRingImage(inkHex: string, paperHex: string): { image: { width: number; height: number; data: Uint8Array }; pixelRatio: number } {
  const radius = 9
  const cssSize = 26
  const size = cssSize * FOCUS_RING_PIXEL_RATIO
  const centre = size / 2
  const ink = hexChannels(inkHex)
  const paper = hexChannels(paperHex)
  const data = new Uint8Array(size * size * 4)
  const dash = 3.5
  const gap = 2.5
  const circumference = 2 * Math.PI * radius
  const period = circumference / Math.round(circumference / (dash + gap))
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - centre) / FOCUS_RING_PIXEL_RATIO
      const dy = (y + 0.5 - centre) / FOCUS_RING_PIXEL_RATIO
      const distance = Math.abs(Math.hypot(dx, dy) - radius)
      const along = ((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * circumference
      const inDash = (along % period) < period * (dash / (dash + gap))
      const paperCoverage = Math.max(0, Math.min(1, 2.2 + 0.5 - distance))
      const inkCoverage = inDash ? Math.max(0, Math.min(1, 1 + 0.5 - distance)) : 0
      const offset = (y * size + x) * 4
      const alpha = Math.max(paperCoverage, inkCoverage)
      const mix = alpha > 0 ? inkCoverage / alpha : 0
      data[offset] = Math.round(paper[0] + (ink[0] - paper[0]) * mix)
      data[offset + 1] = Math.round(paper[1] + (ink[1] - paper[1]) * mix)
      data[offset + 2] = Math.round(paper[2] + (ink[2] - paper[2]) * mix)
      data[offset + 3] = Math.round(alpha * 255)
    }
  }
  return { image: { width: size, height: size, data }, pixelRatio: FOCUS_RING_PIXEL_RATIO }
}

const GLOBE_MARK_PIXEL_RATIO = 2

// Crisp 2x antialiased Copperplate capital bullseye (paper fill + ink ring + ink dot)
// sized for globe zoom (z < 2.8) so MapLibre can collision-place capitals cleanly.
export function capitalGlobeMarkImage(inkHex: string, paperHex: string): { image: { width: number; height: number; data: Uint8Array }; pixelRatio: number } {
  const cssSize = 14
  const size = cssSize * GLOBE_MARK_PIXEL_RATIO
  const centre = size / 2
  const outerR = 4.9
  const innerR = 3.55
  const dotR = 1.9
  const ink = hexChannels(inkHex)
  const paper = hexChannels(paperHex)
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot((x + 0.5 - centre) / GLOBE_MARK_PIXEL_RATIO, (y + 0.5 - centre) / GLOBE_MARK_PIXEL_RATIO)
      const discCoverage = Math.max(0, Math.min(1, outerR + 0.5 - r))
      const ringInk = Math.max(0, Math.min(1, r - (innerR - 0.5))) * discCoverage
      const dotInk = Math.max(0, Math.min(1, dotR + 0.5 - r))
      const inkCoverage = Math.min(1, Math.max(ringInk, dotInk))
      const offset = (y * size + x) * 4
      const alpha = discCoverage
      const mix = alpha > 0 ? inkCoverage / alpha : 0
      data[offset] = Math.round(paper[0] + (ink[0] - paper[0]) * mix)
      data[offset + 1] = Math.round(paper[1] + (ink[1] - paper[1]) * mix)
      data[offset + 2] = Math.round(paper[2] + (ink[2] - paper[2]) * mix)
      data[offset + 3] = Math.round(alpha * 255)
    }
  }
  return { image: { width: size, height: size, data }, pixelRatio: GLOBE_MARK_PIXEL_RATIO }
}

// Crisp 2x antialiased Copperplate great-city mark (filled ink disc with subtle paper halo)
// sized for globe zoom (z < 2.8).
export function greatCityGlobeMarkImage(inkHex: string, paperHex: string): { image: { width: number; height: number; data: Uint8Array }; pixelRatio: number } {
  const cssSize = 12
  const size = cssSize * GLOBE_MARK_PIXEL_RATIO
  const centre = size / 2
  const haloR = 4.3
  const fillR = 3.1
  const ink = hexChannels(inkHex)
  const paper = hexChannels(paperHex)
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot((x + 0.5 - centre) / GLOBE_MARK_PIXEL_RATIO, (y + 0.5 - centre) / GLOBE_MARK_PIXEL_RATIO)
      const haloCoverage = Math.max(0, Math.min(1, haloR + 0.5 - r))
      const inkCoverage = Math.max(0, Math.min(1, fillR + 0.5 - r))
      const offset = (y * size + x) * 4
      const alpha = haloCoverage
      const mix = alpha > 0 ? inkCoverage / alpha : 0
      data[offset] = Math.round(paper[0] + (ink[0] - paper[0]) * mix)
      data[offset + 1] = Math.round(paper[1] + (ink[1] - paper[1]) * mix)
      data[offset + 2] = Math.round(paper[2] + (ink[2] - paper[2]) * mix)
      data[offset + 3] = Math.round(alpha * 255)
    }
  }
  return { image: { width: size, height: size, data }, pixelRatio: GLOBE_MARK_PIXEL_RATIO }
}
