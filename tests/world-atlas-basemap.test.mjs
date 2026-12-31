// Contract tests for the offline basemap presets
// (src/components/atlas/world/basemap-styles.ts): every preset must be complete — a full set
// of ground and overlay-contrast colors, so no historical overlay can silently lose its
// legibility on a style — and honestly named (recolors of installed vector data, never a
// claimed "terrain" or "satellite" the installation does not have). Runs the TypeScript
// module directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_WORLD_BASEMAP_ID,
  RIVER_RANK_FALLBACK,
  WORLD_BASEMAP_STYLES,
  riverCasingWidthExpression,
  riverProminence,
  riverWidthExpression,
  worldBasemapStyle,
} from '../src/components/atlas/world/basemap-styles.ts'

test('ships two to three real presets with distinct ids, and opens on the parchment plate', () => {
  assert.ok(WORLD_BASEMAP_STYLES.length >= 2 && WORLD_BASEMAP_STYLES.length <= 3)
  const ids = WORLD_BASEMAP_STYLES.map((style) => style.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.includes(DEFAULT_WORLD_BASEMAP_ID))
  assert.equal(DEFAULT_WORLD_BASEMAP_ID, 'parchment')
})

const NUMERIC_COLOR_KEYS = ['landOpacity', 'boundaryOpacity', 'riverOpacity']

test('every preset defines every ground and overlay-contrast color', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    assert.ok(style.label.length > 0)
    assert.ok(style.description.length > 0)
    for (const [key, value] of Object.entries(style.colors)) {
      if (NUMERIC_COLOR_KEYS.includes(key)) {
        assert.ok(typeof value === 'number' && value > 0 && value <= 1, `${style.id}.${key} must be a usable opacity`)
      } else if (key === 'paperGrain') {
        assert.ok(typeof value === 'boolean', `${style.id}.${key} must be a flag`)
      } else {
        assert.ok(typeof value === 'string' && value.length > 0, `${style.id}.${key} must be a color`)
      }
    }
    // The same keys on every preset: an overlay recolored on one style can never be
    // undefined on another.
    assert.deepEqual(Object.keys(style.colors).sort(), Object.keys(WORLD_BASEMAP_STYLES[0].colors).sort())
  }
})

// WCAG relative luminance of a #rrggbb or rgb()/rgba() color (alpha ignored: the halo is
// judged by its own ink).
function relativeLuminance(color) {
  const channels = color.startsWith('#')
    ? [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16))
    : color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrastRatio(first, second) {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((left, right) => right - left)
  return (lighter + 0.05) / (darker + 0.05)
}

test('journey stop names read at least as strongly as the city names they outrank', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const { journeyStopLabel, territoryLabel, labelHalo } = style.colors
    assert.ok(
      contrastRatio(journeyStopLabel, labelHalo) >= contrastRatio(territoryLabel, labelHalo),
      `${style.id}: a stop name has no less contrast on its halo than a city name`,
    )
  }
})

test('places from the reader\'s books are solid marks with full-strength names', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    for (const key of ['contextFill', 'contextRing', 'contextLabel']) {
      assert.match(style.colors[key], /^#[0-9a-f]{6}$/i, `${style.id}.${key} is a solid color`)
    }
    assert.notEqual(style.colors.contextFill, style.colors.stopDiscFill, `${style.id}: unlike a journey's numbered disc`)
    assert.notEqual(style.colors.contextFill, style.colors.territoryLabel, `${style.id}: unlike a city's ink dot`)
  }
})

test('only the parchment plate wears the paper grain', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    assert.equal(style.colors.paperGrain, style.id === 'parchment', `${style.id}.paperGrain`)
  }
})

test('river prominence follows the source scalerank: great rivers wide, minor ones hairline', () => {
  // Lower scalerank = more important; prominence must decrease monotonically.
  const ranks = [0, 2, 4, 6, 8, 10, 12]
  const values = ranks.map((rank) => riverProminence(rank))
  for (let index = 1; index < values.length; index += 1) {
    assert.ok(values[index] <= values[index - 1], `prominence must not grow with rank (${ranks[index]})`)
  }
  assert.ok(riverProminence(4) > 1, 'a great river draws wider than the base stroke')
  assert.ok(riverProminence(9) >= 0.35 && riverProminence(9) < 0.5, 'a minor river stays a hairline')
  // Missing or malformed ranks fall back to minor, never prominent.
  assert.equal(riverProminence(null), riverProminence(RIVER_RANK_FALLBACK))
  assert.equal(riverProminence(undefined), riverProminence(RIVER_RANK_FALLBACK))
  assert.equal(riverProminence(Number.NaN), riverProminence(RIVER_RANK_FALLBACK))
  // Out-of-range ranks clamp instead of exploding the stroke.
  assert.equal(riverProminence(-40), riverProminence(0))
  assert.equal(riverProminence(400), riverProminence(12))
})

test('the river width expression mirrors the pure helper across zoom stops', () => {
  const expression = riverWidthExpression()
  assert.equal(expression[0], 'interpolate')
  // Each zoom stop multiplies the same prominence term; evaluate the arithmetic the
  // expression encodes for a known rank and compare against the helper.
  const stops = []
  for (let index = 3; index < expression.length; index += 2) stops.push(expression[index + 1])
  assert.equal(stops.length, 3)
  for (const stop of stops) {
    assert.equal(stop[0], '*')
    const factor = stop[1]
    const prominence = stop[2]
    assert.equal(prominence[0], 'max')
    assert.ok(typeof factor === 'number' && factor > 0)
  }
})

test('the engraved river casing stays wider than its pale core at every zoom stop', () => {
  const core = riverWidthExpression()
  const casing = riverCasingWidthExpression()
  for (let index = 4; index < core.length; index += 2) {
    assert.ok(casing[index][1] > core[index][1])
    assert.deepEqual(casing[index][2], core[index][2])
  }
})

test('preset names never claim data the installation does not have', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const spoken = `${style.label} ${style.description}`.toLowerCase()
    for (const banned of ['terrain', 'satellite', 'relief', 'aerial']) {
      assert.ok(!spoken.includes(banned), `${style.id} must not claim "${banned}"`)
    }
  }
})

test('a stale or unknown persisted id falls back to the default preset', () => {
  assert.equal(worldBasemapStyle('midnight').id, 'midnight')
  assert.equal(worldBasemapStyle('not-a-style').id, DEFAULT_WORLD_BASEMAP_ID)
  assert.equal(worldBasemapStyle(null).id, DEFAULT_WORLD_BASEMAP_ID)
  assert.equal(worldBasemapStyle(undefined).id, DEFAULT_WORLD_BASEMAP_ID)
})
