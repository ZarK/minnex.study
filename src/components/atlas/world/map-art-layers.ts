// The engraved map art as a layer the reader chooses (Layers → Engraved map art): off until it
// is turned on, and made of parts that can each be left out — the sea and its shores, the land's
// vegetation, the terrain, and the decorations (map-decorations.ts). This module holds the reader's choices (kept in the saved atlas
// view beside the other layer switches) and which of the pack's map layers belong to each part,
// so the map draws exactly the parts that are chosen. What the parts are called and what the key
// and the List say about them live in map-key.ts with every other layer's names.
//
// Kept dependency-free so tests can import it under Node's type stripping.

import { MAP_ART_LAYER_ID, MAP_ART_PART_LAYER_IDS, type LayerVisibility } from '../layer-registry'
import type { WorldMapArtRasterLayer, WorldMapArtVectorLayer } from '../../../resources/world-map-art'
import { MAP_ART_PARTS, type MapArtPart } from './map-key'

// The pack's map layers by part: the shore marks, the water depth and the shallow coast band are
// the sea; the vegetation and the ground wash are the land; the relief marks and the relief
// model's shading are the terrain.
export const MAP_ART_VECTOR_LAYER_PARTS: Readonly<Record<WorldMapArtVectorLayer, MapArtPart>> = {
  shore_art: 'sea',
  ground_art: 'land',
  relief_art: 'terrain',
}

export const MAP_ART_RASTER_LAYER_PARTS: Readonly<Record<WorldMapArtRasterLayer, MapArtPart>> = {
  'water-depth': 'sea',
  'coast-band': 'sea',
  'biome-wash': 'land',
  dem: 'terrain',
}

export interface MapArtChoices {
  on: boolean
  parts: Readonly<Record<MapArtPart, boolean>>
}

export type MapArtPartVisibility = Readonly<Record<MapArtPart, boolean>>

export const NO_MAP_ART_PARTS: MapArtPartVisibility = { sea: false, land: false, terrain: false, decor: false }

// The reader's choices as saved: the art is on only when turned on; a part is drawn unless it
// was left out.
export function readMapArtChoices(visibility: LayerVisibility): MapArtChoices {
  return {
    on: visibility[MAP_ART_LAYER_ID] === true,
    parts: {
      sea: visibility[MAP_ART_PART_LAYER_IDS.sea] !== false,
      land: visibility[MAP_ART_PART_LAYER_IDS.land] !== false,
      terrain: visibility[MAP_ART_PART_LAYER_IDS.terrain] !== false,
      decor: visibility[MAP_ART_PART_LAYER_IDS.decor] !== false,
    },
  }
}

export function withMapArtOn(visibility: LayerVisibility, on: boolean): LayerVisibility {
  return { ...visibility, [MAP_ART_LAYER_ID]: on }
}

export function withMapArtPart(visibility: LayerVisibility, part: MapArtPart, on: boolean): LayerVisibility {
  return { ...visibility, [MAP_ART_PART_LAYER_IDS[part]]: on }
}

// Show on atlas from the Library: the art turns on, and if every part had been left out they
// all come back, so the request never opens on a map with nothing of it to see.
export function withMapArtShown(visibility: LayerVisibility): LayerVisibility {
  const choices = readMapArtChoices(visibility)
  const shown = withMapArtOn(visibility, true)
  if (MAP_ART_PARTS.some((part) => choices.parts[part])) return shown
  return MAP_ART_PARTS.reduce((next, part) => withMapArtPart(next, part, true), shown)
}

// Show on atlas for the city and settlement art: the engraved art turns on with its decorations;
// the reader's other parts stay as they were.
export function withMapDecorationsShown(visibility: LayerVisibility): LayerVisibility {
  return withMapArtPart(withMapArtOn(visibility, true), 'decor', true)
}

// The parts the map draws: none while the art is off or cannot be drawn (no pack installed, or
// a photo background in place of the atlas's own ground). The decorations also need the city and
// settlement art pack, which holds their drawings and the rules for which seas and years they suit.
export function shownMapArtParts(
  choices: MapArtChoices,
  drawable: boolean,
  { decorationsAvailable = false }: { decorationsAvailable?: boolean } = {},
): readonly MapArtPart[] {
  if (!drawable || !choices.on) return []
  return MAP_ART_PARTS.filter((part) => choices.parts[part] && (part !== 'decor' || decorationsAvailable))
}

export function mapArtPartVisibility(parts: readonly MapArtPart[]): MapArtPartVisibility {
  return { sea: parts.includes('sea'), land: parts.includes('land'), terrain: parts.includes('terrain'), decor: parts.includes('decor') }
}

// Saved views from before version 4 never chose the art; any entry they carry is dropped so the
// art starts off for every reader.
export function migratedMapArtChoices(visibility: LayerVisibility, uiVersion: number): LayerVisibility {
  if (uiVersion >= 4) return visibility
  const retired = new Set<string>([MAP_ART_LAYER_ID, ...Object.values(MAP_ART_PART_LAYER_IDS)])
  return Object.fromEntries(Object.entries(visibility).filter(([key]) => !retired.has(key)))
}
