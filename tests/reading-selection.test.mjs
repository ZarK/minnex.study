// Reading's pure decisions (src/components/reading/reading-selection.ts and
// reading-session.ts): which verse a route selects, which chapter the reader is in, which notes
// and names belong to a verse or a chapter, the words that name them, and the place each book
// remembers. Pinned to real records: Genesis 2:13–14 and 3:1 in the World English Bible and
// the American Standard Version, with the TIPNR names the Bible edition marks there.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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

const selectionModule = await import('../src/components/reading/reading-selection.ts')
const sessionModule = await import('../src/components/reading/reading-session.ts')
const {
  adjacentPlaces,
  attachNamePunctuation,
  appliedHighlighterIds,
  bookNameSuggestions,
  chapterEntityRows,
  chapterOf,
  chapterScopes,
  chapterUnits,
  compressRangeLabel,
  highlightRemovalMessage,
  highlightsMenuSummary,
  highlightsTouching,
  linkedHighlightCount,
  noteBadgeLabel,
  notesByUnit,
  notesCovering,
  notesInChapter,
  passageEntityRows,
  passageShows,
  selectedAddresses,
  selectionCopyText,
  selectionFromLocation,
  selectionLocation,
  unitsOf,
} = selectionModule
const { editionsForCorpus, moveEdition, openCorpus, rememberedPlace, toggleEdition, withCurrentPlace, withLeadEdition, EMPTY_READING_SESSION } = sessionModule

// --- pinned records ------------------------------------------------------------------------

const GEN_2 = 'bible:osis:GEN.2'
const GEN_3 = 'bible:osis:GEN.3'
const V2_1 = 'bible:osis:GEN.2.1'
const V2_13 = 'bible:osis:GEN.2.13'
const V2_14 = 'bible:osis:GEN.2.14'
const V3_1 = 'bible:osis:GEN.3.1'
const TIGRIS = 'bible:tipnr:Tigris@Gen.2.14'
const ASSYRIA = 'bible:tipnr:Assyria@Gen.2.14-Zec'
const EUPHRATES = 'bible:tipnr:Euphrates@Gen.2.14'
const CUSH = 'bible:tipnr:Cush@Gen.2.13-Act'

// A marked name at its real place in the verse; `record: false` is a name the books mark
// without a record of its own.
function span(text, label, key, record = true) {
  const start = text.indexOf(label)
  assert.ok(start >= 0, `${label} must appear in the pinned text`)
  return { key, label, start, end: start + label.length, ...(record ? { nodeId: key } : {}) }
}

const WEB_2_1 = 'The heavens, the earth, and all their vast array were finished.'
const WEB_2_13 = 'The name of the second river is Gihon. It is the same river that flows through the whole land of Cush.'
const WEB_2_14 = 'The name of the third river is Hiddekel. This is the one which flows in front of Assyria. The fourth river is the Euphrates.'
const WEB_3_1 = 'Now the serpent was more subtle than any animal of the field which Yahweh God had made. He said to the woman, “Has God really said, ‘You shall not eat of any tree of the garden’?”'
const ASV_2_14 = 'And the name of the third river is Hiddekel: that is it which goeth in front of Assyria. And the fourth river is the Euphrates.'

const webUnits = [
  { address: V2_1, displayAddress: '2:1', text: WEB_2_1 },
  { address: V2_13, displayAddress: '2:13', text: WEB_2_13, entities: [span(WEB_2_13, 'Cush', CUSH), span(WEB_2_13, 'Gihon', 'bible:tipnr:Gihon@Gen.2.13', false)] },
  {
    address: V2_14,
    displayAddress: '2:14',
    text: WEB_2_14,
    // Out of text order on purpose: the rows follow the words, not the list.
    entities: [span(WEB_2_14, 'Euphrates', EUPHRATES), span(WEB_2_14, 'Hiddekel', TIGRIS), span(WEB_2_14, 'Assyria', ASSYRIA)],
    crossReferences: [{ display: 'Daniel 10:4', address: 'bible:osis:DAN.10.4' }],
  },
  { address: V3_1, displayAddress: '3:1', text: WEB_3_1 },
]
const asvUnits = [
  { address: V2_14, displayAddress: '2:14', text: ASV_2_14, entities: [span(ASV_2_14, 'Hiddekel', TIGRIS), span(ASV_2_14, 'Assyria', ASSYRIA)] },
]

const context = {
  bookTitle: 'Genesis',
  chapters: [
    { chapter: 2, address: GEN_2, label: 'Genesis 2', firstUnitAddress: V2_1 },
    { chapter: 3, address: GEN_3, label: 'Genesis 3', firstUnitAddress: V3_1 },
  ],
  previous: { address: 'bible:osis:GEN.1', label: 'Genesis 1' },
  next: { address: 'bible:osis:GEN.4', label: 'Genesis 4' },
}

const passage = {
  corpusId: 'bible',
  address: `${GEN_2}-GEN.3`,
  displayAddress: 'Genesis 2–3',
  editions: [{ editionId: 'web', units: webUnits }, { editionId: 'asv', units: asvUnits }],
  context,
}

// --- the route's verse ---------------------------------------------------------------------

test('a verse in the route selects it in the first column that has it', () => {
  assert.deepEqual(selectionFromLocation(passage, ['web', 'asv'], V2_14), { editionId: 'web', anchor: V2_14, focus: V2_14 })
  // Column order decides: with ASV first, the same verse is selected there.
  assert.deepEqual(selectionFromLocation(passage, ['asv', 'web'], V2_14), { editionId: 'asv', anchor: V2_14, focus: V2_14 })
})

test('a range in the route selects from its start to its end', () => {
  assert.deepEqual(selectionFromLocation(passage, ['web', 'asv'], V2_13, V2_14), { editionId: 'web', anchor: V2_13, focus: V2_14 })
  // An end the edition does not have collapses to the start rather than inventing a range.
  assert.deepEqual(selectionFromLocation(passage, ['asv'], V2_14, V2_13), { editionId: 'asv', anchor: V2_14, focus: V2_14 })
})

test('a chapter or book address selects nothing', () => {
  assert.equal(selectionFromLocation(passage, ['web', 'asv'], GEN_2), null)
  assert.equal(selectionFromLocation(passage, ['web', 'asv'], 'bible:osis:GEN'), null)
  assert.equal(selectionFromLocation(null, ['web'], V2_14), null)
})

test('the server mapping of a requested address is used only for that address', () => {
  // Odyssey Book 1 line 5: a line in the Greek, inside a translation card in Murray.
  const line = 'odyssey:cts:1.5'
  const card = 'odyssey:cts:1.1'
  const odyssey = {
    corpusId: 'odyssey',
    address: 'odyssey:cts:1',
    displayAddress: 'Book 1',
    editions: [{ editionId: 'murray', units: [{ address: card, displayAddress: '1–10', text: 'Tell me, O Muse, of the man of many devices' }] }],
    focus: { start: line, end: line },
    editionFocus: { murray: { start: card, end: card } },
  }
  assert.deepEqual(selectionFromLocation(odyssey, ['murray'], line, undefined, line), { editionId: 'murray', anchor: card, focus: card })
  assert.equal(selectionFromLocation(odyssey, ['murray'], line, undefined, 'odyssey:cts:1.20'), null, 'a mapping made for another address says nothing')
})

test('a selection made upwards still lists its verses in document order', () => {
  const upwards = { editionId: 'web', anchor: V2_14, focus: V2_1 }
  assert.deepEqual(selectedAddresses(webUnits, upwards), [V2_1, V2_13, V2_14])
  assert.deepEqual(selectionLocation(selectedAddresses(webUnits, upwards)), { address: V2_1, endAddress: V2_14 })
  assert.deepEqual(selectionLocation([V2_14]), { address: V2_14 })
  assert.equal(selectionLocation([]), null)
})

// --- where the reader is -------------------------------------------------------------------

test('an address the loaded passage shows is applied in place', () => {
  assert.equal(passageShows(passage, V2_14), true)
  assert.equal(passageShows(passage, GEN_3), true)
  assert.equal(passageShows(passage, passage.address), true)
  assert.equal(passageShows(passage, 'bible:osis:GEN.5'), false)
  assert.equal(passageShows(null, V2_14), false)
})

test('the chapter of a verse is found by unit order, never by reading the address', () => {
  assert.equal(chapterOf(passage, webUnits, V2_14)?.label, 'Genesis 2')
  assert.equal(chapterOf(passage, webUnits, V3_1)?.label, 'Genesis 3')
  assert.equal(chapterOf(passage, webUnits, GEN_3)?.label, 'Genesis 3')
  assert.equal(chapterOf(passage, webUnits, null)?.label, 'Genesis 2')
  assert.equal(chapterOf({ ...passage, context: undefined }, webUnits, V2_14), null)
  assert.deepEqual(chapterUnits(passage, webUnits, context.chapters[0]).map((unit) => unit.address), [V2_1, V2_13, V2_14])
  assert.deepEqual(chapterUnits(passage, webUnits, context.chapters[1]).map((unit) => unit.address), [V3_1])
})

test('‹ and › move between loaded chapters before leaving the window', () => {
  assert.deepEqual(adjacentPlaces(passage, context.chapters[0]), { previous: context.previous, next: { address: GEN_3, label: 'Genesis 3' } })
  assert.deepEqual(adjacentPlaces(passage, context.chapters[1]), { previous: { address: GEN_2, label: 'Genesis 2' }, next: context.next })
  assert.deepEqual(adjacentPlaces(null, null), { previous: null, next: null })
})

// --- notes ---------------------------------------------------------------------------------

const links = [
  { start: V2_13, end: V2_14, noteId: 'rivers', title: 'Rivers of Eden' },
  { start: V2_14, end: V2_14, noteId: 'tigris', title: 'Hiddekel = Tigris' },
  { start: V2_14, end: V2_14, noteId: 'rivers', title: 'Rivers of Eden' },
  { start: GEN_2, end: GEN_2, noteId: 'chapter', title: 'Genesis 2 outline' },
]

test('a verse lists every note linking it, each once, including a range that covers it', () => {
  const byUnit = notesByUnit(links, webUnits)
  assert.deepEqual(byUnit.get(V2_14)?.map((note) => note.noteId), ['rivers', 'tigris'])
  assert.deepEqual(byUnit.get(V2_13)?.map((note) => note.noteId), ['rivers'])
  // A chapter link never badges each verse.
  assert.equal(byUnit.get(V2_1), undefined)
  assert.deepEqual(notesCovering(links, webUnits, [V2_13, V2_14]).map((note) => note.title), ['Rivers of Eden', 'Hiddekel = Tigris'])
})

test('a chapter lists notes linking the chapter itself or any verse in it', () => {
  const chapter = chapterUnits(passage, webUnits, context.chapters[0])
  assert.deepEqual(notesInChapter(links, GEN_2, chapter).map((note) => note.noteId), ['rivers', 'tigris', 'chapter'])
  assert.deepEqual(notesInChapter(links, GEN_3, chapterUnits(passage, webUnits, context.chapters[1])), [])
})

test('the gutter badge says how many notes link the verse', () => {
  assert.equal(noteBadgeLabel(1, 'Genesis 2:14'), '1 note links Genesis 2:14')
  assert.equal(noteBadgeLabel(2, 'Genesis 2:14'), '2 notes link Genesis 2:14')
})

// --- highlights ----------------------------------------------------------------------------

// The reader's own highlights over the pinned verses (user-authored input): one on the words
// of 2:13–14 in the WEB, one on 2:14 in the ASV, one on 3:1, and one waiting for review.
const PROMISES = 'highlighter-promises'
const PLACES = 'highlighter-places'
const readerHighlights = [
  { id: 'rivers', editionId: 'web', highlighterId: PLACES, coveredAddresses: [V2_13, V2_14], status: 'resolved' },
  { id: 'asv-rivers', editionId: 'asv', highlighterId: PLACES, coveredAddresses: [V2_14], status: 'resolved' },
  { id: 'serpent', editionId: 'web', highlighterId: PROMISES, coveredAddresses: [V3_1], status: 'resolved' },
  { id: 'moved', editionId: 'web', highlighterId: PROMISES, coveredAddresses: [V2_14], status: 'needs-review' },
]

test('the selected verses carry the highlights painted on them in their own edition', () => {
  const onVerse = highlightsTouching(readerHighlights, [{ editionId: 'web', addresses: [V2_14] }])
  // The one that needs review is not painted, and the ASV's own highlight stays the ASV's.
  assert.deepEqual(onVerse.map((highlight) => highlight.id), ['rivers'])
  assert.deepEqual([...appliedHighlighterIds(onVerse)], [PLACES])
  assert.deepEqual(highlightsTouching(readerHighlights, [{ editionId: 'web', addresses: [V2_1] }]), [])
  assert.deepEqual(highlightsTouching(readerHighlights, [{ editionId: 'web', addresses: [V2_14, V3_1] }]).map((highlight) => highlight.id), ['rivers', 'serpent'])
})

test('this chapter covers its verses in every shown edition, and only this chapter', () => {
  const genesis2 = chapterUnits(passage, webUnits, context.chapters[0]).map((unit) => unit.address)
  const scopes = chapterScopes(passage, ['web', 'asv'], genesis2)
  assert.deepEqual(highlightsTouching(readerHighlights, scopes).map((highlight) => highlight.id), ['rivers', 'asv-rivers'])
  const genesis3 = chapterUnits(passage, webUnits, context.chapters[1]).map((unit) => unit.address)
  assert.deepEqual(highlightsTouching(readerHighlights, chapterScopes(passage, ['web', 'asv'], genesis3)).map((highlight) => highlight.id), ['serpent'])
  // A passage without chapters (an Odyssey book) counts every unit of every edition.
  const book = { ...passage, context: { ...context, chapters: [] } }
  assert.deepEqual(highlightsTouching(readerHighlights, chapterScopes(book, ['web', 'asv'], [])).map((highlight) => highlight.id), ['rivers', 'asv-rivers', 'serpent'])
})

test('a removal says how many highlights went and from where', () => {
  assert.equal(highlightRemovalMessage(1, 'Genesis 2:14', 'selection'), 'Removed the highlight on Genesis 2:14')
  assert.equal(highlightRemovalMessage(2, 'Genesis 2:13–14', 'selection'), 'Removed 2 highlights on Genesis 2:13–14')
  assert.equal(highlightRemovalMessage(3, 'Genesis 2', 'chapter'), 'Removed 3 highlights in Genesis 2')
  // When notes link some of them, the toast says so too.
  assert.equal(highlightRemovalMessage(1, 'John 3:18', 'selection', 1), 'Removed the highlight on John 3:18, which a note links to')
  assert.equal(highlightRemovalMessage(4, 'John 3', 'chapter', 1), 'Removed 4 highlights in John 3, 1 of them linked from a note')
  assert.equal(highlightRemovalMessage(4, 'John 3', 'chapter', 2), 'Removed 4 highlights in John 3, 2 of them linked from notes')
})

test('the highlights menu says how many highlights notes link to and what happens to those notes', () => {
  // The reader's own highlights in John 3 (user-authored input), with how many notes link each.
  const verse16 = { id: 'verse-16', linkedNoteCount: 0 }
  const verse18 = { id: 'verse-18', linkedNoteCount: 1 }
  const verse19 = { id: 'verse-19', linkedNoteCount: 2 }
  const verse21 = { id: 'verse-21', linkedNoteCount: 0 }
  assert.equal(linkedHighlightCount([verse16, verse18, verse19, verse21]), 2)
  assert.equal(highlightsMenuSummary([]), 'Nothing is highlighted in this part of the text.')
  assert.equal(highlightsMenuSummary([verse16]), 'One highlight marks this part of the text. Removing it can be undone right after.')
  assert.equal(
    highlightsMenuSummary([verse18]),
    'One highlight marks this part of the text. A note links to it; the note keeps the link and says the highlight is gone. Removing it can be undone right after.',
  )
  assert.equal(
    highlightsMenuSummary([verse19]),
    'One highlight marks this part of the text. 2 notes link to it; the notes keep the link and say the highlight is gone. Removing it can be undone right after.',
  )
  assert.equal(
    highlightsMenuSummary([verse16, verse21]),
    '2 highlights mark this part of the text. Removing them can be undone right after.',
  )
  assert.equal(
    highlightsMenuSummary([verse16, verse18, verse21]),
    '3 highlights mark this part of the text. 1 is linked from a note; the note keeps the link and says the highlight is gone. Removing them can be undone right after.',
  )
  assert.equal(
    highlightsMenuSummary([verse16, verse18, verse19, verse21]),
    '4 highlights mark this part of the text. 2 are linked from notes; the notes keep the link and say the highlight is gone. Removing them can be undone right after.',
  )
})

// --- people and places ---------------------------------------------------------------------

test('In Genesis 2:14 lists only the selected verse’s names with a record, in text order', () => {
  const rows = passageEntityRows({
    passage,
    selection: { editionId: 'web', anchor: V2_14, focus: V2_14 },
    addresses: [V2_14],
    editionOrder: ['web', 'asv'],
    alignedByEdition: new Map([['asv', new Set([V2_14])]]),
    attested: new Map([[V2_14, [{ id: ASSYRIA, label: 'Assyria', kind: 'place' }, { id: 'bible:tipnr:Eden@Gen.2.8-Jol', label: 'Eden', kind: 'place' }]]]),
  })
  assert.deepEqual(rows.map((row) => row.label), ['Hiddekel', 'Assyria', 'Euphrates', 'Eden'])
  assert.equal(rows.find((row) => row.id === ASSYRIA)?.kind, 'place', 'the connections name the kind')
  assert.ok(!rows.some((row) => row.label === 'Cush'), 'never a name from another verse of the chapter')
})

test('a selection with nothing marked lists nothing', () => {
  const rows = passageEntityRows({ passage, selection: { editionId: 'web', anchor: V2_1, focus: V2_1 }, addresses: [V2_1], editionOrder: ['web'], alignedByEdition: new Map(), attested: new Map() })
  assert.deepEqual(rows, [])
  assert.deepEqual(passageEntityRows({ passage, selection: null, addresses: [], editionOrder: ['web'], alignedByEdition: new Map(), attested: new Map() }), [])
})

test('a chapter lists its marked names with a record in order of appearance, each once', () => {
  const chapter = chapterUnits(passage, webUnits, context.chapters[0]).map((unit) => unit.address)
  assert.deepEqual(chapterEntityRows(passage, ['web', 'asv'], chapter).map((row) => row.label), ['Cush', 'Hiddekel', 'Assyria', 'Euphrates'])
  assert.deepEqual(chapterEntityRows(passage, ['web'], [V3_1]), [])
})

// --- words ---------------------------------------------------------------------------------

test('ranges are named the short way', () => {
  assert.equal(compressRangeLabel('Genesis 2:13', 'Genesis 2:14'), 'Genesis 2:13–14')
  assert.equal(compressRangeLabel('Genesis 2:25', 'Genesis 3:1'), 'Genesis 2:25–3:1')
  assert.equal(compressRangeLabel('Genesis 2:14', 'Genesis 2:14'), 'Genesis 2:14')
})

test('Copy carries the reference, the edition, and the words', () => {
  assert.equal(
    selectionCopyText('Genesis 2:13–14', 'World English Bible', [WEB_2_13, WEB_2_14]),
    `Genesis 2:13–14 (World English Bible)\n${WEB_2_13} ${WEB_2_14}`,
  )
})

test('a mistyped book gets did-you-mean suggestions that keep the chapter and verse', () => {
  const bible = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy']
  assert.equal(bookNameSuggestions('Genesus 1:1', bible)[0], 'Genesis 1:1')
  const odyssey = Array.from({ length: 24 }, (_, index) => `Book ${index + 1}`)
  assert.equal(bookNameSuggestions('Bok 9', odyssey)[0], 'Book 9')
  assert.deepEqual(bookNameSuggestions('Genesis', bible), [], 'an exact title is not a suggestion')
  assert.deepEqual(bookNameSuggestions('xyz', []), [])
})

// --- the place each book remembers ----------------------------------------------------------

const bibleCorpus = { id: 'bible', editions: [{ id: 'web', installed: true }, { id: 'asv', installed: true }, { id: 'kjv', installed: true }, { id: 'ylt', installed: false }] }

test('a book opens in its remembered editions that are still here, else the default two', () => {
  const session = { ...EMPTY_READING_SESSION, placesByCorpus: { bible: { address: V2_14, editions: ['asv', 'ylt', 'web'] } } }
  assert.deepEqual(editionsForCorpus(session, bibleCorpus), { editions: ['asv', 'web'], missing: 1 })
  assert.deepEqual(editionsForCorpus(EMPTY_READING_SESSION, bibleCorpus), { editions: ['web', 'asv'], missing: 0 })
  // An older saved state names one book at the top level.
  const older = { ...EMPTY_READING_SESSION, corpusId: 'bible', address: V2_14, editions: ['kjv'] }
  assert.deepEqual(rememberedPlace(older, 'bible'), { address: V2_14, editions: ['kjv'] })
  assert.equal(rememberedPlace(older, 'three-musketeers'), null)
})

test('switching books remembers the place being left and returns to it later', () => {
  const reading = { ...EMPTY_READING_SESSION, corpusId: 'bible', address: V2_14, editions: ['web', 'asv'] }
  const away = openCorpus(reading, 'three-musketeers', ['gutenberg-1276'])
  assert.equal(away.corpusId, 'three-musketeers')
  assert.equal(away.address, null, 'a book never opened has no place yet')
  assert.deepEqual(away.placesByCorpus?.bible, { address: V2_14, editions: ['web', 'asv'] })
  const there = { ...away, address: 'three-musketeers:prose:chapter-1.4' }
  const back = openCorpus(there, 'bible', editionsForCorpus(there, bibleCorpus).editions)
  assert.equal(back.address, V2_14)
  assert.deepEqual(back.editions, ['web', 'asv'])
  assert.deepEqual(back.placesByCorpus?.['three-musketeers'], { address: 'three-musketeers:prose:chapter-1.4', editions: ['gutenberg-1276'] })
  assert.equal(withCurrentPlace(back).baseEdition, 'web', 'the first column is the base')
})

test('a book opened on one chosen edition shows it first, with the other columns after it', () => {
  const corpus = { id: 'bible', editions: ['web', 'asv', 'kjv', 'swe', 'nob', 'ylt'].map((id) => ({ id, installed: id !== 'ylt' })) }
  // A new edition joins in front and the reader's columns all stay: two grow to three, three
  // to four.
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv'], 'swe'), ['swe', 'web', 'asv'])
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv', 'kjv'], 'swe'), ['swe', 'web', 'asv', 'kjv'])
  assert.deepEqual(withLeadEdition(corpus, ['web'], 'swe'), ['swe', 'web'])
  assert.deepEqual(withLeadEdition(corpus, [], 'swe'), ['swe'])
  // Past four, the reader's last column makes room, so the page keeps that many.
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv', 'kjv', 'nob'], 'swe'), ['swe', 'web', 'asv', 'kjv'])
  // An edition already shown moves to the front and nothing is dropped.
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv', 'kjv', 'swe'], 'swe'), ['swe', 'web', 'asv', 'kjv'])
  assert.deepEqual(withLeadEdition(corpus, ['swe', 'web'], 'swe'), ['swe', 'web'])
  // Editions no longer here fall away; one that is not here changes nothing.
  assert.deepEqual(withLeadEdition(corpus, ['ylt', 'web'], 'swe'), ['swe', 'web'])
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv'], 'ylt'), ['web', 'asv'])
  assert.deepEqual(withLeadEdition(corpus, ['web', 'asv'], 'unknown'), ['web', 'asv'])
})

test('a marked name keeps the punctuation right after it, so a line never starts with it', () => {
  // Genesis 2:13 in the World English Bible: "…the second river is Gihon. It is the same river…"
  const gihon = { nodeId: 'bible:tipnr:Gihon@Gen.2.13', start: 32, end: 37 }
  const marked = attachNamePunctuation([
    { text: 'The name of the second river is ', highlights: [] },
    { text: 'Gihon', entity: gihon, highlights: [] },
    { text: '. It is the same river that flows through the whole land of ', highlights: [] },
  ])
  assert.deepEqual(marked.map((segment) => [segment.text, segment.trailing ?? null]), [
    ['The name of the second river is ', null],
    ['Gihon', '.'],
    [' It is the same river that flows through the whole land of ', null],
  ])
  // The words read the same either way.
  assert.equal(marked.map((segment) => segment.text + (segment.trailing ?? '')).join(''), 'The name of the second river is Gihon. It is the same river that flows through the whole land of ')
  // A run that is only the punctuation goes away; closing quotes and brackets count too.
  assert.deepEqual(attachNamePunctuation([{ text: 'Rome', entity: gihon, highlights: [] }, { text: '.’', highlights: [] }]).map((segment) => [segment.text, segment.trailing]), [['Rome', '.’']])
  // Punctuation under a different highlight keeps its own mark; words after a name stay put.
  const highlighted = [{ id: 'h1' }]
  assert.equal(attachNamePunctuation([{ text: 'Cush', entity: gihon, highlights: highlighted }, { text: '.', highlights: [] }])[0].trailing, undefined)
  assert.equal(attachNamePunctuation([{ text: 'Cush', entity: gihon, highlights: [] }, { text: ' and', highlights: [] }])[0].trailing, undefined)
})

test('a marked name keeps the opening quote right before it, so a line never ends with it', () => {
  // John 3:2 in Svenska Folkbibeln 2015: …en natt och sade: "Rabbi, vi vet att du är en lärare…
  const rabbi = { nodeId: 'bible:tipnr:Rabbi@Mat.23.7-Jhn', start: 38, end: 43 }
  const marked = attachNamePunctuation([
    { text: 'Han kom till Jesus en natt och sade: "', highlights: [] },
    { text: 'Rabbi', entity: rabbi, highlights: [] },
    { text: ', vi vet att du är en lärare som kommer från Gud.', highlights: [] },
  ])
  assert.deepEqual(marked.map((segment) => [segment.leading ?? null, segment.text, segment.trailing ?? null]), [
    [null, 'Han kom till Jesus en natt och sade: ', null],
    ['"', 'Rabbi', ','],
    [null, ' vi vet att du är en lärare som kommer från Gud.', null],
  ])
  assert.equal(marked.map((segment) => (segment.leading ?? '') + segment.text + (segment.trailing ?? '')).join(''), 'Han kom till Jesus en natt och sade: "Rabbi, vi vet att du är en lärare som kommer från Gud.')
  // Curly quotes and brackets open too, and a run that is only the quote goes away.
  assert.deepEqual(attachNamePunctuation([{ text: '“(', highlights: [] }, { text: 'Rome', entity: rabbi, highlights: [] }]).map((segment) => [segment.leading, segment.text]), [['“(', 'Rome']])
  // An apostrophe inside a word is not an opening quote ("l'" before a name), and a quote
  // under another highlight keeps its own mark.
  assert.equal(attachNamePunctuation([{ text: "de l'", highlights: [] }, { text: 'Égypte', entity: rabbi, highlights: [] }])[1].leading, undefined)
  assert.equal(attachNamePunctuation([{ text: 'sade: "', highlights: [{ id: 'h1' }] }, { text: 'Rabbi', entity: rabbi, highlights: [] }])[1].leading, undefined)
})

test('editions reorder one step at a time and the last one stays shown', () => {
  assert.deepEqual(moveEdition(['web', 'asv', 'kjv'], 'asv', -1), ['asv', 'web', 'kjv'])
  assert.deepEqual(moveEdition(['web', 'asv'], 'web', -1), ['web', 'asv'])
  assert.deepEqual(toggleEdition(['web'], 'asv', true), ['web', 'asv'])
  assert.deepEqual(toggleEdition(['web', 'asv'], 'web', false), ['asv'])
  assert.deepEqual(toggleEdition(['web'], 'web', false), ['web'])
  assert.deepEqual(unitsOf(passage, 'kjv'), [])
})

// --- where a highlight was marked ------------------------------------------------------------

test('a highlight is named where it was marked, as Reading names it', async () => {
  const { highlightSpanLabel } = await import('../src/components/notes/highlight-label.ts')
  // The names the server gives win: a novel's paragraphs, a Bible verse range.
  assert.equal(highlightSpanLabel({ canonicalStart: 'three-musketeers:prose:chapter-49.3', canonicalEnd: 'three-musketeers:prose:chapter-49.3', startLabel: 'Chapter 49, paragraph 3', endLabel: 'Chapter 49, paragraph 3' }), 'Chapter 49, paragraph 3')
  assert.equal(highlightSpanLabel({ canonicalStart: 'bible:osis:JHN.3.16', canonicalEnd: 'bible:osis:JHN.3.18', startLabel: 'John 3:16', endLabel: 'John 3:18' }), 'John 3:16–18')
  // A Bible address the server could not name still reads as a reference.
  assert.equal(highlightSpanLabel({ canonicalStart: 'bible:osis:JHN.3.18', canonicalEnd: 'bible:osis:JHN.3.18' }), 'John 3:18')
})

// --- direct entity activation in Reading -----------------------------------------------------

test('clicking an underlined name in Reading opens the right side panel directly without a two-step popover', async () => {
  const workspace = await readFile(new URL('../src/screens/ReadingWorkspace.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(workspace, /EntityNamePopover/, 'Reading must not render the retired two-step EntityNamePopover')
  assert.doesNotMatch(workspace, /\bnameCard\b/, 'dead popover state must be removed cleanly')
  assert.match(
    workspace,
    /handleActivateEntity\s*=\s*\([^)]*\)\s*=>\s*\{\s*if\s*\(!entity\.nodeId\)\s*return\s*openEntity\(entity\.nodeId,\s*entity\.label\)\s*\}/,
    'clicking a marked name must immediately open that entity in the side panel',
  )
  assert.match(workspace, /if\s*\(wide\)\s*setPanelVisible\(true\)\s*else\s*setNarrowPanelOpen\(true\)/, 'openEntity opens both desktop side panel and narrow mobile sheet')
  assert.match(workspace, /<EntityObjectPanel[\s\S]*?onOpenEntity=/, 'Reading side panel wires onOpenEntity so in-book relatives open directly in place')
})

test('ReadingWorkspace renders a calm inline status/recovery banner only when installing, offline, paused, or errored and reloads passages live once indexing finishes', async () => {
  const workspace = await readFile(new URL('../src/screens/ReadingWorkspace.tsx', import.meta.url), 'utf8')
  // Calm inline banner gated strictly to installing / offline / error / paused, dismissible per corpus, no role="alert".
  const bannerMatch = workspace.match(/\{corpus && passage && !atHome && missingEvidence[\s\S]*?\) : null\}/)
  assert.ok(bannerMatch, 'ReadingWorkspace must render the inline missing-evidence banner')
  assert.match(bannerMatch[0], /missingEvidence\.installing[\s\S]*?!canInstallEvidence[\s\S]*?companionEvidenceStatus === 'error'[\s\S]*?companionEvidenceStatus === 'paused'/)
  assert.match(bannerMatch[0], /data-reading-missing-evidence=\{missingEvidence\.resourceId\}/)
  assert.match(bannerMatch[0], /role="status"/)
  assert.doesNotMatch(bannerMatch[0], /role="alert"/, 'inline missing-evidence banner must stay calm and avoid role="alert"')
  assert.match(bannerMatch[0], /Adding \$\{missingEvidence\.title\}…/)
  assert.match(bannerMatch[0], /Indexing \$\{missingEvidence\.title\}…/)
  assert.match(bannerMatch[0], /'Retry'/)
  assert.match(bannerMatch[0], /'Resume'/)
  assert.match(bannerMatch[0], /'Add people & places'/)
  assert.match(workspace, /setDismissedEvidenceCorpora\(\(current\) => new Set\(current\)\.add\(corpus\.id\)\)/)

  // Live refresh: companionEvidenceVersion waits for isOnDevice (after indexing finishes) and
  // triggers both fetchPassage and fetchEntitiesAt effects.
  assert.match(workspace, /const companionEvidenceReady = Boolean\(companionEvidenceEntry && isOnDevice\(companionEvidenceEntry\)\)/)
  assert.match(workspace, /const companionEvidenceVersion = companionEvidenceReady \? \(companionEvidenceEntry\?\.state\.activeVersion \?\? ''\) : ''/)
  assert.match(workspace, /\[ready, session\.corpusId, editionsKey, scope, extendedRange, applySelection, companionEvidenceVersion\]/)
  assert.match(workspace, /\[session\.corpusId, attestedKey, companionEvidenceVersion\]/)
})
