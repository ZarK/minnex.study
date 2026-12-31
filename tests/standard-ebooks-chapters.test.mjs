// A book of travels as Standard Ebooks sets it: the summary under each chapter number, the source
// named under a quotation, chapters set in sections of their own, and divisions called by their own words.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseStandardEbooksWork } from '../server/corpus/chaptered-prose.mjs'

// The opening of chapter I of Sailing Alone Around the World as Standard Ebooks sets it.
const SLOCUM_CHAPTER = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
	<head><title>I</title></head>
	<body epub:type="bodymatter z3998:non-fiction">
		<section id="chapter-1" epub:type="chapter">
			<header>
				<h2 epub:type="z3998:ordinal z3998:roman">I</h2>
				<p epub:type="se:bridgehead">A bluenose ancestry with Yankee proclivities⁠—Youthful fondness for the sea⁠—Master of the ship <i epub:type="se:name.vessel.boat">Northern Light</i>⁠—Loss of the <i epub:type="se:name.vessel.boat">Aquidneck</i>.</p>
			</header>
			<p>In the fair land of Nova Scotia, a maritime province, there is a ridge called North Mountain.</p>
		</section>
	</body>
</html>`

const SUMMARY = 'A bluenose ancestry with Yankee proclivities⁠—Youthful fondness for the sea⁠—Master of the ship Northern Light⁠—Loss of the Aquidneck.'

test('an edition that reads what stands with its headings keeps the summary under the chapter number', () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'c1', text: SLOCUM_CHAPTER }], { headerText: true })
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), [SUMMARY, 'In the fair land of Nova Scotia, a maritime province, there is a ridge called North Mountain.'])
  assert.equal(parsed.books[0].heading, 'Chapter 1')
})

test('an edition that does not ask for them reads as before', () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'c1', text: SLOCUM_CHAPTER }])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), ['In the fair land of Nova Scotia, a maritime province, there is a ridge called North Mountain.'])
})

// The quotation in chapter XXXII of The Innocents Abroad as Standard Ebooks sets it, shortened to
// its last paragraph.
const TWAIN_QUOTATION = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
	<head><title>XXXII</title></head>
	<body epub:type="bodymatter z3998:non-fiction">
		<section id="chapter-32" epub:type="chapter">
			<h2 epub:type="z3998:ordinal z3998:roman">XXXII</h2>
			<blockquote>
				<p>“And they took him and brought him unto Areopagus, saying, May we know what this new doctrine whereof thou speakest is?</p>
				<cite>—⁠Acts 17:16⁠–⁠17, 19, 22⁠–⁠23.</cite>
			</blockquote>
			<p>It occurred to us, after a while, that if we wanted to get home before daylight betrayed us, we had better be moving.</p>
		</section>
	</body>
</html>`

test('the line that names the source of a quotation is kept', () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'c32', text: TWAIN_QUOTATION }])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), [
    '“And they took him and brought him unto Areopagus, saying, May we know what this new doctrine whereof thou speakest is?',
    '—⁠Acts 17:16⁠–⁠17, 19, 22⁠–⁠23.',
    'It occurred to us, after a while, that if we wanted to get home before daylight betrayed us, we had better be moving.',
  ])
})

// Chapter XXX of The Innocents Abroad as Standard Ebooks sets it: sections inside the chapter,
// each under a headline of its own. Shortened to one paragraph a section.
const TWAIN_SECTIONS = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
	<head><title>XXX</title></head>
	<body epub:type="bodymatter z3998:non-fiction">
		<section id="chapter-30" epub:type="chapter">
			<header>
				<h2 epub:type="z3998:ordinal z3998:roman">XXX</h2>
			</header>
			<section id="chapter-30-1" epub:type="z3998:subchapter">
				<header>
					<p>Ascent of Vesuvius⁠—Continued</p>
				</header>
				<p>“See Naples and die.” Well, I do not know that one would necessarily die after merely seeing it, but to attempt to live there might turn out a little differently.</p>
			</section>
			<section id="chapter-30-5" epub:type="z3998:subchapter">
				<header>
					<p>The Descent</p>
				</header>
				<p>The descent of the mountain was a labor of only four minutes.</p>
			</section>
		</section>
	</body>
</html>`

test('a chapter set in sections of its own is read to its end', () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'c30', text: TWAIN_SECTIONS }])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), [
    'Ascent of Vesuvius⁠—Continued',
    '“See Naples and die.” Well, I do not know that one would necessarily die after merely seeing it, but to attempt to live there might turn out a little differently.',
    'The Descent',
    'The descent of the mountain was a labor of only four minutes.',
  ])
})

// Headings as Standard Ebooks sets them in Letters Written during a Short Residence in Sweden,
// Norway, and Denmark (a letter), Scrambles Amongst the Alps (an appendix under a bare letter)
// and The Voyage of the Beagle (a numbered chapter with a title).
const page = (section) => `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
	<head><title>Untitled</title></head>
	<body epub:type="bodymatter z3998:non-fiction">${section}</body>
</html>`
const LETTER = page(`<section id="chapter-2" epub:type="chapter z3998:letter">
			<h2>
				<span epub:type="se:label">Letter</span>
				<span epub:type="z3998:ordinal z3998:roman">II</span>
			</h2>
			<p>Gothenburg is a clean airy town.</p>
		</section>`)
const APPENDIX = page(`<section id="appendix-a" epub:type="appendix">
			<hgroup>
				<h2 epub:type="z3998:ordinal">A</h2>
				<p epub:type="title">The Death of Bennen</p>
			</hgroup>
			<p>On February 28, 1864, Mr. P. C. Gosset and Mr. B⸺ started from the village of Ardon.</p>
		</section>`)
// Through the Brazilian Wilderness prints the word itself over its appendices.
const NAMED_APPENDIX = page(`<section id="appendix-b" epub:type="appendix">
			<hgroup>
				<h2 epub:type="z3998:ordinal">Appendix B</h2>
				<p epub:type="title">The Outfit for Travelling in the South American Wilderness</p>
			</hgroup>
			<p>South America includes so many different kinds of country that it is impossible to devise a scheme of equipment which shall suit all.</p>
		</section>`)
// Two Years Before the Mast numbers its closing chapter with the others and prints its name.
const NAMED_CHAPTER = page(`<section id="chapter-37" epub:type="chapter">
			<h2 epub:type="title">Concluding Chapter</h2>
			<p>I trust that they who have followed me to the end of my narrative, will not refuse to carry their attention a little farther.</p>
		</section>`)
const CHAPTER = page(`<section id="chapter-1" epub:type="chapter">
			<header>
				<hgroup>
					<h2 epub:type="z3998:ordinal z3998:roman">I</h2>
					<p epub:type="title"><abbr>St.</abbr> Jago⁠—Cape de Verd Islands</p>
				</hgroup>
			</header>
			<p>After having been twice driven back by heavy southwestern gales, Her Majesty’s ship Beagle sailed from Devonport.</p>
		</section>`)

test('an edition labelled by its printed titles names each division as the book prints it', () => {
  const files = [{ assetId: 'c1', text: CHAPTER }, { assetId: 'c2', text: LETTER }, { assetId: 'appendix-a', text: APPENDIX }]
  const parsed = parseStandardEbooksWork([...files, { assetId: 'appendix-b', text: NAMED_APPENDIX }, { assetId: 'c37', text: NAMED_CHAPTER }], { printedTitles: true })
  assert.deepEqual(parsed.books.map((book) => book.title), [
    'Chapter 1: St. Jago⁠—Cape de Verd Islands',
    'Letter 2',
    'Appendix A: The Death of Bennen',
    'Appendix B: The Outfit for Travelling in the South American Wilderness',
    'Concluding Chapter',
  ])
  assert.equal(parsed.printedLabels, true)
  const plain = parseStandardEbooksWork(files)
  assert.deepEqual(plain.books.map((book) => book.title), ['Chapter 1: St. Jago⁠—Cape de Verd Islands', 'Chapter 2', 'A: The Death of Bennen'])
  assert.equal(plain.printedLabels, undefined)
})
