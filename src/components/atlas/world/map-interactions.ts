import type { WorldLayerId } from '../../../domain/world-atlas'
import { LABEL_INK_FLOOR } from './world-layer-opacity'

export type MapLens = 'history' | 'landscapes'
export type InteractionFamily = 'direct' | 'realm' | 'landscape' | 'land-use'

interface InteractionLayer {
  layerId: string
  family: InteractionFamily
  rank: number
  worldLayerId?: WorldLayerId
  lens?: MapLens
}

export interface InteractionCandidate<T = unknown> {
  layerId: string
  featureId?: string | number | null
  properties: Readonly<Record<string, unknown>>
  value: T
}

export interface ResolvedMapInteraction<T = unknown> {
  primary: InteractionCandidate<T>
  family: InteractionFamily
  alsoHere: readonly InteractionCandidate<T>[]
  resolveAtPoint: boolean
}

export const TERRITORY_COLOR_STATE_SOURCE_LAYERS = ['territories', 'territory-boundaries'] as const

const BROAD_CANONICAL_SELECTION_PREFIXES = [
  'territory:',
  'country:',
  'landuse:',
  'periodlanduse:',
  'biome:',
] as const

// Scene payloads deliberately reduce broad polygons to one listing point. That
// point is useful in structured lists, but it is never a truthful temporary
// selection shape while canonical detail geometry is loading.
export function selectionCanUseListingGeometry(featureId: string): boolean {
  return !BROAD_CANONICAL_SELECTION_PREFIXES.some((prefix) => featureId.startsWith(prefix))
}

// Realms, present-day countries and land-use regions are lit up from the same vector tiles
// that draw their fills. Those tiles carry a coarse coastal edge out to the drawn shore,
// which the canonical detail geometry does not, so only the tiles' own shape keeps a
// selection's tint and halo on the fill at every zoom. The halo strokes the tiles' outline
// paths, never the closure edges where a polygon is clipped to its tile.
export interface TileSelectionTarget {
  id: 'territories' | 'landuse'
  source: string
  fillSourceLayer: string
  outlineSourceLayer: string
  tintLayerId: string
  haloLayerId: string
}

export const TILE_SELECTION_TARGETS: readonly TileSelectionTarget[] = [
  {
    id: 'territories',
    source: 'world-territories',
    fillSourceLayer: 'territories',
    outlineSourceLayer: 'territory-boundaries',
    tintLayerId: 'selection-territories-tint',
    haloLayerId: 'selection-territories-halo',
  },
  {
    id: 'landuse',
    source: 'world-land-use',
    fillSourceLayer: 'landuse',
    outlineSourceLayer: 'landuse-boundaries',
    tintLayerId: 'selection-landuse-tint',
    haloLayerId: 'selection-landuse-halo',
  },
]

export function tileSelectionTarget(featureId: string | null | undefined): TileSelectionTarget | null {
  if (!featureId) return null
  if (featureId.startsWith('territory:') || featureId.startsWith('country:')) return TILE_SELECTION_TARGETS[0]
  if (featureId.startsWith('landuse:')) return TILE_SELECTION_TARGETS[1]
  return null
}

export function canonicalSelectionGeometryIsCurrent(
  featureId: string,
  time: { startYear?: number | null; endYear?: number | null } | null | undefined,
  selectedYear: number,
  renderedPeriodLandUse: boolean,
): boolean {
  // Period land use intentionally draws the nearest published snapshot. Its
  // exact snapshot year therefore differs from most selected years even while
  // this same semantic feature remains on the map.
  if (featureId.startsWith('periodlanduse:')) return renderedPeriodLandUse
  return (time?.startYear == null || time.startYear <= selectedYear)
    && (time?.endYear == null || time.endYear >= selectedYear)
}

export function landscapeLensHasSelectableGround(
  environmentAvailable: boolean,
  biomeVisible: boolean,
  biomeStrength: number | null | undefined,
): boolean {
  if (!environmentAvailable || !biomeVisible) return false
  return !(typeof biomeStrength === 'number' && Number.isFinite(biomeStrength) && biomeStrength <= LABEL_INK_FLOOR)
}

const INTERACTION_LAYERS: readonly InteractionLayer[] = [
  // A journey the reader asked to see answers first: its numbered discs, their "+n" badges,
  // and the place names beside them.
  { layerId: 'journey-markers', family: 'direct', rank: 0 },
  { layerId: 'journey-marker-badges', family: 'direct', rank: 1 },
  { layerId: 'journey-marker-names', family: 'direct', rank: 2 },
  // A city's mark, capital dot and name expose one settlement id. All are direct targets in
  // both lenses and sit above notable places and every broad fill.
  { layerId: 'settlements-globe-marks', family: 'direct', rank: 23, worldLayerId: 'settlements' },
  { layerId: 'settlements-points', family: 'direct', rank: 24, worldLayerId: 'settlements' },
  { layerId: 'settlements-capital-dots', family: 'direct', rank: 25, worldLayerId: 'settlements' },
  { layerId: 'settlements-marks', family: 'direct', rank: 26, worldLayerId: 'settlements' },
  { layerId: 'settlements-labels', family: 'direct', rank: 27, worldLayerId: 'settlements' },
  { layerId: 'landmarks-points', family: 'direct', rank: 30, worldLayerId: 'landmarks' },
  { layerId: 'landmarks-points-minor', family: 'direct', rank: 30, worldLayerId: 'landmarks' },
  { layerId: 'gazetteer-points', family: 'direct', rank: 31, worldLayerId: 'landmarks' },
  { layerId: 'gazetteer-area-labels', family: 'direct', rank: 31, worldLayerId: 'landmarks' },
  { layerId: 'marine-labels', family: 'direct', rank: 32 },
  { layerId: 'marine-labels-point', family: 'direct', rank: 33 },
  { layerId: 'lake-labels', family: 'direct', rank: 34 },
  { layerId: 'river-labels', family: 'direct', rank: 35 },
  // A roughly located place answers anywhere in its drawn area, below every mark and name.
  { layerId: 'gazetteer-areas-fill', family: 'direct', rank: 38, worldLayerId: 'landmarks' },
  { layerId: 'activity-points', family: 'direct', rank: 40, worldLayerId: 'activity' },
  { layerId: 'activity-points-in-realms', family: 'direct', rank: 40, worldLayerId: 'activity' },
  { layerId: 'context-places-points', family: 'direct', rank: 50 },
  { layerId: 'ohm-places', family: 'direct', rank: 60 },
  { layerId: 'ohm-place-labels', family: 'direct', rank: 61 },
  { layerId: 'ohm-border-labels', family: 'direct', rank: 62 },
  { layerId: 'territories-fill', family: 'realm', rank: 100, worldLayerId: 'territories', lens: 'history' },
  { layerId: 'landuse-fill', family: 'land-use', rank: 110, worldLayerId: 'landuse', lens: 'history' },
  { layerId: 'periodlanduse-fill', family: 'land-use', rank: 120, worldLayerId: 'periodlanduse', lens: 'history' },
  { layerId: 'biomes-fill', family: 'landscape', rank: 100, worldLayerId: 'biomes', lens: 'landscapes' },
]

const INTERACTION_BY_LAYER = new Map(INTERACTION_LAYERS.map((entry) => [entry.layerId, entry]))
const SETTLEMENT_PRESENTATION_LAYER_IDS = new Set([
  'settlements-globe-marks',
  'settlements-points',
  'settlements-capital-dots',
  'settlements-marks',
  'settlements-labels',
])

// Only the settlement tier deliberately exposes one semantic target through
// several presentation layers. Other direct layers can coincidentally carry
// the same source id and must remain independently ranked.
export function interactionDedupeKey(layerId: string, family: InteractionFamily, semanticId: string): string {
  return family === 'direct' && SETTLEMENT_PRESENTATION_LAYER_IDS.has(layerId)
    ? `settlement:${semanticId}`
    : `${layerId}:${semanticId}`
}

export function interactionLayerIds(
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>> = {},
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>> = {},
): readonly string[] {
  return INTERACTION_LAYERS
    .filter((entry) => interactionLayerIsEligible(entry, lens, layerVisibility, layerStrength))
    .map((entry) => entry.layerId)
}

export function directInteractionLayerIds(
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>> = {},
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>> = {},
): readonly string[] {
  return interactionLayerIdsForFamilies(['direct'], lens, layerVisibility, layerStrength)
}

export function groundInteractionLayerIds(
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>> = {},
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>> = {},
): readonly string[] {
  return interactionLayerIdsForFamilies(['realm', 'landscape', 'land-use'], lens, layerVisibility, layerStrength)
}

export function resolveMapInteraction<T>(
  candidates: readonly InteractionCandidate<T>[],
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>> = {},
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>> = {},
): ResolvedMapInteraction<T> | null {
  const eligible = candidates.flatMap((candidate, order) => {
    const layer = INTERACTION_BY_LAYER.get(candidate.layerId)
    if (!layer || !interactionLayerIsEligible(layer, lens, layerVisibility, layerStrength)) return []
    return [{ candidate, layer, order, semanticId: semanticFeatureId(candidate) }]
  })

  const unique = new Map<string, (typeof eligible)[number]>()
  for (const entry of eligible) {
    // Presentation geometry is not identity. A settlement's name, capital dot
    // and mark can all occur in the hit box but must resolve as one direct mark.
    const key = interactionDedupeKey(entry.layer.layerId, entry.layer.family, entry.semanticId)
    const existing = unique.get(key)
    if (!existing || entry.layer.rank < existing.layer.rank) unique.set(key, entry)
  }

  const ranked = [...unique.values()].sort(compareInteractionCandidates)
  const selected = ranked[0]
  if (!selected) return null
  const alsoHere = selected.layer.family === 'realm'
    ? ranked
        .filter((entry) => entry.layer.family === 'realm' && entry.semanticId !== selected.semanticId)
        .map((entry) => entry.candidate)
    : []
  return {
    primary: selected.candidate,
    family: selected.layer.family,
    alsoHere,
    resolveAtPoint: selected.layer.family === 'landscape' && !hasExactLandscapeIdentity(selected.candidate.properties),
  }
}

function interactionLayerIsEligible(
  layer: InteractionLayer,
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>>,
): boolean {
  if (layer.lens && layer.lens !== lens) return false
  if (!layer.worldLayerId) return true
  if (layerVisibility[layer.worldLayerId] === false) return false
  const strength = layerStrength[layer.worldLayerId]
  return !(typeof strength === 'number' && Number.isFinite(strength) && strength <= LABEL_INK_FLOOR)
}

function interactionLayerIdsForFamilies(
  families: readonly InteractionFamily[],
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
  layerStrength: Readonly<Partial<Record<WorldLayerId, number>>>,
): readonly string[] {
  return INTERACTION_LAYERS
    .filter((entry) => families.includes(entry.family) && interactionLayerIsEligible(entry, lens, layerVisibility, layerStrength))
    .map((entry) => entry.layerId)
}

function compareInteractionCandidates<T>(
  left: { candidate: InteractionCandidate<T>; layer: InteractionLayer; order: number; semanticId: string },
  right: { candidate: InteractionCandidate<T>; layer: InteractionLayer; order: number; semanticId: string },
): number {
  if (left.layer.rank !== right.layer.rank) return left.layer.rank - right.layer.rank
  if (left.layer.family === 'realm' && right.layer.family === 'realm') {
    const areaDifference = finiteArea(left.candidate.properties) - finiteArea(right.candidate.properties)
    if (areaDifference !== 0) return areaDifference
    return left.semanticId.localeCompare(right.semanticId)
  }
  return left.order - right.order || left.semanticId.localeCompare(right.semanticId)
}

function semanticFeatureId(candidate: InteractionCandidate): string {
  const properties = candidate.properties
  const values = [properties.id, properties.ecoregionId, properties.stopId, properties.placeId, properties.contextPlaceId, candidate.featureId]
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return 'anonymous'
}

function finiteArea(properties: Readonly<Record<string, unknown>>): number {
  const value = properties.areaSqKm
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : Number.POSITIVE_INFINITY
}

function hasExactLandscapeIdentity(properties: Readonly<Record<string, unknown>>): boolean {
  return typeof properties.ecoregionId === 'string' && properties.ecoregionId !== ''
}
