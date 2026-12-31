// Catalog hygiene, rebranding, non-commercial flags, disk requirements, and names-pack metadata
// exposed through GET /api/resources (ResourceStore.listResources).

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { WORLD_ATLAS_SOURCES, ENVIRONMENT_SOURCES, SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { ASSETS as KRANSEN_ASSETS } from '../server/corpus/sources/kransen-source.mjs'
import { WORK_NAME_PINS } from '../server/corpus/work-name-pins.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const repository = fileURLToPath(new URL('..', import.meta.url))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('unhosted local-file packs are held back from the Library while offline OHM and settlement-art packs are offered', () => {
  const held = releaseResourceCatalog.filter((resource) => resource.held).map((resource) => resource.id).sort()
  assert.deepEqual(held, [
    'ebible-engbbe',
    'ebible-hat',
    'ebible-mya',
    'world-map-art',
  ])
  // No offered (non-held) downloadable resource should force an impossible local-file-required dead end.
  for (const resource of releaseResourceCatalog.filter((entry) => !entry.held && entry.delivery !== 'live')) {
    assert.equal(
      resource.assets.some((asset) => asset.acquisition?.kind === 'local-file'),
      false,
      `${resource.id} must not require a local file while unheld`,
    )
  }
})

test('core Bibles and every downloadable catalog entry start with aligned reviewed and published versions', async (context) => {
  for (const id of ['web-updated', 'american-standard']) {
    const resource = findResourceDefinition(id)
    assert.ok(resource, id)
    assert.equal(resource.reviewedVersion, resource.publishedVersion, `${id} has no baseline drift`)
  }
  const drifted = releaseResourceCatalog
    .filter((resource) => resource.delivery !== 'live' && resource.reviewedVersion !== resource.publishedVersion)
    .map((resource) => resource.id)
  assert.deepEqual(drifted, [])

  // Starting a first-time install of web-updated or american-standard queues directly
  // instead of stopping at the update-available drift gate.
  const root = await mkdtemp(join(tmpdir(), 'minnex-catalog-start-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const store = new ResourceStore(root)
  await store.initialize()
  store.runQueuedAcquisition = async (resource) => store.readState(resource.id)
  for (const id of ['web-updated', 'american-standard']) {
    const state = await store.start(id)
    assert.equal(state.status, 'queued', `${id} queues directly on first install`)
    await store.jobs.get(id)
  }
})

test('catalog URLs, licenses, and names-pack attributions use Minnex branding while keeping local reviewedSource fallbacks', async () => {
  const banned = /github\.com\/memex-suite\/study-packs|github\.com\/minnexapp\/minnex\.study|raw\.githubusercontent\.com\/minnexapp\/minnex\.study|ZarK\/memex\.study|Memex\.Study|GPL-3\.0-only/u

  for (const resource of releaseResourceCatalog) {
    // Skip kransen's per-work attribution string if defined outside owned catalog files; check all URLs, licenses, and pinned rights.
    assert.doesNotMatch(resource.sourceUrl, banned, `${resource.id}.sourceUrl`)
    assert.doesNotMatch(resource.sourceName, banned, `${resource.id}.sourceName`)
    assert.doesNotMatch(resource.rights, /GPL-3\.0-only|Memex\.Study|made by Memex/u, `${resource.id}.rights`)
    for (const asset of resource.assets) {
      if (asset.url) assert.doesNotMatch(asset.url, banned, `${resource.id}/${asset.id}.url`)
      if (asset.reviewedSource) {
        const bytes = await readFile(join(repository, ...asset.reviewedSource.split('/')))
        assert.equal(bytes.length, asset.bytes, `${resource.id}/${asset.id} reviewedSource bytes`)
        assert.equal(sha256(bytes), asset.sha256, `${resource.id}/${asset.id} reviewedSource sha256`)
      }
    }
  }

  for (const [workId, pin] of Object.entries(WORK_NAME_PINS)) {
    assert.match(pin.rights, /^Prepared by Minnex from the text/u, workId)
    assert.doesNotMatch(pin.rights, /Memex/u, workId)
  }

  for (const asset of KRANSEN_ASSETS) {
    assert.match(asset.url, /^https:\/\/github\.com\/minnexapp\/study-packs\/releases\/download\//u)
    assert.equal(asset.reviewedSource, 'reviewed-sources/produced-texts/kransen/kransen.txt')
  }

  for (const source of [...WORLD_ATLAS_SOURCES, ...ENVIRONMENT_SOURCES, ...SETTLEMENT_SOURCES]) {
    assert.doesNotMatch(source.sourceUrl ?? '', banned, `${source.id}.sourceUrl`)
    assert.doesNotMatch(source.licenseUrl ?? '', banned, `${source.id}.licenseUrl`)
  }

  assert.match(findResourceDefinition('world-map-art').rights, /AGPL-3\.0-or-later/)
  assert.match(findResourceDefinition('world-settlement-art').rights, /AGPL-3\.0-or-later/)
})

test('listResources exposes requiredDiskBytes, nonCommercial flags, and names counts for all pinned and reviewed works', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'minnex-catalog-meta-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const store = new ResourceStore(root)
  await store.initialize()
  const entries = await store.listResources()
  const byId = new Map(entries.map((entry) => [entry.resource.id, entry.resource]))

  // Every catalog entry exposes honest disk usage.
  for (const { resource } of entries) {
    assert.equal(typeof resource.requiredDiskBytes, 'number', resource.id)
    if (resource.delivery === 'live') {
      assert.equal(resource.requiredDiskBytes, 0, resource.id)
    } else {
      assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes, `${resource.id} requiredDiskBytes >= download`)
    }
  }

  // CC BY-NC packs carry nonCommercial: true; open commercial packs do not.
  const ncIds = entries.filter(({ resource }) => resource.nonCommercial === true).map(({ resource }) => resource.id).sort()
  assert.deepEqual(ncIds, ['ebible-swe', 'ebible-thakjv', 'world-map-art'])
  assert.equal(byId.has('environment-layers'), false, 'living-landscapes pack is removed from the catalog')
  for (const { resource } of entries) {
    const rightsAreNc = /non-?commercial|by-nc/iu.test(resource.rights)
    assert.equal(Boolean(resource.nonCommercial), rightsAreNc, `${resource.id} nonCommercial matches rights`)
  }

  // Hand-reviewed works expose reviewed people & places counts.
  for (const id of ['three-musketeers', 'heimskringla']) {
    const names = byId.get(id)?.names
    assert.equal(names?.status, 'reviewed', id)
    assert.ok(names.people > 0 && names.places > 0, id)
  }

  // All 59 pinned works expose non-empty names summaries (reviewed or found).
  for (const [workId, pin] of Object.entries(WORK_NAME_PINS)) {
    const resource = entries.find((entry) => entry.resource.validationSummary?.workId === workId && entry.resource.validationSummary?.editionId === pin.editionId)?.resource
    assert.ok(resource, `${workId} listed in store`)
    assert.ok(resource.names && resource.names.status !== 'none', `${workId} exposes names`)
    if (resource.names.status === 'found') {
      assert.deepEqual(resource.names, {
        status: 'found',
        people: pin.people,
        places: pin.places,
        events: pin.events,
        groups: pin.groups,
      }, workId)
    }
  }
})

test('catalog summaries are concise, factual descriptions without conversational filler', () => {
  const coreIds = [
    'web-updated', 'american-standard', 'odyssey-editions', 'edda-editions',
    'bible-evidence', 'odyssey-annotations', 'historical-map', 'world-history-atlas',
    'world-landmarks', 'world-settlements', 'world-map-art',
    'open-historical-map', 'wikidata-realms', 'lineage', 'ohm-offline', 'ohm-boundaries', 'world-settlement-art',
  ]
  const filler = /who[’']s who|where[’']s where|it works offline|some lines have gaps|under the wrong name/iu
  for (const id of coreIds) {
    const resource = findResourceDefinition(id)
    assert.ok(resource, id)
    assert.doesNotMatch(resource.summary, filler, `${id}: ${resource.summary}`)
    assert.ok(resource.summary.length <= 160, `${id} summary is concise (${resource.summary.length} chars)`)
  }
})
