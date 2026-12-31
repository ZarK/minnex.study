// The List's self-explaining counts: a group says how many of its things are on the map
// here and, when the worldwide total for the shown year is known, how many there are in all
// that year ("11 here · 45 in 48 CE"). A total it cannot stand behind is never shown.
//
// Kept dependency-free on purpose: tests/browse-counts.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear.

export function listCountLabel(here: number, total: number | null | undefined, yearLabel: string): string {
  const shown = `${here.toLocaleString('en-US')} here`
  if (typeof total !== 'number' || !Number.isFinite(total) || total < here) return shown
  return `${shown} · ${total.toLocaleString('en-US')} in ${yearLabel}`
}

// Worldwide totals may only pair with "here" counts drawn from the very same year and zoom
// as the DISPLAYED scene. During a year scrub the previous scene stays on screen while its
// replacement loads, and the lighter counts request can resolve first — pairing against the
// selected year instead of the displayed scene would then put two different years side by
// side. Anything unpaired shows the "here" count alone.
export function pairedWorldTotals<Totals extends { year: { internal: number }; zoom: number }>(
  totals: Totals | null,
  displayedScene: { year: { internal: number }; zoom: number } | null,
): Totals | null {
  if (!totals || !displayedScene) return null
  if (totals.year.internal !== displayedScene.year.internal) return null
  if (totals.zoom !== displayedScene.zoom) return null
  return totals
}
