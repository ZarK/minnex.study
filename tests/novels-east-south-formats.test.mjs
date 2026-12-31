// How older Project Gutenberg HTML files and Standard Ebooks epigraphs are read: the cases the
// novels of eastern and southern Europe and of the Americas brought, each from an excerpt of the
// real public file, with the lines between the cuts left out and line ends made plain.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseChapteredEdition, parseStandardEbooksWork, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'
import { indexPageOrder, parseWikisourceMainspace, proofreadPageBody, wikiBlocks } from '../server/corpus/formats/wikisource.mjs'
import { decodeEditionText } from '../server/corpus/text-decoding.mjs'
import { WORK as BEN_HUR } from '../server/corpus/works/ben-hur.mjs'

const FIXTURES = new URL('./fixtures/novels-east-south/', import.meta.url)
const fixture = (name) => readFileSync(new URL(name, FIXTURES))
const html = (name) => decodeEditionText(fixture(name), { encoding: 'declared' })
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])
const everyText = (parsed) => parsed.books.flatMap((book) => book.units.map((unit) => unit.text))
const row = (edition, assets) => parseChapteredEdition({ id: 'excerpt', label: 'Excerpt', language: 'und', format: 'gutenberg-html', spinePaths: [], ...edition }, new Map(assets))

test('an older file ends at its own closing line, and the title pages, plate captions and transcriber\'s notes stay out', () => {
  const parsed = parseGutenbergHtml(html('hugh-wynne-excerpt.htm'), {
    divisionLevels: [2],
    leaveOutDivisions: ['FREE QUAKER', 'By S. Weir Mitchell, M.D., LL.D.'],
    leaveOut: /^\{(?:Transcriber’s Note|Illustration):/u,
  })
  assert.deepEqual(outline(parsed), [
    ['preface-to-nineteenth-edition', 'PREFACE TO NINETEENTH EDITION', 1],
    ['c5', 'V', 5],
  ])
  const texts = everyText(parsed)
  assert.equal(texts.at(-1), 'THE END.', 'the book\'s own last line stays, set in a smaller heading')
  assert.equal(texts.at(-2), '“Thank God!”')
  assert.equal(texts.some((text) => /Project Gutenberg|Transcriber|Illustration/u.test(text)), false)
  assert.match(parsed.books[1].units[1].text, /^“Wouldst thou laugh\?” he cried\./u)

  // Without the reviewed paragraphs to leave out, the file's closing line still is not the book's.
  const plain = parseGutenbergHtml(html('hugh-wynne-excerpt.htm'), { divisionLevels: [2] })
  assert.equal(everyText(plain).some((text) => /End of Project Gutenberg/u.test(text)), false)
})

test('a title set again inside the text is left out only where the edition names it', () => {
  const options = { divisionLevels: [2], preformattedVerse: true }
  const kept = parseGutenbergHtml(html('the-pathfinder-excerpt.htm'), options)
  assert.deepEqual(kept.books[0].units.map((unit) => unit.text.slice(0, 20)), ['The plan of this tal', 'THE PATHFINDER.'])
  const left = parseGutenbergHtml(html('the-pathfinder-excerpt.htm'), { ...options, leaveOutDivisions: ['THE PATHFINDER.', 'By James Fenimore Cooper'] })
  assert.deepEqual(outline(left), [['preface', 'PREFACE.', 1], ['c1', 'CHAPTER I.', 2], ['c2', 'CHAPTER II.', 2]])
})

test('the verse a chapter opens with keeps its lines when the file sets it as preformatted text', () => {
  const parsed = parseGutenbergHtml(html('the-pathfinder-excerpt.htm'), { divisionLevels: [2], leaveOutDivisions: ['THE PATHFINDER.'], preformattedVerse: true })
  const [verse, prose] = parsed.books[1].units
  assert.equal(verse.text, 'The turf shall be my fragrant shrine;\nMy temple, Lord! that arch of thine;\nMy censer\'s breath the mountain airs,\nAnd silent thoughts my only prayers.\nMOORE')
  assert.equal(verse.paragraphStyle, 'verse')
  assert.equal(prose.paragraphStyle, undefined)
  assert.match(prose.text, /^The sublimity connected with vastness is familiar to every eye\./u)

  const joined = parseGutenbergHtml(html('the-pathfinder-excerpt.htm'), { divisionLevels: [2] })
  assert.match(joined.books[1].units[0].text, /^The turf shall be my fragrant shrine; My temple, Lord!/u, 'unasked, the lines run on as before')
})

test('books and chapters set in headings of one size nest by what they name', () => {
  const parsed = parseGutenbergHtml(html('midst-the-wild-carpathians-excerpt.htm'), { divisionKindsNest: true, readUntil: 'THE END.' })
  assert.deepEqual(outline(parsed), [
    ['introduction', 'INTRODUCTION.', 3],
    ['b1/c1', 'CHAPTER I. A HUNT IN THE YEAR 1666.', 1],
    ['b1/c2', 'CHAPTER II. THE HOUSE AT EBESFALVA.', 3],
    ['b2/c1', 'CHAPTER I. THE PATROL.', 1],
    ['b2/c2', 'CHAPTER II. SANGE MOARTE.', 4],
  ])
  assert.deepEqual([...parsed.dividers], [['b1', 'BOOK I. BY COMMAND OF THE PADISHAH.'], ['b2', 'BOOK II. THE DEVIL\'S GARDEN.']])
  assert.deepEqual(parsed.books[4].units[0].footnotes, ['Sange moarte. Dead blood (Roumanian).'], 'a note cited in a heading goes with the first paragraph')
  assert.equal(parsed.edition.author, 'Mór Jókai', 'the header is read in the encoding the file declares')
  assert.equal(parsed.edition.translator, 'R. Nisbet Bain')

  // Left as it was, the second book's chapters count on from the first's and the books are lost.
  const flat = parseGutenbergHtml(html('midst-the-wild-carpathians-excerpt.htm'))
  assert.deepEqual(flat.books.map((book) => book.slug), ['introduction', 'c1', 'c2', 'c3', 'c4'])
})

test('an edition is read from one printed line up to another, and a file without them is refused', () => {
  const ended = parseGutenbergHtml(html('midst-the-wild-carpathians-excerpt.htm'), { divisionKindsNest: true, readUntil: 'THE END.' })
  const last = ended.books.at(-1).units
  assert.match(last.at(-1).text, /^But the chronicles say that whenever danger threatens Transylvania/u)
  assert.equal(everyText(ended).some((text) => /HENRIETTA STREET|CHAPMAN|Transcriber|typographical/u.test(text)), false, 'the publisher\'s list and the corrections follow the end')
  const whole = parseGutenbergHtml(html('midst-the-wild-carpathians-excerpt.htm'), { divisionKindsNest: true })
  assert.equal(everyText(whole).some((text) => /CHAPMAN & HALL/u.test(text)), true)

  const tale = parseGutenbergHtml(html('taras-bulba-excerpt.htm'), { readFrom: 'TARAS BULBA', readUntil: 'ST. JOHN’S EVE' })
  assert.deepEqual(outline(tale), [['c1', 'CHAPTER I', 1], ['c12', 'CHAPTER XII', 2]])
  assert.match(tale.books[1].units.at(-1).text, /^Broad is the river Dniester/u)
  const volume = parseGutenbergHtml(html('taras-bulba-excerpt.htm'))
  assert.deepEqual(volume.books.map((book) => book.slug), ['introduction', 'c1', 'c12', 'st-john-s-eve-a-story'], 'the whole file holds a later introduction and the next tale')

  assert.throws(() => parseGutenbergHtml(html('taras-bulba-excerpt.htm'), { readFrom: 'TARAS BULBA', readUntil: 'THE CLOAK' }), /The line “THE CLOAK” the edition reads up to is missing\./u)
  assert.throws(() => parseGutenbergHtml(html('taras-bulba-excerpt.htm'), { readFrom: 'VIY' }), /The line “VIY” the edition reads from is missing\./u)
})

test('the volumes of one edition are read one after the other, each with its own notes', () => {
  const volumes = [html('egri-csillagok-volume-1-excerpt.htm'), html('egri-csillagok-volume-2-excerpt.htm')]
  const parsed = parseGutenbergHtml(volumes, { noteParagraphs: true })
  assert.deepEqual(outline(parsed), [
    ['elso-resz-hol-terem-a-magyar', 'ELSŐ RÉSZ. HOL TEREM A MAGYAR VITÉZ? I.', 2],
    ['harmadik-resz-a-rab-oroszlan-i', 'HARMADIK RÉSZ. A RAB-OROSZLÁN. I.', 4],
    ['negyedik-resz-eger-veszedelme/opening', 'NEGYEDIK RÉSZ. EGER VESZEDELME.', 8],
    ['negyedik-resz-eger-veszedelme/c1', 'I.', 2],
    ['negyedik-resz-eger-veszedelme/c3', 'III.', 2],
    ['negyedik-resz-eger-veszedelme/c4', 'IV.', 4],
  ])
  const everyNote = parsed.books.flatMap((book) => book.units.flatMap((unit) => unit.footnotes ?? []))
  // The excerpt of volume 1 leaves out the paragraph that cites its second note: a note nothing
  // cites is kept, under the last paragraph before the notes.
  assert.equal(everyNote.length, 5)
  assert.match(everyNote[1], /^Ezt a dallamot magam jegyeztem le Stambulban/u)
  const notes = everyNote.filter((_note, index) => index !== 1)
  // Both volumes number their notes from 1: each mark finds the note of its own volume.
  assert.match(notes[0], /^Nehogy valaki azt gondolja, hogy hibásan irom ezt a nevet\..*Tehát nem Mecskey\.$/u)
  assert.equal(notes[1], 'Egy köböl bor 16 pint vagyis félakó.')
  assert.equal(notes[2], 'Ma rác templom.')
  // A note of several paragraphs with verse between them is one note still.
  assert.match(notes[3], /^Szederkényi s más történetirók is Királyszéknek a mai pástot tartják.*Csuda szép helyön Eger vára vagyon.*ez a domb a Királyszéke\.$/u)

  const single = parseGutenbergHtml(volumes[1], { noteParagraphs: true })
  assert.deepEqual(single.books.map((book) => book.slug), ['negyedik-resz-eger-veszedelme/opening', 'negyedik-resz-eger-veszedelme/c1', 'negyedik-resz-eger-veszedelme/c3', 'negyedik-resz-eger-veszedelme/c4'])
})

test('a file that sets all its notes in one block gives each mark its own note', () => {
  const read = (options) => parseGutenbergHtml(html('egri-csillagok-volume-2-excerpt.htm'), options).books.flatMap((book) => book.units.flatMap((unit) => unit.footnotes ?? []))
  assert.deepEqual(read({ noteParagraphs: true }).slice(0, 2), ['Egy köböl bor 16 pint vagyis félakó.', 'Ma rác templom.'])
  const unasked = read({})
  assert.equal(new Set(unasked).size, 1, 'unasked, the block is one note as before')
  assert.match(unasked[0], /^Egy köböl bor 16 pint vagyis félakó\. Ma rác templom\. Szederkényi/u)
})

test('an edition row carries these choices to the reader', () => {
  const volumes = row({ textAssetIds: ['volume-1', 'volume-2'], assetIds: ['volume-1', 'volume-2'], noteParagraphs: true },
    [['volume-1', fixture('egri-csillagok-volume-1-excerpt.htm')], ['volume-2', fixture('egri-csillagok-volume-2-excerpt.htm')]])
  assert.equal(volumes.books.length, 6)
  assert.equal(printedDivisionLabels(volumes).get('negyedik-resz-eger-veszedelme/c4'), 'NEGYEDIK RÉSZ. EGER VESZEDELME., IV.')

  const nested = row({ textAssetId: 'text', assetIds: ['text'], encoding: 'declared', divisionKindsNest: true, readUntil: 'THE END.' }, [['text', fixture('midst-the-wild-carpathians-excerpt.htm')]])
  assert.deepEqual(nested.books.map((book) => book.slug), ['introduction', 'b1/c1', 'b1/c2', 'b2/c1', 'b2/c2'])
  assert.equal(printedDivisionLabels(nested).get('b2/c1'), 'BOOK II. THE DEVIL\'S GARDEN., CHAPTER I. THE PATROL.')

  const tale = row({ textAssetId: 'text', assetIds: ['text'], readFrom: 'TARAS BULBA', readUntil: 'ST. JOHN’S EVE' }, [['text', fixture('taras-bulba-excerpt.htm')]])
  assert.deepEqual(tale.books.map((book) => book.slug), ['c1', 'c12'])

  const verse = row({ textAssetId: 'text', assetIds: ['text'], divisionLevels: [2], leaveOutDivisions: ['THE PATHFINDER.'], preformattedVerse: true }, [['text', fixture('the-pathfinder-excerpt.htm')]])
  assert.equal(verse.books[2].units[0].paragraphStyle, 'verse')
  assert.equal(verse.books[2].units[0].text.split('\n').length, 7)

  const trimmed = row({ textAssetId: 'text', assetIds: ['text'], divisionLevels: [2], leaveOutDivisions: ['FREE QUAKER', 'By S. Weir Mitchell, M.D., LL.D.'], leaveOut: /^\{(?:Transcriber’s Note|Illustration):/u }, [['text', fixture('hugh-wynne-excerpt.htm')]])
  assert.equal(trimmed.books.flatMap((book) => book.units).some((unit) => /Transcriber|Illustration/u.test(unit.text)), false)
})

test('Standard Ebooks: the lines a chapter or a book opens with are read where the edition asks', () => {
  const chapter = [{ assetId: 'chapter-1', text: fixture('last-of-the-mohicans-chapter-1.xhtml').toString('utf8') }]
  const read = parseStandardEbooksWork(chapter, { headerText: true, divisionPath: () => 'c1' })
  assert.deepEqual(read.books[0].units.slice(0, 3).map((unit) => [unit.unit, unit.paragraphStyle ?? null, unit.text.slice(0, 44)]), [
    ['1', 'verse', 'Mine ear is open, and my heart prepared: / T'],
    ['2', 'verse', 'Shakespeare'],
    ['3', null, 'It was a feature peculiar to the colonial wa'],
  ])
  assert.equal(read.books[0].units[0].text, 'Mine ear is open, and my heart prepared: / The worst is wordly loss thou canst unfold:⁠— / Say, is my kingdom lost?')
  assert.equal(read.books[0].title, 'Chapter 1')
  const unasked = parseStandardEbooksWork(chapter, { divisionPath: () => 'c1' })
  assert.match(unasked.books[0].units[0].text, /^It was a feature peculiar to the colonial wars/u, 'unasked, the heading strip goes whole as before')
  assert.equal(unasked.books[0].units.length, read.books[0].units.length - 2)

  // Ben-Hur: a book's own page holds nothing but the verse it opens with, and the first book none.
  const edition = BEN_HUR.editions[0]
  const files = ['book-1', 'book-2', 'chapter-2-1'].map((assetId) => ({ assetId, text: fixture(`ben-hur-${assetId}.xhtml`).toString('utf8') }))
  const benHur = parseStandardEbooksWork(files, { headerText: edition.headerText, divisionPath: edition.divisionPath, dividerAssetIds: edition.dividerAssetIds })
  assert.deepEqual(outline(benHur), [['b2/opening', 'Book II', 2], ['b2/c1', 'Chapter 1', 2]])
  assert.deepEqual([...benHur.dividers], [['b1', 'Book I']])
  assert.match(benHur.books[0].units[0].text, /^“There is a fire \/ And motion of the soul which will not dwell \/.*Of aught but rest\.”$/u)
  assert.equal(benHur.books[0].units[1].text, 'Childe Harold')
  assert.throws(() => parseStandardEbooksWork(files, { divisionPath: edition.divisionPath, dividerAssetIds: edition.dividerAssetIds }), /book-2 yields zero reading units\./u, 'unread, the page would be empty and the edition refused')
})

// Polish Wikisource, from pages of Quo vadis (1896) at their pinned revisions. The main page, the
// volume pages and the index are cut to three chapters and their scans; every other file is whole.
const polish = (name) => fixture(`pl-quo-vadis/${name}`).toString('utf8')
const polishScans = new Map([
  ...['057', '058', '059', '060'].map((number) => [`PL Henryk Sienkiewicz-Quo vadis t.1 ${number}.jpeg`, polish(`t1-${number}.txt`)]),
  ...[290, 291, 292, 293, 321, 322, 323].map((number) => [`PL Henryk Sienkiewicz-Quo vadis t.3 ${number}.jpeg`, polish(`t3-${number}.txt`)]),
])
const polishWork = () => ({
  index: polish('main.txt'),
  pages: new Map([
    ['Quo vadis/Tom I', polish('tom-i.txt')],
    ['Quo vadis/Tom I/Rozdział 3', polish('rozdzial-3.txt')],
    ['Quo vadis/Tom III', polish('tom-iii.txt')],
    ['Quo vadis/Tom III/Rozdział 24', polish('rozdzial-24.txt')],
    ['Quo vadis/Tom III/Rozdział 29', polish('rozdzial-29.txt')],
  ]),
  transcluded: (index, page) => (index === 'Quo vadis (Henryk Sienkiewicz)' ? polishScans.get(page) ?? null : null),
  pageOrder: (index) => (index === 'Quo vadis (Henryk Sienkiewicz)' ? indexPageOrder(polish('index.txt')) : null),
})

test('Polish Wikisource: a volume page lists its chapters, and each chapter reads its scans in the order the index lists them', () => {
  const parsed = parseWikisourceMainspace(polishWork(), { wiki: 'pl', title: 'Quo vadis', nestedContents: true })
  assert.deepEqual([...parsed.dividers], [['tom-i', 'TOM I'], ['tom-iii', 'TOM III']])
  assert.deepEqual(outline(parsed), [['tom-i/c3', 'ROZDZIAŁ III.', 21], ['tom-iii/c24', 'ROZDZIAŁ XXIV.', 12], ['tom-iii/c29', 'ROZDZIAŁ XXIX.', 4]])
  const [, first, last] = parsed.books
  // {{tab}} opens a paragraph and a line break ends it; the centred heading is the title, not a paragraph.
  assert.ok(first.units[0].text.startsWith('Czterech Bityńczyków niosło ostrożnie Lygię do domu Petroniusza'))
  assert.equal(first.units[3].text, 'A Viniciusz odrzekł:')
  assert.equal(first.units[4].text, '— Uwielbione niech będzie imię Jego!...')
  // A sentence runs on over the page turn, and a word divided there is one word.
  assert.ok(first.units[0].text.includes('że dziewczyna żyje i żyć będzie. Na myśl o tem radość rozpierała mu tak piersi'))
  assert.ok(last.units[2].text.includes('przeznaczał mu kapłanów, jak bóstwu.'))
  assert.equal(last.units[3].text, 'A tymczasem z dołu, na roli, przesiąkłej krwią i łzami, wzrastała cicho, ale coraz potężniej siejba Piotrowa.')
  for (const text of everyText(parsed)) assert.doesNotMatch(text, /[{}<>|]|Kategoria|TekstPD/u)
})

test('Polish Wikisource: scans named by file stop the parse when the index does not order them', () => {
  assert.throws(() => parseWikisourceMainspace({ ...polishWork(), pageOrder: () => null }, { wiki: 'pl', title: 'Quo vadis', nestedContents: true }), /its index page is not pinned/u)
  const scans = new Map(polishScans)
  scans.delete('PL Henryk Sienkiewicz-Quo vadis t.3 322.jpeg')
  assert.throws(() => parseWikisourceMainspace({ ...polishWork(), transcluded: (_index, page) => scans.get(page) ?? null }, { wiki: 'pl', title: 'Quo vadis', nestedContents: true }), /t\.3 322\.jpeg of Quo vadis \(Henryk Sienkiewicz\), which is not pinned/u)
  // The index shows the title page as its picture: a picture is no scan in the order.
  assert.deepEqual(indexPageOrder(polish('index.txt')).slice(0, 2), ['PL Henryk Sienkiewicz-Quo vadis t.1 056.jpeg', 'PL Henryk Sienkiewicz-Quo vadis t.1 057.jpeg'])
})

test('Polish Wikisource: the transcribers\' own notes stay out, verse keeps its lines without the indent marks, and a sentence keeps its exclamation marks', () => {
  const blocks = (name) => wikiBlocks(proofreadPageBody(polish(name)), name, { wiki: 'pl' }).blocks
  // "vestiplica" carries a note Wikisource added: the word stays, the note is no note of the book.
  const glossed = blocks('page-180.txt').find((block) => block.text.includes('vestiplica'))
  assert.ok(glossed.text.includes('najlepsza vestiplica w całem mieście.'))
  assert.equal(glossed.footnotes, undefined)
  const verse = blocks('page-470.txt').find((block) => block.paragraphStyle === 'verse')
  assert.equal(verse.text, 'W zieleń mirtową owinę jasny miecz mój,\nW ślad Harmodiosa i Aristogitona...')
  const shout = blocks('page-113.txt').map((block) => block.text).join('\n')
  assert.match(shout, /!!“/u)
  assert.doesNotMatch(shout, / · /u)
  // What only the scan's page shows ({{tns}}) gives way to the reading the transcription names.
  const turned = wikiBlocks(`${proofreadPageBody(polish('page-450.txt'))} ${proofreadPageBody(polish('page-451.txt'))}`, 'pages', { wiki: 'pl' }).blocks.map((block) => block.text).join('\n')
  assert.ok(turned.includes('w tym wielkim natłoku ludzi będziecie mogli opowiadać waszą prawdę'))
})
