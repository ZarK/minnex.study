// The Notes place (src/components/notes/notes-home.ts and src/screens/NotesWorkspace.tsx):
// which notes a folder lists and in what order, what "Filter notes" matches, which of a note's
// links Read stacks and the position Reading steps to for each, when Show on map has something
// to show, how a note's origin is told, and the shape of the screen itself (one header row, no
// right panel, Write | Read, everything opened through the frame). Runs the TypeScript module
// directly under Node's type stripping, with extensionless relative imports resolved to .ts.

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
        // try the next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  NO_FOLDER_ID,
  NOTHING_ON_MAP_REASON,
  folderLabel,
  folderTree,
  hasTag,
  noteHasPlaceOnMap,
  noteMatchesFilter,
  notesCountLabel,
  originLines,
  readEntries,
  sameShelf,
  shelfFromRoute,
  shelfNotes,
  shelfRouteFields,
  shelfTitle,
  sortNotes,
  tagsInUse,
} = await import('../src/components/notes/notes-home.ts')

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

function folder(id, title, parentId = null, sortKey = '0001') {
  return { id, title, parentId, sortKey, archived: false, createdAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z' }
}

function note(id, title, fields = {}) {
  return {
    id, title, excerpt: '', collectionId: null, tags: [], pinned: false, archived: false, linkCount: 0,
    createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-01T10:00:00.000Z', ...fields,
  }
}

const FOLDERS = [
  folder('01F0GENESIS000000000000000', 'Genesis class'),
  folder('01F0WEEK2000000000000000000', 'Week 2', '01F0GENESIS000000000000000'),
  folder('01F0MUSKETEERS0000000000000', 'The Three Musketeers', null, '0002'),
]

const NOTES = [
  note('01N0EDEN00000000000000000A', 'Rivers of Eden', { collectionId: '01F0WEEK2000000000000000000', excerpt: 'Pishon, Gihon, Hiddekel and the Euphrates', tags: ['rivers'], linkCount: 4, updatedAt: '2026-10-09T08:00:00.000Z' }),
  note('01N0ABRAHAM0000000000000B', 'Abraham leaves Ur', { collectionId: '01F0GENESIS000000000000000', pinned: true, updatedAt: '2026-10-02T08:00:00.000Z' }),
  note('01N0MEUNG00000000000000C', 'Meung', { collectionId: '01F0MUSKETEERS0000000000000', excerpt: 'd’Artagnan meets the stranger at Meung', tags: ['Chapter 1'], createdAt: '2026-10-05T08:00:00.000Z', updatedAt: '2026-10-05T08:00:00.000Z' }),
  note('01N0LOOSE0000000000000000D', '', { excerpt: 'A thought about Tréville' }),
  note('01N0OLD000000000000000000E', 'Old list', { archived: true }),
]

test('a folder, No folder, Archived, and Highlights travel in the route and back', () => {
  const shelves = [
    { kind: 'all' },
    { kind: 'folder', folderId: '01F0GENESIS000000000000000' },
    { kind: 'no-folder' },
    { kind: 'archived' },
    { kind: 'highlights' },
  ]
  for (const shelf of shelves) assert.ok(sameShelf(shelfFromRoute(shelfRouteFields(shelf)), shelf), shelf.kind)
  assert.deepEqual(shelfRouteFields({ kind: 'no-folder' }), { folderId: NO_FOLDER_ID })
  assert.deepEqual(shelfRouteFields({ kind: 'all' }), {})
})

test('a folder lists its own notes and those of its smaller folders; archived notes only under Archived', () => {
  const ids = (shelf) => shelfNotes(NOTES, FOLDERS, shelf).map((item) => item.id)
  assert.deepEqual(ids({ kind: 'folder', folderId: '01F0GENESIS000000000000000' }), ['01N0EDEN00000000000000000A', '01N0ABRAHAM0000000000000B'])
  assert.deepEqual(ids({ kind: 'folder', folderId: '01F0WEEK2000000000000000000' }), ['01N0EDEN00000000000000000A'])
  assert.deepEqual(ids({ kind: 'no-folder' }), ['01N0LOOSE0000000000000000D'])
  assert.deepEqual(ids({ kind: 'archived' }), ['01N0OLD000000000000000000E'])
  assert.equal(ids({ kind: 'all' }).length, 4)
})

test('folders read as the reader named them, one level deep', () => {
  assert.equal(folderLabel(FOLDERS, '01F0WEEK2000000000000000000'), 'Genesis class / Week 2')
  assert.equal(folderLabel(FOLDERS, null), 'No folder')
  assert.equal(folderLabel(FOLDERS, '01F0GONE000000000000000000'), 'No folder', 'a removed folder')
  assert.deepEqual(folderTree(FOLDERS).map(({ depth, folder: item }) => [depth, item.title]), [[0, 'Genesis class'], [1, 'Week 2'], [0, 'The Three Musketeers']])
  assert.equal(shelfTitle({ kind: 'folder', folderId: '01F0MUSKETEERS0000000000000' }, FOLDERS), 'The Three Musketeers')
  assert.equal(shelfTitle({ kind: 'all' }, FOLDERS), 'All notes')
})

test('pinned notes float to the top in every order', () => {
  const active = NOTES.filter((item) => !item.archived)
  assert.deepEqual(sortNotes(active, 'updated').map((item) => item.title), ['Abraham leaves Ur', 'Rivers of Eden', 'Meung', ''])
  assert.deepEqual(sortNotes(active, 'created').map((item) => item.title)[0], 'Abraham leaves Ur')
  assert.deepEqual(sortNotes(active, 'title').map((item) => item.title), ['Abraham leaves Ur', 'Meung', 'Rivers of Eden', ''])
})

test('Filter notes matches titles, excerpts, and tags, every word, without minding accents', () => {
  const matching = (text) => NOTES.filter((item) => noteMatchesFilter(item, text)).map((item) => item.id)
  assert.deepEqual(matching('euphrates'), ['01N0EDEN00000000000000000A'], 'from the excerpt')
  assert.deepEqual(matching('rivers'), ['01N0EDEN00000000000000000A'], 'from the title and the tag')
  assert.deepEqual(matching('chapter 1'), ['01N0MEUNG00000000000000C'], 'from a tag')
  assert.deepEqual(matching('treville'), ['01N0LOOSE0000000000000000D'], 'accents folded')
  assert.deepEqual(matching('eden gihon'), ['01N0EDEN00000000000000000A'], 'every word')
  assert.equal(matching('').length, NOTES.length)
  assert.deepEqual(tagsInUse(NOTES), ['Chapter 1', 'rivers'])
  assert.equal(hasTag(NOTES[0], 'RIVERS'), true)
})

const GENESIS_2_14 = { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14' }
const GENESIS_2_10 = { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:GEN.2.10', end: 'bible:osis:GEN.2.10' }

function resolved(id, target, fields = {}) {
  return { id, form: 'inline', target, label: id, detail: '', availability: 'available', ...fields }
}

test('Read stacks passages and highlights in text order, each once, at the position Reading steps to', () => {
  const highlight = { id: '01H0HIGHLIGHT0000000000000', corpusId: 'bible', editionId: 'eng-web' }
  const links = [
    resolved('Genesis 2:14', GENESIS_2_14),
    resolved('Abraham', { kind: 'entity', entityId: 'tipnr:Abraham@Gen.11.26-1Pe' }, { entityKind: 'person' }),
    resolved('marked words', { kind: 'highlight', highlightId: highlight.id }, { highlight }),
    resolved('Genesis 2:14 again', GENESIS_2_14),
    resolved('a removed highlight', { kind: 'highlight', highlightId: '01H0GONE000000000000000000' }, { availability: 'unavailable' }),
    resolved('Genesis 2:10', GENESIS_2_10),
  ]
  // Reading's ordered source counts every passage and every resolved highlight, repeats
  // included (src/resources/source-references.ts): Genesis 2:10 is its fourth item.
  assert.deepEqual(readEntries(links).map((entry) => [entry.link.label, entry.item]), [
    ['Genesis 2:14', 1],
    ['marked words', 2],
    ['Genesis 2:10', 4],
  ])
})

test('Show on map needs a passage, a highlight, a place, or a map object', () => {
  assert.equal(noteHasPlaceOnMap([]), false)
  assert.equal(noteHasPlaceOnMap([{ target: { kind: 'entity', entityId: 'tipnr:Abraham@Gen.11.26-1Pe' }, entityKind: 'person' }]), false, 'a person alone has no place')
  assert.equal(noteHasPlaceOnMap([{ target: { kind: 'note', noteId: '01N0EDEN00000000000000000A' } }]), false)
  assert.equal(noteHasPlaceOnMap([{ target: { kind: 'entity', entityId: 'tipnr:Eden@Gen.2.8-Jol' }, entityKind: 'place' }]), true)
  assert.equal(noteHasPlaceOnMap([{ target: { kind: 'entity', entityId: 'tipnr:Eden@Gen.2.8-Jol' } }]), false, 'not before its kind is known')
  assert.equal(noteHasPlaceOnMap([{ target: GENESIS_2_14 }]), true)
  assert.equal(noteHasPlaceOnMap([{ target: { kind: 'feature', featureKind: 'city', featureId: 'settlement:alexandria', label: 'Alexandria', year: 117 } }]), true)
  assert.equal(NOTHING_ON_MAP_REASON, 'Nothing in this note has a place on the map yet')
})

test('Details tells where a note came from in plain words', () => {
  const day = (iso) => iso.slice(0, 10)
  assert.deepEqual(originLines({ kind: 'search', query: 'Eden', behavior: 'snapshot', capturedAt: '2026-10-09T08:00:00.000Z', resultCount: 1042 }, '2026-10-09T08:00:00.000Z', day), [
    'Saved from a search for “Eden” on 2026-10-09, when it found 1,042 results.',
  ])
  assert.deepEqual(originLines({ kind: 'context', surface: 'connections', capturedAt: '2026-10-08T08:00:00.000Z' }, '2026-10-08T08:00:00.000Z', day), ['Started from People & places on 2026-10-08.'])
  assert.deepEqual(originLines(null, '2026-10-01T10:00:00.000Z', day), ['Started on 2026-10-01.'])
})

test('the Notes screen keeps one header row, no right panel, and opens everything through the frame', async () => {
  const screen = await read('screens/NotesWorkspace.tsx')
  const place = await read('screens/places/NotesPlace.tsx')
  assert.match(place, /NotesWorkspace as NotesPlace/)
  assert.doesNotMatch(place, /legacy-adapters/)
  assert.match(screen, /WorkspaceProperties/)
  assert.doesNotMatch(screen, /eyebrow|Write what you notice|WorkspaceNavigation|secondaryContent/, 'no eyebrow, slogan, or rail shelves')
  assert.doesNotMatch(screen, /Note details|InspectorPanel/, 'no details inspector')
  assert.match(screen, /inspector=\{null\}/)
  assert.doesNotMatch(screen, /Start a note/, 'one New note')
  assert.doesNotMatch(screen, /'Collections?'|>Collections?</, 'folders are called folders')
  assert.match(screen, /Choose a note, or start one with New note\./)
  assert.match(screen, /Notes collect what you write and the passages, people and places you add from anywhere\./)
  assert.match(screen, /shell\.showOnMap\(noteSource/)
  assert.match(screen, /shell\.readSource\(noteSource/)
  assert.match(screen, /label: 'Write'[\s\S]*label: 'Read'/)
  assert.doesNotMatch(screen, /MapView|TimeView|ConnectionsView|LinkedMaterialView|NoteHighlightsView/, 'the retired note views are gone')
})

test('the retired note views and collected-link controls are gone', async () => {
  const projections = await read('components/notes/NoteProjections.tsx')
  for (const retired of ['MapView', 'TimeView', 'ConnectionsView', 'LinkedMaterialView', 'NoteHighlightsView', 'LinkedMaterialRow', 'in your text', 'Open in Reading']) {
    assert.doesNotMatch(projections, new RegExp(retired), retired)
  }
  const highlights = await read('components/notes/HighlightLibrary.tsx')
  assert.match(highlights, /AddToNoteButton/)
  assert.doesNotMatch(highlights, /New note from this|Link to another note|addNoteLink/)
  const editor = await read('components/notes/NoteEditor.tsx')
  assert.match(editor, /registerOpenNoteEditor\(/, 'the editor takes lines added from elsewhere')
  assert.doesNotMatch(editor, /insertLink:/, 'no insert-at-the-end entry point')
})

test('notesCountLabel keeps the Notes list counter consistent with an open unsaved draft row', () => {
  assert.equal(notesCountLabel(0, true), '1 draft')
  assert.equal(notesCountLabel(1, true), '1 note · 1 draft')
  assert.equal(notesCountLabel(3, true), '3 notes · 1 draft')
  assert.equal(notesCountLabel(0, false), '0 notes')
  assert.equal(notesCountLabel(1, false), '1 note')
  assert.equal(notesCountLabel(12, false), '12 notes')
})
