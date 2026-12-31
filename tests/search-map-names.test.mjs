// The global search finds the world map: realms, today's countries, cities under every name
// they carry, and notable places, each opening the atlas at a year its name applies.
//
// The map is a real world index built from pinned authentic rows: the Cliopatria realms,
// Wikidata landmarks and Natural Earth countries of tests/fixtures/world-atlas-rows.mjs, and
// settlements carrying published Reba et al. population rows (Chandler, Modelski), Pleiades
// names, Natural Earth names and the reviewed Constantinople/Istanbul phases, as in
// tests/world-atlas-settlements.test.mjs. The search service reads it through the real
// WorldAtlasService and query worker, over a stand-in resource store.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { buildMapNameIndex, describeMapMatch, mapMatchRank } from '../server/search/map-names.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { tokenize } from '../server/search/tokenize.mjs'
import { mapNameCatalog } from './fixtures/world-map-name-catalog.mjs'
import { insertWorldAtlasFixture, rectanglePolygon } from './fixtures/world-atlas-rows.mjs'

const CURRENT_YEAR = new Date().getUTCFullYear()

function words(text) {
  return tokenize(text).map((entry) => entry.token)
}

function firstMatch(index, text) {
  const [match] = index.match(words(text))
  return match ? describeMapMatch(match, index.currentYear) : null
}

function createMapDatabase(path, { settlements, realms = false }) {
  const database = new DatabaseSync(path)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  if (settlements) insertPinnedSettlements(database)
  if (realms) insertPinnedRealms(database)
  createWorldAtlasIndexes(database)
  database.close()
}

// Real Cliopatria rows from the installed world index, with authentic-bounds rectangles as in
// tests/fixtures/world-atlas-rows.mjs: one realm under two names (Chimor, then the Chimu
// Empire, both Q581741); two realms Cliopatria links to one Wikidata id twelve centuries
// apart (the Spring and Autumn state of Song and the Northern Song, both Q7462); and two
// realms of Egypt, one vast but brief (the Khedivate), one long-lived (the New Kingdom).
const PINNED_REALMS = [
  [434, 'Song', -349, -291, -350, -292, 34773.42099123452, 'Q7462', 'Song (state)', null, 114.34123229980469, 34.10039138793945, 117.96569061279297, 36.15959167480469, 32, 32, 18],
  [4009, 'Northern Song', 980, 989, 980, 989, 2765818.509059826, 'Q7462', 'Song dynasty', 'cn_northern_song_dyn', 100.92024230957031, 18.2219181060791, 122.71288299560547, 39.06184005737305, 318, 314, 164],
  [3638, 'Chimor', 911, 1176, 911, 1176, 2660.6003018512524, 'Q581741', 'Chimor', null, -79.45558166503906, -8.457450866699219, -78.81414794921875, -7.750287532806396, 9, 9, 5],
  [5072, 'Chimor', 1177, 1187, 1177, 1187, 2660.6003018512524, 'Q581741', 'Chimor', null, -79.45558166503906, -8.457450866699219, -78.81414794921875, -7.750287532806396, 9, 9, 5],
  [5158, 'Chimu Empire', 1188, 1201, 1188, 1201, 2660.6003018512524, 'Q581741', 'Chimor', null, -79.45558166503906, -8.457450866699219, -78.81414794921875, -7.750287532806396, 9, 9, 5],
  [6590, 'Chimu Empire', 1375, 1474, 1375, 1474, 97568.3344910107, 'Q581741', 'Chimor', null, -81.47466278076172, -11.993265151977539, -76.86619567871094, -3.121578216552734, 76, 76, 38],
  [11954, 'Khedivate of Egypt', 1877, 1879, 1877, 1879, 3002539.4388854024, 'Q127861', 'Khedivate of Egypt', 'eg_egypt_modern_1', 22.1855525970459, 1.892852187156677, 45.105323791503906, 31.65752601623535, 297, 295, 142],
  [75, 'New Kingdom of Egypt', -1399, -1300, -1400, -1301, 708814.3636673576, 'Q180568', 'New Kingdom of Egypt', 'eg_new_k_1', 27.70912742614746, 18.093341827392578, 36.996559143066406, 36.61045455932617, 174, 174, 87],
]

function insertPinnedRealms(database) {
  const insertTerritory = database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
      territory_type, area_sq_km, wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat, geometry_detail_json, geometry_world_json,
      original_point_count, detail_point_count, world_point_count, wikidata_url, wikipedia_url, seshat_url
    ) VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, 'POLITY', ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const [id, name, from, to, sourceFrom, sourceTo, area, wikidata, slug, seshat, minLon, minLat, maxLon, maxLat, original, detail, world] of PINNED_REALMS) {
    const rectangle = JSON.stringify(rectanglePolygon(minLon, minLat, maxLon, maxLat))
    insertTerritory.run(
      id, id, name, from, to, sourceFrom, sourceTo, area, wikidata, slug, seshat,
      minLon, minLat, maxLon, maxLat, rectangle, rectangle, original, detail, world,
      `https://www.wikidata.org/wiki/${wikidata}`, `https://en.wikipedia.org/wiki/${slug.replaceAll(' ', '_')}`,
      seshat ? `https://seshat-db.com/core/polity/${seshat}` : null,
    )
    insertBounds.run(id, minLon, maxLon, minLat, maxLat)
  }
}

// Published rows only: coordinates and population values are the Reba et al. city files'
// own (chandlerV2.csv, modelskiAncientV2.csv), names are Pleiades, Natural Earth, a Chandler
// spelling field, and the reviewed settlement phases.
function insertPinnedSettlements(database) {
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of SETTLEMENT_SOURCES) {
    insertSource.run(source.id, source.label, source.version, source.sourceUrl, source.licenseId, source.licenseUrl, source.attribution, source.retrievedAt, JSON.stringify(source.metadata ?? {}))
  }
  // Today's country is Natural Earth's ADM0NAME for each.
  const settlements = [
    [1, 'rome', 'Rome', 12.48278, 41.89306, -752, null, 'Q220', '423025', 'Italy'],
    [2, 'constantinople', 'Istanbul', 28.976018, 41.01224, 330, null, 'Q16869', '520998', 'Turkey'],
    [3, 'tenochtitlan', 'Tenochtitlan', -99.13138889, 19.435, 1325, 1521, 'Q13695', null, 'Mexico'],
    [4, 'cuzco', 'Cuzco', -71.972222, -13.525, 1500, 1500, null, null, 'Peru'],
    [5, 'tokyo', 'Tokyo', 139.69171, 35.6895, 1600, null, null, null, 'Japan'],
  ]
  const insertSettlement = database.prepare(`
    INSERT INTO settlements (id, canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision, wikidata_id, pleiades_id, country)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'year', ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of settlements) {
    insertSettlement.run(...row)
    insertBounds.run(row[0], row[3], row[3], row[4], row[4])
  }
  const insertIdentity = database.prepare('INSERT INTO settlement_identities (settlement_id, system, value) VALUES (?, ?, ?)')
  insertIdentity.run(1, 'wikidata', 'Q220')
  insertIdentity.run(1, 'pleiades', '423025')
  insertIdentity.run(2, 'wikidata', 'Q16869')
  insertIdentity.run(2, 'pleiades', '520998')
  insertIdentity.run(3, 'wikidata', 'Q13695')

  const insertName = database.prepare(`
    INSERT INTO settlement_names (settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  insertName.run(1, 'pleiades', '423025-roma', 'Roma', 'la', 'geographic', -749, 640)
  insertName.run(2, 'settlement-claims', 'constantinople-historical', 'Constantinople', 'en', 'reviewed settlement phase', 330, 1922)
  insertName.run(2, 'settlement-claims', 'istanbul-successor', 'Istanbul', 'en', 'reviewed successor phase', 1923, null)
  insertName.run(2, 'pleiades', '520998-konstantinoupolis', 'Kōnstantinoupolis', 'grc', 'geographic', 330, 1453)
  insertName.run(2, 'pleiades', '520998-istanbul-modern', 'Istanbul', 'en', 'associated_modern', 1700, 2100)
  insertName.run(2, 'chandler', 'reba-name-istanbul', 'Istanbul', null, 'source spelling', null, null)
  insertName.run(2, 'chandler', 'reba-name-constantinople', 'Constantinople, Byzantium', null, 'source spelling', null, null)
  insertName.run(2, 'natural-earth-populated-places', 'natural-earth-name-0', 'Istanbul', null, 'present-day name', 2020, null)
  insertName.run(4, 'chandler', 'reba-name-cuzco', 'Cuzco', null, 'source spelling', null, null)
  insertName.run(5, 'chandler', 'reba-name-tokyo', 'Tokyo', null, 'source spelling', null, null)
  insertName.run(5, 'chandler', 'reba-name-yedo', 'Yedo, Edo', null, 'source spelling', null, null)
  insertName.run(5, 'natural-earth-populated-places', 'natural-earth-name-0', 'Tokyo', null, 'present-day name', 2020, null)

  const insertPopulation = database.prepare(`
    INSERT INTO settlement_population_claims (settlement_id, source_id, source_record, source_city, observation_year, source_year, population)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  insertPopulation.run(1, 'modelski-ancient', '1', 'Rome', 1, 'AD_1', 800_000)
  insertPopulation.run(1, 'chandler', '2', 'Rome', 100, 'AD_100', 450_000)
  insertPopulation.run(2, 'modelski-ancient', '3', 'Istanbul', 400, 'AD_400', 400_000)
  insertPopulation.run(3, 'chandler', '4', 'Mexico City', 1500, 'AD_1500', 80_000)
  insertPopulation.run(4, 'chandler', '5', 'Cuzco', 1500, 'AD_1500', 50_000)
  insertPopulation.run(5, 'chandler', '6', 'Tokyo', 1600, 'AD_1600', 60_000)
  // Each observation stands for its source's whole span of years here (one per settlement and
  // source), as server/atlas/world/settlements.mjs derives rank periods: Modelski Ancient 1-400
  // CE, Chandler 100-1600 CE.
  const insertRankPeriod = database.prepare(`
    INSERT INTO settlement_rank_periods (settlement_id, population_claim_id, source_id, valid_from, valid_to, observation_year, population)
    SELECT settlement_id, id, source_id, ?, ?, observation_year, population FROM settlement_population_claims WHERE source_id = ?
  `)
  insertRankPeriod.run(1, 400, 'modelski-ancient')
  insertRankPeriod.run(100, 1600, 'chandler')
}

// The resource store's view of what is installed, as server/resource-store.mjs answers it.
function manifestStore(root) {
  const manifests = new Map()
  const store = {
    async requireServableState(resource) {
      if (!manifests.has(resource.id)) {
        const error = new Error(`${resource.id} is not installed`)
        error.resourceFailure = { code: 'not-installed' }
        throw error
      }
    },
    async readActiveManifest(resourceId) {
      return manifests.get(resourceId) ?? null
    },
    install(resourceId, revision) {
      const resource = findResourceDefinition(resourceId)
      manifests.set(resourceId, {
        directory: join(root, 'resources', resourceId, revision),
        sourceVersion: revision,
        installedAt: '2026-10-12T10:00:00.000Z',
        validation: { integrity: resource.assets.map((asset) => ({ assetId: asset.id, bytes: asset.bytes, sha256: `${revision}:${asset.id}` })) },
      })
    },
  }
  return store
}

// The installed books are not under test here: none are installed.
const noBooks = {
  async installedEditionVersionKey() { return '' },
  async listCorpora() { return [] },
  async readAllUnits() { return [] },
  async resolve() { throw new Error('No book is installed.') },
}

describe('the world map name catalog and index', () => {
  let directory
  let withoutSettlements
  let withSettlements
  let withRealms
  // The lifespan each pinned realm's card gives (WorldAtlasQueryEngine.feature).
  const cardLifespans = new Map()

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-map-names-'))
    createMapDatabase(join(directory, 'core.sqlite'), { settlements: false })
    createMapDatabase(join(directory, 'settlements.sqlite'), { settlements: true })
    createMapDatabase(join(directory, 'realms.sqlite'), { settlements: false, realms: true })
    const core = new WorldAtlasQueryEngine(join(directory, 'core.sqlite'))
    const full = new WorldAtlasQueryEngine(join(directory, 'settlements.sqlite'))
    const realms = new WorldAtlasQueryEngine(join(directory, 'realms.sqlite'))
    withoutSettlements = core.nameCatalog()
    withSettlements = full.nameCatalog()
    withRealms = realms.nameCatalog()
    for (const realm of withRealms.realms) {
      const { lifespan } = realms.feature(realm.id, { year: realm.year })
      cardLifespans.set(realm.name, [lifespan.startYear, lifespan.endYear])
    }
    core.close()
    full.close()
    realms.close()
  })

  after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  test('each realm is listed once with its whole span, standing at the slice where it reaches furthest', () => {
    const realms = new Map(withoutSettlements.realms.map((realm) => [realm.name, realm]))
    assert.deepEqual([...realms.keys()].sort(), ['Inca Empire', 'Roman Empire', 'Tang Dynasty'])
    assert.deepEqual(
      { id: realms.get('Roman Empire').id, startYear: realms.get('Roman Empire').startYear, endYear: realms.get('Roman Empire').endYear, year: realms.get('Roman Empire').year },
      { id: 'territory:1236', startYear: -30, endYear: 126, year: 117 },
    )
    assert.deepEqual(
      { id: realms.get('Tang Dynasty').id, startYear: realms.get('Tang Dynasty').startYear, endYear: realms.get('Tang Dynasty').endYear, year: realms.get('Tang Dynasty').year },
      { id: 'territory:2762', startYear: 623, endYear: 910, year: 750 },
    )
    // The alliance between the Han Dynasty and the Xiongnu is a relation, not a realm.
    assert.equal(withoutSettlements.realms.some((realm) => realm.name.includes('Xiongnu')), false)
    assert.deepEqual(withoutSettlements.countries.map((country) => [country.name, country.startYear]), [['Luxembourg', 1534], ['Qatar', 1534]])
    assert.equal(withoutSettlements.settlements.length, 0)
    assert.equal(withoutSettlements.landmarks.length, 7)
  })

  test('a landmark that is the same place as a settlement is found as the settlement only', () => {
    const landmarkIds = withSettlements.landmarks.map((landmark) => landmark.id)
    assert.equal(landmarkIds.includes('landmark:Q220'), false)
    assert.equal(landmarkIds.includes('landmark:Q13695'), false)
    assert.ok(landmarkIds.includes('landmark:Q163607'))
    const istanbul = withSettlements.settlements.find((settlement) => settlement.id === 'settlement:constantinople')
    assert.equal(istanbul.name, 'Istanbul')
    assert.equal(istanbul.firstObservationYear, 400)
    assert.equal(istanbul.names.length, 7)
  })

  test('realms, countries and notable places across the world open at a year inside their span', () => {
    const index = buildMapNameIndex(withoutSettlements, { fingerprint: 'core' })
    assert.equal(index.skipped, 0)

    const roman = firstMatch(index, 'Roman Empire')
    assert.deepEqual(
      { id: roman.featureId, kind: roman.featureKind, year: roman.year, detail: roman.detail },
      { id: 'territory:1236', kind: 'realm', year: 117, detail: 'Realm · 31 BCE – 126 CE' },
    )
    const inca = firstMatch(index, 'Inca')
    assert.deepEqual([inca.title, inca.featureId, inca.year, inca.detail], ['Inca Empire', 'territory:7643', 1497, 'Realm · 1497 CE – 1533 CE'])
    const tang = firstMatch(index, 'tang')
    assert.deepEqual([tang.title, tang.year, tang.detail], ['Tang Dynasty', 750, 'Realm · 623 CE – 910 CE'])

    // Without the settlement pack the cities are the notable places Wikidata records as cities.
    const rome = firstMatch(index, 'Rome')
    assert.deepEqual([rome.featureId, rome.featureKind, rome.year, rome.detail], ['landmark:Q220', 'find', -752, 'City · 753 BCE – today'])
    const tenochtitlan = firstMatch(index, 'Tenochtitlan')
    assert.deepEqual([tenochtitlan.year, tenochtitlan.detail], [1325, 'City · 1325 CE – 1521 CE'])
    const pataliputra = firstMatch(index, 'Pataliputra')
    assert.deepEqual([pataliputra.year, pataliputra.detail], [-489, 'City · 490 BCE – today'])
    // An undated place says so, as its card does, and keeps the reader's year.
    const angkor = firstMatch(index, 'Angkor')
    assert.deepEqual([angkor.year, angkor.timeLabel, angkor.detail], [null, 'No date recorded', 'City · No date recorded'])
    const caral = firstMatch(index, 'Caral')
    assert.equal(caral.year, -2599)
    assert.match(caral.detail, /^Landmark · around the 26th century BCE – today$/)
    const zimbabwe = firstMatch(index, 'Great Zimbabwe')
    assert.equal(zimbabwe.kindLabel, 'Landmark')
    assert.equal(zimbabwe.year, 1100)
    const qatar = firstMatch(index, 'Qatar')
    assert.deepEqual([qatar.featureId, qatar.featureKind, qatar.year, qatar.detail], ['country:1159321197', 'realm', CURRENT_YEAR, 'Country · Today'])
  })

  test('a realm carries the lifespan its card shows, and opens where it reaches furthest under the name found', () => {
    assert.equal(cardLifespans.size, withRealms.realms.length)
    for (const [name, lifespan] of cardLifespans) {
      const realm = withRealms.realms.find((candidate) => candidate.name === name)
      assert.deepEqual([realm.startYear, realm.endYear], lifespan, name)
    }
    const index = buildMapNameIndex(withRealms, { fingerprint: 'realms' })
    // Cliopatria maps the same realm as Chimor until 1187 and as the Chimu Empire after.
    const chimu = firstMatch(index, 'Chimu Empire')
    assert.deepEqual([chimu.featureId, chimu.year, chimu.detail], ['territory:6590', 1375, 'Realm · 911 CE – 1474 CE'])
    const chimor = firstMatch(index, 'Chimor')
    assert.deepEqual([chimor.featureId, chimor.year, chimor.detail], ['territory:3638', 911, 'Realm · 911 CE – 1474 CE'])
    // Names of one Wikidata id mapped twelve centuries apart are different realms, on the card too.
    assert.deepEqual(cardLifespans.get('Song'), [-349, -291])
    assert.deepEqual(cardLifespans.get('Northern Song'), [980, 989])
    assert.equal(firstMatch(index, 'Song').detail, 'Realm · 350 BCE – 292 BCE')
  })

  test('among equally close names, the realm with the greater reach over time comes first, and undated places last', () => {
    const index = buildMapNameIndex(withRealms, { fingerprint: 'realms' })
    // The Khedivate stretched four times as far for three mapped years, the New Kingdom for a century.
    assert.deepEqual(index.match(words('Egypt')).map((match) => [match.entry.name, match.tier]), [['New Kingdom of Egypt', 2], ['Khedivate of Egypt', 2]])

    const [angkor] = index.match(words('Angkor'))
    const [tenochtitlan] = index.match(words('Tenochtitlan'))
    assert.equal(angkor.entry.group, tenochtitlan.entry.group)
    const ranked = [angkor, tenochtitlan].sort((left, right) => {
      const a = mapMatchRank(left)
      const b = mapMatchRank(right)
      const at = a.findIndex((value, position) => value !== b[position])
      return at < 0 ? 0 : a[at] < b[at] ? -1 : 1
    })
    assert.deepEqual(ranked.map((match) => match.entry.name), ['Tenochtitlan', 'Angkor'])
  })

  test('names match by closeness: exact, then leading words, then every word, then a word being typed', () => {
    const index = buildMapNameIndex(withoutSettlements, { fingerprint: 'core' })
    assert.deepEqual(index.match(words('Roman Empire')).map((match) => match.tier), [0])
    assert.deepEqual(index.match(words('Roman')).map((match) => [match.entry.name, match.tier]), [['Roman Empire', 1]])
    assert.deepEqual(index.match(words('Empire')).map((match) => [match.entry.name, match.tier]), [['Roman Empire', 2], ['Inca Empire', 2]])
    assert.deepEqual(index.match(words('Tenoch')).map((match) => [match.entry.name, match.tier]), [['Tenochtitlan', 3]])
    assert.deepEqual(index.match(words('ro')).map((match) => match.entry.name), [])
    assert.deepEqual(index.match(words('x')), [])
    assert.deepEqual(index.match([]), [])
  })

  test('each settlement carries its world rank at every observation, among the settlements on the map then', () => {
    const ranks = new Map(withSettlements.settlements.map((settlement) => [settlement.id, settlement.ranks]))
    // Rome, the largest city of 1 CE; Constantinople second to it in 400; Tenochtitlan and
    // Cuzco behind Rome in 1500; Tokyo behind Rome in 1600.
    assert.deepEqual(ranks.get('settlement:rome'), [[1, 1, 800_000]])
    assert.deepEqual(ranks.get('settlement:constantinople'), [[400, 2, 400_000]])
    assert.deepEqual(ranks.get('settlement:tenochtitlan'), [[1500, 2, 80_000]])
    assert.deepEqual(ranks.get('settlement:cuzco'), [[1500, 3, 50_000]])
    assert.deepEqual(ranks.get('settlement:tokyo'), [[1600, 2, 60_000]])
    const rome = withSettlements.settlements.find((settlement) => settlement.id === 'settlement:rome')
    assert.deepEqual([rome.country, rome.longitude, rome.latitude, rome.presentDayOnly], ['Italy', 12.48278, 41.89306, false])
  })

  test('a city is found under every name it carried and opens when that name applies', () => {
    const index = buildMapNameIndex(withSettlements, { fingerprint: 'settlements' })

    // A reviewed name phase opens inside its years, where the city ranked highest then, and
    // says they are the name's years, not the city's.
    const constantinople = firstMatch(index, 'Constantinople')
    assert.deepEqual(
      [constantinople.featureId, constantinople.featureKind, constantinople.title, constantinople.year, constantinople.detail],
      ['settlement:constantinople', 'city', 'Constantinople', 400, 'City · Turkey · name used 330 CE – 1922 CE · now Istanbul'],
    )
    // The present name, taken long after the city began, opens today.
    const istanbul = firstMatch(index, 'Istanbul')
    assert.deepEqual([istanbul.title, istanbul.year, istanbul.detail, istanbul.presentName], ['Istanbul', CURRENT_YEAR, 'City · Turkey · name used since 1923 CE', null])
    // Another name with no years of its own neither places the city in time nor labels it:
    // the city opens where it ranked highest, under its name then, found by the other name.
    const byzantium = firstMatch(index, 'Byzantium')
    assert.deepEqual(
      [byzantium.title, byzantium.matchedName, byzantium.year, byzantium.detail],
      ['Constantinople', 'Byzantium', 400, 'City · Turkey · 330 CE – today · now Istanbul'],
    )
    const greek = firstMatch(index, 'Konstantinoupolis')
    assert.deepEqual([greek.title, greek.year, greek.detail], ['Kōnstantinoupolis', 400, 'City · Turkey · name used 330 CE – 1453 CE · now Istanbul'])

    // Roma is Rome written another way: no "now Rome". Its years are the name's in Pleiades'
    // periods, not an end of the city.
    const roma = firstMatch(index, 'Roma')
    assert.deepEqual([roma.featureId, roma.year, roma.detail], ['settlement:rome', 1, 'City · Italy · name used 750 BCE – 640 CE'])
    // The city's own name, used across its history, opens where it ranked highest in the
    // world; the landmark of the same place is not offered twice.
    assert.deepEqual(index.match(words('Rome')).map((match) => match.entry.id), ['settlement:rome'])
    const rome = firstMatch(index, 'Rome')
    assert.deepEqual([rome.year, rome.detail], [1, 'City · Italy · 753 BCE – today'])

    // Asia: the history tables write the present name for all the city's years, so "Tokyo"
    // opens where it ranked highest in them: here its one pinned observation (in the installed
    // records, today; see below). "Edo", which they give no years, opens Tokyo there too.
    const edo = firstMatch(index, 'Edo')
    assert.deepEqual([edo.featureId, edo.title, edo.matchedName, edo.year, edo.detail], ['settlement:tokyo', 'Tokyo', 'Edo', 1600, 'City · Japan · 1600 CE – today'])
    const tokyo = firstMatch(index, 'Tokyo')
    assert.deepEqual([tokyo.year, tokyo.detail], [1600, 'City · Japan · 1600 CE – today'])
    // South America and Mesoamerica: cities that ended open in their own time.
    const cuzco = firstMatch(index, 'Cuzco')
    assert.deepEqual([cuzco.featureId, cuzco.year, cuzco.detail], ['settlement:cuzco', 1500, 'City · Peru · 1500 CE'])
    const tenochtitlan = index.match(words('Tenochtitlan')).map((match) => describeMapMatch(match, index.currentYear))
    assert.deepEqual(tenochtitlan.map((view) => [view.featureId, view.year]), [['settlement:tenochtitlan', 1500]])
  })

  test('a catalog that is not a world map is refused, and broken entries are left out and counted', () => {
    assert.throws(() => buildMapNameIndex(null, { fingerprint: 'x' }), /MAP_NAMES_CATALOG_INVALID/)
    assert.throws(() => buildMapNameIndex({ ...withoutSettlements, realms: [] }, { fingerprint: 'x' }), /MAP_NAMES_NO_REALMS/)
    assert.throws(() => buildMapNameIndex({ ...withoutSettlements, currentYear: 'now' }, { fingerprint: 'x' }), /MAP_NAMES_CURRENT_YEAR_INVALID/)
    assert.throws(() => buildMapNameIndex(withoutSettlements, { fingerprint: '' }), /MAP_NAMES_FINGERPRINT_MISSING/)
    const index = buildMapNameIndex({
      ...withoutSettlements,
      realms: [...withoutSettlements.realms, { id: 'territory:9', name: 'Reversed', startYear: 10, endYear: 5, year: 7 }, { id: 'bogus', name: 'No id', startYear: 1, endYear: 2, year: 1 }],
    }, { fingerprint: 'x' })
    assert.equal(index.skipped, 2)
    assert.deepEqual(index.match(words('Reversed')), [])
  })
})

describe('search over the installed world map', () => {
  let directory
  let store
  let worldMap
  let search
  const indexPaths = new Map()

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-map-search-'))
    createMapDatabase(join(directory, 'core.sqlite'), { settlements: false })
    createMapDatabase(join(directory, 'settlements.sqlite'), { settlements: true })
    store = manifestStore(directory)
    worldMap = new WorldAtlasService(store, directory)
    // The derived world index is ready for exactly the fingerprints built above.
    worldMap.indexStore.readyIndexPath = async (fingerprint) => indexPaths.get(fingerprint) ?? null
    worldMap.startBackgroundBuild = () => undefined
    search = new SearchService(noBooks, {}, null, null, { mapNames: worldMap, buildWaitMs: Number.POSITIVE_INFINITY })
  })

  after(async () => {
    await worldMap.close()
    await rm(directory, { recursive: true, force: true })
  })

  async function fingerprintNow() {
    const { hashes } = await worldMap.installedAssets()
    return worldMap.indexStore.fingerprintForAssets(hashes)
  }

  test('without a world map, search answers as before and says the map is unavailable', async () => {
    const response = await search.search({ q: 'Rome' })
    assert.equal(response.mapStatus, 'unavailable')
    assert.deepEqual(response.counts.byKind, { entities: 0, map: 0, notes: 0, passages: 0 })
    assert.deepEqual(response.results, [])
  })

  test('while the map is being prepared nothing on it is offered, then its names arrive', async () => {
    store.install('world-history-atlas', 'core-v1')
    worldMap.markResourcesDirty()
    search.markMapDirty()
    const preparing = await search.search({ q: 'Inca', kind: 'map' })
    assert.equal(preparing.mapStatus, 'building')
    assert.deepEqual(preparing.results, [])

    indexPaths.set(await fingerprintNow(), join(directory, 'core.sqlite'))
    search.markMapDirty()
    const started = performance.now()
    const ready = await search.search({ q: 'Inca', kind: 'map' })
    const firstSearchMs = performance.now() - started
    assert.equal(ready.mapStatus, 'ready')
    assert.equal(ready.counts.byKind.map, 1)
    assert.deepEqual(
      ready.results.map((result) => [result.kind, result.key, result.title, result.featureKind, result.featureId, result.year, result.detail]),
      [['feature', 'feature:territory:7643', 'Inca Empire', 'realm', 'territory:7643', 1497, 'Realm · 1497 CE – 1533 CE']],
    )
    // The first search reads the names through the query worker; later ones only match.
    assert.ok(firstSearchMs < 5_000, `the first map search took ${firstSearchMs} ms`)
    const repeated = performance.now()
    await search.search({ q: 'Tang', kind: 'map' })
    assert.ok(performance.now() - repeated < 500)
  })

  test('the map ranks among the names, a book filter leaves it out, and the kind filter keeps it alone', async () => {
    const all = await search.search({ q: 'Rome' })
    assert.equal(all.counts.byKind.map, 1)
    assert.equal(all.results[0].featureId, 'landmark:Q220')
    assert.equal(all.results[0].kindLabel, 'City')
    const inBook = await search.search({ q: 'Rome', book: 'bible' })
    assert.equal(inBook.counts.byKind.map, 0)
    const fielded = await search.search({ q: 'note:Rome' })
    assert.equal(fielded.counts.byKind.map, 0)
    const page = await search.search({ q: 'Empire', kind: 'map', limit: 1 })
    assert.equal(page.total, 2)
    assert.deepEqual(page.results.map((result) => result.title), ['Roman Empire'])
    const next = await search.search({ q: 'Empire', kind: 'map', offset: 1, limit: 1 })
    assert.deepEqual(next.results.map((result) => result.title), ['Inca Empire'])
  })

  test('a newly installed settlement pack changes the map fingerprint and its cities replace the landmark', async () => {
    const before = await fingerprintNow()
    store.install('world-settlements', 'settlements-v1')
    worldMap.markResourcesDirty()
    search.markMapDirty()
    const after = await fingerprintNow()
    assert.notEqual(after, before)
    indexPaths.set(after, join(directory, 'settlements.sqlite'))

    const rome = await search.search({ q: 'Rome', kind: 'map' })
    assert.deepEqual(rome.results.map((result) => [result.featureId, result.featureKind, result.year, result.place, result.ruledFrom]), [
      ['settlement:rome', 'city', 1, 'Italy', null],
    ])
    const constantinople = await search.search({ q: 'Constantinople', kind: 'map' })
    assert.deepEqual(
      constantinople.results.map((result) => [result.featureId, result.title, result.year, result.presentName, result.timeLabel]),
      [['settlement:constantinople', 'Constantinople', 400, 'Istanbul', 'name used 330 CE – 1922 CE']],
    )
    assert.equal(constantinople.results[0].exactName, true)
    // Chandler's Byzantium has no years of its own: the city opens as Constantinople, found by it.
    const byzantium = await search.search({ q: 'Byzantium', kind: 'map' })
    assert.deepEqual(byzantium.results.map((result) => [result.featureId, result.title, result.matchedName, result.year]), [['settlement:constantinople', 'Constantinople', 'Byzantium', 400]])
    assert.ok((await search.status()).documentCount > 0)
    assert.equal((await search.status()).mapStatus, 'ready')
  })

  test('names that cannot be read leave the map out, are not read again at once, and recover', async () => {
    const realRead = worldMap.mapNames.bind(worldMap)
    let reads = 0
    worldMap.mapNames = async () => {
      reads += 1
      return { fingerprint: (await worldMap.mapNamesState()).fingerprint, currentYear: CURRENT_YEAR, realms: [] }
    }
    await search.rebuild()
    const broken = await search.search({ q: 'Rome', kind: 'map' })
    assert.equal(broken.mapStatus, 'error')
    assert.deepEqual(broken.results, [])
    await search.search({ q: 'Roma', kind: 'map' })
    assert.equal(reads, 1, 'the same map is not read again on every keystroke')

    worldMap.mapNames = realRead
    assert.equal((await search.search({ q: 'Rome', kind: 'map' })).mapStatus, 'error')
    // An install or removal (or the retry interval) asks the map again.
    search.markMapDirty()
    const recovered = await search.search({ q: 'Rome', kind: 'map' })
    assert.equal(recovered.mapStatus, 'ready')
    assert.equal(recovered.results[0].featureId, 'settlement:rome')
  })

  test('removing the world map takes its names out of search', async () => {
    store.requireServableState = async () => {
      const error = new Error('not installed')
      error.resourceFailure = { code: 'not-installed' }
      throw error
    }
    worldMap.markResourcesDirty()
    search.markMapDirty()
    const response = await search.search({ q: 'Rome' })
    assert.equal(response.mapStatus, 'unavailable')
    assert.equal(response.counts.byKind.map, 0)
  })
})

// The cases readers try first, against rows of a real installed catalog
// (tests/fixtures/world-map-name-catalog.mjs): each result opens at the right time, under
// the name chosen, and the first three are not three of one kind.
describe('old and new names, realms and their capitals, on the installed map', () => {
  const index = buildMapNameIndex(mapNameCatalog(CURRENT_YEAR), { fingerprint: 'installed-rows' })
  const results = (text) => index.match(words(text), { typedText: text }).map((match) => describeMapMatch(match, index.currentYear))
  const first = (text) => results(text)[0]

  test('a name in use from antiquity to today opens where the city ranked highest, with its true span', () => {
    const rome = first('Rome')
    assert.deepEqual([rome.title, rome.year, rome.detail], ['Rome', 200, 'City · Italy · 753 BCE – today'])
    assert.deepEqual([first('Kyoto').year, first('Kyoto').detail], [900, 'City · Japan · 800 CE – today'])
    // Today's spelling of a name the history tables give opens with it, not as "now" anything.
    const cusco = first('Cusco')
    assert.deepEqual([cusco.title, cusco.year, cusco.presentName], ['Cusco', 1500, null])
    const aksum = first('Aksum')
    assert.deepEqual([aksum.title, aksum.year, aksum.presentName], ['Aksum', 1100, null])
    // The history tables write the city's own name for all its years: Xi'an opens where the
    // city ranked first in the world, as Chang'an.
    const xian = first('Xi\'an')
    assert.deepEqual([xian.title, xian.year, xian.detail], ['Xi\'an', 700, 'City · China · 200 BCE – today'])
  })

  test('another name Natural Earth gives a city today, or a state it shares, does not hold its own name to today', () => {
    // Natural Earth also calls Damascus "Dimashq"; the city still opens at its peak.
    assert.deepEqual([first('Damascus').year, first('Damascus').detail], [700, 'City · Syria · 430 BCE – today'])
    assert.equal(first('Luoyang').year, 500)
    assert.equal(first('Vienna').year, 1900)
    // The tables give Philadelphia and Pittsburgh the other name "Pennsylvania": their state.
    assert.equal(first('Philadelphia').year, 1914)
    assert.deepEqual(results('Pennsylvania').filter((result) => result.featureKind === 'city'), [])
  })

  test('a name only today applies to opens today; a reference year is never a start', () => {
    // Chennai is Natural Earth's name alone; Tokyo and Mexico City rank highest today.
    assert.deepEqual([first('Tokyo').year, first('Mexico City').year, first('Chennai').year], Array(3).fill(CURRENT_YEAR))
    // Mexico City succeeds Tenochtitlan: on the map from the first observation after 1521.
    const mexico = first('Mexico City')
    assert.deepEqual([mexico.featureId, mexico.detail], ['settlement:ne:1159151587', 'City · Mexico · 1524 CE – today'])
    const guinea = results('Mali').find((result) => result.place === 'Guinea')
    assert.deepEqual([guinea.timeLabel, guinea.year], ['Today', CURRENT_YEAR])
    assert.equal(results('Roma').find((result) => result.place === 'Australia').timeLabel, 'Today')
    for (const text of ['Rome', 'Mali', 'Kyoto', 'Mexico City', 'Roma', 'Tokyo', 'Mumbai', 'Nara']) {
      for (const result of results(text)) assert.doesNotMatch(result.detail, /2020 CE/u, `${text}: ${result.detail}`)
    }
  })

  test('an old name with years of its own opens inside them, under that name, with today\'s name beside it', () => {
    const constantinople = first('Constantinople')
    assert.deepEqual([constantinople.title, constantinople.year, constantinople.detail], ['Constantinople', 600, 'City · Turkey · name used 330 CE – 1922 CE · now Istanbul'])
    assert.deepEqual([first('Istanbul').year, first('Istanbul').timeLabel], [CURRENT_YEAR, 'name used since 1923 CE'])
    // The history table calls it Madras across its years, and the map writes that name until
    // Natural Earth's name for it today: it opens where it ranked highest, as Madras.
    const madras = first('Madras')
    assert.deepEqual([madras.title, madras.matchedName, madras.year, madras.presentName], ['Madras', null, 1863, 'Chennai'])
    assert.deepEqual([first('Chennai').title, first('Chennai').timeLabel], ['Chennai', 'Today'])
    assert.equal(first('Xian').title, 'Xi\'an')
    // Tenochtitlan opens in its own time; Mexico City as its own place.
    assert.deepEqual(results('Tenochtitlan').filter((result) => result.featureKind === 'city').map((result) => result.year), [1500])
    assert.equal(results('Mexico City').filter((result) => result.featureKind === 'city').length, 1)
  })

  test('another name without years of its own opens the city in its own year, under its name then', () => {
    // The history tables give Saint Petersburg the other name Leningrad, Volgograd Stalingrad
    // and Tsaritsyn, Tokyo Edo, Mumbai Bombay, none with years: each opens the city where it
    // ranked highest, under the name it bears there, and says the name it was found by.
    const leningrad = first('Leningrad')
    assert.deepEqual(
      [leningrad.featureId, leningrad.title, leningrad.matchedName, leningrad.year, leningrad.presentName, leningrad.detail],
      ['settlement:reba:113f7f248b97bbf0fa0c', 'Saint Petersburg', 'Leningrad', 1900, null, 'City · Russia · 1750 CE – today'],
    )
    for (const text of ['Stalingrad', 'Tsaritsyn']) {
      const volgograd = first(text)
      assert.deepEqual([volgograd.title, volgograd.matchedName, volgograd.year], ['Volgograd', text, 1975], text)
    }
    // No installed record gives the name Petrograd: nothing is offered for it.
    assert.deepEqual(results('Petrograd'), [])
    const edo = first('Edo')
    assert.deepEqual([edo.title, edo.matchedName, edo.year, edo.presentName], ['Tokyo', 'Edo', CURRENT_YEAR, null])
    const bombay = first('Bombay')
    assert.deepEqual([bombay.title, bombay.matchedName, bombay.presentName], ['Mumbai', 'Bombay', null])
    // Chang'an takes its apostrophe from the notable place of that name close by; neither
    // record gives it years, so it opens Xi'an in Xi'an's own year, as the map names it then.
    const changan = first('Chang\'an')
    assert.deepEqual([changan.featureId, changan.title, changan.matchedName, changan.year, changan.presentName], ['settlement:reba:3021c5a5f5b0384e5dc0', 'Xi\'an', 'Chang\'an', 700, null])
    // Saigon is Ho Chi Minh City under its older name: one city, whichever name is typed.
    assert.deepEqual([first('Saigon').featureId, first('Saigon').matchedName], ['settlement:reba:cfb0337e294443606eb7', 'Saigon'])
    assert.equal(first('Ho Chi Minh').featureId, 'settlement:reba:cfb0337e294443606eb7')
    // A name with no years is never put on a realm's capital either.
    for (const text of ['Leningrad', 'Edo', 'Chang\'an']) {
      assert.equal(results(text).some((result) => result.ruledFrom === text), false, text)
    }
  })

  test('a notable place of a city class is a city, in today\'s country, with the city it is today', () => {
    // Byzantium is the ancient city before Constantine's: a notable place Wikidata classes as
    // a polis, the same place as the settlement of Constantinople and Istanbul.
    const byzantium = first('Byzantium')
    assert.deepEqual(
      [byzantium.featureId, byzantium.featureKind, byzantium.kindLabel, byzantium.place, byzantium.presentName, byzantium.year, byzantium.detail],
      ['landmark:Q23725', 'find', 'City', 'Turkey', 'Istanbul', -666, 'City · Turkey · 667 BCE – 330 CE · now Istanbul'],
    )
    // Other notable places say where they are today.
    assert.deepEqual([first('Tower of London').kindLabel, first('Tower of London').place], ['Landmark', 'United Kingdom'])
    assert.equal(first('Angkor Wat').place, 'Cambodia')
  })

  test('a typed name with an apostrophe inside it is one word, and an exact name says so', () => {
    // "Xi'an" is not the letters Xianyang and the Xianbei begin with; typed without its
    // apostrophe it is still being typed, and they follow the city.
    assert.deepEqual(results('Xi\'an').map((result) => result.title), ['Xi\'an', 'Tang Dynasty'])
    assert.deepEqual(results('Xian').map((result) => result.title), ['Xi\'an', 'Tang Dynasty', 'Xianbei', 'Xianyang'])
    assert.deepEqual(results('Xi\'an').map((result) => result.exactName), [true, false])
    assert.equal(first('Mexico City').exactName, true)
    assert.equal(results('Tokyo').every((result) => result.exactName), true)
  })

  test('titles are written as the records write them, without stray marks', () => {
    // Natural Earth leaves a left-to-right mark after one of Granada's names; Chandler writes
    // "Samarra'" beside "Samarra".
    assert.deepEqual([...first('Granada').title].map((character) => character.codePointAt(0).toString(16)), ['47', '72', '61', '6e', '61', '64', '61'])
    assert.equal(first('Samarra').title, 'Samarra')
    // Natural Earth writes Tainan's name today "Tainan" and gives the spelling "T'ainan" beside it.
    assert.deepEqual([first('Tainan').title, first('Tainan').detail], ['Tainan', 'City · Taiwan · 1651 CE – today'])
    // "Nara" finds Nara City, the old capital of Japan, before a small town of that name today.
    assert.deepEqual([first('Nara').title, first('Nara').place, first('Nara').year], ['Nara City', 'Japan', 800])
  })

  test('realms ruled from the city typed are offered with it, longest capital first', () => {
    assert.deepEqual(results('Rome').slice(0, 2).map((result) => [result.title, result.ruledFrom]), [['Rome', null], ['Roman Empire', 'Rome']])
    assert.deepEqual(results('Cusco').slice(0, 2).map((result) => result.title), ['Cusco', 'Inca Empire'])
    assert.deepEqual(results('Constantinople').slice(0, 3).map((result) => result.title), ['Constantinople', 'Byzantine Empire', 'Ottoman Empire'])
    assert.ok(results('Constantinople').some((result) => result.title === 'Eastern Roman Empire' && result.ruledFrom === 'Constantinople'))
    assert.deepEqual(results('Chang\'an').slice(0, 2).map((result) => [result.title, result.ruledFrom]), [['Xi\'an', null], ['Tang Dynasty', 'Xi\'an']])
    assert.equal(results('Rome')[1].detail, 'Realm · 31 BCE – 394 CE · capital at Rome 27 BCE – 394 CE')
    assert.deepEqual(results('Damascus').slice(0, 2).map((result) => [result.title, result.ruledFrom]), [['Damascus', null], ['Umayyad Caliphate', 'Damascus']])
    assert.deepEqual(results('Cairo').filter((result) => result.ruledFrom).map((result) => result.title), ['Mamluk Sultanate', 'Fatimid Caliphate'])
  })

  test('a realm is said to be ruled from a city only in the years it was, under the city\'s name then', () => {
    // Byzantium's realms were ruled from the city once it was Constantinople, and say so.
    assert.deepEqual(results('Byzantium').slice(0, 2).map((result) => [result.title, result.ruledFrom]), [['Byzantium', null], ['Byzantine Empire', 'Constantinople']])
    assert.deepEqual(results('Istanbul').filter((result) => result.ruledFrom).map((result) => result.ruledFrom), Array(6).fill('Constantinople'))
    // Each says the years the city was its capital, and opens in them.
    const ottoman = results('Istanbul').find((result) => result.title === 'Ottoman Empire')
    assert.deepEqual([ottoman.capitalYears, ottoman.detail], ['1453 CE – 1922 CE', 'Realm · 1305 CE – 1923 CE · capital at Constantinople 1453 CE – 1922 CE'])
    assert.ok(ottoman.year >= 1453 && ottoman.year <= 1922)
    // A city and a notable place of the same name give the city's own capital years, as its
    // card does: Angkor was the Khmer capital in the city's years, not all the realm's.
    assert.equal(results('Angkor').find((result) => result.title === 'Khmer Empire').capitalYears, '889 CE – 1404 CE')
    // A capital for all the realm's own years needs no years of its own.
    assert.equal(results('Constantinople').find((result) => result.title === 'Eastern Roman Empire').capitalYears, null)
    for (const text of ['Byzantium', 'Istanbul']) {
      assert.equal(results(text).some((result) => result.ruledFrom === text), false, text)
    }
    // Mexico City's site was the Aztec capital as Tenochtitlan, the record before it.
    assert.deepEqual(results('Mexico City').slice(0, 2).map((result) => [result.title, result.ruledFrom]), [['Mexico City', null], ['Aztec Triple Alliance', 'Tenochtitlan']])
    // Memphis was the capital of the Old Kingdom of Egypt, not of the modern republic that
    // Wikidata's "Egypt" also names; Thinis of neither; Nineveh's "Assyria" shares its id with
    // modern Syria in the realm source, so it names no realm.
    assert.deepEqual(results('Memphis').filter((result) => result.ruledFrom).map((result) => [result.title, result.ruledFrom]), [['Old Kingdom of Egypt', 'Memphis']])
    for (const text of ['Thinis', 'Nineveh']) {
      assert.deepEqual(results(text).filter((result) => result.ruledFrom), [], text)
    }
  })

  test('the first three are spread over realms, cities and countries before one kind repeats', () => {
    const mali = results('Mali')
    assert.deepEqual(mali.slice(0, 3).map((result) => [result.title, result.kindLabel]), [['Mali', 'City'], ['Mali', 'Country'], ['Mali Empire', 'Realm']])
    assert.deepEqual(mali.slice(0, 3).map((result) => result.place ?? null), ['Mali', null, null])
    assert.equal(mali[3].place, 'Guinea')
    // The medieval city opens in its own years, the Mali Empire in its.
    assert.deepEqual([mali[0].year, mali[2].year], [1324, 1415])
  })
})
