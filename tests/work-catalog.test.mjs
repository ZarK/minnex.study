// Every Work with a file of its own (server/corpus/works/), held to one contract: the index lists
// it, its row and its catalog entries name each other, its files are pinned, its validator counts
// its own divisions, and it stands on a shelf of the Library. A new Work is held to all of this
// without an edit here; what only that Work can show goes in a test file of its own.

import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'

import { workIndexText } from '../scripts/data/write-work-index.mjs'
import { listCorpusEntries, listEditionsByResource, listWorks } from '../server/corpus/corpus-registry.mjs'
import { FIRST_RESOURCE_IDS, FIRST_WORK_IDS, HISTORICAL_LITERATURE_RESOURCES, HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'
import { RESOURCE_CATEGORIES, describeResourcePlacement } from '../server/resource-categories.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { buildLibraryGroups } from '../src/screens/library-shelf.ts'

const WORKS_DIRECTORY = new URL('../server/corpus/works/', import.meta.url)
const fileNames = (await readdir(WORKS_DIRECTORY)).filter((name) => name.endsWith('.mjs') && name !== 'index.mjs').sort()
const files = await Promise.all(fileNames.map(async (name) => ({ name, ...(await import(new URL(name, WORKS_DIRECTORY).href)) })))
const resourcesOf = (file) => file.RESOURCES ?? [file.RESOURCE]
const BOOK_SHELVES = RESOURCE_CATEGORIES.map((category) => category.id).filter((id) => id !== 'maps')
const filled = (value) => typeof value === 'string' && value.trim().length > 0
const count = (value) => Number.isSafeInteger(value) && value >= 0

test('the index lists every Work file, and is what its script writes', async () => {
  assert.equal(await readFile(new URL('index.mjs', WORKS_DIRECTORY), 'utf8'), await workIndexText(), 'run node scripts/data/write-work-index.mjs')
  assert.deepEqual(HISTORICAL_LITERATURE_WORKS.map((work) => work.id).sort(), files.map((file) => file.WORK.id).sort())
  assert.equal(HISTORICAL_LITERATURE_RESOURCES.length, files.reduce((total, file) => total + resourcesOf(file).length, 0))
})

test('the first Works keep their places, and every later Work follows in the order of its id', () => {
  const places = (ids, first) => {
    assert.deepEqual(ids.slice(0, first.length), first)
    const later = ids.slice(first.length)
    assert.deepEqual(later, [...later].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)))
  }
  places(HISTORICAL_LITERATURE_WORKS.map((work) => work.id), FIRST_WORK_IDS)
  places(HISTORICAL_LITERATURE_RESOURCES.map((resource) => resource.id), FIRST_RESOURCE_IDS)
  // The catalog offers them in that order, between the maps and the scriptures.
  const offered = releaseResourceCatalog.map((resource) => resource.id)
  const start = offered.indexOf(FIRST_RESOURCE_IDS[0])
  assert.deepEqual(offered.slice(start, start + HISTORICAL_LITERATURE_RESOURCES.length), HISTORICAL_LITERATURE_RESOURCES.map((resource) => resource.id))
})

test('no two Works share an id, an edition id or a catalog entry', () => {
  const unique = (ids, what) => assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], what)
  unique(files.map((file) => file.WORK.id), 'Work ids')
  unique(files.flatMap((file) => file.WORK.editions.map((edition) => edition.id)), 'edition ids')
  unique(releaseResourceCatalog.map((resource) => resource.id), 'catalog ids')
})

for (const file of files) {
  const work = file.WORK
  test(`${work.id}: the Work, its editions and its catalog entries name each other`, () => {
    assert.equal(file.name, `${work.id}.mjs`, 'the file is named after the Work id')
    assert.match(work.id, /^[a-z0-9][a-z0-9-]{0,63}$/u)
    assert.ok(filled(work.title) && Array.isArray(work.authors) && work.authors.length > 0 && work.authors.every(filled))
    assert.match(work.originalLanguage, /^[a-z]{3}$/u)
    assert.ok(Number.isSafeInteger(work.firstPublished))
    assert.ok(work.editions.length > 0)
    const resources = resourcesOf(file)
    for (const edition of work.editions) {
      assert.ok(filled(edition.label), edition.id)
      assert.match(edition.language, /^[a-z]{3}$/u, edition.id)
      const resource = resources.find((candidate) => candidate.id === edition.resourceId)
      assert.ok(resource, `${edition.id} names a catalog entry of its own file`)
      assert.equal(resource.validator.editionId, edition.id)
      assert.equal(resource.language, edition.language)
    }
    for (const resource of resources) {
      assert.equal(resource.validator.kind, 'chaptered-prose')
      assert.equal(resource.validator.workId, work.id)
      assert.ok(work.editions.some((edition) => edition.id === resource.validator.editionId && edition.resourceId === resource.id), resource.id)
    }
  })

  for (const resource of resourcesOf(file)) {
    const edition = work.editions.find((candidate) => candidate.resourceId === resource.id)
    const later = !FIRST_RESOURCE_IDS.includes(resource.id)

    test(`${resource.id}: every file is pinned and the validator counts the edition's own divisions`, () => {
      assert.ok(resource.assets.length > 0)
      assert.deepEqual(resource.assets.map((asset) => asset.id).filter((id, index, ids) => ids.indexOf(id) !== index), [])
      for (const asset of resource.assets) {
        assert.equal(asset.kind, 'download', asset.id)
        assert.equal(new URL(asset.url).protocol, 'https:', asset.id)
        assert.match(asset.sha256, /^[0-9a-f]{64}$/u, asset.id)
        assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0, asset.id)
      }
      const assetIds = new Set(resource.assets.map((asset) => asset.id))
      assert.deepEqual(edition.assetIds.filter((id) => !assetIds.has(id)), [], 'the edition reads only pinned files')
      assert.equal(resource.estimatedDownloadBytes, resource.assets.reduce((total, asset) => total + asset.bytes, 0))
      assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes)

      const { validator } = resource
      assert.equal(validator.books, edition.spinePaths.length)
      assert.equal(validator.firstBook, edition.spinePaths[0])
      assert.equal(validator.lastBook, edition.spinePaths.at(-1))
      assert.deepEqual(edition.spinePaths.filter((path, index) => edition.spinePaths.indexOf(path) !== index), [], 'no division twice')
      assert.ok(count(validator.units) && validator.units > 0 && count(validator.words) && count(validator.footnotes))
      assert.equal(validator.samples.length, 3)
      for (const [path, unit, opening] of validator.samples) {
        assert.ok(edition.spinePaths.includes(path), path)
        assert.ok(Number.isSafeInteger(unit) && unit >= 1 && filled(opening), path)
      }
      // Every Work added since the first pins the titles of its divisions as well.
      if (later || validator.divisionsSha256 !== undefined) assert.match(validator.divisionsSha256, /^[0-9a-f]{64}$/u)
    })

    test(`${resource.id}: the Library can offer it, with its source, its rights and its shelf`, () => {
      assert.equal(resource.kind, 'corpus')
      assert.ok(BOOK_SHELVES.includes(resource.category), resource.category)
      assert.ok(filled(resource.languageName))
      for (const field of ['title', 'summary', 'sourceName', 'reviewedVersion', 'publishedVersion', 'attribution', 'scope']) assert.ok(filled(resource[field]), field)
      assert.equal(new URL(resource.sourceUrl).protocol, 'https:')
      assert.match(resource.rights, later ? /^Public domain/u : /public domain/iu)
      assert.ok(resource.dependentCapabilities.length > 0 && resource.dependentCapabilities.every(filled))
      if (later || resource.shelf) {
        assert.ok(filled(resource.shelf.author) && filled(resource.shelf.region) && filled(resource.shelf.setting))
        assert.ok(Number.isSafeInteger(resource.shelf.startYear) && resource.shelf.startYear <= resource.shelf.endYear)
        assert.deepEqual(resource.shelf.series, work.series, 'the shelf and the Work name the same series')
      }
    })
  }
}

test('every Work is a book Reading lists and stands once on a shelf of the Library', () => {
  const listed = listCorpusEntries().flatMap((entry) => listWorks(entry, releaseResourceCatalog)).map((work) => work.id)
  for (const work of HISTORICAL_LITERATURE_WORKS) assert.ok(listed.includes(work.id), work.id)
  // The catalog as GET /api/resources presents it (server/resource-store.mjs publicResource).
  const editions = listEditionsByResource(releaseResourceCatalog)
  const entries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, ...describeResourcePlacement(resource), editions: editions.get(resource.id) ?? [], delivery: resource.delivery ?? 'download' },
    state: { status: 'available' },
  }))
  const placed = buildLibraryGroups(entries).flatMap((group) => group.sections.flatMap((section) => section.items.map((item) => item.id)))
  // A book that comes as two downloads stands in one row, the row of its work.
  const rowOf = (resource) => releaseResourceCatalog.find((candidate) => candidate.id === resource.id).work ?? resource.id
  for (const resource of HISTORICAL_LITERATURE_RESOURCES) assert.equal(placed.filter((id) => id === rowOf(resource)).length, 1, resource.id)
})
