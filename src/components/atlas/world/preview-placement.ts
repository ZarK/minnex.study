// Where the map's passage preview opens for the disc it belongs to: above the disc when all of
// it fits there, else below, else on whichever side has more room, kept inside the part of the
// map the details card and the floating controls leave open. When nearby sibling marker screen
// coordinates are provided (`options.avoidPoints`), placement considers all four sides (above,
// below, right, left) that fit completely and prefers a side occluding fewer sibling markers so
// a preview stays out of the way of neighboring journey stops whenever room allows.
//
// A disc that has gone off the map or under the details card takes its preview out of sight with
// it, rather than leaving it pinned to an edge over the controls; it shows again when the disc
// comes back into the open. Where the open map is too short to hold all of the preview beside
// its disc (a phone, above its sheet), the preview is cut to the room there and scrolls, so it
// never covers its disc, the card or the controls; with not even MIN_PREVIEW_HEIGHT of room on
// either side it waits out of sight.
//
// What becomes of a preview when the reader moves to another stop is decided here too
// (previewAfterStopChange).
//
// Pure on purpose: tests/preview-placement.test.mjs imports this module directly under Node's
// type stripping, so only erasable TypeScript syntax may appear here.

export interface PreviewSize {
  width: number
  height: number
}

// How far in from each edge of the map something drawn over it reaches, in map pixels.
export interface PreviewEdges {
  top: number
  right: number
  bottom: number
  left: number
}

// What covers the map: the details card (or the bottom sheet), and the floating controls along
// the top and bottom (the Map/List row, the key and the time bar).
export interface PreviewCover {
  card: PreviewEdges
  controls: PreviewEdges
}

export interface PreviewPoint {
  x: number
  y: number
}

export interface PreviewPlacementOptions {
  /** Screen coordinates of nearby sibling markers the popup should avoid occluding if room allows. */
  avoidPoints?: readonly PreviewPoint[]
}

export type PreviewSide = 'above' | 'below' | 'right' | 'left'

// Room between the disc's centre and the preview: above, the preview clears the disc and its
// "+n" badge; below, the disc's lower half; left/right, the disc plus its badge/ring horizontally.
const GAP_ABOVE = 24
const GAP_BELOW = 18
const GAP_SIDE = 22
// The preview never comes closer than this to the map's edges or to what covers them.
const EDGE_MARGIN = 8
// The least of a preview worth showing beside its disc: its title, the passage's address and
// the start of the text.
const MIN_PREVIEW_HEIGHT = 120
// Visual radius around sibling markers when counting whether a candidate popup rect occludes them.
const AVOID_MARKER_RADIUS = 16
// Points within this distance of the anchor itself are treated as the anchor disc and ignored.
const SELF_ANCHOR_EPSILON = 4

const NO_EDGES: PreviewEdges = { top: 0, right: 0, bottom: 0, left: 0 }

// The box inside the map that `edges` leave open, kept EDGE_MARGIN clear of them.
function openBox(map: { width: number; height: number }, edges: PreviewEdges) {
  return {
    top: edges.top + EDGE_MARGIN,
    bottom: map.height - edges.bottom - EDGE_MARGIN,
    left: edges.left + EDGE_MARGIN,
    right: map.width - edges.right - EDGE_MARGIN,
  }
}

export interface PreviewPlacement {
  // The preview's top-left corner, in map pixels.
  left: number
  top: number
  side: PreviewSide
  // The height it is cut to (it scrolls), or null when all of it is shown.
  maxHeight: number | null
}

function rectClearanceToPoint(
  left: number,
  top: number,
  width: number,
  height: number,
  point: PreviewPoint,
): number {
  const dx = Math.max(left - point.x, 0, point.x - (left + width))
  const dy = Math.max(top - point.y, 0, point.y - (top + height))
  return Math.hypot(dx, dy)
}

function evaluateAvoidance(
  left: number,
  top: number,
  width: number,
  height: number,
  siblings: readonly PreviewPoint[],
): { occluded: number; minClearance: number } {
  let occluded = 0
  let minClearance = Infinity
  for (const point of siblings) {
    const distance = rectClearanceToPoint(left, top, width, height, point)
    if (distance < AVOID_MARKER_RADIUS) occluded += 1
    if (distance < minClearance) minClearance = distance
  }
  return { occluded, minClearance }
}

// The preview's place for a disc drawn at `anchor`; null while the disc is off the map or under
// the details card, or there is no room for it beside the disc, when the preview is not shown.
export function previewPlacement(
  anchor: PreviewPoint,
  size: PreviewSize,
  map: { width: number; height: number },
  cover: PreviewCover | null = null,
  options: PreviewPlacementOptions | null = null,
): PreviewPlacement | null {
  const card = cover?.card ?? NO_EDGES
  const controls = cover?.controls ?? NO_EDGES
  const inView = anchor.x >= card.left && anchor.x <= map.width - card.right && anchor.y >= card.top && anchor.y <= map.height - card.bottom
  if (!inView) return null
  const open = openBox(map, {
    top: Math.max(card.top, controls.top),
    right: Math.max(card.right, controls.right),
    bottom: Math.max(card.bottom, controls.bottom),
    left: Math.max(card.left, controls.left),
  })
  const roomAbove = anchor.y - GAP_ABOVE - open.top
  const roomBelow = open.bottom - anchor.y - GAP_BELOW
  const openHeight = open.bottom - open.top
  const openWidth = open.right - open.left

  const siblings = (options?.avoidPoints ?? []).filter(
    (point) => Math.hypot(point.x - anchor.x, point.y - anchor.y) > SELF_ANCHOR_EPSILON,
  )

  if (siblings.length > 0) {
    const candidates: Array<{ placement: PreviewPlacement; priority: number }> = []
    if (size.height <= roomAbove) {
      const left = clamp(anchor.x - size.width / 2, open.left, open.right - size.width)
      const top = clamp(anchor.y - GAP_ABOVE - size.height, open.top, open.bottom - size.height)
      candidates.push({ placement: { left, top, side: 'above', maxHeight: null }, priority: 0 })
    }
    if (size.height <= roomBelow) {
      const left = clamp(anchor.x - size.width / 2, open.left, open.right - size.width)
      const top = clamp(anchor.y + GAP_BELOW, open.top, open.bottom - size.height)
      candidates.push({ placement: { left, top, side: 'below', maxHeight: null }, priority: 1 })
    }
    if (size.width <= open.right - (anchor.x + GAP_SIDE) && size.height <= openHeight && size.width <= openWidth) {
      const left = anchor.x + GAP_SIDE
      const top = clamp(anchor.y - size.height / 2, open.top, open.bottom - size.height)
      candidates.push({ placement: { left, top, side: 'right', maxHeight: null }, priority: 2 })
    }
    if (size.width <= (anchor.x - GAP_SIDE) - open.left && size.height <= openHeight && size.width <= openWidth) {
      const left = anchor.x - GAP_SIDE - size.width
      const top = clamp(anchor.y - size.height / 2, open.top, open.bottom - size.height)
      candidates.push({ placement: { left, top, side: 'left', maxHeight: null }, priority: 3 })
    }

    if (candidates.length > 0) {
      let best = candidates[0]
      let bestScore = evaluateAvoidance(best.placement.left, best.placement.top, size.width, size.height, siblings)
      for (let i = 1; i < candidates.length; i += 1) {
        const candidate = candidates[i]
        const score = evaluateAvoidance(candidate.placement.left, candidate.placement.top, size.width, size.height, siblings)
        const strictlyBetter = score.occluded < bestScore.occluded
          || (score.occluded === bestScore.occluded && score.occluded > 0 && score.minClearance > bestScore.minClearance + 2)
        if (strictlyBetter) {
          best = candidate
          bestScore = score
        }
      }
      return best.placement
    }
  }

  const left = clamp(anchor.x - size.width / 2, open.left, open.right - size.width)
  // All of it above, else all of it below, else cut to the roomier side.
  const fits = size.height <= roomAbove ? 'above' : size.height <= roomBelow ? 'below' : null
  const side: 'above' | 'below' = fits ?? (roomAbove >= roomBelow ? 'above' : 'below')
  const room = side === 'above' ? roomAbove : roomBelow
  if (!fits && room < MIN_PREVIEW_HEIGHT) return null
  const height = fits ? size.height : room
  const wanted = side === 'above' ? anchor.y - GAP_ABOVE - height : anchor.y + GAP_BELOW
  // A disc under the floating controls pushes its preview out from under them, away from it.
  return { left, top: clamp(wanted, open.top, open.bottom - height), side, maxHeight: fits ? null : room }
}

// Between `low` and `high`; at `low` when the two cross (a preview larger than the open map
// keeps its top-left corner, and so its title, in view).
function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high))
}

// What the preview does when the selected stop changes: a hovered one closes (it belonged to
// the disc under the pointer); one the reader pinned on the map follows the reader to the newly
// selected stop ('move'), or closes when no stop is selected any more.
export function previewAfterStopChange(
  preview: { stop: number | null; pinned: boolean } | null,
  selectedStop: number | null,
): 'keep' | 'move' | 'close' {
  if (!preview) return 'keep'
  if (!preview.pinned || selectedStop === null) return 'close'
  return preview.stop === selectedStop ? 'keep' : 'move'
}
