// One capital rule for a settlement wherever it appears: its card, the map's capital ring and
// hover (the settlement tiles share the scene's settlement features), the List and search. The
// reviewed capitals of a year come first; without one, the capitals Wikidata states for the
// place then, resolved to the realms of the map. A statement without dates counts only in years
// no dated statement covers for the same realm, and never outside the realm’s mapped years.
//
// Values are the installed index's own: Pleiades' Carthago and Wikidata's Carthage (Q6343 and
// its "capital of" Ancient Carthage statement for 813-145 BCE) with Cliopatria's Carthage border
// map for 300-277 BCE; Reba et al.'s M'banza-Congo (Chandler's coordinates and first observation
// year), its Wikidata landmark record (Q500189 and its undated "capital of" statements) and
// Cliopatria's Kingdom of Kongo border map for 1492-1661. Realms are carried as authentic-bounds
// rectangles like the other pinned realm rows.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import { insertWorldAtlasFixture, rectanglePolygon } from './fixtures/world-atlas-rows.mjs'

const WORLD = { west: -179.999, south: -85, east: 179.999, north: 85, crossesAntimeridian: false }
const MBANZA_CONGO = 'settlement:reba:cabbff4e79dd13ababdb'
const CARTHAGO = 'settlement:carthage'

function insertRealm(database, realm) {
  const rectangle = JSON.stringify(rectanglePolygon(realm.minLon, realm.minLat, realm.maxLon, realm.maxLat))
  database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
      territory_type, area_sq_km, wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat, geometry_detail_json, geometry_world_json,
      original_point_count, detail_point_count, world_point_count, wikidata_url, wikipedia_url, seshat_url
    ) VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, 'POLITY', ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    realm.id, realm.id, realm.name, realm.from, realm.to, realm.sourceFrom, realm.sourceTo, realm.area, realm.wikidata, realm.slug, realm.seshat,
    realm.minLon, realm.minLat, realm.maxLon, realm.maxLat, rectangle, rectangle,
    ...realm.pointCounts,
    `https://www.wikidata.org/wiki/${realm.wikidata}`, `https://en.wikipedia.org/wiki/${realm.slug.replaceAll(' ', '_')}`,
    `https://seshat-db.com/core/polity/${realm.seshat}`,
  )
  database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
    .run(realm.id, realm.minLon, realm.maxLon, realm.minLat, realm.maxLat)
}

function insertKongo(database) {
  insertRealm(database, {
    id: 7605, name: 'Kingdom of Kongo', from: 1492, to: 1661, sourceFrom: 1492, sourceTo: 1661,
    area: 131582.51450888987, wikidata: 'Q796583', slug: 'Kingdom of Kongo', seshat: 'ao_kongo_2', pointCounts: [45, 44, 31],
    minLon: 12.222415924072266, minLat: -8.457450866699219, maxLon: 16.593040466308594, maxLat: -4.278755664825439,
  })
}

function insertCarthage(database) {
  insertRealm(database, {
    id: 536, name: 'Carthage', from: -300, to: -277, sourceFrom: -301, sourceTo: -278,
    area: 208676.90973075485, wikidata: 'Q2429397', slug: 'Ancient Carthage', seshat: 'tn_carthage_emp', pointCounts: [272, 269, 145],
    minLon: -7.875160217285156, minLat: 30.115081787109375, maxLon: 18.896053314208984, maxLat: 41.26253128051758,
  })
}

function insertSettlementSources(database) {
  const insertSource = database.prepare(`
    INSERT OR IGNORE INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of SETTLEMENT_SOURCES) {
    insertSource.run(source.id, source.label, source.version, source.sourceUrl, source.licenseId, source.licenseUrl, source.attribution, source.retrievedAt, JSON.stringify(source.metadata ?? {}))
  }
}

function insertMbanzaCongo(database) {
  database.prepare(`
    INSERT INTO settlements (id, canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision, country, wikidata_id, min_zoom)
    VALUES (7580, 'reba:cabbff4e79dd13ababdb', 'M''banza-Congo', 14.248056, -6.267778, 1500, NULL, 'published observations', 'Angola', 'Q500189', 6.7)
  `).run()
  database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (7580, 14.248056, 14.248056, -6.267778, -6.267778)').run()
  database.prepare(`INSERT INTO settlement_identities (settlement_id, system, value) VALUES (7580, 'wikidata', 'Q500189')`).run()
  database.prepare(`
    INSERT INTO landmarks (
      id, qid, source_id, label, description, longitude, latitude, coordinate_precision,
      instance_of_json, sitelink_count, source_url, date_metadata_json, capital_of_json, capital_periods_json, wikipedia_url
    ) VALUES (59, 'Q500189', 'wikidata-landmarks', 'M''banza-Kongo', 'capital of Angola''s northwestern Zaire Province',
      14.25, -6.2666666666667, 0.016666666666667, '["Q515"]', 60, 'https://www.wikidata.org/wiki/Q500189',
      '{"P571":[],"P580":[],"P576":[],"P582":[]}', '["Q196674","Q796583"]',
      '[{"id":"Q196674","startYear":null,"endYear":null},{"id":"Q796583","startYear":null,"endYear":null}]',
      'https://en.wikipedia.org/wiki/M''banza-Kongo')
  `).run()
  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (59, 14.25, 14.25, -6.2666666666667, -6.2666666666667)').run()
}

function insertCarthago(database) {
  database.prepare(`
    INSERT INTO settlements (id, canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision, country, pleiades_id, min_zoom)
    VALUES (3, 'carthage', 'Carthago', 10.323056, 36.853056, -749, 640, 'year', 'Tunisia', '314921', NULL)
  `).run()
  database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (3, 10.323056, 10.323056, 36.853056, 36.853056)').run()
  database.prepare(`INSERT INTO settlement_identities (settlement_id, system, value) VALUES (3, 'pleiades', '314921')`).run()
  database.prepare(`
    INSERT INTO landmarks (
      id, qid, source_id, label, description, longitude, latitude, coordinate_precision,
      instance_of_json, sitelink_count, source_url, date_metadata_json, capital_of_json, capital_periods_json, wikipedia_url, pleiades_id
    ) VALUES (234, 'Q6343', 'wikidata-landmarks', 'Carthage', 'historical city in Tunisia',
      10.323461, 36.852558, 0.000001, '["Q133442","Q655593","Q15661340"]', 121, 'https://www.wikidata.org/wiki/Q6343',
      '{"P571":[],"P580":[],"P576":[],"P582":[]}', '["Q10416611","Q246737","Q2429397"]',
      '[{"id":"Q10416611","startYear":null,"endYear":null},{"id":"Q246737","startYear":null,"endYear":null},{"id":"Q2429397","startYear":-813,"endYear":-145}]',
      'https://en.wikipedia.org/wiki/Carthage', '314921')
  `).run()
  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (234, 10.323461, 10.323461, 36.852558, 36.852558)').run()
}

describe('a settlement is a capital by one rule on the map, in the List, in search and on its card', () => {
  let directory
  let engine

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-capital-rule-'))
    const path = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(path)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    insertSettlementSources(database)
    insertKongo(database)
    insertMbanzaCongo(database)
    insertCarthage(database)
    insertCarthago(database)
    createWorldAtlasIndexes(database)
    database.close()
    engine = new WorldAtlasQueryEngine(path)
  })

  after(async () => {
    engine?.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('a dated statement rings the city on the map in its years and the card says the same', () => {
    const scene = engine.scene({ year: -290, viewport: WORLD, zoom: 10, layers: ['settlements'] })
    const mark = scene.layers.settlements.features.find((feature) => feature.id === CARTHAGO)
    assert.ok(mark, 'Carthago is on the map in 290 BCE')
    assert.equal(mark.properties.isCapital, true)
    assert.deepEqual(mark.properties.capitalOf, ['Carthage'])
    assert.deepEqual(mark.properties.capitalSourceIds, ['wikidata-landmarks'])

    const card = engine.feature(CARTHAGO, { year: -290 })
    assert.equal(card.isCapital, true)
    assert.deepEqual(card.capitalOf, mark.properties.capitalOf)
    assert.equal(card.capitals[0].sourceId, 'wikidata-landmarks')
    assert.equal(card.capitals[0].derivedFromSources, true)
    assert.ok(card.capitalClaims.some((claim) => claim.sourceId === 'wikidata-landmarks' && claim.territoryLabel === 'Carthage'))

    const found = engine.search({ query: 'carthago', year: -290 }).results.find((result) => result.id === CARTHAGO)
    assert.equal(found.detail, 'Capital of Carthage')
    assert.equal(found.isCapital, true)
  })

  test('an undated statement marks the years no dated statement covers for its realm', () => {
    // No dated statement names a capital of the Kingdom of Kongo, so M’banza-Kongo’s undated
    // one marks it as Kongo’s capital in 1627 on the map, on its card and in search alike.
    const scene = engine.scene({ year: 1627, viewport: WORLD, zoom: 10, layers: ['settlements'] })
    const mark = scene.layers.settlements.features.find((feature) => feature.id === MBANZA_CONGO)
    assert.ok(mark, 'M\x27banza-Congo is on the map in 1627')
    assert.equal(mark.properties.isCapital, true)
    assert.deepEqual(mark.properties.capitalOf, ['Kingdom of Kongo'])

    const card = engine.feature(MBANZA_CONGO, { year: 1627 })
    assert.equal(card.isCapital, true)
    assert.deepEqual(card.capitalOf, mark.properties.capitalOf)

    const found = engine.search({ query: 'banza', year: 1627 }).results.find((result) => result.id === MBANZA_CONGO)
    assert.ok(found, 'M\x27banza-Congo is found')
    assert.equal(found.isCapital, true)
    assert.match(found.detail ?? '', /Capital of Kingdom of Kongo/)
  })

  test('outside the realm\'s mapped years the city is no capital anywhere', () => {
    const scene = engine.scene({ year: -250, viewport: WORLD, zoom: 10, layers: ['settlements'] })
    const mark = scene.layers.settlements.features.find((feature) => feature.id === CARTHAGO)
    assert.equal(mark?.properties.isCapital ?? false, false)
    const card = engine.feature(CARTHAGO, { year: -250 })
    assert.equal(card.isCapital, false)
    assert.deepEqual(card.capitalOf, [])
  })
})
