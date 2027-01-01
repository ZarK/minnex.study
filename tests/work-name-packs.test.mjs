// A book's names pack as an asset of its corpus resource: pinned in the catalog with its counts, rights and
// licence, fetched like any download and taken from the reviewed copy while its public host does not answer,
// proven against the text before activation, and read with the installed edition. The texts are the
// public-domain excerpts in tests/fixtures; the packs are the reviewed packs in reviewed-sources/work-names.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { chapteredProseStructure, parseChapteredEdition } from '../server/corpus/chaptered-prose.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { HISTORICAL_LITERATURE_WORKS, historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { NAME_PACK_LISTS, NOT_MEASURED, unprintedForms } from '../server/corpus/work-names.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { packLicense, packManifest } from '../server/resource-packs.mjs'
import { WORK_NAME_PINS } from '../server/corpus/work-name-pins.mjs'
import { pinOf as pinFile } from '../scripts/data/pin-work-names.mjs'
import { ResourceStore, classifyInstalledAssetContract, installedVerificationResource } from '../server/resource-store.mjs'
import { checkForUpdatesOnce } from '../server/resource-update-check.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'

const repository = fileURLToPath(new URL('..', import.meta.url))
const reviewedFolder = join(repository, 'reviewed-sources', 'work-names')
const reviewedBytes = (workId) => readFileSync(join(reviewedFolder, `${workId}.names.json`))
const reviewedPack = (workId) => JSON.parse(reviewedBytes(workId).toString('utf8'))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const corpusResources = releaseResourceCatalog.filter((resource) => resource.validator?.kind === 'chaptered-prose')

test('every reviewed pack is an asset of its book\'s resource, pinned by size, checksum and counts', () => {
  const packs = readdirSync(reviewedFolder).filter((name) => name.endsWith('.names.json'))
  // The packs are the ones the pins list: no fixed count, the folder and the pins say the same.
  assert.ok(packs.length > 0)
  assert.deepEqual(packs.map((name) => name.replace(/\.names\.json$/u, '')).sort(), Object.keys(WORK_NAME_PINS).sort())
  for (const file of packs) {
    const bytes = readFileSync(join(reviewedFolder, file))
    const pack = JSON.parse(bytes.toString('utf8'))
    const resource = corpusResources.find((candidate) => candidate.validator.workId === pack.workId)
    assert.ok(resource, pack.workId)
    assert.equal(resource.validator.editionId, pack.editionId, pack.workId)
    const asset = resource.assets.find((candidate) => candidate.id === 'names')
    assert.equal(asset.kind, 'download')
    assert.equal(asset.name, `${pack.workId}.names.json`)
    assert.match(asset.url, new RegExp(`^https://github\\.com/minnexapp/study-packs/releases/download/names-\\d{4}-\\d{2}-\\d{2}/${pack.workId}\\.names\\.json$`, 'u'))
    assert.equal(asset.reviewedSource, `reviewed-sources/work-names/${file}`)
    assert.equal(asset.bytes, bytes.length, pack.workId)
    assert.equal(asset.sha256, sha256(bytes), pack.workId)
    assert.deepEqual(resource.validator.names, {
      bytes: bytes.length,
      sha256: sha256(bytes),
      ...Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, pack[list].length])),
    })
    // The download size and the disk the Library asks for include the pack.
    assert.equal(resource.estimatedDownloadBytes, resource.assets.reduce((total, candidate) => total + candidate.bytes, 0), pack.workId)
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes, pack.workId)
    assert.match(resource.publishedVersion, /, names \d{4}-\d{2}-\d{2}$/u)
  }
  // A book without a pack carries no names asset and pins no names.
  for (const resource of corpusResources.filter((candidate) => !packs.includes(`${candidate.validator.workId}.names.json`))) {
    assert.ok(!resource.assets.some((asset) => asset.id === 'names'), resource.id)
    assert.equal(resource.validator.names, undefined, resource.id)
  }
})

test('a resource with a pack states the pack\'s rights and credits, and its licence names every source', () => {
  for (const resource of corpusResources.filter((candidate) => candidate.validator.names)) {
    const pack = reviewedPack(resource.validator.workId)
    assert.match(resource.rights, /Prepared by Minnex from the text and holds no text of the book/u)
    const license = packLicense(resource)
    const manifest = packManifest(resource, resource.publishedVersion, resource.assets.map((asset) => ({ name: asset.name, bytes: asset.bytes, sha256: asset.sha256 ?? '0'.repeat(64) })))
    assert.equal(manifest.license.spdx, license.spdx)
    assert.ok(manifest.files.some((file) => file.path === `${pack.workId}.names.json`))
    for (const source of pack.data) assert.ok(resource.attribution.includes(source.attribution), `${resource.id} credits ${source.id}`)
    const expected = { 'CC BY 4.0': 'CC-BY-4.0', 'CC0 1.0': 'CC0-1.0', 'Public domain': 'LicenseRef-Public-Domain' }
    for (const source of pack.data) assert.ok(license.spdx.split(' AND ').includes(expected[source.rights]), `${resource.id} licence names ${source.rights}`)
  }
  // A pack that places cities by Reba et al. (a small converted pack of War and Peace, in tests/fixtures/work-names):
  // the CC BY 4.0 credit and licence go with it into the resource's rights, credit and licence.
  const pin = pinFile(join(repository, 'tests', 'fixtures', 'work-names', 'war-and-peace-converted.names.json'))
  const base = findResourceDefinition('war-and-peace')
  const warAndPeace = { ...base, rights: `${base.rights} ${pin.rights}`, attribution: `${base.attribution} ${pin.attribution}`, assets: [...base.assets, { id: 'names', license: pin.license }] }
  assert.match(warAndPeace.attribution, /Reba, M\., Reitsma, F\. and Seto, K\. C\. \(2016\)/u)
  assert.match(warAndPeace.rights, /Reba, Reitsma and Seto \(2016\) \(CC BY 4\.0\)/u)
  assert.ok(packLicense(warAndPeace).spdx.includes('CC-BY-4.0'))
  // Mhudi's rebuilt pack identifies and locates through Wikidata only: it credits Wikidata and adds CC0.
  const mhudi = findResourceDefinition('mhudi')
  assert.deepEqual(reviewedPack('mhudi').data.map((source) => source.id), ['wikidata'])
  assert.equal(packLicense(mhudi).spdx, 'LicenseRef-Public-Domain AND CC0-1.0')
  assert.match(mhudi.attribution, /Wikidata/u)
})

test('the packs are no longer bundled with the server, and the notices credit Reba et al.', () => {
  assert.equal(existsSync(join(repository, 'server', 'corpus', 'work-names')), false)
  const notices = readFileSync(join(repository, 'THIRD-PARTY-NOTICES.md'), 'utf8')
  assert.match(notices, /Reba, M\., Reitsma, F\. and Seto, K\. C\. \(2016\)/u)
  assert.match(notices, /CC BY 4\.0/u)
})

// --- validation before activation, on the Noli me tangere excerpt ---------------------------------

const noliEdition = historicalLiteratureEdition('noli-me-tangere', 'derbyshire-social-cancer')
const noliFiles = new Map([['text', readFileSync(new URL('./fixtures/noli-me-tangere/excerpt.txt', import.meta.url))]])
const noliParsed = parseChapteredEdition(noliEdition, noliFiles)
const noliStructure = chapteredProseStructure(noliParsed)
// The excerpt is a shorter book than the catalog pins, so it is proven against its own structure.
const excerptEdition = { ...noliEdition, spinePaths: noliStructure.books }
const excerptValidator = (names) => ({
  kind: 'chaptered-prose',
  workId: 'noli-me-tangere',
  editionId: 'derbyshire-social-cancer',
  books: noliStructure.books.length,
  firstBook: noliStructure.books[0],
  lastBook: noliStructure.books.at(-1),
  units: noliStructure.units,
  words: noliStructure.words,
  footnotes: noliStructure.footnotes,
  samples: [],
  ...(names ? { names } : {}),
})
const pinOf = (bytes, pack) => ({ bytes: bytes.length, sha256: sha256(bytes), ...Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, pack[list].length])) })

// The reviewed pack as it would be for the excerpt: only the entries whose every form the excerpt prints.
function excerptPack() {
  const pack = reviewedPack('noli-me-tangere')
  const missing = new Set(unprintedForms(pack, noliParsed.books).map((entry) => entry.key))
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    pack[list] = pack[list].filter((entry) => !missing.has(entry.key))
    pack.counts[list] = pack[list].length
  }
  if (Array.isArray(pack.relations)) {
    const personKeys = new Set(pack.people.map((entry) => entry.key))
    const placeKeys = new Set(pack.places.map((entry) => entry.key))
    pack.relations = pack.relations.filter((rel) => personKeys.has(rel.person) && placeKeys.has(rel.place))
    pack.counts.relations = pack.relations.length
  }
  return pack
}
const encoded = (pack) => Buffer.from(`${JSON.stringify(pack, null, 1)}\n`)

test('a pack whose every name the text prints is proven with the edition, and its counts are reported', () => {
  const pack = excerptPack()
  assert.ok(pack.people.length > 0 && pack.places.length > 0)
  const bytes = encoded(pack)
  const scope = validateChapteredEdition(excerptEdition, noliFiles, excerptValidator(pinOf(bytes, pack)), bytes)
  assert.deepEqual(scope.names, { people: pack.people.length, places: pack.places.length, events: pack.events.length, groups: pack.groups.length })
})

test('a pack is refused before activation when it does not fit the text, the catalog or the format', () => {
  const pack = excerptPack()
  const bytes = encoded(pack)
  const refused = (namesBytes, names, code, pattern) => assert.throws(
    () => validateChapteredEdition(excerptEdition, noliFiles, excerptValidator(names), namesBytes),
    (error) => error.code === code && pattern.test(error.message),
  )
  // The whole reviewed pack names people of chapters the excerpt does not hold.
  const whole = reviewedBytes('noli-me-tangere')
  refused(whole, pinOf(whole, reviewedPack('noli-me-tangere')), 'incompatible', /lists name forms this edition does not print/u)
  refused(bytes, { ...pinOf(bytes, pack), sha256: '0'.repeat(64) }, 'corrupt', /checksum/u)
  refused(bytes, { ...pinOf(bytes, pack), bytes: bytes.length + 1 }, 'incomplete', /size/u)
  refused(bytes, { ...pinOf(bytes, pack), places: pack.places.length + 1 }, 'incompatible', /places count does not match/u)
  refused(bytes, null, 'incompatible', /does not pin/u)
  refused(null, pinOf(bytes, pack), 'incomplete', /Missing chaptered-prose asset names/u)
  const other = encoded({ ...pack, editionId: 'another-edition' })
  refused(other, pinOf(other, pack), 'incompatible', /another edition/u)
  const foreign = encoded({ ...pack, workId: 'el-filibusterismo' })
  refused(foreign, pinOf(foreign, pack), 'incompatible', /another Work/u)
  const old = encoded({ ...pack, format: 'memex.work-names/1' })
  refused(old, pinOf(old, pack), 'incompatible', /not whole/u)
  // A pack that says it was not measured, and was not converted from format 1, is refused.
  const unmeasured = { ...pack, quality: NOT_MEASURED }
  const built = encoded(unmeasured)
  refused(built, pinOf(built, unmeasured), 'incompatible', /not whole/u)
})

// --- download and reading ---------------------------------------------------------------------

test('shipped work-names copy directly from reviewedSource without network calls, and network-first assets fall back when the host fails', async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'memex-study-names-')))
  context.after(() => rm(root, { recursive: true, force: true }))
  const requested = []
  const store = new ResourceStore(root, {
    reviewedSourceRoot: repository,
    fetchImplementation: async (url) => {
      requested.push(String(url))
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } })
    },
  })
  await store.initialize()
  const resource = findResourceDefinition('mhudi')
  const asset = resource.assets.find((candidate) => candidate.id === 'names')
  const directory = join(root, 'attempts', 'mhudi-a2345678-1234-4234-9234-123456789abc')
  await mkdir(directory, { recursive: true })
  const assetPath = join(directory, asset.name)
  await store.acquireDownload(resource, asset, assetPath, new AbortController().signal)
  assert.deepEqual(requested, [])
  assert.deepEqual(await readFile(assetPath), reviewedBytes('mhudi'))

  // Without preferReviewedSource, an unavailable public host still falls back to the reviewed copy.
  const fallbackDir = join(root, 'attempts', 'mhudi-b2345678-1234-4234-9234-123456789abc')
  await mkdir(fallbackDir, { recursive: true })
  const fallbackPath = join(fallbackDir, asset.name)
  await store.acquireDownload(resource, { ...asset, preferReviewedSource: false }, fallbackPath, new AbortController().signal)
  assert.deepEqual(requested, [asset.url])
  assert.deepEqual(await readFile(fallbackPath), reviewedBytes('mhudi'))
})

function storeWith(files, manifestAssets) {
  return {
    async getResource() { return { state: { activeVersion: '1' } } },
    async readActiveManifest() { return { sourceVersion: '1', ...(manifestAssets ? { assets: manifestAssets.map((id) => ({ id, kind: 'download', name: id })) } : {}) } },
    async readInstalledAsset(_id, assetId) {
      if (!files.has(assetId)) throw Object.assign(new Error('not installed'), { resourceFailure: { code: 'not-installed' } })
      return { bytes: files.get(assetId), sourceVersion: '1' }
    },
  }
}

test('reading marks the names of the installed pack; a copy installed before the pack reads as plain text', async () => {
  const pack = reviewedPack('noli-me-tangere')
  // A name is marked where it stands alone: a form inside a longer name of the pack ("Philippine" in "Philippine
  // Islands") belongs to the longer name there, so it is expected only where the longer names are taken out.
  const everyForm = [...pack.people, ...pack.places, ...pack.events, ...pack.groups].flatMap((entry) => entry.matchNames)
  const standingAlone = (entry, book) => {
    const longer = everyForm.filter((form) => entry.matchNames.some((own) => form.length > own.length && form.includes(own))).sort((a, b) => b.length - a.length)
    const stripped = { units: book.units.map((unit) => ({ ...unit, text: longer.reduce((text, form) => text.split(form).join('\u0000'), unit.text) })) }
    return unprintedForms({ people: [entry], places: [], events: [], groups: [] }, [stripped]).length === 0
  }
  const named = (book) => [...pack.people, ...pack.places].filter((entry) => unprintedForms({ people: [entry], places: [], events: [], groups: [] }, [book]).length === 0 && standingAlone(entry, book))
  const book = noliParsed.books.find((candidate) => named(candidate).length > 0)
  assert.ok(book, 'the excerpt prints names of the pack')
  const address = `historical-literature:prose:noli-me-tangere/${book.slug}`
  const withPack = new CorpusService(storeWith(new Map([...noliFiles, ['names', reviewedBytes('noli-me-tangere')]]), ['text', 'names']))
  const marked = await withPack.passage('historical-literature', ['derbyshire-social-cancer'], address)
  const labels = new Set(marked.editions[0].units.flatMap((unit) => (unit.entities ?? []).map((entity) => entity.label)))
  for (const entry of named(book)) assert.ok(labels.has(entry.label), entry.label)

  const beforePack = new CorpusService(storeWith(noliFiles, ['text']))
  const plain = await beforePack.passage('historical-literature', ['derbyshire-social-cancer'], address)
  assert.deepEqual(plain.editions[0].units.flatMap((unit) => unit.entities ?? []), [])
  assert.deepEqual(plain.editions[0].units.map((unit) => unit.text), marked.editions[0].units.map((unit) => unit.text))
})

// --- copies installed before the current pack -----------------------------------------------------

const downloadContract = (resource) => resource.assets.filter((asset) => asset.kind === 'download').map(({ id, kind, name }) => ({ id, kind, name }))
const integrityOf = (rows) => new Map(rows.map((row) => [row.assetId, row]))

test('a copy installed before its book carried a pack verifies as it was installed and is behind the catalog', () => {
  const resource = findResourceDefinition('noli-me-tangere')
  const before = downloadContract(resource).filter((asset) => asset.id !== 'names')
  const earlier = 'eBook as read before the pack'
  const contract = classifyInstalledAssetContract(resource, before, earlier)
  assert.ok(contract, 'the asset set without the pack is the predecessor of the current one')
  assert.equal(contract.predecessorMatch, true)
  const text = noliFiles.get('text')
  const manifest = { sourceVersion: earlier, validation: { scope: {} } }
  const verified = installedVerificationResource(resource, contract, manifest, integrityOf([{ assetId: 'text', sha256: sha256(text), bytes: text.length }]))
  // The installed copy is proven without the pack it never had, so its text reads as plain text until the update.
  assert.deepEqual(verified.assets.map((asset) => asset.id), before.map((asset) => asset.id))
  assert.equal(verified.validator.names, undefined)
  assert.equal(resource.validator.names.sha256, resource.assets.find((asset) => asset.id === 'names').sha256, 'the catalog itself is unchanged')
  assert.notEqual(earlier, resource.publishedVersion)
  // A copy at the current version always holds the pack: without it the asset set is refused.
  assert.equal(classifyInstalledAssetContract(resource, before, resource.publishedVersion), null)
})

test('a copy installed with an earlier build of the pack is proven against what it installed, not the newer pin', () => {
  const resource = findResourceDefinition('noli-me-tangere')
  const earlierPack = excerptPack()
  earlierPack.people[0].rule = `${earlierPack.people[0].rule}, earlier build`
  const earlierBytes = encoded(earlierPack)
  const counts = Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, earlierPack[list].length]))
  const earlier = `${resource.publishedVersion.replace(/names \d{4}-\d{2}-\d{2}$/u, 'names 2026-01-01')}`
  const contract = classifyInstalledAssetContract(resource, downloadContract(resource), earlier)
  assert.ok(contract)
  const rows = [{ assetId: 'text', sha256: sha256(noliFiles.get('text')), bytes: noliFiles.get('text').length }, { assetId: 'names', sha256: sha256(earlierBytes), bytes: earlierBytes.length }]
  const manifest = { sourceVersion: earlier, validation: { integrity: rows, scope: { names: counts } } }
  const verified = installedVerificationResource(resource, contract, manifest, integrityOf(rows))
  assert.deepEqual(verified.validator.names, { bytes: earlierBytes.length, sha256: sha256(earlierBytes), ...counts })
  const asset = verified.assets.find((candidate) => candidate.id === 'names')
  assert.equal(asset.sha256, sha256(earlierBytes))
  assert.equal(asset.bytes, earlierBytes.length)
  // The earlier pack is still read in full and proven against the text it marks.
  const scope = validateChapteredEdition(excerptEdition, noliFiles, excerptValidator(verified.validator.names), earlierBytes)
  assert.deepEqual(scope.names, counts)
  // At the current version the catalog pin holds, so different bytes are refused as before.
  const current = installedVerificationResource(resource, contract, { ...manifest, sourceVersion: resource.publishedVersion }, integrityOf(rows))
  assert.equal(current, resource)
  assert.throws(() => validateChapteredEdition(excerptEdition, noliFiles, excerptValidator(current.validator.names), earlierBytes), (error) => error.code === 'corrupt' || error.code === 'incomplete')
  // A manifest that never recorded the pack's counts gets no exception.
  assert.equal(installedVerificationResource(resource, contract, { ...manifest, validation: { scope: {} } }, integrityOf(rows)), resource)
})

// --- end-to-end boot detection, self-healing, offline catalog upgrade, and automatic updates ------

async function setupChapteredUpdateFixture(context, { preNames = false } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'memex-study-names-upgrade-')))
  const sourceRoot = await realpath(await mkdtemp(join(tmpdir(), 'memex-study-reviewed-root-')))
  context.after(() => rm(root, { recursive: true, force: true }))
  context.after(() => rm(sourceRoot, { recursive: true, force: true }))

  const workId = 'noli-excerpt-upgrade-test'
  const editionId = 'derbyshire-social-cancer-excerpt'
  const baseVersion = 'eBook #6737 excerpt as read on 2026-10-31'
  const version15 = `${baseVersion}, names 2026-12-15`
  const version27 = `${baseVersion}, names 2026-12-27`

  const textBytes = noliFiles.get('text')
  const pack15 = excerptPack()
  pack15.workId = workId
  pack15.editionId = editionId
  pack15.people[0].rule = `${pack15.people[0].rule}, build 2026-12-15`
  const pack15Bytes = encoded(pack15)

  const pack27 = excerptPack()
  pack27.workId = workId
  pack27.editionId = editionId
  pack27.people[0].rule = `${pack27.people[0].rule}, build 2026-12-27`
  const pack27Bytes = encoded(pack27)
  assert.notEqual(sha256(pack15Bytes), sha256(pack27Bytes))

  const reviewedDir = join(sourceRoot, 'reviewed-sources', 'work-names')
  await mkdir(reviewedDir, { recursive: true })
  const reviewedRelative = `reviewed-sources/work-names/${workId}.names.json`
  const reviewedPath = join(sourceRoot, ...reviewedRelative.split('/'))

  const work = {
    id: workId,
    title: 'Noli me tangere (Excerpt)',
    authors: ['José Rizal'],
    originalLanguage: 'spa',
    editions: [{ ...excerptEdition, id: editionId, workId }],
  }
  const makeResource = (version, packBytes, packObj) => {
    const textAsset = {
      id: 'text',
      name: 'excerpt.txt',
      kind: 'download',
      url: 'https://www.gutenberg.org/cache/epub/6737/pg6737.txt',
      bytes: textBytes.length,
      sha256: sha256(textBytes),
    }
    const namesAsset = packBytes ? {
      id: 'names',
      name: `${workId}.names.json`,
      kind: 'download',
      url: `https://github.com/minnexapp/study-packs/releases/download/names-2026-12-27/${workId}.names.json`,
      reviewedSource: reviewedRelative,
      bytes: packBytes.length,
      sha256: sha256(packBytes),
      license: 'CC0-1.0',
    } : null
    const assets = namesAsset ? [textAsset, namesAsset] : [textAsset]
    const totalBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0)
    return {
      id: workId,
      title: 'Noli me tangere (Excerpt)',
      kind: 'corpus',
      summary: 'Excerpt fixture for names-pack update tests.',
      sourceName: 'Project Gutenberg',
      sourceUrl: 'https://www.gutenberg.org/ebooks/6737',
      reviewedVersion: version,
      publishedVersion: version,
      rights: 'Public domain. Prepared by Minnex from the text and holds no text of the book; its locations and identities come from Wikidata (CC0 1.0).',
      attribution: 'Project Gutenberg. People and places: Wikidata contributors.',
      scope: 'Excerpt.',
      estimatedDownloadBytes: totalBytes,
      requiredDiskBytes: totalBytes * 3,
      dependentCapabilities: ['Reading'],
      validator: {
        ...excerptValidator(packBytes ? pinOf(packBytes, packObj) : undefined),
        workId,
        editionId,
      },
      assets,
    }
  }

  const initialResource = preNames
    ? makeResource(baseVersion, null, null)
    : makeResource(version15, pack15Bytes, pack15)
  const upgradedResource = makeResource(version27, pack27Bytes, pack27)

  HISTORICAL_LITERATURE_WORKS.push(work)
  releaseResourceCatalog.push(initialResource)
  context.after(() => {
    const workIndex = HISTORICAL_LITERATURE_WORKS.indexOf(work)
    if (workIndex >= 0) HISTORICAL_LITERATURE_WORKS.splice(workIndex, 1)
    const resourceIndex = releaseResourceCatalog.findIndex((candidate) => candidate.id === workId)
    if (resourceIndex >= 0) releaseResourceCatalog.splice(resourceIndex, 1)
  })

  if (!preNames) await writeFile(reviewedPath, pack15Bytes)
  const installer = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async (url) => {
      if (String(url).endsWith('.names.json')) {
        return new Response(pack15Bytes, { status: 200, headers: { 'content-length': String(pack15Bytes.length) } })
      }
      return new Response(textBytes, { status: 200, headers: { 'content-length': String(textBytes.length) } })
    },
  })
  await installer.initialize()
  const installed = await installer.acquire(initialResource)
  assert.equal(installed.status, 'installed')
  assert.equal(installed.activeVersion, preNames ? baseVersion : version15)

  // Now ship the newer catalog version (names 2026-12-27) and the updated reviewedSource pack.
  const idx = releaseResourceCatalog.findIndex((candidate) => candidate.id === workId)
  releaseResourceCatalog[idx] = upgradedResource
  await writeFile(reviewedPath, pack27Bytes)

  return { root, sourceRoot, workId, baseVersion, version15, version27, textBytes, pack15Bytes, pack27Bytes }
}

test('an installed book at names 2026-12-15 surfaces update-available on initialize() and upgrades offline with zero network calls', async (context) => {
  const { root, sourceRoot, workId, version15, version27, pack27Bytes } = await setupChapteredUpdateFixture(context)

  let networkCalls = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      networkCalls += 1
      throw new Error('Offline: no network calls allowed.')
    },
  })
  await store.initialize()

  const surfaced = await store.readState(workId)
  assert.equal(surfaced.status, 'update-available')
  assert.equal(surfaced.activeVersion, version15)
  assert.equal(surfaced.failure, null)
  assert.equal(surfaced.updateComparison.available, true)
  assert.equal(surfaced.updateComparison.publishedVersion, version27)
  assert.deepEqual(surfaced.updateComparison.changedAssets, [])
  assert.equal(surfaced.updateComparison.canStage, false)
  assert.equal(surfaced.updateComparison.remoteAssets.every((asset) => asset.ok), true)
  assert.equal(surfaced.updateComparison.remoteAssets.find((asset) => asset.assetId === 'text').reusedInstalled, true)
  assert.equal(surfaced.updateComparison.remoteAssets.find((asset) => asset.assetId === 'names').reviewedCopy, true)
  assert.equal(networkCalls, 0)

  // The installed manifest metadata stays truthful to version15 until the update runs.
  const manifestBefore = await store.readActiveManifest(workId)
  assert.equal(manifestBefore.sourceVersion, version15)
  assert.equal(manifestBefore.reviewedVersion, version15)

  // compareUpdate must never hide the shipped catalog update behind an unreachable publisher.
  const compared = await store.compareUpdate(workId)
  assert.equal(compared.status, 'update-available')
  assert.equal(compared.updateComparison.available, true)
  assert.equal(compared.failure, null)
  assert.equal(networkCalls, 0)

  // Upgrading via retry(..., { acceptPublishedVersion: true }) reuses the installed text asset
  // and copies the shipped reviewedSource names pack completely offline.
  await store.retry(workId, { acceptPublishedVersion: true })
  await store.jobs.get(workId)
  const updated = await store.readState(workId)

  assert.equal(networkCalls, 0)
  assert.equal(updated.status, 'installed')
  assert.equal(updated.activeVersion, version27)
  assert.equal(updated.updateComparison, null)
  assert.equal(updated.failure, null)
  assert.equal(updated.validation.integrity.find((row) => row.assetId === 'names').sha256, sha256(pack27Bytes))
  const installedPack = await store.readInstalledAsset(workId, 'names')
  assert.deepEqual(installedPack.bytes, pack27Bytes)
  assert.equal((await readdir(join(root, 'packs', workId))).length, 1)
})

test('an errored unreadable-state book with an intact active manifest at names 2026-12-15 self-heals into update-available on initialize()', async (context) => {
  const { root, sourceRoot, workId, version15, version27 } = await setupChapteredUpdateFixture(context)

  await writeFile(join(root, 'state', `${workId}.json`), JSON.stringify({
    resourceId: workId,
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: {
      code: 'unreadable-state',
      message: 'Its saved download record could not be read and was set aside.',
      details: { cause: 'The persisted resource state has an invalid shape.' },
    },
    updateComparison: null,
    updatedAt: '2026-12-27T12:00:00.000Z',
  }))

  let networkCalls = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      networkCalls += 1
      throw new Error('Offline recovery must never touch the network.')
    },
  })
  await store.initialize({ deferInstalledValidation: true })

  const healed = await store.readState(workId)
  assert.equal(healed.status, 'update-available')
  assert.equal(healed.activeVersion, version15)
  assert.equal(healed.failure, null)
  assert.notEqual(healed.revalidating, true)
  assert.equal(healed.updateComparison.available, true)
  assert.equal(healed.updateComparison.publishedVersion, version27)
  assert.equal(networkCalls, 0)
  // The self-healed copy is immediately readable.
  const served = await store.readInstalledAsset(workId, 'text')
  assert.equal(served.sourceVersion, version15)

  // Updating it finishes cleanly offline.
  await store.retry(workId, { acceptPublishedVersion: true })
  await store.jobs.get(workId)
  const updated = await store.readState(workId)
  assert.equal(updated.status, 'installed')
  assert.equal(updated.activeVersion, version27)
  assert.equal(networkCalls, 0)
})

test('an errored pre-names predecessor book self-heals into update-available and adds the shipped names pack offline', async (context) => {
  const { root, sourceRoot, workId, baseVersion, version27 } = await setupChapteredUpdateFixture(context, { preNames: true })

  await writeFile(join(root, 'state', `${workId}.json`), JSON.stringify({
    resourceId: workId,
    status: 'error',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: { code: 'unreadable-state', message: 'Its saved download record could not be read and was set aside.' },
    updateComparison: null,
    updatedAt: '2026-12-27T12:00:00.000Z',
  }))

  let networkCalls = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      networkCalls += 1
      throw new Error('Offline upgrade must never touch the network.')
    },
  })
  await store.initialize()

  const healed = await store.readState(workId)
  assert.equal(healed.status, 'update-available')
  assert.equal(healed.activeVersion, baseVersion)
  assert.equal(healed.updateComparison.available, true)
  assert.equal(networkCalls, 0)

  await store.retry(workId, { acceptPublishedVersion: true })
  await store.jobs.get(workId)
  const updated = await store.readState(workId)
  assert.equal(updated.status, 'installed')
  assert.equal(updated.activeVersion, version27)
  assert.equal(networkCalls, 0)
})

test('deferred startup validation clears revalidating cleanly after surfacing a catalog update', async (context) => {
  const { root, sourceRoot, workId, version15 } = await setupChapteredUpdateFixture(context)

  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => { throw new Error('Offline startup.') },
  })
  await store.initialize({ deferInstalledValidation: true })
  await store.jobs.get(workId)

  const state = await store.readState(workId)
  assert.equal(state.status, 'update-available')
  assert.equal(state.activeVersion, version15)
  assert.equal(state.revalidating, false)
  assert.equal(state.phase, 'ready')
  assert.equal(state.updateComparison.available, true)
})

test('checkForUpdatesOnce with automatic: true upgrades a chaptered-prose catalog update via retry offline without calling stageUpdate', async (context) => {
  const { root, sourceRoot, workId, version27 } = await setupChapteredUpdateFixture(context)

  let networkCalls = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => {
      networkCalls += 1
      throw new Error('Offline automatic update must not hit the network.')
    },
  })
  await store.initialize()
  assert.equal((await store.readState(workId)).status, 'update-available')

  const found = await checkForUpdatesOnce(store, { automatic: true })
  const state = await store.readState(workId)

  assert.equal(found, 1)
  assert.equal(networkCalls, 0)
  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, version27)
  assert.equal(state.updateComparison, null)
})

test('upgrading only a book names pack (names 2026-12-15 -> 2026-12-27) keeps installedTextVersionKey identical and skips full SearchService passage rebuild', async (context) => {
  const { root, sourceRoot, workId, version15, version27 } = await setupChapteredUpdateFixture(context)
  const fixtureWork = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === workId)
  fixtureWork.editions[0].resourceId = workId

  const store = new ResourceStore(root, {
    reviewedSourceRoot: sourceRoot,
    fetchImplementation: async () => { throw new Error('Offline upgrade must not hit the network.') },
  })
  await store.initialize()

  const corpusService = new CorpusService(store)
  let readAllUnitsCalls = 0
  const originalReadAllUnits = corpusService.readAllUnits.bind(corpusService)
  corpusService.readAllUnits = async (...args) => {
    readAllUnitsCalls += 1
    return originalReadAllUnits(...args)
  }

  const searchService = new SearchService(corpusService, { listLists: async () => [] })
  const textKeyBefore = await corpusService.installedTextVersionKey()
  const fullKeyBefore = await corpusService.installedEditionVersionKey()
  assert.match(fullKeyBefore, new RegExp(version15.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))

  await searchService.refreshInstalledCorpora()
  assert.equal(readAllUnitsCalls, 1)

  store.setLifecycleHandler(async ({ resource }) => {
    if (resource.kind === 'corpus') await searchService.refreshInstalledCorpora()
  })

  await store.retry(workId, { acceptPublishedVersion: true })
  await store.jobs.get(workId)

  const state = await store.readState(workId)
  assert.equal(state.status, 'installed')
  assert.equal(state.activeVersion, version27)

  const textKeyAfter = await corpusService.installedTextVersionKey()
  const fullKeyAfter = await corpusService.installedEditionVersionKey()
  assert.equal(textKeyAfter, textKeyBefore, 'text-content key must stay identical when only the names pack changes')
  assert.notEqual(fullKeyAfter, fullKeyBefore, 'edition version key reflects the updated names release')
  assert.equal(readAllUnitsCalls, 1, 'SearchService must NOT re-read or rebuild passages when only names changed')
})
