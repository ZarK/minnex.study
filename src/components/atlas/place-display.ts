// Consumer display names for corpus places. Installed gazetteers distinguish same-named
// records with a bare trailing number ("Kiriathaim 1", "Kiriathaim 2" in OpenBible) — a data
// identity detail readers should never have to care about. These helpers strip that suffix
// everywhere a place name renders (map labels, popups, panels, lists) while the raw label and
// id stay internal for correctness, and give co-listed duplicates a meaningful plain-English
// distinction ("another place named Kiriathaim") instead of the bare digit.
//
// Kept dependency-free on purpose: tests/atlas-place-display.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear here.

// "Kiriathaim 1" -> "Kiriathaim". Only a lone trailing integer after a space is treated as a
// disambiguator; a label that is nothing but digits is left untouched (stripping would erase
// the whole name), and inner numbers ("On 1" strips, "1 Samuel road" would not) are kept.
export function displayPlaceName(label: string): string {
  if (typeof label !== 'string') return ''
  const trimmed = label.trim()
  const stripped = trimmed.replace(/\s+\d+$/, '')
  return stripped.length > 0 ? stripped : trimmed
}

export interface NamedPlaceLike {
  id: string
  label: string
}

// For one visible list of places: maps each place id to an optional secondary hint. A unique
// display name needs none (null); when several listed places share a display name, every
// occurrence after the first gets "another place named X", so rows stay distinguishable
// without exposing the raw numeric suffix. Identity stays on the id, never the wording.
export function placeNameDistinctions(places: readonly NamedPlaceLike[]): ReadonlyMap<string, string | null> {
  const seenCounts = new Map<string, number>()
  const distinctions = new Map<string, string | null>()
  for (const place of places) {
    const name = displayPlaceName(place.label)
    const key = name.toLowerCase()
    const priorCount = seenCounts.get(key) ?? 0
    seenCounts.set(key, priorCount + 1)
    if (distinctions.has(place.id)) continue
    distinctions.set(place.id, priorCount > 0 ? `another place named ${name}` : null)
  }
  return distinctions
}
