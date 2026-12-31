import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

test('the local server requires its browser session and returns request-shape problems as 400 responses', async (context) => {
  const port = await availablePort()
  const applicationData = await mkdtemp(join(tmpdir(), 'minnex-study-server-test-'))
  const env = studyEnv(applicationData, { MINNEX_STUDY_HOME: applicationData, PORT: String(port) })
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: resolve('.'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  await waitForServer(child, port, errors)

  const sessionCookie = await studyCookie(`http://127.0.0.1:${port}`, env)
  const folders = studyFolders(env)

  const invalidPreview = await fetch(`http://127.0.0.1:${port}/api/previews/wikipedia?url=${encodeURIComponent('https://en.wikipedia.org.evil.example/wiki/Roman_Empire')}`, {
    headers: { cookie: sessionCookie },
  })
  assert.equal(invalidPreview.status, 400)
  assert.equal((await invalidPreview.json()).error.code, 'invalid-wikipedia-url')

  const invalidPreviewMethod = await fetch(`http://127.0.0.1:${port}/api/previews/wikipedia`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: sessionCookie,
      origin: `http://127.0.0.1:${port}`,
    },
    body: '{}',
  })
  assert.equal(invalidPreviewMethod.status, 405)
  assert.equal((await invalidPreviewMethod.json()).error.code, 'method-not-allowed')

  const missingSession = await fetch(`http://127.0.0.1:${port}/api/resources/web-updated/acquire`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: `http://127.0.0.1:${port}`,
    },
    body: '{}',
  })
  assert.equal(missingSession.status, 401)
  assert.equal((await missingSession.json()).error.code, 'unauthorized')

  const invalidShape = await fetch(`http://127.0.0.1:${port}/api/resources/web-updated/acquire`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: sessionCookie,
      origin: `http://127.0.0.1:${port}`,
    },
    body: 'null',
  })
  assert.equal(invalidShape.status, 400)
  assert.equal((await invalidShape.json()).error.code, 'invalid-json-shape')

  // Settings & First-Run endpoints: /api/about, /api/storage/info, /api/storage/clear-tile-cache, /api/preferences
  const aboutResponse = await fetch(`http://127.0.0.1:${port}/api/about`, {
    headers: { cookie: sessionCookie },
  })
  assert.equal(aboutResponse.status, 200)
  const about = await aboutResponse.json()
  const { STUDY_VERSION } = await import('../server/surfaces/capabilities.mjs')
  assert.equal(about.name, 'Minnex Study')
  assert.equal(about.version, STUDY_VERSION)
  assert.equal(about.license, 'AGPL-3.0-or-later')
  assert.equal(typeof about.notices, 'string')
  assert.ok(about.notices.length > 100)

  const tileDir = join(folders.tiles, 'nasa-blue-marble', 'v1', 'default', '0', '0')
  await mkdir(tileDir, { recursive: true })
  await writeFile(join(tileDir, '0.jpg'), Buffer.alloc(512, 1))

  const storageResponse = await fetch(`http://127.0.0.1:${port}/api/storage/info`, {
    headers: { cookie: sessionCookie },
  })
  assert.equal(storageResponse.status, 200)
  const storageInfo = await storageResponse.json()
  assert.equal(storageInfo.dataDir, folders.data)
  assert.equal(storageInfo.packsDir, folders.packs)
  assert.equal(storageInfo.cacheDir, folders.cache)
  assert.ok(Array.isArray(storageInfo.warnings))
  assert.equal(storageInfo.sizes.tileCacheBytes, 512)
  assert.equal(storageInfo.sizes.totalBytes, storageInfo.sizes.dataBytes + storageInfo.sizes.packsBytes + storageInfo.sizes.tileCacheBytes)

  const clearResponse = await fetch(`http://127.0.0.1:${port}/api/storage/clear-tile-cache`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: sessionCookie,
      origin: `http://127.0.0.1:${port}`,
    },
    body: '{}',
  })
  assert.equal(clearResponse.status, 200)
  assert.deepEqual(await clearResponse.json(), { clearedBytes: 512 })

  const afterClear = await (await fetch(`http://127.0.0.1:${port}/api/storage/info`, {
    headers: { cookie: sessionCookie },
  })).json()
  assert.equal(afterClear.sizes.tileCacheBytes, 0)

  // Preferences persistence for first-run and Settings toggles (booleans & strings)
  const prefPut = await fetch(`http://127.0.0.1:${port}/api/preferences`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      cookie: sessionCookie,
      origin: `http://127.0.0.1:${port}`,
    },
    body: JSON.stringify({
      values: {
        setupCompleted: true,
        onlinePreviews: false,
        onlineMapTiles: true,
        offlineOnly: false,
        autoUpdate: true,
      },
    }),
  })
  assert.equal(prefPut.status, 200)
  assert.deepEqual((await prefPut.json()).values, {
    setupCompleted: 'true',
    onlinePreviews: 'false',
    onlineMapTiles: 'true',
    offlineOnly: 'false',
    autoUpdate: 'true',
  })

  // When onlinePreviews is false, online preview requests are blocked cleanly.
  const blockedPreview = await fetch(`http://127.0.0.1:${port}/api/previews/wikipedia?url=${encodeURIComponent('https://en.wikipedia.org/wiki/Rome')}`, {
    headers: { cookie: sessionCookie },
  })
  assert.equal(blockedPreview.status, 403)
  assert.equal((await blockedPreview.json()).error.code, 'offline-mode')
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
