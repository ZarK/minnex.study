// Label priority for the map's symbol layers (design/map-implementation-plan.md P2):
// when collision runs out of room, the renderer keeps the most important names.
// MapLibre sorts symbol-sort-key ASCENDING, so a smaller key wins placement.
//
// Kept dependency-free on purpose: tests/label-priority.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear.

// Corpus and context places rank by attestation: the most-referenced place wins the
// contested space (a capital cited hundreds of times beats a hamlet cited once).
// Unattested places sort after every attested one, stably by name length so shorter
// (usually better-known) names win among equals rather than insertion order deciding.
export function placeLabelSortKey(referenceCount: number | null | undefined, name: string): number {
  const count = typeof referenceCount === 'number' && Number.isFinite(referenceCount) && referenceCount > 0
    ? referenceCount
    : 0
  if (count > 0) return -count
  return 1000 + Math.min(name.length, 999)
}

// Landmarks rank by their recorded prominence (Wikidata sitelink count when the scene
// carries it): Jerusalem beats a minor tell. Unranked landmarks fall back to the same
// name-length tiebreak, after every ranked one.
export function landmarkLabelSortKey(sitelinkCount: number | null | undefined, name: string): number {
  const links = typeof sitelinkCount === 'number' && Number.isFinite(sitelinkCount) && sitelinkCount > 0
    ? sitelinkCount
    : 0
  if (links > 0) return -links
  return 1000 + Math.min(name.length, 999)
}
