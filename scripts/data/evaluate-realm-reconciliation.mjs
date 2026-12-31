// Measures the realm reconciliation against the installed data: how many realm records carry a
// trusted Wikidata id before and after, how many were renamed, how often OpenHistoricalMap agrees,
// what remains outside a realm's own lifetime, and a fixed matrix of authentic cases worldwide.
//
//   node scripts/data/evaluate-realm-reconciliation.mjs <atlas.sqlite> <ohm-boundaries.sqlite> <wikidata-realms.json>

import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { areaInSquareDegrees, idFitsRecord, pointInPolygons, reconcileRealms, samplePointsInside, wikidataLifetime, LIFETIME_TOLERANCE_YEARS } from '../../server/atlas/world/realm-reconciliation.mjs'

const [atlasPath, ohmPath, wikidataPath] = process.argv.slice(2)
const atlas = new DatabaseSync(atlasPath, { readOnly: true })
const ohm = new DatabaseSync(ohmPath, { readOnly: true })
const { entities, articles } = JSON.parse(fs.readFileSync(wikidataPath, 'utf8'))

const started = performance.now()
// Cliopatria's own values: an index built with the realm checks keeps them in source_* columns.
const reconciledIndex = atlas.prepare('PRAGMA table_info(territories)').all().some((column) => column.name === 'source_name')
const rows = atlas.prepare(reconciledIndex
  ? 'SELECT id, COALESCE(source_name, name) AS name, COALESCE(source_wikidata_id, wikidata_id) AS wikidata_id, COALESCE(source_wikipedia_slug, wikipedia_slug) AS wikipedia_slug, valid_from, valid_to, territory_type, member_of, area_sq_km, geometry_world_json FROM territories'
  : 'SELECT id, name, wikidata_id, wikipedia_slug, valid_from, valid_to, territory_type, member_of, area_sq_km, geometry_world_json FROM territories').all()
const records = rows.map((row) => {
  const geometry = JSON.parse(row.geometry_world_json)
  return {
  id: row.id,
  name: row.name,
  wikidataId: row.wikidata_id,
  wikipediaSlug: row.wikipedia_slug,
  from: row.valid_from,
  to: row.valid_to,
  type: row.territory_type,
  memberOf: row.member_of,
  areaDegrees: areaInSquareDegrees(geometry),
  polygons: geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates],
  points: row.territory_type === 'RELATION' ? [] : samplePointsInside(geometry),
  }
})

const candidates = ohm.prepare(`
  SELECT b.id, b.name, b.name_en, b.wikidata_id, b.area_degrees, b.start_year, b.end_year
  FROM boundary_bounds r JOIN boundaries b ON b.id = r.id
  WHERE r.min_lon <= ? AND r.max_lon >= ? AND r.min_lat <= ? AND r.max_lat >= ?
    AND b.start_year <= ? AND (b.end_year IS NULL OR b.end_year >= ?)`)
const geometryOf = ohm.prepare('SELECT geometry_world_json FROM boundaries WHERE id = ?')
const polygonCache = new Map()
const ohmAt = (longitude, latitude, year) => candidates.all(longitude, longitude, latitude, latitude, year, year).filter((boundary) => {
  let polygons = polygonCache.get(boundary.id)
  if (!polygons) { polygons = JSON.parse(geometryOf.get(boundary.id).geometry_world_json).coordinates; polygonCache.set(boundary.id, polygons) }
  return pointInPolygons(longitude, latitude, polygons)
}).map((boundary) => ({
  wikidataId: boundary.wikidata_id, name: boundary.name, nameEn: boundary.name_en, areaDegrees: boundary.area_degrees,
  points: () => samplePointsInside({ type: 'MultiPolygon', coordinates: polygonCache.get(boundary.id) }, 9),
}))

const results = reconcileRealms({ records, entities, ohmAt, articles })
const seconds = ((performance.now() - started) / 1000).toFixed(1)

const polities = records.filter((record) => record.type === 'POLITY')
const before = polities.filter((record) => record.wikidataId && idFitsRecord(entities[record.wikidataId], record)).length
const count = (predicate) => polities.filter((record) => predicate(results.get(record.id), record)).length
const outside = (result, record) => {
  const entity = result.wikidataId ? entities[result.wikidataId] : null
  if (!entity) return false
  const life = wikidataLifetime(entity)
  return (life.start !== null && record.to < life.start - LIFETIME_TOLERANCE_YEARS) || (life.end !== null && record.from > life.end + LIFETIME_TOLERANCE_YEARS)
}
const sourceOutside = polities.filter((record) => {
  const entity = record.wikidataId ? entities[record.wikidataId] : null
  return entity && outside({ wikidataId: record.wikidataId }, record)
}).length

console.log(`reconciled ${records.length} records in ${seconds}s`)
console.log(`realm records: ${polities.length}`)
console.log(`  trusted Wikidata id — source as published: ${before}; after: ${count((result) => Boolean(result.wikidataId))}`)
console.log(`    confirmed source id: ${count((result) => result.idBasis === 'source-confirmed')}; from OpenHistoricalMap: ${count((result) => result.idBasis === 'openhistoricalmap')}; from Wikidata article: ${count((result) => result.idBasis === 'wikidata-article')}; from Wikidata name: ${count((result) => result.idBasis === 'wikidata-name')}; none: ${count((result) => !result.wikidataId)}`)
console.log(`  source id is a person: ${count((result) => result.caveats.includes('source-id-is-a-person'))}; source id does not match: ${count((result) => result.caveats.includes('source-id-does-not-match'))}`)
console.log(`  renamed from OpenHistoricalMap: ${count((result) => result.nameBasis === 'openhistoricalmap')}`)
console.log(`  outside own Wikidata lifetime — source ids: ${sourceOutside}; after: ${count(outside)} (disputed, sources differ: ${count((result) => result.caveats.includes('dates-disputed-sources-differ'))}; unconfirmed: ${count((result) => result.caveats.includes('outside-realm-lifetime-unconfirmed'))})`)
console.log(`  OpenHistoricalMap — agrees: ${count((result) => result.ohm === 'agrees')}; differs: ${count((result) => result.ohm === 'differs')}; no majority: ${count((result) => result.ohm === 'no-majority')}; no coverage: ${count((result) => result.ohm === 'no-coverage')}`)

// The worldwide matrix: name and a year inside the record; what the atlas should now say.
const MATRIX = [
  ['Old Kingdom of Norway', 1300], ['Kingdom of Sweden', 1300], ['Kalmar Union', 1450], ['Denmark-Norway', 1700], ['Denmark-Norway', 1850], ['Swedish Empire', 1650], ['Swedish Empire', 1790],
  ['Kingdom of Great Britain', 1810], ['Kingdom of Great Britain', 1750], ['Duchy of Bavaria', 1703], ['Principality of Moldavia', 1520], ['Montenegro', 1880], ['Umayyad Caliphate', 658], ['County of Urgell', 1500], ['Old Kingdom of Norway', 867], ['House of Oldenburg', 1451], ['House of Jagiellon', 1451], ['Roman Kingdom', -600], ['Roman Republic', -100], ['Revolutionary Roman Republic', 1799], ['Roman Empire', 100], ['Byzantine Empire', 1000],
  ['Qin', -300], ['Jin', -600], ['Han Dynasty', 100], ['Tang Dynasty', 750], ['Joseon', 1500], ['Gojoseon', -300], ['Baekje', 400],
  ['Maurya Empire', -250], ['Mughal Empire', 1650], ['Chauhan Dynasty', 1100],
  ['Inca Empire', 1500], ['Tiwanaku', 800], ['Aztec Empire', 1500],
  ['Kingdom of Kush', -500], ['Mali Empire', 1350], ['Kingdom of Numidia', -150],
  ['Syria', 2000], ['Assyria', -700], ['Achaemenid Empire', -500], ['Sasanian Empire', 500],
]
console.log('\nmatrix: source name @ year → atlas name [id, id basis, OpenHistoricalMap, caveats]')
const byName = atlas.prepare(reconciledIndex
  ? 'SELECT id, COALESCE(source_wikidata_id, wikidata_id) AS wikidata_id FROM territories WHERE COALESCE(source_name, name) = ? AND valid_from <= ? AND valid_to >= ? AND territory_type = ? LIMIT 1'
  : 'SELECT id, wikidata_id FROM territories WHERE name = ? AND valid_from <= ? AND valid_to >= ? AND territory_type = ? LIMIT 1')
for (const [name, year] of MATRIX) {
  const row = byName.get(name, year, year, 'POLITY')
  if (!row) { console.log(`  ${name} @ ${year}: not drawn by the source`); continue }
  const result = results.get(row.id)
  const label = result.wikidataId ? entities[result.wikidataId]?.label : null
  console.log(`  ${name} @ ${year} → ${result.displayName} [${result.wikidataId ?? '—'}${label ? ` "${label}"` : ''}, ${result.idBasis}, ${result.ohm}${result.caveats.length ? `, ${result.caveats.join(' ')}` : ''}] (source id ${row.wikidata_id ?? '—'})`)
}

// Every kind of rename, for checking: source name → atlas name, with how many records and years.
if (process.argv.includes('--renames')) {
  const renames = new Map()
  for (const record of polities) {
    const result = results.get(record.id)
    if (result.nameBasis !== 'openhistoricalmap') continue
    const key = `${record.name} → ${result.displayName}`
    const entry = renames.get(key) ?? { count: 0, from: record.from, to: record.to }
    entry.count += 1
    entry.from = Math.min(entry.from, record.from)
    entry.to = Math.max(entry.to, record.to)
    renames.set(key, entry)
  }
  console.log(`\nrenames (${renames.size} kinds):`)
  for (const [key, entry] of [...renames].sort((left, right) => right[1].count - left[1].count)) console.log(`  ${String(entry.count).padStart(3)} ${key} (${entry.from}..${entry.to})`)
}
