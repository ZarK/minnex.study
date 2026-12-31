// Client-side helpers for the worldwide historical year axis. Years are
// internal astronomical integers (0 is 1 BCE, negative further into BCE,
// positive CE); no year zero is ever displayed. These mirror
// server/atlas/world/calendar.mjs exactly — the two are covered by the same
// boundary expectations in tests.

export const MINIMUM_WORLD_YEAR = -9999

export function maximumWorldYear(): number {
  return new Date().getUTCFullYear()
}

// Digit grouping is reserved for five-digit deep-time years ("10,000 BCE"):
// a grouped four-digit year ("1,983 CE") reads as a typo, not a year.
function formatYearMagnitude(magnitude: number): string {
  return magnitude >= 10_000 ? magnitude.toLocaleString('en-US') : String(magnitude)
}

export function formatHistoricalYear(internalYear: number): string {
  if (!Number.isSafeInteger(internalYear)) return ''
  if (internalYear <= 0) return `${formatYearMagnitude(1 - internalYear)} BCE`
  return `${formatYearMagnitude(internalYear)} CE`
}

export function formatHistoricalYearSpan(startYear: number | null | undefined, endYear: number | null | undefined): string {
  const start = typeof startYear === 'number' ? startYear : null
  const end = typeof endYear === 'number' ? endYear : null
  if (start === null && end === null) return 'No date is available'
  if (start === null) return `Until ${formatHistoricalYear(end as number)}`
  if (end === null) return `From ${formatHistoricalYear(start)}`
  if (start === end) return formatHistoricalYear(start)
  return `${formatHistoricalYear(start)} – ${formatHistoricalYear(end)}`
}

// Normalizes unambiguous historical BC/AD date, range, century, and millennium markers in external
// encyclopedia summaries to match Study's consistent BCE/CE notation without touching non-date acronyms.
export function normalizeHistoricalEraNotation(text: string): string {
  if (!text) return text
  return text
    .replace(
      /(\b\d{1,4}(?:\s*[–—-]\s*(?:c\.\s*)?\d{1,4})?)\s*(?:B\.C\.E\.|B\.C\.|BCE|BC)(?=[^\p{L}]|$)/gu,
      '$1 BCE',
    )
    .replace(
      /(\b(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:\s*(?:to|or|and|[–—-])\s*(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth))?\s+(?:century|centuries|millennium|millennia))\s+(?:B\.C\.E\.|B\.C\.|BCE|BC)(?=[^\p{L}]|$)/giu,
      '$1 BCE',
    )
    .replace(
      /(\b\d{1,4}(?:\s*[–—-]\s*\d{1,4})?)\s*(?:A\.D\.|AD)(?=[^\p{L}]|$)/gu,
      '$1 CE',
    )
    .replace(
      /\b(?:A\.D\.|AD)\s+(\d{1,4}(?:\s*[–—-]\s*\d{1,4})?)\b/gu,
      '$1 CE',
    )
    .replace(
      /(\b(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:\s*(?:to|or|and|[–—-])\s*(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth))?\s+(?:century|centuries|millennium|millennia))\s+(?:A\.D\.|AD)(?=[^\p{L}]|$)/giu,
      '$1 CE',
    )
}

// Parses direct consumer year entry ("450 BCE", "1200", "800 ce", "-450").
// Bare numbers are CE when positive; a bare negative is historical BCE input.
// "0" is rejected: no year zero exists on the consumer axis.
export function parseHistoricalYearInput(text: string): number | null {
  const entry = parseHistoricalYearEntry(text)
  return entry.kind === 'ok' ? entry.year : null
}

// The discriminated form the year-entry field uses so a well-formed year the
// atlas simply does not cover ("10,001 BCE", "2050") gets a range message
// rather than a format lecture.
export type HistoricalYearEntry =
  | { kind: 'ok'; year: number }
  | { kind: 'invalid' }
  | { kind: 'out-of-range' }

export function parseHistoricalYearEntry(text: string): HistoricalYearEntry {
  // Commas are digit grouping ("10,000 BCE" — the formatter's own output) and
  // are stripped; runs of whitespace collapse so "450  BCE" still parses.
  const cleaned = String(text ?? '').trim().replaceAll(',', '').replace(/\s+/g, ' ')
  const match = cleaned.match(/^(-?\d{1,6})\s*(bce?|ce?|ad|bc)?$/i)
  if (!match) return { kind: 'invalid' }
  const magnitude = Number(match[1])
  const era = (match[2] ?? '').toLowerCase()
  if (!Number.isSafeInteger(magnitude)) return { kind: 'invalid' }
  let internal: number
  if (era === 'bc' || era === 'bce' || era === 'b') {
    if (magnitude < 1) return { kind: 'invalid' }
    internal = 1 - magnitude
  } else if (era === 'ce' || era === 'ad' || era === 'c') {
    if (magnitude < 1) return { kind: 'invalid' }
    internal = magnitude
  } else {
    if (magnitude === 0) return { kind: 'invalid' }
    internal = magnitude < 0 ? 1 + magnitude : magnitude
  }
  if (internal < MINIMUM_WORLD_YEAR || internal > maximumWorldYear()) return { kind: 'out-of-range' }
  return { kind: 'ok', year: internal }
}

// Era-dependent stepping for keyboard and playback: deep time moves in larger
// strides so crossing millennia never takes hundreds of key presses.
export function eraStepForYear(internalYear: number): number {
  if (internalYear < -4999) return 250
  if (internalYear < -999) return 50
  if (internalYear < 1700) return 10
  return 1
}

export type NavigableTimeGrain = 'year' | 'month' | 'day' | 'hour'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
export const MS_PER_MINUTE = 60_000
export const MS_PER_HOUR = 3_600_000
export const MS_PER_DAY = 86_400_000
export const TIME_SLIDER_STEPS = 10_000
const NAVIGABLE_GRAINS: readonly NavigableTimeGrain[] = ['year', 'month', 'day', 'hour']

function isLeapYear(internalYear: number): boolean {
  return internalYear % 4 === 0 && (internalYear % 100 !== 0 || internalYear % 400 === 0)
}

function daysInMonth(internalYear: number, month: number): number {
  if (month === 2 && isLeapYear(internalYear)) return 29
  return DAYS_IN_MONTH[month - 1] ?? 30
}

function daysInYear(internalYear: number): number {
  return isLeapYear(internalYear) ? 366 : 365
}

export function yearLengthMs(internalYear: number): number {
  return daysInYear(internalYear) * MS_PER_DAY
}

export function clampOffsetMs(internalYear: number, offsetMs: number): number {
  const max = yearLengthMs(internalYear) - 1
  if (!Number.isFinite(offsetMs)) return 0
  return Math.min(Math.max(0, Math.trunc(offsetMs)), max)
}

export function offsetMsFromUtcParts(internalYear: number, month = 1, day = 1, hour = 0, minute = 0): number {
  let dayOfYear = day
  for (let preceding = 1; preceding < month; preceding += 1) dayOfYear += daysInMonth(internalYear, preceding)
  return (dayOfYear - 1) * MS_PER_DAY + hour * MS_PER_HOUR + minute * MS_PER_MINUTE
}

export function utcPartsFromOffsetMs(internalYear: number, offsetMs: number): { year: number; month: number; day: number; hour: number; minute: number } {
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

export function isNavigableTimeGrain(value: string | null | undefined): value is NavigableTimeGrain {
  return typeof value === 'string' && (NAVIGABLE_GRAINS as readonly string[]).includes(value)
}

export function navigableTimeGrain(value: string | null | undefined): NavigableTimeGrain {
  if (value === 'minute') return 'hour'
  return isNavigableTimeGrain(value) ? value : 'year'
}

export function isSubYearGrain(grain: string | null | undefined): boolean {
  const navigable = navigableTimeGrain(grain)
  return navigable === 'month' || navigable === 'day' || navigable === 'hour'
}

function clockLabel(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function formatInstantReadout(internalYear: number, grain: string | null | undefined = 'year', offsetMs = 0): string {
  const navigable = navigableTimeGrain(grain)
  if (navigable === 'year') return formatHistoricalYear(internalYear)
  const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
  if (navigable === 'month') return `${MONTH_NAMES[parts.month - 1]} ${formatHistoricalYear(internalYear)}`
  const date = `${parts.day} ${MONTH_NAMES[parts.month - 1]} ${formatHistoricalYear(internalYear)}`
  if (navigable === 'day') return date
  return `${date}, ${clockLabel(parts.hour, parts.minute)}`
}

export function grainLabel(grain: string | null | undefined): string {
  const navigable = navigableTimeGrain(grain)
  if (navigable === 'hour') return 'By the hour'
  if (navigable === 'day') return 'By the day'
  if (navigable === 'month') return 'By the month'
  return 'By the year'
}

export function stepMsForGrain(grain: string | null | undefined, internalYear: number, offsetMs = 0): number {
  const navigable = navigableTimeGrain(grain)
  if (navigable === 'hour') return MS_PER_HOUR
  if (navigable === 'day') return MS_PER_DAY
  if (navigable === 'month') {
    const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
    return daysInMonth(internalYear, parts.month) * MS_PER_DAY
  }
  return yearLengthMs(internalYear)
}

export function addInstant(
  internalYear: number,
  offsetMs: number,
  deltaMs: number,
  minYear: number,
  maxYear: number,
): { year: number; offsetMs: number } {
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

// The slider's anchor years, spread evenly along the track: the same years as the era labels
// under it, so each label sits where its year is, and every era gets the same room. Deep time
// (10,000 years before the Bronze Age) shares one stretch; the centuries with the most mapped
// history get the most track.
export const TIME_AXIS_ANCHOR_YEARS = [-9999, -1399, -249, 117, 750, 1279, 1500, 1800] as const

function timeAxisKnots(minYear: number, maxYear: number): readonly { t: number; year: number; mode: 'start' | 'linear' }[] {
  const years = [minYear, ...TIME_AXIS_ANCHOR_YEARS.filter((year) => year > minYear && year < maxYear), maxYear]
  return years.map((year, index) => ({ t: index / (years.length - 1), year, mode: index === 0 ? 'start' : 'linear' }))
}

function interpolateYear(startYear: number, endYear: number, fraction: number, _mode: string): number {
  return startYear + (endYear - startYear) * fraction
}

function yearFraction(startYear: number, endYear: number, year: number, _mode: string): number {
  if (endYear === startYear) return 0
  return (year - startYear) / (endYear - startYear)
}

export function yearToSliderPosition(internalYear: number, minYear: number, maxYear: number): number {
  const year = Math.min(maxYear, Math.max(minYear, internalYear))
  const knots = timeAxisKnots(minYear, maxYear)
  for (let index = 1; index < knots.length; index += 1) {
    const previous = knots[index - 1]
    const next = knots[index]
    if (year <= next.year || index === knots.length - 1) {
      const local = yearFraction(previous.year, next.year, year, next.mode)
      return Math.round((previous.t + (next.t - previous.t) * Math.min(1, Math.max(0, local))) * TIME_SLIDER_STEPS)
    }
  }
  return TIME_SLIDER_STEPS
}

export function sliderPositionToYear(position: number, minYear: number, maxYear: number): number {
  const t = Math.min(1, Math.max(0, position / TIME_SLIDER_STEPS))
  const knots = timeAxisKnots(minYear, maxYear)
  for (let index = 1; index < knots.length; index += 1) {
    const previous = knots[index - 1]
    const next = knots[index]
    if (t <= next.t || index === knots.length - 1) {
      const span = next.t - previous.t || 1
      return Math.round(interpolateYear(previous.year, next.year, (t - previous.t) / span, next.mode))
    }
  }
  return maxYear
}

export function fineSliderMax(internalYear: number, grain: NavigableTimeGrain): number {
  if (grain === 'month') return 11
  if (grain === 'day') return daysInYear(internalYear) - 1
  if (grain === 'hour') return daysInYear(internalYear) * 24 - 1
  return TIME_SLIDER_STEPS
}

export function offsetMsToFineSlider(internalYear: number, offsetMs: number, grain: NavigableTimeGrain): number {
  const parts = utcPartsFromOffsetMs(internalYear, offsetMs)
  if (grain === 'month') return parts.month - 1
  if (grain === 'day') return Math.floor(clampOffsetMs(internalYear, offsetMs) / MS_PER_DAY)
  if (grain === 'hour') return Math.floor(clampOffsetMs(internalYear, offsetMs) / MS_PER_HOUR)
  return yearToSliderPosition(internalYear, MINIMUM_WORLD_YEAR, maximumWorldYear())
}

export function fineSliderToOffsetMs(internalYear: number, sliderValue: number, grain: NavigableTimeGrain): number {
  if (grain === 'month') {
    const month = Math.min(12, Math.max(1, Math.trunc(sliderValue) + 1))
    return offsetMsFromUtcParts(internalYear, month, 1)
  }
  if (grain === 'day') {
    const maxDay = daysInYear(internalYear) - 1
    return Math.min(maxDay, Math.max(0, Math.trunc(sliderValue))) * MS_PER_DAY
  }
  if (grain === 'hour') {
    const maxHour = daysInYear(internalYear) * 24 - 1
    return Math.min(maxHour, Math.max(0, Math.trunc(sliderValue))) * MS_PER_HOUR
  }
  return 0
}
