// The worldwide atlas calendar contract (docs/spec.md 5.3, 8.4).
//
// One canonical internal axis: signed astronomical integers where 0 is 1 BCE,
// negative values move further into BCE, and positive values are CE. Year zero
// is never shown to users. Only this module converts raw source integers; every
// other module receives internal years and formatted labels.
//
// Source conventions handled here:
// - Historical BCE/CE input ("44 BCE") has no year zero: 1 BCE follows 2 BCE.
// - Cliopatria publishes "negative values are BCE" and encodes 1 BCE as 0; the
//   value -1 never occurs in the reviewed dataset (guarded at ingest).
// - ArchaeoGLOBE slices are anchored in BP with 1950 CE as the reference year;
//   1950 - BP is already continuous signed arithmetic (astronomical).
// - Radiocarbon calibration produces 1950 - calBP, also astronomical.
// - Wikidata JSON time values have no year zero: "-0500" means 500 BCE.
// - OpenHistoricalMap decimal dates are continuous signed decimal years.

import { EARTH_WORLD_CALENDAR, createWorldCalendar } from './world-calendar.mjs'

export const CALENDAR_VERSION = 2

const earthCalendar = createWorldCalendar(EARTH_WORLD_CALENDAR)

export { EARTH_WORLD_CALENDAR }

// 10,000 BCE through the current year, in internal astronomical years.
export const MINIMUM_INTERNAL_YEAR = internalYearFromBce(10_000)
export function maximumInternalYear(now = new Date()) {
  return now.getUTCFullYear()
}

export function internalYearFromBce(bceYear) {
  if (!Number.isSafeInteger(bceYear) || bceYear < 1) throw new Error(`BCE_YEAR_INVALID:${bceYear}`)
  return 1 - bceYear
}

export function internalYearFromCe(ceYear) {
  if (!Number.isSafeInteger(ceYear) || ceYear < 1) throw new Error(`CE_YEAR_INVALID:${ceYear}`)
  return ceYear
}

// Cliopatria's declared semantics are "negative values are BCE" with 0 standing
// in for 1 BCE. The dataset never uses -1, so this mapping is total and
// collision-free on the reviewed data; ingest guards that -1 stays absent.
export function internalYearFromCliopatria(sourceYear) {
  if (!Number.isSafeInteger(sourceYear)) throw new Error(`CLIOPATRIA_YEAR_INVALID:${sourceYear}`)
  if (sourceYear === -1) throw new Error('CLIOPATRIA_YEAR_AMBIGUOUS:-1')
  return sourceYear < 0 ? sourceYear + 1 : sourceYear
}

// 1950 - BP arithmetic (ArchaeoGLOBE slice anchors, calibrated radiocarbon
// medians) is already continuous signed arithmetic on the internal axis.
export function internalYearFromCalendarBp(calendarBp) {
  if (!Number.isFinite(calendarBp)) throw new Error(`CALENDAR_BP_INVALID:${calendarBp}`)
  return Math.round(1950 - calendarBp)
}

// Wikidata JSON time values use the historical convention without year zero.
export function internalYearFromWikidata(sourceYear) {
  if (!Number.isSafeInteger(sourceYear) || sourceYear === 0) throw new Error(`WIKIDATA_YEAR_INVALID:${sourceYear}`)
  return sourceYear < 0 ? sourceYear + 1 : sourceYear
}

// OpenHistoricalMap decimal dates are continuous decimal years on the same
// signed axis; an internal integer year selects features whose decimal range
// includes any part of that year.
export function ohmDecimalRangeForInternalYear(internalYear) {
  if (!Number.isSafeInteger(internalYear)) throw new Error(`INTERNAL_YEAR_INVALID:${internalYear}`)
  return { start: internalYear, end: internalYear + 1 }
}

// Authored corpus TemporalClaims store signed astronomical years (0 = 1 BCE,
// so n BCE is 1 - n). Labels stay human BCE. The authored-year validator
// (`authoredClaimFollowsBceConvention`) machine-checks the label↔year rule;
// this converter does not shift, so there is only one convention to author.
export function internalYearFromCorpusClaim(claimYear) {
  if (!Number.isSafeInteger(claimYear)) throw new Error(`CORPUS_CLAIM_YEAR_INVALID:${claimYear}`)
  return claimYear
}

export function isValidInternalYear(value, now = new Date()) {
  return earthCalendar.isValidTick(value, {
    minTick: MINIMUM_INTERNAL_YEAR,
    maxTick: maximumInternalYear(now),
  })
}

// Consumer-facing label. Internal 0 is 1 BCE; no year zero is ever displayed.
export function formatInternalYear(internalYear) {
  return earthCalendar.formatTick(internalYear)
}

// A consumer-facing span such as "27 BCE – 476 CE"; open ends use plain words.
export function formatInternalYearSpan(startYear, endYear) {
  return earthCalendar.formatSpan(startYear, endYear)
}

// Parses direct consumer year entry ("450 BCE", "AD 117", "1200", "800 ce").
// Bare numbers are CE when positive; a signed negative is treated as historical
// BCE input (no year zero), matching what a reader would mean by "-450".
export function parseHistoricalYearInput(text, now = new Date()) {
  return earthCalendar.parseInput(text, {
    minTick: MINIMUM_INTERNAL_YEAR,
    maxTick: maximumInternalYear(now),
  })
}
