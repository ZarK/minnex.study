// The Library as a shelf (src/screens/library-shelf.ts), checked against the real reviewed
// catalog (server/resource-catalog.mjs) and the real book registry: every book in the catalog
// opens a book in Reading, On this device and Get more split the shelf without overlap, the
// shelf is sorted by subject with each work gathering its editions (by language) and its
// people and places, the counts count books as Reading lists them rather than resources or
// editions, each work and row says truly how many editions it holds and in which languages,
// a row shows a badge only when something is unusual, and Remove… says in words what stops
// working.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { listCorpusEntries, listWorks, listEditionsByResource } from '../server/corpus/corpus-registry.mjs'
import { describeResourcePlacement } from '../server/resource-categories.mjs'
// The shelf as its first Works fill it: the tests below name its books one by one.
import { firstCatalog as releaseResourceCatalog } from './helpers/first-works.mjs'
import { releaseResourceCatalog as fullCatalog } from '../server/resource-catalog.mjs'

const { ATLAS_LAYER_REQUESTS } = await import('../src/screens/app-routes.ts')

const {
  ALL_SUBJECTS,
  UPDATES_FILTER,
  addLabel,
  buildLibraryGroups,
  buildVersionDetailRows,
  collapseTierGroupItems,
  companionBookId,
  companionResourcesToAcquire,
  companionWorkStatus,
  corpusForResource,
  countLibraryItems,
  countOnDevice,
  deviceCountLine,
  formatBytes,
  formatDownloadAndDiskSize,
  formatFailureMessage,
  groupMapShelfItems,
  hasDeviceUpdate,
  hasLargerDiskSize,
  inLibraryTab,
  isCompanionEvidence,
  isOnDevice,
  isWorkFoldable,
  languagePreview,
  libraryAtlasLayer,
  libraryBadge,
  libraryMapPurpose,
  LIVE_UNREACHABLE_NOTE,
  libraryMetaLine,
  libraryReadTarget,
  librarySubjectOptions,
  libraryUse,
  liveServiceUnreachable,
  manualRecoveryHref,
  matchesLibraryFilter,
  matchesLibraryText,
  remainingStarterEntries,
  workCompanions,
  removalConsequence,
  removalConsequenceIn,
  resourceContentsLine,
  resourceEditionList,
  resourceNamesBadge,
  sanitizeLibraryError,
  starterSetSizeSummary,
  workContentsLine,
  workUpdateCount,
} = await import('../src/screens/library-shelf.ts')

// The catalog as GET /api/resources presents it (server/resource-store.mjs publicResource).
function publicResource(resource) {
  const { validator, assets, ...metadata } = resource
  return {
    ...metadata,
    ...describeResourcePlacement(resource),
    editions: listEditionsByResource(releaseResourceCatalog).get(resource.id) ?? [],
    delivery: resource.delivery ?? 'download',
    assets: assets.map(({ url, acquisition, ...asset }) => ({ ...asset, sourceUrl: url })),
    validationSummary: validator,
  }
}

function state(resourceId, overrides = {}) {
  return {
    resourceId, status: 'available', activeVersion: null, installedAt: null, attemptId: null, phase: 'idle',
    progress: null, validation: null, failure: null, updateComparison: null, updatedAt: null, ...overrides,
  }
}

const resources = releaseResourceCatalog.map(publicResource)
const byId = (id) => resources.find((resource) => resource.id === id)
const installed = (id, overrides = {}) => ({ resource: byId(id), state: state(id, { status: 'installed', activeVersion: '1', installedAt: '2026-10-01T09:00:00Z', ...overrides }) })
const available = (id, overrides = {}) => ({ resource: byId(id), state: state(id, overrides) })

// The books as GET /api/corpora lists them (server/corpus/corpus-service.mjs listCorpora).
const corpora = listCorpusEntries().map((entry) => ({
  id: entry.id,
  label: entry.label,
  scheme: entry.scheme,
  editions: entry.adapter.editionsMetadata(releaseResourceCatalog).map((edition) => ({
    id: edition.id, corpusId: entry.id, label: edition.label, language: edition.language, scheme: entry.scheme,
    rights: edition.rights, attribution: edition.attribution, sourceName: edition.sourceName, installed: false,
  })),
}))

test('every book in the catalog opens a book in Reading', () => {
  const books = resources.filter((resource) => resource.kind === 'corpus')
  assert.ok(books.length > 60)
  const unmatched = books.filter((resource) => corpusForResource(resource, corpora) === null).map((resource) => resource.id)
  assert.deepEqual(unmatched, [])
  assert.equal(corpusForResource(byId('american-standard'), corpora), 'bible')
  assert.equal(corpusForResource(byId('web-updated'), corpora), 'bible')
  assert.equal(corpusForResource(byId('odyssey-editions'), corpora), 'odyssey')
  assert.equal(corpusForResource(byId('three-musketeers'), corpora), 'historical-literature')
  // One download holds both Eddas; Read opens the first of them.
  assert.equal(corpusForResource(byId('edda-editions'), corpora), 'poetic-edda')
  assert.equal(corpusForResource(byId('world-history-atlas'), corpora), null)
})

test('On this device holds only downloaded offline items; online maps and indexing items stay in Get more', () => {
  const entries = [
    installed('american-standard'),
    available('web-updated'),
    available('world-settlements', { status: 'downloading', progress: { assets: [], completedBytes: 40, totalBytes: 100 } }),
    installed('world-history-atlas', { status: 'indexing', processingAction: 'install' }),
    { resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'online' }) },
  ]
  assert.deepEqual(entries.filter((entry) => inLibraryTab(entry, 'device')).map((entry) => entry.resource.id), ['american-standard'])
  assert.deepEqual(
    entries.filter((entry) => inLibraryTab(entry, 'get')).map((entry) => entry.resource.id),
    ['web-updated', 'world-settlements', 'world-history-atlas', 'open-historical-map'],
  )
  assert.equal(isOnDevice(entries[4]), false)
  assert.deepEqual(countOnDevice(entries), { books: 1, maps: 0, onlineMaps: 1 })
})

test('the counts count books as Reading lists them, and On this device never counts online maps', () => {
  const entries = [
    installed('american-standard'),
    installed('web-updated'),
    installed('ebible-swef'),
    installed('bible-evidence'),
    installed('edda-editions'),
    installed('world-history-atlas'),
    installed('historical-map'),
    { resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'online' }) },
  ]
  // The Bible once, the Poetic and the Prose Edda, two maps, and the online map.
  assert.equal(countLibraryItems(entries), 6)
  // On this device counts strictly downloaded offline books and maps; online maps are never counted as here.
  assert.deepEqual(countOnDevice(entries), { books: 3, maps: 2, onlineMaps: 1 })
  assert.equal(deviceCountLine(countOnDevice(entries)), '3 books and 2 maps on this device')
  assert.equal(deviceCountLine({ books: 1, maps: 0, onlineMaps: 0 }), '1 book on this device')
  assert.equal(deviceCountLine({ books: 0, maps: 1, onlineMaps: 2 }), '1 map on this device')
  assert.equal(deviceCountLine({ books: 0, maps: 0, onlineMaps: 1 }), 'No books or maps downloaded yet')
  assert.equal(deviceCountLine({ books: 0, maps: 0, onlineMaps: 0 }), 'No books or maps downloaded yet')
  // Every book edition in the catalog adds up to the books Reading lists.
  const books = resources.filter((resource) => resource.kind === 'corpus').map((resource) => available(resource.id))
  assert.ok(books.length > 60)
  assert.equal(countLibraryItems(books), listCorpusEntries().flatMap((entry) => listWorks(entry, releaseResourceCatalog)).length)
})

test('the shelf is sorted by subject, each work gathering its editions by language and its people and places', () => {
  const entries = resources.map((resource) => ({ resource, state: state(resource.id) }))
  const groups = buildLibraryGroups(entries)
  assert.deepEqual(groups.map((group) => group.label), ['Religions and scriptures', 'Classical', 'Myths and sagas', 'Historical novels', 'Histories and chronicles', 'Travels and expeditions', 'Maps'])
  const [scriptures, classical, myths, novels, histories, travels, maps] = groups

  // Religions and scriptures: one work, its editions by language, its people and places with it.
  assert.equal(scriptures.itemCount, 1)
  const [bible] = scriptures.sections[0].items
  assert.equal(bible.kind, 'work')
  assert.equal(bible.title, 'The Bible')
  const languages = bible.editionBuckets.map((bucket) => bucket.label)
  assert.deepEqual(languages, [...languages].sort((left, right) => left.localeCompare(right, 'en')))
  assert.ok(languages.includes('English') && languages.includes('Swahili') && languages.includes('Chinese (Simplified)'))
  assert.deepEqual(bible.companions.map((entry) => entry.resource.id), ['bible-evidence'])
  assert.equal(bible.editionCount, resources.filter((resource) => resource.work?.id === 'bible' && resource.kind === 'corpus').length)
  assert.equal(workContentsLine(bible), `${bible.editionCount} editions in ${bible.languages.length} languages`)

  // Classical: the Odyssey, one resource holding the Greek text and two English translations
  // (as Reading lists them), and its named places.
  assert.deepEqual(classical.sections[0].items.map((item) => item.title ?? item.entry.resource.title), ['Germania', 'The Odyssey'])
  const odyssey = classical.sections[0].items[1]
  assert.equal(odyssey.title, 'The Odyssey')
  assert.deepEqual(odyssey.editionBuckets.map((bucket) => [bucket.label, bucket.entries.map((entry) => entry.resource.id)]), [[null, ['odyssey-editions']]])
  assert.deepEqual(odyssey.companions.map((entry) => entry.resource.id), ['odyssey-annotations'])
  const odysseyEditions = corpora.find((corpus) => corpus.id === 'odyssey').editions
  assert.equal(odyssey.editionCount, odysseyEditions.length)
  assert.equal(workContentsLine(odyssey), '3 editions in Ancient Greek and English')

  // Multi-edition works gather their editions by language; the Norse Eddas work holds two books and says so.
  assert.deepEqual(myths.sections[0].items.map((item) => [item.kind, item.id]), [['work', 'heimskringla'], ['work', 'orkneyinga-saga'], ['work', 'norse-eddas'], ['resource', 'volsunga-saga']])
  assert.equal(myths.itemCount, 5)
  assert.equal(workContentsLine(myths.sections[0].items[2]), '2 books: Poetic Edda and Prose Edda · 4 editions in 3 languages')
  assert.equal(resourceContentsLine(byId('edda-editions')), '2 books: Poetic Edda and Prose Edda')
  assert.deepEqual(novels.sections[0].items.map((item) => [item.kind, item.id]), [
    ['resource', 'les-miserables'],
    ['resource', 'mhudi'],
    ['resource', 'robbery-under-arms'],
    ['resource', 'sui-tang-yanyi'],
    ['resource', 'three-kingdoms'],
    ['resource', 'count-of-monte-cristo'],
    ['resource', 'war-and-peace'],
  ])
  assert.deepEqual(novels.sections.slice(1).map((section) => section.label), ['Episodios nacionales', 'Rizal’s novels', 'The d’Artagnan Romances', 'The Marie-Antoinette Romances', 'The Trilogy', 'The Valois Romances'])
  assert.equal(novels.itemCount, 34)

  // Histories and chronicles, then travels and expeditions, each a row per book.
  assert.deepEqual(histories.sections[0].items.map((item) => item.id), ['early-lives-of-charlemagne'])
  assert.deepEqual(travels.sections[0].items.map((item) => item.id), ['bird-ladys-life-rocky-mountains', 'paa-ski-over-gronland'])
  assert.equal(resourceContentsLine(byId('three-musketeers')), null)

  // Maps: downloadable packs kept on this device, then online-only maps under "Online maps".
  assert.deepEqual(maps.sections.map((section) => section.label), [null, 'Online maps'])
  assert.equal(maps.sections[1].online, true)
  assert.deepEqual(maps.sections[1].items.map((item) => item.id), ['open-historical-map'])
  const mapTitles = maps.sections[0].items.map((item) => item.entry.resource.title)
  assert.deepEqual(mapTitles, [...mapTitles].sort((left, right) => left.localeCompare(right, 'en')))

  // Every resource lands exactly once.
  const placedIds = groups.flatMap((group) => group.sections.flatMap((section) => section.items.flatMap((item) => item.kind === 'resource'
    ? [item.entry.resource.id]
    : [...item.editionBuckets.flatMap((bucket) => bucket.entries), ...item.companions].map((entry) => entry.resource.id))))
  assert.equal(placedIds.length, resources.length)
  assert.equal(new Set(placedIds).size, resources.length)
})

test('a work with only its people and places in view says nothing about editions', () => {
  const [group] = buildLibraryGroups([available('odyssey-annotations')])
  assert.equal(group.label, 'Classical')
  const [work] = group.sections[0].items
  assert.deepEqual(work.editionBuckets, [])
  assert.equal(workContentsLine(work), null)
  assert.equal(workContentsLine({ editionCount: 2, languages: ['English'] }), '2 editions in English')
  assert.equal(workContentsLine({ editionCount: 8, languages: ['English', 'Swedish'] }), '8 editions in English and Swedish')
  assert.equal(workContentsLine({ editionCount: 7, languages: ['English', 'Norwegian (Bokmål)', 'Swedish'] }), '7 editions in 3 languages')
  assert.equal(workContentsLine({ editionCount: 3, languages: [] }), '3 editions')
})

test('a resource of several editions or books says what it holds, and lists each with the book it opens', () => {
  assert.equal(resourceContentsLine(byId('odyssey-editions')), '3 editions in Ancient Greek and English')
  const odyssey = resourceEditionList(byId('odyssey-editions'))
  assert.equal(odyssey.heading, 'Editions')
  assert.deepEqual(odyssey.items.map((item) => item.label), ['Greek (Perseus, ed. Allen)', 'Murray translation (Loeb Classical Library, 1919)', 'Butler translation (1900)'])
  assert.deepEqual(new Set(odyssey.items.map((item) => item.corpusId)), new Set(['odyssey']))
  const odysseyEditionIds = corpora.find((corpus) => corpus.id === 'odyssey').editions.map((edition) => edition.id)
  assert.deepEqual(odyssey.items.map((item) => item.editionId), odysseyEditionIds)
  // The two Eddas: each Read opens its own book, so the Prose Edda is one press away too.
  const eddas = resourceEditionList(byId('edda-editions'))
  assert.equal(eddas.heading, 'Books')
  assert.deepEqual(eddas.items.map((item) => [item.label, item.corpusId]), [
    ['Poetic Edda, Bellows translation (1923)', 'poetic-edda'],
    ['Prose Edda, Anderson translation (1880)', 'prose-edda'],
  ])
  for (const item of eddas.items) {
    assert.ok(corpora.find((corpus) => corpus.id === item.corpusId).editions.some((edition) => edition.id === item.editionId))
  }
  // One edition, or none (a map, people and places): the title says it all.
  assert.equal(resourceEditionList(byId('american-standard')), null)
  assert.equal(resourceContentsLine(byId('american-standard')), null)
  assert.equal(resourceContentsLine(byId('world-history-atlas')), null)
  assert.equal(resourceEditionList(byId('bible-evidence')), null)
})

test('a book whose catalog entry names no subject lands among the other books the server names', () => {
  const musketeers = releaseResourceCatalog.find((resource) => resource.id === 'three-musketeers')
  const loose = { resource: publicResource({ ...musketeers, id: 'loose-book', category: undefined }), state: state('loose-book') }
  const groups = buildLibraryGroups([loose, available('world-history-atlas')])
  assert.deepEqual(groups.map((group) => [group.id, group.label]), [['other-books', 'Other books'], ['maps', 'Maps']])
  assert.equal(countLibraryItems([loose]), 1)
})

test('a folded work names its first languages and how many more', () => {
  assert.equal(languagePreview([]), '')
  assert.equal(languagePreview(['English']), 'English')
  assert.equal(languagePreview(['English', 'Swedish']), 'English and Swedish')
  assert.equal(languagePreview(['A', 'B', 'C', 'D', 'E', 'F', 'G']), 'A, B, C, D, E, F and G')
  assert.equal(languagePreview(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']), 'A, B, C, D, E, F and 2 more')
})

test('the subject chips count what the open tab shows, and the filter narrows by subject and by words', () => {
  const all = resources.map((resource) => available(resource.id))
  const asv = installed('american-standard')
  const map = installed('world-history-atlas')
  const ohm = { resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'online' }) }
  const tab = [asv, installed('web-updated'), installed('bible-evidence'), map, ohm]
  assert.deepEqual(librarySubjectOptions(all, tab, ALL_SUBJECTS).map((option) => [option.label, option.count]), [
    ['All', 3],
    ['Religions and scriptures', 1],
    ['Maps', 2],
  ])
  // A chosen subject with nothing in this tab keeps its chip.
  assert.deepEqual(librarySubjectOptions(all, tab, 'historical-novels').map((option) => [option.label, option.count]), [
    ['All', 3],
    ['Religions and scriptures', 1],
    ['Historical novels', 0],
    ['Maps', 2],
  ])
  assert.deepEqual([asv, map, ohm].filter((entry) => matchesLibraryFilter(entry, 'maps')).map((entry) => entry.resource.id), ['world-history-atlas', 'open-historical-map'])
  assert.equal(matchesLibraryFilter(installed('bible-evidence'), 'religions-and-scriptures'), true)
  assert.equal(matchesLibraryFilter(asv, ALL_SUBJECTS), true)
  assert.equal(matchesLibraryText(asv, 'ebible'), true)
  assert.equal(matchesLibraryText(asv, 'american standard'), true)
  assert.equal(matchesLibraryText(asv, 'musketeers'), false)
  // Words find the work and the subject too, and each edition a resource holds by its name,
  // its book, and its language.
  assert.equal(matchesLibraryText(available('ebible-swhulb'), 'the bible'), true)
  assert.equal(matchesLibraryText(installed('edda-editions'), 'sagas'), true)
  assert.equal(matchesLibraryText(available('ebible-swhulb'), 'swahili'), true)
  assert.equal(matchesLibraryText(installed('odyssey-editions'), 'english'), true)
  assert.equal(matchesLibraryText(installed('odyssey-editions'), 'murray'), true)
  assert.equal(matchesLibraryText(installed('edda-editions'), 'prose edda'), true)
  assert.equal(matchesLibraryText(installed('odyssey-editions'), 'swahili'), false)
})

test('Read on one edition opens that edition of its book', () => {
  assert.deepEqual(libraryReadTarget(byId('ebible-swef'), corpora), { corpusId: 'bible', workId: 'bible', editionId: 'ebible-swef' })
  assert.deepEqual(libraryReadTarget(byId('three-musketeers'), corpora), { corpusId: 'historical-literature', workId: 'three-musketeers', editionId: 'robson-standard-ebooks' })
  assert.deepEqual(libraryReadTarget(byId('edda-editions'), corpora), { corpusId: 'poetic-edda', workId: 'poetic-edda', editionId: 'bellows-1923' })
  assert.equal(libraryReadTarget(byId('world-history-atlas'), corpora), null)
  // Every book edition in the catalog names an edition Reading lists for its book.
  for (const resource of resources.filter((candidate) => candidate.kind === 'corpus')) {
    const target = libraryReadTarget(resource, corpora)
    assert.ok(target?.editionId, resource.id)
    assert.ok(corpora.find((corpus) => corpus.id === target.corpusId)?.editions.some((edition) => edition.id === target.editionId), resource.id)
  }
})

test('an online map that cannot be reached says so plainly and offers nothing to show', () => {
  const unreachable = { resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'unavailable', failure: { code: 'source-unreachable', message: 'OpenHistoricalMap TileJSON returned HTTP 403.' } }) }
  assert.equal(liveServiceUnreachable(unreachable, true), true)
  // Offline, the badge already says it needs a connection.
  assert.equal(liveServiceUnreachable(unreachable, false), false)
  assert.equal(liveServiceUnreachable({ resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'online' }) }, true), false)
  assert.equal(liveServiceUnreachable(installed('american-standard'), true), false)
  assert.doesNotMatch(LIVE_UNREACHABLE_NOTE, /TileJSON|HTTP|d{3}/)
})

test('each row has one use: Read a book, Open people & places, Open lineage, Show a map on the atlas', () => {
  assert.equal(libraryUse(byId('american-standard')).label, 'Read')
  assert.equal(libraryUse(byId('bible-evidence')).label, 'Open')
  assert.deepEqual(libraryUse(byId('lineage')), { kind: 'lineage', label: 'Open lineage' })
  assert.equal(libraryAtlasLayer(byId('lineage')), null)
  assert.equal(libraryUse(byId('world-settlements')).label, 'Show on atlas')
  assert.equal(libraryUse(byId('open-historical-map')).label, 'Show on atlas')
  assert.equal(libraryMetaLine(byId('american-standard')), 'eBible.org · 2.9 MB')
  assert.equal(libraryMetaLine(byId('open-historical-map')), 'OpenHistoricalMap · Online')
  assert.equal(formatBytes(3_266_753), '3.3 MB')
  assert.equal(formatBytes(null), null)
})

test('Open on a work’s people and places opens that book’s names; Show on atlas turns that map’s layer on', () => {
  const shelf = resources.map((resource) => available(resource.id))
  // The book comes from the work's own editions, never from a title.
  assert.equal(companionBookId(available('odyssey-annotations'), shelf), 'odyssey')
  assert.equal(companionBookId(available('bible-evidence'), shelf), 'bible')
  // A resource outside any work names no single book.
  assert.equal(companionBookId(available('edda-editions'), shelf), null)
  // Every map the Library offers turns on what it draws, and the atlas understands each request.
  const maps = resources.filter((resource) => libraryUse(resource).kind === 'atlas')
  assert.ok(maps.length >= 7)
  for (const map of maps) {
    const layer = libraryAtlasLayer(map)
    assert.ok(layer, `${map.id} names a layer`)
    assert.ok(ATLAS_LAYER_REQUESTS.includes(layer), `${map.id}: ${layer}`)
  }
  assert.equal(libraryAtlasLayer(byId('world-settlements')), 'settlements')
  assert.equal(byId('environment-layers'), undefined)
  assert.equal(libraryAtlasLayer(byId('open-historical-map')), 'live')
  assert.equal(libraryAtlasLayer(byId('american-standard')), null)
})

test('every summary a reader sees on the shelf is plain language', () => {
  // The words that belong to the data system, kept in each resource's source, scope, rights,
  // and attribution fields, never in the line a reader reads first.
  const technical = /\b(usfm|cts|corpus|corpora|pinned|gazetteer|versification|metadata|vector tiles?|reproducible|optional|pack|resource)\b/i
  for (const resource of resources) {
    assert.doesNotMatch(resource.summary, technical, `${resource.id}: ${resource.summary}`)
    assert.doesNotMatch(resource.summary, /local file|separately built/i, resource.id)
  }
  // The source names and rights stay in their own fields.
  assert.equal(byId('odyssey-editions').sourceName, 'Perseus Digital Library')
  assert.match(byId('bible-evidence').attribution, /STEP Bible/)
  assert.match(byId('open-historical-map').summary, /OpenHistoricalMap/)
})

test('a badge appears only when something is unusual', () => {
  assert.equal(libraryBadge(installed('american-standard'), true), null)
  assert.equal(libraryBadge(available('american-standard'), true), null)
  assert.deepEqual(libraryBadge(available('world-settlements', { status: 'downloading', progress: { assets: [], completedBytes: 40, totalBytes: 100 } }), true), { label: 'Downloading 40%', tone: 'information' })
  assert.deepEqual(libraryBadge(available('world-settlements', { status: 'paused' }), true), { label: 'Paused', tone: 'warning' })
  assert.deepEqual(libraryBadge(available('world-settlements', { status: 'error', failure: { code: 'source-unreachable', message: 'The source could not be reached.' } }), true), { label: 'Failed', tone: 'error' })
  assert.deepEqual(libraryBadge(installed('web-updated', { status: 'update-available' }), true), { label: 'Update ready', tone: 'information' })
  // An edition the publisher changed before it was ever added is checked before adding.
  assert.deepEqual(libraryBadge(available('web-updated', { status: 'update-available' }), true), { label: 'Newer version to check', tone: 'warning' })
  const ohm = { resource: byId('open-historical-map'), state: state('open-historical-map', { status: 'online' }) }
  assert.equal(libraryBadge(ohm, true), null)
  assert.deepEqual(libraryBadge(ohm, false), { label: 'Needs a connection', tone: 'neutral' })
})

test('Remove… says in words what stops working, and that notes stay', () => {
  assert.equal(removalConsequence(byId('american-standard').dependentCapabilities), 'Removing this turns off Bible reading, comparison and search. Your notes stay.')
  assert.equal(removalConsequence(byId('three-musketeers').dependentCapabilities), 'Removing this turns off Three Musketeers reading, search and names, places, and journey. Your notes stay.')
  assert.equal(removalConsequence(byId('world-history-atlas').dependentCapabilities), 'Removing this turns off worldwide atlas, travel through time and explore places and realms. Your notes stay.')
  assert.equal(removalConsequence(byId('world-settlements').dependentCapabilities), 'Removing this turns off cities and capitals through time. Your notes stay.')
  assert.equal(removalConsequence(byId('open-historical-map').dependentCapabilities), 'Removing this turns off live historical layer, historical time filtering and OpenHistoricalMap feature inspection. Your notes stay.')
  assert.equal(removalConsequence([]), 'Removing this takes it off this device. Your notes stay.')
})

test('removing one edition of a book that has others here says the book stays readable', () => {
  const eight = ['web-updated', 'american-standard', 'ebible-eng-kjv', 'ebible-engwebster', 'ebible-eng-rv', 'ebible-noblb', 'ebible-swef', 'ebible-tonnt'].filter(byId)
  const entries = [...eight.map((id) => installed(id)), installed('bible-evidence'), installed('odyssey-editions')]
  const swedish = entries.find((entry) => entry.resource.id === 'ebible-swef')
  assert.equal(removalConsequenceIn(swedish, entries), `Removing this takes Svenska Folkbibeln 2015 off this device. The Bible stays readable in ${eight.length - 1} other editions. Your notes stay.`)
  // Two left: named. One left: named, and the page loses its second column.
  const three = [installed('web-updated'), installed('ebible-eng-kjv'), installed('ebible-swef')]
  assert.equal(removalConsequenceIn(three[2], three), 'Removing this takes Svenska Folkbibeln 2015 off this device. The Bible stays readable in World English Bible Updated and King James Version with Apocrypha. Your notes stay.')
  const two = [installed('web-updated'), installed('ebible-swef')]
  assert.equal(removalConsequenceIn(two[1], two), 'Removing this takes Svenska Folkbibeln 2015 off this device. The Bible stays readable in World English Bible Updated, without a second edition beside it. Your notes stay.')
  // The last edition of a book turns its reading off; editions not on this device, or going
  // away themselves, do not count.
  const last = [installed('ebible-swef'), available('web-updated'), installed('ebible-eng-kjv', { status: 'removing' })]
  assert.equal(removalConsequenceIn(last[0], last), 'Removing this turns off Bible reading, comparison and search. Your notes stay.')
  // A resource that holds no book says what it turns off, whatever else is here.
  assert.equal(removalConsequenceIn(installed('bible-evidence'), entries), removalConsequence(byId('bible-evidence').dependentCapabilities))
  assert.equal(removalConsequenceIn(installed('edda-editions'), [installed('edda-editions')]), removalConsequence(byId('edda-editions').dependentCapabilities))
})

test('download verb is unified as Download, and honest download + disk sizes show when disk is much larger', () => {
  assert.equal(addLabel(byId('american-standard'), '2.9 MB'), 'Download · 2.9 MB')
  assert.equal(addLabel(byId('bible-evidence'), '134 MB'), 'Download · 134 MB')
  assert.equal(addLabel(byId('world-history-atlas'), '74 MB'), 'Download · 74 MB')
  assert.equal(addLabel(byId('world-history-atlas'), null), 'Download')

  assert.equal(hasLargerDiskSize(74_328_267, 900_000_000), true)
  assert.equal(hasLargerDiskSize(2_900_000, 6_000_000), false)
  assert.equal(formatDownloadAndDiskSize(74_328_267, 900_000_000), '74 MB download · 900 MB on disk')
  assert.equal(formatDownloadAndDiskSize(536_314_607, 1_600_000_000), '536 MB download · 1.6 GB on disk')
  assert.equal(formatDownloadAndDiskSize(2_900_000, 6_000_000), '2.9 MB')

  const atlas = byId('world-history-atlas')
  assert.match(libraryMetaLine(atlas), /79 MB download · 900 MB on disk/)
  const terrain = byId('world-terrain-relief')
  assert.match(libraryMetaLine(terrain), /278 MB/)

  // Real starter set combined download + disk footprint (9 World Atlas packs incl. prebuilt index & city art + 11 starter book/evidence packs).
  const starters = fullCatalog
    .filter((resource) => resource.starter)
    .map((resource) => ({ resource: { ...resource, delivery: resource.delivery ?? 'download' }, state: state(resource.id) }))
  assert.equal(starterSetSizeSummary(starters), '1.1 GB download · 3.7 GB on disk')
})

test('pre-processed names badges surface people and places counts directly on shelf rows', () => {
  assert.equal(resourceNamesBadge({ status: 'reviewed', people: 26, places: 36 }), '26 people · 36 places')
  assert.equal(resourceNamesBadge({ status: 'found', people: 248, places: 94, events: 12, groups: 30 }), '248 people · 94 places')
  assert.equal(resourceNamesBadge({ status: 'found', people: 1, places: 1, events: 0, groups: 0 }), '1 person · 1 place')
  assert.equal(resourceNamesBadge({ status: 'found', people: 0, places: 14, events: 0, groups: 0 }), '14 places')
  assert.equal(resourceNamesBadge({ status: 'found', people: 0, places: 0, events: 5, groups: 0 }), null)
  assert.equal(resourceNamesBadge({ status: 'none' }), null)
  assert.equal(resourceNamesBadge(undefined), null)
})

test('indexing status reports Building index / Updating index instead of static Finishing', () => {
  assert.deepEqual(
    libraryBadge(installed('world-history-atlas', { status: 'indexing', processingAction: 'install' }), true),
    { label: 'Building index', tone: 'information' },
  )
  assert.deepEqual(
    libraryBadge(available('world-history-atlas', { status: 'indexing', processingAction: 'remove' }), true),
    { label: 'Updating index', tone: 'information' },
  )
  assert.deepEqual(
    libraryBadge(available('world-history-atlas', { status: 'activating' }), true),
    { label: 'Finishing', tone: 'information' },
  )
})

test('Verification & details merges identical Reviewed/Published/On-device version rows unless they differ', () => {
  const aligned = available('world-history-atlas')
  assert.deepEqual(buildVersionDetailRows(aligned), [{ label: 'Version', value: aligned.resource.reviewedVersion }])

  const installedAligned = {
    ...aligned,
    state: { ...aligned.state, status: 'installed', activeVersion: aligned.resource.reviewedVersion },
  }
  assert.deepEqual(buildVersionDetailRows(installedAligned), [{ label: 'Version', value: aligned.resource.reviewedVersion }])

  const behindInstalled = {
    ...aligned,
    state: { ...aligned.state, status: 'update-available', activeVersion: 'old-version' },
  }
  assert.deepEqual(buildVersionDetailRows(behindInstalled), [
    { label: 'Version on this device', value: 'old-version' },
    { label: 'Available version', value: aligned.resource.publishedVersion },
  ])

  const drifted = {
    resource: { ...aligned.resource, reviewedVersion: 'v1', publishedVersion: 'v2' },
    state: { ...aligned.state, status: 'update-available', activeVersion: 'v1' },
  }
  assert.deepEqual(buildVersionDetailRows(drifted), [
    { label: 'Reviewed version', value: 'v1' },
    { label: 'Published version', value: 'v2' },
    { label: 'Version on this device', value: 'v1' },
  ])
})

test('error formatting and manual recovery links stay plain and never expose raw path errors', () => {
  const escaped = available('world-history-atlas', {
    status: 'error',
    failure: { code: 'incompatible', message: 'The reviewed local source path escapes the application source tree.' },
  })
  const formatted = formatFailureMessage(escaped, false)
  assert.doesNotMatch(formatted, /escapes|source tree|managed storage/i)
  assert.match(formatted, /could not be verified/i)

  const sanitized = sanitizeLibraryError('The reviewed local source path escapes the application source tree.', 'Try again.')
  assert.equal(sanitized, 'Try again.')
  assert.equal(sanitizeLibraryError('Check your network connection.'), 'Check your network connection.')

  assert.equal(manualRecoveryHref({ publisherPage: 'https://example.org/download', url: 'https://example.org/file.zip' }), 'https://example.org/download')
  assert.equal(manualRecoveryHref({ publisherPage: '', url: 'https://example.org/file.zip' }), 'https://example.org/file.zip')
  assert.equal(manualRecoveryHref({ publisherPage: 'file:///etc/passwd', url: 'javascript:alert(1)' }), null)
})

test('ResourceLibraryWorkspace wires Wave C UX contracts cleanly', async () => {
  const source = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(source, /No books or maps downloaded yet\./)
  assert.match(source, /Browse catalog/)
  assert.match(source, /Building offline index…/)
  assert.match(source, /Licensed for non-commercial use only\./)
  assert.match(source, /Non-commercial/)
  assert.match(source, /Verification & details/)
  assert.match(source, /view: 'lineage'/)
  assert.match(source, /\[scrollbar-width:none\]/)
  assert.doesNotMatch(source, /Add the starter set|Review and add/)
})

test('Updates filter chip isolates update-available on-device entries and unfolds long works', () => {
  const all = resources.map((resource) => available(resource.id))
  const mhudiUpdate = installed('mhudi', { status: 'update-available' })
  const asvUpdate = installed('american-standard', { status: 'update-available' })
  const webUpToDate = installed('web-updated')
  const mapUpToDate = installed('world-history-atlas')
  const neverInstalledDrift = available('odyssey-editions', { status: 'update-available' })

  const deviceEntries = [mhudiUpdate, asvUpdate, webUpToDate, mapUpToDate]
  assert.equal(hasDeviceUpdate(mhudiUpdate), true)
  assert.equal(hasDeviceUpdate(webUpToDate), false)
  assert.equal(hasDeviceUpdate(neverInstalledDrift), false, 'never-installed update-available is not a device update')

  const chips = librarySubjectOptions(all, deviceEntries, ALL_SUBJECTS)
  assert.deepEqual(chips.slice(0, 2), [
    { value: ALL_SUBJECTS, label: 'All', count: 3 },
    { value: UPDATES_FILTER, label: 'Updates', count: 2 },
  ], 'Updates chip sits right after All with the exact count of updatable items')

  const filtered = deviceEntries.filter((entry) => matchesLibraryFilter(entry, UPDATES_FILTER))
  assert.deepEqual(filtered.map((entry) => entry.resource.id), ['mhudi', 'american-standard'])

  // Folded long work reports its pending update count and auto-unfolds when filtering by Updates.
  const bibleEditions = resources
    .filter((resource) => resource.work?.id === 'bible' && resource.kind === 'corpus')
    .slice(0, 15)
    .map((resource, index) => installed(resource.id, index < 2 ? { status: 'update-available' } : {}))
  const [group] = buildLibraryGroups(bibleEditions)
  const [bibleWork] = group.sections[0].items
  assert.equal(workUpdateCount(bibleWork), 2)
  assert.equal(isWorkFoldable(bibleWork, { textFiltered: false, filter: ALL_SUBJECTS, hasActiveEntry: false }), true)
  assert.equal(isWorkFoldable(bibleWork, { textFiltered: false, filter: UPDATES_FILTER, hasActiveEntry: false }), false)
})

test('ResourceLibraryWorkspace shows Update controls, Show updates banner action, and never loops autoCopyStarted on error', async () => {
  const workspaceSource = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
  const apiSource = await readFile(new URL('../src/resources/resource-api.ts', import.meta.url), 'utf8')
  assert.match(workspaceSource, /Show updates/)
  assert.match(workspaceSource, /UPDATES_FILTER/)
  assert.match(workspaceSource, /accessibleLabel=\{`Update \$\{entry\.resource\.title\}`\}/)
  assert.match(workspaceSource, /updates ready/)
  assert.doesNotMatch(workspaceSource, /autoCopyStarted\.current\.delete\(/, 'autoCopyStarted must not delete ids in .catch() and cause an infinite offer-folder retry loop')
  assert.match(workspaceSource, /handleOfferPublisherFolder\(entry,\s*\{\s*silent:\s*true\s*\}\)/)
  assert.match(apiSource, /if \(!silent\) setProblem/)
})

test('companion evidence packs stay out of both Library tabs as standalone items and attach only as quiet work metadata/status', () => {
  const allEntries = [
    installed('odyssey-editions'),
    available('odyssey-annotations'),
    installed('american-standard'),
    available('bible-evidence'),
    available('world-history-atlas'),
  ]
  assert.equal(isCompanionEvidence(available('odyssey-annotations')), true)
  assert.equal(isCompanionEvidence(available('bible-evidence')), true)
  assert.equal(isCompanionEvidence(installed('odyssey-editions')), false)

  // Neither tab ever lists Odyssey people & places or Bible people & places as standalone fetchable items.
  assert.deepEqual(allEntries.filter((entry) => inLibraryTab(entry, 'device')).map((entry) => entry.resource.id), ['odyssey-editions', 'american-standard'])
  assert.deepEqual(allEntries.filter((entry) => inLibraryTab(entry, 'get')).map((entry) => entry.resource.id), ['world-history-atlas'])
  assert.equal(inLibraryTab(installed('odyssey-annotations'), 'device'), false)
  assert.equal(inLibraryTab(installed('bible-evidence'), 'device'), false)
  assert.deepEqual(countOnDevice(allEntries), { books: 2, maps: 0, onlineMaps: 0 })
  // An orphan companion evidence pack alone never inflates book counts.
  assert.deepEqual(countOnDevice([installed('odyssey-annotations')]), { books: 0, maps: 0, onlineMaps: 0 })

  // Companion metadata attaches onto each visible work (both On this device and Get more) without inflating item counts.
  const deviceEntries = allEntries.filter((entry) => inLibraryTab(entry, 'device'))
  const groups = buildLibraryGroups(deviceEntries, { companionPool: allEntries })
  const classical = groups.find((group) => group.id === 'classical')
  const scriptures = groups.find((group) => group.id === 'religions-and-scriptures')
  assert.equal(classical.itemCount, 1)
  assert.equal(scriptures.itemCount, 1)
  assert.deepEqual(classical.sections[0].items[0].companions.map((entry) => entry.resource.id), ['odyssey-annotations'])
  assert.deepEqual(scriptures.sections[0].items[0].companions.map((entry) => entry.resource.id), ['bible-evidence'])

  // Companion work status stays quiet for available & installed, surfaces calm progress while
  // downloading/indexing, and offers Retry/Resume when errored or paused.
  assert.equal(companionWorkStatus(available('odyssey-annotations')), null)
  assert.equal(companionWorkStatus(installed('odyssey-annotations')), null)
  assert.deepEqual(
    companionWorkStatus(available('odyssey-annotations', { status: 'downloading', progress: { assets: [], completedBytes: 420, totalBytes: 1000 } })),
    { kind: 'active', label: 'Fetching people & places (42%)…' },
  )
  assert.deepEqual(
    companionWorkStatus(installed('odyssey-annotations', { status: 'indexing', processingAction: 'install' })),
    { kind: 'active', label: 'Indexing people & places…' },
  )
  assert.deepEqual(
    companionWorkStatus(available('bible-evidence', { status: 'paused' })),
    { kind: 'paused', label: 'People & places download paused.', actionLabel: 'Resume' },
  )
  assert.deepEqual(
    companionWorkStatus(available('bible-evidence', { status: 'error', failure: { code: 'source-unreachable', message: 'Offline' } })),
    { kind: 'error', label: 'People & places couldn’t be fetched.', actionLabel: 'Retry' },
  )

  // Companion without any visible edition is never attached.
  assert.deepEqual(workCompanions('odyssey', [], [available('odyssey-annotations')]), [])
})

test('ResourceLibraryWorkspace hides companion fetch rows, renders inline work companion status, auto-acquires companions for any corpus work, guards checkForUpdates, and toasts updateAll errors', async () => {
  const source = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(source, /buildLibraryGroups\(visibleEntries, filter !== UPDATES_FILTER \? \{ companionPool: library\.entries \} : undefined\)/)
  assert.doesNotMatch(source, /COMPANION_BUCKET_LABEL/, 'LibraryWork must never render companions as standalone fetch rows')
  assert.match(source, /<CompanionStatusNote/)
  assert.match(source, /companionResourcesToAcquire\(entry,\s*library\.entries\)/)
  assert.match(source, /visibleStarterEntries = starterEntries\.filter\(\(entry\) => !isCompanionEvidence\(entry\)\)/)
  assert.match(source, /if \(checkingUpdates \|\| checkingUpdatesRef\.current\) return/)
  assert.match(source, /Could not update \$\{failures\[0\]\.title\}: \$\{failures\[0\]\.reason\}/)
  assert.doesNotMatch(source, /catch\s*\{\s*\/\/ It stays in the list/, 'updateAll must surface failures calmly instead of silently swallowing errors')
})

test('failed starter packs are never subtracted from the starter banner remaining size', () => {
  const starters = fullCatalog
    .filter((resource) => resource.starter)
    .map((resource) => ({ resource: { ...resource, delivery: resource.delivery ?? 'download' }, state: state(resource.id) }))
  const baselineSummary = starterSetSizeSummary(remainingStarterEntries(starters))
  assert.equal(baselineSummary, '1.1 GB download · 3.7 GB on disk')

  // Simulate World history map (79 MB / 900 MB disk) and Rulers and families failing with error status.
  const withFailures = starters.map((entry) => (
    entry.resource.id === 'world-history-atlas' || entry.resource.id === 'lineage'
      ? { ...entry, state: { ...entry.state, status: 'error', failure: { code: 'incompatible', message: 'Failed' } } }
      : entry
  ))
  const afterFailure = remainingStarterEntries(withFailures)
  assert.equal(afterFailure.length, starters.length)
  assert.equal(starterSetSizeSummary(afterFailure), baselineSummary)

  // An installed starter pack IS subtracted cleanly.
  const withInstalled = starters.map((entry) => (
    entry.resource.id === 'world-history-atlas'
      ? { ...entry, state: { ...entry.state, status: 'installed', activeVersion: '2026-12-28' } }
      : entry
  ))
  assert.equal(remainingStarterEntries(withInstalled).length, starters.length - 1)
})

test('multi-tier map packs collapse into one row with variants and carry clear purpose badges and subgroups', () => {
  const mapEntries = fullCatalog
    .filter((resource) => !resource.held && resource.category === 'maps')
    .map((resource) => ({
      resource: publicResource(resource),
      state: state(resource.id, resource.delivery === 'live' ? { status: 'online' } : {}),
    }))
  const [mapsGroup] = buildLibraryGroups(mapEntries)
  const storedItems = mapsGroup.sections[0].items
  const collapsed = collapseTierGroupItems(storedItems)

  // World terrain relief (Default 278 MB + Compact 82 MB) collapses into ONE row!
  const terrainRows = collapsed.filter((item) => item.kind === 'tier-group' && item.tierGroup === 'terrain-relief')
  assert.equal(terrainRows.length, 1)
  assert.deepEqual(terrainRows[0].variants.map((v) => v.resource.id), ['world-terrain-relief', 'world-terrain-relief-low'])
  assert.equal(terrainRows[0].primary.resource.id, 'world-terrain-relief')
  assert.equal(collapsed.some((item) => item.kind === 'resource' && item.entry.resource.tierGroup === 'terrain-relief'), false)

  // OpenHistoricalMap (offline) (Full 429 MB + Dated borders 189 MB) also collapses into ONE row!
  const ohmRows = collapsed.filter((item) => item.kind === 'tier-group' && item.tierGroup === 'ohm-offline')
  assert.equal(ohmRows.length, 1)
  assert.deepEqual(ohmRows[0].variants.map((v) => v.resource.id), ['ohm-offline', 'ohm-boundaries'])

  // Clear purpose badges & sub-groups make Rulers & Lineage and Core map unmistakable
  assert.equal(libraryMapPurpose(byId('lineage'))?.badge, 'Rulers & Lineage')
  assert.equal(libraryMapPurpose(byId('world-history-atlas'))?.badge, 'Core map')
  assert.equal(libraryMapPurpose(byId('world-terrain-relief'))?.badge, 'Terrain shading')
  assert.equal(libraryMapPurpose(byId('open-historical-map'))?.badge, 'Online overlay')

  const subgroups = groupMapShelfItems(collapsed)
  assert.deepEqual(subgroups.map((group) => group.label), [
    'Core atlas & rulers',
    'Places & cities',
    'Terrain & illustrations',
    'Detailed offline maps',
  ])
  assert.ok(subgroups[0].items.some((item) => item.kind === 'resource' && item.entry.resource.id === 'lineage'))
  assert.ok(subgroups[0].items.some((item) => item.kind === 'resource' && item.entry.resource.id === 'world-history-atlas'))
})

test('formatFailureMessage gives clear, distinct explanations for DNS, redirects, proxies, folder checks, and checksum errors', () => {
  const dnsBlocked = available('lineage', {
    status: 'error',
    failure: { code: 'incompatible', message: 'The reviewed source resolved to a non-public network address.', details: { reason: 'non-public-dns' } },
  })
  assert.match(formatFailureMessage(dnsBlocked, false), /private or blocked network address/i)
  assert.match(formatFailureMessage(dnsBlocked, false), /logs\/study\.log/)

  const redirectBlocked = available('lineage', {
    status: 'error',
    failure: { code: 'incompatible', message: 'The reviewed source attempted an unapproved redirect.', details: { location: 'https://evil.example/' } },
  })
  assert.match(formatFailureMessage(redirectBlocked, false), /redirected to an unexpected address/i)

  const proxyBlocked = available('world-history-atlas', {
    status: 'error',
    failure: { code: 'source-unreachable', message: 'Proxy refused connection to github.com (HTTP 407).', details: { proxyHost: 'proxy.corp' } },
  })
  assert.match(formatFailureMessage(proxyBlocked, false), /network proxy blocked/i)

  const corrupt = available('world-history-atlas', {
    status: 'error',
    failure: { code: 'corrupt', message: 'Checksum mismatch' },
  })
  assert.match(formatFailureMessage(corrupt, false), /checksum verification/i)
})

test('acquiring world-history-atlas automatically pairs historical-map while available so continents always render beneath realms', async () => {
  const worldAtlas = available('world-history-atlas')
  const historicalMapAvailable = available('historical-map')
  const odyssey = available('odyssey-editions')
  const odysseyNotes = available('odyssey-annotations')

  // Acquiring world-history-atlas while historical-map is still available pulls historical-map alongside it.
  assert.deepEqual(
    companionResourcesToAcquire(worldAtlas, [worldAtlas, historicalMapAvailable, odyssey, odysseyNotes]).map((entry) => entry.resource.id),
    ['historical-map'],
  )

  // Already installed, downloading, queued, paused, or errored historical-map is not re-acquired.
  for (const existing of [
    installed('historical-map'),
    available('historical-map', { status: 'downloading' }),
    available('historical-map', { status: 'queued' }),
    available('historical-map', { status: 'paused' }),
    available('historical-map', { status: 'error' }),
  ]) {
    assert.deepEqual(
      companionResourcesToAcquire(worldAtlas, [worldAtlas, existing]).map((entry) => entry.resource.id),
      [],
    )
  }

  // Book acquisition continues to pull its companion evidence pack when available.
  assert.deepEqual(
    companionResourcesToAcquire(odyssey, [worldAtlas, historicalMapAvailable, odyssey, odysseyNotes]).map((entry) => entry.resource.id),
    ['odyssey-annotations'],
  )
  assert.deepEqual(
    companionResourcesToAcquire(historicalMapAvailable, [worldAtlas, historicalMapAvailable]).map((entry) => entry.resource.id),
    [],
  )

  // Both ResourceLibraryWorkspace and AtlasWorkspace empty-state download wire companionResourcesToAcquire.
  const librarySource = await readFile(new URL('../src/screens/ResourceLibraryWorkspace.tsx', import.meta.url), 'utf8')
  const atlasSource = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(librarySource, /companionResourcesToAcquire\(entry,\s*library\.entries\)/)
  assert.match(librarySource, /companionResourcesToAcquire\(worldHistoryMapEntry,\s*library\.entries\)/)
  assert.match(atlasSource, /companionResourcesToAcquire\(entry,\s*library\.entries\)/)
})
