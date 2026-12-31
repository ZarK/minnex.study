// How far the engraved map's coarse rasters may be enlarged before they fade, and where the
// relief they carry hands over. The limits are the installed pack's own (rasterMaximumZoom 4,
// rasterTileSize 128, as its meta answers them).

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  closeReliefHillshadeStops,
  mapArtHillshadeCarriesCloseRelief,
  mapArtHillshadeStops,
  mapArtRasterFadeZooms,
  mapArtRasterMaximumZoom,
  mapArtRasterNativeZoom,
  mapArtRasterOpacityStops,
  multiplyZoomStops,
  zoomStopValue,
  zoomStopsExpression,
} from '../src/components/atlas/world/map-art-zoom.ts'

const PACK = { rasterMaximumZoom: 4, rasterTileSize: 128 }

test('a zoom-4 raster of 128-pixel tiles is drawn pixel for pixel at map zoom 2', () => {
  assert.equal(mapArtRasterNativeZoom(PACK), 2)
  assert.equal(mapArtRasterNativeZoom({ rasterMaximumZoom: 6, rasterTileSize: 512 }), 6)
})

test('the coast band, water depth and ground wash are gone before their tile edges show', () => {
  // Full strength through z5, where readers saw no steps; nothing left by z6.4, well before
  // the z7-z9 views where the zoom-4 tile edges showed as straight steps across the sea.
  assert.deepEqual(mapArtRasterFadeZooms(PACK), { from: 5.4, to: 6.4 })
  const coastBand = mapArtRasterOpacityStops(0.34, PACK)
  assert.equal(zoomStopValue(coastBand, 2), 0.34)
  assert.equal(zoomStopValue(coastBand, 5), 0.34)
  assert.ok(zoomStopValue(coastBand, 6) < 0.34 * 0.5)
  for (const zoom of [6.4, 7, 8.5, 9, 12]) assert.equal(zoomStopValue(coastBand, zoom), 0)
  assert.deepEqual(zoomStopsExpression(coastBand), ['interpolate', ['linear'], ['zoom'], 5.4, 0.34, 6.4, 0])
  // Past the fade the layers are left out, so they draw and load nothing at close zoom.
  assert.equal(mapArtRasterMaximumZoom(PACK), 6.4)
  // A pack with finer rasters keeps them longer.
  assert.deepEqual(mapArtRasterFadeZooms({ rasterMaximumZoom: 8, rasterTileSize: 256 }), { from: 10.4, to: 11.4 })
})

test('the pack\'s coarse relief model shades the overview under the glyphs, never an enlarged blur', () => {
  // At three fifths of its strength at overview zooms, where the model has detail, and gone by z6.4: the
  // engraved relief keeps drawing the hills at close zoom.
  const coarse = mapArtHillshadeStops(0.52, PACK)
  assert.ok(coarse)
  assert.equal(zoomStopValue(coarse, 3), 0.312)
  assert.equal(zoomStopValue(coarse, 5.4), 0.312)
  for (const zoom of [6.4, 7, 9]) assert.equal(zoomStopValue(coarse, zoom), 0)
  assert.equal(mapArtHillshadeCarriesCloseRelief(PACK), false)
  // A model with detail at close zoom carries the hand-over in full.
  const fine = { rasterMaximumZoom: 10, rasterTileSize: 256 }
  assert.equal(mapArtHillshadeCarriesCloseRelief(fine), true)
  const stops = mapArtHillshadeStops(0.52, fine)
  assert.ok(stops)
  assert.equal(zoomStopValue(stops, 6), 0.312)
  assert.equal(zoomStopValue(stops, 8.4), 0.52)
  assert.equal(zoomStopValue(stops, 11), 0.52)
  assert.equal(zoomStopValue(stops, 13.4), 0)
})

test('zoom curves multiply at every stop of either curve', () => {
  assert.deepEqual(closeReliefHillshadeStops(1), [[6.6, 0.6], [8.4, 1]])
  assert.deepEqual(multiplyZoomStops([[0, 1], [10, 0]], [[5, 1], [6, 0]]), [[0, 1], [5, 0.5], [6, 0], [10, 0]])
  assert.equal(zoomStopValue([[2, 4], [4, 8]], 1), 4)
  assert.equal(zoomStopValue([[2, 4], [4, 8]], 3), 6)
  assert.equal(zoomStopValue([[2, 4], [4, 8]], 9), 8)
})
