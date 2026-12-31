// The size steps the map's city marks and the List read (settlement-tiers.mjs). The figures are
// the published estimates as the installed index ranks them: Chandler's for 1500 and 1627 CE
// (Reba et al. 2016) and Natural Earth's for 2020. In 1500 Beijing is the largest at 672,000, so
// a great city needs 168,000.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CITY_MAX_RANK,
  GREAT_CITY_MAX_RANK,
  settlementMapPriority,
  settlementMinZoom,
  settlementTier,
} from '../server/atlas/world/settlement-tiers.mjs'

const LARGEST_1500 = 672_000

test('a great city is among the year’s twenty largest and holds a quarter of its largest', () => {
  assert.equal(settlementTier({ globalRank: 1, population: 672_000, largestPopulation: LARGEST_1500 }), 'great') // Beijing
  assert.equal(settlementTier({ globalRank: 3, population: 400_000, largestPopulation: LARGEST_1500 }), 'great') // Cairo
  assert.equal(settlementTier({ globalRank: 10, population: 185_000, largestPopulation: LARGEST_1500 }), 'great') // Paris
  // Guangzhou is the eleventh largest, but 150,000 is less than a quarter of Beijing.
  assert.equal(settlementTier({ globalRank: 11, population: 150_000, largestPopulation: LARGEST_1500 }), 'city')
  // In 1627 Constantinople is the largest at 700,000: Cairo, the seventeenth at 175,000, holds
  // exactly a quarter; Venice, the eighteenth at 156,000, does not.
  assert.equal(settlementTier({ globalRank: 17, population: 175_000, largestPopulation: 700_000 }), 'great')
  assert.equal(settlementTier({ globalRank: 18, population: 156_000, largestPopulation: 700_000 }), 'city')
  // A quarter of the largest is not enough outside the twenty largest: Natural Earth's 2020
  // Jakarta (10,792,000) is more than a quarter of Tokyo's 36,371,000, but the twenty-first.
  assert.equal(GREAT_CITY_MAX_RANK, 20)
  assert.equal(settlementTier({ globalRank: 20, population: 11_177_000, largestPopulation: 36_371_000 }), 'great') // Istanbul
  assert.equal(settlementTier({ globalRank: 21, population: 10_792_000, largestPopulation: 36_371_000 }), 'city')
})

test('cities are the 150 largest, towns every other place with a size, places have none', () => {
  assert.equal(settlementTier({ globalRank: 28, population: 80_000, largestPopulation: LARGEST_1500 }), 'city') // Tenochtitlan
  assert.equal(settlementTier({ globalRank: CITY_MAX_RANK, population: 40_000, largestPopulation: LARGEST_1500 }), 'city')
  assert.equal(settlementTier({ globalRank: 281, population: 10_413, largestPopulation: LARGEST_1500 }), 'town') // Trier
  assert.equal(settlementTier({ globalRank: null, population: null, largestPopulation: LARGEST_1500 }), 'place')
  assert.equal(settlementTier({ globalRank: 4, population: null, largestPopulation: LARGEST_1500 }), 'place')
  // Without a largest estimate for the year nothing can be called great.
  assert.equal(settlementTier({ globalRank: 1, population: 672_000, largestPopulation: null }), 'city')
})

test('the map gives its room to capitals, then great cities, cities, towns and places, largest first', () => {
  const order = [
    { name: 'Cairo, capital', isCapital: true, tier: 'great', globalRank: 3 },
    { name: 'Trier, capital', isCapital: true, tier: 'town', globalRank: 281 },
    { name: 'a capital with no size', isCapital: true, tier: 'place', globalRank: null },
    { name: 'Beijing', isCapital: false, tier: 'great', globalRank: 1 },
    { name: 'Paris', isCapital: false, tier: 'great', globalRank: 10 },
    { name: 'Guangzhou', isCapital: false, tier: 'city', globalRank: 11 },
    { name: 'a town', isCapital: false, tier: 'town', globalRank: 151 },
    { name: 'a place', isCapital: false, tier: 'place', globalRank: null },
  ]
  const priorities = order.map((entry) => settlementMapPriority(entry))
  assert.deepEqual([...priorities].sort((first, second) => first - second), priorities)
  assert.equal(new Set(priorities).size, priorities.length)
})

test('capitals, great cities and cities show at every zoom; towns and places wait for a closer view', () => {
  assert.equal(settlementMinZoom({ isCapital: true, tier: 'place', globalRank: null }), 0)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'great', globalRank: 1 }), 0)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'city', globalRank: 150 }), 0)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 151 }), 4)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 1_200 }), 5)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 4_000 }), 6)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'place', globalRank: null }), 7)
  // Natural Earth's own zoom may bring a present-day place in earlier, never later.
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 400, sourceMinZoom: 2.7, populationSourceId: 'natural-earth-populated-places' }), 2.7)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 400, sourceMinZoom: 9, populationSourceId: 'natural-earth-populated-places' }), 4)
  assert.equal(settlementMinZoom({ isCapital: false, tier: 'town', globalRank: 400, sourceMinZoom: 2.7, populationSourceId: 'chandler' }), 4)
})
