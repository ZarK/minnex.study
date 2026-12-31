// Settlement runtime tests use pinned rows from the published Reba city files,
// Natural Earth, Pleiades, and the reviewed crosswalk. The authentic-gated test
// also ingests all 9,386 downloaded source rows without replacing them with a
// synthetic production path.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

import {
  EXPECTED_SETTLEMENT_SOURCE_ROWS,
  hasSettlementPack,
  ingestSettlements,
  naturalEarthPopulation2020,
  periodNameFromPleiades,
  populationYearFromColumn,
  rankPeriodBounds,
  rebaCityId,
  sourceObservationReach,
} from '../server/atlas/world/settlements.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { WorldAtlasRuntime } from '../server/atlas/world/world-atlas-runtime.mjs'
import { offsetMsFromUtcParts } from '../server/atlas/world/temporal-precision.mjs'

const WORLD = { west: -179.999, south: -85, east: 179.999, north: 85, crossesAntimeridian: false }
const EUROPE = { west: -12, south: 35, east: 45, north: 72, crossesAntimeridian: false }
const AUTHENTIC_ROOT = process.env.MEMEX_SETTLEMENT_SOURCE_ROOT
  ? resolve(process.env.MEMEX_SETTLEMENT_SOURCE_ROOT)
  : resolve('.qube/runs/issue-84-source-review')
const AUTHENTIC_ASSETS = {
  chandler: join(AUTHENTIC_ROOT, 'chandlerV2.csv'),
  'modelski-ancient': join(AUTHENTIC_ROOT, 'modelskiAncientV2.csv'),
  'modelski-modern': join(AUTHENTIC_ROOT, 'modelskiModernV2.csv'),
  'natural-earth-populated-places': join(AUTHENTIC_ROOT, 'ne_10m_populated_places.zip'),
  'reba-combine-script': join(AUTHENTIC_ROOT, 'scientifcDataCombineDatasets.r'),
  'settlement-claims': resolve('reviewed-sources/settlements/settlement-claims-2026-08-24.json'),
}
const AUTHENTIC_AVAILABLE = Object.values(AUTHENTIC_ASSETS).every((path) => existsSync(path))

test('the publisher city key and calendar conversion are exact and stable', () => {
  assert.equal(rebaCityId('Rome', 41.9, 12.5), 'Rome_41.9_12.5')
  assert.equal(rebaCityId('Istanbul', 41, 29), 'Istanbul_41_29')
  assert.equal(rebaCityId('Sao Paolo', -23.5, -46.6), 'Sao Paolo_-23.5_-46.6')
  assert.equal(populationYearFromColumn('BC_1'), 0)
  assert.equal(populationYearFromColumn('BC_2000'), -1999)
  assert.equal(populationYearFromColumn('AD_1'), 1)
  assert.equal(populationYearFromColumn('City'), null)
  assert.equal(periodNameFromPleiades({ romanized: 'Romē' }), 'Romē')
  assert.equal(periodNameFromPleiades({ romanized: 'Kōnstantinoupolis' }), 'Kōnstantinoupolis')
})

test('a count stands for the years beside it, but is never carried across a long silence', () => {
  // Chandler lists cities at dates at most 250 years apart (BC_2250 to BC_2000), so one of its
  // counts may stand for 125 years either side; Modelski Ancient's widest step is 300 years.
  assert.equal(sourceObservationReach([-2249, -1999, -1799, -1599, -1359, -1199]), 125)
  assert.equal(sourceObservationReach([-3299, -2999, -2899, -2799]), 150)
  assert.equal(sourceObservationReach([2020]), Number.POSITIVE_INFINITY)
  const chandler = { min: -2249, max: 1975, reach: 125 }
  // Chandler's Memphis, Egypt row (chandlerV2.csv): 2000, 1360, 1200 and 430 BCE, then 1975 CE.
  const memphis = rankPeriodBounds([-1999, -1359, -1199, -429, 1975], chandler)
  assert.deepEqual(memphis, [[-2124, -1874], [-1484, -1279], [-1278, -1074], [-554, -304], [1850, 1975]])
  // Neither its 430 BCE count nor its 1975 one says how many lived there in 1627.
  assert.equal(memphis.some(([from, to]) => from <= 1627 && to >= 1627), false)
  // Counts at neighbouring dates still meet halfway, leaving no year uncounted between them;
  // a city's first and last counts stand no further out than any other.
  assert.deepEqual(rankPeriodBounds([1600, 1650, 1700], chandler), [[1475, 1625], [1626, 1675], [1676, 1825]])
  assert.deepEqual(rankPeriodBounds([-2249, -1999], chandler), [[-2249, -2124], [-2123, -1874]])
  // Modelski Ancient's Memphis row counts it from 2500 BCE and last in 300 BCE: its first count
  // says nothing of 3700 BCE, its last nothing of 900 CE.
  const modelskiAncient = { min: -3699, max: 1000, reach: 150 }
  const modelskiMemphis = rankPeriodBounds([-2499, -2399, -2299, -2199, -1799, -1199, -1099, -999, -899, -799, -699, -499, -399, -299], modelskiAncient)
  assert.deepEqual(modelskiMemphis[0], [-2649, -2449])
  assert.deepEqual(modelskiMemphis.at(-1), [-348, -149])
  assert.equal(modelskiMemphis.some(([from, to]) => from <= 900 && to >= 900), false)
  // A source with one date (Natural Earth's 2020) stands for every later year.
  assert.deepEqual(rankPeriodBounds([2020], { min: 2020, max: 9_999, reach: Number.POSITIVE_INFINITY }), [[2020, 9_999]])
})

test('Natural Earth 2020 population values convert from thousands to people', () => {
  assert.equal(naturalEarthPopulation2020(11_177), 11_177_000)
  assert.equal(naturalEarthPopulation2020('1041.5'), 1_041_500)
  assert.equal(naturalEarthPopulation2020(''), null)
})

test('a missing method asset leaves the optional settlement tier honestly empty', async () => {
  const partial = Object.fromEntries(
    Object.entries(AUTHENTIC_ASSETS).filter(([assetId]) => assetId !== 'reba-combine-script'),
  )
  assert.equal(hasSettlementPack(partial), false)
  const database = new DatabaseSync(':memory:')
  createWorldAtlasSchema(database)
  const summary = await ingestSettlements(database, partial)
  assert.equal(summary.installed, false)
  assert.equal(summary.settlements, 0)
  assert.equal(database.prepare('SELECT COUNT(*) AS total FROM settlements').get().total, 0)
  database.close()
})

describe('settlement queries against pinned authentic records', () => {
  let directory
  let runtime

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-settlement-runtime-'))
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertSources(database, true)
    insertPinnedSettlements(database)
    createWorldAtlasIndexes(database)
    database.close()
    runtime = new WorldAtlasRuntime(databasePath)
  })

  after(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('47 CE uses Modelski Ancient, preserves Chandler, ranks globally, and uses period names', async () => {
    const scene = await runtime.request('scene', {
      year: 47,
      viewport: WORLD,
      zoom: 0,
      layers: ['settlements', 'landmarks'],
    })
    const byId = new Map(scene.layers.settlements.features.map((feature) => [feature.id, feature]))
    const expected = [
      ['settlement:rome', 'Roma', 800_000, 1],
      ['settlement:alexandria', 'Alexandria', 400_000, 1],
      ['settlement:antioch', 'Antiochia', 270_000, 1],
      ['settlement:carthage', 'Carthago', 250_000, 100],
    ]
    for (const [id, name, population, populationYear] of expected) {
      const feature = byId.get(id)
      assert.ok(feature, `${id} must be present at 47 CE`)
      assert.equal(feature.properties.name, name)
      assert.equal(feature.properties.population, population)
      assert.equal(feature.properties.populationYear, populationYear)
      assert.equal(feature.properties.populationSourceId, 'modelski-ancient')
    }
    const relativeOrder = expected.map(([id]) => scene.layers.settlements.features.findIndex((feature) => feature.id === id))
    assert.deepEqual([...relativeOrder].sort((first, second) => first - second), relativeOrder)
    assert.equal(byId.get('settlement:carthage').properties.populationRelationship, 'nearest')
    // Each city carries its size step for the year: all four hold a quarter of Rome's 800,000.
    for (const [id] of expected) assert.equal(byId.get(id).properties.tier, 'great')
    // The capital takes the map's room first, then the rest largest first.
    const priorities = expected.map(([id]) => byId.get(id).properties.mapPriority)
    assert.deepEqual([...priorities].sort((first, second) => first - second), priorities)
    assert.equal(byId.get('settlement:rome').properties.isCapital, true)
    assert.ok(byId.get('settlement:rome').properties.sourceIds.includes('pleiades-4.1'))
    assert.ok(byId.get('settlement:rome').properties.sourceIds.includes('modelski-ancient'))
    assert.ok(byId.get('settlement:rome').properties.sourceIds.includes('wikidata-q2277-r2534497255'))

    assert.equal(scene.layers.landmarks.features.some((feature) => feature.id === 'landmark:Q220'), false)
    assert.equal(scene.layers.landmarks.features.some((feature) => feature.id === 'landmark:Q999999'), true)
    assert.equal(scene.counts.landmarks, 1)
  })

  test('stable settlement detail is year-aware and retains every raw claim and exact source id', async () => {
    const ancient = await runtime.request('feature', {
      featureId: 'settlement:rome',
      year: 47,
      grain: 'year',
      offsetMs: 0,
    })
    const medieval = await runtime.request('feature', {
      featureId: 'settlement:rome',
      year: 1200,
      grain: 'year',
      offsetMs: 0,
    })

    assert.equal(ancient.id, 'settlement:rome')
    assert.equal(ancient.name, 'Roma')
    assert.equal(ancient.population.sourceId, 'modelski-ancient')
    assert.equal(ancient.isCapital, true)
    assert.deepEqual(ancient.capitalTerritoryIds, ['Q2277'])
    assert.equal(medieval.id, ancient.id)
    assert.equal(medieval.name, 'Rome')
    assert.equal(medieval.nameStatus, 'modern')
    assert.equal(medieval.population.sourceId, 'chandler')
    assert.equal(medieval.isCapital, false)
    assert.equal(ancient.populationClaims.length, 2)
    assert.ok(ancient.identityClaims.find((identity) => identity.system === 'wikidata').sourceIds.includes('wikidata-q220-r2532854751'))
    assert.ok(ancient.capitals[0].sourceIds.includes('wikidata-q2277-r2534497255'))
    assert.ok(ancient.credits.some((credit) => credit.id === 'pleiades'))
    assert.ok(ancient.credits.some((credit) => credit.id === 'settlement-claims'))
    assert.equal(ancient.id.includes('settlement:settlement:'), false)
  })

  test('regional views stay populated across Asia, Africa, the Americas, and Oceania', async () => {
    const cases = [
      ['South Asia', 1200, 'settlement:delhi', 60_000, 1200, { west: 65, south: 18, east: 90, north: 37, crossesAntimeridian: false }],
      ['East Asia', 1940, 'settlement:suzhou', 270_000, 1940, { west: 105, south: 20, east: 125, north: 42, crossesAntimeridian: false }],
      ['East Asia', 100, 'settlement:luoyang', 420_000, 100, { west: 100, south: 20, east: 125, north: 42, crossesAntimeridian: false }],
      ['South Asia', 1, 'settlement:pataliputra', 100_000, 1, { west: 75, south: 18, east: 92, north: 32, crossesAntimeridian: false }],
      ['West Africa', 1400, 'settlement:dienne', 20_000, 1400, { west: -20, south: 5, east: 5, north: 25, crossesAntimeridian: false }],
      ['Mesoamerica', 1450, 'settlement:tenochtitlan', 80_000, 1500, { west: -110, south: 10, east: -85, north: 27, crossesAntimeridian: false }],
      ['Andes', 1500, 'settlement:cuzco', 50_000, 1500, { west: -82, south: -25, east: -60, north: 5, crossesAntimeridian: false }],
      ['Oceania', 1900, 'settlement:sydney', 478_000, 1900, { west: 135, south: -45, east: 160, north: -20, crossesAntimeridian: false }],
    ]
    for (const [region, year, id, population, populationYear, viewport] of cases) {
      const scene = await runtime.request('scene', { year, viewport, zoom: 6, layers: ['settlements'] })
      const feature = scene.layers.settlements.features.find((candidate) => candidate.id === id)
      assert.ok(feature, `${region} must show ${id} at ${year}`)
      assert.equal(feature.properties.population, population)
      assert.equal(feature.properties.populationYear, populationYear)
      assert.equal(feature.properties.populationRelationship, populationYear === year ? 'exact' : 'nearest')
    }
  })

  test('search, counts, tiles, exact identity matching, and no-population capitals use the same tier', async () => {
    const search = await runtime.request('search', { query: 'Roma', year: 47, grain: 'year', offsetMs: 0 })
    assert.equal(search.results.some((result) => result.id === 'settlement:rome'), true)
    assert.equal(search.results.some((result) => result.id === 'landmark:Q220'), false)

    const counts = await runtime.request('counts', { year: 47, zoom: 10, grain: 'year', offsetMs: 0 })
    assert.ok(counts.counts.settlements >= 4)
    assert.equal(counts.counts.landmarks, 1)
    assert.deepEqual(
      await runtime.request('settlement-matches', { system: 'pleiades', values: ['423025', '999999'] }),
      ['423025'],
    )
    const tile = await runtime.request('tile', { layer: 'settlements', year: 47, z: 0, x: 0, y: 0 })
    assert.ok(tile.byteLength > 0)

    const drobak = await runtime.request('feature', { featureId: 'settlement:drobak', year: 1940 })
    assert.equal(drobak.population, null)
    assert.equal(drobak.isCapital, true)
    assert.ok(drobak.credits.some((credit) => credit.id === 'settlement-claims'))
    const drobakScene = await runtime.request('scene', { year: 1940, viewport: WORLD, zoom: 10, layers: ['settlements'] })
    const drobakFeature = drobakScene.layers.settlements.features.find((feature) => feature.id === 'settlement:drobak')
    // A capital shows at every zoom, even with no published size; its size step says so.
    assert.equal(drobakFeature.properties.minZoom, 0)
    assert.equal(drobakFeature.properties.tier, 'place')
    assert.equal(drobak.tier, 'place')
  })

  test('day-grain settlement appearance and disappearance use the sourced boundary instants', async () => {
    const beforeFounding = offsetMsFromUtcParts(1325, 2, 28)
    const foundingDay = offsetMsFromUtcParts(1325, 3, 1)
    const finalDay = offsetMsFromUtcParts(1521, 8, 13)
    const afterDissolution = offsetMsFromUtcParts(1521, 8, 14)
    const sceneAt = (year, offsetMs) => runtime.request('scene', {
      year, offsetMs, grain: 'day', viewport: WORLD, zoom: 10, layers: ['settlements'],
    })
    assert.equal((await sceneAt(1325, beforeFounding)).layers.settlements.features.some((feature) => feature.id === 'settlement:tenochtitlan'), false)
    assert.equal((await sceneAt(1325, foundingDay)).layers.settlements.features.some((feature) => feature.id === 'settlement:tenochtitlan'), true)
    assert.equal((await sceneAt(1521, finalDay)).layers.settlements.features.some((feature) => feature.id === 'settlement:tenochtitlan'), true)
    assert.equal((await sceneAt(1521, afterDissolution)).layers.settlements.features.some((feature) => feature.id === 'settlement:tenochtitlan'), false)

    const search = await runtime.request('search', { query: 'Tenochtitlan', year: 1325, grain: 'day', offsetMs: beforeFounding })
    assert.equal(search.results.some((entry) => entry.id === 'settlement:tenochtitlan'), false)
    const detail = await runtime.request('feature', {
      featureId: 'settlement:tenochtitlan', year: 1521, grain: 'day', offsetMs: afterDissolution,
    })
    assert.equal(detail.time.activeAtYear, false)
    assert.equal(detail.population, null)
  })

  test('one stable Constantinople settlement follows reviewed capital periods into modern Istanbul', async () => {
    const beforeFounding = await runtime.request('scene', {
      year: 329,
      viewport: WORLD,
      zoom: 10,
      layers: ['settlements'],
    })
    assert.equal(
      beforeFounding.layers.settlements.features.some((feature) => feature.id === 'settlement:constantinople'),
      false,
    )

    const transitions = [
      [330, 'Roman Empire'],
      [500, 'Byzantine Empire'],
      [1210, 'Latin Empire'],
      [1300, 'Byzantine Empire'],
      [1500, 'Ottoman Empire'],
    ]
    for (const [year, territory] of transitions) {
      const detail = await runtime.request('feature', { featureId: 'settlement:constantinople', year })
      assert.equal(detail.id, 'settlement:constantinople')
      assert.deepEqual(detail.capitalOf, [territory])
      assert.equal(detail.isCapital, true)
    }

    const medieval = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 1200 })
    assert.equal(medieval.name, 'Constantinople')
    assert.equal(medieval.nameStatus, 'period')
    assert.ok(medieval.names.find((name) => name.name === 'Kōnstantinoupolis').sourceIds.includes('pleiades-4.1'))
    const search = await runtime.request('search', { query: 'Constantinople', year: 1200 })
    assert.equal(search.results.some((result) => result.id === 'settlement:constantinople'), true)

    const modern = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 1940 })
    assert.equal(modern.id, 'settlement:constantinople')
    assert.equal(modern.name, 'Istanbul')
    assert.equal(modern.modernName, 'Istanbul')
    assert.equal(modern.isCapital, false)
    assert.equal(modern.time.activeAtYear, true)
  })
})

test('the exact downloaded sources render no anachronistic settlements and resolve Rome to one canonical id', { skip: !AUTHENTIC_AVAILABLE }, async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-settlement-authentic-'))
  let runtime = null
  context.after(async () => {
    if (runtime) await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertSources(database)
  database.exec('BEGIN IMMEDIATE')
  const summary = await ingestSettlements(database, AUTHENTIC_ASSETS)
  database.exec('COMMIT')
  createWorldAtlasIndexes(database)

  assert.deepEqual(summary.sourceRows, EXPECTED_SETTLEMENT_SOURCE_ROWS)
  assert.equal(summary.settlements, 7_918)
  assert.equal(summary.populationClaims, 10_942)
  assert.equal(summary.naturalEarthMatchedByNearbyName, 299)
  assert.equal(summary.naturalEarthPresentDaySuccessors, 1)

  // Natural Earth writes GEONAMESID -1 for hundreds of unrelated places; none of them join.
  const mostNaturalEarthPlaces = database.prepare(`
    SELECT COUNT(*) AS total FROM settlement_identities
    WHERE system = 'natural-earth-populated-places'
    GROUP BY settlement_id ORDER BY total DESC LIMIT 1
  `).get().total
  assert.ok(mostNaturalEarthPlaces <= 2, String(mostNaturalEarthPlaces))
  assert.equal(database.prepare(`SELECT COUNT(*) AS total FROM settlement_identities WHERE system = 'geonames' AND CAST(value AS INTEGER) <= 0`).get().total, 0)
  const placeNamed = (name) => database.prepare(`
    SELECT DISTINCT s.canonical_key, s.label, s.valid_from, s.valid_to, s.country
    FROM settlements s JOIN settlement_names n ON n.settlement_id = s.id
    WHERE n.name = ? ORDER BY s.canonical_key
  `).all(name).map((row) => ({ ...row }))
  assert.deepEqual(placeNamed('Abbottabad').map((row) => [row.label, row.country, row.valid_from]), [['Abbottabad', 'Pakistan', 2020]])
  assert.deepEqual(placeNamed('Medenine').map((row) => row.label), ['Medenine'])
  assert.deepEqual(placeNamed('Ceuta').map((row) => [row.label, row.country]), [['Ceuta', 'Spain']])
  // The history table's Kyoto and Natural Earth's are one city, from 800 CE to today.
  assert.deepEqual(placeNamed('Kyoto').map((row) => [row.valid_from, row.valid_to, row.country]), [[800, null, 'Japan']])
  assert.deepEqual(placeNamed('Timbuktu').map((row) => [row.label, row.valid_from, row.valid_to]), [['Tombouctou', 1300, null]])
  // Tenochtitlan ended in 1521; Mexico City is the place that succeeds it, apart from it, on
  // the map from the history tables' first observation after 1521 (1524) to today.
  assert.deepEqual(placeNamed('Mexico City').map((row) => [row.canonical_key, row.valid_from, row.valid_to]), [
    ['ne:1159151587', 1524, null],
    ['tenochtitlan', 1325, 1521],
  ])
  const observedYears = (key) => database.prepare(`
    SELECT MIN(p.observation_year) AS first, MAX(p.observation_year) AS last, COUNT(*) AS total
    FROM settlement_population_claims p JOIN settlements s ON s.id = p.settlement_id WHERE s.canonical_key = ?
  `).get(key)
  assert.deepEqual({ ...observedYears('tenochtitlan') }, { first: 1500, last: 1520, total: 2 })
  assert.equal(observedYears('ne:1159151587').first, 1524)
  assert.equal(observedYears('ne:1159151587').last, 2020)
  // Names that one source writes with a trailing "City" or other punctuation join the other's.
  assert.deepEqual(placeNamed('Ho Chi Minh City').map((row) => [row.label, row.valid_from, row.valid_to]), [['Ho Chi Minh', 1850, null]])
  assert.deepEqual(placeNamed("'s-Hertogenbosch").map((row) => [row.label, row.valid_to]), [["s'Hertogenbosch", null]])
  // A state several cities of the tables share is no name to join by: Texas City stays apart
  // from Galveston, whose other name in the tables is "Texas".
  assert.deepEqual(placeNamed('Texas City').map((row) => [row.label, row.valid_from]), [['Texas City', 2020]])
  // Natural Earth's cut-short alternate names and research stations' country qualifiers are
  // not names of the place.
  assert.deepEqual(placeNamed('Ciudad de M'), [])
  assert.deepEqual(placeNamed('Vicecomodoro Marambio Station (Argentina)'), [])
  assert.deepEqual(placeNamed('Vicecomodoro Marambio Station').map((row) => row.label), ['Marambio Base'])
  assert.equal(database.prepare(`
    SELECT s.canonical_key FROM settlement_identities i JOIN settlements s ON s.id = i.settlement_id
    WHERE i.system = 'natural-earth-populated-places' AND i.value = '1159151587'
  `).get().canonical_key, 'tenochtitlan')
  // A research station's country in parentheses is not one of its names.
  assert.deepEqual(placeNamed('Argentina'), [])
  assert.deepEqual(placeNamed('Breslau').map((row) => row.label), ['Wroclaw'])
  assert.equal(database.prepare("SELECT COUNT(*) AS total FROM settlements WHERE canonical_key = 'rome'").get().total, 1)
  assert.equal(database.prepare("SELECT label FROM settlements WHERE canonical_key = 'sao-paulo'").get().label, 'São Paulo')
  assert.equal(database.prepare("SELECT COUNT(*) AS total FROM settlements WHERE canonical_key LIKE 'settlement:%'").get().total, 0)
  assert.equal(database.prepare(`
    SELECT COUNT(*) AS total
    FROM settlement_population_claims p
    JOIN settlements s ON s.id = p.settlement_id
    WHERE s.canonical_key = 'rome' AND p.source_id IN ('chandler', 'modelski-ancient')
  `).get().total > 1, true)
  database.close()

  runtime = new WorldAtlasRuntime(databasePath)
  const scene = await runtime.request('scene', { year: 47, viewport: WORLD, zoom: 10, layers: ['settlements'] })
  const byId = new Map(scene.layers.settlements.features.map((feature) => [feature.id, feature.properties]))
  assert.equal(byId.has('settlement:sao-paulo'), false)
  assert.equal(byId.has('settlement:constantinople'), false)
  assert.deepEqual(
    ['settlement:rome', 'settlement:alexandria', 'settlement:antioch', 'settlement:carthage'].map((id) => byId.get(id)?.population),
    [800_000, 400_000, 270_000, 250_000],
  )
  assert.deepEqual(
    ['settlement:rome', 'settlement:alexandria', 'settlement:antioch', 'settlement:carthage'].map((id) => byId.get(id)?.populationSourceId),
    Array(4).fill('modelski-ancient'),
  )
  assert.equal(byId.get('settlement:antioch')?.name, 'Antiochia')
  const worldView = await runtime.request('scene', { year: 47, viewport: WORLD, zoom: 0, layers: ['settlements'] })
  const worldIds = new Set(worldView.layers.settlements.features.map((feature) => feature.id))
  for (const id of ['settlement:rome', 'settlement:alexandria', 'settlement:antioch', 'settlement:carthage']) {
    assert.equal(worldIds.has(id), true, `${id} must survive the world-view rank threshold at 47 CE`)
  }
  const detail = await runtime.request('feature', { featureId: 'settlement:rome', year: 47 })
  assert.equal(detail.population.sourceId, 'modelski-ancient')
  assert.ok(detail.populationClaims.some((claim) => claim.sourceId === 'chandler'))
  assert.ok(detail.identityClaims.some((identity) => identity.system === 'pleiades' && identity.value === '423025'))
  assert.ok(detail.credits.some((credit) => credit.id === 'wikidata-q220-r2532854751'))
  assert.ok(detail.credits.some((credit) => credit.id === 'wikidata-q2277-r2534497255'))
  assert.match(detail.credits.find((credit) => credit.id === 'wikidata-q220-r2532854751').url, /oldid=2532854751/)
  // Chandler counts Memphis in Egypt in 430 BCE and next in 1975; in 1627 it has no count, so
  // Cairo, counted in 1600 and 1650, is the larger city there.
  const egypt1627 = await runtime.request('scene', { year: 1627, viewport: { west: 30, south: 29, east: 32, north: 31, crossesAntimeridian: false }, zoom: 10, layers: ['settlements'] })
  const egyptian = new Map(egypt1627.layers.settlements.features.map((feature) => [feature.properties.name, feature.properties]))
  assert.ok(egyptian.has('Memphis'))
  assert.equal(egyptian.get('Memphis').population, null)
  assert.equal(egyptian.get('Cairo').population, 175_000)
  assert.equal(egyptian.get('Cairo').populationYear, 1650)
  const tenochtitlan = await runtime.request('feature', { featureId: 'settlement:tenochtitlan', year: 1450 })
  assert.equal(tenochtitlan.name, 'Tenochtitlan')
  assert.equal(tenochtitlan.population.observationYear, 1500)
  assert.equal(tenochtitlan.population.relationship, 'nearest')

  const historicalConstantinople = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 1500 })
  const medievalConstantinople = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 1200 })
  const modernIstanbul = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 1940 })
  const currentIstanbul = await runtime.request('feature', { featureId: 'settlement:constantinople', year: 2020 })
  assert.equal(historicalConstantinople.isCapital, true)
  assert.deepEqual(historicalConstantinople.capitalOf, ['Ottoman Empire'])
  assert.equal(medievalConstantinople.name, 'Constantinople')
  assert.equal(medievalConstantinople.nameStatus, 'period')
  assert.ok(medievalConstantinople.names.some((name) => name.name === 'Constantinople'
    && name.sourceIds.includes('wikidata-q16869-r2523392602')))
  const constantinopleSearch = await runtime.request('search', { query: 'Constantinople', year: 1200 })
  assert.equal(constantinopleSearch.results.some((result) => result.id === 'settlement:constantinople'), true)
  assert.equal(modernIstanbul.name, 'Istanbul')
  assert.equal(modernIstanbul.isCapital, false)
  assert.equal(modernIstanbul.time.activeAtYear, true)
  assert.equal(currentIstanbul.id, modernIstanbul.id)
  assert.equal(currentIstanbul.name, 'Istanbul')
  assert.equal(currentIstanbul.population.sourceId, 'natural-earth-populated-places')
  assert.equal(currentIstanbul.population.value, 11_177_000)
  assert.deepEqual(modernIstanbul.identities.wikidata, ['Q16869', 'Q406'])
  assert.ok(modernIstanbul.identityClaims.find((identity) => identity.system === 'wikidata' && identity.value === 'Q406')
    .sourceIds.includes('natural-earth-populated-places'))
  assert.match(modernIstanbul.links.wikidata, /Q16869$/)

  // Natural Earth's Kyoto joined the history table's: a link saved under its old id opens it.
  const kyoto = await runtime.request('feature', { featureId: 'settlement:ne:1159149967', year: 900 })
  assert.deepEqual([kyoto.id, kyoto.name, kyoto.time.label], ['settlement:ne:1159149967', 'Kyoto', '800 CE – today'])
  // A place Natural Earth records only as it is today reads "Today", never "2020 CE – today".
  const abbottabad = await runtime.request('feature', { featureId: 'settlement:ne:1159128399', year: 2026 })
  assert.deepEqual([abbottabad.name, abbottabad.time.label, abbottabad.location.country], ['Abbottabad', 'Today', 'Pakistan'])
  // Today's name as its records write it most fully.
  const xian = await runtime.request('search', { query: 'Xian', year: 2026 })
  const xianId = xian.results.find((result) => result.id.startsWith('settlement:'))?.id
  assert.equal((await runtime.request('feature', { featureId: xianId, year: 2026 })).modernName, 'Xi\'an')
  // The history table's Madras is Chennai today, on the map and as its modern name.
  const madras = (await runtime.request('search', { query: 'Madras', year: 1800 })).results.find((result) => result.id.startsWith('settlement:'))
  const chennaiToday = await runtime.request('feature', { featureId: madras.id, year: 2026 })
  const madras1800 = await runtime.request('feature', { featureId: madras.id, year: 1800 })
  assert.deepEqual([chennaiToday.name, chennaiToday.modernName, madras1800.name], ['Chennai', 'Chennai', 'Madras'])

  const oslo = await runtime.request('feature', { featureId: 'settlement:oslo', year: 2020 })
  assert.equal(oslo.capitals.length, 1)
  assert.equal(oslo.capitals[0].territoryLabel, 'Norway')
  assert.deepEqual(new Set(oslo.capitals[0].territoryIds), new Set(['Q20', 'NOR']))
  assert.equal(oslo.capitals[0].derivedFromSources, true)
  assert.ok(oslo.capitals[0].sourceIds.includes('oslo-municipality-capital-history'))
  assert.ok(oslo.capitals[0].sourceIds.includes('natural-earth-populated-places'))
  assert.equal(oslo.capitalClaims.length >= 2, true)
  assert.ok(oslo.credits.some((credit) => credit.id === 'oslo-municipality-capital-history'))

  const drobak = await runtime.request('feature', { featureId: 'settlement:drobak', year: 1940 })
  assert.ok(drobak.credits.some((credit) => credit.id === 'wikidata-q995477-r2524940336'))
  assert.ok(drobak.credits.some((credit) => credit.id === 'ssb-drobak-1960'))
  assert.ok(drobak.credits.some((credit) => credit.id === 'snl-drobak-2026-08-24'))
  const norway1940 = await runtime.request('scene', {
    year: 1940,
    viewport: { west: 4, south: 57, east: 13, north: 62, crossesAntimeridian: false },
    zoom: 6,
    layers: ['settlements'],
  })
  const norway1940Ids = new Set(norway1940.layers.settlements.features.map((feature) => feature.id))
  assert.equal(norway1940Ids.has('settlement:oslo'), true)
  assert.equal(norway1940Ids.has('settlement:drobak'), true)

  const modern = await runtime.request('scene', { year: 2020, viewport: WORLD, zoom: 0, layers: ['settlements'] })
  const current = await runtime.request('scene', { year: 2026, viewport: WORLD, zoom: 0, layers: ['settlements'] })
  assert.equal(modern.layers.settlements.features.length, current.layers.settlements.features.length)
  assert.deepEqual(
    new Set(current.layers.settlements.features.map((feature) => feature.id)),
    new Set(modern.layers.settlements.features.map((feature) => feature.id)),
  )
  assert.equal(current.layers.settlements.features.length > 10, true)
  assert.equal(current.layers.settlements.features.every((feature) => feature.properties.populationYear === 2020), true)
  assert.equal(current.layers.settlements.features.every((feature) => feature.properties.populationRelationship === 'nearest'), true)
  const modernEurope = await runtime.request('scene', { year: 2020, viewport: EUROPE, zoom: 4, layers: ['settlements'] })
  const currentEurope = await runtime.request('scene', { year: 2026, viewport: EUROPE, zoom: 4, layers: ['settlements'] })
  assert.equal(currentEurope.layers.settlements.features.length > 20, true)
  assert.deepEqual(
    new Set(currentEurope.layers.settlements.features.map((feature) => feature.id)),
    new Set(modernEurope.layers.settlements.features.map((feature) => feature.id)),
  )
})

function insertSources(database, includeLandmarks = false) {
  const insert = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of SETTLEMENT_SOURCES) {
    insert.run(
      source.id, source.label, source.version, source.sourceUrl, source.licenseId,
      source.licenseUrl, source.attribution, source.retrievedAt, JSON.stringify(source.metadata ?? {}),
    )
  }
  if (includeLandmarks) {
    insert.run(
      'wikidata-landmarks', 'Worldwide landmark places from Wikidata', 'fixture', 'https://www.wikidata.org/',
      'CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Wikidata contributors', '2026-08-24', '{}',
    )
  }
}

function insertPinnedSettlements(database) {
  const rows = [
    [1, 'rome', 'Rome', 12.48278, 41.89306, -752, null, 'Q220', '423025'],
    [2, 'alexandria', 'Alexandria', 29.8925, 31.1975, -330, null, 'Q87', '727070'],
    [3, 'antioch', 'Antioch', 36.18167, 36.20472, -299, 1268, 'Q200441', '658381'],
    [4, 'carthage', 'Carthago', 10.323056, 36.853056, -749, 640, null, '314921'],
    [5, 'delhi', 'Delhi', 77.22897, 28.65381, 1200, 2000, null, null],
    [6, 'suzhou', 'Suzhou', 120.6, 31.3, 1940, 1950, null, null],
    [7, 'luoyang', 'Luoyang', 112.442222, 34.669722, 1, 2000, null, null],
    [8, 'pataliputra', 'Pataliputra', 85.144, 25.611, 1, 100, null, null],
    [9, 'dienne', 'Dienne', -16.350122, 15.033366, 1400, 1500, null, null],
    [10, 'tenochtitlan', 'Tenochtitlan', -99.13138889, 19.435, 1325, 1521, 'Q13695', null],
    [11, 'cuzco', 'Cuzco', -71.972222, -13.525, 1500, 1500, null, null],
    [12, 'sydney', 'Sydney', 151.20732, -33.86785, 1900, 2000, null, null],
    [13, 'drobak', 'Drøbak', 10.62908, 59.66333, 1842, null, 'Q995477', null],
    [14, 'constantinople', 'Istanbul', 28.976018, 41.01224, 330, null, 'Q16869', '520998'],
  ]
  const insertSettlement = database.prepare(`
    INSERT INTO settlements (
      id, canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision,
      wikidata_id, pleiades_id, coordinate_claim_json, validity_claim_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'year', ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of rows) {
    const sourceIds = row[1] === 'carthage' ? ['pleiades-4.1'] : ['wikidata-fixture']
    insertSettlement.run(...row, JSON.stringify({ sourceIds }), JSON.stringify({ sourceIds }))
    insertBounds.run(row[0], row[3], row[3], row[4], row[4])
  }
  database.prepare(`
    UPDATE settlements
    SET validity_precision = 'day',
        valid_from_precision = 'day', valid_from_earliest = 1325, valid_from_latest = 1325,
        valid_from_offset_ms = ${offsetMsFromUtcParts(1325, 3, 1)},
        valid_to_precision = 'day', valid_to_earliest = 1521, valid_to_latest = 1521,
        valid_to_offset_ms = ${offsetMsFromUtcParts(1521, 8, 13)},
        validity_claim_json = '{"sourceIds":["wikidata-q13695-r2518065234"],"sourceStartTime":"+1325-03-01T00:00:00Z","sourceEndTime":"+1521-08-13T00:00:00Z"}'
    WHERE canonical_key = 'tenochtitlan'
  `).run()
  database.prepare("UPDATE settlements SET min_zoom = 1 WHERE canonical_key = 'drobak'").run()

  const insertIdentity = database.prepare('INSERT INTO settlement_identities (settlement_id, system, value, claim_json) VALUES (?, ?, ?, ?)')
  insertIdentity.run(1, 'wikidata', 'Q220', '{"sourceIds":["wikidata-q220-r2532854751"]}')
  insertIdentity.run(1, 'pleiades', '423025', '{"sourceIds":["wikidata-q220-r2532854751"]}')
  insertIdentity.run(1, 'reba-cityid', 'Rome_41.9_12.5', '{"sourceIds":["reba-combine-method"]}')
  insertIdentity.run(4, 'pleiades', '314921', '{"sourceIds":["pleiades-4.1"]}')
  insertIdentity.run(10, 'wikidata', 'Q13695', '{"sourceIds":["wikidata-q13695-r2518065234"]}')
  insertIdentity.run(10, 'reba-cityid', 'Mexico City_19.4_-99.1', '{"sourceIds":["reba-combine-method"]}')
  insertIdentity.run(13, 'wikidata', 'Q995477', '{"sourceIds":["wikidata-q995477-r2534637679"]}')
  insertIdentity.run(14, 'wikidata', 'Q16869', '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  insertIdentity.run(14, 'pleiades', '520998', '{"sourceIds":["wikidata-q16869-r2523392602"]}')

  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, attested_name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (1, 'pleiades', '423025-roma', 'Roma', 'Roma', 'la', 'geographic', -749, 640,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (3, 'settlement-claims', '658381-antiochia', 'Antiochia', 'und', 'geographic', -749, 640,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (3, 'pleiades', '658381-antiocheia', 'Antiocheia', 'grc', 'geographic', -329, 1307,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (14, 'settlement-claims', 'constantinople-historical', 'Constantinople', 'en', 'reviewed settlement phase', 330, 1922,
      '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (14, 'settlement-claims', 'istanbul-successor', 'Istanbul', 'en', 'reviewed successor phase', 1923, NULL,
      '{"sourceIds":["wikidata-q16869-r2523392602","natural-earth-populated-places"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, attested_name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (14, 'pleiades', '520998-konstantinoupolis', 'Kōnstantinoupolis', 'Κωνσταντινούπολις', 'grc', 'geographic', 330, 1453,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (14, 'pleiades', '520998-constantinople-modern', 'Constantinople', 'en', 'geographic', 1700, 2100,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (14, 'pleiades', '520998-istanbul-modern', 'Istanbul', 'en', 'associated_modern', 1700, 2100,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()
  database.prepare(`
    INSERT INTO settlement_names (
      settlement_id, source_id, source_record, name, attested_name, language, name_type, valid_from, valid_to, claim_json
    ) VALUES (4, 'settlement-claims', '314921-carthago', 'Carthago', 'Carthago', 'la', 'geographic', -749, 640,
      '{"sourceIds":["pleiades-4.1"]}')
  `).run()

  const populationRows = [
    [1, 'modelski-ancient', 'Rome', 1, 800_000, -3699, 1000],
    [1, 'chandler', 'Rome', 100, 450_000, -2249, 1975],
    [2, 'modelski-ancient', 'Alexandria', 1, 400_000, -3699, 1000],
    [3, 'modelski-ancient', 'Antioch', 1, 270_000, -3699, 1000],
    [4, 'modelski-ancient', 'Carthage', 100, 250_000, -3699, 1000],
    [5, 'chandler', 'Delhi', 1200, 60_000, 1200, 1975],
    [6, 'chandler', 'Suzhou', 1940, 270_000, 1940, 1950],
    [7, 'modelski-ancient', 'Luoyang', 100, 420_000, -3699, 1000],
    [8, 'modelski-ancient', 'Pataliputra', 1, 100_000, -3699, 1000],
    [9, 'chandler', 'Dienne', 1400, 20_000, 1400, 1500],
    [10, 'chandler', 'Mexico City', 1500, 80_000, 1325, 1521],
    [11, 'chandler', 'Cuzco', 1500, 50_000, 1500, 1500],
    [12, 'chandler', 'Sydney', 1900, 478_000, 1900, 1975],
  ]
  const insertPopulation = database.prepare(`
    INSERT INTO settlement_population_claims (
      id, settlement_id, source_id, source_record, source_city, observation_year, source_year, population, longitude, latitude
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertPeriod = database.prepare(`
    INSERT INTO settlement_rank_periods (
      settlement_id, population_claim_id, source_id, valid_from, valid_to, observation_year, population
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  let populationId = 0
  for (const [settlementId, sourceId, city, year, population, validFrom, validTo] of populationRows) {
    populationId += 1
    const settlement = rows.find((candidate) => candidate[0] === settlementId)
    insertPopulation.run(populationId, settlementId, sourceId, `${populationId}`, city, year, year < 1 ? `BC_${1 - year}` : `AD_${year}`, population, settlement[3], settlement[4])
    insertPeriod.run(settlementId, populationId, sourceId, validFrom, validTo, year, population)
  }

  const insertCapital = database.prepare(`
    INSERT INTO settlement_capital_claims (
      settlement_id, source_id, territory_id, territory_label, scope, valid_from, valid_to, claim_json
    ) VALUES (?, 'settlement-claims', ?, ?, 'state', ?, ?, ?)
  `)
  insertCapital.run(1, 'Q2277', 'Roman Empire', -26, 395, '{"sourceIds":["wikidata-q2277-r2534497255"]}')
  insertCapital.run(13, 'Q99998', 'Drøbak municipality', 1842, 1961, '{"sourceIds":["ssb-drobak"]}')
  insertCapital.run(14, 'Q2277', 'Roman Empire', 330, 395, '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  insertCapital.run(14, 'Q12544', 'Byzantine Empire', 395, 1204, '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  insertCapital.run(14, 'Q178897', 'Latin Empire', 1204, 1261, '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  insertCapital.run(14, 'Q12544', 'Byzantine Empire', 1261, 1453, '{"sourceIds":["wikidata-q16869-r2523392602"]}')
  insertCapital.run(14, 'Q12560', 'Ottoman Empire', 1453, 1922, '{"sourceIds":["wikidata-q16869-r2523392602"]}')

  const insertLandmark = database.prepare(`
    INSERT INTO landmarks (
      id, qid, source_id, label, description, longitude, latitude, valid_from,
      valid_from_precision, valid_from_earliest, valid_from_latest, instance_of_json,
      sitelink_count, source_url, date_metadata_json, capital_of_json, pleiades_id
    ) VALUES (?, ?, 'wikidata-landmarks', ?, ?, ?, ?, ?, 'year', ?, ?, '[]', ?, ?, '{}', '[]', ?)
  `)
  insertLandmark.run(1, 'Q220', 'Rome', 'capital city of Italy', 12.48278, 41.89306, -752, -752, -752, 200, 'https://www.wikidata.org/wiki/Q220', '423025')
  insertLandmark.run(2, 'Q999999', 'Unpromoted Pleiades site', 'archaeological place', 13, 42, -100, -100, -100, 1, 'https://www.wikidata.org/wiki/Q999999', '999999')
  insertLandmark.run(3, 'Q13695', 'Tenochtitlan', 'Mexica capital', -99.13138889, 19.435, 1325, 1325, 1325, 150, 'https://www.wikidata.org/wiki/Q13695', null)
  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)').run(1, 12.48278, 12.48278, 41.89306, 41.89306)
  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)').run(2, 13, 13, 42, 42)
  database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)').run(3, -99.13138889, -99.13138889, 19.435, 19.435)
}
