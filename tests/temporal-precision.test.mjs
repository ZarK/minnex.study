// Precision ladder, interval selection, instants, authored BCE convention, and
// the nonlinear world time axis (server/atlas/world/temporal-precision.mjs).

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseHistoricalYearInput,
  formatInternalYear,
  internalYearFromBce,
} from '../server/atlas/world/calendar.mjs'
import {
  TEMPORAL_PRECISIONS,
  NAVIGABLE_PRECISIONS,
  authoredClaimFollowsBceConvention,
  daysInYear,
  formatInstantReadout,
  formatPrecisionPhrase,
  selectTemporalColumn,
  temporalColumnsFromStatement,
  isProlepticGregorianLeapYear,
  offsetMsFromUtcParts,
  precisionFromWikidata,
  precisionOffsetInterval,
  precisionYearInterval,
  sliderPositionToYear,
  TIME_SLIDER_STEPS,
  timeAxisPosition,
  utcPartsFromOffsetMs,
  validityActiveAt,
  yearToSliderPosition,
} from '../server/atlas/world/temporal-precision.mjs'

test('the precision enumeration covers millennium through minute and navigation stops at hour', () => {
  assert.deepEqual([...TEMPORAL_PRECISIONS], [
    'millennium', 'century', 'decade', 'year', 'month', 'day', 'hour', 'minute',
  ])
  assert.deepEqual([...NAVIGABLE_PRECISIONS], ['year', 'month', 'day', 'hour'])
  assert.equal(NAVIGABLE_PRECISIONS.includes('minute'), false)
})
test('Wikidata precision integers map onto the product ladder without coercion of unknowns to success', () => {
  assert.equal(precisionFromWikidata(6), 'millennium')
  assert.equal(precisionFromWikidata(7), 'century')
  assert.equal(precisionFromWikidata(9), 'year')
  assert.equal(precisionFromWikidata(11), 'day')
  assert.equal(precisionFromWikidata(13), 'minute')
  assert.equal(precisionFromWikidata(3), 'millennium')
  assert.equal(precisionFromWikidata(null), 'year')
})

test('century and millennium intervals use historical centuries, including BCE', () => {
  assert.deepEqual(precisionYearInterval(250, 'century'), { earliest: 201, latest: 300 })
  assert.deepEqual(precisionYearInterval(internalYearFromBce(450), 'century'), {
    earliest: internalYearFromBce(500),
    latest: internalYearFromBce(401),
  })
  assert.deepEqual(precisionYearInterval(250, 'year'), { earliest: 250, latest: 250 })
})

test('proleptic Gregorian leap day round-trips, including 1 BCE (astronomical year 0)', () => {
  assert.equal(isProlepticGregorianLeapYear(0), true)
  assert.equal(isProlepticGregorianLeapYear(2000), true)
  assert.equal(isProlepticGregorianLeapYear(1900), false)
  assert.equal(daysInYear(0), 366)
  const leap = offsetMsFromUtcParts(0, 2, 29, 12, 0)
  assert.deepEqual(utcPartsFromOffsetMs(0, leap), { year: 0, month: 2, day: 29, hour: 12, minute: 0 })
  assert.equal(formatInternalYear(0), '1 BCE')
})

test('a sub-year BCE instant stores as astronomical year plus offset', () => {
  const year = internalYearFromBce(44)
  const offset = offsetMsFromUtcParts(year, 3, 15, 4, 15)
  const parts = utcPartsFromOffsetMs(year, offset)
  assert.equal(year, -43)
  assert.deepEqual(parts, { year, month: 3, day: 15, hour: 4, minute: 15 })
  assert.match(formatInstantReadout(year, 'hour', offset), /15 March 44 BCE, 04:15/)
})

test('month precision is an interval on a day axis, never a chosen day', () => {
  const year = 1940
  const april = offsetMsFromUtcParts(year, 4, 1)
  const interval = precisionOffsetInterval(year, 'month', april)
  const dayAxis = 'day'
  const from = { year, precision: 'month', offsetMs: april }
  assert.equal(validityActiveAt(from, from, year, offsetMsFromUtcParts(year, 4, 9), dayAxis), true)
  assert.equal(validityActiveAt(from, from, year, offsetMsFromUtcParts(year, 4, 30), dayAxis), true)
  assert.equal(validityActiveAt(from, from, year, offsetMsFromUtcParts(year, 5, 1), dayAxis), false)
  assert.equal(interval.startOffsetMs, april)
})

test('multiple dated statements keep the coarsest earliest interval, not the smallest year point', () => {
  const century = { year: 1100, precision: 7, rawTime: '+1100-00-00T00:00:00Z' }
  const exact = { year: 1050, precision: 9, rawTime: '+1050-00-00T00:00:00Z' }
  const chosen = selectTemporalColumn([century, exact], 'earliest')
  assert.equal(chosen.year, 1100)
  assert.equal(chosen.precision, 'century')
  assert.equal(chosen.earliest, 1001)
  assert.equal(chosen.latest, 1100)
})

test('tied earliest bounds keep the coarser statement', () => {
  const exact = { year: 1001, precision: 9, rawTime: '+1001-00-00T00:00:00Z' }
  const century = { year: 1100, precision: 7, rawTime: '+1100-00-00T00:00:00Z' }
  const chosen = selectTemporalColumn([exact, century], 'earliest')
  assert.equal(chosen.precision, 'century')
  assert.equal(chosen.earliest, 1001)
  assert.equal(chosen.latest, 1100)
})

test('a minute-precision statement stores and reads back without loss', () => {
  const year = 1940
  const offset = offsetMsFromUtcParts(year, 4, 9, 4, 15)
  const columns = temporalColumnsFromStatement({
    year,
    precision: 13,
    rawTime: '+1940-04-09T04:15:00Z',
  })
  assert.equal(columns.precision, 'minute')
  assert.equal(columns.year, year)
  assert.equal(columns.offsetMs, offset)
  const interval = precisionOffsetInterval(year, 'minute', offset)
  assert.equal(interval.startOffsetMs, offset)
  assert.deepEqual(utcPartsFromOffsetMs(year, columns.offsetMs), {
    year, month: 4, day: 9, hour: 4, minute: 15,
  })
})

test('plain wording comes from precision', () => {
  assert.equal(formatPrecisionPhrase(250, 'century'), 'around the 3rd century CE')
  assert.equal(formatPrecisionPhrase(internalYearFromBce(450), 'century'), 'around the 5th century BCE')
  assert.equal(formatPrecisionPhrase(1, 'decade'), 'around 1–9 CE')
  assert.equal(formatPrecisionPhrase(0, 'decade'), 'around 1–9 BCE')
  assert.equal(formatPrecisionPhrase(1940, 'decade'), 'around the 1940s CE')
  assert.equal(formatPrecisionPhrase(1940, 'month', offsetMsFromUtcParts(1940, 4, 1)), 'sometime that April, 1940 CE')
  assert.match(formatPrecisionPhrase(1940, 'hour', offsetMsFromUtcParts(1940, 4, 9, 4, 0)), /the morning of 9 April 1940 CE/)
})

test('a naive n BCE year against a BCE label fails the convention', () => {
  const result = authoredClaimFollowsBceConvention({
    axis: 'historical',
    label: 'c. 1188 BCE (departure)',
    startYear: -1188,
    endYear: -1178,
  })
  assert.equal(result.ok, false)
  assert.equal(result.expected, internalYearFromBce(1188))
})

test('the nonlinear slider reaches 10000 BCE and the current year, with more travel in deep time', () => {
  const minYear = -9999
  const maxYear = new Date().getUTCFullYear()
  assert.equal(sliderPositionToYear(0, minYear, maxYear), minYear)
  assert.equal(sliderPositionToYear(TIME_SLIDER_STEPS, minYear, maxYear), maxYear)
  assert.equal(yearToSliderPosition(minYear, minYear, maxYear), 0)
  assert.equal(yearToSliderPosition(maxYear, minYear, maxYear), TIME_SLIDER_STEPS)
  const deepTravel = timeAxisPosition(1, minYear, maxYear) - timeAxisPosition(minYear, minYear, maxYear)
  const modernTravel = timeAxisPosition(maxYear, minYear, maxYear) - timeAxisPosition(1500, minYear, maxYear)
  assert.ok(deepTravel > 0.3, `deep time should occupy substantial slider travel, got ${deepTravel}`)
  assert.ok(modernTravel > 0.15, `recent centuries should remain reachable, got ${modernTravel}`)
  assert.equal(parseHistoricalYearInput('10,000 BCE'), minYear)
  assert.equal(parseHistoricalYearInput(String(maxYear)), maxYear)
})
