// Pure unit tests for the worldwide atlas calendar contract
// (server/atlas/world/calendar.mjs): one signed internal astronomical axis
// where 0 is 1 BCE, no year zero is ever shown, and every source convention
// (historical BCE/CE, Cliopatria, BP, Wikidata) converts through this module
// alone.

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MINIMUM_INTERNAL_YEAR,
  formatInternalYear,
  formatInternalYearSpan,
  internalYearFromBce,
  internalYearFromCalendarBp,
  internalYearFromCliopatria,
  internalYearFromWikidata,
  isValidInternalYear,
  maximumInternalYear,
  parseHistoricalYearInput,
} from '../server/atlas/world/calendar.mjs'

test('historical BCE years map onto the astronomical axis with 1 BCE at 0', () => {
  assert.equal(internalYearFromBce(1), 0)
  assert.equal(internalYearFromBce(2), -1)
})

test('internal years format without a year zero', () => {
  assert.equal(formatInternalYear(0), '1 BCE')
  assert.equal(formatInternalYear(-1), '2 BCE')
  assert.equal(formatInternalYear(1), '1 CE')
  assert.equal(formatInternalYear(2), '2 CE')
})

test('the BCE/CE boundary is adjacent: 2 BCE, 1 BCE, 1 CE, 2 CE are consecutive internal years', () => {
  const labels = [-1, 0, 1, 2].map((year) => formatInternalYear(year))
  assert.deepEqual(labels, ['2 BCE', '1 BCE', '1 CE', '2 CE'])
  // Consecutive integers, no gap and no year zero label anywhere.
  assert.equal(internalYearFromBce(2) + 1, internalYearFromBce(1))
  assert.equal(internalYearFromBce(1) + 1, 1)
})

test('Cliopatria years convert with 0 standing for 1 BCE and -1 rejected as ambiguous', () => {
  assert.equal(internalYearFromCliopatria(-3400), -3399)
  assert.equal(internalYearFromCliopatria(0), 0)
  assert.equal(internalYearFromCliopatria(2024), 2024)
  assert.throws(() => internalYearFromCliopatria(-1), /CLIOPATRIA_YEAR_AMBIGUOUS/)
})

test('calendar BP years anchor at 1950 CE', () => {
  assert.equal(internalYearFromCalendarBp(10_000), -8050)
  assert.equal(internalYearFromCalendarBp(1950), 0)
})

test('Wikidata years have no year zero: -500 means 500 BCE and 0 is rejected', () => {
  assert.equal(internalYearFromWikidata(-500), -499)
  assert.throws(() => internalYearFromWikidata(0), /WIKIDATA_YEAR_INVALID/)
  assert.equal(internalYearFromWikidata(1325), 1325)
})

test('parseHistoricalYearInput reads direct consumer year entry', () => {
  assert.equal(parseHistoricalYearInput('450 BCE'), -449)
  assert.equal(parseHistoricalYearInput('1200'), 1200)
  assert.equal(parseHistoricalYearInput('800 ce'), 800)
  // A signed negative is historical BCE input: -450 means 450 BCE.
  assert.equal(parseHistoricalYearInput('-450'), -449)
  // No year zero exists on the consumer axis.
  assert.equal(parseHistoricalYearInput('0'), null)
  assert.equal(parseHistoricalYearInput('garbage'), null)
  assert.equal(parseHistoricalYearInput(''), null)
  // Out of range: before 10,000 BCE.
  assert.equal(parseHistoricalYearInput('20000 BCE'), null)
})

// The formatter's own labels must round-trip through the parser: commas are
// digit grouping and are stripped before matching.
test("parseHistoricalYearInput accepts comma-grouped input like '10,000 BCE' (the formatter's own output)", () => {
  assert.equal(formatInternalYear(-9999), '10,000 BCE')
  assert.equal(parseHistoricalYearInput('10,000 BCE'), -9999)
})

test('the internal year domain runs from 10,000 BCE to the current UTC year', () => {
  assert.equal(MINIMUM_INTERNAL_YEAR, -9999)
  const now = new Date()
  const currentYear = now.getUTCFullYear()
  assert.equal(maximumInternalYear(now), currentYear)

  assert.equal(isValidInternalYear(-9999, now), true)
  assert.equal(isValidInternalYear(-10_000, now), false)
  assert.equal(isValidInternalYear(currentYear, now), true)
  assert.equal(isValidInternalYear(currentYear + 1, now), false)
  assert.equal(isValidInternalYear(0.5, now), false)
  assert.equal(isValidInternalYear('117', now), false)
})

test('formatInternalYearSpan covers closed, open, single-year, and absent spans', () => {
  assert.equal(formatInternalYearSpan(-26, 476), '27 BCE – 476 CE')
  assert.equal(formatInternalYearSpan(null, 476), 'Until 476 CE')
  assert.equal(formatInternalYearSpan(-26, null), 'From 27 BCE')
  assert.equal(formatInternalYearSpan(117, 117), '117 CE')
  assert.equal(formatInternalYearSpan(null, null), 'No date is available')
})
