// End-to-end verification of:
// - Starter pack parity (world-landmarks in releaseResourceCatalog & DEFAULT_ATLAS_PACK_IDS)
// - 3 trust tiers (official / publisher / local) in server/resource-packs.mjs
// - Dynamic CatalogRegistry (minnex.catalog/1 HTTPS feeds, SSRF/private-IP refusal, SHA-256 pins,
//   official-shadowing refusal, persistence, license acceptance tracking)
// - Self-describing minnex.study-corpus/1 + local book importer (.epub, .txt, .md, .html, .xml,
//   .usfm, .minnexpack, prebuilt folder) with preview, atomic import, LicenseRef-User-Personal
//   isolation outside packStoreRoot, restart persistence, Reading, Search, Notes/Anchors,
//   People/Places (minnex.work-names/4), and clean removal.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'

import { checkPackManifest, readStoreIndex } from '@tjalve/minnex-packs'

import {
  CATALOG_FEED_FORMAT,
  CatalogRegistry,
  assertSafeHttpsFeedUrl,
  isPublicIpAddress,
  validateCatalogFeed,
} from '../server/catalog/catalog-registry.mjs'
import { parseLocalBookUpload } from '../server/catalog/local-book-importer.mjs'
import { LocalPacksService } from '../server/catalog/local-packs-service.mjs'
import { unregisterDynamicCorpus, listDynamicCorpusEntries } from '../server/corpus/corpus-registry.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { STUDY_CHAPTERS_FORMAT, STUDY_CORPUS_FORMAT } from '../server/corpus/local-corpus-adapter.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import { LibraryStore } from '../server/library-store.mjs'
import { NotesStore } from '../server/notes/notes-store.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { USER_PERSONAL_SPDX, packLicense, packManifest } from '../server/resource-packs.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { DEFAULT_ATLAS_PACK_IDS, STARTER_COLLECTIONS, summarizeStarterCollection } from '../src/resources/settings-api.ts'
import { isLocalPack, isPublisherPack, matchesLibraryText, needsLicenseAcceptance } from '../src/screens/library-shelf.ts'

// --- Minimal standard ZIP builder (store/deflate) for authentic .epub & .minnexpack tests ---

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i]
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildZipBuffer(files) {
  const localChunks = []
  const centralChunks = []
  let offset = 0

  for (const { name, content, store = false } of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const method = store ? 0 : 8
    const compressed = store ? data : deflateRawSync(data)
    const checksum = crc32(data)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localChunks.push(localHeader, nameBytes, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBytes.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralChunks.push(centralHeader, nameBytes)
    offset += localHeader.length + nameBytes.length + compressed.length
  }

  const centralDir = Buffer.concat(centralChunks)
  const endRecord = Buffer.alloc(22)
  endRecord.writeUInt32LE(0x06054b50, 0)
  endRecord.writeUInt16LE(0, 4)
  endRecord.writeUInt16LE(0, 6)
  endRecord.writeUInt16LE(files.length, 8)
  endRecord.writeUInt16LE(files.length, 10)
  endRecord.writeUInt32LE(centralDir.length, 12)
  endRecord.writeUInt32LE(offset, 16)
  endRecord.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, centralDir, endRecord])
}

function buildTestEpub({ withNav = true } = {}) {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Letters from Bergen</dc:title>
    <dc:creator>Clara Lindholm</dc:creator>
    <dc:language>en</dc:language>
    <dc:subject>Norway--History--1814-1905--Fiction</dc:subject>
  </metadata>
  <manifest>
    ${withNav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ''}
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`

  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="ch1.xhtml">Chapter 1: Harbor Mist</a></li>
        <li><a href="ch2.xhtml">Chapter 2: The Timber Merchants</a></li>
        <li><a href="ch3.xhtml">Chapter 3: Autumn Crossing</a></li>
      </ol>
    </nav>
  </body>
</html>`

  const ch1 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1: Harbor Mist</title></head><body><h1>Chapter 1: Harbor Mist</h1><p>Morning fog drifted across Bryggen as the coastal packet anchored near Bergen.</p><p>Astrid carried her ledger along the wet cobbles before the fish market opened.</p></body></html>`
  const ch2 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 2: The Timber Merchants</title></head><body><h1>Chapter 2: The Timber Merchants</h1><p>At noon the merchants debated timber shipments bound for Antwerp and Leith.</p><p>Old Henrik sketched harbor soundings in pencil on the back of a bill of lading.</p></body></html>`
  const ch3 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 3: Autumn Crossing</title></head><body><h1>Chapter 3: Autumn Crossing</h1><p>By October the wind turned north and lanterns glowed above the fjord quay.</p></body></html>`

  const entries = [
    { name: 'mimetype', content: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', content: containerXml },
    { name: 'OEBPS/content.opf', content: opf },
    ...(withNav ? [{ name: 'OEBPS/nav.xhtml', content: nav }] : []),
    { name: 'OEBPS/ch1.xhtml', content: ch1 },
    { name: 'OEBPS/ch2.xhtml', content: ch2 },
    { name: 'OEBPS/ch3.xhtml', content: ch3 },
  ]
  return buildZipBuffer(entries)
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

async function scratchRoot(context, label = 'study-catalog-test-') {
  const root = await mkdtemp(join(tmpdir(), label))
  context.after(async () => {
    for (const entry of listDynamicCorpusEntries()) {
      unregisterDynamicCorpus(entry.id)
    }
    await rm(root, { recursive: true, force: true })
  })
  return root
}

// -----------------------------------------------------------------------------------------
// 1. Starter pack parity (world-landmarks)
// -----------------------------------------------------------------------------------------

test('world-landmarks and world-settlement-art are promoted into starter catalog and DEFAULT_ATLAS_PACK_IDS', () => {
  const landmarks = findResourceDefinition('world-landmarks')
  assert.ok(landmarks)
  assert.equal(landmarks.starter, true)
  const settlementArt = findResourceDefinition('world-settlement-art')
  assert.ok(settlementArt)
  assert.equal(settlementArt.starter, true)
  assert.equal(settlementArt.held, undefined)
  assert.ok(DEFAULT_ATLAS_PACK_IDS.includes('world-landmarks'))
  assert.ok(DEFAULT_ATLAS_PACK_IDS.includes('world-atlas-index'))
  assert.ok(DEFAULT_ATLAS_PACK_IDS.includes('world-settlement-art'))
  assert.equal(DEFAULT_ATLAS_PACK_IDS.length, 9)

  const recommended = STARTER_COLLECTIONS.find((collection) => collection.id === 'reader-and-atlas')
  assert.ok(recommended.resourceIds.includes('world-landmarks'))
  assert.ok(recommended.resourceIds.includes('world-settlement-art'))
  const entries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, delivery: resource.delivery ?? 'download' },
    state: { resourceId: resource.id, status: 'available', activeVersion: null, progress: null, failure: null, updateComparison: null },
  }))
  const summary = summarizeStarterCollection(recommended, entries)
  assert.ok(summary.entries.some((entry) => entry.resource.id === 'world-landmarks'))
  assert.ok(summary.entries.some((entry) => entry.resource.id === 'world-settlement-art'))
})

// -----------------------------------------------------------------------------------------
// 2. Three trust tiers in server/resource-packs.mjs
// -----------------------------------------------------------------------------------------

test('resource-packs supports official, publisher (with LicenseRef + required acceptance), and local tiers', () => {
  // Official tier
  const official = findResourceDefinition('world-landmarks')
  assert.equal(packLicense(official).spdx, 'CC0-1.0')
  assert.equal(packLicense(official).acceptance, 'none')

  // Publisher tier with LicenseRef and acceptance: required
  const publisherResource = {
    id: 'nordic-press-chronicle',
    title: 'Nordic Press Chronicle',
    kind: 'corpus',
    trustTier: 'publisher',
    sourceName: 'Nordic Press',
    sourceUrl: 'https://press.example.org/chronicle',
    attribution: 'Nordic Press (2026)',
    license: {
      spdx: 'LicenseRef-NordicPress-Reader',
      url: 'https://press.example.org/license',
      file: 'LICENSE.txt',
      commercial: 'restricted',
      limits: ['Personal study use only.'],
      acceptance: 'required',
    },
  }
  const pubLicense = packLicense(publisherResource)
  assert.equal(pubLicense.spdx, 'LicenseRef-NordicPress-Reader')
  assert.equal(pubLicense.acceptance, 'required')
  assert.equal(pubLicense.file, 'LICENSE.txt')
  assert.equal(pubLicense.commercial, 'restricted')

  const pubManifest = packManifest(publisherResource, '2026-12-30', [
    { name: 'corpus.json', url: 'https://press.example.org/corpus.json', bytes: 120, sha256: 'a'.repeat(64) },
    { name: 'LICENSE.txt', url: 'https://press.example.org/LICENSE.txt', bytes: 42, sha256: 'b'.repeat(64) },
  ])
  const checked = checkPackManifest(pubManifest)
  assert.equal(checked.origin, 'upstream')
  assert.equal(checked.license.acceptance, 'required')

  // Publisher tier rejects LicenseRef-User-Personal, unknown, and missing file on acceptance: required
  assert.throws(() => packLicense({
    ...publisherResource,
    license: { ...publisherResource.license, spdx: USER_PERSONAL_SPDX },
  }), /invalid publisher SPDX/iu)
  assert.throws(() => packLicense({
    ...publisherResource,
    license: { ...publisherResource.license, spdx: 'unknown' },
  }), /invalid publisher SPDX/iu)
  assert.throws(() => packLicense({
    ...publisherResource,
    license: { ...publisherResource.license, file: undefined },
  }), /license\.file/iu)

  // Local tier forces LicenseRef-User-Personal, commercial: restricted, origin: local
  const localManifest = packManifest(
    { id: 'local-private-notes', title: 'Private Notes', kind: 'corpus', trustTier: 'local' },
    '2026-12-30',
    [{ name: 'corpus.json', bytes: 99, sha256: 'c'.repeat(64) }],
  )
  assert.equal(localManifest.origin, 'local')
  assert.equal(localManifest.license.spdx, USER_PERSONAL_SPDX)
  assert.equal(localManifest.license.commercial, 'restricted')
  assert.equal(localManifest.license.acceptance, 'none')
})

// -----------------------------------------------------------------------------------------
// 3. CatalogRegistry SSRF rejection, validation, persistence, and publisher download flow
// -----------------------------------------------------------------------------------------

test('CatalogRegistry rejects non-HTTPS, private IPs, DNS SSRF, missing pins, and official shadowing', async (context) => {
  const root = await scratchRoot(context)

  assert.equal(isPublicIpAddress('93.184.216.34'), true)
  assert.equal(isPublicIpAddress('127.0.0.1'), false)
  assert.equal(isPublicIpAddress('10.0.0.5'), false)
  assert.equal(isPublicIpAddress('169.254.169.254'), false)
  assert.equal(isPublicIpAddress('192.168.1.10'), false)
  assert.equal(isPublicIpAddress('172.16.0.1'), false)
  assert.equal(isPublicIpAddress('::1'), false)
  assert.equal(isPublicIpAddress('fc00::1'), false)
  assert.equal(isPublicIpAddress('::ffff:127.0.0.1'), false)
  assert.equal(isPublicIpAddress('64:ff9b::10.0.0.1'), false)

  await assert.rejects(assertSafeHttpsFeedUrl('http://publisher.example.org/catalog.json'), /HTTPS/u)
  await assert.rejects(assertSafeHttpsFeedUrl('https://127.0.0.1/catalog.json'), /private|loopback/iu)
  await assert.rejects(assertSafeHttpsFeedUrl('https://localhost/catalog.json'), /localhost|private/iu)
  await assert.rejects(
    assertSafeHttpsFeedUrl('https://rebind.example.org/catalog.json', {
      lookupImplementation: async () => [{ address: '169.254.169.254', family: 4 }],
    }),
    /private|non-public/iu,
  )

  const officialIds = new Set(releaseResourceCatalog.map((r) => r.id))
  // Official shadowing refused
  assert.throws(() => validateCatalogFeed({
    format: CATALOG_FEED_FORMAT,
    id: 'bad-feed',
    title: 'Bad Feed',
    resources: [{
      id: 'odyssey-editions',
      title: 'Shadowed Odyssey',
      summary: 'Attempt to shadow official resource.',
      kind: 'corpus',
      version: '1.0',
      license: { spdx: 'CC0-1.0', commercial: 'allowed', acceptance: 'none', url: 'https://example.org/lic' },
      assets: [{ id: 'a', name: 'a.json', url: 'https://example.org/a.json', bytes: 10, sha256: 'a'.repeat(64) }],
    }],
  }, { officialIds, feedUrl: 'https://example.org/catalog.json' }), /conflicts with a built-in official/iu)

  // Missing SHA-256 asset pin refused
  assert.throws(() => validateCatalogFeed({
    format: CATALOG_FEED_FORMAT,
    id: 'unpinned-feed',
    title: 'Unpinned Feed',
    resources: [{
      id: 'pub-book-unpinned',
      title: 'Unpinned Book',
      summary: 'Missing hash.',
      kind: 'corpus',
      version: '1.0',
      license: { spdx: 'CC-BY-4.0', commercial: 'allowed', acceptance: 'none', url: 'https://example.org/lic' },
      assets: [{ id: 'a', name: 'a.json', url: 'https://example.org/a.json', bytes: 10 }],
    }],
  }, { officialIds, feedUrl: 'https://example.org/catalog.json' }), /SHA-256/u)

  // Redirect to private host blocked during addSource
  const registry = new CatalogRegistry({
    studyHome: root,
    lookupImplementation: async (host) => (
      host === 'internal.example.org'
        ? [{ address: '10.1.2.3', family: 4 }]
        : [{ address: '93.184.216.34', family: 4 }]
    ),
    fetchImplementation: async (url) => {
      if (url === 'https://redirect.example.org/catalog.json') {
        return new Response(null, { status: 302, headers: { location: 'https://internal.example.org/secret.json' } })
      }
      throw new Error(`Unexpected fetch ${url}`)
    },
  })
  await registry.initialize()
  await assert.rejects(registry.addSource('https://redirect.example.org/catalog.json'), /private|non-public/iu)
  await assert.rejects(registry.removeSource('official'), /cannot be removed/iu)
})

test('CatalogRegistry persists HTTPS publisher feed, enforces required license acceptance, and downloads verified corpus pack', async (context) => {
  const root = await scratchRoot(context)
  const studyHome = join(root, 'study-home')
  const resourceCache = join(root, 'resources')
  const packStoreRoot = join(root, 'shared-packs')

  const editionDoc = {
    format: STUDY_CHAPTERS_FORMAT,
    workId: 'acme-voyage',
    editionId: 'acme-voyage-en',
    title: 'The Acme Voyage',
    author: 'J. Verner',
    language: 'eng',
    setting: { startYear: 1872, endYear: 1873 },
    books: [
      {
        slug: 'c1',
        title: 'Chapter 1: Departure from Suez',
        units: [
          { unit: '1', text: 'The steamship cleared the canal at dawn with eighty days on the ledger.' },
        ],
      },
    ],
  }
  const corpusDoc = {
    format: STUDY_CORPUS_FORMAT,
    worldId: 'earth',
    workId: 'acme-voyage',
    title: 'The Acme Voyage',
    author: 'J. Verner',
    language: 'eng',
    languageName: 'English',
    category: 'travels-and-expeditions',
    setting: { startYear: 1872, endYear: 1873 },
    editions: [
      { id: 'acme-voyage-en', label: 'Acme Publisher Edition', language: 'eng', assetId: 'edition-main', file: 'edition-main.json' },
    ],
  }
  const licenseText = 'Acme Press Reader License v1: Personal offline reading permitted on your own devices.'
  const corpusBytes = Buffer.from(JSON.stringify(corpusDoc), 'utf8')
  const editionBytes = Buffer.from(JSON.stringify(editionDoc), 'utf8')
  const licenseBytes = Buffer.from(licenseText, 'utf8')

  const feedPayload = {
    format: CATALOG_FEED_FORMAT,
    id: 'acme-press',
    title: 'Acme Historical Press',
    publisher: 'Acme Press',
    homepage: 'https://press.example.org/',
    updatedAt: '2026-12-30T10:00:00Z',
    resources: [
      {
        id: 'acme-voyage',
        title: 'The Acme Voyage',
        summary: 'A publisher-hosted edition with required license acceptance.',
        kind: 'corpus',
        worldId: 'earth',
        category: 'travels-and-expeditions',
        language: 'eng',
        languageName: 'English',
        version: '2026.1',
        sourceName: 'Acme Press',
        sourceUrl: 'https://press.example.org/voyage',
        attribution: 'Acme Press (2026).',
        license: {
          spdx: 'LicenseRef-Acme-Reader',
          url: 'https://press.example.org/license',
          file: 'LICENSE.txt',
          text: licenseText,
          commercial: 'restricted',
          limits: ['Personal offline study only.'],
          acceptance: 'required',
        },
        corpusManifest: corpusDoc,
        assets: [
          { id: 'corpus', name: 'corpus.json', url: 'https://press.example.org/files/corpus.json', bytes: corpusBytes.length, sha256: sha256(corpusBytes) },
          { id: 'edition-main', name: 'edition-main.json', url: 'https://press.example.org/files/edition-main.json', bytes: editionBytes.length, sha256: sha256(editionBytes) },
          { id: 'license', name: 'LICENSE.txt', url: 'https://press.example.org/files/LICENSE.txt', bytes: licenseBytes.length, sha256: sha256(licenseBytes) },
        ],
      },
    ],
  }

  const fakeFetch = async (url) => {
    if (url === 'https://press.example.org/catalog.json') {
      return new Response(JSON.stringify(feedPayload), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url === 'https://press.example.org/files/corpus.json') {
      return new Response(corpusBytes, { status: 200, headers: { 'content-length': String(corpusBytes.length) } })
    }
    if (url === 'https://press.example.org/files/edition-main.json') {
      return new Response(editionBytes, { status: 200, headers: { 'content-length': String(editionBytes.length) } })
    }
    if (url === 'https://press.example.org/files/LICENSE.txt') {
      return new Response(licenseBytes, { status: 200, headers: { 'content-length': String(licenseBytes.length) } })
    }
    return new Response('Not Found', { status: 404 })
  }

  const registry = new CatalogRegistry({ studyHome, fetchImplementation: fakeFetch })
  await registry.initialize()
  const added = await registry.addSource('https://press.example.org/catalog.json')
  assert.equal(added.id, 'acme-press')
  assert.equal(added.resourceCount, 1)

  const store = new ResourceStore(resourceCache, { catalogRegistry: registry, packStoreRoot, fetchImplementation: fakeFetch })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })

  const beforeAccept = await store.getResource('acme-voyage')
  assert.equal(beforeAccept.resource.trustTier, 'publisher')
  assert.equal(beforeAccept.resource.license.acceptance, 'required')
  assert.equal(beforeAccept.resource.license.accepted, false)
  assert.equal(needsLicenseAcceptance(beforeAccept.resource), true)

  // Refused before license acceptance
  await assert.rejects(store.start('acme-voyage'), (error) => error?.resourceFailure?.code === 'license-acceptance-required')

  // Accept license, persist, download, and read!
  await registry.acceptLicense({ resourceId: 'acme-voyage' })
  assert.equal(registry.isLicenseAccepted(registry.findResource('acme-voyage')), true)
  await store.start('acme-voyage')
  // Wait for queued background download job to finish
  const job = store.jobs.get('acme-voyage')
  if (job) await job

  const installed = await store.getResource('acme-voyage')
  assert.equal(installed.state.status, 'installed')
  assert.equal(installed.resource.license.accepted, true)

  // Read via CorpusService!
  const corpusService = new CorpusService(store)
  const toc = await corpusService.tableOfContents('acme-voyage', 'acme-voyage-en')
  assert.equal(toc.books.length, 1)
  assert.equal(toc.books[0].title, 'Chapter 1: Departure from Suez')
  const passage = await corpusService.passage('acme-voyage', ['acme-voyage-en'], toc.books[0].readingAddress)
  assert.match(passage.editions[0].units[0].text, /steamship cleared the canal/u)

  // Persists offline across restart!
  const reloadedRegistry = new CatalogRegistry({
    studyHome,
    fetchImplementation: async () => { throw new Error('Offline') },
  })
  await reloadedRegistry.initialize()
  assert.equal(reloadedRegistry.listSources().length, 2)
  assert.equal(reloadedRegistry.isLicenseAccepted(reloadedRegistry.findResource('acme-voyage')), true)
})

// -----------------------------------------------------------------------------------------
// 4. Local book importer: EPUB (with & without nav), TXT, MD, HTML, XML, USFM, .minnexpack
// -----------------------------------------------------------------------------------------

test('local-book-importer parses EPUB, Gutenberg TXT, Markdown, HTML, TEI XML, USFM, and .minnexpack cleanly', () => {
  // EPUB with nav + OPF dc:subject setting detection
  const epubPreview = parseLocalBookUpload({ filename: 'letters-from-bergen.epub', bytes: buildTestEpub({ withNav: true }) })
  assert.equal(epubPreview.sourceFormat, 'epub')
  assert.equal(epubPreview.title, 'Letters from Bergen')
  assert.equal(epubPreview.author, 'Clara Lindholm')
  assert.equal(epubPreview.language, 'eng')
  assert.deepEqual(epubPreview.setting, { startYear: 1814, endYear: 1905 })
  assert.equal(epubPreview.chapters.length, 3)
  assert.equal(epubPreview.totals.units, 5)

  // EPUB without nav/NCX (spine fallback)
  const epubNoNav = parseLocalBookUpload({ filename: 'spine-only.epub', bytes: buildTestEpub({ withNav: false }) })
  assert.equal(epubNoNav.chapters.length, 3)

  // Project Gutenberg TXT with boilerplate & paratext skipping
  const gutenbergTxt = `Title: The Northern Chronicle
Author: Olav Strand
Language: English

*** START OF THE PROJECT GUTENBERG EBOOK THE NORTHERN CHRONICLE ***

TABLE OF CONTENTS

Chapter I - Arrival
Chapter II - Winter

TRANSCRIBER'S NOTE

Obvious typographical errors have been silently corrected.

CHAPTER I
The Arrival at Nidaros

The longship rounded Agdenes before dusk.

Snow lay low on the ridge above the harbor.

CHAPTER II
The First Winter

Fires burned in the hall through December.

*** END OF THE PROJECT GUTENBERG EBOOK THE NORTHERN CHRONICLE ***`
  const txtPreview = parseLocalBookUpload({ filename: 'chronicle.txt', bytes: Buffer.from(gutenbergTxt, 'utf8') })
  assert.equal(txtPreview.title, 'The Northern Chronicle')
  assert.equal(txtPreview.author, 'Olav Strand')
  assert.equal(txtPreview.chapters.length, 2)
  assert.equal(txtPreview.chapters[0].unitsCount, 2)
  assert.equal(txtPreview.chapters[1].unitsCount, 1)

  // Markdown with YAML frontmatter
  const markdownDoc = `---
title: Journals of the Ice Shelf
author: Astrid Solberg
language: nob
worldId: earth
startYear: 1911
endYear: 1912
---

# Journals of the Ice Shelf

## Chapter 1: Framheim

We unloaded the sledges on **calm sea ice** near the [Bay of Whales](https://example.org).

## Chapter 2: The Plateau

The compass needle settled while wind scoured the snowdrifts.
`
  const mdPreview = parseLocalBookUpload({ filename: 'journals.md', bytes: Buffer.from(markdownDoc, 'utf8') })
  assert.equal(mdPreview.title, 'Journals of the Ice Shelf')
  assert.equal(mdPreview.author, 'Astrid Solberg')
  assert.equal(mdPreview.language, 'nob')
  assert.deepEqual(mdPreview.setting, { startYear: 1911, endYear: 1912 })
  assert.equal(mdPreview.chapters.length, 2)
  assert.match(mdPreview.books[0].units[0].text, /calm sea ice near the Bay of Whales/u)

  // HTML
  const htmlDoc = `<html lang="en"><head><title>Harbor Almanac</title><meta name="author" content="S. Holm"/></head><body><h2>Chapter 1</h2><p>High tide arrived at six.</p><h2>Chapter 2</h2><p>Fog lifted at noon.</p></body></html>`
  const htmlPreview = parseLocalBookUpload({ filename: 'almanac.html', bytes: Buffer.from(htmlDoc, 'utf8') })
  assert.equal(htmlPreview.title, 'Harbor Almanac')
  assert.equal(htmlPreview.author, 'S. Holm')
  assert.equal(htmlPreview.chapters.length, 2)

  // TEI XML
  const teiDoc = `<?xml version="1.0"?><TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>Fragmenta Borealia</title><author>M. Lund</author></titleStmt></fileDesc></teiHeader><text xml:lang="lat"><body><div type="chapter"><head>Caput I</head><p>Navis ex portu solvit.</p></div></body></text></TEI>`
  const xmlPreview = parseLocalBookUpload({ filename: 'fragmenta.xml', bytes: Buffer.from(teiDoc, 'utf8') })
  assert.equal(xmlPreview.title, 'Fragmenta Borealia')
  assert.equal(xmlPreview.language, 'lat')
  assert.equal(xmlPreview.chapters.length, 1)

  // USFM
  const usfmDoc = '\\id JON\n\\mt1 Jonah\n\\c 1\n\\p\n\\v 1 Now the word came to Jonah.\n\\v 2 Arise, go to Nineveh.\n'
  const usfmPreview = parseLocalBookUpload({ filename: 'jonah.usfm', bytes: Buffer.from(usfmDoc, 'utf8') })
  assert.equal(usfmPreview.sourceFormat, 'usfm')
  assert.equal(usfmPreview.chapters.length, 1)
  assert.equal(usfmPreview.chapters[0].unitsCount, 2)

  // ZIP-slip rejection in .minnexpack
  const badZip = buildZipBuffer([{ name: '../escape.json', content: '{}' }])
  assert.throws(() => parseLocalBookUpload({ filename: 'evil.minnexpack', bytes: badZip }), /unsafe path/iu)
})

// -----------------------------------------------------------------------------------------
// 5. Full vertical local-pack lifecycle: import, isolation, Reading, Search, Notes,
//    People/Places (names.json v4), restart persistence, and clean removal
// -----------------------------------------------------------------------------------------

test('local-pack import isolates LicenseRef-User-Personal, indexes Reading/Search/Notes/People/Places, survives restart, and removes cleanly', async (context) => {
  const root = await scratchRoot(context)
  const studyHome = join(root, 'study-home')
  const localPacksDir = join(studyHome, 'local-packs')
  const resourceCache = join(root, 'cache-resources')
  const packStoreRoot = join(root, 'shared-packs')
  const libraryDir = join(studyHome, 'library')

  // Build a .minnexpack archive carrying corpus.json + chapters + minnex.work-names/4!
  const chaptersDoc = {
    format: STUDY_CHAPTERS_FORMAT,
    workId: 'bergen-ledger',
    editionId: 'bergen-ledger-main',
    title: 'The Bergen Ledger',
    author: 'Clara Lindholm',
    language: 'eng',
    setting: { startYear: 1850, endYear: 1852 },
    books: [
      {
        slug: 'c1',
        title: 'Chapter 1: The Wharf',
        units: [
          { unit: '1', text: 'Astrid met Henrik at the Bergen wharf before sunrise.' },
          { unit: '2', text: 'They loaded cedar barrels bound for Antwerp.' },
        ],
      },
      {
        slug: 'c2',
        title: 'Chapter 2: The Crossing',
        units: [
          { unit: '1', text: 'Henrik charted the North Sea route past Bergen.' },
        ],
      },
    ],
  }
  const corpusDoc = {
    format: STUDY_CORPUS_FORMAT,
    worldId: 'earth',
    workId: 'bergen-ledger',
    title: 'The Bergen Ledger',
    author: 'Clara Lindholm',
    language: 'eng',
    languageName: 'English',
    category: 'historical-novels',
    setting: { startYear: 1850, endYear: 1852 },
    editions: [
      { id: 'bergen-ledger-main', label: 'Personal Edition', language: 'eng', assetId: 'edition-main', file: 'edition-main.json' },
    ],
    namesAsset: 'names.json',
  }
  const namesV4Doc = {
    format: 'minnex.work-names/4',
    workId: 'bergen-ledger',
    editionId: 'bergen-ledger-main',
    data: [
      { id: 'wikidata', version: '2026-12', rights: 'CC0 1.0', attribution: 'Wikidata', url: 'https://www.wikidata.org/' },
    ],
    people: [
      { key: 'astrid', label: 'Astrid', kind: 'person', matchNames: ['Astrid'], confidence: 'high', identity: { id: 'work:bergen-ledger:person:astrid' } },
      { key: 'henrik', label: 'Henrik', kind: 'person', matchNames: ['Henrik'], confidence: 'high', identity: { id: 'work:bergen-ledger:person:henrik' } },
    ],
    places: [
      {
        key: 'bergen',
        label: 'Bergen',
        kind: 'place',
        matchNames: ['Bergen'],
        confidence: 'high',
        identity: { id: 'wikidata:Q26793' },
        point: { x: 5.3221, y: 60.3913, featureId: 'Q26793', source: 'wikidata' },
        spatialRole: 'site',
      },
    ],
    events: [],
    groups: [],
  }

  // Zero-excerpt enforcement on names.json v4
  const badNamesZip = buildZipBuffer([
    { name: 'corpus.json', content: JSON.stringify(corpusDoc) },
    { name: 'edition-main.json', content: JSON.stringify(chaptersDoc) },
    { name: 'names.json', content: JSON.stringify({ ...namesV4Doc, people: [{ ...namesV4Doc.people[0], excerpt: 'forbidden prose' }] }) },
  ])
  assert.throws(() => parseLocalBookUpload({ filename: 'bad.minnexpack', bytes: badNamesZip }), /prose text/iu)

  const packArchive = buildZipBuffer([
    { name: 'corpus.json', content: JSON.stringify(corpusDoc) },
    { name: 'edition-main.json', content: JSON.stringify(chaptersDoc) },
    { name: 'names.json', content: JSON.stringify(namesV4Doc) },
  ])

  const registry = new CatalogRegistry({ studyHome, localPacksDir })
  await registry.initialize()
  const store = new ResourceStore(resourceCache, { catalogRegistry: registry, packStoreRoot })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  const graphService = new GraphService(store)
  const corpusService = new CorpusService(store, graphService.corpusReadingLookups())
  const atlasService = new AtlasService(store)
  const libraryStore = new LibraryStore(libraryDir)
  await libraryStore.initialize()
  const notesStore = new NotesStore(libraryStore, corpusService)
  await notesStore.initialize()
  const searchService = new SearchService(corpusService, libraryStore, notesStore, graphService)

  const localPacks = new LocalPacksService({
    localPacksDir,
    catalogRegistry: registry,
    onPackActivated: async (resource) => {
      graphService.markResourceDirty(resource.id)
      atlasService.markResourceDirty(resource.id)
      searchService.markEntitiesDirty()
      await graphService.prepareResource(resource.id)
      await searchService.refreshInstalledCorpora()
    },
    onPackRemoved: async (resource) => {
      corpusService.clearResourceCache(resource.id)
      graphService.markResourceDirty(resource.id)
      atlasService.markResourceDirty(resource.id)
      searchService.markEntitiesDirty()
      await searchService.refreshInstalledCorpora()
    },
  })
  store.setLocalRemoveHandler((id) => localPacks.remove(id))

  // Preview leaves local-packs untouched
  const preview = localPacks.preview({ filename: 'bergen-ledger.minnexpack', bytes: packArchive })
  assert.equal(preview.title, 'The Bergen Ledger')
  assert.equal(preview.chapters.length, 2)
  assert.equal(preview.hasNames, true)
  assert.equal(preview.namesCounts.people, 2)
  assert.equal(preview.namesCounts.places, 1)
  await assert.rejects(access(join(localPacksDir, preview.suggestedId)), { code: 'ENOENT' })

  // Commit import
  const imported = await localPacks.importUpload({
    filename: 'bergen-ledger.minnexpack',
    bytes: packArchive,
    metadata: { title: 'The Bergen Ledger', author: 'Clara Lindholm', category: 'historical-novels' },
  })
  const packId = imported.corpusId
  assert.match(packId, /^local-bergen-ledger/u)

  // Isolation check: stored strictly in <studyHome>/local-packs/<id>/, NEVER in shared packStoreRoot!
  const localPackManifest = JSON.parse(await readFile(join(localPacksDir, packId, 'minnex.pack.json'), 'utf8'))
  assert.equal(localPackManifest.origin, 'local')
  assert.equal(localPackManifest.license.spdx, USER_PERSONAL_SPDX)
  assert.equal(localPackManifest.license.commercial, 'restricted')
  const sharedIndex = await readStoreIndex(packStoreRoot).catch(() => ({ packs: {} }))
  assert.equal(sharedIndex.packs?.[packId], undefined, 'local packs must never enter the shared pack store')

  // Resource entry carries Local trust tier & personal license
  const resourceEntry = await store.getResource(packId)
  assert.equal(isLocalPack(resourceEntry.resource), true)
  assert.equal(isPublisherPack(resourceEntry.resource), false)
  assert.equal(matchesLibraryText(resourceEntry, 'local'), true)
  assert.equal(resourceEntry.state.status, 'installed')

  // Reading & TOC
  const toc = await corpusService.tableOfContents(packId, imported.editionId)
  assert.equal(toc.books.length, 2)
  const ch1 = await corpusService.passage(packId, [imported.editionId], toc.books[0].readingAddress)
  assert.equal(ch1.editions[0].units.length, 2)
  assert.match(ch1.editions[0].units[0].text, /Bergen wharf/u)
  assert.ok(ch1.editions[0].units[0].entities.some((span) => span.label === 'Bergen'))

  // Full-text Search finds imported local book!
  const searchResults = await searchService.search({ q: 'cedar barrels' })
  assert.ok(searchResults.results.some((hit) => hit.corpusId === packId), 'Full-text search should match imported local book')

  // Notes / Highlights anchor against local corpus!
  const highlighters = await notesStore.listHighlighters()
  assert.ok(highlighters.length > 0)
  const firstUnitAddress = ch1.editions[0].units[0].address
  const highlight = await notesStore.createHighlight({
    highlighterId: highlighters[0].id,
    corpusId: packId,
    editionId: imported.editionId,
    start: { address: firstUnitAddress, codePointOffset: 0 },
    end: { address: firstUnitAddress, codePointOffset: 6 },
  })
  assert.equal(highlight.corpusId, packId)
  assert.equal(highlight.workId, packId)
  assert.equal(highlight.quote.exact, 'Astrid')

  // Prebuilt local pack folder import works cleanly too
  const sourceFolder = join(root, 'prebuilt-folder')
  await mkdir(sourceFolder, { recursive: true })
  await writeFile(join(sourceFolder, 'corpus.json'), JSON.stringify({ ...corpusDoc, workId: 'folder-edition', title: 'Folder Chronicle', namesAsset: undefined }))
  await writeFile(join(sourceFolder, 'edition-main.json'), JSON.stringify({ ...chaptersDoc, workId: 'folder-edition', title: 'Folder Chronicle' }))
  const folderImported = await localPacks.importFolder(sourceFolder)
  assert.match(folderImported.corpusId, /^local-folder-edition/u)
  assert.ok(registry.findResource(folderImported.corpusId))
  await localPacks.remove(folderImported.corpusId)
  assert.equal(registry.findResource(folderImported.corpusId), undefined)

  // People & Places (Graph + Atlas)
  const graph = await graphService.corpusGraph(packId)
  assert.equal(graph.nodes.length, 3)
  const bergenNode = graph.nodes.find((node) => node.label === 'Bergen')
  assert.ok(bergenNode)
  const placesAt = await atlasService.placesForReference(packId, ch1.editions[0].units[0].address)
  assert.equal(placesAt.length, 1)
  assert.equal(placesAt[0].label, 'Bergen')
  const placesForNode = await atlasService.placesForEntity(bergenNode.id)
  assert.equal(placesForNode.length, 1)

  // --- Simulated server restart: fresh services auto-discover local pack cleanly! ---
  unregisterDynamicCorpus(packId)
  const restartedRegistry = new CatalogRegistry({ studyHome, localPacksDir })
  await restartedRegistry.initialize()
  assert.ok(restartedRegistry.findResource(packId), 'local pack must auto-discover on restart')

  const restartedStore = new ResourceStore(resourceCache, { catalogRegistry: restartedRegistry, packStoreRoot })
  await restartedStore.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  const restartedGraph = new GraphService(restartedStore)
  const restartedCorpus = new CorpusService(restartedStore, restartedGraph.corpusReadingLookups())
  const restartedSearch = new SearchService(restartedCorpus, libraryStore, notesStore, restartedGraph)

  const restartedPassage = await restartedCorpus.passage(packId, [imported.editionId], toc.books[1].readingAddress)
  assert.match(restartedPassage.editions[0].units[0].text, /North Sea route/u)
  const restartedHits = await restartedSearch.search({ q: 'North Sea route' })
  assert.ok(restartedHits.results.some((hit) => hit.corpusId === packId))

  // Clean removal via LocalPacksService / ResourceStore
  const restartedLocalPacks = new LocalPacksService({
    localPacksDir,
    catalogRegistry: restartedRegistry,
    onPackRemoved: async (resource) => {
      restartedCorpus.clearResourceCache(resource.id)
      restartedGraph.markResourceDirty(resource.id)
      await restartedSearch.refreshInstalledCorpora()
    },
  })
  restartedStore.setLocalRemoveHandler((id) => restartedLocalPacks.remove(id))
  const removed = await restartedStore.remove(packId, { confirmDependencies: true })
  assert.equal(removed.blocked, false)
  assert.equal(restartedRegistry.findResource(packId), undefined)
  await assert.rejects(access(join(localPacksDir, packId)), { code: 'ENOENT' })
  const afterRemoveHits = await restartedSearch.search({ q: 'North Sea route' })
  assert.equal(afterRemoveHits.results.some((hit) => hit.corpusId === packId), false)
})

test('ResourceLibraryWorkspace wires Add local book or pack, Catalog sources, Local badge, and Open in Reading controls', async () => {
  const source = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(source, /Add local book or pack/)
  assert.match(source, /Catalog sources/)
  assert.match(source, /Add to library/)
  assert.match(source, /Open in Reading/)
  assert.match(source, /LicenseRef-User-Personal/)
  assert.match(source, /LocalBookImportModal/)
  assert.match(source, /CatalogSourcesModal/)
  assert.match(source, /LicenseAcceptanceModal/)
  assert.match(source, /Accept & download/)
})
