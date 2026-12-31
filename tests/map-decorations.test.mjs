// The engraved map's decorations (src/components/atlas/world/map-decorations.ts): a period ship
// and a compass rose in free open sea, chosen by the city and settlement art pack's reviewed rules
// for the sea and the year. The rules below are pinned rows of the reviewed pack; the candidate
// points stand in for the engraved map pack's open-water points on a 1600 × 900 map.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  MAP_DECORATION_EDGE_PX,
  MAP_DECORATION_MAX_PROBES,
  MAP_DECORATION_MIN_SPACING_PX,
  inkDecorationPixels,
  placeMapDecorations,
  readDecorationCandidates,
  ruleCovers,
} = await import('../src/components/atlas/world/map-decorations.ts')
const { readSettlementArtMeta } = await import('../src/resources/world-settlement-art.ts')

const RULES = readSettlementArtMeta({
  available: true,
  buildFingerprint: '1d7e64b65e6ed70be7aad3a0af9e72b9fdf2deb4830898c2cc2feaba00e130d5',
  decorations: [
    { id: 'flourish-compass-classical-mediterranean', kind: 'flourish', flourishKind: 'compass-rose', assetKey: 'decor.compass-rose.classical', startYear: -800, endYear: 500, longitudeRanges: [[-20, 50]], latitudeRange: [15, 70], waterOnly: true, priority: 100, scale: 1 },
    { id: 'flourish-ship-classical-mediterranean', kind: 'flourish', flourishKind: 'period-ship', assetKey: 'decor.period-ship.classical-oared', startYear: -1199, endYear: 499, longitudeRanges: [[-20, 50]], latitudeRange: [15, 60], waterOnly: true, priority: 10, scale: 1.3 },
    { id: 'flourish-ship-medieval-oceania', kind: 'flourish', flourishKind: 'period-ship', assetKey: 'decor.period-ship.medieval-oceanian-canoe', startYear: 500, endYear: 1449, longitudeRanges: [[110, 180], [-180, -110]], latitudeRange: [-55, 10], waterOnly: true, priority: 20, scale: 1.3 },
    { id: 'flourish-ship-medieval-east-asian-seas', kind: 'flourish', flourishKind: 'period-ship', assetKey: 'decor.period-ship.medieval-junk', startYear: 500, endYear: 1449, longitudeRanges: [[95, 165]], latitudeRange: [-15, 55], waterOnly: true, priority: 10, scale: 1.3 },
    // A malformed rule never reaches the map.
    { id: 'broken', flourishKind: 'sea-serpent', assetKey: 'decor.sea-serpent', startYear: 0, endYear: 10, longitudeRanges: [[0, 1]], latitudeRange: [0, 1], priority: 1, scale: 1 },
  ],
  decorationCredit: null,
}).decorations

const AREA = { left: 0, top: 0, right: 1600, bottom: 900 }
const point = (id, x, y, longitude, latitude, rank) => ({ id, x, y, longitude, latitude, rank })
const FREE = () => ({ offMap: false, occupied: false, nearLand: false })

test('the pack rules are read strictly and match their seas and years', () => {
  assert.deepEqual(RULES.map((rule) => rule.id), ['flourish-compass-classical-mediterranean', 'flourish-ship-classical-mediterranean', 'flourish-ship-medieval-oceania', 'flourish-ship-medieval-east-asian-seas'])
  const ship = RULES.find((rule) => rule.id === 'flourish-ship-classical-mediterranean')
  assert.equal(ruleCovers(ship, 100, { longitude: 4, latitude: 38 }), true)
  assert.equal(ruleCovers(ship, 600, { longitude: 4, latitude: 38 }), false)
  assert.equal(ruleCovers(ship, 100, { longitude: -40, latitude: 38 }), false)
  // A sea across the antimeridian is covered on both sides.
  const canoe = RULES.find((rule) => rule.id === 'flourish-ship-medieval-oceania')
  assert.equal(ruleCovers(canoe, 1000, { longitude: -155, latitude: -24 }), true)
  assert.equal(ruleCovers(canoe, 1000, { longitude: 170, latitude: -24 }), true)
})

test('only open-water points in the open part of the map are candidates, best ranked first, each once', () => {
  const features = [
    { id: 1, geometry: { type: 'Point', coordinates: [4, 38] }, properties: { zone: 'open-water', rank: 40 } },
    { id: 2, geometry: { type: 'Point', coordinates: [10, 35] }, properties: { zone: 'open-water', rank: 7 } },
    { id: 2, geometry: { type: 'Point', coordinates: [10, 35] }, properties: { zone: 'open-water', rank: 7 } },
    { id: 3, geometry: { type: 'Point', coordinates: [5, 25] }, properties: { zone: 'desert', rank: 1 } },
    { id: 4, geometry: { type: 'Point', coordinates: [30, 34] }, properties: { zone: 'open-water', rank: 3 } },
    { id: 5, geometry: { type: 'Point', coordinates: [-60, 30] }, properties: { zone: 'open-water', rank: 2 } },
  ]
  const screen = { '4,38': [500, 400], '10,35': [700, 500], '30,34': [1580, 450], '-60,30': [Number.NaN, Number.NaN] }
  const project = (longitude, latitude) => {
    const [x, y] = screen[`${longitude},${latitude}`] ?? [0, 0]
    return { x, y }
  }
  const candidates = readDecorationCandidates(features, project, AREA)
  // The desert point is not sea; one is too close to the edge; one is on the far side of the globe.
  assert.deepEqual(candidates.map((candidate) => candidate.rank), [7, 40])
  // A card over the left of the map takes that part away.
  assert.deepEqual(readDecorationCandidates(features, project, { ...AREA, left: 600 }).map((candidate) => candidate.rank), [7])
  assert.equal(MAP_DECORATION_EDGE_PX, 72)
  // Too little open map: no decorations at all.
  assert.deepEqual(readDecorationCandidates(features, project, { left: 0, top: 0, right: 300, bottom: 900 }), [])
})

test('a ship of the period goes to the best free point, then a compass rose far from it', () => {
  const candidates = [
    point('a', 300, 300, 4, 38, 1),
    point('b', 500, 320, 6, 37, 2),
    point('c', 1300, 600, 18, 35, 3),
  ]
  const placed = placeMapDecorations(RULES, 100, candidates, FREE)
  assert.deepEqual(placed.map((placement) => [placement.kind, placement.assetKey, placement.ruleId]), [
    ['period-ship', 'decor.period-ship.classical-oared', 'flourish-ship-classical-mediterranean'],
    ['compass-rose', 'decor.compass-rose.classical', 'flourish-compass-classical-mediterranean'],
  ])
  // The rose skips the close point for one at least the spacing away.
  assert.equal(placed[1].x, 1300)
  assert.ok(Math.hypot(placed[0].x - placed[1].x, placed[0].y - placed[1].y) >= MAP_DECORATION_MIN_SPACING_PX)
  assert.equal(placed[1].rotation, 0)
  assert.ok(Math.abs(placed[0].rotation) <= 7)
  // The same view always gets the same decorations.
  assert.deepEqual(placeMapDecorations(RULES, 100, candidates, FREE), placed)
})

test('places, names, routes and land always win over a decoration', () => {
  const candidates = [point('a', 300, 300, 4, 38, 1), point('b', 1300, 600, 18, 35, 2)]
  const look = (candidate) => ({ offMap: false, occupied: candidate.id === 'a', nearLand: false })
  assert.deepEqual(placeMapDecorations(RULES, 100, candidates, look).map((placement) => placement.x), [1300])
  assert.deepEqual(placeMapDecorations(RULES, 100, candidates, () => ({ offMap: false, occupied: false, nearLand: true })), [])
})

test('a decoration that would hang past the rim of the globe waits for a point wholly on the map', () => {
  // The best point sits at the rim of the globe; the next one is well inside it.
  const candidates = [point('rim', 1380, 450, 40, 20, 1), point('inside', 700, 450, 10, 36, 2)]
  const look = (candidate) => ({ offMap: candidate.id === 'rim', occupied: false, nearLand: false })
  assert.deepEqual(placeMapDecorations(RULES, 100, candidates, look).map((placement) => placement.x), [700])
  assert.deepEqual(placeMapDecorations(RULES, 100, [candidates[0]], look), [])
})

test('a sea and year no rule covers stays undecorated, and each sea gets its own ship', () => {
  const mediterranean = [point('a', 300, 300, 4, 38, 1)]
  // In 800 CE the reviewed rules name no Mediterranean ship and no compass rose.
  assert.deepEqual(placeMapDecorations(RULES, 800, mediterranean, FREE), [])
  assert.deepEqual(placeMapDecorations(RULES, 1200, [point('j', 900, 400, 140, 30, 1)], FREE).map((placement) => placement.assetKey), ['decor.period-ship.medieval-junk'])
  assert.deepEqual(placeMapDecorations(RULES, 1000, [point('p', 900, 400, -155, -24, 1)], FREE).map((placement) => placement.assetKey), ['decor.period-ship.medieval-oceanian-canoe'])
})

test('points are looked at only when a rule could use them, and only so many per view', () => {
  let looks = 0
  const many = Array.from({ length: 400 }, (_, index) => point(`p${index}`, 300, 300, 4, 38, index))
  placeMapDecorations(RULES, 100, many, () => {
    looks += 1
    return { offMap: false, occupied: true, nearLand: false }
  })
  assert.equal(looks, MAP_DECORATION_MAX_PROBES)
  looks = 0
  placeMapDecorations(RULES, 800, many, () => {
    looks += 1
    return FREE()
  })
  assert.equal(looks, 0)
})

test('a drawing is recoloured in the map style ink: dark lines stay, light paper clears', () => {
  const pixels = new Uint8ClampedArray([
    20, 20, 20, 255,
    250, 250, 250, 255,
    120, 120, 120, 0,
  ])
  inkDecorationPixels(pixels, [122, 92, 55])
  assert.deepEqual([...pixels.slice(0, 3)], [122, 92, 55])
  assert.ok(pixels[3] > 230)
  assert.ok(pixels[7] < 10)
  assert.equal(pixels[11], 0)
})
