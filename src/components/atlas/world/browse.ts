// Pure helpers behind choosing a row in the atlas's List: a year inside the feature's own
// validity period, and the box its installed geometry covers (the map frames that box).
// Nothing here invents data — an undated feature yields a null year decision (the caller keeps
// the current year and says so), and the box is derived purely from the feature's own
// coordinates.
//
// Kept dependency-free on purpose: tests/world-atlas-browse.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear here.

// Decides the year the map should show for a feature valid over [startYear, endYear] (either
// side may be open/null). Returns null when the feature carries no dates at all — the caller
// keeps the current year and announces that honestly. If the current year already falls inside
// the validity period it is kept unchanged; otherwise the NEAREST bound inside the period is
// chosen (clamped to the atlas's own year domain), so jumping to an 800-600 BCE realm from a
// present-day map lands just inside its era instead of centuries away.
export function yearWithinValidity(
  currentYear: number,
  startYear: number | null,
  endYear: number | null,
  minimumYear: number,
  maximumYear: number,
): number | null {
  if (startYear === null && endYear === null) return null
  const clamp = (year: number) => Math.min(maximumYear, Math.max(minimumYear, year))
  if (startYear !== null && currentYear < startYear) return clamp(startYear)
  if (endYear !== null && currentYear > endYear) return clamp(endYear)
  return currentYear
}

export interface GeometryBounds {
  west: number
  south: number
  east: number
  north: number
}

// Walks any GeoJSON coordinate nesting (Point, LineString, Polygon, MultiPolygon, …) and
// returns the lon/lat bounding box, or null when no finite coordinate pair exists.
export function geometryBounds(coordinates: unknown): GeometryBounds | null {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  const visit = (value: unknown) => {
    if (!Array.isArray(value)) return
    if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      if (!Number.isFinite(value[0]) || !Number.isFinite(value[1])) return
      west = Math.min(west, value[0])
      east = Math.max(east, value[0])
      south = Math.min(south, value[1])
      north = Math.max(north, value[1])
      return
    }
    for (const child of value) visit(child)
  }
  visit(coordinates)
  if (!Number.isFinite(west) || !Number.isFinite(south)) return null
  return { west, south, east, north }
}
