// How the atlas shows a layer the Library asked for (src/screens/atlas-layer-request.ts): the
// layer must be plainly in view when the atlas opens, not merely switched on somewhere it can
// hardly be seen. Runs the TypeScript module directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

const { ATLAS_LAYER_REQUESTS } = await import('../src/screens/app-routes.ts')
const {
  OVERVIEW_ZOOM,
  layerRequestView,
  requestedWorldLayer,
} = await import('../src/screens/atlas-layer-request.ts')

// The first years the world map's own sources draw anything, as /api/atlas/world/meta reports
// them for the installed world index.
const firstYears = { territories: -3399, settlements: -3699, activity: -52010 }

test('every request names the world layer it turns on, or none for the map art, its decorations, terrain relief, and the live detail', () => {
  for (const request of ATLAS_LAYER_REQUESTS) {
    const layer = requestedWorldLayer(request)
    if (request === 'map-art' || request === 'decorations' || request === 'terrain' || request === 'live') assert.equal(layer, null, request)
    else assert.ok(layer, request)
  }
  // The ancient places are drawn among the places.
  assert.equal(requestedWorldLayer('ancient-places'), 'landmarks')
  assert.equal(requestedWorldLayer('biomes'), 'biomes')
})

test('a world-wide layer asked for from close in eases out to a continent; a reader already far out keeps the view', () => {
  // Southern England, zoomed in, 1610 CE: the landscapes would hardly show there.
  assert.deepEqual(layerRequestView('biomes', { zoom: 7.2, year: 1610, firstYears }), { frame: null, zoomOut: OVERVIEW_ZOOM, year: null })
  assert.deepEqual(layerRequestView('settlements', { zoom: 5, year: 1610, firstYears }), { frame: null, zoomOut: OVERVIEW_ZOOM, year: null })
  assert.deepEqual(layerRequestView('map-art', { zoom: 9, year: 1610, firstYears }), { frame: null, zoomOut: OVERVIEW_ZOOM, year: null })
  // At a continent or farther the reader's camera stays.
  assert.deepEqual(layerRequestView('biomes', { zoom: OVERVIEW_ZOOM, year: 1610, firstYears }), { frame: null, zoomOut: null, year: null })
  assert.deepEqual(layerRequestView('landmarks', { zoom: 1.35, year: 1610, firstYears }), { frame: null, zoomOut: null, year: null })
})

test('a layer that follows the year opens no earlier than its first records, and keeps a late year', () => {
  assert.deepEqual(layerRequestView('settlements', { zoom: 2, year: -9000, firstYears }), { frame: null, zoomOut: null, year: -3699 })
  assert.deepEqual(layerRequestView('territories', { zoom: 2, year: -5000, firstYears }), { frame: null, zoomOut: null, year: -3399 })
  // After the last record a layer still shows the latest it has (cities and borders today).
  assert.deepEqual(layerRequestView('settlements', { zoom: 2, year: 2026, firstYears }), { frame: null, zoomOut: null, year: null })
  // Landscapes today and the land-use snapshots have no first year to move to.
  assert.deepEqual(layerRequestView('biomes', { zoom: 2, year: -9000, firstYears }), { frame: null, zoomOut: null, year: null })
  // Without the source years the year stays.
  assert.deepEqual(layerRequestView('settlements', { zoom: 2, year: -9000 }), { frame: null, zoomOut: null, year: null })
})

test('the ancient places open on their lands, in a year when many of them are known', () => {
  // What /api/atlas/ancient-places answers for the installed Pleiades 4.1 gazetteer.
  const ancientPlaces = { bounds: [-6.625583, 22.746725907300995, 62.185366, 54.944693], years: { from: -329, to: 640, busiest: 71 } }
  // From London in 1610 CE: the frame moves to their lands and the year to their busiest.
  assert.deepEqual(layerRequestView('ancient-places', { zoom: 7.2, year: 1610, firstYears, ancientPlaces }), { frame: ancientPlaces.bounds, zoomOut: null, year: 71 })
  // A year that already shows many of them stays; the frame still brings their lands into view.
  assert.deepEqual(layerRequestView('ancient-places', { zoom: 1.35, year: -200, firstYears, ancientPlaces }), { frame: ancientPlaces.bounds, zoomOut: null, year: null })
  // The span's edges count as inside it.
  assert.equal(layerRequestView('ancient-places', { zoom: 4, year: -329, ancientPlaces }).year, null)
  assert.equal(layerRequestView('ancient-places', { zoom: 4, year: 641, ancientPlaces }).year, 71)
  // Without the gazetteer's answer they behave like any world-wide places layer.
  assert.deepEqual(layerRequestView('ancient-places', { zoom: 7.2, year: 1610, firstYears, ancientPlaces: null }), { frame: null, zoomOut: OVERVIEW_ZOOM, year: null })
})

test('the live detail keeps the reader’s camera and year: it is seen close in', () => {
  assert.deepEqual(layerRequestView('live', { zoom: 12, year: 1850, firstYears }), { frame: null, zoomOut: null, year: null })
})
