// The atlas place's pure decisions (src/screens/atlas-map-context.ts): what `sel=` names,
// which kind of map object a world map feature id is, how far a selection may be framed,
// how much of the map the floating controls and the details card (on either side, or as a
// bottom sheet) cover, and how a camera kept in history reads back. Plus the background-map choices that must never become the next startup default.

import assert from 'node:assert/strict'
import test from 'node:test'

import { changedBackgroundSourceIds, durableBackgroundMapSelection } from '../src/domain/background-maps.ts'
import {
  ATLAS_CAMERA_VIEW_KEY,
  REALM_FRAME_MAX_ZOOM,
  REGION_FRAME_MAX_ZOOM,
  SITE_FRAME_MAX_ZOOM,
  CITY_FRAME_MAX_ZOOM,
  atlasCameraFrom,
  atlasEntryTitle,
  detailsCover,
  featureSelectionFor,
  frameMaxZoom,
  framePadding,
  parseAtlasSelection,
  placeSelectionFor,
  worldFeatureKind,
} from '../src/screens/atlas-map-context.ts'

test('every world map feature id names the kind of thing it is', () => {
  assert.equal(worldFeatureKind('territory:1234'), 'realm')
  assert.equal(worldFeatureKind('country:KHM'), 'realm')
  assert.equal(worldFeatureKind('settlement:roma'), 'city')
  assert.equal(worldFeatureKind('landmark:Q163911'), 'find')
  assert.equal(worldFeatureKind('pleiades:423025'), 'find')
  assert.equal(worldFeatureKind('activity:-2400:30:12'), 'find')
  assert.equal(worldFeatureKind('biome:401'), 'landscape')
  assert.equal(worldFeatureKind('landuse:1500:12'), 'landscape')
  assert.equal(worldFeatureKind('periodlanduse:1500:cropland'), 'landscape')
  assert.equal(worldFeatureKind('river:nile'), 'landscape')
  assert.equal(worldFeatureKind('Q2277'), null)
  assert.equal(worldFeatureKind('route:paul'), null)
})

test('a selection written for a map object reads back to the same world map feature', () => {
  assert.equal(featureSelectionFor('territory:1234'), 'realm:territory:1234')
  assert.deepEqual(parseAtlasSelection('realm:territory:1234'), { kind: 'feature', featureKind: 'realm', featureId: 'territory:1234' })
  assert.deepEqual(parseAtlasSelection(featureSelectionFor('settlement:roma')), { kind: 'feature', featureKind: 'city', featureId: 'settlement:roma' })
  // The written kind is a label; the feature id decides what opens.
  assert.deepEqual(parseAtlasSelection('city:territory:1234'), { kind: 'feature', featureKind: 'realm', featureId: 'territory:1234' })
  assert.equal(featureSelectionFor('Q2277'), null)
})

test('a place from the books round-trips, and unreadable selections select nothing', () => {
  assert.equal(placeSelectionFor('bible:place:jerusalem'), 'place:bible:place:jerusalem')
  assert.deepEqual(parseAtlasSelection('place:bible:place:jerusalem'), { kind: 'place', placeId: 'bible:place:jerusalem' })
  for (const unreadable of [undefined, null, '', 'place:', 'realm:', 'realm:Q2277', 'stop:3', 'nonsense']) {
    assert.equal(parseAtlasSelection(unreadable), null, String(unreadable))
  }
})

test('framing never dives deeper than the kind allows', () => {
  assert.equal(frameMaxZoom({ featureId: 'territory:1' }), REALM_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({ featureId: 'country:FRA' }), REALM_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({ featureId: 'river:nile' }), REGION_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({ featureId: 'biome:401' }), REGION_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({ featureId: 'activity:sample' }), REGION_FRAME_MAX_ZOOM)
  // A city opens at regional context: its neighbours, coast and realm around it.
  assert.equal(frameMaxZoom({ featureId: 'settlement:roma' }), CITY_FRAME_MAX_ZOOM)
  assert.ok(CITY_FRAME_MAX_ZOOM >= 7 && CITY_FRAME_MAX_ZOOM <= 8)
  assert.equal(frameMaxZoom({ featureId: 'landmark:Q1' }), SITE_FRAME_MAX_ZOOM)
  // A notable place of a city class (Byzantium) opens as the city it is.
  assert.equal(frameMaxZoom({ featureId: 'landmark:Q23725', placeClass: 'city' }), CITY_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({ approximate: true }), REGION_FRAME_MAX_ZOOM)
  assert.equal(frameMaxZoom({}), SITE_FRAME_MAX_ZOOM)
  assert.equal(REGION_FRAME_MAX_ZOOM, 6)
  assert.equal(SITE_FRAME_MAX_ZOOM, 10)
})

test('the card is read from where it is drawn: either side, or a bottom sheet', () => {
  // The map stage starts right of the 256px rail in a 1600 × 1000 window.
  const stage = { left: 256, top: 0, right: 1600, bottom: 1000 }
  // A 360px card inset 12px on the right, and the same card on the left.
  assert.deepEqual(detailsCover(stage, { left: 1228, top: 72, right: 1588, bottom: 420 }), { side: 'right', size: 372 })
  assert.deepEqual(detailsCover(stage, { left: 268, top: 72, right: 628, bottom: 420 }), { side: 'left', size: 372 })
  // A phone's bottom sheet spans the width and covers the map up to its top edge.
  assert.deepEqual(detailsCover({ left: 0, top: 0, right: 390, bottom: 780 }, { left: 0, top: 430, right: 390, bottom: 772 }), { side: 'bottom', size: 350 })
  assert.equal(detailsCover(stage, null), null)
  assert.equal(detailsCover(stage, { left: 300, top: 10, right: 300, bottom: 10 }), null)
})

test('the frame leaves room for the floating card, the controls and the time bar', () => {
  const right = framePadding({ width: 1200, height: 800 }, { details: { side: 'right', size: 372 }, bottomControlsHeight: 100, topControlsHeight: 48 })
  assert.deepEqual(right, { top: 80, right: 32 + 372, bottom: 132, left: 32 })
  const left = framePadding({ width: 1200, height: 800 }, { details: { side: 'left', size: 372 }, bottomControlsHeight: 100, topControlsHeight: 48 })
  assert.deepEqual(left, { top: 80, right: 32, bottom: 132, left: 32 + 372 })
  // Nothing selected: nothing reserved for a card.
  assert.deepEqual(framePadding({ width: 1200, height: 800 }, { details: null, bottomControlsHeight: 100, topControlsHeight: 48 }), { top: 80, right: 32, bottom: 132, left: 32 })
  const sheet = framePadding({ width: 375, height: 700 }, { details: { side: 'bottom', size: 300 }, bottomControlsHeight: 60, topControlsHeight: 48 })
  assert.equal(sheet.right, 32)
  // A sheet and the bars may not leave less than a third of the map open.
  assert.ok(sheet.top + sheet.bottom <= 700 * (2 / 3) + 1)
  const tiny = framePadding({ width: 420, height: 300 }, { details: { side: 'right', size: 372 }, bottomControlsHeight: 100, topControlsHeight: 48 })
  assert.ok(tiny.left + tiny.right <= 420 * (2 / 3) + 1)
  assert.ok(tiny.top + tiny.bottom <= 300 * (2 / 3) + 1)
})

test('a camera kept in history reads back clamped, and anything else is no camera', () => {
  assert.equal(ATLAS_CAMERA_VIEW_KEY, 'atlas-camera')
  assert.deepEqual(atlasCameraFrom({ longitude: 12.5, latitude: 41.9, zoom: 6, bearing: 10, pitch: 20 }), { longitude: 12.5, latitude: 41.9, zoom: 6, bearing: 10, pitch: 20 })
  assert.deepEqual(atlasCameraFrom({ longitude: 400, latitude: -95, zoom: 30 }), { longitude: 180, latitude: -85, zoom: 18 })
  for (const notACamera of [undefined, null, 'camera', {}, { longitude: 1, latitude: 2 }, { longitude: Number.NaN, latitude: 2, zoom: 3 }]) {
    assert.equal(atlasCameraFrom(notACamera), null)
  }
})

test('an atlas entry is titled by what is selected and the year', () => {
  assert.equal(atlasEntryTitle('Roman Empire', '48 CE'), 'Roman Empire · 48 CE')
  assert.equal(atlasEntryTitle(null, '450 BCE'), 'Map · 450 BCE')
  assert.equal(atlasEntryTitle('  ', '450 BCE'), 'Map · 450 BCE')
})

test('optional analytical and comparison layers never become the next startup default', () => {
  const durable = durableBackgroundMapSelection({
    foundationId: 'nasa-blue-marble-relief',
    terrainEnabled: true,
    terrainExaggeration: 0.85,
    environmentVisibility: { 'nasa-modis-ndvi': true },
    sourceDates: { 'nasa-modis-ndvi': '2024-06-01' },
    comparison: { sourceId: 'nasa-modis-ndvi', mode: 'swipe', position: 0.5 },
  })

  assert.deepEqual(durable.environmentVisibility, {})
  assert.equal(durable.comparison, null)
  assert.equal(durable.foundationId, 'nasa-blue-marble-relief')
  assert.equal(durable.terrainEnabled, true)
  assert.deepEqual(durable.sourceDates, { 'nasa-modis-ndvi': '2024-06-01' })
})

test('changing Croplands does not retry an unchanged dismissed MODIS source', () => {
  const sources = [
    { id: 'nasa-modis-ndvi', type: 'raster' },
    { id: 'nasa-modis-croplands', type: 'raster' },
    { id: 'aws-terrarium', type: 'raster-dem' },
  ]
  const previous = {
    foundationId: 'local-atlas',
    terrainEnabled: false,
    terrainExaggeration: 0.85,
    environmentVisibility: { 'nasa-modis-ndvi': true },
    sourceDates: { 'nasa-modis-ndvi': '2024-06-01' },
    comparison: null,
  }
  const next = {
    ...previous,
    environmentVisibility: {
      ...previous.environmentVisibility,
      'nasa-modis-croplands': true,
    },
  }

  assert.deepEqual([...changedBackgroundSourceIds(previous, next, sources)], ['nasa-modis-croplands'])
})

test('changing the failed source date creates a source-scoped retry boundary', () => {
  const sources = [{ id: 'nasa-modis-ndvi', type: 'raster' }]
  const previous = {
    foundationId: 'local-atlas',
    terrainEnabled: false,
    terrainExaggeration: 0.85,
    environmentVisibility: { 'nasa-modis-ndvi': true },
    sourceDates: { 'nasa-modis-ndvi': '2024-06-01' },
    comparison: null,
  }
  const next = {
    ...previous,
    sourceDates: { 'nasa-modis-ndvi': '2024-07-01' },
  }

  assert.deepEqual([...changedBackgroundSourceIds(previous, next, sources)], ['nasa-modis-ndvi'])
})
