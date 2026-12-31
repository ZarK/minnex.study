// How the atlas answers a layer asked for as it opens (the Library's Show on atlas): which world
// layer turns on, where the map frames, and whether the year moves, so the layer is plainly in
// view instead of switched on somewhere it can hardly be seen (a world-wide wash from a street
// corner, ancient places in a year none of them are known). Pure and dependency-free, so
// tests/atlas-layer-request.test.mjs runs it directly under Node's type stripping.

import type { WorldLayerId } from '../domain/world-atlas'
import type { AtlasLayerRequest } from './app-routes'

type Bounds = readonly [number, number, number, number]

// A world-wide layer is seen at a continent's scale: a reader closer in than this is eased out to
// it around the place they were looking at, and a reader already this far out keeps their view.
export const OVERVIEW_ZOOM = 2.75

// Where and when the installed ancient places are known (the /api/atlas/ancient-places answer).
export interface AncientPlacesView {
  bounds: Bounds
  years: { from: number; to: number; busiest: number }
}

export interface LayerRequestContext {
  // The zoom of the camera the atlas opens at (the reader's saved view).
  zoom: number
  // The year the atlas opens at (astronomical).
  year: number
  // The first year each year-following layer has anything to draw (the world map's source years).
  firstYears?: Readonly<Partial<Record<WorldLayerId, number | null>>>
  // Null when the gazetteer is not installed or could not answer.
  ancientPlaces?: AncientPlacesView | null
}

export interface LayerRequestView {
  // The bounds to bring into the open part of the map, or null.
  frame: Bounds | null
  // The zoom to ease out to around the reader's own centre, or null.
  zoomOut: number | null
  // The year to move to, or null to keep the reader's year.
  year: number | null
}

// The world layer a request turns on; null for the engraved map art (the atlas's own ground), its
// decorations, and the online live detail, which are not world layers.
export function requestedWorldLayer(request: AtlasLayerRequest): WorldLayerId | null {
  if (request === 'map-art' || request === 'decorations' || request === 'terrain' || request === 'live') return null
  if (request === 'ancient-places') return 'landmarks'
  return request
}

export function layerRequestView(request: AtlasLayerRequest, context: LayerRequestContext): LayerRequestView {
  // The live detail draws streets and towns: it is seen close in, never from the whole world.
  if (request === 'live') return { frame: null, zoomOut: null, year: null }
  // The ancient places open on the lands they lie in, and in a year when many of them are known
  // unless the reader's year already is one.
  if (request === 'ancient-places' && context.ancientPlaces) {
    const { bounds, years } = context.ancientPlaces
    const yearShowsThem = context.year >= years.from && context.year <= years.to
    return { frame: bounds, zoomOut: null, year: yearShowsThem ? null : years.busiest }
  }
  const zoomOut = context.zoom > OVERVIEW_ZOOM ? OVERVIEW_ZOOM : null
  // A layer that follows the year opens no earlier than the first year it has anything to draw
  // (cities from their first records, realms from their first borders). A year after its last
  // record still shows the latest it has, so a late year is kept.
  const layer = requestedWorldLayer(request)
  const firstYear = layer ? context.firstYears?.[layer] ?? null : null
  return { frame: null, zoomOut, year: firstYear !== null && context.year < firstYear ? firstYear : null }
}
