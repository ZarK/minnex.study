import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { LibraryStore } from '../server/library-store.mjs'
import { extractInlineLinks } from '../server/notes/note-format.mjs'
import { handleNotebookApi } from '../server/notes/notebook-api.mjs'
import { NotesStore } from '../server/notes/notes-store.mjs'

const passage = (address, label) => ({
  target: { kind: 'reference', corpusId: 'bible', workId: 'bible', start: address, end: address },
  label,
})

describe('appending captures to Note text', () => {
  let root
  let libraryStore
  let store

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'memex-note-append-'))
    libraryStore = new LibraryStore(root)
    await libraryStore.initialize()
    store = new NotesStore(libraryStore, { installedEditionVersionKey: async () => '' })
    await store.initialize()
  })

  afterEach(async () => rm(root, { recursive: true, force: true }))

  test('appends to an empty Note and keeps parsed link order when more items follow existing text', async () => {
    const note = await store.createNote({})
    const first = await store.appendToNote(note.id, { items: [passage('bible:osis:GEN.2.14', 'Genesis 2:14')] })
    assert.equal(first.markdown, '- [Genesis 2:14](memex:reference/bible/bible%3Aosis%3AGEN.2.14/bible%3Aosis%3AGEN.2.14)')

    const second = await store.appendToNote(note.id, {
      heading: 'Eden [map] *set*',
      items: [
        passage('bible:osis:GEN.2.10', 'Genesis [2]:10'),
        { target: { kind: 'entity', entityId: 'bible:tipnr:Euphrates' }, label: 'Euphrates' },
      ],
    })
    assert.equal(second.markdown.includes('\n\n**Eden \\[map\\] \\*set\\***\n'), true)
    assert.deepEqual(extractInlineLinks(second.markdown).map((link) => link.label), [
      'Genesis 2:14', 'Genesis [2]:10', 'Euphrates',
    ])
  })

  test('keeps existing prose and writes each quote line before its highlight bullet', async () => {
    const note = await store.createNote({ title: 'Highlights', markdown: 'Existing prose.\n\n\n' })
    const updated = await store.appendToNote(note.id, {
      items: [{
        target: { kind: 'highlight', highlightId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
        label: 'A kept highlight',
        quote: 'First line\nSecond line',
      }],
    })
    assert.equal(updated.markdown, [
      'Existing prose.', '', '> First line', '> Second line',
      '- [A kept highlight](memex:highlight/01ARZ3NDEKTSV4RRFFQ69G5FAV)',
    ].join('\n'))
  })

  test('passages added one by one after a list continue that list', async () => {
    const note = await store.createNote({ title: 'Rivers', markdown: 'The four rivers.\n\n- [Genesis 2:10](memex:reference/bible/bible%3Aosis%3AGEN.2.10/bible%3Aosis%3AGEN.2.10)\n\n' })
    await store.appendToNote(note.id, { items: [passage('bible:osis:GEN.2.14', 'Genesis 2:14')] })
    const updated = await store.appendToNote(note.id, { items: [passage('bible:osis:GEN.2.15', 'Genesis 2:15')] })
    assert.equal(updated.markdown, [
      'The four rivers.',
      '',
      '- [Genesis 2:10](memex:reference/bible/bible%3Aosis%3AGEN.2.10/bible%3Aosis%3AGEN.2.10)',
      '- [Genesis 2:14](memex:reference/bible/bible%3Aosis%3AGEN.2.14/bible%3Aosis%3AGEN.2.14)',
      '- [Genesis 2:15](memex:reference/bible/bible%3Aosis%3AGEN.2.15/bible%3Aosis%3AGEN.2.15)',
    ].join('\n'))
    // After prose, a heading, a quoted highlight, a different bullet, or inside a code fence,
    // a capture starts its own block.
    const prose = await store.createNote({ markdown: 'Just words.' })
    assert.equal((await store.appendToNote(prose.id, { items: [passage('bible:osis:GEN.2.14', 'Genesis 2:14')] })).markdown.split('\n')[1], '')
    const headed = await store.appendToNote(note.id, { heading: 'Eden', items: [passage('bible:osis:GEN.2.8', 'Genesis 2:8')] })
    assert.match(headed.markdown, /GEN\.2\.15\)\n\n\*\*Eden\*\*\n- \[Genesis 2:8\]/)
    const quoted = await store.appendToNote(note.id, { items: [{ target: { kind: 'highlight', highlightId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, label: 'Kept', quote: 'The words' }] })
    assert.match(quoted.markdown, /GEN\.2\.8\)\n\n> The words\n- \[Kept\]/)
    const starred = await store.createNote({ markdown: '* [Genesis 2:10](memex:reference/bible/bible%3Aosis%3AGEN.2.10/bible%3Aosis%3AGEN.2.10)' })
    assert.match((await store.appendToNote(starred.id, { items: [passage('bible:osis:GEN.2.14', 'Genesis 2:14')] })).markdown, /\)\n\n- \[Genesis 2:14\]/)
    const fenced = await store.createNote({ markdown: '```\n- not a list' })
    assert.match((await store.appendToNote(fenced.id, { items: [passage('bible:osis:GEN.2.14', 'Genesis 2:14')] })).markdown, /list\n\n- \[Genesis 2:14\]/)
  })

  test('a stale version and an invalid target write nothing', async () => {
    const note = await store.createNote({ title: 'Guarded', markdown: 'Before' })
    const current = await store.updateNote(note.id, { markdown: 'Current' })
    await assert.rejects(store.appendToNote(note.id, {
      baseUpdatedAt: note.updatedAt,
      items: [passage('bible:osis:JHN.3.16', 'John 3:16')],
    }), (error) => error.code === 'version-conflict' && error.current.updatedAt === current.updatedAt)
    assert.equal((await store.getNote(note.id)).markdown, 'Current')

    await assert.rejects(store.appendToNote(note.id, {
      items: [{ target: { kind: 'feature', featureKind: 'site', featureId: 'x', label: 'X' }, label: 'X' }],
    }), { code: 'invalid-shape' })
    assert.equal((await store.getNote(note.id)).markdown, 'Current')
  })

  test('the append route returns the updated Note inside the fixed response object', async () => {
    const note = await store.createNote({ title: 'API' })
    const request = Readable.from([Buffer.from(JSON.stringify({ items: [passage('bible:osis:ACT.17.16', 'Acts 17:16')] }))])
    request.method = 'POST'
    const response = responseRecorder()
    await handleNotebookApi(
      request,
      response,
      new URL(`http://localhost/api/library/notebook/notes/${note.id}/append`),
      { notesStore: store, libraryStore, legacyMigration: null },
    )
    assert.equal(response.statusCode, 200)
    const body = JSON.parse(response.data)
    assert.equal(body.note.id, note.id)
    assert.match(body.note.markdown, /Acts 17:16/u)
  })
})

function responseRecorder() {
  return {
    statusCode: 0,
    data: '',
    setHeader() {},
    end(value) { this.data = value },
  }
}
