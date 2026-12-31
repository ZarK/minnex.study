// The Work contract: one corpus of many Works, nested divisions, and the three source formats,
// over exact pinned files from Standard Ebooks, Project Gutenberg and English Wikisource.

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { historicalLiteratureAdapter as adapter } from '../server/corpus/historical-literature-adapter.mjs'
import { HISTORICAL_LITERATURE_WORKS, historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import {
  chapteredDivisionTree,
  chapteredProseStructure,
  parseGutenbergText,
  parseChapteredEdition,
  parseStandardEbooksWork,
  parseWikisourcePages,
  romanNumeralValue,
} from '../server/corpus/chaptered-prose.mjs'
import { getWorkCorpusEntry, listCorpusEntries, listWorks } from '../server/corpus/corpus-registry.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { isValidTarget, uriToTarget, targetToUri } from '../server/notes/note-format.mjs'
import { addressBeforeMove, migrateWorkAddresses, moveJson, moveMarkdown } from '../server/notes/work-address-migration.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { amongFirstWorks } from './helpers/first-works.mjs'
import { readingBooks, workIdOfAddress } from '../src/domain/corpus.ts'

const fixture = (path) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url))

// --- nested divisions from Standard Ebooks ------------------------------------------------------

const warAndPeace = historicalLiteratureEdition('war-and-peace', 'maude-standard-ebooks')
const warAndPeaceIds = ['book-1', 'part-1-1', 'chapter-1-1-1', 'chapter-1-1-2', 'epilogue', 'epilogue-1', 'epilogue-1-1']
const warAndPeaceParsed = parseStandardEbooksWork(
  warAndPeaceIds.map((assetId) => ({ assetId, text: fixture(`war-and-peace/${assetId}.txt`).toString('utf8') })),
  {
    endnotes: fixture('war-and-peace/endnotes.txt').toString('utf8'),
    divisionPath: warAndPeace.divisionPath,
    dividerAssetIds: warAndPeace.dividerAssetIds,
    edition: { title: 'War and Peace' },
  },
)

test('book, part and chapter files become a nested division tree', () => {
  assert.deepEqual(warAndPeaceParsed.books.map((book) => book.slug), ['b1/p1/c1', 'b1/p1/c2', 'epilogue/p1/c1'])
  const tree = chapteredDivisionTree(warAndPeaceParsed)
  assert.deepEqual(tree.map((division) => [division.id, division.title]), [['b1', 'Book I'], ['epilogue', 'Epilogue']])
  assert.deepEqual(tree[0].children.map((division) => [division.id, division.title]), [['b1/p1', 'Part I: 1805']])
  assert.deepEqual(tree[0].children[0].children.map((division) => [division.book, division.title]), [['b1/p1/c1', 'Chapter 1'], ['b1/p1/c2', 'Chapter 2']])
  assert.equal(tree[1].children[0].children[0].book, 'epilogue/p1/c1')
})

test('a nested chapter addresses and names every level', () => {
  const address = 'historical-literature:prose:war-and-peace/b1/p1/c2/u7'
  const scope = adapter.parseAddress(address)
  assert.deepEqual(scope, { work: 'war-and-peace', book: 'b1/p1/c2', unitStart: '7', unitEnd: '7' })
  assert.equal(adapter.toCanonicalAddress(scope), address)
  assert.equal(adapter.describeScope(scope), 'Book 1, Part 1, Chapter 2, paragraph 7')
  assert.equal(adapter.describeScope({ work: 'war-and-peace', book: 'b1/p1/c2' }, 'Chapter 2'), 'Book 1, Part 1, Chapter 2')
  const sortKey = (book) => adapter.addressSortKey(`historical-literature:prose:war-and-peace/${book}`)
  assert.ok(sortKey('b1/p1/c28')[1] < sortKey('b1/p2/c1')[1], 'the end of a part sorts before the next part')
  assert.ok(sortKey('b4/p4/c20')[1] < sortKey('epilogue/p1/c1')[1], 'the epilogue follows the last book')
})

test('a division repeated or nested under a reading division is refused', () => {
  const file = { assetId: 'chapter-1-1-1', text: fixture('war-and-peace/chapter-1-1-1.txt').toString('utf8') }
  assert.throws(() => parseStandardEbooksWork([file, file], { divisionPath: warAndPeace.divisionPath, edition: {} }), /appears twice/)
  assert.throws(
    () => parseStandardEbooksWork([file, { ...file, assetId: 'nested' }], { divisionPath: (id) => (id === 'nested' ? 'b1/p1/c1/c2' : 'b1/p1/c1'), edition: {} }),
    /sits inside/,
  )
})

// --- Project Gutenberg plain text ---------------------------------------------------------------

const noli = historicalLiteratureEdition('noli-me-tangere', 'derbyshire-social-cancer')
const noliParsed = parseChapteredEdition(noli, new Map([['text', fixture('noli-me-tangere/excerpt.txt')]]))

test('Gutenberg text loses its producer matter, keeps its sections and rejoins its footnotes', () => {
  assert.deepEqual(noliParsed.edition.title, 'The Social Cancer')
  assert.deepEqual(noliParsed.edition.author, 'José Rizal')
  assert.deepEqual(noliParsed.books.map((book) => book.slug), ['translators-introduction', 'c1', 'c2', 'epilogue', 'glossary'])
  assert.equal(noliParsed.books[1].title, 'Chapter 1: A Social Gathering')
  assert.match(noliParsed.books[1].units[0].text, /^On the last of October Don Santiago de los Santos/u)
  assert.equal(noliParsed.books.flatMap((book) => book.units).some((unit) => /GUTENBERG|\b_\w/u.test(unit.text)), false)
  // A printed "CONTENTS" is left out, and "[1]" leaves the text for the unit's own footnote.
  assert.equal(noliParsed.books.flatMap((book) => book.units).some((unit) => unit.text === 'Author\'s Dedication'), false)
  const noted = noliParsed.books[0].units.find((unit) => unit.footnotes)
  assert.ok(noted, 'the citing paragraph holds the note')
  assert.deepEqual(noted.footnotes, ['Quoted by Macaulay: Essay on the Succession in Spain.'])
  assert.equal(noted.text.includes('[1]'), false)
})

test('a Gutenberg text without its markers is refused rather than read short', () => {
  const text = fixture('noli-me-tangere/excerpt.txt').toString('latin1')
  assert.throws(() => parseGutenbergText(text.split('*** START')[1], noli), /start marker/)
  assert.throws(() => parseGutenbergText(text.split(/^End of/mu)[0], noli), /end marker/)
  assert.equal(romanNumeralValue('XLIX'), 49)
})

// --- Wikisource page wikitext -------------------------------------------------------------------

const wikiPages = new Map([15, 16, 26, 27].map((page) => [page, fixture(`mhudi/page-${page}.txt`).toString('utf8')]))
const wikiChapters = [{ path: 'c1', fromPage: 15, toPage: 16 }, { path: 'c2', fromPage: 26, toPage: 27 }]

test('Wikisource pages become chapters with their printed titles', () => {
  const parsed = parseWikisourcePages(wikiPages, { chapters: wikiChapters, edition: { language: 'eng' } })
  assert.deepEqual(parsed.books.map((book) => book.title), ['Chapter 1: A Tragedy and its Vendetta', 'Chapter 2: Dark Days'])
  assert.match(parsed.books[0].units[0].text, /^Two centuries ago the Bechuana tribes/u)
  // Running heads, proofreading markup and page numbers are gone from the reading text.
  assert.equal(parsed.books.flatMap((book) => book.units).some((unit) => /\{\{|\}\}|<noinclude>|pagequality|'''/u.test(unit.text)), false)
})

test('a Wikisource template nobody reviewed stops the parse instead of losing text', () => {
  const pages = new Map(wikiPages).set(15, `${wikiPages.get(15)}{{some new template|text}}`)
  assert.throws(() => parseWikisourcePages(pages, { chapters: wikiChapters }), /unreviewed template \{\{some new template\}\}/)
  assert.throws(() => parseWikisourcePages(new Map(), { chapters: wikiChapters }), /Page 15 of c1 is missing/)
})

test('Wikisource footnotes rejoin the paragraph that cites them', () => {
  const page = '<noinclude><pagequality level="3" user="x" /></noinclude>{{C|{{uc|Chapter I.}}\n\n\'\'\'Dark Days.\'\'\'}}\n\nThey saw kololos<ref>\'\'Horses\'\'.</ref> in one herd.\n\nA {{hws|hy-|hyphenated}}'
  const next = '<noinclude><pagequality level="3" user="x" /></noinclude>{{hwe|phenated|hyphenated}} word, and {{lang|nl|een lied}}.{{nop}}'
  const parsed = parseWikisourcePages(new Map([[1, page], [2, next]]), { chapters: [{ path: 'c1', fromPage: 1, toPage: 2 }] })
  assert.deepEqual(parsed.books[0].units, [
    { unit: '1', text: 'They saw kololos in one herd.', footnotes: ['Horses.'] },
    { unit: '2', text: 'A hyphenated word, and een lied.' },
  ])
})

test('a Wikisource poem set with {{ppoem}} keeps its lines apart, as the reviewed structure counts them', () => {
  // Page 165 of Mhudi read after the opening page of a chapter: its song is one unit, line by line.
  const pages = new Map([[15, wikiPages.get(15)], [16, fixture('mhudi/page-179.txt').toString('utf8')]])
  const parsed = parseWikisourcePages(pages, { chapters: [{ path: 'c1', fromPage: 15, toPage: 16 }] })
  const song = parsed.books[0].units.find((unit) => unit.text.startsWith('Yes, keep and feed the sprite'))
  assert.equal(song.text, 'Yes, keep and feed the sprite, / Especially the hairy sprite; /Yebo, yebo! / He‘ll show us how to crack magic out of poles / So that we‘ll scatter and slay our enemies, / Then nobody will do us harm / While we use this wonderful charm ; / Yebo; yebo! / Let the hairy spirit live / Let him live, let him live. / Yebo! yebo! / Yebo! yebo!')
  assert.deepEqual(song.footnotes, ['Oh yes! oh yes!'])
})

// --- one corpus, many Works ---------------------------------------------------------------------

function storeWith(installedResources) {
  return {
    async getResource(id) { return installedResources.has(id) ? { state: { activeVersion: '1' } } : null },
    async readActiveManifest(id) { return installedResources.has(id) ? { sourceVersion: '1' } : null },
    async readInstalledAsset(id, assetId) {
      const files = installedResources.get(id)
      if (!files?.has(assetId)) throw Object.assign(new Error('not installed'), { resourceFailure: { code: 'not-installed' } })
      return { bytes: files.get(assetId), sourceVersion: '1' }
    },
  }
}

// The installed edition as the store holds it: the text and the names pack that downloads with it.
const noliResource = new Map([['text', fixture('noli-me-tangere/excerpt.txt')], ['names', readFileSync(new URL('../reviewed-sources/work-names/noli-me-tangere.names.json', import.meta.url))]])

test('a chapter number shared across parts names none of them, and the full path names one', async () => {
  const parsed = { workId: 'war-and-peace', books: [
    { slug: 'b1/p1/c3', title: 'Chapter 3', units: [{ unit: '1' }] },
    { slug: 'b1/p2/c3', title: 'Chapter 3', units: [{ unit: '1' }] },
  ] }
  const index = adapter.buildTocIndex(parsed)
  assert.deepEqual(adapter.resolveQuery('chapter 3', index), { ok: false, reason: 'out-of-range' })
  assert.equal(adapter.resolveQuery('Book 1, Part 2, Chapter 3', index).address, 'historical-literature:prose:war-and-peace/b1/p2/c3')
  assert.equal(adapter.resolveQuery('book 1 part 1 chapter 3', index).address, 'historical-literature:prose:war-and-peace/b1/p1/c3')
})

test('a corpus of several Works lists each Work with only its own editions', async () => {
  const service = new CorpusService(storeWith(new Map([['noli-me-tangere', noliResource]])))
  const corpora = await service.listCorpora()
  const corpus = corpora.find((candidate) => candidate.id === 'historical-literature')
  assert.deepEqual(amongFirstWorks(corpus.works.map((work) => work.id)), ['three-musketeers', 'war-and-peace', 'noli-me-tangere', 'heimskringla', 'orkneyinga-saga', 'volsunga-saga', 'el-filibusterismo', 'count-of-monte-cristo', 'twenty-years-after', 'vicomte-de-bragelonne', 'les-miserables', 'robbery-under-arms', 'with-fire-and-sword', 'the-deluge', 'pan-michael', 'three-kingdoms', 'la-reine-margot', 'la-dame-de-monsoreau', 'les-quarante-cinq', 'le-collier-de-la-reine', 'chevalier-de-maison-rouge', 'galdos-trafalgar', 'galdos-bailen', 'galdos-zaragoza', 'galdos-cadiz', 'galdos-juan-martin-el-empecinado', 'galdos-la-batalla-de-los-arapiles', 'galdos-7-de-julio', 'galdos-el-terror-de-1824', 'galdos-zumalacarregui', 'galdos-mendizabal', 'galdos-luchana', 'galdos-la-estafeta-romantica', 'galdos-vergara', 'mhudi', 'galdos-montes-de-oca', 'sui-tang-yanyi', 'early-lives-of-charlemagne', 'tacitus-germania', 'bird-ladys-life-rocky-mountains', 'paa-ski-over-gronland'])
  assert.deepEqual(corpus.works.find((work) => work.id === 'noli-me-tangere').editionIds, ['derbyshire-social-cancer'])
  assert.deepEqual(corpus.editions.filter((edition) => edition.installed).map((edition) => [edition.id, edition.workId]), [['derbyshire-social-cancer', 'noli-me-tangere']])

  // Every other corpus is its own sole logical Work, and the Odyssey's CTS id moved onto it.
  const odyssey = corpora.find((candidate) => candidate.id === 'odyssey')
  assert.deepEqual(odyssey.works.map((work) => work.id), ['odyssey'])
  assert.equal(odyssey.works[0].externalIds.ctsUrn, odyssey.workUrn)
  assert.ok(odyssey.editions.every((edition) => edition.workId === 'odyssey'))

  const books = readingBooks(corpora)
  assert.ok(books.find((book) => book.workId === 'mhudi' && book.id === 'historical-literature' && book.label === 'Mhudi'))
  assert.deepEqual(books.find((book) => book.workId === 'noli-me-tangere').editions.map((edition) => edition.id), ['derbyshire-social-cancer'])
  assert.deepEqual(getWorkCorpusEntry('mhudi')?.id, 'historical-literature')
  assert.deepEqual(getWorkCorpusEntry('bible')?.id, 'bible')
  assert.equal(getWorkCorpusEntry('no-such-book'), null)
  // The Bible, the Odyssey and the two Eddas, and every Work of the historical-literature corpus.
  assert.equal(listCorpusEntries().flatMap((entry) => listWorks(entry, releaseResourceCatalog)).length, 4 + HISTORICAL_LITERATURE_WORKS.length)
})

test('an edition never answers for an address in another Work', async () => {
  const service = new CorpusService(storeWith(new Map([['noli-me-tangere', noliResource]])))
  const passage = await service.passage('historical-literature', ['derbyshire-social-cancer'], 'historical-literature:prose:noli-me-tangere/c1/u1')
  assert.equal(passage.workId, 'noli-me-tangere')
  await assert.rejects(
    () => service.passage('historical-literature', ['derbyshire-social-cancer'], 'historical-literature:prose:three-musketeers/c1/u1'),
    (error) => error.resourceFailure?.code === 'unknown-edition',
  )
  await assert.rejects(
    () => service.alignment('historical-literature', 'derbyshire-social-cancer', ['robson-standard-ebooks'], 'historical-literature:prose:noli-me-tangere/c1/u1'),
    (error) => error.resourceFailure?.code === 'unknown-edition',
  )
})

test('free text resolves inside the Work it is asked of', async () => {
  const service = new CorpusService(storeWith(new Map([['noli-me-tangere', noliResource]])))
  assert.equal((await service.resolve('historical-literature', 'chapter 2', 'noli-me-tangere')).address, 'historical-literature:prose:noli-me-tangere/c2')
  await assert.rejects(() => service.resolve('historical-literature', 'chapter 2', 'mhudi'), (error) => error.resourceFailure?.code === 'not-installed')
})

test('the table of contents carries the division tree for every corpus shape', async () => {
  const service = new CorpusService(storeWith(new Map([['noli-me-tangere', noliResource]])))
  const toc = await service.tableOfContents('historical-literature', 'derbyshire-social-cancer')
  assert.equal(toc.workId, 'noli-me-tangere')
  assert.deepEqual(toc.divisions[1], { id: 'c1', title: 'Chapter 1: A Social Gathering', book: 'c1', address: 'historical-literature:prose:noli-me-tangere/c1' })
})

test('an address names its Work; other corpora are their own Work', () => {
  assert.equal(workIdOfAddress('historical-literature', 'historical-literature:prose:mhudi/c3/u1'), 'mhudi')
  assert.equal(workIdOfAddress('bible', 'bible:osis:JHN.3.16'), 'bible')
  assert.equal(workIdOfAddress('odyssey', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1'), 'odyssey')
  assert.equal(workIdOfAddress('poetic-edda', 'poetic-edda:stanza:voluspo.1'), 'poetic-edda')
})

// --- saved references ---------------------------------------------------------------------------

test('a note link keeps its Work through the link format, and older links read the same', () => {
  const target = { kind: 'reference', corpusId: 'historical-literature', workId: 'mhudi', start: 'historical-literature:prose:mhudi/c3/u2', end: 'historical-literature:prose:mhudi/c3/u4', capturedFrom: { editionId: 'first-edition-wikisource' } }
  assert.equal(isValidTarget(target), true)
  // A Work that is not the one the address names is no target.
  assert.equal(isValidTarget({ ...target, workId: 'historical-literature' }), false)
  assert.equal(isValidTarget({ ...target, workId: 'war-and-peace' }), false)
  const uri = targetToUri(target)
  assert.match(uri, /\?work=mhudi&from=first-edition-wikisource$/u)
  assert.deepEqual(uriToTarget(uri), target)
  const older = 'memex:reference/bible/bible%3Aosis%3AJHN.3.16/bible%3Aosis%3AJHN.3.16'
  assert.deepEqual(uriToTarget(older), { kind: 'reference', corpusId: 'bible', workId: 'bible', start: 'bible:osis:JHN.3.16', end: 'bible:osis:JHN.3.16' })
  assert.equal(targetToUri(uriToTarget(older)), older)
})

test('old Three Musketeers references move to the Work contract', () => {
  const part = encodeURIComponent
  const start = 'three-musketeers:prose:chapter-20.5'
  const end = 'three-musketeers:prose:chapter-20.9'
  const markdown = `See [the road](memex:reference/three-musketeers/${part(start)}/${part(end)}?from=robson-standard-ebooks) and [Planchet](memex:entity/three-musketeers%3Aperson%3Aplanchet).`
  const moved = moveMarkdown(markdown)
  assert.equal(moved, `See [the road](memex:reference/historical-literature/${part('historical-literature:prose:three-musketeers/c20/u5')}/${part('historical-literature:prose:three-musketeers/c20/u9')}?work=three-musketeers&from=robson-standard-ebooks) and [Planchet](memex:entity/three-musketeers%3Aperson%3Aplanchet).`)
  assert.equal(moveMarkdown(moved), moved, 'a moved note stays as it is')

  // Links collected in front matter move with the text.
  const collected = `---\ntitle: "Road"\nlinks: ${JSON.stringify([{ target: { kind: 'reference', corpusId: 'three-musketeers', workId: 'three-musketeers', start, end: start } }])}\n---\n\nBody\n`
  const [link] = JSON.parse(moveMarkdown(collected).match(/^links: (.*)$/mu)[1])
  assert.deepEqual(link.target, { kind: 'reference', corpusId: 'historical-literature', workId: 'three-musketeers', start: 'historical-literature:prose:three-musketeers/c20/u5', end: 'historical-literature:prose:three-musketeers/c20/u5' })
  assert.equal(addressBeforeMove('historical-literature:prose:three-musketeers/c20/u5'), start)
  assert.equal(addressBeforeMove('historical-literature:prose:three-musketeers/preface'), 'three-musketeers:prose:preface')
  assert.equal(addressBeforeMove('bible:osis:JHN.3.16'), null)

  assert.deepEqual(moveJson({
    corpusId: 'three-musketeers',
    editionId: 'robson-standard-ebooks',
    start,
    end: 'three-musketeers:prose:preface',
    nested: [{ corpusId: 'bible', start: 'bible:osis:JHN.3.16' }],
    entity: 'three-musketeers:person:planchet',
  }), {
    corpusId: 'historical-literature',
    workId: 'three-musketeers',
    editionId: 'robson-standard-ebooks',
    start: 'historical-literature:prose:three-musketeers/c20/u5',
    end: 'historical-literature:prose:three-musketeers/preface',
    nested: [{ corpusId: 'bible', start: 'bible:osis:JHN.3.16' }],
    entity: 'three-musketeers:person:planchet',
  })
})

test('the data folder moves once, and an interrupted move finishes on the next start', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'study-work-addresses-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const library = join(root, 'library')
  const notes = join(library, 'notebook', 'notes')
  await mkdir(notes, { recursive: true })
  const note = join(notes, 'one.md')
  const highlights = join(library, 'notebook', 'highlights.json')
  const reading = { corpusId: 'three-musketeers', address: 'three-musketeers:prose:chapter-3', editions: ['robson-standard-ebooks'], placesByCorpus: { 'three-musketeers': { address: 'three-musketeers:prose:chapter-3.2', editions: [] } } }
  await writeFile(note, 'memex:reference/three-musketeers/three-musketeers%3Aprose%3Apreface.1/three-musketeers%3Aprose%3Apreface.1\n')
  await writeFile(highlights, JSON.stringify({ highlights: [{ corpusId: 'three-musketeers', workId: 'three-musketeers', canonicalStart: 'three-musketeers:prose:epilogue.1' }] }))
  await writeFile(join(library, 'library.json'), JSON.stringify({ preferences: { readingState: reading } }))
  await writeFile(join(library, 'broken.json'), '{ "corpusId": "three-musketeers"')
  const preferences = join(root, 'preferences.json')
  const paths = { library, preferences }

  assert.deepEqual(await migrateWorkAddresses(paths), { moved: 3 })
  const saved = JSON.parse(await readFile(join(library, 'library.json'), 'utf8')).preferences.readingState
  assert.equal(saved.corpusId, 'historical-literature')
  assert.equal(saved.workId, 'three-musketeers')
  assert.equal(saved.address, 'historical-literature:prose:three-musketeers/c3')
  assert.equal(saved.placesByCorpus['three-musketeers'].address, 'historical-literature:prose:three-musketeers/c3/u2')
  assert.match(await readFile(note, 'utf8'), /memex:reference\/historical-literature\/.*\?work=three-musketeers/u)
  assert.equal(JSON.parse(await readFile(highlights, 'utf8')).highlights[0].canonicalStart, 'historical-literature:prose:three-musketeers/epilogue/u1')
  assert.equal(await readFile(join(library, 'broken.json'), 'utf8'), '{ "corpusId": "three-musketeers"', 'a file that does not parse is left alone')

  // Done: the marker stops a second pass even if an old file reappears from a backup.
  await writeFile(note, 'three-musketeers:prose:preface.1')
  assert.deepEqual(await migrateWorkAddresses(paths), { moved: 0 })
  assert.equal(await readFile(note, 'utf8'), 'three-musketeers:prose:preface.1')
})

test('every catalog Work has a reviewed topology for its edition', () => {
  for (const resource of releaseResourceCatalog.filter((candidate) => candidate.validator?.kind === 'chaptered-prose')) {
    const edition = historicalLiteratureEdition(resource.validator.workId, resource.validator.editionId)
    assert.ok(edition, resource.id)
    assert.equal(edition.resourceId, resource.id)
    // A resource holds its edition's files, and the names pack the catalog pins for it.
    assert.deepEqual(resource.assets.map((asset) => asset.id).sort(), [...edition.assetIds, ...(resource.validator.names ? ['names'] : [])].sort(), resource.id)
    assert.equal(edition.spinePaths.length, resource.validator.books, resource.id)
    assert.equal(edition.spinePaths[0], resource.validator.firstBook, resource.id)
    assert.equal(edition.spinePaths.at(-1), resource.validator.lastBook, resource.id)
    assert.ok(resource.validator.samples.length >= 3, `${resource.id} proves first, interior and final text`)
  }
})

test('chaptered structure counts the excerpt of a nested book', () => {
  const structure = chapteredProseStructure(warAndPeaceParsed)
  assert.equal(structure.books.length, 3)
  assert.ok(structure.units > 40)
})
