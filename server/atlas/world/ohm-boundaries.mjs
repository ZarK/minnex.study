// The OpenHistoricalMap borders pack: every dated country-level boundary from a pinned
// OpenHistoricalMap snapshot (scripts/data/build-ohm-boundaries.mjs), used offline as an
// independent second source for which realm held a place in a year, under what name and
// Wikidata id, and from when to when.

export const OHM_BOUNDARIES_RESOURCE_ID = 'ohm-boundaries'
export const OHM_BOUNDARIES_SCHEMA_VERSION = 1
export const OHM_OFFLINE_RESOURCE_ID = 'ohm-offline'
export const OHM_OFFLINE_ASSET_ID = 'ohm-pmtiles'

// OpenHistoricalMap writes years as given ("-44" is 44 BCE, its decimal-date example; a year
// "0000" is read as 1 BCE). The atlas's internal calendar has a year 0 for 1 BCE, so a negative
// year n becomes n + 1. "1814-01-14", "1814", "-0044" → 1814, 1814, -43; null when unreadable.
export function ohmInternalYear(value) {
  const match = /^\s*(-?)(\d{1,6})(?:-\d{1,2}(?:-\d{1,2})?)?\s*$/.exec(String(value ?? ''))
  if (!match) return null
  const year = Number(match[2])
  if (match[1] === '-') return 1 - year
  return year
}
