import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LibraryStore } from '../server/library-store.mjs'
import { isUlid, ulid } from '../server/ulid.mjs'

test('initialize creates the library root, its managed subdirectories, and a default library.json', async (context) => {
  const root = await temporaryDirectory(context)
  const libraryRoot = join(root, 'library')
  const store = new LibraryStore(libraryRoot)
  await store.initialize()

  const rootStatus = await stat(libraryRoot)
  assert.equal(rootStatus.isDirectory(), true)
  for (const name of ['lists', 'notes', 'attachments', 'maps', '.trash']) {
    const status = await stat(join(libraryRoot, name))
    assert.equal(status.isDirectory(), true, `${name} should be a managed directory`)
  }

  const library = await store.readLibrary()
  assert.equal(library.format, 'memex-study-library')
  assert.equal(library.version, 1)
  assert.equal(isUlid(library.id), true)
  assert.equal(library.displayName, 'My Library')
  assert.deepEqual(library.preferences, { readingState: null })
  assert.deepEqual(library.installedResourceRequirements, [])
  assert.deepEqual(library.lists, [])
  assert.deepEqual(library.savedViews, [])

  // Re-running initialize on an already-populated root must not overwrite the existing
  // library.json (it only fills in what is missing).
  await store.updateLibrary((current) => ({ ...current, displayName: 'Renamed' }))
  await store.initialize()
  assert.equal((await store.readLibrary()).displayName, 'Renamed')
})

test('saveReadingState round-trips through a fresh LibraryStore instance and rejects invalid shapes', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const state = {
    corpusId: 'bible',
    editions: ['web-updated', 'american-standard'],
    address: 'bible:osis:GEN.1.1',
    baseEdition: 'web-updated',
    selection: { anchor: 'bible:osis:GEN.1.1', focus: 'bible:osis:GEN.1.3' },
    scrollSync: true,
    readingMode: 'continuous',
    inspector: { tab: 'note', noteId: null },
  }
  const result = await store.saveReadingState(state)
  assert.deepEqual(result, { ok: true })

  // Simulate a restart: a brand-new instance over the same root must read back the same state.
  const restarted = new LibraryStore(root)
  const restored = await restarted.getReadingState()
  assert.deepEqual(restored, state)

  const invalid = await restarted.saveReadingState({ ...state, readingMode: 'scroll' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid-shape')

  // The rejected save must not have clobbered the previously persisted valid state.
  assert.deepEqual(await restarted.getReadingState(), state)

  const nullState = await store.saveReadingState({
    corpusId: null,
    editions: [],
    address: null,
    baseEdition: null,
    selection: null,
    scrollSync: false,
    readingMode: 'paged',
    inspector: { tab: 'provenance', noteId: null },
  })
  assert.equal(nullState.ok, true)
})

test('getAtlasViewState is absent by default, and saveAtlasViewState round-trips through a fresh LibraryStore instance without disturbing other preferences', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  // Absent by default (mirrors atlasPreferences), not force-populated at initialize() like
  // readingState's null.
  assert.equal(await store.getAtlasViewState(), null)
  assert.equal('atlasViewState' in (await store.readLibrary()).preferences, false)

  // Set a reading state first, so the round-trip below can prove atlasViewState is stored
  // alongside it (under the same preferences object) without clobbering it.
  const readingState = {
    corpusId: 'bible',
    editions: ['web-updated'],
    address: 'bible:osis:GEN.1.1',
    baseEdition: 'web-updated',
    selection: null,
    scrollSync: false,
    readingMode: 'continuous',
    inspector: { tab: 'note', noteId: null },
  }
  await store.saveReadingState(readingState)

  const state = {
    layerVisibility: { ocean: true, land: true, 'live-ohm': false },
    timeWindow: { startYear: -1200, endYear: 100 },
    routeId: 'odysseus-wanderings',
    layerOpacity: { territories: 0.72, 'nasa-croplands-2000': 0.55 },
    backgroundMaps: {
      foundationId: 'nasa-blue-marble-relief',
      terrainEnabled: true,
      terrainExaggeration: 0.85,
      environmentVisibility: { 'nasa-croplands-2000': true },
      sourceDates: { 'nasa-merra2-temperature': '2023-07-01' },
      comparison: { sourceId: 'nasa-blue-marble', mode: 'swipe', position: 0.5 },
    },
  }
  const result = await store.saveAtlasViewState(state)
  assert.deepEqual(result, { ok: true })

  // Simulate a restart: a brand-new instance over the same root reads back the same state, and
  // the earlier reading state survived the atlasViewState write untouched.
  const restarted = new LibraryStore(root)
  assert.deepEqual(await restarted.getAtlasViewState(), state)
  assert.deepEqual(await restarted.getReadingState(), readingState)

  const routeFreeState = { layerVisibility: {}, timeWindow: null }
  const routeFreeResult = await restarted.saveAtlasViewState(routeFreeState)
  assert.equal(routeFreeResult.ok, true)
  assert.deepEqual(await restarted.getAtlasViewState(), routeFreeState)

  const nullRouteState = { ...routeFreeState, routeId: null }
  assert.equal((await restarted.saveAtlasViewState(nullRouteState)).ok, true)
  assert.deepEqual(await restarted.getAtlasViewState(), nullRouteState)
})

test('atlas layer presets are absent by default, round-trip, and reject invalid shapes', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  assert.equal(await store.getAtlasLayerPresets(), null)

  const presets = [{
    id: 'user-1',
    label: 'My bronze age view',
    state: {
      visibility: { landuse: true, territories: false },
      strengths: { territories: 0.6, landuse: 0.4 },
      blends: { territories: 'soft-light', landuse: 'tint' },
      contextEnabled: false,
      terrainOn: true,
      satelliteOn: false,
    },
  }]
  assert.equal((await store.saveAtlasLayerPresets(presets)).ok, true)
  const restarted = new LibraryStore(root)
  assert.deepEqual(await restarted.getAtlasLayerPresets(), presets)

  // An unknown blend, a built-in flag, an over-long name, and a non-list all refuse
  // before disk is touched — the stored presets stay exactly as saved.
  const badBlend = { ...presets[0], state: { ...presets[0].state, blends: { territories: 'screen' } } }
  assert.equal((await store.saveAtlasLayerPresets([badBlend])).ok, false)
  const builtInFlag = { ...presets[0], builtIn: true }
  assert.equal((await store.saveAtlasLayerPresets([builtInFlag])).ok, false)
  const longName = { ...presets[0], label: 'x'.repeat(61) }
  assert.equal((await store.saveAtlasLayerPresets([longName])).ok, false)
  assert.equal((await store.saveAtlasLayerPresets({ not: 'a list' })).ok, false)
  assert.equal((await store.saveAtlasLayerPresets(Array.from({ length: 25 }, (_, index) => ({ ...presets[0], id: `user-${index}` })))).ok, false)
  assert.deepEqual(await store.getAtlasLayerPresets(), presets)
})

test('saveAtlasViewState rejects an invalid shape and never clobbers the previously persisted valid state', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const valid = { layerVisibility: { ocean: true }, timeWindow: { startYear: 0, endYear: 10 }, routeId: null }
  assert.equal((await store.saveAtlasViewState(valid)).ok, true)

  // layerVisibility must be an object of booleans, never a non-boolean value.
  const nonBooleanVisibility = await store.saveAtlasViewState({ ...valid, layerVisibility: { ocean: 'yes' } })
  assert.equal(nonBooleanVisibility.ok, false)
  assert.equal(nonBooleanVisibility.code, 'invalid-shape')

  const invalidOpacity = await store.saveAtlasViewState({ ...valid, layerOpacity: { territories: 1.2 } })
  assert.equal(invalidOpacity.ok, false)
  assert.equal(invalidOpacity.code, 'invalid-shape')

  // A reversed time window (startYear after endYear) is rejected.
  const reversedWindow = await store.saveAtlasViewState({ ...valid, timeWindow: { startYear: 100, endYear: -100 } })
  assert.equal(reversedWindow.ok, false)
  assert.equal(reversedWindow.code, 'invalid-shape')

  // A non-finite/non-safe-integer year is rejected.
  const nonIntegerWindow = await store.saveAtlasViewState({ ...valid, timeWindow: { startYear: 1.5, endYear: 10 } })
  assert.equal(nonIntegerWindow.ok, false)
  assert.equal(nonIntegerWindow.code, 'invalid-shape')

  // An oversized layerVisibility map (more than 64 entries) is rejected.
  const oversizedMap = Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`layer-${index}`, true]))
  const oversized = await store.saveAtlasViewState({ ...valid, layerVisibility: oversizedMap })
  assert.equal(oversized.ok, false)
  assert.equal(oversized.code, 'invalid-shape')

  // A layer key longer than 128 characters is rejected.
  const longKeyMap = { [`x${'y'.repeat(128)}`]: true }
  const longKey = await store.saveAtlasViewState({ ...valid, layerVisibility: longKeyMap })
  assert.equal(longKey.ok, false)
  assert.equal(longKey.code, 'invalid-shape')

  // A routeId longer than 256 characters is rejected.
  const longRouteId = await store.saveAtlasViewState({ ...valid, routeId: 'r'.repeat(257) })
  assert.equal(longRouteId.ok, false)
  assert.equal(longRouteId.code, 'invalid-shape')

  // None of the rejected saves above may have clobbered the earlier valid state.
  assert.deepEqual(await store.getAtlasViewState(), valid)
})

test('appending the same reference twice creates two independently identified entries', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Genesis notes', source: 'user' })
  assert.equal(list.mode, 'manual')
  assert.equal(list.ordering, 'input')
  assert.equal(list.query, null)
  assert.equal(list.note, null)
  assert.deepEqual(list.entries, [])

  const reference = {
    corpusId: 'bible',
    editionId: 'web-updated',
    start: 'bible:osis:GEN.1.1',
    end: 'bible:osis:GEN.1.1',
    displayAddress: 'Genesis 1:1',
  }
  const first = await store.appendEntry(list.id, { reference })
  const second = await store.appendEntry(list.id, { reference })

  assert.notEqual(first.id, second.id)
  assert.equal(isUlid(first.id), true)
  assert.equal(isUlid(second.id), true)
  assert.deepEqual(first.reference, reference)
  assert.deepEqual(second.reference, reference)

  const persisted = await store.getList(list.id)
  assert.equal(persisted.entries.length, 2)
  assert.deepEqual(persisted.entries.map((entry) => entry.id).sort(), [first.id, second.id].sort())
})

test('createOrAppend creates a list when no listId is given and appends when one is', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const reference = {
    corpusId: 'odyssey',
    editionId: 'perseus-grc2',
    start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1',
    end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.5',
    displayAddress: 'Odyssey 1.1-5',
  }

  const created = await store.createOrAppend({ title: 'Odyssey opening', reference })
  assert.equal(created.list.entries.length, 1)
  assert.equal(created.list.title, 'Odyssey opening')
  assert.equal(created.entry.reference.displayAddress, reference.displayAddress)

  const appended = await store.createOrAppend({ listId: created.list.id, reference })
  assert.equal(appended.list.id, created.list.id)
  assert.equal(appended.list.entries.length, 2)
  assert.notEqual(appended.entry.id, created.entry.id)

  const lists = await store.listLists()
  assert.equal(lists.length, 1)
  assert.equal(lists[0].entryCount, 2)
  assert.equal(lists[0].id, created.list.id)
})

test('listLists summaries carry entryReferences (each entry\'s corpus and canonical start) for overview anchor lookups', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const first = {
    corpusId: 'bible',
    editionId: 'american-standard',
    start: 'bible:osis:JHN.3.16',
    end: 'bible:osis:JHN.3.16',
    displayAddress: 'John 3:16',
  }
  const second = {
    corpusId: 'bible',
    editionId: 'american-standard',
    start: 'bible:osis:LUK.4.16',
    end: 'bible:osis:LUK.4.18',
    displayAddress: 'Luke 4:16–18',
  }
  const created = await store.createOrAppend({ title: 'Anchored places', reference: first })
  await store.createOrAppend({ listId: created.list.id, reference: second })
  // A list with no entries reports an honest empty array, never a missing key.
  const empty = await store.createList({ title: 'Nothing yet', source: 'user' })

  const lists = await store.listLists()
  const anchored = lists.find((list) => list.id === created.list.id)
  assert.deepEqual(anchored.entryReferences, [
    { corpusId: 'bible', workId: 'bible', address: 'bible:osis:JHN.3.16' },
    { corpusId: 'bible', workId: 'bible', address: 'bible:osis:LUK.4.16' },
  ])
  const emptySummary = lists.find((list) => list.id === empty.id)
  assert.deepEqual(emptySummary.entryReferences, [])
})

test('createOrAppend without a title reuses the standing "Saved passages" collection instead of minting per-click lists', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const reference = {
    corpusId: 'bible',
    editionId: 'american-standard',
    start: 'bible:osis:JHN.3.16',
    end: 'bible:osis:JHN.3.16',
    displayAddress: 'John 3:16',
  }

  const first = await store.createOrAppend({ reference })
  assert.equal(first.list.title, 'Saved passages')
  assert.equal(first.list.mode, 'manual')
  assert.equal(first.list.entries.length, 1)

  // A second target-less add lands in the SAME collection — repeated quick adds must not
  // manufacture a pile of identical lists.
  const second = await store.createOrAppend({ reference })
  assert.equal(second.list.id, first.list.id)
  assert.equal(second.list.entries.length, 2)

  // An explicit title still creates its own separate list, untouched by the default path.
  const titled = await store.createOrAppend({ title: 'My reading plan', reference })
  assert.notEqual(titled.list.id, first.list.id)

  const lists = await store.listLists()
  assert.equal(lists.length, 2)
})

test('upgradeNoteToFile is one-way and produces a CommonMark file with YAML front-matter', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Study notes', source: 'user' })
  const reference = {
    corpusId: 'bible',
    editionId: 'web-updated',
    start: 'bible:osis:JHN.3.16',
    end: 'bible:osis:JHN.3.16',
    displayAddress: 'John 3:16',
  }
  const entry = await store.appendEntry(list.id, { reference, note: 'For God so loved the world.' })

  const { noteFileId } = await store.upgradeNoteToFile(list.id, entry.id)
  assert.equal(isUlid(noteFileId), true)

  const note = await store.getNote(noteFileId)
  assert.notEqual(note, null)
  assert.equal(note.id, noteFileId)
  assert.match(
    note.markdown,
    /^---\nid: "[0-9A-HJKMNP-TV-Z]{26}"\ncreatedAt: "[^"]+"\nreference: "John 3:16"\n---\n\nFor God so loved the world\.\n$/,
  )

  const updatedList = await store.getList(list.id)
  const updatedEntry = updatedList.entries.find((candidate) => candidate.id === entry.id)
  assert.equal(updatedEntry.noteFileId, noteFileId)
  // The inline note becomes a short excerpt (or null) once upgraded; the file is now the
  // source of truth.
  assert.equal(updatedEntry.note, 'For God so loved the world.')

  // Calling upgrade again must be a no-op that returns the same file rather than creating a
  // second one — the upgrade is one-way.
  const second = await store.upgradeNoteToFile(list.id, entry.id)
  assert.equal(second.noteFileId, noteFileId)
  const notesDirectory = join(root, 'notes')
  const noteFiles = (await readdir(notesDirectory)).filter((name) => name.endsWith('.md'))
  assert.equal(noteFiles.length, 1)
})

test('getReferenceNote/saveReferenceNote round-trip a per-reference note independent of any Study List, and survive a fresh instance', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const address = 'bible:osis:JHN.3.16'
  assert.equal(await store.getReferenceNote(address), null)

  const saved = await store.saveReferenceNote(address, 'For God so loved the world.')
  assert.equal(saved.markdown, 'For God so loved the world.')
  assert.equal(typeof saved.updatedAt, 'string')

  // A brand-new instance over the same root (simulating a restart) must read back the note.
  const restarted = new LibraryStore(root)
  const read = await restarted.getReferenceNote(address)
  assert.equal(read.markdown, 'For God so loved the world.')

  const notesDirectory = join(root, 'notes')
  const noteFiles = await readdir(notesDirectory)
  assert.ok(noteFiles.some((name) => name.startsWith('ref-') && name.endsWith('.md')))
})

test('saveReferenceNote with empty/whitespace markdown clears the note into .trash/ (recoverable) rather than persisting an empty file', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const address = 'bible:osis:GEN.1.1'
  await store.saveReferenceNote(address, 'A draft.')
  assert.notEqual(await store.getReferenceNote(address), null)

  const cleared = await store.saveReferenceNote(address, '   \n\t  ')
  assert.equal(cleared, null)
  assert.equal(await store.getReferenceNote(address), null)

  const trashDirectory = join(root, '.trash')
  const trashed = await readdir(trashDirectory)
  assert.ok(trashed.some((name) => name.startsWith('ref-') && name.endsWith('.md')))

  // Clearing an address that was never saved is a harmless no-op, not an error.
  const noOp = await store.saveReferenceNote('bible:osis:GEN.1.99', '')
  assert.equal(noOp, null)
})

test('saveReferenceNote rejects a non-string canonical address or markdown, and an empty/whitespace-only address', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  await assert.rejects(store.saveReferenceNote('   ', 'content'), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.saveReferenceNote('bible:osis:GEN.1.1', 42), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.getReferenceNote(''), (error) => error.code === 'invalid-shape')
})

test('a path-traversal-shaped canonical address is sanitized to a safe basename that never escapes the notes/ directory', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const traversal = '../../../../etc/passwd'
  await store.saveReferenceNote(traversal, 'contained')
  const read = await store.getReferenceNote(traversal)
  assert.equal(read.markdown, 'contained')

  const notesDirectory = join(root, 'notes')
  const entries = await readdir(notesDirectory)
  assert.ok(entries.length > 0)
  for (const entry of entries) {
    assert.equal(entry.includes('/'), false)
    assert.equal(entry.includes('\\'), false)
  }
})

test('very long or nearly-identical canonical addresses each get a distinct, bounded key and never collide', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const longPrefix = 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:'.repeat(4)
  const addressA = `${longPrefix}1.1`
  const addressB = `${longPrefix}1.2`
  assert.notEqual(addressA, addressB)

  await store.saveReferenceNote(addressA, 'note A')
  await store.saveReferenceNote(addressB, 'note B')

  assert.equal((await store.getReferenceNote(addressA)).markdown, 'note A')
  assert.equal((await store.getReferenceNote(addressB)).markdown, 'note B')

  const notesDirectory = join(root, 'notes')
  const entries = (await readdir(notesDirectory)).filter((name) => name.startsWith('ref-'))
  assert.equal(entries.length, 2)
  for (const entry of entries) {
    // "ref-" + basename + ".md"; every basename must stay within the bounded length.
    assert.ok(entry.length <= 4 + 120 + 3)
  }
})

test('getNote/putNote route a "ref:"-prefixed id to the per-reference note store, while a ULID id keeps using the note-file store, and both still reject malformed ids', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const address = 'bible:osis:JHN.3.16'
  const saved = await store.putNote(`ref:${address}`, 'Routed through getNote/putNote.')
  assert.equal(saved.id, `ref:${address}`)
  assert.equal(saved.markdown, 'Routed through getNote/putNote.')

  const read = await store.getNote(`ref:${address}`)
  assert.equal(read.markdown, 'Routed through getNote/putNote.')

  // The direct reference-note accessor and the routed id must agree — they are the same
  // underlying storage.
  assert.equal((await store.getReferenceNote(address)).markdown, 'Routed through getNote/putNote.')

  // Clearing through the routed id must also apply the reference-note store's delete
  // semantics (null), not the note-file store's "write an empty file" semantics.
  const cleared = await store.putNote(`ref:${address}`, '')
  assert.equal(cleared, null)
  assert.equal(await store.getNote(`ref:${address}`), null)

  // A ULID id is entirely unaffected by the new "ref:" routing.
  const noteId = ulid()
  const ulidSaved = await store.putNote(noteId, '')
  assert.equal(ulidSaved.markdown, '')
  assert.equal(ulidSaved.id, noteId)

  // Malformed ids (neither "ref:"-prefixed nor a valid ULID) are still rejected.
  await assert.rejects(store.getNote('not-a-ulid'), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.putNote('not-a-ulid', 'x'), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.getNote('ref:'), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.getNote('../../../etc/passwd'), (error) => error.code === 'invalid-shape')
})

test('unknown top-level keys in library.json survive a read and saveReadingState round-trip', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const libraryPath = join(root, 'library.json')
  const existing = JSON.parse(await readFile(libraryPath, 'utf8'))
  const handWritten = {
    ...existing,
    legacyFlag: true,
    futureExtension: { note: 'kept as-is' },
  }
  await writeFile(libraryPath, `${JSON.stringify(handWritten, null, 2)}\n`, 'utf8')

  const read = await store.readLibrary()
  assert.equal(read.legacyFlag, true)
  assert.deepEqual(read.futureExtension, { note: 'kept as-is' })

  const state = {
    corpusId: null,
    editions: [],
    address: null,
    baseEdition: null,
    selection: null,
    scrollSync: false,
    readingMode: 'paged',
    inspector: { tab: 'references', noteId: null },
  }
  const result = await store.saveReadingState(state)
  assert.equal(result.ok, true)

  const afterSave = JSON.parse(await readFile(libraryPath, 'utf8'))
  assert.equal(afterSave.legacyFlag, true)
  assert.deepEqual(afterSave.futureExtension, { note: 'kept as-is' })
  assert.deepEqual(afterSave.preferences.readingState, state)
})

test('deleteList moves the file into .trash/ and drops it from library.json lists[]', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Temporary list', source: 'user' })
  let library = await store.readLibrary()
  assert.equal(library.lists.includes(list.id), true)

  const result = await store.deleteList(list.id)
  assert.equal(result.ok, true)

  library = await store.readLibrary()
  assert.equal(library.lists.includes(list.id), false)
  assert.equal(await store.getList(list.id), null)

  const trashDirectory = join(root, '.trash')
  const trashed = await readdir(trashDirectory)
  assert.equal(trashed.some((name) => name.startsWith(`${list.id}.`) && name.endsWith('.json')), true)

  await assert.rejects(
    store.deleteList(list.id),
    (error) => error.code === 'not-found',
  )
})

test('a junction planted as a managed library subdirectory is rejected by initialize', async (context) => {
  for (const managedName of ['lists', 'notes', 'attachments', 'maps', '.trash', '.lock']) {
    const root = await temporaryDirectory(context)
    const outsideDirectory = await temporaryDirectory(context)
    await writeFile(join(outsideDirectory, 'keep.txt'), managedName)
    await symlink(outsideDirectory, join(root, managedName), process.platform === 'win32' ? 'junction' : 'dir')

    const store = new LibraryStore(root)
    await assert.rejects(
      store.initialize(),
      (error) => error.code === 'unsafe-path',
    )
    // The outside directory itself must be untouched.
    assert.equal(await readFile(join(outsideDirectory, 'keep.txt'), 'utf8'), managedName)
  }
})

test('a junction planted as the library root is rejected before any subdirectory is created', async (context) => {
  const parent = await temporaryDirectory(context)
  const outsideDirectory = await temporaryDirectory(context)
  const rootLink = join(parent, 'library')
  await symlink(outsideDirectory, rootLink, process.platform === 'win32' ? 'junction' : 'dir')

  const store = new LibraryStore(rootLink)
  await assert.rejects(store.initialize(), (error) => error.code === 'unsafe-path')
  // No managed subdirectory was created through the junction into the outside directory.
  assert.deepEqual((await readdir(outsideDirectory)).sort(), [])
})

test('concurrent appendEntry calls from two independent store instances over the same root do not lose an entry', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const list = await store.createList({ title: 'Shared list', source: 'user' })

  // Two independent LibraryStore instances over the same root simulate two server processes
  // sharing a library, as opposed to two calls on one instance (which the in-memory
  // per-list queue already serializes). Without the cross-process file lock, both instances
  // would read the same durable lists/<id>.json, and whichever atomic rename lands second
  // would silently discard the other's appended entry.
  const storeA = new LibraryStore(root)
  const storeB = new LibraryStore(root)

  const referenceA = {
    corpusId: 'bible',
    editionId: 'web-updated',
    start: 'bible:osis:GEN.1.1',
    end: 'bible:osis:GEN.1.1',
    displayAddress: 'Genesis 1:1',
  }
  const referenceB = {
    corpusId: 'odyssey',
    editionId: 'perseus-grc2',
    start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1',
    end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1',
    displayAddress: 'Odyssey 1.1',
  }

  const [entryA, entryB] = await Promise.all([
    storeA.appendEntry(list.id, { reference: referenceA }),
    storeB.appendEntry(list.id, { reference: referenceB }),
  ])
  assert.notEqual(entryA.id, entryB.id)

  const persisted = await store.getList(list.id)
  assert.equal(persisted.entries.length, 2)
  assert.deepEqual(persisted.entries.map((entry) => entry.id).sort(), [entryA.id, entryB.id].sort())

  // The lock is always released, whether the racing caller won or waited its turn.
  const lockEntries = await readdir(join(root, '.lock'))
  assert.deepEqual(lockEntries, [])
})

test('concurrent createList calls from two independent store instances over the same root do not lose a Study List index entry', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const storeA = new LibraryStore(root)
  const storeB = new LibraryStore(root)

  // createList's second phase links the new list into library.json's lists[] index via
  // updateLibrary; racing that read-modify-write across two processes is exactly how a Study
  // List index entry gets lost (the reviewer's finding).
  const [listA, listB] = await Promise.all([
    storeA.createList({ title: 'List A', source: 'user' }),
    storeB.createList({ title: 'List B', source: 'user' }),
  ])
  assert.notEqual(listA.id, listB.id)

  const library = await store.readLibrary()
  assert.equal(library.lists.length, 2)
  assert.deepEqual([...library.lists].sort(), [listA.id, listB.id].sort())

  const lists = await store.listLists()
  assert.equal(lists.length, 2)
  assert.deepEqual(lists.map((entry) => entry.id).sort(), [listA.id, listB.id].sort())
})

test('a lock orphaned by a dead process is reclaimed rather than blocking forever', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  // A pid that is extremely unlikely to be a live process, paired with a lock file whose
  // mtime is already older than the staleness window, simulates a crashed holder's leftover
  // lock: it must be reclaimed rather than causing every future mutation to fail or hang.
  const lockPath = join(root, '.lock', 'library.lock')
  await writeFile(lockPath, JSON.stringify({ pid: 999999, startedAt: new Date(0).toISOString() }))
  const staleTime = new Date(Date.now() - 60_000)
  await utimes(lockPath, staleTime, staleTime)

  const result = await store.saveReadingState({
    corpusId: null,
    editions: [],
    address: null,
    baseEdition: null,
    selection: null,
    scrollSync: false,
    readingMode: 'paged',
    inspector: { tab: 'references', noteId: null },
  })
  assert.equal(result.ok, true)
})

test('a fresh library lock owned by a dead process is reclaimed immediately without waiting for the staleness window', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const lockPath = join(root, '.lock', 'library.lock')
  await writeFile(lockPath, JSON.stringify({ pid: unusedPid(), startedAt: new Date().toISOString() }))

  const startedAt = Date.now()
  const result = await store.saveReadingState({
    corpusId: null,
    editions: [],
    address: null,
    baseEdition: null,
    selection: null,
    scrollSync: false,
    readingMode: 'paged',
    inspector: { tab: 'references', noteId: null },
  })

  assert.equal(result.ok, true)
  assert.ok(Date.now() - startedAt < 1_000, 'Dead-PID library locks must be reclaimed immediately regardless of mtime.')
  assert.deepEqual(await readdir(join(root, '.lock')), [])
})

test('concurrent mutations across different queues on the same LibraryStore serialize cleanly through inProcessLibraryLock', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const listA = await store.createList({ title: 'List A', source: 'user' })
  const listB = await store.createList({ title: 'List B', source: 'user' })

  const [readingResult, entryA, entryB, noteResult] = await Promise.all([
    store.saveReadingState({
      corpusId: 'bible',
      editions: ['web-updated'],
      address: 'bible:osis:GEN.1.1',
      baseEdition: 'web-updated',
      selection: null,
      scrollSync: true,
      readingMode: 'continuous',
      inspector: { tab: 'note', noteId: null },
    }),
    store.appendEntry(listA.id, { reference: referenceFor(1) }),
    store.appendEntry(listB.id, { reference: referenceFor(2) }),
    store.saveReferenceNote('bible:osis:GEN.1.1', 'Concurrent note'),
  ])

  assert.equal(readingResult.ok, true)
  assert.equal((await store.getList(listA.id)).entries.length, 1)
  assert.equal((await store.getList(listA.id)).entries[0].id, entryA.id)
  assert.equal((await store.getList(listB.id)).entries.length, 1)
  assert.equal((await store.getList(listB.id)).entries[0].id, entryB.id)
  assert.equal(noteResult.markdown, 'Concurrent note')
  assert.deepEqual(await readdir(join(root, '.lock')), [])
})

test('ulid produces 26-char Crockford ids and isUlid validates the format', () => {
  const first = ulid()
  const second = ulid()
  assert.equal(first.length, 26)
  assert.equal(second.length, 26)
  assert.notEqual(first, second)
  assert.equal(isUlid(first), true)
  assert.equal(isUlid(second), true)

  assert.equal(isUlid('A'.repeat(25)), false)
  assert.equal(isUlid('A'.repeat(27)), false)
  assert.equal(isUlid('I'.repeat(26)), false)
  assert.equal(isUlid('L'.repeat(26)), false)
  assert.equal(isUlid('O'.repeat(26)), false)
  assert.equal(isUlid('U'.repeat(26)), false)
  assert.equal(isUlid(first.toLowerCase()), false)
  assert.equal(isUlid('../../etc/passwd'), false)
  assert.equal(isUlid(123), false)
  assert.equal(isUlid(null), false)
  assert.equal(isUlid(undefined), false)
})

// --- issue #3: Study List modes, reordering, note conflicts -----------------------------

function referenceFor(n, overrides = {}) {
  return {
    corpusId: 'bible',
    editionId: 'web-updated',
    start: `bible:osis:GEN.1.${n}`,
    end: `bible:osis:GEN.1.${n}`,
    displayAddress: `Genesis 1:${n}`,
    ...overrides,
  }
}

test('a manual Study List with duplicate references, tags, and a custom input order survives a fresh-instance restart', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Manual list', source: 'user' })
  const reference = referenceFor(1)
  const first = await store.appendEntry(list.id, { reference })
  const second = await store.appendEntry(list.id, { reference }) // duplicate reference, distinct entry id
  const third = await store.appendEntry(list.id, { reference: referenceFor(2) })

  await store.setEntryTags(list.id, first.id, ['favorite', 'sermon'])
  await store.setEntryTags(list.id, second.id, [])
  const reordered = await store.reorderEntries(list.id, [third.id, first.id, second.id])

  // A brand-new instance over the same root simulates a restart.
  const restarted = new LibraryStore(root)
  const persisted = await restarted.getList(list.id)
  assert.deepEqual(persisted.entries.map((entry) => entry.id), [third.id, first.id, second.id])
  assert.deepEqual(persisted.entries.find((entry) => entry.id === first.id).tags, ['favorite', 'sermon'])
  assert.deepEqual(persisted.entries.find((entry) => entry.id === second.id).reference, reference)
  assert.deepEqual(persisted.entries.find((entry) => entry.id === first.id).reference, reference)
  assert.equal(persisted.updatedAt, reordered.updatedAt)
  assert.equal(persisted.createdAt, list.createdAt)
  assert.equal(persisted.mode, 'manual')
})

test('reorderEntries rewrites entries into exactly the requested order and rejects anything that is not an exact permutation of the current entry ids', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const list = await store.createList({ title: 'Ordering', source: 'user' })
  const a = await store.appendEntry(list.id, { reference: referenceFor(1) })
  const b = await store.appendEntry(list.id, { reference: referenceFor(2) })
  const c = await store.appendEntry(list.id, { reference: referenceFor(3) })

  const reordered = await store.reorderEntries(list.id, [c.id, a.id, b.id])
  assert.deepEqual(reordered.entries.map((entry) => entry.id), [c.id, a.id, b.id])
  const persisted = await store.getList(list.id)
  assert.deepEqual(persisted.entries.map((entry) => entry.id), [c.id, a.id, b.id])

  // getList's `input` projection reflects the reordered set; a non-input ordering has no
  // projection at this layer (no corpus adapter — see library-store.mjs's header comment).
  const inputView = await store.getList(list.id, { ordering: 'input' })
  assert.deepEqual(inputView.projection, [c.id, a.id, b.id])
  assert.equal(inputView.orderingApplied, 'input')
  assert.deepEqual(inputView.orderingAvailable, {
    input: true, canonical: false, 'event-time': false, 'composition-time': false, spatial: false,
  })
  const canonicalView = await store.getList(list.id, { ordering: 'canonical' })
  assert.equal(canonicalView.projection, null)
  assert.equal(canonicalView.orderingApplied, null)
  assert.equal(canonicalView.orderingAvailable.canonical, false)

  await assert.rejects(store.reorderEntries(list.id, [a.id, b.id]), (error) => error.code === 'invalid-shape') // missing c: a drop
  await assert.rejects(store.reorderEntries(list.id, [a.id, b.id, c.id, a.id]), (error) => error.code === 'invalid-shape') // duplicate + extra
  await assert.rejects(store.reorderEntries(list.id, [a.id, b.id, ulid()]), (error) => error.code === 'invalid-shape') // foreign id: an add
  await assert.rejects(store.reorderEntries('not-a-ulid', [a.id]), (error) => error.code === 'invalid-shape')

  // A rejected reorder must not have mutated the persisted order.
  const stillOrdered = await store.getList(list.id)
  assert.deepEqual(stillOrdered.entries.map((entry) => entry.id), [c.id, a.id, b.id])
})

test('a concurrent reorderEntries and appendEntry from two independent store instances serialize correctly and never lose an entry', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const list = await store.createList({ title: 'Race list', source: 'user' })
  const a = await store.appendEntry(list.id, { reference: referenceFor(1) })
  const b = await store.appendEntry(list.id, { reference: referenceFor(2) })
  const c = await store.appendEntry(list.id, { reference: referenceFor(3) })

  const storeA = new LibraryStore(root)
  const storeB = new LibraryStore(root)
  const proposedOrder = [c.id, a.id, b.id]

  const [reorderResult, appendResult] = await Promise.allSettled([
    storeA.reorderEntries(list.id, proposedOrder),
    storeB.appendEntry(list.id, { reference: referenceFor(4) }),
  ])

  assert.equal(appendResult.status, 'fulfilled')
  const final = await store.getList(list.id)
  assert.equal(final.entries.length, 4)

  if (reorderResult.status === 'fulfilled') {
    // The reorder's read-modify-write ran before it observed the append: the requested order
    // is applied, and the appended fourth entry lands after it.
    assert.deepEqual(final.entries.slice(0, 3).map((entry) => entry.id), proposedOrder)
    assert.equal(final.entries[3].id, appendResult.value.id)
  } else {
    // The append landed first, changing the entry set out from under the reorder's captured
    // permutation — correctly rejected rather than silently applied against a stale set, and
    // no entry is lost either way.
    assert.equal(reorderResult.reason.code, 'invalid-shape')
    assert.deepEqual(final.entries.slice(0, 3).map((entry) => entry.id).sort(), [a.id, b.id, c.id].sort())
  }

  // The lock is always released, whichever branch was taken.
  const lockEntries = await readdir(join(root, '.lock'))
  assert.deepEqual(lockEntries, [])
})

test('setActiveOrdering only records a view preference and never reorders stored entries; renameList/setListNote update their targeted field', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const list = await store.createList({ title: 'Ordering pref', source: 'user' })
  const a = await store.appendEntry(list.id, { reference: referenceFor(1) })
  const b = await store.appendEntry(list.id, { reference: referenceFor(2) })

  const updated = await store.setActiveOrdering(list.id, 'canonical')
  assert.equal(updated.ordering, 'canonical')
  assert.deepEqual(updated.entries.map((entry) => entry.id), [a.id, b.id])
  await assert.rejects(store.setActiveOrdering(list.id, 'not-a-real-ordering'), (error) => error.code === 'invalid-shape')

  const renamed = await store.renameList(list.id, 'A better title')
  assert.equal(renamed.title, 'A better title')
  await assert.rejects(store.renameList(list.id, '   '), (error) => error.code === 'invalid-shape')

  const noted = await store.setListNote(list.id, 'Study note for the whole list.')
  assert.equal(noted.note, 'Study note for the whole list.')
  const clearedNote = await store.setListNote(list.id, null)
  assert.equal(clearedNote.note, null)
})

test('setEntryTags validates and updates an entry\'s tags', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const list = await store.createList({ title: 'Tags', source: 'user' })
  const entry = await store.appendEntry(list.id, { reference: referenceFor(1) })

  const tagged = await store.setEntryTags(list.id, entry.id, ['alpha', 'beta'])
  assert.deepEqual(tagged.tags, ['alpha', 'beta'])

  await assert.rejects(store.setEntryTags(list.id, entry.id, 'not-an-array'), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.setEntryTags(list.id, entry.id, ['x'.repeat(500)]), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.setEntryTags(list.id, ulid(), ['x']), (error) => error.code === 'not-found')
})

test('createGeneratedList persists an independent entries snapshot and query that a later mutation of the caller\'s own objects never touches', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const query = { predicates: ['book:GEN'], ordering: 'input', sourceCoverage: ['bible'], text: 'beginning', filters: { corpus: 'bible' } }
  const entries = [{ reference: referenceFor(1) }, { reference: referenceFor(2) }]
  const list = await store.createGeneratedList({ title: 'Genesis hits', query, entries })
  assert.equal(list.mode, 'generated')
  assert.equal(list.entries.length, 2)
  assert.notEqual(list.entries[0].id, list.entries[1].id)
  assert.deepEqual(list.query, query)

  // Mutating the caller's original query/entries objects after the fact must never affect the
  // persisted snapshot — createGeneratedList must have deep-copied both.
  query.predicates.push('book:EXO')
  entries[0].reference.displayAddress = 'MUTATED'
  assert.deepEqual(list.query.predicates, ['book:GEN'])
  assert.equal(list.entries[0].reference.displayAddress, 'Genesis 1:1')

  const reread = await store.getList(list.id)
  assert.deepEqual(reread.query.predicates, ['book:GEN'])
  assert.equal(reread.entries[0].reference.displayAddress, 'Genesis 1:1')

  await assert.rejects(
    store.createGeneratedList({ title: 'Bad', query: { predicates: [] }, entries: [] }),
    (error) => error.code === 'invalid-shape',
  )
})

test('createLiveList stores the query and an initial evaluated entries snapshot, and reading it back never mutates the file', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()
  const query = { predicates: [], ordering: 'input', sourceCoverage: ['odyssey'], text: 'wine-dark sea' }
  const entries = [{ reference: { corpusId: 'odyssey', editionId: 'perseus-grc2', start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1', end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1', displayAddress: 'Odyssey 1.1' } }]
  const live = await store.createLiveList({ title: 'Wine-dark', query, entries })
  assert.equal(live.mode, 'live')
  assert.deepEqual(live.query, query)
  assert.equal(live.entries.length, 1)

  await store.getList(live.id)
  await store.getList(live.id)
  const reread = await store.getList(live.id)
  assert.equal(reread.mode, 'live')
  assert.deepEqual(reread.query, query)
  assert.equal(reread.entries.length, 1)
  assert.equal(reread.updatedAt, live.updatedAt) // read-only: repeated reads never bump updatedAt

  const restarted = new LibraryStore(root)
  const afterRestart = await restarted.getList(live.id)
  assert.deepEqual(afterRestart.query, query)
})

test('freezeList creates an independent generated list with fresh entry ULIDs and frozenFrom provenance, leaving the live list and every other list byte-identical', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const other = await store.createList({ title: 'Untouched control', source: 'user' })
  const query = { predicates: [], ordering: 'input', sourceCoverage: ['bible'] }
  const live = await store.createLiveList({ title: 'Live Genesis', query, entries: [{ reference: referenceFor(1) }] })

  const livePath = join(root, 'lists', `${live.id}.json`)
  const otherPath = join(root, 'lists', `${other.id}.json`)
  const liveBytesBefore = await readFile(livePath, 'utf8')
  const otherBytesBefore = await readFile(otherPath, 'utf8')

  const frozen = await store.freezeList(live.id, [{ reference: referenceFor(1) }, { reference: referenceFor(2) }])
  assert.equal(frozen.mode, 'generated')
  assert.equal(frozen.frozenFrom, live.id)
  assert.notEqual(frozen.id, live.id)
  assert.equal(frozen.entries.length, 2)
  assert.notEqual(frozen.entries[0].id, live.entries[0].id)
  assert.deepEqual(frozen.query, query)

  assert.equal(await readFile(livePath, 'utf8'), liveBytesBefore)
  assert.equal(await readFile(otherPath, 'utf8'), otherBytesBefore)

  const library = await store.readLibrary()
  assert.ok(library.lists.includes(frozen.id))
  assert.ok(library.lists.includes(live.id))
  assert.ok(library.lists.includes(other.id))

  await assert.rejects(store.freezeList(other.id, []), (error) => error.code === 'invalid-shape') // not a live list
})

test('duplicateList produces an independent copy with fresh list and entry ids, a "Copy of" title, and independently editable note files', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Original', source: 'user' })
  const reference = referenceFor(1)
  const entry = await store.appendEntry(list.id, { reference, note: 'Original note text.' })
  await store.setEntryTags(list.id, entry.id, ['tag-a'])
  const { noteFileId } = await store.upgradeNoteToFile(list.id, entry.id)

  const duplicate = await store.duplicateList(list.id)
  assert.notEqual(duplicate.id, list.id)
  assert.equal(duplicate.title, 'Copy of Original')
  assert.equal(duplicate.entries.length, 1)
  assert.notEqual(duplicate.entries[0].id, entry.id)
  assert.deepEqual(duplicate.entries[0].tags, ['tag-a'])
  assert.notEqual(duplicate.entries[0].noteFileId, noteFileId)

  const duplicateNote = await store.getNote(duplicate.entries[0].noteFileId)
  const originalNoteBefore = await store.getNote(noteFileId)
  assert.equal(duplicateNote.markdown, originalNoteBefore.markdown)

  // Independently editable: editing the duplicate's note file must never touch the original's.
  await store.putNote(duplicate.entries[0].noteFileId, 'Edited only on the duplicate.')
  const originalNoteAfter = await store.getNote(noteFileId)
  assert.equal(originalNoteAfter.markdown, originalNoteBefore.markdown)

  const library = await store.readLibrary()
  assert.ok(library.lists.includes(duplicate.id))
  assert.ok(library.lists.includes(list.id))

  await assert.rejects(store.duplicateList(ulid()), (error) => error.code === 'not-found')
})

test('archiveList hides a list from the default listLists and restoreList shows it again; archived lists remain fully retrievable', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'To archive', source: 'user' })
  let lists = await store.listLists()
  assert.equal(lists.some((entry) => entry.id === list.id), true)

  const archived = await store.archiveList(list.id)
  assert.equal(archived.archived, true)

  lists = await store.listLists()
  assert.equal(lists.some((entry) => entry.id === list.id), false)

  const includingArchived = await store.listLists({ includeArchived: true })
  const archivedSummary = includingArchived.find((entry) => entry.id === list.id)
  assert.ok(archivedSummary)
  assert.equal(archivedSummary.archived, true)
  assert.equal(archivedSummary.mode, 'manual')
  assert.deepEqual(archivedSummary.corpusIds, [])

  // Fully recoverable: getList still returns it, unlike deleteList's .trash move.
  const fetched = await store.getList(list.id)
  assert.equal(fetched.archived, true)

  const restored = await store.restoreList(list.id)
  assert.equal(restored.archived, false)
  lists = await store.listLists()
  assert.equal(lists.some((entry) => entry.id === list.id), true)
})

test('putNote returns a version-conflict without overwriting when baseUpdatedAt is stale, and a fresh baseUpdatedAt lets the chosen version win', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const noteId = ulid()
  const first = await store.putNote(noteId, 'version one')
  assert.equal(first.markdown, 'version one')

  // Simulate a second writer racing ahead of a stale baseUpdatedAt by deterministically
  // advancing the note file's mtime, rather than relying on real-clock timing granularity
  // (which two writes issued back-to-back cannot reliably be distinguished by).
  const notePath = join(root, 'notes', `${noteId}.md`)
  await writeFile(notePath, 'version two (written by someone else)', 'utf8')
  const newerTime = new Date(Date.parse(first.updatedAt) + 60_000)
  await utimes(notePath, newerTime, newerTime)
  const serverSideCurrent = await store.getNote(noteId)
  assert.equal(serverSideCurrent.markdown, 'version two (written by someone else)')

  // A stale writer, still holding the original baseUpdatedAt, is rejected without its write
  // ever landing — no data loss, and "version two" on disk is untouched.
  const conflict = await store.putNote(noteId, 'version one, edited', { baseUpdatedAt: first.updatedAt })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.code, 'version-conflict')
  assert.equal(conflict.current.markdown, 'version two (written by someone else)')
  assert.equal(conflict.current.updatedAt, serverSideCurrent.updatedAt)

  const stillOnDisk = await store.getNote(noteId)
  assert.equal(stillOnDisk.markdown, 'version two (written by someone else)')

  // Re-fetching the current version and re-putting with a fresh baseUpdatedAt succeeds — the
  // chosen (later) version wins.
  const resolved = await store.putNote(noteId, 'version three, resolved', { baseUpdatedAt: serverSideCurrent.updatedAt })
  assert.equal(resolved.ok, undefined) // a successful write returns the bare NoteFile, no `ok` field
  assert.equal(resolved.markdown, 'version three, resolved')

  const final = await store.getNote(noteId)
  assert.equal(final.markdown, 'version three, resolved')

  // A note that has never been written yet has nothing to conflict with, regardless of
  // baseUpdatedAt.
  const freshId = ulid()
  const firstWrite = await store.putNote(freshId, 'first write ever', { baseUpdatedAt: new Date(0).toISOString() })
  assert.equal(firstWrite.markdown, 'first write ever')

  await assert.rejects(store.putNote(noteId, 'x', { baseUpdatedAt: 'not-a-date' }), (error) => error.code === 'invalid-shape')
})

test('addNoteLink appends a confirmed explicit link into the note file front matter, upgrading an inline note first if needed, and getNote returns the stored links without re-detection', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Linked notes', source: 'user' })
  const reference = referenceFor(1)
  const entry = await store.appendEntry(list.id, { reference, note: 'See also the flood narrative.' })

  const link = referenceFor(0, { start: 'bible:osis:GEN.6.1', end: 'bible:osis:GEN.9.29', displayAddress: 'Genesis 6:1-9:29' })
  const result = await store.addNoteLink(list.id, entry.id, link)
  assert.deepEqual(result.links, [link])

  const updatedEntry = (await store.getList(list.id)).entries.find((candidate) => candidate.id === entry.id)
  assert.ok(updatedEntry.noteFileId)

  const note = await store.getNote(updatedEntry.noteFileId)
  assert.deepEqual(note.links, [link])
  assert.match(note.markdown, /Genesis 6:1-9:29/)
  // The original body text is preserved alongside the newly-added front-matter link.
  assert.match(note.markdown, /See also the flood narrative\./)

  const secondLink = {
    corpusId: 'odyssey', editionId: 'perseus-grc2', start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:5.1', end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:5.1', displayAddress: 'Odyssey 5.1',
  }
  const withSecond = await store.addNoteLink(list.id, entry.id, secondLink)
  assert.deepEqual(withSecond.links, [link, secondLink])
  const rereadNote = await store.getNote(updatedEntry.noteFileId)
  assert.deepEqual(rereadNote.links, [link, secondLink])

  await assert.rejects(store.addNoteLink(list.id, entry.id, { corpusId: 'bible' }), (error) => error.code === 'invalid-shape')
  await assert.rejects(store.addNoteLink(ulid(), entry.id, link), (error) => error.code === 'not-found')
})

test('addNoteLink refuses an append that would push the note past the max size and leaves the note intact', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Large note', source: 'user' })
  const entry = await store.appendEntry(list.id, { reference: referenceFor(1), note: 'seed' })
  const { noteFileId } = await store.upgradeNoteToFile(list.id, entry.id)

  // Fill the note file to just under the 8,000,000-byte ceiling every read path enforces, so the
  // next appended link tips it over. addNoteLink reads it fine (still under the bound) but the
  // rendered result would exceed it.
  const nearLimitBody = 'a'.repeat(7_999_900)
  await store.putNote(noteFileId, nearLimitBody)

  const link = referenceFor(0, { start: 'bible:osis:GEN.6.1', end: 'bible:osis:GEN.9.29', displayAddress: 'Genesis 6:1-9:29' })
  await assert.rejects(
    store.addNoteLink(list.id, entry.id, link),
    (error) => error.code === 'invalid-shape' && /note size/i.test(error.message),
  )

  // The rejected append never wrote: the note is still readable (would throw if it were now
  // over the bounded-read ceiling) and its content and link list are unchanged.
  const note = await store.getNote(noteFileId)
  assert.equal(note.markdown, nearLimitBody)
  assert.deepEqual(note.links ?? [], [])
})

test('listNotes enumerates both note-file and reference-note kinds, round-trips through getNote, and skips unknown/malformed files', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Notes', source: 'user' })
  const entry = await store.appendEntry(list.id, { reference: referenceFor(1), note: 'Some note.' })
  const { noteFileId } = await store.upgradeNoteToFile(list.id, entry.id)
  await store.saveReferenceNote('bible:osis:JHN.3.16', 'Reference note.')

  const notesDirectory = join(root, 'notes')
  await writeFile(join(notesDirectory, 'not-a-note.txt'), 'ignored, wrong extension')
  await writeFile(join(notesDirectory, 'not-a-ulid.md'), 'ignored, malformed basename')

  const notes = await store.listNotes()
  assert.equal(notes.length, 2)

  const fileNote = notes.find((note) => note.id === noteFileId)
  assert.ok(fileNote)
  assert.equal(fileNote.kind, 'file')
  assert.equal(typeof fileNote.updatedAt, 'string')

  const refNote = notes.find((note) => note.kind === 'ref')
  assert.ok(refNote)
  assert.equal(typeof refNote.updatedAt, 'string')

  // The returned id round-trips through getNote without needing the original canonical address.
  const fetchedRef = await store.getNote(refNote.id)
  assert.equal(fetchedRef.markdown, 'Reference note.')

  assert.equal(notes.some((note) => note.id.includes('not-a-note') || note.id.includes('not-a-ulid')), false)
})

test('older Study List files without the issue #3 optional keys, and newer ones with them, both round-trip through getList', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new LibraryStore(root)
  await store.initialize()

  const list = await store.createList({ title: 'Legacy shape', source: 'user' })
  // createList's own output already has no archived/frozenFrom/query — confirms the pre-#3
  // shape still validates.
  assert.notEqual(await store.getList(list.id), null)

  const listsDirectory = join(root, 'lists')
  const original = JSON.parse(await readFile(join(listsDirectory, `${list.id}.json`), 'utf8'))
  const handWritten = {
    ...original,
    archived: false,
    frozenFrom: null,
    availableViews: { input: true },
    query: { predicates: [], ordering: 'input', sourceCoverage: [], text: 'hello', filters: { corpus: 'bible' } },
  }
  await writeFile(join(listsDirectory, `${list.id}.json`), `${JSON.stringify(handWritten, null, 2)}\n`, 'utf8')

  const reread = await store.getList(list.id)
  assert.equal(reread.archived, false)
  assert.equal(reread.frozenFrom, null)
  assert.deepEqual(reread.query.filters, { corpus: 'bible' })
  assert.equal(reread.query.text, 'hello')
})

async function temporaryDirectory(context) {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-library-test-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function unusedPid() {
  for (const candidate of [999_999, 999_998, 2_000_000, 4_000_000]) {
    try {
      process.kill(candidate, 0)
    } catch (error) {
      if (error?.code === 'ESRCH') return candidate
    }
  }
  throw new Error('Could not find an unused PID for dead-lock test.')
}
