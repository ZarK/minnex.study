import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { LibraryStore } from '../server/library-store.mjs'
import { parseNoteFile, renderNoteFile } from '../server/notes/note-format.mjs'
import { NotesStore } from '../server/notes/notes-store.mjs'

describe('NotesStore', () => {
  let root
  let store

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'memex-notebook-store-'))
    const library = new LibraryStore(root)
    await library.initialize()
    store = new NotesStore(library, { installedEditionVersionKey: async () => '' })
    await store.initialize()
  })

  afterEach(async () => rm(root, { recursive: true, force: true }))

  test('blank drafts stay in memory until prose or links make them meaningful', async () => {
    const draft = await store.createNote({})
    assert.deepEqual(await readdir(join(root, 'notebook', 'notes')), [])
    const saved = await store.updateNote(draft.id, { markdown: 'A reader-authored observation.' })
    assert.equal(saved.markdown, 'A reader-authored observation.')
    assert.deepEqual(await readdir(join(root, 'notebook', 'notes')), [`${draft.id}.md`])

    const linked = await store.createNote({ links: [{ target: { kind: 'note', noteId: draft.id }, label: 'Observation' }] })
    assert.equal(linked.links.length, 1)
    assert.ok((await readdir(join(root, 'notebook', 'notes'))).includes(`${linked.id}.md`))
  })

  test('round-trips multiple target kinds and preserves unknown front matter', async () => {
    const note = await store.createNote({
      title: 'Linked reading', markdown: '[another](memex:note/01ARZ3NDEKTSV4RRFFQ69G5FAV)',
      links: [
        { target: { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:JHN.3.16', end: 'bible:osis:JHN.3.16' }, label: 'John 3:16' },
        { target: { kind: 'entity', entityId: 'person:john' }, label: 'John' },
      ],
    })
    const path = join(root, 'notebook', 'notes', `${note.id}.md`)
    const parsed = parseNoteFile(await readFile(path, 'utf8'))
    await writeFile(path, renderNoteFile({ ...parsed.frontMatter, futureField: { kept: true } }, parsed.body))
    await store.updateNote(note.id, { title: 'Linked reading revised' })
    const reread = parseNoteFile(await readFile(path, 'utf8'))
    assert.deepEqual(reread.frontMatter.futureField, { kept: true })
    assert.equal((await store.getNote(note.id)).links.length, 2)
    await assert.rejects(store.createNote({ links: [{ target: { kind: 'reference', corpusId: 'bible', start: 'a', end: 'a' }, label: 'Incomplete' }] }), { code: 'invalid-shape' })
  })

  test('conflicts write nothing and concurrent guarded updates serialize', async () => {
    const note = await store.createNote({ title: 'Initial' })
    const [first, second] = await Promise.allSettled([
      store.updateNote(note.id, { title: 'First', baseUpdatedAt: note.updatedAt }),
      store.updateNote(note.id, { title: 'Second', baseUpdatedAt: note.updatedAt }),
    ])
    assert.equal([first, second].filter((item) => item.status === 'fulfilled').length, 1)
    const rejected = [first, second].find((item) => item.status === 'rejected').reason
    assert.equal(rejected.code, 'version-conflict')
    assert.equal(rejected.current.title, (await store.getNote(note.id)).title)
  })

  test('delete moves a note to trash and restore returns it', async () => {
    const note = await store.createNote({ title: 'Recoverable' })
    assert.deepEqual(await store.deleteNote(note.id), { ok: true })
    assert.equal(await store.getNote(note.id), null)
    assert.equal((await store.restoreNote(note.id)).title, 'Recoverable')
  })

  test('collection depth, cycles, child deletion, and unfiling are enforced', async () => {
    const rootCollection = await store.createCollection({ title: 'Root' })
    const child = await store.createCollection({ title: 'Child', parentId: rootCollection.id })
    await assert.rejects(store.createCollection({ title: 'Too deep', parentId: child.id }), { code: 'collection-too-deep' })
    await assert.rejects(store.updateCollection(rootCollection.id, { parentId: child.id }), { code: 'invalid-shape' })
    await assert.rejects(store.deleteCollection(rootCollection.id), { code: 'collection-has-children' })
    const note = await store.createNote({ title: 'Filed', collectionId: child.id })
    assert.deepEqual(await store.deleteCollection(child.id), { ok: true, unfiledNotes: 1 })
    assert.equal((await store.getNote(note.id)).collectionId, null)
  })

  test('highlighter deletion requires reassignment or explicit highlight removal', async () => {
    const markers = await store.listHighlighters()
    const path = join(root, 'notebook', 'highlights.json')
    await writeFile(path, `${JSON.stringify({ version: 1, highlights: [{ id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', highlighterId: markers[0].id }] })}\n`)
    await assert.rejects(store.deleteHighlighter(markers[0].id), { code: 'highlighter-in-use' })
    const result = await store.deleteHighlighter(markers[0].id, { reassignTo: markers[1].id })
    assert.deepEqual(result, { ok: true, reassigned: 1, removed: 0 })
  })

  test('index rebuild gives identical links and backlinks, and malformed notes do not hide valid notes', async () => {
    const target = await store.createNote({ title: 'Target' })
    const source = await store.createNote({ title: 'Source', markdown: `[Target](memex:note/${target.id})` })
    const first = await store.getIndex()
    const firstLinks = first.linksByNote.get(source.id)
    const firstBacklinks = first.backlinksByTarget.get(`note|${target.id}`)
    store.index = null
    const rebuilt = await store.getIndex()
    assert.deepEqual(rebuilt.linksByNote.get(source.id), firstLinks)
    assert.deepEqual(rebuilt.backlinksByTarget.get(`note|${target.id}`), firstBacklinks)
    await writeFile(join(root, 'notebook', 'notes', '01ARZ3NDEKTSV4RRFFQ69G5FAA.md'), '---\nid: broken\n---\n')
    const listed = await store.listNotes()
    assert.equal(listed.notes.length, 2)
    assert.equal(listed.unreadable, 1)
  })

  test('feature links create backlinks but never passage-reference rows', async () => {
    const target = { kind: 'feature', featureKind: 'city', featureId: 'Q1218', label: 'Jerusalem', year: 117 }
    const source = await store.createNote({
      title: 'A city',
      markdown: '[Jerusalem](memex:feature/city/Q1218?label=Jerusalem&year=117)',
    })
    const backlinks = await store.backlinks('memex:feature/city/Q1218?label=Jerusalem&year=117')
    assert.deepEqual(backlinks, [{ noteId: source.id, title: 'A city', form: 'inline' }])
    assert.deepEqual(await store.referenceLinks('bible'), [])
    assert.equal(await store.linkedNoteCount(target), 1)
  })

  // Genesis 2:13–14 in the World English Bible, pinned, so highlights anchor against real text.
  const WEB_UNITS = [
    { address: 'bible:osis:GEN.2.13', displayAddress: '2:13', text: 'The name of the second river is Gihon. It is the same river that flows through the whole land of Cush.' },
    { address: 'bible:osis:GEN.2.14', displayAddress: '2:14', text: 'The name of the third river is Hiddekel. This is the one which flows in front of Assyria. The fourth river is the Euphrates.' },
  ]

  async function storeWithBible() {
    const library = new LibraryStore(root)
    await library.initialize()
    const bibleStore = new NotesStore(library, { installedEditionVersionKey: async () => 'bible:web-updated:2026-07-10', readAllUnits: async () => WEB_UNITS })
    await bibleStore.initialize()
    return bibleStore
  }

  test('removing several highlights hands them back whole, and restoring keeps their ids and notes', async () => {
    const bibleStore = await storeWithBible()
    const [promises, , , places] = await bibleStore.listHighlighters()
    const verse = await bibleStore.createHighlight({ corpusId: 'bible', editionId: 'web-updated', highlighterId: places.id, start: { address: WEB_UNITS[0].address, codePointOffset: 0 }, end: { address: WEB_UNITS[0].address, codePointOffset: Array.from(WEB_UNITS[0].text).length } })
    const words = await bibleStore.createHighlight({ corpusId: 'bible', editionId: 'web-updated', highlighterId: promises.id, start: { address: WEB_UNITS[1].address, codePointOffset: 31 }, end: { address: WEB_UNITS[1].address, codePointOffset: 39 } })
    const note = await bibleStore.createNote({ title: 'Rivers of Eden', links: [{ target: { kind: 'highlight', highlightId: verse.id }, label: 'Gihon' }] })

    // An id already gone is skipped rather than failing the rest.
    const { removed } = await bibleStore.deleteHighlights([verse.id, words.id, '01ARZ3NDEKTSV4RRFFQ69G5FAV'])
    assert.deepEqual(removed.map((item) => item.id), [verse.id, words.id])
    assert.deepEqual(await bibleStore.listHighlights({ corpus: 'bible' }), [])
    assert.deepEqual(await bibleStore.backlinks({ kind: 'highlight', highlightId: verse.id }), [{ noteId: note.id, title: 'Rivers of Eden', form: 'collected' }])

    const { restored } = await bibleStore.restoreHighlights(removed)
    assert.deepEqual(restored.map((item) => [item.id, item.createdAt, item.quote.exact]), [[verse.id, verse.createdAt, verse.quote.exact], [words.id, words.createdAt, 'Hiddekel']])
    const listed = await bibleStore.listHighlights({ corpus: 'bible' })
    assert.deepEqual(listed.map((item) => [item.id, item.status, item.linkedNoteCount]), [[verse.id, 'resolved', 1], [words.id, 'resolved', 0]])
    // Restoring twice changes nothing.
    assert.deepEqual((await bibleStore.restoreHighlights(removed)).restored, [])
  })

  test('Undo never stacks a copy on words highlighted again with the same highlighter', async () => {
    const bibleStore = await storeWithBible()
    const [marker] = await bibleStore.listHighlighters()
    const span = { corpusId: 'bible', editionId: 'web-updated', highlighterId: marker.id, start: { address: WEB_UNITS[1].address, codePointOffset: 31 }, end: { address: WEB_UNITS[1].address, codePointOffset: 39 } }
    const first = await bibleStore.createHighlight(span)
    const { removed } = await bibleStore.deleteHighlights([first.id])
    const again = await bibleStore.createHighlight(span)
    assert.deepEqual((await bibleStore.restoreHighlights(removed)).restored, [])
    assert.deepEqual((await bibleStore.listHighlights({ corpus: 'bible' })).map((item) => item.id), [again.id])
  })

  test('a note that links a highlight is a note on the verses that highlight marks', async () => {
    const bibleStore = await storeWithBible()
    const [marker] = await bibleStore.listHighlighters()
    const gihon = await bibleStore.createHighlight({ corpusId: 'bible', editionId: 'web-updated', highlighterId: marker.id, start: { address: WEB_UNITS[0].address, codePointOffset: 0 }, end: { address: WEB_UNITS[0].address, codePointOffset: 38 } })
    const note = await bibleStore.createNote({ title: 'Gihon', markdown: `See [The name of the second river is Gihon.](memex:highlight/${gihon.id}).` })
    assert.deepEqual(await bibleStore.referenceLinks('bible'), [{ start: 'bible:osis:GEN.2.13', end: 'bible:osis:GEN.2.13', noteId: note.id, title: 'Gihon' }])
    assert.deepEqual(await bibleStore.referenceLinks('odyssey'), [])
  })

  test('a restore that cannot anchor every highlight writes none of them', async () => {
    const bibleStore = await storeWithBible()
    const [marker] = await bibleStore.listHighlighters()
    const verse = await bibleStore.createHighlight({ corpusId: 'bible', editionId: 'web-updated', highlighterId: marker.id, start: { address: WEB_UNITS[0].address, codePointOffset: 0 }, end: { address: WEB_UNITS[0].address, codePointOffset: 12 } })
    const { removed } = await bibleStore.deleteHighlights([verse.id])
    const beyondTheVerse = { ...removed[0], id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', end: { address: WEB_UNITS[0].address, codePointOffset: 5_000 } }
    await assert.rejects(bibleStore.restoreHighlights([removed[0], beyondTheVerse]), { code: 'invalid-range' })
    assert.deepEqual(await bibleStore.listHighlights({ corpus: 'bible' }), [])
    await assert.rejects(bibleStore.deleteHighlights([]), { code: 'invalid-shape' })
    await assert.rejects(bibleStore.deleteHighlights(['not-an-id']), { code: 'invalid-shape' })
    await assert.rejects(bibleStore.restoreHighlights([{ ...removed[0], id: 'not-an-id' }]), { code: 'invalid-shape' })
    await assert.rejects(bibleStore.restoreHighlights([{ ...removed[0], highlighterId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }]), { code: 'unknown-highlighter' })
  })
})
