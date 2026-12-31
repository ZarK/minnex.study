// Explicit contract and behavioral tests for Minnex Study's fresh-install defaults:
// - Recommended 5 non-corpus World Atlas packs aligned across starter collections and catalog
// - Parchment light app theme default (theme.ts + pre-paint public/theme-boot.js) that honors
//   existing saved preferences and persists switching to dark or system cleanly
// - Exact Parchment Atlas view defaults (basemap, craft, visibility, strengths, blends,
//   terrain opacity 0.62 and exaggeration 1.36, book places off) and preset application wiring.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'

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
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { releaseResourceCatalog } = await import('../server/resource-catalog.mjs')
const { DEFAULT_ATLAS_PACK_IDS, STARTER_COLLECTIONS, summarizeStarterCollection } = await import('../src/resources/settings-api.ts')
const { DEFAULT_WORLD_BASEMAP_ID } = await import('../src/components/atlas/world/basemap-styles.ts')
const { DEFAULT_ATLAS_CRAFT_SETTINGS } = await import('../src/components/atlas/world/atlas-craft-overlays.ts')
const { DEFAULT_WORLD_LAYER_STRENGTHS } = await import('../src/domain/world-atlas.ts')
const {
  DEFAULT_BACKGROUND_MAP_SELECTION,
  DEFAULT_TERRAIN_OPACITY,
  DEFAULT_TERRAIN_SOURCE_ID,
} = await import('../src/domain/background-maps.ts')
const {
  BUILT_IN_PRESETS,
  CALM_ATLAS_STATE,
  DEFAULT_WORLD_LAYER_BLENDS,
  DEFAULT_WORLD_LAYER_CHOICES,
  presetMatchesState,
} = await import('../src/components/atlas/world/layer-studio.ts')
const {
  DEFAULT_THEME_PREFERENCE,
  readStoredThemePreference,
  resolveThemePreference,
  setThemePreference,
  themePreference,
  resolvedTheme,
} = await import('../src/components/theme.ts')
const { preferences, syncPreferenceValues } = await import('../src/preferences.ts')

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

const EXPECTED_NINE_ATLAS_PACKS = [
  'world-history-atlas',
  'wikidata-realms',
  'world-settlements',
  'lineage',
  'world-landmarks',
  'world-atlas-index',
  'historical-map',
  'world-terrain-relief',
  'world-settlement-art',
]

const EXPECTED_STARTER_BOOKS = [
  'ebible-engbsb',
  'ebible-eng-kjv',
  'bible-evidence',
  'arrian-anabasis-of-alexander',
  'beowulf',
  'beowulf-ang',
  'eiriks-saga-rauda',
  'eiriks-saga-rauda-nob',
  'eiriks-saga-rauda-non',
  'travels-of-marco-polo-yule',
  'three-musketeers',
]

test('recommended starter collection and catalog starter set align on the exact 9 non-corpus Atlas packs + 11 book/evidence packs', () => {
  assert.deepEqual([...DEFAULT_ATLAS_PACK_IDS], EXPECTED_NINE_ATLAS_PACKS)

  const recommended = STARTER_COLLECTIONS.find((collection) => collection.id === 'reader-and-atlas')
  assert.ok(recommended)
  assert.equal(recommended.badge, 'Recommended')
  assert.deepEqual(
    [...recommended.resourceIds],
    [...EXPECTED_NINE_ATLAS_PACKS, ...EXPECTED_STARTER_BOOKS],
  )

  const catalogEntries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, delivery: resource.delivery ?? 'download' },
    state: { resourceId: resource.id, status: 'available', activeVersion: null, progress: null, failure: null, updateComparison: null },
  }))
  const summary = summarizeStarterCollection(recommended, catalogEntries)
  assert.equal(summary.entries.length, EXPECTED_NINE_ATLAS_PACKS.length + EXPECTED_STARTER_BOOKS.length)
  assert.deepEqual(
    summary.entries.map((entry) => entry.resource.id),
    [...EXPECTED_NINE_ATLAS_PACKS, ...EXPECTED_STARTER_BOOKS],
  )

  // Every non-corpus starter resource in releaseResourceCatalog matches the exact 9 Atlas packs
  // (excluding companion odyssey-annotations which auto-fetches with odyssey-editions).
  const starterMapPacks = releaseResourceCatalog
    .filter((resource) => resource.starter && resource.kind === 'map')
    .map((resource) => resource.id)
    .sort()
  assert.deepEqual(starterMapPacks, [...EXPECTED_NINE_ATLAS_PACKS].sort())

  // Combined download of the 9 Atlas packs (6 vector/reference packs + prebuilt index + Default z0-z6 terrain relief + city & settlement art) is ~967 MB decimal.
  const atlasPackBytes = EXPECTED_NINE_ATLAS_PACKS.reduce((sum, id) => {
    const resource = releaseResourceCatalog.find((entry) => entry.id === id)
    assert.ok(resource, `missing catalog resource ${id}`)
    return sum + resource.estimatedDownloadBytes
  }, 0)
  assert.ok(atlasPackBytes > 955_000_000 && atlasPackBytes < 995_000_000, `unexpected 9-pack total bytes: ${atlasPackBytes}`)
})

test('fresh-install app theme defaults to Parchment light and respects saved light, dark, and system preferences', () => {
  assert.equal(DEFAULT_THEME_PREFERENCE, 'light')
  assert.equal(readStoredThemePreference(null), 'light')
  assert.equal(readStoredThemePreference(undefined), 'light')
  assert.equal(readStoredThemePreference('invalid'), 'light')
  assert.equal(readStoredThemePreference('light'), 'light')
  assert.equal(readStoredThemePreference('dark'), 'dark')
  assert.equal(readStoredThemePreference('system'), 'system')

  assert.equal(resolveThemePreference('light', false), 'light')
  assert.equal(resolveThemePreference('dark', true), 'dark')
  assert.equal(resolveThemePreference('system', true), 'light')
  assert.equal(resolveThemePreference('system', false), 'dark')

  // Switching theme persists 'dark', 'system', and 'light' explicitly so 'system' never
  // collapses back into the fresh-install 'light' default after reload.
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const store = new Map()
  const dataset = {}
  globalThis.window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  }
  globalThis.document = { documentElement: { dataset } }
  try {
    setThemePreference('dark')
    assert.equal(themePreference(), 'dark')
    assert.equal(resolvedTheme(), 'dark')
    assert.equal(preferences.getItem('minnex-study-theme'), 'dark')
    assert.equal(store.get('minnex-study-theme'), 'dark')
    assert.equal(dataset.theme, 'dark')

    setThemePreference('system')
    assert.equal(themePreference(), 'system')
    assert.equal(preferences.getItem('minnex-study-theme'), 'system')
    assert.equal(store.get('minnex-study-theme'), 'system')

    setThemePreference('light')
    assert.equal(themePreference(), 'light')
    assert.equal(resolvedTheme(), 'light')
    assert.equal(preferences.getItem('minnex-study-theme'), 'light')
    assert.equal(store.get('minnex-study-theme'), 'light')
    assert.equal(dataset.theme, 'light')
  } finally {
    syncPreferenceValues({ 'minnex-study-theme': null, 'memex-study-theme': null })
    globalThis.window = previousWindow
    globalThis.document = previousDocument
  }
})

test('public/theme-boot.js stamps light on fresh installs and honors saved dark, light, system, and legacy preferences', async () => {
  const script = await read('public/theme-boot.js')

  const runBoot = ({ stored = {}, systemPrefersLight = false, throwStorage = false } = {}) => {
    const dataset = {}
    const context = {
      localStorage: {
        getItem(key) {
          if (throwStorage) throw new Error('blocked')
          return Object.prototype.hasOwnProperty.call(stored, key) ? stored[key] : null
        },
      },
      matchMedia: () => ({ matches: systemPrefersLight }),
      document: { documentElement: { dataset } },
      window: { addEventListener: () => {} },
    }
    vm.runInNewContext(script, context)
    return dataset.theme
  }

  // Fresh install defaults to light even when OS is in dark mode.
  assert.equal(runBoot({ stored: {}, systemPrefersLight: false }), 'light')
  assert.equal(runBoot({ stored: {}, systemPrefersLight: true }), 'light')

  // Saved explicit preferences always win.
  assert.equal(runBoot({ stored: { 'minnex-study-theme': 'dark' }, systemPrefersLight: true }), 'dark')
  assert.equal(runBoot({ stored: { 'minnex-study-theme': 'light' }, systemPrefersLight: false }), 'light')
  assert.equal(runBoot({ stored: { 'memex-study-theme': 'dark' }, systemPrefersLight: true }), 'dark')

  // Saved 'system' follows the OS scheme live.
  assert.equal(runBoot({ stored: { 'minnex-study-theme': 'system' }, systemPrefersLight: false }), 'dark')
  assert.equal(runBoot({ stored: { 'minnex-study-theme': 'system' }, systemPrefersLight: true }), 'light')

  // Unavailable localStorage safely keeps the parchment light default.
  assert.equal(runBoot({ throwStorage: true, systemPrefersLight: false }), 'light')
})

test('every Parchment Atlas default value matches the exact verified configuration', async () => {
  assert.equal(DEFAULT_WORLD_BASEMAP_ID, 'parchment')
  assert.deepEqual(DEFAULT_ATLAS_CRAFT_SETTINGS, {
    waterLines: true,
    coastalRipples: true,
    decals: true,
    graticule: true,
  })
  assert.equal(CALM_ATLAS_STATE.contextEnabled, false)

  assert.deepEqual(DEFAULT_WORLD_LAYER_CHOICES, {
    territories: true,
    landuse: false,
    settlements: true,
    landmarks: true,
    activity: false,
  })
  assert.deepEqual(CALM_ATLAS_STATE.visibility, DEFAULT_WORLD_LAYER_CHOICES)

  assert.deepEqual(DEFAULT_WORLD_LAYER_STRENGTHS, {
    territories: 0.5,
    landuse: 0.15,
    settlements: 1,
    activity: 0.45,
    biomes: 0.5,
    periodlanduse: 0.55,
    landmarks: 1,
  })
  assert.deepEqual(CALM_ATLAS_STATE.strengths, DEFAULT_WORLD_LAYER_STRENGTHS)

  assert.deepEqual(DEFAULT_WORLD_LAYER_BLENDS, {
    territories: 'multiply',
    landuse: 'tint',
    settlements: 'tint',
    activity: 'tint',
    landmarks: 'tint',
  })
  assert.deepEqual(CALM_ATLAS_STATE.blends, DEFAULT_WORLD_LAYER_BLENDS)

  assert.equal(DEFAULT_TERRAIN_SOURCE_ID, 'mapterhorn-terrain')
  assert.equal(DEFAULT_TERRAIN_OPACITY, 0.62)
  assert.deepEqual(DEFAULT_BACKGROUND_MAP_SELECTION, {
    foundationId: 'local-atlas',
    terrainEnabled: true,
    terrainExaggeration: 1.36,
    environmentVisibility: {},
    sourceDates: {},
    comparison: null,
  })
  assert.equal(CALM_ATLAS_STATE.terrainOn, true)
  assert.equal(CALM_ATLAS_STATE.satelliteOn, false)
  assert.equal(CALM_ATLAS_STATE.terrainStrength, 0.62)
  assert.equal(CALM_ATLAS_STATE.terrainExaggeration, 1.36)

  const parchmentPreset = BUILT_IN_PRESETS.find((preset) => preset.id === 'calm-atlas')
  assert.ok(parchmentPreset)
  assert.equal(parchmentPreset.label, 'Parchment')
  assert.equal(
    presetMatchesState(parchmentPreset, {
      visibility: DEFAULT_WORLD_LAYER_CHOICES,
      strengths: DEFAULT_WORLD_LAYER_STRENGTHS,
      blends: DEFAULT_WORLD_LAYER_BLENDS,
      contextEnabled: false,
      terrainOn: DEFAULT_BACKGROUND_MAP_SELECTION.terrainEnabled,
      satelliteOn: DEFAULT_BACKGROUND_MAP_SELECTION.foundationId !== 'local-atlas',
      terrainStrength: DEFAULT_TERRAIN_OPACITY,
      terrainExaggeration: DEFAULT_BACKGROUND_MAP_SELECTION.terrainExaggeration,
    }),
    true,
  )

  // Verify AtlasWorkspace, WorldMap, and WorldBackgroundControls wire the exact defaults without stale fallbacks.
  const [atlasWorkspace, worldMap, bgControls] = await Promise.all([
    read('src/screens/AtlasWorkspace.tsx'),
    read('src/components/atlas/world/WorldMap.tsx'),
    read('src/components/atlas/world/WorldBackgroundControls.tsx'),
  ])

  assert.match(atlasWorkspace, /\[DEFAULT_TERRAIN_SOURCE_ID\]: DEFAULT_TERRAIN_OPACITY/)
  assert.match(atlasWorkspace, /useState<Readonly<Record<string, number>>>\(DEFAULT_ATLAS_LAYER_OPACITY\)/)
  assert.match(atlasWorkspace, /useState<Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>>\(DEFAULT_WORLD_LAYER_BLENDS\)/)
  assert.match(atlasWorkspace, /setLayerOpacity\(\{ \.\.\.DEFAULT_ATLAS_LAYER_OPACITY, \.\.\.atlasViewState\.layerOpacity \}\)/)
  assert.match(atlasWorkspace, /\.\.\.DEFAULT_WORLD_LAYER_BLENDS,/)
  assert.match(atlasWorkspace, /if \(preset\.id === 'calm-atlas'\)/)
  assert.match(atlasWorkspace, /setBasemapId\(DEFAULT_WORLD_BASEMAP_ID\)/)

  assert.doesNotMatch(worldMap, /\?\? 0\.68/)
  assert.match(worldMap, /\?\? DEFAULT_TERRAIN_OPACITY/)
  assert.doesNotMatch(bgControls, /\?\? 0\.68/)
  assert.match(bgControls, /\?\? DEFAULT_TERRAIN_OPACITY/)
})
