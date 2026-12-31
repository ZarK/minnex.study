// The pipeline that makes text from online scans (scripts/data/produced-text), on a real page:
// page 10 of Kransen (1920) with the National Library of Norway's own OCR layer, a vision
// model's reading of the same page image, and the page as checked word by word against the
// image. See tests/fixtures/produced-text/SOURCE.txt.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { assemblePages, joinDivided, vocabularyOf } from '../scripts/data/produced-text/assemble.mjs'
import { parseAlto, parseHocrPages, rowsOf } from '../scripts/data/produced-text/page-layout.mjs'
import { formatProducedText, parseProducedText, producedTextCounts } from '../scripts/data/produced-text/produced-text.mjs'
import { bestLines, characterErrors, compareReadings, disagreementLines, editDistance, normalLine, settleDisagreement, useConventions, variantAt } from '../scripts/data/produced-text/text-compare.mjs'
import { cleanModelText, transcriptionPrompt } from '../scripts/data/produced-text/vision-reader.mjs'
import { pageNumbers } from '../scripts/data/produced-text/workspace.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/produced-text/${name}`, import.meta.url), 'utf8')
const lines = (name) => fixture(name).split('\n').filter((line) => line.trim())
const altoLines = parseAlto(fixture('kransen-0012.alto.xml'), { width: 1880, height: 2960 })
const readingA = altoLines.map((line) => line.text)
const readingB = lines('kransen-0012.reading-b.txt')
const checked = lines('kransen-0012.checked.txt')

test('the OCR layer of a page is read as printed lines with their place on the page image', () => {
  assert.equal(altoLines.length, 33)
  assert.equal(altoLines[0].text, '10')
  assert.equal(altoLines[3].text, 'Derfor, da de red forbi stenen, nappet Arne i Kri-')
  // The first line of a paragraph starts further right than the lines around it.
  assert.ok(altoLines[3].box[0] - altoLines[4].box[0] > 40)
  // Lines follow each other down the page inside the image.
  for (const [index, line] of altoLines.entries()) {
    assert.ok(line.box[1] + line.box[3] <= 2960)
    if (index > 0) assert.ok(line.box[1] > altoLines[index - 1].box[1])
  }
})

test('hOCR lines carry their words and pixel boxes', () => {
  const html = `<div class="ocr_page" id="page_000000" title="bbox 0 0 100 100"><p class="ocr_par"><span class="ocr_line" id="l1" title="bbox 10 20 90 40; baseline 0 0"><span class="ocrx_word" id="w1" title="bbox 10 20 40 40">Paa</span> <span class="ocrx_word" id="w2" title="bbox 50 20 90 40">den</span></span>\n</p></div>`
  assert.deepEqual(parseHocrPages(html), [[{ text: 'Paa den', box: [10, 20, 80, 20] }]])
})

test('the normal form folds what is not a difference in the text and nothing else', () => {
  assert.equal(normalLine('  chan y dirijen  todos los golpes á su cabeza ; Eduar-'), 'chan y dirijen todos los golpes á su cabeza; Eduar-')
  assert.equal(normalLine('og barskere - naar de saa'), 'og barskere — naar de saa')
  assert.equal(normalLine('-Mui mal hecho,-contestó el edecan'), '—Mui mal hecho,—contestó el edecan')
  assert.equal(normalLine('« Nei, » sa Kristin . . .'), '«Nei,» sa Kristin...')
  assert.equal(normalLine('الســفر'), 'السفر')
  assert.equal(normalLine('قال : «كلا .. » ثم'), normalLine('قال : » كلا ..« ثم'))
  // Letters and accents are never folded.
  assert.notEqual(normalLine('rábia'), normalLine('rabia'))
  assert.notEqual(normalLine('naar'), normalLine('når'))
  assert.notEqual(normalLine('الذى'), normalLine('الذي'))
})

test('two readings of the page disagree exactly where one of them misread', () => {
  const compared = compareReadings(readingA, readingB)
  assert.equal(compared.a.length, 294)
  assert.deepEqual(compared.disagreements.map(({ a, b }) => [a, b]), [
    ["enden.'", 'enden.'],
    ['nåar', 'naar'],
    ['dén', 'den'],
    ['Rostaaen,', 'Rostaanen,'],
    ['bigslet^', 'bigslet,'],
    ['høiere', 'højere'],
    ['tjeldene.', 'fjeldene.'],
    ['åkerlapper.', 'akerlapper.'],
  ])
  // Neighbouring words that differ one for one are separate questions; a divided word is one.
  assert.deepEqual(compareReadings(['smat ind mellem feiden og det'], ['smat ind mellom felden og det']).disagreements.map(({ a, b }) => [a, b]), [['mellem', 'mellom'], ['feiden', 'felden']])
  assert.deepEqual(compareReadings(['sin embargo, sen tia que la'], ['sin embargo, sentia que la']).disagreements.map(({ a, b }) => [a, b]), [['sen tia', 'sentia']])
  // Each disagreement names the printed line it stands on.
  assert.deepEqual(disagreementLines(compared.a, compared.disagreements[3]), [13, 13])
  // Neither reading is right everywhere: the checked page takes six words from B and two from A.
  const truth = compareReadings(readingA, checked).disagreements.map(({ b }) => b)
  assert.deepEqual(truth, ['enden.', 'naar', 'den', 'bigslet,', 'fjeldene.', 'akerlapper.'])
})

test('a third reading of the disputed line settles a disagreement, and an unclear one settles nothing', () => {
  const compared = compareReadings(readingA, readingB)
  const disagreement = compared.disagreements[3]
  const [line] = disagreementLines(compared.a, disagreement)
  const lineTokens = compared.a.map((token, index) => ({ ...token, index })).filter((token) => token.line === line)
  const words = lineTokens.map((token) => token.text)
  const start = disagreement.aStart - lineTokens[0].index
  const end = disagreement.aEnd - lineTokens[0].index
  // The crop shows slivers of the lines above and below; the reader wrote them as lines of their own.
  const third = bestLines(['der var morkt og stygt', 'koldt. De red over kloppen over Rostaaen, og snart', 'saa de broen'], words, 1)
  assert.equal(variantAt(words, start, end, third), 'Rostaaen,')
  // A reading that lost the word before the disputed one cannot place it.
  assert.equal(variantAt(words, start, end, 'koldt. De red over kloppen Rostaaen, og snart'.split(' ')), null)
  // A run at the end of the line is bounded by the end of the reading.
  assert.equal(variantAt(['mellem', 'de', 'smaa', 'åkerlapper.', 'Det'], 4, 5, ['mellem', 'de', 'smaa', 'åkerlapper.', 'Det']), 'Det')
  assert.equal(variantAt(['a', 'b'], 1, 1, ['a', 'x', 'b']), 'x')
  // A neighbouring word the third reading spells another way does not hide the disputed one.
  assert.equal(variantAt('«Faa hende ut, Gyrd. Skammelig er det'.split(' '), 3, 4, '«Faa hende ut, Gyrd. Skamkelig er det'.split(' ')), 'Gyrd.')
  assert.equal(variantAt('mellem feiden og det uldne'.split(' '), 0, 1, 'mellem felden og det uldne'.split(' ')), 'mellem')
  assert.equal(variantAt('mellem feiden og det uldne'.split(' '), 1, 2, 'mellom felden og det uldne'.split(' ')), 'felden')
})

test('a disagreement is settled only when two further readers print the same words', () => {
  const dispute = { a: 'dén', b: 'den', lineWords: 'dén isgrøn med hvitt skum'.split(' '), runStart: 0, runEnd: 1 }
  assert.deepEqual(settleDisagreement(dispute, 'den', 'den'), { chosen: 'b', text: 'den' })
  assert.equal(settleDisagreement(dispute, 'dén', 'den'), null)
  assert.equal(settleDisagreement(dispute, null, null), null)
  assert.deepEqual(settleDisagreement({ ...dispute, a: 'cs', b: 'os' }, 'es', 'es'), { chosen: 'other', text: 'es' })
  // Amalia, page 121: the hyphen of "es-tudiando" was read as a full stop by both crop readers.
  const lineEnd = { a: 'cs.', b: 'es-', lineWords: 'la vida, cs.'.split(' '), runStart: 2, runEnd: 3 }
  assert.equal(settleDisagreement(lineEnd, 'es.', 'es.'), null)
  assert.deepEqual(settleDisagreement(lineEnd, 'es-', 'es-'), { chosen: 'b', text: 'es-' })
  assert.deepEqual(settleDisagreement({ ...lineEnd, lineWords: 'la vida, cs. Y'.split(' ') }, 'es.', 'es.'), { chosen: 'other', text: 'es.' })
})

test('character errors are counted against the checked page', () => {
  assert.equal(editDistance('naar', 'nåar'), 1)
  assert.equal(editDistance('', 'abc'), 3)
  const a = characterErrors(readingA, checked)
  const b = characterErrors(readingB, checked)
  assert.deepEqual(a, { errors: 6, characters: 1578, errorsWithoutSpaces: 6 })
  assert.equal(b.errors, 2)
  assert.deepEqual(characterErrors(checked, checked), { errors: 0, characters: 1578, errorsWithoutSpaces: 0 })
})

test('page texts become paragraphs: the page number goes, divided words are joined, the spelling stays', () => {
  const page = { id: 'nb-0012', width: 1880, lines: checked.map((text, index) => ({ text, box: altoLines[index].box })) }
  const { divisions, report } = assemblePages([page], { pageHeaders: ['^\\d{1,3}$'] })
  assert.equal(divisions.length, 1)
  const paragraphs = divisions[0].blocks.map((block) => block.text)
  assert.equal(paragraphs.length, 6)
  assert.equal(paragraphs[0], 'men han gav Arne de værste hug, gutten nogentid hadde faat.')
  assert.ok(paragraphs[1].startsWith('Derfor, da de red forbi stenen, nappet Arne i Kristins ærme. Si noget turde han ikke'))
  assert.ok(paragraphs[2].startsWith('Veien tok ind i tæt skog.'))
  assert.ok(paragraphs[3].startsWith('Paa den anden side elven bar en ridesti steilt op i høiden,'))
  assert.ok(paragraphs[5].endsWith('To mænd kom springende nedover mellem de smaa akerlapper. Det'))
  assert.deepEqual(report.removedHeaders, { 10: 1 })
  // "Kristins" is printed nowhere else on this page, so the join is listed for a look.
  assert.deepEqual(report.unattestedJoins, ['Kri-stins'])
})

test('a word divided at a line end keeps its hyphen only when the book prints it so', () => {
  const vocabulary = vocabularyOf([{ lines: [{ text: 'en nord-norsk mand og Kristins ærme' }] }])
  const report = { unattestedJoins: [] }
  assert.equal(joinDivided('nappet Arne i Kri-', 'stins ærme', vocabulary, report), 'nappet Arne i Kristins ærme')
  assert.equal(joinDivided('en nord-', 'norsk kvinde', vocabulary, report), 'en nord-norsk kvinde')
  assert.equal(joinDivided('en umaade-', 'lig travlhet', vocabulary, report), 'en umaadelig travlhet')
  assert.deepEqual(report.unattestedJoins, ['umaade-lig'])
})

test('headings, footnotes and right-to-left pages are placed', () => {
  const box = (left, top, width = 1000) => [left, top, width, 40]
  const pages = [
    { id: 'p1', width: 1400, lines: [
      { text: 'FØRSTE DEL', box: box(500, 100, 300) },
      { text: 'I', box: box(640, 200, 20) },
      { text: 'Første linje av kapitlet som ender med et ord*) og gaar vi-', box: box(200, 300) },
      { text: '*) En note som staar nederst paa siden.', box: box(200, 900) },
      { text: '12', box: box(650, 1000, 40) },
    ] },
    { id: 'p2', width: 1400, lines: [
      { text: 'dere paa neste side.', box: box(200, 100) },
      { text: 'Et nyt avsnit.', box: box(260, 160) },
    ] },
  ]
  const { divisions, report } = assemblePages(pages, { pageHeaders: ['^\\d+$'], headings: [{ level: 1, pattern: '^[A-ZÆØÅ]+ DEL$' }, { level: 2, pattern: '^[IVXL]+$' }], footnoteStart: '^(\\*\\))\\s' })
  assert.deepEqual(divisions.map((division) => [division.level, division.title]), [[1, 'FØRSTE DEL'], [2, 'I']])
  assert.deepEqual(divisions[1].blocks, [
    { kind: 'paragraph', text: 'Første linje av kapitlet som ender med et ord[^1] og gaar videre paa neste side.' },
    { kind: 'footnote', id: '1', text: 'En note som staar nederst paa siden.' },
    { kind: 'paragraph', text: 'Et nyt avsnit.' },
  ])
  assert.equal(report.headings.length, 2)
  const twoLines = assemblePages([{ id: 'p', width: 1400, lines: [{ text: 'III', box: box(640, 100, 40) }, { text: 'LAVRANS BJØRGULFSØN', box: box(300, 200, 700) }, { text: 'Kristin kom hjem.', box: box(200, 400) }] }], { headings: [{ level: 1, pattern: '^[IVX]+$' }, { level: 1, pattern: '^[A-ZÆØÅ ]{6,}$', continues: true }] })
  assert.deepEqual(twoLines.divisions.map((division) => division.title), ['III LAVRANS BJØRGULFSØN'])
  // A part title on a page of its own and a chapter heading are both printed "I".
  const parts = assemblePages([
    { id: 't', width: 1400, lines: [{ text: 'I', box: box(640, 900, 40) }, { text: 'FRÆNDSØMD —', box: box(400, 1000, 500) }] },
    { id: 'c', width: 1400, lines: [{ text: 'I', box: box(640, 100, 40) }, { text: 'Det andet aaret', box: box(200, 300) }, { text: 'vilde husfruen', box: box(160, 350) }, { text: 'ligge paa sæteren.', box: box(160, 400) }] },
  ], { headings: [{ level: 1, pattern: '^[IVX]+$', pageLinesAtMost: 3 }, { level: 1, pattern: '^[A-ZÆØÅ]{5,}( —)?$', continues: true, pageLinesAtMost: 3 }, { level: 2, pattern: '^[IVX]+$' }] })
  assert.deepEqual(parts.divisions.map((division) => [division.level, division.title]), [[1, 'I FRÆNDSØMD —'], [2, 'I']])
  assert.deepEqual(report.footnotesWithoutMark, [])
  const parsed = parseProducedText(formatProducedText([['Title', 'Prøve'], ['Language', 'nob']], divisions))
  assert.deepEqual(parsed.divisions.map((division) => division.title), ['FØRSTE DEL', 'I'])

  // Right to left: a paragraph's first line starts further left than the right edge of the others.
  const rtl = assemblePages([{ id: 'r1', width: 2450, lines: [
    { text: 'ذلك الخائن الذى ألقى بذور الشقاق', box: [196, 385, 1960, 100] },
    { text: 'ليس أطهر من قلبيهما', box: [196, 517, 1960, 100] },
    { text: 'فقال سليم', box: [196, 651, 1860, 100] },
    { text: 'حبائله', box: [196, 786, 1960, 100] },
  ] }], { rightToLeft: true })
  assert.deepEqual(rtl.divisions[0].blocks.map((block) => block.text), ['ذلك الخائن الذى ألقى بذور الشقاق ليس أطهر من قلبيهما', 'فقال سليم حبائله'])
})

test('a produced text is read back as it was written, and a broken one is refused', () => {
  const divisions = [
    { level: 1, title: 'JØRUNDGAARD', blocks: [] },
    { level: 2, title: '1', blocks: [
      { kind: 'paragraph', text: 'Ved skiftet efter Ivar Unge Gjesling paa Sundbu i aaret 1306.[^1]' },
      { kind: 'footnote', id: '1', text: 'En note.' },
      { kind: 'verse', lines: ['Første verselinje,', 'anden verselinje.'] },
      { kind: 'paragraph', text: '# et avsnit som begynder med et tegn' },
    ] },
  ]
  const text = formatProducedText([['Title', 'Kransen'], ['Author', 'Sigrid Undset'], ['Language', 'nob'], ['Source', 'https://example.org/scan']], divisions)
  // The file starts with a UTF-8 byte order mark, so a browser shows æ, ø and å right; the reader skips it.
  assert.ok(text.startsWith('\uFEFFMemex produced text 1\nTitle: Kransen\n'))
  assert.deepEqual([...Buffer.from(text, 'utf8').subarray(0, 3)], [0xef, 0xbb, 0xbf])
  const parsed = parseProducedText(text)
  assert.equal(parsed.header.Author, 'Sigrid Undset')
  assert.deepEqual(parsed.divisions, divisions)
  assert.deepEqual(producedTextCounts(parsed), { divisions: { 1: 1, 2: 1 }, paragraphs: 2, words: 25 })
  assert.throws(() => parseProducedText('Kransen\n'), /starts with the line/u)
  assert.throws(() => parseProducedText('Memex produced text 1\nTitle: x\n\nEn linje\nto linjer\n'), /a paragraph is one line/u)
  assert.throws(() => parseProducedText('Memex produced text 1\nTitle: x\n\nTekst[^2]\n'), /Footnote 2 is cited but not given/u)
  assert.throws(() => parseProducedText('Memex produced text 1\nTitle: x\n\n[^2]: Note\n'), /given but not cited/u)
})

test('the vision reader is asked for the page as printed and its answer is taken as plain text', () => {
  const prompt = transcriptionPrompt('nob')
  assert.match(prompt, /exactly as printed/u)
  assert.match(prompt, /do not correct, modernise/u)
  assert.equal(cleanModelText('```text\nmen han gav\nfaat.\n```'), 'men han gav\nfaat.')
  assert.deepEqual(pageNumbers('12,13,60-62'), [12, 13, 60, 61, 62])
  assert.throws(() => pageNumbers('12,x'), /not a page number/u)
})

test('pieces of one printed row are one line, and lines stand in their order on the page', () => {
  // Page 161 of Kransen (National Library scan): the OCR layer gives the ends of two prose lines as pieces of their own.
  const lines = rowsOf([
    { text: 'Kjender I Ivar herr Jonsøn?', box: [594, 512, 683, 44] },
    { text: 'Gigemændene kunde ikke tonen, de klunket', box: [211, 641, 1129, 55] },
    { text: 'strengene, og dansken sang alene — han hadde', box: [151, 713, 1192, 55] },
    { text: 'ker, sterk stemme.', box: [153, 784, 458, 49] },
    { text: 'litt', box: [1371, 642, 63, 39] },
    { text: 'paa', box: [1467, 655, 85, 41] },
    { text: 'vak-', box: [1444, 713, 109, 39] },
    { text: 'en', box: [1370, 726, 47, 27] },
  ])
  assert.deepEqual(lines.map((line) => line.text), ['Kjender I Ivar herr Jonsøn?', 'Gigemændene kunde ikke tonen, de klunket litt paa', 'strengene, og dansken sang alene — han hadde en vak-', 'ker, sterk stemme.'])
  assert.deepEqual(lines[1].box, [211, 641, 1341, 55])
})

test('lines named as verse stay lines, in stanzas, with the lines set further in kept so', () => {
  const page = {
    id: 'p-0001',
    width: 1900,
    lines: [
      { text: 'sang:', box: [150, 100, 130, 44] },
      { text: 'Mindes I, danske dronningen,', box: [395, 213, 671, 44] },
      { text: 'den sommers tid', box: [498, 273, 370, 33] },
      { text: 'I førtes ut av Sverige', box: [398, 506, 480, 44] },
      { text: 'Gigerne sang med igjen.', box: [214, 620, 1014, 60] },
    ],
  }
  const { divisions } = assemblePages([page], { verseLines: { 'p-0001': [[2, 4]] } })
  assert.deepEqual(divisions[0].blocks, [
    { kind: 'paragraph', text: 'sang:' },
    { kind: 'verse', lines: ['Mindes I, danske dronningen,', '  den sommers tid'] },
    { kind: 'verse', lines: ['I førtes ut av Sverige'] },
    { kind: 'paragraph', text: 'Gigerne sang med igjen.' },
  ])
})

test('a work whose print sets dashes close and closes quotations with the low mark is compared that way', () => {
  assert.equal(normalLine('"Goi — me dijo: — sé que á tu tierra te'), '"Goi — me dijo: — sé que á tu tierra te')
  useConventions({ closedDashes: true, lowClosingQuote: true })
  try {
    assert.equal(normalLine('"Goi — me dijo: — sé que á tu tierra te'), '"Goi—me dijo:—sé que á tu tierra te')
    assert.equal(normalLine('— ¿Sabes ya que iré á España?— dije, sor-'), '—¿Sabes ya que iré á España?—dije, sor-')
    assert.equal(normalLine('del Maroco, no sus mujeres.,,'), 'del Maroco, no sus mujeres."')
    assert.equal(normalLine('•como no sea en sueños. „'), '•como no sea en sueños."')
    assert.equal(normalLine('men de malinidades!...„ Estos sacrosantos'), 'men de malinidades!..." Estos sacrosantos')
    assert.equal(normalLine('alternadas sin espacio de has-'), 'alternadas sin espacio de has-')
  } finally {
    useConventions({})
  }
  assert.equal(normalLine('no sus mujeres.,,'), 'no sus mujeres.,,')
})
