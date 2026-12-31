// The Library's subjects and works (server/resource-categories.mjs), checked against the real
// reviewed catalog: every resource names a subject or a work, every edition of a scripture
// shares one work and one subject with the people and places made for it, every map sits
// among the maps, and GET /api/resources carries the labels and the editions with each
// resource.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { listCorpusEntries } from '../server/corpus/corpus-registry.mjs'
import { RESOURCE_CATEGORIES, RESOURCE_WORKS, describeResourcePlacement, findPlacementProblems } from '../server/resource-categories.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const placed = (id) => describeResourcePlacement(releaseResourceCatalog.find((resource) => resource.id === id))

test('every catalog resource names a known subject or work, and no work contradicts its resources', () => {
  assert.deepEqual(findPlacementProblems(releaseResourceCatalog), [])
  assert.equal(new Set(RESOURCE_CATEGORIES.map((category) => category.id)).size, RESOURCE_CATEGORIES.length)
  assert.equal(new Set(RESOURCE_WORKS.map((work) => work.id)).size, RESOURCE_WORKS.length)
  for (const work of RESOURCE_WORKS) assert.ok(RESOURCE_CATEGORIES.some((category) => category.id === work.category), `${work.id} names a known subject`)
  // No shipped resource falls back to Other books: each names its own subject or work.
  for (const resource of releaseResourceCatalog) assert.notEqual(describeResourcePlacement(resource).category.id, 'other-books', `${resource.id} has a subject`)
})

test('the misplacements are named, so a new catalog entry cannot slip onto no shelf', () => {
  assert.deepEqual(findPlacementProblems([
    { id: 'loose', kind: 'corpus' },
    { id: 'lost', kind: 'corpus', category: 'cookery' },
    { id: 'orphan', kind: 'corpus', work: 'unknown-work' },
    { id: 'torn', kind: 'corpus', work: 'bible', category: 'maps' },
  ]), [
    'loose names neither a category nor a work.',
    'lost names the unknown category cookery.',
    'orphan names the unknown work unknown-work.',
    'torn is in maps, but its work bible is in religions-and-scriptures.',
  ])
  // An undeclared map still lands among the maps, an undeclared book among the other books,
  // both labelled here rather than by the screen.
  assert.equal(describeResourcePlacement({ id: 'new-map', kind: 'map' }).category.id, 'maps')
  assert.deepEqual(describeResourcePlacement({ id: 'new-book', kind: 'corpus' }), {
    category: RESOURCE_CATEGORIES.find((category) => category.id === 'other-books'),
    work: null,
  })
  assert.equal(describeResourcePlacement({ id: 'lost-book', kind: 'corpus', category: 'cookery' }).category.label, 'Other books')
  assert.deepEqual(RESOURCE_CATEGORIES.slice(-2).map((category) => category.id), ['other-books', 'maps'])
})

test('every edition a book reads from shares that book\'s work and subject', () => {
  for (const entry of listCorpusEntries()) {
    const editions = entry.adapter.editionsMetadata(releaseResourceCatalog)
    // A corpus of several Works shelves each Work by its own subject.
    for (const workId of new Set(editions.map((edition) => edition.workId))) {
      const shelves = editions.filter((edition) => edition.workId === workId).map((edition) => placed(edition.resourceId).category.id)
      assert.equal(new Set(shelves).size, 1, `${workId} sits on one shelf`)
      // All the resources a book comes as are one work or none of them is.
      const works = editions.filter((edition) => edition.workId === workId).map((edition) => placed(edition.resourceId).work?.id ?? null)
      assert.equal(new Set(works).size, 1, `${workId} is one work`)
    }
  }
  const bibleEditions = listCorpusEntries().find((entry) => entry.id === 'bible').adapter.editionsMetadata(releaseResourceCatalog)
  assert.ok(bibleEditions.length > 60)
  assert.deepEqual(placed(bibleEditions[0].resourceId).work, { id: 'bible', title: 'The Bible' })
})

test('people and places data sits with the work it serves, and subjects follow what each resource is', () => {
  // Every companion (names, places, annotations) belongs to a work that has editions to read.
  const companions = releaseResourceCatalog.filter((resource) => resource.kind === 'evidence')
  assert.ok(companions.length > 0)
  for (const companion of companions) {
    const { work } = describeResourcePlacement(companion)
    assert.ok(work, `${companion.id} belongs to a work`)
    assert.ok(releaseResourceCatalog.some((resource) => resource.kind === 'corpus' && resource.work === work.id), `${work.id} has editions`)
  }
  assert.equal(placed('bible-evidence').work.id, 'bible')
  assert.equal(placed('bible-evidence').category.label, 'Religions and scriptures')
  assert.equal(placed('odyssey-annotations').work.id, 'odyssey')
  assert.equal(placed('odyssey-editions').category.label, 'Classical')
  assert.equal(placed('edda-editions').category.label, 'Myths and sagas')
  assert.equal(placed('three-musketeers').category.label, 'Historical novels')
  // Maps and only maps are on the Maps shelf.
  for (const resource of releaseResourceCatalog) {
    const isMap = resource.kind === 'map' || resource.kind === 'service'
    assert.equal(describeResourcePlacement(resource).category.id === 'maps', isMap, resource.id)
  }
})

test('GET /api/resources carries each resource\'s subject, work, and editions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'memex-categories-'))
  try {
    const store = new ResourceStore(root)
    await store.initialize()
    const listed = await store.listResources()
    assert.equal(listed.length, releaseResourceCatalog.length)
    const asv = listed.find((entry) => entry.resource.id === 'american-standard').resource
    assert.deepEqual(asv.category, {
      id: 'religions-and-scriptures',
      label: 'Religions and scriptures',
      description: RESOURCE_CATEGORIES[0].description,
      order: 0,
    })
    assert.deepEqual(asv.work, { id: 'bible', title: 'The Bible' })
    const eddas = listed.find((entry) => entry.resource.id === 'edda-editions').resource
    assert.equal(eddas.category.id, 'myths-and-sagas')
    assert.deepEqual(eddas.work, { id: 'norse-eddas', title: 'The Norse Eddas' })
    for (const id of ['edda-poetic-nob', 'edda-poetic-nno']) {
      assert.deepEqual(listed.find((entry) => entry.resource.id === id).resource.work, { id: 'norse-eddas', title: 'The Norse Eddas' })
    }
    for (const id of ['heimskringla', 'heimskringla-nob', 'heimskringla-nno', 'heimskringla-non']) {
      assert.deepEqual(listed.find((entry) => entry.resource.id === id).resource.work, { id: 'heimskringla', title: 'Heimskringla' })
    }
    for (const id of ['eiriks-saga-rauda', 'eiriks-saga-rauda-nob', 'eiriks-saga-rauda-isl']) {
      const entry = listed.find((candidate) => candidate.resource.id === id).resource
      assert.equal(entry.category.id, 'travels-and-expeditions')
      assert.deepEqual(entry.work, { id: 'eiriks-saga-rauda', title: 'Eiríks saga rauða' })
    }
    assert.ok(listed.every((entry) => entry.resource.category !== null))
    assert.equal((await store.getResource('ebible-swef')).resource.work.title, 'The Bible')

    // Each resource carries the editions the corpus adapters read from it, so the Library
    // counts and names them as Reading lists them: the Odyssey resource holds the Greek text
    // and two English translations, the Eddas resource two books, a Bible resource one
    // edition in its own language, and a map none.
    const editionsOf = (id) => listed.find((entry) => entry.resource.id === id).resource.editions
    assert.deepEqual(editionsOf('odyssey-editions').map((edition) => [edition.corpusId, edition.language, edition.languageName]), [
      ['odyssey', 'grc', 'Ancient Greek'],
      ['odyssey', 'eng', 'English'],
      ['odyssey', 'eng', 'English'],
    ])
    assert.deepEqual(editionsOf('edda-editions').map((edition) => [edition.corpusLabel, edition.label]), [
      ['Poetic Edda', 'Bellows translation (1923)'],
      ['Prose Edda', 'Anderson translation (1880)'],
    ])
    assert.deepEqual(editionsOf('ebible-cmn-cu89t').map((edition) => [edition.corpusId, edition.languageName]), [['bible', 'Chinese (Traditional)']])
    assert.deepEqual(editionsOf('ebible-cmn-cu89s').map((edition) => edition.languageName), ['Chinese (Simplified)'])
    assert.deepEqual(editionsOf('world-history-atlas'), [])
    assert.deepEqual(editionsOf('bible-evidence'), [])
    // Every edition Reading lists belongs to exactly one listed resource.
    const listedEditionIds = listed.flatMap((entry) => entry.resource.editions.map((edition) => edition.id))
    const readingEditionIds = listCorpusEntries().flatMap((entry) => entry.adapter.editionsMetadata(releaseResourceCatalog).map((edition) => edition.id))
    assert.deepEqual([...listedEditionIds].sort(), [...readingEditionIds].sort())
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
