// One temporal precision ladder for the whole product (issue #81).
//
// Years stay signed astronomical integers (0 = 1 BCE). Sub-year instants are
// that year plus a millisecond offset from 1 January 00:00 of the year on the
// proleptic Gregorian calendar — no second date type, and the BCE convention
// governs every grain. Storage and display cover millennium through minute;
// the navigable control subdivides only to hour.

import { formatInternalYear, internalYearFromBce } from './calendar.mjs'

export const TEMPORAL_PRECISIONS = Object.freeze([
  'millennium',
  'century',
  'decade',
  'year',
  'month',
  'day',
  'hour',
  'minute',
])

export const NAVIGABLE_PRECISIONS = Object.freeze(['year', 'month', 'day', 'hour'])

const PRECISION_RANK = Object.freeze(Object.fromEntries(TEMPORAL_PRECISIONS.map((name, index) => [name, index])))
const SUB_YEAR = new Set(['month', 'day', 'hour', 'minute'])
const MONTH_NAMES = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
])
const DAYS_IN_MONTH = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])

export const MS_PER_MINUTE = 60_000
export const MS_PER_HOUR = 3_600_000
export const MS_PER_DAY = 86_400_000

// Wikidata time precision integers (Help:Dates) onto the product ladder.
// Values coarser than a millennium collapse to millennium, the coarsest rung.
const WIKIDATA_PRECISION = Object.freeze({
  6: 'millennium',
  7: 'century',
  8: 'decade',
  9: 'year',
  10: 'month',
  11: 'day',
  12: 'hour',
  13: 'minute',
  14: 'minute',
})

export function isTemporalPrecision(value) {
  return typeof value === 'string' && Object.hasOwn(PRECISION_RANK, value)
}

export function assertTemporalPrecision(value) {
  if (!isTemporalPrecision(value)) throw new Error(`TEMPORAL_PRECISION_INVALID:${value}`)
  return value
}

export function precisionRank(precision) {
  return PRECISION_RANK[assertTemporalPrecision(precision)]
}

export function isSubYearPrecision(precision) {
  return SUB_YEAR.has(assertTemporalPrecision(precision))
}

export function isNavigablePrecision(precision) {
  return NAVIGABLE_PRECISIONS.includes(precision)
}

export function finerPrecision(left, right) {
  if (!isTemporalPrecision(left)) return isTemporalPrecision(right) ? right : null
  if (!isTemporalPrecision(right)) return left
  return precisionRank(left) >= precisionRank(right) ? left : right
}

export function navigablePrecision(precision) {
  const resolved = isTemporalPrecision(precision) ? precision : 'year'
  if (resolved === 'minute') return 'hour'
  return isNavigablePrecision(resolved) ? resolved : 'year'
}

export function precisionFromWikidata(wikidataPrecision) {
  if (!Number.isInteger(wikidataPrecision)) return 'year'
  if (wikidataPrecision <= 6) return 'millennium'
  return WIKIDATA_PRECISION[wikidataPrecision] ?? 'year'
}

export function isProlepticGregorianLeapYear(internalYear) {
  if (!Number.isSafeInteger(internalYear)) throw new Error(`INTERNAL_YEAR_INVALID:${internalYear}`)
  return internalYear % 4 === 0 && (internalYear % 100 !== 0 || internalYear % 400 === 0)
}

export function daysInMonth(internalYear, month) {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error(`MONTH_INVALID:${month}`)
  if (month === 2 && isProlepticGregorianLeapYear(internalYear)) return 29
  return DAYS_IN_MONTH[month - 1]
}

export function daysInYear(internalYear) {
  return isProlepticGregorianLeapYear(internalYear) ? 366 : 365
}

export function yearLengthMs(internalYear) {
  return daysInYear(internalYear) * MS_PER_DAY
}

export function offsetMsFromUtcParts(internalYear, month = 1, day = 1, hour = 0, minute = 0) {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error(`MONTH_INVALID:${month}`)
  const dim = daysInMonth(internalYear, month)
  if (!Number.isInteger(day) || day < 1 || day > dim) throw new Error(`DAY_INVALID:${day}`)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error(`HOUR_INVALID:${hour}`)
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error(`MINUTE_INVALID:${minute}`)
  let dayOfYear = day
  for (let preceding = 1; preceding < month; preceding += 1) dayOfYear += daysInMonth(internalYear, preceding)
  return (dayOfYear - 1) * MS_PER_DAY + hour * MS_PER_HOUR + minute * MS_PER_MINUTE
}

export function clampOffsetMs(internalYear, offsetMs) {
  const max = yearLengthMs(internalYear) - 1
  if (!Number.isFinite(offsetMs)) return 0
  return Math.min(Math.max(0, Math.trunc(offsetMs)), max)
}

export function utcPartsFromOffsetMs(internalYear, offsetMs) {
  let remaining = clampOffsetMs(internalYear, offsetMs)
  const dayIndex = Math.floor(remaining / MS_PER_DAY)
  remaining -= dayIndex * MS_PER_DAY
  const hour = Math.floor(remaining / MS_PER_HOUR)
  remaining -= hour * MS_PER_HOUR
  const minute = Math.floor(remaining / MS_PER_MINUTE)
  let leftoverDays = dayIndex
  let month = 1
  while (month <= 12) {
    const dim = daysInMonth(internalYear, month)
    if (leftoverDays < dim) break
    leftoverDays -= dim
    month += 1
  }
  return { year: internalYear, month, day: leftoverDays + 1, hour, minute }
}

export function offsetMsFromWikidataRawTime(internalYear, rawTime, precision) {
  if (typeof rawTime !== 'string' || !isSubYearPrecision(precision ?? 'year')) return null
  const match = /^[+-]\d+-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(rawTime)
  if (!match) return null
  const month = Number(match[1])
  const day = Number(match[2])
  const hour = Number(match[3])
  const minute = Number(match[4])
  const rank = precisionRank(precision)
  const resolvedMonth = rank >= precisionRank('month') && month >= 1 && month <= 12 ? month : 1
  const dim = daysInMonth(internalYear, resolvedMonth)
  const resolvedDay = rank >= precisionRank('day') && day >= 1 && day <= dim ? day : 1
  const resolvedHour = rank >= precisionRank('hour') && hour >= 0 && hour <= 23 ? hour : 0
  const resolvedMinute = rank >= precisionRank('minute') && minute >= 0 && minute <= 59 ? minute : 0
  if (month === 0 && rank >= precisionRank('month')) return null
  return offsetMsFromUtcParts(internalYear, resolvedMonth, resolvedDay, resolvedHour, resolvedMinute)
}

export function precisionYearInterval(internalYear, precision = 'year') {
  if (!Number.isSafeInteger(internalYear)) throw new Error(`INTERNAL_YEAR_INVALID:${internalYear}`)
  const resolved = assertTemporalPrecision(precision)
  if (resolved === 'year' || SUB_YEAR.has(resolved)) return { earliest: internalYear, latest: internalYear }
  if (resolved === 'decade') return decadeInterval(internalYear)
  if (resolved === 'century') return centuryInterval(internalYear)
  return millenniumInterval(internalYear)
}

function decadeInterval(internalYear) {
  if (internalYear > 0) {
    const start = Math.floor(internalYear / 10) * 10
    return { earliest: Math.max(1, start), latest: start + 9 }
  }
  const bce = 1 - internalYear
  const endBce = Math.floor(bce / 10) * 10
  const startBce = endBce + 9
  return { earliest: internalYearFromBce(startBce), latest: internalYearFromBce(Math.max(1, endBce)) }
}

function centuryInterval(internalYear) {
  if (internalYear > 0) {
    const century = Math.ceil(internalYear / 100)
    return { earliest: (century - 1) * 100 + 1, latest: century * 100 }
  }
  const bce = 1 - internalYear
  const century = Math.ceil(bce / 100)
  return { earliest: internalYearFromBce(century * 100), latest: internalYearFromBce((century - 1) * 100 + 1) }
}

function millenniumInterval(internalYear) {
  if (internalYear > 0) {
    const mill = Math.ceil(internalYear / 1000)
    return { earliest: (mill - 1) * 1000 + 1, latest: mill * 1000 }
  }
  const bce = 1 - internalYear
  const mill = Math.ceil(bce / 1000)
  return { earliest: internalYearFromBce(mill * 1000), latest: internalYearFromBce((mill - 1) * 1000 + 1) }
}

export function precisionOffsetInterval(internalYear, precision, offsetMs = 0) {
  const resolved = assertTemporalPrecision(precision)
  if (!SUB_YEAR.has(resolved)) {
    return { startOffsetMs: 0, endOffsetMs: yearLengthMs(internalYear) - 1 }
  }
  const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
  if (resolved === 'month') {
    const start = offsetMsFromUtcParts(internalYear, parts.month, 1)
    return { startOffsetMs: start, endOffsetMs: start + daysInMonth(internalYear, parts.month) * MS_PER_DAY - 1 }
  }
  if (resolved === 'day') {
    const start = offsetMsFromUtcParts(internalYear, parts.month, parts.day)
    return { startOffsetMs: start, endOffsetMs: start + MS_PER_DAY - 1 }
  }
  if (resolved === 'hour') {
    const start = offsetMsFromUtcParts(internalYear, parts.month, parts.day, parts.hour)
    return { startOffsetMs: start, endOffsetMs: start + MS_PER_HOUR - 1 }
  }
  const start = offsetMsFromUtcParts(internalYear, parts.month, parts.day, parts.hour, parts.minute)
  return { startOffsetMs: start, endOffsetMs: start + MS_PER_MINUTE - 1 }
}

export function compareInstants(leftYear, leftOffsetMs, rightYear, rightOffsetMs) {
  if (leftYear !== rightYear) return leftYear < rightYear ? -1 : 1
  const left = clampOffsetMs(leftYear, leftOffsetMs)
  const right = clampOffsetMs(rightYear, rightOffsetMs)
  return left === right ? 0 : left < right ? -1 : 1
}

export function instantInInclusiveRange(year, offsetMs, startYear, startOffsetMs, endYear, endOffsetMs) {
  if (compareInstants(year, offsetMs, startYear, startOffsetMs) < 0) return false
  if (compareInstants(year, offsetMs, endYear, endOffsetMs) > 0) return false
  return true
}

export function datedBoundActiveAt(bound, selectedYear, selectedOffsetMs, grain) {
  if (!bound || bound.year == null) return true
  const precision = isTemporalPrecision(bound.precision) ? bound.precision : 'year'
  const yearSpan = precisionYearInterval(bound.year, precision)
  const earliest = Number.isSafeInteger(bound.earliest) ? bound.earliest : yearSpan.earliest
  const latest = Number.isSafeInteger(bound.latest) ? bound.latest : yearSpan.latest
  const navigable = navigablePrecision(grain ?? 'year')
  if (navigable === 'year' || !isSubYearPrecision(precision)) {
    return selectedYear >= earliest && selectedYear <= latest
  }
  const offsets = precisionOffsetInterval(bound.year, precision, bound.offsetMs ?? 0)
  return instantInInclusiveRange(
    selectedYear,
    selectedOffsetMs ?? 0,
    earliest,
    offsets.startOffsetMs,
    latest,
    offsets.endOffsetMs,
  )
}

export function validityActiveAt(from, to, selectedYear, selectedOffsetMs, grain) {
  if (from && from.year != null) {
    const precision = isTemporalPrecision(from.precision) ? from.precision : 'year'
    const yearSpan = precisionYearInterval(from.year, precision)
    const earliest = Number.isSafeInteger(from.earliest) ? from.earliest : yearSpan.earliest
    const navigable = navigablePrecision(grain ?? 'year')
    if (navigable === 'year' || !isSubYearPrecision(precision)) {
      if (selectedYear < earliest) return false
    } else {
      const offsets = precisionOffsetInterval(from.year, precision, from.offsetMs ?? 0)
      if (compareInstants(selectedYear, selectedOffsetMs ?? 0, earliest, offsets.startOffsetMs) < 0) return false
    }
  }
  if (to && to.year != null) {
    const precision = isTemporalPrecision(to.precision) ? to.precision : 'year'
    const yearSpan = precisionYearInterval(to.year, precision)
    const latest = Number.isSafeInteger(to.latest) ? to.latest : yearSpan.latest
    const navigable = navigablePrecision(grain ?? 'year')
    if (navigable === 'year' || !isSubYearPrecision(precision)) {
      if (selectedYear > latest) return false
    } else {
      const offsets = precisionOffsetInterval(to.year, precision, to.offsetMs ?? 0)
      if (compareInstants(selectedYear, selectedOffsetMs ?? 0, latest, offsets.endOffsetMs) > 0) return false
    }
  }
  return true
}

function ordinal(value) {
  const abs = Math.abs(value)
  const mod100 = abs % 100
  if (mod100 >= 11 && mod100 <= 13) return `${abs}th`
  const mod10 = abs % 10
  if (mod10 === 1) return `${abs}st`
  if (mod10 === 2) return `${abs}nd`
  if (mod10 === 3) return `${abs}rd`
  return `${abs}th`
}

function eraWord(internalYear) {
  return internalYear <= 0 ? 'BCE' : 'CE'
}

function centuryNumber(internalYear) {
  return internalYear > 0 ? Math.ceil(internalYear / 100) : Math.ceil((1 - internalYear) / 100)
}

function millenniumNumber(internalYear) {
  return internalYear > 0 ? Math.ceil(internalYear / 1000) : Math.ceil((1 - internalYear) / 1000)
}

function decadeLabel(internalYear) {
  if (internalYear > 0) {
    const start = Math.floor(internalYear / 10) * 10
    if (start < 10) return '1–9 CE'
    return `${start}s CE`
  }
  const bce = 1 - internalYear
  if (bce < 10) return '1–9 BCE'
  const endBce = Math.floor(bce / 10) * 10
  return `${endBce}s BCE`
}

function clockLabel(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function calendarDateLabel(internalYear, month, day) {
  return `${day} ${MONTH_NAMES[month - 1]} ${formatInternalYear(internalYear)}`
}

export function formatPrecisionPhrase(internalYear, precision = 'year', offsetMs = 0) {
  const resolved = assertTemporalPrecision(precision)
  if (resolved === 'millennium') return `around the ${ordinal(millenniumNumber(internalYear))} millennium ${eraWord(internalYear)}`
  if (resolved === 'century') return `around the ${ordinal(centuryNumber(internalYear))} century ${eraWord(internalYear)}`
  if (resolved === 'decade') {
    const label = decadeLabel(internalYear)
    return label.includes('–') ? `around ${label}` : `around the ${label}`
  }
  if (resolved === 'year') return formatInternalYear(internalYear)
  const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
  if (resolved === 'month') return `sometime that ${MONTH_NAMES[parts.month - 1]}, ${formatInternalYear(internalYear)}`
  const date = calendarDateLabel(internalYear, parts.month, parts.day)
  if (resolved === 'day') return date
  if (resolved === 'hour') {
    const period = parts.hour < 12 ? 'morning' : parts.hour < 18 ? 'afternoon' : 'evening'
    return `the ${period} of ${date}`
  }
  return `${date}, ${clockLabel(parts.hour, parts.minute)}`
}

export function formatInstantReadout(internalYear, precision = 'year', offsetMs = 0) {
  const resolved = assertTemporalPrecision(precision)
  if (!SUB_YEAR.has(resolved)) return formatInternalYear(internalYear)
  const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
  if (resolved === 'month') return `${MONTH_NAMES[parts.month - 1]} ${formatInternalYear(internalYear)}`
  const date = calendarDateLabel(internalYear, parts.month, parts.day)
  if (resolved === 'day') return date
  return `${date}, ${clockLabel(parts.hour, parts.minute)}`
}

export function grainLabel(precision) {
  const navigable = navigablePrecision(precision ?? 'year')
  if (navigable === 'hour') return 'By the hour'
  if (navigable === 'day') return 'By the day'
  if (navigable === 'month') return 'By the month'
  return 'By the year'
}

export function stepMsForGrain(grain, internalYear, offsetMs = 0) {
  const navigable = navigablePrecision(grain)
  if (navigable === 'hour') return MS_PER_HOUR
  if (navigable === 'day') return MS_PER_DAY
  if (navigable === 'month') {
    const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
    return daysInMonth(internalYear, parts.month) * MS_PER_DAY
  }
  return yearLengthMs(internalYear)
}

export function addInstant(internalYear, offsetMs, deltaMs, minYear, maxYear) {
  let year = internalYear
  let offset = clampOffsetMs(year, offsetMs) + deltaMs
  while (offset < 0) {
    if (year <= minYear) return { year: minYear, offsetMs: 0 }
    year -= 1
    offset += yearLengthMs(year)
  }
  while (offset >= yearLengthMs(year)) {
    offset -= yearLengthMs(year)
    if (year >= maxYear) return { year: maxYear, offsetMs: yearLengthMs(maxYear) - 1 }
    year += 1
  }
  return { year, offsetMs: offset }
}

// Piecewise log/linear world timeline: deep time is reachable without flattening
// the last two millennia into a sliver. Direct year entry bypasses this map.
export function timeAxisKnots(minYear, maxYear) {
  const knots = [{ t: 0, year: minYear }]
  const candidates = [
    { t: 0.42, year: 1 },
    { t: 0.72, year: 1500 },
  ]
  for (const candidate of candidates) {
    if (candidate.year > minYear && candidate.year < maxYear) knots.push(candidate)
  }
  knots.push({ t: 1, year: maxYear })
  const span = knots[knots.length - 1].t - knots[0].t || 1
  return knots.map((knot, index, all) => ({
    t: (knot.t - all[0].t) / span,
    year: knot.year,
    mode: index === 0 ? 'start' : knot.year <= 1 ? 'log' : 'linear',
  }))
}

function interpolateYear(startYear, endYear, fraction, mode) {
  if (mode === 'log') {
    const shift = 1 - startYear
    const start = Math.log(startYear + shift)
    const end = Math.log(endYear + shift)
    return Math.exp(start + (end - start) * fraction) - shift
  }
  return startYear + (endYear - startYear) * fraction
}

function yearFraction(startYear, endYear, year, mode) {
  if (mode === 'log') {
    const shift = 1 - startYear
    const start = Math.log(startYear + shift)
    const end = Math.log(endYear + shift)
    if (end === start) return 0
    return (Math.log(year + shift) - start) / (end - start)
  }
  if (endYear === startYear) return 0
  return (year - startYear) / (endYear - startYear)
}

export function timeAxisPosition(internalYear, minYear, maxYear) {
  const year = Math.min(maxYear, Math.max(minYear, internalYear))
  const knots = timeAxisKnots(minYear, maxYear)
  for (let index = 1; index < knots.length; index += 1) {
    const previous = knots[index - 1]
    const next = knots[index]
    if (year <= next.year || index === knots.length - 1) {
      const local = yearFraction(previous.year, next.year, year, next.mode)
      return previous.t + (next.t - previous.t) * Math.min(1, Math.max(0, local))
    }
  }
  return 1
}

export function timeAxisYear(position, minYear, maxYear) {
  const t = Math.min(1, Math.max(0, position))
  const knots = timeAxisKnots(minYear, maxYear)
  for (let index = 1; index < knots.length; index += 1) {
    const previous = knots[index - 1]
    const next = knots[index]
    if (t <= next.t || index === knots.length - 1) {
      const span = next.t - previous.t || 1
      const local = (t - previous.t) / span
      return Math.round(interpolateYear(previous.year, next.year, local, next.mode))
    }
  }
  return maxYear
}

export const TIME_SLIDER_STEPS = 10_000

export function yearToSliderPosition(internalYear, minYear, maxYear) {
  return Math.round(timeAxisPosition(internalYear, minYear, maxYear) * TIME_SLIDER_STEPS)
}

export function sliderPositionToYear(position, minYear, maxYear) {
  return timeAxisYear(position / TIME_SLIDER_STEPS, minYear, maxYear)
}

const BCE_RANGE_IN_LABEL = /(\d+)\s*[-–]\s*(\d+)\s*BCE\b/i
const BCE_YEAR_IN_LABEL = /(\d+)\s*BCE\b/gi

export function bceMagnitudesFromLabel(label) {
  if (typeof label !== 'string') return []
  const range = label.match(BCE_RANGE_IN_LABEL)
  if (range) return [Number(range[1]), Number(range[2])]
  const magnitudes = []
  for (const match of label.matchAll(BCE_YEAR_IN_LABEL)) magnitudes.push(Number(match[1]))
  return magnitudes
}

export function authoredClaimFollowsBceConvention(claim) {
  if (!claim || typeof claim !== 'object') return { ok: false, reason: 'missing' }
  if (claim.axis !== 'historical') return { ok: true }
  const magnitudes = bceMagnitudesFromLabel(claim.label ?? '')
  if (magnitudes.length === 0) return { ok: true }
  const years = [claim.startYear, claim.endYear, claim.representativeYear].filter((year) => Number.isSafeInteger(year))
  for (const magnitude of magnitudes) {
    const expected = internalYearFromBce(magnitude)
    if (!years.includes(expected)) {
      return { ok: false, magnitude, expected, years, label: claim.label }
    }
  }
  return { ok: true }
}

export function temporalColumnsFromStatement(statement) {
  if (!statement || !Number.isSafeInteger(statement.year)) {
    return { year: null, precision: null, earliest: null, latest: null, offsetMs: null }
  }
  const precision = precisionFromWikidata(statement.precision)
  const interval = precisionYearInterval(statement.year, precision)
  return {
    year: statement.year,
    precision,
    earliest: interval.earliest,
    latest: interval.latest,
    offsetMs: offsetMsFromWikidataRawTime(statement.year, statement.rawTime, precision),
  }
}

export function emptyTemporalColumns() {
  return { year: null, precision: null, earliest: null, latest: null, offsetMs: null }
}

export function selectTemporalColumn(statements, pick) {
  if (!Array.isArray(statements) || statements.length === 0) return emptyTemporalColumns()
  const columns = statements.map((statement) => temporalColumnsFromStatement(statement)).filter((column) => column.year != null)
  if (columns.length === 0) return emptyTemporalColumns()
  return columns.reduce((current, candidate) => {
    if (pick === 'earliest') {
      const currentBound = current.earliest ?? current.year
      const candidateBound = candidate.earliest ?? candidate.year
      if (candidateBound !== currentBound) return candidateBound < currentBound ? candidate : current
    } else {
      const currentBound = current.latest ?? current.year
      const candidateBound = candidate.latest ?? candidate.year
      if (candidateBound !== currentBound) return candidateBound > currentBound ? candidate : current
    }
    const currentRank = PRECISION_RANK[current.precision] ?? PRECISION_RANK.year
    const candidateRank = PRECISION_RANK[candidate.precision] ?? PRECISION_RANK.year
    return candidateRank < currentRank ? candidate : current
  })
}
