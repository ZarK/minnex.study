import assert from 'node:assert/strict'
import { stat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const PACK_BYTES = 390_594_560
const PACK_SHA256 = 'e78eef78f4c06325c9587c44e256ea6efa909e7ad89f0a64dbbff10001d75ff2'

test('the engraved world-map pack has one exact local-file catalog contract', async (context) => {
  const resource = findResourceDefinition('world-map-art')
  assert.ok(resource)
  assert.equal(resource.validator.kind, 'world-map-art')
  assert.equal(resource.validator.databaseAssetId, 'map-art')
  assert.equal(resource.estimatedDownloadBytes, PACK_BYTES)
  assert.ok(resource.requiredDiskBytes >= PACK_BYTES * 2)
  assert.equal(resource.assets.length, 1)
  assert.deepEqual(resource.assets[0], {
    id: 'map-art',
    name: 'world-map-art.sqlite',
    kind: 'download',
    url: 'https://github.com/ZarK/minnex.study/tree/main/reviewed-sources/map-art',
    acquisition: { kind: 'local-file' },
    bytes: PACK_BYTES,
    sha256: PACK_SHA256,
    immutableRevision: '1f57827589a0d6bdb5b9aa3f5465cbf989f7082ed16b14f832923243611601f3',
  })

  const root = await temporaryRoot(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      assert.fail('A local-file resource must not contact the network.')
    },
  })
  await store.initialize()
  const listed = (await store.listResources()).find((entry) => entry.resource.id === resource.id)
  assert.equal(listed.resource.assets[0].acquisition, 'local-file')
  assert.equal(listed.resource.assets[0].sourceUrl, resource.assets[0].url)
})

test('adding the local pack keeps a resumable attempt and names the exact file without fetching', async (context) => {
  const root = await temporaryRoot(context)
  let fetches = 0
  const store = new ResourceStore(root, {
    fetchImplementation: async () => {
      fetches += 1
      throw new Error('Network must not be used for a local pack.')
    },
  })
  await store.initialize()
  const resource = findResourceDefinition('world-map-art')

  const state = await store.acquire(resource)

  assert.equal(fetches, 0)
  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'local-file-required')
  assert.match(state.attemptId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  assert.equal(state.failure.details.fileName, 'world-map-art.sqlite')
  assert.equal(state.failure.details.expectedBytes, PACK_BYTES)
  assert.equal(state.failure.details.expectedSha256, PACK_SHA256)
  assert.deepEqual(state.failure.details.remainingFiles.map(({ name, bytes, localFile }) => ({ name, bytes, localFile })), [
    { name: 'world-map-art.sqlite', bytes: PACK_BYTES, localFile: true },
  ])

  const attemptId = state.attemptId
  await assert.rejects(
    store.offerPublisherFile(
      resource.id,
      'world-map-art.sqlite',
      Readable.from(Buffer.from('not-the-reviewed-pack')),
      { declaredBytes: 21 },
    ),
    (error) => error.resourceFailure?.code === 'incomplete',
  )
  const retained = await store.readState(resource.id)
  assert.equal(retained.attemptId, attemptId)
  assert.equal(retained.status, 'error')
  assert.equal(retained.failure.code, 'local-file-required')
})

test('the complete user outcome works through the real application composition offline with pinned authentic source records and the real product contract', async (context) => {
  const packPath = process.env.MEMEX_STUDY_WORLD_MAP_ART_PACK
  if (!packPath) {
    context.skip('Set MEMEX_STUDY_WORLD_MAP_ART_PACK to the reviewed world-map-art.sqlite pack.')
    return
  }
  const resource = findResourceDefinition('world-map-art')
  const packStat = await stat(packPath)
  assert.equal(packStat.isFile(), true)
  assert.equal(packStat.size, PACK_BYTES)

  const root = await temporaryRoot(context)
  const offlineFetch = async () => {
    assert.fail('The local map pack install and restart must stay offline.')
  }
  const store = new ResourceStore(root, { fetchImplementation: offlineFetch })
  await store.initialize()

  const waiting = await store.acquire(resource)
  assert.equal(waiting.failure.code, 'local-file-required')
  const copied = await store.offerPublisherFolder(resource.id, dirname(packPath))
  assert.deepEqual(copied.copied, ['world-map-art.sqlite'])
  assert.deepEqual(copied.missing, [])
  assert.equal(copied.status, 'paused')
  assert.equal(copied.failure, null)

  await store.retry(resource.id)
  await store.jobs.get(resource.id)
  const installed = await store.readState(resource.id)
  assert.equal(installed.status, 'installed')
  assert.equal(installed.activeVersion, resource.publishedVersion)
  assert.equal(installed.validation.integrity[0].bytes, PACK_BYTES)
  assert.equal(installed.validation.integrity[0].sha256, PACK_SHA256)
  assert.equal(installed.validation.scope.vectorTiles, 327_094)
  assert.equal(installed.validation.scope.rasterTiles, 5_115)

  const restarted = new ResourceStore(root, { fetchImplementation: offlineFetch })
  await restarted.initialize()
  const afterRestart = await restarted.readState(resource.id)
  assert.equal(afterRestart.status, 'installed')
  const opened = await restarted.openVerifiedInstalledAsset(resource.id, 'map-art')
  try {
    assert.equal(opened.size, PACK_BYTES)
  } finally {
    await opened.handle.close()
  }

  const checked = await restarted.compareUpdate(resource.id)
  assert.equal(checked.status, 'installed')
  assert.equal(checked.failure, null)
  assert.equal(checked.updateComparison.available, false)
  assert.deepEqual(checked.updateComparison.remoteAssets, [{
    assetId: 'map-art',
    ok: true,
    localFile: true,
    bytes: PACK_BYTES,
    expectedBytes: PACK_BYTES,
  }])
})

async function temporaryRoot(context) {
  const root = await mkdtemp(join(tmpdir(), 'memex-world-map-art-resource-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}
