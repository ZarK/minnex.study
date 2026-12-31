// The search results page's pure parts (src/components/study/search-page.ts) and the search
// field's ranked suggestion groups (src/components/layout/global-search-options.ts): the
// count line, the kind chips and the book menu, the way back from a filter that found
// nothing, the wording and heading of "Add to note" for the whole set, a passage's meta
// line, snippet highlighting, and which item of the ordered set a passage row opens.
//
// Results are pinned from a real search of the installed Bible and Three Musketeers ("Eden":
// 5 people & places, 1 note, 23 passages; "Jerusalem": 1,040 passages; "d'Artagnan":
// 1,629 passages naming him) and of the installed world map ("Tang": 4 on the map). Runs the TypeScript modules directly under Node's type
// stripping, with extensionless relative imports resolved to .ts.

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
export async function resolve(specifier, context, nextResolve) {
  const lastSegment = specifier.slice(specifier.lastIndexOf('/') + 1)
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !lastSegment.includes('.')) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  SEARCH_GROUP_LIMIT,
  passageMetaLine,
  resolveSearchBook,
  searchCaptureHeading,
  searchCaptureLabel,
  searchCountLine,
  searchFilterRecovery,
  searchItemNumber,
  searchKindChips,
  searchShownLine,
  showSearchBookMenu,
  snippetSegments,
} = await import('../src/components/study/search-page.ts')
const { GROUP_LIMIT, buildGlobalSearchGroups, entitySuggestionDetail, flattenGlobalSearchGroups, mapFirst, mapResultLabel, mapSuggestionDetail, noteSuggestionDetail } = await import('../src/components/layout/global-search-options.ts')

const EDEN = { entities: 5, notes: 1, passages: 23 }
const BOOKS = [
  { id: 'bible', label: 'Bible', count: 1039 },
  { id: 'three-musketeers', label: 'The Three Musketeers', count: 1 },
]

// --- the count line and the filters ---------------------------------------------------------

test('the count line names every kind that matched, in the page order', () => {
  assert.equal(searchCountLine(EDEN), '5 people & places · 1 note · 23 passages')
  assert.equal(searchCountLine({ entities: 1, notes: 0, passages: 1040 }), '1 person or place · 1,040 passages')
  assert.equal(searchCountLine({ entities: 0, notes: 2, passages: 0 }), '2 notes')
  assert.equal(searchCountLine({ entities: 0, notes: 0, passages: 0 }), 'No results')
  assert.equal(searchCountLine({ entities: 0, map: 4, notes: 0, passages: 0 }), '4 on the map')
  assert.equal(searchCountLine({ entities: 5, map: 1, notes: 1, passages: 23 }), '5 people & places · 1 on the map · 1 note · 23 passages')
})

test('kind chips list only the kinds that matched, and none when there is nothing to choose', () => {
  assert.deepEqual(searchKindChips(EDEN, undefined).map((chip) => chip.label), ['All', 'People & places', 'Notes', 'Passages'])
  assert.deepEqual(searchKindChips({ entities: 1, notes: 0, passages: 1040 }, undefined).map((chip) => chip.value), ['all', 'entities', 'passages'])
  // One kind alone: All and that kind would show the same thing.
  assert.deepEqual(searchKindChips({ entities: 0, notes: 0, passages: 1650 }, undefined), [])
  // A chosen kind stays visible even when it matched nothing, so the reader can see it.
  assert.deepEqual(searchKindChips({ entities: 0, notes: 0, passages: 1650 }, 'notes').map((chip) => chip.value), ['all', 'notes', 'passages'])
  // What is on the map comes after the people and places of the books.
  assert.deepEqual(searchKindChips({ ...EDEN, map: 2 }, undefined).map((chip) => chip.label), ['All', 'People & places', 'On the map', 'Notes', 'Passages'])
  assert.deepEqual(searchKindChips({ entities: 0, map: 0, notes: 0, passages: 3 }, 'map').map((chip) => chip.value), ['all', 'map', 'passages'])
})

test('the book menu appears only when more than one book matched, and resolves ids and titles', () => {
  assert.equal(showSearchBookMenu(BOOKS, undefined), true)
  assert.equal(showSearchBookMenu([BOOKS[0]], undefined), false)
  assert.equal(showSearchBookMenu([BOOKS[0]], 'bible'), true)
  assert.equal(resolveSearchBook(BOOKS, 'The Three Musketeers')?.id, 'three-musketeers')
  assert.equal(resolveSearchBook(BOOKS, 'BIBLE')?.label, 'Bible')
  assert.equal(resolveSearchBook(BOOKS, 'Odyssey'), null)
  assert.equal(resolveSearchBook(BOOKS, undefined), null)
})

test('a kind that found nothing says what matches without it and offers the way back', () => {
  assert.deepEqual(searchFilterRecovery('entities', { entities: 0, notes: 0, passages: 47 }), {
    headline: 'No people or places match',
    line: '47 passages match without this filter',
    action: { label: 'Show passages', kind: 'passages' },
  })
  assert.deepEqual(searchFilterRecovery('passages', { entities: 0, notes: 1, passages: 0 }), {
    headline: 'No passages match',
    line: '1 note matches without this filter',
    action: { label: 'Show notes', kind: 'notes' },
  })
  // A kind with results, no kind at all, and a search with no results at all need no recovery.
  assert.equal(searchFilterRecovery('entities', EDEN), null)
  assert.equal(searchFilterRecovery(undefined, { entities: 0, notes: 0, passages: 0 }), null)
  assert.equal(searchFilterRecovery('notes', { entities: 0, notes: 0, passages: 0 }), null)
  assert.deepEqual(searchFilterRecovery('map', { entities: 0, map: 0, notes: 0, passages: 12 }), {
    headline: 'Nothing on the map matches',
    line: '12 passages match without this filter',
    action: { label: 'Show passages', kind: 'passages' },
  })
  assert.deepEqual(searchFilterRecovery('notes', { entities: 0, map: 4, notes: 0, passages: 0 }), {
    headline: 'No notes match',
    line: '4 places on the map match without this filter',
    action: { label: 'Show places on the map', kind: 'map' },
  })
})

test('the shown line counts loaded results against the true total, and goes once all are shown', () => {
  assert.equal(searchShownLine(40, 1040), 'Showing 40 of 1,040 passages')
  assert.equal(searchShownLine(40, 41, 'people & places'), 'Showing 40 of 41 people & places')
  assert.equal(searchShownLine(23, 23), null)
})

// --- Add to note on the whole set -------------------------------------------------------

test('the whole set is named by its size, and a set past one capture says only the first part is added', () => {
  assert.equal(searchCaptureLabel(23), 'Add 23 passages to a note')
  assert.equal(searchCaptureLabel(1), 'Add to note')
  assert.equal(searchCaptureLabel(200), 'Add 200 passages to a note')
  assert.equal(searchCaptureLabel(1040), 'Save to note (200)')
  assert.equal(searchCaptureHeading('Eden', 23), 'Eden — search results')
  assert.equal(searchCaptureHeading('Jerusalem', 1040), 'Jerusalem — search results · first 200 of 1,040')
  assert.equal(searchCaptureHeading(' garden ', 9, 'The Three Musketeers'), 'garden in The Three Musketeers — search results')
})

// --- rows -------------------------------------------------------------------------------

test('a passage meta line lists its book only across books, its editions, and its places', () => {
  assert.equal(passageMetaLine({ editions: ['ASV', 'WEBU'], placeCount: 4 }), 'ASV, WEBU · 4 places')
  assert.equal(passageMetaLine({ editions: [], placeCount: 1 }), '1 place')
  assert.equal(passageMetaLine({ bookLabel: 'The Three Musketeers', editions: [], placeCount: 0 }), 'The Three Musketeers')
  assert.equal(passageMetaLine({ editions: [], placeCount: null }), '')
})

test('snippets mark the server-reported matches, accents included, and fall back to the typed words', () => {
  const verse = 'Yahweh God planted a garden eastward, in Eden, and there he put the man whom he had formed.'
  const at = verse.indexOf('Eden')
  assert.deepEqual(snippetSegments(verse, [{ start: at, length: 4 }], 'Eden'), [
    { text: verse.slice(0, at), match: false },
    { text: 'Eden', match: true },
    { text: verse.slice(at + 4), match: false },
  ])
  // "Treville" typed without its accent still marks the name as the server found it.
  const name = 'Monsieur de Tréville'
  assert.deepEqual(snippetSegments(name, [{ start: 12, length: 8 }], 'Treville').filter((part) => part.match), [{ text: 'Tréville', match: true }])
  // No offsets: the typed words are matched, whatever their case.
  assert.deepEqual(snippetSegments(verse, [], 'garden EDEN').filter((part) => part.match).map((part) => part.text), ['garden', 'Eden'])
  // Offsets outside the snippet are ignored rather than trusted.
  assert.deepEqual(snippetSegments('Eden', [{ start: 2, length: 9 }], ''), [{ text: 'Eden', match: false }])
  assert.deepEqual(snippetSegments('', [], 'Eden'), [])
})

test('a passage row opens as its place in the ordered set, unless a book filter reorders it', () => {
  assert.equal(searchItemNumber(0, { limit: 200 }), 1)
  assert.equal(searchItemNumber(46, { limit: 200 }), 47)
  // Past what Reading steps through, and under a book filter, Reading finds it by address.
  assert.equal(searchItemNumber(200, { limit: 200 }), undefined)
  assert.equal(searchItemNumber(3, { limit: 200, book: 'bible' }), undefined)
  assert.equal(SEARCH_GROUP_LIMIT, 3)
})

// --- the search field's people, places and notes ----------------------------------------

const entity = (entityId, title, detail, firstPassage, passageCount) => ({
  kind: 'entity', key: `entity:${entityId}`, title, snippet: '', occurrences: [], score: 0,
  entityId, entityKind: detail.split(' ')[0].toLowerCase(), detail, firstPassage, passageCount, bookLabel: 'Bible', corpusId: 'bible',
})

test('the field takes people and places in the search engine order: the garden before the two men', () => {
  const ranked = {
    entities: [
      entity('place:eden', 'Eden', 'Place · 13 passages', 'Genesis 2:8', 13),
      entity('place:eden-2', 'Eden', 'Place · 3 passages', '2 Kings 19:12', 3),
      entity('person:eden', 'Eden', 'Person · 1 passage', '2 Chronicles 29:12', 1),
      entity('person:eden-2', 'Eden', 'Person · 1 passage', '2 Chronicles 31:15', 1),
    ],
    notes: [{ kind: 'note', key: 'note:n1', noteId: 'n1', title: 'Rivers of Eden', snippet: 'Hiddekel = Tigris.', occurrences: [], score: 0, folder: null }],
  }
  // Link suggestions that would put the two men first are not used for those groups.
  const links = [
    { group: 'people', target: { kind: 'entity', entityId: 'person:eden' }, label: 'Eden', detail: 'Bible', linkedNoteCount: 0 },
    { group: 'notes', target: { kind: 'note', noteId: 'n9' }, label: 'Eden notes', detail: 'Unfiled', linkedNoteCount: 0 },
  ]
  const groups = buildGlobalSearchGroups('Eden', links, ranked)
  assert.deepEqual(groups.map((group) => group.id), ['people', 'notes', 'all'])
  const [people, notes] = groups
  assert.equal(people.options.length, GROUP_LIMIT)
  assert.deepEqual(people.options.map((option) => option.ref.entityId), ['place:eden', 'place:eden-2', 'person:eden'])
  assert.equal(people.options[0].detail, 'Place · 13 passages · first in Genesis 2:8 · Bible')
  assert.deepEqual(notes.options.map((option) => [option.label, option.detail]), [['Rivers of Eden', 'Hiddekel = Tigris.']])
  assert.deepEqual(flattenGlobalSearchGroups(groups).at(-1), { id: 'all', kind: 'search', label: 'See all results for “Eden”', query: 'Eden' })
})

test('a group the engine has not answered falls back to the link suggestions; an empty answer stays empty', () => {
  const links = [{ group: 'places', target: { kind: 'entity', entityId: 'place:eden' }, label: 'Eden', detail: 'Bible', linkedNoteCount: 0 }]
  assert.deepEqual(buildGlobalSearchGroups('Eden', links, { notes: [] }).map((group) => group.id), ['people', 'all'])
  // A suggestion whose name does not begin with the typed text adds nothing to an empty answer.
  const elsewhere = [{ group: 'places', target: { kind: 'entity', entityId: 'place:paradise' }, label: 'Paradise', detail: 'Bible', linkedNoteCount: 0 }]
  assert.deepEqual(buildGlobalSearchGroups('Eden', elsewhere, { entities: [], notes: [] }).map((group) => group.id), ['all'])
})

test('a name only begun finds the people and places it starts, after the engine’s own answers', () => {
  // GET /api/library/notebook/link-suggestions?q=Athen on the installed books: the goddess in
  // the Odyssey and the city in Acts. The engine finds whole words only, so it has none.
  const athen = [
    { group: 'people', target: { kind: 'entity', entityId: 'odyssey:person:athena' }, label: 'Athena', detail: 'Odyssey · Book 1, line 44', linkedNoteCount: 0 },
    { group: 'places', target: { kind: 'entity', entityId: 'bible:tipnr:Athens@Act.17.15-2Th' }, label: 'Athens', detail: 'Bible · Acts 17:15', linkedNoteCount: 0 },
  ]
  const [people] = buildGlobalSearchGroups('Athen', athen, { entities: [], notes: [] })
  assert.equal(people.id, 'people')
  assert.deepEqual(people.options.map((option) => option.label), ['Athena', 'Athens'])
  assert.deepEqual(people.options[1].ref, { kind: 'entity', entityId: 'bible:tipnr:Athens@Act.17.15-2Th' })
  // The engine's answer leads, and a name it already gave is not repeated.
  const engine = { entities: [entity('bible:tipnr:Athens@Act.17.15-2Th', 'Athens', 'Place · 5 passages', 'Acts 17:15', 5)], notes: [] }
  const [both] = buildGlobalSearchGroups('Athen', athen, engine)
  assert.deepEqual(both.options.map((option) => option.ref.entityId), ['bible:tipnr:Athens@Act.17.15-2Th', 'odyssey:person:athena'])
  // A word inside a longer name counts too ("Planche" finds Planchet).
  const planche = [{ group: 'people', target: { kind: 'entity', entityId: 'three-musketeers:person:planchet' }, label: 'Planchet', detail: 'The Three Musketeers', linkedNoteCount: 0 }]
  assert.deepEqual(buildGlobalSearchGroups('Planche', planche, { entities: [], notes: [] })[0].options.map((option) => option.label), ['Planchet'])
  const named = [{ group: 'people', target: { kind: 'entity', entityId: 'x:person:treville' }, label: 'Monsieur de Tréville', detail: 'The Three Musketeers', linkedNoteCount: 0 }]
  assert.deepEqual(buildGlobalSearchGroups('Trév', named, { entities: [], notes: [] })[0].options.map((option) => option.label), ['Monsieur de Tréville'])
})

test('a Reading note saved before Notes opens Reading at its verse, and note details stay short', () => {
  const readingNote = {
    kind: 'note', key: 'reading-note:bible:bible:osis:GEN.2.14', readingNote: true, title: 'Genesis 2:14', snippet: 'Hiddekel = Tigris.', occurrences: [], score: 0,
    corpusId: 'bible', address: 'bible:osis:GEN.2.14',
  }
  const [notes] = buildGlobalSearchGroups('Hiddekel', [], { entities: [], notes: [readingNote] })
  assert.deepEqual(notes.options[0].ref, { kind: 'passage', corpusId: 'bible', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14' })
  assert.equal(noteSuggestionDetail(readingNote), 'Reading note')
  assert.equal(noteSuggestionDetail({ ...readingNote, readingNote: false, folder: 'Saved lists' }), 'Saved lists')
  const long = noteSuggestionDetail({ ...readingNote, readingNote: false, folder: null, snippet: 'word '.repeat(40) })
  assert.ok(long.length <= 90 && long.endsWith('…'))
  assert.equal(entitySuggestionDetail({ ...readingNote, kind: 'entity', detail: 'Person · 1,629 passages', firstPassage: null, bookLabel: 'The Three Musketeers' }), 'Person · 1,629 passages · The Three Musketeers')
})

// --- the search field's map ----------------------------------------------------------------

const feature = (featureId, featureKind, title, kindLabel, timeLabel, year) => ({
  kind: 'feature', key: `feature:${featureId}`, title, snippet: '', occurrences: [], score: 2,
  featureId, featureKind, kindLabel, timeLabel, presentName: null, year,
  detail: [kindLabel, timeLabel].filter(Boolean).join(' · '),
})

test('the field offers up to three things on the map between the people and the notes, each opening at its own year', () => {
  const ranked = {
    entities: [entity('place:eden', 'Eden', 'Place · 13 passages', 'Genesis 2:8', 13)],
    map: [
      feature('territory:2520', 'realm', 'Tang Dynasty', 'Realm', '623 CE – 910 CE', 661),
      feature('territory:3732', 'realm', 'Later Tang', 'Realm', '926 CE – 935 CE', 926),
      feature('territory:3843', 'realm', 'Southern Tang', 'Realm', '960 CE – 979 CE', 960),
      feature('territory:12290', 'realm', 'Tangier International Zone', 'Realm', '1912 CE – 1957 CE', 1912),
    ],
    notes: [{ kind: 'note', key: 'note:n1', noteId: 'n1', title: 'Tang poems', snippet: '', occurrences: [], score: 0, folder: 'China' }],
  }
  const groups = buildGlobalSearchGroups('Tang', [], ranked)
  assert.deepEqual(groups.map((group) => [group.id, group.heading]), [['people', 'People & places'], ['map', 'On the map'], ['notes', 'Notes'], ['all', null]])
  const map = groups[1]
  assert.equal(map.options.length, GROUP_LIMIT)
  assert.deepEqual(map.options[0], {
    id: 'feature:territory:2520',
    kind: 'open',
    label: 'Tang Dynasty',
    detail: 'Realm · 623 CE – 910 CE',
    ref: { kind: 'feature', featureKind: 'realm', featureId: 'territory:2520', label: 'Tang Dynasty', year: 661 },
    heading: 'Tang Dynasty',
  })
  // The arrow keys move through the map between the people and the notes.
  assert.deepEqual(flattenGlobalSearchGroups(groups).map((option) => option.id).slice(0, 5), ['entity:place:eden', 'feature:territory:2520', 'feature:territory:3732', 'feature:territory:3843', 'note:n1'])
})

test('an exact map name comes before people and places that only hold some of the words', () => {
  // "Mexico City": three Bible places hold the word "city"; the map's city is the name typed.
  const loose = [
    { ...entity('bible:tipnr:City_of_Salt@Jos.15.62', 'City of Salt', 'Place · 1 passage', 'Joshua 15:62', 1), exactName: false },
    { ...entity('bible:tipnr:Jericho@Num.22.1-Heb', 'Jericho', 'Place · 61 passages', 'Numbers 22:1', 61), exactName: false },
  ]
  const mexico = { ...feature('settlement:ne:1159151587', 'city', 'Mexico City', 'City', '1524 CE – today', 2026), exactName: true }
  const groups = buildGlobalSearchGroups('Mexico City', [], { entities: loose, map: [mexico], notes: [] })
  assert.deepEqual(groups.map((group) => group.id), ['map', 'people', 'all'])
  assert.equal(flattenGlobalSearchGroups(groups)[0].id, 'feature:settlement:ne:1159151587')
  // A person or place named exactly what was typed keeps people and places first.
  const persia = { ...entity('bible:tipnr:Persia@2Ch.36.20-Dan', 'Persia', 'Place · 51 passages', '2 Chronicles 36:20', 51), exactName: true }
  assert.deepEqual(buildGlobalSearchGroups('Persia', [], { entities: [persia], map: [{ ...mexico, exactName: true }], notes: [] }).map((group) => group.id), ['people', 'map', 'all'])
  // Map names that only begin with the words follow people and places as before.
  assert.deepEqual(buildGlobalSearchGroups('Mexico', [], { entities: loose, map: [{ ...mexico, exactName: false }], notes: [] }).map((group) => group.id), ['people', 'map', 'all'])
  assert.equal(mapFirst(loose, [mexico]), true)
})

test('a city or realm found by another name is offered under that name and opens under its own', () => {
  const leningrad = {
    ...feature('settlement:reba:113f7f248b97bbf0fa0c', 'city', 'Saint Petersburg', 'City', '1750 CE – today', 1900),
    matchedName: 'Leningrad',
    exactName: true,
  }
  const [map] = buildGlobalSearchGroups('Leningrad', [], { entities: [], map: [leningrad], notes: [] })
  assert.deepEqual([map.options[0].label, map.options[0].heading, map.options[0].ref.label, map.options[0].ref.year], ['Leningrad, another name for Saint Petersburg', 'Saint Petersburg', 'Saint Petersburg', 1900])
  assert.equal(mapResultLabel({ title: 'Achaemenid Empire', matchedName: 'Persian Empire' }), 'Persian Empire, another name for Achaemenid Empire')
  assert.equal(mapResultLabel({ title: 'Rome', matchedName: null }), 'Rome')
})

test('an undated place on the map opens in the reader’s year, and an unanswered map is left out', () => {
  const angkor = feature('landmark:Q163607', 'find', 'Angkor', 'City', null, null)
  const [map] = buildGlobalSearchGroups('Angkor', [], { entities: [], map: [angkor], notes: [] })
  assert.deepEqual(map.options[0].ref, { kind: 'feature', featureKind: 'find', featureId: 'landmark:Q163607', label: 'Angkor' })
  assert.equal(mapSuggestionDetail(angkor), 'City')
  assert.equal(mapSuggestionDetail({ ...angkor, detail: '' }), null)
  assert.deepEqual(buildGlobalSearchGroups('Angkor', [], { entities: [], notes: [] }).map((group) => group.id), ['all'])
})
