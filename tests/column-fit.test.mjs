// How parallel reading columns share the row (src/components/study/column-fit.ts): every
// column shown is whole, the shown columns and their gaps never add up to more than the row,
// and the columns that do not fit wait one whole step of the row's scroll away. The widths are
// the reader's real layouts: four Bible editions beside the docked panel at 1600 px (an
// 896 px row), the same with the panel closed (1248 px), and a laptop row of 576 px.

import assert from 'node:assert/strict'
import test from 'node:test'

const { READING_COLUMN_MINIMUM_REM, firstColumnInView, fitReadingColumns } = await import('../src/components/study/column-fit.ts')

const MINIMUM = READING_COLUMN_MINIMUM_REM * 16

function totalWidth(fit, gap) {
  return fit.visible * fit.width + (fit.visible - 1) * gap
}

test('four editions beside the docked panel at 1600 px all fit, none cut at the edge', () => {
  const fit = fitReadingColumns({ available: 896, count: 4, gap: 24, minimum: MINIMUM })
  assert.equal(fit.visible, 4)
  assert.ok(fit.width >= MINIMUM)
  assert.ok(totalWidth(fit, 24) <= 896)
  assert.ok(896 - totalWidth(fit, 24) < 1, 'the shown columns fill the row')
})

test('columns that do not fit wait to the side as whole columns', () => {
  const fit = fitReadingColumns({ available: 576, count: 4, gap: 24, minimum: MINIMUM })
  assert.equal(fit.visible, 2)
  assert.ok(totalWidth(fit, 24) <= 576)
  assert.equal(fit.step, fit.width + 24)
  // Scrolled to the end, the last column ends exactly at the row's edge.
  const end = (4 - fit.visible) * fit.step
  assert.ok(Math.abs(end + 576 - (4 * fit.width + 3 * 24)) < 1)
})

test('a row narrower than one readable column still shows one whole column', () => {
  const fit = fitReadingColumns({ available: 150, count: 3, gap: 32, minimum: MINIMUM })
  assert.equal(fit.visible, 1)
  assert.equal(fit.width, 150)
})

test('a wide row never shows more columns than there are', () => {
  const fit = fitReadingColumns({ available: 1248, count: 2, gap: 48, minimum: MINIMUM })
  assert.equal(fit.visible, 2)
  assert.equal(fit.width, 600)
})

test('rounding never makes the shown columns wider than the row', () => {
  for (const available of [895, 896.5, 1001, 777.3]) {
    for (const count of [2, 3, 4, 5, 7]) {
      const fit = fitReadingColumns({ available, count, gap: 24, minimum: MINIMUM })
      assert.ok(totalWidth(fit, 24) <= available, `${available} px, ${count} columns`)
    }
  }
})

test('the first column in view follows the scroll position and stops at the last whole page', () => {
  const fit = fitReadingColumns({ available: 576, count: 5, gap: 24, minimum: MINIMUM })
  assert.equal(firstColumnInView(0, fit.step, 5, fit.visible), 0)
  assert.equal(firstColumnInView(fit.step * 1.4, fit.step, 5, fit.visible), 1)
  assert.equal(firstColumnInView(fit.step * 99, fit.step, 5, fit.visible), 5 - fit.visible)
  assert.equal(firstColumnInView(120, 0, 5, fit.visible), 0)
})
