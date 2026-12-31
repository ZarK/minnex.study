// How the settlement pack decides that two source records are one place: identities a source
// states (never its placeholders), Natural Earth's own names (never the country a research
// station belongs to), and a history-table city of the same name close by.
//
// Values are the published ones: Natural Earth 5.1.2 populated places (GEONAMESID -1 and 0
// are its placeholders; Marambio Base and Wrocław as it records them) and the coordinates the
// Chandler city file and Natural Earth give Kyoto, Muscat and the two Toledos.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  distanceKm,
  foldedPlaceName,
  nearbyJoinKey,
  NEARBY_NAME_JOIN_KM,
  naturalEarthQualifiers,
  usableIdentityValue,
} from '../server/atlas/world/settlements.mjs'

test('a placeholder id names nothing, in every identity system', () => {
  for (const placeholder of ['-1', '0', '-1123', '', '  ', '-99', null, undefined, -1, 0]) {
    for (const system of ['geonames', 'natural-earth-populated-places', 'pleiades', 'wikidata', 'chandler']) {
      assert.equal(usableIdentityValue(system, placeholder), null, `${system} ${String(placeholder)}`)
    }
  }
  assert.equal(usableIdentityValue('geonames', '1854345'), '1854345')
  assert.equal(usableIdentityValue('geonames', 3169070), '3169070')
  assert.equal(usableIdentityValue('geonames', 'Q220'), null)
  assert.equal(usableIdentityValue('wikidata', 'Q220'), 'Q220')
  assert.equal(usableIdentityValue('wikidata', 'Q0'), null)
  assert.equal(usableIdentityValue('wikidata', '220'), null)
  assert.equal(usableIdentityValue('reba-cityid', 'Rome_41.9_12.5'), 'Rome_41.9_12.5')
})

test('names meet across accents, case, punctuation and spacing', () => {
  assert.equal(foldedPlaceName(' Córdoba '), 'cordoba')
  assert.equal(foldedPlaceName('Tombouctou'), 'tombouctou')
  assert.equal(foldedPlaceName('São  Paulo'), 'sao paulo')
  assert.equal(foldedPlaceName('Nizhny-Tagil'), 'nizhny tagil')
  assert.equal(foldedPlaceName(null), '')
})

test('the nearby-name join sets punctuation, spacing and a trailing "City" aside', () => {
  // Natural Earth and the history tables as they write these places.
  assert.equal(nearbyJoinKey('Ho Chi Minh City'), nearbyJoinKey('Ho Chi Minh'))
  assert.equal(nearbyJoinKey('T\'ainan'), nearbyJoinKey('Tainan City'))
  assert.equal(nearbyJoinKey('\'s-Hertogenbosch'), nearbyJoinKey('s\'Hertogenbosch'))
  assert.equal(nearbyJoinKey('Benin City'), nearbyJoinKey('Benin'))
  assert.notEqual(nearbyJoinKey('Velikiy Novgorod'), nearbyJoinKey('Novgorod'))
  assert.equal(nearbyJoinKey('City'), '')
})

test('the same city in two sources stands closer than the join distance; two cities of one name do not', () => {
  // Kyoto and Toledo, Spain: Chandler and Natural Earth.
  assert.ok(distanceKm(135.75385, 35.02107, 135.7480521, 35.0319381) < 2)
  assert.ok(distanceKm(-4.027322, 39.862831, -4.0167164, 39.8670355) < 2)
  // Muscat: 22 km apart in the two sources, still one city.
  const muscat = distanceKm(58.5922, 23.61387, 58.37831058458708, 23.58517901476684)
  assert.ok(muscat > 15 && muscat < NEARBY_NAME_JOIN_KM, String(muscat))
  // Toledo, Ohio: Chandler's point and Natural Earth's lie farther apart than one city.
  const toledo = distanceKm(-83.966889, 41.571019, -83.55297592935672, 41.639787520595725)
  assert.ok(toledo > NEARBY_NAME_JOIN_KM, String(toledo))
  assert.equal(NEARBY_NAME_JOIN_KM, 30)
})

test('a country in parentheses qualifies a research station; another name in parentheses names the place', () => {
  const features = [
    { properties: { NAME: 'Marambio Base', NAMEPAR: 'Argentina', ADM0NAME: 'Antarctica', SOV0NAME: 'Indeterminate' } },
    { properties: { NAME: 'Carlini Base', NAMEPAR: 'Argentina', ADM0NAME: 'Antarctica', SOV0NAME: 'Indeterminate' } },
    { properties: { NAME: 'Zucchelli Station', NAMEPAR: 'Italy', ADM0NAME: 'Antarctica', SOV0NAME: 'Indeterminate' } },
    { properties: { NAME: 'Rome', NAMEPAR: '', ADM0NAME: 'Italy', SOV0NAME: 'Italy' } },
    { properties: { NAME: 'Wrocław', NAMEPAR: 'Breslau', ADM0NAME: 'Poland', SOV0NAME: 'Poland' } },
    { properties: { NAME: 'Buenos Aires', NAMEPAR: '', ADM0NAME: 'Argentina', SOV0NAME: 'Argentina' } },
  ]
  const qualifiers = naturalEarthQualifiers(features)
  assert.equal(qualifiers.has('argentina'), true)
  assert.equal(qualifiers.has('italy'), true)
  assert.equal(qualifiers.has('breslau'), false)
})
