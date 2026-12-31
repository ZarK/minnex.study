import { readFile } from 'node:fs/promises'

// Radiocarbon calibration against the official 2020 curves.
//
// Atmospheric records use IntCal20 north of an approximate seasonal ITCZ
// envelope, SHCal20 south of it, and a fixed 50:50 curve mixture (computed in
// F14C space following the OxCal curve-mixing equations) inside it. Records
// whose material needs a local marine reservoir correction are retained but
// never placed on the calendar timeline, because p3k14c does not carry the
// required local correction for Marine20.
//
// The ±15° global band is an explicit coarse approximation of the source
// paper's seasonal ITCZ guidance.

export const CALIBRATION_ALGORITHM_VERSION = 1

const MARINE_MATERIAL = /\b(marine|freshwater|shell|mollusc|clam|oyster|mussel|cockle|limpet|fish|whale|seal|walrus|coral|otolith|aquatic)\b/i
const ITCZ_ENVELOPE_DEGREES = 15
const MIXED_CURVE_ID = 'intcal20-shcal20-50-50'
const LIBBY_MEAN_LIFE_YEARS = 8033

// curvePaths: { intcal20, shcal20, marine20 } absolute file paths.
export async function loadRadiocarbonCalibrator(curvePaths) {
  const curves = new Map()
  for (const id of ['intcal20', 'shcal20', 'marine20']) {
    const path = curvePaths[id]
    if (!path) throw new Error(`RADIOCARBON_CALIBRATION_FILE_MISSING:${id}`)
    curves.set(id, parseCurve(id, await readFile(path, 'utf8')))
  }
  curves.set(MIXED_CURVE_ID, mixCurves(curves.get('intcal20'), curves.get('shcal20')))
  return new RadiocarbonCalibrator(curves)
}

export function needsReservoirCorrection(material, taxa) {
  return MARINE_MATERIAL.test(`${material ?? ''} ${taxa ?? ''}`)
}

class RadiocarbonCalibrator {
  constructor(curves) {
    this.curves = curves
    this.cache = new Map()
  }

  calibrate({ ageBp, error, latitude, material, taxa }) {
    if (!Number.isFinite(ageBp) || !Number.isFinite(error) || error <= 0) {
      return { status: 'unavailable', reason: 'invalid radiocarbon age or error' }
    }
    if (needsReservoirCorrection(material, taxa)) {
      return { status: 'unavailable', curve: 'marine20', reason: 'local marine reservoir correction is not available' }
    }
    const selection = selectAtmosphericCurve(latitude)
    const key = `${selection.curve}:${ageBp}:${error}`
    if (this.cache.has(key)) return this.cache.get(key)
    const result = {
      ...calibrateAgainstCurve(this.curves.get(selection.curve), ageBp, error),
      regionRule: selection.regionRule,
    }
    this.cache.set(key, result)
    return result
  }
}

function selectAtmosphericCurve(latitude) {
  if (latitude > ITCZ_ENVELOPE_DEGREES) {
    return {
      curve: 'intcal20',
      regionRule: 'IntCal20 north of the approximate seasonal ITCZ envelope',
    }
  }
  if (latitude < -ITCZ_ENVELOPE_DEGREES) {
    return {
      curve: 'shcal20',
      regionRule: 'SHCal20 south of the approximate seasonal ITCZ envelope',
    }
  }
  return {
    curve: MIXED_CURVE_ID,
    regionRule: 'fixed 50:50 IntCal20 and SHCal20 curve mixture inside an approximate seasonal ITCZ envelope',
  }
}

function parseCurve(id, text) {
  const points = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const [calendarBp, radiocarbonAge, sigma] = line.split(',').slice(0, 3).map(Number)
    if (![calendarBp, radiocarbonAge, sigma].every(Number.isFinite) || sigma <= 0) {
      throw new Error(`RADIOCARBON_CURVE_ROW_INVALID:${id}:${line}`)
    }
    points.push({ calendarBp, radiocarbonAge, sigma, step: 1 })
  }
  if (points.length < 1000) throw new Error(`RADIOCARBON_CURVE_INCOMPLETE:${id}:${points.length}`)
  return prepareCurve(id, points)
}

function mixCurves(firstCurve, secondCurve) {
  if (firstCurve.points.length !== secondCurve.points.length) throw new Error('RADIOCARBON_MIXED_CURVE_GRID_MISMATCH')
  const points = firstCurve.points.map((first, index) => {
    const second = secondCurve.points[index]
    if (first.calendarBp !== second.calendarBp) throw new Error(`RADIOCARBON_MIXED_CURVE_GRID_MISMATCH:${first.calendarBp}:${second.calendarBp}`)
    return mixF14cCurvePoint(first, second)
  })
  return prepareCurve(MIXED_CURVE_ID, points)
}

export function mixF14cCurvePoint(first, second, secondProportion = 0.5) {
  if (first.calendarBp !== second.calendarBp || secondProportion < 0 || secondProportion > 1) {
    throw new Error('RADIOCARBON_MIXED_CURVE_POINT_INVALID')
  }
  const firstProportion = 1 - secondProportion
  const firstFraction = Math.exp(-first.radiocarbonAge / LIBBY_MEAN_LIFE_YEARS)
  const secondFraction = Math.exp(-second.radiocarbonAge / LIBBY_MEAN_LIFE_YEARS)
  const firstSigmaFraction = firstFraction * first.sigma / LIBBY_MEAN_LIFE_YEARS
  const secondSigmaFraction = secondFraction * second.sigma / LIBBY_MEAN_LIFE_YEARS
  const mixedFraction = firstProportion * firstFraction + secondProportion * secondFraction
  const mixedSigmaFraction = firstProportion * firstSigmaFraction + secondProportion * secondSigmaFraction
  return {
    calendarBp: first.calendarBp,
    radiocarbonAge: -LIBBY_MEAN_LIFE_YEARS * Math.log(mixedFraction),
    sigma: LIBBY_MEAN_LIFE_YEARS * mixedSigmaFraction / mixedFraction,
    step: 1,
  }
}

function prepareCurve(id, points) {
  points.sort((first, second) => first.calendarBp - second.calendarBp)
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[Math.max(0, index - 1)].calendarBp
    const next = points[Math.min(points.length - 1, index + 1)].calendarBp
    points[index].step = Math.max(1, (next - previous) / (index === 0 || index === points.length - 1 ? 1 : 2))
  }
  const byRadiocarbonAge = [...points].sort((first, second) => first.radiocarbonAge - second.radiocarbonAge || first.calendarBp - second.calendarBp)
  return {
    id,
    points,
    byRadiocarbonAge,
    minRadiocarbonAge: byRadiocarbonAge[0].radiocarbonAge,
    maxRadiocarbonAge: byRadiocarbonAge.at(-1).radiocarbonAge,
  }
}

function calibrateAgainstCurve(curve, ageBp, error) {
  if (ageBp < curve.minRadiocarbonAge - 8 * error || ageBp > curve.maxRadiocarbonAge + 8 * error) {
    return { status: 'unavailable', curve: curve.id, reason: 'measurement is outside the published atmospheric curve' }
  }
  const curveAllowance = ageBp < 13_000 ? 100 : ageBp < 20_000 ? 250 : 1_200
  const searchWindow = Math.max(500, 8 * (error + curveAllowance))
  const start = lowerBound(curve.byRadiocarbonAge, ageBp - searchWindow)
  const end = upperBound(curve.byRadiocarbonAge, ageBp + searchWindow)
  const candidates = curve.byRadiocarbonAge.slice(start, end).map((point) => {
    const variance = error * error + point.sigma * point.sigma
    return {
      point,
      logLikelihood: -0.5 * ((ageBp - point.radiocarbonAge) ** 2 / variance + Math.log(variance)),
    }
  })
  if (!candidates.length) return { status: 'unavailable', curve: curve.id, reason: 'no calibration probability falls on the published curve' }
  const maxLogLikelihood = Math.max(...candidates.map((candidate) => candidate.logLikelihood))
  const distribution = candidates
    .map(({ point, logLikelihood }) => ({ point, weight: Math.exp(logLikelihood - maxLogLikelihood) * point.step }))
    .filter((candidate) => candidate.weight > 1e-14)
    .sort((first, second) => first.point.calendarBp - second.point.calendarBp)
  const total = distribution.reduce((sum, candidate) => sum + candidate.weight, 0)
  if (!(total > 0)) return { status: 'unavailable', curve: curve.id, reason: 'calibration probability is empty' }
  const lower = weightedQuantile(distribution, total, 0.025)
  const median = weightedQuantile(distribution, total, 0.5)
  const upper = weightedQuantile(distribution, total, 0.975)
  return {
    status: 'calibrated',
    curve: curve.id,
    calendarYear: Math.round(1950 - median.calendarBp),
    calendarFrom: Math.round(1950 - upper.calendarBp),
    calendarTo: Math.round(1950 - lower.calendarBp),
    medianCalendarBp: median.calendarBp,
    interval: 'equal-tailed 95 percent',
  }
}

function weightedQuantile(distribution, total, quantile) {
  const target = total * quantile
  let cumulative = 0
  for (const candidate of distribution) {
    cumulative += candidate.weight
    if (cumulative >= target) return candidate.point
  }
  return distribution.at(-1).point
}

function lowerBound(points, value) {
  let low = 0; let high = points.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (points[middle].radiocarbonAge < value) low = middle + 1
    else high = middle
  }
  return low
}

function upperBound(points, value) {
  let low = 0; let high = points.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (points[middle].radiocarbonAge <= value) low = middle + 1
    else high = middle
  }
  return low
}
