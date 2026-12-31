import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

describe('notebook HTTP API', () => {
  let dataRoot, libraryRoot, child, baseUrl, cookie

  before(async () => {
    dataRoot = await mkdtemp(join(tmpdir(), 'memex-notebook-api-home-'))
    libraryRoot = await mkdtemp(join(tmpdir(), 'memex-notebook-api-library-'))
    await start()
  })
  after(async () => { await stop(); await rm(dataRoot, { recursive: true, force: true }); await rm(libraryRoot, { recursive: true, force: true }) })

  async function start() {
    const port = await freePort()
    child = spawn(process.execPath, ['server/study-server.mjs'], { cwd: resolve('.'), env: studyEnv(libraryRoot, { MEMEX_STUDY_HOME: libraryRoot, PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const errors = []; child.stderr.on('data', (chunk) => errors.push(chunk))
    await waitForServer(child, port, errors)
    baseUrl = `http://127.0.0.1:${port}`
    cookie = await studyCookie(baseUrl, studyEnv(libraryRoot, { MEMEX_STUDY_HOME: libraryRoot }))
  }
  async function stop() { if (!child || child.exitCode !== null) return; const exited = new Promise((done) => child.once('exit', done)); child.kill(); await exited }
  async function request(method, path, value) {
    const response = await fetch(`${baseUrl}${path}`, { method, headers: { cookie, origin: baseUrl, ...(value === undefined ? {} : { 'content-type': 'application/json' }) }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) })
    return { status: response.status, body: await response.json() }
  }

  test('notes, links, contexts, backlinks, conflicts, trash, and restart use the fixed response shapes', async () => {
    const draft = await request('POST', '/api/library/notebook/notes', {})
    assert.equal(draft.status, 201)
    const saved = await request('PUT', `/api/library/notebook/notes/${draft.body.id}`, { title: 'Durable note', markdown: 'Reader-authored text' })
    assert.equal(saved.status, 200)
    const target = await request('POST', '/api/library/notebook/notes', { title: 'Target' })
    const linked = await request('POST', `/api/library/notebook/notes/${saved.body.id}/links`, { target: { kind: 'note', noteId: target.body.id }, label: 'Target' })
    assert.equal(linked.status, 201)
    const context = await request('GET', `/api/library/notebook/notes/${saved.body.id}/context`)
    assert.equal(context.body.links[0].availability, 'available')
    const backlinks = await request('GET', `/api/library/notebook/backlinks?target=${encodeURIComponent(`memex:note/${target.body.id}`)}`)
    assert.equal(backlinks.body.backlinks.length, 1)
    const conflict = await request('PUT', `/api/library/notebook/notes/${saved.body.id}`, { title: 'Stale', baseUpdatedAt: saved.body.updatedAt })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.body.error.code, 'version-conflict')
    assert.equal(conflict.body.current.links.length, 1)
    await stop(); await start()
    assert.equal((await request('GET', `/api/library/notebook/notes/${saved.body.id}`)).body.links.length, 1)
    assert.deepEqual((await request('DELETE', `/api/library/notebook/notes/${saved.body.id}`)).body, { ok: true })
    assert.equal((await request('GET', `/api/library/notebook/notes/${saved.body.id}`)).status, 404)
    assert.equal((await request('POST', `/api/library/notebook/notes/${saved.body.id}/restore`, {})).body.title, 'Durable note')
  })

  test('collection and highlighter routes cover success and primary validation failures', async () => {
    const collection = await request('POST', '/api/library/notebook/collections', { title: 'Journeys' })
    assert.equal(collection.status, 201)
    const child = await request('POST', '/api/library/notebook/collections', { title: 'Sea', parentId: collection.body.id })
    assert.equal(child.status, 201)
    assert.equal((await request('POST', '/api/library/notebook/collections', { title: 'Too deep', parentId: child.body.id })).body.error.code, 'collection-too-deep')
    assert.equal((await request('DELETE', `/api/library/notebook/collections/${collection.body.id}`)).status, 409)
    const markers = await request('GET', '/api/library/notebook/highlighters')
    assert.equal(markers.body.highlighters.length, 4)
    const created = await request('POST', '/api/library/notebook/highlighters', { label: 'Themes', appearanceId: 'plum' })
    assert.equal(created.status, 201)
    assert.equal((await request('PUT', `/api/library/notebook/highlighters/${created.body.id}`, { label: 'Motifs' })).body.label, 'Motifs')
    assert.deepEqual((await request('DELETE', `/api/library/notebook/highlighters/${created.body.id}`)).body, { ok: true, reassigned: 0, removed: 0 })
    assert.equal((await request('POST', '/api/library/notebook/highlighters', { label: '', appearanceId: 'amber' })).status, 400)
  })

  test('link ordering requires an exact permutation and unknown routes are 404 errors', async () => {
    const note = await request('POST', '/api/library/notebook/notes', { title: 'Order', links: [{ target: { kind: 'entity', entityId: 'reader-authored-id' }, label: 'One' }] })
    const bad = await request('PUT', `/api/library/notebook/notes/${note.body.id}/links/order`, { order: [] })
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error.code, 'invalid-shape')
    assert.equal((await request('GET', '/api/library/notebook/no-such-route')).status, 404)
  })

  test('list filtering, collected-link mutation, and collection update/delete routes round-trip', async () => {
    const collection = await request('POST', '/api/library/notebook/collections', { title: 'Reading' })
    const renamed = await request('PUT', `/api/library/notebook/collections/${collection.body.id}`, { title: 'Reading notes', archived: true, sortKey: '001' })
    assert.equal(renamed.body.title, 'Reading notes')
    assert.ok((await request('GET', '/api/library/notebook/collections')).body.collections.some((item) => item.id === collection.body.id))
    const note = await request('POST', '/api/library/notebook/notes', { title: 'Searchable voyage', collectionId: collection.body.id })
    const first = await request('POST', `/api/library/notebook/notes/${note.body.id}/links`, { target: { kind: 'entity', entityId: 'reader-one' }, label: 'One' })
    const second = await request('POST', `/api/library/notebook/notes/${note.body.id}/links`, { target: { kind: 'entity', entityId: 'reader-two' }, label: 'Two' })
    const ids = second.body.links.map((item) => item.id)
    const ordered = await request('PUT', `/api/library/notebook/notes/${note.body.id}/links/order`, { order: [...ids].reverse() })
    assert.deepEqual(ordered.body.links.map((item) => item.id), [...ids].reverse())
    const removed = await request('DELETE', `/api/library/notebook/notes/${note.body.id}/links/${first.body.links[0].id}`)
    assert.equal(removed.body.links.length, 1)
    assert.equal((await request('GET', '/api/library/notebook/notes?q=searchable%20voyage')).body.notes.length, 1)
    await request('PUT', `/api/library/notebook/notes/${note.body.id}`, { archived: true })
    assert.equal((await request('GET', '/api/library/notebook/notes')).body.notes.some((item) => item.id === note.body.id), false)
    assert.equal((await request('GET', '/api/library/notebook/notes?archived=true')).body.notes.some((item) => item.id === note.body.id), true)
    assert.deepEqual((await request('DELETE', `/api/library/notebook/collections/${collection.body.id}`)).body, { ok: true, unfiledNotes: 1 })
  })
})

async function freePort() { const server = createServer(); await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) }); const port = server.address().port; await new Promise((done) => server.close(done)); return port }
async function waitForServer(child, port, errors) { const deadline = Date.now() + 10_000; while (Date.now() < deadline) { if (child.exitCode !== null) throw new Error(Buffer.concat(errors).toString('utf8')); try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return } catch {} await new Promise((done) => setTimeout(done, 25)) } throw new Error(`Server did not start: ${Buffer.concat(errors).toString('utf8')}`) }
