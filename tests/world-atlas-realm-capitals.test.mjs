// Which realms a place's recorded capital statements name on the map, and for which years.
//
// Values are the published ones: Cliopatria's realm rows (their Wikidata ids, years and the
// extent of the border maps named), Wikidata's "capital of" statements with the years they
// give (Memphis, Thinis, Cusco, Cairo, Nineveh and Merv as the pinned landmark snapshots record
// them), and the coordinates and years the settlement and landmark records give the places.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'

// One realm entry of the name catalog: a name and lifespan, its Wikidata ids, and the years
// and extents ([from, to, west, south, east, north]) of its border maps.
function realm(id, name, wikidataId, startYear, endYear, extents) {
  return { name, row: { id }, lifespan: { startYear, endYear }, wikidataIds: new Set([wikidataId]), extents }
}

const REALMS = [
  realm(2778, 'Abbasid Caliphate', 'Q12536', 750, 969, [
    [763, 767, 5.27, 12.63, 73.8, 43.67],
    [960, 969, 24.72, 17.51, 44.47, 34.61],
  ]),
  realm(3787, 'Buyid Dynasty', 'Q12536', 936, 1055, [[970, 979, 42.36, 22.91, 59.28, 37.25]]),
  realm(10, 'Old Kingdom of Egypt', 'Q177819', -2499, -2200, [[-2499, -2300, 29.5, 24, 33.13, 31.6]]),
  realm(13296, 'Arab Republic of Egypt', 'Q79', 1973, 2024, [[1983, 2023, 24.72, 21.95, 36.96, 31.66]]),
  realm(46, 'Assyria', 'Q41137', -1799, -900, [[-1699, -1500, 27.52, 33.33, 45.9, 41.07]]),
  realm(13298, 'Syria', 'Q41137', 1973, 2024, [[1987, 2005, 35.78, 32.3, 42.4, 37.25]]),
  realm(7643, 'Inca Empire', 'Q28573', 1440, 1571, [
    [1450, 1474, -75.68, -16.24, -69.48, -11.48],
    [1497, 1533, -81.47, -35.65, -62.53, 0.99],
  ]),
  realm(7334, 'Tahirid Sultanate', 'Q373981', 1459, 1515, [[1459, 1511, 42.21, 12.63, 52.38, 19.25]]),
  realm(7270, 'Ottoman Empire', 'Q12560', 1305, 1923, [[1453, 1458, 19.25, 36.22, 40.19, 45.43]]),
]

const resolve = WorldAtlasQueryEngine.prototype.realmCapitalResolver.call({ currentYear: 2026 }, REALMS)

test('a dated statement names a realm only in the years it gives', () => {
  // Wikidata: Memphis was the capital of "Egypt" (Q79) from 2707 to 2216 BCE, and of the Old
  // Kingdom (no years). Cliopatria gives Q79 to the modern republics only.
  const memphis = { startYear: -2499, endYear: 1975, longitude: 31.250833, latitude: 29.844722 }
  assert.deepEqual(resolve([{ wikidataId: 'Q177819' }, { wikidataId: 'Q79', startYear: -2706, endYear: -2215 }], memphis), [
    { id: 'territory:10', years: 300, startYear: -2499, endYear: -2200 },
  ])
  const thinis = { startYear: -3999, endYear: null, longitude: 31.9, latitude: 26.333333333333 }
  assert.deepEqual(resolve([{ wikidataId: 'Q79', startYear: -3031, endYear: -2706 }], thinis), [])
  // Cusco was the Inca capital until 1536: the years the realm and the statement share.
  const cusco = { startYear: 1438, endYear: null, longitude: -71.972222, latitude: -13.525 }
  assert.deepEqual(resolve([{ wikidataId: 'Q28573', startYear: 13, endYear: 1536 }], cusco), [
    { id: 'territory:7643', years: 97, startYear: 1440, endYear: 1536 },
  ])
})

test('a statement without years names no realm where its id stands for several', () => {
  // Cliopatria gives the Abbasid Caliphate's id to the Buyid Dynasty too, and Assyria's to
  // modern Syria: Cairo and Nineveh name neither from such a statement.
  const cairo = { startYear: 700, endYear: null, longitude: 31.24967, latitude: 30.06263 }
  assert.deepEqual(resolve([{ wikidataId: 'Q12536' }], cairo), [])
  const nineveh = { startYear: null, endYear: -611, longitude: 43.15, latitude: 36.366667 }
  assert.deepEqual(resolve([{ wikidataId: 'Q41137' }], nineveh), [])
})

test('a realm whose borders never reach the place is not its capital\'s realm', () => {
  // Wikidata makes Merv the capital of Q373981, an id Cliopatria gives the Tahirid Sultanate
  // of Yemen, whose borders lie two thousand kilometres away.
  const merv = { startYear: null, endYear: null, longitude: 62.1925, latitude: 37.662777777778 }
  assert.deepEqual(resolve([{ wikidataId: 'Q373981' }], merv), [])
})

test('two sources stating the same capital years count them once', () => {
  // The reviewed claims and Wikidata both make Constantinople the Ottoman capital, 1453-1922.
  const constantinople = { startYear: 330, endYear: null, longitude: 28.976018, latitude: 41.01224 }
  assert.deepEqual(resolve([
    { wikidataId: 'Q12560', label: 'Ottoman Empire', startYear: 1453, endYear: 1922 },
    { wikidataId: 'Q12560', startYear: 1453, endYear: 1922 },
  ], constantinople), [{ id: 'territory:7270', years: 470, startYear: 1453, endYear: 1922 }])
})
