// Synthetic, standalone tests for AtlasService place lookups and the Pleiades time domain.
// Exercises server/atlas/atlas-service.mjs directly against a hand-built fake resourceStore (no
// real installed resources, no network, no spawned server) -- the authentic-gated, full-pipeline
// coverage lives in tests/atlas-data-coverage.test.mjs; the per-parser format tests for the
// Pleiades CSV shape itself live in tests/atlas-pleiades.test.mjs.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { describe, test, before, after } from 'node:test'

import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

// ---------------------------------------------------------------------------
// A minimal hand-rolled tar.gz builder (mirrors tests/resource-acquisition.test.mjs's tarGzip)
// and a fake resourceStore exposing only the AtlasService methods it actually calls, so these
// tests need no real installed resource, no ResourceStore, and no filesystem at all.
// ---------------------------------------------------------------------------

function tarRecord(name, value) {
  const content = Buffer.from(value)
  const header = Buffer.alloc(512)
  Buffer.from(name).copy(header, 0, 0, 100)
  Buffer.from(`${content.length.toString(8).padStart(11, '0')}\0`).copy(header, 124)
  header[156] = '0'.charCodeAt(0)
  const padding = Buffer.alloc(Math.ceil(content.length / 512) * 512 - content.length)
  return Buffer.concat([header, content, padding])
}

function tarGzip(files) {
  return gzipSync(Buffer.concat([...files.map(([name, value]) => tarRecord(name, value)), Buffer.alloc(1024)]))
}

const PLEIADES_ROOT = 'synthetic-pleiades-root'

// Builds a synthetic pleiades-v4.1.tar.gz containing just the GIS CSVs a test needs (places.csv
// is always required; location_points.csv/names.csv are only included when supplied), keyed at
// the same data/gis/<name>.csv path shape the real archive uses.
function pleiadesGzipFixture({ placesCsv, pointsCsv, namesCsv }) {
  const files = [[`${PLEIADES_ROOT}/data/gis/places.csv`, placesCsv]]
  if (pointsCsv) files.push([`${PLEIADES_ROOT}/data/gis/location_points.csv`, pointsCsv])
  if (namesCsv) files.push([`${PLEIADES_ROOT}/data/gis/names.csv`, namesCsv])
  return tarGzip(files)
}

// A fake resourceStore implementing only the surface AtlasService calls: readActiveManifest
// (installed-status checks and #versioned's memoization key), and openVerifiedInstalledAsset for
// the historical-map/pleiades asset used by place and time-domain lookups.
function fakeResourceStore({ installedResources = new Set(), pleiadesGzipBytes = null, openBibleGzipBytes = null } = {}) {
  return {
    async readActiveManifest(resourceId) {
      return installedResources.has(resourceId) ? { sourceVersion: 'synthetic-v1' } : null
    },
    async openVerifiedInstalledAsset(resourceId, assetId) {
      if (resourceId === 'historical-map' && assetId === 'pleiades' && pleiadesGzipBytes) {
        return {
          handle: {
            createReadStream: () => Readable.from(pleiadesGzipBytes),
            close: async () => {},
          },
        }
      }
      if (resourceId === 'bible-evidence' && assetId === 'open-bible' && openBibleGzipBytes) {
        return {
          handle: {
            createReadStream: () => Readable.from(openBibleGzipBytes),
            close: async () => {},
          },
        }
      }
      throw new Error(`fakeResourceStore: no asset stubbed for ${resourceId}/${assetId}`)
    },
    async readInstalledAsset(resourceId, assetId) {
      throw new Error(`fakeResourceStore: readInstalledAsset not stubbed for ${resourceId}/${assetId}`)
    },
    async getResource() {
      return null
    },
  }
}

const placesCsvHeader = 'created,description,details,provenance,title,uri,id,representative_latitude,representative_longitude,bounding_box_wkt,location_precision'
const pointsCsvHeader = 'created,description,details,provenance,title,uri,id,place_id,accuracy_assessment_uri,accuracy_radius,archaeological_remains,association_certainty,geometry_wkt,year_after_which,year_before_which,location_precision'
const namesCsvHeader = 'created,description,details,provenance,title,uri,id,place_id,name_type,language_tag,attested_form,romanized_form_1,romanized_form_2,romanized_form_3,association_certainty,transcription_accuracy,transcription_completeness,year_after_which,year_before_which'

// ---------------------------------------------------------------------------
// Time domain (issue #18: GET /api/atlas/time-domain) -- AtlasService.timeDomain()
// ---------------------------------------------------------------------------

test('timeDomain returns honest nulls when the historical map is not installed', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  assert.deepEqual(await service.timeDomain(), { startYear: null, endYear: null })
})
test('timeDomain aggregates installed Pleiades temporal extents', async () => {
  const placesCsv = [placesCsvHeader, '2020-01-01T00:00:00Z,,,Test Atlas,Deep Antiquity,https://pleiades.stoa.org/places/900001,900001,10.0,10.0,,rough'].join('\n')
  const pointsCsv = [pointsCsvHeader, '2020-01-01T00:00:00Z,,,Test Atlas,Deep Antiquity point,https://pleiades.stoa.org/places/900001/point,point1,900001,,,unknown,certain,POINT (10 10),-3000,900,precise'].join('\n')

  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, pointsCsv }),
  }))

  const domain = await service.timeDomain()
  assert.equal(domain.startYear, -2999)
  assert.equal(domain.endYear, 900)
})

// ---------------------------------------------------------------------------
// Nothing-installed fallbacks keep place queries honest and empty.
// ---------------------------------------------------------------------------

test('placesForReference resolves honest empty results for both corpora when nothing is installed (issue #24)', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  assert.deepEqual(await service.placesForReference('bible', 'bible:osis:MAT.2.1'), [])
  assert.deepEqual(await service.placesForReference('odyssey', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.2'), [])
})

test('timeDomain stays honestly empty when nothing is installed (issue #24 regression guard)', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  assert.deepEqual(await service.timeDomain(), { startYear: null, endYear: null })
})

test('gazetteerPlacesInView returns installed Pleiades places in the viewport for the selected year', async () => {
  const placesCsv = [placesCsvHeader, '2020-01-01T00:00:00Z,Homeric island.,,Test Atlas,Ithaca,https://pleiades.stoa.org/places/530905,530905,38.44,20.64,,rough'].join('\n')
  const pointsCsv = [pointsCsvHeader, '2020-01-01T00:00:00Z,,,Test Atlas,Ithaca point,https://pleiades.stoa.org/places/530905/point,point1,530905,,,unknown,certain,POINT (20.64 38.44),-800,-400,precise'].join('\n')
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, pointsCsv }),
  }))

  const during = await service.gazetteerPlacesInView({
    year: -600,
    viewport: { west: 15, south: 35, east: 25, north: 42, crossesAntimeridian: false },
    limit: 20,
  })
  assert.equal(during.length, 1)
  assert.equal(during[0].id, 'pleiades:530905')
  assert.equal(during[0].properties.name, 'Ithaca')
  assert.equal(during[0].properties.dateStatus, 'Dated')

  const later = await service.gazetteerPlacesInView({
    year: 100,
    viewport: { west: 15, south: 35, east: 25, north: 42, crossesAntimeridian: false },
    limit: 20,
  })
  assert.equal(later.length, 0)

  const elsewhere = await service.gazetteerPlacesInView({
    year: -600,
    viewport: { west: 100, south: 0, east: 110, north: 10, crossesAntimeridian: false },
    limit: 20,
  })
  assert.equal(elsewhere.length, 0)

  const detail = await service.gazetteerPlaceDetail('530905')
  assert.equal(detail.name, 'Ithaca')
  assert.equal(detail.links.pleiades, 'https://pleiades.stoa.org/places/530905')
  assert.match(detail.description, /Homeric island/)
})

test('a place the gazetteer locates only roughly says so, so the map draws it as an area', async () => {
  // Pleiades 4.1 places.csv: Agade (63806066), whose site is still debated, is placed roughly at
  // a whole half degree; Nippur (912910) is placed precisely from three point locations.
  const placesCsv = [
    placesCsvHeader,
    '2023-05-02T22:04:56Z,Agade was the capital of the Akkadian state.,,Pleiades,Agade,https://pleiades.stoa.org/places/63806066,63806066,32.5,44.5,"POLYGON ((44.5 32.5, 44.5 32.5, 44.5 32.5, 44.5 32.5))",rough',
    '2010-10-05T21:23:17Z,An ancient Sumerian settlement whose ruins lie at Nuffar in modern Iraq.,,Barrington Atlas: BAtlas 93 B1 Nippur/Nufar,Nippur,https://pleiades.stoa.org/places/912910,912910,32.126762633333335,45.23056353333333,,precise',
  ].join('\n')
  const pointsCsv = [pointsCsvHeader, '2011-03-10T00:40:55Z,Point location,DARMC OBJECTID: 21510,DARMC OBJECTID: 21510,DARMC location 21510,https://pleiades.stoa.org/places/912910/darmc-location-21510,darmc-location-21510,912910,https://pleiades.stoa.org/features/metadata/darmc-a,10.0,unknown,certain,POINT (45.230833 32.126944),-750,640,precise'].join('\n')
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, pointsCsv }),
  }))
  const places = await service.gazetteerPlacesInView({
    year: -600,
    viewport: { west: 40, south: 30, east: 50, north: 36, crossesAntimeridian: false },
    limit: 20,
  })
  const byId = new Map(places.map((place) => [place.id, place]))
  assert.equal(byId.get('pleiades:63806066').properties.locationPrecision, 'rough')
  assert.equal('locationPrecision' in byId.get('pleiades:912910').properties, false)
})

test('a place the gazetteer names only in English, such as a survey area, says so, with its name count', async () => {
  // Pleiades 4.1 at 44.5 E 32.5 N: the Akkad Survey Area (360094475), named in the TAVO Index in
  // English only, and Agade (63806066), with its Akkadian names.
  const placesCsv = [
    placesCsvHeader,
    '2018-01-28T13:59:08Z,The first archaeological survey of an area of north Babylonia associated with ancient Akkad.,,TAVO Index,Akkad Survey Area,https://pleiades.stoa.org/places/360094475,360094475,32.5,44.5,"POLYGON ((45 32, 45 33, 44 33, 44 32, 45 32))",rough',
    '2023-05-02T22:04:56Z,Agade was the capital of the Akkadian state.,,Pleiades,Agade,https://pleiades.stoa.org/places/63806066,63806066,32.5,44.5,"POLYGON ((44.5 32.5, 44.5 32.5, 44.5 32.5, 44.5 32.5))",rough',
  ].join('\n')
  const namesCsv = [
    namesCsvHeader,
    '2013-09-10T00:12:09Z,"A place name from the TAVO Index (Vol. 1, p. 60)",GANE OBJECT 2248,TAVO Index,Akkad Survey,https://pleiades.stoa.org/places/360094475/akkad-survey,akkad-survey,360094475,geographic,en,,Akkad Survey,,,certain,accurate,complete,-2335,-2000',
    '2013-09-10T00:12:13Z,"A place name from the TAVO Index (Vol. 1, p. 143)",GANE OBJECT 5249,TAVO Index,AS,https://pleiades.stoa.org/places/360094475/as,as,360094475,geographic,en,,AS,,,certain,accurate,complete,-2335,-2000',
    '2018-01-11T10:43:26Z,,,Pleiades,Agade,https://pleiades.stoa.org/places/63806066/name.2018-01-11.0397045777,name.2018-01-11.0397045777,63806066,geographic,akk,,Agade,,,certain,accurate,complete,-2335,-540',
    '2018-01-11T10:46:23Z,,,Pleiades,Akkade,https://pleiades.stoa.org/places/63806066/name.2018-01-11.4143849769,name.2018-01-11.4143849769,63806066,geographic,akk,,Akkade,,,certain,accurate,complete,-2335,-540',
  ].join('\n')
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, namesCsv }),
  }))
  const places = await service.gazetteerPlacesInView({
    year: -2199,
    viewport: { west: 40, south: 30, east: 50, north: 36, crossesAntimeridian: false },
    limit: 20,
  })
  const byId = new Map(places.map((place) => [place.id, place]))
  assert.equal(byId.get('pleiades:360094475').properties.modernNameOnly, true)
  assert.equal('modernNameOnly' in byId.get('pleiades:63806066').properties, false)
  // How many names each is recorded under.
  assert.equal(byId.get('pleiades:360094475').properties.nameCount, 2)
  assert.equal(byId.get('pleiades:63806066').properties.nameCount, 2)
})

test('gazetteerPlacesCount counts year-fitting located places worldwide, with no viewport or cap', async () => {
  const placesCsv = [placesCsvHeader, '2020-01-01T00:00:00Z,Homeric island.,,Test Atlas,Ithaca,https://pleiades.stoa.org/places/530905,530905,38.44,20.64,,rough'].join('\n')
  const pointsCsv = [pointsCsvHeader, '2020-01-01T00:00:00Z,,,Test Atlas,Ithaca point,https://pleiades.stoa.org/places/530905/point,point1,530905,,,unknown,certain,POINT (20.64 38.44),-800,-400,precise'].join('\n')
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, pointsCsv }),
  }))

  assert.equal(await service.gazetteerPlacesCount({ year: -600 }), 1)
  // Outside the place's attested years the worldwide count honestly drops it.
  assert.equal(await service.gazetteerPlacesCount({ year: 100 }), 0)
})

test('gazetteerPlacesCount is zero when Pleiades is not installed', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  assert.equal(await service.gazetteerPlacesCount({ year: -600 }), 0)
})

test('gazetteerPlacesInView is empty when Pleiades is not installed', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  const places = await service.gazetteerPlacesInView({
    year: -600,
    viewport: { west: 15, south: 35, east: 25, north: 42, crossesAntimeridian: false },
    limit: 20,
  })
  assert.deepEqual(places, [])
  assert.equal(await service.gazetteerPlaceDetail('530905'), null)
})

test('ancientPlacesExtent frames the places known at their busiest year, with the years when at least a quarter as many are', async () => {
  const placesCsv = [
    placesCsvHeader,
    '2020-01-01T00:00:00Z,Homeric island.,,Test Atlas,Ithaca,https://pleiades.stoa.org/places/530905,530905,38.44,20.64,,rough',
    '2020-01-01T00:00:00Z,,,Test Atlas,Athenae,https://pleiades.stoa.org/places/579885,579885,37.972,23.722,,rough',
    '2020-01-01T00:00:00Z,,,Test Atlas,Roma,https://pleiades.stoa.org/places/423025,423025,41.891,12.486,,rough',
    '2020-01-01T00:00:00Z,,,Test Atlas,Unlocated,https://pleiades.stoa.org/places/900002,900002,,,,rough',
  ].join('\n')
  const pointsCsv = [
    pointsCsvHeader,
    '2020-01-01T00:00:00Z,,,Test Atlas,Ithaca point,https://pleiades.stoa.org/places/530905/point,point1,530905,,,unknown,certain,POINT (20.64 38.44),-800,-400,precise',
    '2020-01-01T00:00:00Z,,,Test Atlas,Athenae point,https://pleiades.stoa.org/places/579885/point,point2,579885,,,unknown,certain,POINT (23.722 37.972),-750,640,precise',
    '2020-01-01T00:00:00Z,,,Test Atlas,Roma point,https://pleiades.stoa.org/places/423025/point,point3,423025,,,unknown,certain,POINT (12.486 41.891),-753,640,precise',
  ].join('\n')
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['historical-map']),
    pleiadesGzipBytes: pleiadesGzipFixture({ placesCsv, pointsCsv }),
  }))

  const extent = await service.ancientPlacesExtent()
  // All three are known from 750 BCE to 400 BCE (astronomical -749 to -399), the busiest year being
  // the middle of that span; at least one of them from 800 BCE (-799) to 640 CE.
  assert.deepEqual(extent.years, { from: -799, to: 640, busiest: -574 })
  assert.equal(extent.placeCount, 3)
  assert.deepEqual(extent.bounds, [12.486, 37.972, 23.722, 41.891])
})

test('ancientPlacesExtent keeps a few far-flung places from shrinking the frame, and stays inside the atlas years', async () => {
  const { ancientPlacesExtent } = await import('../server/atlas/atlas-service.mjs')
  // Fifty places spread over the same lands, and one far away: the frame holds the fifty.
  const places = Array.from({ length: 50 }, (_, index) => ({ reprPoint: [10 + index * 0.2, 35 + index * 0.1], temporalExtent: { startYear: -500, endYear: 300 } }))
  places.push({ reprPoint: [150, -30], temporalExtent: { startYear: -500, endYear: 300 } })
  // A place dated from the deep past counts only from the atlas's first year.
  places.push({ reprPoint: [20, 38], temporalExtent: { startYear: -2_599_999, endYear: -400 } })
  const extent = ancientPlacesExtent(places, { minimumYear: -9999, maximumYear: 2026 })
  assert.ok(extent.bounds[2] < 30, `east edge ${extent.bounds[2]}`)
  assert.ok(extent.bounds[1] > 0, `south edge ${extent.bounds[1]}`)
  assert.deepEqual(extent.years, { from: -500, to: 300, busiest: -450 })
  assert.deepEqual(ancientPlacesExtent([places.at(-1)], { minimumYear: -9999, maximumYear: 2026 }).years, { from: -9999, to: -400, busiest: -5199 })
  assert.equal(ancientPlacesExtent([{ reprPoint: null, temporalExtent: { startYear: -500, endYear: 300 } }, { reprPoint: [1, 1] }], { minimumYear: -9999, maximumYear: 2026 }), null)
})

test('ancientPlacesExtent never takes the seam between two periods for the busiest year', async () => {
  const { ancientPlacesExtent } = await import('../server/atlas/atlas-service.mjs')
  // Ten places known until 30 BCE and twelve from 30 BCE (astronomical -29): only in that one
  // year are all twenty-two known, yet the busiest time is the later period, at its middle.
  const place = (startYear, endYear) => ({ reprPoint: [20, 38], temporalExtent: { startYear, endYear } })
  const places = [...Array.from({ length: 10 }, () => place(-329, -29)), ...Array.from({ length: 12 }, () => place(-29, 300))]
  assert.deepEqual(ancientPlacesExtent(places, { minimumYear: -9999, maximumYear: 2026 }).years, { from: -329, to: 300, busiest: 136 })
})

test('ancientPlacesExtent is null when Pleiades is not installed', async () => {
  const service = new AtlasService(fakeResourceStore({ installedResources: new Set() }))
  assert.equal(await service.ancientPlacesExtent(), null)
})

// ---------------------------------------------------------------------------
// GET /api/atlas/time-domain wiring (server/study-server.mjs's handleAtlasApi): a real spawned
// server process over HTTP, mirroring tests/library-api.test.mjs's spawn/session-cookie pattern.
// No installed resources are needed (mirrors that file's standalone rationale), so this is never
// authentic-gated -- it only proves the route is wired and returns the documented { startYear,
// endYear } shape; the aggregation logic itself is covered by the synthetic unit tests above.
// ---------------------------------------------------------------------------

describe('GET /api/atlas/time-domain (spawned server, standalone -- no installed corpus data required)', () => {
  let applicationData
  let child
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-atlas-time-domain-test-'))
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
    sessionCookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))
  })

  after(async () => {
    if (child && child.exitCode === null) child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  test('returns the documented { startYear, endYear } shape, honestly null with nothing installed', async () => {
    const response = await fetch(`${baseUrl}/api/atlas/time-domain`, {
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body, { startYear: null, endYear: null })
  })

  test('the ancient places extent is honestly null with nothing installed', async () => {
    const response = await fetch(`${baseUrl}/api/atlas/ancient-places`, {
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { extent: null })
  })

  test('authored route endpoints are gone', async () => {
    for (const pathname of ['/api/atlas/routes', '/api/atlas/routes/odysseus-wanderings']) {
      const response = await fetch(`${baseUrl}${pathname}`, {
        headers: { cookie: sessionCookie ?? '', origin: baseUrl },
      })
      assert.equal(response.status, 404)
      assert.equal((await response.json()).error.code, 'not-found')
    }
  })

  test('a non-GET method is rejected exactly like the rest of the read-only atlas API', async () => {
    const response = await fetch(`${baseUrl}/api/atlas/time-domain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: '{}',
    })
    assert.equal(response.status, 405)
    assert.equal((await response.json()).error.code, 'method-not-allowed')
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

// ---------------------------------------------------------------------------
// allPlaces (the atlas's "Show other known places" context list): every located installed
// place in one compact list carrying its primary address, honest empties for unlocated
// places and for uninstalled resources.
// ---------------------------------------------------------------------------

function openBibleGzipFixture(records) {
  const lines = records.map((record) => JSON.stringify(record)).join('\n')
  return tarGzip([['synthetic-open-bible/data/ancient.jsonl', lines]])
}

test('allPlaces lists located places with their primary address and skips unlocated ones', async () => {
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['bible-evidence']),
    openBibleGzipBytes: openBibleGzipFixture([
      {
        id: 'a1',
        friendly_id: 'Kiriathaim 1',
        verses: [{ osis: 'Num.32.37' }],
        identifications: [{ id: 'i1', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.6,31.5', lonlat_type: 'point' }] }],
      },
      {
        // No identification proposes a location: a literary place must never earn a marker.
        id: 'a2',
        friendly_id: 'Eden',
        verses: [{ osis: 'Gen.2.8' }],
        identifications: [],
      },
    ]),
  }))

  const places = await service.allPlaces()
  assert.equal(places.length, 1)
  assert.deepEqual(places[0], {
    id: 'openbible:a1',
    corpusId: 'bible',
    label: 'Kiriathaim 1',
    address: 'bible:osis:NUM.32.37',
    point: [35.6, 31.5],
  })
})

test('allPlaces is honestly empty when no place resource is installed', async () => {
  const service = new AtlasService(fakeResourceStore())
  assert.deepEqual(await service.allPlaces(), [])
})

test('placesForEntity returns only the OpenBible place joined to that clicked TIPNR identity', async () => {
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['bible-evidence']),
    openBibleGzipBytes: openBibleGzipFixture([
      {
        id: 'moseroth', friendly_id: 'Moseroth',
        linked_data: { s3b25cf: { id: 'Moserah@Deu.10.6' } },
        verses: [{ osis: 'Deut.10.6' }],
        identifications: [{ id: 'm1', score: { vote_total: 500 }, resolutions: [{ lonlat: '34.5,30.7', lonlat_type: 'point' }] }],
      },
      {
        id: 'bene', friendly_id: 'Beeroth Bene-jaakan',
        linked_data: { s3b25cf: { id: 'Bene-jaakan@Num.33.31' } },
        verses: [{ osis: 'Deut.10.6' }],
        identifications: [{ id: 'm2', score: { vote_total: 500 }, resolutions: [{ lonlat: '34.4,30.8', lonlat_type: 'point' }] }],
      },
    ]),
  }))

  assert.deepEqual((await service.placesForEntity('bible:tipnr:Moserah@Deu.10.6')).map((place) => place.id), ['openbible:moseroth'])
  assert.deepEqual((await service.placesForEntity('bible:tipnr:Bene-jaakan@Num.33.31-Deu')).map((place) => place.id), ['openbible:bene'])
})

test('placesForEntity joins a changed TIPNR reference suffix to one primary OpenBible identity', async () => {
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['bible-evidence']),
    openBibleGzipBytes: openBibleGzipFixture([
      {
        id: 'ariel', friendly_id: 'Ariel', translation_name_counts: { Ariel: 2, Jerusalem: 1 },
        linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
        verses: [{ osis: 'Isa.29.1' }],
        identifications: [{ id: 'j1', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.234167,31.776667', lonlat_type: 'point' }] }],
      },
      {
        id: 'jerusalem', friendly_id: 'Jerusalem', translation_name_counts: { Jerusalem: 100 },
        linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
        verses: [{ osis: 'Josh.10.1' }],
        identifications: [{ id: 'j2', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.234167,31.776667', lonlat_type: 'point' }] }],
      },
      {
        id: 'zion', friendly_id: 'Zion', translation_name_counts: { Jerusalem: 1, Zion: 20 },
        linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
        verses: [{ osis: 'Ps.48.2' }],
        identifications: [{ id: 'j3', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.234167,31.776667', lonlat_type: 'point' }] }],
      },
    ]),
  }))

  const places = await service.placesForEntity('bible:tipnr:Jerusalem@Gen.14.18-Rev')
  assert.deepEqual(places.map((place) => place.id), ['openbible:jerusalem'])
  assert.deepEqual(places[0].geometry.coordinates, [35.234167, 31.776667])
})

test('placesForEntity rejects an ambiguous normalized TIPNR identity', async () => {
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['bible-evidence']),
    openBibleGzipBytes: openBibleGzipFixture([
      {
        id: 'jerusalem-a', friendly_id: 'Jerusalem',
        linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
        verses: [{ osis: 'Josh.10.1' }],
        identifications: [{ id: 'ja', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.23,31.77', lonlat_type: 'point' }] }],
      },
      {
        id: 'jerusalem-b', friendly_id: 'Jerusalem',
        linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
        verses: [{ osis: 'Josh.10.2' }],
        identifications: [{ id: 'jb', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.24,31.78', lonlat_type: 'point' }] }],
      },
    ]),
  }))

  assert.deepEqual(await service.placesForEntity('bible:tipnr:Jerusalem@Gen.14.18-Rev'), [])
})

test('placesForEntity can identify Mount Nebo without returning its linked Abarim synonym', async () => {
  const service = new AtlasService(fakeResourceStore({
    installedResources: new Set(['bible-evidence']),
    openBibleGzipBytes: openBibleGzipFixture([
      {
        id: 'abarim', friendly_id: 'Abarim',
        linked_data: { s3b25cf: { id: 'Nebo_Mount@Deu.32.49' } },
        verses: [{ osis: 'Deut.32.49' }],
        identifications: [{ id: 'n1', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.7152,31.7539', lonlat_type: 'representative point' }] }],
      },
      {
        id: 'mount-nebo', friendly_id: 'Mount Nebo', translation_name_counts: { 'Mount Nebo': 18, Nebo: 2 },
        linked_data: { s3b25cf: { id: 'Nebo_Mount@Deu.32.49' } },
        verses: [{ osis: 'Deut.32.49' }],
        identifications: [{ id: 'n2', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.75,31.766667', lonlat_type: 'point' }] }],
      },
    ]),
  }))

  const places = await service.placesForEntity('bible:tipnr:Nebo_Mount@Num.27.12-Jer')
  assert.deepEqual(places.map((place) => place.id), ['openbible:mount-nebo'])
})

test('AtlasService.markResourceDirty for mhudi or egils-saga does not clear cached Bible or Pleiades entries', async () => {
  let openBibleReads = 0
  let pleiadesReads = 0
  const placesCsv = [placesCsvHeader, '2020-01-01T00:00:00Z,Homeric island.,,Test Atlas,Ithaca,https://pleiades.stoa.org/places/530905,530905,38.44,20.64,,rough'].join('\n')
  const pointsCsv = [pointsCsvHeader, '2020-01-01T00:00:00Z,,,Test Atlas,Ithaca point,https://pleiades.stoa.org/places/530905/point,point1,530905,,,unknown,certain,POINT (20.64 38.44),-800,-400,precise'].join('\n')
  const pleiadesBytes = pleiadesGzipFixture({ placesCsv, pointsCsv })
  const openBibleBytes = openBibleGzipFixture([
    {
      id: 'jerusalem', friendly_id: 'Jerusalem',
      linked_data: { s3b25cf: { id: 'Jerusalem@Jos.10.1' } },
      verses: [{ osis: 'Josh.10.1' }],
      identifications: [{ id: 'j1', score: { vote_total: 500 }, resolutions: [{ lonlat: '35.234167,31.776667', lonlat_type: 'point' }] }],
    },
  ])
  const service = new AtlasService({
    async readActiveManifest(resourceId) {
      if (resourceId === 'bible-evidence' || resourceId === 'historical-map') return { sourceVersion: 'v1' }
      return null
    },
    async openVerifiedInstalledAsset(resourceId, assetId) {
      if (resourceId === 'bible-evidence' && assetId === 'open-bible') {
        openBibleReads += 1
        return { handle: { createReadStream: () => Readable.from(openBibleBytes), close: async () => {} } }
      }
      if (resourceId === 'historical-map' && assetId === 'pleiades') {
        pleiadesReads += 1
        return { handle: { createReadStream: () => Readable.from(pleiadesBytes), close: async () => {} } }
      }
      throw new Error(`unexpected ${resourceId}/${assetId}`)
    },
  })

  // Populate Bible and Pleiades caches, plus synthetic prose work caches.
  await service.placesForEntity('bible:tipnr:Jerusalem@Jos.10.1')
  await service.timeDomain()
  service.cache.set('mhudi:v1:places:mhudi', Promise.resolve({ index: new Map(), places: [], byKey: new Map() }))
  service.cache.set('egils-saga:v1:places:egils-saga', Promise.resolve({ index: new Map(), places: [], byKey: new Map() }))
  assert.equal(openBibleReads, 1)
  assert.equal(pleiadesReads, 1)

  // Updating mhudi and egils-saga evicts only their own entries; Bible and Pleiades stay warm.
  service.markResourceDirty('mhudi')
  assert.equal(service.cache.has('mhudi:v1:places:mhudi'), false)
  assert.equal(service.cache.has('egils-saga:v1:places:egils-saga'), true)
  service.markResourceDirty('egils-saga')
  assert.equal(service.cache.has('egils-saga:v1:places:egils-saga'), false)

  await service.placesForEntity('bible:tipnr:Jerusalem@Jos.10.1')
  await service.timeDomain()
  assert.equal(openBibleReads, 1, 'Bible OpenBible cache was not wiped by prose book updates')
  assert.equal(pleiadesReads, 1, 'Pleiades cache was not wiped by prose book updates')

  // Updating bible-evidence evicts Bible cache without wiping Pleiades.
  service.markResourceDirty('bible-evidence')
  await service.placesForEntity('bible:tipnr:Jerusalem@Jos.10.1')
  await service.timeDomain()
  assert.equal(openBibleReads, 2, 'Bible OpenBible cache refreshed after bible-evidence update')
  assert.equal(pleiadesReads, 1, 'Pleiades cache stayed warm during bible-evidence update')
})

test('WorldAtlasService.markResourceDirty ignores book updates and marks dirty only for map resources', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'minnex-world-dirty-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const service = new WorldAtlasService({}, root)
  service.dirty = false

  service.markResourceDirty('mhudi')
  service.markResourceDirty('egils-saga')
  service.markResourceDirty('web-updated')
  assert.equal(service.dirty, false, 'book updates must not mark WorldAtlasService dirty')

  for (const mapId of ['world-history-atlas', 'wikidata-realms', 'world-settlements', 'historical-map', 'environment-layers', 'world-map-art', 'world-settlement-art']) {
    service.dirty = false
    service.markResourceDirty(mapId)
    assert.equal(service.dirty, true, `${mapId} must mark WorldAtlasService dirty`)
  }
})
