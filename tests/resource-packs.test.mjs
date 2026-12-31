// Installed resources in the shared pack store: the manifest of every catalog resource, the store
// layout an install leaves, removal, and the move of versions installed before the store.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { checkPackManifest, listInstalledPacks, packFolder, readStoreIndex, resolvePack } from '@tjalve/minnex-packs'

import { packLicense, packManifest, packVersion, publishResourcePack, removeResourcePack } from '../server/resource-packs.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

async function temporaryDirectory(context) {
  const root = await mkdtemp(join(tmpdir(), 'study-packs-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const annotations = releaseResourceCatalog.find((resource) => resource.id === 'odyssey-annotations')

test('every downloadable catalog resource makes a manifest Minnex.Node accepts', () => {
  const resources = releaseResourceCatalog.filter((resource) => resource.delivery !== 'live')
  assert.ok(resources.length > 60)
  for (const resource of resources) {
    const files = resource.assets.filter((asset) => asset.kind === 'download').map((asset) => ({ name: asset.name, url: asset.url, bytes: asset.bytes ?? 1, sha256: asset.sha256 ?? 'a'.repeat(64) }))
    const manifest = checkPackManifest(packManifest(resource, resource.publishedVersion, files))
    assert.equal(manifest.engine, 'files', resource.id)
    assert.notEqual(manifest.license.spdx, 'unknown', resource.id)
    assert.ok(packFolder(manifest).startsWith(`${resource.id}/`), resource.id)
  }
})

test('license fields say what the rights line says', () => {
  const license = (id) => packLicense(releaseResourceCatalog.find((resource) => resource.id === id))
  assert.equal(license('odyssey-editions').spdx, 'CC-BY-SA-4.0')
  assert.equal(license('lineage').spdx, 'CC0-1.0')
  assert.equal(license('american-standard').spdx, 'LicenseRef-Public-Domain')
  assert.deepEqual(
    [license('ebible-thakjv').spdx, license('ebible-thakjv').commercial, license('ebible-thakjv').limits],
    ['CC-BY-NC-ND-4.0', 'restricted', ['Non-commercial use only.', 'No derivatives.']],
  )
  assert.deepEqual(license('world-map-art').limits, ['HYDE 3.3 is labelled non-commercial.'])
})

test('a version is written in the characters a pack version allows', () => {
  assert.equal(packVersion('commit 136f0d378e25 (2026-09-07)'), 'commit-136f0d378e25-2026-09-07')
  assert.equal(packVersion('2026-10-31'), '2026-10-31')
})

test('an install lands in the store layout, and other programs read it without Study', async (context) => {
  const root = await temporaryDirectory(context)
  const packStoreRoot = join(root, 'shared-packs')
  const bytes = await readFile(new URL('./fixtures/ancient-geographies.zip', import.meta.url)).catch(() => null)
  assert.ok(bytes)
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'a.bin'), 'one')
  const resource = { ...annotations, id: 'store-layout', assets: [{ id: 'a', name: 'a.bin', kind: 'download', url: 'https://example.org/a.bin' }] }
  const manifest = packManifest(resource, '2026-10-31', [{ name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') }])
  const stored = await publishResourcePack(packStoreRoot, manifest, attempt)

  assert.match(stored, /^pack:store-layout\/2026-10-31-[0-9a-f]{8}$/u)
  const resolved = await resolvePack('store-layout', { root: packStoreRoot })
  assert.equal(resolved.active, true)
  assert.equal(await readFile(join(resolved.path, 'a.bin'), 'utf8'), 'one')
  assert.equal(JSON.parse(await readFile(join(resolved.path, 'minnex.pack.json'), 'utf8')).format, 'minnex.pack/1')
  assert.deepEqual((await listInstalledPacks(packStoreRoot)).map((pack) => pack.id), ['store-layout'])
  await assert.rejects(access(join(attempt, 'a.bin')), { code: 'ENOENT' }, 'the file moved, it was not copied')

  await removeResourcePack(packStoreRoot, 'store-layout')
  assert.equal(await resolvePack('store-layout', { root: packStoreRoot }), null)
  assert.deepEqual((await readStoreIndex(packStoreRoot)).packs, {})
  await assert.rejects(access(join(packStoreRoot, 'store-layout')), { code: 'ENOENT' })
})

test('files with the wrong bytes go back where they were, and nothing is activated', async (context) => {
  const root = await temporaryDirectory(context)
  const packStoreRoot = join(root, 'shared-packs')
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'a.bin'), 'two')
  const resource = { ...annotations, id: 'wrong-bytes' }
  const manifest = packManifest(resource, '2026-10-31', [{ name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') }])
  await assert.rejects(publishResourcePack(packStoreRoot, manifest, attempt), /not complete/u)
  assert.equal(await readFile(join(attempt, 'a.bin'), 'utf8'), 'two')
  assert.equal(await resolvePack('wrong-bytes', { root: packStoreRoot }), null)
})

test('a store behind a junction keeps the version it just activated', { skip: process.platform !== 'win32' }, async (context) => {
  const root = await temporaryDirectory(context)
  await mkdir(join(root, 'real'))
  await symlink(join(root, 'real'), join(root, 'linked'), 'junction')
  const store = join(root, 'linked')
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'a.bin'), 'one')
  const manifest = packManifest({ ...annotations, id: 'behind-link' }, '2026-10-31', [{ name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') }])
  const stored = await publishResourcePack(store, manifest, attempt)
  await removeResourcePack(store, 'behind-link', join(root, 'real', ...stored.slice('pack:'.length).split('/')))
  assert.equal((await resolvePack('behind-link', { root: store })).active, true)
})

test('reinstalling over a damaged version repairs it', async (context) => {
  const root = await temporaryDirectory(context)
  const store = join(root, 'shared-packs')
  const manifest = packManifest({ ...annotations, id: 'repaired' }, '2026-10-31', [{ name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') }])
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'a.bin'), 'one')
  await publishResourcePack(store, manifest, attempt)
  const { path } = await resolvePack('repaired', { root: store })
  await writeFile(join(path, 'a.bin'), 'BAD')
  await writeFile(join(attempt, 'a.bin'), 'one')
  await publishResourcePack(store, manifest, attempt)
  assert.equal(await readFile(join(path, 'a.bin'), 'utf8'), 'one')
})

test('a run that stopped between the move and the activation finishes', async (context) => {
  const root = await temporaryDirectory(context)
  const store = join(root, 'shared-packs')
  const manifest = packManifest({ ...annotations, id: 'interrupted' }, '2026-10-31', [
    { name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') },
    { name: 'b.bin', url: 'https://example.org/b.bin', bytes: 3, sha256: sha256('two') },
  ])
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'b.bin'), 'two')
  const staging = join(store, '.staging', 'interrupted', packFolder(manifest).split('/')[1])
  await mkdir(staging, { recursive: true })
  await writeFile(join(staging, 'a.bin'), 'one')
  await publishResourcePack(store, manifest, attempt)
  const { path } = await resolvePack('interrupted', { root: store })
  assert.equal(await readFile(join(path, 'a.bin'), 'utf8'), 'one')
  assert.equal(await readFile(join(path, 'b.bin'), 'utf8'), 'two')

  // And a run that stopped after the rename: the folder is whole, the files have gone.
  await publishResourcePack(store, manifest, join(root, 'nothing-left'))
  assert.equal((await resolvePack('interrupted', { root: store })).active, true)
})

test('another writer\'s entries in packs.json stay as they are', async (context) => {
  const root = await temporaryDirectory(context)
  const store = join(root, 'shared-packs')
  await mkdir(store)
  const theirs = { version: '1', digest: 'x', folder: 'theirs/1-aaaaaaaa', activatedAt: '2026-10-01T00:00:00Z', pinnedBy: ['photos'] }
  await writeFile(join(store, 'packs.json'), JSON.stringify({ format: 'minnex.packs/1', note: 'kept', packs: { theirs } }))
  const attempt = join(root, 'attempt')
  await mkdir(attempt)
  await writeFile(join(attempt, 'a.bin'), 'one')
  await publishResourcePack(store, packManifest({ ...annotations, id: 'mine' }, '2026-10-31', [{ name: 'a.bin', url: 'https://example.org/a.bin', bytes: 3, sha256: sha256('one') }]), attempt)
  await removeResourcePack(store, 'mine')
  const index = JSON.parse(await readFile(join(store, 'packs.json'), 'utf8'))
  assert.equal(index.note, 'kept')
  assert.deepEqual(index.packs, { theirs })
})

test('a version installed before the store moves into it once, and reads the same', async (context) => {
  const root = await temporaryDirectory(context)
  const packStoreRoot = join(root, 'shared-packs')
  const resource = annotations
  const asset = resource.assets[0]
  const bytes = Buffer.from('an installed copy from before the store')
  const directory = `${resource.id}-${resource.publishedVersion}-abcd1234`.toLowerCase().replace(/[^a-z0-9.-]+/gu, '-')
  await mkdir(join(root, 'versions', directory), { recursive: true })
  await mkdir(join(root, 'active'), { recursive: true })
  await writeFile(join(root, 'versions', directory, asset.name), bytes)
  await writeFile(join(root, 'active', `${resource.id}.json`), JSON.stringify({
    format: 'memex-study-data-pack',
    version: 1,
    resourceId: resource.id,
    sourceUrl: resource.sourceUrl,
    sourceVersion: resource.publishedVersion,
    reviewedVersion: resource.reviewedVersion,
    rights: resource.rights,
    attribution: resource.attribution,
    scope: resource.scope,
    installedAt: '2026-10-01T00:00:00.000Z',
    directory,
    assets: [{ id: asset.id, kind: 'download', name: asset.name }],
    validation: { integrity: [{ assetId: asset.id, bytes: bytes.length, sha256: sha256(bytes) }], scope: {} },
  }))

  const store = new ResourceStore(root, { packStoreRoot, fetchImplementation: async () => { throw new Error('Offline.') } })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })

  const manifest = await store.readActiveManifest(resource.id)
  assert.ok(manifest.storedDirectory.startsWith(`pack:${resource.id}/`))
  assert.equal(await readFile(join(manifest.directory, asset.name), 'utf8'), bytes.toString())
  assert.deepEqual(await readdir(join(root, 'versions')), [])
  assert.equal((await resolvePack(resource.id, { root: packStoreRoot })).active, true)

  const again = new ResourceStore(root, { packStoreRoot, fetchImplementation: async () => { throw new Error('Offline.') } })
  await again.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  assert.equal((await again.readActiveManifest(resource.id)).storedDirectory, manifest.storedDirectory)
})
