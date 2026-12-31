// HTTP-layer tests for the worldwide atlas API (/api/atlas/world/* in
// server/study-server.mjs), spawning the real server with a fresh temp
// MEMEX_STUDY_HOME and no installed resource: request-shape validation always
// answers before installed-state checks, and the installed gate reports an
// honest not-installed problem. Also direct unit checks of parseSceneRequest.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { after, before, describe, test } from 'node:test'

import { parseSceneRequest } from '../server/atlas/world/world-atlas-service.mjs'
import { parseWorldAtlasTileRequest, WORLD_ATLAS_TILE_LAYERS } from '../server/atlas/world/world-atlas-tiles.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

const VALID_SCENE_QUERY = 'west=-10&south=20&east=50&north=60&zoom=4'

describe('worldwide atlas HTTP API without any installed resource (spawned real server)', () => {
  let applicationData
  let child
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-world-atlas-api-'))
    const port = await availablePort()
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
    // The session cookie is only needed for the mutation-method check below.
    sessionCookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))
  })

  after(async () => {
    if (child && child.exitCode === null) child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  async function get(path) {
    const response = await fetch(`${baseUrl}${path}`, { headers: { cookie: sessionCookie } })
    return { status: response.status, body: await response.json() }
  }

  test('status reports not-installed with the full consumer year domain', async () => {
    const { status, body } = await get('/api/atlas/world/status')
    assert.equal(status, 200)
    assert.equal(body.installed, false)
    assert.equal(body.ready, false)
    assert.equal(body.status, 'not-installed')
    assert.equal(body.yearDomain.minimum, -9999)
    assert.ok(body.yearDomain.maximum >= 2026)
  })

  test('a malformed scene year is a 400 even though nothing is installed; valid params are a 404 not-installed', async () => {
    const malformed = await get(`/api/atlas/world/scene?year=abc&${VALID_SCENE_QUERY}`)
    assert.equal(malformed.status, 400)
    assert.equal(malformed.body.error.code, 'invalid-shape')

    const valid = await get(`/api/atlas/world/scene?year=117&${VALID_SCENE_QUERY}`)
    assert.equal(valid.status, 404)
    assert.equal(valid.body.error.code, 'not-installed')
  })

  test('counts request shape validates before installed state, then gates honestly', async () => {
    const missingYear = await get('/api/atlas/world/counts?zoom=4')
    assert.equal(missingYear.status, 400)
    assert.equal(missingYear.body.error.code, 'invalid-shape')

    const badYear = await get('/api/atlas/world/counts?year=abc&zoom=4')
    assert.equal(badYear.status, 400)
    assert.equal(badYear.body.error.code, 'invalid-shape')

    const badZoom = await get('/api/atlas/world/counts?year=117&zoom=99')
    assert.equal(badZoom.status, 400)
    assert.equal(badZoom.body.error.code, 'invalid-shape')

    const missingZoom = await get('/api/atlas/world/counts?year=117')
    assert.equal(missingZoom.status, 400)
    assert.equal(missingZoom.body.error.code, 'invalid-shape')

    const valid = await get('/api/atlas/world/counts?year=117&zoom=4')
    assert.equal(valid.status, 404)
    assert.equal(valid.body.error.code, 'not-installed')
  })

  test('scene shape problems are all plain 400 invalid-shape responses', async () => {
    // Year outside the internal domain.
    const outOfRange = await get(`/api/atlas/world/scene?year=99999&${VALID_SCENE_QUERY}`)
    assert.equal(outOfRange.status, 400)
    assert.equal(outOfRange.body.error.code, 'invalid-shape')

    // south >= north.
    const invertedLatitude = await get('/api/atlas/world/scene?year=117&west=-10&south=60&east=50&north=20&zoom=4')
    assert.equal(invertedLatitude.status, 400)
    assert.equal(invertedLatitude.body.error.code, 'invalid-shape')

    // Unknown layer name.
    const unknownLayer = await get(`/api/atlas/world/scene?year=117&${VALID_SCENE_QUERY}&layers=cities`)
    assert.equal(unknownLayer.status, 400)
    assert.equal(unknownLayer.body.error.code, 'invalid-shape')

    // Zoom out of range.
    const zoomTooHigh = await get('/api/atlas/world/scene?year=117&west=-10&south=20&east=50&north=60&zoom=19')
    assert.equal(zoomTooHigh.status, 400)
    assert.equal(zoomTooHigh.body.error.code, 'invalid-shape')
  })

  test('search validates its query shape before the installed gate', async () => {
    const tooShort = await get('/api/atlas/world/search?q=a&year=117')
    assert.equal(tooShort.status, 400)
    assert.equal(tooShort.body.error.code, 'invalid-shape')

    const wellFormed = await get('/api/atlas/world/search?q=Rome&year=117')
    assert.equal(wellFormed.status, 404)
    assert.equal(wellFormed.body.error.code, 'not-installed')
  })

  test('feature requests hit the installed gate with an honest not-installed code', async () => {
    const { status, body } = await get('/api/atlas/world/features/anything')
    assert.equal(status, 404)
    assert.equal(body.error.code, 'not-installed')

    const missingSettlementYear = await get('/api/atlas/world/features/settlement%3Arome')
    assert.equal(missingSettlementYear.status, 400)
    assert.equal(missingSettlementYear.body.error.code, 'invalid-shape')

    const timedSettlement = await get('/api/atlas/world/features/settlement%3Arome?year=47&grain=day&offset=86400000')
    assert.equal(timedSettlement.status, 404)
    assert.equal(timedSettlement.body.error.code, 'not-installed')
  })

  test('biome-at validates coordinates before the installed gate and rejects whitespace as zero', async () => {
    const missing = await get('/api/atlas/world/features/at')
    assert.equal(missing.status, 400)
    assert.equal(missing.body.error.code, 'invalid-shape')

    const whitespace = await get('/api/atlas/world/features/at?longitude=%20%20&latitude=33.5')
    assert.equal(whitespace.status, 400)
    assert.equal(whitespace.body.error.code, 'invalid-shape')

    const blankLatitude = await get('/api/atlas/world/features/at?longitude=34.5&latitude=')
    assert.equal(blankLatitude.status, 400)
    assert.equal(blankLatitude.body.error.code, 'invalid-shape')

    const wellFormed = await get('/api/atlas/world/features/at?longitude=34.5&latitude=33.5')
    assert.equal(wellFormed.status, 404)
    assert.equal(wellFormed.body.error.code, 'not-installed')
  })

  test('the retired source-map route and wrong glyph fontstacks are 404 not-found', async () => {
    const removedMapRoute = await get('/api/atlas/world/source-maps/map-117-ce')
    assert.equal(removedMapRoute.status, 404)
    assert.equal(removedMapRoute.body.error.code, 'not-found')

    const wrongFontstack = await get('/api/atlas/world/glyphs/NotAFont/0-255.pbf')
    assert.equal(wrongFontstack.status, 404)
    assert.equal(wrongFontstack.body.error.code, 'not-found')

    const malformedRange = await get('/api/atlas/world/glyphs/OpenHistorical/8190-8447.pbf')
    assert.equal(malformedRange.status, 404)
    assert.equal(malformedRange.body.error.code, 'not-found')
  })

  test('a lettering range the installed font lacks is an empty, uncached set of glyphs', async () => {
    // Curly quotes, dashes and the ellipsis (U+2000-20FF) are not in the installed lettering. A
    // 404 here made MapLibre drop every label and mark in each tile holding such a name.
    const response = await fetch(`${baseUrl}/api/atlas/world/glyphs/OpenHistorical/8192-8447.pbf`, { headers: { cookie: sessionCookie } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/x-protobuf')
    assert.equal(response.headers.get('cache-control'), 'no-cache')
    assert.equal((await response.arrayBuffer()).byteLength, 0)
  })

  test('an overlong query string is rejected with 414', async () => {
    const { status } = await get(`/api/atlas/world/scene?year=117&${VALID_SCENE_QUERY}&junk=${'x'.repeat(2_100)}`)
    assert.equal(status, 414)
  })

  test('a well-formed tile request gates on install; a malformed tile is 400', async () => {
    const missingYear = await fetch(`${baseUrl}/api/atlas/world/tiles/territories/0/0/0.pbf`, { headers: { cookie: sessionCookie } })
    assert.equal(missingYear.status, 400)
    assert.equal((await missingYear.json()).error.code, 'invalid-shape')

    const unknownLayer = await fetch(`${baseUrl}/api/atlas/world/tiles/cities/0/0/0.pbf?year=117`, { headers: { cookie: sessionCookie } })
    assert.equal(unknownLayer.status, 400)
    assert.equal((await unknownLayer.json()).error.code, 'invalid-shape')

    const valid = await fetch(`${baseUrl}/api/atlas/world/tiles/territories/0/0/0.pbf?year=117`, { headers: { cookie: sessionCookie } })
    assert.equal(valid.status, 404)
    assert.equal((await valid.json()).error.code, 'not-installed')
  })

  test('unknown world routes are 404 not-found', async () => {
    const { status, body } = await get('/api/atlas/world/unknown-route')
    assert.equal(status, 404)
    assert.equal(body.error.code, 'not-found')
  })

  test('the world atlas API is read-only: POST is 405 method-not-allowed', async () => {
    const response = await fetch(`${baseUrl}/api/atlas/world/scene?year=117&${VALID_SCENE_QUERY}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: '{}',
    })
    assert.equal(response.status, 405)
    assert.equal((await response.json()).error.code, 'method-not-allowed')
  })

  test('the pre-existing /api/atlas/status route still answers (route-nesting regression guard)', async () => {
    const { status, body } = await get('/api/atlas/status')
    assert.equal(status, 200)
    assert.equal(typeof body, 'object')
  })
})

describe('parseWorldAtlasTileRequest unit checks', () => {
  test('biomes omit year; other layers require a year and a live xyz', () => {
    const biomes = parseWorldAtlasTileRequest('biomes', '1', '0', '1', new URLSearchParams())
    assert.equal(biomes.layer, 'biomes')
    assert.equal(biomes.year, null)
    const territories = parseWorldAtlasTileRequest('territories', '3', '4', '3', new URLSearchParams('year=117'))
    assert.deepEqual({ layer: territories.layer, z: territories.z, x: territories.x, y: territories.y, year: territories.year }, {
      layer: 'territories',
      z: 3,
      x: 4,
      y: 3,
      year: 117,
    })
  })

  test('tile requests share the scene time-selection contract', () => {
    const fine = parseWorldAtlasTileRequest(
      'territories',
      '3',
      '4',
      '3',
      new URLSearchParams('year=1325&grain=day&offset=86400000'),
    )
    assert.equal(fine.grain, 'day')
    assert.equal(fine.offsetMs, 86_400_000)
    assert.throws(
      () => parseWorldAtlasTileRequest('territories', '3', '4', '3', new URLSearchParams('year=117&grain=fortnight')),
      (error) => error.requestProblem?.status === 400 && /grain/.test(error.requestProblem?.message ?? ''),
    )
  })
})

describe('parseSceneRequest unit checks', () => {
  test('west greater than east marks the viewport as crossing the antimeridian', () => {
    const input = parseSceneRequest(new URLSearchParams('year=1000&west=170&south=-50&east=-170&north=-30&zoom=3'))
    assert.equal(input.viewport.crossesAntimeridian, true)
    assert.deepEqual({ west: input.viewport.west, east: input.viewport.east }, { west: 170, east: -170 })

    const ordinary = parseSceneRequest(new URLSearchParams('year=1000&west=-170&south=-50&east=170&north=-30&zoom=3'))
    assert.equal(ordinary.viewport.crossesAntimeridian, false)
  })

  test('fractional zoom floors to an integer level', () => {
    const input = parseSceneRequest(new URLSearchParams('year=117&west=-10&south=20&east=50&north=60&zoom=3.7'))
    assert.equal(input.zoom, 3)
  })

  test('omitting layers selects the default layers in canonical order', () => {
    const input = parseSceneRequest(new URLSearchParams('year=117&west=-10&south=20&east=50&north=60&zoom=4'))
    assert.deepEqual(input.layers, ['landuse', 'territories', 'activity', 'settlements', 'landmarks'])
  })

  test('scene validation accepts every layer in the shared tile registry', () => {
    const layers = WORLD_ATLAS_TILE_LAYERS.join(',')
    const input = parseSceneRequest(new URLSearchParams(`year=117&west=-10&south=20&east=50&north=60&zoom=4&layers=${layers}`))
    assert.deepEqual(input.layers, [...WORLD_ATLAS_TILE_LAYERS])
  })

  test('an empty longitude span is rejected', () => {
    assert.throws(
      () => parseSceneRequest(new URLSearchParams('year=117&west=10&south=20&east=10&north=60&zoom=4')),
      (error) => error.requestProblem?.status === 400 && error.requestProblem?.code === 'invalid-shape',
    )
  })

  test('omitted grain defaults to year; unknown grain is rejected rather than coerced', () => {
    const input = parseSceneRequest(new URLSearchParams('year=117&west=-10&south=20&east=50&north=60&zoom=4'))
    assert.equal(input.grain, 'year')
    assert.equal(input.offsetMs, 0)
    const fine = parseSceneRequest(new URLSearchParams('year=1325&west=-10&south=20&east=50&north=60&zoom=4&grain=day&offset=86400000'))
    assert.equal(fine.grain, 'day')
    assert.equal(fine.offsetMs, 86_400_000)
    assert.throws(
      () => parseSceneRequest(new URLSearchParams('year=117&west=-10&south=20&east=50&north=60&zoom=4&grain=fortnight')),
      (error) => error.requestProblem?.status === 400 && /grain/.test(error.requestProblem?.message ?? ''),
    )
    assert.throws(
      () => parseSceneRequest(new URLSearchParams(`year=117&west=-10&south=20&east=50&north=60&zoom=4&grain=day&offset=${'9'.repeat(20)}`)),
      (error) => error.requestProblem?.status === 400 && /offset/.test(error.requestProblem?.message ?? ''),
    )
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

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 15_000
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
