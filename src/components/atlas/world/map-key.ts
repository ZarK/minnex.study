// The map key's claims (design/07-time-key.png): one row per visible layer stating its
// relationship to the selected year. This module is the single source for layer names and
// time behaviors — the Layers popover, the List and the key card all read it, so the
// surfaces can never disagree about what the map shows or claims.
//
// Kept dependency-free on purpose: tests/map-key.test.mjs imports this module directly
// under Node's type stripping, so only erasable TypeScript syntax may appear.

import type { AtlasCredit, SettlementPackAvailability, WorldLayerId } from '../../../domain/world-atlas'
import type { TimeBehavior } from '../../primitives/time-badge-label'
import type { MapMarkId } from './settlement-marks'

// Land-use and environment layers ship off by default so the calm first view shows
// realms, cities, and places without land-use tint blocks. Defined here, in the one
// visibility-rule module, so every surface asks the same question.
export const DEFAULT_OFF_WORLD_LAYERS: readonly WorldLayerId[] = ['landuse', 'biomes', 'periodlanduse']

// What each world layer is called wherever a reader meets it, in the Layers popover's order.
export const WORLD_LAYER_LABELS: Readonly<Record<WorldLayerId, string>> = {
  territories: 'Realms and borders',
  settlements: 'Cities',
  landmarks: 'Places',
  activity: 'Archaeological finds',
  landuse: 'Farming and land use',
  periodlanduse: 'Cropland and grazing',
  biomes: 'Natural landscapes today',
}

export const WORLD_LAYER_ORDER: readonly WorldLayerId[] = ['territories', 'settlements', 'landmarks', 'activity', 'landuse', 'periodlanduse', 'biomes']

export const WORLD_LAYERS: readonly { id: WorldLayerId; label: string }[] = WORLD_LAYER_ORDER.map((id) => ({ id, label: WORLD_LAYER_LABELS[id] }))

// The engraved map art and its parts (the reader's choices live in map-art-layers.ts), in the
// Layers popover's order.
export type MapArtPart = 'sea' | 'land' | 'terrain' | 'decor'

export const MAP_ART_PARTS: readonly MapArtPart[] = ['sea', 'land', 'terrain', 'decor']

// The parts drawn from map data; the decorations are furniture, drawn from the city and
// settlement art pack's period rules.
type MapArtDataPart = Exclude<MapArtPart, 'decor'>
const MAP_ART_DATA_PARTS: readonly MapArtDataPart[] = ['sea', 'land', 'terrain']

export const MAP_ART_LABEL = 'Engraved map art'

export const MAP_ART_PART_LABELS: Readonly<Record<MapArtPart, string>> = {
  sea: 'Sea and shore',
  land: 'Land vegetation',
  terrain: 'Terrain',
  decor: 'Decorations',
}

export const MAP_ART_PART_DESCRIPTIONS: Readonly<Record<MapArtPart, string>> = {
  sea: 'Deeper seas, shallow coasts, deltas and reefs.',
  land: 'Drawn forests, grasslands, deserts and marshes over a wash of landscape color.',
  terrain: 'Drawn hills and mountains with soft shading.',
  decor: 'A ship of the period or a compass rose where the view has open sea, never over places or names.',
}

// Only the vegetation follows the year (through the nearest land-use snapshot); the sea and the
// terrain are the same in every year.
export function mapArtFollowsSnapshot(parts: readonly MapArtPart[]): boolean {
  return parts.includes('land')
}

export const MAP_DECORATIONS_NOTE = 'Ships and compass roses are decorative, not records of real voyages.'

// What the key and the List say about the parts the map draws, or null when none is drawn.
export function mapArtNote(parts: readonly MapArtPart[]): string | null {
  const shown = MAP_ART_DATA_PARTS.filter((part) => parts.includes(part))
  const decorations = parts.includes('decor')
  if (shown.length === 0 && !decorations) return null
  const art = shown.length > 0 ? 'Stylized engraving, not a survey.' : null
  return [art, decorations ? MAP_DECORATIONS_NOTE : null].filter((line): line is string => line !== null).join(' ')
}

// The engraved map art's time behaviour in the key: the vegetation follows the nearest land-use
// snapshot; decorations change with it, and the sea and the terrain are timeless.
export function mapArtTimeBehavior(parts: readonly MapArtPart[]): TimeBehavior {
  if (mapArtFollowsSnapshot(parts)) return 'nearest-snapshot'
  return parts.includes('decor') ? 'follows-year' : 'all-times'
}

// The honest gap note: the realm sources leave whole regions undrawn in many years (see the
// coverage note in world-atlas-sources.mjs), and blank ground must never read as empty land.
export const REALM_COVERAGE_NOTE = 'No borders mapped here for this year.'

export const LAYER_TIME_BEHAVIORS: Readonly<Record<WorldLayerId, TimeBehavior>> = {
  territories: 'follows-year',
  settlements: 'follows-year',
  landuse: 'nearest-snapshot',
  activity: 'all-times',
  landmarks: 'all-times',
  // The biome character is timeless present-day ambience; period land use
  // follows the year through the nearest published HYDE snapshot (issue #44).
  biomes: 'all-times',
  periodlanduse: 'nearest-snapshot',
}

// One visibility rule for every surface: an explicit choice always wins, and an
// absent entry falls back to the layer's own default — on for the core layers,
// off for the optional environment layers.
export function isWorldLayerVisible(
  layerId: WorldLayerId,
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
): boolean {
  return visibility[layerId] ?? !DEFAULT_OFF_WORLD_LAYERS.includes(layerId)
}

// Browse empty copy for the optional environment layers. Worldwide count 0 means
// the Living landscapes pack is not drawing yet; a positive worldwide count with
// an empty view means the reader is looking at a region the source does not map.
export function environmentBrowseEmptyNote(
  layerId: 'biomes' | 'periodlanduse',
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
  worldwideCount: number | null,
): string {
  const layerOn = isWorldLayerVisible(layerId, visibility)
  const packSilent = worldwideCount == null || worldwideCount === 0
  if (layerId === 'biomes') {
    if (!layerOn) return 'Biome character is off. Switch it on under Layers. It also needs the Living landscapes resource from Library.'
    if (packSilent) return 'Download Living landscapes in Library to draw biome character.'
    return 'No biome character is in this view. Pan or zoom to a region the source maps.'
  }
  if (!layerOn) return 'Period land use is off. Switch it on under Layers. It also needs the Living landscapes resource from Library. Deep-time years may have no mapped cropland.'
  if (packSilent) return 'Download Living landscapes in Library to draw period land use. Deep-time years may have no mapped cropland.'
  return 'No period land use is in this view for this year. Pan or zoom, or try a year closer to a published snapshot.'
}

export type MapKeyRowId = WorldLayerId | 'engraved-ground' | 'borders-today' | 'named-waters' | 'named-rivers'

export interface MapKeyRow {
  id: MapKeyRowId
  label: string
  behavior: TimeBehavior
  /** A nearest-snapshot layer's actual period label ("1000 BCE"), when known. */
  snapshotLabel?: string
  /** A short, always-visible limit on what this row claims. */
  note?: string
  /** Source lines shown behind the row's quiet information control. */
  infoLines?: readonly string[]
  /** False for a row with no corresponding Layers control. */
  opensLayers?: boolean
  /** The map marks this layer draws in view, in the key's order (settlement-marks.ts). */
  marks?: readonly MapMarkId[]
}

export const ROUGH_PLACE_NOTE = 'A hatched area is a place known only roughly; its size is drawn, not measured.'

// Why finds are soft areas (trace-areas.ts): their sources move each spot to protect the site.
export const TRACE_AREA_NOTE = 'Each find’s spot is moved a little to protect the site, so finds show as soft areas, never pins.'

export const SETTLEMENT_COVERAGE_NOTE = 'Published historical population estimates; coverage is uneven.'
export const SETTLEMENT_INSTALL_NOTE = 'Download Cities through time in Library to show settlements and capitals.'
export const SETTLEMENT_UNAVAILABLE_NOTE = 'Cities through time is not ready. Check it in Library.'

export function settlementPackNote(availability: SettlementPackAvailability | null | undefined): string {
  if (availability === 'not-installed') return SETTLEMENT_INSTALL_NOTE
  if (availability === 'unavailable') return SETTLEMENT_UNAVAILABLE_NOTE
  return SETTLEMENT_COVERAGE_NOTE
}

export const BORDERS_TODAY_KEY_ROW: MapKeyRow = {
  id: 'borders-today',
  label: 'Today’s borders',
  behavior: 'today-reference',
}

export const NAMED_WATERS_KEY_ROW: MapKeyRow = {
  id: 'named-waters',
  label: 'Seas and lakes (modern names)',
  behavior: 'all-times',
}

export const NAMED_RIVERS_KEY_ROW: MapKeyRow = {
  id: 'named-rivers',
  label: 'Rivers (modern names)',
  behavior: 'all-times',
}

// The engraved map art's row names only the parts the map draws. The vegetation follows the
// year through the nearest land-use snapshot, the decorations change with it, and the sea and
// the terrain are timeless.
export function engravedGroundKeyRow(
  parts: readonly MapArtPart[],
  snapshotLabel: string | null,
  credits: readonly AtlasCredit[] = [],
): MapKeyRow | null {
  const note = mapArtNote(parts)
  if (!note) return null
  const followsSnapshot = mapArtFollowsSnapshot(parts)
  return {
    id: 'engraved-ground',
    label: MAP_ART_LABEL,
    behavior: mapArtTimeBehavior(parts),
    ...(followsSnapshot && snapshotLabel ? { snapshotLabel } : {}),
    note,
    ...(credits.length > 0 ? {
      infoLines: credits.map((credit) => `${credit.label}: ${credit.attribution} ${credit.license}`),
    } : {}),
  }
}

// One row per VISIBLE layer, in the panel's own order; a hidden layer claims nothing.
// Snapshot labels ride along per layer only when the scene has resolved them — the
// key never invents a period.
export function mapKeyRows(
  layers: readonly { id: WorldLayerId; label: string }[],
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
  snapshotLabels: Readonly<Partial<Record<WorldLayerId, string | null>>>,
  extras?: {
    bordersTodayVisible?: boolean
    namedWatersVisible?: boolean
    settlementPackAvailability?: SettlementPackAvailability | null
    // The engraved map art's parts the map draws (none while it is off or cannot be drawn).
    mapArt?: { parts: readonly MapArtPart[]; snapshotLabel: string | null; credits?: readonly AtlasCredit[] }
    // True while the realms layer is on and draws nothing in view for the year.
    realmsMissingHere?: boolean
    // The marks the cities and places layers have drawn in view (drawnMarks in settlement-marks.ts).
    settlementMarks?: readonly MapMarkId[]
    placeMarks?: readonly MapMarkId[]
  },
): readonly MapKeyRow[] {
  const rows: MapKeyRow[] = []
  const mapArtRow = extras?.mapArt ? engravedGroundKeyRow(extras.mapArt.parts, extras.mapArt.snapshotLabel, extras.mapArt.credits) : null
  if (mapArtRow) rows.push(mapArtRow)
  for (const layer of layers) {
    if (!isWorldLayerVisible(layer.id, visibility)) continue
    const behavior = LAYER_TIME_BEHAVIORS[layer.id]
    if (!behavior) continue
    const snapshotLabel = snapshotLabels[layer.id]
    rows.push({
      id: layer.id,
      label: layer.label,
      behavior,
      ...(behavior === 'nearest-snapshot' && snapshotLabel ? { snapshotLabel } : {}),
      ...(layer.id === 'settlements'
        ? { note: settlementPackNote(extras?.settlementPackAvailability) }
        : {}),
      ...(layer.id === 'territories' && extras?.realmsMissingHere ? { note: REALM_COVERAGE_NOTE } : {}),
      ...(layer.id === 'activity' ? { note: TRACE_AREA_NOTE } : {}),
      ...(layer.id === 'settlements' && extras?.settlementMarks?.length ? { marks: extras.settlementMarks } : {}),
      ...(layer.id === 'landmarks' && extras?.placeMarks?.length
        ? { marks: extras.placeMarks, ...(extras.placeMarks.includes('uncertain') ? { note: ROUGH_PLACE_NOTE } : {}) }
        : {}),
    })
  }
  if (extras?.namedWatersVisible) {
    rows.push(NAMED_WATERS_KEY_ROW, NAMED_RIVERS_KEY_ROW)
  }
  if (extras?.bordersTodayVisible) rows.push(BORDERS_TODAY_KEY_ROW)
  return rows
}

// How the key words a row's relationship to the selected year. Following the year is the
// map's ordinary behavior and goes unmarked; a layer drawn from the nearest published map
// says which one ("Map from 1500"); present-day ground says "Today"; timeless layers say so.
export function mapKeyTimeLabel(row: Pick<MapKeyRow, 'id' | 'behavior' | 'snapshotLabel'>): string | null {
  switch (row.behavior) {
    case 'follows-year':
      return null
    case 'nearest-snapshot':
      return row.snapshotLabel ? `Map from ${row.snapshotLabel}` : 'Nearest map'
    case 'today-reference':
      return 'Today'
    case 'all-times':
      return row.id === 'biomes' ? 'Today' : 'All times'
    default:
      return null
  }
}
