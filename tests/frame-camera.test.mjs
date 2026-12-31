// Where the atlas camera goes to frame something (src/components/atlas/world/frame-camera.ts):
// the box's centre lands in the middle of the open part of the map (the canvas minus the
// controls and the details card on either side), a single place is never zoomed past its
// limit nor pushed against an edge, a selected stop keeps a closer zoom the reader chose, and
// a box across the antimeridian frames the short way round.
//
// Paris, the Louvre, Calais and London are the pinned Three Musketeers points
// (server/corpus/three-musketeers-names.mjs).

import assert from 'node:assert/strict'
import test from 'node:test'

const { centreCamera, fitCamera, fitZoom, focusCamera } = await import('../src/components/atlas/world/frame-camera.ts')

const PARIS = [2.35222, 48.85667]
const LOUVRE = [2.33589, 48.86103]
const CALAIS = [1.85556, 50.9475]
const LONDON = [-0.1275, 51.50722]

function pointBox([longitude, latitude]) {
  return [longitude, latitude, longitude, latitude]
}

// Where a place lands on the canvas for a camera: Web Mercator, 512px world at zoom 0.
function project([longitude, latitude], camera, viewport) {
  const world = 512 * 2 ** camera.zoom
  const x = (value) => ((value + 180) / 360) * world
  const y = (value) => {
    const sine = Math.sin((value * Math.PI) / 180)
    return (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * world
  }
  return [x(longitude) - x(camera.center[0]) + viewport.width / 2, y(latitude) - y(camera.center[1]) + viewport.height / 2]
}

// The atlas at 1600 × 1000 beside the 256px rail: the top controls, the time bar, and a 360px
// card inset 12px on the right (then the same card on the left).
const RIGHT_CARD = { width: 1344, height: 1000, padding: { top: 80, right: 404, bottom: 140, left: 32 } }
const LEFT_CARD = { width: 1344, height: 1000, padding: { top: 80, right: 32, bottom: 140, left: 404 } }

function openCentre(viewport) {
  const { padding } = viewport
  return [(padding.left + viewport.width - padding.right) / 2, (padding.top + viewport.height - padding.bottom) / 2]
}

test('a single place lands in the middle of the open map at its zoom limit, whichever side the card is on', () => {
  for (const viewport of [RIGHT_CARD, LEFT_CARD]) {
    const camera = fitCamera(pointBox(PARIS), viewport, { maxZoom: 7 })
    // A box of no size fits at any zoom: the limit decides, never a runaway zoom.
    assert.equal(camera.zoom, 7)
    const [x, y] = project(PARIS, camera, viewport)
    const [centreX, centreY] = openCentre(viewport)
    assert.ok(Math.abs(x - centreX) < 0.5 && Math.abs(y - centreY) < 0.5, `Paris at ${x}, ${y}; open middle ${centreX}, ${centreY}`)
  }
  assert.equal(fitZoom(pointBox(PARIS), RIGHT_CARD), Infinity)
})

test('a spread of places fits the open map exactly, centred, never past the limit', () => {
  const box = [LONDON[0], PARIS[1], PARIS[0], LONDON[1]]
  const camera = fitCamera(box, RIGHT_CARD, { maxZoom: 10 })
  assert.ok(camera.zoom > 5 && camera.zoom < 8, `zoom ${camera.zoom}`)
  const corners = [project([box[0], box[3]], camera, RIGHT_CARD), project([box[2], box[1]], camera, RIGHT_CARD)]
  const { padding } = RIGHT_CARD
  const width = corners[1][0] - corners[0][0]
  const height = corners[1][1] - corners[0][1]
  const openWidth = RIGHT_CARD.width - padding.left - padding.right
  const openHeight = RIGHT_CARD.height - padding.top - padding.bottom
  // Fits both ways and fills one of them.
  assert.ok(width <= openWidth + 0.5 && height <= openHeight + 0.5)
  assert.ok(Math.abs(width - openWidth) < 0.5 || Math.abs(height - openHeight) < 0.5)
  assert.ok(corners[0][0] >= padding.left - 0.5 && corners[1][0] <= RIGHT_CARD.width - padding.right + 0.5)
  assert.ok(corners[0][1] >= padding.top - 0.5 && corners[1][1] <= RIGHT_CARD.height - padding.bottom + 0.5)
  // Paris and the Louvre are 1.3 km apart: fitting them stops at the limit.
  assert.equal(fitCamera([LOUVRE[0], PARIS[1], PARIS[0], LOUVRE[1]], RIGHT_CARD, { maxZoom: 10 }).zoom, 10)
})

test('a selected stop comes to a useful zoom, keeps a closer one, and is centred either way', () => {
  // Far out (the whole journey in view): zoom in to the stop's own zoom.
  assert.equal(focusCamera(pointBox(LONDON), RIGHT_CARD, { zoom: 7, currentZoom: 5.4 }).zoom, 7)
  // Already closer: stay there, only move.
  const kept = focusCamera(pointBox(LONDON), RIGHT_CARD, { zoom: 7, currentZoom: 9.5 })
  assert.equal(kept.zoom, 9.5)
  const [x, y] = project(LONDON, kept, RIGHT_CARD)
  const [centreX, centreY] = openCentre(RIGHT_CARD)
  assert.ok(Math.abs(x - centreX) < 0.5 && Math.abs(y - centreY) < 0.5)
  // Arriving, or walking on from a zoom an earlier stop chose, ignores the zoom the map
  // happened to be at, out as well as in.
  assert.equal(focusCamera(pointBox(LONDON), RIGHT_CARD, { zoom: 7, currentZoom: 12, exact: true }).zoom, 7)
  assert.equal(focusCamera(pointBox(LONDON), RIGHT_CARD, { zoom: 13, currentZoom: 7, exact: true }).zoom, 13)
  // A cluster naming Calais and London is never zoomed so close that one of them falls out.
  const cluster = [LONDON[0], CALAIS[1], CALAIS[0], LONDON[1]]
  const framed = focusCamera(cluster, RIGHT_CARD, { zoom: 7, currentZoom: 9.5 })
  assert.equal(framed.zoom, fitZoom(cluster, RIGHT_CARD))
  assert.ok(framed.zoom < 9.5)
})

test('a box across the antimeridian frames the short way round', () => {
  // Suva and Apia either side of 180°.
  const box = [178.44, -18.14, 188.24, -13.83]
  const camera = fitCamera(box, RIGHT_CARD, { maxZoom: 10 })
  assert.ok(camera.zoom > 4, `the Pacific pair must not frame the whole world, zoom ${camera.zoom}`)
  assert.ok(camera.center[0] >= -180 && camera.center[0] <= 180)
  // The open middle sits east of 178° or west of -172° (the short way), never near 0°.
  assert.ok(Math.abs(camera.center[0]) > 170, `centre ${camera.center[0]}`)
  const centred = centreCamera(box, { width: 800, height: 600, padding: { top: 0, right: 0, bottom: 0, left: 0 } }, 5)
  assert.ok(Math.abs(centred.center[0] - (-176.66)) < 0.01, `centre ${centred.center[0]}`)
})
