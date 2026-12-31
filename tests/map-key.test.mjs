// The map key's claims (src/components/atlas/world/map-key.ts): one row per visible
// layer with its time behavior, the land-use snapshot label only when the scene has
// resolved one, the honest realm gap note, and a single table of layer names and
// behaviors that the Layers popover, the List and the key card all read.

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

const { LAYER_TIME_BEHAVIORS, REALM_COVERAGE_NOTE, ROUGH_PLACE_NOTE, TRACE_AREA_NOTE, WORLD_LAYERS, WORLD_LAYER_LABELS, mapKeyRows, mapKeyTimeLabel } = await import('../src/components/atlas/world/map-key.ts')
const { drawnMarks } = await import('../src/components/atlas/world/settlement-marks.ts')

const PANEL_LAYERS = [
  { id: 'landuse', label: 'Human landscapes' },
  { id: 'territories', label: 'Changing realms' },
  { id: 'settlements', label: 'Settlements' },
  { id: 'activity', label: 'Traces of past lives' },
  { id: 'landmarks', label: 'Places to explore' },
]

test('every world layer has exactly one declared time behavior', () => {
  assert.deepEqual(Object.keys(LAYER_TIME_BEHAVIORS).sort(), ['activity', 'biomes', 'landmarks', 'landuse', 'periodlanduse', 'settlements', 'territories'])
  assert.equal(LAYER_TIME_BEHAVIORS.territories, 'follows-year')
  assert.equal(LAYER_TIME_BEHAVIORS.settlements, 'follows-year')
  assert.equal(LAYER_TIME_BEHAVIORS.landuse, 'nearest-snapshot')
  assert.equal(LAYER_TIME_BEHAVIORS.activity, 'all-times')
  assert.equal(LAYER_TIME_BEHAVIORS.landmarks, 'all-times')
  assert.equal(LAYER_TIME_BEHAVIORS.biomes, 'all-times')
  assert.equal(LAYER_TIME_BEHAVIORS.periodlanduse, 'nearest-snapshot')
})

test('all layers visible yields one row per layer in panel order', () => {
  const rows = mapKeyRows(PANEL_LAYERS, { landuse: true }, { landuse: '1000 BCE' })
  assert.deepEqual(rows.map((row) => row.id), ['landuse', 'territories', 'settlements', 'activity', 'landmarks'])
  assert.deepEqual(rows.map((row) => row.label), PANEL_LAYERS.map((layer) => layer.label))
  assert.deepEqual(rows.map((row) => row.behavior), ['nearest-snapshot', 'follows-year', 'follows-year', 'all-times', 'all-times'])
})

test('a hidden layer claims nothing — its row disappears', () => {
  const rows = mapKeyRows(PANEL_LAYERS, { landuse: true, territories: false, activity: false }, {})
  assert.deepEqual(rows.map((row) => row.id), ['landuse', 'settlements', 'landmarks'])
})

test('settlements state their year behavior and uneven published ranking coverage', () => {
  const row = mapKeyRows(PANEL_LAYERS, {}, {}).find((entry) => entry.id === 'settlements')
  assert.equal(row.behavior, 'follows-year')
  assert.equal(row.note, 'Published historical population estimates; coverage is uneven.')
})

test('settlements ask for their resource instead of claiming source coverage when it is absent', () => {
  const row = mapKeyRows(PANEL_LAYERS, {}, {}, { settlementPackAvailability: 'not-installed' })
    .find((entry) => entry.id === 'settlements')
  assert.equal(row.note, 'Download Cities through time in Library to show settlements and capitals.')
})

test('settlements report an unavailable resource without telling the reader to add it again', () => {
  const row = mapKeyRows(PANEL_LAYERS, {}, {}, { settlementPackAvailability: 'unavailable' })
    .find((entry) => entry.id === 'settlements')
  assert.equal(row.note, 'Cities through time is not ready. Check it in Library.')
})

test('an absent visibility key means visible for the core layers, matching the panel', () => {
  const rows = mapKeyRows(PANEL_LAYERS, { landuse: true }, {})
  assert.equal(rows.length, 5)
})

test('the snapshot label rides only on the nearest-snapshot row, and only when resolved', () => {
  const resolved = mapKeyRows(PANEL_LAYERS, { landuse: true }, { landuse: '1000 BCE' })
  const landUseRow = resolved.find((row) => row.id === 'landuse')
  assert.equal(landUseRow.snapshotLabel, '1000 BCE')
  for (const row of resolved.filter((entry) => entry.id !== 'landuse')) {
    assert.equal('snapshotLabel' in row, false)
  }

  const unresolved = mapKeyRows(PANEL_LAYERS, { landuse: true }, {})
  assert.equal('snapshotLabel' in unresolved.find((row) => row.id === 'landuse'), false)
})

test('every layer hidden yields no rows rather than an invented claim', () => {
  const rows = mapKeyRows(PANEL_LAYERS, { landuse: false, territories: false, settlements: false, activity: false, landmarks: false }, { landuse: '1000 BCE' })
  assert.deepEqual(rows, [])
})

test('named waters add modern-name all-times rows when the physical pack is installed', () => {
  const hidden = mapKeyRows(PANEL_LAYERS, {}, {}, { namedWatersVisible: false })
  assert.equal(hidden.some((row) => row.id === 'named-waters' || row.id === 'named-rivers'), false)

  const shown = mapKeyRows(PANEL_LAYERS, {}, {}, { namedWatersVisible: true })
  const waters = shown.find((row) => row.id === 'named-waters')
  const rivers = shown.find((row) => row.id === 'named-rivers')
  assert.equal(waters.label, 'Seas and lakes (modern names)')
  assert.equal(waters.behavior, 'all-times')
  assert.equal(rivers.label, 'Rivers (modern names)')
  assert.equal(rivers.behavior, 'all-times')
})

test('the engraved map art claims only the parts the map draws, independent of the world layers', () => {
  const credits = [{
    id: 'resolve',
    label: 'RESOLVE Ecoregions 2017',
    attribution: 'Dinerstein et al.',
    license: 'CC BY 4.0',
  }]
  const rows = mapKeyRows(PANEL_LAYERS, {
    landuse: false, territories: false, settlements: false, activity: false, landmarks: false,
  }, {}, {
    mapArt: { parts: ['sea', 'land', 'terrain'], snapshotLabel: '1500 CE', credits },
  })
  assert.deepEqual(rows.map((row) => row.id), ['engraved-ground'])
  assert.equal(rows[0].label, 'Engraved map art')
  assert.equal(rows[0].behavior, 'nearest-snapshot')
  assert.equal(rows[0].snapshotLabel, '1500 CE')
  // It has a Layers control now, so its row opens Layers like the others.
  assert.notEqual(rows[0].opensLayers, false)
  assert.equal(rows[0].note, 'Stylized engraving, not a survey.')
  assert.deepEqual(rows[0].infoLines, ['RESOLVE Ecoregions 2017: Dinerstein et al. CC BY 4.0'])

  // Vegetation follows the nearest land-use snapshot; the sea and the terrain are timeless.
  const timeless = mapKeyRows(PANEL_LAYERS, {}, {}, {
    mapArt: { parts: ['terrain', 'sea'], snapshotLabel: '1500 CE', credits },
  }).find((row) => row.id === 'engraved-ground')
  assert.equal(timeless.behavior, 'all-times')
  assert.equal(timeless.snapshotLabel, undefined)
  assert.equal(timeless.note, 'Stylized engraving, not a survey.')
  assert.equal(mapKeyTimeLabel(timeless), 'All times')

  const vegetation = mapKeyRows(PANEL_LAYERS, {}, {}, {
    mapArt: { parts: ['land'], snapshotLabel: '1500 CE' },
  }).find((row) => row.id === 'engraved-ground')
  assert.equal(vegetation.note, 'Stylized engraving, not a survey.')
  assert.equal(mapKeyTimeLabel(vegetation), 'Map from 1500 CE')

  // Off, not installed, or under a photo foundation: no parts are drawn, so nothing is claimed.
  const hidden = mapKeyRows(PANEL_LAYERS, {}, {}, {
    mapArt: { parts: [], snapshotLabel: '1500 CE', credits },
  })
  assert.equal(hidden.some((row) => row.id === 'engraved-ground'), false)
})

test('visible today-borders add a present-day context row, hidden ones claim nothing', () => {
  const hidden = mapKeyRows(PANEL_LAYERS, {}, {}, { bordersTodayVisible: false })
  assert.equal(hidden.some((row) => row.id === 'borders-today'), false)

  const shown = mapKeyRows(PANEL_LAYERS, {}, {}, { bordersTodayVisible: true })
  const borders = shown.find((row) => row.id === 'borders-today')
  assert.equal(borders.label, 'Today’s borders')
  assert.equal(borders.behavior, 'today-reference')
  assert.equal(shown.at(-1).id, 'borders-today')

  const onlyBorders = mapKeyRows(PANEL_LAYERS, {
    landuse: false, territories: false, settlements: false, activity: false, landmarks: false,
  }, {}, { bordersTodayVisible: true })
  assert.deepEqual(onlyBorders.map((row) => row.id), ['borders-today'])
})

test('every world layer has one reader-facing name, in the Layers popover order', () => {
  assert.deepEqual(WORLD_LAYERS.map((layer) => layer.id), ['territories', 'settlements', 'landmarks', 'activity', 'landuse', 'periodlanduse', 'biomes'])
  assert.deepEqual(WORLD_LAYERS.map((layer) => layer.label), [
    'Realms and borders',
    'Cities',
    'Places',
    'Archaeological finds',
    'Farming and land use',
    'Cropland and grazing',
    'Natural landscapes today',
  ])
  assert.equal(WORLD_LAYER_LABELS.territories, 'Realms and borders')
})

test('the key marks only what does not follow the year', () => {
  assert.equal(mapKeyTimeLabel({ id: 'territories', behavior: 'follows-year' }), null)
  assert.equal(mapKeyTimeLabel({ id: 'landuse', behavior: 'nearest-snapshot', snapshotLabel: '1500 CE' }), 'Map from 1500 CE')
  assert.equal(mapKeyTimeLabel({ id: 'landuse', behavior: 'nearest-snapshot' }), 'Nearest map')
  assert.equal(mapKeyTimeLabel({ id: 'borders-today', behavior: 'today-reference' }), 'Today')
  assert.equal(mapKeyTimeLabel({ id: 'biomes', behavior: 'all-times' }), 'Today')
  assert.equal(mapKeyTimeLabel({ id: 'landmarks', behavior: 'all-times' }), 'All times')
})

test('the realms row carries the honest gap note only while no realm is drawn here', () => {
  assert.equal(REALM_COVERAGE_NOTE, 'No borders mapped here for this year.')
  const missing = mapKeyRows(PANEL_LAYERS, {}, {}, { realmsMissingHere: true }).find((row) => row.id === 'territories')
  assert.equal(missing.note, REALM_COVERAGE_NOTE)
  const drawn = mapKeyRows(PANEL_LAYERS, {}, {}, { realmsMissingHere: false }).find((row) => row.id === 'territories')
  assert.equal('note' in drawn, false)
})

test('the key draws the marks the map has drawn in view, and only those', () => {
  // What MapLibre placed over 1627 France at a regional zoom: two great cities' circles, cities
  // and towns placed with their names, notable places and a dig site; no capital and no place
  // without a size. A mark hidden under a larger city's name is not among them.
  const placed = [
    { layerId: 'settlements-points', properties: { tier: 'great', isCapital: false } },
    { layerId: 'settlements-labels', properties: { tier: 'great', isCapital: false } },
    { layerId: 'settlements-marks', properties: { tier: 'city', isCapital: false } },
    { layerId: 'settlements-marks', properties: { tier: 'town', isCapital: false } },
    { layerId: 'landmarks-points', properties: { mark: 'dig' } },
    { layerId: 'landmarks-points-minor', properties: { mark: 'place' } },
  ]
  assert.deepEqual(drawnMarks(placed), { settlements: ['great', 'city', 'town'], places: ['place', 'dig'] })
  // A capital's circle, and the hatched area of a place the gazetteer locates only roughly.
  const closer = drawnMarks([
    ...placed,
    { layerId: 'settlements-points', properties: { tier: 'city', isCapital: true } },
    { layerId: 'gazetteer-areas-fill', properties: { locationPrecision: 'rough' } },
    { layerId: 'gazetteer-points', properties: {} },
  ])
  assert.deepEqual(closer, { settlements: ['capital', 'great', 'city', 'town'], places: ['place', 'dig', 'uncertain'] })
  // Names alone, the selection and the journey draw no city or place mark.
  assert.deepEqual(drawnMarks([{ layerId: 'gazetteer-area-labels', properties: { locationPrecision: 'rough' } }, { layerId: 'selection-point-ring', properties: {} }]), { settlements: [], places: [] })
  const rows = mapKeyRows(WORLD_LAYERS, {}, {}, { settlementMarks: ['great', 'city', 'town'], placeMarks: ['place', 'dig', 'uncertain'] })
  assert.deepEqual(rows.find((row) => row.id === 'settlements').marks, ['great', 'city', 'town'])
  const placeRow = rows.find((row) => row.id === 'landmarks')
  assert.deepEqual(placeRow.marks, ['place', 'dig', 'uncertain'])
  // A drawn area says that its size is drawn, not measured.
  assert.equal(placeRow.note, ROUGH_PLACE_NOTE)
  assert.equal(mapKeyRows(WORLD_LAYERS, { settlements: false }, {}, { settlementMarks: ['city'] }).some((row) => row.id === 'settlements'), false)
  assert.equal('marks' in mapKeyRows(WORLD_LAYERS, {}, {}, { placeMarks: [] }).find((row) => row.id === 'landmarks'), false)
  // Finds say why they are soft areas, never pins.
  assert.equal(rows.find((row) => row.id === 'activity').note, TRACE_AREA_NOTE)
  assert.match(TRACE_AREA_NOTE, /protect the site/)
})
