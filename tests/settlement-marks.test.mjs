// The map's Copperplate mark language for cities and places (settlement-marks.ts): which mark a
// settlement or place wears, the order names claim the map's room in, the label typography,
// the hover words, and the images the marks are drawn from. The properties are those the
// installed tiles carry (world-atlas-worker.mjs); the figures are Chandler's for 1627.

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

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
        // Try the next extension before the default resolver.
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const marks = await import('../src/components/atlas/world/settlement-marks.ts')
const { WORLD_BASEMAP_STYLES } = await import('../src/components/atlas/world/basemap-styles.ts')
const { MAP_SERIF_REGULAR, MAP_SERIF_SEMIBOLD } = await import('../src/components/atlas/world/map-glyphs.ts')

// The few expression operators the mark filters and choices use, evaluated as MapLibre does,
// so the tests read the expressions' meaning rather than their spelling.
function evaluate(expression, properties, zoom = 5) {
  if (!Array.isArray(expression)) return expression
  const [operator, ...args] = expression
  switch (operator) {
    case 'get': return properties[args[0]] ?? null
    case 'literal': return args[0]
    case 'zoom': return zoom
    case 'boolean': return Boolean(evaluate(args[0], properties, zoom) ?? args[1])
    case 'coalesce': {
      for (const arg of args) {
        const value = evaluate(arg, properties, zoom)
        if (value !== null && value !== undefined) return value
      }
      return null
    }
    case '==': return evaluate(args[0], properties, zoom) === evaluate(args[1], properties, zoom)
    case '!=': return evaluate(args[0], properties, zoom) !== evaluate(args[1], properties, zoom)
    case '!': return !evaluate(args[0], properties, zoom)
    case '<': return evaluate(args[0], properties, zoom) < evaluate(args[1], properties, zoom)
    case '<=': return evaluate(args[0], properties, zoom) <= evaluate(args[1], properties, zoom)
    case '>=': return evaluate(args[0], properties, zoom) >= evaluate(args[1], properties, zoom)
    case 'has': return Object.prototype.hasOwnProperty.call(properties, args[0]) && properties[args[0]] !== null && properties[args[0]] !== undefined
    case '-': return evaluate(args[0], properties, zoom) - evaluate(args[1], properties, zoom)
    case 'min': return Math.min(...args.map((arg) => evaluate(arg, properties, zoom)))
    // A feature's distance to a point, in metres, from the point the test gives the feature.
    case 'distance': {
      const [longitude, latitude] = args[0].coordinates
      const [featureLongitude, featureLatitude] = properties.__point
      const north = (featureLatitude - latitude) * 111_320
      const east = (featureLongitude - longitude) * 111_320 * Math.cos((((latitude + featureLatitude) / 2) * Math.PI) / 180)
      return Math.hypot(north, east)
    }
    case 'any': return args.some((arg) => evaluate(arg, properties, zoom))
    case 'all': return args.every((arg) => evaluate(arg, properties, zoom))
    case 'case': {
      for (let index = 0; index < args.length - 1; index += 2) {
        if (evaluate(args[index], properties, zoom)) return evaluate(args[index + 1], properties, zoom)
      }
      return evaluate(args.at(-1), properties, zoom)
    }
    case 'match': {
      const input = evaluate(args[0], properties, zoom)
      for (let index = 1; index < args.length - 1; index += 2) {
        const labels = Array.isArray(args[index]) ? args[index] : [args[index]]
        if (labels.includes(input)) return evaluate(args[index + 1], properties, zoom)
      }
      return evaluate(args.at(-1), properties, zoom)
    }
    case 'step': {
      const input = evaluate(args[0], properties, zoom)
      let value = evaluate(args[1], properties, zoom)
      for (let index = 2; index < args.length; index += 2) {
        if (input >= args[index]) value = evaluate(args[index + 1], properties, zoom)
      }
      return value
    }
    default: throw new Error(`unsupported operator ${operator}`)
  }
}

// From the 1627 France tile.
const PARIS = { kind: 'settlement', name: 'Paris', tier: 'great', isCapital: false, globalRank: 4, population: 412_000, mapPriority: 1_000_004 }
const ROUEN = { kind: 'settlement', name: 'Rouen', tier: 'city', isCapital: false, globalRank: 53, population: 81_000, mapPriority: 2_000_053 }
const AMIENS = { kind: 'settlement', name: 'Amiens', tier: 'town', isCapital: false, globalRank: 273, population: 18_000, mapPriority: 3_000_273 }
const CAIRO_1500 = { kind: 'settlement', name: 'Cairo', tier: 'great', isCapital: true, globalRank: 3, population: 400_000, mapPriority: 3 }
const DROBAK_1940 = { kind: 'settlement', name: 'Drøbak', tier: 'place', isCapital: true, globalRank: null, population: null }

test('a settlement wears its capital mark first, else its size step for the year', () => {
  assert.equal(marks.settlementMarkOf(CAIRO_1500), 'capital')
  assert.equal(marks.settlementMarkOf(DROBAK_1940), 'capital')
  assert.equal(marks.settlementMarkOf(PARIS), 'great')
  assert.equal(marks.settlementMarkOf(ROUEN), 'city')
  assert.equal(marks.settlementMarkOf(AMIENS), 'town')
  assert.equal(marks.settlementMarkOf({ kind: 'settlement', name: 'Rouen' }), 'place', 'a tile without a size step draws a place')
  for (const properties of [CAIRO_1500, DROBAK_1940, PARIS, ROUEN, AMIENS]) {
    assert.equal(evaluate(marks.SETTLEMENT_MARK, properties), marks.settlementMarkOf(properties))
  }
})

test('capitals and great cities are always drawn; cities, towns and places give way to their names', () => {
  for (const properties of [CAIRO_1500, DROBAK_1940, PARIS]) {
    assert.equal(evaluate(marks.MAJOR_SETTLEMENT_FILTER, properties), true)
    assert.equal(evaluate(marks.MINOR_SETTLEMENT_FILTER, properties), false)
  }
  for (const properties of [ROUEN, AMIENS, { kind: 'settlement', name: 'a place' }]) {
    assert.equal(evaluate(marks.MAJOR_SETTLEMENT_FILTER, properties), false)
    assert.equal(evaluate(marks.MINOR_SETTLEMENT_FILTER, properties), true)
  }
  const fonts = { semibold: MAP_SERIF_SEMIBOLD, regular: MAP_SERIF_REGULAR }
  const room = marks.majorSettlementRoomLayout()
  assert.equal(room['icon-allow-overlap'], true)
  assert.equal(room['icon-ignore-placement'], false)
  const minor = marks.minorSettlementLayout(fonts)
  assert.equal(minor['icon-allow-overlap'], false, 'a smaller mark under a larger name waits')
  assert.equal(minor['text-optional'], true)
  assert.equal(minor['icon-optional'], false)
})

test('names claim the map in the order the reader cares about, each trying eight spots right first', () => {
  const fonts = { semibold: MAP_SERIF_SEMIBOLD, regular: MAP_SERIF_REGULAR }
  for (const layout of [marks.majorSettlementLabelLayout(fonts), marks.minorSettlementLayout(fonts)]) {
    assert.deepEqual(layout['text-variable-anchor'], ['left', 'bottom-left', 'top-left', 'right', 'bottom', 'top', 'bottom-right', 'top-right'])
    assert.equal(layout['text-max-width'], 40, 'a name is never stacked')
    const order = [CAIRO_1500, PARIS, ROUEN, AMIENS].map((properties) => evaluate(layout['symbol-sort-key'], properties))
    assert.deepEqual([...order].sort((first, second) => first - second), order)
  }
  // Sizes step down by tier, the semibold for capitals and cities.
  const layout = marks.minorSettlementLayout(fonts)
  assert.deepEqual([CAIRO_1500, PARIS, ROUEN, AMIENS, DROBAK_1940].map((properties) => evaluate(layout['text-size'], properties)), [15, 14, 13, 12.5, 15])
  assert.deepEqual(evaluate(layout['text-font'], ROUEN), [MAP_SERIF_SEMIBOLD])
  assert.deepEqual(evaluate(layout['text-font'], AMIENS), [MAP_SERIF_REGULAR])
  // The world view names capitals and great cities only; a city is named from a regional view.
  assert.equal(evaluate(layout['text-field'], ROUEN, 2), '')
  assert.equal(evaluate(layout['text-field'], ROUEN, 3.5), 'Rouen')
  // Each name sits two to four pixels clear of its mark, as the boards set them.
  const offsets = [CAIRO_1500, PARIS, ROUEN, AMIENS].map((properties) => evaluate(layout['text-radial-offset'], properties) * marks.MAP_MARK_LABEL_SIZES[marks.settlementMarkOf(properties)])
  for (const [index, mark] of ['capital', 'great', 'city', 'town'].entries()) {
    const gap = offsets[index] - marks.outerRadius(marks.MAP_MARKS[mark])
    assert.ok(gap >= 1.9 && gap <= 4, `${mark} name sits ${gap} px clear of its mark`)
  }
})

test('the marks keep the boards\' shapes: the map fills inside the edge it draws outside', () => {
  assert.deepEqual([marks.fillRadius(marks.MAP_MARKS.capital), marks.outerRadius(marks.MAP_MARKS.capital)], [4.8, 6.4])
  assert.deepEqual([marks.fillRadius(marks.MAP_MARKS.town), marks.outerRadius(marks.MAP_MARKS.town)], [2.25, 3.55])
  assert.equal(marks.fillRadius(marks.MAP_MARKS.place), 1.9)
  for (const style of WORLD_BASEMAP_STYLES) {
    const major = marks.majorSettlementMarkPaint(style.colors)
    // A capital is an open paper ring around an ink dot; a great city an ink disc on paper.
    assert.equal(evaluate(major['circle-color'], CAIRO_1500), style.colors.markPaper)
    assert.equal(evaluate(major['circle-stroke-color'], CAIRO_1500), style.colors.markInk)
    assert.equal(evaluate(major['circle-color'], PARIS), style.colors.markInk)
    assert.equal(evaluate(major['circle-stroke-color'], PARIS), style.colors.markPaper)
    // A town is an open ring, a city an ink disc, a place a bare ink dot.
    const minor = marks.minorSettlementPaint(style.colors)
    assert.deepEqual([evaluate(minor['icon-color'], AMIENS), evaluate(minor['icon-halo-color'], AMIENS)], [style.colors.markPaper, style.colors.markInk])
    assert.deepEqual([evaluate(minor['icon-color'], ROUEN), evaluate(minor['icon-halo-color'], ROUEN)], [style.colors.markInk, style.colors.markPaper])
    assert.equal(evaluate(minor['icon-halo-width'], { tier: 'place' }), 0)
  }
})

test('places wear the same language: a dot, a dig site\'s diamond, or an area when found only roughly', () => {
  assert.equal(marks.placeMarkOf({ mark: 'dig' }), 'dig')
  assert.equal(marks.placeMarkOf({ mark: 'place' }), 'place')
  assert.equal(marks.placeMarkOf({ locationPrecision: 'rough' }), 'uncertain')
  assert.equal(marks.mapMarkOfFeature({ id: 'landmark:Q5684', properties: { mark: 'dig' } }), 'dig')
  assert.equal(marks.mapMarkOfFeature({ id: 'pleiades:63806066', properties: { locationPrecision: 'rough' } }), 'uncertain')
  assert.equal(marks.mapMarkOfFeature({ id: 'settlement:paris', properties: PARIS }), 'great')
  assert.equal(marks.mapMarkOfFeature({ id: 'territory:12', properties: {} }), null)
  assert.equal(marks.PLACE_MARK_LABELS.place, 'Notable place')
  assert.equal(marks.MAP_MARK_LABELS.uncertain, 'Place not found exactly')
  const layout = marks.placeMarkLayout(MAP_SERIF_REGULAR, ['get', 'name'])
  assert.equal(evaluate(layout['icon-image'], { mark: 'dig' }), marks.MARK_DIAMOND_IMAGE_ID)
  assert.equal(evaluate(layout['icon-image'], { mark: 'place' }), marks.MARK_DISC_IMAGE_ID)
  assert.equal(layout['icon-allow-overlap'], false, 'a place never sits on a city')
  // Agade (Pleiades 63806066) lies somewhere near its rough point: an oval, closed, about 20 km
  // north to south either side.
  const ring = marks.uncertainAreaRing(44.5, 32.5)
  assert.equal(ring.length, 49)
  assert.deepEqual(ring[0], ring.at(-1))
  const latitudes = ring.map(([, latitude]) => latitude)
  assert.ok(Math.abs(Math.max(...latitudes) - 32.5 - 20_000 / 111_320) < 0.001)
})

test('the hover card says a city\'s size in plain words', () => {
  assert.equal(marks.settlementSizePhrase(ROUEN), 'City, about 81,000 people')
  // Chandler's Lima (14,262 in 1599) and Dundee (8,047 in 1651), as 1627 draws them.
  assert.equal(marks.settlementSizePhrase({ tier: 'town', population: 14_262 }), 'Town, about 14,000 people')
  assert.equal(marks.settlementSizePhrase({ tier: 'town', population: 8_047 }), 'Town, about 8,000 people')
  assert.equal(marks.settlementSizePhrase(PARIS), 'Great city, about 412,000 people')
  assert.equal(marks.settlementSizePhrase(DROBAK_1940), 'Settlement, size not recorded for this year')
})

test('while the globe unrolls, each name takes its first spot, right of its mark, where MapLibre keeps it', () => {
  assert.deepEqual(marks.GLOBE_UNROLL_ZOOMS, [4.5, 6])
  // The globe itself (4.5 and below) and the flat map (6 and above) choose among all eight spots.
  assert.equal(marks.namesTakeFirstSpot(4.4), false)
  assert.equal(marks.namesTakeFirstSpot(4.5), false)
  assert.equal(marks.namesTakeFirstSpot(4.51), true)
  assert.equal(marks.namesTakeFirstSpot(5.9), true)
  assert.equal(marks.namesTakeFirstSpot(6), false)
  // The first spot is the right: MapLibre names the side of the text that touches the mark.
  assert.equal(marks.LABEL_SPOTS[0], 'left')
  // A name at one fixed spot is set one padding (2 px) further out, where a name choosing among
  // spots sits, so it keeps clear of a capital's room either way.
  for (const properties of [CAIRO_1500, PARIS, ROUEN, AMIENS, DROBAK_1940]) {
    const size = evaluate(marks.majorSettlementLabelLayout({ semibold: MAP_SERIF_SEMIBOLD, regular: MAP_SERIF_REGULAR })['text-size'], properties)
    const extra = evaluate(marks.settlementLabelRadialOffset(true), properties) - evaluate(marks.settlementLabelRadialOffset(false), properties)
    assert.ok(Math.abs(extra * size - 2) < 0.02, `${properties.name}: ${extra * size}`)
  }
  assert.ok(Math.abs((marks.selectionLabelRadialOffset(true) - marks.selectionLabelRadialOffset(false)) * 15 - 2) < 0.02)
  assert.ok(marks.placeLabelRadialOffset(true).at(-1) > marks.placeLabelRadialOffset(false).at(-1))
  assert.ok(marks.gazetteerLabelRadialOffset(true) > marks.gazetteerLabelRadialOffset(false))
})

test('a selection hides its own name and a same-named place close by, never one far away', () => {
  // Paris selected (Wikidata Q90's point); the same name from the gazetteer's Lutetia record
  // nearby, and Paris, Texas, far away.
  const parisPoint = [2.3522, 48.8566]
  const condition = marks.selectedNameCondition('settlement:paris', 'Paris', parisPoint)
  assert.equal(evaluate(condition, { id: 'settlement:paris', name: 'Paris', __point: parisPoint }), true)
  assert.equal(evaluate(condition, { id: 'landmark:Q90', name: 'Paris', __point: [2.35, 48.86] }), true)
  assert.equal(evaluate(condition, { id: 'pleiades:109126', label: 'Paris', __point: [2.34, 48.85] }), true)
  assert.equal(evaluate(condition, { id: 'settlement:paris-texas', name: 'Paris', __point: [-95.5555, 33.6609] }), false)
  assert.equal(evaluate(condition, { id: 'settlement:rouen', name: 'Rouen', __point: [1.0993, 49.4432] }), false)
  assert.ok(marks.SAME_PLACE_REACH_METRES <= 30_000)
  // With no name to match, only the selected feature itself.
  assert.deepEqual(marks.selectedNameCondition('settlement:paris', null, null), ['==', ['get', 'id'], 'settlement:paris'])
})

test('the key reads the marks MapLibre placed, from the layers that draw marks', () => {
  for (const layerId of ['settlements-points', 'settlements-marks']) assert.ok(marks.SETTLEMENT_MARK_LAYER_IDS.includes(layerId))
  for (const layerId of ['landmarks-points', 'landmarks-points-minor', 'gazetteer-points', 'gazetteer-areas-fill']) assert.ok(marks.PLACE_MARK_LAYER_IDS.includes(layerId))
  // A name with no mark of its own never counts.
  assert.equal(marks.PLACE_MARK_LAYER_IDS.includes('gazetteer-area-labels'), false)
  assert.equal(marks.drawnMarksKey(marks.NO_DRAWN_MARKS), '|')
  assert.equal(marks.drawnMarksKey({ settlements: ['capital', 'town'], places: ['dig'] }), 'capital,town|dig')
})

test('the mark images are distance fields about as large as the marks, and the hatching tiles', () => {
  for (const image of [marks.markDiscImage(), marks.markDiamondImage()]) {
    const alphaAt = (x, y) => image.data[(y * image.width + x) * 4 + 3]
    assert.equal(image.width, 16)
    assert.ok(alphaAt(8, 8) >= 0.9 * 255, 'solid at the centre')
    assert.equal(alphaAt(0, 0), 0)
  }
  const { image, pixelRatio } = marks.hatchImage('#4a3420', '#f6eedb')
  assert.equal(pixelRatio, 2)
  const alphaAt = (x, y) => image.data[(((y + image.height) % image.height) * image.width + ((x + image.width) % image.width)) * 4 + 3]
  // Lines run along x + y: the same along every diagonal step, wrapping at the edges.
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) assert.equal(alphaAt(x, y), alphaAt(x + 1, y - 1))
  }
  // Solid lines of a third of the ink on the paper, so overlapping areas never darken.
  assert.deepEqual([...image.data.slice(0, 3)], [188, 175, 155])
  assert.equal(Math.max(...[...image.data].filter((_, index) => index % 4 === 3)), 255)
  // The keyboard's ring: clear in the middle, ink dashes on a paper edge.
  const focus = marks.focusRingImage('#4a3420', '#f6eedb')
  const centre = (focus.image.height / 2) * focus.image.width + focus.image.width / 2
  assert.equal(focus.image.data[centre * 4 + 3], 0)
  const colours = new Set()
  for (let index = 0; index < focus.image.data.length; index += 4) {
    if (focus.image.data[index + 3] === 255) colours.add(focus.image.data.slice(index, index + 3).join(','))
  }
  assert.ok(colours.has('74,52,32') && colours.has('246,238,219'), 'the ring holds both ink and paper')
})

test('roughly located places close together share one area, each keeping its own name', () => {
  // Pleiades 4.1 places located only roughly: two of Babylon's temples, Agade (its site still
  // debated, some 8 km east of them) and Ugal-amaru, some 30 km north; Nippur is located
  // precisely. Points as the gazetteer gives them.
  const place = (id, title, longitude, latitude, locationPrecision = 'rough') => ({
    id: `pleiades:${id}`,
    geometry: { type: 'Point', coordinates: [longitude, latitude] },
    properties: { id: `pleiades:${id}`, name: title, label: title, locationPrecision },
  })
  const places = [
    place(923543650, 'Ekarzagina', 44.4214939, 32.5337869),
    place(764089567, 'Ekagula', 44.434117, 32.534242),
    place(63806066, 'Agade', 44.5, 32.5),
    place(912910, 'Nippur', 45.23056353333333, 32.126762633333335, 'precise'),
    place(154202833, 'Ugal-amaru', 44.61171977570376, 32.76091124560528),
  ]
  const areas = marks.roughPlaceAreas(places)
  assert.deepEqual(areas.map((area) => area.id), ['pleiades:923543650', 'pleiades:154202833'])
  // The shared oval holds every place it stands for.
  const [shared] = areas
  const longitudes = shared.geometry.coordinates[0].map(([longitude]) => longitude)
  assert.ok(Math.max(...longitudes) > 44.5, 'Agade lies inside the shared area')
  assert.equal(areas.some((area) => area.id === 'pleiades:912910'), false, 'a precisely located place is never an area')
})

test('the best-recorded place named in its own time draws and names a shared rough spot', () => {
  // Pleiades 4.1 at 44.5 E 32.5 N, as c. 2200 BCE lists them (dated places first): the Akkad
  // Survey Area (four names, all English TAVO Index labels), Tall Nimrūd (one modern name) and
  // Agade (four Akkadian names, undated).
  const rough = (id, label, extra) => ({ id: `pleiades:${id}`, geometry: { type: 'Point', coordinates: [44.5, 32.5] }, properties: { id: `pleiades:${id}`, label, locationPrecision: 'rough', ...extra } })
  const survey = rough(360094475, 'Akkad Survey Area', { modernNameOnly: true, nameCount: 4 })
  const mound = rough(619096572, 'Tall Nimrūd', { nameCount: 1 })
  const agade = rough(63806066, 'Agade', { nameCount: 4 })
  assert.deepEqual(marks.roughPlaceAreas([survey, mound, agade]).map((area) => area.id), ['pleiades:63806066'])
  // Their names, set on the same spot, are placed Agade first, the survey area last.
  const sortKey = marks.roughPlaceLabelLayout(MAP_SERIF_REGULAR)['symbol-sort-key']
  const order = [survey, mound, agade].sort((first, second) => evaluate(sortKey, first.properties) - evaluate(sortKey, second.properties))
  assert.deepEqual(order.map((place) => place.properties.label), ['Agade', 'Tall Nimrūd', 'Akkad Survey Area'])
  for (const place of [survey, mound, agade]) assert.equal(evaluate(sortKey, place.properties), marks.roughPlaceRank(place.properties))
  // With nothing recorded, a place keeps the order given.
  assert.equal(marks.roughPlaceRank({}), 0)
})

test('overlapping areas share one dashed outline that never crosses another area', () => {
  // Pleiades 4.1: Agade's rough spot, E-ibbi-Anum some 23 km south (their ovals overlap), and
  // Ekurra some 66 km north, clear of both.
  const rough = (id, longitude, latitude) => ({ id: `pleiades:${id}`, geometry: { type: 'Point', coordinates: [longitude, latitude] }, properties: { id: `pleiades:${id}`, locationPrecision: 'rough' } })
  const places = [rough(63806066, 44.5, 32.5), rough(667048535, 44.467, 32.295), rough(401704033, 44.257, 33.058)]
  const areas = marks.roughPlaceAreas(places)
  assert.equal(areas.length, 3)
  const outlines = marks.roughPlaceAreaOutlines(places)
  // Ekurra keeps its whole oval, closed; each of the overlapping two keeps one open arc.
  const closed = outlines.filter(({ geometry }) => geometry.coordinates[0].join() === geometry.coordinates.at(-1).join())
  assert.equal(closed.length, 1)
  assert.equal(outlines.length, 3)
  // No outline point lies inside another area.
  const ovalOf = (area) => {
    const ring = area.geometry.coordinates[0]
    const longitudes = ring.map(([longitude]) => longitude)
    const latitudes = ring.map(([, latitude]) => latitude)
    return {
      centre: [(Math.max(...longitudes) + Math.min(...longitudes)) / 2, (Math.max(...latitudes) + Math.min(...latitudes)) / 2],
      radii: [(Math.max(...longitudes) - Math.min(...longitudes)) / 2, (Math.max(...latitudes) - Math.min(...latitudes)) / 2],
    }
  }
  const ovals = areas.map(ovalOf)
  for (const { geometry } of outlines) {
    for (const [longitude, latitude] of geometry.coordinates) {
      const inside = ovals.filter(({ centre, radii }) => ((longitude - centre[0]) / radii[0]) ** 2 + ((latitude - centre[1]) / radii[1]) ** 2 < 0.98)
      assert.equal(inside.length, 0, `${longitude}, ${latitude} lies inside another area`)
    }
  }
})

test('globe-zoom capital decluttering hides tiny modern micro-capitals, keeps major capitals and historical capitals, and enforces non-overlapping icon+label layout', () => {
  const fonts = { semibold: MAP_SERIF_SEMIBOLD, regular: MAP_SERIF_REGULAR }
  const layout = marks.globeMajorSettlementLayout(fonts)
  assert.equal(marks.GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM, 2.8)
  assert.equal(layout['icon-allow-overlap'], false, 'globe capital bullseyes must never pile on top of each other')
  assert.equal(layout['text-optional'], false, 'every globe capital mark appears cleanly paired with its name')
  assert.ok(layout['icon-padding'] >= 8, 'globe icons keep generous breathing room')
  assert.ok(marks.SETTLEMENT_MARK_LAYER_IDS.includes('settlements-globe-marks'))

  const tokyo = { kind: 'settlement', name: 'Tokyo', tier: 'great', isCapital: true, globalRank: 1, population: 36_371_000, mapPriority: 1, startYear: 1600 }
  const oslo = { kind: 'settlement', name: 'Oslo', tier: 'town', isCapital: true, globalRank: 450, population: 1_050_000, mapPriority: 450, startYear: 1000 }
  const historicalNoPop = { kind: 'settlement', name: 'Nidaros', tier: 'place', isCapital: true, globalRank: null, startYear: 997 }
  const hamilton = { kind: 'settlement', name: 'Hamilton', tier: 'place', isCapital: true, globalRank: null, startYear: 2020 }
  const castries = { kind: 'settlement', name: 'Castries', tier: 'town', isCapital: true, globalRank: 5_400, population: 20_000, mapPriority: 5_400, startYear: 2020 }

  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, tokyo, 1.35), true)
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, oslo, 1.35), true)
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, PARIS, 1.35), true)
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, historicalNoPop, 1.35), true)
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, hamilton, 1.35), false, 'tiny Bermuda micro-capital waits until regional zoom')
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, castries, 1.35), false, 'tiny Caribbean micro-capital waits until regional zoom')
  assert.equal(evaluate(marks.GLOBE_MAJOR_SETTLEMENT_FILTER, ROUEN, 1.35), false)

  const capitalImg = marks.capitalGlobeMarkImage('#2a2118', '#f5efe1')
  const greatImg = marks.greatCityGlobeMarkImage('#2a2118', '#f5efe1')
  assert.equal(capitalImg.pixelRatio, 2)
  assert.equal(capitalImg.image.data.length, capitalImg.image.width * capitalImg.image.height * 4)
  assert.equal(greatImg.pixelRatio, 2)
  assert.equal(greatImg.image.data.length, greatImg.image.width * greatImg.image.height * 4)
})
