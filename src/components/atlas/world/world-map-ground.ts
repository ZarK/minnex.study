// The parchment ground splits land from present-day reference borders. Land and
// coastline come from installed Natural Earth physical geometry (no admin identity).
// Modern admin-0 lines are a distinct opt-in layer over the same world-basemap source
// that used to paint the land itself.
//
// The shore is drawn in two passes around the historical layers. The land (and today's
// borders) lie beneath every realm, land-use and landscape fill; the open sea, cut from the
// same installed land (server/atlas/world/world-sea-tiles.mjs), is painted over those fills
// in the water color, with the coastline on top. A realm whose source outline is coarser
// than the coast therefore ends exactly at the drawn shore at every zoom wherever it reaches
// past it; where it stops a little short, its regional tiles carry that edge out under the
// sea (server/atlas/world/world-realm-coasts.mjs), so no pale strip is left either.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

import { apiUrl } from '../../../resources/api-url.ts'
import type { WorldBasemapColors } from './basemap-styles'

export const LAND_FILL_LAYER_ID = 'land-fill'
export const SEA_FILL_LAYER_ID = 'sea-fill'
export const COASTLINE_SHALLOW_TINT_LAYER_ID = 'coastline-shallow-tint'
export const COASTLINE_RIPPLE_OUTER_LAYER_ID = 'coastline-ripple-outer'
export const COASTLINE_RIPPLE_MID_LAYER_ID = 'coastline-ripple-mid'
export const COASTLINE_RIPPLE_INNER_LAYER_ID = 'coastline-ripple-inner'
export const COASTLINE_WASH_LAYER_ID = 'coastline-wash'
export const COASTLINE_LAYER_ID = 'coastline'
export const COASTLINE_INNER_INK_LAYER_ID = 'coastline-inner-ink'
// Toggled cleanly as one unit by `AtlasCraftSettings.coastalRipples` in WorldMap.tsx.
export const COASTAL_RIPPLE_LAYER_IDS = [
  COASTLINE_SHALLOW_TINT_LAYER_ID,
  COASTLINE_RIPPLE_OUTER_LAYER_ID,
  COASTLINE_RIPPLE_MID_LAYER_ID,
  COASTLINE_RIPPLE_INNER_LAYER_ID,
] as const
export const BORDERS_TODAY_LAYER_ID = 'borders-today'
export const PHYSICAL_LAND_SOURCE_ID = 'world-physical-land'
export const PHYSICAL_COASTLINE_SOURCE_ID = 'world-physical-coastline'
export const WORLD_SEA_SOURCE_ID = 'world-sea'
export const WORLD_SEA_SOURCE_LAYER = 'sea'
export const WORLD_BASEMAP_SOURCE_ID = 'world-basemap'
// The server answers this template once the map ground is installed. The small sea answer
// (WORLD_SEA_URL) names the versioned form the map paints with, so the sea can show from
// the first frames, together with the realm fills it trims, instead of waiting for the much
// larger physical ground payload.
export const WORLD_SEA_TILE_TEMPLATE = '/api/atlas/world/sea/{z}/{x}/{y}.pbf'
export const WORLD_SEA_URL = '/api/atlas/world/sea'
export const WORLD_SEA_MAX_ZOOM = 14

// The sea tiles to paint from the server's sea answer: its versioned template when the map
// ground is installed, null when it is not (or the answer is not one the map understands),
// which keeps the painted sea hidden.
export function seaTilesFromAnswer(answer: unknown): string | null {
  if (!answer || typeof answer !== 'object') return null
  const { installed, tiles } = answer as { installed?: unknown; tiles?: unknown }
  if (installed !== true) return null
  if (typeof tiles !== 'string' || !tiles.startsWith('/api/atlas/world/sea/{z}/{x}/{y}.pbf')) return apiUrl(WORLD_SEA_TILE_TEMPLATE)
  return apiUrl(tiles)
}

// The few image calls a baked ground pattern needs, so the rule below is testable on its own.
export interface PatternImageHost<Image> {
  hasImage(id: string): boolean
  addImage(id: string, image: Image): void
  removeImage(id: string): void
}

// A baked ground pattern is replaced, never updated in place. MapLibre copies a pattern into
// every loaded tile with a one-pixel wrapped border, and updating the image later patches
// only the inside of those copies: the border keeps the previous preset's edge pixels and
// shows as a hairline grid at every repeat of the pattern (a pale grid over the Midnight sea
// after Parchment, curved on the globe and straight under terrain). Removing and adding the
// image makes every tile that draws it lay it out afresh.
export function replacePatternImage<Image>(host: PatternImageHost<Image>, imageId: string, image: Image) {
  if (host.hasImage(imageId)) host.removeImage(imageId)
  host.addImage(imageId, image)
}

// The installed land is a large payload that arrives a second or more after the realm fills
// and the painted sea. Until it does, the ground beneath them is drawn in the land's own colour
// wherever the painted sea leaves it. The sea tiles are cut from the same installed land, so the
// coast is already right, and no realm sits on bare sea in the first frames (a cool cast over
// every fill, unclaimed land drawn as water). It wears the land's colour and strength over the
// water, as the land itself does, so the hand-over is seamless.
export const LAND_STAND_IN_LAYER_ID = 'land-stand-in'

export function landStandInLayer(colors: WorldBasemapColors) {
  return {
    id: LAND_STAND_IN_LAYER_ID,
    type: 'background' as const,
    layout: { visibility: 'none' as const },
    paint: { 'background-color': colors.land, 'background-opacity': colors.landOpacity },
  }
}

// Shown only while the painted sea is on and its tiles are in, and the installed land is not:
// never without the sea to cut the coast, so the map is never all land.
export function landStandInVisible(state: { seaShown: boolean; seaTilesLoaded: boolean; landLoaded: boolean }): boolean {
  return state.seaShown && state.seaTilesLoaded && !state.landLoaded
}

export function groundLayers(colors: WorldBasemapColors) {
  const land = {
    id: LAND_FILL_LAYER_ID,
    type: 'fill' as const,
    source: PHYSICAL_LAND_SOURCE_ID,
    paint: { 'fill-color': colors.land, 'fill-opacity': colors.landOpacity },
  }
  const borders = {
    id: BORDERS_TODAY_LAYER_ID,
    type: 'line' as const,
    source: WORLD_BASEMAP_SOURCE_ID,
    // Hidden until the present-day view or the explicit reference toggle turns it on,
    // so the first frame never flashes modern national lines onto a historical year.
    layout: { visibility: 'none' as const },
    paint: {
      'line-color': colors.boundary,
      'line-opacity': colors.boundaryOpacity,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.35, 6, 1] as ['interpolate', ['linear'], ['zoom'], number, number, number, number],
    },
  }
  return [land, borders] as const
}

type ZoomInterpolate2 = ['interpolate', ['linear'], ['zoom'], number, number, number, number]
type ZoomInterpolate3 = ['interpolate', ['linear'], ['zoom'], number, number, number, number, number, number]
type ZoomInterpolate4 = ['interpolate', ['linear'], ['zoom'], number, number, number, number, number, number, number, number]

// Drawn right above the historical fills. The sea stays hidden until the server says the map
// ground is installed and where its tiles are (and whenever imagery shows the real sea).
// Over the shoreline, pure GPU vector layers build a handcrafted copperplate border: a soft
// coastal bathymetry shelf wash, three progressively tighter engraved ripple rings, a gentle
// paper-edge wash, and a crisp double-ink shoreline.
export function shoreLayers(colors: WorldBasemapColors) {
  const sea = {
    id: SEA_FILL_LAYER_ID,
    type: 'fill' as const,
    source: WORLD_SEA_SOURCE_ID,
    'source-layer': WORLD_SEA_SOURCE_LAYER,
    layout: { visibility: 'none' as const },
    paint: { 'fill-color': colors.water, 'fill-opacity': 1 },
  }
  const shallowTint = {
    id: COASTLINE_SHALLOW_TINT_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastShallow,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.22, 5, 0.34, 10, 0.28, 14, 0.2] as ZoomInterpolate4,
      'line-blur': ['interpolate', ['linear'], ['zoom'], 1, 2.2, 6, 4.6, 12, 7.0] as ZoomInterpolate3,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 5.2, 5, 11.0, 10, 17.5, 14, 22.0] as ZoomInterpolate4,
    },
  }
  const rippleOuter = {
    id: COASTLINE_RIPPLE_OUTER_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'butt' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastRipple,
      'line-gap-width': ['interpolate', ['linear'], ['zoom'], 1, 4.4, 5, 8.4, 10, 13.0, 14, 16.5] as ZoomInterpolate4,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.32, 6, 0.52, 12, 0.72] as ZoomInterpolate3,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.12, 3.5, 0.2, 8, 0.24, 14, 0.18] as ZoomInterpolate4,
      'line-dasharray': [5, 2.2] as [number, number],
    },
  }
  const rippleMid = {
    id: COASTLINE_RIPPLE_MID_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastRipple,
      'line-gap-width': ['interpolate', ['linear'], ['zoom'], 1, 2.3, 5, 4.6, 10, 7.2, 14, 9.4] as ZoomInterpolate4,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.38, 6, 0.62, 12, 0.82] as ZoomInterpolate3,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.18, 3.5, 0.3, 8, 0.34, 14, 0.28] as ZoomInterpolate4,
    },
  }
  const rippleInner = {
    id: COASTLINE_RIPPLE_INNER_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastRipple,
      'line-gap-width': ['interpolate', ['linear'], ['zoom'], 1, 0.9, 5, 1.8, 10, 3.0, 14, 4.2] as ZoomInterpolate4,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.44, 6, 0.74, 12, 0.96] as ZoomInterpolate3,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.26, 3.5, 0.4, 8, 0.44, 14, 0.36] as ZoomInterpolate4,
    },
  }
  const coastlineWash = {
    id: COASTLINE_WASH_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.land,
      'line-opacity': 0.34,
      'line-blur': 1.2,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.8, 6, 4.2] as ZoomInterpolate2,
    },
  }
  const coastline = {
    id: COASTLINE_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastInk,
      'line-opacity': 0.92,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.65, 5, 1.15, 10, 1.65, 14, 2.0] as ZoomInterpolate4,
    },
  }
  const coastlineInnerInk = {
    id: COASTLINE_INNER_INK_LAYER_ID,
    type: 'line' as const,
    source: PHYSICAL_COASTLINE_SOURCE_ID,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: {
      'line-color': colors.coastInk,
      'line-gap-width': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 6, 1.35, 12, 1.8] as ZoomInterpolate3,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.22, 6, 0.36, 12, 0.48] as ZoomInterpolate3,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.22, 5, 0.38, 10, 0.44, 14, 0.36] as ZoomInterpolate4,
    },
  }
  return [sea, shallowTint, rippleOuter, rippleMid, rippleInner, coastlineWash, coastline, coastlineInnerInk] as const
}

// Paint color entries for recoloring every engraved shore layer on basemap switch.
export function shorePaintEntries(colors: WorldBasemapColors): readonly (readonly [string, string, string])[] {
  return [
    [SEA_FILL_LAYER_ID, 'fill-color', colors.water],
    [COASTLINE_SHALLOW_TINT_LAYER_ID, 'line-color', colors.coastShallow],
    [COASTLINE_RIPPLE_OUTER_LAYER_ID, 'line-color', colors.coastRipple],
    [COASTLINE_RIPPLE_MID_LAYER_ID, 'line-color', colors.coastRipple],
    [COASTLINE_RIPPLE_INNER_LAYER_ID, 'line-color', colors.coastRipple],
    [COASTLINE_WASH_LAYER_ID, 'line-color', colors.land],
    [COASTLINE_LAYER_ID, 'line-color', colors.coastInk],
    [COASTLINE_INNER_INK_LAYER_ID, 'line-color', colors.coastInk],
  ]
}
