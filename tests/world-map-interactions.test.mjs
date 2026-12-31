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
  canonicalSelectionGeometryIsCurrent,
  directInteractionLayerIds,
  groundInteractionLayerIds,
  interactionDedupeKey,
  interactionLayerIds,
  landscapeLensHasSelectableGround,
  resolveMapInteraction,
  selectionCanUseListingGeometry,
  TERRITORY_COLOR_STATE_SOURCE_LAYERS,
} = await import('../src/components/atlas/world/map-interactions.ts')

function candidate(layerId, id, properties = {}) {
  return { layerId, featureId: id, properties: { id, ...properties }, value: `${layerId}:${id}` }
}

test('direct historical marks outrank broad ground in both lenses', () => {
  const realm = candidate('territories-fill', 'realm:khmer', { areaSqKm: 286_927 })
  const biome = candidate('biomes-fill', 'eco:cardamom', { ecoregionId: 'eco:cardamom' })
  const place = candidate('landmarks-points', 'place:angkor')
  assert.equal(resolveMapInteraction([realm, biome, place], 'history').primary.value, place.value)
  assert.equal(resolveMapInteraction([realm, biome, place], 'landscapes').primary.value, place.value)
})

test('every direct mark stays above realm and ecoregion ground', () => {
  const realm = candidate('territories-fill', 'realm:khmer', { areaSqKm: 286_927 })
  const biome = candidate('biomes-fill', 'eco:cardamom', { ecoregionId: 'eco:cardamom' })
  for (const lens of ['history', 'landscapes']) {
    const ground = lens === 'history' ? realm : biome
    for (const [index, layerId] of directInteractionLayerIds(lens).entries()) {
      const direct = candidate(layerId, `direct:${index}`)
      const result = resolveMapInteraction([ground, direct], lens)
      assert.equal(result.family, 'direct', `${lens}:${layerId}`)
      assert.equal(result.primary.value, direct.value, `${lens}:${layerId}`)
    }
  }
})

test('one settlement identity wins over landmarks and broad ground in both lenses', () => {
  const realm = candidate('territories-fill', 'realm:roma', { areaSqKm: 4_000_000 })
  const biome = candidate('biomes-fill', 'eco:mediterranean', { ecoregionId: 'eco:mediterranean' })
  const landmark = candidate('landmarks-points', 'landmark:forum')
  const dot = candidate('settlements-points', 'settlement:roma')
  const ring = candidate('settlements-capital-dots', 'settlement:roma', { capital: true })
  const label = candidate('settlements-labels', 'settlement:roma')
  const small = candidate('settlements-marks', 'settlement:roma')
  for (const lens of ['history', 'landscapes']) {
    const result = resolveMapInteraction([realm, biome, landmark, small, label, ring, dot], lens)
    assert.equal(result.primary.value, dot.value)
    assert.deepEqual(result.alsoHere, [])
  }
})

test('only settlement presentation layers collapse to one direct identity', () => {
  const id = 'shared-source-id'
  assert.equal(
    interactionDedupeKey('settlements-points', 'direct', id),
    interactionDedupeKey('settlements-labels', 'direct', id),
  )
  assert.equal(
    interactionDedupeKey('settlements-marks', 'direct', id),
    interactionDedupeKey('settlements-capital-dots', 'direct', id),
  )
  assert.notEqual(
    interactionDedupeKey('journey-markers', 'direct', id),
    interactionDedupeKey('journey-marker-badges', 'direct', id),
  )
  assert.notEqual(
    interactionDedupeKey('landmarks-points', 'direct', id),
    interactionDedupeKey('settlements-points', 'direct', id),
  )
})

test('only direct marks receive a widened hit target; broad fills remain exact-point targets', () => {
  const direct = directInteractionLayerIds('history')
  const ground = groundInteractionLayerIds('history')
  assert.equal(direct.includes('landmarks-points'), true)
  assert.equal(direct.includes('settlements-points'), true)
  assert.equal(direct.includes('settlements-capital-dots'), true)
  assert.equal(direct.includes('settlements-marks'), true)
  assert.equal(direct.includes('settlements-labels'), true)
  assert.equal(direct.includes('landmarks-points-minor'), true)
  assert.equal(direct.includes('gazetteer-area-labels'), true)
  // A roughly located place answers anywhere in its drawn area, as a direct mark.
  assert.equal(direct.includes('gazetteer-areas-fill'), true)
  assert.equal(ground.includes('gazetteer-areas-fill'), false)
  assert.equal(direct.includes('territories-fill'), false)
  assert.equal(ground.includes('territories-fill'), true)
  assert.equal(ground.includes('landmarks-points'), false)
})

test('history selects a realm and landscape mode selects an ecoregion without a chooser', () => {
  const realm = candidate('territories-fill', 'realm:khmer', { areaSqKm: 286_927 })
  const biome = candidate('biomes-fill', 'eco:cardamom', { ecoregionId: 'eco:cardamom' })
  const landUse = candidate('landuse-fill', 'landuse:cropland')
  const history = resolveMapInteraction([biome, landUse, realm], 'history')
  assert.equal(history.family, 'realm')
  assert.equal(history.primary.value, realm.value)
  assert.deepEqual(history.alsoHere, [])
  assert.equal(history.resolveAtPoint, false)

  const landscapes = resolveMapInteraction([realm, landUse, biome], 'landscapes')
  assert.equal(landscapes.family, 'landscape')
  assert.equal(landscapes.primary.value, biome.value)
  assert.deepEqual(landscapes.alsoHere, [])
  assert.equal(landscapes.resolveAtPoint, false)
})

test('engraved substrate layers can never become pointer or keyboard hit targets', () => {
  const artLayers = [
    'map-art-ground-art-world',
    'map-art-relief-art-region',
    'map-art-shore-art-battle',
    'map-art-water-depth',
    'map-art-coast-band',
    'map-art-biome-wash',
    'map-art-dem',
  ]
  for (const lens of ['history', 'landscapes']) {
    const eligible = interactionLayerIds(lens)
    assert.equal(eligible.some((layerId) => layerId.startsWith('map-art-')), false)
    assert.equal(directInteractionLayerIds(lens).some((layerId) => layerId.startsWith('map-art-')), false)
    assert.equal(groundInteractionLayerIds(lens).some((layerId) => layerId.startsWith('map-art-')), false)
    for (const [index, layerId] of artLayers.entries()) {
      assert.equal(resolveMapInteraction([candidate(layerId, `art:${index}`)], lens), null, `${lens}:${layerId}`)
    }
  }
})

test('overlapping realms choose the smallest area, dedupe tile copies, and disclose only realms', () => {
  const large = candidate('territories-fill', 'realm:large', { areaSqKm: 900 })
  const small = candidate('territories-fill', 'realm:small', { areaSqKm: 100 })
  const duplicateSmall = candidate('territories-fill', 'realm:small', { areaSqKm: 100 })
  const landUse = candidate('landuse-fill', 'landuse:farm')
  const result = resolveMapInteraction([large, duplicateSmall, landUse, small], 'history')
  assert.equal(result.primary.value, small.value)
  assert.deepEqual(result.alsoHere.map((entry) => entry.value), [large.value])
})

test('realm area ties use a stable semantic id', () => {
  const later = candidate('territories-fill', 'realm:z', { areaSqKm: 100 })
  const earlier = candidate('territories-fill', 'realm:a', { areaSqKm: 100 })
  assert.equal(resolveMapInteraction([later, earlier], 'history').primary.value, earlier.value)
})

test('hidden and effectively off layers cannot capture a click', () => {
  const realm = candidate('territories-fill', 'realm:khmer', { areaSqKm: 286_927 })
  const place = candidate('landmarks-points', 'place:angkor')
  assert.equal(resolveMapInteraction([realm], 'history', { territories: false }), null)
  assert.equal(resolveMapInteraction([realm], 'history', {}, { territories: 0 }), null)
  assert.equal(resolveMapInteraction([realm, place], 'history', {}, { landmarks: 0 }).primary.value, realm.value)
})

test('changing biome presentation never activates landscape targeting', () => {
  const realm = candidate('territories-fill', 'realm:khmer', { areaSqKm: 286_927 })
  const biome = candidate('biomes-fill', 'eco:cardamom', { ecoregionId: 'eco:cardamom' })
  assert.equal(resolveMapInteraction([realm, biome], 'history', { biomes: true }, { biomes: 1 }).primary.value, realm.value)
  assert.equal(interactionLayerIds('history').includes('biomes-fill'), false)
  assert.equal(interactionLayerIds('landscapes').includes('biomes-fill'), true)
})

test('a presentation-only biome wash requests exact point resolution', () => {
  const wash = candidate('biomes-fill', 'biome-class:1')
  const exact = candidate('biomes-fill', 'eco:cardamom', { ecoregionId: 'eco:cardamom' })
  assert.equal(resolveMapInteraction([wash], 'landscapes').resolveAtPoint, true)
  assert.equal(resolveMapInteraction([exact], 'landscapes').resolveAtPoint, false)
})

test('broad selections wait for canonical geometry instead of borrowing listing points', () => {
  for (const id of [
    'territory:khmer',
    'country:KHM',
    'landuse:1500:12',
    'periodlanduse:1500:cropland',
    'biome:401',
  ]) {
    assert.equal(selectionCanUseListingGeometry(id), false, id)
  }
  assert.equal(selectionCanUseListingGeometry('landmark:Q163911'), true)
  assert.equal(selectionCanUseListingGeometry('activity:sample'), true)
})

test('nearest-snapshot land use keeps canonical geometry while that semantic snapshot is rendered', () => {
  const id = 'periodlanduse:1500:cropland'
  const snapshotTime = { startYear: 1500, endYear: 1500 }
  assert.equal(canonicalSelectionGeometryIsCurrent(id, snapshotTime, 1537, true), true)
  assert.equal(canonicalSelectionGeometryIsCurrent(id, snapshotTime, 1537, false), false)
  assert.equal(canonicalSelectionGeometryIsCurrent('territory:khmer', { startYear: 1475, endYear: 1539 }, 1537, false), true)
  assert.equal(canonicalSelectionGeometryIsCurrent('territory:khmer', { startYear: 1475, endYear: 1539 }, 1540, false), false)
})

test('landscape targeting requires installed, visible, effective biome ground', () => {
  assert.equal(landscapeLensHasSelectableGround(true, true, 0.84), true)
  assert.equal(landscapeLensHasSelectableGround(false, true, 0.84), false)
  assert.equal(landscapeLensHasSelectableGround(true, false, 0.84), false)
  assert.equal(landscapeLensHasSelectableGround(true, true, 0), false)
})

test('territory color state covers both fills and the separate boundary source layer', () => {
  assert.deepEqual(TERRITORY_COLOR_STATE_SOURCE_LAYERS, ['territories', 'territory-boundaries'])
})

test('a journey the reader asked for answers before every world layer, and authored routes are gone', () => {
  const history = directInteractionLayerIds('history')
  assert.equal(history[0], 'journey-markers')
  assert.equal(history[1], 'journey-marker-badges')
  // The place name written beside a disc picks its stop too, before any city's own label.
  assert.equal(history[2], 'journey-marker-names')
  assert.equal(interactionLayerIds('history').includes('journey-cluster-members'), false)
  for (const retired of ['chronology-markers', 'corpus-stops', 'corpus-places-points']) {
    assert.equal(interactionLayerIds('history').includes(retired), false, retired)
  }
  const marker = candidate('journey-markers', 'journey-marker:1')
  const settlement = candidate('settlements-points', 'settlement:roma')
  assert.equal(resolveMapInteraction([settlement, marker], 'history').primary.value, marker.value)
})
