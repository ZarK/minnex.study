import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

test('the real background-map API exposes only trusted sources and gates every route on the page cookie', async (context) => {
  const port = await availablePort()
  const applicationData = await mkdtemp(join(tmpdir(), 'memex-background-map-api-'))
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: resolve('.'),
    env: studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData, PORT: String(port) }),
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
  const baseUrl = `http://127.0.0.1:${port}`

  const sessionCookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))

  // Without the page cookie the API answers 401, and no page load hands the cookie out.
  const withoutCookie = await fetch(`${baseUrl}/api/map-backgrounds/catalog`)
  assert.equal(withoutCookie.status, 401)
  assert.equal(withoutCookie.headers.get('set-cookie'), null)
  const page = await fetch(`${baseUrl}/`)
  assert.equal(page.status, 401)
  assert.equal(page.headers.get('set-cookie'), null)

  const catalogResponse = await fetch(`${baseUrl}/api/map-backgrounds/catalog`, { headers: { cookie: sessionCookie } })
  assert.equal(catalogResponse.status, 200)
  const catalog = await catalogResponse.json()
  assert.equal(catalog.schemaVersion, 1)
  assert.ok(catalog.sources.length >= 10)
  assert.ok(catalog.sources.every((source) => source.tileTemplate.startsWith('/api/map-backgrounds/tiles/')))
  assert.ok(catalog.sources.every((source) => !JSON.stringify(source).includes('template":"https://')))

  const unknownTile = await fetch(`${baseUrl}/api/map-backgrounds/tiles/not-a-source/0/0/0`, { headers: { cookie: sessionCookie } })
  assert.equal(unknownTile.status, 404)
  assert.equal((await unknownTile.json()).error.code, 'unknown-map-source')

  const missingSession = await fetch(`${baseUrl}/api/map-backgrounds/packs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({ sourceId: 'not-a-source' }),
  })
  assert.equal(missingSession.status, 401)
  assert.equal((await missingSession.json()).error.code, 'unauthorized')

  const invalidPack = await fetch(`${baseUrl}/api/map-backgrounds/packs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: sessionCookie, origin: baseUrl },
    body: JSON.stringify({ sourceId: 'not-a-source', bounds: { west: 0, south: 0, east: 1, north: 1 }, minZoom: 0, maxZoom: 1 }),
  })
  assert.equal(invalidPack.status, 400)
  assert.equal((await invalidPack.json()).error.code, 'invalid-map-pack')

  // The retired image-sheet endpoint is gone rather than being a hidden compatibility API.
  const removedSheet = await fetch(`${baseUrl}/api/atlas/world/source-maps/map-117-ce`, { headers: { cookie: sessionCookie } })
  assert.equal(removedSheet.status, 404)
  assert.equal((await removedSheet.json()).error.code, 'not-found')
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
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch { /* still starting */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}
