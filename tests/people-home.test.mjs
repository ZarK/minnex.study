// The People & places home (src/screens/people/people-directory.ts and PeopleHome.tsx): the A to
// Z list across books, its chips, its one heading, the offer to read a typed reference, and
// the page a name opens. The names are pinned from the installed books (the Bible's name index,
// the Odyssey, and The Three Musketeers).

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

const {
  booksWithEntries,
  directoryDetail,
  directoryHeading,
  filterDirectory,
  foldForMatch,
  kindFilterOf,
  matchingAlias,
  mayBeReference,
  possessive,
  presentKindFilters,
  sortAtoZ,
} = await import('../src/screens/people/people-directory.ts')

const entry = (id, label, kind, bookId, bookLabel, firstAt) => ({ id, label, kind, bookId, bookLabel, firstAt })

const BIBLE = ['bible', 'Bible']
const ODYSSEY = ['odyssey', 'Odyssey']
const MUSKETEERS = ['three-musketeers', 'The Three Musketeers']

const entries = sortAtoZ([
  entry('bible:tipnr:Moses@Exo.2.10-Rev', 'Moses', 'person', ...BIBLE, 'Exodus 2:10'),
  entry('bible:tipnr:Aaron@Exo.4.14-Heb', 'Aaron', 'person', ...BIBLE, 'Exodus 4:14'),
  entry('bible:tipnr:Amos@Amo.1.1', 'Amos', 'person', ...BIBLE, 'Amos 1:1'),
  entry('bible:tipnr:LORD@Gen.2.4-Rev', 'LORD', 'concept', ...BIBLE, 'Genesis 2:4'),
  entry('bible:tipnr-collective:people-of-israel', 'People of Israel', 'group', ...BIBLE, 'Genesis 32:32'),
  entry('bible:openbible:Eden', 'Eden', 'place', ...BIBLE, 'Genesis 2:8'),
  entry('odyssey:person:odysseus', 'Odysseus', 'person', ...ODYSSEY, 'Book 1, line 21'),
  entry('odyssey:place:ithaca', 'Ithaca', 'place', ...ODYSSEY, 'Book 1, line 18'),
  entry('three-musketeers:person:d-artagnan', 'd’Artagnan', 'person', ...MUSKETEERS, 'Preface, paragraph 1'),
  entry('three-musketeers:person:treville', 'Monsieur de Tréville', 'person', ...MUSKETEERS, 'Preface, paragraph 4'),
])

test('everyone reads A to Z across books, ignoring case, accents and apostrophes', () => {
  assert.deepEqual(entries.map((item) => item.label), [
    'Aaron', 'Amos', 'd’Artagnan', 'Eden', 'Ithaca', 'LORD', 'Monsieur de Tréville', 'Moses', 'Odysseus', 'People of Israel',
  ])
  assert.equal(foldForMatch('Tréville'), 'treville')
  assert.equal(foldForMatch('d’Artagnan'), "d'artagnan")
})

test('the filter puts the name itself first, then names starting with it, then the rest', () => {
  assert.deepEqual(filterDirectory(entries, { query: 'mos' }).map((item) => item.label), ['Moses', 'Amos'])
  assert.deepEqual(filterDirectory(entries, { query: 'Amos' }).map((item) => item.label), ['Amos'])
  assert.deepEqual(filterDirectory(entries, { query: 'dartagnan' }).map((item) => item.label), ['d’Artagnan'])
  assert.deepEqual(filterDirectory(entries, { query: "d'art" }).map((item) => item.label), ['d’Artagnan'])
  assert.deepEqual(filterDirectory(entries, { query: 'treville' }).map((item) => item.label), ['Monsieur de Tréville'])
  assert.deepEqual(filterDirectory(entries, { query: 'israel' }).map((item) => item.label), ['People of Israel'])
  assert.deepEqual(filterDirectory(entries, { query: '   ' }).length, entries.length)
})

test('the filter finds a place by the other names the books give it, and says which one', () => {
  // TIPNR's Rome, with the names its references use, beside places that only contain "rome".
  const withRome = sortAtoZ([
    ...entries,
    { ...entry('bible:tipnr:Rome@Jhn.11.48-Phm', 'Rome', 'place', ...BIBLE, '1 Maccabees 1:10'), aliases: ['Roman', 'Roman colony', 'Romans'] },
    entry('three-musketeers:place:drome', 'Drome', 'place', ...MUSKETEERS, 'Chapter 1, paragraph 2'),
  ])
  assert.deepEqual(filterDirectory(withRome, { query: 'rome' }).map((item) => item.label), ['Rome', 'Drome'])
  // Found only by another name: after the names that match themselves the same way.
  assert.deepEqual(filterDirectory(withRome, { query: 'romans' }).map((item) => item.label), ['Rome'])
  const rome = withRome.find((item) => item.label === 'Rome')
  assert.equal(matchingAlias(rome, 'romans'), 'Romans')
  assert.equal(matchingAlias(rome, 'rome'), null, 'the name itself matches')
  assert.equal(matchingAlias(rome, ''), null)
  assert.equal(directoryDetail(rome, false, matchingAlias(rome, 'colony')), 'Place, also called Roman colony')
  const withAlias = sortAtoZ([{ ...entry('n', 'Gihon', 'place', ...BIBLE), aliases: ['Gihon spring'] }, entry('m', 'Spring Gate', 'place', ...BIBLE)])
  assert.deepEqual(filterDirectory(withAlias, { query: 'spring' }).map((item) => item.label), ['Spring Gate', 'Gihon'])
})

test('kind and book chips narrow the list; only kinds and books that exist get a chip', () => {
  assert.deepEqual(filterDirectory(entries, { kind: 'place' }).map((item) => item.label), ['Eden', 'Ithaca'])
  assert.deepEqual(filterDirectory(entries, { kind: 'other' }).map((item) => item.label), ['LORD'])
  assert.deepEqual(filterDirectory(entries, { bookId: 'odyssey' }).map((item) => item.label), ['Ithaca', 'Odysseus'])
  assert.deepEqual(filterDirectory(entries, { kind: 'person', bookId: 'three-musketeers', query: 'tre' }).map((item) => item.label), ['Monsieur de Tréville'])
  assert.deepEqual(presentKindFilters(entries.map((item) => item.kind)), ['person', 'place', 'group', 'other'])
  assert.deepEqual(presentKindFilters(['person', 'place']), ['person', 'place'])
  // A single kind gets no chips: one chip could only empty the list.
  assert.deepEqual(presentKindFilters(['person', 'person']), [])
  assert.equal(kindFilterOf('concept'), 'other')
  const books = [{ id: 'bible', label: 'Bible' }, { id: 'edda', label: 'Poetic Edda' }, { id: 'odyssey', label: 'Odyssey' }]
  assert.deepEqual(booksWithEntries(books, entries).map((book) => book.id), ['bible', 'odyssey'])
})

test('each row says what the name is and where it first appears, with the book when there are several', () => {
  const aaron = entries.find((item) => item.label === 'Aaron')
  assert.equal(directoryDetail(aaron, true), 'Person, first at Exodus 4:14 · Bible')
  assert.equal(directoryDetail(aaron, false), 'Person, first at Exodus 4:14')
  assert.equal(directoryDetail({ kind: 'group', bookLabel: 'Bible' }, false), 'Group')
})

test('one heading carries the one count', () => {
  assert.equal(directoryHeading({ count: 4588 }), 'Everyone A to Z · 4,588')
  assert.equal(directoryHeading({ kind: 'place', count: 1204 }), 'Places A to Z · 1,204')
  assert.equal(directoryHeading({ query: 'mos', count: 2 }), 'Matching “mos” · 2')
  assert.equal(directoryHeading({ count: null }), 'Everyone A to Z')
})

test('typed references are worth asking the books about; names are not', () => {
  for (const text of ['Exodus 2:10', '9.1', 'Genesis 2', '1 Kings 4:6']) assert.equal(mayBeReference(text), true, text)
  for (const text of ['Moses', 'd’Artagnan', '', '   ', 'a long sentence that mentions chapter 12 of something far too long']) assert.equal(mayBeReference(text), false, text)
})

test('possessives read naturally', () => {
  assert.equal(possessive('Abraham'), 'Abraham’s')
  assert.equal(possessive('Moses'), 'Moses’')
  assert.equal(possessive('d’Artagnan'), 'd’Artagnan’s')
})

// The place is built on the workspace contract: a home, one page per name, and the
// connections view, with the old Connections screen gone.
test('People & places routes to the home, a page per name, and the connections view', async () => {
  const place = await readFile(new URL('../src/screens/places/PeoplePlace.tsx', import.meta.url), 'utf8')
  assert.match(place, /PeopleWorkspace as PeoplePlace/)
  assert.doesNotMatch(place, /legacy-adapters/)
  const workspace = await readFile(new URL('../src/screens/PeopleWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(workspace, /variant="page"/)
  assert.match(workspace, /onOpenConnections/)
  assert.match(workspace, /peopleView: 'connections'/)

  const home = await readFile(new URL('../src/screens/people/PeopleHome.tsx', import.meta.url), 'utf8')
  for (const required of ['People & places', 'Filter people and places', 'Often mentioned', "kind: 'passage'", 'Browse Library', 'No people or places yet', 'Download books with indexed names or the Rulers and families pack from Library.']) {
    assert.ok(home.includes(required), `the home keeps: ${required}`)
  }
  // No work titles in the empty state: it speaks of books, not of one book.
  assert.ok(!/No people or places yet[\s\S]{0,400}(Bible|Odyssey|Edda|Musketeers)/.test(home))
  for (const retired of ['Look up a reference', 'Start with someone', 'Find a person, place, or thing', 'All kinds', 'All books', 'entities']) {
    assert.ok(!home.replace(/\/\/[^\n]*/g, '').includes(`'${retired}`) && !home.includes(`>${retired}<`), `retired wording is gone: ${retired}`)
  }
})

test('people the text never names sort after everyone named, under a readable name', async () => {
  const { sortAtoZ, hasName, unnamedLabel } = await import('../src/screens/people/people-directory.ts')
  // TIPNR marks Herodias's daughter (Matthew 14:6) with a bracketed placeholder.
  assert.equal(hasName('[ ]'), false)
  assert.equal(hasName('Aaron'), true)
  assert.equal(unnamedLabel('person'), 'Unnamed person')
  const sorted = sortAtoZ([
    { id: 'bible:tipnr:unnamed@Mat.14.6', label: 'Unnamed person', kind: 'person', bookId: 'bible', bookLabel: 'Bible' },
    { id: 'bible:tipnr:Aaron@Exo.4.14-Heb', label: 'Aaron', kind: 'person', bookId: 'bible', bookLabel: 'Bible' },
  ])
  assert.deepEqual(sorted.map((entry) => entry.label), ['Aaron', 'Unnamed person'])
})
