// The derived journey view (src/domain/journey.ts) and its map data
// (src/components/atlas/world/journey-map.ts): where each item of an ordered source sits on
// the map, how stops merge and share markers, when Time order exists, and what the atlas
// draws (one disc per place group at each zoom with the selected stop always its own disc,
// every place of a several-place passage a numbered disc, one line per leg whichever way it
// is travelled, only the selected stop's own legs while one is chosen, the camera for a
// stop, and the time a source with no dated stop belongs to).
//
// Every place below is a pinned authentic record from the installed OpenBible ancient-place
// data (open-bible-7eb18a5, data/ancient.jsonl, read through parseOpenBibleAncient): its id,
// label, geometry kind, and coordinates are exactly what /api/atlas/places answers for the
// cited verse. Abraham's passages are his real STEPBible TIPNR references
// (step-bible-b86d26c). Map objects come from tests/fixtures/world-atlas-rows.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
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

const {
  buildJourney,
  featureAnchorPoint,
  journeyCountsLabel,
  journeyEra,
  journeyInputFromEntityJourney,
  journeyReadable,
  journeyTitle,
  personYears,
} = await import('../src/domain/journey.ts')
const {
  JOURNEY_BOOK_PILL_FOLD,
  deriveJourneyBooks,
  discsCollide,
  extractBookIdFromAddress,
  filterJourneyByBook,
  filterJourneyByPresence,
  journeyArrivalFrame,
  journeyBookPillCount,
  journeyBounds,
  journeyFeaturesAtZoom,
  journeyHasLines,
  journeyMapAtZoom,
  journeyMapData,
  journeyPresenceCounts,
  journeyStopFocus,
  journeyStopRoute,
  journeyTierZoom,
  journeyTripsPhrase,
  legArrow,
  legArrowNear,
  partitionJourneyBookPills,
  resolveDefaultJourneyViewMode,
  resolveShowJourneyLines,
  visibleJourneyBooks,
} = await import('../src/components/atlas/world/journey-map.ts')
const { journeyLegArc } = await import('../src/components/atlas/world/journey-arcs.ts')
const { INCA_EMPIRE_FINAL, PATALIPUTRA, TENOCHTITLAN, rectanglePolygon } = await import('./fixtures/world-atlas-rows.mjs')

// --- pinned OpenBible places (id, label, kind, [lon, lat]) -----------------------------

function openBible(id, label, precision, point) {
  return { id: `openbible:${id}`, label, point, precision, kind: 'place' }
}

const ASSYRIA = openBible('a3d1321', 'Assyria', 'approximate', [43.1528, 36.3594])
const EUPHRATES = openBible('a62dec4', 'Euphrates', 'approximate', [47.442, 31.0043])
const TIGRIS = openBible('a38ebfd', 'Tigris', 'approximate', [47.4421, 31.0043])
const CANAAN = openBible('a581f0c', 'Canaan', 'approximate', [35.333333, 32.766667])
const CHALDEA = openBible('a32a4f8', 'Chaldea', 'approximate', [46.104444, 30.962222])
const HARAN = openBible('a6d9af3', 'Haran', 'exact', [39.032778, 36.864444])
const UR = openBible('a6cf75c', 'Ur 1', 'exact', [46.104444, 30.962222])
const MOREH = openBible('a38ad9f', 'Moreh 1', 'approximate', [35.281944, 32.213611])
const SHECHEM = openBible('adf74d4', 'Shechem', 'exact', [35.281944, 32.213611])
const NEGEB = openBible('a1cb244', 'Negeb', 'approximate', [34.840833, 31.244722])
const EGYPT = openBible('af301ca', 'Egypt', 'approximate', [31.3075, 30.129444])
const JORDAN_VALLEY = openBible('aa54aa4', 'Jordan Valley', 'approximate', [35.57, 32.317222])
const SODOM = openBible('a0aa664', 'Sodom', 'approximate', [35.449223, 31.20849])
const HEBRON = openBible('a85151a', 'Hebron', 'exact', [35.10222, 31.525087])
const BEERSHEBA_2 = openBible('a075d61', 'Beersheba 2', 'exact', [34.840833, 31.244722])
const APHEK_2 = openBible('a7b2e63', 'Aphek 2', 'exact', [34.930417, 32.105])
const APHEK_3 = openBible('a6fc60d', 'Aphek 3', 'exact', [35.7, 32.766667])
// Two names for one hill at Jerusalem, 180 m apart in the data.
const SALEM = openBible('aad7e4e', 'Salem', 'exact', [35.234167, 31.776667])
const THE_LORD_WILL_PROVIDE = openBible('a559399', 'The Lord Will Provide', 'exact', [35.235556, 31.777778])

// The places each verse names, exactly as installed.
const VERSE_PLACES = {
  'GEN.2.14': [ASSYRIA, EUPHRATES, TIGRIS],
  'DAN.10.4': [TIGRIS],
  'GEN.11.26': [],
  'GEN.11.27': [],
  'GEN.11.29': [],
  'GEN.11.31': [CANAAN, CHALDEA, HARAN, UR],
  'GEN.12.1': [],
  'GEN.12.4': [HARAN],
  'GEN.12.5': [CANAAN, HARAN],
  'GEN.12.6': [MOREH, SHECHEM],
  'GEN.12.7': [],
  'GEN.12.9': [NEGEB],
  'GEN.12.10': [CANAAN, EGYPT],
  'GEN.12.14': [EGYPT],
  'GEN.13.1': [EGYPT, NEGEB],
  'GEN.13.12': [CANAAN, JORDAN_VALLEY, SODOM],
  'GEN.13.18': [HEBRON],
  'GEN.15.18': [EGYPT, EUPHRATES],
  'JER.13.4': [EUPHRATES],
  'GEN.21.31': [BEERSHEBA_2],
  'GEN.22.19': [BEERSHEBA_2],
  '1KI.20.30': [APHEK_3],
  'GEN.14.18': [SALEM],
  'GEN.22.14': [THE_LORD_WILL_PROVIDE],
}

// The place a TIPNR place identity resolves to (/api/atlas/entity-places); people resolve to none.
const ENTITY_PLACES = {
  'bible:tipnr:Euphrates@Gen.2.14': [EUPHRATES],
  'bible:tipnr:Tigris@Gen.2.14': [TIGRIS],
  'bible:tipnr:Haran@Gen.11.31': [HARAN],
  'bible:tipnr:Hebron@Gen.13.18': [HEBRON],
  'bible:tipnr:Aphek@Jos.12.18': [APHEK_2],
  'bible:tipnr:Abraham@Gen.11.26-1Pe': [],
}

const BOOKS = { GEN: 'Genesis', DAN: 'Daniel', JER: 'Jeremiah', '1KI': '1 Kings' }

function verseLabel(osis) {
  const [book, chapter, verse] = osis.split('.')
  return `${BOOKS[book]} ${chapter}:${verse}`
}

function passage(osis, { inNote = true } = {}) {
  const start = `bible:osis:${osis}`
  const label = verseLabel(osis)
  const item = { reference: { corpusId: 'bible', editionId: '', start, end: start, displayAddress: label }, label }
  if (inNote) item.target = { kind: 'reference', corpusId: 'bible', workId: 'bible', start, end: start }
  return item
}

function entityLink(entityId, label, entityKind) {
  return { reference: null, target: { kind: 'entity', entityId }, label, entityKind }
}

function featureLink(featureKind, featureId, label, year) {
  return { reference: null, target: { kind: 'feature', featureKind, featureId, label, year }, label }
}

function noteList(title, items) {
  return { source: { kind: 'note', noteId: 'note-1' }, title, orderLabel: 'Note order', items, total: items.length }
}

// What the loader resolves for each item, from the pinned records above.
function locate(items, extra = {}) {
  return items.map((item, index) => {
    if (extra[index]) return extra[index]
    if (item.reference) return { places: VERSE_PLACES[item.reference.start.slice('bible:osis:'.length)] }
    if (item.target?.kind === 'entity') return { places: ENTITY_PLACES[item.target.entityId] ?? [] }
    return { places: [] }
  })
}

// --- where stops go ------------------------------------------------------------------------

test('Rivers of Eden: the note’s Euphrates link places Genesis 2:14, Daniel 10:4 sits at the Tigris, Abraham is not on the map', () => {
  const items = [
    passage('GEN.2.14'),
    entityLink('bible:tipnr:Euphrates@Gen.2.14', 'Euphrates', 'place'),
    passage('DAN.10.4'),
    entityLink('bible:tipnr:Abraham@Gen.11.26-1Pe', 'Abraham', 'person'),
  ]
  const view = buildJourney(noteList('Rivers of Eden', items), locate(items))

  assert.equal(view.title, 'Rivers of Eden on the map')
  assert.equal(view.order, 'source')
  assert.equal(view.orderLabel, 'Note order')
  assert.equal(view.timeOrderAvailable, false)
  assert.deepEqual(view.stops.map((stop) => stop.label), ['Genesis 2:14 · Euphrates', 'Daniel 10:4 · Tigris'])
  // The passage and the place link right after it are one stop at one place.
  assert.deepEqual(view.stops[0].itemIndices, [0, 1])
  assert.equal(view.stops[0].place.id, EUPHRATES.id)
  assert.equal(view.stops[1].place.id, TIGRIS.id)
  // Read opens each stop's own passage at its position among the note's passages.
  assert.deepEqual(view.stops.map((stop) => [stop.reference.start, stop.readItem]), [['bible:osis:GEN.2.14', 1], ['bible:osis:DAN.10.4', 2]])
  assert.deepEqual(journeyReadable(view.stops[1]), { reference: view.stops[1].reference, readItem: 2, stop: 2 })
  assert.deepEqual(view.notOnMap.map((entry) => [entry.label, entry.reference, entry.unchecked ?? false]), [['Abraham', null, false]])
  assert.equal(journeyReadable(view.notOnMap[0]), null)
  // Assyria is named by Genesis 2:14 but was not chosen; the Tigris is a stop of its own.
  assert.deepEqual(view.otherPlaces.map((place) => place.name), ['Assyria'])
  // The data puts the Euphrates and the Tigris at one confluence point: one marker, "1·2".
  assert.deepEqual(view.stops[0].sharesMarkerWith, [2])
  assert.equal(view.stops[0].marker, view.stops[1].marker)
  assert.equal(journeyCountsLabel(view), '2 on the map · 1 not on the map')

  // Ten metres apart: one disc at every zoom, showing stop 1 with a "+1" badge for stop 2.
  const map = journeyMapData(view, { showLines: true })
  assert.equal(map.markers.features.length, 1)
  const disc = map.markers.features[0].properties
  assert.deepEqual([disc.label, disc.badge, disc.stopsLabel, disc.minZoom, disc.maxZoom], ['1', '+1', 'Stops 1 and 2', 0, 25])
  assert.equal(disc.name, 'Euphrates · Tigris')
  // Ten metres apart: no line is drawn for a leg that goes nowhere, so the panel offers no
  // Lines control.
  assert.equal(map.lines.features.length, 0)
  assert.equal(journeyHasLines(view), false)
})

test('a place link anywhere in the note decides a passage that names several places', () => {
  const items = [
    passage('GEN.2.14'),
    passage('DAN.10.4'),
    entityLink('bible:tipnr:Abraham@Gen.11.26-1Pe', 'Abraham', 'person'),
    entityLink('bible:tipnr:Euphrates@Gen.2.14', 'Euphrates', 'place'),
  ]
  const view = buildJourney(noteList('Rivers of Eden', items), locate(items))
  assert.deepEqual(view.stops.map((stop) => stop.label), ['Genesis 2:14 · Euphrates', 'Daniel 10:4 · Tigris', 'Euphrates'])
  // The place link at the end is a later return to the Euphrates: its own number, shared marker.
  assert.equal(view.stops[2].reference, null)
  assert.equal(view.stops[2].readItem, null)
  assert.deepEqual(view.stops[0].sharesMarkerWith, [2, 3])
  const disc = journeyMapData(view, { showLines: true }).markers.features[0].properties
  assert.deepEqual([disc.label, disc.badge, disc.stops], ['1', '+2', ',1,2,3,'])
})

test('without a deciding link a multi-place passage is one cluster: each of its places a numbered disc, its lines drawn only while it is chosen', () => {
  const alone = [passage('GEN.2.14')]
  const cluster = buildJourney(noteList('Eden', alone), locate(alone)).stops
  assert.equal(cluster.length, 1)
  assert.equal(cluster[0].place, null)
  assert.equal(cluster[0].label, 'Genesis 2:14')
  assert.equal(cluster[0].detail, 'Assyria, Euphrates, Tigris')
  assert.deepEqual(cluster[0].cluster.map((place) => place.id), [ASSYRIA.id, EUPHRATES.id, TIGRIS.id])

  // Linking two of its places decides nothing: which one is meant cannot be known.
  const twoLinks = [
    passage('GEN.2.14'),
    entityLink('bible:tipnr:Euphrates@Gen.2.14', 'Euphrates', 'place'),
    entityLink('bible:tipnr:Tigris@Gen.2.14', 'Tigris', 'place'),
  ]
  const undecided = buildJourney(noteList('Rivers', twoLinks), locate(twoLinks))
  assert.equal(undecided.stops[0].place, null)
  assert.equal(undecided.stops[0].cluster.length, 3)

  // Shown on the map by itself (Reading's Show on map), the verse draws every place it names as
  // a full disc numbered 1, at every zoom: Assyria, and the Euphrates and the Tigris, which
  // share one confluence point in the data.
  const edenMap = journeyMapData(buildJourney(noteList('Eden', alone), locate(alone)), { showLines: true })
  for (const zoom of [3, 6, 9]) {
    assert.deepEqual(journeyFeaturesAtZoom(edenMap.markers, zoom).map((feature) => feature.properties).map((disc) => [disc.label, disc.badge, disc.placeName, disc.name, disc.selected]), [
      ['1', '', 'Assyria', 'Assyria', false],
      ['1', '', 'Euphrates', 'Euphrates · Tigris', false],
    ])
  }
  assert.equal(edenMap.lines.features.length, 0)

  // Haran → Genesis 11:31 (four places) → Hebron.
  const around = [passage('GEN.12.4'), passage('GEN.11.31'), passage('GEN.13.18')]
  const view = buildJourney(noteList('Around a cluster', around), locate(around))
  assert.deepEqual(view.stops.map((stop) => stop.place?.name ?? null), ['Haran', null, 'Hebron'])
  const map = journeyMapData(view, { showLines: true })
  // The cluster has no one place, so it gets no disc of its own (never one at an averaged
  // point): every place it names is a full disc numbered 2, like any stop, and Haran's disc
  // counts it too. Nothing fainter is drawn.
  const regional = (collection) => journeyFeaturesAtZoom(collection, 7).map((feature) => feature.properties)
  assert.deepEqual(regional(map.markers).map((disc) => [disc.label, disc.badge, disc.name, disc.stops]), [
    ['1', '+1', 'Haran', ',1,2,'],
    ['3', '', 'Hebron', ',3,'],
    ['2', '', 'Canaan', ',2,'],
    ['2', '', 'Chaldea · Ur', ',2,'],
  ])
  assert.ok(regional(map.markers).every((disc) => disc.count >= 1 && typeof disc.firstStop === 'number'))
  assert.equal('clusterMembers' in map, false)
  // While it is not chosen the cluster breaks the line: no spoke runs to each of its places.
  assert.equal(map.lines.features.length, 0)
  assert.equal(map.arrows.features.length, 0)
  assert.equal(journeyMapData(view, { showLines: true, selectedStop: 1 }).lines.features.length, 0)
  // Chosen, its way in runs to the place it names closest to the stop before (Haran itself, so
  // no line) and its way out from the one closest to the stop after: Canaan → Hebron, one way.
  // That leg is what the Lines control governs.
  assert.equal(journeyHasLines(view), true)
  const chosen = journeyMapData(view, { showLines: true, selectedStop: 2 })
  const chosenDiscs = regional(chosen.markers)
  assert.deepEqual(chosenDiscs.filter((disc) => disc.selected).map((disc) => [disc.name, disc.label, disc.badge]).sort(), [
    ['Canaan', '2', ''],
    ['Chaldea · Ur', '2', ''],
    ['Haran', '2', '+1'],
  ])
  assert.deepEqual(regional(chosen.arrows).map((arrow) => [arrow.fromStop, arrow.toStop, arrow.name, arrow.both]), [[2, 3, 'Canaan → Hebron', false]])
  const way = journeyFeaturesAtZoom(chosen.lines, 7)[0].geometry.coordinates
  assert.deepEqual([way[0], way.at(-1)], [CANAAN.point, HEBRON.point])
  assert.deepEqual(journeyStopRoute(view, 2).legs, [{ name: 'Canaan → Hebron', trips: 1, otherWay: 0 }])
})

test('Abraham’s passages in reading order start at Genesis 11, and Ur comes before Sodom', () => {
  // His real TIPNR references through Genesis 13, in reading order (the server once listed
  // them from Genesis 17:5).
  const addresses = ['GEN.11.26', 'GEN.11.27', 'GEN.11.29', 'GEN.11.31', 'GEN.12.1', 'GEN.12.4', 'GEN.12.5', 'GEN.12.6', 'GEN.12.7', 'GEN.12.9', 'GEN.12.10', 'GEN.12.14', 'GEN.13.1', 'GEN.13.12', 'GEN.13.18']
  const items = addresses.map((address) => passage(address, { inNote: false }))
  const list = { source: { kind: 'entity', entityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe' }, title: 'Abraham', orderLabel: 'Reading order', items, total: 275 }
  const view = buildJourney(list, locate(items), undefined, { subjectPlaces: [] })

  assert.equal(view.title, 'Places in Abraham’s passages')
  assert.equal(view.orderLabel, 'Reading order')
  assert.equal(view.total, 275)
  assert.equal(view.notOnMap[0].label, 'Genesis 11:26')
  assert.equal(view.stops[0].label, 'Genesis 11:31')
  const firstWith = (placeId) => view.stops.findIndex((stop) => stop.place?.id === placeId || stop.cluster.some((member) => member.id === placeId))
  assert.equal(firstWith(UR.id), 0)
  assert.ok(firstWith(UR.id) < firstWith(SODOM.id), 'Ur must come before Sodom')
  assert.deepEqual(view.stops.map((stop) => stop.number), view.stops.map((_stop, index) => index + 1))
  // "Ur 1" and "Moreh 1" are shown without the data's numbers.
  assert.ok(view.stops.every((stop) => !/\d$/.test(stop.detail ?? '') && !/ \d+$/.test(stop.label.split(' · ')[1] ?? '')))
  // Readable positions count passages only, including the ones not on the map.
  assert.equal(view.stops.find((stop) => stop.reference?.start === 'bible:osis:GEN.12.4').readItem, 6)
})

test('a place’s own passages all sit at that place and merge into one stop', () => {
  const items = [passage('GEN.2.14', { inNote: false }), passage('GEN.15.18', { inNote: false }), passage('JER.13.4', { inNote: false })]
  const list = { source: { kind: 'entity', entityId: 'bible:tipnr:Euphrates@Gen.2.14' }, title: 'Euphrates', orderLabel: 'Reading order', items, total: 3 }
  const view = buildJourney(list, locate(items), undefined, { subjectPlaces: [EUPHRATES] })
  assert.equal(view.stops.length, 1)
  assert.equal(view.stops[0].label, 'Genesis 2:14 · Euphrates')
  assert.equal(view.stops[0].detail, 'Also Genesis 15:18, Jeremiah 13:4')
  assert.deepEqual(view.stops[0].itemIndices, [0, 1, 2])
  assert.deepEqual(view.otherPlaces.map((place) => place.name), ['Assyria', 'Tigris', 'Egypt'])
})

test('consecutive stops at one place merge; a later return gets its own number and shares the marker', () => {
  const items = [
    passage('GEN.11.31'),
    entityLink('bible:tipnr:Haran@Gen.11.31', 'Haran', 'place'),
    passage('GEN.13.18'),
    passage('GEN.12.4'),
  ]
  const view = buildJourney(noteList('Haran and back', items), locate(items))
  assert.deepEqual(view.stops.map((stop) => stop.label), ['Genesis 11:31 · Haran', 'Genesis 13:18 · Hebron', 'Genesis 12:4 · Haran'])
  assert.deepEqual(view.stops[0].itemIndices, [0, 1])
  assert.deepEqual(view.stops[0].sharesMarkerWith, [3])
  assert.deepEqual(view.stops[2].sharesMarkerWith, [1])
  assert.equal(view.stops[1].sharesMarkerWith, undefined)
  // The unchosen places of Genesis 11:31, shown by name ("Ur 1" never appears).
  assert.deepEqual(view.otherPlaces.map((place) => place.name), ['Canaan', 'Chaldea', 'Ur'])

  const regional = (collection) => journeyFeaturesAtZoom(collection, 6)
  // Nothing selected: Haran → Hebron → Haran is one line with a double-headed arrow, drawn on
  // the arc of its first trip, counted twice.
  const all = journeyMapData(view, { showLines: true })
  assert.deepEqual(regional(all.arrows).map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.count, feature.properties.both]), [[1, 2, 2, true]])
  const road = regional(all.lines)
  assert.deepEqual(road[0].geometry.coordinates[0], [HARAN.point[0], HARAN.point[1]])
  assert.deepEqual(road.at(-1).geometry.coordinates.at(-1), [HEBRON.point[0], HEBRON.point[1]])
  assert.equal(road[0].properties.name, 'Haran ⇄ Hebron')
  assert.equal(road[0].properties.tripsLabel, 'Travelled 2 times: stops 1 to 2 and 2 to 3')

  const map = journeyMapData(view, { showLines: true, selectedStop: 3 })
  // Haran's one disc shows the selected stop 3 with a badge for stop 1.
  assert.deepEqual(regional(map.markers).map((feature) => [feature.properties.label, feature.properties.badge, feature.properties.selected]), [['3', '+1', true], ['2', '', false]])
  // With stop 3 chosen only the way into it is drawn (it is the last stop): one arrow, from
  // Hebron heading north-east, on the same road reversed.
  const arrows = regional(map.arrows)
  assert.deepEqual(arrows.map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.count, feature.properties.both]), [[2, 3, 2, false]])
  const north = arrows[0].properties.bearing
  assert.ok(north > 0 && north < 90, `Hebron → Haran points north-east, got ${north}`)
  assert.deepEqual(regional(map.lines).flatMap((feature) => feature.geometry.coordinates), [...road.flatMap((feature) => feature.geometry.coordinates)].reverse())
  // Zoomed right out, the two places would overlap: one disc, and no line inside it.
  assert.deepEqual(journeyFeaturesAtZoom(map.markers, 1).map((feature) => [feature.properties.label, feature.properties.badge]), [['3', '+2']])
  assert.equal(journeyFeaturesAtZoom(map.lines, 1).length, 0)

  assert.equal(journeyHasLines(view), true)
  // Lines can be hidden; the numbered discs stay.
  const hidden = journeyMapData(view, { showLines: false })
  assert.equal(hidden.lines.features.length, 0)
  assert.equal(hidden.arrows.features.length, 0)
  assert.equal(regional(hidden.markers).length, 2)
})

test('merged passages are listed on the stop, and place names never show the data’s numbers', () => {
  const beersheba = [passage('GEN.21.31'), passage('GEN.22.19')]
  const merged = buildJourney(noteList('Beersheba', beersheba), locate(beersheba))
  assert.equal(merged.stops.length, 1)
  assert.equal(merged.stops[0].label, 'Genesis 21:31 · Beersheba')
  assert.equal(merged.stops[0].detail, 'Also Genesis 22:19')

  // Two different places named Aphek: the second says so in words, never "Aphek 2".
  const apheks = [passage('1KI.20.30'), entityLink('bible:tipnr:Aphek@Jos.12.18', 'Aphek', 'place')]
  const view = buildJourney(noteList('Apheks', apheks), locate(apheks))
  assert.deepEqual(view.stops.map((stop) => stop.label), ['1 Kings 20:30 · Aphek', 'Aphek'])
  assert.deepEqual(view.stops.map((stop) => stop.place.distinction), [null, 'another place named Aphek'])
  const map = journeyMapData(view, { showLines: true })
  assert.ok(map.markers.features.every((feature) => !/\d/.test(feature.properties.name)))
})

// --- order -----------------------------------------------------------------------------------

// Map links at their captured years, from the pinned world rows.
const TENOCHTITLAN_LINK = featureLink('city', `landmark:${TENOCHTITLAN.qid}`, TENOCHTITLAN.label, TENOCHTITLAN.valid_from)
const PATALIPUTRA_LINK = featureLink('city', `landmark:${PATALIPUTRA.qid}`, PATALIPUTRA.label, PATALIPUTRA.valid_from)
const INCA_LINK = featureLink('realm', `territory:${INCA_EMPIRE_FINAL.id}`, INCA_EMPIRE_FINAL.name, INCA_EMPIRE_FINAL.valid_from)

function featureInput(link, point) {
  const exact = link.target.featureKind === 'city' || link.target.featureKind === 'find'
  return { places: [{ id: link.target.featureId, label: link.target.label, point, precision: exact ? 'exact' : 'approximate', kind: link.target.featureKind }] }
}

const TENOCHTITLAN_POINT = featureAnchorPoint({ location: { longitude: TENOCHTITLAN.longitude, latitude: TENOCHTITLAN.latitude } })
const PATALIPUTRA_POINT = featureAnchorPoint({ location: { longitude: PATALIPUTRA.longitude, latitude: PATALIPUTRA.latitude } })
const INCA_POINT = featureAnchorPoint({
  location: null,
  geometry: rectanglePolygon(INCA_EMPIRE_FINAL.min_lon, INCA_EMPIRE_FINAL.min_lat, INCA_EMPIRE_FINAL.max_lon, INCA_EMPIRE_FINAL.max_lat),
})

test('Time order exists only with real dates; partial dates put dated stops first, then the rest in note order', () => {
  const items = [TENOCHTITLAN_LINK, passage('GEN.12.4'), PATALIPUTRA_LINK]
  const located = locate(items, { 0: featureInput(TENOCHTITLAN_LINK, TENOCHTITLAN_POINT), 2: featureInput(PATALIPUTRA_LINK, PATALIPUTRA_POINT) })
  const list = noteList('Cities and Haran', items)

  const byDefault = buildJourney(list, located)
  assert.equal(byDefault.timeOrderAvailable, true)
  // Not every stop is dated, so the note's own order stays the default.
  assert.equal(byDefault.order, 'source')
  assert.deepEqual(byDefault.stops.map((stop) => stop.label), ['Tenochtitlan', 'Genesis 12:4 · Haran', 'Pataliputra'])

  const byTime = buildJourney(list, located, 'time')
  assert.equal(byTime.order, 'time')
  assert.deepEqual(byTime.stops.map((stop) => [stop.label, stop.yearLabel ?? null]), [
    ['Pataliputra', '490 BCE'],
    ['Tenochtitlan', '1325 CE'],
    ['Genesis 12:4 · Haran', null],
  ])
  // Lines join every pair of single-place stops, in whichever order is shown.
  assert.deepEqual(journeyFeaturesAtZoom(journeyMapData(byTime, { showLines: true }).arrows, 1).map((feature) => feature.properties.fromStop), [1, 2])
})

test('Time order is the default only when every stop is dated, and is never offered without a date', () => {
  const items = [TENOCHTITLAN_LINK, INCA_LINK]
  const located = locate(items, { 0: featureInput(TENOCHTITLAN_LINK, TENOCHTITLAN_POINT), 1: featureInput(INCA_LINK, INCA_POINT) })
  const allDated = buildJourney(noteList('Americas', items), located)
  assert.equal(allDated.order, 'time')
  assert.deepEqual(allDated.stops.map((stop) => stop.label), ['Tenochtitlan', 'Inca Empire'])
  assert.equal(buildJourney(noteList('Americas', items), located, 'source').order, 'source')

  // A place link never carries a time, even when a year is offered for it: when a place
  // existed is not when the stop happened.
  const undated = [passage('GEN.12.4'), entityLink('bible:tipnr:Hebron@Gen.13.18', 'Hebron', 'place')]
  const view = buildJourney(noteList('Undated', undated), locate(undated, { 1: { places: [HEBRON], year: -1800 } }), 'time')
  assert.equal(view.timeOrderAvailable, false)
  assert.equal(view.order, 'source')
  assert.ok(view.stops.every((stop) => stop.year === undefined))
})

test('failed lookups are listed as not checked, and Note links are not on the map', () => {
  const items = [passage('GEN.12.4'), { reference: null, target: { kind: 'note', noteId: 'n2' }, label: 'Abram’s family' }, passage('DAN.10.4')]
  const view = buildJourney(noteList('Mixed', items), [{ places: [HARAN] }, { places: [] }, { places: [], unchecked: true }])
  assert.deepEqual(view.notOnMap.map((entry) => [entry.label, entry.unchecked ?? false, entry.readItem]), [['Abram’s family', false, null], ['Daniel 10:4', true, 2]])
  assert.equal(view.uncheckedCount, 1)
  assert.deepEqual(journeyReadable(view.notOnMap[1]), { reference: items[2].reference, readItem: 2, stop: null })
})

test('titles name the source in reader language', () => {
  const list = (source, title, orderLabel) => ({ source, title, orderLabel, items: [], total: 0 })
  assert.equal(journeyTitle(list({ kind: 'search', query: 'Eden' }, 'Search: Eden', 'Result order')), 'Places in results for “Eden”')
  assert.equal(journeyTitle(list({ kind: 'entity', entityId: 'bible:tipnr:Moses' }, 'Moses', 'Reading order')), 'Places in Moses’ passages')
  assert.equal(journeyTitle(list({ kind: 'passage', corpusId: 'bible', address: 'bible:osis:GEN.11.31' }, 'Genesis 11:31', 'Reading order')), 'Places in Genesis 11:31')
  assert.equal(journeyTitle(list({ kind: 'folder', folderId: 'f1' }, 'Patriarchs', 'Folder order')), 'Patriarchs on the map')
  const empty = buildJourney(list({ kind: 'note', noteId: 'n' }, 'Empty', 'Note order'), [])
  assert.deepEqual([empty.stops.length, empty.notOnMap.length, empty.timeOrderAvailable], [0, 0, false])
  assert.equal(journeyMapData(empty, { showLines: true }).bounds, null)
})

// --- map objects and camera ---------------------------------------------------------------

test('featureAnchorPoint uses a recorded location, else a point inside the realm’s shape', () => {
  assert.deepEqual(TENOCHTITLAN_POINT, [TENOCHTITLAN.longitude, TENOCHTITLAN.latitude])
  assert.ok(INCA_POINT[0] > INCA_EMPIRE_FINAL.min_lon && INCA_POINT[0] < INCA_EMPIRE_FINAL.max_lon)
  assert.ok(INCA_POINT[1] > INCA_EMPIRE_FINAL.min_lat && INCA_POINT[1] < INCA_EMPIRE_FINAL.max_lat)
  assert.deepEqual(featureAnchorPoint({ geometry: { type: 'Point', coordinates: [PATALIPUTRA.longitude, PATALIPUTRA.latitude] } }), [PATALIPUTRA.longitude, PATALIPUTRA.latitude])
  assert.equal(featureAnchorPoint({ location: { longitude: null, latitude: null } }), null)
  assert.equal(featureAnchorPoint({}), null)
})

test('bounds frame every stop the short way round, across the antimeridian too', () => {
  assert.deepEqual(journeyBounds([HARAN.point, HEBRON.point]), [HEBRON.point[0], HEBRON.point[1], HARAN.point[0], HARAN.point[1]])
  // Suva and Apia sit either side of 180°: the box spans the Pacific, not the whole world.
  const pacific = journeyBounds([[178.44, -18.14], [-171.76, -13.83]])
  assert.equal(pacific[0], 178.44)
  assert.ok(Math.abs(pacific[2] - 188.24) < 1e-9)
  assert.equal(journeyBounds([]), null)

  const items = [passage('GEN.12.4'), passage('GEN.11.31'), passage('GEN.13.18')]
  const view = buildJourney(noteList('Frame', items), locate(items))
  const map = journeyMapData(view, { showLines: true })
  // What is drawn is framed: Haran, Hebron, and the places the cluster names, as far as Ur
  // (46.1° E) and Chaldea at the same spot, south of Hebron.
  assert.deepEqual(map.bounds, [HEBRON.point[0], UR.point[1], UR.point[0], HARAN.point[1]])
  assert.deepEqual(journeyArrivalFrame(view).bounds, map.bounds)
  // A source of clusters alone frames the places they name, all of them drawn.
  const eden = [passage('GEN.2.14')]
  const edenView = buildJourney(noteList('Eden', eden), locate(eden))
  assert.deepEqual(journeyMapData(edenView, { showLines: true }).bounds, journeyBounds([ASSYRIA.point, EUPHRATES.point, TIGRIS.point]))
  assert.ok(journeyMapData(edenView, { showLines: true }).markers.features.length > 0)
})

test('selecting a stop brings that stop alone into view, at a zoom set by what it is', () => {
  const items = [passage('GEN.12.4'), passage('GEN.13.18'), passage('GEN.12.9'), passage('GEN.11.31')]
  const view = buildJourney(noteList('Focus', items), locate(items))
  // A site: its own point (never its neighbours), with its region in view.
  assert.deepEqual(journeyStopFocus(view, 2), { bounds: [HEBRON.point[0], HEBRON.point[1], HEBRON.point[0], HEBRON.point[1]], zoom: 7 })
  // A region is never a pinpoint.
  assert.equal(journeyStopFocus(view, 3).zoom, 6)
  // A cluster frames every place it names.
  const cluster = journeyStopFocus(view, 4)
  assert.equal(cluster.zoom, 7)
  assert.deepEqual(cluster.bounds, [CANAAN.point[0], CHALDEA.point[1], UR.point[0], HARAN.point[1]])
  assert.equal(journeyStopFocus(view, 9), null)
})

// --- many stops at a few places: d’Artagnan between Paris and London ------------------------

// Pinned from the installed Three Musketeers names (server/corpus/three-musketeers-names.mjs,
// Wikidata-identified points), and passages of d’Artagnan that each name exactly one of them.
function musketeersPlace(key, label, point) {
  return { id: `three-musketeers:place:${key}`, label, point, precision: 'exact', kind: 'place' }
}

const PARIS = musketeersPlace('paris', 'Paris', [2.35222, 48.85667])
const LOUVRE = musketeersPlace('louvre', 'The Louvre', [2.33589, 48.86103])
const BASTILLE = musketeersPlace('bastille', 'The Bastille', [2.36917, 48.85333])
const CALAIS = musketeersPlace('calais', 'Calais', [1.85556, 50.9475])
const LONDON = musketeersPlace('london', 'London', [-0.1275, 51.50722])

function musketeersPassage(chapter, paragraph) {
  const start = `three-musketeers:prose:chapter-${chapter}.${paragraph}`
  const label = `Chapter ${chapter}, paragraph ${paragraph}`
  return { reference: { corpusId: 'three-musketeers', editionId: '', start, end: start, displayAddress: label }, label }
}

function dArtagnanBetweenParisAndLondon() {
  const visits = [
    [musketeersPassage(7, 1), LOUVRE],
    [musketeersPassage(8, 100), BASTILLE],
    [musketeersPassage(19, 54), PARIS],
    [musketeersPassage(19, 110), LONDON],
    [musketeersPassage(20, 51), CALAIS],
    [musketeersPassage(20, 134), LONDON],
    [musketeersPassage(21, 27), PARIS],
    [musketeersPassage(21, 82), LONDON],
  ]
  const list = { source: { kind: 'entity', entityId: 'three-musketeers:person:d-artagnan' }, title: 'd’Artagnan', orderLabel: 'Reading order', items: visits.map(([item]) => item), total: visits.length }
  return buildJourney(list, visits.map(([, place]) => ({ places: [place] })), undefined, { subjectPlaces: [] })
}

function screenDistance(first, second, zoom) {
  const scale = 512 * 2 ** zoom
  const x = (longitude) => ((longitude + 180) / 360) * scale
  const y = (latitude) => {
    const sine = Math.sin((latitude * Math.PI) / 180)
    return (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale
  }
  return Math.hypot(x(first[0]) - x(second[0]), y(first[1]) - y(second[1]))
}

test('a leg travelled both ways is one line with a double-headed arrow, and no count is printed on the map', () => {
  const view = dArtagnanBetweenParisAndLondon()
  assert.deepEqual(view.stops.map((stop) => stop.place.name), ['The Louvre', 'The Bastille', 'Paris', 'London', 'Calais', 'London', 'Paris', 'London'])
  const map = journeyMapData(view, { showLines: true })

  // Regional view: the Louvre and the Bastille share Paris’s disc; London holds three stops.
  const discs = journeyFeaturesAtZoom(map.markers, 6).map((feature) => feature.properties)
  assert.deepEqual(discs.map((disc) => [disc.marker, disc.label, disc.badge, disc.stops]), [
    [LONDON.id, '4', '+2', ',4,6,8,'],
    [PARIS.id, '1', '+3', ',1,2,3,7,'],
    [CALAIS.id, '5', '', ',5,'],
  ])
  // The Paris disc sits at Paris, its busiest place, and shows stop 1: it is captioned and named
  // after stop 1's own place, so its number and its name speak of one place.
  assert.deepEqual([discs[1].placeName, discs[1].name], ['The Louvre', 'The Louvre and 2 places nearby'])
  assert.deepEqual([discs[0].placeName, discs[0].name], ['London', 'London'])
  assert.equal(discs[0].stopsLabel, 'Stops 4, 6 and 8')

  // Paris ⇄ London (three trips, both ways) and London ⇄ Calais (there and back) are one line
  // each, with one double-headed arrow. Nothing is drawn for hops inside Paris’s disc.
  const legs = journeyFeaturesAtZoom(map.arrows, 6).map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.count, feature.properties.both])
  assert.deepEqual(legs, [[3, 4, 3, true], [4, 5, 2, true]])
  const lines = journeyFeaturesAtZoom(map.lines, 6)
  assert.equal(new Set(lines.map((feature) => feature.properties.leg)).size, 2)
  const out = lines.find((feature) => feature.properties.fromStop === 3).geometry.coordinates
  assert.deepEqual([out[0], out.at(-1)], [[PARIS.point[0], PARIS.point[1]], [LONDON.point[0], LONDON.point[1]]])
  // The hover card names the road and how often it is travelled.
  const road = lines.find((feature) => feature.properties.fromStop === 3).properties
  assert.equal(road.name, 'Paris ⇄ London')
  assert.equal(road.tripsLabel, 'Travelled 3 times: stops 3 to 4, 6 to 7 and 7 to 8')
  // Repetition is the line's weight and the hover card, never a "×n" printed on the map.
  assert.equal('counts' in map, false)
  assert.ok(Object.values(road).every((value) => !String(value).startsWith('×')))

  // Close in, Paris, the Louvre and the Bastille each have a disc and the short hops between
  // them are drawn, one way each; the Channel legs are far longer than the screen there and
  // are left out.
  const close = journeyFeaturesAtZoom(map.markers, 12).map((feature) => feature.properties.marker)
  assert.deepEqual(close, [LONDON.id, PARIS.id, LOUVRE.id, BASTILLE.id, CALAIS.id])
  assert.deepEqual(journeyFeaturesAtZoom(map.arrows, 12).map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.both]), [[1, 2, false], [2, 3, false]])
})

test('with a stop chosen, only the legs into and out of it are drawn, so the reader can walk the route', () => {
  const view = dArtagnanBetweenParisAndLondon()
  const legsAt = (selectedStop, zoom = 6) => journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop }).arrows, zoom)
    .map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.count, feature.properties.both])
  // Stop 4 (London): in from Paris, on to Calais, one arrow each pointing the way travelled; the
  // line weight still counts every trip on the road.
  assert.deepEqual(legsAt(4), [[3, 4, 3, false], [4, 5, 2, false]])
  // Stop 5 (Calais): there and straight back, one line with a double-headed arrow.
  assert.deepEqual(legsAt(5), [[4, 5, 2, true]])
  // Stop 6 (London again): in from Calais, on to Paris.
  assert.deepEqual(legsAt(6), [[5, 6, 2, false], [6, 7, 3, false]])
  // The last stop has only its way in.
  assert.deepEqual(legsAt(8), [[7, 8, 3, false]])
  // The arrows point the way travelled: Paris → London heads north-west, London → Calais east.
  const map = journeyMapData(view, { showLines: true, selectedStop: 4 })
  const [toLondon, toCalais] = journeyFeaturesAtZoom(map.arrows, 6).map((feature) => feature.properties.bearing)
  assert.ok(toLondon < 0 && toLondon > -90, `Paris → London points north-west, got ${toLondon}`)
  assert.ok(toCalais > 45 && toCalais < 180, `London → Calais points east, got ${toCalais}`)
  // Both arrows sit close to the chosen stop, where the reader is looking.
  const [inArrow, outArrow] = journeyFeaturesAtZoom(map.arrows, 6).map((feature) => feature.geometry.coordinates)
  assert.ok(screenDistance(inArrow, LONDON.point, 6) < screenDistance(inArrow, PARIS.point, 6) / 2)
  assert.ok(screenDistance(outArrow, LONDON.point, 6) < screenDistance(outArrow, CALAIS.point, 6))
  assert.ok(screenDistance(inArrow, LONDON.point, 6) > 30, 'never under the disc itself')
  // Each road is named the way it is drawn: one way "→", even where the route also travels it
  // back elsewhere; "⇄" only where the stop's way in and way out share the road (Calais).
  const namesAt = (selectedStop) => journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop }).lines, 6)
    .map((feature) => [feature.properties.name, feature.properties.both])
  assert.deepEqual(namesAt(4), [['Paris → London', false], ['London → Calais', false]])
  assert.deepEqual(namesAt(5), [['London ⇄ Calais', true]])
  // A road named one way says how many of its trips went the other way (London to Paris, 6 to 7).
  const cardsAt = (selectedStop) => journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop }).lines, 6)
    .map((feature) => feature.properties.tripsLabel)
  assert.deepEqual(cardsAt(4), [
    'Travelled 3 times, once the other way: stops 3 to 4, 6 to 7 and 7 to 8',
    'Travelled 2 times, once the other way: stops 4 to 5 and 5 to 6',
  ])
  assert.deepEqual(cardsAt(5), ['Travelled 2 times: stops 4 to 5 and 5 to 6'])

  // The list says the same in words: the stops either side, and how often each road is taken,
  // and of those how often against the way it is named.
  assert.deepEqual(journeyStopRoute(view, 4).legs, [{ name: 'Paris → London', trips: 3, otherWay: 1 }, { name: 'London → Calais', trips: 2, otherWay: 1 }])
  assert.equal(journeyTripsPhrase(3, 1), 'travelled 3 times, once the other way')
  assert.equal(journeyTripsPhrase(5, 2), 'travelled 5 times, 2 times the other way')
  assert.equal(journeyTripsPhrase(2), 'travelled 2 times')
  assert.deepEqual(journeyStopRoute(view, 5), {
    previous: { stop: 4, name: 'London' },
    next: { stop: 6, name: 'London' },
    legs: [{ name: 'London ⇄ Calais', trips: 2, otherWay: 0 }],
  })
  assert.deepEqual(journeyStopRoute(view, 1), { previous: null, next: { stop: 2, name: 'The Bastille' }, legs: [{ name: 'The Louvre → The Bastille', trips: 1, otherWay: 0 }] })
  assert.deepEqual(journeyStopRoute(view, 7).legs, [{ name: 'London ⇄ Paris', trips: 3, otherWay: 0 }])
  assert.equal(journeyStopRoute(view, 9), null)
})

test('discs never overlap at any zoom, and every stop is on exactly one disc per zoom', () => {
  const view = dArtagnanBetweenParisAndLondon()
  const map = journeyMapData(view, { showLines: true, selectedStop: 5 })
  for (let zoom = 0; zoom <= 22; zoom += 1) {
    const discs = journeyFeaturesAtZoom(map.markers, zoom)
    for (let first = 0; first < discs.length; first += 1) {
      for (let second = first + 1; second < discs.length; second += 1) {
        const apart = screenDistance(discs[first].geometry.coordinates, discs[second].geometry.coordinates, zoom)
        assert.ok(apart >= 40, `zoom ${zoom}: discs ${apart}px apart`)
      }
    }
    const shown = discs.flatMap((disc) => String(disc.properties.stops).split(',').filter(Boolean).map(Number)).sort((a, b) => a - b)
    assert.deepEqual(shown, [1, 2, 3, 4, 5, 6, 7, 8], `zoom ${zoom}`)
    assert.equal(discs.filter((disc) => disc.properties.selected).length, 1, `zoom ${zoom}`)
  }
})

test('only one grouping is drawn at a time, picked from the camera’s whole zoom, and every line ends on a drawn disc', () => {
  const view = dArtagnanBetweenParisAndLondon()
  const map = journeyMapData(view, { showLines: true })
  assert.deepEqual([journeyTierZoom(-1), journeyTierZoom(0), journeyTierZoom(6.99), journeyTierZoom(7), journeyTierZoom(10.4), journeyTierZoom(30)], [0, 0, 6, 7, 10, 24])
  for (const zoom of [0, 2.5, 5.44, 6, 6.7, 7, 9.2, 10, 12, 16, 21]) {
    const tier = journeyMapAtZoom(map, zoom)
    const whole = journeyTierZoom(zoom)
    for (const key of ['markers', 'lines', 'arrows']) {
      assert.deepEqual(tier[key].features, journeyFeaturesAtZoom(map[key], whole), `${key} at zoom ${zoom}`)
    }
    // No stub: each line starts and ends on a disc of the same grouping.
    const discs = tier.markers.features.map((feature) => feature.geometry.coordinates.join(','))
    for (const line of tier.lines.features) {
      const coordinates = line.geometry.coordinates
      assert.ok(discs.includes(coordinates[0].join(',')) && discs.includes(coordinates.at(-1).join(',')), `leg ${line.properties.leg} at zoom ${zoom} ends off its discs`)
    }
  }
})

test('a stop inside a shared disc is brought close enough to have its own, and arriving frames the whole journey', () => {
  const view = dArtagnanBetweenParisAndLondon()
  // The selected stop is always a disc of its own, at its own place: the Louvre is never shown
  // inside Paris’s disc. The map comes to the first zoom where nothing else shares that disc.
  for (const stop of [1, 2, 3, 7]) {
    const focus = journeyStopFocus(view, stop)
    const place = view.stops[stop - 1].place
    assert.deepEqual(focus.bounds, [place.point[0], place.point[1], place.point[0], place.point[1]], `stop ${stop}`)
    assert.ok(focus.zoom > 7 && focus.zoom <= 14, `stop ${stop} at zoom ${focus.zoom}`)
    const discs = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: stop }).markers, focus.zoom)
    const chosen = discs.filter((disc) => disc.properties.selected)
    assert.equal(chosen.length, 1)
    assert.deepEqual(chosen[0].geometry.coordinates, [place.point[0], place.point[1]])
    assert.equal(chosen[0].properties.name, place.name, `stop ${stop} shares its disc at zoom ${focus.zoom}`)
    // A zoom further out still draws it at its own place, as the anchor of its group.
    const regional = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: stop }).markers, 6).filter((disc) => disc.properties.selected)
    assert.deepEqual(regional[0].geometry.coordinates, [place.point[0], place.point[1]])
    assert.equal(regional[0].properties.label, String(stop))
  }
  // London has its own disc at the regional zoom.
  assert.deepEqual(journeyStopFocus(view, 4), { bounds: [LONDON.point[0], LONDON.point[1], LONDON.point[0], LONDON.point[1]], zoom: 7 })
  assert.deepEqual(journeyArrivalFrame(view), { bounds: [LONDON.point[0], BASTILLE.point[1], BASTILLE.point[0], LONDON.point[1]], maxZoom: 10 })

  // A journey at one place (Paris’s own passages) is shown in its region, never street-level.
  const items = [musketeersPassage(19, 54), musketeersPassage(21, 27)]
  const list = { source: { kind: 'entity', entityId: 'three-musketeers:place:paris' }, title: 'Paris', orderLabel: 'Reading order', items, total: 2 }
  const atParis = buildJourney(list, [{ places: [PARIS] }, { places: [PARIS] }], undefined, { subjectPlaces: [PARIS] })
  assert.equal(atParis.stops.length, 1)
  assert.deepEqual(journeyArrivalFrame(atParis), { bounds: [PARIS.point[0], PARIS.point[1], PARIS.point[0], PARIS.point[1]], maxZoom: 7 })
})

// Streets of d’Artagnan’s Paris, pinned from the installed names like the places above.
const LUXEMBOURG = musketeersPlace('luxembourg', 'The Luxembourg', [2.3375, 48.84833])
const RUE_SERVANDONI = musketeersPlace('rue-servandoni', 'Rue Servandoni', [2.33473, 48.85])
const RUE_FEROU = musketeersPlace('rue-ferou', 'Rue Férou', [2.33399, 48.8498])

function dArtagnanAroundTheLuxembourg() {
  const visits = [
    [musketeersPassage(3, 79), PARIS],
    [musketeersPassage(4, 76), LUXEMBOURG],
    [musketeersPassage(5, 1), PARIS],
    [musketeersPassage(7, 1), LOUVRE],
    [musketeersPassage(7, 35), RUE_SERVANDONI],
    [musketeersPassage(30, 2), RUE_FEROU],
  ]
  const list = { source: { kind: 'entity', entityId: 'three-musketeers:person:d-artagnan' }, title: 'd’Artagnan', orderLabel: 'Reading order', items: visits.map(([item]) => item), total: visits.length }
  return buildJourney(list, visits.map(([, place]) => ({ places: [place] })), undefined, { subjectPlaces: [] })
}

test('choosing stops inside a city moves the map to each one, at street level when it must', () => {
  const view = dArtagnanAroundTheLuxembourg()
  const focuses = view.stops.map((stop) => journeyStopFocus(view, stop.number))
  // Every stop comes to its own place: choosing stop 1, 2, 4 or 5 visibly moves the map.
  const centres = focuses.map((focus) => `${focus.bounds[0]},${focus.bounds[1]}`)
  assert.equal(new Set([centres[0], centres[1], centres[3], centres[4]]).size, 4)
  // The Luxembourg, 300 m from Rue Servandoni, needs city-street zoom to stand apart; the
  // map never goes past street level.
  assert.equal(focuses[1].zoom, 13)
  assert.ok(focuses.every((focus) => focus.zoom <= 14))
  // Rue Servandoni and Rue Férou are 60 m apart, too close to part at street level: the map
  // stops at the zoom that parts Rue Servandoni from everything else, and the chosen street
  // anchors the disc they share.
  assert.equal(focuses[4].zoom, 13)
  const servandoni = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: 5 }).markers, 13).find((disc) => disc.properties.selected)
  assert.deepEqual(servandoni.geometry.coordinates, [RUE_SERVANDONI.point[0], RUE_SERVANDONI.point[1]])
  assert.deepEqual([servandoni.properties.name, servandoni.properties.label, servandoni.properties.badge], ['Rue Servandoni · Rue Férou', '5', '+1'])
  const ferou = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: 6 }).markers, 13).find((disc) => disc.properties.selected)
  assert.deepEqual(ferou.geometry.coordinates, [RUE_FEROU.point[0], RUE_FEROU.point[1]])
  // At the Luxembourg’s view the way in from Paris and back is one line with both arrows.
  const luxembourg = journeyMapData(view, { showLines: true, selectedStop: 2 })
  assert.deepEqual(journeyFeaturesAtZoom(luxembourg.arrows, 13).map((feature) => [feature.properties.fromStop, feature.properties.toStop, feature.properties.both]), [[1, 2, true]])
})

test('places at one spot never pull the map in, and the list says they are one spot', () => {
  // Beersheba, the hill where the Lord will provide, Beersheba again, then Salem: two names
  // for one hill 180 m apart.
  const items = [passage('GEN.21.31'), passage('GEN.22.14'), passage('GEN.22.19'), passage('GEN.14.18')]
  const view = buildJourney(noteList('Moriah', items), locate(items))
  assert.deepEqual(view.stops.map((stop) => stop.place.name), ['Beersheba', 'The Lord Will Provide', 'Beersheba', 'Salem'])
  assert.deepEqual(view.stops[1].sharesMarkerWith, [4])
  // The hill is shown in its region, never as a street-level close-up of two discs.
  assert.equal(journeyStopFocus(view, 2).zoom, 7)
  assert.equal(journeyStopFocus(view, 4).zoom, 7)
  const disc = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: 2 }).markers, 7).find((feature) => feature.properties.selected)
  assert.deepEqual([disc.properties.label, disc.properties.badge, disc.properties.name], ['2', '+1', 'The Lord Will Provide · Salem'])
  assert.deepEqual(disc.geometry.coordinates, THE_LORD_WILL_PROVIDE.point)

  // In Paris the Luxembourg (275 m from Rue Servandoni) is a place of its own, which the map
  // parts at street level, so the list does not call them one spot; Rue Servandoni and Rue
  // Férou, 60 m apart, are.
  const paris = dArtagnanAroundTheLuxembourg()
  assert.equal(paris.stops[1].sharesMarkerWith, undefined)
  assert.deepEqual(paris.stops[4].sharesMarkerWith, [6])
})

test('a chosen stop’s ways in and out are drawn at its own zoom however far they go, their arrows beside it', () => {
  const view = dArtagnanBetweenParisAndLondon()
  // Stop 3 is Paris between the Bastille and London: the map comes in among Paris's sites,
  // where the road to London runs far off the screen.
  const focus = journeyStopFocus(view, 3)
  assert.ok(focus.zoom >= 11, `Paris among its sites at zoom ${focus.zoom}`)
  const map = journeyMapData(view, { showLines: true, selectedStop: 3 })
  for (const zoom of [focus.zoom, 14, 18]) {
    const drawn = journeyFeaturesAtZoom(map.lines, zoom).map((feature) => [feature.properties.fromStop, feature.properties.toStop])
    assert.deepEqual([...new Set(drawn.map(String))], ['2,3', '3,4'], `zoom ${zoom}`)
    // Each arrow sits a thumb's width from Paris, pointing the way travelled.
    const [fromBastille, toLondon] = journeyFeaturesAtZoom(map.arrows, zoom)
    assert.ok(Math.abs(screenDistance(toLondon.geometry.coordinates, PARIS.point, zoom) - 64) < 1, `zoom ${zoom}: ${screenDistance(toLondon.geometry.coordinates, PARIS.point, zoom)}px`)
    assert.ok(toLondon.properties.bearing < 0 && toLondon.properties.bearing > -90, `Paris → London heads north-west, got ${toLondon.properties.bearing}`)
    assert.ok(screenDistance(fromBastille.geometry.coordinates, PARIS.point, zoom) <= 64.5)
  }
  // Without a chosen stop the overview stays as it was: the Channel legs only where they fit.
  assert.equal(journeyFeaturesAtZoom(journeyMapData(view, { showLines: true }).lines, 12).some((feature) => feature.properties.toStop === 4), false)

  // The arrow is placed by length along the drawn line, however coarse its points.
  const runs = journeyLegArc(PARIS.point, LONDON.point)
  const near = legArrowNear(runs, 64, 13, false)
  assert.ok(Math.abs(screenDistance(near.position, PARIS.point, 13) - 64) < 1)
  const end = legArrowNear(runs, 64, 13, true)
  assert.ok(Math.abs(screenDistance(end.position, LONDON.point, 13) - 64) < 1)
  // Never past the middle of a short leg.
  const short = legArrowNear(runs, 10_000, 3, false)
  assert.ok(Math.abs(screenDistance(short.position, PARIS.point, 3) - screenDistance(short.position, LONDON.point, 3)) < 2)
})

const TARBES = musketeersPlace('tarbes', 'Tarbes', [0.07444, 43.23278])
const MEUNG = musketeersPlace('meung', 'Meung-sur-Loire', [1.69833, 47.82861])
const SAINT_CLOUD = musketeersPlace('saint-cloud', 'Saint-Cloud', [2.21528, 48.84639])

function musketeersJourney(places) {
  const items = places.map((_place, index) => musketeersPassage(index + 1, 1))
  const list = { source: { kind: 'entity', entityId: 'three-musketeers:person:d-artagnan' }, title: 'd’Artagnan', orderLabel: 'Reading order', items, total: items.length }
  return buildJourney(list, places.map((place) => ({ places: [place] })), undefined, { subjectPlaces: [] })
}

// The least screen distance from a point to a line's coordinates at a zoom, in pixels.
function screenDistanceToLine(target, coordinates, zoom) {
  let best = Infinity
  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const length = screenDistance(coordinates[index], coordinates[index + 1], zoom)
    const steps = Math.max(1, Math.ceil(length / 2))
    for (let step = 0; step <= steps; step += 1) {
      const share = step / steps
      const point = [
        coordinates[index][0] + (coordinates[index + 1][0] - coordinates[index][0]) * share,
        coordinates[index][1] + (coordinates[index + 1][1] - coordinates[index][1]) * share,
      ]
      best = Math.min(best, screenDistance(target, point, zoom))
    }
  }
  return best
}

test('a line bows round another place on its way rather than running through its disc', () => {
  // Paris to Tarbes passes right over Meung-sur-Loire, which the usual bow would cross.
  const view = musketeersJourney([PARIS, TARBES, MEUNG])
  const plain = journeyLegArc(PARIS.point, TARBES.point)[0]
  assert.ok(screenDistanceToLine(MEUNG.point, plain, 5) < 5, 'the usual bow runs through Meung')
  const road = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true }).lines, 5).find((feature) => feature.properties.fromStop === 1)
  assert.deepEqual([road.geometry.coordinates[0], road.geometry.coordinates.at(-1)], [PARIS.point, TARBES.point])
  assert.ok(screenDistanceToLine(MEUNG.point, road.geometry.coordinates, 5) > 18, `${screenDistanceToLine(MEUNG.point, road.geometry.coordinates, 5)}px from Meung`)
  // A leg with nothing in its way keeps the usual bow.
  const clear = musketeersJourney([PARIS, LONDON])
  const channel = journeyFeaturesAtZoom(journeyMapData(clear, { showLines: true }).lines, 5)[0]
  assert.deepEqual(channel.geometry.coordinates, journeyLegArc(PARIS.point, LONDON.point)[0])
  // The shape stays the same whichever stop is chosen.
  const chosen = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: 2 }).lines, 5).find((feature) => feature.properties.fromStop === 1)
  assert.deepEqual(chosen.geometry.coordinates, road.geometry.coordinates)
})

test('a road is named after the places its trips join, at the overview and at a chosen stop', () => {
  // Paris, London, then Saint-Cloud: Paris and Saint-Cloud share a disc at the regional zoom.
  const view = musketeersJourney([PARIS, LONDON, SAINT_CLOUD])
  const overview = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true }).lines, 6)[0].properties
  assert.deepEqual([overview.name, overview.tripsLabel], ['Paris · Saint-Cloud ⇄ London', 'Travelled 2 times: stops 1 to 2 and 2 to 3'])
  // At Saint-Cloud the card, like the list, speaks of the very road taken there.
  const chosen = journeyFeaturesAtZoom(journeyMapData(view, { showLines: true, selectedStop: 3 }).lines, 6)[0].properties
  assert.deepEqual([chosen.name, chosen.tripsLabel, chosen.count], ['London → Saint-Cloud', 'Travelled once: stop 2 to 3', 1])
  assert.deepEqual(journeyStopRoute(view, 3).legs, [{ name: 'London → Saint-Cloud', trips: 1, otherWay: 0 }])
})

test('discs and their badges never touch: a badge reaching a neighbour folds the two into one disc', () => {
  const plain = { halfSize: 14, badge: false }
  const badged = { halfSize: 14, badge: true }
  // Two discs 41px apart side by side are apart; a badge reaching across makes them touch.
  assert.equal(discsCollide(41, 0, plain, plain), false)
  assert.equal(discsCollide(45, -10, badged, plain), true)
  assert.equal(discsCollide(45, -10, plain, plain), false)
  // The badge sits at the upper right, so a neighbour to the left is touched by its own badge.
  assert.equal(discsCollide(-45, -10, plain, badged), true)
  assert.equal(discsCollide(-45, 40, plain, badged), false)
  // The selected disc's double ring needs more room.
  assert.equal(discsCollide(41, 0, { halfSize: 20, badge: false }, plain), true)

  // In d’Artagnan’s Paris no drawn badge ever lies on another disc or badge, at any zoom.
  const view = dArtagnanAroundTheLuxembourg()
  for (const selectedStop of [null, 2, 5]) {
    const map = journeyMapData(view, { showLines: true, selectedStop })
    for (let zoom = 0; zoom <= 18; zoom += 1) {
      const discs = journeyFeaturesAtZoom(map.markers, zoom)
      for (const first of discs) {
        for (const second of discs) {
          if (first === second) continue
          const scale = 512 * 2 ** zoom
          const x = (longitude) => ((longitude + 180) / 360) * scale
          const y = (latitude) => {
            const sine = Math.sin((latitude * Math.PI) / 180)
            return (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale
          }
          const dx = x(second.geometry.coordinates[0]) - x(first.geometry.coordinates[0])
          const dy = y(second.geometry.coordinates[1]) - y(first.geometry.coordinates[1])
          const footprint = (disc) => ({ halfSize: disc.properties.selected ? 20 : 14, badge: disc.properties.badge !== '' })
          assert.equal(discsCollide(dx, dy, footprint(first), footprint(second)), false, `zoom ${zoom}: ${first.properties.name} touches ${second.properties.name}`)
        }
      }
    }
  }
})

test('an arrow sits on its line and points along it, even on a great-circle leg', () => {
  // Tenochtitlan → Pataliputra is a long leg drawn on the great circle.
  const runs = journeyLegArc(TENOCHTITLAN_POINT, PATALIPUTRA_POINT)
  const arrow = legArrow(runs)
  assert.ok(Number.isFinite(arrow.bearing) && arrow.bearing >= -180 && arrow.bearing <= 180)
  const longest = runs.reduce((best, run) => (run.length > best.length ? run : best), [])
  const nearest = Math.min(...longest.map((point) => Math.hypot(point[0] - arrow.position[0], point[1] - arrow.position[1])))
  assert.ok(nearest < 5, `the arrow must ride its line, ${nearest}° away`)
  assert.equal(legArrow([]), null)
  // A twin lane’s arrow sits before the middle, still on its line.
  const early = legArrow(runs, 0.38)
  const index = longest.findIndex((point) => Math.hypot(point[0] - early.position[0], point[1] - early.position[1]) < 5)
  assert.ok(index > 0 && index < longest.length / 2, 'the early arrow sits in the first half of its leg')
})

test('a source with no dated stop belongs to its era, or to the period its book is set in', () => {
  const view = dArtagnanBetweenParisAndLondon()
  const setting = { startYear: 1610, endYear: 1643, place: 'France', name: 'Louis XIII', subject: 'France--History--Louis XIII, 1610-1643--Fiction' }
  assert.deepEqual(journeyEra(view, { era: null, setting }), {
    startYear: 1610,
    endYear: 1643,
    label: 'Set in France, Louis XIII, 1610 CE – 1643 CE',
    note: 'From the book’s catalogue subject “France — History — Louis XIII, 1610-1643 — Fiction”.',
    moveLabel: '1610 CE, when the book is set',
  })
  // A person's era from the books comes first.
  const patriarchs = { startYear: -1999, endYear: -1699, label: 'the age of the Patriarchs', timeLabel: 'c. 2000-1700 BCE (traditional)' }
  assert.deepEqual(journeyEra(view, { era: patriarchs, setting }), {
    startYear: -1999,
    endYear: -1699,
    label: 'In the age of the Patriarchs, c. 2000-1700 BCE (traditional)',
    note: 'The usual span given for this era, not a recorded date.',
    moveLabel: 'about 2000 BCE',
  })
  // An era given without its end still starts the map, with no span to stay inside.
  assert.equal(journeyEra(view, { era: { startYear: -1999, label: 'the age of the Patriarchs', timeLabel: '' } }).endYear, null)
  // Without either the map keeps the reader's year.
  assert.equal(journeyEra(view, {}), null)
  // A stop with its own date outranks the book's setting: the setting is never a stop's time.
  const dated = { ...view, stops: view.stops.map((stop, index) => (index === 0 ? { ...stop, year: 1625 } : stop)) }
  assert.equal(journeyEra(dated, { setting }), null)
})

// --- the panel ---------------------------------------------------------------------------

// Sentence-like string literals and JSX text, with comments removed (the scan
// tests/copy-voice.test.mjs uses, also reading JSX text that wraps onto its own line).
function visibleCopy(source) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  const segments = []
  for (const match of stripped.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    if (/\s/.test(match[2].trim())) segments.push(match[2])
  }
  for (const match of stripped.matchAll(/>([^<>{}]*)</g)) {
    const text = match[1].replace(/\s+/g, ' ').trim()
    if (text && !/[();=?[\]]/.test(text)) segments.push(text)
  }
  return segments
}

test('the panel uses the shared verbs, no system words, and a keyboard-walkable ordered list', async () => {
  const source = await readFile(new URL('../src/components/atlas/world/JourneyPanel.tsx', import.meta.url), 'utf8')
  for (const copy of ['Clear map', 'Read these in order', 'Not on the map', 'Other places in these passages', 'No passage for this stop', 'Time order', 'No date', 'About {']) {
    assert.ok(source.includes(copy), `the panel must say: ${copy}`)
  }
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) assert.ok(source.includes(`'${key}'`), `${key} moves between stops`)
  assert.match(source, /<ol [^>]*aria-label="Stops in order"/)
  // The Lines choice is kept in the reader's preferences and survives a failed read.
  assert.match(source, /const LINES_STORAGE_KEY = 'minnex-study-journey-lines'/)
  assert.match(source, /try \{[^}]*preferences\.getItem\(LINES_STORAGE_KEY\)[^}]*\}\s*catch\b/)
  assert.match(source, /try \{[^}]*preferences\.setItem\(LINES_STORAGE_KEY[^}]*\}\s*catch\b/)
  const banned = /\b(workspace|installed|interpretation|claims?|evidence|snapshot|neighbourhood|node|scope|capability|contract|canonical|provenance|study list|journey stops|story order)\b/i
  const segments = visibleCopy(source)
  assert.ok(segments.some((segment) => segment.includes('Read these in order')), 'the scan must see the panel copy')
  assert.deepEqual(segments.filter((segment) => banned.test(segment)), [])
})

// Eirik Bloodaxe's offices as the Rulers and families records give them (Wikidata): Monarch of Norway 931-933, and
// of Northumbria 947-949. Napoleon's recorded life is 1769-1821.
test('a person\'s map opens on the years of their offices, else of their life, else on nothing', () => {
  const eirik = { offices: [{ id: 'Q1', label: 'Monarch of Norway', start: { year: 931 }, end: { year: 933 } }, { id: 'Q2', label: 'Monarch of Northumbria', start: { year: 947 }, end: { year: 949 } }] }
  const offices = personYears(eirik)
  assert.equal(offices.startYear, 931)
  assert.equal(offices.endYear, 949)
  assert.equal(offices.moveLabel, '931 CE, when they took office')
  const view = dArtagnanBetweenParisAndLondon()
  assert.equal(journeyEra(view, { era: offices, setting: null }).startYear, 931, 'the panel takes the same years')
  const life = personYears({ offices: [], born: { year: 1769 }, died: { year: 1821 } })
  assert.equal(life.startYear, 1769)
  assert.equal(life.endYear, 1821)
  assert.equal(personYears({ offices: [{ id: 'Q3', label: 'King' }], born: { year: 1769 } }).startYear, 1769, 'an office with no date does not date them')
  assert.equal(personYears({ offices: [] }), null, 'nothing dates them')
})

// --- Wave 4: verified-travel arrows, multi-leg seq, book-boundary breaks, and book switcher --

const BETHLEHEM = openBible('a222222', 'Bethlehem', 'exact', [35.2024, 31.7054])
const NAZARETH = openBible('af5884f', 'Nazareth', 'exact', [35.3035, 32.7019])
const JORDAN = openBible('a91c91c', 'Jordan', 'approximate', [35.5528, 31.8369])
const CAPERNAUM = openBible('a333333', 'Capernaum', 'exact', [35.575, 32.8803])
const GALILEE = openBible('a444444', 'Galilee', 'approximate', [35.48, 32.82])
const JERUSALEM = openBible('a555555', 'Jerusalem', 'exact', [35.2345, 31.7781])
const TYRE = openBible('a666666', 'Tyre', 'exact', [35.1955, 33.2705])
const DECAPOLIS = openBible('a777777', 'Decapolis', 'approximate', [35.85, 32.55])

function bibleStopPayload({
  address,
  displayAddress,
  readItem,
  place,
  bookId,
  bookLabel,
  presenceTier = 'present',
  relationRole = 'located-at',
  frame = 'current',
  seq,
  excerpt = '',
}) {
  return {
    address,
    displayAddress,
    corpusId: 'bible',
    workId: 'bible',
    editionId: 'ebible-engbsb',
    readItem,
    places: [{
      id: place.id,
      key: place.label.toLowerCase(),
      label: place.label,
      point: place.point,
      precision: place.precision,
      kind: 'place',
      presenceTier,
      relationRole,
      frame,
      ...(seq !== undefined ? { seq } : {}),
      excerpt,
      subjectEntityKey: 'jesus',
      placeEntityKey: place.label.toLowerCase(),
      source: 'relation-pack',
    }],
    presenceTier,
    relationRole,
    bookId,
    bookLabel,
    frame,
    ...(seq !== undefined ? { seq } : {}),
    excerpt,
    subjectEntityKey: 'jesus',
    placeEntityKey: place.label.toLowerCase(),
  }
}

function jesusMultiBookJourney() {
  const payload = {
    entity: {
      id: 'bible:tipnr:Jesus@Isa.7.14-Rev',
      key: 'jesus',
      label: 'Jesus',
      kind: 'person',
      corpusId: 'bible',
      workId: 'bible',
      editionId: 'ebible-engbsb',
    },
    era: null,
    setting: null,
    subjectPlaces: [],
    includeParatext: false,
    totalPassages: 8,
    paratextSkipped: 0,
    hasVerifiedTravel: true,
    breakLinesAtBookBoundary: true,
    books: [
      { id: 'MAT', label: 'Matthew', presentCount: 2, totalCount: 3 },
      { id: 'MRK', label: 'Mark', presentCount: 5, totalCount: 6 },
    ],
    stops: [
      bibleStopPayload({
        address: 'bible:osis:MAT.2.1',
        displayAddress: 'Matthew 2:1',
        readItem: 1,
        place: BETHLEHEM,
        bookId: 'MAT',
        bookLabel: 'Matthew',
        relationRole: 'located-at',
      }),
      bibleStopPayload({
        address: 'bible:osis:MAT.1.17',
        displayAddress: 'Matthew 1:17',
        readItem: 2,
        place: JERUSALEM,
        bookId: 'MAT',
        bookLabel: 'Matthew',
        presenceTier: 'mentioned',
        relationRole: 'mentioned-with',
      }),
      bibleStopPayload({
        address: 'bible:osis:MAT.28.16',
        displayAddress: 'Matthew 28:16',
        readItem: 3,
        place: GALILEE,
        bookId: 'MAT',
        bookLabel: 'Matthew',
        relationRole: 'arrived-at',
      }),
      // Consecutive same place (Galilee) across a book boundary must NOT merge MAT into MRK!
      bibleStopPayload({
        address: 'bible:osis:MRK.1.9',
        displayAddress: 'Mark 1:9',
        readItem: 4,
        place: NAZARETH,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'departed-from',
        seq: 1,
      }),
      // Same unit (Mark 1:9), distinct seq 2: Nazareth (seq 1) -> Jordan (seq 2).
      bibleStopPayload({
        address: 'bible:osis:MRK.1.9',
        displayAddress: 'Mark 1:9',
        readItem: 4,
        place: JORDAN,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'arrived-at',
        seq: 2,
      }),
      bibleStopPayload({
        address: 'bible:osis:MRK.1.21',
        displayAddress: 'Mark 1:21',
        readItem: 5,
        place: CAPERNAUM,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'arrived-at',
      }),
      bibleStopPayload({
        address: 'bible:osis:MRK.7.31',
        displayAddress: 'Mark 7:31',
        readItem: 6,
        place: TYRE,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'departed-from',
        seq: 1,
      }),
      bibleStopPayload({
        address: 'bible:osis:MRK.7.31',
        displayAddress: 'Mark 7:31',
        readItem: 6,
        place: DECAPOLIS,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'passes-through',
        seq: 2,
      }),
      bibleStopPayload({
        address: 'bible:osis:MRK.2.1',
        displayAddress: 'Mark 2:1',
        readItem: 7,
        place: CAPERNAUM,
        bookId: 'MRK',
        bookLabel: 'Mark',
        relationRole: 'arrived-at',
      }),
      bibleStopPayload({
        address: 'bible:osis:MRK.10.32',
        displayAddress: 'Mark 10:32',
        readItem: 8,
        place: JERUSALEM,
        bookId: 'MRK',
        bookLabel: 'Mark',
        presenceTier: 'mentioned',
        relationRole: 'mentioned-with',
        frame: 'future',
      }),
    ],
    unmappedPassages: [],
    unmappedCount: 0,
    placeSummary: [],
  }
  const input = journeyInputFromEntityJourney(payload.entity.id, payload)
  return buildJourney(input)
}

test('resolveDefaultJourneyViewMode turns Stops + arrows ON for verified travel and keeps unverified entity co-mentions in calm Places mode', () => {
  const verifiedEntity = jesusMultiBookJourney()
  assert.equal(verifiedEntity.hasVerifiedTravel, true)
  assert.equal(resolveDefaultJourneyViewMode(verifiedEntity), 'stops')
  assert.equal(resolveShowJourneyLines(verifiedEntity, null, false), true)

  const map = journeyMapData(verifiedEntity, {
    showLines: resolveShowJourneyLines(verifiedEntity, null, false),
    mode: resolveDefaultJourneyViewMode(verifiedEntity),
  })
  assert.ok(journeyFeaturesAtZoom(map.lines, 9).length > 0, 'verified entity journey draws lines by default')
  assert.ok(journeyFeaturesAtZoom(map.arrows, 9).length > 0, 'verified entity journey draws directional arrows by default')

  const unverifiedEntity = { ...verifiedEntity, hasVerifiedTravel: false, defaultShowLines: false }
  assert.equal(resolveDefaultJourneyViewMode(unverifiedEntity), 'places')
  assert.equal(resolveShowJourneyLines(unverifiedEntity, null, true), false)
  const calmMap = journeyMapData(unverifiedEntity, {
    showLines: resolveShowJourneyLines(unverifiedEntity, null, true),
    mode: resolveDefaultJourneyViewMode(unverifiedEntity),
  })
  assert.equal(calmMap.lines.features.length, 0)
  assert.equal(calmMap.arrows.features.length, 0)

  // Non-entity sources and null always default to 'stops'.
  assert.equal(resolveDefaultJourneyViewMode(null), 'stops')
  assert.equal(resolveDefaultJourneyViewMode({ ...unverifiedEntity, source: { kind: 'note', noteId: 'n1' } }), 'stops')
  assert.equal(resolveDefaultJourneyViewMode({ ...unverifiedEntity, source: { kind: 'folder', folderId: 'f1' } }), 'stops')
  assert.equal(resolveDefaultJourneyViewMode({ ...unverifiedEntity, source: { kind: 'passage', corpusId: 'bible', address: 'bible:osis:MRK.1.9' } }), 'stops')
  assert.equal(resolveDefaultJourneyViewMode({ ...unverifiedEntity, source: { kind: 'search', query: 'Galilee' } }), 'stops')
})

test('buildJourney preserves bookId, bookLabel, frame, seq, and keeps distinct seq legs separate without cross-book merging', () => {
  const view = jesusMultiBookJourney()
  assert.equal(view.breakLinesAtBookBoundary, true)
  // Mark 1:9 Nazareth (seq 1) and Jordan (seq 2) remain two separate ordered stops.
  const mark19 = view.stops.filter((stop) => stop.reference?.start === 'bible:osis:MRK.1.9')
  assert.deepEqual(
    mark19.map((stop) => [stop.place?.name, stop.relationRole, stop.seq, stop.bookId, stop.bookLabel, stop.frame]),
    [
      ['Nazareth', 'departed-from', 1, 'MRK', 'Mark', 'current'],
      ['Jordan', 'arrived-at', 2, 'MRK', 'Mark', 'current'],
    ],
  )
  // Mark 7:31 Tyre (seq 1) -> Decapolis (seq 2) remain separate ordered stops with directional roles.
  const mark731 = view.stops.filter((stop) => stop.reference?.start === 'bible:osis:MRK.7.31')
  assert.deepEqual(
    mark731.map((stop) => [stop.place?.name, stop.relationRole, stop.seq]),
    [
      ['Tyre', 'departed-from', 1],
      ['Decapolis', 'passes-through', 2],
    ],
  )

  // Even two identical consecutive places must not merge if they carry different seq in the same unit OR cross a book boundary.
  const sameSpotDistinctSeq = buildJourney(
    {
      source: { kind: 'entity', entityId: 'bible:tipnr:Jesus@Isa.7.14-Rev' },
      title: 'Jesus',
      orderLabel: 'Reading order',
      items: [
        passage('MAT.28.16', { inNote: false }),
        passage('MRK.1.9', { inNote: false }),
        passage('MRK.1.9', { inNote: false }),
      ],
      total: 3,
    },
    [
      { places: [GALILEE], bookId: 'MAT', bookLabel: 'Matthew', relationRole: 'located-at', frame: 'current' },
      { places: [GALILEE], bookId: 'MRK', bookLabel: 'Mark', relationRole: 'departed-from', frame: 'current', seq: 1 },
      { places: [GALILEE], bookId: 'MRK', bookLabel: 'Mark', relationRole: 'arrived-at', frame: 'current', seq: 2 },
    ],
    undefined,
    { breakLinesAtBookBoundary: true, hasVerifiedTravel: true },
  )
  assert.equal(sameSpotDistinctSeq.stops.length, 3)
  assert.deepEqual(sameSpotDistinctSeq.stops.map((stop) => [stop.bookId, stop.seq ?? null]), [['MAT', null], ['MRK', 1], ['MRK', 2]])
})

test('breakLinesAtBookBoundary breaks arrows across MAT -> MRK while preserving legs within each book', () => {
  const presentOnly = filterJourneyByPresence(jesusMultiBookJourney(), 'present')
  // Stops: 1 Bethlehem (MAT), 2 Galilee (MAT), 3 Nazareth (MRK), 4 Jordan (MRK), 5 Capernaum (MRK), 6 Tyre (MRK), 7 Decapolis (MRK), 8 Capernaum (MRK)
  assert.deepEqual(
    presentOnly.stops.map((stop) => [stop.number, stop.bookId, stop.place?.name]),
    [
      [1, 'MAT', 'Bethlehem'],
      [2, 'MAT', 'Galilee'],
      [3, 'MRK', 'Nazareth'],
      [4, 'MRK', 'Jordan'],
      [5, 'MRK', 'Capernaum'],
      [6, 'MRK', 'Tyre'],
      [7, 'MRK', 'Decapolis'],
      [8, 'MRK', 'Capernaum'],
    ],
  )

  const map = journeyMapData(presentOnly, { showLines: true })
  const legsAtRegional = journeyFeaturesAtZoom(map.arrows, 10).map((feature) => [feature.properties.fromStop, feature.properties.toStop])
  // Must include MAT leg (1->2) and MRK legs (3->4, 4->5, 5->6, 6->7, 7->8), and NEVER draw 2->3 across MAT->MRK!
  assert.ok(legsAtRegional.some(([from, to]) => from === 1 && to === 2), 'preserves leg within Matthew')
  assert.ok(legsAtRegional.some(([from, to]) => from === 3 && to === 4), 'preserves Nazareth -> Jordan within Mark')
  assert.ok(legsAtRegional.some(([from, to]) => from === 6 && to === 7), 'preserves Tyre -> Decapolis within Mark')
  assert.equal(legsAtRegional.some(([from, to]) => from === 2 && to === 3), false, 'never bridges MAT -> MRK')

  // Selecting stop 2 (last in MAT) or stop 3 (first in MRK) also draws zero cross-book leg.
  const selectedMatEnd = journeyFeaturesAtZoom(journeyMapData(presentOnly, { showLines: true, selectedStop: 2 }).arrows, 10)
  assert.deepEqual(selectedMatEnd.map((feature) => [feature.properties.fromStop, feature.properties.toStop]), [[1, 2]])
  assert.deepEqual(journeyStopRoute(presentOnly, 2).legs.map((leg) => leg.name), ['Bethlehem → Galilee'])

  const selectedMrkStart = journeyFeaturesAtZoom(journeyMapData(presentOnly, { showLines: true, selectedStop: 3 }).arrows, 10)
  assert.deepEqual(selectedMrkStart.map((feature) => [feature.properties.fromStop, feature.properties.toStop]), [[3, 4]])
  assert.deepEqual(journeyStopRoute(presentOnly, 3).legs.map((leg) => leg.name), ['Nazareth → Jordan'])

  // A multi-book journey with only 1 stop per book has no drawable legs when breaking at book boundaries.
  const onePerBook = {
    ...presentOnly,
    stops: [
      { ...presentOnly.stops[0], number: 1 },
      { ...presentOnly.stops[2], number: 2 },
    ],
  }
  assert.equal(journeyHasLines(onePerBook), false)
  assert.equal(journeyHasLines({ ...onePerBook, breakLinesAtBookBoundary: false }), true)
})

test('deriveJourneyBooks and filterJourneyByBook cleanly scope stops, renumber, recompute shared markers, and update presence counts', () => {
  const full = jesusMultiBookJourney()
  assert.deepEqual(deriveJourneyBooks(null), [])
  assert.deepEqual(deriveJourneyBooks(full), [
    { id: 'MAT', label: 'Matthew', presentCount: 2, totalCount: 3 },
    { id: 'MRK', label: 'Mark', presentCount: 6, totalCount: 7 },
  ])

  // Null or unmatched bookId leaves the view untouched.
  assert.equal(filterJourneyByBook(full, null), full)
  assert.equal(filterJourneyByBook(full, 'REV'), full)

  // Filtering to Mark renumbers 1..7, recomputes Capernaum's shared marker (stops 3 & 6), and updates presence counts.
  const markOnly = filterJourneyByBook(full, 'MRK')
  assert.equal(markOnly.stops.length, 7)
  assert.deepEqual(markOnly.stops.map((stop) => stop.number), [1, 2, 3, 4, 5, 6, 7])
  assert.ok(markOnly.stops.every((stop) => stop.bookId === 'MRK'))
  assert.equal(markOnly.presentStopCount, 6)
  assert.equal(markOnly.mentionedStopCount, 1)
  assert.deepEqual(markOnly.stops[2].sharesMarkerWith, [6])
  assert.deepEqual(markOnly.stops[5].sharesMarkerWith, [3])

  // Filtering in exact order (book -> presence) yields Mark-scoped Likely here / All mentions counts.
  assert.deepEqual(journeyPresenceCounts(markOnly), { present: 6, mentioned: 1, total: 7, hasSplit: true })
  const markPresent = filterJourneyByPresence(markOnly, 'present')
  assert.equal(markPresent.stops.length, 6)
  assert.deepEqual(markPresent.stops.map((stop) => stop.place?.name), ['Nazareth', 'Jordan', 'Capernaum', 'Tyre', 'Decapolis', 'Capernaum'])
})

test('extractBookIdFromAddress parses OSIS addresses and Reading return labels generically', () => {
  assert.equal(extractBookIdFromAddress('bible:osis:MRK.1.4'), 'MRK')
  assert.equal(extractBookIdFromAddress('bible:osis:Gen.17.5'), 'GEN')
  assert.equal(extractBookIdFromAddress('bible:osis:John.3.16'), 'JHN')
  assert.equal(extractBookIdFromAddress('bible:osis:1KI.20.30'), '1KI')
  assert.equal(extractBookIdFromAddress('MRK.1.9'), 'MRK')
  assert.equal(extractBookIdFromAddress('Mark 1:4'), 'MRK')
  assert.equal(extractBookIdFromAddress('← Mark 1:4'), 'MRK')
  assert.equal(extractBookIdFromAddress('1 Kings 20:30'), '1KI')
  assert.equal(extractBookIdFromAddress('Song of Solomon 2:1'), 'SNG')
  assert.equal(extractBookIdFromAddress('Psalm 23:1'), 'PSA')
  assert.equal(extractBookIdFromAddress('Acts 18:1-5'), 'ACT')
  assert.equal(extractBookIdFromAddress('three-musketeers:prose:chapter-7.1'), null)
  assert.equal(extractBookIdFromAddress('odyssey:cts:9.105'), null)
  assert.equal(extractBookIdFromAddress('Rivers of Eden'), null)
  assert.equal(extractBookIdFromAddress(''), null)
  assert.equal(extractBookIdFromAddress(null), null)
  assert.equal(extractBookIdFromAddress(undefined), null)
})

test('visibleJourneyBooks, journeyBookPillCount, and partitionJourneyBookPills hide 0-present books in Likely here mode and fold >8 books cleanly', () => {
  const mixed = {
    ...jesusMultiBookJourney(),
    stops: [
      ...jesusMultiBookJourney().stops,
      {
        number: 11,
        marker: 'marker-rom',
        place: openBible('rom', 'Rome', 'exact', [12.4964, 41.9028]),
        cluster: [],
        label: 'Romans 1:7',
        detail: 'Rome',
        itemIndices: [10],
        readItem: 10,
        presenceTier: 'mentioned',
        bookId: 'ROM',
        bookLabel: 'Romans',
      },
      {
        number: 12,
        marker: 'marker-cor',
        place: openBible('cor', 'Corinth', 'exact', [22.8806, 37.9061]),
        cluster: [],
        label: '1 Corinthians 1:2',
        detail: 'Corinth',
        itemIndices: [11],
        readItem: 11,
        presenceTier: 'mentioned',
        bookId: '1CO',
        bookLabel: '1 Corinthians',
      },
    ],
  }

  const allBooks = deriveJourneyBooks(mixed)
  assert.deepEqual(allBooks.map((book) => [book.id, book.presentCount, book.totalCount]), [
    ['MAT', 2, 3],
    ['MRK', 6, 7],
    ['ROM', 0, 1],
    ['1CO', 0, 1],
  ])

  // Likely here omits 0-present books and shows presentCount on pills.
  const presentBooks = deriveJourneyBooks(mixed, { presenceFilter: 'present' })
  assert.deepEqual(presentBooks.map((book) => book.id), ['MAT', 'MRK'])
  assert.equal(journeyBookPillCount(presentBooks[0], 'present', true), 2)
  assert.equal(journeyBookPillCount(presentBooks[1], 'present', true), 6)

  // Explicitly selected 0-present book is preserved so an active filter never disappears.
  const withSelectedZero = deriveJourneyBooks(mixed, { presenceFilter: 'present', selectedBookId: 'ROM' })
  assert.deepEqual(withSelectedZero.map((book) => book.id), ['MAT', 'MRK', 'ROM'])
  assert.equal(journeyBookPillCount(withSelectedZero[2], 'present', true), 0)

  // All mentions keeps every book and displays totalCount.
  const allMentionBooks = visibleJourneyBooks(allBooks, 'all', null)
  assert.deepEqual(allMentionBooks.map((book) => book.id), ['MAT', 'MRK', 'ROM', '1CO'])
  assert.equal(journeyBookPillCount(allMentionBooks[1], 'all', true), 7)
  assert.equal(journeyBookPillCount(allMentionBooks[2], 'all', true), 1)

  // If no book has any present stops (co-mentions only), keep all books and show totalCount.
  const mentionOnlyBooks = [
    { id: 'ROM', label: 'Romans', presentCount: 0, totalCount: 3 },
    { id: '1CO', label: '1 Corinthians', presentCount: 0, totalCount: 2 },
  ]
  assert.deepEqual(visibleJourneyBooks(mentionOnlyBooks, 'present', null), mentionOnlyBooks)
  assert.equal(journeyBookPillCount(mentionOnlyBooks[0], 'present', false), 3)

  // Collapsible overflow fold at JOURNEY_BOOK_PILL_FOLD (8): <=8 shows all with 0 hidden.
  const twelveBooks = Array.from({ length: 12 }, (_, idx) => ({
    id: `B${idx + 1}`,
    label: `Book ${idx + 1}`,
    presentCount: 1,
    totalCount: 2,
  }))
  assert.equal(JOURNEY_BOOK_PILL_FOLD, 8)
  const seven = partitionJourneyBookPills(twelveBooks.slice(0, 7), null, false)
  assert.equal(seven.visible.length, 7)
  assert.equal(seven.hiddenCount, 0)

  // Collapsed >8 shows first 8 + 4 hidden.
  const collapsed = partitionJourneyBookPills(twelveBooks, 'B2', false)
  assert.deepEqual(collapsed.visible.map((book) => book.id), ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
  assert.equal(collapsed.hiddenCount, 4)

  // Collapsed when selected book is beyond the fold keeps it visible before the fold.
  const collapsedSelectedDeep = partitionJourneyBookPills(twelveBooks, 'B11', false)
  assert.deepEqual(collapsedSelectedDeep.visible.map((book) => book.id), ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B11'])
  assert.equal(collapsedSelectedDeep.hiddenCount, 4)

  // Expanded shows all 12 with 0 hidden.
  const expanded = partitionJourneyBookPills(twelveBooks, 'B11', true)
  assert.equal(expanded.visible.length, 12)
  assert.equal(expanded.hiddenCount, 0)
})

test('AtlasWorkspace and JourneyPanel wire verified-travel default mode, origin book auto-selection, and calm multi-book selector', async () => {
  const atlas = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  const panel = await readFile(new URL('../src/components/atlas/world/JourneyPanel.tsx', import.meta.url), 'utf8')
  assert.match(atlas, /resolveDefaultJourneyViewMode/)
  assert.match(atlas, /deriveJourneyBooks/)
  assert.match(atlas, /visibleJourneyBooks/)
  assert.match(atlas, /filterJourneyByBook/)
  assert.match(atlas, /extractBookIdFromAddress/)
  assert.match(atlas, /originOf\(route\)/)
  assert.match(atlas, /data-compact-book-pill="true"/)
  assert.match(panel, /data-journey-book-filter="true"/)
  assert.match(panel, /visibleJourneyBooks/)
  assert.match(panel, /partitionJourneyBookPills/)
  assert.match(panel, /journeyBookPillCount/)
  assert.match(panel, /data-journey-book-overflow="true"/)
  assert.match(panel, /Show less/)
  assert.doesNotMatch(panel, /max-h-24/)
  assert.match(panel, /All books/)
  assert.match(panel, /aria-label="Filter by book"/)
})
