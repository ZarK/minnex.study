// The atlas place's pure decisions: what the route's selection (`sel=`) names, which kind of
// map object a world map feature id is, how far the camera may zoom to frame it, how much of
// the map the floating controls and the details card cover, and how a camera kept in history
// is read back.
//
// Kept dependency-free on purpose: tests/atlas-map-context.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear here.

import type { FeatureKind } from '../domain/notes'

// --- what `sel=` names -------------------------------------------------------------------

// A map object is `<kind>:<world map feature id>` ("realm:territory:1234",
// "city:settlement:rome"); a place from the reader's books is `place:<atlas place id>`.
export type AtlasRouteSelection =
  | { kind: 'feature'; featureKind: FeatureKind; featureId: string }
  | { kind: 'place'; placeId: string }

const PLACE_SELECTION_PREFIX = 'place:'
const FEATURE_KIND_NAMES: readonly string[] = ['realm', 'city', 'find', 'landscape']

// The kind of thing a world map feature id names, read from the id's own prefix. Realms are
// historical states and today's countries; cities are the settlement tier; finds are single
// located sites (notable places, ancient sites, dated traces); landscapes are areas of land
// use, ecoregions and named waters. Anything else is not a map object the atlas can open.
export function worldFeatureKind(featureId: string): FeatureKind | null {
  if (featureId.startsWith('territory:') || featureId.startsWith('country:')) return 'realm'
  if (featureId.startsWith('settlement:')) return 'city'
  if (featureId.startsWith('landmark:') || featureId.startsWith('pleiades:') || featureId.startsWith('activity:')) return 'find'
  if (/^(?:biome|landuse|periodlanduse|marine|lake|river):/.test(featureId)) return 'landscape'
  return null
}

export function featureSelectionFor(featureId: string): string | null {
  const kind = worldFeatureKind(featureId)
  return kind ? `${kind}:${featureId}` : null
}

export function placeSelectionFor(placeId: string): string {
  return `${PLACE_SELECTION_PREFIX}${placeId}`
}

// Reads `sel=` back. The kind written in front of a feature id is a label for people reading
// the link; the feature id itself decides what it is, so a link with a mismatched kind still
// opens the right thing. Anything unreadable selects nothing rather than a guess.
export function parseAtlasSelection(selection: string | null | undefined): AtlasRouteSelection | null {
  if (!selection) return null
  if (selection.startsWith(PLACE_SELECTION_PREFIX)) {
    const placeId = selection.slice(PLACE_SELECTION_PREFIX.length)
    return placeId ? { kind: 'place', placeId } : null
  }
  const colon = selection.indexOf(':')
  if (colon <= 0) return null
  const written = selection.slice(0, colon)
  if (!FEATURE_KIND_NAMES.includes(written)) return null
  const featureId = selection.slice(colon + 1)
  const featureKind = worldFeatureKind(featureId)
  return featureKind ? { kind: 'feature', featureKind, featureId } : null
}

// --- framing a selection -----------------------------------------------------------------

// How far the camera may zoom in when it frames a selection: a realm is fitted whole (but a
// tiny city-state never dives to street level); a region, river, ecoregion, a group of dated
// traces, or a place whose position is only approximate stays at a regional view; a city, or
// a notable place of a city class (Byzantium), opens among its neighbours, its coast and the
// realm around it; an exactly placed site may come closer. Nothing is ever framed deeper than
// a site.
export const REALM_FRAME_MAX_ZOOM = 8
export const REGION_FRAME_MAX_ZOOM = 6
export const CITY_FRAME_MAX_ZOOM = 7.5
export const SITE_FRAME_MAX_ZOOM = 10

export function frameMaxZoom(target: { featureId?: string | null; approximate?: boolean; placeClass?: string | null }): number {
  if (target.approximate) return REGION_FRAME_MAX_ZOOM
  const featureId = target.featureId ?? null
  const kind = featureId ? worldFeatureKind(featureId) : null
  if (kind === 'realm') return REALM_FRAME_MAX_ZOOM
  if (kind === 'landscape' || featureId?.startsWith('activity:')) return REGION_FRAME_MAX_ZOOM
  if (kind === 'city' || target.placeClass === 'city') return CITY_FRAME_MAX_ZOOM
  return SITE_FRAME_MAX_ZOOM
}

export interface MapPadding {
  top: number
  right: number
  bottom: number
  left: number
}

// The docked details card's width (22rem at its widest) and its minimized strip, for framing
// before the card is on screen to be measured (expectedDetailsCover).
export const DOCKED_PANEL_WIDTH = 352
export const DOCKED_PANEL_MINIMIZED_WIDTH = 44

// Which edge of the map the details card covers, and how far in, read from where the card is
// drawn: a card hugging the left or the right covers that side up to its far edge; a card
// spanning most of the map's width is a bottom sheet and covers the bottom up to its top.
// Null when no card is drawn.
export interface ScreenRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface DetailsCover {
  side: 'left' | 'right' | 'bottom'
  size: number
}

export function detailsCover(stage: ScreenRect, card: ScreenRect | null): DetailsCover | null {
  if (!card) return null
  const width = card.right - card.left
  const height = card.bottom - card.top
  if (width <= 0 || height <= 0) return null
  if (width >= (stage.right - stage.left) * 0.6) return { side: 'bottom', size: Math.max(0, stage.bottom - card.top) }
  const roomLeft = card.left - stage.left
  const roomRight = stage.right - card.right
  return roomLeft <= roomRight
    ? { side: 'left', size: Math.max(0, card.right - stage.left) }
    : { side: 'right', size: Math.max(0, stage.right - card.left) }
}

// The bottom sheet's peek height: its top part shows (45% of the room it has) up to 22rem.
export const SHEET_PEEK_SHARE = 0.45
export const SHEET_PEEK_MAXIMUM = 352

// What the details card will cover when it is not on screen to be measured but is being
// opened: beside the map, its docked width (or its minimized strip) on the reader's side; on
// a narrow screen, a bottom sheet at its peek height above the controls along the bottom.
export type ExpectedDetails =
  | { layout: 'beside'; side: 'left' | 'right'; collapsed: boolean }
  | { layout: 'sheet'; sheetRoom: number; bottomControlsHeight: number }

export function expectedDetailsCover(expected: ExpectedDetails): DetailsCover {
  if (expected.layout === 'beside') {
    return { side: expected.side, size: expected.collapsed ? DOCKED_PANEL_MINIMIZED_WIDTH : DOCKED_PANEL_WIDTH }
  }
  const peek = Math.min(Math.max(0, expected.sheetRoom) * SHEET_PEEK_SHARE, SHEET_PEEK_MAXIMUM)
  return { side: 'bottom', size: Math.max(0, expected.bottomControlsHeight) + peek }
}

// The middle of the part of the map that `padding` leaves open, in the map's own pixels: the
// point a zoom step keeps still.
export function openAreaCentre(stage: { width: number; height: number }, padding: MapPadding): { x: number; y: number } {
  const width = Math.max(0, stage.width - padding.left - padding.right)
  const height = Math.max(0, stage.height - padding.top - padding.bottom)
  return { x: padding.left + width / 2, y: padding.top + height / 2 }
}

// How far the camera slides when the docked card changes width in place (minimized, opened
// again), so what sat in the middle of the open map stays in its middle: half the change, away
// from the card. Positive slides the map's centre to the right (shiftedCamera).
export function dockedResizeShift(side: 'left' | 'right', previousWidth: number, width: number): number {
  const change = (width - previousWidth) / 2
  return side === 'left' ? -change : change
}

// What the floating controls cover, so a framed selection lands in the open part of the map:
// the top row of controls, the time bar and the key/credits row along the bottom, and the
// details card wherever it is drawn (detailsCover). The padding never leaves less than a
// third of the map open in either direction, so a very small window still frames something
// rather than nothing.
export function framePadding(
  stage: { width: number; height: number },
  layout: { details: DetailsCover | null; bottomControlsHeight: number; topControlsHeight: number },
): MapPadding {
  // Room between the controls and whatever is framed, so a journey's discs and badges at the
  // edge of the frame stay clear of them.
  const gutter = 32
  const details = layout.details
  let top = layout.topControlsHeight + gutter
  let bottom = Math.max(layout.bottomControlsHeight, details?.side === 'bottom' ? details.size : 0) + gutter
  let right = gutter + (details?.side === 'right' ? details.size : 0)
  let left = gutter + (details?.side === 'left' ? details.size : 0)
  const maximumVertical = stage.height * (2 / 3)
  if (top + bottom > maximumVertical && top + bottom > 0) {
    const scale = maximumVertical / (top + bottom)
    top = Math.floor(top * scale)
    bottom = Math.floor(bottom * scale)
  }
  const maximumHorizontal = stage.width * (2 / 3)
  if (left + right > maximumHorizontal && left + right > 0) {
    const scale = maximumHorizontal / (left + right)
    left = Math.floor(left * scale)
    right = Math.floor(right * scale)
  }
  return { top: Math.max(0, top), right: Math.max(0, right), bottom: Math.max(0, bottom), left: Math.max(0, left) }
}

// --- the camera kept with each history entry ---------------------------------------------

// The key the atlas camera is kept under in the history entry's view state (view-state.ts):
// Back and Forward put the map exactly where it was on that entry.
export const ATLAS_CAMERA_VIEW_KEY = 'atlas-camera'

export interface AtlasCamera {
  longitude: number
  latitude: number
  zoom: number
  bearing?: number
  pitch?: number
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// The camera moved so the map's centre slides `dx` screen pixels to the right (left when
// negative), at the camera's zoom and turned by its bearing: what sat in the open part of the
// map stays there when a docked card moves across. The world is 512 pixels wide at zoom 0.
export function shiftedCamera(camera: AtlasCamera, dx: number): AtlasCamera {
  const worldSize = 512 * 2 ** camera.zoom
  const bearing = ((camera.bearing ?? 0) * Math.PI) / 180
  const latitude = Math.min(85.05112878, Math.max(-85.05112878, camera.latitude))
  const x = (camera.longitude + 180) / 360 + (dx * Math.cos(bearing)) / worldSize
  const mercatorY = (1 - Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) / Math.PI) / 2
  const y = Math.min(1, Math.max(0, mercatorY + (dx * Math.sin(bearing)) / worldSize))
  const n = Math.PI - 2 * Math.PI * y
  // Wrapped back into -180..180 when the slide crosses the antimeridian.
  const longitude = (((x * 360) % 360) + 360) % 360 - 180
  return {
    ...camera,
    longitude,
    latitude: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))),
  }
}

// A camera read back from history state, or null when what is stored there is not one (an
// older entry, another version's shape). Values are clamped to what the map can show.
export function atlasCameraFrom(value: unknown): AtlasCamera | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  if (!finite(candidate.longitude) || !finite(candidate.latitude) || !finite(candidate.zoom)) return null
  const camera: AtlasCamera = {
    longitude: Math.min(180, Math.max(-180, candidate.longitude)),
    latitude: Math.min(85, Math.max(-85, candidate.latitude)),
    zoom: Math.min(18, Math.max(0, candidate.zoom)),
  }
  if (finite(candidate.bearing)) camera.bearing = candidate.bearing
  if (finite(candidate.pitch)) camera.pitch = Math.min(85, Math.max(0, candidate.pitch))
  return camera
}

// --- titles --------------------------------------------------------------------------------

// The human label of an atlas history entry, shown on another place's back chip when it
// records this one as its origin: "Roman Empire · 48 CE", or "Map · 48 CE" with nothing
// selected.
export function atlasEntryTitle(selectedName: string | null | undefined, yearLabel: string): string {
  const name = selectedName?.trim()
  return name ? `${name} · ${yearLabel}` : `Map · ${yearLabel}`
}
