// Worldwide coverage assertions against the REAL built atlas index, gated on
// MEMEX_STUDY_AUTHENTIC_DATA_ROOT: the named cases the product promises —
// Viking-age Scandinavia, the Italian city-state patchwork, Japanese polities
// through the ages, pre-colonial Africa, the pre-1492 Americas — plus the
// region balance of the worldwide landmark places pack when it is installed.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { EXCLUDED_PLACE_CLASSES } from '../server/atlas/world/wikidata-landmark-pipeline.mjs'
import {
  WORLD_LANDMARK_CHUNKS,
  WORLD_LANDMARK_COUNT,
  WORLD_LANDMARK_REGION_COUNTS,
} from '../server/resource-catalog-landmarks.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

async function openReadyIndex() {
  if (!authenticRoot) return null
  try {
    const state = JSON.parse(await readFile(join(authenticRoot, 'indexes', 'world-history-atlas', 'state.json'), 'utf8'))
    if (state?.status !== 'ready' || typeof state.activeIndex !== 'string') return null
    return new DatabaseSync(join(authenticRoot, 'indexes', 'world-history-atlas', state.activeIndex), { readOnly: true })
  } catch {
    return null
  }
}

// Polities whose bounding-box center falls inside the region box during the
// year — the same intersection the audit uses, avoiding giant-empire bounding
// boxes that merely graze a region.
function politiesAt(database, { west, east, south, north }, year) {
  return database.prepare(`
    SELECT t.name FROM territory_bounds b JOIN territories t ON t.id = b.id
    WHERE t.valid_from <= ? AND t.valid_to >= ?
      AND (b.min_lon + b.max_lon) / 2 BETWEEN ? AND ?
      AND (b.min_lat + b.max_lat) / 2 BETWEEN ? AND ?
  `).all(year, year, west, east, south, north).map((row) => row.name)
}

function territoryNames(database, pattern) {
  return database.prepare('SELECT DISTINCT name FROM territories WHERE name LIKE ?').all(pattern).map((row) => row.name)
}

test('the real index covers the named worldwide cases', { skip: !authenticRoot && 'MEMEX_STUDY_AUTHENTIC_DATA_ROOT is not set' }, async (context) => {
  const database = await openReadyIndex()
  if (!database) {
    context.skip('no ready world atlas index in the authentic data root')
    return
  }
  context.after(() => database.close())

  // Viking-age Scandinavia, 950 CE.
  const scandinavia = politiesAt(database, { west: 4, east: 32, south: 54, north: 71 }, 950)
  assert.ok(scandinavia.length >= 3, `Scandinavia at 950 CE holds ${scandinavia.length} polities`)
  assert.ok(scandinavia.some((name) => /Norway/.test(name)), scandinavia.join('; '))
  assert.ok(scandinavia.some((name) => /Denmark/.test(name)), scandinavia.join('; '))
  assert.ok(territoryNames(database, '%Viking%').length >= 1, 'Viking settlements must exist')

  // Italian city-states around 1300 CE.
  const italy = politiesAt(database, { west: 6.5, east: 19, south: 36, north: 47.5 }, 1300)
  for (const cityState of ['Republic of Genoa', 'Republic of Florence', 'Republic of Pisa', 'Papal States']) {
    assert.ok(italy.includes(cityState), `${cityState} must stand in Italy at 1300 CE (${italy.join('; ')})`)
  }
  assert.ok(territoryNames(database, 'Republic of Venice').length >= 1, 'Venice must exist as a polity')

  // Japanese polities through the ages.
  for (const era of ['Asuka Japan', 'Nara Japan', 'Heian Japan', 'Kamakura Shogunate', 'Ashikaga Shogunate', 'Tokugawa Shogunate', 'Ryukyu Kingdom']) {
    assert.ok(territoryNames(database, era).length >= 1, `${era} must exist`)
  }
  const japan1600 = politiesAt(database, { west: 128, east: 146, south: 30, north: 46 }, 1600)
  assert.ok(japan1600.includes('Tokugawa Shogunate'), japan1600.join('; '))

  // Pre-colonial Africa, 1400 CE.
  const africa = politiesAt(database, { west: -20, east: 52, south: -35, north: 38 }, 1400)
  assert.ok(africa.length >= 15, `Africa at 1400 CE holds ${africa.length} polities`)
  for (const realm of ['Mali Empire', 'Ethiopian Empire']) {
    assert.ok(africa.includes(realm), `${realm} must stand in Africa at 1400 CE`)
  }

  // The pre-1492 Americas show what the sources honestly hold.
  const americas1400 = politiesAt(database, { west: -170, east: -34, south: -56, north: 75 }, 1400)
  assert.ok(americas1400.length >= 4, `the Americas at 1400 CE hold ${americas1400.length} polities`)
  assert.ok(americas1400.some((name) => /Mayan|Tenochtitlan/.test(name)), americas1400.join('; '))
  assert.ok(territoryNames(database, 'Haudenosaunee').length >= 1, 'the Haudenosaunee must exist as a polity')
  assert.ok(territoryNames(database, '%Inca%').length >= 1, 'the Inca Empire must exist as a polity')

  // The landmark layer never implies emptiness: the credits record that the
  // realm source is incomplete rather than the land being empty.
  const cliopatria = database.prepare("SELECT metadata_json FROM sources WHERE id = 'cliopatria'").get()
  if (cliopatria) {
    const metadata = JSON.parse(cliopatria.metadata_json)
    if (metadata.coverage) {
      assert.match(metadata.coverage, /never that nobody lived there/)
    }
  }
})

test('the installed landmark set is the region-balanced pack (or honestly the starter sample)', { skip: !authenticRoot && 'MEMEX_STUDY_AUTHENTIC_DATA_ROOT is not set' }, async (context) => {
  const database = await openReadyIndex()
  if (!database) {
    context.skip('no ready world atlas index in the authentic data root')
    return
  }
  context.after(() => database.close())

  const total = database.prepare('SELECT COUNT(*) AS count FROM landmarks').get().count
  if (total <= 28) {
    // The index predates the pack (or the pack is not installed): the only
    // honest expectation is the pinned starter sample.
    assert.equal(total, 28, `landmarks must be the starter sample or the pack, found ${total}`)
    context.skip('the worldwide landmark places pack is not in this index yet')
    return
  }

  // The index draws the pinned selection MINUS the places whose own classes rule them
  // out of a history map (wrecks and rigs, which carry no usable date and would otherwise
  // be drawn at every year). So: nothing outside the pinned selection may appear, nothing
  // drawn may carry an excluded class, and the region balance holds for what is drawn.
  const rows = database.prepare('SELECT qid, instance_of_json FROM landmarks').all()
  const qidRows = new Set(rows.map((row) => row.qid))
  const pinnedQids = new Set(WORLD_LANDMARK_CHUNKS.flatMap((chunk) => chunk.qids))
  assert.ok(total < WORLD_LANDMARK_COUNT, 'the pack is installed, so some places are ruled out')
  for (const qid of qidRows) {
    assert.ok(pinnedQids.has(qid), `${qid} is drawn but is not part of the pinned selection`)
  }
  for (const row of rows) {
    const classes = JSON.parse(row.instance_of_json ?? '[]')
    const excluded = classes.filter((qid) => EXCLUDED_PLACE_CLASSES.has(qid))
    assert.equal(excluded.length, 0, `${row.qid} is drawn despite carrying excluded class ${excluded[0]}`)
  }
  // Region balance holds in the built index, allowing for the ruled-out places.
  for (const [region, pinned] of Object.entries(WORLD_LANDMARK_REGION_COUNTS)) {
    const regionQids = WORLD_LANDMARK_CHUNKS.filter((chunk) => chunk.region === region).flatMap((chunk) => chunk.qids)
    const present = regionQids.filter((qid) => qidRows.has(qid)).length
    assert.ok(present > 0, `${region} must keep landmarks after exclusions`)
    assert.ok(present <= pinned, `${region} cannot draw more than its pinned ${pinned}`)
  }
})
