import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { cp, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

// A copy of an application data root with authentic installed corpora. These tests copy the
// pinned assets they need out of it and never write to it; without it they skip.
const AUTHENTIC_ROOT = process.env.MEMEX_STUDY_AUTHENTIC_HOME ?? ''

describe('universal link suggestions with installed authentic data', () => {
  let fixture, library, child, baseUrl, cookie, corpora
  before(async () => {
    if (!AUTHENTIC_ROOT) return
    try { await stat(AUTHENTIC_ROOT) } catch { return }
    library = await mkdtemp(join(tmpdir(), 'memex-suggestion-library-'))
    // The installed resources go where the server keeps them: its cache folder.
    fixture = await fixtureFor(['web-updated', 'odyssey-editions', 'odyssey-annotations'], studyFolders(studyEnv(library, { MEMEX_STUDY_HOME: library })).resources)
    const port = await freePort(); child = spawn(process.execPath, ['server/study-server.mjs'], { cwd: resolve('.'), env: studyEnv(library, { MEMEX_STUDY_HOME: library, PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const errors = []; child.stderr.on('data', (chunk) => errors.push(chunk)); await wait(child, port, errors)
    baseUrl = `http://127.0.0.1:${port}`; cookie = await studyCookie(baseUrl, studyEnv(library, { MEMEX_STUDY_HOME: library }))
    corpora = (await get('/api/corpora')).body.corpora
  })
  after(async () => { if (child?.exitCode === null) { const exited = new Promise((done) => child.once('exit', done)); child.kill(); await exited } if (fixture) await rm(fixture, { recursive: true, force: true }); if (library) await rm(library, { recursive: true, force: true }) })
  async function request(method, path, value) { const response = await fetch(`${baseUrl}${path}`, { method, headers: { cookie, origin: baseUrl, ...(value === undefined ? {} : { 'content-type': 'application/json' }) }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) }); return { status: response.status, body: await response.json() } }
  async function get(path) { return request('GET', path) }

  test('John 3:16 resolves to one edition-deduplicated passage suggestion', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const response = await get(`/api/library/notebook/link-suggestions?${new URLSearchParams({ q: 'John 3:16' })}`)
    assert.equal(response.status, 200)
    const passages = response.body.suggestions.filter((item) => item.group === 'passages')
    assert.equal(passages.length, 1)
    assert.equal(passages[0].target.kind, 'reference')
    assert.ok(passages[0].editionCount >= 1)
    const invalid = await get('/api/library/notebook/link-suggestions?q=test&limit=0')
    assert.equal(invalid.status, 400)
    assert.equal(invalid.body.error.code, 'invalid-shape')
  })

  test('suggests an installed entity without fabricating its target', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const directory = await get('/api/graph/entities?corpus=odyssey&cap=1')
    const entity = directory.body.entities?.[0]
    if (!entity) return t.skip('The installed Odyssey graph has no entity entries.')
    const response = await get(`/api/library/notebook/link-suggestions?${new URLSearchParams({ q: entity.label })}`)
    const suggestion = response.body.suggestions.find((item) => item.target.kind === 'entity' && item.target.entityId === entity.id)
    assert.ok(suggestion)
    assert.equal(suggestion.label, entity.label)
  })

  test('suggests reader-authored Notes and exact Highlights and reports linked-note counts', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const note = await request('POST', '/api/library/notebook/notes', { title: 'Covenant reflections' })
    const bible = corpora.find((item) => item.id === 'bible'); const edition = bible?.editions.find((item) => item.installed)
    const passage = (await get(`/api/corpora/bible/passage?${new URLSearchParams({ editions: edition.id, address: 'bible:osis:JHN.3' })}`)).body.editions[0].units
    const unit = passage.find((item) => item.address.endsWith('.16'))
    const marker = (await get('/api/library/notebook/highlighters')).body.highlighters[0]
    const highlight = await request('POST', '/api/library/notebook/highlights', { corpusId: 'bible', editionId: edition.id, highlighterId: marker.id, start: { address: unit.address, codePointOffset: 0 }, end: { address: unit.address, codePointOffset: Math.min(18, Array.from(unit.text).length) } })
    assert.equal(highlight.status, 201)
    await request('POST', `/api/library/notebook/notes/${note.body.id}/links`, { target: { kind: 'highlight', highlightId: highlight.body.id }, label: highlight.body.quote.exact })
    const notes = await get(`/api/library/notebook/link-suggestions?${new URLSearchParams({ q: 'Covenant' })}`)
    assert.ok(notes.body.suggestions.some((item) => item.target.noteId === note.body.id))
    const exact = await get(`/api/library/notebook/link-suggestions?${new URLSearchParams({ q: highlight.body.quote.exact })}`)
    const suggestion = exact.body.suggestions.find((item) => item.target.highlightId === highlight.body.id)
    assert.ok(suggestion)
    assert.equal(suggestion.linkedNoteCount, 1)
    const recent = await get('/api/library/notebook/link-suggestions?q=')
    assert.ok(recent.body.suggestions.every((item) => ['note', 'highlight'].includes(item.target.kind)))
  })
})

async function fixtureFor(ids, root) { await mkdir(root, { recursive: true });for (const name of ['active', 'versions', 'state', 'attempts', 'indexes', 'map-backgrounds']) await mkdir(join(root, name), { recursive: true }); for (const id of ids) { const source = join(AUTHENTIC_ROOT, 'active', `${id}.json`); const manifest = JSON.parse(await readFile(source, 'utf8')); await cp(source, join(root, 'active', `${id}.json`)); await cp(join(AUTHENTIC_ROOT, 'versions', manifest.directory), join(root, 'versions', manifest.directory), { recursive: true }); try { await cp(join(AUTHENTIC_ROOT, 'state', `${id}.json`), join(root, 'state', `${id}.json`)) } catch {} } return root }
async function freePort() { const server = createServer(); await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) }); const port = server.address().port; await new Promise((done) => server.close(done)); return port }
async function wait(child, port, errors) { const deadline = Date.now() + 30_000; while (Date.now() < deadline) { if (child.exitCode !== null) throw new Error(Buffer.concat(errors).toString('utf8')); try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return } catch {} await new Promise((done) => setTimeout(done, 50)) } throw new Error(`Server did not start: ${Buffer.concat(errors).toString('utf8')}`) }

// The Highlights shelf names where each highlight starts and ends through each book's own
// adapter: a chaptered novel's "c49/u3" reads "Chapter 49, paragraph 3", as Reading shows it.
test('highlights are labelled with the names their books give their addresses', async () => {
  const { LinkResolver } = await import('../server/notes/link-resolver.mjs')
  const { getCorpusEntry } = await import('../server/corpus/corpus-registry.mjs')
  const tocIndex = { work: 'three-musketeers', books: new Map([['c49', { title: 'Chapter 49', units: 40 }]]), titles: new Map() }
  const corpusService = { resolve: async (corpusId, address) => getCorpusEntry(corpusId).adapter.resolveQuery(address, tocIndex) }
  const resolver = new LinkResolver({}, corpusService, {})
  const [novel, unknown] = await resolver.labelHighlights([
    { id: 'a', corpusId: 'historical-literature', canonicalStart: 'historical-literature:prose:three-musketeers/c49/u3', canonicalEnd: 'historical-literature:prose:three-musketeers/c49/u5' },
    { id: 'b', corpusId: 'historical-literature', canonicalStart: 'not an address', canonicalEnd: 'not an address' },
  ])
  assert.deepEqual([novel.startLabel, novel.endLabel], ['Chapter 49, paragraph 3', 'Chapter 49, paragraph 5'])
  // An address its book cannot name gets no label rather than a guessed one.
  assert.equal('startLabel' in unknown, false)
})

// A Bible highlight's address ("bible:osis:JHN.3.18") is named through the reference a reader
// would type ("JHN.3.18"), which is what the Bible's own resolver reads.
test('a highlight is named through the reference after its book and scheme when the whole address is not', async () => {
  const { LinkResolver } = await import('../server/notes/link-resolver.mjs')
  const asked = []
  const corpusService = { resolve: async (corpusId, query) => { asked.push(`${corpusId} ${query}`); return query === 'JHN.3.18' ? { ok: true, displayAddress: 'John 3:18' } : { ok: false, reason: 'unparseable' } } }
  const resolver = new LinkResolver({}, corpusService, {})
  const [john] = await resolver.labelHighlights([{ id: 'c', corpusId: 'bible', canonicalStart: 'bible:osis:JHN.3.18', canonicalEnd: 'bible:osis:JHN.3.18' }])
  assert.deepEqual([john.startLabel, john.endLabel], ['John 3:18', 'John 3:18'])
  assert.deepEqual(asked, ['bible bible:osis:JHN.3.18', 'bible JHN.3.18'], 'each address is asked about once')
})

// A note's Read view names a highlight by where it was marked ("John 3:18"), as the Highlights
// shelf does, never by the words the note stored when the highlight was added to it.
test('a note’s highlight link carries the names of where the highlight starts and ends', async () => {
  const { LinkResolver } = await import('../server/notes/link-resolver.mjs')
  const highlight = { id: 'h1', corpusId: 'bible', editionId: 'web-updated', highlighterId: 'promises', canonicalStart: 'bible:osis:JHN.3.18', canonicalEnd: 'bible:osis:JHN.3.18', quote: { exact: 'He who believes in him is not judged.' } }
  const stored = { form: 'collected', id: 'link-1', position: 0, target: { kind: 'highlight', highlightId: 'h1' }, label: 'He who believes in him is not judged. He who doesn’ t believe has been judged a…' }
  const notesStore = {
    getNote: async (id) => (id === 'n1' ? { id: 'n1', title: 'Light and judgment in John 3' } : null),
    getIndex: async () => ({ linksByNote: new Map([['n1', [stored]]]), backlinksByTarget: new Map(), marksByNote: new Map() }),
    getHighlight: async (id) => (id === 'h1' ? highlight : null),
    listHighlighters: async () => [{ id: 'promises', label: 'Promises' }],
  }
  const corpusService = {
    listCorpora: async () => [{ id: 'bible', label: 'Bible', editions: [{ id: 'web-updated', label: 'World English Bible Updated', installed: true }] }],
    resolve: async (_corpusId, query) => (query === 'JHN.3.18' ? { ok: true, displayAddress: 'John 3:18' } : { ok: false, reason: 'unparseable' }),
  }
  const { links } = await new LinkResolver(notesStore, corpusService, {}).context('n1')
  assert.equal(links[0].label, stored.label, 'the note’s own words are kept as written')
  assert.deepEqual([links[0].highlight.startLabel, links[0].highlight.endLabel], ['John 3:18', 'John 3:18'])
  assert.equal(links[0].detail, 'Promises · World English Bible Updated')
})
