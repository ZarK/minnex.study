// A reviewed edition can say where a heading stands when its size does not, and which of its
// divisions are tables of the book's own figures. Excerpts of the History of the Expedition under
// the Command of Captains Lewis and Clark (Project Gutenberg #16565 and #52442) as their HTML
// files set them, shortened.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

const page = (body) => `<html><head><title>History of the Expedition</title></head><body>
<pre>*** START OF THE PROJECT GUTENBERG EBOOK HISTORY OF THE EXPEDITION ***</pre>
${body}
<pre>*** END OF THE PROJECT GUTENBERG EBOOK HISTORY OF THE EXPEDITION ***</pre>
</body></html>`

// Volume I sets its first chapter in a smaller heading, under the running title of the book.
const FIRST_CHAPTER = page(`<h2>PREFACE.</h2>
<p>In presenting these volumes to the public, the editor owes equally to himself and to others, to state the circumstances which have preceded the publication.</p>
<h2>LEWIS AND CLARKE'S EXPEDITION</h2>
<h3>UP THE MISSOURI.</h3>
<h3>CHAP. I.</h3>
<p>On the acquisition of Louisiana, in the year 1803, the attention of the government of the United States, was early directed towards exploring and improving the new territory.</p>
<h2>CHAP. II.</h2>
<p>July 27. Having completed the object of our stay, we set sail with a pleasant breeze from the N.W.</p>`)

test('a first chapter set smaller than the rest stands beside them when the edition says so', () => {
  const read = (options) => parseGutenbergHtml(FIRST_CHAPTER, { divisionLevels: [2, 3], ...options }).books.map((book) => book.slug)
  assert.deepEqual(read({ outerDivisions: ['CHAP. I.'] }), ['preface', 'c1', 'c2'])
  assert.deepEqual(read({}), ['preface', 'lewis-and-clarke-s-expedition/c1', 'c2'])
})

// The appendix of Volume II counts the western nations in a table: every line ends in numbers.
const TABLE = page(`<h2>CHAPTER XIX.</h2>
<p>The party return in safety to St. Louis.</p>
<h2>ESTIMATE OF THE WESTERN INDIANS.</h2>
<table>
<tr><td>Names of Indian nations and their places of general residence.</td><td>Number of houses or lodges.</td><td>Probable number of souls.</td></tr>
<tr><td>1. Shoshonee nation resides in spring and summer on the west fork of Lewis's river</td><td>60</td><td>800</td></tr>
<tr><td>2. Ootlashoot tribe of the Tushshepah nation reside in spring and summer in the Rocky mountains</td><td>33</td><td>400</td></tr>
<tr><td>3. Chopunnish nation, residing on the Kooskooskee river, below the forks</td><td>33</td><td>2000</td></tr>
<tr><td>4. Pelloatpallah band of Chopunnish reside on the Kooskooskee, above the forks</td><td>33</td><td>1600</td></tr>
<tr><td>5. Kimooenim band of Chopunnish nation reside on Lewis's river, above the entrance of the Kooskooskee</td><td>33</td><td>800</td></tr>
</table>`)

test('a division the edition names as a table is kept, where it would be taken for an index', () => {
  const read = (options) => parseGutenbergHtml(TABLE, { divisionLevels: [2], ...options }).books.map((book) => [book.slug, book.units.length])
  assert.deepEqual(read({ tableDivisions: ['ESTIMATE OF THE WESTERN INDIANS.'] }), [['c19', 1], ['estimate-of-the-western-indians', 6]])
  assert.deepEqual(read({}), [['c19', 1]])
})

// Narrative of a Journey to the Shores of the Polar Sea (Project Gutenberg #18979) sets a link
// back to the contents inside each chapter heading.
const BACK_LINK = page(`<h2><a name="CHAPTER_I" id="CHAPTER_I"></a>CHAPTER I.
<span class="totoc"><a href="#CONTENTS">ToC</a></span></h2>
<p>On Sunday, the 23d of May, the whole of our party embarked at Gravesend on board the ship Prince of Wales.</p>
<h2><a name="CHAPTER_II" id="CHAPTER_II"></a>CHAPTER II.
<span class="totoc"><a href="#CONTENTS">ToC</a></span></h2>
<p>On the 9th of September, our boat being completed, arrangements were made for our departure as soon as the tide should serve.</p>`)

test('the link an ebook sets beside a heading to lead back to its contents is no part of the title', () => {
  assert.deepEqual(parseGutenbergHtml(BACK_LINK, { divisionLevels: [2] }).books.map((book) => [book.slug, book.title]), [['c1', 'CHAPTER I.'], ['c2', 'CHAPTER II.']])
})

// Narrative of a Second Expedition to the Shores of the Polar Sea (Project Gutenberg #33467) ends
// with its transcriber's notes under a heading smaller than the chapters'.
const MAKERS_NOTES = page(`<h2>CHAPTER VI.</h2>
<p>The preceding chapters contain the narrative of the proceedings of the Expedition during the summer of 1826.</p>
<h6>THE END.</h6>
<h3>TRANSCRIBER'S NOTES:</h3>
<p>Sidenotes have been placed as closely as possible to where they appeared in the original.</p>`)

test('notes an ebook\'s maker sets under a small heading after the last chapter can be left out whole', () => {
  const read = (options) => parseGutenbergHtml(MAKERS_NOTES, { divisionLevels: [2], ...options }).books.map((book) => [book.slug, book.units.map((unit) => unit.text.slice(0, 13))])
  assert.deepEqual(read({ outerDivisions: ["TRANSCRIBER'S NOTES:"], leaveOutDivisions: ["TRANSCRIBER'S NOTES:"] }), [['c6', ['The preceding', 'THE END.']]])
  assert.deepEqual(read({ leaveOutDivisions: ["TRANSCRIBER'S NOTES:"] }), [['c6', ['The preceding', 'THE END.', 'Sidenotes hav']]])
})

// The same book prints the day in the margin beside the paragraph that opens it; the file sets
// it inside the paragraph.
const MARGIN_DATES = page(`<h2>CHAPTER I.</h2>
<p><span class="sidenote">Tuesday 12th.</span>Being now in a fair way to reach the Athabasca Lake, Dr.
Richardson and I embarked, on the 12th, in the canoe, to proceed to Fort Chipewyan.</p>
<p>He became better before morning, but not sufficiently
strong to allow of our setting off at the usual hour. <span class="sidenotel"> Wednesday,
13th.</span>We entered the Elk, or Athabasca River, at three <span class="smcap">p.m.</span>, on the 13th.</p>`)

test('a note printed in the margin stands before its paragraph when the edition says so, and never runs into its words', () => {
  // Read as any edition is, a margin note is a note of the paragraph it stands in.
  assert.deepEqual(parseGutenbergHtml(MARGIN_DATES, { divisionLevels: [2] }).books[0].units.map((unit) => [unit.text, unit.footnotes]), [
    ['Being now in a fair way to reach the Athabasca Lake, Dr. Richardson and I embarked, on the 12th, in the canoe, to proceed to Fort Chipewyan.', ['Tuesday 12th.']],
    ['He became better before morning, but not sufficiently strong to allow of our setting off at the usual hour. We entered the Elk, or Athabasca River, at three p.m., on the 13th.', ['Wednesday, 13th.']],
  ])
  assert.deepEqual(parseGutenbergHtml(MARGIN_DATES, { divisionLevels: [2], marginLines: true }).books[0].units.map((unit) => unit.text), [
    'Tuesday 12th.',
    'Being now in a fair way to reach the Athabasca Lake, Dr. Richardson and I embarked, on the 12th, in the canoe, to proceed to Fort Chipewyan.',
    'Wednesday, 13th.',
    'He became better before morning, but not sufficiently strong to allow of our setting off at the usual hour. We entered the Elk, or Athabasca River, at three p.m., on the 13th.',
  ])
})

// Farthest North (Project Gutenberg #30197 and #34120) sets "Chapter VIII" and the chapter's
// title in two headings of one size, and Sverdrup's report as an appendix with chapters of its own.
const LABELS = page(`<h2 class="label">Chapter VIII</h2>
<h2 class="main">Second Autumn in the Ice</h2>
<p class="firstpar">So summer was over, and our second autumn and winter was beginning.</p>
<h2 class="label">Appendix</h2>
<h2 class="main">Report of Captain Otto Sverdrup on the Drifting of the &ldquo;Fram&rdquo; from March 14, 1895</h2>
<p class="firstpar"></p>
<h2 class="label">Chapter I</h2>
<h2 class="main">March 15 to June 22, 1895</h2>
<p class="firstpar">As far back as February 26th Dr. Nansen had officially informed the crew that I should take over the command.</p>
<h2 class="main">Conclusion</h2>
<p>By Dr. Nansen</p>`)

test('a label set over a title in a heading of the same size is one division, and an appendix holds its chapters', () => {
  const read = (options) => parseGutenbergHtml(LABELS, { divisionLevels: [2], ...options }).books.map((book) => [book.slug, book.title])
  assert.deepEqual(read({ divisionKindsNest: true }), [
    ['c8', 'Chapter VIII: Second Autumn in the Ice'],
    ['appendix-report-of-captain-otto-sverdrup/c1', 'Chapter I: March 15 to June 22, 1895'],
    ['appendix-report-of-captain-otto-sverdrup/conclusion', 'Conclusion'],
  ])
})

// A Voyage Round the World (Project Gutenberg #73429) sets some margin notes inside the line,
// between bars that are not seen on the page.
const BARRED_NOTE = page(`<h2>CHAP. V.</h2>
<p>The sea broke upon it with great violence, at the surface of the water. <span class='sni'><span class='hidev'>|</span>Dangerous shores.<span class='hidev'>|</span></span>I called it Denis’s race.</p>`)

test('a margin note set between unseen bars inside its line is read without the bars', () => {
  assert.deepEqual(parseGutenbergHtml(BARRED_NOTE, { divisionLevels: [2] }).books[0].units.map((unit) => [unit.text, unit.footnotes]), [
    ['The sea broke upon it with great violence, at the surface of the water. I called it Denis’s race.', ['Dangerous shores.']],
  ])
  assert.deepEqual(parseGutenbergHtml(BARRED_NOTE, { divisionLevels: [2], marginLines: true }).books[0].units.map((unit) => unit.text), [
    'Dangerous shores.',
    'The sea broke upon it with great violence, at the surface of the water. I called it Denis’s race.',
  ])
})

// The same book sets a margin note round a corrected word (page 91, Project Gutenberg #73429): the
// note holds spans of its own, and is a line of the paragraph's text all the same.
const CORRECTED_NOTE = page(`<h2>CHAP. V.</h2>
<p class='c001'>The governor-general consented to our
demands; and, the 7th of September, not being able to
find any pilot, <span class='sni'><span class='hidev'>|</span> Navigation from <a id='corr91.6'></a><span class='htmlonly'><ins class='correction' title='Montevido'>Montevideo</ins></span><span class='epubonly'><a href='#c_91.6'><ins class='correction' title='Montevido'>Montevideo</ins></a></span> to Baragan.<span class='hidev'>|</span></span> I went on board the Etoile, with the carpenters
and caulkers of the Boudeuse, in order to sail
the next morning.</p>`)

test('a margin note that holds spans of its own is a line of its own too', () => {
  assert.deepEqual(parseGutenbergHtml(CORRECTED_NOTE, { divisionLevels: [2], marginLines: true, leaveOutClasses: ['epubonly'] }).books[0].units.map((unit) => unit.text), [
    'Navigation from Montevideo to Baragan.',
    'The governor-general consented to our demands; and, the 7th of September, not being able to find any pilot, I went on board the Etoile, with the carpenters and caulkers of the Boudeuse, in order to sail the next morning.',
  ])
})

// Annals of the Early Caliphate (Project Gutenberg #72386) sets a margin summary inside a note,
// between the note's paragraphs: it stands apart from the words round it.
const SUMMARY_IN_A_NOTE = page(`<h2>CHAPTER I.</h2>
<p>The caliph's son was taken<a id="FNanchor_559" href="#Footnote_559" class="fnanchor">[559]</a> by the pursuers.</p>
<div class="footnote">
<p><a id="Footnote_559" href="#FNanchor_559" class="label">[559]</a> The mother, for example, apostrophising the assassin,
speaks of her infants, with singular beauty and pathos, as pearls whose
shell has been rudely torn asunder:</p>
<p>As they were grandchildren of Abbâs, the Caliph’s uncle, the incident
naturally occupies a conspicuous position in Abbasside tradition.
<span class="sni">Ackîl, Aly’s brother, deserts.</span>Aly cursed Bosor, praying
that he might lose his intellect.</p>
</div>`)

test('a margin summary inside a note does not run into the words round it', () => {
  const [unit] = parseGutenbergHtml(SUMMARY_IN_A_NOTE, { divisionLevels: [2], marginLines: true }).books[0].units
  assert.equal(unit.footnotes.length, 1)
  assert.match(unit.footnotes[0], /deserts\. As they were grandchildren of Abbâs/u)
  assert.match(unit.footnotes[0], /tradition\. Aly cursed Bosor/u)
})

// The same book numbers its notes "9." with the number a link back to the place in the text.
const NUMBERED_NOTE = page(`<h2>CHAP. I.</h2>
<p>The Etoile store-ship<a id='r9'></a><a href='#f9' class='c011'><sup>[9]</sup></a> was to follow me.</p>
<div class='footnote' id='f9'>
<p class='c001'><a href='#r9'>9</a>. <span lang="fr">La flûte.</span></p>
</div>`)

test('the stop after a note\'s number goes with the number', () => {
  assert.deepEqual(parseGutenbergHtml(NUMBERED_NOTE, { divisionLevels: [2] }).books[0].units[0].footnotes, ['La flûte.'])
})

// Voyages from Montreal (Project Gutenberg #35659) sets its contents as headings that link to the
// chapters, and each chapter's heading as a link back to its line of the contents.
const LINKED_BOTH_WAYS = page(`<h3>Table of Contents.</h3>
<h4><a name="toc_chapter2" href="#chapter2">CHAPTER II.</a></h4>
<p>Proceed on the voyage of discovery. Beautiful scenery. The canoe too heavily laden.</p>
<h3>JOURNAL OF A VOYAGE &amp;c.</h3>
<h4><a name="chapter2" href="#toc_chapter2"> CHAPTER II.</a></h4>
<p class="noindent">MAY, 1793.</p>
<p><i>Thursday, 9.</i>&mdash;We began our voyage with a course South by West against a strong current one mile and three quarters, South-West by South one mile, and landed before eight on an island for the night.</p>
<p><i>Friday, 10.</i>&mdash;The weather was clear and pleasant, though there was a keenness in the air; and at a quarter past three in the morning we continued our voyage.</p>
<h4><a name="chapter3" href="#toc_chapter3"> CHAPTER III.</a></h4>
<p class="noindent">MAY, 1793.</p>
<p><i>Monday, 20.</i>&mdash;The weather was clear with a sharp air, and we renewed our voyage at a quarter past four, on a course South-West by West three quarters of a mile.</p>
<p>Mr. Mackay, and the Indians, who saw our disaster, as we passed across the stream, were under great alarm for our safety.</p>`)

test('a chapter whose heading links back to the contents is read, and its line of the contents is not', () => {
  assert.deepEqual(parseGutenbergHtml(LINKED_BOTH_WAYS, { divisionLevels: [3, 4] }).books.map((book) => [book.slug, book.title, book.units.length]), [['c2', 'CHAPTER II.', 3], ['c3', 'CHAPTER III.', 3]])
})
