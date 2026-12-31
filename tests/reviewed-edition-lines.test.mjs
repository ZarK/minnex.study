// What a reviewed edition can say about lines its file sets where the book does not: the notes
// of the ebook's maker, a running heading printed over a chapter, a narrative that holds chapters
// of its own, a heading that is a line of the text, and notes that are read whole. Excerpts of
// four Project Gutenberg HTML files as they set them, shortened: Bougainville's Voyage Round the
// World (#73429), Franklin's Second Expedition (#33467), Pigafetta's First Voyage Round the World
// (#74723) and Yule's Marco Polo (#10636, #12410).

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const page = (body) => `<html><head><title>Travels</title></head><body>
<pre>*** START OF THE PROJECT GUTENBERG EBOOK TRAVELS ***</pre>
${body}
<pre>*** END OF THE PROJECT GUTENBERG EBOOK TRAVELS ***</pre>
</body></html>`

const read = (markup, options) => parseGutenbergHtml(markup, options).books.map((book) => [book.slug, book.units.map((unit) => unit.text.slice(0, 24))])

// The file ends on the book's errata, the label of its notes and the note of its transcriber.
const MAKERS_NOTES = page(`<div class='chapter'>
  <h2 class='c007'>PART the SECOND.</h2>
</div>
<p class='c008'>From our entrance into the Western Sea, to our return to France.</p>
<div class='chapter'>
  <h2 id='ERRATA' class='c007'>ERRATA.</h2>
</div>

<p class='c008'>Page 2, line last, <i>for</i> main-yards, <i>read</i> lower-yards—p. 9. l. 3, <i>for</i> one quarter, <i>read</i> by.</p>

<div class='nf-center-c0'>
<div class='nf-center c004'>
    <div>Foonotes</div>
  </div>
</div>

<div class='pbb'>
 <hr class='pb c000'>
</div>
<p class='c001'><a id='endnote'></a></p>
<div class='tnotes'>

<div class='nf-center-c0'>
  <div class='nf-center'>
    <div><span class='large'>Transcriber’s Note</span></div>
  </div>
</div>

<p class='c001'>The Taitian Vocabulary at the end of the text was printed
in two columns, which are presented here as a single
continuous table, interspersed with notes.</p>
</div>`)

test('what an ebook’s maker added in a block of its own, or as a line, is left out when the edition says so', () => {
  // A block the ebook marks as its transcriber's notes is left out of every edition.
  assert.deepEqual(read(MAKERS_NOTES, {}).at(-1), ['errata', ['Page 2, line last, for m', 'Foonotes']])
  assert.deepEqual(read(MAKERS_NOTES, { leaveOutClasses: ['tnotes'], leaveOutParagraphs: ['Foonotes'] }).at(-1), ['errata', ['Page 2, line last, for m']])
})

// The contents page ends on a note of the author's; Richardson's narrative holds four chapters
// numbered from one between Franklin's fifth and sixth, and each of them is printed under a
// running heading.
const NARRATIVES = page(`<h2><a name="CONTENTS" id="CONTENTS"></a>CONTENTS.</h2> <hr style='width: 5%;' />
<p>Chapter the first of the contents.</p>
<h2>APPENDIX.</h2> <table width="100%"><tr><td class="td92l"> Topographical and Geological Notices, by Dr. Richardson, R.N.</td>
<td class="td8"><a href="#Page_263">263</a></td></tr></table>

<hr style='width: 5%;' />

<p>An account of the objects of Natural History, collected on our journey
being too voluminous to be inserted in the Appendix, has been reserved
for a separate work.</p>

<h2><a name="CHAPTER_V" id="CHAPTER_V"></a>CHAPTER V.</h2>
<p>Commence Return to the Mackenzie.</p>

<hr style="width: 65%;" /> <p><span class='pagenum'><a name="Page_162" id="Page_162">[Pg 162]</a></span></p> <h2><a
name="DR_RICHARDSONS_NARRATIVE_OF_THE_PROCEEDINGS_OF_THE_EASTERN_DETACHMENT"
id="DR_RICHARDSONS_NARRATIVE_OF_THE_PROCEEDINGS_OF_THE_EASTERN_DETACHMENT"></a>DR.
RICHARDSON'S NARRATIVE</h2> <h4>OF THE PROCEEDINGS OF THE EASTERN DETACHMENT<br />OF
THE EXPEDITION.</h4>

<h2>CHAPTER I.</h2>

<p><small>Leave Point Separation and descend the Eastern Channel of the
Mackenzie.</small></p>

<hr style="width: 65%;" /> <p><span class='pagenum'><a name="Page_180" id="Page_180">[Pg 180]</a></span></p> <h4><a
name="CONTINUATION_OF_THE_PROCEEDINGS_OF_THE_EASTERN_DETACHMENT"
id="CONTINUATION_OF_THE_PROCEEDINGS_OF_THE_EASTERN_DETACHMENT"></a>CONTINUATION
OF THE PROCEEDINGS OF THE EASTERN DETACHMENT.</h4>

<h2>CHAPTER II.</h2>

<p><small>Detention by wind&mdash;Visited by Esquimaux.</small></p>

<hr style="width: 65%;" /> <h4><a name="CAPTAIN_FRANKLINS_NARRATIVE_RESUMED" id="CAPTAIN_FRANKLINS_NARRATIVE_RESUMED"></a>CAPTAIN FRANKLIN'S NARRATIVE RESUMED.</h4>

<h2>CHAPTER VI.</h2>

<p><small>Brief Notices of the Second Winter at Bear Lake.</small></p>

<h2><a name="APPENDIX" id="APPENDIX"></a>APPENDIX.</h2> <hr style="width: 5%;" />
<p>The country between Great Bear Lake and the Mackenzie.</p>`)

const NARRATIVE_PLAN = {
  divisionLevels: [2],
  leaveOutDivisions: ['CONTENTS.'],
  leaveOutParagraphs: ['Topographical and Geological Notices, by Dr. Richardson, R.N. · 263'],
  untitledDivisions: [{ opensWith: 'An account of the objects of Natural History', title: 'Note on the natural history' }],
  partDivisions: ["DR. RICHARDSON'S NARRATIVE"],
  outerDivisions: ['CHAPTER VI.'],
  openingLines: ['OF THE PROCEEDINGS OF THE EASTERN DETACHMENT OF THE EXPEDITION.', 'CONTINUATION OF THE PROCEEDINGS OF THE EASTERN DETACHMENT.', "CAPTAIN FRANKLIN'S NARRATIVE RESUMED."],
}

test('a narrative that holds chapters of its own is a part, and a running heading opens the chapter printed under it', () => {
  assert.deepEqual(read(NARRATIVES, { divisionLevels: [2], leaveOutDivisions: ['CONTENTS.'] }), [
    ['appendix', ['Topographical and Geolog', 'An account of the object']],
    ['c5', ['Commence Return to the M']],
    ['dr-richardson-s-narrative', ['OF THE PROCEEDINGS OF TH']],
    ['c1', ['Leave Point Separation a', 'CONTINUATION OF THE PROC']],
    ['c2', ['Detention by wind—Visite', 'CAPTAIN FRANKLIN\'S NARRA']],
    ['c6', ['Brief Notices of the Sec']],
    ['appendix-2', ['The country between Grea']],
  ])
  const parsed = parseGutenbergHtml(NARRATIVES, NARRATIVE_PLAN)
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.map((unit) => unit.text.slice(0, 24))]), [
    ['note-on-the-natural-history', ['An account of the object']],
    ['c5', ['Commence Return to the M']],
    ['dr-richardson-s-narrative/c1', ['OF THE PROCEEDINGS OF TH', 'Leave Point Separation a']],
    ['dr-richardson-s-narrative/c2', ['CONTINUATION OF THE PROC', 'Detention by wind—Visite']],
    ['c6', ['CAPTAIN FRANKLIN\'S NARRA', 'Brief Notices of the Sec']],
    ['appendix', ['The country between Grea']],
  ])
  assert.deepEqual([...parsed.dividers], [['dr-richardson-s-narrative', "DR. RICHARDSON'S NARRATIVE"]])
  assert.equal(parsed.books[0].title, 'Note on the natural history')
})

test('a paragraph the edition leaves out can be named by its opening words, and must be in the file', () => {
  const plan = { ...NARRATIVE_PLAN, leaveOutParagraphs: ['Topographical and Geological Notices…'] }
  assert.equal(parseGutenbergHtml(NARRATIVES, plan).books[0].slug, 'note-on-the-natural-history')
  assert.throws(() => parseGutenbergHtml(NARRATIVES, { ...NARRATIVE_PLAN, leaveOutParagraphs: ['No such line…'] }), /No such line/u)
})

test('a division the edition names must open on words the file holds', () => {
  assert.throws(() => parseGutenbergHtml(NARRATIVES, { ...NARRATIVE_PLAN, untitledDivisions: [{ opensWith: 'No such words', title: 'Note' }] }), /No such words/u)
})

// The French title of Pigafetta's account is a page before its heading; the editor's remarks
// on the Milan edition and the title of Ramusio's discourse are set as headings inside the text.
const TEXT_HEADINGS = page(`<div class="chapter">
    <h2 class="nobreak" id="Narrative">NARRATIVE OF A PORTUGUESE, COMPANION OF<br> ODOARDO BARBOSA.</h2>
  </div>
  <p>In the name of God and of good salvation.</p>

  <hr class="chap x-ebookmaker-drop">
  <div class="chapter" id="NAVIGATION_ET_DESCOUUREMENT">
    <span class="pagenum" id="Page_33">33</span>
    <div class="xlarge center bold lh2 mt10 mb10">NAVIGATION ET DESCOUUREMENT DE LA<br>
    <span style="font-size: 90%;">INDIE SUPÉRIEURE FAICTE PAR MOY<br>
    ANTHOYNE PIGAPHETA, VINCENTIN,<br>
    CHEVALLIER DE RHODES.</span></div>
  </div>

  <hr class="chap x-ebookmaker-drop">
  <div class="chapter">
    <span class="pagenum" id="Page_35">35</span>
    <h2 class="nobreak lh1" id="Pigafettas_Account"><span class="smcap">Anthony Pigapheta</span>, <i>Patrician of Vicenza</i>.</h2>
  </div>
  <hr>

  <p>Since there are several curious persons who are pleased to listen.</p>

  <hr>
  <h3>CHAPTER.</h3>

  <p>After going and taking the course to the fifty-second degree.</p>

  <h4>(<i>In the Milan Edition here begins Book II.</i>)</h4>

  <p>Wednesday, the twenty-eighth of November, 1520, we came forth out of
    the said strait.</p>

  <hr>
  <h3>(<i>Book III of the Milan Edition.</i>)</h3>

  <h4 class="smcap">Departure from Zubu.</h4>

  <p>When we were at a distance of eighteen leagues from the island of Zubu.</p>`)

test('a heading the edition names as a line of the text is a paragraph, and a title page opens the account after it', () => {
  assert.deepEqual(read(TEXT_HEADINGS, {}), [
    ['narrative-of-a-portuguese-companion-of', ['In the name of God and o', 'NAVIGATION ET DESCOUUREM']],
    ['anthony-pigapheta-patrician-of-vicenza/opening', ['Since there are several ']],
    ['anthony-pigapheta-patrician-of-vicenza/c1/opening', ['After going and taking t']],
    ['anthony-pigapheta-patrician-of-vicenza/c1/in-the-milan-edition-here-begins', ['Wednesday, the twenty-ei']],
    ['anthony-pigapheta-patrician-of-vicenza/b3', ['When we were at a distan']],
  ])
  assert.deepEqual(read(TEXT_HEADINGS, {
    textHeadings: ['(In the Milan Edition here begins Book II.)'],
    openingLines: ['NAVIGATION ET DESCOUUREMENT DE LA INDIE SUPÉRIEURE FAICTE PAR MOY ANTHOYNE PIGAPHETA, VINCENTIN, CHEVALLIER DE RHODES.'],
  }), [
    ['narrative-of-a-portuguese-companion-of', ['In the name of God and o']],
    ['anthony-pigapheta-patrician-of-vicenza/opening', ['NAVIGATION ET DESCOUUREM', 'Since there are several ']],
    ['anthony-pigapheta-patrician-of-vicenza/c1', ['After going and taking t', '(In the Milan Edition he', 'Wednesday, the twenty-ei']],
    ['anthony-pigapheta-patrician-of-vicenza/b3', ['When we were at a distan']],
  ])
})

// Yule's notes: one opens on its own number, one is a reference set as a link, one is cited from
// inside another note, and one from a heading that holds only smaller headings.
const NOTES = page(`<h2>INTRODUCTORY NOTICES.</h2>
  <p>This we learn from the Will of the younger Maffeo, Marco’s brother, which
    bears the date just named, and of which we give an abstract below.<a id="FNanchor_232" href="#Footnote_232" class="fnanchor">[1]</a> It
    seems to imply strong regard for the testator’s brother Marco.</p>
  <p>Kúblái might be said to have the true Philosopher’s Stone, for he made his money
    at pleasure out of the bark of Trees.<a id="FNanchor_316" href="#Footnote_316" class="fnanchor">[6]</a> Even the oddest eccentricities of
    outlandish tribes scarcely seem to disturb his gravity.</p>
  <p>Fantina’s husband is probably the Marco Bragadino, son of Pietro, who in
    1346 is mentioned to have been sent as Provveditore-Generale to act against
    the Patriarch of Acquileia.<a id="FNanchor_261" href="#Footnote_261" class="fnanchor">[30]</a> Whether she was the Agnese of the Will
    remains uncertain.<a id="FNanchor_265" href="#Footnote_265" class="fnanchor">[34]</a></p>
  <p>The river is manifestly the auriferous <span class="smcap">Brius</span> of our traveller.<a id="FNanchor_17" href="#Footnote_17" class="fnanchor">[1]</a></p>

  <div class="footnotes">
    <div class="footnote">
      <a id="Footnote_232" href="#FNanchor_232" class="label">[1]</a> 1. The Will is made in prospect of his voyage to Crete.

      <p>2. He had drafted his will with his own hand.</p></div>

    <div class="footnote">
      <a id="Footnote_316" href="#FNanchor_316" class="label">[6]</a> <a href="#Page_423">Vol. i. p. 423</a>.</div>

    <div class="footnote">
      <a id="Footnote_261" href="#FNanchor_261" class="label">[30]</a> <cite>Cappellari</cite> (see <a href="#Footnote_265">p. <i>77</i>, footnote</a>) under <cite>Bragadino</cite>.</div>

    <div class="footnote">
      <a id="Footnote_265" href="#FNanchor_265" class="label">[34]</a> An Agnes Loredano, Abbess of S. Maria delle Vergini, died
      in 1397.</div>

    <div class="footnote">
      <a id="Footnote_17" href="#FNanchor_17" class="label">[1]</a> [Baber writes (p. 107): “The river is never called locally by
      any other name than <em>Kin-ho</em>, or ‘Gold River.’<a id="FNanchor_C" href="#Footnote_C" class="fnanchor">[A]</a> The term
      <em>Kin-sha-Kiang</em> should in strictness be confined to the
      Tibetan course of the stream.”]</div>
  </div>
  <div class="footnotes">
    <div class="footnote">
      <a id="Footnote_C" href="#FNanchor_C" class="label">[A]</a> Marco Polo nowhere calls the river “Gold River,” the name
      he gives it is <em>Brius</em>.—H.&nbsp;Y.</div>
  </div>

  <h2 class="smcap" id="APPENDIX_H2">II.—Bibliography of Printed Editions.<a id="FNanchor_215" href="#Footnote_215" class="fnanchor">[1]</a></h2>

  <h3>A.—German Editions.</h3>

  <p class="hang">1.—1. Nuremberg ... 1477.</p>
  <div class="footnotes">
    <div class="footnote">
      <a id="Footnote_215" href="#FNanchor_215" class="label">[1]</a> [Sir Henry Yule expressed his regret to me that he had not the
      facility at Palermo to undertake this Bibliography.—H.&nbsp;C.]</div>
  </div>`)

test('an edition that reads its notes whole keeps their own numbers and linked words, and the notes cited from a note or a heading', () => {
  const notesOf = (options) => parseGutenbergHtml(NOTES, { divisionLevels: [2, 3], ...options }).books.flatMap((book) => book.units.map((unit) => (unit.footnotes ?? []).map((note) => note.slice(0, 44))))
  assert.deepEqual(notesOf({}), [
    ['The Will is made in prospect of his voyage t'],
    ['Vol. i. p. 423.'],
    ['Cappellari (see p. 77, footnote) under Braga', 'An Agnes Loredano, Abbess of S. Maria delle '],
    // A note cited only from inside another note is kept with the paragraph above it.
    ['[Baber writes (p. 107): “The river is never ', 'Marco Polo nowhere calls the river “Gold Riv'],
    [],
  ])
  const whole = parseGutenbergHtml(NOTES, { divisionLevels: [2, 3], wholeNotes: true })
  assert.deepEqual(whole.books.flatMap((book) => book.units.map((unit) => unit.footnotes ?? [])), [
    ['1. The Will is made in prospect of his voyage to Crete. 2. He had drafted his will with his own hand.'],
    ['Vol. i. p. 423.'],
    // A reference to another note's page is the note's words and cites nothing.
    ['Cappellari (see p. 77, footnote) under Bragadino.', 'An Agnes Loredano, Abbess of S. Maria delle Vergini, died in 1397.'],
    [
      '[Baber writes (p. 107): “The river is never called locally by any other name than Kin-ho, or ‘Gold River.’ The term Kin-sha-Kiang should in strictness be confined to the Tibetan course of the stream.”]',
      'Marco Polo nowhere calls the river “Gold River,” the name he gives it is Brius.—H. Y.',
    ],
    ['[Sir Henry Yule expressed his regret to me that he had not the facility at Palermo to undertake this Bibliography.—H. C.]'],
  ])
})
