// The edition formats a Work can come in: Gutenberg HTML, EPUB, Perseus TEI, Wikisource in any
// language and Project Runeberg. Each is read from excerpts of real public files, through the same
// parser reading and the validator use, with the divisions the source itself prints.

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

import { CATALOG_UPDATE_FORMAT, applyCatalogUpdate, isCatalogUpdate, isLinkHost } from '../server/catalog-updates.mjs'
import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'
import { chapteredDivisionDigest, parseChapteredEdition, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { chineseNumber, nameSegment, readHeading } from '../server/corpus/division-detection.mjs'
import { parseEpub } from '../server/corpus/formats/epub.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'
import { parsePerseusTei } from '../server/corpus/formats/perseus-tei.mjs'
import { parseRuneberg, runebergContents, runebergProofread } from '../server/corpus/formats/runeberg.mjs'
import { assertWikiPageProofread, expandWikiTemplates, parseWikisourceMainspace, parseWikisourcePageRun, proofreadPageBody, subpageContents, transcludePages, wikiBlocks, wikiPageQuality } from '../server/corpus/formats/wikisource.mjs'
import { decodeEditionText, decodeEntities, declaredEncoding } from '../server/corpus/text-decoding.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'
import { editionTextLanguage } from '../src/domain/text-direction.ts'

const FIXTURES = new URL('./fixtures/prose-formats/', import.meta.url)
const fixture = (name) => readFileSync(new URL(name, FIXTURES))
const text = (name) => fixture(name).toString('utf8')
const wikisource = (name) => text(`wikisource/${name}`)
const runebergPages = () => new Map(readdirSync(new URL('runeberg/', FIXTURES)).filter((name) => /^\d{4}\.html$/u.test(name)).map((name) => [name.slice(0, 4), text(`runeberg/${name}`)]))
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])
const words = (parsed) => parsed.books.reduce((total, book) => total + book.units.reduce((sum, unit) => sum + unit.text.split(/\s+/u).filter(Boolean).length, 0), 0)

test('every named character reference decodes, and so do the old ones without a semicolon', () => {
  assert.equal(decodeEntities('&hellip;&ccedil;&copy 1905 &#150;&#x2014;&NotNestedGreaterGreater;&amp;amp;&eacute&nosuch;'), '…ç© 1905 –—⪢̸&amp;é&nosuch;')
  assert.equal(decodeEntities('&AElig;thelred &mdash; &frac12; &Omega;'), 'Æthelred — ½ Ω')
})

test('a file says what it is encoded in, and damage is counted against what the review allows', () => {
  assert.equal(declaredEncoding(Buffer.from('Title: X\r\nCharacter set encoding: ISO-8859-1\r\n')), 'windows-1252')
  assert.equal(declaredEncoding(Buffer.from('<meta charset="windows-1252">')), 'windows-1252')
  assert.equal(declaredEncoding(Buffer.from('<?xml version="1.0" encoding="UTF-8"?>')), 'utf-8')
  assert.equal(declaredEncoding(Buffer.from([0xef, 0xbb, 0xbf, 0x41])), 'utf-8')
  assert.equal(decodeEditionText(Buffer.from([0x4e, 0xe6, 0x72]), { encoding: 'latin1' }), 'Nær')
  assert.throws(() => decodeEditionText(Buffer.from([0x4e, 0xe6, 0x72])), /1 byte sequence cannot be read as utf-8; the reviewed edition allows 0/u)
  assert.equal(decodeEditionText(Buffer.from([0x4e, 0xe6, 0x72]), { damagedCharacters: 1 }), 'N�r')
  assert.equal(decodeEditionText(Buffer.from([0xef, 0xbb, 0xbf, 0x41])), 'A', 'the byte order mark is no text')
})

test('printed headings are read in many languages and scripts', () => {
  const read = (title) => { const { kind, number } = readHeading(title); return [kind, number] }
  assert.deepEqual(read('CHAPTER IV'), ['c', 4])
  assert.deepEqual(read('Capítulo XII'), ['c', 12])
  assert.deepEqual(read('第十二回'), ['c', 12])
  assert.deepEqual(read('LIVRE PREMIER'), ['b', 1])
  assert.deepEqual(read('Kapitel 3'), ['c', 3])
  assert.deepEqual(read('Глава 5'), ['c', 5])
  assert.deepEqual(read('BOOK II'), ['b', 2])
  assert.deepEqual(read('PART I'), ['p', 1])
  assert.deepEqual(read('Fortale'), [null, null])
  assert.equal(chineseNumber('一百'), 100)
  assert.equal(chineseNumber('二十三'), 23)
  assert.equal(nameSegment('Tillæg. Ekspeditionens videnskabelige udbytte — samt lidt om Grønlands geologiske historie og istidernes aarsager'), 'tillaeg-ekspeditionens-videnskabelige-udbytte')
})

test('Gutenberg HTML: the book divides where its own headings do, with its notes in place', () => {
  const parsed = parseGutenbergHtml(text('early-lives-of-charlemagne-excerpt.htm'))
  assert.deepEqual(outline(parsed), [
    ['introduction', 'INTRODUCTION', 20],
    ['life-of-charlemagne-by-eginhard/prologue-of-walafrid', 'THE PROLOGUE OF WALAFRID', 6],
    ['life-of-charlemagne-by-eginhard/life-of-the-emperor-charles-written', 'THE LIFE OF THE EMPEROR CHARLES WRITTEN BY EGINHARD', 10],
  ])
  assert.deepEqual([...parsed.dividers], [['life-of-charlemagne-by-eginhard', 'THE LIFE OF CHARLEMAGNE BY EGINHARD']])
  assert.equal(parsed.edition.title, 'Early Lives of Charlemagne')
  assert.equal(parsed.edition.language, 'en')
  // The contents page is a list of links, so it is no chapter; the notes join their paragraphs.
  assert.ok(!parsed.books.some((book) => /contents/iu.test(book.title)))
  const notes = parsed.books.flatMap((book) => book.units.flatMap((unit) => unit.footnotes ?? []))
  assert.equal(notes.length, 14)
  const strabo = parsed.books[1].units.find((unit) => unit.text.startsWith('I, Strabo, have inserted'))
  assert.ok(strabo.footnotes?.length === 1 && !/^\[?\d+\]/u.test(strabo.footnotes[0]), 'the note keeps its words without its printed number')
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => /Project Gutenberg/u.test(unit.text)), 'the licence is no part of the book')
  assert.equal(words(parsed), 5741)
})

test('EPUB: the navigation document names the divisions, and the licence pages stay out', () => {
  const parsed = parseEpub(fixture('bird-ladys-life-excerpt.epub'))
  assert.deepEqual(outline(parsed), [['c1', 'Letter I', 24], ['c2', 'Letter II', 8]])
  assert.equal(parsed.books[0].units[0].text.slice(0, 40), 'Lake Tahoe—Morning in San Francisco—Dust')
  assert.equal(parsed.edition.title, 'A Lady\'s Life in the Rocky Mountains')
  assert.equal(parsed.edition.author, 'Isabella L. Bird')
  // The printed contents (linked headings) and the title-page credit are not chapters.
  assert.ok(!parsed.books.some((book) => /contents|introduction/iu.test(book.title)))
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => /PROJECT GUTENBERG/iu.test(unit.text)))
})

test('Perseus TEI: chapters and sections come from the text\'s own divisions', () => {
  const parsed = parsePerseusTei(text('germania-excerpt.xml'))
  assert.deepEqual(outline(parsed), [['c1', 'Chapter 1', 3], ['c2', 'Chapter 2', 5], ['c3', 'Chapter 3', 4]])
  assert.equal(parsed.books[0].units[0].text.slice(0, 40), 'Germania omnis a Gallis Raetisque et Pan')
  assert.deepEqual([parsed.edition.title, parsed.edition.author, parsed.edition.editor, parsed.edition.language], ['Germania', 'Cornelius Tacitus', 'Henry Furneaux', 'lat'])
})

test('Wikisource main namespace: the main page lists the chapters, in Spanish and in Arabic', () => {
  const spanish = parseWikisourceMainspace({
    index: wikisource('es-montes-de-oca.txt'),
    pages: new Map([['Montes de Oca/1', wikisource('es-montes-de-oca-1.txt')], ['Montes de Oca/2', wikisource('es-montes-de-oca-2.txt')]]),
  }, { wiki: 'es', title: 'Montes de Oca' })
  assert.deepEqual(outline(spanish), [['c1', 'Capítulo I', 21], ['c2', 'Capítulo II', 28]])
  assert.ok(spanish.books[0].units[0].text.startsWith('En los cuarenta andaba el siglo cuando se inauguró'))

  const arabic = parseWikisourceMainspace({
    index: wikisource('ar-kalila-wa-dimna.txt'),
    pages: new Map([['كليلة ودمنة/الناسك وابن عرس', wikisource('ar-kalila-wa-dimna-10.txt')], ['كليلة ودمنة/باب الناسك والضيف', wikisource('ar-kalila-wa-dimna-16.txt')]]),
  }, { wiki: 'ar', title: 'كليلة ودمنة' })
  assert.deepEqual(outline(arabic), [['c1', 'الناسك وابن عرس', 1], ['c2', 'باب الناسك والضيف', 1]])
  assert.ok(arabic.books[0].units[0].text.startsWith('قال دبشليم الملك لبيدبا الفيلسوف'))
})

test('the header box links the next chapter, which is navigation and no part of the contents', () => {
  const contents = subpageContents(wikisource('ar-kalila-wa-dimna.txt'), 'كليلة ودمنة', 'ar')
  assert.deepEqual(contents.map((entry) => entry.target), ['كليلة ودمنة/الناسك وابن عرس', 'كليلة ودمنة/باب الناسك والضيف'])
  // A page whose headings link nowhere is one text divided by those headings.
  assert.deepEqual(subpageContents(wikisource('la-de-bello-gallico-liber-1.txt'), 'Commentarii de bello Gallico/Liber I', 'la'), [])
})

test('Wikisource in Latin: a page divided by its numbered headings', () => {
  const parsed = parseWikisourceMainspace({ index: wikisource('la-de-bello-gallico-liber-1.txt'), pages: new Map() }, { wiki: 'la', title: 'Commentarii de bello Gallico/Liber I' })
  assert.equal(parsed.books.length, 54)
  assert.deepEqual(outline(parsed).slice(0, 2), [['c1', '1', 1], ['c2', '2', 1]])
  assert.ok(parsed.books[0].units[0].text.startsWith('Gallia est omnis dīvīsa in partēs trēs'))
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => /INDEX|Liber II/u.test(unit.text)), 'the index of links and the navigation box are no text')
})

test('Wikisource proofread pages in Italian, German and French keep their text through the templates', () => {
  const italian = wikiBlocks(proofreadPageBody(wikisource('it-promessi-sposi-page-15.txt')), 'it 15', { wiki: 'it' }).blocks.map((block) => block.text)
  assert.deepEqual(italian.slice(0, 2), ['I PROMESSI SPOSI.', 'CAPITOLO PRIMO.'])
  assert.ok(italian[2].startsWith('Quel ramo del lago di Como, che volge a mezzogiorno'), 'the drop capital and the section mark keep the opening word whole')

  const german = expandWikiTemplates(wikisource('de-schimmelreiter-page-5.txt'), 'de 5', { wiki: 'de' })
  assert.equal(german.headers[0].name, 'seitenstatus2')
  assert.ok(proofreadPageBody(wikisource('de-schimmelreiter-page-5.txt')).startsWith('Was ich zu berichten beabsichtige'))

  const pages = { 13: wikisource('fr-trois-mousquetaires-page-13.txt'), 14: wikisource('fr-trois-mousquetaires-page-14.txt') }
  const joined = transcludePages('<pages index="Dumas - Les Trois Mousquetaires - 1849.pdf" from=13 to=14 />', (index, page) => (index === 'Dumas - Les Trois Mousquetaires - 1849.pdf' ? pages[page] ?? null : null), 'fr')
  const french = wikiBlocks(joined, 'fr', { wiki: 'fr' }).blocks
  assert.ok(french[0].text.startsWith('Paris, vous vous en repentiriez tout de suite'))
  assert.ok(french.length > 40)
  assert.ok(french.every((block) => !/pagequality|noinclude/u.test(block.text)))
  assert.throws(() => transcludePages('<pages index="Dumas - Les Trois Mousquetaires - 1849.pdf" from=13 to=15 />', (index, page) => pages[page] ?? null, 'fr'), /transcludes page 15 .* which is not pinned/u)
  // The French main page names its scan and its categories: no text and no unreviewed template.
  assert.doesNotThrow(() => expandWikiTemplates(wikisource('fr-trois-mousquetaires.txt'), 'fr', { wiki: 'fr' }))
})

test('a transcluded or run Wikisource page is read only when it is proofread', () => {
  const index = 'Dumas - Les Trois Mousquetaires - 1849.pdf'
  const proofread = wikisource('fr-trois-mousquetaires-page-13.txt')
  assert.equal(wikiPageQuality(proofread), 4)
  // The same page as Wikisource holds it before anyone proofreads it: raw OCR, level 1.
  const raw = proofread.replace(/pagequality level="4"/u, 'pagequality level="1"')
  const problematic = proofread.replace(/pagequality level="4"/u, 'pagequality level="2"')
  const unmarked = proofread.replace(/<pagequality[^>]*\/>/u, '')
  const tag = `<pages index="${index}" from=13 to=13 />`
  assert.ok(transcludePages(tag, () => proofread, 'fr').includes('Paris, vous vous en repentiriez'))
  assert.throws(() => transcludePages(tag, () => raw, 'fr'), /Page 13 of Dumas .* has not been proofread/u)
  assert.throws(() => transcludePages(tag, () => problematic, 'fr'), /has not been proofread/u)
  assert.throws(() => transcludePages(tag, () => unmarked, 'fr'), /has no proofreading mark/u)
  assert.throws(() => transcludePages(`{{SeitePR|5|${index}/13}}`, () => raw, 'de'), /has not been proofread/u)
  assert.throws(() => parseWikisourcePageRun(new Map([[13, raw], [14, wikisource('fr-trois-mousquetaires-page-14.txt')]]), { wiki: 'fr', from: 13, to: 14 }), /Page 13 has not been proofread/u)

  // Mhudi's blank page is marked as having no text, and holds none; a page so marked with text is refused.
  const blank = readFileSync(new URL('./fixtures/mhudi/page-179.txt', import.meta.url), 'utf8').replace(/pagequality level="3"/u, 'pagequality level="0"')
  assert.doesNotThrow(() => assertWikiPageProofread('<noinclude><pagequality level="0" user="Koavf" /></noinclude><noinclude></noinclude>', 'Mhudi page 12'))
  assert.throws(() => assertWikiPageProofread(blank, 'Mhudi page 165'), /marked as having no text, yet holds text/u)
})

test('a template outside the reviewed lists stops the parse instead of dropping text', () => {
  assert.throws(() => expandWikiTemplates('Before {{Unknown thing|text}} after', 'page', { wiki: 'es' }), /uses the unreviewed template \{\{Unknown thing\}\}/u)
})

test('Project Runeberg: the contents page gives the divisions and their pages, nested by indent', () => {
  const index = text('runeberg/index.html')
  assert.deepEqual(runebergContents(index).map((entry) => [entry.title.slice(0, 30), entry.depth, entry.pages.length]), [
    ['Fortale', 0, 2],
    ['Tillæg. Ekspeditionens vidensk', 0, 1],
    ['I. Grønlands geologiske histor', 1, 2],
    ['II. Om aarsagerne til istider ', 1, 2],
    ['III. Ekspeditionens videnskabe', 1, 1],
    ['Indlandsisens udbredelse', 1, 3],
    ['Isdækkets form og mægtighed', 1, 5],
  ])
  const pages = runebergPages()
  assert.equal(runebergProofread(pages.get('0013')), true)
  assert.equal(runebergProofread(pages.get('0732')), false)
  pages.delete('0732')

  const parsed = parseRuneberg(index, pages)
  assert.deepEqual(outline(parsed), [
    ['fortale', 'Fortale', 8],
    ['tillaeg-ekspeditionens-videnskabelige-udbytte/c1', 'I. Grønlands geologiske historie', 8],
    ['tillaeg-ekspeditionens-videnskabelige-udbytte/c2', 'II. Om aarsagerne til istider og kliatvekslinger', 6],
    ['tillaeg-ekspeditionens-videnskabelige-udbytte/c3', 'III. Ekspeditionens videnskabelige udbytte', 1],
    ['tillaeg-ekspeditionens-videnskabelige-udbytte/indlandsisens-udbredelse', 'Indlandsisens udbredelse', 5],
    ['tillaeg-ekspeditionens-videnskabelige-udbytte/isdaekkets-form-og-maegtighed', 'Isdækkets form og mægtighed', 21],
  ])
  // A division that starts mid-page starts at its printed title, not at the top of the page.
  assert.ok(parsed.books[3].units[0].text.startsWith('At gaa nærmere ind paa det videnskabelige udbytte'))
  assert.ok(parsed.books[4].units[0].text.startsWith('Ved vor færd er det da endelig uomstødelig bevist'))
  assert.equal(parsed.books[0].units.at(-1).text, 'Fridtjof Nansen.')
  assert.equal(parsed.edition.title, 'Paa ski over Grønland : en skildring af Den norske Grønlands-ekspedition 1888-89')

  const without = parseRuneberg(index, pages, { leaveOutDivisions: ['Indlandsisens udbredelse'] })
  assert.deepEqual(without.books.map((book) => book.slug.split('/').at(-1)), ['fortale', 'c1', 'c2', 'c3', 'isdaekkets-form-og-maegtighed'])
  const missing = new Map(pages)
  missing.delete('0699')
  assert.throws(() => parseRuneberg(index, missing), /Page 0699 is missing/u)
})

test('a reviewed edition row reads each format through the shared parser, with labels from the edition', () => {
  const runebergAssets = new Map([['index', fixture('runeberg/index.html')], ...[...runebergPages()].map(([page, html]) => [`page-${page}`, Buffer.from(html)])])
  runebergAssets.delete('page-0732')
  const cases = [
    [{ format: 'gutenberg-html', textAssetId: 'text', assetIds: ['text'] }, new Map([['text', fixture('early-lives-of-charlemagne-excerpt.htm')]])],
    [{ format: 'epub', textAssetId: 'epub', assetIds: ['epub'] }, new Map([['epub', fixture('bird-ladys-life-excerpt.epub')]])],
    [{ format: 'perseus-tei', textAssetId: 'text', assetIds: ['text'] }, new Map([['text', fixture('germania-excerpt.xml')]])],
    [{
      format: 'wikisource-mainspace', wiki: 'es', title: 'Montes de Oca', assetIds: ['main', 'part-1', 'part-2'],
      pageTitles: [['main', 'Montes de Oca'], ['part-1', 'Montes de Oca/1'], ['part-2', 'Montes de Oca/2']], transcludedPages: [],
    }, new Map([['main', fixture('wikisource/es-montes-de-oca.txt')], ['part-1', fixture('wikisource/es-montes-de-oca-1.txt')], ['part-2', fixture('wikisource/es-montes-de-oca-2.txt')]])],
    [{ format: 'runeberg', indexAssetId: 'index', assetIds: [...runebergAssets.keys()] }, runebergAssets],
  ]
  const digests = new Set()
  for (const [edition, assets] of cases) {
    const parsed = parseChapteredEdition({ id: 'excerpt', label: 'Excerpt', language: 'und', spinePaths: [], ...edition }, assets)
    assert.equal(parsed.printedLabels, true, edition.format)
    const labels = printedDivisionLabels(parsed)
    assert.equal(labels.size, parsed.books.length, edition.format)
    digests.add(chapteredDivisionDigest(parsed))
  }
  assert.equal(digests.size, cases.length)

  const runeberg = parseChapteredEdition({ id: 'excerpt', label: 'Excerpt', language: 'nob', spinePaths: [], ...cases[4][0] }, runebergAssets)
  const labels = printedDivisionLabels(runeberg)
  assert.equal(labels.get('fortale'), 'Fortale')
  assert.equal(labels.get('tillaeg-ekspeditionens-videnskabelige-udbytte/c1'), 'Tillæg. Ekspeditionens videnskabelige udbytte — samt lidt om Grønlands geologiske historie og istidernes aarsager, I. Grønlands geologiske historie')
})

test('the validator pins the division titles, so a renamed division fails before it is read', () => {
  const edition = { id: 'excerpt', label: 'Excerpt', language: 'lat', format: 'perseus-tei', textAssetId: 'text', assetIds: ['text'], spinePaths: ['c1', 'c2', 'c3'] }
  const assets = new Map([['text', fixture('germania-excerpt.xml')]])
  const parsed = parseChapteredEdition(edition, assets)
  const reviewed = { books: 3, firstBook: 'c1', lastBook: 'c3', units: 12, words: words(parsed), footnotes: 0, divisionsSha256: chapteredDivisionDigest(parsed), samples: [['c2', 1, 'Ipsos Germanos indigenas crediderim']] }
  assert.deepEqual(validateChapteredEdition(edition, assets, reviewed), { books: 3, units: 12, words: words(parsed), footnotes: 0 })
  const renamed = Buffer.from(fixture('germania-excerpt.xml').toString('utf8').replace('subtype="chapter" xml:base="urn:cts:latinLit:phi1351.phi002.perseus-lat2" n="2"', 'subtype="chapter" xml:base="urn:cts:latinLit:phi1351.phi002.perseus-lat2" n="2"><head>Origo gentis</head'))
  assert.throws(() => validateChapteredEdition(edition, new Map([['text', renamed]]), reviewed), /division titles are not the reviewed titles/u)
})

test('reading shows the division the edition prints, not a made-up chapter number', () => {
  const works = [{
    id: 'excerpt-work',
    title: 'Paa ski over Grønland',
    authors: ['Fridtjof Nansen'],
    originalLanguage: 'nob',
    editions: [{ id: 'excerpt', label: 'Excerpt', language: 'nob', format: 'runeberg', indexAssetId: 'index', assetIds: [], spinePaths: [] }],
  }]
  const pages = runebergPages()
  pages.delete('0732')
  const assets = [['index', fixture('runeberg/index.html')], ...[...pages].map(([page, html]) => [`page-${page}`, Buffer.from(html)])]
  works[0].editions[0].assetIds = assets.map(([id]) => id)
  const adapter = buildChapteredProseAdapter({ corpusId: 'travels', label: 'Travels', works })
  adapter.parseEdition(assets.map(([assetId, bytes]) => ({ assetId, bytes })), { workId: 'excerpt-work', id: 'excerpt' })
  assert.equal(adapter.describeScope({ work: 'excerpt-work', book: 'fortale' }), 'Fortale')
  assert.equal(adapter.unitDisplayAddress('tillaeg-ekspeditionens-videnskabelige-udbytte/indlandsisens-udbredelse', '2', 'excerpt-work'), 'Tillæg. Ekspeditionens videnskabelige udbytte — samt lidt om Grønlands geologiske historie og istidernes aarsager, Indlandsisens udbredelse, paragraph 2')
})

const galdosRow = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'galdos-trafalgar').editions[0]
const galdosText = () => readFileSync(new URL('./fixtures/galdos/trafalgar-excerpt.txt', import.meta.url))

test('an edition in a language other than English is labelled as it prints its divisions, whatever its format', () => {
  const parsed = parseChapteredEdition(galdosRow, new Map([['text', galdosText()]]))
  assert.deepEqual([...printedDivisionLabels(parsed)], [['c1', 'Capítulo I'], ['c2', 'Capítulo II'], ['c3', 'Capítulo III']])
  const adapter = buildChapteredProseAdapter({ corpusId: 'historical-literature', label: 'Historical literature', works: HISTORICAL_LITERATURE_WORKS })
  const read = adapter.parseEdition([{ assetId: 'text', bytes: galdosText() }], { workId: 'galdos-trafalgar', id: galdosRow.id })
  assert.equal(adapter.readAllUnits(read)[3].displayAddress, 'Capítulo III, paragraph 1')
  assert.equal(adapter.describeScope({ work: 'galdos-trafalgar', book: 'c3', unitStart: '1', unitEnd: '1' }), 'Capítulo III, paragraph 1')
  // An English edition keeps its path labels.
  assert.equal(printedDivisionLabels(parseChapteredEdition({ ...galdosRow, language: 'eng' }, new Map([['text', galdosText()]]))), null)
})

test('a plain text that sets each prose paragraph on one line keeps the lines of its poems', () => {
  // The producer's file of the Romance of the Sui and Tang, which Project Gutenberg does not rebuild.
  const row = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'sui-tang-yanyi').editions[0]
  const parsed = parseChapteredEdition(row, new Map([['text', readFileSync(new URL('./fixtures/sui-tang/excerpt.txt', import.meta.url))]]))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [['c1', '第一回 隋主起兵代陈 晋王树功夺嫡'], ['c2', '第二回 杨广施谗谋易位 独孤逞妒杀宫妃']])
  assert.deepEqual(parsed.books[0].units.slice(0, 2), [
    { unit: '1', text: '诗曰：' },
    { unit: '2', text: '繁华消歇似轻云，不朽还须建大勋。\n壮略欲扶天日坠，雄心岂入弩骀群。\n时危俊杰姑埋迹，运启英雄早致君。\n怪是史书收不尽，故将彩笔谱奇文。', paragraphStyle: 'verse' },
  ])
  assert.equal(parsed.books[0].units[2].paragraphStyle, undefined)
  assert.equal(printedDivisionLabels(parsed).get('c2'), '第二回 杨广施谗谋易位 独孤逞妒杀宫妃')
})

test('each edition of a Work shows its own division labels, read afresh each time the edition is read', () => {
  // Two real editions that share the paths c1 to c3: the Spanish Trafalgar and the Latin Germania.
  const latin = { id: 'latin', label: 'Latin', language: 'lat', format: 'perseus-tei', textAssetId: 'text', assetIds: ['text'], spinePaths: ['c1', 'c2', 'c3'] }
  const works = [{ id: 'parallel', title: 'Parallel', authors: ['Anonymous'], originalLanguage: 'spa', editions: [{ ...galdosRow, id: 'spanish' }, latin] }]
  const adapter = buildChapteredProseAdapter({ corpusId: 'historical-literature', label: 'Historical literature', works })
  const latinRead = adapter.parseEdition([{ assetId: 'text', bytes: fixture('germania-excerpt.xml') }], { workId: 'parallel', id: 'latin' })
  const scope = { work: 'parallel', book: 'c3' }
  assert.equal(adapter.describeScope(scope), 'Chapter 3')
  const spanishRead = adapter.parseEdition([{ assetId: 'text', bytes: galdosText() }], { workId: 'parallel', id: 'spanish' })
  // With no edition at hand the Work's first edition in its table speaks, whichever was read first.
  assert.equal(adapter.describeScope(scope), 'Capítulo III')
  assert.equal(adapter.describeScope(scope, undefined, latinRead), 'Chapter 3')
  assert.equal(adapter.readAllUnits(latinRead)[0].displayAddress, 'Chapter 1, paragraph 1')
  assert.equal(adapter.readAllUnits(spanishRead)[0].displayAddress, 'Capítulo I, paragraph 1')
  assert.equal(adapter.resolveQuery('c3', adapter.buildTocIndex(latinRead)).displayAddress, 'Chapter 3')
  assert.equal(adapter.resolveQuery('c3', adapter.buildTocIndex(spanishRead)).displayAddress, 'Capítulo III')
  // An update that renames a division shows the new name as soon as the edition is read again.
  const renamed = Buffer.from(galdosText().toString('utf8').replace('\n-III-\n', '\n-IV-\n'))
  adapter.parseEdition([{ assetId: 'text', bytes: renamed }], { workId: 'parallel', id: 'spanish' })
  assert.equal(adapter.describeScope(scope), 'Capítulo IV')
})

test('a catalog update may name the new formats and hosts, and only the reviewed edition fields', () => {
  for (const host of ['www.gutenberg.org', 'runeberg.org', 'es.wikisource.org', 'zh.wikisource.org', 'ar.wikisource.org']) assert.equal(isLinkHost(host), true, host)
  for (const host of ['wikisource.org.example.com', 'evil-wikisource.org', 'runeberg.org.example']) assert.equal(isLinkHost(host), false, host)
  const asset = (id, url) => ({ id, name: id, url, bytes: 10, sha256: 'c'.repeat(64) })
  const update = (edition, assets, extra = {}) => ({
    format: CATALOG_UPDATE_FORMAT,
    revision: 1,
    withdrawn: [],
    works: [{
      work: { id: 'kalila-wa-dimna', title: 'Kalila wa Dimna', authors: ['Ibn al-Muqaffa'], originalLanguage: 'arb' },
      edition: { id: 'arabic-wikisource', label: 'Arabic (Wikisource)', language: 'arb', spinePaths: ['c1'], ...edition },
      resource: {
        id: 'kalila-wa-dimna', title: 'Kalila wa Dimna', summary: 'Fables.', sourceName: 'Arabic Wikisource', sourceUrl: 'https://ar.wikisource.org/wiki/x',
        publishedVersion: '2026-12-13', rights: 'Public domain.', attribution: 'Wikisource.', scope: 'One chapter.', category: 'other-books',
        validator: { kind: 'chaptered-prose', books: 1, firstBook: 'c1', lastBook: 'c1', units: 1, words: 1, footnotes: 0, divisionsSha256: 'd'.repeat(64) },
        assets, ...extra,
      },
    }],
  })
  const pages = [asset('main', 'https://ar.wikisource.org/w/index.php?title=x&action=raw&oldid=1')]
  const good = update({ format: 'wikisource-mainspace', wiki: 'ar', title: 'كليلة ودمنة', pageTitles: [['main', 'كليلة ودمنة']], transcludedPages: [] }, pages)
  assert.equal(isCatalogUpdate(good), true)
  assert.equal(isCatalogUpdate(update({ format: 'runeberg', indexAssetId: 'index', unproofreadPages: ['0732'] }, [asset('index', 'https://runeberg.org/paaski/')])), true)
  assert.equal(isCatalogUpdate(update({ format: 'epub', textAssetId: 'epub' }, [asset('epub', 'https://www.gutenberg.org/cache/epub/755/pg755-images-3.epub')])), true)
  assert.equal(isCatalogUpdate(update({ format: 'perseus-tei', textAssetId: 'text' }, [asset('text', 'https://raw.githubusercontent.com/PerseusDL/canonical-latinLit/e48283b7e650503569543be5795dcde836471fd7/data/phi1351/phi002/phi1351.phi002.perseus-lat2.xml')])), true)
  const works = []
  applyCatalogUpdate(update({ format: 'wikisource-mainspace', wiki: 'ar', title: 'x', pageTitles: [['main', 'x']], transcludedPages: [], annotate: 'run()' }, pages), works, [])
  assert.equal('annotate' in works[0].editions[0], false, 'an unnamed edition field never reaches the Work table')
  assert.deepEqual([works[0].editions[0].wiki, works[0].editions[0].pageTitles], ['ar', [['main', 'x']]])
  assert.equal(isCatalogUpdate(update({ format: 'wikisource-mainspace', wiki: 'ar', title: 'x', pageTitles: [['other', 'x']], transcludedPages: [] }, pages)), false, 'a page title names an asset the entry does not pin')
  assert.equal(isCatalogUpdate(update({ format: 'wikisource-mainspace', wiki: 'ar', title: 'x', pageTitles: [['main', 'x']], transcludedPages: [], damagedCharacters: -1 }, pages)), false)
  assert.equal(isCatalogUpdate(update({ format: 'wikisource-mainspace', wiki: 'ar', title: 'x', pageTitles: [['main', 'x']], transcludedPages: [] }, pages, { category: 'no-such-shelf' })), false)
  assert.equal(isCatalogUpdate(update({ format: 'epub', textAssetId: 'epub' }, [asset('epub', 'https://example.org/book.epub')])), false, 'a host outside the reviewed list')
})

test('the reader sets the language and direction of the edition it shows', () => {
  assert.deepEqual(editionTextLanguage('arb'), { lang: 'ar', dir: 'rtl' })
  assert.deepEqual(editionTextLanguage('ara'), { lang: 'ar', dir: 'rtl' })
  assert.deepEqual(editionTextLanguage('pes'), { lang: 'fa', dir: 'rtl' })
  assert.deepEqual(editionTextLanguage('heb'), { lang: 'he', dir: 'rtl' })
  assert.deepEqual(editionTextLanguage('urd'), { lang: 'ur', dir: 'rtl' })
  assert.deepEqual(editionTextLanguage('zho'), { lang: 'zh', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('nob'), { lang: 'nb', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('lat'), { lang: 'la', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage(undefined), { lang: '', dir: 'ltr' })
})
