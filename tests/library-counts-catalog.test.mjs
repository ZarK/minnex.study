// The Library's counts over the whole catalog as it is released (tests/library-shelf.test.mjs
// names the books of the first Works one by one): on every shelf the chip and the heading say
// how many books and maps the rows under them hold, a book stands in one row however many downloads it comes as
// (Beowulf in English and in Old English are one row), the books
// counted are the books Reading lists, a row that holds more than one book says so in its own
// line, and what the catalog holds back from the Library is named here.

import assert from 'node:assert/strict'
import test from 'node:test'

import { listCorpusEntries, listEditionsByResource, listWorks } from '../server/corpus/corpus-registry.mjs'
import { describeResourcePlacement } from '../server/resource-categories.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const { ALL_SUBJECTS, buildLibraryGroups, countLibraryItems, inLibraryTab, librarySubjectOptions, resourceContentsLine, workContentsLine } = await import('../src/screens/library-shelf.ts')

// What the catalog does not offer: the unhosted local-file map pack and the three
// translations whose rights are not cleared (server/resource-catalog.mjs).
const HELD = ['ebible-engbbe', 'ebible-hat', 'ebible-mya', 'world-map-art']

// The Library's list as GET /api/resources gives it on a device with nothing added
// (server/study-server.mjs visibleResources, server/resource-store.mjs publicResource).
const editionsByResource = listEditionsByResource(releaseResourceCatalog)
const entries = releaseResourceCatalog
  .filter((resource) => !(resource.held || resource.withdrawn))
  .map(({ validator, assets, ...metadata }) => ({
    resource: {
      ...metadata,
      ...describeResourcePlacement({ validator, assets, ...metadata }),
      editions: editionsByResource.get(metadata.id) ?? [],
      delivery: metadata.delivery ?? 'download',
    },
    state: { resourceId: metadata.id, status: 'available', activeVersion: null },
  }))

// The books a row holds, by name: a work holds the books its editions read as (or itself when
// only companions are shown); a resource holds the books its editions read as; a map is itself.
const booksOfRow = (item) => {
  if (item.kind === 'work') {
    const books = [...new Set(item.editionBuckets.flatMap((bucket) => bucket.entries).flatMap((entry) => entry.resource.editions.map((edition) => edition.workId)))]
    return books.length > 0 ? books.map((book) => `book:${book}`) : [`work:${item.id}`]
  }
  const books = [...new Set(item.entry.resource.editions.map((edition) => edition.workId))]
  return books.length > 0 ? books.map((book) => `book:${book}`) : [`resource:${item.id}`]
}
const booksInRow = (item) => booksOfRow(item).length
const contentsLineOfRow = (row) => (row.kind === 'work' ? workContentsLine(row) : resourceContentsLine(row.entry.resource))

test('every catalog entry is in the Library’s list, but for the four that are held back', () => {
  const listed = new Set(entries.map((entry) => entry.resource.id))
  assert.deepEqual(releaseResourceCatalog.filter((resource) => !listed.has(resource.id)).map((resource) => resource.id).sort(), HELD)
  assert.equal(entries.length, releaseResourceCatalog.length - HELD.length)
})

test('on every shelf the chip and the heading count the books and maps its rows hold', () => {
  for (const tab of ['device', 'get']) {
    const shown = entries.filter((entry) => inLibraryTab(entry, tab))
    const chips = librarySubjectOptions(entries, shown, ALL_SUBJECTS)
    const groups = buildLibraryGroups(shown)
    assert.deepEqual(chips.slice(1).map((chip) => chip.value), groups.map((group) => group.id), tab)
    let all = 0
    for (const group of groups) {
      const rows = group.sections.flatMap((section) => section.items)
      // The chip is the rows the reader counts, a row that holds two books counting both.
      const books = rows.flatMap(booksOfRow).length
      assert.equal(books, new Set(rows.flatMap(booksOfRow)).size, `${tab}: ${group.label} no book stands in two rows`)
      assert.equal(chips.find((chip) => chip.value === group.id).count, books, `${tab}: ${group.label} chip`)
      assert.equal(group.itemCount, books, `${tab}: ${group.label} heading`)
      // A row that counts as more than one book says how many, and which.
      for (const row of rows) {
        if (booksInRow(row) > 1) assert.match(contentsLineOfRow(row) ?? '', new RegExp(`^${booksInRow(row)} books: `, 'u'), row.id)
      }
      all += books
    }
    assert.equal(chips[0].count, all, `${tab}: All chip`)
  }
})

test('the Library counts the books Reading lists, over the whole catalog', () => {
  const books = entries.filter((entry) => entry.resource.kind === 'corpus')
  const reading = listCorpusEntries().flatMap((entry) => listWorks(entry, releaseResourceCatalog))
  assert.ok(reading.length > 200)
  assert.equal(countLibraryItems(books), reading.length)
  // No book stands in two rows, so no chip counts more books than Reading has.
  const perRow = buildLibraryGroups(books).flatMap((group) => group.sections.flatMap((section) => section.items)).flatMap(booksOfRow)
  assert.equal(perRow.length, new Set(perRow).size)
  assert.equal(perRow.length, reading.length)
})

test('the Norse Eddas is the one row that holds two books', () => {
  const rows = buildLibraryGroups(entries).flatMap((group) => group.sections.flatMap((section) => section.items))
  assert.deepEqual(rows.filter((row) => booksInRow(row) > 1).map((row) => [row.id, contentsLineOfRow(row)]), [
    ['norse-eddas', '2 books: Poetic Edda and Prose Edda · 4 editions in 3 languages'],
  ])
})

test('multi-edition Norse works each collapse into one Library row grouped by language', () => {
  const groups = buildLibraryGroups(entries)
  const mythsRows = groups.find((group) => group.id === 'myths-and-sagas').sections.flatMap((section) => section.items)
  const travelsRows = groups.find((group) => group.id === 'travels-and-expeditions').sections.flatMap((section) => section.items)

  const heimskringla = mythsRows.find((row) => row.id === 'heimskringla')
  assert.equal(heimskringla?.kind, 'work')
  assert.deepEqual(heimskringla.editionBuckets.map((bucket) => bucket.label), [
    'English',
    'Norwegian (Bokmål)',
    'Norwegian (Nynorsk)',
    'Old Norse',
  ])
  assert.equal(heimskringla.editionCount, 4)

  const eddas = mythsRows.find((row) => row.id === 'norse-eddas')
  assert.equal(eddas?.kind, 'work')
  assert.deepEqual(eddas.editionBuckets.map((bucket) => bucket.label), [
    'English',
    'Norwegian (Bokmål)',
    'Norwegian (Nynorsk)',
  ])
  assert.equal(eddas.editionCount, 4)

  const eirik = travelsRows.find((row) => row.id === 'eiriks-saga-rauda')
  assert.equal(eirik?.kind, 'work')
  assert.ok(eirik.editionBuckets.map((bucket) => bucket.label).includes('Icelandic'))
  assert.ok(eirik.editionBuckets.map((bucket) => bucket.label).includes('Norwegian (Bokmål)'))
})

test('a book that comes as two downloads is one row on each tab, whichever of them is on the device', () => {
  const pair = ['josephus-antiquities', 'josephus-antiquities-greek']
  const withInstalled = (installed) => entries.map((entry) => (installed.includes(entry.resource.id)
    ? { ...entry, state: { ...entry.state, status: 'ready', activeVersion: 'v1' } }
    : entry))
  const classicalRows = (list, tab) => {
    const group = buildLibraryGroups(list.filter((entry) => inLibraryTab(entry, tab))).find((candidate) => candidate.id === 'classical')
    return group ? group.sections.flatMap((section) => section.items).filter((row) => row.id === 'josephus-antiquities') : []
  }
  for (const installed of [[], [pair[0]], pair]) {
    const list = withInstalled(installed)
    const onDevice = classicalRows(list, 'device').length
    const toGet = classicalRows(list, 'get').length
    assert.equal(onDevice, installed.length > 0 ? 1 : 0, `device with ${installed.length} installed`)
    assert.equal(toGet, installed.length < 2 ? 1 : 0, `get more with ${installed.length} installed`)
  }
})
