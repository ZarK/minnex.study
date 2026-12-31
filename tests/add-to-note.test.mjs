// The pure parts of "Add to note" (src/components/notes/capture.ts): the lines a capture
// writes, the words it uses, the title a new note gets, the order of the chooser's entries,
// and where the anchored chooser sits. Runs the TypeScript module directly under Node's type
// stripping, with extensionless relative imports resolved to .ts.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
  CAPTURE_SET_LIMIT,
  EMPTY_CAPTURE_EXPLANATION,
  MATCHING_NOTE_LIMIT,
  RECENT_NOTE_COUNT,
  addToNoteLabel,
  addedToNoteMessage,
  addingFailedMessage,
  addingFailedNotice,
  capCapture,
  cappedSetHeading,
  captureAppendRequest,
  captureChooserEntries,
  captureOrigin,
  captureSubject,
  defaultNoteTitle,
  displayNoteTitle,
  entityItem,
  featureItem,
  highlightItem,
  passageItem,
  passagesHeading,
  placeChooser,
  searchResultsHeading,
  sourceListItems,
} = await import('../src/components/notes/capture.ts')

function summary(id, title, updatedAt, excerpt = '') {
  return { id, title, excerpt, collectionId: null, tags: [], pinned: false, archived: false, linkCount: 0, createdAt: updatedAt, updatedAt }
}

const NOTES = [
  summary('01A', 'Rivers of Eden', '2026-10-01T10:00:00.000Z', 'Pishon, Gihon'),
  summary('01B', 'Abraham’s journey', '2026-10-05T10:00:00.000Z'),
  summary('01C', '', '2026-10-04T10:00:00.000Z', 'a draft with no title'),
  summary('01D', 'Égypte et Canaan', '2026-10-03T10:00:00.000Z'),
  summary('01E', 'Psalms I love', '2026-10-02T10:00:00.000Z'),
]

test('a passage line keeps its address and only records the edition it came from', () => {
  assert.deepEqual(passageItem({ corpusId: 'bible', start: 'bible:osis:GEN.2.14', label: 'Genesis 2:14' }), {
    target: { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14' },
    label: 'Genesis 2:14',
  })
  const range = passageItem({ corpusId: 'bible', start: 'bible:osis:GEN.2.10', end: 'bible:osis:GEN.2.14', label: 'Genesis 2:10–14', editionId: 'web' })
  assert.equal(range.target.end, 'bible:osis:GEN.2.14')
  assert.deepEqual(range.target.capturedFrom, { editionId: 'web' })
})

test('people, places, and highlights become their own lines', () => {
  assert.deepEqual(entityItem({ entityId: 'tipnr:abraham', name: 'Abraham' }), { target: { kind: 'entity', entityId: 'tipnr:abraham' }, label: 'Abraham' })
  assert.deepEqual(highlightItem({ highlightId: 'H1', label: 'Genesis 2:14', quote: 'the third river' }), {
    target: { kind: 'highlight', highlightId: 'H1' },
    label: 'Genesis 2:14',
    quote: 'the third river',
  })
})

test('a map object reads with its year, while the link keeps name and year apart', () => {
  const realm = featureItem({ featureKind: 'realm', featureId: 'Q2277', name: 'Roman Empire', year: 117 })
  assert.equal(realm.label, 'Roman Empire · 117 CE')
  assert.deepEqual(realm.target, { kind: 'feature', featureKind: 'realm', featureId: 'Q2277', label: 'Roman Empire', year: 117 })
  // Internal years are astronomical: 0 is 1 BCE and -43 is 44 BCE.
  assert.equal(featureItem({ featureKind: 'city', featureId: 'rome', name: 'Rome', year: -43 }).label, 'Rome · 44 BCE')
  assert.equal(featureItem({ featureKind: 'city', featureId: 'rome', name: 'Rome', year: 0 }).label, 'Rome · 1 BCE')
  const undated = featureItem({ featureKind: 'find', featureId: 'f-9', name: 'Hoard of coins' })
  assert.equal(undated.label, 'Hoard of coins')
  assert.equal('year' in undated.target, false)
})

test('an ordered source becomes lines in its own order', () => {
  const items = sourceListItems({
    items: [
      { reference: { corpusId: 'bible', editionId: '', start: 'bible:osis:GEN.2.14', end: 'bible:osis:GEN.2.14', displayAddress: 'Genesis 2:14' }, label: 'Genesis 2:14' },
      { reference: null, target: { kind: 'entity', entityId: 'tipnr:eden' }, label: 'Eden' },
      { reference: { corpusId: 'bible', editionId: 'asv', start: 'bible:osis:GEN.2.10', end: 'bible:osis:GEN.2.10', displayAddress: 'Genesis 2:10' }, label: 'Genesis 2:10' },
      { reference: null, label: 'nothing to point at' },
    ],
  })
  assert.deepEqual(items.map((item) => item.label), ['Genesis 2:14', 'Eden', 'Genesis 2:10'])
  assert.equal(items[0].target.capturedFrom, undefined, 'an unknown edition is not recorded')
  assert.deepEqual(items[1].target, { kind: 'entity', entityId: 'tipnr:eden' })
  assert.deepEqual(items[2].target.capturedFrom, { editionId: 'asv' })
})

test('one verb, and a set names its size', () => {
  assert.equal(addToNoteLabel(), 'Add to note')
  assert.equal(addToNoteLabel(1), 'Add to note')
  assert.equal(addToNoteLabel(0), 'Add to note')
  assert.equal(addToNoteLabel(47), 'Add 47 passages to a note')
  assert.equal(addToNoteLabel(2622, 'places'), 'Add 2,622 places to a note')
  assert.equal(addedToNoteMessage('Rivers of Eden'), 'Added to Rivers of Eden')
  assert.equal(addedToNoteMessage('  '), 'Added to Untitled note')
  assert.equal(addingFailedMessage('Rivers of Eden'), 'Adding to Rivers of Eden failed. Try again.')
  assert.equal(addingFailedNotice('Rivers of Eden'), 'Adding to Rivers of Eden failed.')
  assert.equal(displayNoteTitle(''), 'Untitled note')
  assert.match(EMPTY_CAPTURE_EXPLANATION, /nothing here to add/)
})

test('set headings use human titles and say when a set was cut', () => {
  assert.equal(searchResultsHeading(' Eden '), 'Eden — search results')
  assert.equal(passagesHeading('Abraham'), "Abraham's passages")
  assert.equal(CAPTURE_SET_LIMIT, 200)
  assert.equal(cappedSetHeading('Eden — search results', 200, 2622), 'Eden — search results · first 200 of 2,622')
  assert.equal(cappedSetHeading('Eden — search results', 47, 47), 'Eden — search results')
})

test('every capture is cut at the cap and its heading says so', () => {
  const passages = Array.from({ length: 299 }, (_, index) => passageItem({ corpusId: 'bible', start: `bible:osis:GEN.1.${index + 1}`, label: `Genesis 1:${index + 1}` }))
  const capped = capCapture(passages, "Abraham's passages")
  assert.equal(capped.items.length, CAPTURE_SET_LIMIT)
  assert.equal(capped.items[0].label, 'Genesis 1:1', 'the first lines in the set’s own order are kept')
  assert.equal(capped.heading, "Abraham's passages · first 200 of 299")
  assert.equal(capCapture(passages).heading, 'First 200 of 299')
  // A set already cut by its caller is left as it is.
  const already = capCapture(passages.slice(0, 200), 'Eden — search results · first 200 of 2,622')
  assert.equal(already.items.length, 200)
  assert.equal(already.heading, 'Eden — search results · first 200 of 2,622')
  assert.deepEqual(capCapture(passages.slice(0, 3)), { items: passages.slice(0, 3), heading: undefined })
})

test('the chooser names what it adds when it knows', () => {
  assert.equal(captureSubject([entityItem({ entityId: 'e', name: 'Abraham' })]), 'Abraham')
  assert.equal(captureSubject([], 'Eden — search results'), 'Eden — search results')
  assert.equal(captureSubject(() => []), null)
  assert.equal(captureSubject([entityItem({ entityId: 'a', name: 'A' }), entityItem({ entityId: 'b', name: 'B' })]), '2 items')
})

test('a new note is titled by the one thing, the set heading, or the first thing and the rest', () => {
  const passage = passageItem({ corpusId: 'bible', start: 'bible:osis:GEN.2.14', label: 'Genesis 2:14' })
  const person = entityItem({ entityId: 'tipnr:abraham', name: 'Abraham' })
  assert.equal(defaultNoteTitle([passage]), 'Genesis 2:14')
  assert.equal(defaultNoteTitle([person]), 'Abraham')
  assert.equal(defaultNoteTitle([passage, person], 'Eden — search results'), 'Eden — search results')
  assert.equal(defaultNoteTitle([passage, person, person]), 'Genesis 2:14 and 2 more')
  assert.equal(defaultNoteTitle([]), 'New note')
})

test('a note started under the set heading does not repeat it as its first line', () => {
  const items = [entityItem({ entityId: 'tipnr:eden', name: 'Eden' })]
  assert.deepEqual(captureAppendRequest({ items, heading: 'Eden — search results', noteTitle: 'Eden — search results' }), { items })
  assert.deepEqual(captureAppendRequest({ items, heading: 'Eden — search results', noteTitle: 'My trip' }), { items, heading: 'Eden — search results' })
  assert.deepEqual(captureAppendRequest({ items, heading: 'Eden — search results', baseUpdatedAt: '2026-10-01T10:00:00.000Z' }), {
    items,
    heading: 'Eden — search results',
    baseUpdatedAt: '2026-10-01T10:00:00.000Z',
  })
  assert.deepEqual(captureAppendRequest({ items, heading: '   ' }), { items })
})

test('a note started from a capture records the place it came from', () => {
  const now = new Date('2026-10-10T08:00:00.000Z')
  assert.deepEqual(captureOrigin('reading', now), { kind: 'context', surface: 'reading', capturedAt: '2026-10-10T08:00:00.000Z' })
  assert.equal(captureOrigin('people', now).surface, 'connections')
  assert.equal(captureOrigin('atlas', now).surface, 'atlas')
})

test('the chooser lists the current note, three recent notes, then New note', () => {
  const { entries } = captureChooserEntries({ notes: NOTES, current: { noteId: '01A', title: 'Rivers of Eden' }, filter: '' })
  assert.deepEqual(entries.map((entry) => entry.key), ['note:01A', 'note:01B', 'note:01C', 'note:01D', 'new'])
  assert.deepEqual(entries.map((entry) => entry.kind === 'note' ? entry.group : 'new'), ['current', 'recent', 'recent', 'recent', 'new'])
  assert.equal(entries[2].title, 'Untitled note')
  assert.equal(RECENT_NOTE_COUNT, 3)

  const withoutCurrent = captureChooserEntries({ notes: NOTES, current: null, filter: '' }).entries
  assert.deepEqual(withoutCurrent.map((entry) => entry.key), ['note:01B', 'note:01C', 'note:01D', 'new'])

  // A docked note that has no saved file yet is still the current note.
  const draft = captureChooserEntries({ notes: NOTES, current: { noteId: '01Z', title: '' }, filter: '' }).entries
  assert.equal(draft[0].key, 'note:01Z')
  assert.equal(draft[0].title, 'Untitled note')

  assert.deepEqual(captureChooserEntries({ notes: [], current: null, filter: '' }).entries, [{ kind: 'new', key: 'new' }])
})

test('the filter matches every note by title, ignoring case and accents, current note first', () => {
  const egypt = captureChooserEntries({ notes: NOTES, current: null, filter: 'egypte' })
  assert.deepEqual(egypt.entries.map((entry) => entry.key), ['note:01D', 'new'])
  assert.equal(egypt.matchCount, 1)

  const byTitleOnly = captureChooserEntries({ notes: NOTES, current: null, filter: 'gihon' })
  assert.deepEqual(byTitleOnly.entries.map((entry) => entry.key), ['new'], 'the excerpt is not the title')

  const untitled = captureChooserEntries({ notes: NOTES, current: null, filter: 'untitled' })
  assert.deepEqual(untitled.entries.map((entry) => entry.key), ['note:01C', 'new'])

  const many = captureChooserEntries({ notes: NOTES, current: { noteId: '01E', title: 'Psalms I love' }, filter: 'e' })
  assert.equal(many.entries[0].key, 'note:01E')
  assert.equal(many.entries[0].group, 'current')
  // Then the other matches, most recently changed first.
  assert.deepEqual(many.entries.slice(1).map((entry) => entry.key), ['note:01B', 'note:01C', 'note:01D', 'note:01A', 'new'])
})

test('a long filter result is cut and counted', () => {
  const notes = Array.from({ length: 80 }, (_, index) => summary(`N${String(index).padStart(3, '0')}`, `Journey ${index}`, `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`))
  const result = captureChooserEntries({ notes, current: null, filter: 'journey' })
  assert.equal(result.entries.length, MATCHING_NOTE_LIMIT + 1)
  assert.equal(result.matchCount, 80)
  assert.equal(result.entries.at(-1).kind, 'new')
})

test('the chooser sits below its control when it fits, above when it does not, inside the viewport', () => {
  const viewport = { width: 1200, height: 800 }
  const size = { width: 320, height: 300 }
  assert.deepEqual(placeChooser({ top: 100, bottom: 144, left: 200, right: 340 }, size, viewport), { top: 152, left: 200, side: 'below' })
  assert.deepEqual(placeChooser({ top: 700, bottom: 744, left: 200, right: 340 }, size, viewport), { top: 392, left: 200, side: 'above' })
  // Near the right edge it aligns with the control's right edge.
  assert.equal(placeChooser({ top: 100, bottom: 144, left: 1100, right: 1180 }, size, viewport).left, 860)
  // A chooser taller than either side stays inside the viewport.
  const tall = placeChooser({ top: 380, bottom: 420, left: 0, right: 40 }, { width: 320, height: 700 }, viewport)
  assert.equal(tall.left, 8)
  assert.ok(tall.top >= 8 && tall.top + 700 <= 800 - 8 + 0.001)
})

test('the button and chooser keep the one verb and the chooser anatomy', async () => {
  const button = await readFile(new URL('../src/components/notes/AddToNoteButton.tsx', import.meta.url), 'utf8')
  const chooser = await readFile(new URL('../src/components/notes/AddToNoteChooser.tsx', import.meta.url), 'utf8')
  assert.match(button, /label = 'Add to note'/)
  assert.match(button, /'aria-haspopup': 'dialog'/)
  assert.match(button, /'aria-expanded': expanded/)
  for (const words of ['Current note', 'Recent', 'New note…', 'Filter notes', 'Adding…', "label: 'Open'"]) {
    assert.ok(chooser.includes(words), words)
  }
  assert.match(chooser, /role="dialog"/)
  assert.match(chooser, /role="listbox"/)
  assert.doesNotMatch(button + chooser, /study list|Study List/)
})
