import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { LibraryStore } from '../server/library-store.mjs'
import { migrateLegacyLibrary, planLegacyMigration, resolveLegacyListNote } from '../server/notes/legacy-migration.mjs'
import { extractInlineLinks, parseNoteFile } from '../server/notes/note-format.mjs'
import { handleNotebookApi } from '../server/notes/notebook-api.mjs'
import { NotesStore } from '../server/notes/notes-store.mjs'

const LIST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const CLAIM_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW'
const COLLECTED_NOTE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAX'
const NOW = new Date('2026-10-10T12:00:00.000Z')

describe('legacy library migration', () => {
  let root
  let libraryStore
  let notesStore

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'memex-legacy-migration-'))
    libraryStore = new LibraryStore(root)
    await libraryStore.initialize()
    notesStore = new NotesStore(libraryStore, corpusService())
    await notesStore.initialize()
  })

  afterEach(async () => rm(root, { recursive: true, force: true }))

  test('dry run returns the complete plan without changing disk', async () => {
    await writeFixture(root, notesStore)
    const before = await treeSnapshot(root)
    const plan = await planLegacyMigration({ libraryStore, notesStore, now: () => NOW })
    const after = await treeSnapshot(root)

    assert.deepEqual(after, before)
    assert.equal(plan.items.length, 4)
    assert.deepEqual(plan.items.map((item) => item.kind), [
      'reading-note', 'list', 'claim', 'collected-links',
    ])
    assert.equal(plan.unresolved.length, 0)
    assert.deepEqual(plan.firstVerseNoteIds, [plan.items[0].noteId])
  })

  test('creates notes, folders, ledger, archive, snapshot origin, claim metadata, and summary once', async () => {
    await writeFixture(root, notesStore)
    const outcome = await migrateLegacyLibrary({ libraryStore, notesStore, now: () => NOW })
    assert.equal(outcome.status, 'migrated')
    assert.equal(outcome.migrated, 4)
    assert.equal(outcome.unresolved, 0)

    const collections = await notesStore.listCollections()
    assert.deepEqual(collections.map((item) => item.title).sort(), [
      'Notes on places and people', 'Reading notes', 'Saved lists',
    ])

    const listNote = await notesStore.getNote(LIST_ID)
    assert.equal(listNote.title, 'Jerusalem — search results')
    assert.deepEqual(extractInlineLinks(listNote.markdown).map((link) => link.label), [
      'Genesis 2:14', 'Genesis 2:1',
    ])
    assert.match(listNote.markdown, /Hiddekel = Tigris\./u)
    assert.match(listNote.markdown, /Matched "Jerusalem"/u)
    assert.match(listNote.markdown, /Tags: river, east/u)
    assert.deepEqual(listNote.origin, {
      kind: 'search', query: 'Jerusalem', behavior: 'snapshot',
      capturedAt: NOW.toISOString(), resultCount: 2,
    })

    const ledger = JSON.parse(await readFile(join(root, 'notebook', 'migrations.json'), 'utf8'))
    assert.equal(ledger.version, 1)
    assert.equal(ledger.items.length, 4)
    assert.ok(ledger.items.every((item) => /^[a-f0-9]{64}$/u.test(item.hash)))
    assert.equal(await resolveLegacyListNote(libraryStore, LIST_ID), LIST_ID)
    assert.equal(await resolveLegacyListNote(libraryStore, '01ARZ3NDEKTSV4RRFFQ69G5FZZ'), null)

    const migrationResponse = responseRecorder()
    await handleNotebookApi(
      { method: 'GET' }, migrationResponse,
      new URL('http://localhost/api/library/notebook/migration'),
      { notesStore, libraryStore, legacyMigration: outcome },
    )
    assert.equal(migrationResponse.statusCode, 200)
    assert.equal(JSON.parse(migrationResponse.data).status, 'migrated')
    const redirectResponse = responseRecorder()
    await handleNotebookApi(
      { method: 'GET' }, redirectResponse,
      new URL(`http://localhost/api/library/notebook/legacy-lists/${LIST_ID}`),
      { notesStore, libraryStore, legacyMigration: outcome },
    )
    assert.deepEqual(JSON.parse(redirectResponse.data), { noteId: LIST_ID })

    const archivedList = await readFile(join(root, 'legacy', '2026-10-10', 'lists', `${LIST_ID}.json`), 'utf8')
    assert.equal(JSON.parse(archivedList).title, 'Jerusalem — search results')
    assert.equal(await readFile(join(root, 'notes', 'ref-bible-osis-gen.2.1.md'), 'utf8'), 'First-verse note text.')

    const readingItem = ledger.items.find((item) => item.source.startsWith('notes/ref-'))
    const readingNote = await notesStore.getNote(readingItem.noteId)
    assert.equal(readingNote.title, 'Genesis 2:1')
    assert.equal(readingNote.markdown, [
      '- [Genesis 2:1](memex:reference/bible/bible%3Aosis%3AGEN.2.1/bible%3Aosis%3AGEN.2.1)',
      '',
      'First-verse note text.',
    ].join('\n'))

    const claimFile = parseNoteFile(await readFile(join(root, 'notebook', 'notes', `${CLAIM_ID}.md`), 'utf8'))
    assert.equal(claimFile.frontMatter.migration.years.startYear.legacy, -44)
    assert.equal(claimFile.frontMatter.migration.years.startYear.internal, -43)
    assert.equal(claimFile.frontMatter.migration.years.endYear.legacy, -43)
    assert.equal(claimFile.frontMatter.migration.years.endYear.internal, -42)
    assert.equal(claimFile.frontMatter.migration.location.type, 'Point')

    const collected = await notesStore.getNote(COLLECTED_NOTE_ID)
    assert.equal(collected.links.length, 0)
    assert.match(collected.markdown, /\*\*Collected\*\*/u)
    assert.match(collected.markdown, /Genesis 2:14/u)

    const summary = await notesStore.getNote(outcome.summaryNoteId)
    assert.equal(summary.title, 'Moved into Notes · 2026-10-10')
    assert.match(summary.markdown, /Check the verse/u)
    assert.ok(extractInlineLinks(summary.markdown).some((link) => link.target.noteId === readingItem.noteId))

    const beforeRestart = await treeSnapshot(join(root, 'notebook'))
    const second = await migrateLegacyLibrary({ libraryStore, notesStore, now: () => new Date('2026-10-11T00:00:00.000Z') })
    assert.equal(second.status, 'up-to-date')
    assert.equal(second.migrated, 4)
    assert.deepEqual(await treeSnapshot(join(root, 'notebook')), beforeRestart)
  })

  test('an activation failure restores the original notebook and leaves no ledger or archive', async () => {
    await writeFixture(root, notesStore)
    const before = await treeSnapshot(root)
    const outcome = await migrateLegacyLibrary({
      libraryStore,
      notesStore,
      now: () => NOW,
      activationHook: async ({ phase }) => {
        assert.equal(phase, 'notebook-backed-up')
        throw new Error('Injected activation failure')
      },
    })
    assert.equal(outcome.status, 'failed')
    assert.match(outcome.message, /Injected activation failure/u)
    assert.deepEqual(await treeSnapshot(root), before)
  })

  test('keeps unresolved reading text with its legacy key and lists it for review', async () => {
    await writeFile(join(root, 'notes', 'ref-unknown-lossy-key.md'), 'Unresolved text.\r\nSecond line.')
    await writeFile(join(root, 'lists', `${LIST_ID}.json`), '{not valid json')
    const outcome = await migrateLegacyLibrary({ libraryStore, notesStore, now: () => NOW })
    assert.equal(outcome.status, 'migrated')
    assert.equal(outcome.unresolved, 2)
    const ledger = JSON.parse(await readFile(join(root, 'notebook', 'migrations.json'), 'utf8'))
    const item = ledger.items.find((entry) => entry.source === 'notes/ref-unknown-lossy-key.md')
    const file = parseNoteFile(await readFile(join(root, 'notebook', 'notes', `${item.noteId}.md`), 'utf8'))
    assert.deepEqual(file.frontMatter.legacy, { key: 'unknown-lossy-key' })
    assert.equal(file.body, 'Unresolved text.\nSecond line.')
    const summary = await notesStore.getNote(outcome.summaryNoteId)
    assert.match(summary.markdown, /Needs review/u)
    assert.match(summary.markdown, /unknown-lossy-key/u)
    const invalidList = await notesStore.getNote(LIST_ID)
    assert.equal(invalidList.title, 'Saved list that needs review')
    assert.equal(invalidList.markdown, '{not valid json')
  })
})

async function writeFixture(root, notesStore) {
  await writeFile(join(root, 'notes', 'ref-bible-osis-gen.2.1.md'), 'First-verse note text.')
  const list = {
    id: LIST_ID,
    title: 'Jerusalem — search results',
    createdAt: '2026-10-09T20:43:38.198Z',
    updatedAt: '2026-10-09T20:43:38.198Z',
    source: 'query',
    mode: 'live',
    ordering: 'input',
    query: { predicates: ['Jerusalem'], ordering: 'input', sourceCoverage: [], text: 'Jerusalem', filters: {} },
    note: 'A saved search about the city.',
    entries: [
      listEntry('01ARZ3NDEKTSV4RRFFQ69G5FAY', 'bible:osis:GEN.2.14', 'Genesis 2:14', {
        note: 'Hiddekel = Tigris.', why: 'Matched "Jerusalem"', tags: ['river', 'east'],
      }),
      listEntry('01ARZ3NDEKTSV4RRFFQ69G5FAZ', 'bible:osis:GEN.2.1', 'Genesis 2:1'),
    ],
  }
  await writeFile(join(root, 'lists', `${LIST_ID}.json`), `${JSON.stringify(list, null, 2)}\n`)

  const claim = {
    id: CLAIM_ID,
    targetKind: 'place',
    targetId: 'bible:tipnr:Jerusalem',
    label: 'Jerusalem',
    authoredBy: 'user',
    sourceNote: 'Jerusalem sits at the center of this reading.',
    status: 'possible',
    geometry: { type: 'Point', coordinates: [35.2137, 31.7683] },
    temporalClaim: { startYear: -44, endYear: -43 },
    createdAt: '2026-10-09T20:43:38.198Z',
    updatedAt: '2026-10-09T20:43:38.198Z',
  }
  await writeFile(join(root, 'claims', `${CLAIM_ID}.json`), `${JSON.stringify(claim, null, 2)}\n`)

  await notesStore.createNote({
    id: COLLECTED_NOTE_ID,
    title: 'Rivers of Eden',
    markdown: 'The rivers connect several passages.',
    links: [{
      target: {
        kind: 'reference', corpusId: 'bible', workId: 'bible',
        start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14',
      },
      label: 'Genesis 2:14',
    }],
  })
}

function listEntry(id, address, displayAddress, extra = {}) {
  return {
    id,
    reference: { corpusId: 'bible', editionId: 'web-updated', start: address, end: address, displayAddress },
    note: extra.note ?? null,
    noteFileId: null,
    tags: extra.tags ?? [],
    addedAt: '2026-10-09T20:43:38.198Z',
    ...(extra.why ? { why: extra.why } : {}),
  }
}

function corpusService() {
  const labels = new Map([
    ['bible:osis:GEN.2.1', 'Genesis 2:1'],
    ['bible:osis:GEN.2.14', 'Genesis 2:14'],
  ])
  return {
    installedEditionVersionKey: async () => '',
    listCorpora: async () => [{ id: 'bible', editions: [{ id: 'web-updated', installed: true }] }],
    readAllUnits: async () => [...labels].map(([address, displayAddress]) => ({ address, displayAddress, text: 'Pinned authentic fixture text.' })),
    resolve: async (corpusId, query) => labels.has(query)
      ? { ok: true, corpusId, address: query, displayAddress: labels.get(query) }
      : { ok: false },
  }
}

async function treeSnapshot(root) {
  const values = {}
  async function walk(directory) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) values[relative(root, path).replaceAll('\\', '/')] = await readFile(path, 'utf8')
    }
  }
  await mkdir(root, { recursive: true })
  await walk(root)
  return values
}

function responseRecorder() {
  return {
    statusCode: 0,
    data: '',
    setHeader() {},
    end(value) { this.data = value },
  }
}
