// The engraved map's decorations (Layers → Engraved map art → Decorations): a period ship, or a
// compass rose, in an empty stretch of open sea. They are passive map furniture. The art pack's
// reviewed rules choose which drawing belongs to which seas and years; the engraved map pack's
// build-time candidates mark the open-water points far from any coast; and on screen a
// decoration only takes a point with no place, name, route or land near it. At most two are
// drawn in a view, well apart, so they never crowd the map or read as data.
//
// Kept dependency-free so the placement rules can be tested directly under Node.

import type { MapDecorationRule } from '../../../resources/world-settlement-art'
import {
  BUILTIN_DECORATION_RULES,
  BUILTIN_OCEAN_DECOR_CANDIDATES,
  isBuiltinDecorationId,
  type OceanDecorCandidate,
} from './atlas-craft-overlays.ts'

export const MAP_DECORATION_MAX_PER_VIEW = 2
export const MAP_DECORATION_MIN_SPACING_PX = 600
// No decoration closer than this to the edge of the open map (the canvas less the card and the
// controls over it), nor this close to anything a reader uses.
export const MAP_DECORATION_EDGE_PX = 72
export const MAP_DECORATION_CLEARANCE_PX = 48
// Below this much open map there is no room for a decoration beside the places.
export const MAP_DECORATION_MIN_OPEN_SIZE = { width: 320, height: 280 } as const

// The open part of the map in canvas pixels.
export interface MapDecorationArea {
  left: number
  top: number
  right: number
  bottom: number
}

export type MapDecorationKind = MapDecorationRule['flourishKind']

export interface MapDecorationCandidate {
  id: string
  x: number
  y: number
  longitude: number
  latitude: number
  rank: number
}

export interface MapDecorationProbe {
  // Part of the footprint is past the edge of the map itself (beyond the globe's rim).
  offMap: boolean
  // Something a reader uses (a place, a name, a route, a selection) is near the point.
  occupied: boolean
  // Land is drawn near the point.
  nearLand: boolean
}

// Looking at what is drawn around a point costs a map query, so candidates are looked at only
// when a rule could use them, best first, and at most this many per view.
export const MAP_DECORATION_MAX_PROBES = 160

export interface MapDecorationPlacement {
  id: string
  kind: MapDecorationKind
  assetKey: string
  longitude: number
  latitude: number
  rotation: number
  scale: number
  ruleId: string
  x: number
  y: number
}

export interface CandidateFeature {
  id?: string | number
  geometry?: { type?: unknown; coordinates?: unknown }
  properties?: Record<string, unknown> | null
}

// The open-water candidates in the open part of the map, best ranked first, each once (a
// candidate repeats in every tile that holds it).
export function readDecorationCandidates(
  features: readonly CandidateFeature[],
  project: (longitude: number, latitude: number) => { x: number; y: number },
  area: MapDecorationArea,
): readonly MapDecorationCandidate[] {
  if (area.right - area.left < MAP_DECORATION_MIN_OPEN_SIZE.width || area.bottom - area.top < MAP_DECORATION_MIN_OPEN_SIZE.height) return []
  const candidates = new Map<string, MapDecorationCandidate>()
  for (const feature of features) {
    if (feature.geometry?.type !== 'Point' || !Array.isArray(feature.geometry.coordinates) || feature.geometry.coordinates.length !== 2) continue
    const [longitude, latitude] = feature.geometry.coordinates as unknown[]
    const rank = feature.properties?.rank
    if (typeof longitude !== 'number' || typeof latitude !== 'number' || !Number.isFinite(longitude) || !Number.isFinite(latitude)
      || feature.properties?.zone !== 'open-water' || typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 0 || rank > 65_535) continue
    const point = project(longitude, latitude)
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < area.left + MAP_DECORATION_EDGE_PX || point.x > area.right - MAP_DECORATION_EDGE_PX
      || point.y < area.top + MAP_DECORATION_EDGE_PX || point.y > area.bottom - MAP_DECORATION_EDGE_PX) continue
    const key = `${longitude.toFixed(6)}/${latitude.toFixed(6)}`
    if (candidates.has(key)) continue
    candidates.set(key, { id: `decoration-candidate:${feature.id ?? key}`, x: Math.round(point.x), y: Math.round(point.y), longitude, latitude, rank })
  }
  return [...candidates.values()].sort((first, second) => first.rank - second.rank || first.id.localeCompare(second.id))
}

// Resolves the active decoration rules: when the full city-and-settlement art pack is
// installed and provides reviewed rules, those take precedence transparently; otherwise the
// offline built-in period plates and reviewed rules stand in automatically.
export function resolveDecorationRules(
  packRules?: readonly MapDecorationRule[] | null,
): readonly MapDecorationRule[] {
  return packRules && packRules.length > 0 ? packRules : BUILTIN_DECORATION_RULES
}

export function isBuiltinDecorationAsset(assetKey: string): boolean {
  return isBuiltinDecorationId(assetKey)
}

// Projects the deterministic deep-ocean seed coordinates through the same open-area,
// edge-clearance, and rank-ordering pipeline used by pack vector tiles.
export function readBuiltinDecorationCandidates(
  project: (longitude: number, latitude: number) => { x: number; y: number },
  area: MapDecorationArea,
  zoom = 2,
  seeds: readonly OceanDecorCandidate[] = BUILTIN_OCEAN_DECOR_CANDIDATES,
): readonly MapDecorationCandidate[] {
  const effectiveZoom = Number.isFinite(zoom) ? zoom : 2
  const features: CandidateFeature[] = seeds
    .filter((seed) => seed.minZoom <= effectiveZoom)
    .map((seed) => ({
      id: seed.id,
      geometry: { type: 'Point', coordinates: [seed.longitude, seed.latitude] },
      properties: { zone: 'open-water', rank: seed.rank, region: seed.region },
    }))
  return readDecorationCandidates(features, project, area)
}

// Selects the single best decoration rule for a given year and ocean coordinate. When `rules`
// is omitted or empty, automatically uses the built-in offline period rules; when `kind` is
// omitted, prefers a matching period ship and falls back to the classical compass rose.
export function selectDecorationForYearAndRegion(
  year: number,
  lon: number,
  lat: number,
  options?: {
    kind?: MapDecorationKind
    rules?: readonly MapDecorationRule[] | null
  },
): MapDecorationRule | null {
  if (!Number.isSafeInteger(year) || !Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const activeRules = resolveDecorationRules(options?.rules)
  const ordered = [...activeRules].sort((first, second) => first.priority - second.priority || first.id.localeCompare(second.id))
  const point = { longitude: lon, latitude: lat }
  const kinds: readonly MapDecorationKind[] = options?.kind ? [options.kind] : ['period-ship', 'compass-rose']
  for (const kind of kinds) {
    const match = ordered.find((rule) => rule.flourishKind === kind && ruleCovers(rule, year, point))
    if (match) return match
  }
  return null
}

// The decorations for a view: first a period ship, then a compass rose, each at the best free
// point whose sea and years a rule covers. When `rules` is null, undefined, or empty (the
// optional settlement art pack is not installed), seamlessly falls back to the built-in offline
// period decals unless `options.allowBuiltins` is explicitly set to `false`.
export function placeMapDecorations(
  rules: readonly MapDecorationRule[] | null | undefined,
  year: number,
  candidates: readonly MapDecorationCandidate[],
  look: (candidate: MapDecorationCandidate) => MapDecorationProbe,
  options?: { allowBuiltins?: boolean },
): readonly MapDecorationPlacement[] {
  if (!Number.isSafeInteger(year)) return []
  const effectiveRules = rules && rules.length > 0
    ? rules
    : (options?.allowBuiltins === false ? [] : BUILTIN_DECORATION_RULES)
  if (effectiveRules.length === 0) return []
  const ordered = [...effectiveRules].sort((first, second) => first.priority - second.priority || first.id.localeCompare(second.id))
  const looked = new Map<string, MapDecorationProbe>()
  const free = (candidate: MapDecorationCandidate) => {
    let probe = looked.get(candidate.id)
    if (!probe) {
      if (looked.size >= MAP_DECORATION_MAX_PROBES) return false
      probe = look(candidate)
      looked.set(candidate.id, probe)
    }
    return !probe.offMap && !probe.occupied && !probe.nearLand
  }
  const placements: MapDecorationPlacement[] = []
  for (const kind of ['period-ship', 'compass-rose'] as const) {
    if (placements.length >= MAP_DECORATION_MAX_PER_VIEW) break
    for (const probe of candidates) {
      if (placements.some((placement) => Math.hypot(probe.x - placement.x, probe.y - placement.y) < MAP_DECORATION_MIN_SPACING_PX)) continue
      const rule = ordered.find((candidate) => candidate.flourishKind === kind && ruleCovers(candidate, year, probe))
      if (!rule || !free(probe)) continue
      placements.push({
        id: `decoration:${kind}`,
        kind,
        assetKey: rule.assetKey,
        longitude: probe.longitude,
        latitude: probe.latitude,
        // A ship rides a little askew; a compass rose points north.
        rotation: kind === 'period-ship' ? (stableHash(`${probe.id}/${rule.assetKey}`) % 15) - 7 : 0,
        scale: rule.scale,
        ruleId: rule.id,
        x: probe.x,
        y: probe.y,
      })
      break
    }
  }
  return placements
}

export function ruleCovers(rule: MapDecorationRule, year: number, point: { longitude: number; latitude: number }): boolean {
  return rule.startYear <= year && rule.endYear >= year
    && rule.latitudeRange[0] <= point.latitude && rule.latitudeRange[1] >= point.latitude
    && rule.longitudeRanges.some(([start, end]) => start <= point.longitude && end >= point.longitude)
}

// Recolours a drawing in the map's own ink: dark lines keep their weight, light paper turns
// clear, so a decoration reads as engraved on every map style (dark ones included).
export function inkDecorationPixels(pixels: Uint8ClampedArray, ink: readonly [number, number, number]): void {
  for (let index = 0; index < pixels.length; index += 4) {
    const luminance = (0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]) / 255
    const coverage = Math.min(1, Math.max(0, (1 - luminance) * 1.35))
    pixels[index + 3] = Math.round(pixels[index + 3] * coverage)
    pixels[index] = ink[0]
    pixels[index + 1] = ink[1]
    pixels[index + 2] = ink[2]
  }
}

function stableHash(value: string): number {
  let hash = 0x811c9dc5
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}
