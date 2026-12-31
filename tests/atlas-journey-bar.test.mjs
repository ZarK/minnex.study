// Wave 2B Calm Entity & Note Journeys on the Atlas, Deferred Map Boot, Compact Journey Bar,
// Presence Tier Filtering, Place-First Markers, and Unified Note | Stops Drawer
// (src/components/atlas/world/journey-map.ts, JourneyPanel.tsx, AtlasWorkspace.tsx).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
export async function resolve(specifier, context, nextResolve) {
  const lastSegment = specifier.slice(specifier.lastIndexOf('/') + 1)
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !lastSegment.includes('.')) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  approximateInitialCamera,
  derivePlaceGroups,
  filterJourneyByPresence,
  formatSimplifiedSubStopNote,
  initialJourneyDrawerExpanded,
  journeyCanSimplify,
  journeyFeaturesAtZoom,
  journeyMapData,
  journeyPresenceCounts,
  journeyStopRoute,
  resolveDefaultJourneyGraphMode,
  resolveShowJourneyLines,
  shouldDeferJourneyMapBoot,
  simplifyJourneyGraph,
} = await import('../src/components/atlas/world/journey-map.ts')

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

// Realistic enriched Phanes journey fixture (An Egyptian Princess, 528 BCE).
const MEMPHIS = { id: 'p:memphis', label: 'Memphis', name: 'Memphis', distinction: null, point: [31.25, 29.85], precision: 'exact', kind: 'place', entityIds: ['ep:place:memphis'] }
const NAUKRATIS = { id: 'p:naukratis', label: 'Naukratis', name: 'Naukratis', distinction: null, point: [30.59, 30.9], precision: 'exact', kind: 'place', entityIds: ['ep:place:naukratis'] }
const EGYPT = { id: 'p:egypt', label: 'Egypt', name: 'Egypt', distinction: null, point: [30.8, 26.8], precision: 'approximate', kind: 'place', entityIds: ['ep:place:egypt'] }
const PERSIA = { id: 'p:persia', label: 'Persia', name: 'Persia', distinction: null, point: [53.68, 32.42], precision: 'approximate', kind: 'place', entityIds: ['ep:place:persia'] }

function phanesJourney(overrides = {}) {
  return {
    source: { kind: 'entity', entityId: 'an-egyptian-princess:person:phanes' },
    title: 'Places in Phanes’ passages',
    subjectEntityKey: 'an-egyptian-princess:person:phanes',
    subjectLabel: 'Phanes',
    orderLabel: 'Reading order',
    order: 'source',
    timeOrderAvailable: false,
    defaultShowLines: false,
    hasVerifiedTravel: false,
    stops: [
      {
        number: 1,
        label: 'Book 1, Ch 1 · Naukratis',
        itemIndices: [0],
        reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: 'b1/c1/8', end: 'b1/c1/8', displayAddress: 'Book 1, Ch 1' },
        readItem: 1,
        place: NAUKRATIS,
        cluster: [],
        point: NAUKRATIS.point,
        marker: 'm1',
        presenceTier: 'present',
        relationRole: 'located-at',
        excerpt: 'Phanes walked through the streets of Naukratis at dusk.',
      },
      {
        number: 2,
        label: 'Book 1, Ch 2 · Persia',
        itemIndices: [1],
        reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: 'b1/c2/3', end: 'b1/c2/3', displayAddress: 'Book 1, Ch 2' },
        readItem: 2,
        place: PERSIA,
        cluster: [],
        point: PERSIA.point,
        marker: 'm2',
        presenceTier: 'mentioned',
        relationRole: 'mentioned-with',
      },
      {
        number: 3,
        label: 'Book 1, Ch 4 · Memphis',
        itemIndices: [2],
        reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: 'b1/c4/1', end: 'b1/c4/1', displayAddress: 'Book 1, Ch 4' },
        readItem: 3,
        place: MEMPHIS,
        cluster: [],
        point: MEMPHIS.point,
        marker: 'm3',
        presenceTier: 'present',
        relationRole: 'travels-to',
      },
      {
        number: 4,
        label: 'Book 1, Ch 6 · Naukratis',
        itemIndices: [3],
        reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: 'b1/c6/9', end: 'b1/c6/9', displayAddress: 'Book 1, Ch 6' },
        readItem: 4,
        place: NAUKRATIS,
        cluster: [],
        point: NAUKRATIS.point,
        marker: 'm1',
        sharesMarkerWith: [1],
        presenceTier: 'present',
        relationRole: 'located-at',
      },
      {
        number: 5,
        label: 'Book 1, Ch 7 · Egypt',
        itemIndices: [4],
        reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: 'b1/c7/2', end: 'b1/c7/2', displayAddress: 'Book 1, Ch 7' },
        readItem: 5,
        place: EGYPT,
        cluster: [],
        point: EGYPT.point,
        marker: 'm4',
        presenceTier: 'mentioned',
        relationRole: 'mentioned-with',
      },
    ],
    notOnMap: [],
    otherPlaces: [],
    total: 5,
    itemCount: 5,
    uncheckedCount: 0,
    presentStopCount: 3,
    mentionedStopCount: 2,
    ...overrides,
  }
}

// --- deferred stale-year map boot ---------------------------------------------------------

test('shouldDeferJourneyMapBoot defers mounting WorldMap until era year and bounds settle', () => {
  // Fresh entity arrival without an explicit URL year: defer until journey AND target year settle.
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'entity',
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: false,
    journeyError: false,
    yearSettled: false,
    timedOut: false,
  }), true)

  // Journey settled, but year effect has not yet applied target year: still defer.
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'entity',
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: true,
    journeyError: false,
    yearSettled: false,
    timedOut: false,
  }), true)

  // Both journey bounds and target year settled: mount WorldMap immediately!
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'entity',
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: true,
    journeyError: false,
    yearSettled: true,
    timedOut: false,
  }), false)

  // Explicit URL year locked: only wait for journey bounds, never block on yearSettled.
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'entity',
    routeLockedYear: true,
    cameraFromHistory: false,
    journeySettled: true,
    journeyError: false,
    yearSettled: false,
    timedOut: false,
  }), false)

  // History restore, error, timeout, or plain Atlas visit never defers.
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'entity',
    routeLockedYear: false,
    cameraFromHistory: true,
    journeySettled: false,
    journeyError: false,
    yearSettled: false,
    timedOut: false,
  }), false)
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: false,
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: false,
    journeyError: false,
    yearSettled: false,
    timedOut: false,
  }), false)
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'note',
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: false,
    journeyError: true,
    yearSettled: false,
    timedOut: false,
  }), false)
  assert.equal(shouldDeferJourneyMapBoot({
    hasSource: true,
    sourceKind: 'note',
    routeLockedYear: false,
    cameraFromHistory: false,
    journeySettled: false,
    journeyError: false,
    yearSettled: false,
    timedOut: true,
  }), false)

  const camera = approximateInitialCamera([30.5, 26.8, 53.7, 32.5])
  assert.ok(camera.longitude > 40 && camera.longitude < 44)
  assert.ok(camera.latitude > 28 && camera.latitude < 31)
  assert.ok(camera.zoom >= 3 && camera.zoom <= 5)
})

// --- calm defaults: no spiderweb lines, compact bar for entity views ----------------------

test('resolveShowJourneyLines defaults OFF for raw entity co-mentions and ON for Notes/Folders/verified travel', () => {
  const rawEntity = phanesJourney({ defaultShowLines: undefined, hasVerifiedTravel: false })
  assert.equal(resolveShowJourneyLines(rawEntity, null, true), false)

  const explicitFalse = phanesJourney({ defaultShowLines: false })
  assert.equal(resolveShowJourneyLines(explicitFalse, null, true), false)

  const verifiedEntity = phanesJourney({ defaultShowLines: true, hasVerifiedTravel: true })
  assert.equal(resolveShowJourneyLines(verifiedEntity, null, false), true)

  const noteJourney = phanesJourney({ source: { kind: 'note', noteId: '01N' }, defaultShowLines: undefined })
  assert.equal(resolveShowJourneyLines(noteJourney, null, true), true)
  assert.equal(resolveShowJourneyLines(noteJourney, null, false), false)

  const folderJourney = phanesJourney({ source: { kind: 'folder', folderId: '01F' }, defaultShowLines: undefined })
  assert.equal(resolveShowJourneyLines(folderJourney, null, true), true)

  // Session toggle always overrides default!
  assert.equal(resolveShowJourneyLines(rawEntity, true, false), true)
  assert.equal(resolveShowJourneyLines(noteJourney, false, true), false)
})

test('initialJourneyDrawerExpanded starts collapsed into the compact bar for entity views and expanded for notes/folders', () => {
  assert.equal(initialJourneyDrawerExpanded({ kind: 'entity', entityId: 'ep:person:phanes' }), false)
  assert.equal(initialJourneyDrawerExpanded({ kind: 'note', noteId: '01NOTE' }), true)
  assert.equal(initialJourneyDrawerExpanded({ kind: 'folder', folderId: '01FOLDER' }), true)
  assert.equal(initialJourneyDrawerExpanded({ kind: 'passage', corpusId: 'bible', address: 'GEN.2.14' }), true)
  assert.equal(initialJourneyDrawerExpanded(undefined), true)
})

// --- presence tier filtering & place-first grouping ---------------------------------------

test('journeyPresenceCounts and filterJourneyByPresence split Likely here vs All mentions cleanly', () => {
  const view = phanesJourney()
  const counts = journeyPresenceCounts(view)
  assert.deepEqual(counts, { present: 3, mentioned: 2, total: 5, hasSplit: true })

  const presentOnly = filterJourneyByPresence(view, 'present')
  assert.equal(presentOnly.stops.length, 3)
  assert.deepEqual(presentOnly.stops.map((stop) => [stop.number, stop.place.name, stop.readItem]), [
    [1, 'Naukratis', 1],
    [2, 'Memphis', 3],
    [3, 'Naukratis', 4],
  ])
  // Shared markers are recomputed cleanly within the filtered subset.
  assert.deepEqual(presentOnly.stops[0].sharesMarkerWith, [3])
  assert.deepEqual(presentOnly.stops[2].sharesMarkerWith, [1])

  // 'all' returns the full journey untouched.
  assert.equal(filterJourneyByPresence(view, 'all').stops.length, 5)
})

test('derivePlaceGroups ranks unique places by present count then total count, and honors server placeGroups', () => {
  const view = phanesJourney()
  const derived = derivePlaceGroups(view)
  assert.deepEqual(derived.map((group) => [group.label, group.presentCount, group.totalCount, group.precision]), [
    ['Naukratis', 2, 2, 'exact'],
    ['Memphis', 1, 1, 'exact'],
    ['Persia', 0, 1, 'approximate'],
    ['Egypt', 0, 1, 'approximate'],
  ])

  const withServerGroups = phanesJourney({
    placeGroups: [
      { key: 'p:memphis', label: 'Memphis', point: { lon: 31.25, lat: 29.85 }, precision: 'exact', presentCount: 1, totalCount: 1, stopIndexes: [2], firstStopIndex: 2 },
    ],
  })
  const fromServer = derivePlaceGroups(withServerGroups)
  assert.equal(fromServer.length, 1)
  assert.equal(fromServer[0].label, 'Memphis')
  assert.equal(fromServer[0].firstStopNumber, 3)
})

test('journeyMapData in Places mode draws calm markers without spiderwebs, cluttered +n badges, or comma-list captions, and marks approximate regions', () => {
  const view = phanesJourney()
  const map = journeyMapData(view, { showLines: true, mode: 'places', presenceFilter: 'all' })

  // Places mode draws zero noisy spiderweb lines/arrows!
  assert.equal(map.lines.features.length, 0)
  assert.equal(map.arrows.features.length, 0)

  const atRegionalZoom = journeyFeaturesAtZoom(map.markers, 8).map((feature) => feature.properties)
  const naukratis = atRegionalZoom.find((disc) => disc.placeName === 'Naukratis')
  const memphis = atRegionalZoom.find((disc) => disc.placeName === 'Memphis')
  const egypt = atRegionalZoom.find((disc) => disc.placeName === 'Egypt')
  const persia = atRegionalZoom.find((disc) => disc.placeName === 'Persia')

  assert.ok(naukratis && memphis && egypt && persia)
  // Clean mention count inside disc, NO noisy "+1" badge or comma-list caption!
  assert.equal(naukratis.label, '2')
  assert.equal(naukratis.badge, '')
  assert.equal(naukratis.caption, 'Naukratis')
  // Exact cities stand out cleanly while approximate regions carry approximate styling.
  assert.equal(naukratis.approximate, false)
  assert.equal(naukratis.markerStyle, 'exact')
  assert.equal(memphis.approximate, false)
  assert.equal(memphis.markerStyle, 'exact')
  assert.equal(egypt.approximate, true)
  assert.equal(egypt.markerStyle, 'approximate')
  assert.equal(persia.approximate, true)
  assert.equal(persia.markerStyle, 'approximate')

  // Presence filter narrows map markers to only likely-present places!
  const presentMap = journeyMapData(view, { showLines: false, mode: 'places', presenceFilter: 'present' })
  const presentNames = journeyFeaturesAtZoom(presentMap.markers, 8).map((feature) => feature.properties.placeName).sort()
  assert.deepEqual(presentNames, ['Memphis', 'Naukratis'])
})

// --- AtlasWorkspace & JourneyPanel integration contracts ----------------------------------

test('AtlasWorkspace defers stale-year boot, renders CompactJourneyBar, suppresses duplicate popups, unifies Note | Stops, and syncs stop years in both orders', async () => {
  const atlas = await read('screens/AtlasWorkspace.tsx')
  assert.match(atlas, /shouldDeferJourneyMapBoot/)
  assert.match(atlas, /!deferJourneyMapBoot/)
  assert.match(atlas, /suppressPreviewPopup=\{journeyDrawerVisible\}/)
  assert.match(atlas, /suppressDockedNote=\{unifiedNoteDrawerActive\}/)
  assert.match(atlas, /data-compact-journey-bar="true"/)
  assert.match(atlas, /label="Note or stops"/)
  assert.match(atlas, /holdDockedNote/)
  assert.match(atlas, /saveJourneyAsNote/)
  // Stepping to a dated stop moves the Atlas year in BOTH Note order and Time order (no view.order === 'time' gate).
  assert.match(atlas, /const moveYear = stopYear !== undefined && clampYear\(stopYear\) !== timeState\.current\.year/)
})

test('JourneyPanel exposes Places | Stops, Likely here | All mentions, About <place> sub-view with Back to journey, and Save as journey note', async () => {
  const panel = await read('components/atlas/world/JourneyPanel.tsx')
  assert.match(panel, /label="View as places or stops"/)
  assert.match(panel, /Likely here \(/)
  assert.match(panel, /All mentions \(/)
  assert.match(panel, /Back to \$\{heading\}/)
  assert.match(panel, /Save as journey note/)
  assert.match(panel, /placeSubView/)
})

// --- Wave 5: Simplified | Full journey graph toggle & 2a/2b sub-ordinate numbering --------

test('resolveDefaultJourneyGraphMode and journeyCanSimplify gate Simplified mode cleanly by source and graph structure', () => {
  const entityView = phanesJourney()
  assert.equal(resolveDefaultJourneyGraphMode(entityView), 'simplified')
  assert.equal(resolveDefaultJourneyGraphMode({ ...entityView, source: { kind: 'note', noteId: '01N' } }), 'full')
  assert.equal(resolveDefaultJourneyGraphMode({ ...entityView, source: { kind: 'folder', folderId: '01F' } }), 'full')
  assert.equal(resolveDefaultJourneyGraphMode(null), 'full')

  // Phanes revisits Naukratis (stops 1 & 4), so it simplifies into primary stops + sub-stop 1a.
  const presentOnly = filterJourneyByPresence(entityView, 'present')
  assert.equal(journeyCanSimplify(presentOnly), true)
  const simplified = simplifyJourneyGraph(presentOnly)
  assert.equal(simplified.primaryCount, 2)
  assert.equal(simplified.annotationByStop.get(1)?.displayLabel, '1')
  assert.equal(simplified.annotationByStop.get(1)?.isPrimary, true)
  assert.equal(simplified.annotationByStop.get(2)?.displayLabel, '2')
  assert.equal(simplified.annotationByStop.get(2)?.isPrimary, true)
  assert.equal(simplified.annotationByStop.get(3)?.displayLabel, '1a')
  assert.equal(simplified.annotationByStop.get(3)?.isPrimary, false)
  assert.equal(simplified.annotationByStop.get(3)?.subReason, 'revisit')
  assert.equal(simplified.annotationByStop.get(3)?.anchorName, 'Naukratis')

  // A 2-stop linear journey with no revisits or nearby folding cannot simplify.
  const linear = {
    ...presentOnly,
    stops: presentOnly.stops.slice(0, 2).map((stop) => ({ ...stop, sharesMarkerWith: undefined })),
  }
  assert.equal(journeyCanSimplify(linear), false)

  // Simplified map data renders only primary discs without reciprocal arrows, and journeyStopRoute accepts graphMode.
  const map = journeyMapData(presentOnly, { showLines: true, mode: 'stops', graphMode: 'simplified' })
  const discs = journeyFeaturesAtZoom(map.markers, 8)
  assert.equal(discs.length, simplified.primaryCount)
  for (const line of map.lines.features) {
    assert.equal(line.properties.both, false)
  }
  const route = journeyStopRoute(presentOnly, 2, { graphMode: 'simplified' })
  assert.ok(route)
})

test('AtlasWorkspace wires graphModeOverride, Simplified | Full compact bar pill, and graphMode into map, JourneyPanel, and JourneyStopsTable', async () => {
  const atlas = await read('screens/AtlasWorkspace.tsx')
  assert.match(atlas, /const \[graphModeOverride, setGraphModeOverride\] = useState<JourneyGraphMode \| null>\(null\)/)
  assert.match(atlas, /setGraphModeOverride\(null\)/)
  assert.match(atlas, /const effectiveGraphMode: JourneyGraphMode = graphModeOverride \?\? resolveDefaultJourneyGraphMode\(journey\)/)
  assert.match(atlas, /const canSimplify = useMemo\(\(\) => journeyCanSimplify\(journey\), \[journey\]\)/)
  assert.match(atlas, /graphMode: effectiveGraphMode/)
  assert.match(atlas, /<JourneyPanel[\s\S]*?graphMode=\{effectiveGraphMode\}[\s\S]*?canSimplify=\{canSimplify\}[\s\S]*?onGraphModeChange=\{handleGraphModeChange\}/)
  assert.match(atlas, /<JourneyStopsTable[\s\S]*?graphMode=\{effectiveGraphMode\}/)
  assert.match(atlas, /<CompactJourneyBar[\s\S]*?showLines=\{showJourneyLines\}[\s\S]*?graphMode=\{effectiveGraphMode\}[\s\S]*?canSimplify=\{canSimplify\}[\s\S]*?onGraphModeChange=\{handleGraphModeChange\}/)
  assert.match(atlas, /data-compact-graph-mode-pill="true"/)
  assert.match(atlas, /viewMode === 'stops' && showLines && canSimplify && onGraphModeChange/)
  // Switching from wider All books to a narrower single book passes arrival: true so the camera zooms in cleanly.
  assert.match(atlas, /handleSelectJourneyBook[\s\S]*?requestCamera\(\{ kind: 'frame', bounds: frame\.bounds, maxZoom: frame\.maxZoom, arrival: true \}, JOURNEY_DISC_REACH\)/)
})

test('formatSimplifiedSubStopNote never emits tautological "Near <itself>" when an approximate primary upgrades to an exact city', () => {
  // Mark 1:21 Capernaum after approximate Galilee upgraded primary #3 to Capernaum.
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 5, displayLabel: '3b', isPrimary: false, primaryNumber: 3, subIndex: 2, subReason: 'nearby', anchorName: 'Capernaum' },
      'Capernaum',
    ),
    'At Capernaum (stop 3)',
  )
  // Mark 10:32 Jerusalem after approximate Judea upgraded primary #11 to Jerusalem (case-insensitive match).
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 20, displayLabel: '11a', isPrimary: false, primaryNumber: 11, subIndex: 1, subReason: 'nearby', anchorName: 'Jerusalem' },
      ' jerusalem ',
    ),
    'At Jerusalem (stop 11)',
  )
  // Abraham Beersheba after approximate Negeb upgraded primary #6 to Beersheba.
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 10, displayLabel: '6c', isPrimary: false, primaryNumber: 6, subIndex: 3, subReason: 'nearby', anchorName: 'Beersheba' },
      'Beersheba',
    ),
    'At Beersheba (stop 6)',
  )
  // Distinct nearby suburbs keep "Near <anchor> (stop N)".
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 21, displayLabel: '11b', isPrimary: false, primaryNumber: 11, subIndex: 2, subReason: 'nearby', anchorName: 'Jerusalem' },
      'Bethany',
    ),
    'Near Jerusalem (stop 11)',
  )
  // Distinct region stops keep "Region around <anchor> (stop N)", while same-name region uses "At <anchor>".
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 4, displayLabel: '3a', isPrimary: false, primaryNumber: 3, subIndex: 1, subReason: 'region', anchorName: 'Capernaum' },
      'Sea of Galilee',
    ),
    'Region around Capernaum (stop 3)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 12, displayLabel: '5a', isPrimary: false, primaryNumber: 5, subIndex: 1, subReason: 'region', anchorName: 'Jerusalem' },
      'Jerusalem',
    ),
    'At Jerusalem (stop 5)',
  )
  // Container & container-return notes stay honest (never claiming a specific town was named).
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 4, displayLabel: '2b', isPrimary: false, primaryNumber: 2, subIndex: 2, subReason: 'container', anchorName: 'Hordaland' },
      'Norway',
    ),
    'In Norway (stop 2)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 6, displayLabel: '3a', isPrimary: false, primaryNumber: 3, subIndex: 1, subReason: 'container', anchorName: 'London' },
      'England',
    ),
    'In England (stop 3)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 12, displayLabel: '4a', isPrimary: false, primaryNumber: 4, subIndex: 1, subReason: 'container-return', anchorName: 'Vik' },
      'Norway',
    ),
    'Returned to Norway (last stop: Vik, stop 4)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 12, displayLabel: '4a', isPrimary: false, primaryNumber: 4, subIndex: 1, subReason: 'container-return', anchorName: 'Vik' },
      null,
    ),
    'Return to Vik (stop 4)',
  )
  // Bug 5B: matchedContainerName always takes precedence over a conflicting cluster stopPlaceName.
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 20, displayLabel: '3b', isPrimary: false, primaryNumber: 3, subIndex: 2, subReason: 'container-return', anchorName: 'Vik', matchedContainerName: 'Norway' },
      'England',
    ),
    'Returned to Norway (last stop: Vik, stop 3)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 21, displayLabel: '3c', isPrimary: false, primaryNumber: 3, subIndex: 3, subReason: 'container', anchorName: 'Vik', matchedContainerName: 'Norway' },
      'England',
    ),
    'In Norway (stop 3)',
  )
  // Revisits keep "Return to <anchor> (stop N)" and primary stops return null.
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 8, displayLabel: '1a', isPrimary: false, primaryNumber: 1, subIndex: 1, subReason: 'revisit', anchorName: 'Jerusalem' },
      'Jerusalem',
    ),
    'Return to Jerusalem (stop 1)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(
      { stopNumber: 1, displayLabel: '1', isPrimary: true, primaryNumber: 1, subIndex: 0, subReason: null, anchorName: 'Jerusalem' },
      'Jerusalem',
    ),
    null,
  )
})

test('JourneyPanel renders Simplified | Full toggle under Lines, 2a/2b sub-stop badges & non-tautological sub-reason notes, and routes with graphMode', async () => {
  const panel = await read('components/atlas/world/JourneyPanel.tsx')
  assert.match(panel, /graphMode\?: JourneyGraphMode/)
  assert.match(panel, /canSimplify\?: boolean/)
  assert.match(panel, /onGraphModeChange\?: \(mode: JourneyGraphMode\) => void/)
  assert.match(panel, /effectiveViewMode === 'stops' && showLines && effectiveCanSimplify && onGraphModeChange && simplified/)
  assert.match(panel, /data-journey-graph-mode="true"/)
  assert.match(panel, /\{\s*value:\s*'simplified',\s*label:\s*'Simplified'\s*\}/)
  assert.match(panel, /\{\s*value:\s*'full',\s*label:\s*'Full'\s*\}/)
  assert.match(panel, /Forward route · \$\{simplified\.primaryCount/)
  assert.match(panel, /returns & nearby stops listed as 2a, 2b/)
  assert.match(panel, /Every passage and return leg/)
  assert.match(panel, /formatSimplifiedSubStopNote\(annotation, stopPlaceName\)/)
  assert.match(panel, /annotation\.matchedContainerName/)
  assert.match(panel, /annotation\.subReason === 'container' \|\| annotation\.subReason === 'container-return'/)
  assert.match(panel, /subStopNote\(ann, stop\)/)
  assert.match(panel, /data-journey-stop-tier=\{isSubStop \? 'sub' : 'primary'\}/)
  assert.match(panel, /journeyStopRoute\(journey, stop\.number, \{ graphMode: effectiveGraphMode \}\)/)
  assert.match(panel, /export function JourneyStopsTable\(\{ graphMode,/)
})

// --- Wave 8: Closing Return Arc GeoJSON, Dashed Map Layer, & Drawer Copy Contracts -------

test('Wave 8: journey-map emits kind="return" GeoJSON features, WorldMap renders dashed return layers with quarter-step zoom, and JourneyPanel displays "+ return to <Place>"', async () => {
  // 1) Functional check: a 4-stage Phanes journey returning to Sais emits kind='return' features.
  const SAIS = { id: 'p:sais', label: 'Sais', name: 'Sais', distinction: null, point: [30.77, 30.96], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['egypt'] }
  const EPHESUS = { id: 'p:ephesus', label: 'Ephesus', name: 'Ephesus', distinction: null, point: [27.34, 37.94], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['turkey'] }
  const BABYLON = { id: 'p:babylon', label: 'Babylon', name: 'Babylon', distinction: null, point: [44.42, 32.54], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['iraq'] }
  const SUSA = { id: 'p:susa', label: 'Susa', name: 'Susa', distinction: null, point: [48.25, 32.19], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['iran'] }
  const makeStop = (num, place) => ({
    number: num,
    label: `Ch ${num} · ${place.name}`,
    itemIndices: [num - 1],
    reference: { corpusId: 'ep', workId: 'ep', editionId: '', start: `c${num}`, end: `c${num}`, displayAddress: `Ch ${num}` },
    readItem: num,
    place,
    cluster: [],
    point: place.point,
    marker: place.id,
    presenceTier: 'present',
    relationRole: 'arrived-at',
  })
  const view = phanesJourney({
    hasVerifiedTravel: true,
    defaultShowLines: true,
    stops: [
      makeStop(1, SAIS),
      makeStop(2, EPHESUS),
      makeStop(3, BABYLON),
      makeStop(4, SUSA),
      makeStop(5, SAIS),
      makeStop(6, SAIS),
    ],
    total: 6,
    itemCount: 6,
    presentStopCount: 6,
    mentionedStopCount: 0,
  })
  const simplified = simplifyJourneyGraph(view)
  assert.deepEqual(simplified.returnSummary, {
    fromPrimary: 4,
    toPrimary: 1,
    fromName: 'Susa',
    toName: 'Sais',
  })
  const map = journeyMapData(view, { showLines: true, mode: 'stops', graphMode: 'simplified' })
  const arrLines = journeyFeaturesAtZoom(map.lines, simplified.arrivalZoom)
  const arrArrows = journeyFeaturesAtZoom(map.arrows, simplified.arrivalZoom)
  assert.equal(arrLines.filter((f) => f.properties.kind === 'forward').length, 3)
  assert.equal(arrLines.filter((f) => f.properties.kind === 'return').length, 1)
  assert.equal(arrArrows.filter((f) => f.properties.kind === 'forward').length, 3)
  assert.equal(arrArrows.filter((f) => f.properties.kind === 'return').length, 1)

  // 2) WorldMap.tsx splits forward & dashed return layers, recolors both, hovers both, and syncs quarter-step zoom.
  const worldMap = await read('components/atlas/world/WorldMap.tsx')
  assert.match(worldMap, /id: 'journey-line'[\s\S]*?filter: \['!=', \['get', 'kind'\], 'return'\]/)
  assert.match(worldMap, /id: 'journey-line-return'[\s\S]*?filter: \['==', \['get', 'kind'\], 'return'\][\s\S]*?'line-dasharray': \[4, 3\][\s\S]*?'line-opacity': 0\.78/)
  assert.match(worldMap, /id: 'journey-arrows'[\s\S]*?filter: \['!=', \['get', 'kind'\], 'return'\]/)
  assert.match(worldMap, /id: 'journey-arrows-return'[\s\S]*?filter: \['==', \['get', 'kind'\], 'return'\]/)
  assert.match(worldMap, /\['journey-line-return', 'line-color', colors\.journeyLine\]/)
  assert.match(worldMap, /\['journey-arrows-return', 'icon-color', colors\.journeyLine\]/)
  assert.match(worldMap, /journeyQuarterZoom/)

  // 3) JourneyPanel.tsx displays "+ return to <Place>" when simplified.returnSummary is present.
  const panel = await read('components/atlas/world/JourneyPanel.tsx')
  assert.match(panel, /simplified\.returnSummary/)
  assert.match(panel, /\+ return to \$\{simplified\.returnSummary\.toName\}/)
})

test('Wave 8 Fixes 1 & 2: multi-stop closing returns (Alexander -> Babylon, Egill -> Borg) and Rule 4b India pruning flow cleanly into map GeoJSON and sub-stop copy', () => {
  const AMPHIPOLIS = { id: 'a:amph', label: 'Amphipolis', name: 'Amphipolis', distinction: null, point: [23.85, 40.82], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['greece'] }
  const TYRE = { id: 'a:tyre', label: 'Tyre', name: 'Tyre', distinction: null, point: [35.2, 33.27], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['lebanon'] }
  const LIBYA = { id: 'a:libya', label: 'Libya', name: 'Libya', distinction: null, point: [21.58, 32.45], precision: 'approximate', kind: 'place', spatialRole: 'country', containerKeys: ['libya'] }
  const BABYLON = { id: 'a:babylon', label: 'Babylon', name: 'Babylon', distinction: null, point: [44.42, 32.54], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['iraq'] }
  const PASARGADAE = { id: 'a:pasargadae', label: 'Pasargadae', name: 'Pasargadae', distinction: null, point: [53.18, 30.2], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['iran'] }
  const BACTRA = { id: 'a:bactra', label: 'Bactra', name: 'Bactra', distinction: null, point: [66.9, 36.77], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['afghanistan'] }
  const INDIA = { id: 'a:india', label: 'India', name: 'India', distinction: null, point: [84.59, 25.56], precision: 'approximate', kind: 'place', spatialRole: 'country', containerKeys: ['india', 'wikidata:Q668'] }
  const INDUS = { id: 'a:indus', label: 'Indus', name: 'Indus', distinction: null, point: [72.65, 34.03], precision: 'approximate', kind: 'place', spatialRole: 'river', containerKeys: ['pakistan', 'wikidata:Q843'] }
  const HYDASPES = { id: 'a:hydaspes', label: 'Hydaspes', name: 'Hydaspes', distinction: null, point: [75.25, 33.53], precision: 'approximate', kind: 'place', spatialRole: 'river', containerKeys: ['india', 'wikidata:Q668'] }
  const ATHENS = { id: 'a:athens', label: 'Athens', name: 'Athens', distinction: null, point: [23.73, 37.97], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['greece'] }

  const makeStop = (num, place, itemCount = 1) => ({
    number: num,
    label: `Stop ${num} · ${place.name}`,
    itemIndices: Array.from({ length: itemCount }, (_, i) => num * 10 + i),
    reference: { corpusId: 'arrian', workId: 'arrian', editionId: '', start: `s${num}`, end: `s${num}`, displayAddress: `Book 7, Ch ${num}` },
    readItem: num,
    place,
    cluster: [],
    point: place.point,
    marker: place.id,
    presenceTier: 'present',
    relationRole: 'arrived-at',
  })

  const alexView = phanesJourney({
    source: { kind: 'entity', entityId: 'arrian-anabasis-of-alexander:person:alexander' },
    title: 'Alexander',
    hasVerifiedTravel: true,
    defaultShowLines: true,
    stops: [
      makeStop(1, AMPHIPOLIS),
      makeStop(2, TYRE),
      makeStop(3, LIBYA),
      makeStop(4, BABYLON),
      makeStop(5, PASARGADAE),
      makeStop(6, BACTRA),
      makeStop(7, INDIA), // shadowed bare country before Indus
      makeStop(8, INDUS),
      makeStop(9, HYDASPES), // inside India, folds onto Indus -> prunes bare India!
      makeStop(10, PASARGADAE, 5), // mid-return march diluting Babylon
      makeStop(11, BABYLON, 11), // sustained Book 7 closing stay at Babylon
      makeStop(12, ATHENS, 1), // lone 1-passage closing eulogy
    ],
    total: 12,
    itemCount: 12,
    presentStopCount: 12,
    mentionedStopCount: 0,
  })

  const simplified = simplifyJourneyGraph(alexView)
  assert.deepEqual(
    simplified.nodes.map((n) => n.anchorPlace.name),
    ['Amphipolis', 'Tyre', 'Libya', 'Babylon', 'Pasargadae', 'Bactra', 'Indus'],
  )
  assert.deepEqual(simplified.returnSummary, {
    fromPrimary: 7,
    toPrimary: 4,
    fromName: 'Indus',
    toName: 'Babylon',
  })
  const indiaAnn = simplified.annotationByStop.get(7)
  assert.equal(indiaAnn?.subReason, 'container')
  assert.equal(formatSimplifiedSubStopNote(indiaAnn, 'India'), 'In India (stop 7)')

  const map = journeyMapData(alexView, { showLines: true, mode: 'stops', graphMode: 'simplified' })
  const discs = journeyFeaturesAtZoom(map.markers, simplified.arrivalZoom)
  assert.equal(discs.length, 7)
  assert.equal(discs.some((d) => d.properties.placeName === 'India'), false)
  assert.equal(discs.some((d) => d.properties.placeName === 'Libya'), true)
  const arrLines = journeyFeaturesAtZoom(map.lines, simplified.arrivalZoom)
  const arrArrows = journeyFeaturesAtZoom(map.arrows, simplified.arrivalZoom)
  assert.equal(arrLines.filter((f) => f.properties.kind === 'forward').length, 6)
  assert.equal(arrLines.filter((f) => f.properties.kind === 'return').length, 1)
  assert.equal(arrArrows.filter((f) => f.properties.kind === 'return').length, 1)
  assert.equal(arrLines.find((f) => f.properties.kind === 'return')?.properties.name, 'Indus → Babylon')

  // Negative check: d'Artagnan ending at La Rochelle stays null with 0 return lines/arrows.
  const TARBES = { id: 'd:tarbes', label: 'Tarbes', name: 'Tarbes', distinction: null, point: [0.07, 43.23], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['france'] }
  const PARIS = { id: 'd:paris', label: 'Paris', name: 'Paris', distinction: null, point: [2.35, 48.86], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['france'] }
  const LONDON = { id: 'd:london', label: 'London', name: 'London', distinction: null, point: [-0.13, 51.51], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['england'] }
  const LA_ROCHELLE = { id: 'd:larochelle', label: 'La Rochelle', name: 'La Rochelle', distinction: null, point: [-1.15, 46.16], precision: 'exact', kind: 'place', spatialRole: 'site', containerKeys: ['france'] }
  const dartView = phanesJourney({
    source: { kind: 'entity', entityId: 'three-musketeers:person:d-artagnan' },
    title: 'd’Artagnan',
    hasVerifiedTravel: true,
    defaultShowLines: true,
    stops: [
      makeStop(1, TARBES),
      makeStop(2, PARIS),
      makeStop(3, LONDON),
      makeStop(4, PARIS, 3),
      makeStop(5, LA_ROCHELLE, 4),
    ],
    total: 5,
    itemCount: 5,
    presentStopCount: 5,
    mentionedStopCount: 0,
  })
  const dartSimplified = simplifyJourneyGraph(dartView)
  assert.equal(dartSimplified.returnSummary, null)
  const dartMap = journeyMapData(dartView, { showLines: true, mode: 'stops', graphMode: 'simplified' })
  assert.equal(journeyFeaturesAtZoom(dartMap.lines, dartSimplified.arrivalZoom).filter((f) => f.properties.kind === 'return').length, 0)
  assert.equal(journeyFeaturesAtZoom(dartMap.arrows, dartSimplified.arrivalZoom).filter((f) => f.properties.kind === 'return').length, 0)
})
