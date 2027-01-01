// Produced texts as editions: the reader of the "Memex produced text 1" format, the catalog entry
// of Kransen with its pinned text, and the check an install makes of the measured error rate.
// The text is Kransen as Memex made it from the National Library of Norway's scan; every excerpt
// below is a line of that file.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { chapteredDivisionDigest, chapteredProseStructure, parseChapteredEdition, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { parseProducedTextEdition, measuredErrorRate } from '../server/corpus/formats/produced-text.mjs'
import { historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'

const text = readFileSync(new URL('../reviewed-sources/produced-texts/kransen/kransen.txt', import.meta.url), 'utf8')
const excerpt = readFileSync(new URL('./fixtures/produced-text/kransen-excerpt.txt', import.meta.url), 'utf8')
const measurement = JSON.parse(readFileSync(new URL('../reviewed-sources/produced-texts/kransen/measurement.json', import.meta.url), 'utf8'))
const resource = releaseResourceCatalog.find((entry) => entry.id === 'kransen')
const edition = historicalLiteratureEdition('kransen', 'aschehoug-1920-nb-scan')
const assetsOf = (body) => new Map([['text', Buffer.from(body)]])

test('the produced text divides into parts and chapters by its headings, and each chapter keeps its printed title', () => {
  const parsed = parseProducedTextEdition(excerpt)
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [
    ['p1/opening', 'I JØRUNDGAARD'],
    ['p1/c2', 'II.'],
    ['p2/c3', 'III.'],
    ['p2/c4', 'III.'],
    ['p3/c1', 'I.'],
    ['p3/c8', 'VIII.'],
  ])
  assert.deepEqual([...parsed.dividers], [['p1', 'I JØRUNDGAARD'], ['p2', 'II KRANSEN'], ['p3', 'III LAVRANS BJØRGULFSØN']])
  assert.deepEqual(parsed.edition, { title: 'Kransen', author: 'Sigrid Undset', translator: '', language: 'nob', settingPeriod: null })
})

test('the first chapter, printed under the title of the part with no number, opens the part', () => {
  const [opening] = parseProducedTextEdition(excerpt).books
  assert.equal(opening.units.length, 2)
  assert.match(opening.units[0].text, /^Ved skiftet efter Ivar unge Gjesling paa Sundbu i aaret 1306/u)
  assert.match(opening.units[1].text, /^Lavrans var av den slegt som her i landet blev kaldt Lagmandssønnerne\./u)
})

test('two chapters printed with the same numeral are two chapters, in the order of the book', () => {
  const parsed = parseProducedTextEdition(excerpt)
  const [first, second] = parsed.books.filter((book) => book.title === 'III.')
  assert.match(first.units[0].text, /^Bondegildet i Aker var viet til Sankta Margareta/u)
  assert.match(second.units[0].text, /^Den tid han bodde paa Skog hadde Lavrans Bjørgulfsøn lagt gods/u)
  const labels = printedDivisionLabels({ ...parsed, printedLabels: true })
  assert.equal(labels.get('p2/c3'), 'II KRANSEN, III.')
  assert.equal(labels.get('p2/c4'), 'II KRANSEN, III.')
  assert.equal(labels.get('p1/opening'), 'I JØRUNDGAARD')
})

test('lines set in four spaces stay the lines of one verse paragraph', () => {
  const chapter = parseProducedTextEdition(excerpt).books.find((book) => book.slug === 'p2/c3')
  const verse = chapter.units.filter((unit) => unit.paragraphStyle === 'verse')
  assert.equal(verse.length, 1)
  assert.equal(verse[0].text, ['Der gaar dans paa Munkholm', '  paa hviten sand.', 'Der danser Ivar herr Jonsøn', '  ved dronningens haand.', '  Kjender I Ivar herr Jonsøn?'].join('\n'))
})

test('a note goes with the paragraph that cites it and its mark leaves the text', () => {
  const first = excerpt.split('\n').find((line) => line.startsWith('Ved skiftet'))
  const withNote = excerpt.replace(first, `${first}[^1]`).replace('\n# II KRANSEN', `\n[^1]: Sil: the valley of the river Sjoa.\n\n# II KRANSEN`)
  const [opening] = parseProducedTextEdition(withNote).books
  assert.equal(opening.units[0].text, first)
  assert.deepEqual(opening.units[0].footnotes, ['Sil: the valley of the river Sjoa.'])
  assert.equal(opening.units[1].footnotes, undefined)
})

test('lines before the first heading belong to no division and stop the reading', () => {
  const stray = excerpt.replace('\n# I JØRUNDGAARD', '\nA line that stands before every heading.\n\n# I JØRUNDGAARD')
  assert.throws(() => parseProducedTextEdition(stray), /before the first heading/u)
})

test('the whole of Kransen reads as three parts and 23 chapters, every one with text', () => {
  const parsed = parseChapteredEdition(edition, assetsOf(text))
  assert.equal(parsed.books.length, 23)
  assert.equal(parsed.books.filter((book) => book.slug.startsWith('p1/')).length, 7)
  assert.equal(parsed.books.filter((book) => book.slug.startsWith('p2/')).length, 8)
  assert.equal(parsed.books.filter((book) => book.slug.startsWith('p3/')).length, 8)
  assert.ok(parsed.books.every((book) => book.units.length > 10))
  assert.match(parsed.books.at(-1).units.at(-1).text, /^Da hun vilde ta hans haand og kysse den/u)
  assert.equal(parsed.printedLabels, true)
})

test('the catalog pins the produced text, its counts and its measured error rate', () => {
  const parsed = parseChapteredEdition(edition, assetsOf(text))
  const structure = chapteredProseStructure(parsed)
  assert.equal(structure.units, resource.validator.units)
  assert.equal(structure.words, measurement.text.words)
  assert.equal(chapteredDivisionDigest(parsed), resource.validator.divisionsSha256)
  assert.deepEqual(edition.spinePaths, structure.books)
  const namesAsset = resource.assets.find((candidate) => candidate.id === 'names')
  const namesBytes = namesAsset ? readFileSync(new URL(`../${namesAsset.reviewedSource}`, import.meta.url)) : null
  const scope = validateChapteredEdition(edition, assetsOf(text), resource.validator, namesBytes)
  assert.equal(scope.books, 23)
})

test('the text is served from the public release and the copy in the repository answers until it is', () => {
  const asset = resource.assets.find((candidate) => candidate.id === 'text')
  const namesAsset = resource.assets.find((candidate) => candidate.id === 'names')
  assert.ok(asset)
  assert.equal(resource.assets.length, namesAsset ? 2 : 1)
  assert.equal(asset.url, 'https://github.com/minnexapp/study-packs/releases/download/texts-2026-12-15/kransen.txt')
  assert.deepEqual(asset.allowedRedirectHosts, ['objects.githubusercontent.com', 'release-assets.githubusercontent.com', '*.githubusercontent.com'])
  assert.equal(asset.reviewedSource, 'reviewed-sources/produced-texts/kransen/kransen.txt')
  const bytes = readFileSync(new URL(`../${asset.reviewedSource}`, import.meta.url))
  assert.equal(bytes.length, asset.bytes)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256)
  assert.equal(asset.sha256, measurement.text.sha256)
  assert.equal(resource.estimatedDownloadBytes, resource.assets.reduce((sum, candidate) => sum + candidate.bytes, 0))
})

test('the header states the measured error rate as the measurement records it', () => {
  const header = text.split('\n').find((line) => line.startsWith('Character error rate: '))
  assert.equal(header, 'Character error rate: 0 errors in 20361 characters on 14 pages checked word by word against the scan')
  assert.equal(header.slice('Character error rate: '.length), measurement.statement)
  assert.doesNotMatch(text.slice(0, 600), /no errors/u)
  assert.deepEqual(measuredErrorRate(measurement.statement), { errors: measurement.errors, characters: measurement.characters })
  assert.deepEqual(measuredErrorRate('1 in 4100 (3 errors in 12300 characters on 12 pages checked word by word against the scan)'), { errors: 3, characters: 12300 })
  assert.equal(measuredErrorRate('no errors'), null)
})

test('the Library entry says the text was made from the scan and gives the measured error rate', () => {
  for (const field of [resource.summary, resource.scope]) {
    assert.match(field, /made (?:by Minnex )?from the scan/u)
    assert.ok(field.includes(measurement.statement), field)
  }
  assert.match(resource.attribution, /made by Minnex from the scan of the National Library of Norway/u)
  assert.equal(resource.sourceName, 'National Library of Norway')
  assert.match(resource.rights, /^Public domain/u)
  assert.equal(resource.category, 'historical-novels')
  assert.equal(resource.shelf.author, 'Sigrid Undset')
  assert.equal(resource.language, 'nob')
})

test('an install refuses a produced text whose header states another rate, a rate above the bar, or too small a sample', () => {
  const stated = 'Character error rate: 0 errors in 20361 characters on 14 pages checked word by word against the scan'
  const change = (line) => assetsOf(text.replace(stated, `Character error rate: ${line}`))
  assert.throws(() => validateChapteredEdition(edition, change('0 errors in 20361 characters on 13 pages checked word by word against the scan'), resource.validator), /does not state the measured character error rate/u)
  const above = { ...resource.validator, characterErrorRate: '11 errors in 20361 characters on 14 pages checked word by word against the scan' }
  assert.throws(() => validateChapteredEdition(edition, change(above.characterErrorRate), above), /above 1 in 2000/u)
  const small = { ...resource.validator, characterErrorRate: '0 errors in 19000 characters on 13 pages checked word by word against the scan' }
  assert.throws(() => validateChapteredEdition(edition, change(small.characterErrorRate), small), /fewer than 20000 characters/u)
  const unstated = { ...resource.validator, characterErrorRate: undefined }
  assert.throws(() => validateChapteredEdition(edition, assetsOf(text), unstated), /does not pin the measured character error rate/u)
  assert.throws(() => validateChapteredEdition(edition, assetsOf(text.replace(`${stated}\n`, '')), resource.validator), /does not state the measured character error rate/u)
})
