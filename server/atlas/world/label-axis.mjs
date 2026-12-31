// Longest-extent label axis for a polygon ring set. Used so water names can
// sit on a line (`symbol-placement: line`) the way engraved atlas plates curve
// a sea name, falling back to a point for small features.

export function labelAxisForPolygon(rings) {
  if (!Array.isArray(rings) || rings.length === 0) return null
  const ring = rings[0]
  if (!Array.isArray(ring) || ring.length < 3) return null
  const points = []
  for (const pair of ring) {
    if (!Array.isArray(pair) || pair.length < 2) continue
    const lon = Number(pair[0])
    const lat = Number(pair[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    points.push([lon, lat])
  }
  if (points.length < 3) return null

  const center = centroid(points)
  let xx = 0
  let yy = 0
  let xy = 0
  for (const [lon, lat] of points) {
    const dx = lon - center[0]
    const dy = lat - center[1]
    xx += dx * dx
    yy += dy * dy
    xy += dx * dy
  }
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy)
  const dir = [Math.cos(theta), Math.sin(theta)]
  let minS = Infinity
  let maxS = -Infinity
  for (const [lon, lat] of points) {
    const s = (lon - center[0]) * dir[0] + (lat - center[1]) * dir[1]
    if (s < minS) minS = s
    if (s > maxS) maxS = s
  }
  const span = maxS - minS
  if (!(span > 0)) return { type: 'Point', coordinates: center }
  // Features shorter than ~0.35° read as points (a small lake or a tight fjord).
  if (span < 0.35) return { type: 'Point', coordinates: center }
  const pad = span * 0.2
  return {
    type: 'LineString',
    coordinates: [
      [center[0] + dir[0] * (minS + pad), center[1] + dir[1] * (minS + pad)],
      [center[0] + dir[0] * (maxS - pad), center[1] + dir[1] * (maxS - pad)],
    ],
  }
}

function centroid(points) {
  let lon = 0
  let lat = 0
  for (const point of points) {
    lon += point[0]
    lat += point[1]
  }
  return [lon / points.length, lat / points.length]
}
