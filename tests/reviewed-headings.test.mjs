// How a reviewed edition reads a file that sets its divisions as plain lines: the chapters of a
// chronicle set as centred paragraphs, an opening letter set as a picture. Each case is an excerpt
// of the real public file, with the lines between the cuts left out.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseChapteredEdition } from '../server/corpus/chaptered-prose.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'
import { WORK } from '../server/corpus/works/zurara-guinea.mjs'
import { NOTE_REWRITES } from '../server/corpus/works/bird-journeys-persia-kurdistan.mjs'
import { decodeEditionText } from '../server/corpus/text-decoding.mjs'

const html = (name) => decodeEditionText(readFileSync(new URL(`./fixtures/headings/${name}`, import.meta.url)), { encoding: 'declared' })
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])
const row = (edition, assets) => parseChapteredEdition({ id: 'excerpt', label: 'Excerpt', language: 'eng', format: 'gutenberg-html', textAssetId: 'text', assetIds: ['text'], spinePaths: [], ...edition }, new Map(assets))

// Zurara's Chronicle of Guinea (Project Gutenberg 35738): each chapter is a centred paragraph,
// and the first letter of the prologue is a picture. The rewrites are the edition's own.
const ZURARA_VOLUME = WORK.editions[0].volumes[0]
const ZURARA_REWRITES = ZURARA_VOLUME.rewrites

test('without its reviewed lines, a file that sets its chapters as paragraphs reads as one division', () => {
  const parsed = parseGutenbergHtml(html('zurara-guinea-excerpt.htm'))
  assert.equal(parsed.books.length, 1)
  assert.equal(parsed.books[0].units.some((unit) => /^CHAPTER XXXIV\./u.test(unit.text)), true, 'the chapter line is a paragraph of the text')
  assert.equal(parsed.books[0].units.some((unit) => /^ere beginneth the Chronicle/u.test(unit.text)), true, 'the opening letter is lost with its picture')
})

test('the lines an edition names as headings divide it, and a letter set as a picture is read', () => {
  const parsed = parseGutenbergHtml(html('zurara-guinea-excerpt.htm'), { rewrites: ZURARA_REWRITES, divisionLevels: ZURARA_VOLUME.divisionLevels, leaveOutParagraphs: ZURARA_VOLUME.leaveOutParagraphs })
  assert.deepEqual(outline(parsed), [
    // The excerpt is cut straight after the line of Chapter I, which so holds nothing to read.
    ['author-s-preface', 'THE AUTHOR\'S PREFACE.', 1],
    ['c34', 'CHAPTER XXXIV. How John Fernandez came to the caravels.', 1],
  ])
  assert.match(parsed.books[0].units[0].text, /^Here beginneth the Chronicle in which are set down all the notable deeds/u)
  const [chapter] = parsed.books[1].units
  assert.match(chapter.text, /^John Fernandez had now been seven months dwelling in that country, and it seemeth clear/u)
  assert.equal(chapter.footnotes.length, 1)
  assert.match(chapter.footnotes[0], /^\(p\. 107\)\. John Fernandez \.\.\. in that country\.—Santarem draws attention/u)
  assert.match(chapter.footnotes[0], /Sahara land, near the Rio do Ouro\.\s+Setuval \(p\. 106\) is in Estremadura/u, 'the note printed on under the same number stays with it')
})

test('a rewrite that finds nothing stops the reading, and an edition row carries its rewrites', () => {
  assert.throws(() => parseGutenbergHtml(html('zurara-guinea-excerpt.htm'), { rewrites: [[/<p class="chapter">/gu, '<h4>']] }), /rewrites a line its file does not hold/u)
  const parsed = row({ rewrites: ZURARA_REWRITES, divisionLevels: ZURARA_VOLUME.divisionLevels }, [['text', readFileSync(new URL('./fixtures/headings/zurara-guinea-excerpt.htm', import.meta.url))]])
  assert.deepEqual(parsed.books.map((book) => book.slug), ['author-s-preface', 'c34'])
})

test('a printed note goes on through its verse, a rule and the paragraphs without a number', () => {
  const parsed = parseGutenbergHtml(html('zurara-guinea-excerpt.htm'), { rewrites: ZURARA_REWRITES, divisionLevels: ZURARA_VOLUME.divisionLevels, leaveOutParagraphs: ZURARA_VOLUME.leaveOutParagraphs })
  const [note] = parsed.books[1].units[0].footnotes
  assert.match(note, /in the prophecy of Augustus' triumphs:—\s*"Super et Garamantes et Indos Proferet imperium\."/u, 'the verse stays in the note')
  assert.match(note, /The Ethiopians \.\.\. under the Shadow of Mount Caucasus is an extreme instance/u)
  assert.match(note, /The Caucasus, here used, perhaps, like "Taurus,"[\s\S]*425-434\)\./u)
  assert.match(note, /In addition to works already mentioned, see the Occidente for March 11th, 1894[\s\S]*pp\. 135-140\.$/u, 'a note set after a rule stays in it')
})

test('a note whose table and paragraphs carry no number is read whole under its number', () => {
  const parsed = parseGutenbergHtml(html('bird-notes-excerpt.htm'), { rewrites: NOTE_REWRITES, divisionLevels: [2] })
  const unit = parsed.books[0].units.find((candidate) => candidate.footnotes?.length > 0)
  assert.equal(unit.footnotes.length, 1)
  const [note] = unit.footnotes
  assert.match(note, /^There are only two roads, properly so called/u)
  assert.match(note, /Goods are everywhere carried on the backs of animals\./u)
  assert.match(note, /The distance between Bushire and Tihran is 698 miles\. The summer freight per ton is £14 1 8/u, 'the rows of the table are lines of the note')
  assert.match(note, /inclusive of some insignificant charges\. The time taken for the transit of goods between Bushire and Tihran is forty-two days/u)
  assert.match(note, /On these figures the promoters of railway enterprise in Persia build their hopes\.$/u)
})
