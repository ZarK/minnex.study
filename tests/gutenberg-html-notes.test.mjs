// Project Gutenberg HTML that sets a note's anchor in an empty paragraph of its own, with the
// note's words in the paragraph below ("1 (return) …"): the note still joins the paragraph that
// cites it. The excerpts are cut from the real files of Gibbon's Decline and Fall (eBook #731)
// and Carlyle's French Revolution (eBook #1301).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseChapteredEdition, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const text = (name) => readFileSync(new URL(`./fixtures/prose-formats/${name}`, import.meta.url), 'utf8')

test('a note whose anchor stands in the paragraph above it joins the paragraph that cites it', () => {
  const parsed = parseGutenbergHtml(text('gibbon-decline-and-fall-excerpt.htm'))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [['preface-of-the-author', 'Preface Of The Author.', 2]])
  const [cited, next] = parsed.books[0].units
  assert.match(cited.text, /a first volume only of the History of the Decline and Fall/u)
  assert.deepEqual(cited.footnotes, ['[ The first volume of the quarto, which contained the sixteen first chapters.]'])
  assert.match(next.text, /^The memorable series of revolutions/u)
  assert.equal(next.footnotes, undefined)
})

test('notes collected under a heading at the end of the book go back to their paragraphs, and the heading goes', () => {
  const parsed = parseGutenbergHtml(text('carlyle-french-revolution-excerpt.htm'))
  const cited = parsed.books.at(-1).units.at(-1)
  assert.match(cited.text, /Prince has earned\.”$/u)
  assert.deepEqual(cited.footnotes, ['Abrégé Chronologique de l’Histoire de France (Paris, 1775), p. 701.'])
})

// Cut from Villehardouin's Chronicle of the Fourth Crusade (eBook #6032), whose notes carry no anchors.
test('a printed note that nothing links to stays with the paragraph it stands under', () => {
  const parsed = parseGutenbergHtml(text('villehardouin-fourth-crusade-excerpt.htm'))
  const [cited, next] = parsed.books[0].units
  assert.equal(parsed.books[0].units.length, 2)
  assert.match(cited.text, /^The Doge of Venice, whose name was Henry Dandolo\* and who was very wise/u)
  assert.equal(cited.footnotes.length, 1)
  assert.match(cited.footnotes[0], /^That Henry Dandolo was a very old man is certain.+controversial historian indeed\.$/u)
  assert.equal(next.footnotes, undefined)
})

// Cut from the Chronicle of Jocelin of Brakelond (eBook #37780): the notes to chapter III are
// short lines keyed by page and line, which read like an index.
test('an edition reviewed to hold no index keeps its divisions of short numbered lines', () => {
  const slugs = (options) => parseGutenbergHtml(text('jocelin-of-brakelond-excerpt.htm'), options).books.map((book) => [book.slug, book.units.length])
  assert.deepEqual(slugs({ listsAreText: true }), [['c3', 8], ['c4', 2]])
  assert.deepEqual(slugs({}), [['c4', 2]])
})

test('headings the file marks alike are read at the rank the edition gives them', () => {
  const outline = (options) => parseGutenbergHtml(text('carlyle-french-revolution-excerpt.htm'), { divisionLevels: [2, 3, 4], ...options }).books.map((book) => [book.slug, book.title])
  // As marked, the book's heading holds nothing and is lost; ranked above its chapter, it names it.
  assert.deepEqual(outline({}), [['v1/opening', 'VOLUME I. THE BASTILLE'], ['v1/c1', 'Chapter 1.1.I. Louis the Well-Beloved.']])
  assert.deepEqual(outline({ headingLevels: [[/^Chapter /u, 4]] }), [['v1/opening', 'VOLUME I. THE BASTILLE'], ['v1/b1', 'BOOK 1.I. DEATH OF LOUIS XV. Chapter 1.1.I. Louis the Well-Beloved.']])
})

// Cut from the two ebooks of the Memoirs of Philip de Commines (eBooks #77950 and #77951).
test('a work in several ebooks reads as one edition, each volume under its own title', () => {
  const assets = new Map([['volume-1', Buffer.from(text('commynes-memoirs-volume-1-excerpt.htm'))], ['volume-2', Buffer.from(text('commynes-memoirs-volume-2-excerpt.htm'))]])
  const edition = { id: 'excerpt', language: 'eng', format: 'gutenberg-html', assetIds: ['volume-1', 'volume-2'], divisionLevels: [2, 3], volumes: [{ assetId: 'volume-1', part: 'v1', title: 'Volume I' }, { assetId: 'volume-2', part: 'v2', title: 'Volume II' }] }
  const parsed = parseChapteredEdition(edition, assets)
  assert.deepEqual(parsed.books.map((book) => book.slug), ['v1/b1', 'v2/b6'])
  assert.match(parsed.books[0].title, /^BOOK THE FIRST\. Chapter I\.—The Occasion of the Wars/u)
  assert.match(parsed.books[1].units[0].text, /^They who shall read these Memoirs hereafter/u)
  assert.deepEqual(parsed.dividers, [['v1', 'Volume I'], ['v2', 'Volume II']])
  assert.equal(printedDivisionLabels(parsed).get('v2/b6').startsWith('Volume II, BOOK THE SIXTH.'), true)
  // Without parts the volumes join as they are, and a path two of them share is refused.
  const joined = parseChapteredEdition({ ...edition, volumes: edition.volumes.map(({ assetId }) => ({ assetId })) }, assets)
  assert.deepEqual(joined.books.map((book) => book.slug), ['b1', 'b6'])
  assert.throws(() => parseChapteredEdition({ ...edition, volumes: [{ assetId: 'volume-1' }, { assetId: 'volume-1' }] }, assets), /appears twice/u)
})

// Chapter XXX of Gibbon (eBook #733): note 70 is set as an opening bracket, three lines of
// Claudian, and a closing paragraph with no anchor of its own.
test('a note set in several pieces stays one note, its verse included', () => {
  const parsed = parseGutenbergHtml(text('gibbon-note-in-three-pieces-excerpt.htm'))
  assert.equal(parsed.books.length, 1)
  const [paragraph, ...rest] = parsed.books[0].units
  assert.deepEqual(rest, [], 'no piece of a note is left standing as text')
  assert.match(paragraph.text, /^The correspondence of nations was, in that age, so imperfect/u)
  const notes = paragraph.footnotes
  const claudian = notes.find((note) => note.includes('Cujus agendi'))
  assert.match(claudian, /^\[\s*Cujus agendi\s+Spectator vel causa fui,\s+—-\(Claudian, vi\. Cons\. Hon\. 439,\)\s+is the modest language of Honorius, in speaking of the Gothic war, which he had seen somewhat nearer\.\]$/u)
  assert.equal(notes.some((note) => note.startsWith('[ Zosimus (l. v. p. 331) transports the war')), true)
  // A note of chapter XXVII, set after them here: its bracket closes in the verse below it.
  assert.equal(notes.at(-1), '[ Gibbon has embodied the picturesque verses of Claudian:— .... Nec tantis dissona linguis Turba, nec armorum cultu diversion unquam]')
  assert.equal(notes.filter((note) => note.trim() === '[').length, 0)
})

// The last note of Macaulay's fifth volume cut from eBook #2614: its bracket opens in the note's
// paragraph, two lines of Pope stand below, and a plain paragraph closes it. The notes stand at
// the end of the file, after the last words of the History.
test('a bracketed note goes on through the plain paragraphs below it to the one that closes its bracket', () => {
  const parsed = parseGutenbergHtml(text('macaulay-note-closed-by-a-plain-paragraph-excerpt.htm'))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.length]), [['c23', 1], ['c25', 1]])
  const [cited] = parsed.books[0].units
  assert.equal(cited.footnotes.length, 1)
  assert.match(cited.footnotes[0], /^\[ London Gazette, Jan 6\. 1697\/8;.+a new Whitehall ascend\." See Ralph's bitter remarks on the fate of Whitehall\.\]$/u)
  // The History ends on its own last words, not on the end of a note.
  assert.match(parsed.books[1].units.at(-1).text, /a lock of the hair of Mary\.$/u)
})

// Chapter II of Gibbon (eBook #731): Guizot's note on slavery runs over four paragraphs and
// Milman answers it in two more before the bracket closes; Gibbon's own text follows the notes.
test('a note of several paragraphs is one note, and the text after the notes stays text', () => {
  const parsed = parseGutenbergHtml(text('gibbon-note-of-several-paragraphs-excerpt.htm'))
  assert.equal(parsed.books.length, 1)
  const units = parsed.books[0].units
  assert.deepEqual(units.map((unit) => unit.text.slice(0, 30)), ['It was by such institutions th', 'Hope, the best comfort of our '])
  const guizot = units[0].footnotes.find((note) => note.startsWith('[ The following is the example'))
  assert.match(guizot, /what shall I call it to crucify\?” In general, this passage of Gibbon on slavery.+I have retained the whole of M\. Guizot’s note.+Misc\. Works\)—M\.\]$/u)
  assert.equal(units[0].footnotes.includes('[ See a remarkable instance of severity in Cicero in Verrem, v. 3.]'), true)
  for (const unit of units) for (const note of unit.footnotes ?? []) assert.equal(note.split('[').length <= note.split(']').length, true, `the note is closed: ${note.slice(0, 60)}`)
})

test('a note the page never closes takes no paragraph of the text', () => {
  const page = (rest) => `<html><body><p>*** START OF THE PROJECT GUTENBERG EBOOK X ***</p><h2>CHAPTER I</h2><p>First.<a href="#n1" id="r1">1</a></p><p><a id="n1"></a></p><p class="foot">1 (<a href="#r1">return</a>)<br/> [ A note left open.</p>${rest}<p>*** END OF THE PROJECT GUTENBERG EBOOK X ***</p></body></html>`
  const units = (rest) => parseGutenbergHtml(page(rest)).books[0].units.map((unit) => [unit.text, unit.footnotes ?? []])
  // No bracket closes below: the paragraphs and the verse of the text stay where they are.
  assert.deepEqual(units('<p>Second.</p><pre>A line of verse</pre><p>Third.</p>'), [['First.', ['[ A note left open.']], ['Second.', []], ['A line of verse', []], ['Third.', []]])
  // A heading or another note ends the search.
  assert.deepEqual(units('<p>Second.</p><h2>CHAPTER II</h2><p>Third, closed.]</p>').map(([words]) => words), ['First.', 'Second.'])
  assert.deepEqual(units('<p>Second.<a href="#n2" id="r2">2</a></p><p><a id="n2"></a></p><p class="foot">2 (<a href="#r2">return</a>)<br/> [ Another.]</p><p>Third.</p><p>Fourth, closed.]</p>'), [['First.', ['[ A note left open.']], ['Second.', ['[ Another.]']], ['Third.', []], ['Fourth, closed.]', []]])
})

// Note 392 of Macaulay's third volume (eBook #2612): the page closes the bracket at the end of
// each of its four paragraphs.
test('a note the page closes and then goes on with keeps the paragraphs that close it again', () => {
  const parsed = parseGutenbergHtml(text('macaulay-note-closed-three-times-excerpt.htm'))
  const units = parsed.books[0].units
  assert.equal(units.length, 1)
  assert.match(units[0].text, /Sure William will give me more\."$/u)
  assert.deepEqual(units[0].footnotes, [
    '[ In a ballad of the time are the following lines] "Come listen, ye Whigs, to my pitiful moan, All you that have ears, when the Doctor has none."] These lines must have been in Mason\'s head when he wrote the couplet] "Witness, ye Hills, ye Johnsons, Scots, Shebbeares; Hark to my call: for some of you have ears."]',
    '[ North\'s Examen, 224. 254. North says "six hundred a year." But I have taken the larger sum from the impudent petition which Gates addressed to the Commons, July 25. 1689. See the Journals.]',
  ])
})

// Note 611 of Gibbon's chapter II (eBook #731) carries its anchor inside the note's own paragraph,
// not in an empty paragraph above it.
test('a paragraph set as a note is a note wherever its anchor stands', () => {
  const parsed = parseGutenbergHtml(text('gibbon-note-with-its-anchor-inside-excerpt.htm'))
  const units = parsed.books[0].units
  assert.equal(units.length, 1)
  assert.match(units[0].text, /^The number of subjects who acknowledged the laws of Rome.+free inhabitants of the Roman world\. The total amount.+same system of government\.$/u)
  assert.equal(units[0].footnotes.length, 2)
  assert.match(units[0].footnotes[0], /^\[ According to Robertson, there were twice as many slaves as free citizens\.—G\..+Roman statistics\.—M\. 1845\.\]$/u)
  assert.match(units[0].footnotes[1], /^\[ Compute twenty millions in France/u)
})

// Cut from the second volume of Tod's Annals and Antiquities of Rajasthan (eBook #57375), which
// closes on the transcriber's own note about the ebook.
test('the transcriber\'s note of an ebook is not the book\'s text', () => {
  const parsed = parseGutenbergHtml(text('tod-annals-of-rajasthan-transcribers-note-excerpt.htm'))
  const units = parsed.books[0].units.map((unit) => unit.text)
  assert.match(units[0], /^Geography of Jaisalmer\.—The country still dependent on the Rawal/u)
  assert.equal(units.at(-1), 'Printed by R. & R. Clark, Limited, Edinburgh.')
  assert.deepEqual(units.filter((words) => /Transcriber|Genealogical Tables|Hyphenation of compound words/u.test(words)), [])
})

// Cut from William of Malmesbury's Chronicle of the Kings of England (eBook #50778), whose
// transcriber set the running head of each printed page between the paragraphs.
test('an edition leaves out the page heads its ebook sets between the paragraphs', () => {
  const openings = (options) => parseGutenbergHtml(text('william-of-malmesbury-running-head-excerpt.htm'), options).books[0].units.map((unit) => unit.text.slice(0, 32))
  assert.deepEqual(openings({}), ['Kenulf was a truly great man, an', '[A.D. 796–825.] KENELM—WITHLAF.', 'After him the kingdom of the Mer'])
  assert.deepEqual(openings({ leaveOutClasses: ['sidenote'] }), ['Kenulf was a truly great man, an', 'After him the kingdom of the Mer'])
})

// Decline and Fall (Project Gutenberg #731), chapter XLIV: no mark in the text cites note 204,
// and the note is a note all the same, without its label and brackets.
test('a numbered note that no mark cites is a note without its label and brackets', () => {
  const parsed = parseGutenbergHtml(text('gibbon-unmarked-note-excerpt.htm'))
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.footnotes), [[
    '[ Qui de se statuebant, humabanta corpora, manebant testamenta; pretium festinandi. Tacit. Annal. vi. 25, with the Notes of Lipsius.]',
    'Polyb. l. vi. p. 643. The extension of the empire and city of Rome obliged the exile to seek a more distant place of retirement.',
  ]])
})

// Decline and Fall, the author's preface: a note numbered with a letter ("2a") leads back to its
// mark as every other, and the link's word is no word of the note.
test('a note numbered with a letter is read without the number and the link back', () => {
  const parsed = parseGutenbergHtml(text('gibbon-lettered-note-excerpt.htm'))
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.footnotes), [[
    '[ The Author, as it frequently happens, took an inadequate measure of his growing work. The remainder of the first period has filled two volumes in quarto, being the third, fourth, fifth, and sixth volumes of the octavo edition.]',
  ]])
})

// Decline and Fall, chapter XV, notes 17, 18b and 18: the anchor of note 18b stands at the end of
// the paragraph that holds note 17, and note 18b is a note of its own, not a part of note 17.
test('a note anchor at the end of the note above opens the next note', () => {
  const parsed = parseGutenbergHtml(text('gibbon-note-anchor-ends-the-note-above-excerpt.htm'))
  const notes = parsed.books[0].units.flatMap((unit) => unit.footnotes)
  assert.equal(notes.length, 3)
  assert.match(notes[0], /^\[ Pæne omnes Christum Deum sub legis observatione credebant Sulpicius Severus, ii\. 31\. See Eusebius, Hist\. Ecclesiast\. l\. iv\. c\. 5\.\]$/u)
  assert.match(notes[1], /^\[Footnote 18b: Mosheim de Rebus Christianis ante Constantinum Magnum, page 153\..+General History\.\]$/u)
  assert.match(notes[2], /^\[ This is incorrect/u)
})
