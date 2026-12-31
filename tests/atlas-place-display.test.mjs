// Contract tests for the shared consumer place-name helpers
// (src/components/atlas/place-display.ts): the installed data's numeric disambiguation
// suffixes ("Kiriathaim 1") never reach a reader, and co-listed same-named places get plain
// wording instead. Runs the TypeScript module directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

import { displayPlaceName, placeNameDistinctions } from '../src/components/atlas/place-display.ts'

test('strips a lone trailing numeric disambiguator', () => {
  assert.equal(displayPlaceName('Kiriathaim 1'), 'Kiriathaim')
  assert.equal(displayPlaceName('Kiriathaim 2'), 'Kiriathaim')
  assert.equal(displayPlaceName('Antioch 12'), 'Antioch')
})

test('leaves ordinary names untouched', () => {
  assert.equal(displayPlaceName('Jerusalem'), 'Jerusalem')
  assert.equal(displayPlaceName('Ur of the Chaldeans'), 'Ur of the Chaldeans')
  // Parenthetical qualifiers are content, not disambiguators.
  assert.equal(displayPlaceName('Mizpah (Benjamin)'), 'Mizpah (Benjamin)')
})

test('never erases a label that is nothing but digits, and tolerates junk input', () => {
  assert.equal(displayPlaceName('1017'), '1017')
  assert.equal(displayPlaceName('  Bethsaida 2  '), 'Bethsaida')
  assert.equal(displayPlaceName(''), '')
})

test('co-listed duplicates get plain wording after the first occurrence', () => {
  const distinctions = placeNameDistinctions([
    { id: 'a', label: 'Kiriathaim 1' },
    { id: 'b', label: 'Kiriathaim 2' },
    { id: 'c', label: 'Jerusalem' },
  ])
  assert.equal(distinctions.get('a'), null)
  assert.equal(distinctions.get('b'), 'another place named Kiriathaim')
  assert.equal(distinctions.get('c'), null)
})

test('duplicate detection compares stripped names case-insensitively', () => {
  const distinctions = placeNameDistinctions([
    { id: 'a', label: 'Aphek 1' },
    { id: 'b', label: 'aphek 3' },
  ])
  assert.equal(distinctions.get('a'), null)
  assert.equal(distinctions.get('b'), 'another place named aphek')
})

test('unique names across a list all stay hint-free', () => {
  const distinctions = placeNameDistinctions([
    { id: 'a', label: 'Cana' },
    { id: 'b', label: 'Capernaum' },
  ])
  assert.equal(distinctions.get('a'), null)
  assert.equal(distinctions.get('b'), null)
})
