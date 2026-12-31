import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { WORK } from '../server/corpus/works/hume-history-of-england.mjs'

// Excerpts of the plain-text files Project Gutenberg #19211 to #19213 (Hume's History of England),
// cut at whole lines; the edition is read with the options of its Work.
const EDITION = WORK.editions[0]
const read = (name) => {
  const options = Object.fromEntries(['sections', 'rewrites', 'bracketedNotes', 'leaveOut', 'verseIndent', 'notesUnderParagraphs'].map((key) => [key, EDITION[key]]))
  return parseGutenbergText(readFileSync(new URL(`./fixtures/prose-formats/${name}`, import.meta.url), 'utf8'), options)
}
const allNotes = (parsed) => parsed.books.flatMap((book) => book.units.flatMap((unit) => unit.footnotes ?? []))
const bodyBrackets = (parsed) => parsed.books.flatMap((book) => book.units.filter((unit) => unit.text.startsWith('[')).map((unit) => unit.text.slice(0, 40)))

test('the notes of Appendix I stay in the appendix, and the long note A stays with Chapter I', () => {
  const parsed = read('hume-appendix-notes-excerpt.txt')
  const [chapter, appendix] = parsed.books
  // The first long note cites the mark [1] of the chapter, not the appendix's own first note.
  assert.deepEqual(chapter.units[1].footnotes.map((note) => note.slice(0, 20)), ['NOTE A, p. 9. This q'])
  assert.deepEqual(appendix.units.flatMap((unit) => unit.footnotes ?? []).map((note) => note.slice(0, 14)), ['Lindenbrogius,', 'Tacit, de Mor.', 'LL. Ælf. sect.', 'LL. Ælf. sect.', 'LL. Ælf. sect.', 'LL Ethelb. sec', 'Exod. cap. xxi', 'LL. Æthelst. s', 'LL. Æthelst. s'])
  assert.deepEqual(bodyBrackets(parsed), [])
})

test('the lettered notes of Appendix I stand with the paragraph that cites them', () => {
  const parsed = read('hume-lettered-notes-excerpt.txt')
  const units = parsed.books[0].units
  const noted = units.filter((unit) => (unit.footnotes ?? []).some((note) => /^(Roger Hoveden|Brady’s Treatise of Boroughs)/u.test(note)))
  assert.equal(noted.length, 2)
  assert.match(noted[0].text, /hereditary in the families\.$/u)
  assert.match(noted[1].text, /or even the legislature\.$/u)
  assert.deepEqual(bodyBrackets(parsed), [])
})

test('a note the typist signed "Footnonte" is a note', () => {
  const parsed = read('hume-footnonte-excerpt.txt')
  assert.deepEqual(bodyBrackets(parsed), [])
  assert.equal(allNotes(parsed).length, 5)
})

test('a picture caption left open is left out', () => {
  const parsed = read('hume-open-caption-excerpt.txt')
  assert.deepEqual(parsed.books[0].units.filter((unit) => /Illustration/u.test(unit.text)), [])
  assert.match(parsed.books[0].units[2].text, /^The bishop of Beauvais/u)
})

test('the second note 5 of a part is the sixth long note, and the twelfth mark is read where the monasteries are named', () => {
  const sixth = read('hume-sixth-long-note-excerpt.txt')
  assert.deepEqual(allNotes(sixth).map((note) => note.slice(0, 20)), ['NOTE F, p. 105. The '])
  const twelfth = read('hume-lost-long-note-mark-excerpt.txt')
  const [noted] = twelfth.books[0].units.filter((unit) => (unit.footnotes ?? []).length > 0)
  assert.match(noted.text, /example of the lesser monasteries that nothing could withstand/u)
  assert.doesNotMatch(noted.text, /\[12\]/u)
  assert.match(noted.footnotes[0], /^NOTE L, p\. 234\. A proposal had formerly been made/u)
})
