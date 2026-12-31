// Contract tests for the hash-route helpers (src/screens/app-routes.ts): every place's
// essential location must round-trip through serialize → parse, origins must never nest,
// earlier links must land somewhere real (or drop what no longer exists), and malformed
// URLs must degrade to honest fallbacks instead of invented state. Runs the TypeScript
// module directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addressDisplayLabel,
  isContinuousRouteChange,
  originOf,
  parseAppRoute,
  parseSource,
  routesEqual,
  serializeAppRoute,
  serializeSource,
  withOrigin,
  withoutOrigin,
} from '../src/screens/app-routes.ts'
import { formatOriginLabel } from '../src/components/study/address-display.ts'

function roundTrip(route) {
  const hash = serializeAppRoute(route)
  assert.deepEqual(parseAppRoute(hash), route, hash)
  return hash
}

test('bare place routes round-trip', () => {
  for (const view of ['reading', 'atlas', 'people', 'lineage', 'notes', 'search', 'library']) {
    const hash = roundTrip({ view })
    assert.equal(hash, `#/${view}`)
  }
})

test('reading routes carry the selected verse, a book-only route, and a range', () => {
  assert.equal(roundTrip({ view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.2.14' }), '#/reading?corpus=bible&at=bible%3Aosis%3AGEN.2.14')
  roundTrip({ view: 'reading', corpusId: 'three-musketeers' })
  roundTrip({ view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.2.10', endAddress: 'bible:osis:GEN.2.14' })
  // Read on one edition in the Library asks for that edition with the book.
  assert.equal(roundTrip({ view: 'reading', corpusId: 'bible', edition: 'ebible-swef' }), '#/reading?corpus=bible&edition=ebible-swef')
  roundTrip({ view: 'reading', corpusId: 'odyssey', address: 'odyssey:cts:1.1', edition: 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng4' })
  // An edition means nothing without its book.
  assert.deepEqual(parseAppRoute('#/reading?edition=ebible-swef'), { view: 'reading' })
  assert.equal(serializeAppRoute({ view: 'reading', edition: 'ebible-swef' }), '#/reading')
  // An end equal to the start is not a range.
  assert.deepEqual(parseAppRoute('#/reading?corpus=bible&at=a&end=a'), { view: 'reading', corpusId: 'bible', address: 'a' })
})

test('reading through an ordered source keeps the source and the position', () => {
  const route = { view: 'reading', corpusId: 'bible', address: 'bible:osis:DAN.10.4', source: { kind: 'note', noteId: 'n1' }, item: 2 }
  const hash = roundTrip(route)
  assert.match(hash, /in=note%3An1&item=2/)
  roundTrip({ view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.11.31', source: { kind: 'entity', entityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe' }, item: 1 })
  roundTrip({ view: 'reading', corpusId: 'bible', address: 'bible:osis:JOS.10.1', source: { kind: 'search', query: 'Jerusalem' }, item: 1 })
  // A position without a source names nothing.
  assert.deepEqual(parseAppRoute('#/reading?corpus=bible&at=x&item=3'), { view: 'reading', corpusId: 'bible', address: 'x' })
})

test('sources serialize unambiguously, including addresses and ids with colons', () => {
  const sources = [
    { kind: 'note', noteId: '01JABC' },
    { kind: 'folder', folderId: 'f1' },
    { kind: 'search', query: 'river: of life' },
    { kind: 'entity', entityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe' },
    { kind: 'passage', corpusId: 'bible', address: 'bible:osis:GEN.2' },
  ]
  for (const source of sources) assert.deepEqual(parseSource(serializeSource(source)), source)
  assert.deepEqual(parseSource('person:x:y'), { kind: 'entity', entityId: 'x:y' })
  for (const bad of ['', 'note', 'note:', 'passage:bible', 'passage:bible:', 'unknown:x', ':x']) assert.equal(parseSource(bad), undefined, bad)
})

test('atlas routes carry year, selection, a shown source with order and stop, and list mode', () => {
  roundTrip({ view: 'atlas', year: -1445 })
  roundTrip({ view: 'atlas', year: 48, selection: 'realm:Q2277' })
  roundTrip({ view: 'atlas', year: 1627, source: { kind: 'note', noteId: 'n1' }, order: 'time', stop: 3 })
  roundTrip({ view: 'atlas', source: { kind: 'entity', entityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe' }, stop: 1 })
  roundTrip({ view: 'atlas', year: 48, atlasMode: 'list' })
  roundTrip({ view: 'atlas', year: 2026, grain: 'day', offsetMs: 86400000 })
  // Order and stop only mean something beside a source.
  assert.deepEqual(parseAppRoute('#/atlas?order=time&stop=2'), { view: 'atlas' })
  // Source order is the default and is not written.
  assert.equal(serializeAppRoute({ view: 'atlas', source: { kind: 'note', noteId: 'n' }, order: 'source' }), '#/atlas?show=note%3An')
  // The name a selection was chosen by rides with it, and only with it.
  roundTrip({ view: 'atlas', year: 1600, selection: 'city:settlement:reba:0aa46280021ae0dc02fc', selectionName: 'Edo' })
  roundTrip({ view: 'atlas', year: -199, selection: 'city:settlement:reba:3021c5a5f5b0384e5dc0', selectionName: 'Chang\'an' })
  assert.equal(serializeAppRoute({ view: 'atlas', year: 1600, selectionName: 'Edo' }), '#/atlas?year=1600')
  assert.deepEqual(parseAppRoute('#/atlas?year=1600&as=Edo'), { view: 'atlas', year: 1600 })
  assert.deepEqual(parseAppRoute('#/atlas?sel=city%3Asettlement%3Arome&as=%20%20'), { view: 'atlas', selection: 'city:settlement:rome' })
})

test('the Library’s Show on atlas asks for a layer; only layers the atlas has are kept', () => {
  assert.equal(roundTrip({ view: 'atlas', layer: 'settlements' }), '#/atlas?layer=settlements')
  roundTrip({ view: 'atlas', year: 200, layer: 'map-art' })
  roundTrip(withOrigin({ view: 'atlas', layer: 'biomes' }, { view: 'library' }, 'Library'))
  assert.deepEqual(parseAppRoute('#/atlas?layer=everything'), { view: 'atlas' })
  assert.deepEqual(parseAppRoute('#/atlas?layer='), { view: 'atlas' })
})

test('people routes: home, a page, and its connections view with a selected node', () => {
  roundTrip({ view: 'people' })
  assert.equal(roundTrip({ view: 'people', entityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe' }), '#/people/bible%3Atipnr%3AAbraham%40Gen.11.26-1Pe')
  roundTrip({ view: 'people', entityId: 'x', peopleView: 'connections', selection: 'y' })
  assert.equal(parseAppRoute('#/people/x/elsewhere'), null)
  // The Library's Open on a book's people and places opens the home on that book.
  assert.equal(roundTrip({ view: 'people', book: 'odyssey' }), '#/people?book=odyssey')
  roundTrip(withOrigin({ view: 'people', book: 'bible' }, { view: 'library' }, 'Library'))
  // A person's page has no book filter.
  assert.equal(serializeAppRoute({ view: 'people', entityId: 'x', book: 'bible' }), '#/people/x')
})

test('notes routes: home, a folder, a shelf, a note and its read view', () => {
  roundTrip({ view: 'notes' })
  roundTrip({ view: 'notes', folderId: 'f1' })
  roundTrip({ view: 'notes', shelf: 'highlights' })
  roundTrip({ view: 'notes', shelf: 'archived' })
  assert.equal(roundTrip({ view: 'notes', noteId: 'n1' }), '#/note/n1')
  assert.equal(roundTrip({ view: 'notes', noteId: 'n1', noteView: 'read' }), '#/note/n1?view=read')
})

test('search and library routes', () => {
  roundTrip({ view: 'search', query: 'Eden' })
  roundTrip({ view: 'search', query: 'Eden', kind: 'passages', book: 'Genesis' })
  roundTrip({ view: 'search', query: 'Inca', kind: 'map' })
  roundTrip({ view: 'library', libraryTab: 'get' })
  roundTrip({ view: 'library', libraryItem: 'lineage' })
  assert.deepEqual(parseAppRoute('#/search?kind=bogus'), { view: 'search' })
})

test('origins: written once, never nested, and dropped when malformed', () => {
  const note = { view: 'notes', noteId: 'n1' }
  const reading = withOrigin({ view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.2.14' }, note, 'Rivers of Eden')
  roundTrip(reading)
  assert.deepEqual(originOf(reading), note)
  // An origin that itself came from somewhere does not carry that further back.
  const atlas = withOrigin({ view: 'atlas', year: 48 }, reading, 'Genesis 2:14')
  assert.deepEqual(originOf(atlas), { view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.2.14' })
  assert.deepEqual(withoutOrigin(atlas), { view: 'atlas', year: 48 })
  assert.deepEqual(parseAppRoute('#/atlas?year=1&from=https%3A%2F%2Fexample.com'), { view: 'atlas', year: 1 })
  assert.deepEqual(parseAppRoute('#/atlas?year=1&from=%23%2Fnowhere'), { view: 'atlas', year: 1 })
  roundTrip(withOrigin({ view: 'people', entityId: 'e' }, { view: 'atlas', selection: 'place:p', year: 3 }, 'Map'))
  // Every place can be opened from elsewhere, including the search page and the homes.
  for (const target of [{ view: 'search', query: 'Eden' }, { view: 'people' }, { view: 'notes' }, { view: 'notes', folderId: 'f' }, { view: 'library' }, { view: 'library', libraryTab: 'get' }]) {
    roundTrip(withOrigin(target, { view: 'reading', corpusId: 'bible', address: 'bible:osis:GEN.2.14' }, 'Genesis 2:14'))
  }
})

test('earlier links land on the current model', () => {
  assert.deepEqual(parseAppRoute('#/graph'), { view: 'people' })
  assert.deepEqual(parseAppRoute('#/graph?node=bible%3Atipnr%3AAbraham&corpus=bible&at=x'), { view: 'people', entityId: 'bible:tipnr:Abraham' })
  assert.deepEqual(parseAppRoute('#/graph?corpus=bible&at=bible%3Aosis%3AGEN.2'), { view: 'people' })
  assert.deepEqual(parseAppRoute('#/lists'), { view: 'notes' })
  assert.deepEqual(parseAppRoute('#/list/abc'), { view: 'notes', legacyListId: 'abc' })
  roundTrip({ view: 'notes', legacyListId: 'abc' })
  // Retired note views open the text.
  for (const view of ['linked', 'map', 'time', 'connections', 'highlights', 'write']) assert.deepEqual(parseAppRoute(`#/note/n1?view=${view}`), { view: 'notes', noteId: 'n1' })
  // Authored journeys and Study List origins are dropped from reading links.
  assert.deepEqual(parseAppRoute('#/reading?corpus=bible&at=bible%3Aosis%3AACT.13.1&journey=paul-first-journey&stop=1&list=l1'), { view: 'reading', corpusId: 'bible', address: 'bible:osis:ACT.13.1' })
  // Atlas: journeys are dropped; a note, an entity, or a passage over the map become sources.
  assert.deepEqual(parseAppRoute('#/atlas?year=47&journey=paul-first-journey'), { view: 'atlas', year: 47 })
  assert.deepEqual(parseAppRoute('#/atlas?list=note%3An1'), { view: 'atlas', source: { kind: 'note', noteId: 'n1' } })
  assert.deepEqual(parseAppRoute('#/atlas?list=study-list-1'), { view: 'atlas' })
  assert.deepEqual(parseAppRoute('#/atlas?year=-1849&entity=bible%3Atipnr%3AAbraham'), { view: 'atlas', year: -1849, source: { kind: 'entity', entityId: 'bible:tipnr:Abraham' } })
  assert.deepEqual(parseAppRoute('#/atlas?corpus=bible&at=bible%3Aosis%3AGEN.2'), { view: 'atlas', source: { kind: 'passage', corpusId: 'bible', address: 'bible:osis:GEN.2' } })
})

test('unknown and malformed routes return null or drop the bad part', () => {
  assert.equal(parseAppRoute(''), null)
  assert.equal(parseAppRoute('#/'), null)
  assert.equal(parseAppRoute('#/nowhere'), null)
  assert.equal(parseAppRoute('#/reading/extra'), null)
  assert.deepEqual(parseAppRoute('#/atlas?year=abc&stop=-1'), { view: 'atlas' })
})

test('continuous changes: year scrubs and query keystrokes only', () => {
  assert.equal(isContinuousRouteChange({ view: 'atlas', year: 1 }, { view: 'atlas', year: 2 }), true)
  assert.equal(isContinuousRouteChange({ view: 'atlas', year: 1 }, { view: 'atlas', year: 1, selection: 'realm:Q1' }), false)
  assert.equal(isContinuousRouteChange({ view: 'search', query: 'a' }, { view: 'search', query: 'ab' }), true)
  assert.equal(isContinuousRouteChange({ view: 'reading' }, { view: 'atlas' }), false)
  assert.equal(routesEqual({ view: 'atlas', year: 1 }, { view: 'atlas', year: 1 }), true)
})

test('address display labels fall back to the address tail', () => {
  assert.equal(addressDisplayLabel('bible:osis:John.3.16'), 'John.3.16')
  assert.equal(addressDisplayLabel('plain'), 'plain')
})

test('bare OSIS addresses in back-chip origin labels format to human book/chapter/verse labels', () => {
  assert.equal(formatOriginLabel('bible:osis:MRK.1.9'), 'Mark 1:9')
  assert.equal(formatOriginLabel('bible:osis:MRK.1'), 'Mark 1')
  assert.equal(formatOriginLabel('bible:osis:MRK'), 'Mark')
  assert.equal(formatOriginLabel('MRK.1.9'), 'Mark 1:9')
  assert.equal(formatOriginLabel('bible:osis:John.3.16'), 'John 3:16')
  assert.equal(formatOriginLabel('bible:osis:1KI.20.30'), '1 Kings 20:30')
  assert.equal(formatOriginLabel('bible:osis:MRK.1.9–bible:osis:MRK.1.11'), 'Mark 1:9–11')
  // Human titles and non-address names remain untouched.
  assert.equal(formatOriginLabel('Mark 1:9'), 'Mark 1:9')
  assert.equal(formatOriginLabel('Rivers of Eden'), 'Rivers of Eden')
  assert.equal(formatOriginLabel('Dan'), 'Dan')
  assert.equal(formatOriginLabel('Job'), 'Job')
  assert.equal(formatOriginLabel('Map · 30 CE'), 'Map · 30 CE')

  const reading = { view: 'reading', corpusId: 'bible', address: 'bible:osis:MRK.1.9' }
  const atlas = withOrigin({ view: 'atlas', source: { kind: 'entity', entityId: 'bible:tipnr:Jesus@Isa.7.14-Rev' } }, reading, 'bible:osis:MRK.1.9')
  assert.equal(atlas.fromLabel, 'Mark 1:9')
  assert.equal(roundTrip(atlas).includes('fl=Mark+1%3A9'), true)

  // Parsing an external/cold URL that carries a raw OSIS `fl` also normalizes it immediately.
  const parsed = parseAppRoute('#/atlas?show=entity%3Abible%3Atipnr%3AJesus%40Isa.7.14-Rev&from=%23%2Freading%3Fcorpus%3Dbible%26at%3Dbible%253Aosis%253AMRK.1.9&fl=bible%3Aosis%3AMRK.1.9')
  assert.equal(parsed?.fromLabel, 'Mark 1:9')
})

test('Reading home is its own route, and a book route never carries it', () => {
  assert.equal(serializeAppRoute({ view: 'reading', readingHome: true }), '#/reading?home=1')
  assert.deepEqual(parseAppRoute('#/reading?home=1'), { view: 'reading', readingHome: true })
  assert.deepEqual(parseAppRoute('#/reading?home=1&corpus=bible'), { view: 'reading', corpusId: 'bible' })
  assert.equal(serializeAppRoute({ view: 'reading', readingHome: true, corpusId: 'bible' }), '#/reading?corpus=bible')
})

test('lineage routes carry view=family on an office without losing office or person context', () => {
  const familyTab = {
    view: 'lineage',
    lineageOffice: 'Q18384454',
    lineageView: 'family',
    lineagePerson: 'Q737533',
    from: '#/atlas?year=1614',
    fromLabel: 'Kingdom of France',
  }
  const hash = roundTrip(familyTab)
  assert.match(hash, /^#\/lineage\/Q18384454\?view=family&person=Q737533&from=/)
  // Succession is the default view and is omitted from the query string.
  assert.equal(serializeAppRoute({ view: 'lineage', lineageOffice: 'Q1294765', lineageView: 'succession', lineagePerson: 'Q154927' }), '#/lineage/Q1294765?person=Q154927')
  // Unknown view values degrade to the default succession view.
  assert.deepEqual(parseAppRoute('#/lineage/Q1294765?view=bogus&person=Q154927'), { view: 'lineage', lineageOffice: 'Q1294765', lineagePerson: 'Q154927' })
})

test('atlas Reign Mode routes round-trip reign, office, year, selection, and optional book source overlay', () => {
  const reignOnly = { view: 'atlas', year: 1627, selection: 'realm:territory:42', reign: 'Q737533', reignOffice: 'Q18384454' }
  const reignHash = roundTrip(reignOnly)
  assert.equal(reignHash, '#/atlas?year=1627&sel=realm%3Aterritory%3A42&reign=Q737533&office=Q18384454')

  // Books overlay (`show=entity:...`) coexists with Reign Mode (`reign=` + `office=`).
  const withBooks = {
    view: 'atlas',
    year: 1627,
    source: { kind: 'entity', entityId: 'three-musketeers:person:louis-xiii' },
    selection: 'realm:territory:42',
    reign: 'Q737533',
    reignOffice: 'Q18384454',
    from: '#/lineage/Q18384454?person=Q737533',
    fromLabel: 'Louis XIII · Monarchs of France',
  }
  roundTrip(withBooks)

  // `office=` has no meaning without `reign=`.
  assert.equal(serializeAppRoute({ view: 'atlas', year: 1627, reignOffice: 'Q18384454' }), '#/atlas?year=1627')
  assert.deepEqual(parseAppRoute('#/atlas?year=1627&office=Q18384454'), { view: 'atlas', year: 1627 })
  assert.deepEqual(parseAppRoute('#/atlas?year=1627&reign=%20%20&office=Q18384454'), { view: 'atlas', year: 1627 })

  // Scrubbing year within a reign is continuous; stepping to another monarch pushes history.
  assert.equal(isContinuousRouteChange(reignOnly, { ...reignOnly, year: 1635 }), true)
  assert.equal(isContinuousRouteChange(reignOnly, { ...reignOnly, reign: 'Q7742', year: 1660 }), false)
})
