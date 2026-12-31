// Pure helpers for laying out TemporalClaims along an axis (spec 6.4/8.9: historical BCE/CE
// years, narrative order, or composition date -- never collapsed to one). The connections
// view's time strip uses these to place a claim's range on its own axis.

import type { TemporalClaim } from '../../domain/atlas'

export type TimelineAxis = TemporalClaim['axis']

export interface AxisDomain {
  max: number
  min: number
}

// [start, end] in the claim's own axis units: signed years for historical/composition,
// narrativeIndex for narrative-order (rendered as a point, not a range, by the caller).
export function claimRange(claim: TemporalClaim): readonly [number, number] {
  if (claim.axis === 'narrative-order') {
    const index = claim.narrativeIndex ?? 0
    return [index, index]
  }
  const start = claim.startYear ?? claim.endYear ?? 0
  const end = claim.endYear ?? claim.startYear ?? 0
  return start <= end ? [start, end] : [end, start]
}

export function formatAxisValue(value: number, axis: TimelineAxis): string {
  if (axis === 'narrative-order') return `#${Math.round(value)}`
  const rounded = Math.round(value)
  if (rounded <= 0) return `${1 - rounded} BCE`
  return `${rounded} CE`
}

// Percent-of-domain position (0..100), clamped, for placing a value along the axis.
export function positionPercent(value: number, domain: AxisDomain): number {
  const span = domain.max - domain.min
  if (span <= 0) return 50
  return Math.min(Math.max(((value - domain.min) / span) * 100, 0), 100)
}
