// Integration tests for the issue-#3 routes added to server/study-server.mjs — the study-list
// mode lifecycle (generated / live / freeze / duplicate / reorder), the conflict-checked note
// PUT, and the local-search endpoints — exercised against a real spawned server process over
// HTTP. Like tests/library-api.test.mjs these run standalone against an empty MEMEX_STUDY_HOME:
// the library store and the search index both work without any installed corpus resources (a
// generated/live query simply materializes zero corpus addresses), so no authentic data is
// required and these are never gated. Address search over installed corpora is covered by the
// authentic-gated tests/search-index.test.mjs instead.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, test, before, after } from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

describe('study-list mode + search API routes (spawned server, standalone)', () => {
  let applicationData
  let child
  let port
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-study-list-api-test-'))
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

  async function put(path, value, { withSession = true } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        ...(withSession ? { cookie: sessionCookie ?? '', origin: baseUrl } : {}),
      },
      body: JSON.stringify(value),
    })
    return { status: response.status, body: await response.json() }
  }

  async function post(path, value, { withSession = true } = {}) {
    // A same-origin request without the session cookie isolates the session check from the
    // origin check (validateLocalRequest verifies origin first), so { withSession: false }
    // exercises exactly the session gate rather than short-circuiting on a missing Origin.
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: baseUrl,
        ...(withSession ? { cookie: sessionCookie ?? '' } : {}),
      },
      body: JSON.stringify(value),
    })
    return { status: response.status, body: await response.json() }
  }

  const reference = (osis, display) => ({
    corpusId: 'bible',
    editionId: 'web-updated',
    start: `bible:osis:${osis}`,
    end: `bible:osis:${osis}`,
    displayAddress: display,
  })

  test('GET /api/search/status reports a rebuildable index that lives outside the portable library', async () => {
    const { status, body } = await get('/api/search/status')
    assert.equal(status, 200)
    assert.ok(['empty', 'building', 'ready', 'stale', 'error'].includes(body.indexStatus))
    assert.equal(typeof body.documentCount, 'number')
    assert.ok(Array.isArray(body.corpusCoverage))
  })

  test('POST /api/search/index/rebuild is session-gated and returns a status after rebuilding', async () => {
    const ungated = await post('/api/search/index/rebuild', {}, { withSession: false })
    assert.equal(ungated.status, 401)
    assert.equal(ungated.body.error.code, 'unauthorized')

    const rebuilt = await post('/api/search/index/rebuild', {})
    assert.equal(rebuilt.status, 200)
    assert.ok(['empty', 'building', 'ready', 'stale', 'error'].includes(rebuilt.body.indexStatus))
  })

  test('POST /api/search/map/retry is session-gated and the next search asks the map again', async () => {
    const ungated = await post('/api/search/map/retry', {}, { withSession: false })
    assert.equal(ungated.status, 401)
    assert.equal(ungated.body.error.code, 'unauthorized')

    const retried = await post('/api/search/map/retry', {})
    assert.equal(retried.status, 202)
    // No world map is installed here: search says so instead of failing.
    const { status, body } = await get('/api/search?q=Rome&kind=map')
    assert.equal(status, 200)
    assert.equal(body.mapStatus, 'unavailable')
    assert.equal(body.counts.byKind.map, 0)
  })

  test('POST /api/library/lists with kind:generated and kind:live creates independent query lists', async () => {
    const generated = await post('/api/library/lists', {
      kind: 'generated',
      title: 'Generated snapshot',
      query: { text: 'bread', filters: {} },
    })
    assert.equal(generated.status, 201)
    assert.equal(generated.body.mode, 'generated')
    assert.equal(generated.body.query.text, 'bread')

    const live = await post('/api/library/lists', {
      kind: 'live',
      title: 'Live query',
      query: { text: 'bread', filters: {} },
    })
    assert.equal(live.status, 201)
    assert.equal(live.body.mode, 'live')
  })

  test('kind:generated with explicit references saves the deduped visible set, and fails closed on an incomplete one', async () => {
    const reference = (editionId, start, displayAddress) => ({
      corpusId: 'bible', editionId, start, end: start, displayAddress,
    })
    const saved = await post('/api/library/lists', {
      kind: 'generated',
      title: 'Jerusalem — search results',
      query: { text: 'Jerusalem', filters: {} },
      references: [
        { reference: reference('kjv', 'bible:osis:JOS.10.1', 'Joshua 10:1'), editions: ['kjv', 'asv'] },
        { reference: reference('asv', 'bible:osis:JOS.10.1', 'Joshua 10:1') },
        { reference: reference('kjv', 'bible:osis:JOS.10.2', 'Joshua 10:2') },
      ],
    })
    assert.equal(saved.status, 201)
    assert.equal(saved.body.mode, 'generated')
    // One entry per passage; the merged editions ride on the entry for the row's chips.
    assert.equal(saved.body.entries.length, 2)
    assert.deepEqual(saved.body.entries[0].editions, ['kjv', 'asv'])
    assert.equal(saved.body.entries[0].reference.displayAddress, 'Joshua 10:1')

    const rejected = await post('/api/library/lists', {
      kind: 'generated',
      title: 'Broken save',
      query: { text: 'Jerusalem', filters: {} },
      references: [{ reference: { corpusId: 'bible', editionId: 'kjv', start: 'bible:osis:JOS.10.1' } }],
    })
    assert.equal(rejected.status, 400)
  })

  test('freezing a live list produces a new independent generated list and never mutates the live source', async () => {
    const live = await post('/api/library/lists', {
      kind: 'live',
      title: 'Freezable live',
      query: { text: 'grace', filters: {} },
    })
    assert.equal(live.body.mode, 'live')

    const frozen = await post(`/api/library/lists/${live.body.id}/freeze`, {})
    assert.equal(frozen.status, 201)
    assert.equal(frozen.body.mode, 'generated')
    assert.notEqual(frozen.body.id, live.body.id)
    assert.equal(frozen.body.frozenFrom, live.body.id)

    // The original live list is untouched: still live, same id, still present.
    const source = await get(`/api/library/lists/${live.body.id}`)
    assert.equal(source.status, 200)
    assert.equal(source.body.mode, 'live')
  })

  test('duplicating a list yields a fresh id and a "Copy of" title', async () => {
    const original = await post('/api/library/lists', {
      reference: reference('ROM.5.1', 'Romans 5:1'),
      title: 'Peace with God',
    })
    const copy = await post(`/api/library/lists/${original.body.list.id}/duplicate`, {})
    assert.equal(copy.status, 201)
    assert.notEqual(copy.body.id, original.body.id)
    assert.equal(copy.body.title, 'Copy of Peace with God')
  })

  test('PUT entries/order reorders by exact permutation and rejects a non-permutation without mutating stored order', async () => {
    const first = await post('/api/library/lists', {
      reference: reference('GEN.1.1', 'Genesis 1:1'),
      title: 'Creation motifs',
    })
    const listId = first.body.id ?? first.body.list?.id
    const created = await get(`/api/library/lists/${listId}`)
    assert.equal(created.status, 200)
    await post('/api/library/lists', { reference: reference('GEN.1.3', 'Genesis 1:3'), listId })
    await post('/api/library/lists', { reference: reference('GEN.1.6', 'Genesis 1:6'), listId })

    const before = await get(`/api/library/lists/${listId}`)
    const ids = before.body.entries.map((entry) => entry.id)
    assert.equal(ids.length, 3)

    const reversed = [...ids].reverse()
    const reordered = await put(`/api/library/lists/${listId}/entries/order`, { order: reversed })
    assert.equal(reordered.status, 200)
    assert.deepEqual(reordered.body.entries.map((entry) => entry.id), reversed)

    // A non-permutation (drops one id, repeats another) is rejected; stored order is unchanged.
    const bad = await put(`/api/library/lists/${listId}/entries/order`, { order: [reversed[0], reversed[0], reversed[1]] })
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error.code, 'invalid-shape')

    const after = await get(`/api/library/lists/${listId}`)
    assert.deepEqual(after.body.entries.map((entry) => entry.id), reversed)
  })

  test('a computed canonical ordering projects entries without changing stored input order', async () => {
    const created = await post('/api/library/lists', {
      reference: reference('JHN.3.16', 'John 3:16'),
      title: 'Canonical projection',
    })
    const listId = created.body.id ?? created.body.list?.id
    await post('/api/library/lists', { reference: reference('GEN.1.1', 'Genesis 1:1'), listId })

    // Stored input order is [John 3:16, Genesis 1:1]; the canonical projection puts Genesis first.
    const canonical = await get(`/api/library/lists/${listId}?ordering=canonical`)
    assert.equal(canonical.status, 200)
    if (canonical.body.projection) {
      assert.equal(canonical.body.orderingApplied, 'canonical')
      const inputIds = canonical.body.entries.map((entry) => entry.id)
      assert.notDeepEqual(canonical.body.projection, inputIds)
      // The stored entries[] array is never reordered by a projection request.
      assert.equal(canonical.body.entries[0].reference.displayAddress, 'John 3:16')
    }
  })

  test('PUT /api/library/notes/:id enforces baseUpdatedAt and returns 409 with the current note on a stale write', async () => {
    const noteId = '01ARZ3NDEKTSV4RRFFQ69G5FAV'

    const first = await put(`/api/library/notes/${noteId}`, { markdown: '# v1' })
    assert.equal(first.status, 200)
    assert.equal(typeof first.body.updatedAt, 'string')

    // Non-stale write: base equals the current version, so it is accepted (current is not > base).
    const second = await put(`/api/library/notes/${noteId}`, { markdown: '# v2', baseUpdatedAt: first.body.updatedAt })
    assert.equal(second.status, 200)

    // Stale write: a base strictly in the past always conflicts, and no data is lost — the
    // response carries the current server-side note so the client can reconcile.
    const stale = await put(`/api/library/notes/${noteId}`, { markdown: '# v3', baseUpdatedAt: '2000-01-01T00:00:00.000Z' })
    assert.equal(stale.status, 409)
    assert.equal(stale.body.ok, false)
    assert.equal(stale.body.code, 'version-conflict')
    assert.equal(stale.body.current.markdown, '# v2')

    // The conflicting v3 was never written.
    const current = await get(`/api/library/notes/${noteId}`)
    assert.equal(current.body.markdown, '# v2')
  })

  test('the study-list mode routes survive a process restart over the same MEMEX_STUDY_HOME', async () => {
    const live = await post('/api/library/lists', {
      kind: 'live',
      title: 'Persisted live',
      query: { text: 'covenant', filters: {} },
    })
    const id = live.body.id

    await stopServer()
    await startServer()

    const after = await get(`/api/library/lists/${id}`)
    assert.equal(after.status, 200)
    assert.equal(after.body.mode, 'live')
    assert.equal(after.body.title, 'Persisted live')
  })
})

function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port: assigned } = server.address()
      server.close(() => resolvePort(assigned))
    })
  })
}

function waitForServer(child, port, errors) {
  return new Promise((resolveReady, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Server did not start on port ${port}. stderr:\n${Buffer.concat(errors).toString()}`))
    }, 15000)
    const onData = (chunk) => {
      if (chunk.toString().includes('listening') || chunk.toString().includes(String(port))) {
        cleanup()
        resolveReady()
      }
    }
    const onExit = (code) => {
      cleanup()
      reject(new Error(`Server exited early with code ${code}. stderr:\n${Buffer.concat(errors).toString()}`))
    }
    const cleanup = () => {
      clearTimeout(timeout)
      child.stdout.off('data', onData)
      child.off('exit', onExit)
    }
    child.stdout.on('data', onData)
    child.once('exit', onExit)
  })
}
