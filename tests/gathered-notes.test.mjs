// Project Gutenberg HTML that gathers its notes in one block, each note a block of its own with
// its target on the link inside it: every note is its own, and none runs into the one before it.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const GATHERED = `<html><body><p>*** START OF THE PROJECT GUTENBERG EBOOK NOTES ***</p><h2>CHAPTER I.</h2>
<p>One<a id="FNanchor_1" href="#Footnote_1" class="fnanchor">[1]</a> two<a id="FNanchor_2" href="#Footnote_2" class="fnanchor">[2]</a>.</p>
<p>Three<a id="FNanchor_3" href="#Footnote_3" class="fnanchor">[3]</a>.</p>
<div class="footnotes">
<div class="footnote"><p><a id="Footnote_1" href="#FNanchor_1" class="label">[1]</a> First note.</p></div>
<div class="footnote"><p><a id="Footnote_2" href="#FNanchor_2" class="label">[2]</a> Second note.</p></div>
<div class="footnote"><p><a id="Footnote_3" href="#FNanchor_3" class="label">[3]</a> Third note.</p>
<p>It goes on in a paragraph of its own.</p></div>
</div><p>*** END OF THE PROJECT GUTENBERG EBOOK NOTES ***</p></body></html>`

test('notes gathered in one block, each with its target inside it, stay apart', () => {
  const parsed = parseGutenbergHtml(GATHERED, { divisionLevels: [2] })
  assert.deepEqual(parsed.books[0].units.map((unit) => [unit.text, unit.footnotes]), [
    ['One two.', ['First note.', 'Second note.']],
    ['Three.', ['Third note. It goes on in a paragraph of its own.']],
  ])
})

const page = (body) => `<html><body><p>*** START OF THE PROJECT GUTENBERG EBOOK NOTES ***</p>${body}<p>*** END OF THE PROJECT GUTENBERG EBOOK NOTES ***</p></body></html>`
const read = (body, options = {}) => parseGutenbergHtml(page(body), { divisionLevels: [2], ...options }).books.flatMap((book) => book.units.map((unit) => [unit.text, unit.footnotes]))

test('a note that cites notes of its own keeps its words, and the notes it cites follow it', () => {
  const units = read(`<h2>CHAPTER I.</h2>
<p>He wrote to me<a id="FNanchor_16" href="#Footnote_16" class="fnanchor">[16]</a>.</p>
<div class="footnote"><p><a id="Footnote_16"></a><a href="#FNanchor_16"><span class="label">[16]</span></a> The letter names his brother<a id="FNanchor_16A"></a><a href="#Footnote_16A" class="fnanchor">[16a]</a> and ends.</p>
<p class="footnote"><a id="Footnote_16A"></a><a href="#FNanchor_16A"><span class="label">[16a]</span></a> The Leader.</p></div>`)
  assert.equal(units.length, 1)
  assert.equal(units[0][0], 'He wrote to me.')
  assert.equal(units[0][1].length, 2)
  assert.match(units[0][1][0], /^The letter names his brother.* and ends\.$/u)
  assert.equal(units[0][1][1], 'The Leader.')
})

test('a corrected word that links to the list of corrections stays a word of its sentence', () => {
  const units = read(`<h2>CHAPTER I.</h2>
<p>We went <a id="corr_1"></a><a href="#corr_note_1" title="Original had were">where</a> the ice lay.</p>
<h2>CORRECTIONS</h2>
<p><a id="corr_note_1"></a><a href="#corr_1">1</a> Original had "were"; corrected to "where".</p>`)
  assert.equal(units[0][0], 'We went where the ice lay.')
  assert.equal(units[0][1]?.length ?? 0, 0)
})

test('a line the book prints as "Note 1.—" under its text stays where it is printed', () => {
  const units = read(`<h2>CHAPTER I.</h2>
<p>The fame of the prince <a id="r1"></a><a href="#n1">(1)</a> I now shall tell.</p>
<p><a id="n1"></a><a href="#r1">Note 1.</a>—The name of his capital.</p>`)
  assert.equal(units.length, 2)
  assert.match(units[1][0], /^Note 1\.—The name of his capital\.$/u)
})
