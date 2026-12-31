import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { WORK } from '../server/corpus/works/mahabharata.mjs'

// Excerpts of the plain-text files of Project Gutenberg #15474 (book 1 and the start of book 2) and
// #15476 (the start of book 8), cut at whole lines; the edition is read with the options of its Work.
const EDITION = WORK.editions[0]
const read = (name) => {
  const options = Object.fromEntries(['sections', 'rewrites', 'leaveOut'].map((key) => [key, EDITION[key]]))
  return parseGutenbergText(readFileSync(new URL(`./fixtures/prose-formats/${name}`, import.meta.url), 'utf8'), options)
}

test('a book is its preface and sections, without its title page, and its notes go to the paragraphs that cite them', () => {
  const parsed = read('mahabharata-books-excerpt.txt')
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b1/preface', 'b1/s1', 'b1/s25', 'b2/s1'])
  assert.deepEqual(parsed.books.map((book) => book.title), ['Translator’s preface', 'Section I', 'Section XXV', 'Section I'])
  const text = parsed.books.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')
  // The title pages, the scanners' credit and the printed end of the book are no part of the text.
  assert.doesNotMatch(text, /Translated into English Prose|sacred-texts|Distributed Proofing|END OF ADI PARVA|FOOTNOTES/u)
  assert.match(parsed.books[0].units[0].text, /^The object of a translator should ever be to hold the mirror/u)
  // The note of book 1 is the one under its FOOTNOTES, numbered "1." and cited as "[1]".
  const [cited] = parsed.books[2].units.filter((unit) => (unit.footnotes ?? []).length > 0)
  assert.match(cited.text, /thou Truti\. Thou art the year/u)
  assert.deepEqual(cited.footnotes, ['These are divisions of time'])
  // Nothing from the notes' block runs on into the next book's first section.
  assert.doesNotMatch(parsed.books[2].units.at(-1).text, /Mahabharata of/u)
})

test('a book whose sections are only numbers has them as its sections', () => {
  const parsed = read('mahabharata-bare-sections-excerpt.txt')
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b8/s1', 'b8/s2'])
  assert.deepEqual(parsed.books.map((book) => book.title), ['Section 1', 'Section 2'])
  assert.match(parsed.books[0].units[0].text, /^Om! Having bowed down unto Narayana/u)
  assert.match(parsed.books[1].units[0].text, /^Vaishampayana said, "Upon the fall of Karna/u)
})
