// OpenHistoricalMap feature categorization, styling, and hit-testing (spec 7.6: rendered
// features are identifiable with non-color distinctions). Pure and React-free. Categories key off the tileset's own vector-layer ids (the one signal
// the tiles assert about a feature's kind); anything unrecognized keeps the muted
// fallback rather than a guessed style.

import type { LonLat } from '../../domain/atlas'
import { lonLatToWorld, worldToScreen, type ViewTransform } from './mercator'
import type { OhmFeature } from './mvt'

export interface OhmCategoryStyle {
  id: string
  label: string
  stroke: string
  fill: string
  // Non-color distinction (spec 10): dash patterns differ across categories.
  dash: readonly number[]
  lineWidth: number
}

const CATEGORIES: readonly (OhmCategoryStyle & { layerPrefixes: readonly string[] })[] = [
  {
    id: 'boundary',
    label: 'Boundaries',
    layerPrefixes: ['land_ohm_lines', 'land_ohm_maritime'],
    stroke: 'rgba(196, 181, 253, 0.65)', // violet-300
    fill: 'rgba(196, 181, 253, 0.06)',
    dash: [6, 3],
    lineWidth: 1.2,
  },
  {
    id: 'water',
    label: 'Water and natural',
    layerPrefixes: ['water_', 'natural_'],
    stroke: 'rgba(103, 232, 249, 0.55)', // cyan-300
    fill: 'rgba(103, 232, 249, 0.10)',
    dash: [],
    lineWidth: 1,
  },
  {
    id: 'way',
    label: 'Ways and routes',
    layerPrefixes: ['transport_', 'route_lines', 'communication_lines'],
    stroke: 'rgba(253, 186, 116, 0.6)', // orange-300
    fill: 'rgba(253, 186, 116, 0.08)',
    dash: [2, 2],
    lineWidth: 1.1,
  },
  {
    id: 'built',
    label: 'Built features',
    layerPrefixes: ['buildings', 'amenity_', 'address_points'],
    stroke: 'rgba(252, 165, 165, 0.55)', // red-300
    fill: 'rgba(252, 165, 165, 0.10)',
    dash: [1, 3],
    lineWidth: 1,
  },
  {
    id: 'area',
    label: 'Land use and areas',
    layerPrefixes: ['landuse_', 'place_areas', 'other_'],
    stroke: 'rgba(134, 239, 172, 0.45)', // green-300
    fill: 'rgba(134, 239, 172, 0.07)',
    dash: [4, 4],
    lineWidth: 1,
  },
  {
    id: 'place',
    label: 'Named places',
    layerPrefixes: ['place_points_centroids', 'land_ohm_centroids'],
    stroke: 'rgba(226, 232, 240, 0.8)', // soft light gray
    fill: 'rgba(226, 232, 240, 0.25)',
    dash: [],
    lineWidth: 1,
  },
]

const FALLBACK_CATEGORY: OhmCategoryStyle = {
  id: 'other',
  label: 'Other features',
  stroke: 'rgba(148, 163, 184, 0.55)', // mid gray, the historical single style
  fill: 'rgba(148, 163, 184, 0.08)',
  dash: [],
  lineWidth: 1,
}

export function ohmCategory(layerName: string): OhmCategoryStyle {
  for (const category of CATEGORIES) {
    if (category.layerPrefixes.some((prefix) => layerName.startsWith(prefix))) return category
  }
  return FALLBACK_CATEGORY
}

export function ohmCategoryLegend(): readonly OhmCategoryStyle[] {
  return CATEGORIES
}

// The feature's own display name where the tiles assert one; no invented labels.
export function ohmFeatureName(properties: OhmFeature['properties']): string | null {
  const name = properties.name ?? properties.name_en
  return typeof name === 'string' && name.trim() !== '' ? name : null
}

// Human-readable validity from the tiles' own date assertions (start/end_date strings
// preferred; decimal years as fallback), or null when the feature carries none.
export function ohmFeatureDates(properties: OhmFeature['properties']): string | null {
  const readable = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null
  const decimal = (value: unknown): string | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    const year = Math.trunc(value)
    return year < 0 ? `${-year} BCE` : `${year} CE`
  }
  const start = readable(properties.start_date) ?? decimal(properties.start_decdate)
  const end = readable(properties.end_date) ?? decimal(properties.end_decdate)
  if (!start && !end) return null
  if (start && end) return `${start} – ${end}`
  return start ? `from ${start}` : `until ${end}`
}

// ---------------------------------------------------------------------------------------------
// Hit-testing: screen-space nearest-feature lookup for hover/click identification. Line
// features match within a pixel tolerance of any segment; polygons match by containment;
// point features match within a dot-sized radius. Returns the topmost candidate in the
// draw order's reverse (points above lines above polygons), so what you see is what you hit.
// ---------------------------------------------------------------------------------------------

const LINE_TOLERANCE_PX = 6
const POINT_TOLERANCE_PX = 9

// Point features only render (as dots/labels) from this scale up — mvt.ts's draw pass and
// the hit-tester share it so nothing invisible is ever identifiable.
export const OHM_POINT_MIN_SCALE = 256 * 2 ** 6

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
  const cx = ax + t * dx
  const cy = ay + t * dy
  return Math.hypot(px - cx, py - cy)
}

function projectRing(ring: readonly LonLat[], view: ViewTransform, width: number, height: number): { x: number; y: number }[] {
  return ring.map((point) => worldToScreen(lonLatToWorld(point[0], point[1]), view, width, height))
}

function pointInRing(px: number, py: number, ring: readonly { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]
    const b = ring[j]
    if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

// The identifiable feature under the cursor, or null. `features` must already be
// time-filtered to what is actually drawn — hidden features are never identified. Point
// features are only identifiable from OHM_POINT_MIN_SCALE up, matching when the draw
// pass actually renders their dots.
export function hitTestOhmFeatures(
  features: readonly OhmFeature[],
  cursorX: number,
  cursorY: number,
  view: ViewTransform,
  width: number,
  height: number,
): OhmFeature | null {
  let polygonHit: OhmFeature | null = null
  let lineHit: OhmFeature | null = null
  const pointsIdentifiable = view.scale >= OHM_POINT_MIN_SCALE

  for (const feature of features) {
    if (feature.geometryType === 1) {
      if (!pointsIdentifiable) continue
      for (const ring of feature.rings) {
        for (const point of ring) {
          const screen = worldToScreen(lonLatToWorld(point[0], point[1]), view, width, height)
          if (Math.hypot(cursorX - screen.x, cursorY - screen.y) <= POINT_TOLERANCE_PX) return feature
        }
      }
    } else if (feature.geometryType === 2) {
      if (lineHit) continue
      for (const ring of feature.rings) {
        const projected = projectRing(ring, view, width, height)
        for (let index = 0; index + 1 < projected.length; index += 1) {
          const a = projected[index]
          const b = projected[index + 1]
          if (distanceToSegment(cursorX, cursorY, a.x, a.y, b.x, b.y) <= LINE_TOLERANCE_PX) {
            lineHit = feature
            break
          }
        }
        if (lineHit) break
      }
    } else if (feature.geometryType === 3) {
      if (polygonHit || lineHit) continue
      // Even-odd parity across every ring, matching ctx.fill('evenodd') in the draw pass:
      // a cursor inside a hole is outside the filled area and must not identify the
      // polygon.
      let parity = false
      for (const ring of feature.rings) {
        if (pointInRing(cursorX, cursorY, projectRing(ring, view, width, height))) parity = !parity
      }
      if (parity) polygonHit = feature
    }
  }
  return lineHit ?? polygonHit
}
