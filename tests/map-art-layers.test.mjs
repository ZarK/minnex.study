// The engraved map art as a layer (src/components/atlas/world/map-art-layers.ts): off until the
// reader turns it on, with parts for the sea and its shores, the land's vegetation, the terrain
// and the decorations that each persist, survive the art being turned off, and decide which of the pack's
// map layers draw and what the key and the List may claim.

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
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(resolveTsExtensionsLoader)}`, import.meta.url)

const {
  MAP_ART_RASTER_LAYER_PARTS,
  MAP_ART_VECTOR_LAYER_PARTS,
  NO_MAP_ART_PARTS,
  mapArtPartVisibility,
  migratedMapArtChoices,
  readMapArtChoices,
  shownMapArtParts,
  withMapArtOn,
  withMapArtPart,
  withMapArtShown,
  withMapDecorationsShown,
} = await import('../src/components/atlas/world/map-art-layers.ts')
const { MAP_ART_LABEL, MAP_ART_PARTS, MAP_ART_PART_LABELS, MAP_DECORATIONS_NOTE, mapArtFollowsSnapshot, mapArtNote, mapArtTimeBehavior } = await import('../src/components/atlas/world/map-key.ts')
const { BOOK_PLACES_LAYER_ID, MAP_ART_LAYER_ID, MAP_ART_PART_LAYER_IDS } = await import('../src/components/atlas/layer-registry.ts')
const { WORLD_MAP_ART_RASTER_LAYERS, WORLD_MAP_ART_VECTOR_LAYERS } = await import('../src/resources/world-map-art.ts')

test('the art starts off for every reader, with every part ready for when it is turned on', () => {
  assert.equal(MAP_ART_LABEL, 'Engraved map art')
  assert.deepEqual(MAP_ART_PARTS, ['sea', 'land', 'terrain', 'decor'])
  assert.deepEqual(MAP_ART_PART_LABELS, { sea: 'Sea and shore', land: 'Land vegetation', terrain: 'Terrain', decor: 'Decorations' })
  // Every part has its own saved entry.
  assert.deepEqual(Object.keys(MAP_ART_PART_LAYER_IDS), [...MAP_ART_PARTS])
  const fresh = readMapArtChoices({})
  assert.deepEqual(fresh, { on: false, parts: { sea: true, land: true, terrain: true, decor: true } })
  assert.deepEqual(shownMapArtParts(fresh, true), [])
  assert.deepEqual(shownMapArtParts(fresh, true, { decorationsAvailable: true }), [])
})

test('saved views from before version 4 lose any art entry, so the art starts off', () => {
  const saved = { [BOOK_PLACES_LAYER_ID]: true, [MAP_ART_LAYER_ID]: true, [MAP_ART_PART_LAYER_IDS.land]: false }
  const migrated = migratedMapArtChoices(saved, 3)
  assert.deepEqual(migrated, { [BOOK_PLACES_LAYER_ID]: true })
  assert.equal(readMapArtChoices(migrated).on, false)
  assert.deepEqual(migratedMapArtChoices(saved, 1), { [BOOK_PLACES_LAYER_ID]: true })
  // A view saved by this version keeps the reader's choices exactly.
  assert.equal(migratedMapArtChoices(saved, 4), saved)
})

test('each part persists as its own entry, and turning the art off keeps the parts', () => {
  let visibility = withMapArtOn({}, true)
  visibility = withMapArtPart(visibility, 'land', false)
  assert.deepEqual(visibility, { [MAP_ART_LAYER_ID]: true, [MAP_ART_PART_LAYER_IDS.land]: false })
  assert.deepEqual(shownMapArtParts(readMapArtChoices(visibility), true), ['sea', 'terrain'])

  visibility = withMapArtOn(visibility, false)
  assert.deepEqual(readMapArtChoices(visibility), { on: false, parts: { sea: true, land: false, terrain: true, decor: true } })
  assert.deepEqual(shownMapArtParts(readMapArtChoices(visibility), true), [])

  visibility = withMapArtOn(visibility, true)
  assert.deepEqual(shownMapArtParts(readMapArtChoices(visibility), true), ['sea', 'terrain'])
  // Every part left out: the art is on but draws nothing.
  visibility = withMapArtPart(withMapArtPart(visibility, 'sea', false), 'terrain', false)
  assert.deepEqual(shownMapArtParts(readMapArtChoices(visibility), true), [])
})

test('nothing is drawn without the installed pack or under a photo foundation', () => {
  const choices = readMapArtChoices(withMapArtOn({}, true))
  assert.deepEqual(shownMapArtParts(choices, true), ['sea', 'land', 'terrain'])
  assert.deepEqual(shownMapArtParts(choices, false), [])
  assert.deepEqual(mapArtPartVisibility([]), NO_MAP_ART_PARTS)
  assert.deepEqual(mapArtPartVisibility(['terrain', 'sea']), { sea: true, land: false, terrain: true, decor: false })
})

test('the decorations are drawn only with the city and settlement art pack, which holds their drawings and rules', () => {
  const choices = readMapArtChoices(withMapArtOn({}, true))
  assert.deepEqual(shownMapArtParts(choices, true, { decorationsAvailable: true }), ['sea', 'land', 'terrain', 'decor'])
  assert.deepEqual(shownMapArtParts(choices, true, { decorationsAvailable: false }), ['sea', 'land', 'terrain'])
  // Without the engraved map (or under a photo foundation) the decorations go too: they sit at
  // its open-water points.
  assert.deepEqual(shownMapArtParts(choices, false, { decorationsAvailable: true }), [])
  const decorationsOnly = ['sea', 'land', 'terrain'].reduce((visibility, part) => withMapArtPart(visibility, part, false), withMapArtOn({}, true))
  assert.deepEqual(shownMapArtParts(readMapArtChoices(decorationsOnly), true, { decorationsAvailable: true }), ['decor'])
  assert.equal(decorationsOnly[MAP_ART_PART_LAYER_IDS.decor], undefined)
  assert.equal(withMapArtPart({}, 'decor', false)[MAP_ART_PART_LAYER_IDS.decor], false)
})

test('Show on atlas turns the art on and brings the parts back only when every one was left out', () => {
  const partial = withMapArtShown(withMapArtPart({}, 'sea', false))
  assert.deepEqual(shownMapArtParts(readMapArtChoices(partial), true), ['land', 'terrain'])
  const none = MAP_ART_PARTS.reduce((visibility, part) => withMapArtPart(visibility, part, false), withMapArtOn({}, false))
  assert.deepEqual(shownMapArtParts(readMapArtChoices(withMapArtShown(none)), true), ['sea', 'land', 'terrain'])
  assert.deepEqual(shownMapArtParts(readMapArtChoices(withMapArtShown(none)), true, { decorationsAvailable: true }), ['sea', 'land', 'terrain', 'decor'])
  // Show on atlas for the city and settlement art turns on the decorations and keeps the rest.
  const decorated = withMapDecorationsShown(withMapArtPart(withMapArtPart({}, 'decor', false), 'land', false))
  assert.deepEqual(shownMapArtParts(readMapArtChoices(decorated), true, { decorationsAvailable: true }), ['sea', 'terrain', 'decor'])
})

test('every pack map layer belongs to exactly one part', () => {
  assert.deepEqual(Object.keys(MAP_ART_VECTOR_LAYER_PARTS).sort(), [...WORLD_MAP_ART_VECTOR_LAYERS].sort())
  assert.deepEqual(Object.keys(MAP_ART_RASTER_LAYER_PARTS).sort(), [...WORLD_MAP_ART_RASTER_LAYERS].sort())
  assert.deepEqual(MAP_ART_VECTOR_LAYER_PARTS, { shore_art: 'sea', ground_art: 'land', relief_art: 'terrain' })
  assert.deepEqual(MAP_ART_RASTER_LAYER_PARTS, { 'water-depth': 'sea', 'coast-band': 'sea', 'biome-wash': 'land', dem: 'terrain' })
})

test('the note states stylized engraving for drawn parts, and only vegetation follows the year', () => {
  assert.equal(mapArtNote([]), null)
  assert.equal(mapArtNote(['terrain']), 'Stylized engraving, not a survey.')
  assert.equal(mapArtNote(['sea']), 'Stylized engraving, not a survey.')
  assert.equal(mapArtNote(['terrain', 'land']), 'Stylized engraving, not a survey.')
  assert.equal(mapArtFollowsSnapshot(['sea', 'terrain']), false)
  assert.equal(mapArtFollowsSnapshot(['land']), true)
  // The decorations are furniture, not data: their own line, after the data parts'.
  assert.equal(mapArtNote(['decor']), MAP_DECORATIONS_NOTE)
  assert.equal(mapArtNote(['decor', 'sea']), `Stylized engraving, not a survey. ${MAP_DECORATIONS_NOTE}`)
  assert.match(MAP_DECORATIONS_NOTE, /not records of real voyages/)
  // The vegetation follows the nearest snapshot; decorations change with the year; the rest is timeless.
  assert.equal(mapArtTimeBehavior(['land', 'decor']), 'nearest-snapshot')
  assert.equal(mapArtTimeBehavior(['sea', 'decor']), 'follows-year')
  assert.equal(mapArtTimeBehavior(['sea', 'terrain']), 'all-times')
})

test('the Layers popover, the saved view and Show on atlas carry the art choices', async () => {
  const { readFile } = await import('node:fs/promises')
  const controls = await readFile(new URL('../src/components/atlas/world/WorldLayerControls.tsx', import.meta.url), 'utf8')
  const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  // One full-row check for the art; while it is on, one for each part, in the Layers order.
  assert.match(controls, /<MapArtRows mapArt=\{mapArt\} \/>/)
  assert.match(controls, /\{mapArt\.on \? \(\s*<fieldset aria-label=/)
  assert.match(controls, /MAP_ART_PARTS\.map\(\(part\) => \(part === 'decor' && decorationsMissing \? null : \(\s*<LayerCheck/)
  // The Library does not offer the art packs yet, so no row sends the reader for one.
  assert.match(controls, /mapArt\.decorationsAvailability === 'not-installed'/)
  assert.doesNotMatch(controls, /action="Add City and settlement art"/)
  assert.match(controls, /onChange=\{\(on\) => mapArt\.onTogglePart\(part, on\)\}/)
  assert.match(controls, /mapArt\.availability === 'not-installed'/)
  assert.doesNotMatch(controls, /action="Add Engraved world map"/)
  // Saved with the other layer choices; older views migrate so map art starts off and retired land use clears (v5).
  assert.match(workspace, /const ATLAS_VIEW_UI_VERSION = 5/)
  assert.match(workspace, /setLayerVisibility\(migratedMapArtChoices\(activeLayerVisibility, version\)\)/)
  assert.match(workspace, /setLayerVisibility\(\(current\) => withMapArtOn\(current, on\)\)/)
  assert.match(workspace, /setLayerVisibility\(\(current\) => withMapArtPart\(current, part, on\)\)/)
  assert.match(workspace, /if \(layerRequest === 'map-art' \|\| layerRequest === 'decorations'\) \{[\s\S]*?setLayerVisibility\(layerRequest === 'decorations' \? withMapDecorationsShown : withMapArtShown\)/)
})
