import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

// Recovery paths a reader meets after switching releases or networks: a publisher that refuses
// a pinned file while a reviewed mirror still serves the identical bytes, a saved state file this
// release cannot read, and files left behind by a resource this release does not list.

const ANNOTATIONS_FIXTURE_PATH = fileURLToPath(new URL('./fixtures/ancient-geographies.zip', import.meta.url))
const FIGSHARE_FILE_STORE = 'https://s3-eu-west-1.amazonaws.com/pfigshare-u-files/'

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function catalogResource(resourceId) {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === resourceId)
  assert.ok(resource, `Expected ${resourceId} in the catalog.`)
  return resource
}

async function temporaryDirectory(context) {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-recovery-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  return realpath(root)
}

async function stagedAssetPath(root, resourceId, name) {
  const directory = join(root, 'attempts', `${resourceId}-${randomUUID()}`)
  await mkdir(directory, { recursive: true })
  return join(directory, name)
}

function refused() {
  return new Response('<html><body>403 Forbidden</body></html>', { status: 403, headers: { 'content-type': 'text/html' } })
}

function served(bytes) {
  return new Response(bytes, { status: 200, headers: { 'content-length': String(Buffer.byteLength(bytes)) } })
}

const PUBLISHER_URL = 'https://publisher.example/files/1'
const MIRROR_URL = 'https://mirror.example/store/1/source.csv'

function pinnedAsset(bytes, overrides = {}) {
  return {
    id: 'source',
    name: 'source.csv',
    url: PUBLISHER_URL,
    mirrorUrls: [MIRROR_URL],
    bytes: Buffer.byteLength(bytes),
    sha256: sha256(bytes),
    immutableRevision: 'fixture-file-1',
    ...overrides,
  }
}

test('every reviewed mirror is an HTTPS copy of an exactly pinned file', () => {
  const mirrored = releaseResourceCatalog.flatMap((resource) => resource.assets
    .filter((asset) => asset.mirrorUrls !== undefined)
    .map((asset) => ({ resource, asset })))
  assert.ok(mirrored.length > 0)
  for (const { resource, asset } of mirrored) {
    const label = `${resource.id}/${asset.id}`
    assert.ok(Array.isArray(asset.mirrorUrls) && asset.mirrorUrls.length > 0, `${label} lists its mirrors`)
    assert.equal(asset.kind, 'download', `${label} is a download`)
    assert.equal(asset.acquisition, undefined, `${label} is fetched, not supplied by hand`)
    assert.ok(typeof asset.immutableRevision === 'string' && asset.immutableRevision.length > 0, `${label} pins a fixed revision`)
    assert.match(asset.sha256, /^[a-f0-9]{64}$/, `${label} pins its hash`)
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0, `${label} pins its size`)
    for (const mirrorUrl of asset.mirrorUrls) {
      const parsed = new URL(mirrorUrl)
      assert.equal(parsed.protocol, 'https:', `${label} mirror is HTTPS`)
      assert.equal(parsed.username + parsed.password + parsed.hash, '', `${label} mirror carries no credentials or fragment`)
      assert.notEqual(mirrorUrl, asset.url, `${label} mirror differs from the publisher URL`)
    }
  }

  // The Reba et al. files are mirrored by Figshare's own file store under their file ids.
  const settlements = catalogResource('world-settlements')
  for (const assetId of ['chandler', 'modelski-ancient', 'modelski-modern', 'reba-combine-script']) {
    const asset = settlements.assets.find((candidate) => candidate.id === assetId)
    const fileId = asset.url.split('/').at(-1)
    assert.deepEqual(asset.mirrorUrls, [`${FIGSHARE_FILE_STORE}${fileId}/${asset.name}`])
  }
})

test('a refused publisher download falls back to the reviewed mirror of the same bytes', async (context) => {
  const root = await temporaryDirectory(context)
  const bytes = 'City,Country,Latitude\nUruk,Iraq,31.3\n'
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      return url === PUBLISHER_URL ? refused() : served(bytes)
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await store.acquireDownload({ id: 'world-settlements' }, pinnedAsset(bytes), assetPath, new AbortController().signal)

  assert.deepEqual(requested, [PUBLISHER_URL, MIRROR_URL])
  assert.equal(await readFile(assetPath, 'utf8'), bytes)
})

test('a publisher redirecting to an unapproved host falls back to the reviewed mirror without following the redirect', async (context) => {
  const root = await temporaryDirectory(context)
  const bytes = 'City,Country,Latitude\nUruk,Iraq,31.3\n'
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      if (url === PUBLISHER_URL) {
        return new Response(null, { status: 302, headers: { location: 'https://r2.unapproved.example/files/1' } })
      }
      return served(bytes)
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await store.acquireDownload({ id: 'world-settlements' }, pinnedAsset(bytes), assetPath, new AbortController().signal)

  assert.deepEqual(requested, [PUBLISHER_URL, MIRROR_URL])
  assert.equal(await readFile(assetPath, 'utf8'), bytes)
})

test('a publisher redirecting to an unapproved host falls back to a shipped reviewed copy without following the redirect', async (context) => {
  const root = await temporaryDirectory(context)
  const sourceRoot = await temporaryDirectory(context)
  const reviewedRelative = 'reviewed-sources/archaeoglobe/sample.bin'
  const reviewedPath = join(sourceRoot, ...reviewedRelative.split('/'))
  await mkdir(join(sourceRoot, 'reviewed-sources', 'archaeoglobe'), { recursive: true })
  const bytes = 'reviewed-local-copy-bytes'
  await writeFile(reviewedPath, bytes)
  const requested = []
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async (url) => {
      requested.push(url)
      return new Response(null, { status: 302, headers: { location: 'https://support.publisher.example/status' } })
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-history-atlas', 'sample.bin')

  await store.acquireDownload(
    { id: 'world-history-atlas' },
    {
      id: 'source',
      name: 'sample.bin',
      url: PUBLISHER_URL,
      bytes: Buffer.byteLength(bytes),
      sha256: sha256(bytes),
      reviewedSource: reviewedRelative,
    },
    assetPath,
    new AbortController().signal,
  )

  assert.deepEqual(requested, [PUBLISHER_URL])
  assert.equal(await readFile(assetPath, 'utf8'), bytes)
})

test('a mirror is never asked when the publisher serves the file', async (context) => {
  const root = await temporaryDirectory(context)
  const bytes = 'City,Country\nCuzco,Peru\n'
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      return served(bytes)
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await store.acquireDownload({ id: 'world-settlements' }, pinnedAsset(bytes), assetPath, new AbortController().signal)

  assert.deepEqual(requested, [PUBLISHER_URL])
})

test('when every source refuses, the publisher answer is reported with what each mirror said', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => url === PUBLISHER_URL ? refused() : new Response('missing', { status: 404 }),
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await assert.rejects(
    store.acquireDownload({ id: 'world-settlements' }, pinnedAsset('a,b\n'), assetPath, new AbortController().signal),
    (error) => error.resourceFailure?.code === 'source-unreachable'
      && error.resourceFailure.message === 'source.csv returned HTTP 403.'
      && error.resourceFailure.details.mirrors.length === 1
      && error.resourceFailure.details.mirrors[0].url === MIRROR_URL
      && /HTTP 404/.test(error.resourceFailure.details.mirrors[0].message),
  )
})

test('a mirror serving more bytes than the pin is refused', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => url === PUBLISHER_URL ? refused() : served('a,b,c\n'),
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  // Six bytes against a four-byte pin: the bounded transfer refuses before anything is kept.
  await assert.rejects(
    store.acquireDownload({ id: 'world-settlements' }, pinnedAsset('a,b\n'), assetPath, new AbortController().signal),
    (error) => error.resourceFailure?.code === 'incompatible',
  )
})

test('a mirror that resolves to a private address stops the download instead of being skipped', async (context) => {
  const root = await temporaryDirectory(context)
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      return refused()
    },
    lookupImplementation: async (hostname) => [{ address: hostname === 'mirror.example' ? '10.0.0.7' : '93.184.216.34', family: 4 }],
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await assert.rejects(
    store.acquireDownload({ id: 'world-settlements' }, pinnedAsset('a,b\n'), assetPath, new AbortController().signal),
    (error) => error.resourceFailure?.code === 'incompatible' && /non-public network address/.test(error.resourceFailure.message),
  )
  assert.deepEqual(requested, [PUBLISHER_URL])
})

test('a file without a fixed revision never falls back to a mirror', async (context) => {
  const root = await temporaryDirectory(context)
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      return refused()
    },
  })
  await store.initialize()
  const assetPath = await stagedAssetPath(root, 'world-settlements', 'source.csv')

  await assert.rejects(
    store.acquireDownload({ id: 'world-settlements' }, pinnedAsset('a,b\n', { immutableRevision: undefined }), assetPath, new AbortController().signal),
    (error) => error.resourceFailure?.code === 'source-unreachable',
  )
  assert.deepEqual(requested, [PUBLISHER_URL])
})

test('the update check answers from a reviewed mirror when the publisher refuses', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('world-settlements')
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      if (url.startsWith('https://ndownloader.figshare.com/')) return refused()
      const asset = resource.assets.find((candidate) => candidate.url === url || candidate.mirrorUrls?.includes(url))
      return new Response(null, { status: 200, headers: { 'content-length': String(asset.bytes) } })
    },
  })
  await store.initialize()

  const compared = await store.compareUpdate(resource.id)

  assert.equal(compared.failure, null)
  assert.equal(compared.updateComparison.remoteAssets.every((remote) => remote.ok), true)
  assert.deepEqual(compared.updateComparison.changedAssets, [])
  const chandler = compared.updateComparison.remoteAssets.find((remote) => remote.assetId === 'chandler')
  assert.equal(chandler.mirrorUrl, resource.assets.find((asset) => asset.id === 'chandler').mirrorUrls[0])
  const naturalEarth = compared.updateComparison.remoteAssets.find((remote) => remote.assetId === 'natural-earth-populated-places')
  assert.equal(naturalEarth.mirrorUrl, undefined)
  const claims = compared.updateComparison.remoteAssets.find((remote) => remote.assetId === 'settlement-claims')
  assert.equal(claims.reviewedCopy, true)
})

test('the update check never probes publishers whose reviewed copies ship with the application', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('world-history-atlas')
  const shipped = resource.assets.filter((asset) => asset.reviewedSource)
  assert.ok(shipped.length > 0)
  const requested = []
  const store = new ResourceStore(root, {
    fetchImplementation: async (url) => {
      requested.push(url)
      const asset = resource.assets.find((candidate) => candidate.url === url)
      return new Response(null, { status: 200, headers: { 'content-length': String(asset.bytes) } })
    },
  })
  await store.initialize()

  const compared = await store.compareUpdate(resource.id)

  assert.equal(compared.failure, null)
  for (const asset of shipped) {
    assert.equal(requested.includes(asset.url), false, `${asset.id} is not probed`)
    assert.equal(compared.updateComparison.remoteAssets.find((remote) => remote.assetId === asset.id).reviewedCopy, true)
  }
  assert.equal(requested.length, resource.assets.length - shipped.length)
})

// The authentic pinned odyssey-annotations artifact (CC BY 4.0), installed through the real
// acquisition pipeline, stands in for any resource whose saved state becomes unreadable.
async function installedAnnotationsRoot(context) {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('odyssey-annotations')
  const bytes = await readFile(ANNOTATIONS_FIXTURE_PATH)
  const installer = new ResourceStore(root, { fetchImplementation: async () => served(bytes) })
  await installer.initialize()
  assert.equal((await installer.acquire(resource)).status, 'installed')
  return { root, resource, manifest: await installer.readActiveManifest(resource.id) }
}

// A newer release's state file for the same resource: an asset list longer than this
// release's catalog, which the strict state schema refuses to read.
function newerReleaseState(resource) {
  const assets = [...resource.assets, { id: 'a-newer-asset', bytes: 10 }].map((asset) => ({
    assetId: asset.id,
    completedBytes: asset.bytes,
    totalBytes: asset.bytes,
    complete: true,
  }))
  return {
    resourceId: resource.id,
    status: 'installed',
    activeVersion: 'a newer release',
    installedAt: '2026-08-26T10:07:35.357Z',
    attemptId: null,
    progress: { assets, completedBytes: 0, totalBytes: 0 },
    validation: { integrity: [] },
    failure: null,
    updateComparison: null,
    updatedAt: '2026-08-26T10:07:35.357Z',
  }
}

async function markActiveCopyAsNewerRelease(root, resource) {
  const activePath = join(root, 'active', `${resource.id}.json`)
  const manifest = JSON.parse(await readFile(activePath, 'utf8'))
  await writeFile(activePath, JSON.stringify({ ...manifest, sourceVersion: 'a newer release', reviewedVersion: 'a newer release' }))
}

test('a state file written by another release is set aside with an honest error that Try again resolves offline', async (context) => {
  const { root, resource } = await installedAnnotationsRoot(context)
  await markActiveCopyAsNewerRelease(root, resource)
  await writeFile(join(root, 'state', `${resource.id}.json`), JSON.stringify(newerReleaseState(resource)))

  let requests = 0
  const store = new ResourceStore(root, { fetchImplementation: async () => { requests += 1; throw new Error('Try again must reuse the files on this device.') } })
  await store.initialize()

  const unreadable = await store.readState(resource.id)
  assert.equal(unreadable.status, 'error')
  assert.equal(unreadable.failure.code, 'unreadable-state')
  assert.equal(unreadable.failure.message, 'Its saved download record could not be read and was set aside.')
  assert.match(unreadable.failure.details.cause, /invalid shape/)
  assert.equal((await readdir(join(root, 'state'))).some((name) => name.startsWith(`${resource.id}.json.invalid.`)), true)

  await store.retry(resource.id)
  await store.jobs.get(resource.id)
  const installed = await store.readState(resource.id)
  assert.equal(installed.status, 'installed')
  assert.equal(installed.activeVersion, resource.publishedVersion)
  assert.equal(installed.validation.integrity[0].sha256, resource.assets[0].sha256)
  assert.equal(requests, 0)
  const versions = await readdir(join(root, 'packs', resource.id))
  assert.equal(versions.length, 1, 'the superseded copy is retired once the new one is active')
})

test('a copy that no longer matches its pin is fetched again instead of reused', async (context) => {
  const { root, resource, manifest } = await installedAnnotationsRoot(context)
  await markActiveCopyAsNewerRelease(root, resource)
  await writeFile(join(manifest.directory, resource.assets[0].name), Buffer.alloc(resource.assets[0].bytes))
  await writeFile(join(root, 'state', `${resource.id}.json`), '{not-json')

  const bytes = await readFile(ANNOTATIONS_FIXTURE_PATH)
  let requests = 0
  const store = new ResourceStore(root, { fetchImplementation: async () => { requests += 1; return served(bytes) } })
  await store.initialize()
  await store.retry(resource.id)
  await store.jobs.get(resource.id)

  assert.equal((await store.readState(resource.id)).status, 'installed')
  assert.equal(requests, 1)
})

test('an unreadable state recorded by an earlier release is upgraded to the honest error at startup', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('world-settlements')
  const store = new ResourceStore(root)
  await store.initialize()
  await store.writeState(resource.id, {
    resourceId: resource.id,
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'incompatible', message: 'The saved resource state could not be read. The persisted resource state has an invalid shape.' },
    updateComparison: null,
    updatedAt: '2026-09-20T23:16:09.304Z',
  })

  const restarted = new ResourceStore(root)
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'error')
  assert.equal(state.failure.code, 'unreadable-state')
  assert.equal(state.failure.message, 'Its saved download record could not be read and was set aside.')
  assert.equal(state.failure.details.cause, 'The persisted resource state has an invalid shape.')
})

test('an unreadable online-map state goes back to being checked instead of breaking the Library', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  await writeFile(store.statePath('open-historical-map'), '{not-json')

  const restarted = new ResourceStore(root)
  await restarted.initialize()
  const entries = await restarted.listResources()
  const state = entries.find((entry) => entry.resource.id === 'open-historical-map').state

  assert.equal(entries.length, releaseResourceCatalog.length)
  assert.equal(state.status, 'unchecked')
  assert.equal(state.failure, null)
})

test('files left by a resource this release does not list break nothing and are left alone', async (context) => {
  const root = await temporaryDirectory(context)
  const store = new ResourceStore(root)
  await store.initialize()
  // A later release's resource (named here for this test) shares the "world-settlement" prefix
  // with Cities through time, the one place a careless prefix match could reach it.
  const foreignVersion = join(root, 'versions', 'world-settlement-routes-2027-01-01-a1b2c3d4')
  await mkdir(foreignVersion, { recursive: true })
  await writeFile(join(foreignVersion, 'world-settlement-routes.sqlite'), 'foreign pack')
  await writeFile(join(root, 'state', 'world-settlement-routes.json'), JSON.stringify({ resourceId: 'world-settlement-routes', status: 'installed' }))
  await writeFile(join(root, 'active', 'world-settlement-routes.json'), JSON.stringify({ resourceId: 'world-settlement-routes' }))
  const foreignAttempt = join(root, 'attempts', `world-settlement-routes-${randomUUID()}`)
  await mkdir(foreignAttempt)

  const restarted = new ResourceStore(root)
  await restarted.initialize()
  const entries = await restarted.listResources()
  assert.equal(entries.length, releaseResourceCatalog.length)
  assert.equal(entries.some((entry) => entry.resource.id === 'world-settlement-routes'), false)

  await restarted.removeResourceVersions('world-settlements')
  assert.equal(await readFile(join(foreignVersion, 'world-settlement-routes.sqlite'), 'utf8'), 'foreign pack')
  assert.deepEqual(await readdir(join(root, 'attempts')), [basename(foreignAttempt)])
  assert.equal((await readdir(join(root, 'state'))).includes('world-settlement-routes.json'), true)
})

test('a removal lets services release open files first, and nothing is served while it runs', async (context) => {
  const { root, resource } = await installedAnnotationsRoot(context)
  const store = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Removal stays offline.') } })
  await store.initialize()
  const observed = []
  store.setReleaseHandler(async ({ resource: released }) => {
    observed.push({ id: released.id, status: (await store.readState(released.id)).status })
    await assert.rejects(store.requireServableState(released), (error) => error.resourceFailure?.code === 'not-installed')
    assert.ok(await store.readActiveManifest(released.id), 'the files are still in place while services let go')
  })

  const result = await store.remove(resource.id, { confirmDependencies: true })

  assert.deepEqual(observed, [{ id: resource.id, status: 'removing' }])
  assert.equal(result.state.status, 'available')
  assert.deepEqual(await readdir(join(root, 'versions')), [])
  assert.deepEqual((await readdir(join(root, 'packs'))).filter((name) => name === resource.id), [])
  assert.deepEqual(JSON.parse(await readFile(join(root, 'packs', 'packs.json'), 'utf8')).packs, {})
})

test('a removal that stopped while its files were being deleted finishes at the next start', async (context) => {
  const { root, resource, manifest } = await installedAnnotationsRoot(context)
  const statePath = join(root, 'state', `${resource.id}.json`)
  const installed = JSON.parse(await readFile(statePath, 'utf8'))
  await writeFile(statePath, JSON.stringify({ ...installed, status: 'removing', removingDirectory: basename(manifest.directory) }))
  await rm(join(root, 'active', `${resource.id}.json`))

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Restart stays offline.') } })
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'available')
  assert.equal(state.failure, null)
  assert.deepEqual(await readdir(join(root, 'versions')), [])
})

test('a partial copy left in an attempt by a cut-off copy is not carried into the installed version', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('odyssey-annotations')
  const bytes = await readFile(ANNOTATIONS_FIXTURE_PATH)
  const store = new ResourceStore(root, { fetchImplementation: async () => served(bytes) })
  await store.initialize()
  const attemptId = randomUUID()
  const attemptDirectory = join(root, 'attempts', `${resource.id}-${attemptId}`)
  await mkdir(attemptDirectory, { recursive: true })
  await writeFile(join(attemptDirectory, `${resource.assets[0].name}.${randomUUID()}.part`), bytes.subarray(0, 1000))
  await store.writeState(resource.id, {
    ...await store.readState(resource.id),
    status: 'paused',
    attemptId,
    progress: { assets: [{ assetId: resource.assets[0].id, completedBytes: 0, totalBytes: resource.assets[0].bytes, complete: false }], completedBytes: 0, totalBytes: resource.assets[0].bytes },
  })

  await store.retry(resource.id)
  await store.jobs.get(resource.id)
  const manifest = await store.readActiveManifest(resource.id)

  assert.equal((await store.readState(resource.id)).status, 'installed')
  assert.deepEqual((await readdir(manifest.directory)).filter((name) => name !== 'minnex.pack.json'), [resource.assets[0].name])
})

test('a legacy state file whose progress omits completedBytes and totalBytes loads cleanly without quarantine', async (context) => {
  const { root, resource } = await installedAnnotationsRoot(context)
  const statePath = join(root, 'state', `${resource.id}.json`)
  const saved = JSON.parse(await readFile(statePath, 'utf8'))
  // Older releases omitted completedBytes/totalBytes when estimatedDownloadBytes was undefined.
  const { completedBytes: _c, totalBytes: _t, ...legacyProgress } = saved.progress
  await writeFile(statePath, JSON.stringify({ ...saved, progress: legacyProgress }))

  const restarted = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('Restart stays offline.') } })
  await restarted.initialize()
  const state = await restarted.readState(resource.id)

  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, resource.publishedVersion)
  assert.equal(state.failure, null)
  assert.equal(state.progress.completedBytes, resource.assets[0].bytes)
  assert.equal(state.progress.totalBytes, resource.assets[0].bytes)
  assert.equal((await readdir(join(root, 'state'))).some((name) => name.includes('.invalid.')), false)
})

test('completeProgress falls back to summing asset bytes when estimatedDownloadBytes is missing', async (context) => {
  const root = await temporaryDirectory(context)
  const resource = catalogResource('odyssey-annotations')
  const bytes = await readFile(ANNOTATIONS_FIXTURE_PATH)
  const store = new ResourceStore(root, { fetchImplementation: async () => served(bytes) })
  await store.initialize()

  const withoutEstimate = { ...resource, estimatedDownloadBytes: undefined }
  const installed = await store.acquire(withoutEstimate)

  assert.equal(installed.status, 'installed')
  assert.equal(installed.progress.completedBytes, resource.assets[0].bytes)
  assert.equal(installed.progress.totalBytes, resource.assets[0].bytes)
  const persisted = JSON.parse(await readFile(join(root, 'state', `${resource.id}.json`), 'utf8'))
  assert.equal(persisted.progress.completedBytes, resource.assets[0].bytes)
  assert.equal(persisted.progress.totalBytes, resource.assets[0].bytes)
})
