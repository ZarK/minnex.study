// Project Gutenberg HTML whose printed notes carry no markup of their own: the notes stand as
// plain paragraphs under a closing heading, and only the links between a note and its place in
// the text say what they are. Read from excerpts of real ebooks (#282 Eothen, #3284 Speke).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'
import { PEDIGREE_NOTE, REFERENCES_NOTE } from '../server/corpus/works/polybius-histories.mjs'
import { decodeEditionText } from '../server/corpus/text-decoding.mjs'

const excerpt = (name) => decodeEditionText(readFileSync(new URL(`./fixtures/prose-formats/${name}`, import.meta.url)), { encoding: 'declared' })
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])

test('a note that links back to the place that cites it joins that paragraph', () => {
  const parsed = parseGutenbergHtml(excerpt('eothen-excerpt.htm'))
  assert.deepEqual(outline(parsed), [
    ['c1', 'CHAPTER I—OVER THE BORDER', 3],
    ['c2', 'CHAPTER II—TURKISH TRAVELLING', 1],
    ['c7', 'CHAPTER VII—CYPRUS', 1],
    ['c8', 'CHAPTER VIII—LADY HESTER STANHOPE', 1],
  ], 'the notes are no chapter of their own')
  const cited = parsed.books[0].units[2]
  assert.match(cited.text, /here awaited us a “compromised” officer of the Austrian Government/u, 'the mark leaves the sentence')
  assert.equal(cited.footnotes.length, 1)
  assert.match(cited.footnotes[0], /^A “compromised” person is one who has been in contact .* quarantine establishment\.$/u)
  assert.match(parsed.books[1].units[0].footnotes[0], /^The continual marriages of these people with the chosen beauties/u)
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => /\[\d+\]/u.test(unit.text)))
  // A note of two paragraphs keeps both, and a note its chapter's heading cites opens the chapter.
  assert.deepEqual(parsed.books[2].units[0].footnotes, ['“. . . ubi templum illi, centumque Sabæo Thure calent aræ, sertisque recentibus halant.” —Æneid, i, 415.'])
  assert.match(parsed.books[3].units[0].footnotes[0], /^The writer advises that none should attempt to read the following account/u)
})

test('a note set apart from its anchor, with a "return" link, joins the place that cites it', () => {
  const parsed = parseGutenbergHtml(excerpt('source-of-the-nile-excerpt.htm'))
  assert.deepEqual(outline(parsed), [['atmospheric-agents', 'Atmospheric Agents', 3]])
  const table = parsed.books[0].units[2]
  assert.deepEqual(table.footnotes, ['[ The equator was crossed on the 8th February 1862.]'])
  assert.match(table.text, /February 21 February 12/u)
})

test('a page number printed in the anchor that marks its page is no word of the text', () => {
  // Project Gutenberg #41751 (Vámbéry, Travels in Central Asia) marks each page with <a name="12">{12}</a>.
  const parsed = parseGutenbergHtml(excerpt('travels-in-central-asia-excerpt.htm'), { divisionLevels: [2] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [['c2', 'CHAPTER II.']])
  const units = parsed.books[0].units
  assert.match(units.at(-1).text, /hostility of the Özbeg \(Tartar\) tribes of Central Asia to the Tadjiks/u)
  assert.ok(!units.some((unit) => /\{\d+\}/u.test(unit.text)))
  assert.equal(units[0].text, 'RETURN TO TEHERAN')
})

test('a line that only links to another ebook of the same work is the ebook\'s, not the book\'s', () => {
  // Project Gutenberg #2530 (Wallace, The Malay Archipelago, volume I) closes its last chapter with "Next Volume".
  const parsed = parseGutenbergHtml(excerpt('malay-archipelago-volume-1-excerpt.htm'), { divisionLevels: [2] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [['c20', 'CHAPTER XX. AMBOYNA.', 3]])
  assert.match(parsed.books[0].units.at(-1).text, /and thence to the unexplored island of Mysol\.$/u)
})

test('a table the reviewed edition names is read, though its rows close on numbers like a contents list', () => {
  // Project Gutenberg #66812 (Burton, The Lake Regions of Central Africa, volume I): the list of the
  // expedition's stages, each with its hours and minutes of march.
  const markup = excerpt('lake-regions-volume-1-excerpt.htm')
  const title = 'LIST STASIMETRIC AND HYPSOMETRIC. NAMES OF KHAMBI OR STAGES MADE BY THE EAST AFRICAN EXPEDITION, AND HEIGHTS OF THE SEVERAL CRUCIAL STATIONS.'
  const list = 'list-stasimetric-and-hypsometric-names-of'
  assert.ok(!parseGutenbergHtml(markup).books.some((book) => book.slug === `${list}/c1`), 'left alone, the first region reads as a list of pages')
  const parsed = parseGutenbergHtml(markup, { keepDivisions: [title] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    [`${list}/c1`, 'FIRST REGION.', 12],
    [`${list}/c2`, 'SECOND REGION.', 4],
    ['c1', 'CHAPTER I. WE QUIT ZANZIBAR ISLAND IN DIGNIFIED STYLE.', 1],
  ])
  assert.deepEqual([...parsed.dividers], [[list, title]])
  assert.equal(parsed.books[0].units[2].text, '1 · Kaoli to Mgude or Kuingani · 1 · 30')
})

test('a line that only links to a picture file is the ebook\'s, not the book\'s', () => {
  // The second volume of the same ebook sets "Larger map" under a map, a link to the larger picture.
  const markup = excerpt('lake-regions-volume-1-excerpt.htm').replace('<h2 class="nobreak"><span class="chapno">CHAPTER I.', '<p class="largeillo"><a href="images/ii_illo407lg.jpg">Larger map</a></p>\n<h2 class="nobreak"><span class="chapno">CHAPTER I.')
  const units = parseGutenbergHtml(markup).books.flatMap((book) => book.units)
  assert.ok(units.length > 0 && !units.some((unit) => unit.text === 'Larger map'))
})

test('notes gathered in one block, each in a wrapper that carries its id, are read one by one with their later paragraphs', () => {
  // Project Gutenberg #71849 (Kalm, Travels into North America, volume I, made from TEI): the notes
  // close the file in one block; a note's id sits on a wrapper round its paragraphs.
  const parsed = parseGutenbergHtml(excerpt('kalm-travels-volume-1-excerpt.htm'))
  const units = parsed.books.flatMap((book) => book.units)
  const notes = units.flatMap((unit) => unit.footnotes ?? [])
  assert.equal(notes.length, 2)
  assert.equal(notes[0], 'The same opinion has been confirmed by Mr. Buffon in his Hist. Naturelle. tom. 1. art. xix. Vol. 2. p. 419 of the edit. in twelves. F.')
  assert.match(notes[1], /^Mica membranacea, Linn\. Syst\. nat\. 3\. p\. 58\. Mica membranacea pellucidissima flexilis alba\. Wallerius’s Min\. p\. 120\. Russian glass, .*Mineralogy, p\. 18\.$/u)
  assert.ok(!units.some((unit) => /Buffon in his Hist/u.test(unit.text)), 'a note is no paragraph of the journal')
})

test('notes gathered after the index: a note\'s later paragraphs stay with it, and a title the file sets as a plain line can divide', () => {
  // Project Gutenberg #40634 (Nansen, In Northern Mists, volume II): "INDEX" is a plain line, and the
  // notes follow the index, each opening with its link back. Note 17 runs over two paragraphs;
  // note 18 has no mark in the text (the transcriber says so) and belongs to no paragraph.
  const options = { outermostDivisions: ['INDEX'], leaveOutDivisions: ['INDEX'] }
  const parsed = parseGutenbergHtml(excerpt('northern-mists-volume-2-excerpt.htm'), options)
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.length]), [['c9', 2]])
  const [first, second] = parsed.books[0].units
  assert.equal(first.footnotes.length, 1)
  assert.match(first.footnotes[0], /^Moltke Moe has called my attention .* to be nearer the mark\. The Skrælings of Markland having kings .* like the name “Vætthildr\.”$/u)
  assert.deepEqual(second.footnotes.map((note) => note.slice(0, 40)), ['Cf. Grönl. hist. Mind., iii. p. 220; Sto'])
  assert.ok(!parsed.books[0].units.some((unit) => /Transcriber|Aasen|It might be objected/u.test(unit.text)))
})

test('a note printed after its paragraph as "[Footnote N: …]" joins the paragraph that marks it "[Footnote N]"', () => {
  // Project Gutenberg #41751 (Vámbéry, Travels in Central Asia) sets each note as a paragraph of
  // its own after the paragraph that cites it, two notes in one paragraph when two are cited, and
  // once writes the mark itself with a colon. Its preface gives the page numbers in bare braces.
  const parsed = parseGutenbergHtml(excerpt('travels-in-central-asia-notes-excerpt.htm'), { divisionLevels: [2] })
  assert.deepEqual(outline(parsed), [['preface', 'PREFACE.', 2], ['c4', 'CHAPTER IV.', 2], ['political-condition-of-the-turkomans', 'POLITICAL CONDITION OF THE TURKOMANS.', 1]])
  const units = parsed.books.flatMap((book) => book.units)
  assert.ok(!units.some((unit) => /Footnote/u.test(unit.text)), 'no mark and no note stays in the text')
  assert.ok(!units.some((unit) => /\{[\divxlc]+\}/u.test(unit.text)), 'no page number stays in the text')
  const preface = parsed.books[0].units[1]
  assert.match(preface.text, /This enquiry, interesting to us Hungarians both in a scientific and a national point of view, was/u)
  assert.equal(preface.footnotes.length, 1)
  assert.match(preface.footnotes[0], /^The opinion consequently that we Hungarians go to Asia .* seek exact information from cognate idioms\.$/u)
  const [tent, river] = parsed.books[1].units
  assert.match(tent.text, /he took us with him to his Ova \(tent\)\.$/u)
  assert.deepEqual(tent.footnotes, ['Ova, properly translated tent, is used here by the Turkomans to indicate a house and court.'])
  assert.match(river.text, /on both banks of the Gorghen, and consisted of tents .* served by Baba Djan, the son of Khandjan/u)
  assert.equal(river.footnotes.length, 2)
  assert.match(river.footnotes[0], /^This river, whose remotest springs rise .* a strong fishy smell\.$/u)
  assert.equal(river.footnotes[1], 'Baba Djan, father\'s soul, is merely a term of endearment given by the Turkomans to their eldest sons.')
  const custom = parsed.books[2].units[0]
  assert.match(custom.text, /in the word 'Deb'--custom, usage\.$/u)
  assert.deepEqual(custom.footnotes, ['\'Deb\' is a word of Arabian origin, derived from \'Edeb\' (morality).'])
})

test('a note that begins with a reference keeps the link that is part of it', () => {
  // The Histories of Polybius (Project Gutenberg #44126): the note's own number is a label, and
  // "3 4." that follows is the book and chapter it points to.
  const parsed = parseGutenbergHtml(excerpt('polybius-note-with-reference-excerpt.htm'))
  assert.deepEqual(parsed.books[0].units[0].footnotes.map((note) => note.slice(0, 40)), ['3 4. It is clear that such passages, as '])
})

test('a family tree set as a table after its note is lines of that note, and the notes\' heading is no division', () => {
  // The Histories of Polybius, volume 2 (Project Gutenberg #44125): the tree follows note 196.
  const parsed = parseGutenbergHtml(excerpt('polybius-pedigree-note-excerpt.htm'), { rewrites: [PEDIGREE_NOTE], leaveOutDivisions: ['FOOTNOTES:'] })
  assert.deepEqual(parsed.books.map((book) => book.title), ['THE WAR WITH PERSEUS'])
  const [tree] = parsed.books[0].units.flatMap((unit) => unit.footnotes ?? [])
  assert.match(tree, /^The following pedigree will show the various family connexions here alluded to:— Publius Cornelius Scipio ob\. in Spain B\.C\. 212\./u)
  // Each row is a line and its cells stand apart; the lines of the drawing are no words.
  assert.match(tree, /Scipio Aemilianus B\.C\. 185 · two daughters \/ P\. Scipio Nasica = Cornelia\(1\)\. · Cornelia\(2\)= Tib\. Sempronius Gracchus · /u)
  assert.doesNotMatch(tree, /[│┌┬┐]/u)
})

test('the page that says how the notes cite stays in the text, ahead of the notes\' heading', () => {
  // The Histories of Polybius, volume 2 (Project Gutenberg #44125): the sentence stands after the last note.
  const parsed = parseGutenbergHtml(excerpt('polybius-references-note-excerpt.htm'), { rewrites: [REFERENCES_NOTE], leaveOutDivisions: ['FOOTNOTES:', 'INDEX.'] })
  const paragraphs = parsed.books.flatMap((book) => book.units.map((unit) => unit.text))
  assert.ok(paragraphs.some((text) => /^The references are to Books and Chapters, except where the volume and page/u.test(text)))
})
