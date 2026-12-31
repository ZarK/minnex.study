import assert from 'node:assert/strict'
import test from 'node:test'

import { isLinkHost } from '../server/catalog-updates.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const downloads = releaseResourceCatalog.flatMap((resource) => resource.assets
  .filter((asset) => asset.kind === 'download' && typeof asset.url === 'string')
  .map((asset) => ({ resource: resource.id, asset: asset.id, url: new URL(asset.url) })))

test('Project Gutenberg mirror files are pinned at the host its certificate names', () => {
  // aleph.pglaf.org answers with a certificate for gutenberg.pglaf.org, so nothing pinned there installs.
  const refused = downloads.filter((download) => download.url.hostname === 'aleph.pglaf.org')
  assert.deepEqual(refused.map((download) => `${download.resource}/${download.asset}`), [])
  const mirrored = downloads.filter((download) => download.url.hostname === 'gutenberg.pglaf.org')
  assert.ok(mirrored.length >= 34, `${mirrored.length} files at gutenberg.pglaf.org`)
  for (const download of mirrored) assert.equal(download.url.protocol, 'https:')
})

test('a linked Work may download from the Project Gutenberg mirror by its own name only', () => {
  assert.equal(isLinkHost('gutenberg.pglaf.org'), true)
  assert.equal(isLinkHost('aleph.pglaf.org'), false)
})
