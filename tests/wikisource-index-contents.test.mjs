// A French Wikisource work whose main page shows the contents its index page gives: the main page
// of "Ange Pitou" is one <pages index=… header=1 /> tag with no page range, and the chapters are
// linked from the table of contents the index page names. Read from the real pages: the main
// page, the index page, the title page and the three pages of the table (scans 11 and 555 to 557),
// and chapter XXXIX with its four scans (347 to 350), each as French Wikisource holds it.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { indexContentsPages, pagesTagRange, pagesTags, parseWikisourceMainspace, subpageContents, transcludePages, wikiBlocks } from '../server/corpus/formats/wikisource.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/prose-formats/wikisource/${name}`, import.meta.url), 'utf8')
const INDEX = 'Dumas - Ange Pitou, 1880.djvu'
const main = fixture('fr-ange-pitou.txt')
const indexPage = (index) => (index === INDEX ? fixture('fr-ange-pitou-index.txt') : null)
const SCANS = [11, 555, 556, 557, 347, 348, 349, 350]
const scan = (index, page) => (index === INDEX && SCANS.includes(page) ? fixture(`fr-ange-pitou-page-${page}.txt`) : null)
const paragraphs = (wikitext) => wikiBlocks(wikitext, 'fr', { wiki: 'fr' }).blocks.map((block) => block.text)

test('a header-only <pages/> tag transcludes no scan, and the index page names the pages of the contents', () => {
  const [tag] = pagesTags(main)
  assert.equal(tag.index, INDEX)
  assert.equal(tag.headerOnly, true)
  assert.deepEqual(pagesTagRange(tag, 'Ange Pitou'), [])
  assert.deepEqual(indexContentsPages(indexPage(INDEX)), [
    { index: INDEX, page: 11, section: null },
    { index: INDEX, page: 555, section: 'table' },
    { index: INDEX, page: 556, section: null },
    { index: INDEX, page: 557, section: 'table' },
  ])
  // Read as text, the main page prints no page of the scan.
  assert.equal(transcludePages(main, scan, 'Ange Pitou').replace(/\{\{[^{}]*\}\}|\[\[[^\]]*\]\]/gu, '').trim(), '')
  // A tag with neither a range nor a header is still refused.
  assert.throws(() => transcludePages(`<pages index="${INDEX}" />`, scan, 'Ange Pitou'), /transcludes pages without a page range/u)
})

test('the contents the index page gives list the seventy chapters in order', () => {
  const listed = transcludePages(main, scan, 'Ange Pitou', () => null, { indexPage })
  const targets = subpageContents(listed, 'Ange Pitou', 'fr').map((entry) => entry.target)
  assert.equal(targets.length, 70)
  assert.deepEqual(targets.slice(0, 2), ['Ange Pitou/01', 'Ange Pitou/02'])
  assert.deepEqual(targets.slice(20, 22), ['Ange Pitou/21', 'Ange Pitou/22'])
  assert.equal(targets.at(-1), 'Ange Pitou/70')
  // Only the named section of a contents page is read: the heading over the table is not.
  assert.ok(!listed.includes('TABLE DES MATIÈRES'))
  assert.ok(!listed.includes('FIN DE LA TABLE'))
})

test('the contents are read only from a pinned index page and from proofread pages', () => {
  assert.throws(() => transcludePages(main, scan, 'Ange Pitou', () => null, { indexPage: () => null }), /shows the contents of the index Dumas - Ange Pitou, 1880\.djvu, and its index page is not pinned/u)
  assert.throws(() => transcludePages(main, (index, page) => (page === 556 ? null : scan(index, page)), 'Ange Pitou', () => null, { indexPage }), /transcludes page 556 of Dumas - Ange Pitou, 1880\.djvu, which is not pinned/u)
  const unread = (index, page) => (page === 556 ? scan(index, page).replace(/pagequality level="4"/u, 'pagequality level="1"') : scan(index, page))
  assert.throws(() => transcludePages(main, unread, 'Ange Pitou', () => null, { indexPage }), /Page 556 of Dumas - Ange Pitou, 1880\.djvu has not been proofread/u)
  assert.throws(() => parseWikisourceMainspace({ index: main, pages: new Map(), transcluded: unread, indexPage }, { wiki: 'fr', title: 'Ange Pitou' }), /Page 556 of Dumas - Ange Pitou, 1880\.djvu has not been proofread/u)
})

test('a chapter the contents list is read from its scans, under the number and title the scan prints', () => {
  const listed = subpageContents(transcludePages(main, scan, 'Ange Pitou', () => null, { indexPage }), 'Ange Pitou', 'fr').map((entry) => entry.target)
  // Chapter XXXIX alone is in the fixtures: the other chapters stand here as pages with no text.
  const pages = new Map(listed.map((target) => [target, target === 'Ange Pitou/39' ? fixture('fr-ange-pitou-39.txt') : '']))
  const parsed = parseWikisourceMainspace({ index: main, pages, transcluded: scan, indexPage }, { wiki: 'fr', title: 'Ange Pitou' })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [['c39', 'XXXIX. LE RETOUR']])
  const [chapter] = parsed.books
  // The chapter starts at its section of scan 347 and stops at its section of scan 350.
  assert.match(chapter.units[0].text, /^La nuit était venue, amenant son cortége de craintes et de visions sinistres/u)
  assert.ok(!chapter.units.some((unit) => /Puis, se retournant vers Marie-Antoinette|Peu d’hommes à cette époque/u.test(unit.text)))
  // No mark of the transcription is left in the text, and the sovereign's number is printed.
  assert.ok(!chapter.units.some((unit) => /nowiki|[{}<>]/u.test(unit.text)))
  assert.ok(chapter.units.some((unit) => unit.text.includes('Louis XVI')))
  const read = (transcluded) => parseWikisourceMainspace({ index: main, pages, transcluded, indexPage }, { wiki: 'fr', title: 'Ange Pitou' })
  assert.throws(() => read((index, page) => (page === 349 ? scan(index, page).replace(/pagequality level="4"/u, 'pagequality level="2"') : scan(index, page))), /Page 349 of Dumas - Ange Pitou, 1880\.djvu has not been proofread/u)
  assert.throws(() => read((index, page) => (page === 349 ? null : scan(index, page))), /Ange Pitou\/39 transcludes page 349 .* which is not pinned/u)
})

test('a list of pages adds to the range, and what is not read is refused', () => {
  // The main page of "La Comtesse de Charny" as French Wikisource holds it.
  const charny = fixture('fr-comtesse-de-charny.txt')
  const ranges = pagesTags(charny).map((tag) => [tag.headerOnly, pagesTagRange(tag, 'La Comtesse de Charny')])
  assert.deepEqual(ranges, [[false, [10]], [false, [614, 615]], [false, [704]], [false, [705, 706]], [false, [708, 709]]])
  const range = (attributes) => pagesTagRange(pagesTags(`<pages index="x.djvu" ${attributes} />`)[0], 'x')
  assert.deepEqual(range('from=3 to=5 include=9,1'), [1, 3, 4, 5, 9])
  assert.deepEqual(range('include="2-4,8"'), [2, 3, 4, 8])
  assert.throws(() => range('include=a'), /by a list that cannot be read/u)
  assert.throws(() => range('from=3 to=9 exclude=5'), /with exclude, which is not read/u)
  assert.throws(() => range('from=3 to=9 step=2'), /with step, which is not read/u)
  assert.throws(() => range('from=3 to=3 onlysection=s1'), /with onlysection, which is not read/u)
})

test('French pages keep their words through the marks of the transcription', () => {
  // Lines of the scans of "Ange Pitou" as transcribed (scans 13, 22, 51, 164 and 350).
  assert.deepEqual(paragraphs('<section begin="debut"/><nowiki />\n\n\n{{T3|{{t|OÙ LE LECTEUR FERA CONNAISSANCE AVEC LE HÉROS DE CETTE HISTOIRE ET AVEC LE PAYS OÙ IL A VU LE JOUR|80}}|{{rom-maj|I}}}}\n\n\n\nÀ la frontière de la Picardie'), [
    'I. OÙ LE LECTEUR FERA CONNAISSANCE AVEC LE HÉROS DE CETTE HISTOIRE ET AVEC LE PAYS OÙ IL A VU LE JOUR',
    'À la frontière de la Picardie',
  ])
  assert.deepEqual(paragraphs('planté par {{roi|François|Ier}} et {{roi|Henri|II}}, la petite ville'), ['planté par François Ier et Henri II, la petite ville'])
  assert.deepEqual(paragraphs(' ! et l’examen est fixé au {{1er}}{{lié}}novembre ; e'), ['! et l’examen est fixé au 1er novembre ; e'])
  assert.deepEqual(paragraphs('{{g| « Le 14 {{lié}}juillet{{lié}}1789.|5|fs=90%}}\n\n{{d| « {{sc|de Flesselles.}} » |5|fs=90%|mb=1.5em}}'), ['« Le 14 juillet 1789.', '« de Flesselles. »'])
  assert.deepEqual(paragraphs('« Salut et fraternité.\n{{interligne|0.5em}}\n{{signature| « {{sc|Honoré Gilbert}}, <br />{{t| « Citoyen de Philadelphie. » |90}}}}\n{{interligne}}\n— Oh ! oh ! dit Pitou'), ['« Salut et fraternité.', '« Honoré Gilbert, « Citoyen de Philadelphie. »', '— Oh ! oh ! dit Pitou'])
  // A word divided over two scans is printed once, whole, where the scans are joined.
  const joined = transcludePages(`<pages index="${INDEX}" from=1 to=2 />`, (_index, page) => `<noinclude><pagequality level="4" user="x" /></noinclude>${page === 1 ? 'de Billot, qui avait été {{tiret|distin|gué}}' : '{{tiret2|distin|gué}} par monsieur de Lafayette'}`, 'fr')
  assert.deepEqual(paragraphs(joined), ['de Billot, qui avait été distingué par monsieur de Lafayette'])
  assert.deepEqual(paragraphs('{{tiret2|Saint-|Louis}}, se réfu'), ['Saint-Louis, se réfu'])
})
