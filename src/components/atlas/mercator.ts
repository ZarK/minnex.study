// Web Mercator projection + viewport math for a Canvas2D map (spec: dependency-free, no map library).
// Coordinates in/out are always WGS84 lon/lat degrees (src/domain/atlas.ts's LonLat); "world"
// space here is the standard normalized Web Mercator unit square ([0,1] x [0,1], x=0 at
// lon -180, y=0 at the projection's north clamp latitude) used by every slippy-map tile scheme,
// scaled to pixels by a plain `scale` (pixels per world-unit) rather than integer tile zoom
// levels, so panning/zooming can be continuous instead of snapping between discrete levels.

import type { LonLat } from '../../domain/atlas'

export const EARTH_CIRCUMFERENCE_METRES = 40_075_016.6856
const MAX_MERCATOR_LATITUDE = 85.05112878
const MIN_SCALE = 80
const MAX_SCALE = 8_000_000

export interface WorldPoint {
  x: number
  y: number
}

export interface ViewTransform {
  centerX: number // world-space x at the canvas center
  centerY: number // world-space y at the canvas center
  scale: number // pixels per world-unit (one world-unit spans the full 360 degrees of longitude)
}

export function lonLatToWorld(lon: number, lat: number): WorldPoint {
  const clampedLat = Math.min(Math.max(lat, -MAX_MERCATOR_LATITUDE), MAX_MERCATOR_LATITUDE)
  const rad = (clampedLat * Math.PI) / 180
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) / 2,
  }
}

export function worldToLonLat(point: WorldPoint): { lon: number; lat: number } {
  const n = Math.PI - 2 * Math.PI * point.y
  return {
    lon: point.x * 360 - 180,
    lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))),
  }
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_SCALE
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE)
}

export function worldToScreen(point: WorldPoint, view: ViewTransform, width: number, height: number): { x: number; y: number } {
  return {
    x: (point.x - view.centerX) * view.scale + width / 2,
    y: (point.y - view.centerY) * view.scale + height / 2,
  }
}

export function screenToWorld(x: number, y: number, view: ViewTransform, width: number, height: number): WorldPoint {
  return {
    x: (x - width / 2) / view.scale + view.centerX,
    y: (y - height / 2) / view.scale + view.centerY,
  }
}

// Ground distance a single screen pixel covers at the view's center latitude. Mercator's
// east-west scale distortion depends only on latitude, so this is exact at the center and a
// close approximation across the rest of a reasonably-zoomed viewport.
export function metresPerPixel(view: ViewTransform, centerLatitudeDegrees: number): number {
  const rad = (centerLatitudeDegrees * Math.PI) / 180
  return (EARTH_CIRCUMFERENCE_METRES * Math.cos(rad)) / view.scale
}

// Default fallback view (Mediterranean / Aegean, matching the design reference region) used
// whenever a route has no located stops to fit -- the map must never open on a blank or
// degenerate transform even when nothing is installed yet.
export const DEFAULT_BOUNDS: readonly [LonLat, LonLat] = [[-6, 29], [37, 47]]

export function fitBounds(points: readonly LonLat[], width: number, height: number, paddingPx = 56): ViewTransform {
  const source = points.length > 0 ? points : DEFAULT_BOUNDS
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [lon, lat] of source) {
    const { x, y } = lonLatToWorld(lon, lat)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const spanX = Math.max(maxX - minX, 0.0008)
  const spanY = Math.max(maxY - minY, 0.0008)
  const availableWidth = Math.max(width - paddingPx * 2, 40)
  const availableHeight = Math.max(height - paddingPx * 2, 40)
  const scale = clampScale(Math.min(availableWidth / spanX, availableHeight / spanY))
  return { centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2, scale }
}
