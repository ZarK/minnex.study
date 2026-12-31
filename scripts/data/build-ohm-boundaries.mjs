// Builds the OpenHistoricalMap borders pack (ohm-boundaries.sqlite) from the snapshot that
// fetch-ohm-boundaries.mjs pinned: every dated country-level boundary, its names, Wikidata id and
// dates in the atlas's calendar, its rings assembled from member ways, and two simplified
// geometries (world and detail) behind an R-tree for point and area questions.
//
//   node scripts/data/build-ohm-boundaries.mjs <ohm-snapshot-dir> <output.sqlite>
//
// Dates: OpenHistoricalMap writes years as given, so "-44" is 44 BCE (its decimal-date example);
// the atlas's internal calendar has a year 0 for 1 BCE, so a negative year n becomes n + 1. A year
// "0000" is read as 1 BCE. Month and day are kept as given in the text columns.

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

import { OHM_BOUNDARIES_SCHEMA_VERSION, ohmInternalYear } from '../../server/atlas/world/ohm-boundaries.mjs'

const WORLD_TOLERANCE = 0.05
const DETAIL_TOLERANCE = 0.005

const [snapshotDir, outputPath] = process.argv.slice(2)
if (!snapshotDir || !outputPath) throw new Error('Usage: build-ohm-boundaries.mjs <ohm-snapshot-dir> <output.sqlite>')

const key = ([x, y]) => `${x.toFixed(7)},${y.toFixed(7)}`

// Joins ways into closed rings by matching endpoints; open leftovers are dropped.
function assembleRings(ways) {
  const pool = ways.filter((way) => way.length >= 2).map((way) => [...way])
  const rings = []
  while (pool.length > 0) {
    let ring = pool.pop()
    let grew = true
    while (grew && key(ring[0]) !== key(ring[ring.length - 1])) {
      grew = false
      const end = key(ring[ring.length - 1])
      for (let index = 0; index < pool.length; index += 1) {
        const way = pool[index]
        if (key(way[0]) === end) { ring = ring.concat(way.slice(1)); pool.splice(index, 1); grew = true; break }
        if (key(way[way.length - 1]) === end) { ring = ring.concat([...way].reverse().slice(1)); pool.splice(index, 1); grew = true; break }
      }
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring)
  }
  return rings
}

function ringArea(ring) {
  let sum = 0
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    sum += (ring[previous][0] - ring[index][0]) * (ring[previous][1] + ring[index][1])
  }
  return sum / 2
}

function pointInRing(x, y, ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index]
    const [xj, yj] = ring[previous]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Douglas–Peucker on a closed ring, keeping it closed and at least a triangle.
function simplifyRing(ring, tolerance) {
  if (ring.length <= 5) return ring
  const keep = new Uint8Array(ring.length)
  keep[0] = 1
  keep[ring.length - 1] = 1
  const stack = [[0, ring.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()
    const [ax, ay] = ring[first]
    const [bx, by] = ring[last]
    const dx = bx - ax
    const dy = by - ay
    const length = Math.hypot(dx, dy)
    let farthest = -1
    let distance = 0
    for (let index = first + 1; index < last; index += 1) {
      const [px, py] = ring[index]
      // A closed ring starts and ends on one point: there the distance is to that point.
      const d = length === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / length
      if (d > distance) { distance = d; farthest = index }
    }
    if (farthest >= 0 && distance > tolerance) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  const simplified = ring.filter((_, index) => keep[index]).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5])
  return simplified.length >= 4 ? simplified : null
}

// Outer rings with the inner rings that fall inside them, as GeoJSON MultiPolygon coordinates.
function multiPolygon(outers, inners) {
  const polygons = outers.map((ring) => [ring])
  for (const inner of inners) {
    const [x, y] = inner[0]
    const host = polygons.find((polygon) => pointInRing(x, y, polygon[0]))
    if (host) host.push(inner)
  }
  return polygons
}

function simplify(polygons, tolerance) {
  const result = []
  for (const polygon of polygons) {
    const outer = simplifyRing(polygon[0], tolerance)
    if (!outer) continue
    result.push([outer, ...polygon.slice(1).map((ring) => simplifyRing(ring, tolerance)).filter(Boolean)])
  }
  return result
}

const manifest = JSON.parse(fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8'))
fs.rmSync(outputPath, { force: true })
const database = new DatabaseSync(outputPath)
database.exec(`
  PRAGMA journal_mode = OFF;
  CREATE TABLE pack_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE boundaries (
    id INTEGER PRIMARY KEY,
    name TEXT,
    name_en TEXT,
    wikidata_id TEXT,
    start_date TEXT,
    end_date TEXT,
    start_year INTEGER,
    end_year INTEGER,
    min_lon REAL NOT NULL, min_lat REAL NOT NULL, max_lon REAL NOT NULL, max_lat REAL NOT NULL,
    area_degrees REAL NOT NULL,
    geometry_world_json TEXT NOT NULL,
    geometry_detail_json TEXT NOT NULL,
    tags_json TEXT NOT NULL
  ) STRICT;
  CREATE VIRTUAL TABLE boundary_bounds USING rtree(id, min_lon, max_lon, min_lat, max_lat);
  CREATE INDEX boundaries_wikidata ON boundaries(wikidata_id);
  CREATE INDEX boundaries_years ON boundaries(start_year, end_year);
`)
const insert = database.prepare(`INSERT INTO boundaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
const insertBounds = database.prepare('INSERT INTO boundary_bounds VALUES (?, ?, ?, ?, ?)')
let written = 0
let skipped = 0
const snapshotHash = createHash('sha256')
database.exec('BEGIN')
for (const batch of manifest.batches) {
  const compressed = fs.readFileSync(path.join(snapshotDir, 'batches', batch.file))
  const digest = createHash('sha256').update(compressed).digest('hex')
  if (digest !== batch.sha256) throw new Error(`${batch.file} does not match its pinned SHA-256`)
  snapshotHash.update(digest)
  const json = JSON.parse(gunzipSync(compressed).toString())
  for (const relation of json.elements) {
    const tags = relation.tags ?? {}
    const ways = (role) => (relation.members ?? [])
      .filter((member) => member.type === 'way' && (member.role || 'outer') === role && Array.isArray(member.geometry))
      .map((member) => member.geometry.filter(Boolean).map((point) => [point.lon, point.lat]))
    const outers = assembleRings(ways('outer'))
    const inners = assembleRings(ways('inner'))
    const startYear = ohmInternalYear(tags.start_date)
    if (outers.length === 0 || startYear === null) { skipped += 1; continue }
    // Rings run counter-clockwise for outers in GeoJSON; the atlas's point tests do not care.
    const polygons = multiPolygon(outers, inners)
    const detail = simplify(polygons, DETAIL_TOLERANCE)
    const world = simplify(polygons, WORLD_TOLERANCE)
    if (detail.length === 0) { skipped += 1; continue }
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity
    for (const polygon of polygons) for (const [x, y] of polygon[0]) {
      minLon = Math.min(minLon, x); maxLon = Math.max(maxLon, x); minLat = Math.min(minLat, y); maxLat = Math.max(maxLat, y)
    }
    const area = polygons.reduce((total, polygon) => total + Math.abs(ringArea(polygon[0])) - polygon.slice(1).reduce((inner, ring) => inner + Math.abs(ringArea(ring)), 0), 0)
    const endYear = ohmInternalYear(tags.end_date)
    insert.run(
      relation.id, tags.name ?? null, tags['name:en'] ?? null, /^Q\d+$/.test(tags.wikidata ?? '') ? tags.wikidata : null,
      tags.start_date ?? null, tags.end_date ?? null, startYear, endYear,
      minLon, minLat, maxLon, maxLat, area,
      JSON.stringify({ type: 'MultiPolygon', coordinates: world.length ? world : detail }),
      JSON.stringify({ type: 'MultiPolygon', coordinates: detail }),
      JSON.stringify(tags),
    )
    insertBounds.run(relation.id, minLon, maxLon, minLat, maxLat)
    written += 1
  }
}
const metadata = {
  schema_version: String(OHM_BOUNDARIES_SCHEMA_VERSION),
  source: 'OpenHistoricalMap',
  license: 'CC0-1.0 (feature-level terms may add attribution requirements)',
  attribution: 'OpenHistoricalMap contributors',
  query: manifest.query,
  overpass: manifest.source,
  database_timestamp: manifest.snapshot,
  snapshot_fingerprint: snapshotHash.digest('hex'),
  boundary_count: String(written),
  skipped_count: String(skipped),
}
const insertMetadata = database.prepare('INSERT INTO pack_metadata VALUES (?, ?)')
for (const [name, value] of Object.entries(metadata)) insertMetadata.run(name, value)
database.exec('COMMIT')
database.exec('VACUUM')
database.close()
console.log(`wrote ${written} boundaries (${skipped} without rings or a start date) to ${outputPath}`)
