// The search status line (src/components/study/search-banner.ts), derived from each search
// answer: a ready answer never banners, a real build shows one progress line naming the book
// being added, an index that was never built is not "getting ready", and a failed build
// never sits above a working result list. Also the pure result helpers of src/domain/search.ts
// that every surface uses to open a result or add it to a note.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { SEARCH_ERROR_MESSAGE, searchBanner, searchBannerKind, searchBuildingMessage } = await import('../src/components/study/search-banner.ts')

test('a ready answer never banners — with or without results', () => {
  assert.equal(searchBannerKind('ready', true), null)
  assert.equal(searchBannerKind('ready', false), null)
  assert.equal(searchBanner({ indexStatus: 'ready', building: null }, false), null)
})

test('an index that was never built, or that a search will rebuild, is not shown as getting ready', () => {
  // The search that asks builds an empty index; its own answer says 'building' only while
  // that build is still running.
  for (const status of ['empty', 'stale']) {
    assert.equal(searchBannerKind(status, false), null)
    assert.equal(searchBannerKind(status, true), null)
  }
})

test('a real build shows one progress line, above results too, naming the book being added', () => {
  assert.equal(searchBannerKind('building', false), 'building')
  assert.equal(searchBannerKind('building', true), 'building')
  assert.deepEqual(
    searchBanner({ indexStatus: 'building', building: { bookLabel: 'The Three Musketeers' } }, true),
    { kind: 'building', message: 'Adding The Three Musketeers to search…' },
  )
})

test('a build with no single book says search is updating', () => {
  assert.equal(searchBuildingMessage(null), 'Updating search…')
  assert.equal(searchBuildingMessage(''), 'Updating search…')
  assert.deepEqual(searchBanner({ indexStatus: 'building', building: { bookLabel: null } }, false), { kind: 'building', message: 'Updating search…' })
  assert.deepEqual(searchBanner({ indexStatus: 'building' }, false), { kind: 'building', message: 'Updating search…' })
})

test('a failed build warns only when there are no results to contradict', () => {
  assert.equal(searchBannerKind('error', false), 'error')
  // The negative the criterion names: the error banner cannot appear above a working
  // result list.
  assert.equal(searchBannerKind('error', true), null)
  assert.deepEqual(searchBanner({ indexStatus: 'error', building: null }, false), { kind: 'error', message: SEARCH_ERROR_MESSAGE })
  assert.equal(searchBanner({ indexStatus: 'error', building: null }, true), null)
})

test('no answer yet stays silent rather than alarming', () => {
  assert.equal(searchBannerKind(null, true), null)
  assert.equal(searchBannerKind(undefined, false), null)
  assert.equal(searchBanner(null, false), null)
})

const { searchResultNoteItem, searchResultObject, searchResultsHeading } = await import('../src/domain/search.ts')

const passage = {
  kind: 'passage',
  key: 'passage:bible:bible:osis:GEN.2.8',
  title: 'Genesis 2:8',
  snippet: 'The LORD God planted a garden eastward, in Eden, and there he put the man whom he had formed.',
  occurrences: [{ start: 43, length: 4 }],
  score: 2,
  corpusId: 'bible',
  address: 'bible:osis:GEN.2.8',
  displayAddress: 'Genesis 2:8',
  editionId: 'web-updated',
  editions: ['web-updated', 'american-standard'],
  reference: { corpusId: 'bible', editionId: 'web-updated', start: 'bible:osis:GEN.2.8', end: 'bible:osis:GEN.2.8', displayAddress: 'Genesis 2:8' },
}
const place = { kind: 'entity', key: 'entity:bible:tipnr:Eden@Gen.2.8-Jol', title: 'Eden', snippet: '', occurrences: [], score: 2, entityId: 'bible:tipnr:Eden@Gen.2.8-Jol', detail: 'Place · 13 passages' }
const note = { kind: 'note', key: 'note:01M4H6KRMXAEGW755P29WPR4NJ', title: 'Rivers of Eden', snippet: '', occurrences: [], score: 2, noteId: '01M4H6KRMXAEGW755P29WPR4NJ' }
const readingNote = {
  kind: 'note', key: 'reading-note:bible:bible:osis:GEN.2.14', title: 'Genesis 2:14', snippet: '', occurrences: [], score: 2, readingNote: true,
  corpusId: 'bible', address: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14',
  reference: { corpusId: 'bible', editionId: '', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14' },
}

test('each result opens the thing it names: a passage or an older Reading note in Reading, a place its page, a note in Notes', () => {
  assert.deepEqual(searchResultObject(passage), { kind: 'passage', corpusId: 'bible', start: 'bible:osis:GEN.2.8', end: 'bible:osis:GEN.2.8' })
  assert.deepEqual(searchResultObject(place), { kind: 'entity', entityId: 'bible:tipnr:Eden@Gen.2.8-Jol' })
  assert.deepEqual(searchResultObject(note), { kind: 'note', noteId: '01M4H6KRMXAEGW755P29WPR4NJ' })
  assert.deepEqual(searchResultObject(readingNote), { kind: 'passage', corpusId: 'bible', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14' })
})

test('Add to note writes a passage as its chip with the edition the reader saw, and names a place or note by its title', () => {
  assert.deepEqual(searchResultNoteItem(passage), {
    target: { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:GEN.2.8', end: 'bible:osis:GEN.2.8', capturedFrom: { editionId: 'web-updated' } },
    label: 'Genesis 2:8',
  })
  assert.deepEqual(searchResultNoteItem(place), { target: { kind: 'entity', entityId: 'bible:tipnr:Eden@Gen.2.8-Jol' }, label: 'Eden' })
  assert.deepEqual(searchResultNoteItem(note), { target: { kind: 'note', noteId: '01M4H6KRMXAEGW755P29WPR4NJ' }, label: 'Rivers of Eden' })
  // An older Reading note has no edition of its own: its verse chip records none.
  assert.deepEqual(searchResultNoteItem(readingNote).target, { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14' })
})

test('a set of results is written under a short human heading', () => {
  assert.equal(searchResultsHeading('  Eden '), 'Eden — search results')
})

// A realm on the world map, pinned from a search of the installed world map for "Tang", and
// an undated notable place (Angkor) from a search for "Angkor".
const tang = {
  kind: 'feature', key: 'feature:territory:2520', title: 'Tang Dynasty', snippet: '', occurrences: [], score: 2,
  featureId: 'territory:2520', featureKind: 'realm', kindLabel: 'Realm', timeLabel: '623 CE – 910 CE', presentName: null,
  year: 661, startYear: 623, endYear: 910, detail: 'Realm · 623 CE – 910 CE',
}
const angkor = { ...tang, key: 'feature:landmark:Q163607', title: 'Angkor', featureId: 'landmark:Q163607', featureKind: 'find', kindLabel: 'City', timeLabel: 'No date recorded', year: null, startYear: null, endYear: null, detail: 'City · No date recorded' }

test('a map result opens the atlas at its year with it selected, and an undated place keeps the reader\'s year', () => {
  assert.deepEqual(searchResultObject(tang), { kind: 'feature', featureKind: 'realm', featureId: 'territory:2520', label: 'Tang Dynasty', year: 661 })
  assert.deepEqual(searchResultObject(angkor), { kind: 'feature', featureKind: 'find', featureId: 'landmark:Q163607', label: 'Angkor' })
  assert.equal(searchResultObject({ ...tang, featureId: undefined }), null)
})

const { SEARCH_MAP_BUILDING_MESSAGE, SEARCH_MAP_ERROR_MESSAGE, searchMapBanner } = await import('../src/components/study/search-banner.ts')

test('the map line: progress while its names are read, a warning only with nothing from the map shown, silence without a map', () => {
  assert.deepEqual(searchMapBanner('building', false), { kind: 'building', message: SEARCH_MAP_BUILDING_MESSAGE })
  assert.deepEqual(searchMapBanner('error', false), { kind: 'error', message: SEARCH_MAP_ERROR_MESSAGE })
  assert.equal(searchMapBanner('error', true), null)
  assert.equal(searchMapBanner('ready', false), null)
  assert.equal(searchMapBanner('unavailable', false), null)
  assert.equal(searchMapBanner(undefined, false), null)
})
