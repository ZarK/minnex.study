// The realms a point lies within in a year (WorldAtlasQueryEngine.territoriesAt), which a city
// card's illustration reads to find a realm the art pack styles. Rows carry the Cliopatria ids,
// names, Wikidata ids and years of the published realm records; the outlines are boxes written
// for this test around Rome (12.48° E, 41.89° N), standing in for the realms' real borders.

import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'

function box(west, south, east, north) {
  return JSON.stringify({ type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] })
}

const database = new DatabaseSync(':memory:')
database.exec(`
  CREATE TABLE territories (id INTEGER PRIMARY KEY, source_id TEXT, source_record INTEGER, name TEXT, valid_from INTEGER, valid_to INTEGER,
    area_sq_km REAL, wikidata_id TEXT, seshat_id TEXT, geometry_detail_json TEXT);
  CREATE VIRTUAL TABLE territory_bounds USING rtree(id, min_lon, max_lon, min_lat, max_lat);
`)
const insert = database.prepare('INSERT INTO territories VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
const bounds = database.prepare('INSERT INTO territory_bounds VALUES (?, ?, ?, ?, ?)')
for (const [id, name, from, to, area, wikidataId, outline] of [
  [1214, 'Roman Empire', 91, 105, 5_000_000, 'Q2277', [-10, 30, 40, 55]],
  [1220, 'Roman Empire', 106, 113, 5_100_000, 'Q2277', [-10, 30, 40, 55]],
  // A realm of the same years whose outline does not reach Rome.
  [1221, 'Parthian Empire', 106, 113, 2_800_000, 'Q2357', [44, 25, 70, 40]],
  // A realm that reaches Rome but is not one the art pack styles.
  [9001, 'Latium', 106, 113, 20_000, 'Q-test', [11, 41, 14, 43]],
]) {
  insert.run(id, 'cliopatria', id, name, from, to, area, wikidataId, null, box(...outline))
  bounds.run(id, outline[0], outline[2], outline[1], outline[3])
}
const territoriesAt = (input) => WorldAtlasQueryEngine.prototype.territoriesAt.call({ database }, input)

test('only the asked-for realms that hold the point in the year come back', () => {
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 110, wikidataIds: ['Q2277', 'Q12557'] }), [
    { id: 'territory:1220', name: 'Roman Empire', sourceId: 'cliopatria', sourceRecord: 1220, wikidataId: 'Q2277', seshatId: null },
  ])
  // The border map of another year is not used.
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 100, wikidataIds: ['Q2277'] }).map((row) => row.id), ['territory:1214'])
  // A realm asked for whose outline does not hold the point is left out.
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 110, wikidataIds: ['Q2357'] }), [])
  // Asked for by its source record instead of an identifier.
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 110, sourceRecords: [{ sourceId: 'cliopatria', sourceRecord: 9001 }] }).map((row) => row.name), ['Latium'])
})

test('nothing is read without realms to ask about or a usable point and year', () => {
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 110 }), [])
  assert.deepEqual(territoriesAt({ longitude: Number.NaN, latitude: 41.89, year: 110, wikidataIds: ['Q2277'] }), [])
  assert.deepEqual(territoriesAt({ longitude: 12.48, latitude: 41.89, year: 110.5, wikidataIds: ['Q2277'] }), [])
})

test('a point counts only when the outline itself holds it, not when it lies just outside', () => {
  // Just east of the Roman Empire box's eastern edge (40° E), and just inside it.
  assert.deepEqual(territoriesAt({ longitude: 40.05, latitude: 41.89, year: 100, wikidataIds: ['Q2277'] }), [])
  assert.deepEqual(territoriesAt({ longitude: 39.95, latitude: 41.89, year: 100, wikidataIds: ['Q2277'] }).map((row) => row.name), ['Roman Empire'])
})
