// Shared time/place anchoring contracts for reference lists and Study Lists (spec 5.6: every
// list row quietly shows whether its passage appears on the map and whether it has a date, with
// matching filters). The server truth is GET /api/graph/reference-anchors
// (server/graph/reference-anchors.mjs): places come from the same installed place resolution the
// atlas uses, dates from the dated route events the chronology uses — nothing here is a new
// assertion, only a compact per-address summary of anchors that already exist.

import type { Address } from './corpus'

// The dated event that anchors a reference in time. `year` is the event claim's internal
// astronomical year (0 = 1 BCE) for sorting and atlas handoff — display always uses `timeLabel`
// (e.g. "c. 27 CE (ministry begins)"), which carries the claim's own approximation and dispute
// wording; never re-derive a display year from `year` when a timeLabel is present.
export interface AnchorEvent {
  id: string
  label: string
  year: number
  timeLabel: string
}

// One reference row's anchors. `placeCount` counts only places with real installed coordinates
// (a literary place with no proposed location does not appear on the map, so it does not count);
// `placeIds` is present exactly when placeCount > 0 and carries the ids the atlas can plot.
// `event` is present exactly when a dated event covers the address. A row with placeCount 0 and
// no event is honestly unanchored — not missing data.
export interface ReferenceAnchor {
  address: Address
  placeCount: number
  placeIds?: readonly string[]
  event?: AnchorEvent
}

// The shared filter vocabulary for anchor-aware lists: everything, only rows that appear on the
// map, or only rows with a date.
export type AnchorFilterValue = 'all' | 'on-map' | 'with-date'

export const ANCHOR_FILTER_VALUES: readonly AnchorFilterValue[] = ['all', 'on-map', 'with-date']

// The one filter predicate every anchor-aware list applies, so "On the map" means the same thing
// on every screen. An anchor still loading (null/undefined) matches only 'all': a narrowed list
// never shows a row it cannot yet vouch for — callers that prefer to keep rows visible while
// anchors load can check their own loading state before filtering.
export function matchesAnchorFilter(anchor: ReferenceAnchor | null | undefined, filter: AnchorFilterValue): boolean {
  if (filter === 'all') return true
  if (!anchor) return false
  if (filter === 'on-map') return anchor.placeCount > 0
  return anchor.event !== undefined
}
