// Integration tests for the /api/library routes (server/study-server.mjs handleLibraryApi),
// exercised against a real spawned server process over HTTP — mirrors tests/study-server.test.mjs's
// spawn/session-cookie pattern. Unlike tests/corpus-api.test.mjs, the library store works
// standalone against an empty MEMEX_STUDY_HOME (server/library-store.mjs never reads installed
// corpus resources), so these tests need no authentic data and are never gated.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, test, before, after } from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

describe('library API routes (spawned server, standalone — no installed corpus data required)', () => {
  let applicationData
  let child
  let port
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-study-library-api-test-'))
    await startServer()
  })

  after(async () => {
    if (child && child.exitCode === null) child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  async function startServer() {
    port = await availablePort()
    child = spawn(process.execPath, ['server/study-server.mjs'], {
      cwd: resolve('.'),
      env: studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData, PORT: String(port) }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const errors = []
    child.stderr.on('data', (chunk) => errors.push(chunk))
    await waitForServer(child, port, errors)

    baseUrl = `http://127.0.0.1:${port}`
    sessionCookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))
  }

  // Stops the current server and waits for the process to actually exit, so a subsequent
  // startServer() over the same MEMEX_STUDY_HOME never races the old process's file handles.
  async function stopServer() {
    const exited = new Promise((resolveExit) => child.once('exit', resolveExit))
    child.kill()
    await exited
  }

  async function get(path) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    return { status: response.status, body: await response.json() }
  }

  async function put(path, value) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: JSON.stringify(value),
    })
    return { status: response.status, body: await response.json() }
  }

  async function post(path, value) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: JSON.stringify(value),
    })
    return { status: response.status, body: await response.json() }
  }

  test('GET /api/library returns a library with format memex-study-library', async () => {
    const { status, body } = await get('/api/library')
    assert.equal(status, 200)
    assert.equal(body.format, 'memex-study-library')
    assert.deepEqual(body.preferences, { readingState: null })
    assert.deepEqual(body.lists, [])
  })

  const readingState = {
    corpusId: 'bible',
    editions: ['web-updated', 'american-standard'],
    address: 'bible:osis:JHN.3.16',
    baseEdition: 'web-updated',
    selection: { anchor: 'bible:osis:JHN.3.16', focus: 'bible:osis:JHN.3.16' },
    scrollSync: true,
    readingMode: 'continuous',
    inspector: { tab: 'note', noteId: null },
  }

  test('PUT reading-state persists it, GET reflects it, and it survives a restart over the same MEMEX_STUDY_HOME', async () => {
    const saved = await put('/api/library/reading-state', { readingState })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body, { ok: true })

    const read = await get('/api/library/reading-state')
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.readingState, readingState)

    // Restart: stop this server, start a fresh one over the identical MEMEX_STUDY_HOME temp
    // directory, and confirm the persisted state round-trips through a brand-new process.
    await stopServer()
    await startServer()

    const readAfterRestart = await get('/api/library/reading-state')
    assert.equal(readAfterRestart.status, 200)
    assert.deepEqual(readAfterRestart.body.readingState, readingState)
  })

  test('PUT reading-state with an invalid shape is rejected with invalid-shape and does not clobber the persisted state', async () => {
    const invalid = { ...readingState, readingMode: 'scroll' }
    const rejected = await put('/api/library/reading-state', { readingState: invalid })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.ok, false)
    assert.equal(rejected.body.code, 'invalid-shape')

    const stillValid = await get('/api/library/reading-state')
    assert.equal(stillValid.status, 200)
    assert.deepEqual(stillValid.body.readingState, readingState)
  })

  test('GET atlas-view returns null before anything has ever been saved', async () => {
    const { status, body } = await get('/api/library/atlas-view')
    assert.equal(status, 200)
    assert.equal(body.atlasViewState, null)
  })

  const atlasViewState = {
    layerVisibility: { ocean: true, land: true, coastline: false },
    timeWindow: { startYear: -1200, endYear: 100 },
    routeId: 'odysseus-wanderings',
  }

  test('PUT atlas-view persists it, GET reflects it, and it survives a restart over the same MEMEX_STUDY_HOME', async () => {
    const saved = await put('/api/library/atlas-view', { atlasViewState })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body, { ok: true })

    const read = await get('/api/library/atlas-view')
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.atlasViewState, atlasViewState)

    await stopServer()
    await startServer()

    const readAfterRestart = await get('/api/library/atlas-view')
    assert.equal(readAfterRestart.status, 200)
    assert.deepEqual(readAfterRestart.body.atlasViewState, atlasViewState)
  })

  test('PUT atlas-view with an invalid shape is rejected with invalid-shape and does not clobber the persisted state', async () => {
    const invalid = { ...atlasViewState, timeWindow: { startYear: 100, endYear: -100 } }
    const rejected = await put('/api/library/atlas-view', { atlasViewState: invalid })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.ok, false)
    assert.equal(rejected.body.code, 'invalid-shape')

    const stillValid = await get('/api/library/atlas-view')
    assert.equal(stillValid.status, 200)
    assert.deepEqual(stillValid.body.atlasViewState, atlasViewState)
  })

  test('POST /api/library/lists creates a list with one entry, then appends a second independently-identified entry', async () => {
    const reference = {
      corpusId: 'bible',
      editionId: 'web-updated',
      start: 'bible:osis:JHN.3.16',
      end: 'bible:osis:JHN.3.16',
      displayAddress: 'John 3:16',
    }

    const created = await post('/api/library/lists', { title: 'My list', reference })
    assert.equal(created.status, 201)
    assert.equal(created.body.list.title, 'My list')
    assert.equal(created.body.list.entries.length, 1)
    assert.deepEqual(created.body.entry.reference, reference)
    const listId = created.body.list.id
    const firstEntryId = created.body.entry.id

    const appended = await post('/api/library/lists', { listId, reference })
    assert.equal(appended.status, 201)
    assert.equal(appended.body.list.id, listId)
    assert.equal(appended.body.list.entries.length, 2)
    assert.notEqual(appended.body.entry.id, firstEntryId)
    assert.deepEqual(appended.body.entry.reference, reference)

    const fetched = await get(`/api/library/lists/${listId}`)
    assert.equal(fetched.status, 200)
    assert.equal(fetched.body.entries.length, 2)
    assert.deepEqual(fetched.body.entries.map((entry) => entry.id).sort(), [firstEntryId, appended.body.entry.id].sort())
  })

  // Documents (rather than independently re-verifies) an offline-safety property already
  // enforced by construction: server/library-store.mjs performs only local filesystem I/O
  // (node:fs/promises) under MEMEX_STUDY_HOME — it never imports node:https, node:http's
  // request/get, or fetch — so the /api/library routes exercised above cannot make outbound
  // network calls regardless of connectivity.
  test('the library routes are offline-safe: library-store.mjs performs no outbound network calls', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(resolve('server/library-store.mjs'), 'utf8')
    assert.ok(!/node:https|node:http['"]|(?<!\w)fetch\(/.test(source), 'library-store.mjs must not perform outbound network I/O')
  })
})

async function availablePort() {
  const server = createServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolveClose) => server.close(resolveClose))
  return port
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}
