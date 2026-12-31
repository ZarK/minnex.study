// Tests for spatialRole propagation, offline polygon containment (WorldAtlasQueryEngine.pointRealms
// & WorldAtlasService.pointRealms), normalizeContainerKeys, EntityJourneyService containment
// wiring + graceful degradation, and src/domain/journey.ts payload forwarding.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { mergeCuratedAndPackPlaces } from '../server/atlas/atlas-service.mjs'
import { deriveOpenBibleSpatialRole, parseOpenBibleAncient } from '../server/atlas/bible-geography.mjs'
import {
  assembleEntityJourney,
  createEntityJourneyService,
  normalizeContainerKeys,
  relationMatchesPlace,
} from '../server/atlas/entity-journey.mjs'
import { buildThreeMusketeersPlaceIndex } from '../server/atlas/three-musketeers-places.mjs'
import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { personPlaceRelationsOf } from '../server/corpus/work-names.mjs'
import { WorldAtlasRuntime } from '../server/atlas/world/world-atlas-runtime.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import { historicalLiteratureAdapter } from '../server/corpus/historical-literature-adapter.mjs'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { buildJourney, journeyInputFromEntityJourney } = await import('../src/domain/journey.ts')

function boxPolygon(west, south, east, north) {
  return JSON.stringify({
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  })
}

function buildContainmentTestDatabase(databasePath = ':memory:') {
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('cliopatria', 'Cliopatria', '1.0', 'https://example.invalid/cliopatria', 'CC-BY-4.0', 'https://example.invalid/cc', 'Cliopatria', '2026-01-01', '{}')
  database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('natural-earth-countries', 'Natural Earth', '5.1', 'https://example.invalid/ne', 'Public Domain', 'https://example.invalid/pd', 'Natural Earth', '2026-01-01', '{}')

  const insertTerritory = database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
      territory_type, area_sq_km, wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat, geometry_detail_json, geometry_world_json,
      original_point_count, detail_point_count, world_point_count
    ) VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, 5, 5, 5)
  `)
  const insertTerritoryBounds = database.prepare('INSERT INTO territory_bounds VALUES (?, ?, ?, ?, ?)')

  const territoryFixtures = [
    // Historical 850–1000 realms
    [101, 'Kingdom of Norway', 872, 1397, 'POLITY', 320_000, 'Q20', [4.5, 58.0, 15.0, 66.0]],
    [102, 'Kingdom of England', 927, 1707, 'POLITY', 130_000, 'Q179876', [-6.0, 49.5, 2.0, 55.8]],
    [103, 'Kingdom of Scotland', 843, 1707, 'POLITY', 80_000, 'Q230791', [-7.0, 55.0, -1.5, 59.0]],
    [104, 'Kingdom of Denmark', 800, 1523, 'POLITY', 45_000, 'Q35', [8.0, 54.5, 13.0, 57.8]],
    [105, 'Kingdom of France', 987, 1792, 'POLITY', 550_000, 'Q70972', [-5.0, 42.3, 8.2, 51.1]],
    // Alliance overlapping Norway (must NEVER be returned because territory_type = 'RELATION')
    [106, 'North Sea Alliance', 800, 1100, 'RELATION', 100_000, 'Q999999', [4.0, 54.0, 15.0, 66.0]],
    // Ancient -550..-330 Achaemenid Empire covering both Egypt and Mesopotamia
    [107, 'Achaemenid Empire', -550, -330, 'POLITY', 5_500_000, 'Q389688', [25.0, 22.0, 60.0, 40.0]],
    // Overlapping nesting test at year 1000: 4 concentric polities around Paris to test smallest-first + cap 3
    [108, 'County of Paris', 987, 1050, 'POLITY', 5_000, 'Q11111', [1.5, 48.3, 3.0, 49.3]],
    [109, 'Île-de-France Crown', 987, 1050, 'POLITY', 25_000, 'Q22222', [1.0, 48.0, 3.5, 49.6]],
    [110, 'Western Christendom', 987, 1050, 'POLITY', 2_000_000, 'Q33333', [-10.0, 40.0, 20.0, 58.0]],
    // Modern 2020 territories (including a Cliopatria 2020 USA polygon leaking onto Babylon [44.42, 32.54],
    // which pointRealms must bypass in favor of clean Natural Earth current_countries for year >= 2000).
    [201, 'Norway', 1905, 2024, 'POLITY', 323_802, 'Q20', [4.5, 58.0, 15.0, 66.0]],
    [202, 'United Kingdom', 1922, 2024, 'POLITY', 243_610, 'Q145', [-7.5, 49.5, 2.0, 59.0]],
    [203, 'Denmark', 1920, 2024, 'POLITY', 42_933, 'Q35', [8.0, 54.5, 13.0, 57.8]],
    [204, 'France', 1958, 2024, 'POLITY', 551_695, 'Q142', [-5.0, 42.3, 8.2, 51.1]],
    [205, 'Egypt', 1953, 2024, 'POLITY', 1_001_450, 'Q79', [25.0, 22.0, 35.0, 31.8]],
    [206, 'Iraq', 1932, 2024, 'POLITY', 438_317, 'Q796', [39.0, 29.0, 48.5, 37.5]],
    [207, 'United States of America', 2006, 2023, 'POLITY', 9_875_895, 'Q30', [39.0, 29.0, 48.5, 37.5]],
  ]

  for (const [id, name, from, to, type, area, wikidataId, [west, south, east, north]] of territoryFixtures) {
    const poly = boxPolygon(west, south, east, north)
    insertTerritory.run(id, id, name, from, to, from, to, type, area, wikidataId, west, south, east, north, poly, poly)
    insertTerritoryBounds.run(id, west, east, south, north)
  }

  // Clean Natural Earth sovereign borders used directly by pointRealms for modern years (>= 2000).
  const insertCountry = database.prepare(`
    INSERT INTO current_countries (
      id, source_id, natural_earth_id, name, continent, iso_a3, wikidata_id,
      population_estimate, map_color, label_lon, label_lat,
      min_lon, min_lat, max_lon, max_lat, geometry_json
    ) VALUES (?, 'natural-earth-countries', ?, ?, ?, ?, ?, 1000000, 1, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertCountryBounds = database.prepare('INSERT INTO current_country_bounds VALUES (?, ?, ?, ?, ?)')
  const countryFixtures = [
    [1, 'ISL', 'Iceland', 'Europe', 'Q189', [-24.6, 63.3, -13.4, 66.6]],
    [2, 'NOR', 'Norway', 'Europe', 'Q20', [4.5, 58.0, 15.0, 66.0]],
    [3, 'GBR', 'United Kingdom', 'Europe', 'Q145', [-7.5, 49.5, 2.0, 59.0]],
    [4, 'DNK', 'Denmark', 'Europe', 'Q35', [8.0, 54.5, 13.0, 57.8]],
    [5, 'FRA', 'France', 'Europe', 'Q142', [-5.0, 42.3, 8.2, 51.1]],
    [6, 'EGY', 'Egypt', 'Africa', 'Q79', [25.0, 22.0, 35.0, 31.8]],
    [7, 'IRQ', 'Iraq', 'Asia', 'Q796', [39.0, 29.0, 48.5, 37.5]],
  ]
  for (const [id, neId, name, continent, wikidataId, box] of countryFixtures) {
    const [west, south, east, north] = box
    insertCountry.run(id, neId, name, continent, neId, wikidataId, (west + east) / 2, (south + north) / 2, west, south, east, north, boxPolygon(...box))
    insertCountryBounds.run(id, west, east, south, north)
  }

  createWorldAtlasIndexes(database)
  return database
}

// --- 1. normalizeContainerKeys ---------------------------------------------------------------

test('normalizeContainerKeys strips diacritics, political prefixes/suffixes, parens, and disambiguators', () => {
  assert.deepEqual(normalizeContainerKeys('Kingdom of Norway'), ['norway'])
  assert.deepEqual(normalizeContainerKeys('Old Kingdom of Norway'), ['norway'])
  assert.deepEqual(normalizeContainerKeys('Thirtieth Dynasty of Egypt'), ['egypt'])
  assert.deepEqual(normalizeContainerKeys('Twenty-sixth Dynasty of Egypt'), ['egypt'])
  assert.deepEqual(normalizeContainerKeys('Anglo-Saxon England'), ['england'])
  assert.deepEqual(normalizeContainerKeys('Kingdom of France'), ['france'])
  assert.deepEqual(normalizeContainerKeys('Kingdom of England'), ['england'])
  assert.deepEqual(normalizeContainerKeys('Kingdom of Denmark'), ['denmark'])
  assert.deepEqual(normalizeContainerKeys('Achaemenid Empire'), ['achaemenid'])
  assert.deepEqual(normalizeContainerKeys('Egypt'), ['egypt'])
  assert.deepEqual(normalizeContainerKeys('Norway'), ['norway'])
  assert.deepEqual(normalizeContainerKeys('The Grand Duchy of Lithuania'), ['lithuania'])
  assert.deepEqual(normalizeContainerKeys('Principality of Wales'), ['wales'])
  assert.deepEqual(normalizeContainerKeys('Crown of Castile'), ['castile'])
  assert.deepEqual(normalizeContainerKeys('State of Israel'), ['israel'])
  assert.deepEqual(normalizeContainerKeys('Land of Canaan'), ['canaan'])
  assert.deepEqual(normalizeContainerKeys('Republic of Venice'), ['venice'])
  assert.deepEqual(normalizeContainerKeys('Duchy of Saxony'), ['saxony'])
  assert.deepEqual(normalizeContainerKeys('Roman Empire'), ['roman'])
  assert.deepEqual(normalizeContainerKeys('Roman Republic'), ['roman'])
  assert.deepEqual(normalizeContainerKeys('(British Empire)'), ['british'])
  assert.deepEqual(normalizeContainerKeys('Galilee 1'), ['galilee'])
  // Must not collapse bare generic modifiers like "United Kingdom" -> "united".
  assert.deepEqual(normalizeContainerKeys('United Kingdom'), ['united kingdom'])
  // Diacritics & Nordic/Latin letter folding.
  assert.deepEqual(normalizeContainerKeys('Trøndelag'), ['trondelag'])
  assert.deepEqual(normalizeContainerKeys('Béthune'), ['bethune'])
  assert.deepEqual(normalizeContainerKeys('Götaland'), ['gotaland'])
  assert.deepEqual(normalizeContainerKeys('Égypte'), ['egypte'])
  assert.deepEqual(normalizeContainerKeys('Dänemark'), ['danemark'])
  // Blank / invalid inputs.
  assert.deepEqual(normalizeContainerKeys(''), [])
  assert.deepEqual(normalizeContainerKeys('   '), [])
  assert.deepEqual(normalizeContainerKeys(null), [])
})

// --- 2. spatialRole preservation on Three Musketeers & OpenBible place builders --------------

test('buildThreeMusketeersPlaceIndex preserves valid spatialRole values and ignores unknown ones', () => {
  const parsed = {
    books: [{
      slug: 'c1',
      units: [{
        unit: '1',
        text: 'From Paris in France across Picardy, the Nile, the Baltic, Herdla, and Oddland.',
      }],
    }],
  }
  const claims = [
    { key: 'paris', label: 'Paris', matchNames: ['Paris'], qid: 'Q90', spatialRole: 'site', point: [2.35, 48.85], confidence: 'high' },
    { key: 'france', label: 'France', matchNames: ['France'], qid: 'Q142', spatialRole: 'country', point: [2.0, 46.5], confidence: 'medium' },
    { key: 'picardy', label: 'Picardy', matchNames: ['Picardy'], qid: 'Q125377015', spatialRole: 'region', point: [2.5, 49.7], confidence: 'medium' },
    { key: 'nile', label: 'Nile', matchNames: ['Nile'], qid: 'Q3392', point: [31.2, 30.0], confidence: 'medium' },
    { key: 'baltic', label: 'Baltic', matchNames: ['Baltic'], qid: 'Q545', spatialRole: 'sea', point: [19.0, 58.0], confidence: 'medium' },
    { key: 'herdla', label: 'Herdla', matchNames: ['Herdla'], qid: 'Q991423', spatialRole: 'island', point: [4.95, 60.57], confidence: 'medium' },
    { key: 'oddland', label: 'Oddland', matchNames: ['Oddland'], qid: 'Q1', spatialRole: 'galaxy', point: [10.0, 10.0], confidence: 'low' },
  ]
  const { byKey } = buildThreeMusketeersPlaceIndex(parsed, historicalLiteratureAdapter, 'test-work', 'test-ed', claims)

  assert.equal(byKey.get('paris').spatialRole, 'site')
  assert.equal(byKey.get('france').spatialRole, 'country')
  assert.equal(byKey.get('france').qid, 'Q142')
  assert.equal(byKey.get('picardy').spatialRole, 'region')
  assert.equal(byKey.get('nile').spatialRole, 'river')
  assert.equal(byKey.get('baltic').spatialRole, 'sea')
  assert.equal(byKey.get('herdla').spatialRole, 'island')
  assert.equal(byKey.get('oddland').spatialRole, undefined)
})

test('deriveOpenBibleSpatialRole and parseOpenBibleAncient map OpenBible types and precision cleanly', () => {
  assert.equal(deriveOpenBibleSpatialRole(['country'], { kind: 'approximate' }), 'country')
  assert.equal(deriveOpenBibleSpatialRole(['nation'], { kind: 'approximate' }), 'country')
  assert.equal(deriveOpenBibleSpatialRole(['empire'], { kind: 'approximate' }), 'country')
  assert.equal(deriveOpenBibleSpatialRole(['region'], { kind: 'approximate' }), 'region')
  assert.equal(deriveOpenBibleSpatialRole(['province'], { kind: 'approximate' }), 'region')
  assert.equal(deriveOpenBibleSpatialRole(['wilderness'], { kind: 'approximate' }), 'region')
  assert.equal(deriveOpenBibleSpatialRole(['mountain'], { kind: 'point' }), 'region')
  assert.equal(deriveOpenBibleSpatialRole(['river'], { kind: 'approximate' }), 'river')
  assert.equal(deriveOpenBibleSpatialRole(['wadi'], { kind: 'approximate' }), 'river')
  assert.equal(deriveOpenBibleSpatialRole(['sea'], { kind: 'approximate' }), 'sea')
  assert.equal(deriveOpenBibleSpatialRole(['lake'], { kind: 'approximate' }), 'sea')
  assert.equal(deriveOpenBibleSpatialRole(['island'], { kind: 'approximate' }), 'island')
  assert.equal(deriveOpenBibleSpatialRole(['settlement', 'region'], { kind: 'point' }), 'site')
  assert.equal(deriveOpenBibleSpatialRole([], { kind: 'point' }), 'site')
  assert.equal(deriveOpenBibleSpatialRole([], { kind: 'approximate' }), 'region')
  assert.equal(deriveOpenBibleSpatialRole([], null), undefined)

  const lines = [
    JSON.stringify({
      id: 'a-egypt',
      friendly_id: 'Egypt',
      types: ['country'],
      verses: [{ osis: 'Gen.12.10', readable: 'Gen 12:10' }],
      identifications: [{ id: 'm1', score: { vote_total: 500 }, resolutions: [{ lonlat: '31.3,30.1', lonlat_type: 'representative point' }] }],
    }),
    JSON.stringify({
      id: 'a-galilee',
      friendly_id: 'Galilee',
      types: ['region'],
      verses: [{ osis: 'Mark.1.14', readable: 'Mark 1:14' }],
      identifications: [{ id: 'm2', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.5,32.8', lonlat_type: 'representative point' }] }],
    }),
    JSON.stringify({
      id: 'a-nazareth',
      friendly_id: 'Nazareth',
      types: ['settlement'],
      verses: [{ osis: 'Mark.1.9', readable: 'Mark 1:9' }],
      identifications: [{ id: 'm3', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.3,32.7', lonlat_type: 'point' }] }],
    }),
    JSON.stringify({
      id: 'a-jordan',
      friendly_id: 'Jordan',
      types: ['river'],
      verses: [{ osis: 'Mark.1.9', readable: 'Mark 1:9' }],
      identifications: [{ id: 'm4', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.55,32.1', lonlat_type: 'representative point' }] }],
    }),
  ].join('\n')

  const places = parseOpenBibleAncient(lines)
  const byLabel = new Map(places.map((p) => [p.label, p]))
  assert.equal(byLabel.get('Egypt').spatialRole, 'country')
  assert.equal(byLabel.get('Galilee').spatialRole, 'region')
  assert.equal(byLabel.get('Nazareth').spatialRole, 'site')
  assert.equal(byLabel.get('Jordan').spatialRole, 'river')
})

// --- 3. WorldAtlasQueryEngine.pointRealms + WorldAtlasRuntime + WorldAtlasService ------------

test('WorldAtlasQueryEngine.pointRealms returns smallest-to-largest realms per year, skips RELATION, falls back to current_countries, and stays fast', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-point-realms-'))
  const databasePath = join(tempDir, 'atlas.sqlite')
  let runtime = null
  try {
    const db = buildContainmentTestDatabase(databasePath)
    db.close()

    const engine = new WorldAtlasQueryEngine(databasePath)
    try {
      const results = engine.pointRealms({
        years: [950, 2020],
        points: [
          [6.0, 60.3],      // Hordaland (Norway)
          [-1.08, 53.95],   // York (Kingdom of England in 950, United Kingdom in 2020)
          [9.2, 55.63],     // Jutland (Kingdom of Denmark / Denmark)
          [-21.92, 64.56],  // Borg (Iceland via current_countries fallback in 2020)
          [-40.0, 30.0],    // Mid-Atlantic (no containing territory)
        ],
      })

      assert.equal(results.length, 5)
      // Hordaland: Kingdom of Norway (950 from territories) + Norway (2020 from current_countries), NEVER the RELATION alliance!
      assert.deepEqual(
        results[0].realms.map((r) => [r.id, r.name, r.wikidata, r.year]),
        [
          ['territory:101', 'Kingdom of Norway', 'Q20', 950],
          ['country:NOR', 'Norway', 'Q20', 2020],
        ],
      )
      // York: both Kingdom of England (950) and United Kingdom (2020)
      assert.deepEqual(
        results[1].realms.map((r) => [r.name, r.wikidata, r.year]),
        [
          ['Kingdom of England', 'Q179876', 950],
          ['United Kingdom', 'Q145', 2020],
        ],
      )
      // Jutland: Kingdom of Denmark (950) + Denmark (2020)
      assert.deepEqual(
        results[2].realms.map((r) => r.name),
        ['Kingdom of Denmark', 'Denmark'],
      )
      // Borg in Iceland: resolved directly from current_countries for 2020
      assert.deepEqual(
        results[3].realms.map((r) => [r.id, r.name, r.wikidata, r.year]),
        [['country:ISL', 'Iceland', 'Q189', 2020]],
      )
      // Open ocean: empty realms
      assert.deepEqual(results[4].realms, [])

      // Fix 2 regression: Babylon [44.42, 32.54] across [-337, 2020] returns historical Achaemenid Empire
      // plus clean Natural Earth Iraq (Q796) — ZERO Cliopatria 2020 United States of America / Q30 leak!
      const babylon = engine.pointRealms({ years: [-337, 2020], points: [[44.42, 32.54]] })
      assert.equal(babylon.length, 1)
      assert.deepEqual(
        babylon[0].realms.map((r) => [r.id, r.name, r.wikidata, r.year]),
        [
          ['territory:107', 'Achaemenid Empire', 'Q389688', -337],
          ['country:IRQ', 'Iraq', 'Q796', 2020],
        ],
      )
      assert.equal(
        babylon[0].realms.some((r) => r.wikidata === 'Q30' || /united states/i.test(r.name)),
        false,
        'Babylon 2020 must never include United States of America / Q30',
      )

      // Smallest-to-largest sorting and cap at 3 per year (4 concentric territories at Paris in 1000).
      const nested = engine.pointRealms({ years: [1000], points: [[2.35, 48.85]] })
      assert.deepEqual(
        nested[0].realms.map((r) => r.name),
        ['County of Paris', 'Île-de-France Crown', 'Kingdom of France'],
      )

      // Performance benchmark: 60 unique points across 2 years must complete well under 50 ms.
      const sixtyPoints = Array.from({ length: 60 }, (_, idx) => [
        5.0 + (idx % 10) * 0.6,
        58.5 + Math.floor(idx / 10) * 0.9,
      ])
      const started = performance.now()
      const batch = engine.pointRealms({ years: [950, 2020], points: sixtyPoints })
      const elapsedMs = performance.now() - started
      assert.equal(batch.length, 60)
      assert.ok(batch.every((entry) => entry.realms.length === 2))
      assert.ok(elapsedMs < 50, `60-point batch took ${elapsedMs.toFixed(2)} ms, expected < 50 ms`)
    } finally {
      engine.close()
    }

    // Worker-thread dispatch via WorldAtlasRuntime ('point-realms').
    runtime = new WorldAtlasRuntime(databasePath)
    const workerResults = await runtime.request('point-realms', {
      years: [1625, 2020],
      points: [[2.35, 48.85], [-0.13, 51.51]],
    })
    assert.deepEqual(workerResults[0].realms.map((r) => r.name), ['Kingdom of France', 'France'])
    assert.deepEqual(workerResults[1].realms.map((r) => r.name), ['Kingdom of England', 'United Kingdom'])

    // When current_countries is absent/empty, pointRealms falls back to territories for year >= 2000.
    const fallbackDbPath = join(tempDir, 'atlas-no-countries.sqlite')
    const fallbackDb = buildContainmentTestDatabase(fallbackDbPath)
    fallbackDb.exec('DELETE FROM current_countries; DELETE FROM current_country_bounds;')
    fallbackDb.close()
    const fallbackEngine = new WorldAtlasQueryEngine(fallbackDbPath)
    try {
      const fallbackResults = fallbackEngine.pointRealms({ years: [2020], points: [[6.0, 60.3]] })
      assert.deepEqual(
        fallbackResults[0].realms.map((r) => [r.id, r.name, r.wikidata, r.year]),
        [['territory:201', 'Norway', 'Q20', 2020]],
      )
    } finally {
      fallbackEngine.close()
    }
  } finally {
    if (runtime) await runtime.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('WorldAtlasService.pointRealms gracefully returns [] when world-history-atlas is not installed or unavailable', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-was-uninstalled-'))
  try {
    const uninstalledStore = {
      async requireServableState() {
        const err = new Error('not installed')
        err.resourceFailure = { code: 'not-installed', message: 'not installed' }
        throw err
      },
      async readActiveManifest() {
        return null
      },
    }
    const service = new WorldAtlasService(uninstalledStore, tempDir)
    const result = await service.pointRealms({ years: [950, 2020], points: [[6.0, 60.3]] })
    assert.deepEqual(result, [])
    // Empty points array returns immediately too.
    assert.deepEqual(await service.pointRealms({ years: [2020], points: [] }), [])
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

// --- 4. EntityJourneyService containment wiring, isolation & graceful fallback ---------------

test('createEntityJourneyService attaches spatialRole and containerKeys via worldAtlasService.pointRealms and forwards through src/domain/journey.ts', async () => {
  const recordedCalls = []

  const NORWAY = { id: 'egils-saga:place:norway', kind: 'place', label: 'Norway', spatialRole: 'country', qid: 'Q20', geometry: { kind: 'approximate', coordinates: [8.46, 60.47] } }
  const HORDALAND = { id: 'egils-saga:place:hordaland', kind: 'place', label: 'Hordaland', spatialRole: 'region', qid: 'Q50625', geometry: { kind: 'approximate', coordinates: [6.0, 60.3] } }
  const DENMARK = { id: 'egils-saga:place:denmark', kind: 'place', label: 'Denmark', spatialRole: 'country', qid: 'Q35', geometry: { kind: 'approximate', coordinates: [10.0, 56.0] } }
  const JUTLAND = { id: 'egils-saga:place:jutland', kind: 'place', label: 'Jutland', spatialRole: 'region', qid: 'Q25389', geometry: { kind: 'approximate', coordinates: [9.2, 55.63] } }
  const ENGLAND = { id: 'egils-saga:place:england', kind: 'place', label: 'England', spatialRole: 'country', qid: 'Q179876', geometry: { kind: 'approximate', coordinates: [-1.0, 53.0] } }
  const YORK = { id: 'egils-saga:place:york', kind: 'place', label: 'York', spatialRole: 'site', qid: 'Q42462', geometry: { kind: 'point', coordinates: [-1.08, 53.95] } }
  const EDINBURGH = { id: 'egils-saga:place:edinburgh', kind: 'place', label: 'Edinburgh', spatialRole: 'site', qid: 'Q23436', geometry: { kind: 'point', coordinates: [-3.19, 55.95] } }
  const BORG = { id: 'egils-saga:place:borg', kind: 'place', label: 'Borg', spatialRole: 'site', qid: 'Q648234', geometry: { kind: 'point', coordinates: [-21.92, 64.56] } }
  const ICELAND = { id: 'egils-saga:place:iceland', kind: 'place', label: 'Iceland', spatialRole: 'country', qid: 'Q189', geometry: { kind: 'approximate', coordinates: [-19.0, 65.0] } }

  const realmsLookup = new Map([
    ['8.460000,60.470000', [{ id: 'territory:101', name: 'Kingdom of Norway', wikidata: 'Q20', year: 850 }, { id: 'territory:201', name: 'Norway', wikidata: 'Q20', year: 2020 }]],
    ['6.000000,60.300000', [{ id: 'territory:101', name: 'Kingdom of Norway', wikidata: 'Q20', year: 850 }, { id: 'territory:201', name: 'Norway', wikidata: 'Q20', year: 2020 }]],
    ['10.000000,56.000000', [{ id: 'territory:104', name: 'Kingdom of Denmark', wikidata: 'Q35', year: 850 }, { id: 'territory:203', name: 'Denmark', wikidata: 'Q35', year: 2020 }]],
    ['9.200000,55.630000', [{ id: 'territory:104', name: 'Kingdom of Denmark', wikidata: 'Q35', year: 850 }, { id: 'territory:203', name: 'Denmark', wikidata: 'Q35', year: 2020 }]],
    ['-1.000000,53.000000', [{ id: 'territory:102', name: 'Kingdom of England', wikidata: 'Q179876', year: 850 }, { id: 'territory:202', name: 'United Kingdom', wikidata: 'Q145', year: 2020 }]],
    ['-1.080000,53.950000', [{ id: 'territory:102', name: 'Kingdom of England', wikidata: 'Q179876', year: 850 }, { id: 'territory:202', name: 'United Kingdom', wikidata: 'Q145', year: 2020 }]],
    ['-3.190000,55.950000', [{ id: 'territory:103', name: 'Kingdom of Scotland', wikidata: 'Q230791', year: 850 }, { id: 'territory:202', name: 'United Kingdom', wikidata: 'Q145', year: 2020 }]],
    ['-21.920000,64.560000', [{ id: 'country:ISL', name: 'Iceland', wikidata: 'Q189', year: 2020 }]],
    ['-19.000000,65.000000', [{ id: 'country:ISL', name: 'Iceland', wikidata: 'Q189', year: 2020 }]],
  ])

  const unitSpecs = [
    ['u1', [BORG], 'Egil dwelt at Borg.'],
    ['u2', [NORWAY], 'Egil sailed to Norway.'],
    ['u3', [HORDALAND], 'Egil landed in Hordaland.'],
    ['u4', [DENMARK], 'Egil raided in Denmark.'],
    ['u5', [JUTLAND], 'Egil marched across Jutland.'],
    ['u6', [ENGLAND], 'Egil sailed to England.'],
    ['u7', [YORK], 'Egil arrived in York.'],
    ['u8', [EDINBURGH], 'Egil rode to Edinburgh.'],
    ['u9', [ICELAND], 'Egil returned to Iceland.'],
  ]
  const placesByUnit = new Map(unitSpecs.map(([addr, list]) => [addr, list]))
  const textByUnit = new Map(unitSpecs.map(([addr, , text]) => [addr, text]))

  const service = createEntityJourneyService({
    graphService: {
      async entityPassages() {
        return {
          entity: { id: 'egils-saga:person:egil', label: 'Egil', kind: 'person', corpusId: 'saga-test', workId: 'egils-saga' },
          references: unitSpecs.map(([address]) => ({ address, displayAddress: address })),
          datedEvents: [],
        }
      },
    },
    atlasService: {
      async placesForReference(_corpus, address) { return placesByUnit.get(address) ?? [] },
      async placesForEntity() { return [] },
    },
    corpusService: {
      async listCorpora() { return [{ id: 'saga-test', editions: [{ id: 'ed1', workId: 'egils-saga', language: 'en', installed: true }] }] },
      async setting() { return { setting: { startYear: 850, endYear: 1000, place: null, name: null, subject: '850–1000' } } },
      async passage(_c, _eds, address) {
        return { editions: [{ editionId: 'ed1', units: [{ address, text: textByUnit.get(address) ?? '', entities: [] }] }] }
      },
    },
    lineageService: { async bookPerson() { return null } },
    resourceStore: null,
    worldAtlasService: {
      async pointRealms({ years, points }) {
        recordedCalls.push({ years, points })
        return points.map((pt) => {
          const key = `${pt[0].toFixed(6)},${pt[1].toFixed(6)}`
          return { point: pt, realms: realmsLookup.get(key) ?? [] }
        })
      },
    },
    bibleRelationsPath: null,
  })

  const payload = await service.entityJourney('egils-saga:person:egil')
  assert.ok(payload)
  assert.equal(recordedCalls.length, 1)
  assert.deepEqual(recordedCalls[0].years, [850, 1000, 2020])
  assert.equal(recordedCalls[0].points.length, 9)

  const placeByKey = new Map(payload.stops.map((stop) => [stop.places[0].key, stop.places[0]]))

  // spatialRole propagates on every stop place.
  assert.equal(placeByKey.get('norway').spatialRole, 'country')
  assert.equal(placeByKey.get('hordaland').spatialRole, 'region')
  assert.equal(placeByKey.get('york').spatialRole, 'site')

  // Containment intersections: Hordaland ⊂ Norway, Jutland ⊂ Denmark, York ⊂ England, Borg ⊂ Iceland.
  const intersects = (a, b) => (a.containerKeys ?? []).some((key) => (b.containerKeys ?? []).includes(key))
  assert.equal(intersects(placeByKey.get('hordaland'), placeByKey.get('norway')), true)
  assert.equal(intersects(placeByKey.get('jutland'), placeByKey.get('denmark')), true)
  assert.equal(intersects(placeByKey.get('york'), placeByKey.get('england')), true)
  assert.equal(intersects(placeByKey.get('borg'), placeByKey.get('iceland')), true)

  // Hordaland includes both parent country ("norway", "territory:101") and its own normalized name ("hordaland").
  assert.ok(placeByKey.get('hordaland').containerKeys.includes('norway'))
  assert.ok(placeByKey.get('hordaland').containerKeys.includes('territory:101'))
  assert.ok(placeByKey.get('hordaland').containerKeys.includes('hordaland'))
  assert.ok(placeByKey.get('hordaland').containerKeys.includes('wikidata:Q50625'))

  // England (country) MUST NOT carry "united kingdom" or Q145, so Edinburgh (Scotland, UK) never falsely matches England!
  assert.ok(placeByKey.get('england').containerKeys.includes('england'))
  assert.ok(placeByKey.get('england').containerKeys.includes('territory:102'))
  assert.equal(placeByKey.get('england').containerKeys.includes('united kingdom'), false)
  assert.equal(intersects(placeByKey.get('edinburgh'), placeByKey.get('england')), false)

  // Forward through src/domain/journey.ts -> journeyInputFromEntityJourney -> buildJourney.
  const journeyInput = journeyInputFromEntityJourney('egils-saga:person:egil', payload)
  const view = buildJourney(journeyInput)
  const hordalandStop = view.stops.find((stop) => stop.place?.id === HORDALAND.id)
  assert.ok(hordalandStop)
  assert.equal(hordalandStop.place.spatialRole, 'region')
  assert.ok(hordalandStop.place.containerKeys?.includes('norway'))
  const yorkStop = view.stops.find((stop) => stop.place?.id === YORK.id)
  assert.ok(yorkStop)
  assert.equal(yorkStop.place.spatialRole, 'site')
  assert.ok(yorkStop.place.containerKeys?.includes('england'))
})

test('country containment never leaks overarching empire keys across sibling countries (Egypt vs Babylon in Achaemenid Empire)', () => {
  const EGYPT = { id: 'ep:place:egypt', kind: 'place', label: 'Egypt', spatialRole: 'country', qid: 'Q79', geometry: { kind: 'approximate', coordinates: [29.0, 27.0] } }
  const SAIS = { id: 'ep:place:sais', kind: 'place', label: 'Sais', spatialRole: 'site', qid: 'Q381038', geometry: { kind: 'point', coordinates: [30.77, 30.96] } }
  const BABYLON = { id: 'ep:place:babylon', kind: 'place', label: 'Babylon', spatialRole: 'site', qid: 'Q5684', geometry: { kind: 'point', coordinates: [44.42, 32.54] } }

  const realmsByPointKey = new Map([
    ['29.000000,27.000000', [
      { id: 'territory:107', name: 'Achaemenid Empire', wikidata: 'Q389688', year: -527 },
      { id: 'territory:205', name: 'Egypt', wikidata: 'Q79', year: 2020 },
    ]],
    ['30.770000,30.960000', [
      { id: 'territory:107', name: 'Achaemenid Empire', wikidata: 'Q389688', year: -527 },
      { id: 'territory:205', name: 'Egypt', wikidata: 'Q79', year: 2020 },
    ]],
    ['44.420000,32.540000', [
      { id: 'territory:107', name: 'Achaemenid Empire', wikidata: 'Q389688', year: -527 },
      { id: 'territory:206', name: 'Iraq', wikidata: 'Q796', year: 2020 },
    ]],
  ])

  const payload = assembleEntityJourney({
    entity: { id: 'ep:person:phanes', label: 'Phanes', kind: 'person', corpusId: 'historical-literature', workId: 'ep' },
    references: [
      { address: 'b1/u1', displayAddress: '1' },
      { address: 'b1/u2', displayAddress: '2' },
      { address: 'b1/u3', displayAddress: '3' },
    ],
    placesByAddress: new Map([['b1/u1', [SAIS]], ['b1/u2', [EGYPT]], ['b1/u3', [BABYLON]]]),
    unitsByAddress: new Map([
      ['b1/u1', { text: 'Phanes dwelt in Sais.', spans: [] }],
      ['b1/u2', { text: 'Phanes left Egypt.', spans: [] }],
      ['b1/u3', { text: 'Phanes arrived in Babylon.', spans: [] }],
    ]),
    realmsByPointKey,
  })

  const sais = payload.stops[0].places[0]
  const egypt = payload.stops[1].places[0]
  const babylon = payload.stops[2].places[0]
  const intersects = (a, b) => (a.containerKeys ?? []).some((key) => (b.containerKeys ?? []).includes(key))

  assert.equal(intersects(sais, egypt), true, 'Sais is inside Egypt')
  assert.equal(egypt.containerKeys.includes('achaemenid'), false, 'Egypt must not inherit overarching Achaemenid Empire key')
  assert.equal(intersects(babylon, egypt), false, 'Babylon must never be considered inside Egypt')
})

test('assembleEntityJourney recovers spatialRole and QID from namePackPlacesByKey when atlasService strips extra fields', () => {
  const strippedFrance = { id: 'tm:place:france', kind: 'place', label: 'France', geometry: { kind: 'approximate', coordinates: [2.0, 46.5] } }
  const namePackPlacesByKey = new Map([
    ['france', { key: 'france', label: 'France', spatialRole: 'country', qid: 'Q142' }],
  ])

  const payload = assembleEntityJourney({
    entity: { id: 'tm:person:dartagnan', label: 'd’Artagnan', kind: 'person', corpusId: 'historical-literature', workId: 'tm' },
    references: [{ address: 'c1/u1', displayAddress: '1' }],
    placesByAddress: new Map([['c1/u1', [strippedFrance]]]),
    unitsByAddress: new Map([['c1/u1', { text: 'd’Artagnan travelled through France.', spans: [] }]]),
    namePackPlacesByKey,
  })

  assert.equal(payload.stops[0].places[0].spatialRole, 'country')
  assert.deepEqual(payload.stops[0].places[0].containerKeys, ['france', 'wikidata:Q142'])
})

test('createEntityJourneyService survives gracefully when worldAtlasService is omitted or throws', async () => {
  const PARIS = { id: 'tm:place:paris', kind: 'place', label: 'Paris', spatialRole: 'site', geometry: { kind: 'point', coordinates: [2.35, 48.85] } }
  const FRANCE = { id: 'tm:place:france', kind: 'place', label: 'France', spatialRole: 'country', qid: 'Q142', geometry: { kind: 'approximate', coordinates: [2.0, 46.5] } }

  const makeService = (worldAtlasService) => createEntityJourneyService({
    graphService: {
      async entityPassages() {
        return {
          entity: { id: 'tm:person:dartagnan', label: 'd’Artagnan', kind: 'person', corpusId: 'test', workId: 'tm' },
          references: [
            { address: 'u1', displayAddress: 'u1' },
            { address: 'u2', displayAddress: 'u2' },
          ],
          datedEvents: [],
        }
      },
    },
    atlasService: {
      async placesForReference(_c, address) { return address === 'u1' ? [PARIS] : [FRANCE] },
      async placesForEntity() { return [] },
    },
    corpusService: {
      async listCorpora() { return [{ id: 'test', editions: [{ id: 'ed', workId: 'tm', language: 'en', installed: true }] }] },
      async setting() { return { setting: { startYear: 1625, endYear: 1628, place: null, name: null, subject: '1625–1628' } } },
      async passage(_c, _eds, address) {
        const text = address === 'u1' ? 'd’Artagnan arrived in Paris.' : 'd’Artagnan rode through France.'
        return { editions: [{ editionId: 'ed', units: [{ address, text, entities: [] }] }] }
      },
    },
    lineageService: { async bookPerson() { return null } },
    resourceStore: null,
    worldAtlasService,
    bibleRelationsPath: null,
  })

  // Case 1: worldAtlasService omitted
  const omittedJourney = await makeService(undefined).entityJourney('tm:person:dartagnan')
  assert.equal(omittedJourney.stops.length, 2)
  assert.equal(omittedJourney.stops[0].places[0].spatialRole, 'site')
  assert.equal(omittedJourney.stops[0].places[0].containerKeys, undefined)
  assert.equal(omittedJourney.stops[1].places[0].spatialRole, 'country')
  assert.deepEqual(omittedJourney.stops[1].places[0].containerKeys, ['france', 'wikidata:Q142'])

  // Case 2: worldAtlasService.pointRealms rejects/throws
  const throwingJourney = await makeService({
    async pointRealms() {
      throw new Error('WORLD_ATLAS_UNAVAILABLE')
    },
  }).entityJourney('tm:person:dartagnan')
  assert.equal(throwingJourney.stops.length, 2)
  assert.equal(throwingJourney.stops[0].places[0].spatialRole, 'site')
  assert.equal(throwingJourney.stops[1].places[0].spatialRole, 'country')
  assert.deepEqual(throwingJourney.stops[1].places[0].containerKeys, ['france', 'wikidata:Q142'])
})

// --- 5. Bug 1: Curated books + promoted v3 P10 name packs & diacritic/QID relation matching --

test('chaptered-prose parseEdition attaches namePack even when edition.annotate runs', () => {
  let annotateCalled = false
  const adapter = buildChapteredProseAdapter({
    corpusId: 'test-prose',
    label: 'Test prose',
    works: [{
      id: 'annotated-novel',
      title: 'Annotated Novel',
      authors: ['Test Author'],
      originalLanguage: 'eng',
      editions: [{
        id: 'curated-ed',
        resourceId: 'annotated-novel',
        label: 'Curated edition',
        language: 'eng',
        format: 'gutenberg-text',
        textAssetId: 'text',
        assetIds: ['text'],
        sections: [
          { pattern: /^CHAPTER (\d+)\.$/u, path: (m) => `c${Number(m[1])}`, title: (m) => `Chapter ${Number(m[1])}` },
        ],
        spinePaths: ['c1'],
        annotate(parsed) {
          annotateCalled = true
          return { ...parsed, entities: [{ key: 'd-artagnan', label: 'd’Artagnan', kind: 'person', attestations: [{ book: 'c1', unit: '1' }], ambiguous: false }] }
        },
      }],
    }],
  })

  const pack = {
    format: 'minnex.work-names/3',
    workId: 'annotated-novel',
    editionId: 'curated-ed',
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'gemma-4-31b-it', via: 'test' },
    builtAt: '2026-12-27',
    setting: { startYear: 1625, endYear: 1628 },
    data: [{ id: 'wikidata', version: '2026', rights: 'CC0', attribution: 'Wikidata', url: 'https://www.wikidata.org/' }],
    quality: {
      method: 'sampled-chapters',
      chapters: ['c1', 'c2', 'c3'],
      reference: { names: 10, recurring: 5 },
      checkedEntries: 10,
      coverage: 0.95,
      correctness: 0.98,
    },
    counts: { people: 1, places: 2, events: 0, groups: 0, relations: 1 },
    people: [{ key: 'd-artagnan', label: 'd’Artagnan', kind: 'person', matchNames: ['d’Artagnan'], count: 1, confidence: 'high', rule: 'test' }],
    places: [
      { key: 'paris', label: 'Paris', kind: 'place', matchNames: ['Paris'], count: 1, identity: { qid: 'Q90' }, point: { lon: 2.35, lat: 48.85, featureId: 'wikidata:Q90', source: 'wikidata' }, spatialRole: 'site', confidence: 'high', rule: 'test' },
      { key: 'france', label: 'France', kind: 'place', matchNames: ['France'], count: 1, identity: { qid: 'Q142' }, point: { lon: 2.0, lat: 46.5, featureId: 'wikidata:Q142', source: 'wikidata' }, spatialRole: 'country', approximate: true, confidence: 'medium', rule: 'test' },
    ],
    events: [],
    groups: [],
    relations: [{ person: 'd-artagnan', place: 'paris', unit: 'c1/1', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' }],
    removed: [],
  }

  const text = '*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\n\nCHAPTER 1.\n\nd’Artagnan rode to Paris in France.\n\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\n'
  const parsed = adapter.parseEdition([
    { assetId: 'text', bytes: Buffer.from(text, 'utf8') },
    { assetId: 'names', bytes: Buffer.from(JSON.stringify(pack), 'utf8') },
  ], { workId: 'annotated-novel', id: 'curated-ed' })

  assert.equal(annotateCalled, true, 'curated edition.annotate hook still runs')
  assert.equal(parsed.entities[0].key, 'd-artagnan', 'curated reading-pane entities preserved')
  assert.ok(parsed.namePack, 'parsed.namePack is attached alongside edition.annotate')
  assert.equal(parsed.namePack.relations.length, 1)
  assert.equal(parsed.namePack.places.length, 2)
  assert.deepEqual(parsed.namePack.places.find((p) => p.key === 'france').point, [2.0, 46.5])
  assert.equal(parsed.namePack.places.find((p) => p.key === 'france').spatialRole, 'country')
})

test('mergeCuratedAndPackPlaces enriches curated places, appends located pack places without form ambiguity, and powers verified travel', () => {
  const curated = [
    { key: 'paris', label: 'Paris', matchNames: ['Paris'], qid: 'Q90', point: [2.35222, 48.85667], confidence: 'medium' },
    { key: 'bastille', label: 'The Bastille', matchNames: ['Bastille'], qid: 'Q1865480', point: [2.36917, 48.85333], confidence: 'high' },
    { key: 'rue-ferou', label: 'Rue Férou', matchNames: ['Rue Férou'], qid: 'Q3448044', point: [2.33399, 48.8498], confidence: 'high' },
    { key: 'saint-cloud', label: 'Saint-Cloud', matchNames: ['St. Cloud'], qid: 'Q189153', point: [2.21528, 48.84639], confidence: 'medium' },
    { key: 'crevecoeur', label: 'Crèvecœur-le-Grand', matchNames: ['Crèvecoeur'], qid: 'Q748650', point: [2.07806, 49.60833], confidence: 'low' },
    { key: 'isle-of-re', label: 'Isle of Ré', matchNames: ['Isle of Ré'], qid: 'Q292384', point: [-1.41667, 46.2], confidence: 'medium' },
    { key: 'palais-cardinal', label: 'Palais-Cardinal', matchNames: ['Palais-Cardinal'], qid: 'Q329948', point: [2.33694, 48.86333], confidence: 'high' },
  ]
  const packPlaces = [
    { key: 'paris', label: 'Paris', matchNames: ['Paris'], qid: 'Q90', point: [2.35, 48.85], spatialRole: 'site', confidence: 'high' },
    { key: 'rue-férou', label: 'Rue Férou', matchNames: ['Rue Férou'], point: null, spatialRole: 'site', confidence: 'medium' },
    { key: 'st-cloud', label: 'St. Cloud', matchNames: ['St. Cloud'], qid: 'Q189153', point: [2.21, 48.84], spatialRole: 'site', confidence: 'medium' },
    { key: 'crèvecoeur', label: 'Crèvecoeur', matchNames: ['Crèvecoeur'], point: null, spatialRole: 'site', confidence: 'medium' },
    { key: 'isle-of-ré', label: 'Isle of Ré', matchNames: ['Isle of Ré'], qid: 'Q292384', point: [-1.41, 46.2], spatialRole: 'island', approximate: true, confidence: 'medium' },
    { key: 'palais-royal', label: 'Palais-Royal', matchNames: ['Palais-Royal'], qid: 'Q329948', point: [2.336, 48.863], spatialRole: 'site', confidence: 'high' },
    // Located pack-only places that curated omits:
    { key: 'france', label: 'France', matchNames: ['France'], qid: 'Q142', point: [2.0, 46.5], spatialRole: 'country', approximate: true, confidence: 'medium' },
    { key: 'gascony', label: 'Gascony', matchNames: ['Gascony'], qid: 'Q191085', point: [0.5, 43.7], spatialRole: 'region', approximate: true, confidence: 'medium' },
    // Unlocated pack-only inn must NOT be appended:
    { key: 'jolly-miller', label: 'Jolly Miller', matchNames: ['Jolly Miller'], point: null, spatialRole: 'site', confidence: 'medium' },
  ]

  const { claims, packKeysByCuratedKey } = mergeCuratedAndPackPlaces(curated, packPlaces)
  const claimByKey = new Map(claims.map((claim) => [claim.key, claim]))

  // Curated places preserved with curated coords & enriched spatialRole / approximate.
  assert.equal(claimByKey.get('paris').spatialRole, 'site')
  assert.deepEqual(claimByKey.get('paris').point, [2.35222, 48.85667])
  assert.equal(claimByKey.get('bastille').spatialRole, 'site', 'unmatched curated exact building defaults to site')
  assert.equal(claimByKey.get('rue-ferou').spatialRole, 'site')
  assert.equal(claimByKey.get('saint-cloud').spatialRole, 'site')
  assert.equal(claimByKey.get('crevecoeur').spatialRole, 'site')
  assert.equal(claimByKey.get('isle-of-re').spatialRole, 'island')
  assert.equal(claimByKey.get('isle-of-re').approximate, true)
  assert.ok(claimByKey.get('palais-cardinal').matchNames.includes('Palais-Royal'))
  assert.deepEqual(packKeysByCuratedKey.get('rue-ferou'), ['rue-férou'])
  assert.deepEqual(packKeysByCuratedKey.get('saint-cloud'), ['st-cloud'])
  assert.deepEqual(packKeysByCuratedKey.get('palais-cardinal'), ['palais-royal'])

  // Located pack-only places appended; duplicates and unlocated inns omitted.
  assert.equal(claimByKey.get('france').spatialRole, 'country')
  assert.equal(claimByKey.get('gascony').spatialRole, 'region')
  assert.equal(claimByKey.has('st-cloud'), false, 'deduped against curated saint-cloud')
  assert.equal(claimByKey.has('palais-royal'), false, 'deduped by QID against curated palais-cardinal')
  assert.equal(claimByKey.has('jolly-miller'), false, 'unlocated pack place skipped')

  // Build index and verify zero ambiguous-form drops + end-to-end verified travel!
  const parsed = {
    books: [{
      slug: 'c1',
      units: [
        { unit: '1', text: 'd’Artagnan left Gascony in France and rode to Crèvecoeur.' },
        { unit: '2', text: 'He met Athos on Rue Férou and went to St. Cloud and the Palais-Royal.' },
      ],
    }],
  }
  const built = buildThreeMusketeersPlaceIndex(parsed, historicalLiteratureAdapter, 'three-musketeers', 'robson-standard-ebooks', claims)
  for (const [key, packKeys] of packKeysByCuratedKey) {
    const place = built.byKey.get(key)
    if (place) place.packKeys = packKeys
  }

  assert.ok(built.byKey.get('gascony'))
  assert.ok(built.byKey.get('france'))
  assert.ok(built.byKey.get('crevecoeur'))
  assert.ok(built.byKey.get('rue-ferou'))
  assert.ok(built.byKey.get('saint-cloud'))
  assert.ok(built.byKey.get('palais-cardinal'))

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      { person: 'd-artagnan', place: 'gascony', unit: 'c1/1', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'd-artagnan', place: 'crèvecoeur', unit: 'c1/1', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
      { person: 'd-artagnan', place: 'rue-férou', unit: 'c1/2', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'd-artagnan', place: 'st-cloud', unit: 'c1/2', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
      { person: 'd-artagnan', place: 'palais-royal', unit: 'c1/2', role: 'arrived-at', frame: 'current', seq: 3, confidence: 'high' },
    ],
  })

  const u1 = 'historical-literature:prose:three-musketeers/c1/u1'
  const u2 = 'historical-literature:prose:three-musketeers/c1/u2'
  const journey = assembleEntityJourney({
    entity: { id: 'three-musketeers:person:d-artagnan', label: 'd’Artagnan', kind: 'person', corpusId: 'historical-literature', workId: 'three-musketeers' },
    references: [
      { address: u1, displayAddress: 'Chapter 1, paragraph 1' },
      { address: u2, displayAddress: 'Chapter 1, paragraph 2' },
    ],
    placesByAddress: built.index,
    unitsByAddress: new Map([
      [u1, { address: u1, book: 'c1', unit: '1', paratext: false, text: parsed.books[0].units[0].text, spans: [] }],
      [u2, { address: u2, book: 'c1', unit: '2', paratext: false, text: parsed.books[0].units[1].text, spans: [] }],
    ]),
    relationsIndex,
    namePackPlacesByKey: new Map(packPlaces.map((p) => [p.key, p])),
  })

  assert.equal(journey.hasVerifiedTravel, true)
  assert.deepEqual(
    journey.stops.filter((s) => s.presenceTier === 'present').map((s) => [s.places[0].key, s.places[0].spatialRole, s.relationRole]),
    [
      ['gascony', 'region', 'departed-from'],
      ['crevecoeur', 'site', 'arrived-at'],
      ['rue-ferou', 'site', 'located-at'],
      ['saint-cloud', 'site', 'arrived-at'],
      ['palais-cardinal', 'site', 'arrived-at'],
    ],
  )
})

test('relationMatchesPlace handles diacritics, St./Saint, toponym qualifiers, and QID aliases without false positives', () => {
  const packPlaces = new Map([
    ['rue-férou', { key: 'rue-férou', label: 'Rue Férou' }],
    ['crèvecoeur', { key: 'crèvecoeur', label: 'Crèvecoeur' }],
    ['st-germain', { key: 'st-germain', label: 'St. Germain' }],
    ['palais-royal', { key: 'palais-royal', label: 'Palais-Royal', qid: 'Q329948' }],
    ['st-denis', { key: 'st-denis', label: 'St. Denis' }],
  ])

  assert.equal(
    relationMatchesPlace({ place: 'rue-férou' }, { id: 'tm:place:rue-ferou', key: 'rue-ferou', label: 'Rue Férou' }, { namePackPlacesByKey: packPlaces }),
    true,
  )
  assert.equal(
    relationMatchesPlace({ place: 'crèvecoeur' }, { id: 'tm:place:crevecoeur-le-grand', key: 'crevecoeur-le-grand', label: 'Crèvecœur-le-Grand' }, { namePackPlacesByKey: packPlaces }),
    true,
  )
  assert.equal(
    relationMatchesPlace({ place: 'st-germain' }, { id: 'tm:place:saint-germain-en-laye', key: 'saint-germain-en-laye', label: 'Saint-Germain-en-Laye' }, { namePackPlacesByKey: packPlaces }),
    true,
  )
  assert.equal(
    relationMatchesPlace(
      { place: 'palais-royal' },
      { id: 'tm:place:palais-cardinal', key: 'palais-cardinal', label: 'Palais-Cardinal', qid: 'Q329948' },
      { namePackPlacesByKey: packPlaces },
    ),
    true,
  )
  assert.equal(
    relationMatchesPlace({ place: 'st-denis' }, { id: 'tm:place:saint-germain-en-laye', key: 'saint-germain-en-laye', label: 'Saint-Germain-en-Laye' }, { namePackPlacesByKey: packPlaces }),
    false,
  )
})

// --- 6. Wave 8: Era-accurate historical territory positioning & multi-year containment -------

function multiBoxPolygon(boxes) {
  return JSON.stringify({
    type: 'MultiPolygon',
    coordinates: boxes.map(([west, south, east, north]) => [
      [[west, south], [east, south], [east, north], [west, north], [west, south]],
    ]),
  })
}

function buildHistoricalPositionTestDatabase(databasePath = ':memory:') {
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  for (const [id, label] of [
    ['cliopatria', 'Cliopatria'],
    ['natural-earth-countries', 'Natural Earth'],
    ['pleiades', 'Pleiades'],
    ['settlement-claims', 'Settlement Claims'],
  ]) {
    database.prepare(`
      INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
      VALUES (?, ?, '1.0', 'https://example.invalid', 'CC-BY-4.0', 'https://example.invalid/cc', ?, '2026-01-01', '{}')
    `).run(id, label, label)
  }

  const insertTerritory = database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
      territory_type, area_sq_km, wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat, geometry_detail_json, geometry_world_json,
      original_point_count, detail_point_count, world_point_count
    ) VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, 5, 5, 5)
  `)
  const insertTerritoryBounds = database.prepare('INSERT INTO territory_bounds VALUES (?, ?, ?, ?, ?)')

  const addTerritory = (id, name, from, to, type, area, qid, geomJson, [minLon, minLat, maxLon, maxLat]) => {
    insertTerritory.run(id, id, name, from, to, from, to, type, area, qid, minLon, minLat, maxLon, maxLat, geomJson, geomJson)
    insertTerritoryBounds.run(id, minLon, maxLon, minLat, maxLat)
  }

  // Ancient Egypt (-349..-337): Thirtieth Dynasty of Egypt covering Nile + Western Desert
  addTerritory(1, 'Thirtieth Dynasty of Egypt', -349, -337, 'POLITY', 687_000, 'Q386303', boxPolygon(25.0, 23.0, 35.0, 32.0), [25.0, 23.0, 35.0, 32.0])
  // Ancient Persia (-349..-330): Achaemenid Empire matched via realm_other_names ("Persian Empire")
  addTerritory(2, 'Achaemenid Empire', -349, -330, 'POLITY', 4_300_000, 'Q389688', boxPolygon(26.0, 25.0, 72.0, 42.0), [26.0, 25.0, 72.0, 42.0])
  // Ancient Macedonia (-349..-337) matched by QID Q83958 and stem "macedonia"
  addTerritory(3, 'Macedonian Empire', -349, -337, 'POLITY', 57_000, 'Q83958', boxPolygon(20.3, 39.0, 24.5, 41.6), [20.3, 39.0, 24.5, 41.6])
  // Parenthesized union & RELATION must be excluded!
  addTerritory(4, '(Macedonian Empire)', -349, -337, 'POLITY', 20_000, 'Q83958', boxPolygon(20.3, 39.0, 24.5, 41.6), [20.3, 39.0, 24.5, 41.6])
  addTerritory(5, 'Macedonian League', -349, -337, 'RELATION', 10_000, 'Q83958', boxPolygon(21.0, 39.0, 23.0, 41.0), [21.0, 39.0, 23.0, 41.0])
  // Cyrenaica inside Libya at -330..-291 (Step 2 territory/settlement fallback)
  addTerritory(6, 'Cyrenaica', -330, -291, 'POLITY', 31_000, 'Q165198', boxPolygon(19.0, 30.0, 23.5, 33.0), [19.0, 30.0, 23.5, 33.0])
  // Nanda Empire in northern India at -325..-323
  addTerritory(7, 'Nanda Empire', -325, -323, 'POLITY', 1_540_000, 'Q949268', boxPolygon(72.0, 21.0, 90.0, 30.0), [72.0, 21.0, 90.0, 30.0])
  // 1625 Kingdom of France (metropolitan France + tiny overseas colony in Guiana; largest polygon wins!)
  addTerritory(8, 'Kingdom of France', 1622, 1628, 'POLITY', 464_000, 'Q70972', multiBoxPolygon([[-4.5, 43.0, 7.0, 51.0], [-54.0, 2.0, -52.0, 5.0]]), [-54.0, 2.0, 7.0, 51.0])
  // New France in Canada (smaller area, same era — must be rejected by both name and 2,200 km guard!)
  addTerritory(9, 'New France', 1612, 1628, 'POLITY', 18_000, 'Q170604', boxPolygon(-72.0, 44.0, -68.0, 47.0), [-72.0, 44.0, -68.0, 47.0])
  // Distant colony bearing the same QID Q142 in Canada — 2,200 km geographic sanity guard must reject it!
  addTerritory(10, 'France', 1622, 1628, 'POLITY', 5_000, 'Q142', boxPolygon(-71.0, 45.0, -70.0, 46.0), [-71.0, 45.0, -70.0, 46.0])
  // Roman Empire (visual center [14.5, 38.0] lies > 250 km from Rome [12.48, 41.89], verifying
  // remote-center capital shift)
  addTerritory(11, 'Roman Empire', -27, 395, 'POLITY', 5_000_000, 'Q2277', boxPolygon(-9.0, 24.0, 38.0, 52.0), [-9.0, 24.0, 38.0, 52.0])
  // Medieval Northern Europe (950): Old Kingdom of Norway, Kingdom of England (visual center [-1.75, 52.75])
  addTerritory(12, 'Old Kingdom of Norway', 947, 969, 'POLITY', 282_000, 'Q20', boxPolygon(5.0, 58.0, 14.0, 64.0), [5.0, 58.0, 14.0, 64.0])
  addTerritory(13, 'Kingdom of England', 947, 969, 'POLITY', 124_000, 'Q179876', boxPolygon(-5.0, 50.0, 1.5, 55.5), [-5.0, 50.0, 1.5, 55.5])

  // realm_other_names: Achaemenid Empire -> Persian Empire
  database.prepare(`
    INSERT INTO realm_other_names (id, realm_name, name, source_id, source_record, source_url, name_type)
    VALUES (1, 'Achaemenid Empire', 'Persian Empire', 'pleiades', '753898782', 'https://pleiades.stoa.org/places/753898782', 'associated_modern')
  `).run()

  // current_countries for Libya, India, and United Kingdom (to verify Scotland is NOT dragged to London!)
  const insertCountry = database.prepare(`
    INSERT INTO current_countries (
      id, source_id, natural_earth_id, name, continent, iso_a3, wikidata_id,
      population_estimate, map_color, label_lon, label_lat,
      min_lon, min_lat, max_lon, max_lat, geometry_json
    ) VALUES (?, 'natural-earth-countries', ?, ?, 'Africa', ?, ?, 1000000, 1, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertCountryBounds = database.prepare('INSERT INTO current_country_bounds VALUES (?, ?, ?, ?, ?)')
  const addCountry = (id, neId, name, qid, [west, south, east, north]) => {
    insertCountry.run(id, neId, name, neId, qid, (west + east) / 2, (south + north) / 2, west, south, east, north, boxPolygon(west, south, east, north))
    insertCountryBounds.run(id, west, east, south, north)
  }
  addCountry(1, 'LBY', 'Libya', 'Q1016', [9.5, 20.0, 25.0, 33.2])
  addCountry(2, 'IND', 'India', 'Q668', [68.0, 8.0, 97.0, 35.0])
  addCountry(3, 'GBR', 'United Kingdom', 'Q145', [-7.5, 49.5, 2.0, 59.0])

  // Settlements & capital claims
  const insertSettlement = database.prepare(`
    INSERT INTO settlements (id, canonical_key, label, longitude, latitude, valid_from, valid_to, country)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSettlementBounds = database.prepare('INSERT INTO settlement_bounds VALUES (?, ?, ?, ?, ?)')
  const addSettlement = (id, key, label, lon, lat, from, to, country) => {
    insertSettlement.run(id, key, label, lon, lat, from, to, country)
    insertSettlementBounds.run(id, lon, lon, lat, lat)
  }
  addSettlement(1, 'memphis', 'Memphis', 31.25, 29.84, -2499, 1975, 'Egypt')
  addSettlement(2, 'alexandria', 'Alexandria', 29.89, 31.20, -330, null, 'Egypt')
  addSettlement(3, 'cyrene', 'Cyrene', 21.86, 32.82, -429, -199, 'Libya')
  addSettlement(4, 'varanasi', 'Varanasi', 82.97, 25.32, -429, null, 'India')
  addSettlement(5, 'pataliputra', 'Pataliputra', 85.14, 25.61, -399, 200, 'India')
  addSettlement(6, 'rome', 'Rome', 12.48, 41.89, -753, null, 'Italy')
  addSettlement(7, 'london', 'London', -0.12, 51.51, -99, null, 'United Kingdom')
  addSettlement(8, 'paris', 'Paris', 2.35, 48.86, 800, null, 'France')
  addSettlement(9, 'lyon', 'Lyon', 4.85, 45.75, -43, null, 'France')
  addSettlement(10, 'tours', 'Tours', 0.68, 47.38, 100, null, 'France')

  database.prepare(`
    INSERT INTO settlement_capital_claims (
      id, settlement_id, source_id, territory_id, territory_label, scope, valid_from, valid_to, claim_json
    ) VALUES
      (1, 6, 'settlement-claims', 'Q2277', 'Roman Empire', 'state', -27, 395, '{}'),
      (2, 7, 'settlement-claims', 'Q179876', 'Kingdom of England', 'state', 927, 1707, '{}')
  `).run()

  createWorldAtlasIndexes(database)
  return database
}

test('WorldAtlasQueryEngine.historicalPlacePositions & runtime dispatch match historical realms, aliases, colonies, capitals, and country fallbacks', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-hist-pos-'))
  const databasePath = join(tempDir, 'atlas.sqlite')
  let runtime = null
  try {
    const db = buildHistoricalPositionTestDatabase(databasePath)
    db.close()

    const engine = new WorldAtlasQueryEngine(databasePath)
    try {
      // 1. Alexander era (-337, -330, -324): Egypt -> Nile Valley, Persia -> Achaemenid via realm_other_names,
      // Macedonia -> Macedonian Empire (ignoring parenthesized union & RELATION), Libya -> Cyrene/Cyrenaica,
      // India -> Indo-Gangetic / Nanda settlements.
      const alexander = engine.historicalPlacePositions({
        years: [-337, -330, -324],
        places: [
          { key: 'egypt', label: 'Egypt', qid: 'Q79', point: [29.0, 27.0], spatialRole: 'country' },
          { key: 'persia', label: 'Persia', qid: 'Q3746183', point: [52.0, 30.0], spatialRole: 'region' },
          { key: 'macedonia', label: 'Macedonia', qid: 'Q83958', point: [22.32, 40.48], spatialRole: 'country' },
          { key: 'libya', label: 'Libya', qid: 'Q1016', point: [17.0, 27.0], spatialRole: 'country' },
          { key: 'india', label: 'India', qid: 'Q668', point: [83.0, 22.8], spatialRole: 'country' },
        ],
      })
      const byKey = new Map(alexander.map((entry) => [entry.key, entry]))

      const egypt = byKey.get('egypt')
      assert.ok(egypt)
      assert.equal(egypt.realmName, 'Thirtieth Dynasty of Egypt')
      assert.equal(egypt.year, -337)
      // Median of Memphis [31.25, 29.84] and Alexandria [29.89, 31.20] -> Nile Valley, NOT Sahara [29, 27]!
      assert.ok(egypt.point[1] >= 29.8 && egypt.point[1] <= 31.3, `expected Nile Valley lat, got ${egypt.point[1]}`)

      const persia = byKey.get('persia')
      assert.ok(persia)
      assert.equal(persia.realmName, 'Achaemenid Empire')
      assert.ok(persia.point[0] >= 40 && persia.point[0] <= 60)

      const macedonia = byKey.get('macedonia')
      assert.ok(macedonia)
      assert.equal(macedonia.realmName, 'Macedonian Empire')
      assert.ok(macedonia.point[0] >= 20.3 && macedonia.point[0] <= 24.5)

      const libya = byKey.get('libya')
      assert.ok(libya)
      assert.equal(libya.realmName, 'Cyrenaica')
      // Moved from Sahara [17, 27] to Cyrene/Cyrenaica (~[21.86, 32.82])!
      assert.ok(libya.point[0] >= 20.5 && libya.point[1] >= 31.0, `expected Cyrenaica, got ${JSON.stringify(libya.point)}`)

      const india = byKey.get('india')
      assert.ok(india)
      assert.equal(india.realmName, 'Nanda Empire')
      // Moved north from central India [83, 22.8] into Varanasi/Pataliputra (~[84.05, 25.46])!
      assert.ok(india.point[1] >= 25.0 && india.point[1] <= 26.0, `expected Ganges corridor, got ${JSON.stringify(india.point)}`)

      // 2. 1625 France: rejects New France & distant same-QID Canada colony (> 2,200 km guard),
      // ignores overseas Guiana polygon, and stays at metropolitan Kingdom of France visual center
      // [1.25, 47.0] because Tours is within 250 km (NOT dragged to coastal/northern Paris).
      const france1625 = engine.historicalPlacePositions({
        years: [1625, 1628],
        places: [{ key: 'france', label: 'France', qid: 'Q142', point: [2.0, 47.0], spatialRole: 'country' }],
      })
      assert.equal(france1625.length, 1)
      assert.equal(france1625[0].realmName, 'Kingdom of France')
      assert.deepEqual(france1625[0].point, [1.25, 47.0])

      // 3. Remote-center capital shift: Roman Empire's polygon visual center [14.5, 38.0] lies > 250 km
      // from every era-active settlement inside the polygon, so it shifts cleanly to Rome [12.48, 41.89].
      const rome = engine.historicalPlacePositions({
        years: [50],
        places: [{ key: 'roman-empire', label: 'Roman Empire', qid: 'Q2277', point: [14.0, 41.0], spatialRole: 'country' }],
      })
      assert.equal(rome.length, 1)
      assert.deepEqual(rome[0].point, [12.48, 41.89])

      // 4. Medieval Northern Europe (950): Norway stays centered; Kingdom of England stays at its central
      // visual center [-1.75, 52.75] (> 340 km from Flanders [2.99, 50.74]) instead of being pulled to
      // coastal London [-0.12, 51.51] (even with London as an era-active settlement & capital!); Scotland
      // (inside modern UK) must NOT be dragged into London!
      const viking = engine.historicalPlacePositions({
        years: [950],
        places: [
          { key: 'norway', label: 'Norway', qid: 'Q20', point: [10.68, 59.93], spatialRole: 'country' },
          { key: 'england', label: 'England', qid: 'Q179876', point: [-1.32, 52.07], spatialRole: 'country' },
          { key: 'scotland', label: 'Scotland', qid: 'Q230791', point: [-5.0, 57.0], spatialRole: 'country' },
        ],
      })
      const vikingByKey = new Map(viking.map((entry) => [entry.key, entry]))
      assert.equal(vikingByKey.get('norway')?.realmName, 'Old Kingdom of Norway')
      assert.deepEqual(vikingByKey.get('norway')?.point, [9.5, 61.0])
      const england = vikingByKey.get('england')
      assert.equal(england?.realmName, 'Kingdom of England')
      assert.deepEqual(england?.point, [-1.75, 52.75])
      const haversineKm = (a, b) => {
        const rad = Math.PI / 180
        const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
          + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
        return 2 * 6_371 * Math.asin(Math.min(1, Math.sqrt(h)))
      }
      const englandToFlandersKm = haversineKm(england.point, [2.99, 50.74])
      assert.ok(
        englandToFlandersKm > 340,
        `expected central Kingdom of England > 340 km from Flanders, got ${englandToFlandersKm.toFixed(1)} km`,
      )
      assert.equal(vikingByKey.has('scotland'), false, 'Scotland must not be pulled into United Kingdom / London')

      // 5. Modern years (>= 1900) are ignored.
      assert.deepEqual(
        engine.historicalPlacePositions({
          years: [1950, 2020],
          places: [{ key: 'france', label: 'France', qid: 'Q142', point: [2.0, 47.0], spatialRole: 'country' }],
        }),
        [],
      )
    } finally {
      engine.close()
    }

    // Worker-thread dispatch via WorldAtlasRuntime ('historical-place-positions').
    runtime = new WorldAtlasRuntime(databasePath)
    const workerResults = await runtime.request('historical-place-positions', {
      years: [1625],
      places: [{ key: 'france', label: 'France', qid: 'Q142', point: [2.0, 47.0], spatialRole: 'country' }],
    })
    assert.equal(workerResults.length, 1)
    assert.equal(workerResults[0].realmName, 'Kingdom of France')
  } finally {
    if (runtime) await runtime.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('WorldAtlasService.historicalPlacePositions gracefully returns [] when world-history-atlas is absent', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-was-hist-absent-'))
  try {
    const uninstalledStore = {
      async requireServableState() {
        const err = new Error('not installed')
        err.resourceFailure = { code: 'not-installed', message: 'not installed' }
        throw err
      },
      async readActiveManifest() {
        return null
      },
    }
    const service = new WorldAtlasService(uninstalledStore, tempDir)
    assert.deepEqual(
      await service.historicalPlacePositions({
        years: [-337, -324],
        places: [{ key: 'egypt', label: 'Egypt', qid: 'Q79', point: [29.0, 27.0], spatialRole: 'country' }],
      }),
      [],
    )
    assert.deepEqual(await service.historicalPlacePositions({ years: [2020], places: [] }), [])
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('createEntityJourneyService repositions broad country/region places before pointRealms while leaving exact cities untouched', async () => {
  const historicalCalls = []
  const pointRealmCalls = []

  const EGYPT = { id: 'arr:place:egypt', kind: 'place', label: 'Egypt', spatialRole: 'country', qid: 'Q79', geometry: { kind: 'approximate', coordinates: [29.0, 27.0] } }
  const PERSIA = { id: 'arr:place:persia', kind: 'place', label: 'Persia', spatialRole: 'region', qid: 'Q3746183', geometry: { kind: 'approximate', coordinates: [52.0, 30.0] } }
  const BABYLON = { id: 'arr:place:babylon', kind: 'place', label: 'Babylon', spatialRole: 'site', qid: 'Q5684', geometry: { kind: 'point', coordinates: [44.42, 32.54] } }
  const MEMPHIS = { id: 'arr:place:memphis', kind: 'place', label: 'Memphis', spatialRole: 'site', qid: 'Q5715', geometry: { kind: 'point', coordinates: [31.25, 29.84] } }

  const unitSpecs = [
    ['u1', [EGYPT], 'Alexander marched into Egypt.'],
    ['u2', [MEMPHIS], 'Alexander sacrificed at Memphis.'],
    ['u3', [PERSIA], 'Alexander advanced into Persia.'],
    ['u4', [BABYLON], 'Alexander entered Babylon.'],
  ]
  const placesByUnit = new Map(unitSpecs.map(([addr, list]) => [addr, list]))
  const textByUnit = new Map(unitSpecs.map(([addr, , text]) => [addr, text]))

  const service = createEntityJourneyService({
    graphService: {
      async entityPassages() {
        return {
          entity: { id: 'arr:person:alexander', label: 'Alexander', kind: 'person', corpusId: 'classical-test', workId: 'arr' },
          references: unitSpecs.map(([address]) => ({ address, displayAddress: address })),
          datedEvents: [],
        }
      },
    },
    atlasService: {
      async placesForReference(_corpus, address) { return placesByUnit.get(address) ?? [] },
      async placesForEntity() { return [] },
    },
    corpusService: {
      async listCorpora() { return [{ id: 'classical-test', editions: [{ id: 'ed1', workId: 'arr', language: 'en', installed: true }] }] },
      async setting() { return { setting: { startYear: -337, endYear: -324, place: null, name: null, subject: '338–325 BCE' } } },
      async passage(_c, _eds, address) {
        return { editions: [{ editionId: 'ed1', units: [{ address, text: textByUnit.get(address) ?? '', entities: [] }] }] }
      },
    },
    lineageService: { async bookPerson() { return null } },
    resourceStore: null,
    worldAtlasService: {
      async historicalPlacePositions({ years, places }) {
        historicalCalls.push({ years, places })
        return [
          { key: 'egypt', point: [30.57, 30.52], realmName: 'Thirtieth Dynasty of Egypt', year: -337 },
          { key: 'persia', point: [58.13, 33.78], realmName: 'Achaemenid Empire', year: -337 },
          // Even if a buggy response tried to return an exact site, entity-journey must ignore it!
          { key: 'babylon', point: [0.0, 0.0], realmName: 'ShouldBeIgnored', year: -337 },
        ]
      },
      async pointRealms({ years, points }) {
        pointRealmCalls.push({ years, points })
        return points.map((pt) => {
          if (Math.abs(pt[0] - 30.57) < 0.01) {
            return { point: pt, realms: [{ id: 'territory:425', name: 'Thirtieth Dynasty of Egypt', wikidata: 'Q386303', year: -337 }, { id: 'territory:13394', name: 'Egypt', wikidata: 'Q79', year: 2020 }] }
          }
          if (Math.abs(pt[0] - 31.25) < 0.01) {
            return { point: pt, realms: [{ id: 'territory:425', name: 'Thirtieth Dynasty of Egypt', wikidata: 'Q386303', year: -337 }, { id: 'territory:13394', name: 'Egypt', wikidata: 'Q79', year: 2020 }] }
          }
          return { point: pt, realms: [] }
        })
      },
    },
    bibleRelationsPath: null,
  })

  const payload = await service.entityJourney('arr:person:alexander')
  assert.ok(payload)

  // historicalPlacePositions queried ONCE with only broad (country/region) places, NOT exact cities.
  assert.equal(historicalCalls.length, 1)
  assert.deepEqual(historicalCalls[0].years, [-337, -330, -324])
  assert.deepEqual(historicalCalls[0].places.map((p) => p.key).sort(), ['egypt', 'persia'])

  // pointRealms receives multi-year [startYear, endYear, 2020] AND the repositioned coordinates!
  assert.equal(pointRealmCalls.length, 1)
  assert.deepEqual(pointRealmCalls[0].years, [-337, -324, 2020])
  assert.ok(pointRealmCalls[0].points.some(([lon, lat]) => lon === 30.57 && lat === 30.52), 'pointRealms queried repositioned Egypt')
  assert.ok(pointRealmCalls[0].points.some(([lon, lat]) => lon === 58.13 && lat === 33.78), 'pointRealms queried repositioned Persia')

  const stopPlaceByKey = new Map(payload.stops.map((stop) => [stop.places[0].key, stop.places[0]]))
  const summaryByKey = new Map(payload.placeSummary.map((entry) => [entry.key, entry]))

  // Broad places carry historical coordinates & approximate precision in both stops & placeSummary.
  assert.deepEqual(stopPlaceByKey.get('egypt').point, [30.57, 30.52])
  assert.equal(stopPlaceByKey.get('egypt').precision, 'approximate')
  assert.deepEqual(summaryByKey.get('egypt').point, { lon: 30.57, lat: 30.52 })
  assert.deepEqual(stopPlaceByKey.get('persia').point, [58.13, 33.78])
  assert.equal(stopPlaceByKey.get('persia').precision, 'approximate')

  // Exact cities stay untouched at their true coordinates.
  assert.deepEqual(stopPlaceByKey.get('babylon').point, [44.42, 32.54])
  assert.equal(stopPlaceByKey.get('babylon').precision, 'exact')
  assert.deepEqual(stopPlaceByKey.get('memphis').point, [31.25, 29.84])
  assert.equal(stopPlaceByKey.get('memphis').precision, 'exact')

  // Containment still links Memphis -> Egypt via the repositioned Nile Valley point!
  assert.ok(stopPlaceByKey.get('memphis').containerKeys.includes('territory:425'))
  assert.ok(stopPlaceByKey.get('egypt').containerKeys.includes('territory:425'))

  // Original cached AtlasService place objects were NOT mutated!
  assert.deepEqual(EGYPT.geometry.coordinates, [29.0, 27.0])
  assert.deepEqual(PERSIA.geometry.coordinates, [52.0, 30.0])
})
