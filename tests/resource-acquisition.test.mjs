import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { access, cp, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { listTarGzipEntries, listZipEntries, stripArchiveRoot } from '../server/archive.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { LibraryStore } from '../server/library-store.mjs'
import { PAGE_COOKIE, applyLocalSecurityHeaders, validateLocalRequest, validateMutationBody, validateOfferFolderBody } from '../server/request-boundary.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore, evidenceCompanionsForWork, renameWithRetry } from '../server/resource-store.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { ResourceValidationError, auditUsfmStructure, hashFile, validateBibleEvidence, validateHistoricalMap, validateLiveVectorService, validateResource, validateUsfm, validateUsfmStructural } from '../server/validators.mjs'

const asvGenesisBoundary = String.raw`\id GEN - American Standard Version
\h Genesis
\c 1
\p
\v 1 \w In|strong="H8064"\w* \w the|strong="H1254"\w* \w beginning|strong="H7225"\w* \w God|strong="H8064"\w* \w created|strong="H1254"\w* \w the|strong="H1254"\w* \w heavens|strong="H8064"\w* \w and|strong="H8064"\w* \w the|strong="H1254"\w* \w earth|strong="H8064"\w*.`

const asvRevelationBoundary = String.raw`\id REV - American Standard Version
\h Revelation
\c 22
\p
\v 21 \w The|strong="G3956"\w* \w grace|strong="G5485"\w* \w of|strong="G5485"\w* \w the|strong="G3956"\w* \w Lord|strong="G2962"\w* \w Jesus|strong="G2424"\w* \w be|strong="G3956"\w* \w with|strong="G3326"\w* \w the|strong="G3956"\w* saints. Amen.`

test('release catalog pins every complete acquisition package', () => {
  assert.deepEqual(
    releaseResourceCatalog.map((resource) => resource.id).slice(0, 14),
    ['web-updated', 'american-standard', 'odyssey-editions', 'edda-editions', 'bible-evidence', 'odyssey-annotations', 'historical-map', 'world-history-atlas', 'world-landmarks', 'world-settlements', 'world-terrain-relief', 'world-terrain-relief-low', 'world-map-art', 'open-historical-map'],
  )
  assert.equal(releaseResourceCatalog.some((resource) => resource.id === 'environment-layers'), false)

  const webUpdated = catalogResource('web-updated')
  assert.equal(webUpdated.validator.expectedBooks.length, 81)
  assert.equal(webUpdated.validator.expectedVerses, 38058)
  assert.equal(webUpdated.assets[0].sha256, '345f087c56266b4419b9fbcdeab19633920d8921de7db77a600a96ae39961354')

  const americanStandard = catalogResource('american-standard')
  assert.equal(americanStandard.validator.expectedBooks.length, 66)
  assert.equal(americanStandard.validator.expectedVerses, 31102)
  assert.equal(americanStandard.validator.finalAddress, 'REV.22.21')

  const odyssey = catalogResource('odyssey-editions')
  assert.equal(odyssey.validator.expectedBooks, 24)
  assert.equal(odyssey.validator.editions.length, 3)
  assert.deepEqual(odyssey.assets.slice(1).map((asset) => asset.addressMarkers), [12107, 2434, 1048])

  const annotations = catalogResource('odyssey-annotations')
  assert.equal(annotations.assets[0].md5, 'cb9d641b4659699e455090486759544e')
  assert.equal(annotations.validator.expectedBooks, 24)

  const historicalMap = catalogResource('historical-map')
  assert.equal(historicalMap.validator.pleiadesPlaces, 41480)
  assert.deepEqual(historicalMap.validator.naturalEarthLayers, ['land', 'coastline', 'ocean', 'lakes', 'rivers', 'relief'])
  assert.equal(historicalMap.assets.some((asset) => asset.kind !== 'download'), false)
  assert.equal(historicalMap.estimatedDownloadBytes, 214610021)
  assert.match(historicalMap.assets[0].url, /codeload\.github\.com\/isawnyu\/pleiades\.datasets\/legacy\.tar\.gz\/b6a6790f71c45e4a4ef60fce296c506f28f458bf$/)
  const marine = historicalMap.assets.find((asset) => asset.id === 'marine')
  const lakes10m = historicalMap.assets.find((asset) => asset.id === 'lakes-10m')
  assert.equal(marine.sha256, 'bbc3da5d37af620f9dcc7645f7586436cde867dbfbf4cf5f2cf14f686d311e00')
  assert.equal(lakes10m.sha256, '0803a06f9c3cb4671d89b68c48b142aad9366ba40f665245e12a913fbc61722a')
  assert.match(marine.url, /naturalearth\/5\.1\.2\/10m\/physical\/ne_10m_geography_marine_polys\.zip$/)

  const worldAtlas = catalogResource('world-history-atlas')
  assert.equal(worldAtlas.assets.length, 15)
  assert.equal(worldAtlas.estimatedDownloadBytes, worldAtlas.assets.reduce((sum, asset) => sum + asset.bytes, 0))
  assert.equal(worldAtlas.validator.kind, 'world-history-atlas')
  assert.equal(worldAtlas.validator.expectedRadiocarbonRows, 173946)
  assert.equal(worldAtlas.validator.expectedCountries, 177)
  // Dataverse assets hand off to a pinned S3 host; every other asset must stay
  // strictly redirect-free.
  const redirectingAssets = worldAtlas.assets.filter((asset) => asset.allowedRedirectHosts !== undefined)
  assert.deepEqual(redirectingAssets.map((asset) => asset.id), ['archaeoglobe-regions', 'archaeoglobe-consensus', 'archaeoglobe-public'])
  assert.equal(redirectingAssets.every((asset) => asset.allowedRedirectHosts.length === 1 && asset.allowedRedirectHosts[0] === 'dvn-cloud-iqss.s3.amazonaws.com'), true)
  assert.equal(
    redirectingAssets.every((asset) => asset.reviewedSource === `reviewed-sources/archaeoglobe/${asset.name}`),
    true,
  )
  assert.equal(
    worldAtlas.assets.find((asset) => asset.id === 'wikidata-landmarks')?.reviewedSource,
    'reviewed-sources/wikidata/wikidata-landmarks-2026-08-01.json',
  )

  const downloadableAssets = releaseResourceCatalog.flatMap((resource) => resource.assets.filter((asset) => asset.kind === 'download'))
  assert.equal(downloadableAssets.every((asset) => Number.isSafeInteger(asset.bytes) && asset.bytes > 0), true)
  assert.equal(downloadableAssets.every((asset) => /^[a-f0-9]{64}$/.test(asset.sha256)), true)

  const openHistoricalMap = catalogResource('open-historical-map')
  assert.equal(openHistoricalMap.delivery, 'live')
  assert.equal(openHistoricalMap.requiredDiskBytes, 0)
  assert.equal(openHistoricalMap.validator.tileJsonUrl, 'https://vtiles.openhistoricalmap.org/maps/ohm.json')
  assert.deepEqual(openHistoricalMap.validator.requiredFields, ['start_decdate', 'end_decdate'])
  assert.deepEqual(openHistoricalMap.validator.tileChecks.map((check) => check.zoom), [0, 4, 8, 12])
})

test('the expanded catalog holds an integrity contract for every entry', () => {
  // Breadth: the worldwide scripture set plus the original resources.
  assert.ok(releaseResourceCatalog.length >= 50, `catalog has ${releaseResourceCatalog.length} entries`)
  const ids = releaseResourceCatalog.map((resource) => resource.id)
  assert.equal(new Set(ids).size, ids.length, 'resource ids are unique')

  for (const resource of releaseResourceCatalog) {
    assert.equal(typeof resource.title, 'string')
    assert.ok(resource.title.length > 0, `${resource.id} has a title`)
    assert.ok(['corpus', 'evidence', 'map', 'service'].includes(resource.kind), `${resource.id} kind`)
    assert.equal(typeof resource.rights, 'string')
    assert.ok(resource.rights.length > 0, `${resource.id} has rights`)
    assert.ok(resource.attribution.length > 0, `${resource.id} has attribution`)
    assert.ok(resource.scope.length > 0, `${resource.id} has scope`)
    assert.equal(typeof resource.sourceUrl, 'string')
    assert.ok(resource.validator && typeof resource.validator.kind === 'string', `${resource.id} has a validator`)
    assert.ok(Array.isArray(resource.dependentCapabilities) && resource.dependentCapabilities.length > 0, `${resource.id} capabilities`)

    const downloads = resource.assets.filter((asset) => asset.kind === 'download')
    if (resource.delivery === 'live') {
      assert.equal(downloads.length, 0, `${resource.id} live service has no downloads`)
      continue
    }
    assert.ok(downloads.length > 0, `${resource.id} has download assets`)
    assert.equal(resource.estimatedDownloadBytes, downloads.reduce((sum, asset) => sum + asset.bytes, 0), `${resource.id} estimatedDownloadBytes matches its assets`)
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes, `${resource.id} requiredDiskBytes covers the download`)
    for (const asset of downloads) {
      assert.match(asset.url, /^https:\/\//, `${resource.id}/${asset.id} url`)
      assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0, `${resource.id}/${asset.id} bytes`)
      assert.match(asset.sha256 ?? '', /^[a-f0-9]{64}$/, `${resource.id}/${asset.id} sha256`)
    }
  }

  const ebible = releaseResourceCatalog.filter((resource) => resource.id.startsWith('ebible-'))
  assert.ok(ebible.length >= 40, `eBible editions present (${ebible.length})`)
  const languages = new Set(ebible.map((resource) => resource.languageName))
  assert.ok(languages.size >= 30, `eBible editions span ${languages.size} languages`)
  for (const resource of ebible) {
    assert.equal(resource.validator.kind, 'usfm-structural', `${resource.id} uses the structural validator`)
    assert.ok(Array.isArray(resource.validator.expectedBooks) && resource.validator.expectedBooks.length > 0)
    assert.ok(resource.validator.expectedChapters > 0)
    assert.ok(resource.validator.expectedVerses > 0)
    assert.ok(resource.validator.expectedNonEmptyVerses > 0)
    assert.ok(resource.validator.expectedDistinctAddresses > 0)
    assert.equal(typeof resource.language, 'string')
    assert.equal(typeof resource.languageName, 'string')
    assert.equal(resource.assets.length, 1)
    assert.equal(resource.assets[0].id, 'usfm')
    assert.match(resource.assets[0].url, /^https:\/\/ebible\.org\/Scriptures\/[A-Za-z0-9-]+_usfm\.zip$/)
  }

  // The Nordic shelf: every legally redistributable eBible.org edition in a Nordic
  // language, each bucketed under its own natural language label in the grouped UI.
  const nordicLanguages = ['Danish', 'Swedish', 'Norwegian (Bokmål)', 'Icelandic', 'Finnish']
  for (const language of nordicLanguages) {
    assert.ok(ebible.some((resource) => resource.languageName === language), `a ${language} edition is cataloged`)
  }
  assert.equal(ebible.filter((resource) => resource.languageName === 'Swedish').length, 2, 'both open Swedish editions are cataloged')
  assert.equal(ebible.filter((resource) => resource.languageName === 'Icelandic').length, 2, 'both open Icelandic editions are cataloged')

  // The popular public-domain English and American editions.
  for (const id of ['ebible-eng-kjv', 'ebible-enggnv', 'ebible-engdby', 'ebible-engylt', 'ebible-engdra', 'ebible-engwebster', 'ebible-engbsb', 'ebible-eng-rv', 'ebible-engjps']) {
    assert.ok(ebible.some((resource) => resource.id === id), `${id} is cataloged`)
  }
})

test('the production service check verifies live OHM metadata, attribution, temporal fields, and required scales without installing it', async (context) => {
  const root = await temporaryDirectory(context)
  const metadata = validOhmTileJson()
  const store = new ResourceStore(root, {
    fetchImplementation: async (url, options = {}) => {
      if (url === 'https://vtiles.openhistoricalmap.org/maps/ohm.json') {
        return new Response(JSON.stringify(metadata), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      // A real streamed tile body with NO Content-Length header: the official CDN serves tiles
      // chunked without one (observed live 2026-07-19), and the check must measure the actual
      // bytes rather than trust a header -- this fixture pins exactly that contract.
      assert.notEqual(options.method, 'HEAD', 'the tile check must GET the body, not HEAD the headers')
      return new Response(new Uint8Array(2048), {
        status: 200,
        headers: { 'content-type': 'application/x-protobuf' },
      })
    },
  })
  await store.initialize()

  const state = await store.checkLiveService('open-historical-map')

  assert.equal(state.status, 'online')
  assert.equal(state.installedAt, null)
  assert.equal(state.activeVersion, null)
  assert.equal(state.validation.vectorLayers, 2)
  assert.equal(state.validation.tileChecks.length, 4)
  assert.equal(await store.readActiveManifest('open-historical-map'), null)
})

test('an unreachable OHM service becomes unavailable and never installed', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => { throw new Error('network offline') },
  })
  await store.initialize()

  const state = await store.checkLiveService('open-historical-map')

  assert.equal(state.status, 'unavailable')
  assert.equal(state.failure.code, 'source-unreachable')
  assert.equal(state.installedAt, null)
  assert.equal(await store.readActiveManifest('open-historical-map'), null)
})

test('OHM metadata without attribution or temporal fields cannot pass the live service contract', () => {
  const resource = catalogResource('open-historical-map')
  const metadata = validOhmTileJson()
  metadata.attribution = ''

  assert.throws(
    () => validateLiveVectorService(resource, metadata, validOhmTileChecks(resource)),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )

  metadata.attribution = '<a>OpenHistoricalMap</a>'
  delete metadata.vector_layers[0].fields.end_decdate
  assert.throws(
    () => validateLiveVectorService(resource, metadata, validOhmTileChecks(resource)),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )
})

test('OHM accepts the published wide field schema within bounded metadata limits', () => {
  const resource = catalogResource('open-historical-map')
  const metadata = validOhmTileJson()
  metadata.vector_layers[0].fields = Object.fromEntries([
    ['start_decdate', 'Number'],
    ['end_decdate', 'Number'],
    ...Array.from({ length: 493 }, (_, index) => [`published_field_${index}`, 'String']),
  ])

  const validation = validateLiveVectorService(resource, metadata, validOhmTileChecks(resource))
  assert.equal(validation.vectorLayers, 2)

  metadata.vector_layers[0].fields = Object.fromEntries(Array.from({ length: 1_025 }, (_, index) => [`field_${index}`, 'String']))
  assert.throws(
    () => validateLiveVectorService(resource, metadata, validOhmTileChecks(resource)),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible',
  )
})

test('OHM rejects an unreviewed tile host before making any tile request', async (context) => {
  const root = await temporaryDirectory(context)
  const metadata = validOhmTileJson()
  metadata.tiles = ['https://attacker.invalid/maps/ohm/{z}/{x}/{y}']
  let requests = 0
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      requests += 1
      return new Response(JSON.stringify(metadata), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  await store.initialize()

  const state = await store.checkLiveService('open-historical-map')

  assert.equal(requests, 1)
  assert.equal(state.status, 'unavailable')
  assert.equal(state.failure.code, 'incompatible')
})

test('OHM rejects redirects before following them to another host', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 302,
      headers: { location: 'https://attacker.invalid/ohm.json' },
    }),
  })
  await store.initialize()

  const state = await store.checkLiveService('open-historical-map')

  assert.equal(state.status, 'unavailable')
  assert.equal(state.failure.code, 'incompatible')
})

test('OHM rejects oversized or non-JSON TileJSON before parsing', async (context) => {
  const root = await temporaryDirectory(context)
  const oversized = new ResourceStore(root, {
    fetchImplementation: async () => new Response('{}', {
      status: 200,
      headers: { 'content-length': '1000001', 'content-type': 'application/json' },
    }),
  })
  await oversized.initialize()
  const oversizedState = await oversized.checkLiveService('open-historical-map')
  assert.equal(oversizedState.status, 'unavailable')
  assert.equal(oversizedState.failure.code, 'incompatible')

  const secondRoot = await temporaryDirectory(context)
  const wrongType = new ResourceStore(secondRoot, {
    fetchImplementation: async () => new Response('{}', {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    }),
  })
  await wrongType.initialize()
  const wrongTypeState = await wrongType.checkLiveService('open-historical-map')
  assert.equal(wrongTypeState.status, 'unavailable')
  assert.equal(wrongTypeState.failure.code, 'incompatible')
})

test('installed update checks expose an available update as an actionable state', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 200,
      headers: { 'content-length': String(resource.assets[0].bytes) },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: '2026-06-25',
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })

  const state = await store.compareUpdate(resource.id)

  assert.equal(state.status, 'update-available')
  assert.equal(state.updateComparison.available, true)
  assert.equal(state.failure, null)
})

test('an accepted published version remains current after update comparison', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 200,
      headers: { 'content-length': String(resource.assets[0].bytes) },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })

  const state = await store.compareUpdate(resource.id)

  assert.equal(state.status, 'installed')
  assert.equal(state.updateComparison.available, false)
  assert.equal(state.failure, null)
})

test('an update comparison never overwrites an in-flight acquisition status', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 200,
      headers: { 'content-length': String(resource.assets[0].bytes) },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'downloading',
    attemptId: 'd2345678-1234-4234-9234-123456789abc',
    progress: { assets: [{ assetId: resource.assets[0].id, completedBytes: 1024, totalBytes: 4096, complete: false }], completedBytes: 1024, totalBytes: 4096 },
  })

  const state = await store.compareUpdate(resource.id)

  assert.equal(state.status, 'downloading')
  assert.equal(state.progress.completedBytes, 1024)
  assert.ok(Array.isArray(state.updateComparison.remoteAssets))
})

test('publisher failures keep installed update availability unknown and complete in bounded parallel time', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('historical-map')
  let startedRequests = 0
  const store = new ResourceStore(root, {
    updateRequestTimeoutMs: 25,
    fetchImplementation: async (_url, options) => {
      startedRequests += 1
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    },
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })
  const startedAt = Date.now()

  const state = await store.compareUpdate(resource.id)

  assert.equal(startedRequests, resource.assets.length)
  assert.ok(Date.now() - startedAt < 250, 'Update HEAD checks must run concurrently with a timeout.')
  assert.equal(state.status, 'installed')
  assert.equal(state.updateComparison.available, null)
  assert.equal(state.failure.code, 'source-unreachable')
})

test('the acquisition queue enforces its global concurrency limit', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, { maxConcurrentAcquisitions: 1 })
  await store.initialize()
  await store.waitForAcquisitionSlot()
  let secondStarted = false
  const second = store.waitForAcquisitionSlot().then(() => { secondStarted = true })
  await new Promise((resolveWait) => setImmediate(resolveWait))
  assert.equal(secondStarted, false)

  store.releaseAcquisitionSlot()
  await second
  assert.equal(secondStarted, true)
  store.releaseAcquisitionSlot()
})

test('concurrent starts reserve one resource job before asynchronous state reads', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  let releaseJob
  let launches = 0
  const heldJob = new Promise((resolveJob) => { releaseJob = resolveJob })
  store.runQueuedAcquisition = async (resource) => {
    launches += 1
    await heldJob
    return store.readState(resource.id)
  }

  const states = await Promise.all(Array.from({ length: 25 }, () => store.start('american-standard', { acceptPublishedVersion: true })))

  assert.equal(launches, 1)
  assert.ok(states.every((state) => state.status === 'queued'))
  releaseJob()
  await store.jobs.get('american-standard')
})

test('restart preserves a drift-gated update-available state that was never installed', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  const store = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Restart must remain offline.') } })
  await store.initialize()
  // The reviewed-baseline drift gate marks a never-installed resource update-available with
  // no active version; a restart must keep it actionable, not push it through installed-state
  // validation and report a spurious error.
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'update-available',
    activeVersion: null,
    updateComparison: {
      available: true,
      reviewedVersion: '2026-06-25',
      publishedVersion: resource.publishedVersion,
      rights: resource.rights,
      scope: resource.scope,
    },
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Restart must remain offline.') } })
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'update-available')
  assert.equal(state.failure, null)
})

test('restart treats a previously unavailable OHM check as stale so startup can try again', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  await firstStore.writeState('open-historical-map', {
    resourceId: 'open-historical-map',
    status: 'unavailable',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'source-unreachable', message: 'OpenHistoricalMap TileJSON could not be reached.' },
    updateComparison: null,
    updatedAt: '2026-07-17T00:00:00.000Z',
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Network must not be used during restore.') } })
  await restarted.initialize()
  const state = await restarted.readState('open-historical-map')
  assert.equal(state.status, 'unchecked')
})

test('restart never treats a previously online OHM check as current or installed', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  await firstStore.writeState('open-historical-map', {
    resourceId: 'open-historical-map',
    status: 'online',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: { checkedAt: '2026-07-17T00:00:00.000Z' },
    failure: null,
    updateComparison: null,
    updatedAt: '2026-07-17T00:00:00.000Z',
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Network must not be used during restore.') } })
  await restarted.initialize()
  const state = await restarted.readState('open-historical-map')

  assert.equal(state.status, 'unchecked')
  assert.equal(state.installedAt, null)
})

test('offline restart rejects fabricated installed contracts and resets OHM without networking', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  const installedResources = releaseResourceCatalog.filter((resource) => resource.delivery !== 'live')

  for (const resource of installedResources) {
    await installFabricatedContract(firstStore, root, resource)
  }
  await firstStore.writeState('open-historical-map', {
    resourceId: 'open-historical-map',
    status: 'online',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: { checkedAt: '2026-07-17T00:00:00.000Z' },
    failure: null,
    updateComparison: null,
    updatedAt: '2026-07-17T00:00:00.000Z',
  })

  const restarted = new ResourceStore(root, {
    fetchImplementation: async () => { throw new Error('Offline restoration must not use the network.') },
  })
  await restarted.initialize()
  const entries = await restarted.listResources()

  assert.deepEqual(
    entries.filter((entry) => entry.resource.delivery === 'download').map((entry) => entry.state.status),
    installedResources.map(() => 'error'),
  )
  const liveService = entries.find((entry) => entry.resource.id === 'open-historical-map')
  assert.equal(liveService.state.status, 'unchecked')
  assert.equal(liveService.state.installedAt, null)
  assert.equal(await restarted.readActiveManifest('open-historical-map'), null)
})

test('authentic acquired resources revalidate complete manifests and scope offline', {
  skip: !process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT,
}, async () => {
  const store = new ResourceStore(process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT, {
    fetchImplementation: async () => { throw new Error('Authentic offline restoration must not use the network.') },
  })
  await store.initialize()
  const entries = await store.listResources()
  // The catalog offers many more resources than any one library installs; the offline
  // restoration contract is about the ones that actually hold an installed version.
  const installed = entries.filter((entry) => entry.resource.delivery === 'download' && entry.state.activeVersion !== null)

  assert.ok(installed.length >= 6, `installed resources ${installed.length}`)
  assert.equal(installed.every((entry) => entry.state.status === 'installed'), true)
  assert.equal(installed.every((entry) => {
    const integrity = entry.state.validation?.integrity?.length
    if (entry.resource.id === 'historical-map') {
      const downloads = entry.resource.assets.filter((asset) => asset.kind === 'download')
      const predecessor = downloads.filter((asset) => asset.id !== 'marine' && asset.id !== 'lakes-10m')
      return integrity === downloads.length || integrity === predecessor.length
    }
    return integrity === entry.resource.assets.length
  }), true)
  assert.equal(entries.find((entry) => entry.resource.id === 'bible-evidence').state.validation.scope.stepFiles, 106)
  assert.equal(entries.find((entry) => entry.resource.id === 'bible-evidence').state.validation.scope.openBibleFiles, 6634)
  assert.equal(entries.find((entry) => entry.resource.id === 'historical-map').state.validation.scope.pleiadesPlaces, 41480)
  assert.deepEqual(entries.find((entry) => entry.resource.id === 'historical-map').state.validation.scope.naturalEarthLayers, ['land', 'coastline', 'ocean', 'lakes', 'rivers', 'relief'])
})

test('restart rejects a false installed state when a reviewed artifact is missing', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  await installFabricatedContract(store, root, resource)
  const active = await store.readActiveManifest(resource.id)
  await rm(join(active.directory, resource.assets[0].name))

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Restart must remain offline.') } })
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'error')
  assert.equal(state.activeVersion, null)
  assert.equal(state.failure.code, 'incomplete')
})

// Recovery against the release catalog needs content that genuinely passes the store's
// deep verification, which hashes installed bytes against the reviewed catalog --
// fabricated bytes can never satisfy it (by design). These authentic-gated tests copy the
// real american-standard artifact into a minimal managed layout to prove recovery over
// production data and the cross-surface corpus/search contracts. The default-suite tests
// further below run the same recovery paths on every `npm test` using the checked-in
// authentic pinned odyssey-annotations artifact.
const recoveryAuthenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const recoveryGate = { skip: !recoveryAuthenticRoot }

const BROKEN_RECOVERY_STATE = {
  resourceId: 'american-standard',
  status: 'error',
  activeVersion: null,
  installedAt: null,
  attemptId: null,
  progress: null,
  validation: null,
  failure: { code: 'permission-denied', message: 'The installed contract could not be restored.', details: {} },
  updateComparison: null,
  updatedAt: '2026-07-22T00:00:00.000Z',
}

async function authenticMiniRoot(context) {
  const root = await temporaryDirectory(context)
  const manifest = JSON.parse(await readFile(join(recoveryAuthenticRoot, 'active', 'american-standard.json'), 'utf8'))
  await mkdir(join(root, 'active'), { recursive: true })
  await mkdir(join(root, 'state'), { recursive: true })
  await cp(join(recoveryAuthenticRoot, 'versions', manifest.directory), join(root, 'versions', manifest.directory), { recursive: true })
  await writeFile(join(root, 'active', 'american-standard.json'), JSON.stringify(manifest))
  return { root, manifest }
}

test('restart recovers an errored state whose active manifest and content remain intact (issue #22)', recoveryGate, async (context) => {
  const { root, manifest } = await authenticMiniRoot(context)
  // The incident shape: a transiently failed state write persisted as a permission error
  // with the installed-facing fields stripped -- while manifest + content survive.
  await writeFile(join(root, 'state', 'american-standard.json'), JSON.stringify(BROKEN_RECOVERY_STATE))

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Recovery must remain offline.') } })
  await restarted.initialize()
  const state = await restarted.readState('american-standard')

  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, manifest.sourceVersion)
  assert.equal(state.failure, null)
  // Issue #22 criterion 2 spans three surfaces that must agree after recovery -- library
  // state, corpus availability, and search-index coverage -- all read through the real
  // product contracts over the recovered store (no text-serves-while-errored split).
  const entries = await restarted.listResources()
  const listed = entries.find((entry) => entry.resource.id === 'american-standard')
  assert.equal(listed.state.status, 'installed')
  assert.ok(await restarted.readActiveManifest('american-standard'))

  const corpusService = new CorpusService(restarted)
  const corpora = await corpusService.listCorpora()
  const asvEdition = corpora.find((corpus) => corpus.id === 'bible')?.editions.find((edition) => edition.id === 'american-standard')
  assert.equal(asvEdition?.installed, true, 'corpus availability reflects the recovered resource')
  const passage = await corpusService.passage('bible', ['american-standard'], 'bible:osis:GEN.1')
  assert.ok(passage.editions[0].units.length > 0, 'the recovered edition genuinely serves text')

  const libraryRoot = await temporaryDirectory(context)
  const libraryStore = new LibraryStore(join(libraryRoot, 'library'))
  await libraryStore.initialize()
  const searchService = new SearchService(corpusService, libraryStore)
  await searchService.rebuild()
  const searchStatus = await searchService.status()
  assert.ok(
    searchStatus.corpusCoverage.some((coverage) => coverage.editionId === 'american-standard'),
    'search-index coverage includes the recovered edition',
  )
  const searched = await searchService.search({ q: 'beginning', edition: 'american-standard', limit: 10 })
  assert.ok(
    searched.results.some((result) => result.editionId === 'american-standard' && result.address === 'bible:osis:GEN.1.1'),
    'the rebuilt index genuinely serves a recovered passage, not just coverage metadata',
  )
})

test('a recovered candidate earns installed through full verification even under deferred startup validation (issue #22)', recoveryGate, async (context) => {
  const { root, manifest } = await authenticMiniRoot(context)
  await writeFile(join(root, 'state', 'american-standard.json'), JSON.stringify(BROKEN_RECOVERY_STATE))

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Recovery must remain offline.') } })
  await restarted.initialize({ deferInstalledValidation: true })
  const state = await restarted.readState('american-standard')

  // Recovery never rides the shallow identity check: the persisted state is fully
  // verified installed, not an unaudited candidate carrying a revalidating marker.
  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, manifest.sourceVersion)
  assert.notEqual(state.revalidating, true)
})

test('recovery keeps an honest current error when the manifest survives but the content does not (issue #22)', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  await installFabricatedContract(store, root, resource)
  const active = await store.readActiveManifest(resource.id)
  await rm(join(active.directory, resource.assets[0].name))
  await store.writeState(resource.id, {
    resourceId: resource.id,
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'permission-denied', message: 'The installed contract could not be restored.', details: {} },
    updateComparison: null,
    updatedAt: '2026-07-22T00:00:00.000Z',
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Recovery must remain offline.') } })
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  // Still an error -- but the CURRENT verification failure, never a resurrected install
  // and never the stale permission failure the broken write left behind.
  assert.equal(state.status, 'error')
  assert.equal(state.activeVersion, null)
  assert.equal(state.failure.code, 'incomplete')

  // The real corpus route agrees with the errored state: the edition is not installed and
  // no text serves, even though the active manifest survives as retry evidence.
  const corpusService = new CorpusService(restarted)
  const corpora = await corpusService.listCorpora()
  const asvEdition = corpora.find((corpus) => corpus.id === 'bible')?.editions.find((edition) => edition.id === 'american-standard')
  assert.equal(asvEdition?.installed, false, 'corpus availability reflects the errored resource')
  const served = await corpusService.passage('bible', ['american-standard'], 'bible:osis:GEN.1')
    .then((passage) => passage.editions.some((edition) => edition.units.length > 0), () => false)
  assert.equal(served, false, 'the corpus route cannot serve text while the resource claims error')
})

test('an errored state with no active manifest is left alone by recovery (issue #22)', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  await store.writeState(resource.id, {
    resourceId: resource.id,
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'source-unreachable', message: 'The download failed.', details: {} },
    updateComparison: null,
    updatedAt: '2026-07-22T00:00:00.000Z',
  })

  const restarted = new ResourceStore(root)
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'source-unreachable')
})

test('a quarantined corrupt state file recovers to installed when the content it lost track of is valid (issue #22)', recoveryGate, async (context) => {
  const { root, manifest } = await authenticMiniRoot(context)
  await writeFile(join(root, 'state', 'american-standard.json'), '{not-json')

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Recovery must remain offline.') } })
  await restarted.initialize()
  const state = await restarted.readState('american-standard')

  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, manifest.sourceVersion)
  const stateFiles = await readdir(join(root, 'state'))
  assert.ok(stateFiles.some((name) => name.includes('.invalid.')), 'the corrupt file is preserved as quarantine evidence')
})

// Default-suite recovery proof over the shipped resource contract: the checked-in fixture
// at tests/fixtures/ancient-geographies.zip is the authentic pinned odyssey-annotations
// artifact (CC BY 4.0; attribution in the release catalog entry), asserted below against
// the reviewed catalog pin, so the positive recovery paths run on every `npm test`
// against the REAL release catalog with no external data root.
const ANNOTATIONS_FIXTURE_PATH = fileURLToPath(new URL('./fixtures/ancient-geographies.zip', import.meta.url))
let annotationsFixtureBytesCache = null
async function annotationsFixture() {
  if (!annotationsFixtureBytesCache) annotationsFixtureBytesCache = await readFile(ANNOTATIONS_FIXTURE_PATH)
  return annotationsFixtureBytesCache
}

test('the checked-in recovery fixture is the authentic pinned odyssey-annotations artifact', async () => {
  const resource = catalogResource('odyssey-annotations')
  const bytes = await annotationsFixture()
  assert.equal(bytes.length, resource.assets[0].bytes)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), resource.assets[0].sha256)
})

function brokenAnnotationsState(overrides = {}) {
  return {
    resourceId: 'odyssey-annotations',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'permission-denied', message: 'The installed contract could not be restored.', details: {} },
    updateComparison: null,
    updatedAt: '2026-07-22T00:00:00.000Z',
    ...overrides,
  }
}

function offlineRecoveryStore(root) {
  return new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Recovery must remain offline.') } })
}

// The layout recovery starts from is written by the REAL acquisition pipeline (staging,
// validation, activation) over the REAL release catalog -- the mock transport serves the
// authentic pinned artifact -- so these tests break and restore a state the production
// code itself persisted under the shipped resource contract.
async function annotationsRecoveryRoot(context) {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('odyssey-annotations')
  const bytes = await annotationsFixture()
  const installer = new ResourceStore(root, {
    fetchImplementation: async () => new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } }),
  })
  await installer.initialize()
  const installed = await installer.acquire(resource)
  assert.equal(installed.status, 'installed')
  const manifest = await installer.readActiveManifest(resource.id)
  return { root, resource, manifest }
}

test('default-suite recovery: an errored state with surviving verified authentic content recovers to a normalized installed state (issue #22)', async (context) => {
  const { root, resource } = await annotationsRecoveryRoot(context)
  const attemptId = randomUUID()
  await mkdir(join(root, 'attempts', `${resource.id}-${attemptId}`), { recursive: true })
  await writeFile(join(root, 'attempts', `${resource.id}-${attemptId}`, resource.assets[0].name), 'partial staged bytes')
  await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState({
    attemptId,
    progress: {
      assets: [{ assetId: 'annotations', completedBytes: 10, totalBytes: resource.assets[0].bytes, complete: false }],
      completedBytes: 10,
      totalBytes: resource.assets[0].bytes,
    },
    updateComparison: {
      available: true,
      reviewedVersion: resource.reviewedVersion,
      publishedVersion: resource.publishedVersion,
      rights: resource.rights,
      scope: resource.scope,
    },
  })))

  const store = offlineRecoveryStore(root)
  await store.initialize()
  const state = await store.readState(resource.id)

  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, resource.publishedVersion)
  assert.equal(state.failure, null)
  assert.equal(state.validation.integrity[0].sha256, resource.assets[0].sha256)
  assert.equal(state.validation.scope.books.length, 24)
  // The recovered installed state is fully normalized: no acquisition-only leftovers.
  assert.equal(state.attemptId, null)
  assert.equal(state.updateComparison, null)
  assert.equal(state.progress.completedBytes, state.progress.totalBytes)
  assert.equal(state.progress.assets.every((asset) => asset.complete), true)
  // The superseded attempt's staged bytes are reclaimed by the orphan sweep.
  assert.deepEqual(await readdir(join(root, 'attempts')), [])
})

test('default-suite recovery: a quarantined corrupt state file recovers to installed over authentic content (issue #22)', async (context) => {
  const { root, resource } = await annotationsRecoveryRoot(context)
  await writeFile(join(root, 'state', `${resource.id}.json`), '{not-json')

  const store = offlineRecoveryStore(root)
  await store.initialize()
  const state = await store.readState(resource.id)

  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, resource.publishedVersion)
  const stateFiles = await readdir(join(root, 'state'))
  assert.ok(stateFiles.some((name) => name.includes('.invalid.')), 'the corrupt file is preserved as quarantine evidence')
})

test('default-suite recovery: missing installed content keeps an honest current error and a resumable attempt (issue #22)', async (context) => {
  const { root, resource, manifest } = await annotationsRecoveryRoot(context)
  await rm(join(manifest.directory, resource.assets[0].name))
  const attemptId = randomUUID()
  await mkdir(join(root, 'attempts', `${resource.id}-${attemptId}`), { recursive: true })
  await writeFile(join(root, 'attempts', `${resource.id}-${attemptId}`, resource.assets[0].name), 'partial staged bytes')
  await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState({ attemptId })))

  const store = offlineRecoveryStore(root)
  await store.initialize()
  const state = await store.readState(resource.id)

  // Still an error -- the CURRENT verification failure, not a resurrected install.
  assert.equal(state.status, 'error')
  assert.equal(state.activeVersion, null)
  assert.equal(state.failure.code, 'incomplete')
  // The failed candidate keeps its attempt linkage, so the staged bytes stay resumable.
  assert.equal(state.attemptId, attemptId)
  assert.deepEqual(await readdir(join(root, 'attempts')), [`${resource.id}-${attemptId}`])
})

test('default-suite recovery: a surviving manifest for an unreviewed version is not resurrected (issue #22)', async (context) => {
  const { root, resource } = await annotationsRecoveryRoot(context)
  const manifestPath = join(root, 'active', `${resource.id}.json`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  await writeFile(manifestPath, JSON.stringify({ ...manifest, sourceVersion: '2025-01-01' }))
  await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState()))

  const store = offlineRecoveryStore(root)
  await store.initialize()
  const state = await store.readState(resource.id)

  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'permission-denied', 'the honest original error is preserved, not replaced by a promotion attempt')
  // The surviving manifest and content are retry evidence, never servable: every consumer
  // surface reads through these store APIs, and both refuse while the state claims error.
  await assert.rejects(store.readInstalledAsset(resource.id, 'annotations'), (error) => error.resourceFailure?.code === 'not-installed')
  await assert.rejects(store.openVerifiedInstalledAsset(resource.id, 'annotations'), (error) => error.resourceFailure?.code === 'not-installed')
})

test('default-suite recovery: catalog-owned labels are refreshed while the source identity stays pinned (issue #22)', async (context) => {
  for (const tampered of [
    { attribution: 'Someone else entirely.' },
    { rights: 'All rights reserved.' },
    { scope: 'A different scope claim' },
  ]) {
    const { root, resource } = await annotationsRecoveryRoot(context)
    const manifestPath = join(root, 'active', `${resource.id}.json`)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    await writeFile(manifestPath, JSON.stringify({ ...manifest, ...tampered }))
    await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState()))

    const store = offlineRecoveryStore(root)
    await store.initialize()
    const state = await store.readState(resource.id)
    const recovered = await store.readActiveManifest(resource.id)

    assert.equal(state.status, 'installed', `${Object.keys(tampered)[0]} catalog metadata is refreshed from the reviewed pin`)
    assert.equal(recovered.attribution, resource.attribution)
    assert.equal(recovered.rights, resource.rights)
    assert.equal(recovered.sourceUrl, resource.sourceUrl)
    assert.equal(recovered.reviewedVersion, resource.reviewedVersion)
    assert.equal(recovered.scope, resource.scope)
  }

  for (const tampered of [
    { sourceUrl: 'https://attacker.invalid/corpus' },
    { reviewedVersion: '2020-01-01' },
  ]) {
    const { root, resource } = await annotationsRecoveryRoot(context)
    const manifestPath = join(root, 'active', `${resource.id}.json`)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    await writeFile(manifestPath, JSON.stringify({ ...manifest, ...tampered }))
    await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState()))

    const store = offlineRecoveryStore(root)
    await store.initialize()
    const state = await store.readState(resource.id)
    assert.equal(state.status, 'error', `${Object.keys(tampered)[0]} is the installed identity and must not recover from a substitution`)
    assert.equal(state.failure.code, 'permission-denied', 'the honest original error is preserved')
    await assert.rejects(
      store.readInstalledAsset(resource.id, 'annotations'),
      (error) => error.resourceFailure?.code === 'not-installed',
      `${Object.keys(tampered)[0]}-tampered content must not serve while the state claims error`,
    )
  }
})

test('default-suite recovery: a recovered candidate earns installed through full verification under deferred startup validation (issue #22)', async (context) => {
  const { root, resource } = await annotationsRecoveryRoot(context)
  await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(brokenAnnotationsState()))

  const store = offlineRecoveryStore(root)
  await store.initialize({ deferInstalledValidation: true })
  const state = await store.readState(resource.id)

  assert.equal(state.status, 'installed')
  assert.notEqual(state.revalidating, true)
  assert.equal(state.validation.scope.books.length, 24)
})

test('renameWithRetry retries transient contention codes and still propagates persistent failures', async () => {
  let flaky = 0
  await renameWithRetry('from', 'to', async () => {
    flaky += 1
    if (flaky < 3) { const error = new Error('busy'); error.code = 'EPERM'; throw error }
  })
  assert.equal(flaky, 3, 'a transient EPERM is retried until the rename lands')

  let persistent = 0
  await assert.rejects(
    renameWithRetry('from', 'to', async () => { persistent += 1; const error = new Error('denied'); error.code = 'EPERM'; throw error }),
    (error) => error.code === 'EPERM',
  )
  assert.equal(persistent, 4, 'retries are bounded, then the failure propagates')

  let foreign = 0
  await assert.rejects(
    renameWithRetry('from', 'to', async () => { foreign += 1; const error = new Error('gone'); error.code = 'ENOENT'; throw error }),
    (error) => error.code === 'ENOENT',
  )
  assert.equal(foreign, 1, 'non-contention codes are never retried')
})

test('malformed persisted state is quarantined without blocking library startup', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  await writeFile(store.statePath('web-updated'), '{not-json')

  const restarted = new ResourceStore(root)
  await restarted.initialize()
  const entries = await restarted.listResources()
  const state = entries.find((entry) => entry.resource.id === 'web-updated').state

  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'unreadable-state')
  assert.equal(entries.length, releaseResourceCatalog.length)
  assert.equal((await readdir(join(root, 'state'))).some((name) => name.startsWith('web-updated.json.invalid.')), true)
})

test('oversized persisted JSON is bounded before parsing', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  await writeFile(store.statePath('web-updated'), JSON.stringify({ padding: 'x'.repeat(1_000_001) }))
  const state = await store.readState('web-updated')
  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'unreadable-state')

  await writeFile(store.activePath('web-updated'), JSON.stringify({ padding: 'x'.repeat(1_000_001) }))
  await assert.rejects(
    store.readActiveManifest('web-updated'),
    SyntaxError,
  )
})

test('startup removes only recognized stale atomic-write temporary files', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const staleName = 'web-updated.json.1234.12345678-1234-4234-9234-123456789abc.tmp'
  await writeFile(join(root, 'state', staleName), 'stale')
  await writeFile(join(root, 'state', 'keep.tmp'), 'keep')

  await new ResourceStore(root).initialize()

  await assert.rejects(access(join(root, 'state', staleName)), { code: 'ENOENT' })
  await access(join(root, 'state', 'keep.tmp'))
})

test('incomplete authentic USFM boundary records cannot activate as a complete corpus', async (context) => {
  const root = await temporaryDirectory(context)
  const archivePath = join(root, 'asv-boundaries.zip')
  await writeFile(archivePath, storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ]))

  await assert.rejects(
    validateUsfm(catalogResource('american-standard'), archivePath),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )
})

test('duplicate verse addresses cannot substitute for a complete USFM address set', async (context) => {
  const root = await temporaryDirectory(context)
  const archivePath = join(root, 'duplicate-address.zip')
  // GEN.1.1 appears twice and GEN.1.2 is missing: the verse-marker total still equals two,
  // but the address coverage is incomplete.
  await writeFile(archivePath, storedZip([['01-GEN.usfm', '\\id GEN\n\\c 1\n\\v 1 First.\n\\v 1 Duplicate first.\n']]))
  const resource = {
    validator: {
      kind: 'usfm',
      expectedBooks: ['GEN'],
      expectedChapters: 1,
      expectedVerses: 2,
      firstAddress: 'GEN.1.1',
      interiorAddress: 'GEN.1.1',
      finalAddress: 'GEN.1.1',
    },
  }

  await assert.rejects(
    validateUsfm(resource, archivePath),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )
})

test('the structural USFM validator accepts an archive matching its pinned structure', async (context) => {
  const root = await temporaryDirectory(context)
  const archivePath = join(root, 'structural.zip')
  await writeFile(archivePath, storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ]))
  const resource = {
    validator: {
      kind: 'usfm-structural',
      expectedBooks: ['GEN', 'REV'],
      expectedChapters: 2,
      expectedVerses: 2,
      expectedDistinctAddresses: 2,
      expectedNonEmptyVerses: 2,
    },
  }

  const scope = await validateUsfmStructural(resource, archivePath)

  assert.deepEqual(scope, { books: 2, chapters: 2, verses: 2, nonEmptyVerses: 2, distinctAddresses: 2 })
})

test('the structural USFM validator rejects unknown book codes, drifted counts, and unreadable text', async (context) => {
  const root = await temporaryDirectory(context)

  const unknownPath = join(root, 'unknown-book.zip')
  await writeFile(unknownPath, storedZip([['99-ZZZ.usfm', '\\id ZZZ\n\\c 1\n\\v 1 Not a scripture book.\n']]))
  await assert.rejects(
    auditUsfmStructure(unknownPath),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible',
  )

  const emptyPath = join(root, 'empty-verses.zip')
  await writeFile(emptyPath, storedZip([['02-GEN.usfm', '\\id GEN\n\\c 1\n\\v 1\n']]))
  await assert.rejects(
    auditUsfmStructure(emptyPath),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )

  const driftedPath = join(root, 'drifted.zip')
  await writeFile(driftedPath, storedZip([['02-GENeng-asv.usfm', asvGenesisBoundary]]))
  await assert.rejects(
    validateUsfmStructural({
      validator: {
        kind: 'usfm-structural',
        expectedBooks: ['GEN', 'REV'],
        expectedChapters: 2,
        expectedVerses: 2,
        expectedDistinctAddresses: 2,
        expectedNonEmptyVerses: 2,
      },
    }, driftedPath),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )
})

test('the structural USFM scan follows publisher file-name order, not raw archive order', async (context) => {
  const root = await temporaryDirectory(context)
  const archivePath = join(root, 'out-of-order.zip')
  // Revelation stored physically before Genesis, as a few eBible archives really do.
  await writeFile(archivePath, storedZip([
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
  ]))

  const structure = await auditUsfmStructure(archivePath)

  assert.deepEqual(structure.books, ['GEN', 'REV'])
})

test('a changed publisher file is staged with exact byte and hash evidence and adoptable as the new pin', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('american-standard')
  const newerArchive = storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ])
  const newerSha = createHash('sha256').update(newerArchive).digest('hex')
  const store = new ResourceStore(root, {
    fetchImplementation: async (_url, options = {}) => new Response(options.method === 'HEAD' ? null : newerArchive, {
      status: 200,
      headers: {
        'content-length': String(newerArchive.length),
        'last-modified': 'Tue, 28 Jul 2026 03:04:29 GMT',
      },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })

  // 1. The update check reports the publisher change with the pinned evidence.
  const compared = await store.compareUpdate(resource.id)
  assert.equal(compared.status, 'update-available')
  assert.equal(compared.updateComparison.available, true)
  assert.equal(compared.updateComparison.canStage, true)
  assert.deepEqual(
    compared.updateComparison.changedAssets.map((asset) => [asset.assetId, asset.pinnedBytes, asset.remoteBytes]),
    [['usfm', resource.assets[0].bytes, newerArchive.length]],
  )

  // 2. Staging downloads the current bytes, hashes them, and records the structure.
  const staged = await store.stageUpdate(resource.id)
  const snapshot = staged.updateComparison.staged
  assert.equal(staged.status, 'update-available')
  assert.equal(snapshot.sourceVersion, '2026-07-28')
  assert.equal(snapshot.assets[0].bytes, newerArchive.length)
  assert.equal(snapshot.assets[0].sha256, newerSha)
  assert.equal(snapshot.assets[0].pinnedSha256, resource.assets[0].sha256)
  assert.deepEqual(snapshot.validator.expectedBooks, ['GEN', 'REV'])
  assert.equal(snapshot.validator.expectedVerses, 2)

  // 3. Accepting re-validates the staged bytes and installs them as the new pin.
  const accepted = await store.acceptStagedUpdate(resource.id)
  assert.equal(accepted.status, 'installed')
  assert.equal(accepted.activeVersion, '2026-07-28')
  const state = await store.readState(resource.id)
  assert.equal(state.pinOverride.sourceVersion, '2026-07-28')
  assert.equal(state.pinOverride.assets.usfm.sha256, newerSha)
  const manifest = await store.readActiveManifest(resource.id)
  assert.equal(manifest.sourceVersion, '2026-07-28')

  // 4. A fresh publisher check against the accepted pin is honestly up to date.
  const recheck = await store.compareUpdate(resource.id)
  assert.equal(recheck.status, 'installed')
  assert.equal(recheck.updateComparison.available, false)
  assert.equal(recheck.failure, null)

  // 5. Restart revalidates the accepted pin fully offline.
  const restarted = new ResourceStore(root, {
    fetchImplementation: async () => { throw new Error('Offline restoration must not use the network.') },
  })
  await restarted.initialize()
  const after = await restarted.readState(resource.id)
  assert.equal(after.status, 'installed')
  assert.equal(after.activeVersion, '2026-07-28')
  assert.equal(after.failure, null)
})

test('a swept staged snapshot is dropped honestly so the review re-downloads instead of looping', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('american-standard')
  const newerArchive = storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ])
  const store = new ResourceStore(root, {
    fetchImplementation: async (_url, options = {}) => new Response(options.method === 'HEAD' ? null : newerArchive, {
      status: 200,
      headers: { 'content-length': String(newerArchive.length), 'last-modified': 'Tue, 28 Jul 2026 03:04:29 GMT' },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })
  await store.compareUpdate(resource.id)
  const staged = await store.stageUpdate(resource.id)
  const attemptId = staged.updateComparison.staged.attemptId
  // Simulate a restart sweeping the staging area out from under the staged proposal.
  await rm(join(root, 'attempts', `${resource.id}-${attemptId}`), { recursive: true, force: true })

  await assert.rejects(
    store.acceptStagedUpdate(resource.id),
    (error) => error?.resourceFailure?.code === 'incomplete',
  )
  assert.equal((await store.readState(resource.id)).updateComparison.staged, undefined)

  // A fresh check must not resurrect the swept snapshot; staging again recovers fully.
  const rechecked = await store.compareUpdate(resource.id)
  assert.equal(rechecked.updateComparison.staged, undefined)
  const restaged = await store.stageUpdate(resource.id)
  assert.ok(restaged.updateComparison.staged)
  const accepted = await store.acceptStagedUpdate(resource.id)
  assert.equal(accepted.status, 'installed')
})

test('a changed publisher file for a fixture-validated resource stays an honest blocked update', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('historical-map')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 200,
      headers: { 'content-length': '12345' },
    }),
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })

  const compared = await store.compareUpdate(resource.id)

  assert.equal(compared.status, 'installed')
  assert.equal(compared.updateComparison.available, null)
  assert.equal(compared.updateComparison.canStage, false)
  assert.equal(compared.failure.code, 'incompatible')
  await assert.rejects(
    store.stageUpdate(resource.id),
    (error) => error?.resourceFailure?.code === 'incompatible',
  )
})

test('accepting without a staged snapshot fails honestly instead of installing anything', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('offline') } })
  await store.initialize()

  await assert.rejects(
    store.acceptStagedUpdate('american-standard'),
    (error) => error?.resourceFailure?.code === 'incomplete',
  )
  assert.equal((await store.readState('american-standard')).activeVersion, null)
})

test('a wrong pinned checksum is rejected as corrupt before scope validation', async (context) => {
  const root = await temporaryDirectory(context)
  const assetPath = join(root, 'corrupt-source.zip')
  await writeFile(assetPath, 'bytes that do not match the pinned source')
  const resource = catalogResource('american-standard')
  const corruptContract = {
    ...resource,
    assets: [{ ...resource.assets[0], sha256: '0'.repeat(64) }],
  }

  await assert.rejects(
    validateResource(corruptContract, new Map([['usfm', assetPath]])),
    (error) => error instanceof ResourceValidationError
      && error.code === 'corrupt'
      && error.details.expected === '0'.repeat(64)
      && typeof error.details.observed === 'string',
  )
})

test('PAX paths preserve long authentic archive names for validation', async (context) => {
  const root = await temporaryDirectory(context)
  const archivePath = join(root, 'pax-path.tar.gz')
  const longPath = 'STEPBible-STEPBible-Data-b86d26c/Versification/TVTMS - Translators Versification Traditions with Methodology for Standardisation for Eng+Heb+Lat+Grk+Others - STEPBible.org CC BY.txt'
  await writeFile(archivePath, paxTarGzip(longPath, 'versification evidence'))

  const entries = await listTarGzipEntries(archivePath)
  const evidence = entries.find((entry) => entry.type === '0')
  assert.equal(stripArchiveRoot(evidence.name), longPath.slice(longPath.indexOf('/') + 1))
})

test('duplicate evidence archive paths cannot satisfy complete-source counts', async (context) => {
  const root = await temporaryDirectory(context)
  const stepPath = join(root, 'step.tar.gz')
  const openBiblePath = join(root, 'open-bible.tar.gz')
  await writeFile(stepPath, tarGzip([
    ['source/Versification/TVTMS-reviewed.txt', 'one'],
    ['source/Versification/TVTMS-reviewed.txt', 'two'],
    ['source/Proper Nouns/TIPNR-reviewed.txt', 'three'],
  ]))
  await writeFile(openBiblePath, tarGzip([['source/data/ancient.jsonl', '{}']]))
  const resource = {
    validator: {
      kind: 'bible-evidence',
      stepFiles: 3,
      openBibleFiles: 1,
      openBibleJsonLines: ['data/ancient.jsonl'],
    },
  }

  await assert.rejects(
    validateBibleEvidence(resource, new Map([['step-bible', stepPath], ['open-bible', openBiblePath]])),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete' && /duplicate/.test(error.message),
  )
})

test('an arbitrary shapefile cannot substitute for the reviewed Natural Earth layer set', async (context) => {
  const root = await temporaryDirectory(context)
  const pleiadesPath = join(root, 'pleiades.tar.gz')
  const landPath = join(root, 'land.zip')
  await writeFile(pleiadesPath, tarGzip([['source/data/json/1.json', '{}']]))
  await writeFile(landPath, storedZip([['unexpected.shp', 'geometry']]))
  const resource = {
    validator: { kind: 'historical-map', pleiadesPlaces: 1, naturalEarthLayers: ['land'] },
  }

  await assert.rejects(
    validateHistoricalMap(resource, new Map([['pleiades', pleiadesPath], ['land', landPath]])),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete' && /reviewed/.test(error.message),
  )
})

test('archive metadata that declares an oversized expanded payload is rejected before inflation', () => {
  const archive = storedZip([['small.txt', 'safe']])
  const centralOffset = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  archive.writeUInt32LE(600_000_000, centralOffset + 24)

  assert.throws(() => listZipEntries(archive), /ARCHIVE_ENTRY_SIZE_LIMIT_EXCEEDED/)
})

test('loopback mutations reject rebound hosts, hostile origins, and simple content types', () => {
  const valid = {
    method: 'POST',
    headers: {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
      'content-type': 'application/json',
      cookie: `${PAGE_COOKIE}=current-session`,
    },
  }
  assert.equal(validateLocalRequest(valid, 4173, { apiRequest: true }), null)
  assert.equal(validateLocalRequest(valid, 4173, { apiRequest: true, sessionToken: 'current-session' }), null)
  assert.equal(validateLocalRequest({ ...valid, headers: { ...valid.headers, cookie: '' } }, 4173, { apiRequest: true, sessionToken: 'current-session' })?.code, 'invalid-session')
  assert.equal(validateLocalRequest({ ...valid, headers: { ...valid.headers, host: 'attacker.invalid' } }, 4173)?.code, 'invalid-host')
  assert.equal(validateLocalRequest({ ...valid, headers: { ...valid.headers, origin: 'https://attacker.invalid' } }, 4173, { apiRequest: true })?.code, 'invalid-origin')
  assert.equal(validateLocalRequest({ ...valid, headers: { ...valid.headers, 'content-type': 'text/plain' } }, 4173, { apiRequest: true })?.code, 'unsupported-media-type')
  assert.equal(validateLocalRequest({ ...valid, headers: { ...valid.headers, 'content-type': 'application/octet-stream' } }, 4173, { apiRequest: true })?.code, 'unsupported-media-type')
  assert.equal(validateLocalRequest({
    ...valid,
    headers: { ...valid.headers, 'content-type': 'application/octet-stream' },
  }, 4173, { apiRequest: true, sessionToken: 'current-session', allowedMediaTypes: ['application/octet-stream'] }), null)

  // PUT and DELETE mutations (used by the library routes) must be held to the same
  // origin/session checks as POST, and must not bypass them.
  const put = { ...valid, method: 'PUT' }
  assert.equal(validateLocalRequest(put, 4173, { apiRequest: true, sessionToken: 'current-session' }), null)
  assert.equal(validateLocalRequest({ ...put, headers: { ...put.headers, origin: 'https://attacker.invalid' } }, 4173, { apiRequest: true })?.code, 'invalid-origin')
  assert.equal(validateLocalRequest({ ...put, headers: { ...put.headers, cookie: '' } }, 4173, { apiRequest: true, sessionToken: 'current-session' })?.code, 'invalid-session')

  const del = { method: 'DELETE', headers: { host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173', cookie: `${PAGE_COOKIE}=current-session` } }
  // DELETE carries no body, so it is exempt from the content-type check but still origin/session gated.
  assert.equal(validateLocalRequest(del, 4173, { apiRequest: true, sessionToken: 'current-session' }), null)
  assert.equal(validateLocalRequest({ ...del, headers: { ...del.headers, origin: 'https://attacker.invalid' } }, 4173, { apiRequest: true })?.code, 'invalid-origin')
  assert.equal(validateLocalRequest({ ...del, headers: { ...del.headers, cookie: '' } }, 4173, { apiRequest: true, sessionToken: 'current-session' })?.code, 'invalid-session')

  // Non-mutating GET on an API route stays unchecked for body/origin.
  assert.equal(validateLocalRequest({ method: 'GET', headers: { host: '127.0.0.1:4173' } }, 4173, { apiRequest: true }), null)
})

test('mutation bodies reject valid JSON with a non-object or unsupported shape', () => {
  assert.deepEqual(validateMutationBody(null), {
    status: 400,
    code: 'invalid-json-shape',
    message: 'Request body must contain a JSON object.',
  })
  assert.equal(validateOfferFolderBody({}), null)
  assert.equal(validateOfferFolderBody({ folder: 'C:\\\\Users\\\\me\\\\Downloads' }), null)
  assert.equal(validateOfferFolderBody({ folder: '' })?.code, 'invalid-json-shape')
  assert.equal(validateOfferFolderBody({ folder: 1 })?.code, 'invalid-json-shape')
  assert.equal(validateOfferFolderBody({ path: 'Downloads' })?.code, 'invalid-json-shape')
  assert.equal(validateMutationBody({ acceptPublishedVersion: true }), null)
  assert.equal(validateMutationBody({ confirmDependencies: false }), null)
  assert.equal(validateMutationBody([]).code, 'invalid-json-shape')
  assert.equal(validateMutationBody({ acceptPublishedVersion: 'yes' }).code, 'invalid-json-shape')
  assert.equal(validateMutationBody({ unexpected: true }).code, 'invalid-json-shape')
})

test('local application responses deny framing and cross-origin resource use', () => {
  const headers = new Map()
  applyLocalSecurityHeaders({ setHeader: (name, value) => headers.set(name, value) })

  assert.match(headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal(headers.get('x-frame-options'), 'DENY')
  assert.equal(headers.get('x-content-type-options'), 'nosniff')
  assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin')
})

test('download redirects are rejected before any redirected request is made', async (context) => {
  const root = await temporaryDirectory(context)
  let requests = 0
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      requests += 1
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:4173/api/resources' } })
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', '62345678-1234-4234-9234-123456789abc', 'redirect.bin')

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  assert.equal(requests, 1)
})

test('download targets resolving to loopback are rejected before fetch', async (context) => {
  const root = await temporaryDirectory(context)
  let requests = 0
  const store = new ResourceStore(root, {
    fetchImplementation: async () => { requests += 1; return new Response('source') },
    lookupImplementation: async () => [{ address: '127.0.0.1', family: 4 }],
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', '72345678-1234-4234-9234-123456789abc', 'private.bin')

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  assert.equal(requests, 0)
})

test('IPv4-mapped IPv6 loopback targets are rejected before fetch', async (context) => {
  const root = await temporaryDirectory(context)
  let requests = 0
  const store = new ResourceStore(root, {
    lookupImplementation: async () => [{ address: '0:0:0:0:0:ffff:7f00:1', family: 6 }],
    fetchImplementation: async () => {
      requests += 1
      return new Response('unreachable')
    },
  })
  await store.initialize()

  await assert.rejects(
    store.fetchReviewedResponse('https://example.com/resource.zip'),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  assert.equal(requests, 0)
})

test('reviewed responses cannot change query identity', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      const response = new Response('publisher response')
      Object.defineProperty(response, 'url', { value: 'https://example.com/resource.zip?version=other' })
      return response
    },
  })
  await store.initialize()

  await assert.rejects(
    store.fetchReviewedResponse('https://example.com/resource.zip?version=reviewed'),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
})

test('a range response resumes durable staged bytes', async (context) => {
  const root = await temporaryDirectory(context)
  let observedRange = null
  const store = new ResourceStore(root, {
    fetchImplementation: async (_url, options) => {
      observedRange = options.headers.Range
      return new Response('def', { status: 206, headers: { 'content-length': '3', 'content-range': 'bytes 3-5/6' } })
    },
  })
  await store.initialize()
  const attemptDirectory = join(root, 'attempts', 'american-standard-12345678-1234-4234-9234-123456789abc')
  const assetPath = join(attemptDirectory, 'resume.bin')
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(assetPath, 'abc')
  await store.writeState('american-standard', {
    resourceId: 'american-standard',
    status: 'downloading',
    activeVersion: null,
    installedAt: null,
    attemptId: '12345678-1234-4234-9234-123456789abc',
    failure: null,
    updateComparison: null,
    validation: null,
    updatedAt: null,
    progress: { assets: [{ assetId: 'source', completedBytes: 3, totalBytes: 6, complete: false }], completedBytes: 3, totalBytes: 6 },
  })

  await store.acquireDownload(
    { id: 'american-standard' },
    { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
    assetPath,
    new AbortController().signal,
  )

  assert.equal(observedRange, 'bytes=3-')
  assert.equal(await readFile(assetPath, 'utf8'), 'abcdef')
  assert.equal((await store.readState('american-standard')).progress.assets[0].complete, true)
})

test('a mismatched resume range cannot append bytes to a staged artifact', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response('def', {
      status: 206,
      headers: { 'content-length': '3', 'content-range': 'bytes 0-2/6' },
    }),
  })
  await store.initialize()
  const attemptDirectory = join(root, 'attempts', 'american-standard-22345678-1234-4234-9234-123456789abc')
  const assetPath = join(attemptDirectory, 'mismatched-range.bin')
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(assetPath, 'abc')

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  assert.equal(await readFile(assetPath, 'utf8'), 'abc')
})

test('a response larger than the reviewed transfer ceiling is rejected before writing', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response('toolong', {
      status: 200,
      headers: { 'content-length': '17000001' },
    }),
  })
  await store.initialize()
  const attemptDirectory = join(root, 'attempts', 'american-standard-32345678-1234-4234-9234-123456789abc')
  const assetPath = join(attemptDirectory, 'oversized.bin')
  await mkdir(attemptDirectory, { recursive: true })

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  await assert.rejects(access(assetPath), { code: 'ENOENT' })
})

test('a never-ending acquisition stream is aborted by the bounded transfer timeout', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    downloadRequestTimeoutMs: 25,
    fetchImplementation: async (_url, options) => new Response(new ReadableStream({
      start(controller) {
        options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true })
      },
    }), { status: 200 }),
  })
  await store.initialize()

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      await stagedAssetPath(root, 'american-standard', '42345678-1234-4234-9234-123456789abc', 'never-ending.bin'),
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'source-unreachable',
  )
})

test('resume reuses a completed staged asset instead of downloading it again', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => { throw new Error('A completed staged asset must not be fetched again.') },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', '52345678-1234-4234-9234-123456789abc', 'complete.bin')
  await writeFile(assetPath, 'complete source bytes')
  await store.writeState('american-standard', {
    resourceId: 'american-standard',
    status: 'paused',
    activeVersion: null,
    installedAt: null,
    attemptId: '52345678-1234-4234-9234-123456789abc',
    failure: null,
    updateComparison: null,
    validation: null,
    updatedAt: null,
    progress: {
      assets: [{ assetId: 'source', completedBytes: 21, totalBytes: null, complete: true }],
      completedBytes: 21,
      totalBytes: null,
    },
  })

  await store.acquireDownload(
    { id: 'american-standard' },
    { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 21 },
    assetPath,
    new AbortController().signal,
  )

  assert.equal(await readFile(assetPath, 'utf8'), 'complete source bytes')
})

test('retry discards an exact-length corrupt staged asset before fetching replacement bytes', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('american-standard')
  const attemptId = '82345678-1234-4234-9234-123456789abc'
  const attemptDirectory = join(root, 'attempts', `${resource.id}-${attemptId}`)
  let requests = 0
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      requests += 1
      return new Response(Buffer.alloc(resource.assets[0].bytes), {
        status: 200,
        headers: { 'content-length': String(resource.assets[0].bytes) },
      })
    },
  })
  await store.initialize()
  await mkdir(attemptDirectory, { recursive: true })
  const stagedPath = join(attemptDirectory, resource.assets[0].name)
  const handle = await open(stagedPath, 'w')
  await handle.truncate(resource.assets[0].bytes)
  await handle.close()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'error',
    attemptId,
    progress: {
      assets: [{ assetId: resource.assets[0].id, completedBytes: resource.assets[0].bytes, totalBytes: resource.assets[0].bytes, complete: true }],
      completedBytes: resource.assets[0].bytes,
      totalBytes: resource.assets[0].bytes,
    },
    failure: { code: 'corrupt', message: 'Checksum mismatch.' },
  })

  await store.retry(resource.id, { acceptPublishedVersion: true })
  await store.jobs.get(resource.id)

  assert.equal(requests, 1)
  const failed = await store.readState(resource.id)
  assert.equal(failed.status, 'error')
  assert.ok(['corrupt', 'incompatible', 'incomplete'].includes(failed.failure.code))
})

test('activation changes the manifest pointer only after staged validation', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  const oldDirectory = join(root, 'versions', 'american-standard-old')
  const attemptDirectory = join(root, 'attempts', 'american-standard-attempt')
  await mkdir(oldDirectory, { recursive: true })
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(join(oldDirectory, resource.assets[0].name), asvGenesisBoundary)
  await writeFile(join(attemptDirectory, resource.assets[0].name), asvRevelationBoundary)
  await writeFile(store.activePath(resource.id), JSON.stringify(fabricatedManifest(resource, oldDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })))
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    updateComparison: {
      available: true,
      reviewedVersion: resource.reviewedVersion,
      publishedVersion: resource.publishedVersion,
      rights: resource.rights,
      scope: resource.scope,
    },
  })

  const installed = await store.activate(resource, '12345678-1234-1234-1234-123456789abc', attemptDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvRevelationBoundary), sha256: createHash('sha256').update(asvRevelationBoundary).digest('hex') }],
    scope: { books: 66, firstAddress: 'GEN.1.1', finalAddress: 'REV.22.21' },
  })

  const active = await store.readActiveManifest(resource.id)
  assert.equal(installed.status, 'installed')
  assert.notEqual(active.directory, oldDirectory)
  await assert.rejects(access(oldDirectory), { code: 'ENOENT' })
  assert.equal(await readFile(join(active.directory, resource.assets[0].name), 'utf8'), asvRevelationBoundary)
  assert.equal(installed.updateComparison, null)
})

test('activation restores the previous pointer when installed-state persistence fails', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  const oldDirectory = join(root, 'versions', 'american-standard-old')
  const attemptDirectory = join(root, 'attempts', 'american-standard-attempt')
  await mkdir(oldDirectory, { recursive: true })
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(join(oldDirectory, resource.assets[0].name), asvGenesisBoundary)
  await writeFile(join(attemptDirectory, resource.assets[0].name), asvRevelationBoundary)
  await writeFile(store.activePath(resource.id), JSON.stringify(fabricatedManifest(resource, oldDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })))
  const originalWriteState = store.writeState.bind(store)
  store.writeState = async () => { throw new Error('STATE_WRITE_FAILED') }

  await assert.rejects(
    store.activate(resource, '92345678-1234-4234-9234-123456789abc', attemptDirectory, {
      integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvRevelationBoundary), sha256: createHash('sha256').update(asvRevelationBoundary).digest('hex') }],
      scope: { books: 66 },
    }),
    /STATE_WRITE_FAILED/,
  )
  store.writeState = originalWriteState
  const active = await store.readActiveManifest(resource.id)

  assert.equal(active.directory, oldDirectory)
  await access(oldDirectory)
})

test('a failed staged validation leaves the last active version intact', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  const oldDirectory = join(root, 'versions', 'american-standard-working')
  await mkdir(oldDirectory, { recursive: true })
  await writeFile(join(oldDirectory, 'source.usfm'), asvGenesisBoundary)
  await writeFile(store.activePath(resource.id), JSON.stringify(fabricatedManifest(resource, oldDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })))
  const archivePath = join(root, 'attempts', 'incomplete.zip')
  await writeFile(archivePath, storedZip([['02-GENeng-asv.usfm', asvGenesisBoundary]]))

  await assert.rejects(validateUsfm(resource, archivePath), ResourceValidationError)
  await store.fail(resource.id, 'incomplete', 'The staged corpus is incomplete.')

  assert.equal((await store.readActiveManifest(resource.id)).directory, oldDirectory)
  assert.equal(await readFile(join(oldDirectory, 'source.usfm'), 'utf8'), asvGenesisBoundary)
  assert.equal((await store.readState(resource.id)).status, 'error')
})

test('restart converts an interrupted write into an actionable paused state without networking', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  await firstStore.writeState('web-updated', {
    resourceId: 'web-updated',
    status: 'downloading',
    activeVersion: null,
    installedAt: null,
    attemptId: '12345678-1234-4234-9234-123456789abc',
    failure: null,
    updateComparison: null,
    validation: null,
    updatedAt: null,
    progress: {
      assets: [{ assetId: 'usfm', completedBytes: 2048, totalBytes: 4096, complete: false }],
      completedBytes: 2048,
      totalBytes: 4096,
    },
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Network must not be used during restore.') } })
  await restarted.initialize()
  const state = await restarted.readState('web-updated')
  assert.equal(state.status, 'paused')
  assert.equal(state.failure.code, 'interrupted')
  assert.equal(state.progress.completedBytes, 2048)
})

test('dependency warning blocks removal until the user confirms it', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('web-updated')
  const activeDirectory = join(root, 'versions', 'web-updated-working')
  await mkdir(activeDirectory, { recursive: true })
  await writeFile(join(activeDirectory, 'source.usfm'), asvGenesisBoundary)
  const activeManifest = fabricatedManifest(resource, activeDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })
  await writeFile(store.activePath(resource.id), JSON.stringify(activeManifest))
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt: activeManifest.installedAt,
    validation: activeManifest.validation,
  })

  const blocked = await store.remove(resource.id)
  assert.equal(blocked.blocked, true)
  assert.deepEqual(blocked.dependencies, resource.dependentCapabilities)
  await access(activeDirectory)

  const removed = await store.remove(resource.id, { confirmDependencies: true })
  assert.equal(removed.blocked, false)
  assert.equal(removed.state.status, 'available')
  await assert.rejects(access(activeDirectory), { code: 'ENOENT' })
})

test('restart completes an interrupted removal without touching user-authored storage', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('web-updated')
  const activeDirectory = join(root, 'versions', 'web-updated-removing')
  const userDirectory = join(root, 'user-authored')
  await mkdir(activeDirectory, { recursive: true })
  await mkdir(userDirectory, { recursive: true })
  await writeFile(join(activeDirectory, 'source.usfm'), asvGenesisBoundary)
  await writeFile(join(userDirectory, 'note.md'), 'Keep this note.')
  const activeManifest = fabricatedManifest(resource, activeDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })
  await writeFile(store.activePath(resource.id), JSON.stringify(activeManifest))
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'removing',
    activeVersion: resource.publishedVersion,
    installedAt: activeManifest.installedAt,
    validation: activeManifest.validation,
    removingDirectory: activeManifest.directory,
  })

  const restarted = new ResourceStore(root)
  await restarted.initialize()

  assert.equal((await restarted.readState(resource.id)).status, 'available')
  assert.equal(await restarted.readActiveManifest(resource.id), null)
  await assert.rejects(access(activeDirectory), { code: 'ENOENT' })
  assert.equal(await readFile(join(userDirectory, 'note.md'), 'utf8'), 'Keep this note.')
})

test('a forged active manifest cannot escape the managed versions directory', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('web-updated')
  const outsideDirectory = join(root, 'user-authored')
  await mkdir(outsideDirectory, { recursive: true })
  await writeFile(join(outsideDirectory, 'note.md'), 'Keep this note.')
  await writeFile(store.activePath(resource.id), JSON.stringify({
    ...fabricatedManifest(resource, join(root, 'versions', 'web-updated-forged'), {
      integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
      scope: { books: 66 },
    }),
    directory: outsideDirectory,
  }))

  await assert.rejects(
    store.readActiveManifest('web-updated'),
    SyntaxError,
  )
  assert.equal(await readFile(join(outsideDirectory, 'note.md'), 'utf8'), 'Keep this note.')
})

test('a managed-looking junction cannot redirect an active resource outside application storage', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const outsideDirectory = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  const linkedDirectory = join(root, 'versions', 'web-updated-linked')
  await writeFile(join(outsideDirectory, 'note.md'), 'Keep this external note.')
  await symlink(outsideDirectory, linkedDirectory, process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(store.activePath(resource.id), JSON.stringify(fabricatedManifest(resource, linkedDirectory, {
    integrity: [{ assetId: 'usfm', bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })))

  await assert.rejects(
    store.readActiveManifest('web-updated'),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  assert.equal(await readFile(join(outsideDirectory, 'note.md'), 'utf8'), 'Keep this external note.')
})

test('a managed-looking attempt junction cannot redirect staged writes outside application storage', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const outsideDirectory = await temporaryDirectory(context)
  const attemptId = 'a2345678-1234-4234-9234-123456789abc'
  const linkedDirectory = join(root, 'attempts', `american-standard-${attemptId}`)
  await symlink(outsideDirectory, linkedDirectory, process.platform === 'win32' ? 'junction' : 'dir')

  await assert.rejects(
    store.verifiedAttemptDirectory('american-standard', attemptId),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
})

test('managed root junctions cannot redirect state, manifests, or locks outside application storage', async (context) => {
  for (const managedName of ['state', 'active', 'locks']) {
    const root = await temporaryDirectory(context)
    const outsideDirectory = await temporaryDirectory(context)
    const store = new ResourceStore(root)
    await store.initialize()
    await writeFile(join(outsideDirectory, 'keep.txt'), managedName)
    await rm(join(root, managedName), { recursive: true, force: true })
    await symlink(outsideDirectory, join(root, managedName), process.platform === 'win32' ? 'junction' : 'dir')

    const operation = managedName === 'state'
      ? () => store.readState('web-updated')
      : managedName === 'active'
        ? () => store.readActiveManifest('web-updated')
        : () => store.withLock('web-updated', async () => undefined)
    await assert.rejects(operation, (error) => error.resourceFailure?.code === 'incompatible')
    assert.equal(await readFile(join(outsideDirectory, 'keep.txt'), 'utf8'), managedName)
  }
})

test('a root that is a symlink/junction is rejected before initialize creates any managed subdirectory', async (context) => {
  const outsideDirectory = await temporaryDirectory(context)
  const parentDirectory = await temporaryDirectory(context)
  const root = join(parentDirectory, 'root-link')
  await symlink(outsideDirectory, root, process.platform === 'win32' ? 'junction' : 'dir')
  const store = new ResourceStore(root)

  await assert.rejects(
    store.initialize(),
    (error) => error.resourceFailure?.code === 'incompatible',
  )

  // None of the managed subdirectories (active/attempts/locks/state/versions) should have
  // been created through the symlink: the root's own identity must be validated before
  // initialize's mkdir loop ever runs.
  assert.deepEqual(await readdir(outsideDirectory), [])
})

test('a recent empty lock is treated as a live bootstrap lock', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  await writeFile(join(root, 'locks', 'web-updated.lock'), '')
  let entered = false

  await assert.rejects(
    store.withLock('web-updated', async () => { entered = true }),
    (error) => error.resourceFailure?.code === 'concurrent-operation',
  )
  assert.equal(entered, false)
})

test('restart refuses a forged removal journal and preserves the active version', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('web-updated')
  const activeDirectory = join(root, 'versions', 'web-updated-current')
  await mkdir(activeDirectory, { recursive: true })
  await writeFile(join(activeDirectory, resource.assets[0].name), asvGenesisBoundary)
  const manifest = fabricatedManifest(resource, activeDirectory, {
    integrity: [{ assetId: resource.assets[0].id, bytes: Buffer.byteLength(asvGenesisBoundary), sha256: resource.assets[0].sha256 }],
    scope: { books: 66 },
  })
  await writeFile(store.activePath(resource.id), JSON.stringify(manifest))
  await writeFile(store.statePath(resource.id), JSON.stringify({
    resourceId: resource.id,
    status: 'removing',
    activeVersion: resource.publishedVersion,
    installedAt: manifest.installedAt,
    attemptId: null,
    progress: null,
    validation: manifest.validation,
    failure: null,
    updateComparison: null,
    updatedAt: manifest.installedAt,
    removingDirectory: 'web-updated-forged',
  }))

  const restarted = new ResourceStore(root)
  await restarted.initialize()

  assert.equal((await restarted.readState(resource.id)).status, 'error')
  await access(activeDirectory)
  assert.equal((await restarted.readActiveManifest(resource.id)).directory, activeDirectory)
})

test('startup removes recognized orphan attempts but retains unrelated files', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  const orphan = join(root, 'attempts', 'american-standard-12345678-1234-4234-9234-123456789abc')
  await mkdir(orphan)
  await writeFile(join(orphan, 'partial.bin'), 'partial')
  await writeFile(join(root, 'attempts', 'keep.txt'), 'keep')

  await new ResourceStore(root).initialize()

  await assert.rejects(access(orphan), { code: 'ENOENT' })
  assert.equal(await readFile(join(root, 'attempts', 'keep.txt'), 'utf8'), 'keep')
})

test('a second process cannot clobber a current resource lock', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  const secondStore = new ResourceStore(root)
  await firstStore.initialize()
  await secondStore.initialize()
  let release
  let markStarted
  const started = new Promise((resolve) => { markStarted = resolve })
  const held = new Promise((resolve) => { release = resolve })
  const firstOperation = firstStore.withLock('historical-map', async () => {
    markStarted()
    await held
  })
  await started

  await assert.rejects(
    secondStore.withLock('historical-map', async () => undefined),
    (error) => error.resourceFailure?.code === 'concurrent-operation',
  )
  release()
  await firstOperation
})

test('a fresh resource lock owned by a dead process is reclaimed immediately', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const lockPath = join(root, 'locks', 'web-updated.lock')
  await writeFile(lockPath, JSON.stringify({ pid: unusedPid(), startedAt: new Date().toISOString() }))

  const startedAt = Date.now()
  const result = await store.withLock('web-updated', async () => 'reclaimed')

  assert.equal(result, 'reclaimed')
  assert.ok(Date.now() - startedAt < 1_000, 'Dead-PID locks must be reclaimed immediately without waiting 30 seconds.')
  await assert.rejects(access(lockPath), { code: 'ENOENT' })
})

test('concurrent compareUpdate calls on the same store coalesce to one probe and never throw concurrent-operation', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('web-updated')
  let probes = 0
  let releaseProbe
  let markProbeStarted
  const probeStarted = new Promise((resolve) => { markProbeStarted = resolve })
  const probeGate = new Promise((resolve) => { releaseProbe = resolve })
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      probes += 1
      markProbeStarted()
      await probeGate
      return new Response(null, {
        status: 200,
        headers: { 'content-length': String(resource.assets[0].bytes) },
      })
    },
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'installed',
    activeVersion: '2026-06-25',
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })

  const pending = Promise.all(Array.from({ length: 5 }, () => store.compareUpdate(resource.id)))
  await probeStarted
  assert.equal(probes, 1)
  releaseProbe()
  const results = await pending

  assert.equal(probes, 1)
  assert.ok(results.every((state) => state.status === 'update-available' && state.updateComparison?.available === true && state.failure === null))

  // Once settled, a subsequent compareUpdate starts a fresh probe.
  await store.compareUpdate(resource.id)
  assert.equal(probes, 2)
})

test('overlapping compareUpdate, retry, stageUpdate, acceptStagedUpdate, and remove on the same store serialize cleanly', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('american-standard')
  const newerArchive = storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ])
  let releaseProbe
  let probeStarted
  const startedProbe = new Promise((resolve) => { probeStarted = resolve })
  const heldProbe = new Promise((resolve) => { releaseProbe = resolve })
  let blockHead = true

  const store = new ResourceStore(root, {
    fetchImplementation: async (_url, options = {}) => {
      if (options.method === 'HEAD' && blockHead) {
        probeStarted()
        await heldProbe
      }
      return new Response(options.method === 'HEAD' ? null : newerArchive, {
        status: 200,
        headers: {
          'content-length': String(newerArchive.length),
          'last-modified': 'Tue, 28 Jul 2026 03:04:29 GMT',
        },
      })
    },
  })
  await store.initialize()
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'update-available',
    activeVersion: '2026-06-01',
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
    updateComparison: {
      available: true,
      reviewedVersion: resource.reviewedVersion,
      publishedVersion: resource.publishedVersion,
      rights: resource.rights,
      scope: resource.scope,
    },
  })

  // 1. Same-store withLock calls serialize in order without colliding on the lock file.
  const order = []
  let releaseFirstLock
  const firstLockHeld = new Promise((resolve) => { releaseFirstLock = resolve })
  const firstLock = store.withLock(resource.id, async () => {
    order.push('first-start')
    await firstLockHeld
    order.push('first-end')
    return 1
  })
  const secondLock = store.withLock(resource.id, async () => {
    order.push('second')
    return 2
  })
  await new Promise((resolve) => setImmediate(resolve))
  releaseFirstLock()
  assert.deepEqual(await Promise.all([firstLock, secondLock]), [1, 2])
  assert.deepEqual(order, ['first-start', 'first-end', 'second'])

  // 2. Overlapping compareUpdate + stageUpdate + concurrent acceptStagedUpdate never throw concurrent-operation.
  const comparePromise = store.compareUpdate(resource.id)
  await startedProbe
  const stagePromise = store.stageUpdate(resource.id)
  releaseProbe()
  blockHead = false
  const [compared, staged] = await Promise.all([comparePromise, stagePromise])
  assert.equal(compared.failure, null)
  assert.ok(staged.updateComparison?.staged)

  // Concurrent acceptStagedUpdate calls coalesce cleanly to the installed state.
  const [acceptA, acceptB] = await Promise.all([
    store.acceptStagedUpdate(resource.id),
    store.acceptStagedUpdate(resource.id),
  ])
  assert.equal(acceptA.status, 'installed')
  assert.equal(acceptB.status, 'installed')
  assert.equal(acceptA.activeVersion, '2026-07-28')

  // 3. Overlapping compareUpdate + retry on an update-available resource never throws or drops the acquisition.
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'update-available',
    updateComparison: {
      available: true,
      reviewedVersion: resource.reviewedVersion,
      publishedVersion: resource.publishedVersion,
      rights: resource.rights,
      scope: resource.scope,
    },
  })
  let releaseSecondProbe
  let secondProbeStarted
  const waitSecondProbe = new Promise((resolve) => { secondProbeStarted = resolve })
  const holdSecondProbe = new Promise((resolve) => { releaseSecondProbe = resolve })
  store.fetch = async (_url, options = {}) => {
    if (options.method === 'HEAD') {
      secondProbeStarted()
      await holdSecondProbe
    }
    return new Response(options.method === 'HEAD' ? null : newerArchive, {
      status: 200,
      headers: { 'content-length': String(newerArchive.length) },
    })
  }
  const overlappingCompare = store.compareUpdate(resource.id)
  await waitSecondProbe
  const retryStart = await store.retry(resource.id, { acceptPublishedVersion: true })
  assert.equal(retryStart.status, 'queued')
  releaseSecondProbe()
  const compareAfterRetry = await overlappingCompare
  await store.jobs.get(resource.id)
  assert.equal(compareAfterRetry.failure, null)
  assert.equal((await store.readState(resource.id)).status, 'installed')

  // 4. Overlapping compareUpdate + remove never throws concurrent-operation and never resurrects the removed resource.
  let releaseThirdProbe
  let thirdProbeStarted
  const waitThirdProbe = new Promise((resolve) => { thirdProbeStarted = resolve })
  const holdThirdProbe = new Promise((resolve) => { releaseThirdProbe = resolve })
  store.fetch = async () => {
    thirdProbeStarted()
    await holdThirdProbe
    return new Response(null, { status: 200, headers: { 'content-length': String(newerArchive.length) } })
  }
  const compareDuringRemove = store.compareUpdate(resource.id)
  await waitThirdProbe
  const removed = await store.remove(resource.id, { confirmDependencies: true })
  assert.equal(removed.blocked, false)
  assert.equal(removed.state.status, 'available')
  releaseThirdProbe()
  await compareDuringRemove
  assert.equal((await store.readState(resource.id)).status, 'available')
})

test('evidenceCompanionsForWork dynamically discovers companion evidence packs for any corpus work', () => {
  assert.deepEqual(evidenceCompanionsForWork('odyssey').map((resource) => resource.id), ['odyssey-annotations'])
  assert.deepEqual(evidenceCompanionsForWork('bible').map((resource) => resource.id), ['bible-evidence'])
  assert.deepEqual(evidenceCompanionsForWork('three-musketeers'), [])
  assert.deepEqual(evidenceCompanionsForWork(null), [])
})

test('ensureInstalledWorkCompanions auto-starts missing evidence companions for installed works without re-triggering active, installed, or paused ones', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()

  const launched = []
  const gates = new Map()
  store.runQueuedAcquisition = async (resource) => {
    launched.push(resource.id)
    let release
    const held = new Promise((resolve) => { release = resolve })
    gates.set(resource.id, release)
    await held
    return store.readState(resource.id)
  }

  // Nothing installed yet -> nothing starts.
  assert.deepEqual(await store.ensureInstalledWorkCompanions(), [])
  assert.deepEqual(launched, [])

  // Installed Odyssey without odyssey-annotations -> auto-starts odyssey-annotations.
  const odyssey = catalogResource('odyssey-editions')
  await store.writeState(odyssey.id, {
    ...await store.readState(odyssey.id),
    status: 'installed',
    activeVersion: odyssey.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })
  assert.deepEqual(await store.ensureInstalledWorkCompanions(), ['odyssey-annotations'])
  assert.equal((await store.readState('odyssey-annotations')).status, 'queued')

  // While odyssey-annotations is already active/queued, calling again does not re-trigger.
  assert.deepEqual(await store.ensureInstalledWorkCompanions(), [])
  assert.deepEqual(launched, ['odyssey-annotations'])
  gates.get('odyssey-annotations')?.()
  await store.jobs.get('odyssey-annotations')

  // Paused, errored, or already-installed companions are never re-triggered automatically.
  for (const stateOverride of [
    { status: 'paused', activeVersion: null, installedAt: null, validation: null, failure: null },
    { status: 'error', activeVersion: null, installedAt: null, validation: null, failure: { code: 'source-unreachable', message: 'offline' } },
    { status: 'installed', activeVersion: catalogResource('odyssey-annotations').publishedVersion, installedAt: '2026-07-17T00:00:00.000Z', validation: { integrity: [], scope: {} }, failure: null },
  ]) {
    await store.writeState('odyssey-annotations', {
      ...await store.readState('odyssey-annotations'),
      ...stateOverride,
    })
    assert.deepEqual(await store.ensureInstalledWorkCompanions(), [])
  }
  assert.deepEqual(launched, ['odyssey-annotations'])

  // Any installed Bible edition auto-starts bible-evidence dynamically.
  const bible = catalogResource('web-updated')
  await store.writeState(bible.id, {
    ...await store.readState(bible.id),
    status: 'installed',
    activeVersion: bible.publishedVersion,
    installedAt: '2026-07-17T00:00:00.000Z',
    validation: { integrity: [], scope: {} },
  })
  assert.deepEqual(await store.ensureInstalledWorkCompanions(), ['bible-evidence'])
  assert.equal((await store.readState('bible-evidence')).status, 'queued')
  gates.get('bible-evidence')?.()
  await store.jobs.get('bible-evidence')
  assert.deepEqual(launched, ['odyssey-annotations', 'bible-evidence'])

  // A work without companion evidence packs is a clean no-op.
  assert.deepEqual(await store.ensureWorkEvidenceCompanions('three-musketeers'), [])
})

test('restart retains staged bytes for an interrupted resumable download', async (context) => {
  const root = await temporaryDirectory(context)
  const firstStore = new ResourceStore(root)
  await firstStore.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  const attemptDirectory = join(root, 'attempts', `american-standard-${attemptId}`)
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(join(attemptDirectory, 'partial.bin'), 'partial-bytes')
  await firstStore.writeState('american-standard', {
    resourceId: 'american-standard',
    status: 'downloading',
    activeVersion: null,
    installedAt: null,
    attemptId,
    failure: null,
    updateComparison: null,
    validation: null,
    updatedAt: null,
    progress: { assets: [{ assetId: 'source', completedBytes: 13, totalBytes: 26, complete: false }], completedBytes: 13, totalBytes: 26 },
  })

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Network must not be used during restore.') } })
  await restarted.initialize()

  const state = await restarted.readState('american-standard')
  assert.equal(state.status, 'paused')
  assert.equal(state.failure.code, 'interrupted')
  assert.equal(await readFile(join(attemptDirectory, 'partial.bin'), 'utf8'), 'partial-bytes')
})

test('a mid-download directory swap cannot redirect a staged write outside managed storage', async (context) => {
  const root = await temporaryDirectory(context)
  const outsideDirectory = await temporaryDirectory(context)
  const attemptId = 'b2345678-1234-4234-9234-123456789abc'
  const attemptDirectory = join(root, 'attempts', `american-standard-${attemptId}`)
  const assetPath = join(attemptDirectory, 'swapped.bin')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      await rm(attemptDirectory, { recursive: true, force: true })
      await symlink(outsideDirectory, attemptDirectory, process.platform === 'win32' ? 'junction' : 'dir')
      return new Response('abcdef', { status: 200, headers: { 'content-length': '6' } })
    },
  })
  await store.initialize()
  await mkdir(attemptDirectory, { recursive: true })

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'swapped.bin', url: 'https://source.invalid/swapped.bin', bytes: 6 },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  await assert.rejects(access(join(outsideDirectory, 'swapped.bin')), { code: 'ENOENT' })
})

test('a synthetic complete corpus acquires, activates, and restores offline through production validators', async (context) => {
  const root = await temporaryDirectory(context)
  const archive = storedZip([
    ['01-GEN.usfm', '\\id GEN\n\\c 1\n\\v 1 In the beginning.\n'],
    ['66-REV.usfm', '\\id REV\n\\c 1\n\\v 1 The revelation.\n'],
  ])
  const sha256 = createHash('sha256').update(archive).digest('hex')
  const resource = {
    id: 'oracle-usfm',
    title: 'Oracle deterministic corpus',
    publishedVersion: '2026-07-18',
    reviewedVersion: '2026-07-18',
    requiredDiskBytes: 1,
    estimatedDownloadBytes: archive.length,
    sourceUrl: 'https://synthetic.invalid/oracle',
    rights: 'Public domain',
    attribution: 'Synthetic deterministic oracle',
    scope: 'Synthetic complete corpus',
    delivery: 'download',
    assets: [{ id: 'usfm', kind: 'download', name: 'oracle.zip', url: 'https://synthetic.invalid/oracle.zip', bytes: archive.length, sha256 }],
    validator: {
      kind: 'usfm',
      expectedBooks: ['GEN', 'REV'],
      expectedChapters: 2,
      expectedVerses: 2,
      firstAddress: 'GEN.1.1',
      interiorAddress: 'GEN.1.1',
      finalAddress: 'REV.1.1',
    },
  }

  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(archive, { status: 200, headers: { 'content-length': String(archive.length) } }),
  })
  await store.initialize()

  const installed = await store.acquire(resource)
  assert.equal(installed.status, 'installed')
  assert.equal(installed.activeVersion, resource.publishedVersion)
  assert.equal(installed.validation.scope.books, 2)
  assert.equal(installed.validation.scope.chapters, 2)
  assert.equal(installed.validation.scope.verses, 2)
  assert.equal(installed.validation.integrity[0].sha256, sha256)

  const restarted = new ResourceStore(root, {
    fetchImplementation: async () => { throw new Error('Offline restart must not contact the network.') },
  })
  await restarted.initialize()
  const restored = await restarted.verifyInstalledState(resource, await store.readState(resource.id))
  assert.equal(restored.scope.books, 2)
  assert.equal(restored.integrity[0].sha256, sha256)
})

test('deferred startup validation exposes an honest revalidating marker and settles it with the background audit', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  const resource = catalogResource('american-standard')
  await installFabricatedContract(store, root, resource)

  // The deferred branch persists revalidating=true before scheduling the deep audit, so an
  // installed resource that has only passed the cheap identity check is not presented as
  // fully verified. Stub the scheduler to observe that marker deterministically.
  const marked = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Deferred restart must not contact the network.') } })
  marked.scheduleInstalledValidation = () => {}
  await marked.initialize({ deferInstalledValidation: true })
  const markedState = await marked.readState(resource.id)
  assert.equal(markedState.status, 'installed')
  assert.equal(markedState.revalidating, true)

  // With the real background audit the fabricated zero-filled bytes fail the deep hash, and
  // the marker is never left stuck true.
  const audited = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Deferred restart must not contact the network.') } })
  await audited.initialize({ deferInstalledValidation: true })
  await audited.jobs.get(resource.id)?.catch(() => undefined)
  const settledState = await audited.readState(resource.id)
  assert.equal(settledState.status, 'error')
  assert.notEqual(settledState.revalidating, true)
})

test('a publisher browser check is a publisher-human-check, not an incomplete file', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 202,
      headers: {
        'content-length': '0',
        'content-type': 'text/html; charset=UTF-8',
        'x-amzn-waf-action': 'challenge',
      },
    }),
  })
  await store.initialize()

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      {
        id: 'source',
        name: 'ArchaeoGLOBE_Simplified_Regions.zip',
        url: 'https://dataverse.harvard.edu/api/access/datafile/3354433',
        bytes: 411_506,
      },
      await stagedAssetPath(root, 'american-standard', 'a2345678-1234-4234-9234-123456789abc', 'ArchaeoGLOBE_Simplified_Regions.zip'),
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'publisher-human-check' && /publisher's check/.test(error.resourceFailure.message),
  )
})

test('an HTTP 202 empty body cannot satisfy a reviewed byte contract', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(null, {
      status: 202,
      headers: { 'content-length': '0', 'content-type': 'text/html; charset=UTF-8' },
    }),
  })
  await store.initialize()

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      { id: 'source', name: 'source.bin', url: 'https://source.invalid/source.bin', bytes: 6 },
      await stagedAssetPath(root, 'american-standard', 'b2345678-1234-4234-9234-123456789abc', 'source.bin'),
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'publisher-human-check' && /publisher's check/.test(error.resourceFailure.message),
  )
})

test('a reviewed local copy is used when the publisher would block the automatic download', async (context) => {
  const root = await temporaryDirectory(context)
  const sourceRoot = await temporaryDirectory(context)
  const reviewedRelative = 'reviewed-sources/archaeoglobe/sample.bin'
  const reviewedPath = join(sourceRoot, ...reviewedRelative.split('/'))
  await mkdir(dirname(reviewedPath), { recursive: true })
  const bytes = Buffer.from('reviewed-source-bytes')
  await writeFile(reviewedPath, bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  let fetched = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      fetched += 1
      return new Response(null, {
        status: 202,
        headers: { 'content-length': '0', 'x-amzn-waf-action': 'challenge' },
      })
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', 'c2345678-1234-4234-9234-123456789abc', 'sample.bin')

  await store.acquireDownload(
    { id: 'american-standard' },
    {
      id: 'source',
      name: 'sample.bin',
      url: 'https://dataverse.harvard.edu/api/access/datafile/1',
      bytes: bytes.length,
      sha256,
      reviewedSource: reviewedRelative,
    },
    assetPath,
    new AbortController().signal,
  )

  assert.equal(fetched, 1)
  assert.equal(await readFile(assetPath, 'utf8'), 'reviewed-source-bytes')
})

test('a tampered reviewed local copy cannot be installed', async (context) => {
  const root = await temporaryDirectory(context)
  const sourceRoot = await temporaryDirectory(context)
  const reviewedRelative = 'reviewed-sources/archaeoglobe/sample.bin'
  const reviewedPath = join(sourceRoot, ...reviewedRelative.split('/'))
  await mkdir(dirname(reviewedPath), { recursive: true })
  await writeFile(reviewedPath, 'tampered-bytes')
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => new Response(null, {
      status: 202,
      headers: { 'content-length': '0', 'x-amzn-waf-action': 'challenge' },
    }),
  })
  await store.initialize()

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      {
        id: 'source',
        name: 'sample.bin',
        url: 'https://dataverse.harvard.edu/api/access/datafile/1',
        bytes: 14,
        sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        reviewedSource: reviewedRelative,
      },
      await stagedAssetPath(root, 'american-standard', 'd2345678-1234-4234-9234-123456789abc', 'sample.bin'),
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'corrupt',
  )
})

test('an HTML publisher check is not an incomplete file and is not written as the download', async (context) => {
  const root = await temporaryDirectory(context)
  const html = '<!DOCTYPE html><html><head><title>Making sure you\'re not a bot!</title><meta name="generator" content="Anubis"></head></html>'
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(Buffer.byteLength(html)),
      },
    }),
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', 'f2345678-1234-4234-9234-123456789abc', '10000BC_lu.zip')

  await assert.rejects(
    store.acquireDownload(
      { id: 'american-standard' },
      {
        id: 'hyde-10000bc',
        name: '10000BC_lu.zip',
        url: 'https://geo.public.data.uu.nl/vault-hyde/HYDE%203.3%5B1701183392%5D/original/hyde33_c7_base_mrt2023/zip/10000BC_lu.zip',
        publisherPage: 'https://geo.public.data.uu.nl/vault-hyde/HYDE%203.3%5B1701183392%5D/original/hyde33_c7_base_mrt2023/zip/',
        bytes: 2_187_613,
      },
      assetPath,
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'publisher-human-check'
      && error.resourceFailure.details.fileName === '10000BC_lu.zip'
      && /publisher's check/.test(error.resourceFailure.message),
  )
  await assert.rejects(access(assetPath))
})

test('a publisher HTML check keeps the install attempt so chosen files can continue it', async (context) => {
  const root = await temporaryDirectory(context)
  const html = '<!DOCTYPE html><html><head><title>Making sure you\'re not a bot!</title></head></html>'
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(html, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(html)) },
    }),
  })
  await store.initialize()

  const state = await store.acquire(catalogResource('american-standard'))
  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'publisher-human-check')
  assert.match(state.attemptId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  assert.ok(Array.isArray(state.failure.details.remainingFiles))
  assert.equal(state.failure.details.remainingFiles[0].name, 'eng-asv_usfm.zip')
})

test('a pinned web page arrives as HTML and is the file, while the same answer for any other file is a publisher check', async (context) => {
  const root = await temporaryDirectory(context)
  // A real Project Runeberg page: the book's own page is HTML.
  const page = await readFile(new URL('./fixtures/prose-formats/runeberg/0013.html', import.meta.url))
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(page, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': String(page.length) },
    }),
  })
  await store.initialize()
  const asset = { id: 'page-0013', name: 'page-0013', url: 'https://runeberg.org/paaski/0013.html', bytes: page.length, sha256: createHash('sha256').update(page).digest('hex') }

  const pagePath = await stagedAssetPath(root, 'paa-ski-over-gronland', 'c2345678-1234-4234-9234-123456789abc', 'page-0013')
  await store.acquireDownload({ id: 'paa-ski-over-gronland' }, { ...asset, webPage: true }, pagePath, new AbortController().signal)
  assert.deepEqual(await readFile(pagePath), page)

  const otherPath = await stagedAssetPath(root, 'paa-ski-over-gronland', 'd2345678-1234-4234-9234-123456789abc', 'page-0013')
  await assert.rejects(
    store.acquireDownload({ id: 'paa-ski-over-gronland' }, asset, otherPath, new AbortController().signal),
    (error) => error.resourceFailure?.code === 'publisher-human-check',
  )
})

test('a matching file saved from the publisher page can be copied into the install', async (context) => {
  const root = await temporaryDirectory(context)
  const bytes = Buffer.from('publisher-saved-bytes')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const store = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('must not fetch') } })
  await store.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  const assetPath = await stagedAssetPath(root, 'american-standard', attemptId, 'source.bin')
  await store.writeState('american-standard', {
    resourceId: 'american-standard',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId,
    progress: {
      assets: [{ assetId: 'source', completedBytes: 0, totalBytes: bytes.length, complete: false }],
      completedBytes: 0,
      totalBytes: bytes.length,
    },
    validation: null,
    failure: { code: 'publisher-human-check', message: 'needs check' },
    updateComparison: null,
    updatedAt: new Date().toISOString(),
  })

  await store.copyOfferedPublisherFile(
    { id: 'american-standard' },
    { id: 'source', name: 'source.bin', bytes: bytes.length, sha256 },
    assetPath,
    Readable.from(bytes),
  )

  assert.equal(await readFile(assetPath, 'utf8'), 'publisher-saved-bytes')
  const state = await store.readState('american-standard')
  assert.equal(state.progress.assets[0].complete, true)
})

// Test-only multi-asset publisher-check catalog fixture for offerPublisherFile / offerPublisherFolder coverage.
const PUBLISHER_CHECK_TEST_RESOURCE = Object.freeze({
  id: 'publisher-check-fixture',
  kind: 'map',
  category: 'maps',
  title: 'Publisher check fixture',
  summary: 'Multi-asset download fixture for publisher human-check recovery tests.',
  sourceName: 'Test Publisher',
  sourceUrl: 'https://example.org/publisher-check',
  reviewedVersion: '2026-08-16',
  publishedVersion: '2026-08-16',
  rights: 'CC BY 4.0',
  attribution: 'Test Publisher.',
  scope: 'Two test assets: one direct download and one publisher-page download.',
  estimatedDownloadBytes: 149_248_653 + 2_187_613,
  requiredDiskBytes: 200_000_000,
  dependentCapabilities: ['Test fixture'],
  validator: { kind: 'generic-pack' },
  assets: [
    {
      id: 'direct-asset',
      name: 'DirectAsset.zip',
      kind: 'download',
      url: 'https://storage.googleapis.com/example/DirectAsset.zip',
      bytes: 149_248_653,
      sha256: 'be36d6209e443038d02e309f0447c6e7f2a62f5fe60c605ffe90d064952f2a60',
    },
    {
      id: 'gated-asset',
      name: '10000BC_lu.zip',
      kind: 'download',
      url: 'https://example.org/vault/10000BC_lu.zip',
      publisherPage: 'https://example.org/vault/',
      bytes: 2_187_613,
      sha256: 'b27a2ca31d1a37e3edf835d0833e7426cba6f7d5f6a5b16eabfdb8af6d48530d',
    },
  ],
})
const PUBLISHER_CHECK_CATALOG = Object.freeze([...releaseResourceCatalog, PUBLISHER_CHECK_TEST_RESOURCE])
const PUBLISHER_CHECK_REGISTRY = Object.freeze({
  allResources: () => PUBLISHER_CHECK_CATALOG,
  findResource: (id) => PUBLISHER_CHECK_CATALOG.find((resource) => resource.id === id) ?? null,
  onChange: () => () => {},
})

test('a file that is not the reviewed publisher copy is rejected without wiping the attempt', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, { catalogRegistry: PUBLISHER_CHECK_REGISTRY, fetchImplementation: async () => { throw new Error('must not fetch') } })
  await store.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  await stagedAssetPath(root, 'publisher-check-fixture', attemptId, 'placeholder.bin')
  await store.writeState('publisher-check-fixture', {
    resourceId: 'publisher-check-fixture',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId,
    progress: {
      assets: [{ assetId: 'gated-asset', completedBytes: 0, totalBytes: 2_187_613, complete: false }],
      completedBytes: 0,
      totalBytes: 2_187_613,
    },
    validation: null,
    failure: {
      code: 'publisher-human-check',
      message: '10000BC_lu.zip needs you to complete the publisher\'s check on their own page, then choose the file they save.',
    },
    updateComparison: null,
    updatedAt: new Date().toISOString(),
  })

  await assert.rejects(
    store.offerPublisherFile('publisher-check-fixture', 'not-a-catalog.zip', Readable.from(Buffer.from('nope'))),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
  await assert.rejects(
    store.offerPublisherFile('publisher-check-fixture', '10000BC_lu.zip', Readable.from(Buffer.from('too-small'))),
    (error) => error.resourceFailure?.code === 'incomplete',
  )
  const state = await store.readState('publisher-check-fixture')
  assert.equal(state.attemptId, attemptId)
  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'publisher-human-check')
})

test('a local Downloads folder copies only the reviewed year zips and keeps extra publisher years out', async (context) => {
  const root = await temporaryDirectory(context)
  const folder = await temporaryDirectory(context)
  await writeFile(join(folder, '10000BC_lu.zip'), 'too-small')
  await writeFile(join(folder, '1100AD_lu.zip'), 'extra-year-not-in-the-pin')
  const store = new ResourceStore(root, { catalogRegistry: PUBLISHER_CHECK_REGISTRY, fetchImplementation: async () => { throw new Error('must not fetch') } })
  await store.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  await stagedAssetPath(root, 'publisher-check-fixture', attemptId, 'placeholder.bin')
  await store.writeState('publisher-check-fixture', {
    resourceId: 'publisher-check-fixture',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId,
    progress: {
      assets: [{ assetId: 'gated-asset', completedBytes: 0, totalBytes: 2_187_613, complete: false }],
      completedBytes: 0,
      totalBytes: 2_187_613,
    },
    validation: null,
    failure: {
      code: 'publisher-human-check',
      message: '10000BC_lu.zip needs you to complete the publisher\'s check on their own page, then choose the file they save.',
    },
    updateComparison: null,
    updatedAt: new Date().toISOString(),
  })

  await assert.rejects(
    store.offerPublisherFolder('publisher-check-fixture', folder),
    (error) => error.resourceFailure?.code === 'incomplete',
  )
  const state = await store.readState('publisher-check-fixture')
  assert.equal(state.attemptId, attemptId)
  assert.equal(state.failure.code, 'publisher-human-check')
})

test('copying year zips from a local folder does not treat the remaining direct file as a publisher check', async (context) => {
  const root = await temporaryDirectory(context)
  const folder = await temporaryDirectory(context)
  const store = new ResourceStore(root, { catalogRegistry: PUBLISHER_CHECK_REGISTRY, fetchImplementation: async () => { throw new Error('must not fetch') } })
  await store.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  await stagedAssetPath(root, 'publisher-check-fixture', attemptId, 'placeholder.bin')
  const resource = PUBLISHER_CHECK_TEST_RESOURCE
  await store.writeState('publisher-check-fixture', {
    resourceId: 'publisher-check-fixture',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId,
    progress: {
      assets: resource.assets.map((asset) => ({
        assetId: asset.id,
        completedBytes: asset.id === 'direct-asset' ? 0 : asset.bytes,
        totalBytes: asset.bytes,
        complete: asset.id !== 'direct-asset',
      })),
      completedBytes: resource.estimatedDownloadBytes - resource.assets[0].bytes,
      totalBytes: resource.estimatedDownloadBytes,
    },
    validation: null,
    failure: { code: 'publisher-human-check', message: 'needs check' },
    updateComparison: null,
    updatedAt: new Date().toISOString(),
  })

  const result = await store.offerPublisherFolder('publisher-check-fixture', folder)
  assert.equal(result.status, 'paused')
  assert.equal(result.failure, null)
})

test('a missing Downloads folder fails honestly without wiping the attempt', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, { catalogRegistry: PUBLISHER_CHECK_REGISTRY, fetchImplementation: async () => { throw new Error('must not fetch') } })
  await store.initialize()
  const attemptId = 'c2345678-1234-4234-9234-123456789abc'
  await stagedAssetPath(root, 'publisher-check-fixture', attemptId, 'placeholder.bin')
  await store.writeState('publisher-check-fixture', {
    resourceId: 'publisher-check-fixture',
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId,
    progress: null,
    validation: null,
    failure: { code: 'publisher-human-check', message: 'needs check' },
    updateComparison: null,
    updatedAt: new Date().toISOString(),
  })

  await assert.rejects(
    store.offerPublisherFolder('publisher-check-fixture', join(root, 'no-such-downloads')),
    (error) => error.resourceFailure?.code === 'incompatible' && /folder does not exist/.test(error.resourceFailure.message),
  )
  const state = await store.readState('publisher-check-fixture')
  assert.equal(state.attemptId, attemptId)
})

test('a complete publisher file larger than the catalog pin is accepted for a mutable source', async (context) => {
  const root = await temporaryDirectory(context)
  const bytes = Buffer.from('publisher-current-bytes')
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(bytes, {
      status: 200,
      headers: { 'content-length': String(bytes.length) },
    }),
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'american-standard', 'e2345678-1234-4234-9234-123456789abc', 'source.bin')

  await store.acquireDownload(
    { id: 'american-standard' },
    { id: 'source', name: 'source.bin', url: 'https://ebible.org/Scriptures/eng-rv_usfm.zip', bytes: 6 },
    assetPath,
    new AbortController().signal,
  )

  assert.equal(await readFile(assetPath, 'utf8'), 'publisher-current-bytes')
})

test('a pinned revision still requires its exact byte length', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response('short', {
      status: 200,
      headers: { 'content-length': '5' },
    }),
  })
  await store.initialize()

  await assert.rejects(
    store.acquireDownload(
      { id: 'world-history-atlas' },
      {
        id: 'cliopatria',
        name: 'cliopatria.zip',
        url: 'https://raw.githubusercontent.com/example/cliopatria.zip',
        bytes: 100,
        immutableRevision: 'ad28a691b7c07c1fca89d0e0636d324667d2a258',
      },
      await stagedAssetPath(root, 'world-history-atlas', 'f2345678-1234-4234-9234-123456789abc', 'cliopatria.zip'),
      new AbortController().signal,
    ),
    (error) => error.resourceFailure?.code === 'incomplete' || error.resourceFailure?.code === 'incompatible',
  )
})

test('adding a corpus installs the publisher’s current file when the book set is unchanged', async (context) => {
  const root = await temporaryDirectory(context)
  const archive = storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ])
  const sha256 = createHash('sha256').update(archive).digest('hex')
  const catalog = catalogResource('american-standard')
  const resource = {
    ...catalog,
    validator: {
      kind: 'usfm-structural',
      expectedBooks: ['GEN', 'REV'],
      expectedChapters: 2,
      expectedVerses: 2,
      expectedDistinctAddresses: 2,
      expectedNonEmptyVerses: 2,
    },
    assets: [{
      ...catalog.assets[0],
      bytes: catalog.assets[0].bytes,
      sha256: catalog.assets[0].sha256,
    }],
  }
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(archive, {
      status: 200,
      headers: { 'content-length': String(archive.length) },
    }),
  })
  await store.initialize()

  const state = await store.acquire(resource)

  assert.equal(state.status, 'installed')
  assert.equal(state.pinOverride.assets.usfm.sha256, sha256)
  assert.equal(state.pinOverride.assets.usfm.bytes, archive.length)
  assert.deepEqual(state.pinOverride.validator.expectedBooks, ['GEN', 'REV'])
})

test('adding a corpus rejects a publisher file that is no longer the same edition', async (context) => {
  const root = await temporaryDirectory(context)
  const archive = storedZip([
    ['02-GENeng-asv.usfm', asvGenesisBoundary],
    ['96-REVeng-asv.usfm', asvRevelationBoundary],
  ])
  const store = new ResourceStore(root, {
    fetchImplementation: async () => new Response(archive, {
      status: 200,
      headers: { 'content-length': String(archive.length) },
    }),
  })
  await store.initialize()

  const state = await store.acquire(catalogResource('american-standard'))

  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'incomplete')
})

test('reviewed world-map source copies match the catalog pins', async () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const assets = catalogResource('world-history-atlas').assets.filter((asset) => asset.reviewedSource)
  assert.equal(assets.length, 4)
  for (const asset of assets) {
    assert.equal(asset.preferReviewedSource, true, `${asset.id} copies shipped reviewedSource directly to avoid upstream 429/WAF stalls`)
    const path = join(repoRoot, ...asset.reviewedSource.split('/'))
    assert.equal((await stat(path)).size, asset.bytes, asset.name)
    assert.equal(await hashFile(path), asset.sha256, asset.name)
  }
})

test('preferReviewedSource copies local reviewed bytes immediately and HTTP 429 with local reviewedSource falls back without sleeping', async (context) => {
  const root = await temporaryDirectory(context)
  const sourceRoot = await temporaryDirectory(context)
  const reviewedRelative = 'reviewed-sources/archaeoglobe/fast-sample.bin'
  const reviewedPath = join(sourceRoot, ...reviewedRelative.split('/'))
  await mkdir(dirname(reviewedPath), { recursive: true })
  const bytes = Buffer.from('verified-fast-bytes')
  await writeFile(reviewedPath, bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')

  let fetched = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      fetched += 1
      return new Response('rate limited', { status: 429 })
    },
  })
  await store.initialize()

  // preferReviewedSource skips the broken upstream completely (0 network calls).
  const preferredPath = await stagedAssetPath(root, 'world-history-atlas', 'a1111111-1234-4234-9234-123456789abc', 'preferred.bin')
  await store.acquireDownload(
    { id: 'world-history-atlas' },
    {
      id: 'preferred',
      name: 'preferred.bin',
      url: 'https://dataverse.harvard.edu/api/access/datafile/1',
      bytes: bytes.length,
      sha256,
      reviewedSource: reviewedRelative,
      preferReviewedSource: true,
    },
    preferredPath,
    new AbortController().signal,
  )
  assert.equal(fetched, 0)
  assert.equal(await readFile(preferredPath, 'utf8'), 'verified-fast-bytes')

  // Without preferReviewedSource, an HTTP 429 with a local reviewedSource falls back after 1 try (no 60s sleep!).
  const t0 = Date.now()
  const fallbackPath = await stagedAssetPath(root, 'world-history-atlas', 'b2222222-1234-4234-9234-123456789abc', 'fallback.bin')
  await store.acquireDownload(
    { id: 'world-history-atlas' },
    {
      id: 'fallback',
      name: 'fallback.bin',
      url: 'https://dataverse.harvard.edu/api/access/datafile/2',
      bytes: bytes.length,
      sha256,
      reviewedSource: reviewedRelative,
    },
    fallbackPath,
    new AbortController().signal,
  )
  assert.equal(fetched, 1)
  assert.ok(Date.now() - t0 < 2_000, '429 fallback to local reviewedSource must never wait through 10s+20s+30s retries')
  assert.equal(await readFile(fallbackPath, 'utf8'), 'verified-fast-bytes')
})

function catalogResource(resourceId) {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === resourceId)
  assert.ok(resource, `Expected ${resourceId} in the catalog.`)
  return resource
}

function validOhmTileJson() {
  return {
    name: 'ohm',
    attribution: '<a href="https://www.openhistoricalmap.org/copyright">OpenHistoricalMap</a>',
    tiles: ['https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}'],
    bounds: [-180, -85.0511, 180, 85.0511],
    minzoom: 0,
    maxzoom: 20,
    vector_layers: [
      { id: 'place_points_centroids', fields: { start_decdate: 'Number', end_decdate: 'Number' } },
      { id: 'route_lines', fields: { start_decdate: 'Number', end_decdate: 'Number' } },
    ],
  }
}

function validOhmTileChecks(resource) {
  return resource.validator.tileChecks.map((check) => ({
    ...check,
    ok: true,
    status: 200,
    contentType: 'application/x-protobuf',
    contentLength: 2048,
    url: `https://vtiles.openhistoricalmap.org/maps/ohm/${check.zoom}/${check.x}/${check.y}`,
  }))
}

async function temporaryDirectory(context) {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-test-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  // macOS's tmpdir is a symlink (/var -> /private/var); the store resolves
  // managed paths through realpath, so expectations must compare real paths.
  return realpath(root)
}

function unusedPid() {
  for (const candidate of [999_999, 999_998, 2_000_000, 4_000_000]) {
    try {
      process.kill(candidate, 0)
    } catch (error) {
      if (error?.code === 'ESRCH') return candidate
    }
  }
  throw new Error('Could not find an unused PID for dead-lock test.')
}

async function stagedAssetPath(root, resourceId, attemptId, name) {
  const directory = join(root, 'attempts', `${resourceId}-${attemptId}`)
  await mkdir(directory, { recursive: true })
  return join(directory, name)
}

async function installFabricatedContract(store, root, resource) {
  const installedAt = '2026-07-17T00:00:00.000Z'
  const versionDirectory = join(root, 'versions', `${resource.id}-working`)
  await mkdir(versionDirectory, { recursive: true })
  const integrity = []
  for (const asset of resource.assets.filter((candidate) => candidate.kind === 'download')) {
    const assetPath = join(versionDirectory, asset.name)
    const handle = await open(assetPath, 'w')
    await handle.truncate(asset.bytes)
    await handle.close()
    integrity.push({ assetId: asset.id, bytes: asset.bytes, sha256: asset.sha256 })
  }
  const validation = { integrity, scope: { catalogScope: resource.scope } }
  await writeFile(store.activePath(resource.id), JSON.stringify(fabricatedManifest(resource, versionDirectory, validation, installedAt)))
  await store.writeState(resource.id, {
    resourceId: resource.id,
    status: 'installed',
    activeVersion: resource.publishedVersion,
    installedAt,
    attemptId: null,
    progress: null,
    validation,
    failure: null,
    updateComparison: null,
    updatedAt: installedAt,
  })
}

function fabricatedManifest(resource, directory, validation, installedAt = '2026-07-17T00:00:00.000Z') {
  return {
    format: 'memex-study-data-pack',
    version: 1,
    resourceId: resource.id,
    sourceUrl: resource.sourceUrl,
    sourceVersion: resource.publishedVersion,
    reviewedVersion: resource.reviewedVersion,
    rights: resource.rights,
    attribution: resource.attribution,
    scope: resource.scope,
    installedAt,
    directory: basename(directory),
    assets: resource.assets.filter((asset) => asset.kind === 'download').map(({ id, kind, name }) => ({ id, kind, name })),
    validation,
  }
}

function storedZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0

  for (const [name, value] of files) {
    const nameBytes = Buffer.from(name)
    const content = Buffer.from(value)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(content.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    localRecords.push(local, nameBytes, content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(content.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    centralRecords.push(central, nameBytes)
    localOffset += local.length + nameBytes.length + content.length
  }

  const centralBytes = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, centralBytes, end])
}

function paxTarGzip(path, value) {
  const pathRecord = paxRecord('path', path)
  const extendedHeader = tarRecord('path.paxheader', pathRecord, 'x')
  const content = tarRecord('path.data', value, '0')
  return gzipSync(Buffer.concat([extendedHeader, content, Buffer.alloc(1024)]))
}

function tarGzip(files) {
  return gzipSync(Buffer.concat([
    ...files.map(([name, value]) => tarRecord(name, value, '0')),
    Buffer.alloc(1024),
  ]))
}

function paxRecord(key, value) {
  const record = `${key}=${value}\n`
  let length = Buffer.byteLength(record) + 3
  while (true) {
    const encoded = `${length} ${record}`
    const encodedLength = Buffer.byteLength(encoded)
    if (encodedLength === length) return encoded
    length = encodedLength
  }
}

function tarRecord(name, value, type) {
  const content = Buffer.from(value)
  const header = Buffer.alloc(512)
  Buffer.from(name).copy(header, 0, 0, 100)
  Buffer.from(`${content.length.toString(8).padStart(11, '0')}\0`).copy(header, 124)
  header[156] = type.charCodeAt(0)
  const padding = Buffer.alloc(Math.ceil(content.length / 512) * 512 - content.length)
  return Buffer.concat([header, content, padding])
}
