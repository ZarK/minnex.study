// Ground style contract (src/components/atlas/world/world-map-ground.ts): land and
// coastline come from physical Natural Earth geometry; modern admin-0 lines are a
// distinct opt-in layer. Country polygons never paint the landmass. The shore is a second
// pass: the open sea, cut from the same land, and the coastline draw over the historical
// fills, so a coarse realm outline ends at the drawn coast.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { WORLD_BASEMAP_STYLES } = await import('../src/components/atlas/world/basemap-styles.ts')
const {
  BORDERS_TODAY_LAYER_ID,
  COASTAL_RIPPLE_LAYER_IDS,
  COASTLINE_INNER_INK_LAYER_ID,
  COASTLINE_LAYER_ID,
  COASTLINE_RIPPLE_INNER_LAYER_ID,
  COASTLINE_RIPPLE_MID_LAYER_ID,
  COASTLINE_RIPPLE_OUTER_LAYER_ID,
  COASTLINE_SHALLOW_TINT_LAYER_ID,
  COASTLINE_WASH_LAYER_ID,
  LAND_FILL_LAYER_ID,
  LAND_STAND_IN_LAYER_ID,
  PHYSICAL_COASTLINE_SOURCE_ID,
  PHYSICAL_LAND_SOURCE_ID,
  SEA_FILL_LAYER_ID,
  WORLD_BASEMAP_SOURCE_ID,
  WORLD_SEA_SOURCE_ID,
  WORLD_SEA_SOURCE_LAYER,
  WORLD_SEA_TILE_TEMPLATE,
  WORLD_SEA_URL,
  groundLayers,
  landStandInLayer,
  landStandInVisible,
  replacePatternImage,
  seaTilesFromAnswer,
  shoreLayers,
  shorePaintEntries,
} = await import('../src/components/atlas/world/world-map-ground.ts')

test('the ground is land, not country polygons', () => {
  const parchment = WORLD_BASEMAP_STYLES.find((style) => style.id === 'parchment')
  const layers = groundLayers(parchment.colors)
  assert.deepEqual(layers.map((layer) => layer.id), [LAND_FILL_LAYER_ID, BORDERS_TODAY_LAYER_ID])
  assert.equal(layers.some((layer) => layer.id === 'countries-fill' || layer.id === 'countries-line'), false)

  const land = layers.find((layer) => layer.id === LAND_FILL_LAYER_ID)
  assert.equal(land.source, PHYSICAL_LAND_SOURCE_ID)
  assert.notEqual(land.source, WORLD_BASEMAP_SOURCE_ID)

  const borders = layers.find((layer) => layer.id === BORDERS_TODAY_LAYER_ID)
  assert.equal(borders.source, WORLD_BASEMAP_SOURCE_ID)
  assert.equal(borders.layout.visibility, 'none')
})

test('the shore paints the open sea, engraved coastal ripples, and double-ink coastline from the installed land', () => {
  const parchment = WORLD_BASEMAP_STYLES.find((style) => style.id === 'parchment')
  const layers = shoreLayers(parchment.colors)
  assert.deepEqual(layers.map((layer) => layer.id), [
    SEA_FILL_LAYER_ID,
    COASTLINE_SHALLOW_TINT_LAYER_ID,
    COASTLINE_RIPPLE_OUTER_LAYER_ID,
    COASTLINE_RIPPLE_MID_LAYER_ID,
    COASTLINE_RIPPLE_INNER_LAYER_ID,
    COASTLINE_WASH_LAYER_ID,
    COASTLINE_LAYER_ID,
    COASTLINE_INNER_INK_LAYER_ID,
  ])
  assert.deepEqual([...COASTAL_RIPPLE_LAYER_IDS], [
    COASTLINE_SHALLOW_TINT_LAYER_ID,
    COASTLINE_RIPPLE_OUTER_LAYER_ID,
    COASTLINE_RIPPLE_MID_LAYER_ID,
    COASTLINE_RIPPLE_INNER_LAYER_ID,
  ])

  const sea = layers.find((layer) => layer.id === SEA_FILL_LAYER_ID)
  assert.equal(sea.source, WORLD_SEA_SOURCE_ID)
  assert.equal(sea['source-layer'], WORLD_SEA_SOURCE_LAYER)
  assert.equal(sea.paint['fill-color'], parchment.colors.water)
  assert.equal(sea.paint['fill-opacity'], 1)
  // Hidden until the server's sea answer names its tiles: no requests, no painted sea
  // without land to cut it from.
  assert.equal(sea.layout.visibility, 'none')
  assert.match(WORLD_SEA_TILE_TEMPLATE, /^\/api\/atlas\/world\/sea\/\{z\}\/\{x\}\/\{y\}\.pbf$/)

  for (const coastLayer of layers.slice(1)) {
    assert.equal(coastLayer.source, PHYSICAL_COASTLINE_SOURCE_ID)
    assert.notEqual(coastLayer.source, WORLD_BASEMAP_SOURCE_ID)
  }
  const coast = layers.find((layer) => layer.id === COASTLINE_LAYER_ID)
  assert.equal(coast.paint['line-color'], parchment.colors.coastInk)
  const paintIds = shorePaintEntries(parchment.colors).map(([layerId]) => layerId)
  assert.deepEqual(paintIds, layers.map((layer) => layer.id))
})

test('every basemap preset can paint the split ground without claiming country fills', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const layers = groundLayers(style.colors)
    const land = layers.find((layer) => layer.id === LAND_FILL_LAYER_ID)
    const borders = layers.find((layer) => layer.id === BORDERS_TODAY_LAYER_ID)
    assert.equal(land.paint['fill-color'], style.colors.land)
    assert.equal(borders.paint['line-color'], style.colors.boundary)
    assert.equal(borders.layout.visibility, 'none')
    const sea = shoreLayers(style.colors).find((layer) => layer.id === SEA_FILL_LAYER_ID)
    assert.equal(sea.paint['fill-color'], style.colors.water)
  }
})

test('until the installed land arrives, the painted sea\'s tiles carry the ground in the land\'s own colour', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const standIn = landStandInLayer(style.colors)
    const land = groundLayers(style.colors).find((layer) => layer.id === LAND_FILL_LAYER_ID)
    assert.equal(standIn.id, LAND_STAND_IN_LAYER_ID)
    assert.equal(standIn.type, 'background')
    // The land's own colour and strength over the water, so the hand-over shows no seam.
    assert.equal(standIn.paint['background-color'], land.paint['fill-color'])
    assert.equal(standIn.paint['background-opacity'], land.paint['fill-opacity'])
    assert.equal(standIn.layout.visibility, 'none')
  }
  // Only between the sea's first tiles and the land, and never without the sea to cut the coast.
  assert.equal(landStandInVisible({ seaShown: true, seaTilesLoaded: true, landLoaded: false }), true)
  assert.equal(landStandInVisible({ seaShown: true, seaTilesLoaded: false, landLoaded: false }), false)
  assert.equal(landStandInVisible({ seaShown: true, seaTilesLoaded: true, landLoaded: true }), false)
  assert.equal(landStandInVisible({ seaShown: false, seaTilesLoaded: true, landLoaded: false }), false)
})

test('the small sea answer names the versioned tiles, or keeps the sea hidden', () => {
  assert.equal(WORLD_SEA_URL, '/api/atlas/world/sea')
  const versioned = '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=Pleiades%204.1%20%2F%20Natural%20Earth%205.1.2'
  assert.equal(seaTilesFromAnswer({ installed: true, tiles: versioned }), versioned)
  // An installed ground whose answer names no tiles still has its sea at the plain address.
  assert.equal(seaTilesFromAnswer({ installed: true }), WORLD_SEA_TILE_TEMPLATE)
  assert.equal(seaTilesFromAnswer({ installed: true, tiles: 'https://elsewhere.example/{z}/{x}/{y}.pbf' }), WORLD_SEA_TILE_TEMPLATE)
  for (const answer of [{ installed: false }, null, undefined, 'installed', { tiles: versioned }]) {
    assert.equal(seaTilesFromAnswer(answer), null)
  }
})

test('a baked ground pattern is replaced, never patched in place', () => {
  const calls = []
  const images = new Set()
  const host = {
    hasImage: (id) => images.has(id),
    addImage: (id, image) => { calls.push(['add', id, image]); images.add(id) },
    removeImage: (id) => { calls.push(['remove', id]); images.delete(id) },
    updateImage: (id) => { calls.push(['update', id]) },
  }
  replacePatternImage(host, 'paper-grain-water-engraved', 'parchment water')
  replacePatternImage(host, 'paper-grain-water-engraved', 'midnight water')
  assert.deepEqual(calls, [
    ['add', 'paper-grain-water-engraved', 'parchment water'],
    ['remove', 'paper-grain-water-engraved'],
    ['add', 'paper-grain-water-engraved', 'midnight water'],
  ])
})
