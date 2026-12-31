// How the world map draws notable places: named sights and sites, curated (landmarks) and from
// the installed gazetteer. They wear the cities' Copperplate mark language (settlement-marks.ts)
// at its quietest: a small ink dot for a place, a small open diamond for an archaeological site
// or ruins, a hatched, dashed area for a place the gazetteer locates only roughly. Names are set
// in the serif's regular weight, so a place never competes with a city's mark or reads as a
// numbered journey stop. Colours come from the preset, so light and dark grounds both keep the
// quiet look; WorldMap's applyBasemapPaint and the layer blend keep them in step after a preset
// switch.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

import type { SymbolLayerSpecification } from 'maplibre-gl'

import type { WorldBasemapColors } from './basemap-styles'
import { MAP_SERIF_REGULAR } from './map-glyphs'
import {
  gazetteerDotLayout,
  gazetteerDotPaint,
  placeLabelPaintFor,
  placeMarkLayout,
  placeMarkPaintFor,
} from './settlement-marks'

// Gazetteer places wait for a close view while the curated places carry the regional view
// (settlement-marks.ts), and each one is drawn only together with its name: where names collide,
// the place is left out rather than shown as a bare mark.
export { GAZETTEER_MIN_ZOOM } from './settlement-marks'

// A curated place: its mark and its name, in any letters it has (the serif is drawn in the
// browser and can write them).
export function placeLabelLayout(): SymbolLayerSpecification['layout'] {
  return placeMarkLayout(MAP_SERIF_REGULAR, ['get', 'name']) as SymbolLayerSpecification['layout']
}

export function placeMarkPaint(colors: WorldBasemapColors): SymbolLayerSpecification['paint'] {
  return placeMarkPaintFor(colors) as SymbolLayerSpecification['paint']
}

// A name without a mark (a roughly located place, in the middle of its area).
export function placeLabelPaint(colors: WorldBasemapColors): SymbolLayerSpecification['paint'] {
  return placeLabelPaintFor(colors)
}

// A gazetteer place located precisely: a small ink dot with its name beside it; the two are
// placed together or not at all. The name is the plain map name (gazetteer-names.ts), never the
// source's notation.
export function gazetteerPlaceLayout(): SymbolLayerSpecification['layout'] {
  return gazetteerDotLayout(MAP_SERIF_REGULAR) as SymbolLayerSpecification['layout']
}

export function gazetteerPlacePaint(colors: WorldBasemapColors): SymbolLayerSpecification['paint'] {
  return gazetteerDotPaint(colors) as SymbolLayerSpecification['paint']
}
