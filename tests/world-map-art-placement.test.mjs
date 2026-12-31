import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  MAP_ART_FAMILIES,
  MAP_ART_SNAPSHOT_YEARS,
  MAX_GROUND_GLYPHS_PER_TILE,
  assertCompleteFamilyCrosswalk,
  buildVisibilityMask,
  canonicalTileForPoint,
  effectivePlacementFamily,
  featherFamilyWeights,
  filterGroundGlyphsForTile,
  isVisibleAtSnapshot,
  modeledTreelineMeters,
  nearestMapArtSnapshotIndex,
  placementWeight,
  registerOpacity,
  reliefRegisterWeights,
  requiresCoastalContext,
  sampleGlobalCandidates,
  selectGroundSpritePart,
} from '../server/atlas/world/world-map-art-placement.mjs'

const reviewedCrosswalk = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/family-crosswalk.json', import.meta.url), 'utf8')).families

test('snapshot masks distinguish a valid zero from a missing visibility channel', () => {
  const mask = buildVisibilityMask(MAP_ART_SNAPSHOT_YEARS.map((_, index) => index !== 3))
  assert.equal(isVisibleAtSnapshot(mask, 2), true)
  assert.equal(isVisibleAtSnapshot(mask, 3), false)
  assert.throws(() => buildVisibilityMask([true]), /MAP_ART_VISIBILITY_SHAPE_INVALID/)
  assert.equal(nearestMapArtSnapshotIndex(1775), MAP_ART_SNAPSHOT_YEARS.indexOf(1700))
  assert.equal(nearestMapArtSnapshotIndex(1940), MAP_ART_SNAPSHOT_YEARS.indexOf(1950))
})

test('placement rejects water, cropland, built-up cells, cliffs, and trees above the modeled treeline', () => {
  const base = {
    family: 'mediterranean-woodland',
    latitude: 31.8,
    elevationMeters: 700,
    slopeDegrees: 12,
    isLand: true,
    baseDensity: 0.5,
  }
  assert.ok(placementWeight(base) > 0)
  assert.equal(placementWeight({ ...base, isLand: false }), 0)
  assert.equal(placementWeight({ ...base, isOpenWater: true }), 0)
  assert.equal(placementWeight({ ...base, cropland: true }), 0)
  assert.equal(placementWeight({ ...base, builtup: true }), 0)
  assert.equal(placementWeight({ ...base, slopeDegrees: 60 }), 0)
  assert.equal(placementWeight({ ...base, elevationMeters: modeledTreelineMeters(base.latitude) + 1 }), 0)
  assert.ok(placementWeight({ ...base, distanceToRiverKm: 2 }) > placementWeight(base))
})

test('delta and mangrove modifiers cannot leak unrelated vegetation onto a coast', () => {
  assert.equal(effectivePlacementFamily({ family: 'desert', isDelta: true }), 'flooded-grassland')
  assert.equal(effectivePlacementFamily({ family: 'mangrove', isIntertidal: false }), null)
  assert.equal(placementWeight({
    family: 'mangrove',
    latitude: 10,
    elevationMeters: 1,
    slopeDegrees: 1,
    isLand: true,
    isIntertidal: false,
    distanceToCoastKm: 1,
  }), 0)
  assert.ok(placementWeight({
    family: 'mangrove',
    latitude: 10,
    elevationMeters: 1,
    slopeDegrees: 1,
    isLand: true,
    isIntertidal: true,
    distanceToCoastKm: 1,
  }) > 0)
})

test('ecotones mix only the two neighboring families and remain symmetric', () => {
  const boundary = featherFamilyWeights({
    primaryFamily: 'mediterranean-woodland',
    neighborFamily: 'desert',
    signedDistanceKm: 0,
    featherWidthKm: 20,
  })
  assert.deepEqual(boundary, { 'mediterranean-woodland': 0.5, desert: 0.5 })
  const interior = featherFamilyWeights({
    primaryFamily: 'mediterranean-woodland',
    neighborFamily: 'desert',
    signedDistanceKm: 40,
    featherWidthKm: 20,
  })
  assert.deepEqual(Object.keys(interior).sort(), ['desert', 'mediterranean-woodland'])
  assert.equal(interior['mediterranean-woodland'], 1)
  assert.equal(interior.desert, 0)
})

test('global sampling is byte-stable, order-independent, and not seeded by a viewport or tile', () => {
  const visible = buildVisibilityMask(MAP_ART_SNAPSHOT_YEARS.map(() => true))
  const candidates = Array.from({ length: 200 }, (_, index) => ({
    id: `levant:${index}`,
    longitude: 34 + (index % 20) * 0.08,
    latitude: 30 + Math.floor(index / 20) * 0.08,
    family: index % 2 ? 'mediterranean-woodland' : 'desert',
    sprite: index % 2 ? 'mediterranean-woodland' : 'desert',
    weight: 0.82,
    visibilityMask: visible,
  }))
  const first = sampleGlobalCandidates(candidates, { seed: 'pack-v1', minimumDistanceKm: 5 })
  const reversed = sampleGlobalCandidates([...candidates].reverse(), { seed: 'pack-v1', minimumDistanceKm: 5 })
  assert.deepEqual(first, reversed)
  assert.deepEqual(first, sampleGlobalCandidates(candidates, { seed: 'pack-v1', minimumDistanceKm: 5 }))
  assert.equal(first.length, 169)
  assert.equal(
    createHash('sha256').update(JSON.stringify(first)).digest('hex'),
    '62fd9ed8eba2dcf8677ff609b7504a0c3b979b9357cefbb25d152d20b210343c',
    'the portable placement bytes must keep one golden digest on every runtime',
  )
  assert.notDeepEqual(first, sampleGlobalCandidates(candidates, { seed: 'pack-v2', minimumDistanceKm: 5 }))
})

test('tile filtering is deterministic and enforces the hard ground-glyph budget', () => {
  const visible = buildVisibilityMask(MAP_ART_SNAPSHOT_YEARS.map(() => true))
  const features = Array.from({ length: MAX_GROUND_GLYPHS_PER_TILE + 75 }, (_, index) => ({
    id: `glyph-${String(index).padStart(3, '0')}`,
    revealRank: index,
    visibilityMask: visible,
  }))
  const selected = filterGroundGlyphsForTile(features.reverse(), { year: 1457, zoom: 12 })
  assert.equal(selected.length, MAX_GROUND_GLYPHS_PER_TILE)
  assert.equal(selected[0].id, 'glyph-000')
  assert.equal(selected.at(-1).id, 'glyph-299')
})

test('register and relief handoffs are complementary rather than popping at z4 and z8', () => {
  for (const zoom of [3.6, 4, 4.4]) {
    assert.ok(Math.abs(registerOpacity('world', zoom) + registerOpacity('region', zoom) - 1) < 1e-9)
  }
  for (const zoom of [7.6, 8, 8.4]) {
    assert.ok(Math.abs(registerOpacity('region', zoom) + registerOpacity('battle', zoom) - 1) < 1e-9)
  }
  for (const zoom of [6.6, 7, 7.6, 8, 8.4]) {
    const relief = reliefRegisterWeights(zoom)
    assert.ok(Math.abs(relief.hachure + relief.hillshade - 1) < 1e-9)
    assert.ok(relief.hachure < 1 || relief.hillshade === 0)
    assert.ok(relief.hillshade < 1 || relief.hachure === 0)
  }
})

test('canonical ownership wraps the antimeridian without changing latitude', () => {
  assert.deepEqual(canonicalTileForPoint(180, 0, 2), canonicalTileForPoint(-180, 0, 2))
  assert.deepEqual(canonicalTileForPoint(540, 0, 2), canonicalTileForPoint(-180, 0, 2))
  assert.equal(canonicalTileForPoint(0, 0, 2).y, 2)
})

test('the art-family crosswalk must cover exactly the fourteen production biome ids', () => {
  const complete = Object.fromEntries(MAP_ART_FAMILIES.map((family) => [family, {
    artFamily: family,
    fallbackSubkit: 'fallback',
    sprite: `${family}-part-1`,
    parts: Array.from({ length: 8 }, (_, index) => [`${family}-part-${index + 1}`, 'fallback', `glyph-${index + 1}`]),
  }]))
  assert.equal(assertCompleteFamilyCrosswalk(complete), true)
  delete complete.tundra
  assert.throws(() => assertCompleteFamilyCrosswalk(complete), /MAP_ART_CROSSWALK_INCOMPLETE/)
})

test('reviewed sprite scopes keep regional vegetation inside its authentic geography', () => {
  const parts = [
    ['desert', 'sand-sea', 'glyph-a'],
    ['desert-alt', 'sand-sea', 'glyph-b'],
    ['desert-rocky-a', 'rocky-hamada', 'glyph-a'],
    ['desert-rocky-b', 'rocky-hamada', 'glyph-b'],
    ['desert-oasis-a', 'oasis', 'glyph-a'],
    ['desert-oasis-b', 'oasis', 'glyph-b'],
    ['desert-sonoran-a', 'sonoran-desert', 'glyph-a'],
    ['desert-sonoran-b', 'sonoran-desert', 'glyph-b'],
  ]
  const desert = {
    artFamily: 'desert',
    fallbackSubkit: 'sand-sea',
    sprite: 'desert',
    parts,
    spriteScopes: {
      'desert-oasis-a': { realms: ['Afrotropic', 'Indomalaya', 'Palearctic'], maximumAbsoluteLatitude: 35 },
      'desert-oasis-b': { realms: ['Afrotropic', 'Indomalaya', 'Palearctic'], maximumAbsoluteLatitude: 35 },
      'desert-sonoran-a': { ecoregionIds: ['435'] },
      'desert-sonoran-b': { ecoregionIds: ['435'] },
    },
  }
  const selections = (candidate) => new Set(Array.from({ length: 256 }, (_, index) => (
    selectGroundSpritePart({ desert }, { ...candidate, id: `${candidate.id}:${index}`, family: 'desert' })
  )))

  const australia = selections({ id: 'australia', ecoregionId: '210', realm: 'Australasia', latitude: -24 })
  assert.equal([...australia].some((sprite) => /oasis|sonoran/.test(sprite)), false)

  const gobi = selections({ id: 'gobi', ecoregionId: '824', realm: 'Palearctic', latitude: 44 })
  assert.equal([...gobi].some((sprite) => /oasis|sonoran/.test(sprite)), false)

  const sahara = selections({ id: 'sahara', ecoregionId: '763', realm: 'Palearctic', latitude: 25 })
  assert.equal([...sahara].some((sprite) => /oasis/.test(sprite)), true)
  assert.equal([...sahara].some((sprite) => /sonoran/.test(sprite)), false)

  const sonoran = selections({ id: 'sonoran', ecoregionId: '435', realm: 'Nearctic', latitude: 31 })
  assert.equal([...sonoran].some((sprite) => /sonoran/.test(sprite)), true)
  assert.equal([...sonoran].some((sprite) => /oasis/.test(sprite)), false)
})

test('pinned RESOLVE 2017 ECO_ID 791 permits shared palms only on the Eastern Mediterranean coast', () => {
  const parts = (candidate) => new Set(Array.from({ length: 512 }, (_, index) => (
    selectGroundSpritePart(reviewedCrosswalk, {
      ...candidate,
      id: `${candidate.id}:${index}`,
      family: 'mediterranean-woodland',
      realm: 'Palearctic',
      latitude: 31.5,
    })
  )))
  const coastalLevant = { id: 'gaza-coast', family: 'mediterranean-woodland', ecoregionId: '791', isCoastal: true }
  const inlandLevant = { id: 'levant-hills', family: 'mediterranean-woodland', ecoregionId: '791', isCoastal: false }
  const coastalIberia = { id: 'iberian-coast', family: 'mediterranean-woodland', ecoregionId: '803', isCoastal: true }

  assert.equal(requiresCoastalContext(reviewedCrosswalk, coastalLevant), true)
  assert.equal(requiresCoastalContext(reviewedCrosswalk, inlandLevant), true)
  assert.equal(requiresCoastalContext(reviewedCrosswalk, coastalIberia), false)
  assert.equal([...parts(coastalLevant)].some((sprite) => /palm/.test(sprite)), true)
  assert.equal([...parts(inlandLevant)].some((sprite) => /palm/.test(sprite)), false)
  assert.equal([...parts(coastalIberia)].some((sprite) => /palm/.test(sprite)), false)
})

test('sprite scopes reject unknown parts and malformed geographic restrictions', () => {
  const complete = Object.fromEntries(MAP_ART_FAMILIES.map((family) => [family, {
    artFamily: family,
    fallbackSubkit: 'fallback',
    sprite: `${family}-part-1`,
    parts: Array.from({ length: 8 }, (_, index) => [`${family}-part-${index + 1}`, 'fallback', `glyph-${index + 1}`]),
  }]))
  complete.desert.spriteScopes = { 'not-a-part': { realms: ['Palearctic'] } }
  assert.throws(() => assertCompleteFamilyCrosswalk(complete), /MAP_ART_SPRITE_SCOPE_INVALID:desert:not-a-part/)
  complete.desert.spriteScopes = { 'desert-part-1': { maximumAbsoluteLatitude: 91 } }
  assert.throws(() => assertCompleteFamilyCrosswalk(complete), /MAP_ART_SPRITE_SCOPE_INVALID:desert:desert-part-1/)
  complete.desert.spriteScopes = { 'desert-part-1': { misspelledRealm: ['Palearctic'] } }
  assert.throws(() => assertCompleteFamilyCrosswalk(complete), /MAP_ART_SPRITE_SCOPE_INVALID:desert:desert-part-1/)
  complete.desert.spriteScopes = { 'desert-part-1': { requiresCoast: 'sometimes' } }
  assert.throws(() => assertCompleteFamilyCrosswalk(complete), /MAP_ART_SPRITE_SCOPE_INVALID:desert:desert-part-1/)
})
