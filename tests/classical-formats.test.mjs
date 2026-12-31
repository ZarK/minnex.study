// What the classical shelf needed of the edition formats, each read from an excerpt of the real
// pinned file: Perseus translations, chapters numbered with a letter, words an editor brackets,
// divisions headed twice, Standard Ebooks books that hold several lives, poems set line by line
// and the argument printed under a heading. And years before the common era on a shelf line.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { divisionLabel, divisionPathLabel, parseStandardEbooksWork } from '../server/corpus/chaptered-prose.mjs'
import { parsePerseusTei } from '../server/corpus/formats/perseus-tei.mjs'
import { novelShelfLine } from '../src/screens/library-shelf.ts'

const text = (name) => readFileSync(new URL(`./fixtures/classical/${name}`, import.meta.url), 'utf8')
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])

test('Perseus TEI: a translation is read as the edition it is', () => {
  const parsed = parsePerseusTei(text('xenophon-anabasis-excerpt.xml'))
  assert.deepEqual(outline(parsed), [['b1/c1', 'Chapter 1', 11], ['b2/c6', 'Chapter 6', 30]])
  assert.deepEqual([...parsed.dividers], [['b1', 'Book 1'], ['b2', 'Book 2']])
  assert.ok(parsed.books[0].units[0].text.startsWith('Darius and Parysatis had two sons born to them'))
  assert.deepEqual([parsed.edition.title, parsed.edition.author, parsed.edition.editor, parsed.edition.language], ['Anabasis', 'Xenophon', 'Carleton L. Brownson', 'eng'])
})

test('Perseus TEI: a paragraph that begins inside a section does not run into the sentence before it', () => {
  const parsed = parsePerseusTei(text('xenophon-anabasis-excerpt.xml'))
  const all = parsed.books.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')
  assert.ok(all.includes('take the King as completely unprepared as possible. It was in the following way, then, that he gathered this force'))
  assert.ok(!/\p{Ll}[.;:?!]\p{Lu}\p{Ll}/u.test(all), 'no sentence is joined to the next')
  assert.ok(parsed.books[0].units[0].text.startsWith('Darius and Parysatis'), 'a mark at the head of a paragraph adds nothing')
})

test('Perseus TEI: a chapter numbered with a letter keeps its number, and the next chapter keeps its own', () => {
  const parsed = parsePerseusTei(text('herodotus-excerpt.xml'))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [
    ['b2/c121', 'Chapter 121'], ['b2/c121a', 'Chapter 121A'], ['b2/c121b', 'Chapter 121B'], ['b2/c122', 'Chapter 122'],
    ['b6/c121', 'Chapter 121'], ['b6/c122', 'Chapter 122'], ['b6/c123', 'Chapter 123'],
  ])
  assert.equal(divisionLabel('c121a'), 'Chapter 121A')
  assert.equal(divisionPathLabel('b2/c121a'), 'Book 2, Chapter 121A')
})

test('a division path with a lettered number is an address reading accepts', () => {
  const adapter = buildChapteredProseAdapter({ corpusId: 'excerpts', label: 'Excerpts', works: [] })
  const address = `excerpts:${adapter.scheme}:herodotus/b2/c121a/u1`
  assert.equal(adapter.parseAddress(address)?.book, 'b2/c121a')
  assert.equal(adapter.parseAddress(address.replace('c121a', 'c121A')), null)
  assert.equal(adapter.parseAddress(address.replace('c121a', 'c121ab')), null)
})

test('Perseus TEI: words the editor brackets are printed in square brackets, not left out', () => {
  const parsed = parsePerseusTei(text('herodotus-excerpt.xml'))
  const bracketed = parsed.books.find((book) => book.slug === 'b6/c122')
  assert.ok(bracketed, 'the chapter Godley brackets whole is there')
  assert.ok(bracketed.units[0].text.startsWith('[Καλλίεω δὲ τούτου ἄξιον πολλαχοῦ μνήμην'))
  assert.ok(bracketed.units.at(-1).text.endsWith(']'))
})

test('Perseus TEI: a division headed twice is titled by both headings', () => {
  const parsed = parsePerseusTei(text('livy-excerpt.xml'))
  assert.deepEqual([...parsed.dividers], [['b1', 'Book I: The Earliest Legends'], ['b6', 'Book VI: B.C. 389-366: The reconciliation of the orders']])
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b1/c0', 'b6/c1'])
})

const standardEbooks = (files, options = {}) => parseStandardEbooksWork(files.map(([assetId, name]) => ({ assetId, text: text(name) })), { edition: {}, ...options })

test('Standard Ebooks: a book that holds several lives reads every one of them', () => {
  const paths = { 'book-7': 'b7', 'book-7-1': 'b7/galba', 'book-7-2': 'b7/otho', 'book-7-3': 'b7/vitellius' }
  const parsed = standardEbooks([['book-7', 'suetonius-book-7.xhtml']], { divisionPath: (id) => paths[id] ?? id, endnotes: text('suetonius-endnotes.xhtml') })
  assert.deepEqual(outline(parsed), [['b7/galba', 'Galba', 2], ['b7/otho', 'Otho', 4], ['b7/vitellius', 'Vitellius', 3]])
  assert.ok(parsed.books[1].units[0].text.startsWith('The ancestors of Otho came from an old and illustrious family'))
  assert.ok(parsed.books[2].units[0].text.startsWith('Of the origin of the Vitellii different and widely varying accounts are given'))
  assert.ok(parsed.books[0].units[0].footnotes?.length > 0, 'a life keeps the notes it cites')
  // A section the edition gives no place, where it places the others, is refused, never dropped.
  assert.throws(() => standardEbooks([['book-7', 'suetonius-book-7.xhtml']], { divisionPath: (id) => ({ 'book-7': 'b7', 'book-7-1': 'b7/galba' })[id] ?? id }), /has no place in the division tree/u)
})

test('Standard Ebooks: a book is titled by its number and the title printed under it', () => {
  const life = standardEbooks([['book-1', 'suetonius-book-1.xhtml']], { divisionPath: () => 'b1', endnotes: text('suetonius-endnotes.xhtml') })
  assert.deepEqual(outline(life), [['b1', 'Book I: The Deified Julius', 2]])
  assert.equal(life.books[0].heading, 'Book I: The Deified Julius')
  assert.ok(life.books[0].units[0].text.startsWith('In the course of his sixteenth year he lost his father.'))
  const poem = standardEbooks([['book-1', 'iliad-book-1.xhtml']], { divisionPath: () => 'b1', headingArguments: true })
  assert.equal(poem.books[0].title, 'Book I: The Contention of Achilles and Agamemnon')
  assert.ok(poem.books[0].units[0].text.startsWith('The visit of Chryses, Priest of Apollo, to Agamemnon'))
  assert.ok(poem.books[0].units[1].text.startsWith('O Goddess! Sing the wrath of Peleus’ son,'))
  // A book of several lives is named by the title under its number too.
  const paths = { 'book-7': 'b7', 'book-7-1': 'b7/galba', 'book-7-2': 'b7/otho', 'book-7-3': 'b7/vitellius' }
  const lives = standardEbooks([['book-7', 'suetonius-book-7.xhtml']], { divisionPath: (id) => paths[id] ?? id, endnotes: text('suetonius-endnotes.xhtml') })
  assert.deepEqual([...lives.dividers], [['b7', 'Book VII: Galba\u2060—Otho\u2060—Vitellius']])
  // A book with no title under its number keeps the number alone.
  assert.equal(standardEbooks([['book-1', 'aeneid-book-1.xhtml']], { divisionPath: () => 'b1' }).books[0].title, 'Book I')
})

test('Standard Ebooks: a poem keeps its lines, and the argument under its heading is read first', () => {
  const parsed = standardEbooks([['book-1', 'aeneid-book-1.xhtml']], { divisionPath: () => 'b1', headingArguments: true })
  const [argument, verse] = parsed.books[0].units
  assert.ok(argument.text.startsWith('The Trojans, after a seven years’ voyage, set sail for Italy'))
  assert.equal(argument.paragraphStyle, undefined)
  assert.equal(verse.paragraphStyle, 'verse')
  assert.deepEqual(verse.text.split('\n').slice(0, 2), ['Arms, and the man I sing, who, forc’d by fate,', 'And haughty Juno’s unrelenting hate,'])
  // Without the option a heading's header is left out whole, as the editions pinned before read it.
  assert.equal(standardEbooks([['book-1', 'aeneid-book-1.xhtml']], { divisionPath: () => 'b1' }).books[0].units[0].paragraphStyle, 'verse')
})

test('Standard Ebooks: the summary under a chapter number is the chapter\'s first paragraph', () => {
  const parsed = standardEbooks([['chapter-1', 'thucydides-chapter-1.xhtml']], { divisionPath: () => 'b1/c1', headingArguments: true })
  assert.equal(parsed.books[0].units[0].text, 'The state of Greece from the earliest times to the commencement of the Peloponnesian War.')
  assert.ok(parsed.books[0].units[1].text.startsWith('Thucydides, an Athenian, wrote the history of the war'))
})

test('a shelf line names years before the common era as such', () => {
  const shelf = (startYear, endYear) => ({ author: 'A', region: 'Europe', setting: 'S', startYear, endYear })
  assert.equal(novelShelfLine(shelf(-435, -411)), 'A · S, 435 to 411 BCE')
  assert.equal(novelShelfLine(shelf(-1184, -1184)), 'A · S, 1184 BCE')
  assert.equal(novelShelfLine(shelf(-100, 96)), 'A · S, 100 BCE to 96 CE')
  assert.equal(novelShelfLine(shelf(14, 66)), 'A · S, 14 to 66 CE')
  assert.equal(novelShelfLine(shelf(1625, 1628)), 'A · S, 1625 to 1628')
})
