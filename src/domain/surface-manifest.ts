// Declarative world- and surface-agnostic semantic layer manifest for Minnex Study.
// Any planetary globe, continental map, celestial overview, or architectural structure
// declares which of the ten semantic layer slots and cartographic craft capabilities it
// supports; Map Studio renders only the slots and craft details supported by the active
// surface, automatically omitting Earth-only controls on non-Earth surfaces.
//
// Kept dependency-free (type-only imports) so Node's native type stripping can import
// this module directly in unit tests.

import type { CategoryIconName, TimeBehaviorKey } from './category-icons'
import type { WorldLayerId } from './world-atlas'

export type SemanticLayerSlotId =
  | 'polities'
  | 'settlements'
  | 'sites'
  | 'detail-network'
  | 'environment'
  | 'traces'
  | 'reference-frame'
  | 'relief'
  | 'imagery'
  | 'craft'

export const SEMANTIC_LAYER_SLOT_ORDER: readonly SemanticLayerSlotId[] = [
  'polities',
  'settlements',
  'sites',
  'detail-network',
  'environment',
  'traces',
  'reference-frame',
  'relief',
  'imagery',
  'craft',
]

export type SurfaceKind = 'celestial-overview' | 'globe' | 'continent' | 'structure'

export type SurfaceStudioTabId = 'overview' | 'base-relief' | 'mix-compare' | 'sources-offline'

export type SurfaceCraftSettingKey = 'waterLines' | 'coastalRipples' | 'decals' | 'graticule'

export interface SurfaceCraftCapabilities {
  waterLines?: boolean
  coastalRipples?: boolean
  periodShips?: boolean
  graticule?: boolean
  compassRose?: boolean
}

export type SurfaceLayerControlKind =
  | 'world-layer'
  | 'context-places'
  | 'live-detail'
  | 'modern-borders'
  | 'terrain'
  | 'imagery'
  | 'craft'

export interface SurfaceLayerBinding {
  id: string
  label: string
  description?: string
  worldLayerId?: WorldLayerId
  registryLayerId?: string
  controlKind: SurfaceLayerControlKind
  timeBehavior: TimeBehaviorKey
  supportsOpacity?: boolean
  supportsBlend?: boolean
  optionalPackId?: string
  optionalPackLabel?: string
  optionalPackAction?: string
  optionalPackNote?: string
}

export interface SurfaceLayerSlotDescriptor {
  slotId: SemanticLayerSlotId
  label: string
  description: string
  timeBehavior: TimeBehaviorKey
  icon: CategoryIconName
  primaryTab: SurfaceStudioTabId
  layerIds: readonly string[]
  worldLayerIds?: readonly WorldLayerId[]
  bindings: readonly SurfaceLayerBinding[]
  showInOverview?: boolean
  libraryPack?: {
    id: string
    label: string
    actionLabel: string
    note: string
  }
}

export interface SurfaceStylePresetDescriptor {
  id: string
  label: string
  description: string
  basemapId?: string
  swatches?: readonly [string, string, string]
}

export interface SurfaceSummary {
  worldId: string
  surfaceId: string
  title: string
  subtitle?: string
  kind: SurfaceKind
}

export interface WorldSummary {
  worldId: string
  title: string
  surfaces: readonly SurfaceSummary[]
}

export interface SurfaceManifest {
  worldId: string
  surfaceId: string
  title: string
  subtitle?: string
  kind: SurfaceKind
  slots: Partial<Record<SemanticLayerSlotId, SurfaceLayerSlotDescriptor>>
  craftCapabilities: SurfaceCraftCapabilities
  stylePresets: readonly SurfaceStylePresetDescriptor[]
}

export const EARTH_SURFACE_MANIFEST: SurfaceManifest = {
  worldId: 'earth',
  surfaceId: 'earth-globe',
  title: 'Earth',
  subtitle: 'Historical world atlas',
  kind: 'globe',
  slots: {
    polities: {
      slotId: 'polities',
      label: 'Realms and borders',
      description: 'Historical states, empires, and polities changing across the years.',
      timeBehavior: 'follows-year',
      icon: 'castle',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['territories'],
      worldLayerIds: ['territories'],
      bindings: [
        {
          id: 'territories',
          label: 'Realms and borders',
          worldLayerId: 'territories',
          controlKind: 'world-layer',
          timeBehavior: 'follows-year',
          supportsOpacity: true,
          supportsBlend: true,
        },
      ],
    },
    settlements: {
      slotId: 'settlements',
      label: 'Cities',
      description: 'Cities and capitals that grow, rename, and shift with the year.',
      timeBehavior: 'follows-year',
      icon: 'building-2',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['settlements'],
      worldLayerIds: ['settlements'],
      libraryPack: {
        id: 'world-settlements',
        label: 'Cities through time',
        actionLabel: 'Download Cities through time',
        note: 'Cities and capitals that change with the year.',
      },
      bindings: [
        {
          id: 'settlements',
          label: 'Cities',
          worldLayerId: 'settlements',
          controlKind: 'world-layer',
          timeBehavior: 'follows-year',
          supportsOpacity: true,
          supportsBlend: true,
          optionalPackId: 'world-settlements',
          optionalPackLabel: 'Cities through time',
          optionalPackAction: 'Download Cities through time',
          optionalPackNote: 'Cities and capitals that change with the year.',
        },
      ],
    },
    sites: {
      slotId: 'sites',
      label: 'Places',
      description: 'Notable landmarks, ancient sites, and located places named in your books.',
      timeBehavior: 'all-times',
      icon: 'landmark',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['landmarks', 'world:context-places'],
      worldLayerIds: ['landmarks'],
      libraryPack: {
        id: 'world-landmarks',
        label: 'Worldwide landmark places',
        actionLabel: 'Open in Library',
        note: '570 temples, monuments, ancient sites, and heritage landmarks worldwide.',
      },
      bindings: [
        {
          id: 'landmarks',
          label: 'Places',
          worldLayerId: 'landmarks',
          controlKind: 'world-layer',
          timeBehavior: 'all-times',
          supportsOpacity: true,
          supportsBlend: true,
          optionalPackId: 'world-landmarks',
          optionalPackLabel: 'Worldwide landmark places',
          optionalPackAction: 'Open in Library',
          optionalPackNote: 'Full worldwide landmark gazetteer from Wikidata.',
        },
        {
          id: 'world:context-places',
          label: 'Places from my books',
          description: 'Every place your books name that has a known location.',
          registryLayerId: 'world:context-places',
          controlKind: 'context-places',
          timeBehavior: 'all-times',
        },
      ],
    },
    'detail-network': {
      slotId: 'detail-network',
      label: 'Historical detail',
      description: 'Year-filtered roads, rivers, borders, and towns from OpenHistoricalMap.',
      timeBehavior: 'follows-year',
      icon: 'route',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['live:openhistoricalmap', 'ohm-offline'],
      libraryPack: {
        id: 'ohm-offline',
        label: 'OpenHistoricalMap (offline)',
        actionLabel: 'Open in Library',
        note: 'Download offline OpenHistoricalMap tiles to browse historical roads and towns without internet.',
      },
      bindings: [
        {
          id: 'live:openhistoricalmap',
          label: 'Live historical detail',
          registryLayerId: 'live:openhistoricalmap',
          controlKind: 'live-detail',
          timeBehavior: 'follows-year',
          optionalPackId: 'ohm-offline',
          optionalPackLabel: 'OpenHistoricalMap (offline)',
          optionalPackAction: 'Open in Library',
          optionalPackNote: 'Historical borders, roads, rivers and towns available offline.',
        },
      ],
    },
    traces: {
      slotId: 'traces',
      label: 'Archaeological finds',
      description: 'Dated radiocarbon samples shown as soft areas. Coverage is uneven, strongest in Europe.',
      timeBehavior: 'all-times',
      icon: 'pickaxe',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['activity'],
      worldLayerIds: ['activity'],
      bindings: [
        {
          id: 'activity',
          label: 'Archaeological finds',
          description: 'Coverage is uneven, strongest in Europe.',
          worldLayerId: 'activity',
          controlKind: 'world-layer',
          timeBehavior: 'all-times',
          supportsOpacity: true,
          supportsBlend: true,
        },
      ],
    },
    'reference-frame': {
      slotId: 'reference-frame',
      label: 'Today’s borders',
      description: 'Present-day national lines, not historical realms.',
      timeBehavior: 'today-reference',
      icon: 'square-dashed',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['reference:modern-borders'],
      bindings: [
        {
          id: 'reference:modern-borders',
          label: 'Today’s borders',
          description: 'Present-day national lines, not historical realms.',
          registryLayerId: 'reference:modern-borders',
          controlKind: 'modern-borders',
          timeBehavior: 'today-reference',
        },
      ],
    },
    relief: {
      slotId: 'relief',
      label: '3D terrain and hillshade',
      description: 'Mountain and valley relief powered by Mapterhorn elevation data.',
      timeBehavior: 'today-reference',
      icon: 'mountain',
      primaryTab: 'base-relief',
      showInOverview: false,
      layerIds: ['mapterhorn-terrain'],
      libraryPack: {
        id: 'world-terrain-relief',
        label: 'World terrain relief',
        actionLabel: 'Open in Library',
        note: 'Offline mountain shading in Compact or Default zoom tiers.',
      },
      bindings: [
        {
          id: 'mapterhorn-terrain',
          label: '3D elevation and hillshade',
          controlKind: 'terrain',
          timeBehavior: 'today-reference',
          supportsOpacity: true,
          optionalPackId: 'world-terrain-relief',
          optionalPackLabel: 'World terrain relief',
        },
      ],
    },
    imagery: {
      slotId: 'imagery',
      label: 'Satellite and raster imagery',
      description: 'Present-day satellite earth and fixed-date global raster layers.',
      timeBehavior: 'today-reference',
      icon: 'satellite',
      primaryTab: 'base-relief',
      showInOverview: false,
      layerIds: ['nasa-blue-marble-relief', 'nasa-blue-marble'],
      bindings: [
        {
          id: 'nasa-blue-marble-relief',
          label: 'Satellite imagery',
          controlKind: 'imagery',
          timeBehavior: 'today-reference',
          supportsOpacity: true,
        },
      ],
    },
    craft: {
      slotId: 'craft',
      label: 'Engraved atlas details',
      description: 'Copperplate laid water lines, coastal ripples, period sea decals, ocean graticule, and map art.',
      timeBehavior: 'all-times',
      icon: 'pen-line',
      primaryTab: 'base-relief',
      showInOverview: false,
      layerIds: [
        'world:atlas-craft:water-lines',
        'world:atlas-craft:coastal-ripples',
        'world:atlas-craft:decals',
        'world:atlas-craft:graticule',
        'world:map-art',
      ],
      bindings: [
        {
          id: 'world:map-art',
          label: 'Engraved map art',
          registryLayerId: 'world:map-art',
          controlKind: 'craft',
          timeBehavior: 'all-times',
        },
      ],
    },
  },
  craftCapabilities: {
    waterLines: true,
    coastalRipples: true,
    periodShips: true,
    graticule: true,
    compassRose: true,
  },
  stylePresets: [
    {
      id: 'parchment',
      label: 'Parchment',
      description: 'Warm old-book cream and sepia, like an atlas plate.',
      basemapId: 'parchment',
      swatches: ['#ccd8cf', '#f1e7ca', '#95421d'],
    },
    {
      id: 'daylight',
      label: 'Daylight',
      description: 'Soft blue water and pale land for bright rooms.',
      basemapId: 'daylight',
      swatches: ['#b3d1de', '#e9ecdf', '#0e7490'],
    },
    {
      id: 'midnight',
      label: 'Midnight',
      description: 'Deep, dark ground that lets the historical layers glow.',
      basemapId: 'midnight',
      swatches: ['#0a1417', '#1d2a29', '#d47a52'],
    },
  ],
}

export const EARTH_WORLD_SUMMARY: WorldSummary = {
  worldId: EARTH_SURFACE_MANIFEST.worldId,
  title: EARTH_SURFACE_MANIFEST.title,
  surfaces: [
    {
      worldId: EARTH_SURFACE_MANIFEST.worldId,
      surfaceId: EARTH_SURFACE_MANIFEST.surfaceId,
      title: EARTH_SURFACE_MANIFEST.title,
      subtitle: EARTH_SURFACE_MANIFEST.subtitle,
      kind: EARTH_SURFACE_MANIFEST.kind,
    },
  ],
}

// ---- Declarative slot & capability resolvers ----------------------------------------------

export function surfaceSupportsSlot(
  manifest: SurfaceManifest,
  slotId: SemanticLayerSlotId,
): boolean {
  return Boolean(manifest.slots[slotId])
}

export function resolveSurfaceSlots(
  manifest: SurfaceManifest,
): readonly SurfaceLayerSlotDescriptor[] {
  const resolved: SurfaceLayerSlotDescriptor[] = []
  for (const slotId of SEMANTIC_LAYER_SLOT_ORDER) {
    const descriptor = manifest.slots[slotId]
    if (descriptor) resolved.push(descriptor)
  }
  return resolved
}

export function resolveOverviewSlots(
  manifest: SurfaceManifest,
): readonly SurfaceLayerSlotDescriptor[] {
  return resolveSurfaceSlots(manifest).filter(
    (slot) => slot.showInOverview === true || (slot.showInOverview !== false && slot.primaryTab === 'overview'),
  )
}

export function resolveMixerWorldLayers(
  manifest: SurfaceManifest,
): readonly WorldLayerId[] {
  const ordered: WorldLayerId[] = []
  const seen = new Set<WorldLayerId>()
  for (const slot of resolveSurfaceSlots(manifest)) {
    for (const binding of slot.bindings) {
      if (!binding.worldLayerId || !binding.supportsOpacity || seen.has(binding.worldLayerId)) continue
      seen.add(binding.worldLayerId)
      ordered.push(binding.worldLayerId)
    }
  }
  return ordered
}

export function resolveCraftSettingKeys(
  manifest: SurfaceManifest,
): readonly SurfaceCraftSettingKey[] {
  const capabilities = manifest.craftCapabilities
  const keys: SurfaceCraftSettingKey[] = []
  if (capabilities.waterLines) keys.push('waterLines')
  if (capabilities.coastalRipples) keys.push('coastalRipples')
  if (capabilities.periodShips || capabilities.compassRose) keys.push('decals')
  if (capabilities.graticule) keys.push('graticule')
  return keys
}

export function surfaceHasAnyCraft(manifest: SurfaceManifest): boolean {
  return resolveCraftSettingKeys(manifest).length > 0 || surfaceSupportsSlot(manifest, 'craft')
}

export function craftCapabilityLabel(
  key: SurfaceCraftSettingKey,
  capabilities: SurfaceCraftCapabilities,
): string {
  if (key === 'waterLines') return 'Laid water lines'
  if (key === 'coastalRipples') return 'Coastal ripples'
  if (key === 'graticule') return 'Ocean graticule'
  if (capabilities.periodShips && capabilities.compassRose) return 'Sea decals & compass'
  if (capabilities.periodShips) return 'Period sea vessels'
  return 'Compass rose'
}

export function craftCapabilityDescription(
  key: SurfaceCraftSettingKey,
  capabilities: SurfaceCraftCapabilities,
): string {
  if (key === 'waterLines') return 'Engraved horizontal laid lines across open sea.'
  if (key === 'coastalRipples') return 'Concentric copperplate waterlines etched along coastlines.'
  if (key === 'graticule') return 'Subtle 15° latitude, longitude, Equator and Tropic hairlines over water.'
  if (capabilities.periodShips && capabilities.compassRose) {
    return 'Period ships and a compass rose in open sea, never over places or names.'
  }
  if (capabilities.periodShips) return 'Period ships placed in open water, never over places or names.'
  return 'A subtle engraved compass rose in open water.'
}

// Deduplicates world summaries and drops any malformed non-Earth world with zero surfaces.
export function filterVisibleWorlds<T extends WorldSummary>(
  worlds: readonly T[] = [],
): readonly T[] {
  const seen = new Set<string>()
  const visible: T[] = []
  for (const world of worlds) {
    if (!world || typeof world.worldId !== 'string' || !world.worldId.trim()) continue
    if (seen.has(world.worldId)) continue
    if (world.worldId !== 'earth' && (!Array.isArray(world.surfaces) || world.surfaces.length === 0)) continue
    seen.add(world.worldId)
    visible.push(world)
  }
  return visible
}

// The world/surface switcher renders ONLY when at least one genuinely installed non-Earth
// world or extra surface exists, keeping the default single-Earth atlas completely free of
// world dropdowns, surface pills, or showcase teasers.
export function shouldShowWorldSurfaceSwitcher(
  availableWorlds: readonly WorldSummary[] = [],
  availableSurfaces: readonly SurfaceSummary[] = [],
): boolean {
  const distinctWorlds = filterVisibleWorlds(availableWorlds)
  if (distinctWorlds.length > 1) return true
  if (distinctWorlds.length === 1) {
    const surfaceIds = new Set(distinctWorlds[0].surfaces.map((surface) => surface.surfaceId))
    if (surfaceIds.size > 1) return true
  }
  const extraSurfaceIds = new Set(availableSurfaces.map((surface) => `${surface.worldId}:${surface.surfaceId}`))
  if (extraSurfaceIds.size > 1) return true
  return false
}

// Lineage's world switcher renders ONLY when at least one installed non-Earth world carries
// actual lineage data alongside Earth.
export function shouldShowLineageWorldSwitcher(
  worlds: readonly { worldId: string; installed?: boolean; hasLineageData?: boolean }[] = [],
): boolean {
  const installedNonEarth = new Set<string>()
  for (const world of worlds) {
    if (!world || world.worldId === 'earth') continue
    if (world.installed !== false && world.hasLineageData !== false) {
      installedNonEarth.add(world.worldId)
    }
  }
  return installedNonEarth.size > 0
}
