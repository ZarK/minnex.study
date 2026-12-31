// How the world map draws traces from digs: radiocarbon finds whose spots the source moves a
// little to protect the sites, gathered per map cell (world-atlas-worker.mjs). A moved spot is
// never a pin, so each gathering is a soft dotted area, as the Copperplate boards draw them: a
// fainter outer band around a fuller centre, a little larger where more finds gather, and
// smaller over the whole world, where the cells are closer together on screen.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

type Expression = unknown[]

export const TRACE_AREA_IMAGE_ID = 'map-trace-area'

// As the boards draw the largest gathering, in pixels: the outer band and the fuller centre.
const OUTER_RADIUS = 27.8
const INNER_RADIUS = 19.2
const OUTER_ALPHA = 0.41
const INNER_ALPHA = 0.9
// Dots on a 4.5 px grid, two to a cell on the diagonal.
const DOT_SPACING = 4.5
const DOT_RADIUS = 0.95
const PIXEL_RATIO = 2

export const TRACE_AREA_IMAGE_SIZE = Math.ceil(OUTER_RADIUS * 2 + 2)

function hexChannels(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return [110, 90, 122]
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function coverage(distanceInside: number): number {
  return Math.max(0, Math.min(1, distanceInside + 0.5))
}

// The dotted area in the trace ink, at twice the pixel density.
export function traceAreaImage(inkHex: string): { image: { width: number; height: number; data: Uint8Array }; pixelRatio: number } {
  const size = TRACE_AREA_IMAGE_SIZE * PIXEL_RATIO
  const centre = size / 2
  const [red, green, blue] = hexChannels(inkHex)
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5 - centre) / PIXEL_RATIO
      const py = (y + 0.5 - centre) / PIXEL_RATIO
      const fromCentre = Math.hypot(px, py)
      // The nearest dot: the grid's corner dots and its cell-centre dots.
      const gridX = ((px % DOT_SPACING) + DOT_SPACING) % DOT_SPACING
      const gridY = ((py % DOT_SPACING) + DOT_SPACING) % DOT_SPACING
      const toCorner = Math.hypot(Math.min(gridX, DOT_SPACING - gridX), Math.min(gridY, DOT_SPACING - gridY))
      const toMiddle = Math.hypot(gridX - DOT_SPACING / 2, gridY - DOT_SPACING / 2)
      const dot = coverage((DOT_RADIUS - Math.min(toCorner, toMiddle)) * PIXEL_RATIO)
      const band = coverage((INNER_RADIUS - fromCentre) * PIXEL_RATIO) * INNER_ALPHA
        + (1 - coverage((INNER_RADIUS - fromCentre) * PIXEL_RATIO)) * coverage((OUTER_RADIUS - fromCentre) * PIXEL_RATIO) * OUTER_ALPHA
      const offset = (y * size + x) * 4
      data[offset] = red
      data[offset + 1] = green
      data[offset + 2] = blue
      data[offset + 3] = Math.round(dot * band * 255)
    }
  }
  return { image: { width: size, height: size, data }, pixelRatio: PIXEL_RATIO }
}

// The area's size: a gathering of one or two finds at about four fifths of the largest, the
// full size from some sixty finds (the tiles' weight is log2 of the count plus one).
const WEIGHT_SCALE: Expression = ['interpolate', ['linear'], ['coalesce', ['get', 'weight'], 1], 1, 0.79, 6, 1]

// How large the areas are drawn at each zoom, so neighbouring cells' areas only just touch.
const ZOOM_SCALES: readonly (readonly [number, number])[] = [[1, 0.25], [3, 0.43], [5, 0.65], [7, 0.86], [8, 1]]

export function traceAreaLayout() {
  return {
    'icon-image': TRACE_AREA_IMAGE_ID,
    'icon-size': ['interpolate', ['linear'], ['zoom'], ...ZOOM_SCALES.flatMap(([zoom, scale]) => [zoom, ['*', scale, WEIGHT_SCALE]])],
    // Areas never take room from a name or a mark.
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  }
}

// The areas show at every zoom: small over the whole world (ZOOM_SCALES), fuller close in.
export const TRACE_AREA_OPACITY: Expression = ['interpolate', ['linear'], ['zoom'], 0, 0.8, 5, 0.85, 7, 1]

// Finds inside a realm's borders stay visible at every zoom (softened below z6 so realm
// tints stay legible at world scale, ramping smoothly to full strength close in), so zooming
// from world to regional views never causes clusters to blink out when a cell's centroid
// moves inside a realm boundary.
export const IN_REALM_MIN_ZOOM = 0
export const OUTSIDE_REALMS_FILTER: Expression = ['!=', ['get', 'inRealm'], true]
export const INSIDE_REALMS_FILTER: Expression = ['==', ['get', 'inRealm'], true]
export const IN_REALM_TRACE_AREA_OPACITY: Expression = ['interpolate', ['linear'], ['zoom'], 0, 0.45, 5, 0.55, 6, 0.72, 6.6, 0.85, 7, 1]

// The colours a reader can give the finds so they stand out from the map style: the style's own
// trace ink, or one of a few strong inks that read on light and dark grounds alike.
export const TRACE_COLORS = [
  { id: 'map', label: 'Map style', hex: null },
  { id: 'terracotta', label: 'Terracotta', hex: '#c4532c' },
  { id: 'violet', label: 'Violet', hex: '#8a55d6' },
  { id: 'teal', label: 'Teal', hex: '#0f8f84' },
  { id: 'gold', label: 'Gold', hex: '#d39a12' },
] as const

// The ink for the finds: the chosen colour, or the style's trace ink.
export function traceInkFor(colorId: string | null | undefined, styleInk: string): string {
  return TRACE_COLORS.find((color) => color.id === colorId)?.hex ?? styleInk
}
