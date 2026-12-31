// Journey arc geometry (design/map-implementation-plan.md P3): the hand-inked route
// language. Every leg follows the real great circle between its two places, bowed gently
// to the right of its direction of travel. The bow is the same share of every leg's length,
// so short hops and long crossings curve alike; a leg that would run through another place
// bows the other way or a little further instead (LEG_BOWS, chosen in journey-map.ts). (A
// trip back between the same two places is the same line, drawn on the way out's own arc:
// journey-map.ts.) Runs split cleanly at the antimeridian. Everything here is pure math over [longitude, latitude] pairs — no map,
// no fetches — precomputed once per journey.
//
// The great-circle interpolation is the standard spherical linear interpolation
// (slerp) over unit vectors; ~30 lines of math kept in-repo on purpose rather than
// pulling a geometry dependency for it.
//
// Kept dependency-free on purpose: tests/journey-arcs.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear.

export type LonLatPair = readonly [number, number]

const EARTH_RADIUS_KM = 6371
// Two places closer than this are one spot: two names for one hill (Salem and the Lord Will
// Provide), streets a few doors apart (Rue Servandoni and Rue Férou), or a confluence the data
// gives both rivers. A leg between them is a revisit, not a journey worth drawing; the stop
// list says "Same spot"; and the map never zooms in to part them (journey-map.ts).
export const SAME_SPOT_KM = 0.2
// How far the middle of a leg leaves its great circle, as a share of the leg's length.
const BOW_SHARE = 0.05

// Which way a leg bows, to the right of travel (1) or to the left (-1), and how far, as a share
// of its length.
export interface LegBow {
  side: 1 | -1
  share: number
}

// The bows a leg may take, the usual one first: the other side, then further either way, for
// a leg that would otherwise run through another place on the map, or the badge beside it.
export const LEG_BOWS: readonly LegBow[] = [
  { side: 1, share: BOW_SHARE },
  { side: -1, share: BOW_SHARE },
  { side: 1, share: 2 * BOW_SHARE },
  { side: -1, share: 2 * BOW_SHARE },
  { side: 1, share: 3 * BOW_SHARE },
  { side: -1, share: 3 * BOW_SHARE },
]
// A very long leg bows no further than this (about 330 km), so an ocean crossing keeps the
// shape of its real route.
const MAXIMUM_BOW_RADIANS = (3 * Math.PI) / 180

const toRadians = (degrees: number) => (degrees * Math.PI) / 180
const toDegrees = (radians: number) => (radians * 180) / Math.PI

export function greatCircleDistanceKm(from: LonLatPair, to: LonLatPair): number {
  const phi1 = toRadians(from[1])
  const phi2 = toRadians(to[1])
  const deltaPhi = toRadians(to[1] - from[1])
  const deltaLambda = toRadians(to[0] - from[0])
  const a = Math.sin(deltaPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

type Vector = [number, number, number]

function toUnitVector(point: LonLatPair): Vector {
  const lambda = toRadians(point[0])
  const phi = toRadians(point[1])
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)]
}

function toLonLat(vector: readonly [number, number, number]): [number, number] {
  const [x, y, z] = vector
  return [toDegrees(Math.atan2(y, x)), toDegrees(Math.atan2(z, Math.hypot(x, y)))]
}

// The great circle from one place to another, inclusive of both ends, its middle pushed off
// the circle to the side of travel `bow` names by its share of the leg (smoothly, zero at both
// ends). The pole of the circle (from × to) lies to the left of travel, and every point of the
// circle is perpendicular to it, so rotating a point away from the pole moves it squarely
// sideways.
function bowedGreatCirclePoints(from: LonLatPair, to: LonLatPair, samples: number, bow: LegBow): [number, number][] {
  const a = toUnitVector(from)
  const b = toUnitVector(to)
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const omega = Math.acos(dot)
  const sinOmega = Math.sin(omega)
  if (sinOmega < 1e-9) return [[from[0], from[1]], [to[0], to[1]]]
  const pole: Vector = [
    (a[1] * b[2] - a[2] * b[1]) / sinOmega,
    (a[2] * b[0] - a[0] * b[2]) / sinOmega,
    (a[0] * b[1] - a[1] * b[0]) / sinOmega,
  ]
  const offset = Math.min(bow.share * omega, MAXIMUM_BOW_RADIANS)
  const points: [number, number][] = [[from[0], from[1]]]
  for (let step = 1; step < samples; step += 1) {
    const t = step / samples
    const scaleA = Math.sin((1 - t) * omega) / sinOmega
    const scaleB = Math.sin(t * omega) / sinOmega
    const onCircle: Vector = [scaleA * a[0] + scaleB * b[0], scaleA * a[1] + scaleB * b[1], scaleA * a[2] + scaleB * b[2]]
    const away = -bow.side * offset * Math.sin(Math.PI * t)
    const cosine = Math.cos(away)
    const sine = Math.sin(away)
    points.push(toLonLat([
      cosine * onCircle[0] + sine * pole[0],
      cosine * onCircle[1] + sine * pole[1],
      cosine * onCircle[2] + sine * pole[2],
    ]))
  }
  points.push([to[0], to[1]])
  return points
}

// Splits a point run wherever it jumps the antimeridian, interpolating the crossing
// latitude at ±180 so each part ends exactly on the line instead of sweeping 360°.
export function splitAtAntimeridian(points: readonly (readonly [number, number])[]): [number, number][][] {
  const parts: [number, number][][] = []
  let current: [number, number][] = []
  for (let index = 0; index < points.length; index += 1) {
    const point: [number, number] = [points[index][0], points[index][1]]
    if (current.length === 0) {
      current.push(point)
      continue
    }
    const previous = current[current.length - 1]
    const delta = point[0] - previous[0]
    if (Math.abs(delta) > 180) {
      // Interpolate the latitude where the segment meets the antimeridian.
      const previousUnwrapped = previous[0]
      const pointUnwrapped = point[0] + (delta > 0 ? -360 : 360)
      const span = pointUnwrapped - previousUnwrapped
      const boundary = previousUnwrapped < 0 ? -180 : 180
      const t = span === 0 ? 0 : (boundary - previousUnwrapped) / span
      const crossingLat = previous[1] + (point[1] - previous[1]) * t
      current.push([boundary, crossingLat])
      parts.push(current)
      current = [[-boundary, crossingLat], point]
    } else {
      current.push(point)
    }
  }
  if (current.length >= 2) parts.push(current)
  return parts.filter((part) => part.length >= 2)
}

// The arc for one journey leg: one or more coordinate runs (more than one only when a
// leg crosses the antimeridian), or null for a degenerate leg. Never invents a path for
// missing endpoints — callers skip unlocated stops before asking.
export function journeyLegArc(from: LonLatPair, to: LonLatPair, bow: LegBow = LEG_BOWS[0]): [number, number][][] | null {
  if (!Number.isFinite(from[0]) || !Number.isFinite(from[1]) || !Number.isFinite(to[0]) || !Number.isFinite(to[1])) return null
  const distance = greatCircleDistanceKm(from, to)
  if (distance < SAME_SPOT_KM) return null
  const samples = Math.min(96, Math.max(16, Math.round(distance / 60)))
  return splitAtAntimeridian(bowedGreatCirclePoints(from, to, samples, bow))
}
