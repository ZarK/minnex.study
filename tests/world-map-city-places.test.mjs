// A notable place of a city class is the city it is: the world index joins it to the
// settlement of the same name close by, so search and the cards agree on what it is, where it
// is today, what the city is called now, and which realms it was the capital of.
//
// Every row is authentic: the world index fixture (tests/fixtures/world-atlas-rows.mjs, with
// its Natural Earth countries and Cliopatria Tang Dynasty slices), and rows copied from an
// index built from the pinned packs: the Wikidata notable places Byzantium (Q23725) and
// Chang'an (Q6501000), and the settlements of Constantinople (reviewed claims, Chandler and
// Natural Earth names) and Xi'an (Chandler's "Sian, Changan, Xi'an", Natural Earth's "Xi'an").

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { insertWorldAtlasFixture, QATAR } from './fixtures/world-atlas-rows.mjs'

const BYZANTIUM = {
  id: 112,
  qid: 'Q23725',
  label: 'Byzantium',
  description: 'ancient Greek city, precursor of Constantinople',
  longitude: 28.98363888888889,
  latitude: 41.013416666666664,
  validFrom: -666,
  validTo: 330,
  instanceOf: '["Q15661340","Q148837"]',
  capitalPeriods: '[]',
  pleiadesId: '520985',
}

const CHANGAN = {
  id: 219,
  qid: 'Q6501000',
  label: 'Chang\'an',
  description: 'ancient capital and city of China',
  longitude: 108.85833333333333,
  latitude: 34.30833333333333,
  validFrom: null,
  validTo: null,
  instanceOf: '["Q486972","Q839954"]',
  capitalPeriods: '[{"id":"Q7209","startYear":null,"endYear":null},{"id":"Q7405","startYear":null,"endYear":null},{"id":"Q9683","startYear":null,"endYear":null},{"id":"Q504769","startYear":null,"endYear":null},{"id":"Q551067","startYear":null,"endYear":null},{"id":"Q1143164","startYear":null,"endYear":null},{"id":"Q1149230","startYear":null,"endYear":null},{"id":"Q1471995","startYear":null,"endYear":null},{"id":"Q1730130","startYear":null,"endYear":null},{"id":"Q1072949","startYear":null,"endYear":null},{"id":"Q1147037","startYear":190,"endYear":196}]',
  pleiadesId: null,
}

function insertCityPlaces(database) {
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of SETTLEMENT_SOURCES) {
    insertSource.run(source.id, source.label, source.version, source.sourceUrl, source.licenseId, source.licenseUrl, source.attribution, source.retrievedAt, JSON.stringify(source.metadata ?? {}))
  }
  const insertSettlement = database.prepare(`
    INSERT INTO settlements (id, canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision, wikidata_id, pleiades_id, country)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'year', ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of [
    [4, 'constantinople', 'Istanbul', 28.976018, 41.01224, 330, null, 'Q16869', '520998', 'Turkey'],
    [6527, 'reba:3021c5a5f5b0384e5dc0', 'Xian', 108.940404, 34.341485, -199, null, 'Q5826', null, 'China'],
  ]) {
    insertSettlement.run(...row)
    insertBounds.run(row[0], row[3], row[3], row[4], row[4])
  }
  const insertIdentity = database.prepare('INSERT INTO settlement_identities (settlement_id, system, value) VALUES (?, ?, ?)')
  insertIdentity.run(4, 'wikidata', 'Q16869')
  insertIdentity.run(4, 'pleiades', '520998')
  insertIdentity.run(6527, 'wikidata', 'Q5826')
  const insertName = database.prepare(`
    INSERT INTO settlement_names (settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  insertName.run(4, 'settlement-claims', 'constantinople-historical', 'Constantinople', 'en', 'reviewed settlement phase', 330, 1922)
  insertName.run(4, 'settlement-claims', 'istanbul-successor', 'Istanbul', 'en', 'reviewed successor phase', 1923, null)
  insertName.run(4, 'chandler', 'reba-name-constantinople', 'Constantinople, Byzantium', null, 'source spelling', null, null)
  insertName.run(4, 'natural-earth-populated-places', 'natural-earth-name-0', 'Istanbul', null, 'present-day name', 2020, null)
  insertName.run(6527, 'chandler', 'reba-name-xian', 'Sian, Changan, Xi\'an', null, 'source spelling', null, null)
  insertName.run(6527, 'chandler', 'reba-name-xian-label', 'Xian', null, 'source spelling', null, null)
  insertName.run(6527, 'natural-earth-populated-places', 'natural-earth-name-0', 'Xi\'an', null, 'present-day name', 2020, null)

  const insertLandmark = database.prepare(`
    INSERT INTO landmarks (
      id, qid, source_id, label, description, longitude, latitude, valid_from, valid_to,
      instance_of_json, source_url, date_metadata_json, capital_periods_json, pleiades_id
    ) VALUES (?, ?, 'wikidata-landmarks', ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)
  `)
  const insertLandmarkBounds = database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const place of [BYZANTIUM, CHANGAN]) {
    insertLandmark.run(
      place.id, place.qid, place.label, place.description, place.longitude, place.latitude, place.validFrom, place.validTo,
      place.instanceOf, `https://www.wikidata.org/wiki/${place.qid}`, place.capitalPeriods, place.pleiadesId,
    )
    insertLandmarkBounds.run(place.id, place.longitude, place.longitude, place.latitude, place.latitude)
  }
}

describe('notable places of a city class and the settlements they are', () => {
  let directory
  let engine

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-city-places-'))
    const path = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(path)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    insertCityPlaces(database)
    createWorldAtlasIndexes(database)
    database.close()
    engine = new WorldAtlasQueryEngine(path)
  })

  after(async () => {
    engine?.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('a city-class place is joined to the settlement whose records give its name close by', () => {
    const { settlementByLandmark } = engine.cityLandmarkJoin()
    // Chandler gives Constantinople the other name Byzantium; Xi'an the name Changan, which is
    // Chang'an without its apostrophe.
    assert.equal(settlementByLandmark.get('Q23725').canonical_key, 'constantinople')
    assert.equal(settlementByLandmark.get('Q6501000').canonical_key, 'reba:3021c5a5f5b0384e5dc0')
    // Pataliputra (an ancient city) has no settlement of its name here, and Tenochtitlan is
    // the reviewed settlement itself, not a separate place.
    assert.equal(settlementByLandmark.has('Q389755'), false)
    assert.equal(settlementByLandmark.has('Q13695'), false)
  })

  test('the name catalog gives each place today\'s country and the settlement it is', () => {
    const catalog = engine.nameCatalog()
    const byzantium = catalog.landmarks.find((row) => row.id === 'landmark:Q23725')
    assert.equal(byzantium.settlementId, 'settlement:constantinople')
    const changan = catalog.landmarks.find((row) => row.id === 'landmark:Q6501000')
    assert.equal(changan.settlementId, 'settlement:reba:3021c5a5f5b0384e5dc0')
    // Today's country is the present-day border a place lies inside; Doha's region is Qatar,
    // and a point inside no installed border has none.
    assert.equal(engine.presentCountryAt(QATAR.label_lon, QATAR.label_lat), 'Qatar')
    assert.equal(engine.presentCountryAt(0, 0), null)
  })

  test('the card of a city-class place calls it a city and says what the city is called today', () => {
    const detail = engine.landmarkDetail('Q23725')
    assert.deepEqual([detail.kind, detail.placeClass, detail.modernName, detail.name], ['place', 'city', 'Istanbul', 'Byzantium'])
    assert.equal(engine.landmarkDetail('Q6501000').modernName, 'Xi\'an')
    // An ancient city with no settlement of its name close by is a city without a name today;
    // an archaeological site (Great Zimbabwe) is an ancient site.
    const pataliputra = engine.landmarkDetail('Q389755')
    assert.deepEqual([pataliputra.placeClass, pataliputra.modernName], ['city', null])
    const zimbabwe = engine.landmarkDetail('Q18097')
    assert.deepEqual([zimbabwe.placeClass, zimbabwe.modernName], ['site', null])
  })

  test('the city\'s card and search read the same capital statements', () => {
    // Wikidata states Chang'an was the capital of the Tang Dynasty: Xi'an's card says so in
    // 750 CE, and the name catalog offers the Tang Dynasty as a realm ruled from the city.
    const xian = engine.settlementDetail('reba:3021c5a5f5b0384e5dc0', 750)
    assert.deepEqual(xian.capitals.map((capital) => capital.territoryLabel), ['Tang Dynasty'])
    const catalog = engine.nameCatalog()
    const tangIds = new Set(catalog.realms.filter((realm) => realm.name === 'Tang Dynasty').map((realm) => realm.id))
    const capitalOf = catalog.settlements.find((row) => row.id === 'settlement:reba:3021c5a5f5b0384e5dc0').capitalOf
    assert.ok(capitalOf.some((capital) => tangIds.has(capital.id) && capital.startYear <= 750 && capital.endYear >= 750))
  })
})
