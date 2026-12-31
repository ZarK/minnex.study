// How the world map paints the sea over historical fills, lights up a selected area, and
// draws named places (src/components/atlas/world/WorldMap.tsx with world-map-ground.ts,
// world-map-places.ts, map-interactions.ts and basemap-styles.ts). The sea tiles themselves
// are covered in tests/world-sea-tiles.test.mjs and the carried coasts in
// tests/world-realm-coasts.test.mjs; this pins the map side: the painted sea is the water of
// every preset and hides the fills it covers from the pointer too, a selected realm is lit
// from the tiles that draw its fill, the engraved sea art rides above the sea, and places
// wear the plate's own ink and wait for a close view when they are many.

import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { register } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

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

const { WORLD_BASEMAP_STYLES } = await import('../src/components/atlas/world/basemap-styles.ts')
const { WORLD_LAYER_OPACITY_BINDINGS } = await import('../src/components/atlas/world/world-layer-opacity.ts')
const {
  GAZETTEER_MIN_ZOOM,
  gazetteerPlaceLayout,
  gazetteerPlacePaint,
  placeLabelPaint,
  placeMarkPaint,
} = await import('../src/components/atlas/world/world-map-places.ts')
const {
  MARK_DISC_IMAGE_ID,
  capitalDotPaint,
  majorSettlementMarkPaint,
  markDiscImage,
  selectionInkRingPaint,
  selectionOuterRingPaint,
} = await import('../src/components/atlas/world/settlement-marks.ts')
const { TILE_SELECTION_TARGETS, tileSelectionTarget } = await import('../src/components/atlas/world/map-interactions.ts')

const worldMap = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : []
  }))
  return files.flat()
}

test('the green-black place marks are gone from every surface', async () => {
  for (const file of await sourceFiles(fileURLToPath(new URL('../src', import.meta.url)))) {
    const text = await readFile(file, 'utf8')
    for (const retired of ['#63d7b4', '#10201d', 'rgba(81,201,164', '#c8e9df\', \'text-halo-color\': \'#101717']) {
      assert.equal(text.includes(retired), false, `${file} still uses ${retired}`)
    }
  }
  assert.equal(worldMap.includes("'landmarks-halo'"), false)
  assert.equal(worldMap.includes("'gazetteer-halo'"), false)
  // The places from the reader's books wear the preset's ink from the first frame too.
  const contextLabels = worldMap.slice(worldMap.indexOf("id: 'context-places-labels'"), worldMap.indexOf("id: 'corpus-uncertain-fill'"))
  assert.match(contextLabels, /'text-color': colors\.contextLabel,\s*'text-halo-color': colors\.labelHalo/)
  assert.equal(contextLabels.includes('#101717'), false)
})

test('places wear the cities\' ink marks in each preset, unlike a journey stop', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const { markInk, markPaper, markLabel, stopDiscFill, stopDiscRing } = style.colors
    for (const value of [markInk, markPaper, markLabel]) assert.match(value, /^#[0-9a-f]{6}$/i, `${style.id} mark colors are plain ink`)
    assert.notEqual(markInk, stopDiscFill, `${style.id}: a place is not a journey stop`)
    assert.notEqual(markPaper, stopDiscFill)
    assert.notEqual(markPaper, stopDiscRing)
    // A place is a small ink dot on a paper edge, a dig site an open paper diamond in ink; the
    // name is the preset's mark ink on its paper halo.
    const mark = placeMarkPaint(style.colors)
    assert.deepEqual(mark['icon-color'], ['match', ['get', 'mark'], 'dig', markPaper, markInk])
    assert.deepEqual(mark['icon-halo-color'], ['match', ['get', 'mark'], 'dig', markInk, markPaper])
    const name = placeLabelPaint(style.colors)
    assert.deepEqual([name['text-color'], name['text-halo-color']], [style.colors.markLabel, style.colors.markLabelHalo])
  }
  // Curated places draw each mark with its name as one symbol, ranked and unranked; gazetteer
  // places likewise; a roughly located place's name sits alone in its area.
  assert.equal(worldMap.match(/paint: placeMarkPaint\(colors\)/g)?.length, 2)
  assert.equal(worldMap.match(/paint: placeLabelPaint\(colors\)/g)?.length, 1)
  assert.equal(worldMap.match(/paint: gazetteerPlacePaint\(colors\)/g)?.length, 1)
  for (const style of WORLD_BASEMAP_STYLES) {
    const paint = gazetteerPlacePaint(style.colors)
    assert.deepEqual([paint['icon-color'], paint['icon-halo-color'], paint['text-color']], [style.colors.markInk, style.colors.markPaper, style.colors.markLabel])
  }
  // A preset switch and the layer blend repaint the inks together.
  assert.match(worldMap, /colorEntries\('landmarks-points', placeMarkPaint\(placeColors\)/)
  assert.match(worldMap, /colorEntries\('gazetteer-points', gazetteerPlacePaint\(placeColors\)/)
  assert.match(worldMap, /const placeInk = blendLayerColor\(basemap\.colors\.markInk, layerBlends\?\.landmarks \?\? 'tint', ground\)/)
  // The Places strength reaches the gazetteer places and their areas as well as the curated ones.
  const placeLayers = WORLD_LAYER_OPACITY_BINDINGS.landmarks.map((binding) => binding.layerId)
  for (const layerId of ['landmarks-points', 'landmarks-points-minor', 'gazetteer-points', 'gazetteer-area-labels', 'gazetteer-areas-fill', 'gazetteer-areas-line']) assert.ok(placeLayers.includes(layerId))
  assert.ok(WORLD_LAYER_OPACITY_BINDINGS.landmarks.some((binding) => binding.layerId === 'gazetteer-points' && binding.property === 'icon-opacity'))
})

test('the painted sea is each preset\'s water, wears the same paper, and hides under imagery', () => {
  assert.match(worldMap, /\.\.\.shorePaintEntries\(colors\)/)
  assert.match(worldMap, /map\.setPaintProperty\(SEA_FILL_LAYER_ID, 'fill-pattern', waterPattern\)/)
  assert.match(worldMap, /map\.setPaintProperty\(SEA_FILL_LAYER_ID, 'fill-pattern', undefined as never\)/)
  // The sea layer sits right after the realm outline and before lakes, rivers and names.
  const order = ['id: \'territories-outline\'', '...shoreAndGraticuleLayers(colors,', 'id: \'physical-lakes-fill\'', 'id: \'territory-labels\'']
  const positions = order.map((marker) => worldMap.indexOf(marker))
  assert.ok(positions.every((position) => position > 0))
  assert.deepEqual([...positions].sort((first, second) => first - second), positions)
  assert.match(worldMap, /seaTileTemplate && !imageryVisible \? 'visible' : 'none'/)
})

test('where the sea covers a fill, the pointer does not pick that fill', () => {
  const pick = worldMap.slice(worldMap.indexOf('function pickRenderedInteraction('), worldMap.indexOf('interface SelectionCallbacks'))
  assert.match(pick, /queryRenderedFeatures\(\[point\.x, point\.y\], \{ layers: \[SEA_FILL_LAYER_ID\] \}\)/)
  assert.match(pick, /groundLayers\.length === 0 \|\| seaAtPoint/)
})

test('gazetteer places, many and unranked, wait for a close view and show only with their names', () => {
  assert.ok(GAZETTEER_MIN_ZOOM >= 6.5)
  assert.match(worldMap, /id: 'gazetteer-points',\s*type: 'symbol',[\s\S]{0,120}minzoom: GAZETTEER_MIN_ZOOM,\s*filter: LOCATED_PLACE_FILTER as FilterSpecification,\s*layout: gazetteerPlaceLayout\(\)/)
  assert.equal(worldMap.includes("id: 'gazetteer-labels'"), false)
  // Dot and name are placed together or not at all, so collisions drop whole places.
  const layout = gazetteerPlaceLayout()
  assert.equal(layout['icon-image'], MARK_DISC_IMAGE_ID)
  assert.equal(layout['text-optional'], false)
  assert.equal(layout['icon-optional'], false)
  assert.notEqual(layout['icon-allow-overlap'], true)
  assert.notEqual(layout['text-allow-overlap'], true)
  // The disc image is a distance field about as large as the marks: solid at the centre, the
  // edge at MapLibre's 0.75 three pixels out, clear at the corners; registered with the style.
  const image = markDiscImage()
  const alphaAt = (x, y) => image.data[(y * image.width + x) * 4 + 3]
  assert.equal(alphaAt(8, 8), 255)
  assert.ok(Math.abs(alphaAt(11, 8) - 0.75 * 255) < 0.13 * 255)
  assert.equal(alphaAt(0, 0), 0)
  assert.match(worldMap, /map\.addImage\(MARK_DISC_IMAGE_ID, markDiscImage\(\), \{ sdf: true \}\)/)
  // A roughly located place is a hatched, dashed area with its name in the middle, never a pin.
  assert.match(worldMap, /id: 'gazetteer-area-labels',[\s\S]{0,160}filter: ROUGH_PLACE_FILTER as FilterSpecification/)
  assert.match(worldMap, /id: 'gazetteer-areas-fill',[\s\S]{0,160}'fill-pattern': HATCH_IMAGE_ID/)
  assert.match(worldMap, /setSourceData\(map, 'world-gazetteer-areas', roughPlaceAreaCollection\(\[\]\)\)/)
  // Overlapping areas share one dashed outline (settlement-marks.ts roughPlaceAreaOutlines).
  assert.match(worldMap, /id: 'gazetteer-areas-line',\s*type: 'line',\s*source: 'world-gazetteer-area-outlines'/)
  assert.match(worldMap, /setSourceData\(map, 'world-gazetteer-area-outlines', roughPlaceOutlineCollection\(\[\]\)\)/)
})

test('a selected realm, country or land-use region is lit from the tiles that draw its fill', () => {
  assert.equal(tileSelectionTarget('territory:1236')?.id, 'territories')
  assert.equal(tileSelectionTarget('country:1159321369')?.id, 'territories')
  assert.equal(tileSelectionTarget('landuse:-3000:12')?.id, 'landuse')
  for (const other of ['settlement:rome', 'landmark:Q1', 'biome:eco-1', 'periodlanduse:2000:5', 'pleiades:423025', null]) {
    assert.equal(tileSelectionTarget(other), null, `${other} keeps its canonical geometry`)
  }
  // The halo strokes the tiles' outline paths, never the polygons clipped to each tile.
  const territories = TILE_SELECTION_TARGETS.find((target) => target.id === 'territories')
  assert.deepEqual([territories.source, territories.fillSourceLayer, territories.outlineSourceLayer], ['world-territories', 'territories', 'territory-boundaries'])
  const landUse = TILE_SELECTION_TARGETS.find((target) => target.id === 'landuse')
  assert.deepEqual([landUse.source, landUse.fillSourceLayer, landUse.outlineSourceLayer], ['world-land-use', 'landuse', 'landuse-boundaries'])
  // Lit beneath the sea like the fills, and the canonical outline steps aside meanwhile.
  const markers = ["TILE_SELECTION_TARGETS.flatMap((target): StyleSpecification", "id: 'selection-fill-tint'", '...shoreAndGraticuleLayers(colors,']
  const positions = markers.map((marker) => worldMap.indexOf(marker))
  assert.ok(positions.every((position) => position > 0))
  assert.deepEqual([...positions].sort((first, second) => first - second), positions)
  assert.match(worldMap, /map\.setLayoutProperty\(layerId, 'visibility', selected \? 'none' : 'visible'\)/)
})

test('engraved water depth and shore glyphs ride above the painted sea', () => {
  assert.match(worldMap, /MAP_ART_RASTER_LAYER_IDS\['coast-band'\] : COASTLINE_WASH_LAYER_ID\)/)
  assert.match(worldMap, /sourceLayer === 'shore_art' \? COASTLINE_WASH_LAYER_ID : 'landuse-fill'/)
})

// Hue in degrees and lightness (0..1) of a #rrggbb or rgba() color.
function hueAndLightness(color) {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  const rgba = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color)
  const [r, g, b] = (hex ? hex.slice(1).map((part) => Number.parseInt(part, 16)) : rgba.slice(1).map(Number)).map((value) => value / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  if (max === min) return { hue: null, lightness }
  const delta = max - min
  const hue = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return { hue: hue * 60, lightness }
}

test('on a dark ground every dark tone around a mark is warm, and no ring is mint or cyan', () => {
  const darkPresets = WORLD_BASEMAP_STYLES.filter((style) => hueAndLightness(style.colors.water).lightness < 0.25)
  assert.ok(darkPresets.length > 0, 'Midnight is a dark preset')
  for (const style of darkPresets) {
    const { markPaper, markLabelHalo, labelHalo, contextRing, corpusStopFill, territoryLabelHalo } = style.colors
    for (const [name, color] of Object.entries({ markPaper, markLabelHalo, labelHalo, contextRing, corpusStopFill, territoryLabelHalo })) {
      const { hue, lightness } = hueAndLightness(color)
      assert.ok(lightness < 0.25, `${style.id} ${name} stays dark`)
      assert.ok(hue !== null && hue >= 15 && hue <= 50, `${style.id} ${name} ${color} is a warm umber, not green-black`)
    }
  }
  for (const style of WORLD_BASEMAP_STYLES) {
    for (const [name, color] of Object.entries({ markInk: style.colors.markInk, corpusAccent: style.colors.corpusAccent, traceInk: style.colors.traceInk })) {
      const { hue, lightness } = hueAndLightness(color)
      const mintOrCyan = hue !== null && hue > 140 && hue < 200 && lightness > 0.45
      assert.equal(mintOrCyan, false, `${style.id} ${name} ${color} is not a mint or cyan ring`)
    }
  }
  // The selected place from the reader's books follows the preset, wash included.
  assert.match(worldMap, /'circle-color': colors\.corpusAccentWash,\s*'circle-stroke-color': colors\.corpusAccent,/)
  assert.match(worldMap, /\['corpus-highlight-ring', 'circle-color', colors\.corpusAccentWash\]/)
  // Traces from digs are soft dotted areas in the preset's trace ink, never pins with a dark ring.
  assert.match(worldMap, /id: 'activity-points',\s*type: 'symbol',[\s\S]{0,120}layout: traceAreaLayout\(\)/)
  assert.match(worldMap, /traceAreaImage\(blendLayerColor\(traceInkFor\(traceColor, basemap\.colors\.traceInk\), activityBlend, ground\)\)/)
  assert.equal(worldMap.includes('#22d3ee'), false)
})

test('a capital is ringed in the map\'s own ink, and a selection too, never in the journey stops\' terracotta', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    const { markInk, markPaper, stopDiscFill } = style.colors
    assert.notEqual(markInk, stopDiscFill)
    const mark = majorSettlementMarkPaint(style.colors)
    assert.equal(JSON.stringify(mark['circle-stroke-color']).includes(stopDiscFill), false)
    assert.equal(mark['circle-stroke-color'][2], 'capital')
    assert.deepEqual(mark['circle-stroke-color'].slice(3), [markInk, markPaper])
    assert.equal(capitalDotPaint(style.colors)['circle-color'], markInk)
    // Selected: a double ink ring on a paper band.
    assert.equal(selectionInkRingPaint(style.colors)['circle-stroke-color'], markInk)
    assert.equal(selectionOuterRingPaint(style.colors)['circle-stroke-color'], markInk)
  }
  const settlementLayers = worldMap.slice(worldMap.indexOf("id: 'settlements-hover'"), worldMap.indexOf("id: 'reign-pins-ring'"))
  assert.doesNotMatch(settlementLayers, /stopDiscFill|selectionHalo/)
  assert.match(worldMap, /const settlementInk = blendLayerColor\(basemap\.colors\.markInk, layerBlends\?\.settlements \?\? 'tint', ground\)/)
})

test('gazetteer places reach the map by their plain names, and a selected one keeps it', () => {
  assert.match(worldMap, /const labelled = labelledGazetteerPlaces\(shown\)\s*setSourceData\(map, 'world-gazetteer', worldFeatureCollection\(labelled\)\)/)
  assert.match(worldMap, /selectedFeatureId\.startsWith\('pleiades:'\) \? gazetteerMapName\(pointLabel\)\.label : pointLabel/)
})

test('the painted sea shows from the small sea answer, not after the physical ground', () => {
  assert.match(worldMap, /const response = await fetch\(apiUrl\(WORLD_SEA_URL\)\)/)
  assert.match(worldMap, /seaTilesFromAnswer\(answer\)/)
  const physical = worldMap.slice(worldMap.indexOf("await fetch(apiUrl('/api/atlas/world/physical'))"), worldMap.indexOf('const response = await fetch(apiUrl(WORLD_SEA_URL))'))
  assert.equal(physical.includes('setSeaTileTemplate'), false)
  // It turns on once the style is in place, not after every first tile (MapLibre's load).
  assert.match(worldMap, /map\.once\('style\.load', \(\) => \{[\s\S]*?setStyleReady\(true\)\s*\}\)/)
  assert.match(worldMap, /\}, \[styleReady, seaTileTemplate, imageryVisible, physicalMvtActive\]\)/)
})

test('the land is asked for once the style is in place, and its stand-in bridges the wait', () => {
  // The physical ground's request starts with the style, not after every first tile.
  const physicalEffect = worldMap.slice(worldMap.lastIndexOf('useEffect(', worldMap.indexOf("await fetch(apiUrl('/api/atlas/world/physical'))")), worldMap.indexOf('const response = await fetch(apiUrl(WORLD_SEA_URL))'))
  assert.match(physicalEffect, /if \(!styleReady \|\| !map\) return/)
  assert.match(physicalEffect, /\}, \[styleReady\]\)/)
  // Until it has drawn, the ground is the land's stand-in, beneath every historical fill.
  assert.match(worldMap, /landStandInLayer\(colors\),\s*\.\.\.groundLayers\(colors\)/)
  assert.match(worldMap, /landStandInVisible\(\{\s*seaShown: seaTileTemplate !== null && !imageryVisible,\s*seaTilesLoaded,\s*landLoaded: physicalLandLoaded,\s*\}\)/)
  assert.match(physicalEffect, /setPhysicalLandLoaded\(true\)/)
  // Realms and the land's area fills wait for that ground, so none shows over bare sea first;
  // a ground that never arrives holds them only for a moment.
  assert.match(worldMap, /const groundReady = seaTilesLoaded \|\| physicalLandLoaded \|\| \(seaAnswered && seaTileTemplate === null\) \|\| imageryVisible \|\| groundWaitOver/)
  assert.match(worldMap, /'territories-fill',\s*'territories-outline-casing',\s*'territories-outline'/)
  assert.match(worldMap, /const visible = chosen && \(groundReady \|\| !GROUND_BOUND_LAYER_IDS\.has\(layerId\)\)/)
  assert.match(worldMap, /const GROUND_WAIT_MS = 2000/)
})
