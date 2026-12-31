// How far the engraved map's rasters may be enlarged. The pack draws its water depth, coast
// band, ground wash and relief model from a few coarse zoom levels (rasterMaximumZoom, at
// rasterTileSize pixels a tile). Past that detail MapLibre enlarges every tile on its own, so
// a raster shows its tile edges: straight tonal steps across the sea, soft blocks with hard
// edges over the land. Each raster therefore fades out while it is still close to its own
// detail, and the relief it carried hands over to relief that has detail there, or to none.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

export interface MapArtRasterLimits {
  rasterMaximumZoom: number
  rasterTileSize: number
}

export type ZoomStops = readonly (readonly [zoom: number, value: number])[]

// MapLibre lays raster tiles out on a 512-pixel grid: a 128-pixel tile of zoom 4 is drawn
// pixel for pixel at map zoom 2.
const MAP_TILE_SIZE = 512
// Enlarged about ten times (3.4 zoom levels) a raster still reads as a soft wash; by twenty
// times (4.4 levels) its tile edges show as steps. It is gone before then.
const FADE_FROM_ENLARGEMENT = 3.4
const FADE_TO_ENLARGEMENT = 4.4

// The map zoom at which one raster pixel covers one screen pixel.
export function mapArtRasterNativeZoom(limits: MapArtRasterLimits): number {
  return limits.rasterMaximumZoom - Math.log2(MAP_TILE_SIZE / limits.rasterTileSize)
}

// The zooms over which a raster fades from its full strength to nothing.
export function mapArtRasterFadeZooms(limits: MapArtRasterLimits): { from: number; to: number } {
  const native = mapArtRasterNativeZoom(limits)
  return { from: round(native + FADE_FROM_ENLARGEMENT), to: round(native + FADE_TO_ENLARGEMENT) }
}

// Where a raster's fade ends: from here on its layer is left out, so it draws and loads nothing.
// Kept within the zooms a style layer accepts.
export function mapArtRasterMaximumZoom(limits: MapArtRasterLimits): number {
  return Math.min(24, Math.max(0, mapArtRasterFadeZooms(limits).to))
}

export function mapArtRasterOpacityStops(opacity: number, limits: MapArtRasterLimits): ZoomStops {
  const fade = mapArtRasterFadeZooms(limits)
  return [[fade.from, opacity], [fade.to, 0]]
}

// Measured hillshade under the engraved relief: at overview zooms it stays at three fifths of its
// strength beneath the relief glyphs, so the mountains keep their measured shape there; at close
// regional detail the glyphs give way and the hillshade takes over. Neither is at full strength
// while the other is still prominent.
export const OVERVIEW_RELIEF_HILLSHADE_SHARE = 0.6

export function closeReliefHillshadeStops(strength: number): ZoomStops {
  return [[6.6, round(strength * OVERVIEW_RELIEF_HILLSHADE_SHARE)], [8.4, strength]]
}

// The pack's own relief model shaded as hillshade: the measured relief under the glyphs, but
// only as far as the model has detail. Null when it would never show, so the layer stays off and
// requests nothing.
export function mapArtHillshadeStops(strength: number, limits: MapArtRasterLimits): ZoomStops | null {
  const stops = multiplyZoomStops(closeReliefHillshadeStops(strength), mapArtRasterOpacityStops(1, limits))
  return stops.some(([, value]) => value > 0) ? stops : null
}

// Whether the pack's relief model can carry the relief at close zoom, once the engraved
// relief glyphs have handed over to it. When it cannot (and no terrain source is on), the
// engraved relief keeps drawing the hills there instead of leaving them to an enlarged blur.
export function mapArtHillshadeCarriesCloseRelief(limits: MapArtRasterLimits): boolean {
  const handedOver = closeReliefHillshadeStops(1).at(-1)![0]
  return mapArtRasterFadeZooms(limits).from >= handedOver
}

export function zoomStopValue(stops: ZoomStops, zoom: number): number {
  if (stops.length === 0) return 0
  if (zoom <= stops[0][0]) return stops[0][1]
  for (let index = 1; index < stops.length; index += 1) {
    const [toZoom, toValue] = stops[index]
    if (zoom <= toZoom) {
      const [fromZoom, fromValue] = stops[index - 1]
      return fromValue + ((toValue - fromValue) * (zoom - fromZoom)) / (toZoom - fromZoom)
    }
  }
  return stops[stops.length - 1][1]
}

// Two zoom curves multiplied, sampled at every stop of either, so the result is one curve a
// style can use (a zoom curve has to be the outermost expression of a paint value).
export function multiplyZoomStops(first: ZoomStops, second: ZoomStops): ZoomStops {
  const zooms = [...new Set([...first, ...second].map(([zoom]) => zoom))].sort((left, right) => left - right)
  return zooms.map((zoom) => [zoom, round(zoomStopValue(first, zoom) * zoomStopValue(second, zoom))] as const)
}

export function zoomStopsExpression(stops: ZoomStops): unknown[] {
  return ['interpolate', ['linear'], ['zoom'], ...stops.flat()]
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}
