import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { cp, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { buildAnchor, HIGHLIGHT_LIMIT_EXPLANATION, resolveAnchor } from '../server/notes/highlight-anchors.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

// A copy of an application data root with authentic installed corpora. These tests copy the
// pinned assets they need out of it and never write to it; without it they skip.
const AUTHENTIC_ROOT = process.env.MEMEX_STUDY_AUTHENTIC_HOME ?? ''

describe('notebook corpus highlights with installed authentic editions', () => {
  let fixture, library, child, baseUrl, cookie, corpora

  before(async () => {
    if (!AUTHENTIC_ROOT) return
    try { await stat(AUTHENTIC_ROOT) } catch { return }
    library = await mkdtemp(join(tmpdir(), 'memex-highlight-library-'))
    // The installed resources go where the server keeps them: its cache folder.
    fixture = await makeCorpusFixture(['web-updated', 'odyssey-editions'], studyFolders(studyEnv(library, { MEMEX_STUDY_HOME: library })).resources)
    const port = await freePort()
    child = spawn(process.execPath, ['server/study-server.mjs'], { cwd: resolve('.'), env: studyEnv(library, { MEMEX_STUDY_HOME: library, PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const errors = []; child.stderr.on('data', (chunk) => errors.push(chunk)); await wait(child, port, errors)
    baseUrl = `http://127.0.0.1:${port}`; cookie = await studyCookie(baseUrl, studyEnv(library, { MEMEX_STUDY_HOME: library }))
    corpora = (await get('/api/corpora')).body.corpora
  })
  after(async () => { if (child?.exitCode === null) { const exited = new Promise((done) => child.once('exit', done)); child.kill(); await exited } if (fixture) await rm(fixture, { recursive: true, force: true }); if (library) await rm(library, { recursive: true, force: true }) })

  async function get(path) { const response = await fetch(`${baseUrl}${path}`, { headers: { cookie, origin: baseUrl } }); return { status: response.status, body: await response.json() } }
  async function post(path, value) { const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { cookie, origin: baseUrl, 'content-type': 'application/json' }, body: JSON.stringify(value) }); return { status: response.status, body: await response.json() } }
  async function put(path, value) { const response = await fetch(`${baseUrl}${path}`, { method: 'PUT', headers: { cookie, origin: baseUrl, 'content-type': 'application/json' }, body: JSON.stringify(value) }); return { status: response.status, body: await response.json() } }
  async function del(path) { const response = await fetch(`${baseUrl}${path}`, { method: 'DELETE', headers: { cookie, origin: baseUrl } }); return { status: response.status, body: await response.json() } }

  test('creates within-unit and cross-unit Bible highlights and keeps overlaps separate', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const bible = corpora.find((item) => item.id === 'bible'); const edition = bible?.editions.find((item) => item.installed)
    if (!edition) return t.skip('No authentic Bible edition is installed.')
    const params = new URLSearchParams({ editions: edition.id, address: 'bible:osis:JHN.3' })
    const passage = (await get(`/api/corpora/bible/passage?${params}`)).body.editions[0].units
    const first = passage.find((unit) => unit.address.endsWith('.16')); const second = passage.find((unit) => unit.address.endsWith('.17'))
    assert.ok(first && second)
    const marker = (await get('/api/library/notebook/highlighters')).body.highlighters[0]
    const within = { corpusId: 'bible', editionId: edition.id, highlighterId: marker.id, start: { address: first.address, codePointOffset: 0 }, end: { address: first.address, codePointOffset: Math.min(12, Array.from(first.text).length) } }
    const created = await post('/api/library/notebook/highlights', within)
    assert.equal(created.status, 201)
    const overlapping = await post('/api/library/notebook/highlights', within)
    assert.equal(overlapping.status, 201)
    const cross = { ...within, start: { address: first.address, codePointOffset: Math.max(0, Array.from(first.text).length - 5) }, end: { address: second.address, codePointOffset: Math.min(5, Array.from(second.text).length) } }
    assert.equal((await post('/api/library/notebook/highlights', cross)).status, 201)
    assert.equal((await get('/api/library/notebook/highlights?corpus=bible')).body.highlights.length, 3)
    assert.equal((await get(`/api/library/notebook/highlights/${created.body.id}`)).body.id, created.body.id)
    const otherMarker = (await get('/api/library/notebook/highlighters')).body.highlighters[2]
    assert.equal((await put(`/api/library/notebook/highlights/${created.body.id}`, { highlighterId: otherMarker.id })).body.highlighterId, otherMarker.id)
    assert.deepEqual((await del(`/api/library/notebook/highlights/${overlapping.body.id}`)).body, { ok: true })
    assert.equal((await get(`/api/library/notebook/highlights/${overlapping.body.id}`)).status, 404)
    const invalid = await post('/api/library/notebook/highlights', { ...within, highlighterId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })
    assert.equal(invalid.body.error.code, 'unknown-highlighter')
  })

  test('creates a cross-unit highlight in a second authentic corpus', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const odyssey = corpora.find((item) => item.id === 'odyssey'); const edition = odyssey?.editions.find((item) => item.installed)
    if (!edition) return t.skip('No second authentic corpus is installed.')
    const params = new URLSearchParams({ editions: edition.id, address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9' })
    const units = (await get(`/api/corpora/odyssey/passage?${params}`)).body.editions[0].units
    const marker = (await get('/api/library/notebook/highlighters')).body.highlighters[1]
    const result = await post('/api/library/notebook/highlights', { corpusId: 'odyssey', editionId: edition.id, highlighterId: marker.id, start: { address: units[0].address, codePointOffset: 0 }, end: { address: units[1].address, codePointOffset: Math.min(5, Array.from(units[1].text).length) } })
    assert.equal(result.status, 201)
    assert.equal(result.body.coveredAddresses.length, 2)
  })

  test('removes several highlights in one request and Undo restores them under their own ids', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const bible = corpora.find((item) => item.id === 'bible'); const edition = bible?.editions.find((item) => item.installed)
    if (!edition) return t.skip('No authentic Bible edition is installed.')
    const params = new URLSearchParams({ editions: edition.id, address: 'bible:osis:GEN.2' })
    const units = (await get(`/api/corpora/bible/passage?${params}`)).body.editions[0].units
    const [promises, questions] = (await get('/api/library/notebook/highlighters')).body.highlighters
    const whole = (unit, marker) => ({ corpusId: 'bible', editionId: edition.id, highlighterId: marker.id, start: { address: unit.address, codePointOffset: 0 }, end: { address: unit.address, codePointOffset: Array.from(unit.text).length } })
    const first = (await post('/api/library/notebook/highlights', whole(units[12], promises))).body
    const second = (await post('/api/library/notebook/highlights', whole(units[13], questions))).body
    const note = (await post('/api/library/notebook/notes', { title: 'Rivers of Eden', links: [{ target: { kind: 'highlight', highlightId: first.id }, label: 'Gihon' }] })).body

    const removal = await post('/api/library/notebook/highlights/remove', { ids: [first.id, second.id] })
    assert.equal(removal.status, 200)
    assert.deepEqual(removal.body.removed.map((item) => item.id), [first.id, second.id])
    assert.equal((await get(`/api/library/notebook/highlights/${first.id}`)).status, 404)
    assert.equal((await get(`/api/library/notebook/notes/${note.id}/context`)).body.links[0].unavailableReason, 'This highlight was removed.')

    const restore = await post('/api/library/notebook/highlights/restore', { highlights: removal.body.removed })
    assert.equal(restore.status, 200)
    assert.deepEqual(restore.body.restored.map((item) => [item.id, item.quote.exact]), [[first.id, first.quote.exact], [second.id, second.quote.exact]])
    assert.equal((await get(`/api/library/notebook/notes/${note.id}/context`)).body.links[0].availability, 'available')
    assert.equal((await post('/api/library/notebook/highlights/remove', { ids: ['not-an-id'] })).status, 400)
    assert.equal((await post('/api/library/notebook/highlights/restore', { highlights: [] })).status, 400)
  })

  test('enforces 100-unit and 10,000-code-point bounds and re-anchors moved but not ambiguous authentic text', async (t) => {
    if (!child) return t.skip('The authentic installed corpus root is unavailable.')
    const bible = corpora.find((item) => item.id === 'bible'); const edition = bible?.editions.find((item) => item.installed)
    const params = new URLSearchParams({ editions: edition.id, address: 'bible:osis:JHN.3' })
    const authentic = (await get(`/api/corpora/bible/passage?${params}`)).body.editions[0].units[0].text
    const units = Array.from({ length: 101 }, (_, index) => ({ address: `reader-test:${index}`, text: authentic }))
    const tooMany = buildAnchor(units, { start: { address: units[0].address, codePointOffset: 0 }, end: { address: units[100].address, codePointOffset: 1 } })
    assert.deepEqual({ code: tooMany.code, message: tooMany.message }, { code: 'highlight-too-long', message: HIGHLIGHT_LIMIT_EXPLANATION })
    const longUnit = [{ address: 'reader-test:long', text: authentic.repeat(Math.ceil(10_001 / Array.from(authentic).length)) }]
    const tooLong = buildAnchor(longUnit, { start: { address: 'reader-test:long', codePointOffset: 0 }, end: { address: 'reader-test:long', codePointOffset: 10_001 } })
    assert.equal(tooLong.code, 'highlight-too-long')
    const source = [{ address: 'reader-test:anchor', text: authentic }]
    const length = Math.min(12, Array.from(authentic).length)
    const built = buildAnchor(source, { start: { address: source[0].address, codePointOffset: 0 }, end: { address: source[0].address, codePointOffset: length } }).anchor
    const moved = resolveAnchor([{ ...source[0], text: `Preface ${authentic}` }], built)
    assert.equal(moved.status, 'resolved'); assert.equal(moved.moved, true)
    const ambiguous = resolveAnchor([{ ...source[0], text: `Changed ${built.quote.exact} gap ${built.quote.exact}` }], built)
    assert.equal(ambiguous.status, 'needs-review')
  })
})

async function makeCorpusFixture(ids, root) { await mkdir(root, { recursive: true });for (const name of ['active', 'versions', 'state', 'attempts', 'indexes', 'map-backgrounds']) await mkdir(join(root, name), { recursive: true }); for (const id of ids) { const manifestPath = join(AUTHENTIC_ROOT, 'active', `${id}.json`); const manifest = JSON.parse(await readFile(manifestPath, 'utf8')); await cp(manifestPath, join(root, 'active', `${id}.json`)); await cp(join(AUTHENTIC_ROOT, 'versions', manifest.directory), join(root, 'versions', manifest.directory), { recursive: true }); const statePath = join(AUTHENTIC_ROOT, 'state', `${id}.json`); try { await cp(statePath, join(root, 'state', `${id}.json`)) } catch {} } return root }
async function freePort() { const server = createServer(); await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) }); const port = server.address().port; await new Promise((done) => server.close(done)); return port }
async function wait(child, port, errors) { const deadline = Date.now() + 20_000; while (Date.now() < deadline) { if (child.exitCode !== null) throw new Error(Buffer.concat(errors).toString('utf8')); try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return } catch {} await new Promise((done) => setTimeout(done, 50)) } throw new Error(`Server did not start: ${Buffer.concat(errors).toString('utf8')}`) }
