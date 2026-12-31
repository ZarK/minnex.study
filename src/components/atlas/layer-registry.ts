// The atlas's string-keyed layer switches that live beside the world layers in the saved
// atlas view (AtlasViewState.layerVisibility), plus canonical semantic-slot resolution.
// The layers are explicit opt-ins: an absent entry means off, so the map stays quiet and
// offline until the reader asks for them.
//
// Kept dependency-free (type-only domain imports) so Node's native type stripping can
// import this module directly in tests.

import type { SemanticLayerSlotId, SurfaceManifest } from '../../domain/surface-manifest'

// "Places from my books": every located place from the reader's books, drawn small and dimmed.
export const BOOK_PLACES_LAYER_ID = 'world:context-places'

// "Live historical detail": OpenHistoricalMap's online tiles. Never saved as on, so an earlier
// session can never reconnect the map to the internet on its own.
export const OHM_LAYER_ID = 'live:openhistoricalmap'

// "Today's borders": present-day reference line in historical years.
export const MODERN_BORDERS_LAYER_ID = 'reference:modern-borders'

// Mapterhorn hillshade & 3D elevation terrain source.
export const TERRAIN_RELIEF_LAYER_ID = 'mapterhorn-terrain'

// Built-in offline copperplate atlas craft overlays.
export const ATLAS_CRAFT_LAYER_IDS = {
  waterLines: 'world:atlas-craft:water-lines',
  coastalRipples: 'world:atlas-craft:coastal-ripples',
  decals: 'world:atlas-craft:decals',
  graticule: 'world:atlas-craft:graticule',
} as const

// "Engraved map art": the installed engraved world map's art on the atlas's own ground. Off
// until the reader turns it on. Its parts (map-art-layers.ts) are choices within it, so an
// absent part entry means that part is drawn while the art is on; turning the art off keeps
// the parts as they were.
export const MAP_ART_LAYER_ID = 'world:map-art'
export const MAP_ART_PART_LAYER_IDS = {
  sea: 'world:map-art:sea',
  land: 'world:map-art:land',
  terrain: 'world:map-art:terrain',
  decor: 'world:map-art:decor',
} as const

export type LayerVisibility = Readonly<Record<string, boolean>>

// Built-in Earth mapping from layer identifier to its semantic slot.
export const EARTH_LAYER_TO_SEMANTIC_SLOT: Readonly<Record<string, SemanticLayerSlotId>> = {
  territories: 'polities',
  settlements: 'settlements',
  landmarks: 'sites',
  [BOOK_PLACES_LAYER_ID]: 'sites',
  [OHM_LAYER_ID]: 'detail-network',
  'ohm-offline': 'detail-network',
  landuse: 'environment',
  periodlanduse: 'environment',
  biomes: 'environment',
  activity: 'traces',
  [MODERN_BORDERS_LAYER_ID]: 'reference-frame',
  [TERRAIN_RELIEF_LAYER_ID]: 'relief',
  'nasa-blue-marble-relief': 'imagery',
  'nasa-blue-marble': 'imagery',
  [MAP_ART_LAYER_ID]: 'craft',
  [MAP_ART_PART_LAYER_IDS.sea]: 'craft',
  [MAP_ART_PART_LAYER_IDS.land]: 'craft',
  [MAP_ART_PART_LAYER_IDS.terrain]: 'craft',
  [MAP_ART_PART_LAYER_IDS.decor]: 'craft',
  [ATLAS_CRAFT_LAYER_IDS.waterLines]: 'craft',
  [ATLAS_CRAFT_LAYER_IDS.coastalRipples]: 'craft',
  [ATLAS_CRAFT_LAYER_IDS.decals]: 'craft',
  [ATLAS_CRAFT_LAYER_IDS.graticule]: 'craft',
}

export function semanticSlotForLayerId(
  layerId: string,
  manifest?: SurfaceManifest,
): SemanticLayerSlotId | null {
  if (manifest) {
    for (const descriptor of Object.values(manifest.slots)) {
      if (!descriptor) continue
      if (descriptor.layerIds.includes(layerId)) return descriptor.slotId
      if (descriptor.worldLayerIds?.includes(layerId as never)) return descriptor.slotId
      if (descriptor.bindings.some((binding) => binding.id === layerId || binding.registryLayerId === layerId || binding.worldLayerId === layerId)) {
        return descriptor.slotId
      }
    }
    return null
  }
  return EARTH_LAYER_TO_SEMANTIC_SLOT[layerId] ?? null
}
