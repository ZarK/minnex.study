// Contract tests for the shell's routing decisions (src/screens/shell-routing.ts) and the
// search field's suggestion groups (src/components/layout/global-search-options.ts): what a
// rail item opens, when the back chip can step back in history, stepping through an ordered
// source, the per-device memory of each place's last route, stand-in titles, the search
// shortcut, and the grouping and limits of the search suggestions. Runs the TypeScript
// modules directly under Node's type stripping.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseAppRoute, serializeAppRoute, withOrigin, withoutOrigin } from '../src/screens/app-routes.ts'
import {
  NO_REMEMBERED_ROUTES,
  PLACE_TITLES,
  backAction,
  fallbackRouteTitle,
  isSearchShortcut,
  parseRememberedRoutes,
  placeHome,
  railRoute,
  rememberRoute,
  resolveItemIndex,
  serializeRememberedRoutes,
  stepTarget,
  withoutContext,
} from '../src/screens/shell-routing.ts'
import { GROUP_LIMIT, buildGlobalSearchGroups, flattenGlobalSearchGroups } from '../src/components/layout/global-search-options.ts'

const fromNote = { from: '#/note/n1', fromLabel: 'Rivers of Eden' }

// --- the rail ---------------------------------------------------------------------------

test('a route without context keeps the place and drops the way back and the source', () => {
  assert.deepEqual(
    withoutContext({ view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2.14', source: { kind: 'note', noteId: 'n1' }, item: 2, ...fromNote }),
    { view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2.14' },
  )
  assert.deepEqual(
    withoutContext({ view: 'atlas', year: 48, source: { kind: 'entity', entityId: 'p1' }, stop: 3, order: 'time', selection: 'realm:Q2277', atlasMode: 'list', ...fromNote }),
    { view: 'atlas', year: 48, atlasMode: 'list' },
  )
  assert.deepEqual(
    withoutContext({ view: 'atlas', year: 1627, reign: 'Q737533', reignOffice: 'Q18384454', selection: 'realm:territory:42', source: { kind: 'entity', entityId: 'musketeers:louis' }, from: '#/lineage/Q18384454?person=Q737533', fromLabel: 'Louis XIII · Monarchs of France' }),
    { view: 'atlas', year: 1627 },
    'Atlas withoutContext strips Reign Mode params alongside overlays and selection',
  )
  assert.deepEqual(withoutContext({ view: 'people', entityId: 'abraham', ...fromNote }), { view: 'people', entityId: 'abraham' })
  assert.deepEqual(withoutContext({ view: 'notes', noteId: 'n2', ...fromNote }), { view: 'notes', noteId: 'n2' })
})

test('clicking the Atlas rail item strips Reign Mode both from another place and when already in Reign Mode', () => {
  const reignRoute = { view: 'atlas', year: 1920, reign: 'Q154927', reignOffice: 'Q1294765', selection: 'realm:territory:99' }
  assert.deepEqual(railRoute('atlas', { view: 'lineage', lineageOffice: 'Q1294765' }, reignRoute), { view: 'atlas', year: 1920 })
  assert.deepEqual(railRoute('atlas', reignRoute, null), { view: 'atlas', year: 1920 })
})

test('a rail item opens the place’s last route without its context, or the bare place', () => {
  const current = { view: 'notes', noteId: 'n1' }
  assert.deepEqual(
    railRoute('reading', current, { view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2', source: { kind: 'search', query: 'Eden' }, item: 4, from: '#/search?q=Eden' }),
    { view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2' },
  )
  assert.deepEqual(railRoute('atlas', current, null), { view: 'atlas' })
  // A remembered route that belongs to another place is never replayed.
  assert.deepEqual(railRoute('atlas', current, { view: 'reading', corpusId: 'bible' }), { view: 'atlas' })
  assert.deepEqual(railRoute('people', current, { view: 'people', entityId: 'abraham', ...fromNote }), { view: 'people', entityId: 'abraham' })
})

test('the rail item of the place already open returns to its home', () => {
  assert.deepEqual(railRoute('people', { view: 'people', entityId: 'abraham' }, null), { view: 'people' })
  assert.deepEqual(railRoute('notes', { view: 'notes', noteId: 'n1', noteView: 'read' }, null), { view: 'notes' })
  assert.deepEqual(railRoute('library', { view: 'library', libraryTab: 'get' }, null), { view: 'library' })
  assert.deepEqual(
    railRoute('atlas', { view: 'atlas', year: -500, selection: 'city:Q5684', source: { kind: 'note', noteId: 'n1' } }, null),
    { view: 'atlas', year: -500 },
  )
  // Inside a book the Reading item goes Home, the list of every book; Home stays Home.
  assert.deepEqual(
    railRoute('reading', { view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2.14', source: { kind: 'note', noteId: 'n1' }, item: 2 }, null),
    { view: 'reading', readingHome: true },
  )
  assert.deepEqual(railRoute('reading', { view: 'reading', readingHome: true }, null), { view: 'reading', readingHome: true })
  assert.deepEqual(placeHome({ view: 'search', query: 'Eden' }), { view: 'search', query: 'Eden' })
})

// --- the way back -----------------------------------------------------------------------

test('the back chip steps back in history only when the previous entry is the origin', () => {
  assert.equal(backAction(undefined, '#/note/n1'), 'none')
  assert.equal(backAction('#/note/n1', '#/note/n1'), 'history-back')
  assert.equal(backAction('#/note/n1', undefined), 'open-origin')
  assert.equal(backAction('#/note/n1', '#/note/n2'), 'open-origin')
})

test('the origin key a pushed entry stores matches the origin its successor records', () => {
  // The router stores serializeAppRoute(withoutOrigin(current)) as the new entry's previous
  // key; withOrigin writes the same form into from=, so an origin opened with its own origin
  // still compares equal (origins never nest).
  const current = { view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2.14', source: { kind: 'note', noteId: 'n1' }, item: 2, ...fromNote }
  const opened = withOrigin({ view: 'people', entityId: 'abraham' }, current, 'Genesis 2:14')
  assert.equal(backAction(opened.from, serializeAppRoute(withoutOrigin(current))), 'history-back')
  assert.equal(opened.fromLabel, 'Genesis 2:14')
  assert.doesNotMatch(opened.from, /from=/)
})

// --- stepping ---------------------------------------------------------------------------

test('stepping stops at either end of the source', () => {
  assert.equal(stepTarget(1, 5, -1), null)
  assert.equal(stepTarget(1, 5, 1), 2)
  assert.equal(stepTarget(5, 5, 1), null)
  assert.equal(stepTarget(3, 5, -1), 2)
  assert.equal(stepTarget(1, 1, 1), null)
})

test('the current item is the named one, or found by its address', () => {
  const items = [
    { corpusId: 'bible', start: 'bible:osis:Gen.2.10' },
    { corpusId: 'bible', start: 'bible:osis:Gen.2.14' },
    { corpusId: 'odyssey', start: 'odyssey:cts:9.105' },
  ]
  assert.equal(resolveItemIndex(2, items), 2)
  assert.equal(resolveItemIndex(undefined, items, { corpusId: 'odyssey', address: 'odyssey:cts:9.105' }), 3)
  // An item number out of range falls back to the address; a passage outside the list has no position.
  assert.equal(resolveItemIndex(9, items, { corpusId: 'bible', address: 'bible:osis:Gen.2.14' }), 2)
  assert.equal(resolveItemIndex(undefined, items, { corpusId: 'bible', address: 'bible:osis:Exod.1.1' }), null)
  assert.equal(resolveItemIndex(undefined, items), null)
  assert.equal(resolveItemIndex(0, items), null)
})

// --- last routes ------------------------------------------------------------------------

test('each place’s last route survives storage, and unreadable storage is forgotten', () => {
  let store = rememberRoute(NO_REMEMBERED_ROUTES, 'reading', '#/reading?corpus=bible&at=bible%3Aosis%3AGen.2.14')
  store = rememberRoute(store, 'atlas', '#/atlas?year=48')
  assert.equal(rememberRoute(store, 'atlas', '#/atlas?year=48'), store, 'an unchanged route keeps the same record')
  const restored = parseRememberedRoutes(serializeRememberedRoutes(store))
  assert.deepEqual(restored, { place: 'atlas', routes: { reading: '#/reading?corpus=bible&at=bible%3Aosis%3AGen.2.14', atlas: '#/atlas?year=48' } })

  assert.deepEqual(parseRememberedRoutes(null), NO_REMEMBERED_ROUTES)
  assert.deepEqual(parseRememberedRoutes('not json'), NO_REMEMBERED_ROUTES)
  assert.deepEqual(parseRememberedRoutes('[1,2]'), { place: null, routes: {} })
  assert.deepEqual(
    parseRememberedRoutes(JSON.stringify({ place: 'lists', routes: { reading: 'https://example.com', graph: '#/graph', notes: '#/note/n1' } })),
    { place: null, routes: { notes: '#/note/n1' } },
  )
})

// --- titles -----------------------------------------------------------------------------

test('a route carries a readable stand-in title until its place names it', () => {
  const format = { passage: (address) => `passage ${address}`, year: (year) => `${year} CE` }
  assert.equal(fallbackRouteTitle({ view: 'reading', corpusId: 'bible', address: 'bible:osis:Gen.2.14' }, format), 'passage bible:osis:Gen.2.14')
  assert.equal(fallbackRouteTitle({ view: 'reading' }, format), 'Reading')
  assert.equal(fallbackRouteTitle({ view: 'atlas', year: 48 }, format), 'Map · 48 CE')
  assert.equal(fallbackRouteTitle({ view: 'atlas' }, format), 'Atlas')
  assert.equal(fallbackRouteTitle({ view: 'search', query: 'Eden' }, format), 'Search: Eden')
  assert.equal(fallbackRouteTitle({ view: 'notes', noteId: 'n1' }, format), 'Note')
  assert.equal(fallbackRouteTitle({ view: 'notes' }, format), 'Notes')
  assert.equal(fallbackRouteTitle({ view: 'people', entityId: 'abraham' }, format), 'People & places')
  assert.equal(fallbackRouteTitle({ view: 'library' }, format), PLACE_TITLES.library)
})

// --- the search shortcut ----------------------------------------------------------------

test('Ctrl/Cmd+K opens search anywhere; "/" only when the reader is not typing', () => {
  const none = { alt: false, ctrl: false, meta: false }
  assert.equal(isSearchShortcut('k', { ...none, ctrl: true }, false), true)
  assert.equal(isSearchShortcut('K', { ...none, meta: true }, true), true)
  assert.equal(isSearchShortcut('k', { ...none, ctrl: true, alt: true }, false), false)
  assert.equal(isSearchShortcut('k', none, false), false)
  assert.equal(isSearchShortcut('/', none, false), true)
  assert.equal(isSearchShortcut('/', none, true), false)
  assert.equal(isSearchShortcut('/', { ...none, ctrl: true }, false), false)
})

// --- search suggestions -----------------------------------------------------------------

function suggestion(group, target, label, detail = '') {
  return { group, target, label, detail, linkedNoteCount: 0 }
}

test('the search field groups passages, people and places, and notes, then all results', () => {
  const suggestions = [
    suggestion('passages', { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:Gen.2.14', end: 'bible:osis:Gen.2.14' }, 'Genesis 2:14', 'Bible'),
    suggestion('highlights', { kind: 'highlight', highlightId: 'h1' }, 'four rivers', 'Amber · Genesis 2:10'),
    suggestion('notes', { kind: 'note', noteId: 'n1' }, 'Rivers of Eden', 'Unfiled'),
  ]
  const groups = buildGlobalSearchGroups('  Genesis 2:14 ', suggestions)
  assert.deepEqual(groups.map((group) => group.id), ['passages', 'notes', 'all'])
  const [passage] = groups[0].options
  assert.equal(passage.label, 'Go to Genesis 2:14')
  assert.equal(passage.detail, 'Bible')
  assert.deepEqual(passage.ref, { kind: 'passage', corpusId: 'bible', start: 'bible:osis:Gen.2.14', end: 'bible:osis:Gen.2.14' })
  assert.deepEqual(groups[1].options[0].ref, { kind: 'note', noteId: 'n1' })
  assert.equal(groups.at(-1).heading, null)
  assert.deepEqual(groups.at(-1).options, [{ id: 'all', kind: 'search', label: 'See all results for “Genesis 2:14”', query: 'Genesis 2:14' }])
  // Highlights are reached through their notes and passages, not offered here.
  assert.ok(flattenGlobalSearchGroups(groups).every((option) => option.kind === 'search' || option.ref.kind !== 'highlight'))
})

test('people and places are capped at three, the closest names first', () => {
  const entity = (group, id, label) => suggestion(group, { kind: 'entity', entityId: id }, label, `Bible · first in ${id}`)
  const suggestions = [
    entity('people', 'p1', 'Abraham’s servant'),
    entity('people', 'p2', 'Sons of Abraham'),
    entity('people', 'p3', 'Abram'),
    entity('places', 'pl1', 'Abraham'),
    entity('more', 'g1', 'Abrahamites'),
  ]
  const [people] = buildGlobalSearchGroups('abraham', suggestions)
  assert.equal(people.id, 'people')
  assert.equal(people.heading, 'People & places')
  assert.equal(people.options.length, GROUP_LIMIT)
  assert.deepEqual(people.options.map((option) => option.label), ['Abraham', 'Abraham’s servant', 'Abrahamites'])
  assert.equal(people.options[0].detail, 'Bible · first in pl1')
})

test('notes are capped at three and an empty query offers nothing', () => {
  const notes = [1, 2, 3, 4, 5].map((index) => suggestion('notes', { kind: 'note', noteId: `n${index}` }, `Eden ${index}`))
  const groups = buildGlobalSearchGroups('Eden', notes)
  assert.deepEqual(groups.map((group) => group.id), ['notes', 'all'])
  assert.equal(groups[0].options.length, GROUP_LIMIT)
  assert.deepEqual(buildGlobalSearchGroups('   ', notes), [])
  assert.deepEqual(flattenGlobalSearchGroups(groups).map((option) => option.id), ['note:n1', 'note:n2', 'note:n3', 'all'])
})

// --- the frame's structure --------------------------------------------------------------

test('the rail lists exactly the five places, then Library and Settings in its footer', async () => {
  const { LIBRARY_NAVIGATION_ITEM, PRIMARY_NAVIGATION_ITEMS, SETTINGS_NAVIGATION_ITEM } = await import('../src/screens/navigation.ts')
  assert.deepEqual(
    PRIMARY_NAVIGATION_ITEMS.map((item) => [item.identifier, item.label, item.shortLabel]),
    [['reading', 'Reading', 'Reading'], ['atlas', 'Atlas', 'Atlas'], ['people', 'People & places', 'People'], ['lineage', 'Lineage', 'Lineage'], ['notes', 'Notes', 'Notes']],
  )
  assert.equal(LIBRARY_NAVIGATION_ITEM.identifier, 'library')
  assert.equal(SETTINGS_NAVIGATION_ITEM.identifier, 'settings')
  assert.equal(SETTINGS_NAVIGATION_ITEM.label, 'Settings')
  for (const item of PRIMARY_NAVIGATION_ITEMS) assert.equal(PLACE_TITLES[item.identifier], item.label)
  assert.equal(PLACE_TITLES.settings, 'Settings')
  assert.equal(PLACE_TITLES.setup, 'Welcome')
})

test('settings and setup routes round-trip and rail navigation returns settings to its default tab', () => {
  assert.equal(serializeAppRoute({ view: 'settings' }), '#/settings')
  assert.deepEqual(parseAppRoute('#/settings'), { view: 'settings' })
  assert.equal(serializeAppRoute({ view: 'settings', settingsTab: 'storage' }), '#/settings')
  assert.deepEqual(parseAppRoute('#/settings?tab=storage'), { view: 'settings' })
  for (const tab of ['appearance', 'updates', 'devices', 'privacy', 'about']) {
    const hash = serializeAppRoute({ view: 'settings', settingsTab: tab })
    assert.equal(hash, `#/settings?tab=${tab}`)
    assert.deepEqual(parseAppRoute(hash), { view: 'settings', settingsTab: tab })
  }
  assert.deepEqual(parseAppRoute('#/settings?tab=unknown'), { view: 'settings' })

  assert.equal(serializeAppRoute({ view: 'setup' }), '#/setup')
  assert.deepEqual(parseAppRoute('#/setup'), { view: 'setup' })

  assert.deepEqual(railRoute('settings', { view: 'atlas' }, { view: 'settings', settingsTab: 'privacy', ...fromNote }), {
    view: 'settings',
    settingsTab: 'privacy',
  })
  assert.deepEqual(railRoute('settings', { view: 'settings', settingsTab: 'privacy' }, null), { view: 'settings' })
  assert.deepEqual(placeHome({ view: 'settings', settingsTab: 'about' }), { view: 'settings' })
  assert.deepEqual(placeHome({ view: 'setup' }), { view: 'setup' })
})

test('the frame keeps its retired pieces retired and routes Settings to #/settings', async () => {
  const { readFile } = await import('node:fs/promises')
  const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const shell = await read('components/layout/ApplicationShell.tsx')
  const rail = await read('components/layout/WorkspaceNavigation.tsx')
  const phone = await read('components/layout/PhoneNavigation.tsx')
  const notePane = await read('components/notes/NotePane.tsx')
  const header = await read('components/layout/WorkspaceHeader.tsx')
  for (const source of [shell, rail]) {
    assert.doesNotMatch(source, /Local only/, 'no permanent "Local only" badge')
    assert.doesNotMatch(source, /href="\/"/, 'the name of the application never reloads the page')
    assert.doesNotMatch(source, /Bars3Icon/, 'no hamburger drawer')
  }
  assert.doesNotMatch(rail, /<SettingsPopover/, 'desktop rail navigates to #/settings instead of opening SettingsPopover')
  assert.match(rail, /shell\.navigate\('settings'\)/)
  assert.match(phone, /shell\.navigate\('settings'\)/)
  assert.doesNotMatch(shell, /Resource details/, 'panels are named by their subject')
  assert.doesNotMatch(notePane, /fixed right-4|Find it under Linked material/, 'no floating Note button, no linked-material hint')
  // The eyebrow is accepted for old callers but never rendered.
  assert.doesNotMatch(header, /\{eyebrow\}/)
})
