#!/usr/bin/env node
// Builds the OpenHistoricalMap dated country-borders pack (ohm-boundaries.sqlite) directly
// from a CC0 OpenHistoricalMap planet PBF snapshot using osmium tags-filter + osmium export,
// producing the exact schema, R-tree index, simplified geometries, and metadata contract
// expected by server/atlas/world/ohm-boundaries.mjs, realm-reconciliation-ingest.mjs, and
// server/validators.mjs (no Overpass rate limits, reproducible from a single PBF).
//
// Usage:
//   node scripts/data/build-ohm-boundaries-from-pbf.mjs <planet.osm.pbf> <output.sqlite> [--keep-temp]
//
// OpenHistoricalMap data is CC0-1.0 (feature-level terms may add attribution requirements).

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

import { OHM_BOUNDARIES_SCHEMA_VERSION, ohmInternalYear } from '../../server/atlas/world/ohm-boundaries.mjs'

const WORLD_TOLERANCE = 0.05
const DETAIL_TOLERANCE = 0.005

export function findOsmiumBinary() {
  for (const candidate of [process.env.OSMIUM_BIN, '/opt/homebrew/bin/osmium', '/usr/local/bin/osmium', 'osmium']) {
    if (!candidate) continue
    if (candidate === 'osmium' || fs.existsSync(candidate)) return candidate
  }
  throw new Error('osmium binary not found; install osmium-tool or set OSMIUM_BIN')
}

export function ringArea(ring) {
  let sum = 0
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    sum += (ring[previous][0] - ring[index][0]) * (ring[previous][1] + ring[index][1])
  }
  return sum / 2
}

// Douglas-Peucker on a closed ring, keeping it closed and at least a triangle (matches build-ohm-boundaries.mjs).
export function simplifyRing(ring, tolerance) {
  if (ring.length <= 5) {
    return ring.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5])
  }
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
      const d = length === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / length
      if (d > distance) { distance = d; farthest = index }
    }
    if (farthest >= 0 && distance > tolerance) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  const simplified = ring
    .filter((_, index) => keep[index])
    .map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5])
  return simplified.length >= 4 ? simplified : null
}

export function simplifyPolygons(polygons, tolerance) {
  const result = []
  for (const polygon of polygons) {
    const outer = simplifyRing(polygon[0], tolerance)
    if (!outer) continue
    result.push([outer, ...polygon.slice(1).map((ring) => simplifyRing(ring, tolerance)).filter(Boolean)])
  }
  return result
}

export function isCountryLevelBoundary(tags) {
  if (!tags || typeof tags !== 'object') return false
  if (tags.boundary === 'administrative') return String(tags.admin_level ?? '') === '2'
  if (tags.boundary === 'historical' || tags.boundary === 'historic') {
    const level = tags.admin_level
    return level === undefined || level === null || String(level) === '' || String(level) === '2'
  }
  return false
}

export function polygonCoordinates(geometry) {
  if (!geometry) return []
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0) {
    return [geometry.coordinates]
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0) {
    return geometry.coordinates
  }
  return []
}

async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

function readPlanetTimestamp(osmiumBin, pbfPath) {
  for (const key of ['header.option.timestamp', 'header.option.osmosis_replication_timestamp', 'data.timestamp.last']) {
    try {
      const value = execFileSync(osmiumBin, ['fileinfo', '-g', key, pbfPath], { encoding: 'utf8' }).trim()
      if (value) return value
    } catch {
      // try next metadata key
    }
  }
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export async function buildOhmBoundariesFromPbf({ pbfPath, outputPath, keepTemp = false, osmiumBin = findOsmiumBinary() }) {
  if (!fs.existsSync(pbfPath)) throw new Error(`Input planet PBF does not exist: ${pbfPath}`)
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true })

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-boundaries-'))
  const allBoundariesPbf = path.join(tempDir, 'boundaries-all.osm.pbf')
  const countryBoundariesPbf = path.join(tempDir, 'boundaries-country.osm.pbf')
  const exportConfigPath = path.join(tempDir, 'osmium-export.json')

  try {
    console.log(`[ohm-boundaries] hashing ${path.basename(pbfPath)}...`)
    const snapshotFingerprint = await sha256File(pbfPath)
    const databaseTimestamp = readPlanetTimestamp(osmiumBin, pbfPath)
    console.log(`[ohm-boundaries] planet timestamp=${databaseTimestamp} sha256=${snapshotFingerprint}`)

    console.log('[ohm-boundaries] filtering boundary relations with osmium tags-filter...')
    execFileSync(
      osmiumBin,
      ['tags-filter', '--no-progress', '-O', pbfPath, 'r/boundary=administrative', 'r/boundary=historical', 'r/boundary=historic', '-o', allBoundariesPbf],
      { stdio: 'inherit' },
    )
    execFileSync(
      osmiumBin,
      ['tags-filter', '--no-progress', '-O', allBoundariesPbf, 'r/admin_level=2', 'r/boundary=historical', 'r/boundary=historic', '-o', countryBoundariesPbf],
      { stdio: 'inherit' },
    )

    // Ensure relation boundary areas export cleanly with @type/@id and all tags preserved.
    fs.writeFileSync(exportConfigPath, JSON.stringify({
      attributes: { type: true, id: true, version: false, changeset: false, timestamp: false, uid: false, user: false, way_nodes: false },
      format_options: {},
      linear_tags: false,
      area_tags: true,
      exclude_tags: [],
      include_tags: [],
    }, null, 2))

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

    const insert = database.prepare('INSERT OR REPLACE INTO boundaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const insertBounds = database.prepare('INSERT OR REPLACE INTO boundary_bounds VALUES (?, ?, ?, ?, ?)')
    const seenIds = new Set()

    let written = 0
    let skipped = 0

    database.exec('BEGIN')
    const exporter = spawn(
      osmiumBin,
      ['export', '--no-progress', '--geometry-types=polygon', '-c', exportConfigPath, '-f', 'geojsonseq', countryBoundariesPbf],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let stderr = ''
    exporter.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })

    const lines = readline.createInterface({ input: exporter.stdout, crlfDelay: Infinity })
    for await (const rawLine of lines) {
      const trimmed = rawLine.replace(/^\u001e/, '').trim()
      if (!trimmed) continue
      const feature = JSON.parse(trimmed)
      const rawProps = feature.properties ?? {}
      if (rawProps['@type'] !== 'relation') continue
      const relationId = Number.parseInt(String(rawProps['@id'] ?? ''), 10)
      if (!Number.isSafeInteger(relationId) || seenIds.has(relationId)) continue

      const tags = {}
      for (const [k, v] of Object.entries(rawProps)) {
        if (!k.startsWith('@')) tags[k] = v
      }
      if (!isCountryLevelBoundary(tags)) continue

      const polygons = polygonCoordinates(feature.geometry)
      const startYear = ohmInternalYear(tags.start_date)
      if (polygons.length === 0 || startYear === null) {
        skipped += 1
        continue
      }

      const detail = simplifyPolygons(polygons, DETAIL_TOLERANCE)
      const world = simplifyPolygons(polygons, WORLD_TOLERANCE)
      if (detail.length === 0) {
        skipped += 1
        continue
      }

      let minLon = Infinity
      let minLat = Infinity
      let maxLon = -Infinity
      let maxLat = -Infinity
      for (const polygon of polygons) {
        for (const [x, y] of polygon[0]) {
          if (x < minLon) minLon = x
          if (x > maxLon) maxLon = x
          if (y < minLat) minLat = y
          if (y > maxLat) maxLat = y
        }
      }
      if (!Number.isFinite(minLon) || !Number.isFinite(minLat) || !Number.isFinite(maxLon) || !Number.isFinite(maxLat)) {
        skipped += 1
        continue
      }

      const area = polygons.reduce(
        (total, polygon) => total + Math.abs(ringArea(polygon[0])) - polygon.slice(1).reduce((inner, ring) => inner + Math.abs(ringArea(ring)), 0),
        0,
      )
      const endYear = ohmInternalYear(tags.end_date)
      const wikidataId = /^Q\d+$/.test(tags.wikidata ?? '') ? tags.wikidata : null

      insert.run(
        relationId,
        tags.name ?? null,
        tags['name:en'] ?? null,
        wikidataId,
        tags.start_date ?? null,
        tags.end_date ?? null,
        startYear,
        endYear,
        minLon,
        minLat,
        maxLon,
        maxLat,
        Math.max(0, area),
        JSON.stringify({ type: 'MultiPolygon', coordinates: world.length ? world : detail }),
        JSON.stringify({ type: 'MultiPolygon', coordinates: detail }),
        JSON.stringify(tags),
      )
      insertBounds.run(relationId, minLon, maxLon, minLat, maxLat)
      seenIds.add(relationId)
      written += 1
    }

    const exitCode = await new Promise((resolve, reject) => {
      exporter.on('error', reject)
      exporter.on('close', resolve)
    })
    if (exitCode !== 0) {
      database.exec('ROLLBACK')
      database.close()
      throw new Error(`osmium export exited with code ${exitCode}: ${stderr.trim()}`)
    }

    const metadata = {
      schema_version: String(OHM_BOUNDARIES_SCHEMA_VERSION),
      source: 'OpenHistoricalMap',
      license: 'CC0-1.0 (feature-level terms may add attribution requirements)',
      attribution: 'OpenHistoricalMap contributors',
      query: 'osmium tags-filter r/boundary=administrative r/boundary=historical (country-level admin_level=2)',
      source_planet: path.basename(pbfPath),
      database_timestamp: databaseTimestamp,
      snapshot_fingerprint: snapshotFingerprint,
      boundary_count: String(written),
      skipped_count: String(skipped),
    }
    const insertMetadata = database.prepare('INSERT INTO pack_metadata VALUES (?, ?)')
    for (const [name, value] of Object.entries(metadata)) insertMetadata.run(name, value)

    database.exec('COMMIT')
    database.exec('VACUUM')
    database.close()

    const outputBytes = fs.statSync(outputPath).size
    const outputSha256 = await sha256File(outputPath)
    console.log(`[ohm-boundaries] wrote ${written} boundaries (${skipped} skipped) to ${outputPath} (${(outputBytes / 1e6).toFixed(2)} MB, sha256=${outputSha256})`)
    return { written, skipped, outputBytes, outputSha256, snapshotFingerprint, databaseTimestamp }
  } finally {
    if (!keepTemp) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = process.argv.slice(2)
  const keepTemp = args.includes('--keep-temp')
  const positional = args.filter((arg) => !arg.startsWith('--'))
  const [pbfPath, outputPath] = positional
  if (!pbfPath || !outputPath) {
    console.error('Usage: node scripts/data/build-ohm-boundaries-from-pbf.mjs <planet.osm.pbf> <output.sqlite> [--keep-temp]')
    process.exit(1)
  }
  await buildOhmBoundariesFromPbf({ pbfPath, outputPath, keepTemp })
}
