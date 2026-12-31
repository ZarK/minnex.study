// The other names of a realm come from the Pleiades gazetteer: a place it records as a
// "state" under a realm's name gives that realm its other names ("Persian Empire" for the
// Achaemenid Empire), which the world index keeps and search finds the realm by.
//
// The CSV rows are copied from the pinned Pleiades 4.1 export (data/gis/places.csv,
// places_place_types.csv and names.csv), keeping only the columns read; the realm names are
// Cliopatria's.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parsePleiadesStates, realmOtherNames } from '../server/atlas/world/pleiades-states.mjs'
import { buildMapNameIndex, describeMapMatch } from '../server/search/map-names.mjs'
import { tokenize } from '../server/search/tokenize.mjs'
import { mapNameCatalog } from './fixtures/world-map-name-catalog.mjs'

const PLACES = `id,uri,title
993,https://pleiades.stoa.org/places/993,Gallia
907036116,https://pleiades.stoa.org/places/907036116,Phrygia (kingdom)
753898782,https://pleiades.stoa.org/places/753898782,Achaemenid empire
590282460,https://pleiades.stoa.org/places/590282460,Parthian empire
`
const PLACE_TYPES = `place_id,place_type
993,region
907036116,state
753898782,state
590282460,state
`
const NAMES = `place_id,name_type,romanized_form_1,romanized_form_2,romanized_form_3
993,geographic,Gallia,,
993,geographic,Galli,,
907036116,geographic,Musku,Muski,
907036116,geographic,Mušku,Muški,
907036116,ethnic,Muskāja,Muskāya,
907036116,geographic,Muškāja,Muškāya,
907036116,geographic,Phrygia,,
753898782,associated_modern,Achaemenid empire,,
753898782,associated_modern,Persian Empire,,
590282460,associated_modern,Parthian Empire,,
`

test('the gazetteer\'s states are read with the names they go by, not their peoples\' names', () => {
  const states = parsePleiadesStates({ places: PLACES, placeTypes: PLACE_TYPES, names: NAMES })
  assert.deepEqual(states.map((state) => state.title), ['Parthian empire', 'Achaemenid empire', 'Phrygia (kingdom)'])
  const phrygia = states.find((state) => state.id === '907036116')
  assert.deepEqual(phrygia.names.map((name) => name.name), ['Musku', 'Muski', 'Mušku', 'Muški', 'Muškāja', 'Muškāya', 'Phrygia'])
  assert.equal(phrygia.uri, 'https://pleiades.stoa.org/places/907036116')
})

test('a state named as a realm gives that realm its other names, each once', () => {
  const states = parsePleiadesStates({ places: PLACES, placeTypes: PLACE_TYPES, names: NAMES })
  const rows = realmOtherNames(states, ['Achaemenid Empire', 'Parthian Empire', 'Phrygia', 'Roman Empire'])
  assert.deepEqual(rows.map((row) => [row.realmName, row.name, row.sourceRecord]), [
    // The Parthian empire has no name but its own.
    ['Achaemenid Empire', 'Persian Empire', '753898782'],
    // "Mušku" is "Musku" with its accent: one name.
    ['Phrygia', 'Musku', '907036116'],
    ['Phrygia', 'Muski', '907036116'],
    ['Phrygia', 'Muškāja', '907036116'],
    ['Phrygia', 'Muškāya', '907036116'],
  ])
  // A region is no state, whatever it is called.
  assert.deepEqual(realmOtherNames(states, ['Gallia']), [])
})

test('search finds a realm by its other names and shows it under its own', () => {
  // The installed index's catalog row for the Achaemenid Empire carries Pleiades' other name.
  const index = buildMapNameIndex(mapNameCatalog(2026), { fingerprint: 'realm-names' })
  const results = (text) => index.match(tokenize(text).map((entry) => entry.token), { typedText: text }).map((match) => describeMapMatch(match, index.currentYear))
  for (const text of ['Persian Empire', 'Persian', 'Persia']) {
    const [first] = results(text)
    assert.deepEqual([first.featureId, first.title, first.matchedName, first.year, first.detail], ['territory:314', 'Achaemenid Empire', 'Persian Empire', -479, 'Realm · 550 BCE – 327 BCE'], text)
  }
  assert.deepEqual(results('Persian Empire').map((result) => result.exactName), [true])
  assert.deepEqual(results('Musku').map((result) => [result.title, result.matchedName]), [['Phrygia', 'Musku']])
  // Found by its own name, it says no other.
  assert.equal(results('Achaemenid')[0].matchedName, null)
  // No installed source names a realm Siam, Abyssinia or Muscovy: nothing is offered for them.
  for (const text of ['Siam', 'Abyssinia', 'Muscovy']) assert.deepEqual(results(text), [], text)
})
