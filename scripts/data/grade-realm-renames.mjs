// Grades the realm checks' renames against a third source they never used: historical-basemaps
// (aourednik, GPL-3.0, pinned by commit). For each renamed record, the snapshot nearest its middle
// year names the realm at the record's own sample points; the grade says whether that name is the
// atlas's new name, the source's old one, or neither. The same is measured for records that were
// not renamed, as the baseline of how often the two name sets match at all.
//
//   node scripts/data/grade-realm-renames.mjs <reconciled atlas.sqlite> <historical-basemaps geojson dir>

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { pointInPolygons, samplePointsInside } from '../../server/atlas/world/realm-reconciliation.mjs'

const [atlasPath, basemapsDir, windowArgument] = process.argv.slice(2)
// How near a snapshot must be to a record's middle year to say anything about it.
const WINDOW_YEARS = Number(windowArgument ?? 30)
const atlas = new DatabaseSync(atlasPath, { readOnly: true })
const index = JSON.parse(fs.readFileSync(path.join(basemapsDir, 'index.json'), 'utf8'))
const snapshots = index.years.filter((entry) => fs.existsSync(path.join(basemapsDir, entry.filename)))
const loaded = new Map()
const snapshot = (entry) => {
  if (!loaded.has(entry.filename)) {
    const json = JSON.parse(fs.readFileSync(path.join(basemapsDir, entry.filename), 'utf8'))
    loaded.set(entry.filename, json.features.filter((feature) => feature.geometry && feature.properties?.NAME).map((feature) => ({
      name: feature.properties.NAME,
      polygons: feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates : [feature.geometry.coordinates],
    })))
  }
  return loaded.get(entry.filename)
}
// historical-basemaps years are as given (BCE negative, no year zero); the atlas has 0 for 1 BCE.
const internalYear = (year) => (year < 0 ? year + 1 : year)
const nearest = (year) => snapshots.reduce((best, entry) => (Math.abs(internalYear(entry.year) - year) < Math.abs(internalYear(best.year) - year) ? entry : best), snapshots[0])

const FILLER = new Set(['of', 'the', 'and', 'kingdom', 'empire', 'republic', 'state', 'states', 'principality', 'grand', 'duchy', 'united', 'federal', 'federated', 'democratic', 'people', 's', 'sultanate', 'caliphate', 'dynasty', 'confederation', 'tsardom', 'colony', 'first', 'second'])
const words = (name) => new Set(String(name).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !FILLER.has(word)))
const sameRealm = (left, right) => {
  const a = words(left)
  const b = words(right)
  if (a.size === 0 || b.size === 0) return String(left).toLowerCase() === String(right).toLowerCase()
  return [...a].some((word) => b.has(word))
}

const rows = atlas.prepare(`SELECT id, name, source_name, valid_from, valid_to, geometry_world_json, reconciliation_json FROM territories WHERE territory_type = 'POLITY' AND reconciliation_json IS NOT NULL`).all()
const grades = { renamed: { new: 0, old: 0, both: 0, neither: 0, uncovered: 0, far: 0 }, kept: { same: 0, other: 0, uncovered: 0, far: 0 } }
const examples = []
for (const row of rows) {
  const checked = JSON.parse(row.reconciliation_json)
  const renamed = checked.nameBasis === 'openhistoricalmap' && row.name !== row.source_name
  const middle = Math.round((row.valid_from + row.valid_to) / 2)
  const entry = nearest(middle)
  const bucket = renamed ? grades.renamed : grades.kept
  if (Math.abs(internalYear(entry.year) - middle) > WINDOW_YEARS) { bucket.far += 1; continue }
  const points = samplePointsInside(JSON.parse(row.geometry_world_json))
  const votes = new Map()
  for (const [x, y] of points) {
    const found = snapshot(entry).find((feature) => pointInPolygons(x, y, feature.polygons))
    if (found) votes.set(found.name, (votes.get(found.name) ?? 0) + 1)
  }
  const [best] = [...votes].sort((left, right) => right[1] - left[1])
  if (!best || best[1] / Math.max(1, points.length) < 0.5) { bucket.uncovered += 1; continue }
  const said = best[0]
  if (renamed) {
    const isNew = sameRealm(said, row.name)
    const isOld = sameRealm(said, row.source_name)
    const grade = isNew && isOld ? 'both' : isNew ? 'new' : isOld ? 'old' : 'neither'
    grades.renamed[grade] += 1
    if (grade !== 'new' && grade !== 'both') examples.push(`${grade}: ${row.source_name} → ${row.name} (${row.valid_from}–${row.valid_to}); historical-basemaps ${entry.year}: ${said}`)
  } else {
    grades.kept[sameRealm(said, row.name) ? 'same' : 'other'] += 1
  }
}
console.log(`historical-basemaps snapshots: ${snapshots.length}`)
console.log('renamed records:', grades.renamed)
const judged = grades.renamed.new + grades.renamed.old + grades.renamed.both + grades.renamed.neither
console.log(`  of those it covers: the new name ${grades.renamed.new + grades.renamed.both} of ${judged}; the old name only ${grades.renamed.old}; neither ${grades.renamed.neither}`)
console.log('kept records (baseline):', grades.kept, `→ same name ${(100 * grades.kept.same / Math.max(1, grades.kept.same + grades.kept.other)).toFixed(1)}%`)
console.log('\nrenames historical-basemaps does not support:')
for (const line of examples) console.log('  ' + line)
