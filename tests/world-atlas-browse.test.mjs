// Pure unit tests for the List → Map helpers (src/components/atlas/world/browse.ts):
// moving the year inside a chosen feature's own validity period, and deriving the box the
// map frames from installed geometry. Runs the TypeScript module directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

import { geometryBounds, yearWithinValidity } from '../src/components/atlas/world/browse.ts'

const MINIMUM = -9999
const MAXIMUM = 2026

test('a realm valid only 800-600 BCE reached from a present-day map lands inside its own era', () => {
  // Internal astronomical years: 800 BCE = -799, 600 BCE = -599. Viewing 2026 CE and choosing
  // the realm must move the year INSIDE the validity period — the nearest bound.
  assert.equal(yearWithinValidity(2026, -799, -599, MINIMUM, MAXIMUM), -599)
})

test('a year already inside the validity period is kept unchanged', () => {
  assert.equal(yearWithinValidity(-700, -799, -599, MINIMUM, MAXIMUM), -700)
  // Present-day countries stay at the year the user chose.
  assert.equal(yearWithinValidity(2026, 2000, 2026, MINIMUM, MAXIMUM), 2026)
})

test('a year before the period jumps forward to its start', () => {
  assert.equal(yearWithinValidity(-3000, -799, -599, MINIMUM, MAXIMUM), -799)
})

test('open-ended validity periods only pull the year across their one real bound', () => {
  assert.equal(yearWithinValidity(1200, 1500, null, MINIMUM, MAXIMUM), 1500)
  assert.equal(yearWithinValidity(1600, 1500, null, MINIMUM, MAXIMUM), 1600)
  assert.equal(yearWithinValidity(1600, null, 1500, MINIMUM, MAXIMUM), 1500)
  assert.equal(yearWithinValidity(1200, null, 1500, MINIMUM, MAXIMUM), 1200)
})

test('an undated feature yields null: the caller keeps the year and says so', () => {
  assert.equal(yearWithinValidity(2026, null, null, MINIMUM, MAXIMUM), null)
})

test('validity bounds outside the atlas year domain clamp to the domain', () => {
  assert.equal(yearWithinValidity(-9000, -20000, -15000, MINIMUM, MAXIMUM), MINIMUM)
})

test('geometryBounds walks any GeoJSON nesting and rejects coordinate-free input', () => {
  assert.deepEqual(geometryBounds([12.5, 41.9]), { west: 12.5, south: 41.9, east: 12.5, north: 41.9 })
  const polygon = [[[10, 40], [20, 40], [20, 50], [10, 50], [10, 40]]]
  assert.deepEqual(geometryBounds(polygon), { west: 10, south: 40, east: 20, north: 50 })
  const multi = [[[[10, 40], [20, 50]]], [[[-5, 35], [2, 44]]]]
  assert.deepEqual(geometryBounds(multi), { west: -5, south: 35, east: 20, north: 50 })
  assert.equal(geometryBounds([]), null)
  assert.equal(geometryBounds('nope'), null)
})
