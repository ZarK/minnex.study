// Wash vs ink for world-map layers (src/components/atlas/world/world-layer-opacity.ts):
// the strength slider multiplies wash properties and leaves label ink at full contrast
// until the off-floor, where labels fade as a step. Zoom-curve wash still scales in place.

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
  LABEL_INK_FLOOR,
  WORLD_LAYER_OPACITY_BINDINGS,
  bindingOpacity,
  isZoomCurve,
  labelInkOpacity,
  opacityPaint,
} = await import('../src/components/atlas/world/world-layer-opacity.ts')

const territoryFill = WORLD_LAYER_OPACITY_BINDINGS.territories.find((binding) => binding.layerId === 'territories-fill')
const territoryLabels = WORLD_LAYER_OPACITY_BINDINGS.territories.find((binding) => binding.layerId === 'territory-labels')
const landmarkLabels = WORLD_LAYER_OPACITY_BINDINGS.landmarks.filter((binding) => binding.property === 'text-opacity')
const landmarkDots = WORLD_LAYER_OPACITY_BINDINGS.landmarks.find((binding) => binding.layerId === 'landmarks-points' && binding.property === 'icon-opacity')
const activityAreas = WORLD_LAYER_OPACITY_BINDINGS.activity.find((binding) => binding.layerId === 'activity-points')

test('label ink is independent of layer strength above the off-floor', () => {
  assert.equal(LABEL_INK_FLOOR, 0.05)
  assert.equal(territoryLabels.ink, true)
  for (const binding of landmarkLabels) assert.equal(binding.ink, true)

  // Old-atlas wash: realms 20%, landscapes 15% — names stay fully inked.
  assert.equal(labelInkOpacity(0.2), 1)
  assert.equal(labelInkOpacity(0.15), 1)
  assert.equal(bindingOpacity(territoryLabels, 0.2), 1)
  assert.equal(bindingOpacity(territoryLabels, 0.2, 'multiply'), 1)
  assert.notEqual(bindingOpacity(territoryLabels, 0.2), 0.2)
  for (const binding of landmarkLabels) {
    assert.equal(bindingOpacity(binding, 0.15), 1)
    assert.notEqual(bindingOpacity(binding, 0.15), 0.15)
  }
})

test('label ink fades as a step at or below the floor, not as a multiply', () => {
  assert.equal(labelInkOpacity(0.05), 0)
  assert.equal(labelInkOpacity(0.049), 0)
  assert.equal(labelInkOpacity(0), 0)
  assert.equal(labelInkOpacity(0.051), 1)
  assert.equal(bindingOpacity(territoryLabels, 0.05), 0)
  assert.equal(bindingOpacity(territoryLabels, 0.05, 'soft-light'), 0)
  // A multiply of the base would have left a 5% ghost name.
  assert.notEqual(bindingOpacity(territoryLabels, 0.05), 0.05)
})

test('wash properties still follow strength, including zoom-curve stops', () => {
  assert.equal(territoryFill.ink, undefined)
  assert.equal(landmarkDots.ink, undefined)
  const washedFill = bindingOpacity(territoryFill, 0.2)
  assert.equal(isZoomCurve(territoryFill.base), true)
  assert.deepEqual(washedFill, opacityPaint(territoryFill.base, 0.2))
  assert.notEqual(washedFill[4], territoryFill.base[4], 'zoom-curve output stops scale with wash')
  assert.equal(washedFill[4], territoryFill.base[4] * 0.2)
  assert.equal(bindingOpacity(landmarkDots, 0.2), 0.2)

  const areas = bindingOpacity(activityAreas, 0.45)
  assert.equal(isZoomCurve(activityAreas.base), true)
  assert.equal(areas[4], activityAreas.base[4] * 0.45)
})

test('non-finite strength does not hide labels or explode wash', () => {
  assert.equal(labelInkOpacity(Number.NaN), 1)
  assert.equal(bindingOpacity(territoryLabels, Number.NaN), 1)
  assert.equal(bindingOpacity(landmarkDots, Number.NaN), 1)
})

test('every labelled world layer declares its text-opacity as ink', () => {
  const inkLayers = []
  for (const bindings of Object.values(WORLD_LAYER_OPACITY_BINDINGS)) {
    for (const binding of bindings) {
      if (binding.property === 'text-opacity') inkLayers.push(binding.layerId)
      if (binding.ink) assert.equal(binding.property, 'text-opacity')
    }
  }
  // Gazetteer places share the Places layer, so their names follow its strength too.
  assert.deepEqual(inkLayers.sort(), ['gazetteer-area-labels', 'gazetteer-points', 'landmarks-points', 'landmarks-points-minor', 'settlements-globe-marks', 'settlements-labels', 'settlements-marks', 'territory-labels'])
})
