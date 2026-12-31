// The layer studio's model (src/components/atlas/world/layer-studio.ts): fresh-install
// defaults equal the calm-atlas preset, chip matching is exact, blend recipes are
// deterministic and bounded, and the deep-time predicates keep modern borders honest.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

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
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  BUILT_IN_PRESETS,
  CALM_ATLAS_STATE,
  DEFAULT_WORLD_LAYER_BLENDS,
  DEFAULT_WORLD_LAYER_CHOICES,
  blendLayerColor,
  blendedOpacity,
  inDeepTime,
  modernBordersAllowed,
  normalizedBlend,
  presetMatchesState,
} = await import('../src/components/atlas/world/layer-studio.ts')
const { DEFAULT_WORLD_LAYER_STRENGTHS } = await import('../src/domain/world-atlas.ts')
const { DEFAULT_BACKGROUND_MAP_SELECTION, DEFAULT_TERRAIN_OPACITY } = await import('../src/domain/background-maps.ts')

test('the fresh-install strength, blend, and terrain defaults equal the Parchment (calm-atlas) preset', () => {
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.territories, CALM_ATLAS_STATE.strengths.territories)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.landuse, CALM_ATLAS_STATE.strengths.landuse)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.activity, CALM_ATLAS_STATE.strengths.activity)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.settlements, CALM_ATLAS_STATE.strengths.settlements)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.landmarks, CALM_ATLAS_STATE.strengths.landmarks)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.biomes, CALM_ATLAS_STATE.strengths.biomes)
  assert.equal(DEFAULT_WORLD_LAYER_STRENGTHS.periodlanduse, CALM_ATLAS_STATE.strengths.periodlanduse)
  assert.equal(CALM_ATLAS_STATE.strengths.territories, 0.5)
  assert.equal(CALM_ATLAS_STATE.strengths.landuse, 0.15)
  assert.equal(CALM_ATLAS_STATE.strengths.activity, 0.45)
  assert.equal(CALM_ATLAS_STATE.strengths.landmarks, 1)
  assert.equal(CALM_ATLAS_STATE.strengths.settlements, 1)
  assert.equal(CALM_ATLAS_STATE.strengths.biomes, 0.5)
  assert.equal(CALM_ATLAS_STATE.strengths.periodlanduse, 0.55)
  assert.deepEqual(DEFAULT_WORLD_LAYER_BLENDS, {
    territories: 'multiply',
    landuse: 'tint',
    settlements: 'tint',
    activity: 'tint',
    landmarks: 'tint',
  })
  assert.deepEqual(CALM_ATLAS_STATE.blends, DEFAULT_WORLD_LAYER_BLENDS)
  assert.equal(CALM_ATLAS_STATE.contextEnabled, false)
  assert.equal(CALM_ATLAS_STATE.terrainOn, DEFAULT_BACKGROUND_MAP_SELECTION.terrainEnabled)
  assert.equal(CALM_ATLAS_STATE.terrainStrength, DEFAULT_TERRAIN_OPACITY)
  assert.equal(CALM_ATLAS_STATE.terrainStrength, 0.62)
  assert.equal(CALM_ATLAS_STATE.terrainExaggeration, DEFAULT_BACKGROUND_MAP_SELECTION.terrainExaggeration)
  assert.equal(CALM_ATLAS_STATE.terrainExaggeration, 1.36)
  for (const layer of ['territories', 'settlements', 'landmarks']) {
    assert.equal(CALM_ATLAS_STATE.visibility[layer], true, `${layer} is on in the Parchment preset`)
  }
  assert.equal(CALM_ATLAS_STATE.visibility.landuse, false)
  assert.equal(CALM_ATLAS_STATE.visibility.activity, false)
})

test('the first view shows realms, cities and places; land use and finds stay off by default', () => {
  assert.deepEqual(DEFAULT_WORLD_LAYER_CHOICES, {
    territories: true,
    landuse: false,
    settlements: true,
    landmarks: true,
    activity: false,
  })
  for (const [layer, visible] of Object.entries(DEFAULT_WORLD_LAYER_CHOICES)) {
    assert.equal(CALM_ATLAS_STATE.visibility[layer], visible, `${layer} matches the first view in the Parchment preset`)
  }
  // The Parchment (calm-atlas) chip is lit on a fresh install, whose choices are exactly these defaults.
  const calmAtlas = BUILT_IN_PRESETS.find((preset) => preset.id === 'calm-atlas')
  assert.equal(calmAtlas?.label, 'Parchment')
  assert.ok(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, visibility: { ...DEFAULT_WORLD_LAYER_CHOICES } }))
})

test('the Parchment (calm-atlas) chip is active exactly on its own state', () => {
  const calmAtlas = BUILT_IN_PRESETS.find((preset) => preset.id === 'calm-atlas')
  assert.ok(presetMatchesState(calmAtlas, CALM_ATLAS_STATE))
  // A nudged slider deactivates the chip honestly.
  assert.equal(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, strengths: { ...CALM_ATLAS_STATE.strengths, territories: 0.65 } }), false)
  // A flipped blend deactivates it too.
  assert.equal(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, blends: { ...CALM_ATLAS_STATE.blends, territories: 'tint' } }), false)
  // Nudged terrain strength or height deactivates the chip too.
  assert.equal(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, terrainStrength: 0.68 }), false)
  assert.equal(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, terrainExaggeration: 0.85 }), false)
  // Background intent is part of the whole-map state.
  assert.equal(presetMatchesState(calmAtlas, { ...CALM_ATLAS_STATE, satelliteOn: true }), false)
})

test('unknown stored blend values normalize to tint instead of crashing a paint path', () => {
  assert.equal(normalizedBlend('multiply'), 'multiply')
  assert.equal(normalizedBlend('soft-light'), 'soft-light')
  assert.equal(normalizedBlend('screen'), 'tint')
  assert.equal(normalizedBlend(undefined), 'tint')
  assert.equal(normalizedBlend(42), 'tint')
})

test('blend recipes are deterministic, bounded, and identity for tint', () => {
  const ground = '#f1e7ca'
  assert.equal(blendLayerColor('#d66f62', 'tint', ground), '#d66f62')
  const multiplied = blendLayerColor('#d66f62', 'multiply', ground)
  const softened = blendLayerColor('#d66f62', 'soft-light', ground)
  assert.match(multiplied, /^#[0-9a-f]{6}$/)
  assert.match(softened, /^#[0-9a-f]{6}$/)
  assert.notEqual(multiplied, '#d66f62')
  assert.notEqual(softened, '#d66f62')
  assert.notEqual(multiplied, softened)
  // Deterministic across calls.
  assert.equal(blendLayerColor('#d66f62', 'multiply', ground), multiplied)
  // Multiply against a lighter ground darkens every channel or keeps it equal.
  const original = [0xd6, 0x6f, 0x62]
  const multipliedChannels = [1, 3, 5].map((start) => Number.parseInt(multiplied.slice(start, start + 2), 16))
  multipliedChannels.forEach((channel, index) => assert.ok(channel <= original[index]))
  // Invalid colors pass through untouched.
  assert.equal(blendLayerColor('not-a-color', 'multiply', ground), 'not-a-color')
  assert.equal(blendLayerColor('#d66f62', 'multiply', 'nope'), '#d66f62')
})

test('the blend opacity companion stays within honest bounds', () => {
  assert.equal(blendedOpacity(0.6, 'tint'), 0.6)
  assert.ok(blendedOpacity(0.6, 'multiply') > 0.6)
  assert.ok(blendedOpacity(0.6, 'soft-light') < 0.6)
  assert.equal(blendedOpacity(0.95, 'multiply'), 1)
  assert.equal(blendedOpacity(0, 'multiply'), 0)
})

test('modern borders in historical years need the explicit reference toggle', () => {
  const lastMapped = 2024
  const present = 2026
  assert.equal(inDeepTime(-9999, -3391), true)
  assert.equal(inDeepTime(-3391, -3391), false)
  assert.equal(inDeepTime(2026, -3391), false)
  // 47 CE, 1940, and the last mapped year itself stay off unless asked.
  assert.equal(modernBordersAllowed(47, lastMapped, false, present), false)
  assert.equal(modernBordersAllowed(1940, lastMapped, false, present), false)
  assert.equal(modernBordersAllowed(lastMapped, lastMapped, false, present), false)
  assert.equal(modernBordersAllowed(47, lastMapped, true, present), true)
  // After the last mapped year, and in the present-day view, the line is on.
  assert.equal(modernBordersAllowed(2025, lastMapped, false, present), true)
  assert.equal(modernBordersAllowed(present, lastMapped, false, present), true)
  // A missing domain still hides historical years; it does not flash modern borders.
  assert.equal(modernBordersAllowed(47, null, false, present), false)
  assert.equal(modernBordersAllowed(present, null, false, present), true)
  assert.equal(inDeepTime(-9999, null), false)
})

test('a reader-saved preset with the old compensation strengths is not the calm atlas', () => {
  const calmAtlas = BUILT_IN_PRESETS.find((preset) => preset.id === 'calm-atlas')
  const savedOldAtlas = {
    ...CALM_ATLAS_STATE,
    strengths: { ...CALM_ATLAS_STATE.strengths, territories: 0.6, landuse: 0.4 },
  }
  assert.equal(presetMatchesState(calmAtlas, savedOldAtlas), false)
})
