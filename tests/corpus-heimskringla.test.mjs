// Heimskringla as a Work: a pinned excerpt of Project Gutenberg #598 (Laing) read through the
// edition's own headings, notes and verse rules.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { divisionPathLabel, parseGutenbergText, parseWikisourceRun } from '../server/corpus/chaptered-prose.mjs'
import { HEIMSKRINGLA_PEOPLE, HEIMSKRINGLA_PLACES, annotateHeimskringla } from '../server/corpus/heimskringla-names.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'

const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'heimskringla').editions[0]
const parsed = parseGutenbergText(readFileSync(new URL('./fixtures/heimskringla-excerpt.txt', import.meta.url), 'utf8'), {
  edition: { title: 'Heimskringla' },
  sections: edition.sections,
  chapterNotes: edition.chapterNotes,
  verseIndent: edition.verseIndent,
})
const book = (slug) => parsed.books.find((candidate) => candidate.slug === slug)

test('sagas hold their chapters, with titles read from the capitals', () => {
  assert.equal(parsed.books[0].slug, 'preface')
  assert.equal(book('harald-harfager/c1').title, '1. Harald\'s Strife with Hake and his Father Gandalf')
  assert.equal(divisionPathLabel('magnus-the-good/c3'), 'Magnus the Good, Chapter 3')
  assert.equal(divisionPathLabel('sons-of-harald/remarks'), 'Sons of Harald, Remarks')
})

test('a chapter note leaves the text and sits on the unit that cites it', () => {
  const [unit] = book('harald-harfager/c1').units
  assert.match(unit.text, /^Harald was but ten years old/)
  assert.ok(!/\(1\)/.test(unit.text))
  assert.match(unit.footnotes[0], /^The first twenty chapters/)
  assert.ok(parsed.books.flatMap((candidate) => candidate.units).every((candidate) => !candidate.text.includes('ENDNOTES')))
})

test('a poem keeps its lines and prose does not', () => {
  const units = parsed.books.flatMap((candidate) => candidate.units)
  const verse = units.find((unit) => unit.text.includes('Their fleet sweep'))
  assert.ok(verse.text.split('\n').length > 2)
  assert.ok(!book('harald-harfager/c1').units[0].text.includes('\n'))
})

test('preliminary remarks are their own division of the saga', () => {
  assert.equal(book('hakon-the-good/remarks').title, 'Preliminary remarks')
})

test('the Ynglinga saga reads from pages whose chapters begin mid-page', () => {
  const pages = new Map([
    [230, `<noinclude><pagequality level="4" user="x" />{{rvh|216|{{smaller|KINGS OF NORWAY.}}|{{Smaller|CHRONICLE OF THE}}}}</noinclude>{{center|{{larger|I.<br />YNGLINGA SAGA,}}}}

{{Anchor|saga1chap1}}{{Smaller block|{{Smallcaps|Chapter I.}}<br />'''Of the situation of countries.'''}}

{{smallcaps|It}} is said that the earth's circle which the human race inhabits is torn across, and un-`],
    [231, `<noinclude><pagequality level="4" user="x" /></noinclude>expectedly so.<ref name=a>A note of the translator</ref>

{{Anchor|saga1chap2}}{{Smaller block|{{Smallcaps|Chapter. II.}}<br />'''Of the people of Asia''' The country east of the Tanaquisl.}}

{{center block|<poem>{{fqm|"}} To Asa's son Queen Skada bore
Saeming, who dyed his shield in gore.</poem>}}<ref follow=a>over a page.</ref>`],
  ])
  const [first, second] = parseWikisourceRun(pages, { part: 'ynglinga', fromPage: 230, toPage: 231 })
  assert.equal(first.slug, 'ynglinga/c1')
  assert.equal(first.title, '1. Of the situation of countries')
  assert.match(first.units[0].text, /and unexpectedly so\.$/)
  assert.deepEqual(first.units[0].footnotes, ['A note of the translator over a page.'])
  assert.equal(second.title, '2. Of the people of Asia')
  assert.equal(second.units[0].text, 'The country east of the Tanaquisl.')
  assert.equal(second.units[1].text, '"To Asa\'s son Queen Skada bore\nSaeming, who dyed his shield in gore.')
})

test('the edition lists every chapter once, in order, Ynglinga first', () => {
  assert.equal(new Set(edition.spinePaths).size, edition.spinePaths.length)
  assert.equal(edition.spinePaths.length, 903)
  assert.equal(edition.spinePaths[1], 'ynglinga/c1')
  assert.equal(edition.spinePaths.at(-1), 'magnus-erlingson/c44')
})

test('a name counts only when it can mean one person', () => {
  const annotated = annotateHeimskringla({ books: [{ slug: 'x/c1', title: 'x', units: [
    { unit: '1', text: 'King Olaf and Harald sailed; Olaf Trygvason met Harald Harfager at Nidaros in Throndhjem.' },
  ] }] })
  const spans = annotated.books[0].units[0].entities ?? annotated.books[0].units[0].spans
  assert.deepEqual(spans.map((span) => span.label), ['Olaf Tryggvason', 'Harald Fairhair', 'Trondheim', 'Trøndelag'])
})

test('every claim is whole: an identity for each king, a point for each place', () => {
  const keys = [...HEIMSKRINGLA_PEOPLE, ...HEIMSKRINGLA_PLACES].map((claim) => claim.key)
  assert.equal(new Set(keys).size, keys.length)
  const forms = [...HEIMSKRINGLA_PEOPLE, ...HEIMSKRINGLA_PLACES].flatMap((claim) => claim.matchNames)
  assert.equal(new Set(forms).size, forms.length, 'no form names two claims')
  assert.ok(!forms.includes('Olaf') && !forms.includes('Harald') && !forms.includes('Magnus'))
  for (const claim of HEIMSKRINGLA_PLACES) {
    assert.match(claim.qid, /^Q\d+$/u)
    assert.ok(Math.abs(claim.point[0]) <= 180 && Math.abs(claim.point[1]) <= 90, claim.key)
  }
})

test('a saga whose printing misnumbers a chapter counts its chapters', () => {
  const sections = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'orkneyinga-saga').editions[0].sections
  const text = '*** START OF THE PROJECT GUTENBERG EBOOK SAGA ***\n\n                    INTRODUCTION.\n\nSome words.[1]\n\nCHAPTER I.\n\nOF THE EARLS.\n\nFirst.\n\nCHAPTER LXII\n\nA MISPRINT.\n\nSecond.\n\nFootnotes\n\nFootnote 1:\n\n  A note on the line below its label.\n\n*** END OF THE PROJECT GUTENBERG EBOOK SAGA ***\n'
  const parsed = parseGutenbergText(text, { sections })
  assert.deepEqual(parsed.books.map((book) => book.slug), ['introduction', 'c1', 'c2'])
  assert.equal(parsed.books[2].title, 'Chapter 2: A Misprint')
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['A note on the line below its label.'])
})

test('a note runs on over its paragraphs, and what follows the end of the book stays out', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'orkneyinga-saga').editions[0]
  const text = '*** START OF THE PROJECT GUTENBERG EBOOK SAGA ***\n\nCHAPTER I.\n\nOF THE EARLS.\n\nFirst.[1]\n\nFootnotes\n\n[1] The note begins.\n\nIt goes on.\n\n                    THE END.\n\nOther books by the same printer.\n\n*** END OF THE PROJECT GUTENBERG EBOOK SAGA ***\n'
  const parsed = parseGutenbergText(text, { sections: edition.sections, leaveOut: edition.leaveOut })
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['The note begins.\n\nIt goes on.'])
})

test('a note the heading cites goes to the first paragraph, and the mark leaves the title', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'volsunga-saga').editions[0]
  const text = '*** START OF THE PROJECT GUTENBERG EBOOK 1152 ***\n\nCHAPTER XXII. Of the Wooing (1)\n\nOne.\n\nTwo.\n\n  ENDNOTE: (1) On the heading.\n\n*** END OF THE PROJECT GUTENBERG EBOOK 1152 ***\n'
  const parsed = parseGutenbergText(text, { sections: edition.sections, chapterNotes: edition.chapterNotes })
  assert.equal(parsed.books[0].title, '22. Of the Wooing')
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['On the heading.'])
  assert.equal(parsed.books[0].units[1].footnotes, undefined)
})

test('a chapter title that wraps stays whole, and a singular label still opens notes', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'volsunga-saga').editions[0]
  const text = '*** START OF THE PROJECT GUTENBERG EBOOK 1152 ***\n\nCHAPTER II. Of the Birth of Volsung, the Son of Rerir, who was the\nSon of Sigi.\n\nHe took up weed (1) of war.\n\n  ENDNOTE: (1) Weed, clothing.\n\n*** END OF THE PROJECT GUTENBERG EBOOK 1152 ***\n'
  const parsed = parseGutenbergText(text, { sections: edition.sections, chapterNotes: edition.chapterNotes })
  assert.equal(parsed.books[0].title, '2. Of the Birth of Volsung, the Son of Rerir, who was the Son of Sigi')
  assert.equal(parsed.books[0].units[0].text, 'He took up weed of war.')
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['Weed, clothing.'])
})

