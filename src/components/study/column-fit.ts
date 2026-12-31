// How parallel reading columns share the width they have (ParallelReadingPanel.tsx). Pure, so
// the rule is unit-tested (tests/column-fit.test.mjs).
//
// Every column shown is whole: as many columns as fit at a readable width share the row
// exactly, and the rest wait beside them, one step of the row's sideways scroll away. A column
// is never cut at the row's edge, so no word is ever clipped.
//
// Tests import this module directly under Node's type stripping, so it has no imports.

// The narrowest a column gets before the next one waits to the side instead (12rem).
export const READING_COLUMN_MINIMUM_REM = 12

export interface ColumnFit {
  // How many columns show side by side.
  visible: number
  // The width of each column in CSS pixels, so that `visible` columns and the gaps between them
  // fill the row exactly (never more).
  width: number
  // How far one column, with the gap after it, moves the row.
  step: number
}

export function fitReadingColumns({ available, count, gap, minimum }: { available: number; count: number; gap: number; minimum: number }): ColumnFit {
  const columns = Math.max(1, Math.floor(count))
  const room = Math.max(0, available)
  const spacing = Math.max(0, gap)
  const visible = Math.min(columns, Math.max(1, Math.floor((room + spacing) / (Math.max(1, minimum) + spacing))))
  // Rounded down to a hundredth of a pixel, so the shown columns never add up to more than the
  // row and the last one is never cut by rounding.
  const width = Math.max(0, Math.floor(((room - (visible - 1) * spacing) / visible) * 100) / 100)
  return { visible, width, step: width + spacing }
}

// Which column is first in view for a sideways scroll position, and the position that brings
// a given column to the start of the row.
export function firstColumnInView(scrollLeft: number, step: number, count: number, visible: number): number {
  if (step <= 0) return 0
  return Math.min(Math.max(0, count - visible), Math.max(0, Math.round(scrollLeft / step)))
}
