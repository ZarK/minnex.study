// Integration tests for the issue-#4 acceptance-criterion-10 routes added to
// server/study-server.mjs's handleLibraryApi: user-authored atlas claims (POST/GET/PUT/DELETE
// /api/library/claims[/:id]) and atlas preferences (GET/PUT /api/library/atlas-preferences,
// DELETE /api/library/atlas-preferences/:targetId — the preference "undo"). Exercised against a
// real spawned server process over HTTP, mirroring tests/study-list-api.test.mjs's spawn/
// session-cookie pattern. Like the study-list routes, library-store's claim persistence works
// standalone against an empty MEMEX_STUDY_HOME (no installed corpus resources required), so
// these tests need no authentic data and are never gated.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, test, before, after } from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

describe('atlas claim + preference API routes (spawned server, standalone)', () => {
  let applicationData
  let child
  let port
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-atlas-claims-api-test-'))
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

  async function post(path, value) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: JSON.stringify(value),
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

  async function del(path) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'DELETE',
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    return { status: response.status, body: await response.json() }
  }

  const claimInput = (overrides = {}) => ({
    targetKind: 'place',
    targetId: 'bible:osis:place:eden',
    sourceNote: 'My own reading of Genesis 2:10-14 places Eden near the confluence of the Tigris and Euphrates.',
    status: 'possible',
    ...overrides,
  })

  test('POST /api/library/claims creates a user-authored claim, distinguishable from installed data', async () => {
    const created = await post('/api/library/claims', claimInput())
    assert.equal(created.status, 201)
    assert.match(created.body.id, /^[0-9A-HJKMNP-TV-Z]{26}$/)
    assert.equal(created.body.authoredBy, 'user')
    assert.equal(created.body.targetKind, 'place')
    assert.equal(created.body.targetId, 'bible:osis:place:eden')
    assert.equal(created.body.sourceNote, claimInput().sourceNote)
    assert.equal(created.body.status, 'possible')
    assert.equal(typeof created.body.createdAt, 'string')
    assert.ok(Number.isFinite(Date.parse(created.body.createdAt)))
    assert.equal(created.body.createdAt, created.body.updatedAt)
  })

  test('POST /api/library/claims rejects a missing or empty/whitespace-only sourceNote', async () => {
    const missing = await post('/api/library/claims', claimInput({ sourceNote: undefined }))
    assert.equal(missing.status, 400)
    assert.equal(missing.body.error.code, 'invalid-shape')

    const empty = await post('/api/library/claims', claimInput({ sourceNote: '' }))
    assert.equal(empty.status, 400)
    assert.equal(empty.body.error.code, 'invalid-shape')

    const whitespace = await post('/api/library/claims', claimInput({ sourceNote: '   ' }))
    assert.equal(whitespace.status, 400)
    assert.equal(whitespace.body.error.code, 'invalid-shape')
  })

  test('POST /api/library/claims rejects an invalid targetKind or status', async () => {
    const badKind = await post('/api/library/claims', claimInput({ targetKind: 'planet' }))
    assert.equal(badKind.status, 400)
    assert.equal(badKind.body.error.code, 'invalid-shape')

    const badStatus = await post('/api/library/claims', claimInput({ status: 'confirmed' }))
    assert.equal(badStatus.status, 400)
    assert.equal(badStatus.body.error.code, 'invalid-shape')
  })

  test('list/get/update/delete round-trip a claim', async () => {
    const created = await post('/api/library/claims', claimInput({ targetId: 'odyssey:cts:place:ithaca', sourceNote: 'Initial note.' }))
    assert.equal(created.status, 201)
    const id = created.body.id

    const listed = await get('/api/library/claims')
    assert.equal(listed.status, 200)
    assert.ok(listed.body.claims.some((claim) => claim.id === id))

    const fetched = await get(`/api/library/claims/${id}`)
    assert.equal(fetched.status, 200)
    assert.equal(fetched.body.sourceNote, 'Initial note.')

    // A short delay so a bumped updatedAt is guaranteed to differ from createdAt even on a
    // fast filesystem/clock.
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 5))
    const updated = await put(`/api/library/claims/${id}`, { sourceNote: 'Revised note.', status: 'disputed' })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.sourceNote, 'Revised note.')
    assert.equal(updated.body.status, 'disputed')
    assert.equal(updated.body.id, id)
    assert.equal(updated.body.authoredBy, 'user')
    assert.equal(updated.body.createdAt, created.body.createdAt)
    assert.notEqual(updated.body.updatedAt, created.body.createdAt)

    const deleted = await del(`/api/library/claims/${id}`)
    assert.equal(deleted.status, 200)
    assert.deepEqual(deleted.body, { ok: true })

    const gone = await get(`/api/library/claims/${id}`)
    assert.equal(gone.status, 404)

    const listedAfter = await get('/api/library/claims')
    assert.equal(listedAfter.status, 200)
    assert.ok(!listedAfter.body.claims.some((claim) => claim.id === id))
  })

  test('PUT /api/library/claims/:id can never change id, authoredBy, or createdAt', async () => {
    const created = await post('/api/library/claims', claimInput())
    assert.equal(created.status, 201)
    const id = created.body.id

    const attemptedOverride = await put(`/api/library/claims/${id}`, {
      id: 'not-the-real-id',
      authoredBy: 'scholar',
      createdAt: '2000-01-01T00:00:00.000Z',
      sourceNote: 'Still user-authored.',
    })
    assert.equal(attemptedOverride.status, 200)
    assert.equal(attemptedOverride.body.id, id)
    assert.equal(attemptedOverride.body.authoredBy, 'user')
    assert.equal(attemptedOverride.body.createdAt, created.body.createdAt)
    assert.equal(attemptedOverride.body.sourceNote, 'Still user-authored.')
  })

  test('PUT/DELETE /api/library/claims/:id on an unknown id returns 404', async () => {
    const unknownId = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
    const putResult = await put(`/api/library/claims/${unknownId}`, { sourceNote: 'x' })
    assert.equal(putResult.status, 404)
    const deleteResult = await del(`/api/library/claims/${unknownId}`)
    assert.equal(deleteResult.status, 404)
  })

  test('setting an atlas preference selects a claim without deleting the alternatives, and clearing it (undo) leaves every claim intact', async () => {
    const targetId = 'bible:osis:place:eden'
    const claimA = await post('/api/library/claims', claimInput({ targetId, sourceNote: 'Interpretation A: near the Tigris/Euphrates confluence.' }))
    const claimB = await post('/api/library/claims', claimInput({ targetId, sourceNote: 'Interpretation B: a purely literary garden with no real location.', status: 'disputed' }))
    assert.equal(claimA.status, 201)
    assert.equal(claimB.status, 201)

    const setPreference = await put('/api/library/atlas-preferences', { targetId, preferredClaimId: claimA.body.id })
    assert.equal(setPreference.status, 200)
    assert.equal(setPreference.body.targetId, targetId)
    assert.equal(setPreference.body.preferredClaimId, claimA.body.id)

    const read = await get('/api/library/atlas-preferences')
    assert.equal(read.status, 200)
    assert.equal(read.body.preferences[targetId].preferredClaimId, claimA.body.id)

    // The undo: clearing the preference removes only the selection. It must not touch either
    // claim file — both the previously-preferred interpretation and the alternative remain
    // fully intact and independently readable, which is exactly the "preference undo does not
    // delete alternatives" contract (acceptance criterion 10).
    const cleared = await del(`/api/library/atlas-preferences/${encodeURIComponent(targetId)}`)
    assert.equal(cleared.status, 200)
    assert.deepEqual(cleared.body, { ok: true })

    const readAfterClear = await get('/api/library/atlas-preferences')
    assert.equal(readAfterClear.status, 200)
    assert.equal(readAfterClear.body.preferences[targetId], undefined)

    const stillA = await get(`/api/library/claims/${claimA.body.id}`)
    const stillB = await get(`/api/library/claims/${claimB.body.id}`)
    assert.equal(stillA.status, 200)
    assert.equal(stillB.status, 200)
    assert.equal(stillA.body.sourceNote, 'Interpretation A: near the Tigris/Euphrates confluence.')
    assert.equal(stillB.body.sourceNote, 'Interpretation B: a purely literary garden with no real location.')
  })

  test('PUT /api/library/atlas-preferences rejects a non-ULID preferredClaimId', async () => {
    const rejected = await put('/api/library/atlas-preferences', { targetId: 'bible:osis:place:eden', preferredClaimId: 'not-a-ulid' })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.error.code, 'invalid-shape')
  })

  test('a claim and an atlas preference survive a server restart over the same MEMEX_STUDY_HOME', async () => {
    const created = await post('/api/library/claims', claimInput({ targetId: 'odyssey:cts:place:scheria', sourceNote: 'Persisted across restarts.' }))
    assert.equal(created.status, 201)
    const id = created.body.id

    const preferenceSet = await put('/api/library/atlas-preferences', { targetId: 'odyssey:cts:place:scheria', preferredClaimId: id })
    assert.equal(preferenceSet.status, 200)

    await stopServer()
    await startServer()

    const afterClaim = await get(`/api/library/claims/${id}`)
    assert.equal(afterClaim.status, 200)
    assert.equal(afterClaim.body.sourceNote, 'Persisted across restarts.')
    assert.equal(afterClaim.body.authoredBy, 'user')
    assert.equal(afterClaim.body.createdAt, created.body.createdAt)

    const afterPreference = await get('/api/library/atlas-preferences')
    assert.equal(afterPreference.status, 200)
    assert.equal(afterPreference.body.preferences['odyssey:cts:place:scheria'].preferredClaimId, id)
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
