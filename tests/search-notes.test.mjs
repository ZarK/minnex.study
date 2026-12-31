// SearchService end to end over a real LibraryStore and NotesStore in a temporary library:
// Notes are found by their title and their words, names rank above passages, one result per
// passage lists every edition it matched in, results page over the merged list, the book and
// kind filters, older per-verse Reading notes, and the build status a search reports.
//
// The installed books here are a stand-in corpus service carrying small pinned authentic
// records: the World English Bible (Updated) and American Standard Version texts of five
// verses, and two paragraphs of the Standard Ebooks Three Musketeers, copied verbatim from
// the installed editions. The people and places are pinned TIPNR and Three Musketeers
// records with their real ids and passage counts. Notes are reader-authored test input.

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { LibraryStore } from '../server/library-store.mjs'
import { NotesStore } from '../server/notes/notes-store.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { tokenize } from '../server/search/tokenize.mjs'

const BIBLE_UNITS = {
  'web-updated': [
    { address: 'bible:osis:GEN.2.8', displayAddress: 'Genesis 2:8', book: 'GEN', text: 'The LORD God planted a garden eastward, in Eden, and there he put the man whom he had formed.' },
    { address: 'bible:osis:GEN.2.10', displayAddress: 'Genesis 2:10', book: 'GEN', text: 'A river went out of Eden to water the garden; and from there it was parted, and became the source of four rivers.' },
    { address: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14', book: 'GEN', text: 'The name of the third river is Hiddekel. This is the one which flows in front of Assyria. The fourth river is the Euphrates.' },
    { address: 'bible:osis:GEN.4.16', displayAddress: 'Genesis 4:16', book: 'GEN', text: 'Cain left the LORD’s presence, and lived in the land of Nod, east of Eden.' },
    { address: 'bible:osis:EZK.28.13', displayAddress: 'Ezekiel 28:13', book: 'EZK', text: 'You were in Eden, the garden of God. Every precious stone adorned you: ruby, topaz, emerald, chrysolite, onyx, jasper, sapphire, turquoise, and beryl. Gold work of tambourines and of pipes was in you. They were prepared in the day that you were created.' },
  ],
  'american-standard': [
    { address: 'bible:osis:GEN.2.8', displayAddress: 'Genesis 2:8', book: 'GEN', text: 'And Jehovah God planted a garden eastward, in Eden; and there he put the man whom he had formed.' },
    { address: 'bible:osis:GEN.2.10', displayAddress: 'Genesis 2:10', book: 'GEN', text: 'And a river went out of Eden to water the garden; and from thence it was parted, and became four heads.' },
    { address: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14', book: 'GEN', text: 'And the name of the third river is Hiddekel: that is it which goeth in front of Assyria. And the fourth river is the Euphrates.' },
    { address: 'bible:osis:GEN.4.16', displayAddress: 'Genesis 4:16', book: 'GEN', text: 'And Cain went out from the presence of Jehovah, and dwelt in the land of Nod, on the east of Eden.' },
    { address: 'bible:osis:EZK.28.13', displayAddress: 'Ezekiel 28:13', book: 'EZK', text: 'Thou wast in Eden, the garden of God; every precious stone was thy covering, the sardius, the topaz, and the diamond, the beryl, the onyx, and the jasper, the sapphire, the emerald, and the carbuncle, and gold: the workmanship of thy tabrets and of thy pipes was in thee; in the day that thou wast created they were prepared.' },
  ],
}

const MUSKETEERS_UNITS = [
  { address: 'historical-literature:prose:three-musketeers/c7/u16', displayAddress: 'Chapter 7, paragraph 16', book: 'c7', text: 'As to Aramis, he dwelt in a little lodging composed of a boudoir, an eating room, and a bedroom, which room, situated, as the others were, on the ground floor, looked out upon a little fresh green garden, shady and impenetrable to the eyes of his neighbors.' },
  { address: 'historical-literature:prose:three-musketeers/c9/u29', displayAddress: 'Chapter 9, paragraph 29', book: 'c9', text: '“As well as you do, gentlemen; for I was among those who seized him in the garden at Amiens, into which M. Putange, the queen’s equerry, introduced me. I was at school at the time, and the adventure appeared to me to be cruel for the king.”' },
]

const BOOK_ORDINALS = { GEN: 0, EZK: 25 }

// The installed-book side, shaped like server/corpus/corpus-service.mjs. `gate` (when set)
// holds readAllUnits open, so a test can observe a search answering mid-build.
class PinnedCorpusService {
  constructor() {
    this.musketeersInstalled = true
    this.failReads = false
    this.gate = null
  }

  async installedEditionVersionKey() {
    const parts = ['bible:american-standard:2026-06-12', 'bible:web-updated:2026-06-12']
    if (this.musketeersInstalled) parts.push('three-musketeers:robson-standard-ebooks:2026-09-20')
    return parts.sort().join('|')
  }

  async listCorpora() {
    return [
      {
        id: 'bible',
        label: 'Bible',
        editions: [
          { id: 'web-updated', label: 'World English Bible Updated', installed: true },
          { id: 'american-standard', label: 'American Standard Version (1901)', installed: true },
          { id: 'ebible-eng-kjv', label: 'King James Version with Apocrypha', installed: false },
        ],
      },
      {
        id: 'historical-literature',
        label: 'Historical literature',
        works: [{ id: 'three-musketeers', title: 'The Three Musketeers' }],
        editions: [{ id: 'robson-standard-ebooks', workId: 'three-musketeers', label: 'Robson translation (Standard Ebooks)', installed: this.musketeersInstalled }],
      },
    ]
  }

  async readAllUnits(corpusId, editionId) {
    if (this.gate) await this.gate
    if (this.failReads) throw new Error('The installed edition could not be read.')
    if (corpusId === 'bible') return BIBLE_UNITS[editionId] ?? []
    if (corpusId === 'historical-literature') return MUSKETEERS_UNITS
    return []
  }

  addressSortKey(corpusId, address) {
    if (corpusId === 'bible') {
      const [book, chapter, verse] = address.split(':').pop().split('.')
      return [BOOK_ORDINALS[book], Number(chapter), Number(verse)]
    }
    const [, chapter, paragraph] = address.split(':').pop().match(/\/c(\d+)\/u(\d+)$/)
    return [Number(chapter), Number(paragraph)]
  }

  async resolve(corpusId, text) {
    if (corpusId === 'bible' && text === 'Genesis 2:14') return { ok: true, address: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14', scope: 'verse' }
    return { ok: false, reason: 'unparseable' }
  }

  async tableOfContents() {
    return { books: [] }
  }
}

// People and places, shaped like server/graph/graph-service.mjs (listEntities pages and
// entityPassages counts), from the installed TIPNR and Three Musketeers records.
const ENTITIES = {
  bible: [
    { id: 'bible:tipnr:Abraham@Gen.11.26-1Pe', label: 'Abraham', kind: 'person', anchor: 'Genesis 11:26', passages: 299 },
    { id: 'bible:tipnr:Eden@2Ch.29.12', label: 'Eden', kind: 'person', anchor: '2 Chronicles 29:12', passages: 1 },
    { id: 'bible:tipnr:Eden@2Ch.31.15', label: 'Eden', kind: 'person', anchor: '2 Chronicles 31:15', passages: 1 },
    { id: 'bible:tipnr:Eden@2Ki.19.12-Ezk', label: 'Eden', kind: 'place', anchor: '2 Kings 19:12', passages: 3 },
    { id: 'bible:tipnr:Eden@Gen.2.8-Jol', label: 'Eden', kind: 'place', anchor: 'Genesis 2:8', passages: 13 },
  ],
  'historical-literature': [
    { id: 'three-musketeers:person:d-artagnan', workId: 'three-musketeers', label: 'd’Artagnan', kind: 'person', anchor: 'Preface, paragraph 1', passages: 1629 },
  ],
}

class PinnedGraphService {
  constructor() {
    this.passageLookups = 0
  }

  async listEntities(corpusId, { cap = 50, offset = 0 } = {}) {
    const all = ENTITIES[corpusId] ?? []
    const entities = all.slice(offset, offset + cap).map(({ passages: _passages, ...entity }) => entity)
    return { entities, total: all.length, truncated: offset + cap < all.length }
  }

  async entityPassages(id) {
    this.passageLookups += 1
    for (const entities of Object.values(ENTITIES)) {
      const found = entities.find((entity) => entity.id === id)
      if (found) return { entity: { id }, references: [], datedEvents: [], counts: { references: found.passages, datedEvents: 0 } }
    }
    return null
  }
}

const RIVERS_OF_EDEN = 'The third river is the Hiddekel, which later readers took to be the Tigris. See [Genesis 2:14](memex:reference/bible/bible%3Aosis%3AGEN.2.14/bible%3Aosis%3AGEN.2.14)  and compare [Euphrates](memex:entity/bible%3Atipnr%3AEuphrates%40Gen.2.14-Rev) .'

describe('search over notes, people and places, and passages', () => {
  let root
  let libraryStore
  let notesStore
  let corpusService
  let graphService
  let service

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'memex-search-notes-'))
    libraryStore = new LibraryStore(join(root, 'library'))
    await libraryStore.initialize()
    corpusService = new PinnedCorpusService()
    notesStore = new NotesStore(libraryStore, corpusService)
    await notesStore.initialize()
    graphService = new PinnedGraphService()
    service = new SearchService(corpusService, libraryStore, notesStore, graphService)
  })

  afterEach(async () => rm(root, { recursive: true, force: true }))

  test('names rank first: "Eden" finds the places and people named Eden and the note "Rivers of Eden" before Genesis 2:8', async () => {
    const note = await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })

    const response = await service.search({ q: 'Eden', limit: 20 })
    assert.equal(response.indexStatus, 'ready')
    assert.equal(response.building, null)

    const keys = response.results.map((result) => result.key)
    assert.deepEqual(keys, [
      // Exact names, the most-mentioned first.
      'entity:bible:tipnr:Eden@Gen.2.8-Jol',
      'entity:bible:tipnr:Eden@2Ki.19.12-Ezk',
      'entity:bible:tipnr:Eden@2Ch.29.12',
      'entity:bible:tipnr:Eden@2Ch.31.15',
      // A note whose title holds every typed word.
      `note:${note.id}`,
      // Then passages, one per passage, in book order.
      'passage:bible:bible:osis:GEN.2.8',
      'passage:bible:bible:osis:GEN.2.10',
      'passage:bible:bible:osis:GEN.4.16',
      'passage:bible:bible:osis:EZK.28.13',
    ])
    assert.deepEqual(response.counts.byKind, { entities: 4, map: 0, notes: 1, passages: 4 })
    assert.equal(response.total, 9)

    const garden = response.results[0]
    assert.equal(garden.title, 'Eden')
    assert.equal(garden.entityId, 'bible:tipnr:Eden@Gen.2.8-Jol')
    assert.equal(garden.detail, 'Place · 13 passages')
    assert.equal(garden.bookLabel, 'Bible')
    assert.equal(response.results[2].detail, 'Person · 1 passage')

    const noteResult = response.results[4]
    assert.equal(noteResult.noteId, note.id)
    assert.equal(noteResult.title, 'Rivers of Eden')
    assert.equal(noteResult.updatedAt, note.updatedAt)
    // The snippet reads as the reader sees the note: link chips are their labels.
    assert.match(noteResult.snippet, /See Genesis 2:14 and compare Euphrates/)
    assert.doesNotMatch(noteResult.snippet, /memex:/)
  })

  test('a note is found by words of its body, and a note written after the last search is found at once', async () => {
    await service.search({ q: 'Hiddekel' })
    const note = await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })

    const response = await service.search({ q: 'Tigris' })
    assert.deepEqual(response.results.map((result) => result.key), [`note:${note.id}`])
    const [result] = response.results
    for (const occurrence of result.occurrences) {
      assert.equal(tokenize(result.snippet.slice(occurrence.start, occurrence.start + occurrence.length))[0].token, 'tigris')
    }

    await notesStore.updateNote(note.id, { markdown: `${RIVERS_OF_EDEN}\n\nThe Gihon is the second river.` })
    const changed = await service.search({ q: 'Gihon' })
    assert.deepEqual(changed.results.map((entry) => entry.key), [`note:${note.id}`], 'an edited note is searched by its new words')
  })

  test('one result per passage lists every edition it matched in, with the snippet of the edition that matched best', async () => {
    const both = await service.search({ q: 'Eden', kind: 'passages' })
    const genesis = both.results.find((result) => result.address === 'bible:osis:GEN.2.8')
    assert.deepEqual(genesis.editions, ['web-updated', 'american-standard'])
    // Equal occurrences in both: the book's default edition (the first installed) speaks.
    assert.equal(genesis.editionId, 'web-updated')
    assert.equal(genesis.snippet, BIBLE_UNITS['web-updated'][0].text)
    assert.equal(both.results.filter((result) => result.address === 'bible:osis:GEN.2.8').length, 1)

    const jehovah = await service.search({ q: 'Jehovah' })
    assert.deepEqual(jehovah.results.map((result) => [result.address, result.editions]), [
      ['bible:osis:GEN.2.8', ['american-standard']],
      ['bible:osis:GEN.4.16', ['american-standard']],
    ])
    assert.ok(jehovah.results.every((result) => result.editionId === 'american-standard'))

    // Genesis 2:10 says "and" twice in the World English Bible and three times in the
    // American Standard Version: the edition with more matches gives the snippet.
    const and = await service.search({ q: 'and', kind: 'passages', limit: 20 })
    const river = and.results.find((result) => result.address === 'bible:osis:GEN.2.10')
    assert.deepEqual(river.editions, ['web-updated', 'american-standard'])
    assert.equal(river.editionId, 'american-standard')
    assert.equal(river.reference, undefined, 'the server sends ids; the client builds the reference')
    assert.equal(river.snippet.startsWith('And a river went out of Eden'), true)
    // Occurrences point into the snippet itself, so each one is the matched word.
    assert.ok(river.occurrences.length >= 2)
    for (const occurrence of river.occurrences) {
      assert.equal(river.snippet.slice(occurrence.start, occurrence.start + occurrence.length).toLowerCase(), 'and')
    }
  })

  test('total counts the merged list, and offset/limit page over it in order', async () => {
    await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })
    const whole = await service.search({ q: 'Eden', limit: 50 })
    const pages = []
    for (let offset = 0; offset < whole.total; offset += 2) {
      const page = await service.search({ q: 'Eden', offset, limit: 2 })
      assert.equal(page.total, whole.total)
      pages.push(...page.results.map((result) => result.key))
    }
    assert.deepEqual(pages, whole.results.map((result) => result.key))
    assert.deepEqual((await service.search({ q: 'Eden', offset: whole.total, limit: 5 })).results, [])
  })

  test('the book filter keeps one book’s passages and lists every book with matches', async () => {
    const all = await service.search({ q: 'garden', limit: 20 })
    assert.deepEqual(all.books, [
      { id: 'bible', label: 'Bible', count: 3 },
      { id: 'three-musketeers', label: 'The Three Musketeers', count: 2 },
    ])

    const musketeers = await service.search({ q: 'garden', book: 'The Three Musketeers', limit: 20 })
    assert.deepEqual(musketeers.results.map((result) => result.address), [
      'historical-literature:prose:three-musketeers/c7/u16',
      'historical-literature:prose:three-musketeers/c9/u29',
    ])
    assert.equal(musketeers.counts.byKind.passages, 2)
    assert.equal(musketeers.total, 2)
    assert.deepEqual(musketeers.books, all.books, 'the menu still offers every book')
    assert.equal(musketeers.results[0].bookLabel, 'The Three Musketeers')

    const byId = await service.search({ q: 'garden', book: 'bible', limit: 20 })
    assert.ok(byId.results.every((result) => result.corpusId === 'bible'))
    assert.equal(byId.total, 3)

    // People and places belong to a book too.
    const edenInMusketeers = await service.search({ q: 'Eden', book: 'The Three Musketeers' })
    assert.equal(edenInMusketeers.counts.byKind.entities, 0)

    const unknown = await service.search({ q: 'garden', book: 'Book of Nothing' })
    assert.equal(unknown.counts.byKind.passages, 0, 'a book that is not installed keeps nothing')
  })

  test('the kind filter keeps one kind while counts still report every kind', async () => {
    await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })
    for (const [kind, expected] of [['entities', 'entity'], ['notes', 'note'], ['passages', 'passage']]) {
      const response = await service.search({ q: 'Eden', kind })
      assert.ok(response.results.length > 0)
      assert.ok(response.results.every((result) => result.kind === expected), `${kind} keeps only ${expected} results`)
      assert.deepEqual(response.counts.byKind, { entities: 4, map: 0, notes: 1, passages: 4 })
      assert.equal(response.total, response.counts.byKind[kind])
    }
    // Study Lists are not searched any more; the old kind finds nothing.
    assert.equal((await service.search({ q: 'Eden', kind: 'list' })).total, 0)
  })

  test('edition:ASV keeps passages of that edition, named by its initials', async () => {
    const response = await service.search({ q: 'Eden edition:ASV', limit: 20 })
    const passages = response.results.filter((result) => result.kind === 'passage')
    assert.equal(passages.length, 4)
    assert.ok(passages.every((result) => result.editionId === 'american-standard' && result.editions.length === 1))
    assert.equal(response.counts.byKind.entities, 4, 'the edition narrows passages, not the people and places the words find')

    const web = await service.search({ q: 'Eden edition:WEB', kind: 'passages' })
    assert.ok(web.results.every((result) => result.editionId === 'web-updated'))
  })

  test('names compare by their words, whatever the apostrophe or accents', async () => {
    const response = await service.search({ q: "d'Artagnan" })
    assert.equal(response.results[0].entityId, 'three-musketeers:person:d-artagnan')
    assert.equal(response.results[0].title, 'd’Artagnan')
    assert.equal(response.results[0].detail, 'Person · 1,629 passages')
  })

  test('a typed reference opens with its own passage first, then a note named by it', async () => {
    await libraryStore.saveReferenceNote('bible:osis:GEN.2.14', 'Hiddekel is the Tigris in later translations.')
    const response = await service.search({ q: 'Genesis 2:14' })
    assert.equal(response.results[0].key, 'passage:bible:bible:osis:GEN.2.14')
    assert.equal(response.results[1].kind, 'note')
    assert.equal(response.results[1].title, 'Genesis 2:14')
  })

  test('a per-verse Reading note from before Notes is titled by its verse and opens it, until it has moved into Notes', async () => {
    await libraryStore.saveReferenceNote('bible:osis:GEN.2.14', 'Hiddekel is the Tigris in later translations.')

    const before = await service.search({ q: 'Tigris' })
    assert.equal(before.results.length, 1)
    const [legacy] = before.results
    assert.equal(legacy.kind, 'note')
    assert.equal(legacy.readingNote, true)
    assert.equal(legacy.title, 'Genesis 2:14')
    assert.equal(legacy.noteId, undefined, 'it is not a Note yet, so it never opens in Notes')
    assert.equal(legacy.corpusId, 'bible')
    assert.equal(legacy.address, 'bible:osis:GEN.2.14')
    assert.doesNotMatch(JSON.stringify(legacy), /ref:|bible-osis-gen/, 'the storage key never shows')

    // The move into Notes lists the file in the notebook's migration ledger.
    await writeFile(join(root, 'library', 'notebook', 'migrations.json'), JSON.stringify({
      version: 1,
      migratedAt: new Date().toISOString(),
      items: [{ source: 'notes/ref-bible-osis-gen.2.14.md', hash: 'sha256-of-the-file', noteId: '01K8Z6Q4M1X2Y3Z4A5B6C7D8E9' }],
    }))
    service.markLibraryDirty()
    const after = await service.search({ q: 'Tigris' })
    assert.equal(after.total, 0, 'a moved Reading note shows once, as its Note')
  })

  test('archived notes stay out unless asked for, and folders, tags and note: narrow to notes', async () => {
    const folder = await notesStore.createCollection({ title: 'Genesis class' })
    const archived = await notesStore.createNote({ title: 'Old thoughts on Eden', markdown: 'Where was the garden?', archived: true })
    const filed = await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN, collectionId: folder.id, tags: ['rivers'] })

    const plain = await service.search({ q: 'Eden', kind: 'notes' })
    assert.deepEqual(plain.results.map((result) => result.noteId), [filed.id])
    assert.equal(plain.results[0].folder, 'Genesis class')

    const withArchived = await service.search({ q: 'Eden', kind: 'notes', archived: true })
    assert.deepEqual(new Set(withArchived.results.map((result) => result.noteId)), new Set([filed.id, archived.id]))

    assert.deepEqual((await service.search({ q: 'folder:Genesis' })).results.map((result) => result.noteId), [filed.id])
    assert.deepEqual((await service.search({ q: 'tag:rivers' })).results.map((result) => result.noteId), [filed.id])
    const noteField = await service.search({ q: 'note:Hiddekel' })
    assert.deepEqual(noteField.results.map((result) => result.noteId), [filed.id], 'note: searches notes only')
    // The folder's title is searchable words of its notes.
    assert.ok((await service.search({ q: 'Genesis class' })).results.some((result) => result.noteId === filed.id))
  })

  test('Study Lists are no longer searched', async () => {
    await libraryStore.createList({ title: 'Distinctive Eden study', source: 'user' })
    const response = await service.search({ q: 'Distinctive' })
    assert.equal(response.total, 0)
  })

  test('a search during a build answers with what is ready and says the build is running', async () => {
    const quick = new SearchService(corpusService, libraryStore, notesStore, graphService, { buildWaitMs: 20 })
    await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })
    let release
    corpusService.gate = new Promise((resolve) => { release = resolve })

    const during = await quick.search({ q: 'Eden' })
    assert.equal(during.indexStatus, 'building')
    // The first build after a start covers every book, so it has no single name.
    assert.deepEqual(during.building, { bookLabel: null })
    assert.ok(during.results.some((result) => result.kind === 'note'), 'notes answer while books are added')
    assert.equal(during.counts.byKind.passages, 0)

    release()
    corpusService.gate = null
    await quick.rebuild()
    const ready = await quick.search({ q: 'Eden' })
    assert.equal(ready.indexStatus, 'ready')
    assert.equal(ready.building, null)
    assert.equal(ready.counts.byKind.passages, 4)

    // Adding exactly one book names it.
    corpusService.musketeersInstalled = false
    await quick.refreshInstalledCorpora()
    corpusService.musketeersInstalled = true
    corpusService.gate = new Promise((resolve) => { release = resolve })
    const adding = await quick.search({ q: 'garden' })
    assert.equal(adding.indexStatus, 'building')
    assert.deepEqual(adding.building, { bookLabel: 'The Three Musketeers' })
    release()
    corpusService.gate = null
    await quick.refreshInstalledCorpora()
    assert.equal((await quick.search({ q: 'garden' })).books.length, 2)
  })

  test('a failed build reports an error while notes still answer, and the next search retries', async () => {
    await notesStore.createNote({ title: 'Rivers of Eden', markdown: RIVERS_OF_EDEN })
    corpusService.failReads = true
    const failed = await service.search({ q: 'Eden' })
    assert.equal(failed.indexStatus, 'error')
    assert.ok(failed.results.some((result) => result.kind === 'note'))

    corpusService.failReads = false
    const retried = await service.search({ q: 'Eden' })
    assert.equal(retried.indexStatus, 'ready')
    assert.equal(retried.counts.byKind.passages, 4)
  })

  test('an empty query answers with nothing and starts no build', async () => {
    const response = await service.search({ q: '   ' })
    assert.equal(response.total, 0)
    assert.deepEqual(response.results, [])
    assert.equal((await service.status()).indexStatus, 'empty')
  })
})
