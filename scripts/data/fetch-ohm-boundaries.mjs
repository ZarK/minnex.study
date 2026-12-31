// Fetches every country-level boundary (boundary=administrative, admin_level=2) from the
// OpenHistoricalMap Overpass service with full geometry, in throttled batches, as the raw
// snapshot the OpenHistoricalMap borders pack is built from (build-ohm-boundaries.mjs). Each
// batch is stored gzip-compressed with its SHA-256 in a manifest that pins the snapshot to the
// service's database timestamp. Re-running resumes: finished batches are kept.
//
//   node scripts/data/fetch-ohm-boundaries.mjs <output-directory>
//
// OpenHistoricalMap data is CC0 (feature-level terms may add attribution requirements).

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const OVERPASS = 'https://overpass-api.openhistoricalmap.org/api/interpreter'
const USER_AGENT = 'OfflineAtlasBuilder/1.0 (offline atlas pack build)'
const BATCH = 50
const PAUSE_MS = 3000

const output = process.argv[2]
if (!output) throw new Error('Usage: fetch-ohm-boundaries.mjs <output-directory>')
fs.mkdirSync(path.join(output, 'batches'), { recursive: true })
const manifestPath = path.join(output, 'manifest.json')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function overpass(query) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'user-agent': USER_AGENT, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }),
    })
    const text = await response.text()
    if (response.ok && text.trimStart().startsWith('{')) return text
    if (attempt >= 6) throw new Error(`Overpass failed (${response.status}): ${text.slice(0, 200)}`)
    const wait = Math.min(120_000, 10_000 * attempt)
    console.log(`  Overpass ${response.status}; waiting ${wait / 1000}s (attempt ${attempt})`)
    await sleep(wait)
  }
}

const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null
let ids
let snapshot
if (manifest) {
  ids = manifest.relationIds
  snapshot = manifest.snapshot
} else {
  const listing = JSON.parse(await overpass('[out:json][timeout:240];relation["boundary"="administrative"]["admin_level"="2"];out ids;'))
  ids = listing.elements.map((element) => element.id).sort((left, right) => left - right)
  snapshot = listing.osm3s.timestamp_osm_base
}
const state = manifest ?? { source: OVERPASS, query: 'relation["boundary"="administrative"]["admin_level"="2"]; out geom', snapshot, relationIds: ids, batches: [] }
const done = new Set(state.batches.map((batch) => batch.index))

for (let index = 0; index * BATCH < ids.length; index += 1) {
  if (done.has(index)) continue
  const batchIds = ids.slice(index * BATCH, (index + 1) * BATCH)
  const text = await overpass(`[out:json][timeout:240];relation(id:${batchIds.join(',')});out geom;`)
  const parsed = JSON.parse(text)
  const compressed = gzipSync(Buffer.from(text))
  const file = `batch-${String(index).padStart(4, '0')}.json.gz`
  fs.writeFileSync(path.join(output, 'batches', file), compressed)
  state.batches.push({
    index,
    file,
    relations: parsed.elements.length,
    databaseTimestamp: parsed.osm3s.timestamp_osm_base,
    bytes: compressed.length,
    sha256: createHash('sha256').update(compressed).digest('hex'),
  })
  state.batches.sort((left, right) => left.index - right.index)
  fs.writeFileSync(manifestPath, JSON.stringify(state, null, 2))
  console.log(`batch ${index + 1}/${Math.ceil(ids.length / BATCH)}: ${parsed.elements.length} relations, ${(compressed.length / 1e6).toFixed(1)} MB`)
  await sleep(PAUSE_MS)
}
const relations = state.batches.reduce((total, batch) => total + batch.relations, 0)
console.log(`done: ${relations} of ${ids.length} relations, snapshot ${state.snapshot}`)
