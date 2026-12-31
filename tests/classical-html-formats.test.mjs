// What the classical shelf needed of Project Gutenberg HTML, each read from an excerpt of the real
// pinned file: notes set as paragraphs of their own with a link back to the text, books and
// chapters headed in one size, a chapter's title set as a heading of its own, a preface set
// larger than the books, and a set printed in volumes, one file each.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseChapteredEdition } from '../server/corpus/chaptered-prose.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const bytes = (name) => readFileSync(new URL(`./fixtures/classical/${name}`, import.meta.url))
const text = (name) => bytes(name).toString('utf8')
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.units.length])
const words = (parsed) => parsed.books.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')

test('Gutenberg HTML: a note set as a paragraph after its anchor joins the paragraph that cites it', () => {
  const parsed = parseGutenbergHtml(text('josephus-antiquities-excerpt.htm'), { returnNotes: true, nestKinds: true, divisionLevels: [[2, 3]] })
  const cited = parsed.books[0].units[1]
  assert.ok(cited.text.startsWith('2. Moreover, Moses, after the seventh day was over begins to talk philosophically'))
  assert.equal(cited.footnotes.length, 1)
  assert.ok(cited.footnotes[0].startsWith('Since Josephus, in his Preface, sect. 4, says that Moses wrote some things enigmatically'))
  assert.ok(!/return|^\d|^\[|\]$/u.test(cited.footnotes[0]))
  // The note is not read a second time as text, and the heading over the notes heads nothing.
  assert.ok(!words(parsed).includes('Since Josephus, in his Preface'))
  assert.ok(!parsed.books.some((book) => /FOOTNOTES/u.test(book.title)))
})

test('Gutenberg HTML: the line that heads the notes is not text, and a note of two paragraphs is one note', () => {
  const parsed = parseGutenbergHtml(text('josephus-jewish-war-excerpt.htm'), { returnNotes: true, nestKinds: true, divisionLevels: [[1, 2]] })
  assert.deepEqual(outline(parsed), [['preface', 1], ['b3/c9', 3], ['b3/c10', 9]])
  assert.ok(!words(parsed).includes('FOOTNOTES'))
  assert.ok(parsed.books[0].units[0].footnotes[0].startsWith('I have already observed more than once, that this History of the Jewish War was Josephus\'s first work'))
  const [note] = parsed.books[2].units.flatMap((unit) => unit.footnotes ?? [])
  assert.ok(note.startsWith('I do not know where to find the law of Moses here mentioned by Josephus'))
  assert.ok(note.includes('delivered by Moses. (It may be worth our while to observe here'))
  assert.ok(note.endsWith('hang on the trees all winter long.)'))
})

test('Gutenberg HTML: books and chapters headed in one size nest by what they name', () => {
  const parsed = parseGutenbergHtml(text('josephus-antiquities-excerpt.htm'), { returnNotes: true, nestKinds: true, divisionLevels: [[2, 3]] })
  assert.deepEqual(outline(parsed), [['b1', 2], ['b16/c2', 1], ['b16/c3', 1]])
  assert.deepEqual([...parsed.dividers], [['b16', 'BOOK XVI. Containing The Interval Of Twelve Years.—From The Finishing Of The Temple By Herod To The Death Of Alexander And Aristobulus.']])
})

test('Gutenberg HTML: a title set as a heading of its own under the chapter number is that chapter\'s title', () => {
  const parsed = parseGutenbergHtml(text('josephus-antiquities-excerpt.htm'), { returnNotes: true, nestKinds: true, divisionLevels: [[2, 3]] })
  const chapter = parsed.books.find((book) => book.slug === 'b16/c3')
  assert.equal(chapter.title, 'CHAPTER 3: How Great Disturbances Arose In Herods Family On His Preferring Antipater His Eldest Son Before The Rest, Till Alexander Took That Injury Very Heinously.')
  assert.ok(chapter.units[0].text.startsWith('1. But now the affairs in Herod\'s family were in more and more disorder'))
})

test('Gutenberg HTML: heading sizes named together divide the book as one level', () => {
  const parsed = parseGutenbergHtml(bytes('ammianus-excerpt.htm').toString('latin1'), { divisionLevels: [[1, 2, 3]] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    ['preface', 'PREFACE.', 1], ['history-of-ammianus-marcellinus', 'THE HISTORY OF AMMIANUS MARCELLINUS.', 1], ['b14', 'BOOK XIV.', 5],
  ])
  assert.equal(parsed.books[1].units[0].text, 'THE FIRST THIRTEEN BOOKS ARE LOST.')
})

test('Gutenberg HTML: a set printed in volumes reads as one book, volume after volume', () => {
  const edition = {
    id: 'excerpt', language: 'eng', format: 'gutenberg-html', assetIds: ['volume-1', 'volume-2'],
    volumes: [{ assetId: 'volume-1' }, { assetId: 'volume-2' }],
    spinePaths: ['b5', 'b6', 'b7', 'b8'],
  }
  const parsed = parseChapteredEdition(edition, new Map([['volume-1', bytes('pausanias-volume-1-excerpt.htm')], ['volume-2', bytes('pausanias-volume-2-excerpt.htm')]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b5', 'b6', 'b7', 'b8'])
  assert.ok(parsed.books[1].units[0].text.startsWith('And the old theatre between the market-place'))
  assert.ok(parsed.books[2].units[0].text.startsWith('Now the country between Elis and Sicyonia'))
  const parts = parseChapteredEdition({ ...edition, volumes: [{ assetId: 'volume-1', part: 'v1', title: 'Volume I' }, { assetId: 'volume-2', part: 'v2', title: 'Volume II' }], spinePaths: ['v1/b5', 'v1/b6', 'v2/b7', 'v2/b8'] }, new Map([['volume-1', bytes('pausanias-volume-1-excerpt.htm')], ['volume-2', bytes('pausanias-volume-2-excerpt.htm')]]))
  assert.deepEqual(parts.books.map((book) => book.slug), ['v1/b5', 'v1/b6', 'v2/b7', 'v2/b8'])
})

test('Gutenberg HTML: a page number set in the running text in a class of its own is not read', () => {
  const parsed = parseGutenbergHtml(text('arrian-excerpt.htm'))
  assert.equal(parsed.books.length, 1)
  const all = words(parsed)
  assert.ok(all.includes('advanced first into the river with a run, in order to alarm the Persians by the rapidity of their onset'))
  assert.ok(!/\b(?:99|100|101)\b/u.test(all), 'no printed page number stands in the text')
  assert.ok(!/\d\p{L}/u.test(all), 'no number is joined to the word after it')
})

test('Gutenberg HTML: a note printed in the margin is a note of its paragraph, not words of its sentences', () => {
  const first = parseGutenbergHtml(text('polybius-volume-1-excerpt.htm'))
  const opening = first.books[0].units[0]
  assert.ok(opening.text.startsWith('1. Had the praise of History been passed over by former Chroniclers it would perhaps have been incumbent upon me'))
  assert.ok(opening.text.includes('within a period of not quite fifty-three years? Or who again can be so completely absorbed'))
  assert.deepEqual(opening.footnotes, ['Introduction. The importance and magnitude of the subject.', 'B.C. 219-167.'])

  const second = parseGutenbergHtml(text('polybius-volume-2-excerpt.htm'))
  const [speech, resolve] = second.books[0].units
  assert.ok(speech.text.includes('exhorted them not to be dismayed by the disaster which had befallen them.'))
  assert.ok(speech.text.includes('With these words he left his colleague, Marcus Silanus, with five hundred horse'))
  assert.deepEqual(speech.footnotes, ['Speech of Publius Scipio to the soldiers in Spain, B.C. 210.', 'Scipio crosses the Ebro, and swoops down upon New Carthage.'])
  assert.ok(resolve.text.includes('source of supplies to the enemy and of damage to the Romans'))
  assert.deepEqual(resolve.footnotes, ['He determines to attempt New Carthage.'])
  assert.ok(!words(second).includes('New Carthage. Marcus'))
})

test('Gutenberg HTML: a note cited from a margin note is a note of the same paragraph', () => {
  const parsed = parseGutenbergHtml(text('polybius-volume-2-excerpt.htm'))
  const tactics = parsed.books[0].units[2]
  assert.ok(tactics.text.startsWith('23. Now the movements which he undertook to teach the horsemen as being universally applicable to cavalry warfare were these. In the first place'))
  assert.equal(tactics.footnotes.length, 2)
  assert.equal(tactics.footnotes[0], 'The cavalry tactics of Philopoemen, B.C. 210-209.')
  assert.ok(tactics.footnotes[1].startsWith('This and the following chapter were formerly assigned to the description of Scipio’s proceedings in Spain'))
})
