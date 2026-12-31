// A work Project Gutenberg holds as one ebook a volume is one Work: each volume's file is read by
// its own headings and stands under its volume. Read from excerpts of the two ebooks of Dampier's
// Voyage to New Holland (#15675 and #15685).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { chapteredDivisionDigest, parseChapteredEdition, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const excerpt = (name) => readFileSync(new URL(`./fixtures/prose-formats/${name}`, import.meta.url))

const EDITION = {
  id: 'excerpt',
  label: 'Excerpt',
  language: 'eng',
  format: 'gutenberg-html',
  encoding: 'declared',
  volumes: [
    { assetId: 'volume-1', part: 'v1', title: 'A Voyage to New Holland' },
    // The second file sets no heading over its chapters, so they divide it themselves.
    { assetId: 'volume-2', part: 'v2', title: 'A Continuation of a Voyage to New Holland', divisionLevels: [3, 4] },
  ],
  assetIds: ['volume-1', 'volume-2'],
  spinePaths: [],
}

test('Gutenberg HTML in several files: each volume divides by its own headings, under its volume', () => {
  const assets = new Map([['volume-1', excerpt('new-holland-volume-1-excerpt.htm')], ['volume-2', excerpt('new-holland-volume-2-excerpt.htm')]])
  const parsed = parseChapteredEdition(EDITION, assets)
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    ['v1/preface', 'THE PREFACE.', 1],
    ['v1/voyage-to-terra-australis/c1', 'CHAPTER 1. DEPARTURE AND PROVISIONING EN ROUTE.', 3],
    ['v1/voyage-to-terra-australis/c2', 'CHAPTER 2. SOUTH OF THE LINE TO BRAZIL.', 2],
    ['v2/c1', 'CHAPTER 1. NORTH FROM NEW HOLLAND FOR WATER.', 2],
    ['v2/c2', 'CHAPTER 2. A DESCRIPTION OF TIMOR.', 2],
  ])
  assert.deepEqual(parsed.dividers, [['v1', 'A Voyage to New Holland'], ['v1/voyage-to-terra-australis', 'A VOYAGE TO TERRA AUSTRALIS.'], ['v2', 'A Continuation of a Voyage to New Holland']])
  assert.equal(parsed.edition.title, 'A Voyage to New Holland')
  // Both volumes number a first chapter; the volume above tells them apart in the labels.
  const labels = printedDivisionLabels(parsed)
  assert.equal(labels.get('v2/c1'), 'A Continuation of a Voyage to New Holland, CHAPTER 1. NORTH FROM NEW HOLLAND FOR WATER.')
  assert.match(parsed.books[3].units[1].text, /^I had spent about 5 weeks in ranging off and on the coast of New Holland/u)
  assert.match(chapteredDivisionDigest(parsed), /^[0-9a-f]{64}$/u)
  // The first file closes with "End of Project Gutenberg's A Voyage to New Holland, by William Dampier".
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => /Project Gutenberg/u.test(unit.text)), 'the ebook\'s closing line is no part of the book')
})

test('a volume whose file is missing stops the parse', () => {
  assert.throws(() => parseChapteredEdition(EDITION, new Map([['volume-1', excerpt('new-holland-volume-1-excerpt.htm')]])), /volume-2/u)
})

test('Gutenberg HTML: a title the edition names divides the book at its outermost level, though the file marks it smaller', () => {
  // Project Gutenberg #75926 (Stanley, Through the Dark Continent, volume I): the chapters are h2,
  // but the two parts of the Explanation that opens the book are h3, after the lists of pictures.
  const markup = excerpt('dark-continent-volume-1-excerpt.htm').toString('utf8')
  const plain = parseGutenbergHtml(markup, { divisionLevels: [2], leaveOutDivisions: ['LIST OF ILLUSTRATIONS.'] })
  assert.deepEqual(plain.books.map((book) => book.slug), ['c1'], 'left alone, the Explanation goes out with the list it stands under')
  const parsed = parseGutenbergHtml(markup, { divisionLevels: [2], leaveOutDivisions: ['LIST OF ILLUSTRATIONS.'], outermostDivisions: ['EXPLANATION. Part I.', 'EXPLANATION. Part II.'] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    ['explanation-part-i', 'EXPLANATION. Part I.', 3],
    ['explanation-part-ii', 'EXPLANATION. Part II.', 1],
    ['c1', 'CHAPTER I.', 2],
  ])
  assert.equal(parsed.books[1].units[0].text, 'THE SOURCES OF THE NILE.')
})

test('Gutenberg HTML: the transcriber\'s closing note is no part of the last chapter', () => {
  // The same file closes with the transcriber's note in a block of its own (class "tnotes").
  const parsed = parseGutenbergHtml(excerpt('dark-continent-volume-1-excerpt.htm').toString('utf8'), { divisionLevels: [2], leaveOutDivisions: ['LIST OF ILLUSTRATIONS.'] })
  assert.match(parsed.books.at(-1).units.at(-1).text, /my re-arrival on that island, September 21, 1874\.$/u)
})
