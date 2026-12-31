import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const worldMap = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')
const keyCard = await readFile(new URL('../src/components/atlas/world/KeyCard.tsx', import.meta.url), 'utf8')
const interactions = await readFile(new URL('../src/components/atlas/world/map-interactions.ts', import.meta.url), 'utf8')
const structured = await readFile(new URL('../src/components/atlas/world/WorldStructuredView.tsx', import.meta.url), 'utf8')
const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
const resourceLibrary = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
const resourceApi = await readFile(new URL('../src/resources/resource-api.ts', import.meta.url), 'utf8')
const productSpecUrl = new URL('../docs/spec.md', import.meta.url)
const productSpec = existsSync(productSpecUrl) ? await readFile(productSpecUrl, 'utf8') : null
const assets = await readFile(new URL('../src/resources/world-map-art-assets.ts', import.meta.url), 'utf8')
const assetManifest = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/art-assets.json', import.meta.url), 'utf8'))
const familyCrosswalk = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/family-crosswalk.json', import.meta.url), 'utf8'))
const {
  readWorldMapArtMeta,
  WORLD_MAP_ART_REGISTER_ZOOMS,
  WORLD_MAP_ART_REGISTERS,
  worldMapArtMetaUrl,
  worldMapArtRasterTileTemplate,
  worldMapArtSpriteUrls,
  worldMapArtVectorTileTemplate,
} = await import('../src/resources/world-map-art.ts')
const { engravedGroundKeyRow } = await import('../src/components/atlas/world/map-key.ts')
const { DEFAULT_TERRAIN_OPACITY } = await import('../src/domain/background-maps.ts')

const MAP_ART_BINDING_COPY = 'Stylized engraving, not a survey.'

test('authenticity and completeness invariants hold across the map-art, library, and structured views', () => {
  if (productSpec !== null) {
    assert.match(productSpec, /## 4\. Authenticity and completeness/)
  }
  assert.match(resourceLibrary, /local-file-required/)
  assert.match(worldMap, /Engraving is passive ground/)
  assert.match(structured, /MAP_ART_LABEL/)
  assert.doesNotMatch(`${worldMap}\n${resourceLibrary}\n${structured}`, /\bTODO\b|not implemented/i)
})

test('map-art routes encode the selected year and keep the future sprite contract centralized', () => {
  assert.equal(worldMapArtMetaUrl(-1456), '/api/atlas/world/map-art/meta?year=-1456')
  assert.equal(worldMapArtVectorTileTemplate(1537), '/api/atlas/world/map-art/tiles/{z}/{x}/{y}.pbf?year=1537')
  assert.equal(worldMapArtRasterTileTemplate('coast-band', 1537), '/api/atlas/world/map-art/rasters/coast-band/{z}/{x}/{y}.png?year=1537')
  assert.deepEqual(worldMapArtSpriteUrls('warm paper'), {
    json: '/api/atlas/world/map-art/sprites/warm%20paper.json',
    png: '/api/atlas/world/map-art/sprites/warm%20paper.png',
  })
})

test('year-awareness while dragging across an agricultural period keeps same-snapshot tile identities stable and advances temporal layers', () => {
  const snapshotTiles = (snapshotYear) => ({
    vector: worldMapArtVectorTileTemplate(snapshotYear),
    biomeWash: worldMapArtRasterTileTemplate('biome-wash', snapshotYear),
    coast: worldMapArtRasterTileTemplate('coast-band', 0),
    water: worldMapArtRasterTileTemplate('water-depth', 0),
    relief: worldMapArtRasterTileTemplate('dem', 0),
  })
  const year1501 = snapshotTiles(1500)
  const year1699 = snapshotTiles(1500)
  const nextLandUseSnapshot = snapshotTiles(1700)

  assert.deepEqual(year1501, year1699)
  assert.notEqual(year1501.vector, nextLandUseSnapshot.vector)
  assert.notEqual(year1501.biomeWash, nextLandUseSnapshot.biomeWash)
  assert.equal(year1501.coast, nextLandUseSnapshot.coast)
  assert.equal(year1501.water, nextLandUseSnapshot.water)
  assert.equal(year1501.relief, nextLandUseSnapshot.relief)

  const ensureMapArtImplementation = worldMap.slice(
    worldMap.indexOf('function ensureMapArt('),
    worldMap.indexOf('// Inline style skeleton:'),
  )
  assert.match(ensureMapArtImplementation, /const snapshotYear = meta\.snapshotYear/)
  assert.match(ensureMapArtImplementation, /worldMapArtRasterTileTemplate\(layer, layer === 'biome-wash' \? snapshotYear : 0\)/)
  assert.match(ensureMapArtImplementation, /worldMapArtVectorTileTemplate\(snapshotYear\)/)
  assert.match(worldMap, /worldMapArtRasterTileTemplate\('dem', 0\)/)
  assert.match(ensureMapArtImplementation, /setMapArtTilesIfChanged/)
  assert.doesNotMatch(ensureMapArtImplementation, /TileTemplate\([^\n]*\byear\b/)
})

test('map-art metadata fails closed and accepts only known register names', () => {
  assert.equal(readWorldMapArtMeta(null), null)
  assert.equal(readWorldMapArtMeta({ available: true, snapshotYear: 1500, sourceLabel: '', credits: [], registers: [], limits: {} }), null)
  assert.equal(readWorldMapArtMeta({ available: true, snapshotYear: 1500, sourceLabel: 'Pinned sources', credits: [], registers: [] }), null)
  assert.deepEqual(readWorldMapArtMeta({
    available: false,
    snapshotYear: null,
    sourceLabel: '',
    credits: [],
    registers: [],
    limits: { vectorMaximumZoom: 0, rasterMaximumZoom: 0, rasterTileSize: 16 },
  }), {
    available: false,
    snapshotYear: null,
    sourceLabel: '',
    credits: [],
    registers: [],
    limits: { vectorMaximumZoom: 0, rasterMaximumZoom: 0, rasterTileSize: 16 },
  })
  const meta = readWorldMapArtMeta({
    available: true,
    snapshotYear: 1500,
    sourceLabel: 'Pinned sources',
    credits: [],
    registers: ['world', 'made-up', 'battle'],
    limits: { vectorMaximumZoom: 8, rasterMaximumZoom: 4, rasterTileSize: 128 },
  })
  assert.deepEqual(meta.registers, ['world', 'battle'])
  assert.deepEqual(meta.limits, { vectorMaximumZoom: 8, rasterMaximumZoom: 4, rasterTileSize: 128 })
  for (const limits of [
    { vectorMaximumZoom: 15, rasterMaximumZoom: 4, rasterTileSize: 128 },
    { vectorMaximumZoom: 8, rasterMaximumZoom: -1, rasterTileSize: 128 },
    { vectorMaximumZoom: 8, rasterMaximumZoom: 4, rasterTileSize: 8 },
    { vectorMaximumZoom: 8.5, rasterMaximumZoom: 4, rasterTileSize: 128 },
  ]) {
    assert.equal(readWorldMapArtMeta({
      available: true,
      snapshotYear: 1500,
      sourceLabel: 'Pinned sources',
      credits: [],
      registers: ['world'],
      limits,
    }), null)
  }
  assert.deepEqual(WORLD_MAP_ART_REGISTERS, ['world', 'region', 'battle'])
  assert.deepEqual(WORLD_MAP_ART_REGISTER_ZOOMS, {
    world: { minZoom: 0, fullFrom: 0, fullUntil: 3.6, maxZoom: 4.4 },
    region: { minZoom: 3.6, fullFrom: 4.4, fullUntil: 7.6, maxZoom: 8.4 },
    battle: { minZoom: 7.6, fullFrom: 8.4, fullUntil: 13, maxZoom: 13 },
  })
})

test('engraved art is passive, history-first, drawn per chosen part, and hidden under satellite imagery', () => {
  assert.match(worldMap, /icon-ignore-placement': true/)
  assert.match(worldMap, /const visible = mapArtMeta\?\.available === true && foundation === null && \(parts\.sea \|\| parts\.land \|\| parts\.terrain \|\| parts\.decor\)/)
  // The decorations draw only with their drawings and rules from the city and settlement art pack.
  assert.match(worldMap, /const mapArtDecorOn = mapArtParts\.decor && mapDecorations !== null/)
  assert.match(worldMap, /if \(!visible \|\| !mapArtMeta\) \{\s*removeMapArt\(map\)/)
  // Each of the pack's map layers draws only while its part is chosen (map-art-layers.ts).
  assert.match(worldMap, /options\.parts\[MAP_ART_RASTER_LAYER_PARTS\[layer\]\] \? 'visible' : 'none'/)
  assert.match(worldMap, /const registerVisible = options\.parts\[MAP_ART_VECTOR_LAYER_PARTS\[sourceLayer\]\] && registerAvailable/)
  assert.match(worldMap, /map\.setLayoutProperty\(MAP_ART_RASTER_LAYER_IDS\[layer\], 'visibility', rasterVisibility\(layer\)\)/)
  assert.match(worldMap, /mapArtParts = NO_MAP_ART_PARTS/)
  // The engraved relief hands close relief over only to a hillshade with detail there.
  assert.match(worldMap, /mapArtRegisterOpacity\(register, closeReliefShaded\)/)
  assert.match(worldMap, /const closeReliefShaded = options\.terrainHillshadeAvailable \|\| mapArtHillshadeCarriesCloseRelief\(meta\.limits\)/)
  assert.match(worldMap, /terrainHillshadeStrength/)
  assert.doesNotMatch(interactions, /map-art-ground-art/)
  assert.doesNotMatch(interactions, /map-art-relief-art/)
  assert.doesNotMatch(interactions, /map-art-shore-art/)
  const featureCardList = worldMap.match(/const FEATURE_CARD_LAYER_IDS[\s\S]*?\]\n/)?.[0] ?? ''
  assert.doesNotMatch(featureCardList, /map-art-/)
  assert.doesNotMatch(worldMap, /id: 'biome-glyphs'/)
  const artEffect = worldMap.slice(
    worldMap.indexOf('// Engraving is passive ground,'),
    worldMap.indexOf('}, [styleReady, mapArtMeta, reducedMotion, foundation, terrain, basemap.id, mapArtSeaOn, mapArtLandOn, mapArtTerrainOn])'),
  )
  assert.ok(artEffect.length > 0)
  assert.match(artEffect, /foundation === null/)
  assert.ok(artEffect.indexOf('removeMapArt(map)') < artEffect.indexOf('ensureMapArt(map'))
  // A terrain source's relief hands over only to engraved terrain that is drawn.
  assert.equal(DEFAULT_TERRAIN_OPACITY, 0.62)
  assert.match(artEffect, /terrainHillshadeStrength\(layerOpacityRef\.current\[terrain\.id\] \?\? DEFAULT_TERRAIN_OPACITY, visible && parts\.terrain\)/)
  // The workspace claims only the parts drawn: none without the pack or under a photo foundation,
  // and the decorations only while the map reports one drawn in the view.
  assert.match(workspace, /shownMapArtParts\(mapArtChoices, mapArtInstalled && activeFoundation === null, \{ decorationsAvailable: decorationsAvailable && decorationsDrawn \}\)/)
  assert.match(workspace, /onMapDecorationsDrawn=\{setDecorationsDrawn\}/)
  assert.match(worldMap, /decorationsDrawnRef\.current\?\.\(collection\.features\.length > 0\)/)
  // Every point of a decoration's footprint must be on the globe itself, not past its rim.
  assert.match(worldMap, /offMap: MAP_DECORATION_FOOTPRINT_SAMPLES\.some\(\(\[dx, dy\]\) => !showsMapAt\(map, candidate\.x \+ dx \* pad, candidate\.y \+ dy \* pad\)\)/)
  assert.match(workspace, /mapArtParts=\{mapArtChoices\.on \? mapArtChoices\.parts : NO_MAP_ART_PARTS\}/)
})

test('water, coasts, and close relief keep the engraved ground treatment', () => {
  // Offline engraved laid-water pattern works across all basemap presets independent of held packs.
  assert.match(worldMap, /WATER_PATTERN_IMAGE_IDS\.region/)
  assert.match(worldMap, /createEngravedWaterPattern\(\{/)
  assert.match(worldMap, /const engravedWaterOn = atlasCraft\.waterLines && foundation === null/)
  assert.match(worldMap, /applyBasemapPaint\(map, basemapColorsRef\.current, engravedWaterOnRef\.current\)/)
  assert.match(worldMap, /applyBasemapPaint\(map, basemap\.colors, engravedWaterOn\)/)
  // A preset switch replaces the baked water, never patches it (world-map-ground.ts).
  assert.match(worldMap, /replacePatternImage\(map, imageId, image\)/)
  assert.doesNotMatch(worldMap, /map\.updateImage\(/)
  assert.match(worldMap, /MAP_ART_RASTER_LAYER_IDS\['coast-band'\]/)
  assert.match(worldMap, /COASTLINE_WASH_LAYER_ID/)
  assert.match(worldMap, /type: 'raster-dem'/)
  assert.match(worldMap, /encoding: 'mapbox'/)
  assert.match(worldMap, /tileSize: meta\.limits\.rasterTileSize/)
  assert.match(worldMap, /maxzoom: meta\.limits\.rasterMaximumZoom/)
  assert.match(worldMap, /maxzoom: meta\.limits\.vectorMaximumZoom/)
  // The coarse rasters fade before their tile edges show, and the pack's relief model is
  // shaded only as far as it has detail (map-art-zoom.ts).
  assert.match(worldMap, /zoomStopsExpression\(mapArtRasterOpacityStops\(opacity, meta\.limits\)\)/)
  for (const [layer, opacity] of [['water-depth', 0.3], ['coast-band', 0.34], ['biome-wash', 0.24]]) {
    assert.match(worldMap, new RegExp(`\\['${layer}', ${opacity}\\]`))
  }
  // A register's glyph layer spans whole zoom levels, the levels whose tiles carry its glyphs, so
  // no glyph sits in the shown tiles outside its layer's range (where MapLibre would fade it out
  // and reset it on every placement, redrawing the still map forever).
  assert.match(worldMap, /return \{ minzoom: Math\.floor\(zoom\.minZoom\), maxzoom: Math\.ceil\(zoom\.maxZoom\) \}/)
  assert.match(worldMap, /\.\.\.mapArtSymbolZoomRange\(register\),/)
  assert.doesNotMatch(worldMap, /maxzoom: zoom\.maxZoom \+ 0\.1/)
  // Past the fade the rasters' layers are left out, so they load nothing at close zoom.
  assert.match(worldMap, /const rasterMaximumZoom = mapArtRasterMaximumZoom\(meta\.limits\)/)
  assert.equal(worldMap.match(/maxzoom: rasterMaximumZoom,/g)?.length, 3)
  assert.match(worldMap, /map\.setLayerZoomRange\(MAP_ART_RASTER_LAYER_IDS\[layer\], 0, rasterMaximumZoom\)/)
  assert.match(worldMap, /const packHillshadeStops = mapArtHillshadeStops\(0\.52, meta\.limits\)/)
  assert.match(worldMap, /'hillshade-exaggeration': packHillshadeExaggeration/)
  assert.match(worldMap, /const mapArtHillshadeVisible = options\.parts\[MAP_ART_RASTER_LAYER_PARTS\.dem\] && !options\.terrainHillshadeAvailable && packHillshadeStops !== null/)
  assert.match(worldMap, /zoomStopsExpression\(closeReliefHillshadeStops\(strength\)\)/)
})

test('the backend owns reveal thinning so the frontend does not discard the packed symbols again', () => {
  assert.doesNotMatch(worldMap, /mapArtRevealFilter|threshold = register/)
  assert.doesNotMatch(worldMap, /filter:.*revealRank/)
  assert.match(worldMap, /'symbol-sort-key': \['coalesce', \['get', 'revealRank'\], 301\]/)
})

test('accessibility keeps engraved art information available in the structured equivalent without a chooser', () => {
  assert.equal(engravedGroundKeyRow(['land', 'terrain'], '1500 CE').note, MAP_ART_BINDING_COPY)
  assert.equal(engravedGroundKeyRow([], '1500 CE'), null)
  assert.match(keyCard, /Sources for \$\{row\.label\}/)
  assert.match(keyCard, /row\.infoLines/)
  assert.match(workspace, /credits: \[\.\.\.\(mapArtParts\.some\(\(part\) => part !== 'decor'\) \? mapArtMeta\.credits : \[\]\), \.\.\.decorationCredits\.map\(decorationKeyCredit\)\]/)
  assert.match(workspace, /parts: mapArtParts,/)
  assert.match(structured, /MAP_ART_LABEL/)
  assert.match(structured, /mapArtNote\(mapArtParts\)/)
  assert.doesNotMatch(structured, /meta\.sourceLabel/)
  assert.match(workspace, /mapArtCredits=\{mapArtParts\.some\(\(part\) => part !== 'decor'\) && mapArtMeta \? mapArtMeta\.credits : \[\]\}/)
  assert.match(workspace, /decorationCredits=\{decorationCredits\}/)
  assert.doesNotMatch(`${worldMap}\n${structured}\n${workspace}`, /Choose what to open|At this point|things here/i)
})

test('the optional engraved pack uses one global local-file install path without a click chooser', () => {
  assert.match(resourceLibrary, /'publisher-human-check', 'local-file-required'/)
  assert.match(resourceLibrary, /Put the exact reviewed file in Downloads/)
  assert.match(resourceLibrary, /Copy from Downloads/)
  assert.match(resourceLibrary, /downloads\.every\(\(asset\) => asset\.acquisition === 'local-file'\)/)
  assert.match(resourceApi, /acquisition\?: 'local-file'/)
  assert.match(resourceApi, /function remainingFilesNeeded/)
  assert.doesNotMatch(resourceLibrary, /Choose what to open|At this point|things here/i)
})

test('an era moves only the year: never the camera, never the selection', () => {
  const eraHandler = workspace.slice(
    workspace.indexOf('onSelectMoment={(moment) => {'),
    workspace.indexOf('</ApplicationShell>'),
  )
  assert.match(eraHandler, /changeTime\(moment\.year, \{ mode: 'push' \}\)/)
  assert.doesNotMatch(eraHandler, /requestCamera|selection|regionId/)
  assert.doesNotMatch(workspace, /handleSelectRegion|WORLD_REGIONS/)
})

test('camera motion clears screen-space hover labels instead of leaving them behind', () => {
  assert.match(worldMap, /const clearPointerHover = \(\) => \{/)
  assert.match(worldMap, /map\.on\('movestart', clearPointerHover\)/)
  assert.match(worldMap, /if \(map\.isMoving\(\)\) \{\s*clearPointerHover\(\)\s*return/)
  assert.match(worldMap, /map\.on\('mouseout', clearPointerHover\)/)
})

test('the production z8 vector and z4 raster limits overzoom through the visible registers', () => {
  const actualPackMeta = readWorldMapArtMeta({
    available: true,
    snapshotYear: 1500,
    sourceLabel: 'Pinned sources',
    credits: [],
    registers: ['world', 'region', 'battle'],
    limits: { vectorMaximumZoom: 8, rasterMaximumZoom: 4, rasterTileSize: 128 },
  })
  assert.deepEqual(actualPackMeta.limits, {
    vectorMaximumZoom: 8,
    rasterMaximumZoom: 4,
    rasterTileSize: 128,
  })
  assert.ok(WORLD_MAP_ART_REGISTER_ZOOMS.battle.maxZoom > actualPackMeta.limits.vectorMaximumZoom)

  const ensureMapArtImplementation = worldMap.slice(
    worldMap.indexOf('function ensureMapArt('),
    worldMap.indexOf('// Inline style skeleton:'),
  )
  assert.match(ensureMapArtImplementation, /maxzoom: meta\.limits\.vectorMaximumZoom/)
  assert.match(ensureMapArtImplementation, /maxzoom: meta\.limits\.rasterMaximumZoom/)
  assert.match(ensureMapArtImplementation, /tileSize: meta\.limits\.rasterTileSize/)
  assert.doesNotMatch(ensureMapArtImplementation, /maxzoom: 14/)
  // The battle register's layer still reaches past the z8 vector tiles, overzooming them.
  assert.match(worldMap, /maxzoom: Math\.ceil\(zoom\.maxZoom\)/)
  assert.ok(Math.ceil(WORLD_MAP_ART_REGISTER_ZOOMS.battle.maxZoom) > actualPackMeta.limits.vectorMaximumZoom)
})

test('register images load on demand and deduplicate requests for the same palette sprite', () => {
  assert.match(worldMap, /const WORLD_MAP_ART_ASSETS_BY_ID = new Map\(WORLD_MAP_ART_ASSETS\.map/)
  assert.match(worldMap, /map\.on\('styleimagemissing', handleMissingImage\)/)
  assert.match(worldMap, /map\.off\('styleimagemissing', handleMissingImage\)/)
  assert.match(worldMap, /inFlight\.has\(event\.id\)/)
  assert.match(worldMap, /inFlight\.set\(event\.id, request\)/)
  assert.match(worldMap, /map\.addImage\(event\.id, transparentMapArtImage\(\), \{ pixelRatio: asset\.pixelRatio \}\)/)
  assert.match(worldMap, /map\.loadImage\(absoluteApiUrl\(asset\.url\)\)/)
  assert.match(worldMap, /if \(map\.hasImage\(event\.id\)\) map\.removeImage\(event\.id\)/)
  assert.match(worldMap, /map\.addImage\(event\.id, tinted, \{ pixelRatio: asset\.pixelRatio \}\)/)
  assert.ok(worldMap.indexOf('transparentMapArtImage()') < worldMap.indexOf('map.loadImage(absoluteApiUrl(asset.url))'))
  assert.doesNotMatch(worldMap, /Promise\.all\(WORLD_MAP_ART_ASSETS/)
  assert.doesNotMatch(worldMap, /mapArtImagesReady|loadBundledMapArtImages/)
  assert.ok(worldMap.indexOf('installMapArtImageLoader(map)') < worldMap.indexOf('setLoaded(true)'))
  assert.ok(worldMap.indexOf('uninstallMapArtImageLoader()') < worldMap.indexOf('map.remove()'))
})

test('register images are tinted lazily and cached separately for each basemap palette', () => {
  assert.match(worldMap, /return \['concat', `\$\{paletteId\}:`, \['get', 'sprite'\], `-\$\{register\}`\]/)
  assert.match(worldMap, /const palette = worldBasemapStyle\(paletteId\)/)
  assert.match(worldMap, /if \(!asset \|\| palette\.id !== paletteId\) return null/)
  assert.match(worldMap, /asset\.kind === 'shore' \? palette\.colors\.riverLine : palette\.colors\.journeyLine/)
  assert.match(worldMap, /context\.drawImage\(source, 0, 0, width, height\)/)
  assert.match(worldMap, /context\.globalCompositeOperation = 'source-in'/)
  assert.match(worldMap, /const tinted = tintMapArtImage\(response\.data, tint\)/)
  assert.doesNotMatch(worldMap, /map\.addImage\(event\.id, response\.data/)
  assert.match(worldMap, /map\.setLayoutProperty\(layerId, 'icon-image', mapArtIconImage\(options\.paletteId, register\)/)
  assert.match(worldMap, /paletteId: basemap\.id/)
  assert.match(worldMap, /\[styleReady, mapArtMeta, reducedMotion, foundation, terrain, basemap\.id, mapArtSeaOn, mapArtLandOn, mapArtTerrainOn, mapArtDecorOn\]/)
})

test('the bundled register set carries every reviewed part for all 14 biome families', () => {
  for (const [family, entry] of Object.entries(familyCrosswalk.families)) {
    assert.ok(entry.parts.length >= 8 && entry.parts.length <= 14, family)
    const manifested = new Set(assetManifest.assets.filter((asset) => asset.family === family).map((asset) => asset.baseSprite))
    assert.deepEqual([...manifested].sort(), entry.parts.map(([spriteId]) => spriteId).sort())
    for (const [spriteId] of entry.parts) {
      for (const register of assetManifest.registers) {
        assert.ok(assetManifest.assets.some((asset) => asset.id === `${spriteId}-${register}`))
      }
    }
  }
  assert.match(assets, /mature-pine-oak-group|cedar-hemlock-fern-group|open-pine-savanna-pair/)
  assert.match(assets, /relief-hachure-major/)
  assert.match(assets, /shore-delta/)

  const importedPaths = [...assets.matchAll(/from '\.\.\/\.\.\/(assets\/[^']+)\?url'/g)]
    .map((match) => match[1])
    .sort()
  assert.deepEqual(importedPaths, assetManifest.assets.map((asset) => asset.path).sort())
})
