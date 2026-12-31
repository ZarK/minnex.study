// Where the camera goes to bring a box into the open part of the map: the canvas minus what
// the floating controls and the details card cover (`padding`). The box's centre lands in
// the middle of that open part, not the middle of the canvas.
//
// The map's own fitBounds is not used for this. While the map shows the globe (world zoom),
// MapLibre fits a box by scaling the globe until the box's corners touch the padded edges,
// ignoring `maxZoom`: a single place (a box of no size) with more padding on one side than
// the other is then zoomed far in and pushed against the narrow edge. These are plain Web
// Mercator sums instead. The globe matches Mercator's scale at its centre, so the result
// holds at every zoom, and a little extra room at the globe's curved edges is harmless.
//
// Pure on purpose: tests/frame-camera.test.mjs imports this module directly under Node's type
// stripping, so only erasable TypeScript syntax may appear here.

export interface FramePadding { top: number; right: number; bottom: number; left: number }

export interface FrameViewport {
  width: number
  height: number
  padding: FramePadding
}

export interface FrameCamera {
  center: [number, number]
  zoom: number
}

// [west, south, east, north]; east may exceed 180 for a box across the antimeridian.
export type FrameBox = readonly [number, number, number, number]

// The width of the whole world in screen pixels at zoom 0 (MapLibre's 512px tiles).
const WORLD_PIXELS_AT_ZOOM_ZERO = 512
const MAXIMUM_LATITUDE = 85.0511
// The open part of the map is never treated as smaller than this, so a tiny window still
// frames something.
const MINIMUM_OPEN_PIXELS = 48

function mercatorX(longitude: number): number {
  return (longitude + 180) / 360
}

function mercatorY(latitude: number): number {
  const clamped = Math.max(-MAXIMUM_LATITUDE, Math.min(MAXIMUM_LATITUDE, latitude))
  const sine = Math.sin((clamped * Math.PI) / 180)
  return 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)
}

function longitudeFromMercator(x: number): number {
  const longitude = x * 360 - 180
  return ((((longitude + 180) % 360) + 360) % 360) - 180
}

function latitudeFromMercator(y: number): number {
  return (360 / Math.PI) * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - 90
}

function openSize(viewport: FrameViewport): { width: number; height: number } {
  return {
    width: Math.max(MINIMUM_OPEN_PIXELS, viewport.width - viewport.padding.left - viewport.padding.right),
    height: Math.max(MINIMUM_OPEN_PIXELS, viewport.height - viewport.padding.top - viewport.padding.bottom),
  }
}

// The deepest zoom at which the whole box fits the open part of the map; Infinity for a box
// of no size (a single place).
export function fitZoom(box: FrameBox, viewport: FrameViewport): number {
  const [west, south, east, north] = box
  const spanX = Math.abs(mercatorX(east) - mercatorX(west)) * WORLD_PIXELS_AT_ZOOM_ZERO
  const spanY = Math.abs(mercatorY(south) - mercatorY(north)) * WORLD_PIXELS_AT_ZOOM_ZERO
  const open = openSize(viewport)
  const scale = Math.min(spanX > 0 ? open.width / spanX : Infinity, spanY > 0 ? open.height / spanY : Infinity)
  return scale === Infinity ? Infinity : Math.log2(scale)
}

// The camera that puts the box's centre in the middle of the open part of the map at `zoom`.
export function centreCamera(box: FrameBox, viewport: FrameViewport, zoom: number): FrameCamera {
  const [west, south, east, north] = box
  const centreX = (mercatorX(west) + mercatorX(east)) / 2
  const centreY = (mercatorY(north) + mercatorY(south)) / 2
  const worldPixels = WORLD_PIXELS_AT_ZOOM_ZERO * 2 ** zoom
  // The open part's middle sits this far from the canvas's middle; the camera centre moves
  // the opposite way so the box lands there.
  const offsetX = (viewport.padding.left - viewport.padding.right) / 2
  const offsetY = (viewport.padding.top - viewport.padding.bottom) / 2
  const latitude = latitudeFromMercator(centreY - offsetY / worldPixels)
  return {
    center: [longitudeFromMercator(centreX - offsetX / worldPixels), Math.max(-MAXIMUM_LATITUDE, Math.min(MAXIMUM_LATITUDE, latitude))],
    zoom,
  }
}

// Fits the whole box, never deeper than `maxZoom` nor shallower than `minZoom`.
export function fitCamera(box: FrameBox, viewport: FrameViewport, options: { maxZoom: number; minZoom?: number }): FrameCamera {
  const zoom = Math.max(options.minZoom ?? 0, Math.min(fitZoom(box, viewport), options.maxZoom))
  return centreCamera(box, viewport, zoom)
}

// Brings the box to the middle of the open part at a useful zoom: `zoom` when the map is
// further out, the current zoom when it is already closer, and in either case no deeper than
// lets the whole box fit. With `exact` (arriving at something, or a zoom the reader did not
// choose) the current zoom is ignored.
export function focusCamera(box: FrameBox, viewport: FrameViewport, options: { zoom: number; currentZoom: number; exact?: boolean }): FrameCamera {
  const wanted = options.exact ? options.zoom : Math.max(options.zoom, options.currentZoom)
  return centreCamera(box, viewport, Math.max(0, Math.min(fitZoom(box, viewport), wanted)))
}
