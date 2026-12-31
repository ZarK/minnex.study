// Declarative SurfaceManifest, semantic layer slot filtering, 4-tab Map Studio presets,
// keyboard tab navigation, mixer state round-trip, compare controls, and Calm Atlas UI contracts.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(resolveTsExtensionsLoader)}`, import.meta.url)

const {
  EARTH_SURFACE_MANIFEST,
  EARTH_WORLD_SUMMARY,
  SEMANTIC_LAYER_SLOT_ORDER,
  craftCapabilityDescription,
  craftCapabilityLabel,
  filterVisibleWorlds,
  resolveCraftSettingKeys,
  resolveMixerWorldLayers,
  resolveOverviewSlots,
  resolveSurfaceSlots,
  shouldShowLineageWorldSwitcher,
  shouldShowWorldSurfaceSwitcher,
  surfaceHasAnyCraft,
  surfaceSupportsSlot,
} = await import('../src/domain/surface-manifest.ts')

const {
  ATLAS_CRAFT_LAYER_IDS,
  BOOK_PLACES_LAYER_ID,
  EARTH_LAYER_TO_SEMANTIC_SLOT,
  MAP_ART_LAYER_ID,
  MODERN_BORDERS_LAYER_ID,
  OHM_LAYER_ID,
  TERRAIN_RELIEF_LAYER_ID,
  semanticSlotForLayerId,
} = await import('../src/components/atlas/layer-registry.ts')

const {
  BUILT_IN_PRESETS,
  CALM_ATLAS_STATE,
  DEFAULT_STUDIO_PRESET,
  LAYER_BLEND_MODES,
  MAP_STUDIO_TABS,
  filterPresetsForSurface,
  isDefaultStudioState,
  nextStudioTabId,
  normalizedBlend,
  presetMatchesState,
} = await import('../src/components/atlas/world/layer-studio.ts')

const {
  WORLD_LAYER_OPACITY_BINDINGS,
  bindingOpacity,
  formatStrengthPercent,
  isLayerWashLabelHidden,
} = await import('../src/components/atlas/world/world-layer-opacity.ts')

const readSrc = (relativePath) => readFile(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

// ---- Mock non-Earth surfaces for world-agnostic slot & capability verification ----------

const MARS_SURFACE_MANIFEST = {
  worldId: 'mars',
  surfaceId: 'mars-globe',
  title: 'Mars',
  subtitle: 'Areographic planetary globe',
  kind: 'globe',
  slots: {
    sites: {
      slotId: 'sites',
      label: 'Landing sites and craters',
      description: 'Named basins, ridges, and robotic landers.',
      timeBehavior: 'all-times',
      icon: 'landmark',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['mars:sites'],
      bindings: [
        {
          id: 'mars:sites',
          label: 'Landing sites and craters',
          controlKind: 'world-layer',
          timeBehavior: 'all-times',
        },
      ],
    },
    relief: {
      slotId: 'relief',
      label: 'MOLA topography',
      description: 'Orbital laser altimetry hillshading.',
      timeBehavior: 'all-times',
      icon: 'mountain',
      primaryTab: 'base-relief',
      showInOverview: false,
      layerIds: ['mars:mola-dem'],
      bindings: [
        {
          id: 'mars:mola-dem',
          label: 'MOLA topography',
          controlKind: 'terrain',
          timeBehavior: 'all-times',
          supportsOpacity: true,
        },
      ],
    },
    imagery: {
      slotId: 'imagery',
      label: 'Viking mosaic',
      description: 'Global orbital imagery mosaic.',
      timeBehavior: 'all-times',
      icon: 'satellite',
      primaryTab: 'base-relief',
      showInOverview: false,
      layerIds: ['mars:viking-mosaic'],
      bindings: [
        {
          id: 'mars:viking-mosaic',
          label: 'Viking mosaic',
          controlKind: 'imagery',
          timeBehavior: 'all-times',
          supportsOpacity: true,
        },
      ],
    },
  },
  craftCapabilities: {
    waterLines: false,
    coastalRipples: false,
    periodShips: false,
    graticule: true,
    compassRose: false,
  },
  stylePresets: [
    { id: 'ochre', label: 'Ochre plate', description: 'Warm basalt and rust tones.', swatches: ['#5b2c1f', '#b4623d', '#e4c2a1'] },
  ],
}

const STATION_STRUCTURE_MANIFEST = {
  worldId: 'orbital-station',
  surfaceId: 'station-deck-1',
  title: 'Orbital Station Deck 1',
  kind: 'structure',
  slots: {
    sites: {
      slotId: 'sites',
      label: 'Rooms and bays',
      description: 'Command rooms, docking bays, and reactor chambers.',
      timeBehavior: 'all-times',
      icon: 'landmark',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['station:rooms'],
      bindings: [
        { id: 'station:rooms', label: 'Rooms and bays', controlKind: 'world-layer', timeBehavior: 'all-times' },
      ],
    },
    'detail-network': {
      slotId: 'detail-network',
      label: 'Corridors and turbolifts',
      description: 'Deck transit network.',
      timeBehavior: 'all-times',
      icon: 'route',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['station:corridors'],
      bindings: [
        { id: 'station:corridors', label: 'Corridors and turbolifts', controlKind: 'live-detail', timeBehavior: 'all-times' },
      ],
    },
    'reference-frame': {
      slotId: 'reference-frame',
      label: 'Sector grid',
      description: 'Polar deck reference frame.',
      timeBehavior: 'all-times',
      icon: 'square-dashed',
      primaryTab: 'overview',
      showInOverview: true,
      layerIds: ['station:grid'],
      bindings: [
        { id: 'station:grid', label: 'Sector grid', controlKind: 'modern-borders', timeBehavior: 'all-times' },
      ],
    },
  },
  craftCapabilities: {},
  stylePresets: [
    { id: 'blueprint', label: 'Schematic', description: 'Clean deck blueprint.' },
  ],
}

test('EARTH_SURFACE_MANIFEST maps Earth semantic slots cleanly while omitting retired living-landscapes environment slot', () => {
  assert.equal(EARTH_SURFACE_MANIFEST.worldId, 'earth')
  assert.equal(EARTH_SURFACE_MANIFEST.surfaceId, 'earth-globe')
  assert.equal(EARTH_SURFACE_MANIFEST.kind, 'globe')
  assert.equal(SEMANTIC_LAYER_SLOT_ORDER.length, 10)

  const slots = resolveSurfaceSlots(EARTH_SURFACE_MANIFEST)
  assert.deepEqual(
    slots.map((slot) => slot.slotId),
    SEMANTIC_LAYER_SLOT_ORDER.filter((slotId) => slotId !== 'environment'),
  )
  assert.equal(surfaceSupportsSlot(EARTH_SURFACE_MANIFEST, 'environment'), false)

  assert.equal(semanticSlotForLayerId('territories', EARTH_SURFACE_MANIFEST), 'polities')
  assert.equal(semanticSlotForLayerId('settlements', EARTH_SURFACE_MANIFEST), 'settlements')
  assert.equal(semanticSlotForLayerId('landmarks', EARTH_SURFACE_MANIFEST), 'sites')
  assert.equal(semanticSlotForLayerId(BOOK_PLACES_LAYER_ID, EARTH_SURFACE_MANIFEST), 'sites')
  assert.equal(semanticSlotForLayerId(OHM_LAYER_ID, EARTH_SURFACE_MANIFEST), 'detail-network')
  assert.equal(semanticSlotForLayerId('ohm-offline', EARTH_SURFACE_MANIFEST), 'detail-network')
  assert.equal(semanticSlotForLayerId('landuse', EARTH_SURFACE_MANIFEST), null)
  assert.equal(semanticSlotForLayerId('periodlanduse', EARTH_SURFACE_MANIFEST), null)
  assert.equal(semanticSlotForLayerId('biomes', EARTH_SURFACE_MANIFEST), null)
  assert.equal(semanticSlotForLayerId('activity', EARTH_SURFACE_MANIFEST), 'traces')
  assert.equal(semanticSlotForLayerId(MODERN_BORDERS_LAYER_ID, EARTH_SURFACE_MANIFEST), 'reference-frame')
  assert.equal(semanticSlotForLayerId(TERRAIN_RELIEF_LAYER_ID, EARTH_SURFACE_MANIFEST), 'relief')
  assert.equal(semanticSlotForLayerId('nasa-blue-marble-relief', EARTH_SURFACE_MANIFEST), 'imagery')
  assert.equal(semanticSlotForLayerId(MAP_ART_LAYER_ID, EARTH_SURFACE_MANIFEST), 'craft')
  assert.equal(semanticSlotForLayerId(ATLAS_CRAFT_LAYER_IDS.waterLines, EARTH_SURFACE_MANIFEST), 'craft')
  assert.equal(EARTH_LAYER_TO_SEMANTIC_SLOT.territories, 'polities')

  assert.deepEqual(resolveCraftSettingKeys(EARTH_SURFACE_MANIFEST), ['waterLines', 'coastalRipples', 'decals', 'graticule'])
  assert.equal(surfaceHasAnyCraft(EARTH_SURFACE_MANIFEST), true)
})

test('non-Earth surfaces omit unsupported semantic slots, craft capabilities, and presets automatically', () => {
  // Mars globe: omits polities, settlements, traces, environment, reference-frame, waterLines, coastalRipples, periodShips.
  assert.equal(surfaceSupportsSlot(MARS_SURFACE_MANIFEST, 'polities'), false)
  assert.equal(surfaceSupportsSlot(MARS_SURFACE_MANIFEST, 'traces'), false)
  assert.equal(surfaceSupportsSlot(MARS_SURFACE_MANIFEST, 'relief'), true)
  assert.equal(surfaceSupportsSlot(MARS_SURFACE_MANIFEST, 'imagery'), true)
  assert.deepEqual(resolveOverviewSlots(MARS_SURFACE_MANIFEST).map((slot) => slot.slotId), ['sites'])
  assert.deepEqual(resolveCraftSettingKeys(MARS_SURFACE_MANIFEST), ['graticule'])
  assert.equal(surfaceHasAnyCraft(MARS_SURFACE_MANIFEST), true)
  assert.equal(semanticSlotForLayerId('territories', MARS_SURFACE_MANIFEST), null)
  assert.equal(semanticSlotForLayerId('mars:sites', MARS_SURFACE_MANIFEST), 'sites')

  // Mars keeps Terrain preset (has relief) but omits Scholarly (no traces/polities).
  const marsPresetIds = filterPresetsForSurface(BUILT_IN_PRESETS, MARS_SURFACE_MANIFEST).map((preset) => preset.id)
  assert.equal(marsPresetIds.includes('terrain'), true)
  assert.equal(marsPresetIds.includes('scholarly'), false)

  // Structure deck plan: omits relief, imagery, and every craft capability.
  assert.deepEqual(
    resolveOverviewSlots(STATION_STRUCTURE_MANIFEST).map((slot) => slot.slotId),
    ['sites', 'detail-network', 'reference-frame'],
  )
  assert.deepEqual(resolveCraftSettingKeys(STATION_STRUCTURE_MANIFEST), [])
  assert.equal(surfaceHasAnyCraft(STATION_STRUCTURE_MANIFEST), false)

  // Structure deck plan omits both Scholarly and Terrain presets, while preserving user presets.
  const userPreset = { id: 'user-deck', label: 'Deck view', builtIn: false, state: CALM_ATLAS_STATE }
  const stationPresetIds = filterPresetsForSurface([...BUILT_IN_PRESETS, userPreset], STATION_STRUCTURE_MANIFEST).map((preset) => preset.id)
  assert.equal(stationPresetIds.includes('scholarly'), false)
  assert.equal(stationPresetIds.includes('terrain'), false)
  assert.equal(stationPresetIds.includes('user-deck'), true)

  // Craft labels adapt cleanly when only compassRose or only periodShips is declared.
  assert.equal(craftCapabilityLabel('decals', { periodShips: true, compassRose: true }), 'Sea decals & compass')
  assert.equal(craftCapabilityLabel('decals', { periodShips: false, compassRose: true }), 'Compass rose')
  assert.equal(craftCapabilityLabel('decals', { periodShips: true, compassRose: false }), 'Period sea vessels')
  assert.match(craftCapabilityDescription('decals', { compassRose: true }), /compass rose/i)
})

test('world/surface switcher stays hidden on single-Earth view and appears only when multiple worlds or surfaces exist', () => {
  assert.equal(shouldShowWorldSurfaceSwitcher([], []), false)
  assert.equal(shouldShowWorldSurfaceSwitcher([EARTH_WORLD_SUMMARY], []), false)
  assert.equal(shouldShowWorldSurfaceSwitcher([EARTH_WORLD_SUMMARY, EARTH_WORLD_SUMMARY], []), false)
  assert.equal(shouldShowWorldSurfaceSwitcher([EARTH_WORLD_SUMMARY, { worldId: 'empty', title: 'Empty', surfaces: [] }], []), false)
  assert.equal(shouldShowWorldSurfaceSwitcher([], EARTH_WORLD_SUMMARY.surfaces), false)
  assert.equal(filterVisibleWorlds([EARTH_WORLD_SUMMARY, { worldId: 'empty', title: 'Empty', surfaces: [] }]).length, 1)

  // Lineage world switcher stays hidden until an installed non-Earth world carries lineage data.
  assert.equal(shouldShowLineageWorldSwitcher([{ worldId: 'earth', installed: true, hasLineageData: true }]), false)
  assert.equal(shouldShowLineageWorldSwitcher([
    { worldId: 'earth', installed: true, hasLineageData: true },
    { worldId: 'oz', installed: false, hasLineageData: true },
  ]), false)
  assert.equal(shouldShowLineageWorldSwitcher([
    { worldId: 'earth', installed: true, hasLineageData: true },
    { worldId: 'oz', installed: true, hasLineageData: false },
  ]), false)
  assert.equal(shouldShowLineageWorldSwitcher([
    { worldId: 'earth', installed: true, hasLineageData: true },
    { worldId: 'oz', installed: true, hasLineageData: true },
  ]), true)

  const multiWorld = [
    EARTH_WORLD_SUMMARY,
    { worldId: 'mars', title: 'Mars', surfaces: [{ worldId: 'mars', surfaceId: 'mars-globe', title: 'Mars', kind: 'globe' }] },
  ]
  assert.equal(shouldShowWorldSurfaceSwitcher(multiWorld, []), true)

  const multiSurfaceWorld = [
    {
      worldId: 'star-system',
      title: 'Star System',
      surfaces: [
        { worldId: 'star-system', surfaceId: 'galaxy', title: 'Sector chart', kind: 'celestial-overview' },
        { worldId: 'star-system', surfaceId: 'station-deck-1', title: 'Deck 1', kind: 'structure' },
      ],
    },
  ]
  assert.equal(shouldShowWorldSurfaceSwitcher(multiSurfaceWorld, []), true)
  assert.equal(shouldShowWorldSurfaceSwitcher([], multiSurfaceWorld[0].surfaces), true)
})

test('built-in Map Studio presets are distinct, apply cleanly, and reset restores default state', () => {
  assert.deepEqual(
    BUILT_IN_PRESETS.map((preset) => preset.label),
    ['Parchment', 'Scholarly', 'Clean', 'Terrain'],
  )
  assert.equal(DEFAULT_STUDIO_PRESET.id, 'calm-atlas')
  assert.equal(isDefaultStudioState(CALM_ATLAS_STATE), true)

  for (const preset of BUILT_IN_PRESETS) {
    assert.equal(presetMatchesState(preset, preset.state), true, `${preset.label} matches its own state`)
    for (const other of BUILT_IN_PRESETS) {
      if (other.id === preset.id) continue
      assert.equal(presetMatchesState(other, preset.state), false, `${other.label} does not collide with ${preset.label}`)
    }
  }

  const scholarly = BUILT_IN_PRESETS.find((preset) => preset.id === 'scholarly')
  const terrain = BUILT_IN_PRESETS.find((preset) => preset.id === 'terrain')
  assert.equal(isDefaultStudioState(scholarly.state), false)
  assert.equal(isDefaultStudioState(terrain.state), false)
  assert.equal(scholarly.state.visibility.activity, true)
  assert.equal(terrain.state.terrainOn, true)
  assert.ok((terrain.state.terrainStrength ?? 0) > (CALM_ATLAS_STATE.terrainStrength ?? 0))
  assert.ok((terrain.state.terrainExaggeration ?? 0) > (CALM_ATLAS_STATE.terrainExaggeration ?? 0))
})

test('Map Studio 4-tab keyboard navigation supports ArrowRight, ArrowLeft, Home, and End with wrap-around', () => {
  assert.deepEqual(
    MAP_STUDIO_TABS.map((tab) => [tab.id, tab.label]),
    [
      ['overview', 'Overview'],
      ['base-relief', 'Base & relief'],
      ['mix-compare', 'Mix & compare'],
      ['sources-offline', 'Sources & offline'],
    ],
  )
  assert.equal(nextStudioTabId('overview', 'ArrowRight'), 'base-relief')
  assert.equal(nextStudioTabId('base-relief', 'ArrowRight'), 'mix-compare')
  assert.equal(nextStudioTabId('mix-compare', 'ArrowRight'), 'sources-offline')
  assert.equal(nextStudioTabId('sources-offline', 'ArrowRight'), 'overview')

  assert.equal(nextStudioTabId('overview', 'ArrowLeft'), 'sources-offline')
  assert.equal(nextStudioTabId('sources-offline', 'ArrowLeft'), 'mix-compare')
  assert.equal(nextStudioTabId('mix-compare', 'ArrowLeft'), 'base-relief')
  assert.equal(nextStudioTabId('base-relief', 'ArrowLeft'), 'overview')

  assert.equal(nextStudioTabId('mix-compare', 'Home'), 'overview')
  assert.equal(nextStudioTabId('overview', 'End'), 'sources-offline')
  assert.equal(nextStudioTabId('overview', 'Tab'), null)
  assert.equal(nextStudioTabId('overview', 'Escape'), null)
})

test('mixer layers, opacity formatting, label ink floor, and blend recipes round-trip cleanly', () => {
  const mixerLayers = resolveMixerWorldLayers(EARTH_SURFACE_MANIFEST)
  assert.deepEqual(mixerLayers, ['territories', 'settlements', 'landmarks', 'activity'])

  assert.equal(formatStrengthPercent(0), '0%')
  assert.equal(formatStrengthPercent(0.5), '50%')
  assert.equal(formatStrengthPercent(1), '100%')
  assert.equal(formatStrengthPercent(1.4), '100%')
  assert.equal(formatStrengthPercent(-0.2), '0%')

  assert.equal(isLayerWashLabelHidden(0), true)
  assert.equal(isLayerWashLabelHidden(0.05), true)
  assert.equal(isLayerWashLabelHidden(0.06), false)
  assert.equal(isLayerWashLabelHidden(1), false)

  for (const mode of LAYER_BLEND_MODES) {
    assert.equal(normalizedBlend(mode.id), mode.id)
    const territoryFill = WORLD_LAYER_OPACITY_BINDINGS.territories.find((entry) => entry.layerId === 'territories-fill')
    const painted = bindingOpacity(territoryFill, 0.5, mode.id)
    assert.ok(Array.isArray(painted), `${mode.id} produces a valid MapLibre zoom expression`)
  }
})

test('Map Studio UI surfaces adhere to Calm Atlas tokens, 4-tab accessibility, compare wiring, and zero raw external links', async () => {
  const [popover, studio, layerControls, bgControls, workspace] = await Promise.all([
    readSrc('components/atlas/world/LayersPopover.tsx'),
    readSrc('components/atlas/world/MapStudio.tsx'),
    readSrc('components/atlas/world/WorldLayerControls.tsx'),
    readSrc('components/atlas/world/WorldBackgroundControls.tsx'),
    readSrc('screens/AtlasWorkspace.tsx'),
  ])

  // Wider desktop Map Studio (35rem / 560px) and responsive mobile sheet.
  assert.match(popover, /w-\[min\(35rem,calc\(100vw-1\.5rem\)\)\]/)
  assert.match(popover, /@container/)
  assert.match(popover, /data-map-studio-panel="true"/)
  assert.match(popover, /motion-reduce:animate-none/)

  // 4-tab ARIA tablist (2x2 grid on narrow phones, single row on wide) + panels + conditional switcher + presets + Reset.
  assert.match(studio, /role="tablist"/)
  assert.match(studio, /grid-cols-2[\s\S]*@\[28rem\]:flex/)
  assert.match(studio, /role="tab"/)
  assert.match(studio, /role="tabpanel"/)
  assert.match(studio, /nextStudioTabId\(currentId, event\.key\)/)
  assert.match(studio, /shouldShowWorldSurfaceSwitcher\(availableWorlds, availableSurfaces\)/)
  assert.match(studio, /filterPresetsForSurface\(presets, surfaceManifest\)/)
  assert.match(studio, /<LayerMixerSection/)
  assert.match(studio, /<MapCompareSection/)
  assert.match(studio, /<SavedOfflineAreasSection/)
  assert.match(studio, /heading="Inactive layers"/)
  assert.match(studio, /heading="Sources & citations"/)
  assert.match(studio, /world-terrain-relief-low/)
  assert.match(studio, /ohm-boundaries/)
  assert.match(studio, /ohm-offline/)
  assert.match(studio, /<SourcePreviewLink\b/)

  // 2-column responsive semantic card grid in Overview + TimeBadge chips.
  assert.match(layerControls, /grid-cols-1 gap-2\.5 @\[30rem\]:grid-cols-2/)
  assert.match(layerControls, /<TimeBadge\b/)
  assert.match(layerControls, /resolveOverviewSlots\(surfaceManifest\)/)
  assert.match(layerControls, /resolveCraftSettingKeys\(/)

  // Split & Crossfade compare controls wired to WorldMapCompare selection shape.
  assert.match(bgControls, /\{ value: 'swipe', label: 'Split' \}/)
  assert.match(bgControls, /\{ value: 'crossfade', label: 'Crossfade' \}/)
  assert.match(bgControls, /Compare two map views/)

  // AtlasWorkspace wires EARTH_SURFACE_MANIFEST and MapStudio cleanly.
  assert.match(workspace, /import \{ EARTH_SURFACE_MANIFEST \} from '\.\.\/domain\/surface-manifest'/)
  assert.match(workspace, /<MapStudio\b/)
  assert.match(workspace, /surfaceManifest=\{EARTH_SURFACE_MANIFEST\}/)
  assert.match(workspace, /onResetToDefaults=\{handleResetStudioDefaults\}/)

  // Calm Atlas discipline: zero raw zinc/slate/indigo/gray classes, zero ALL-CAPS eyebrows, zero raw target="_blank".
  for (const [name, content] of [
    ['LayersPopover.tsx', popover],
    ['MapStudio.tsx', studio],
    ['WorldLayerControls.tsx', layerControls],
    ['WorldBackgroundControls.tsx', bgControls],
  ]) {
    assert.doesNotMatch(content, /\b(?:bg|text|border|ring|fill|stroke)-(?:zinc|slate|indigo|gray)-\d+/, `${name} avoids raw palette utilities`)
    assert.doesNotMatch(content, /\buppercase\b/, `${name} avoids ALL-CAPS eyebrows`)
    assert.doesNotMatch(content, /target\s*=\s*["']_blank["']/, `${name} routes external links through SourcePreviewLink`)
  }
})
