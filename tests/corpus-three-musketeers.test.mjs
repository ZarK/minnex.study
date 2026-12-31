// Chaptered-prose coverage uses exact files from the pinned Standard Ebooks production
// repository. The small excerpt includes ordinary chapters, an endnote, a letter, and verse;
// the optional authentic-data tests exercise the complete installed work.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { after } from 'node:test'

import {
  chapteredProseStructure,
  parseStandardEbooksPackage,
  parseStandardEbooksWork,
  settingPeriodFromSubjects,
} from '../server/corpus/chaptered-prose.mjs'
import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { historicalLiteratureAdapter as musketeersAdapter } from '../server/corpus/historical-literature-adapter.mjs'
import { historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import {
  THREE_MUSKETEERS_ENDNOTES_ASSET_ID,
  THREE_MUSKETEERS_TEXT_ASSET_IDS,
} from '../server/corpus/three-musketeers-source.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { corpusError } from '../server/corpus/corpus-error.mjs'
import { registerCorpus, unregisterCorpus } from '../server/corpus/corpus-registry.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'

const fixtureRoot = new URL('./fixtures/three-musketeers/', import.meta.url)
const fixtureIds = ['preface', 'chapter-1', 'chapter-14', 'chapter-20', 'chapter-21', 'chapter-26', 'epilogue']
const { divisionPath } = historicalLiteratureEdition('three-musketeers', 'robson-standard-ebooks')
const fixturePaths = fixtureIds.map(divisionPath)
const fixtureText = new Map(fixtureIds.map((assetId) => [
  assetId,
  readFileSync(new URL(`${assetId}.xhtml`, fixtureRoot), 'utf8'),
]))
const endnotes = readFileSync(new URL('endnotes.xhtml', fixtureRoot), 'utf8')
const packageText = readFileSync(new URL('content.opf', fixtureRoot), 'utf8')
const packageMetadata = parseStandardEbooksPackage(packageText)
const parsed = parseStandardEbooksWork(
  fixtureIds.map((assetId) => ({ assetId, text: fixtureText.get(assetId) })),
  { endnotes, edition: packageMetadata, divisionPath },
)
parsed.workId = 'three-musketeers'

test('the parser keeps spine order, printed headings, and paragraph numbering', () => {
  assert.deepEqual(parsed.books.map((book) => book.slug), fixturePaths)
  const chapter = parsed.books.find((book) => book.slug === 'c20')
  assert.equal(chapter.title, 'Chapter 20: The Journey')
  assert.equal(chapter.heading, 'XX: The Journey')
  assert.equal(chapter.units[0].unit, '1')
  assert.match(chapter.units[0].text, /^At two o’clock in the morning/)
  assert.equal(chapter.units.at(-1).unit, '156')
  assert.ok(!chapter.units.some((unit) => unit.text === 'XX' || unit.text === 'The Journey'))

  assert.equal(parsed.books[0].title, 'Author’s Preface')
  assert.equal(parsed.books.at(-1).title, 'Epilogue')
})

test('letters and verse preserve their paragraph styles and verse line breaks', () => {
  const letter = parsed.books.find((book) => book.slug === 'c14')
    .units.find((unit) => unit.paragraphStyle === 'letter')
  assert.match(letter.text, /^Milady/)

  const verse = parsed.books.find((book) => book.slug === 'c26')
    .units.find((unit) => unit.paragraphStyle === 'verse')
  assert.match(verse.text, /plaisirs fled, \/ While dragging on|passe plein de charmes, \/ Et qui/u)
})

test('noteref labels leave the reading text and attach the matching endnote', () => {
  const noted = parsed.books.find((book) => book.slug === 'c1')
    .units.find((unit) => unit.footnotes)
  assert.equal(noted.unit, '60')
  assert.ok(!noted.text.includes('Milady1'))
  assert.deepEqual(noted.footnotes, [
    'We are well aware that this term, milady, is only properly used when followed by a family name. But we find it thus in the manuscript, and we do not choose to take upon ourselves to alter it.',
  ])
})

test('text cleanup decodes entities and NFC-normalizes authentic prose', () => {
  const encoded = fixtureText.get('chapter-20')
    .replace('St.</abbr>', 'St&#46;</abbr>')
    .replace('Barrière', 'Barrie\u0300re')
  const result = parseStandardEbooksWork([{ assetId: 'chapter-20', text: encoded }], { divisionPath })
  assert.match(result.books[0].units[0].text, /Barrière St\. Denis/u)
  assert.equal(result.books[0].units[0].text.normalize('NFD').includes('e\u0300'), true)
})

test('package metadata selects only the author and translator role refinements', () => {
  assert.deepEqual(packageMetadata, {
    title: 'The Three Musketeers',
    author: 'Alexandre Dumas',
    translator: 'William Robson',
    language: 'en-US',
    sources: [
      'https://www.gutenberg.org/ebooks/1257',
      'https://archive.org/details/threemusketeers02dumagoog',
      'https://archive.org/details/threemusketeers01maqugoog',
    ],
    subjects: [
      { text: 'Historical fiction', authority: 'LCSH' },
      { text: 'France--History--Louis XIII, 1610-1643--Fiction', authority: 'LCSH' },
      { text: 'Adventure and adventurers--Fiction', authority: 'LCSH' },
      { text: 'Swordsmen--Fiction', authority: 'LCSH' },
    ],
    // The book's own Library of Congress heading sets it in Louis XIII's reign.
    settingPeriod: {
      startYear: 1610,
      endYear: 1643,
      place: 'France',
      name: 'Louis XIII',
      subject: 'France--History--Louis XIII, 1610-1643--Fiction',
      authority: 'LCSH',
    },
  })
  const wrongRole = packageText.replace(
    '<meta property="role" refines="#translator" scheme="marc:relators">trl</meta>',
    '<meta property="role" refines="#translator" scheme="marc:relators">art</meta>',
  )
  assert.equal(parseStandardEbooksPackage(wrongRole).translator, '')
})

test('a setting period is read only from a History heading that spans years', () => {
  // Before the common era, in astronomical years (1 BCE is 0).
  assert.deepEqual(settingPeriodFromSubjects(['Rome--History--Republic, 510-30 B.C.--Fiction']), {
    startYear: -509,
    endYear: -29,
    place: 'Rome',
    name: 'Republic',
    subject: 'Rome--History--Republic, 510-30 B.C.--Fiction',
    authority: null,
  })
  // A bare span, and the first heading that gives one wins.
  assert.deepEqual(
    settingPeriodFromSubjects(['Swordsmen--Fiction', 'France--History--1789-1799--Fiction', 'France--History--Louis XIII, 1610-1643']),
    { startYear: 1789, endYear: 1799, place: 'France', name: null, subject: 'France--History--1789-1799--Fiction', authority: null },
  )
  // A century, an open span, a span outside History, or a backward span give nothing.
  for (const subject of ['Great Britain--History--20th century--Fiction', 'Europe--History--1945-', 'Paris (France)--Social life and customs--1610-1643', 'France--History--1643-1610']) {
    assert.equal(settingPeriodFromSubjects([subject]), null, subject)
  }
  assert.equal(settingPeriodFromSubjects([]), null)
  // The parsed edition carries it, and the adapter hands it on.
  assert.deepEqual(parsed.edition.settingPeriod, packageMetadata.settingPeriod)
  assert.deepEqual(musketeersAdapter.settingPeriod(parsed), packageMetadata.settingPeriod)
})

test('chapteredProseStructure counts the authentic excerpt', () => {
  assert.deepEqual(chapteredProseStructure(parsed), {
    books: fixturePaths,
    units: 765,
    words: 23143,
    footnotes: 1,
  })
})

test('malformed chapter files fail with descriptive structural errors', () => {
  assert.throws(
    () => parseStandardEbooksWork([{ assetId: 'chapter-20', text: '<html/>' }], { divisionPath }),
    /chapter-20 has no <section>/,
  )
  // A file with no paragraphs that is not a reviewed divider is an empty chapter, never a pass.
  const emptied = '<section><h2>XX</h2></section>'
  assert.throws(
    () => parseStandardEbooksWork([{ assetId: 'chapter-20', text: emptied }], { divisionPath }),
    /chapter-20 yields zero reading units/,
  )
})

const tocIndex = musketeersAdapter.buildTocIndex(parsed)

test('prose addresses round-trip, sort in spine order, and reject invalid ranges', () => {
  for (const address of [
    'historical-literature:prose:war-and-peace/b1/p2/c3/u7',
    'historical-literature:prose:war-and-peace/epilogue/p1/c3',
    'historical-literature:prose:three-musketeers/preface/u1',
    'historical-literature:prose:three-musketeers/c20',
    'historical-literature:prose:three-musketeers/c20/u5',
    'historical-literature:prose:three-musketeers/c20/u5-u9',
  ]) {
    const scope = musketeersAdapter.parseAddress(address)
    assert.ok(scope)
    assert.equal(musketeersAdapter.toCanonicalAddress(scope), address)
  }
  assert.equal(musketeersAdapter.parseAddress('historical-literature:prose:three-musketeers/c20/u9-u5'), null)
  assert.equal(musketeersAdapter.parseAddress('historical-literature:prose:three-musketeers/c20/u9-u5'), null)
  // A range cannot cross a chapter or a Work.
  assert.equal(musketeersAdapter.parseAddress('historical-literature:prose:three-musketeers/c20/u5', 'historical-literature:prose:three-musketeers/c21/u9'), null)
  assert.equal(musketeersAdapter.parseAddress('historical-literature:prose:three-musketeers/c20/u5', 'historical-literature:prose:mhudi/c20/u9'), null)
  assert.ok(
    musketeersAdapter.addressSortKey('historical-literature:prose:three-musketeers/c20/u156')[1]
      < musketeersAdapter.addressSortKey('historical-literature:prose:three-musketeers/c21/u1')[1],
  )
})

test('scope and unit display text use chapter and paragraph language', () => {
  assert.equal(
    musketeersAdapter.describeScope({ work: 'three-musketeers', book: 'c20' }, 'Chapter 20: The Journey'),
    'Chapter 20: The Journey',
  )
  assert.equal(
    musketeersAdapter.describeScope({ work: 'three-musketeers', book: 'c20', unitStart: '5', unitEnd: '5' }),
    'Chapter 20, paragraph 5',
  )
  assert.equal(
    musketeersAdapter.describeScope({ work: 'three-musketeers', book: 'c20', unitStart: '5', unitEnd: '9' }),
    'Chapter 20, paragraphs 5–9',
  )
  assert.equal(musketeersAdapter.unitDisplayAddress('preface', '2'), 'Preface, paragraph 2')
  assert.equal(musketeersAdapter.unitDisplayAddress('epilogue', '1'), 'Epilogue, paragraph 1')
})

test('resolveQuery accepts canonical, chapter, paragraph, range, and title forms', () => {
  const cases = new Map([
    ['historical-literature:prose:three-musketeers/c20/u5', 'historical-literature:prose:three-musketeers/c20/u5'],
    ['chapter 20', 'historical-literature:prose:three-musketeers/c20'],
    ['ch 20', 'historical-literature:prose:three-musketeers/c20'],
    ['ch. 20', 'historical-literature:prose:three-musketeers/c20'],
    ['20', 'historical-literature:prose:three-musketeers/c20'],
    ['20.5', 'historical-literature:prose:three-musketeers/c20/u5'],
    ['20:5', 'historical-literature:prose:three-musketeers/c20/u5'],
    ['chapter 20 paragraph 5', 'historical-literature:prose:three-musketeers/c20/u5'],
    ['20.5-9', 'historical-literature:prose:three-musketeers/c20/u5-u9'],
    ['preface', 'historical-literature:prose:three-musketeers/preface'],
    ['Epilogue', 'historical-literature:prose:three-musketeers/epilogue'],
    ['the journey', 'historical-literature:prose:three-musketeers/c20'],
  ])
  for (const [query, address] of cases) {
    assert.equal(musketeersAdapter.resolveQuery(query, tocIndex).address, address, query)
  }
  assert.deepEqual(musketeersAdapter.resolveQuery('chapter 99', tocIndex), { ok: false, reason: 'out-of-range' })
  assert.deepEqual(musketeersAdapter.resolveQuery('20.999', tocIndex), { ok: false, reason: 'out-of-range' })
  assert.deepEqual(musketeersAdapter.resolveQuery('not a chapter', tocIndex), { ok: false, reason: 'unparseable' })
  // A chapter number means nothing without a book to count in.
  assert.equal(musketeersAdapter.resolveQuery('chapter 20').ok, false)
  assert.deepEqual(musketeersAdapter.resolveQuery('historical-literature:prose:mhudi/c3', tocIndex), { ok: false, reason: 'unparseable' })
})

test('the production descriptor keeps every file in its ordered multi-asset contract', () => {
  const descriptor = musketeersAdapter.editionsMetadata([{
    id: 'three-musketeers',
    rights: 'Public domain in the United States',
    attribution: 'Standard Ebooks',
    sourceName: 'Standard Ebooks production repository',
  }])[0]
  assert.equal(descriptor.assetId, 'preface')
  assert.equal(descriptor.workId, 'three-musketeers')
  assert.deepEqual(descriptor.assetIds, [
    ...THREE_MUSKETEERS_TEXT_ASSET_IDS,
    THREE_MUSKETEERS_ENDNOTES_ASSET_ID,
    'package',
  ])
  assert.deepEqual(musketeersAdapter.editionsMetadata([]), [])
})

// A compact registered edition proves the generic multi-file service path without copying
// the other 63 full chapters into the test suite. Every file it reads remains an exact source
// file from the pinned work.
const excerptEdition = {
  id: 'robson-standard-ebooks-excerpt',
  resourceId: 'three-musketeers-excerpt',
  label: 'Robson translation excerpt',
  language: 'eng',
  format: 'standard-ebooks',
  textAssetIds: fixtureIds,
  endnotesAssetId: 'endnotes',
  packageAssetId: 'package',
  assetIds: [...fixtureIds, 'endnotes', 'package'],
  divisionPath,
  spinePaths: fixturePaths,
}
const excerptAdapter = buildChapteredProseAdapter({
  corpusId: 'three-musketeers-excerpt',
  label: 'The Three Musketeers excerpt',
  works: [{ id: 'excerpt-work', title: 'The Three Musketeers excerpt', authors: ['Alexandre Dumas'], originalLanguage: 'fra', editions: [excerptEdition] }],
})

const excerptEntry = {
  id: excerptAdapter.corpusId,
  label: excerptAdapter.label,
  scheme: excerptAdapter.scheme,
  adapter: excerptAdapter,
  collectUnits(parsedEdition, scope) {
    const book = excerptAdapter.findBook(parsedEdition, scope.book)
    return {
      units: book ? excerptAdapter.passageUnits(book, scope) : [],
      book: book ?? null,
    }
  },
  async align({ scope, address, baseParsed, targetEditionIds }) {
    const book = excerptAdapter.findBook(baseParsed, scope.book)
    const units = book ? excerptAdapter.passageUnits(book, scope) : []
    if (units.length === 0) throw corpusError('unknown-address', `${address} is not present in the base edition.`)
    return excerptAdapter.alignment(address, targetEditionIds)
  },
}

const excerptCatalogResource = {
  id: 'three-musketeers-excerpt',
  rights: 'Public domain in the United States',
  attribution: 'Standard Ebooks',
  sourceName: 'Standard Ebooks production repository',
}
releaseResourceCatalog.push(excerptCatalogResource)
registerCorpus(excerptEntry)
after(() => {
  unregisterCorpus(excerptEntry.id)
  releaseResourceCatalog.splice(releaseResourceCatalog.indexOf(excerptCatalogResource), 1)
})

let assetReadCount = 0
const fixtureStore = {
  async getResource(resourceId) {
    if (resourceId !== excerptEntry.id) return null
    return { resource: excerptCatalogResource, state: { activeVersion: 'fixture-1' } }
  },
  async readActiveManifest(resourceId) {
    if (resourceId !== excerptEntry.id) return null
    return { resourceId, sourceVersion: 'fixture-1', directory: '/three-musketeers-fixture' }
  },
  async readInstalledAsset(resourceId, assetId) {
    if (resourceId !== excerptEntry.id) {
      const error = new Error(`${resourceId} is not installed.`)
      error.resourceFailure = { code: 'not-installed', message: error.message, details: {} }
      throw error
    }
    assetReadCount += 1
    const text = assetId === 'endnotes' ? endnotes : assetId === 'package' ? packageText : fixtureText.get(assetId)
    return { bytes: Buffer.from(text, 'utf8'), assetName: `${assetId}.xhtml`, sourceVersion: 'fixture-1' }
  },
}

test('CorpusService reads, caches, resolves, and expands the multi-file excerpt', async () => {
  assetReadCount = 0
  const service = new CorpusService(fixtureStore)
  const corpora = await service.listCorpora()
  const corpus = corpora.find((candidate) => candidate.id === excerptEntry.id)
  assert.deepEqual(corpus.editions.map((edition) => ({ id: edition.id, installed: edition.installed })), [
    { id: 'robson-standard-ebooks-excerpt', installed: true },
  ])

  const toc = await service.tableOfContents(excerptEntry.id, 'robson-standard-ebooks-excerpt')
  assert.equal(toc.books.length, 7)
  assert.equal(toc.books.find((book) => book.book === 'c20').units, 156)
  assert.deepEqual(toc.divisions.slice(1, 2), [{ id: 'c1', title: toc.books[1].title, book: 'c1', address: toc.books[1].readingAddress }])
  assert.equal(assetReadCount, 9)

  const passage = await service.passage(
    excerptEntry.id,
    ['robson-standard-ebooks-excerpt'],
    'three-musketeers-excerpt:prose:excerpt-work/c20/u5',
    undefined,
    'container',
  )
  assert.equal(passage.address, 'three-musketeers-excerpt:prose:excerpt-work/c20')
  assert.equal(passage.editions[0].units.length, 156)
  assert.deepEqual(passage.focus, {
    start: 'three-musketeers-excerpt:prose:excerpt-work/c20/u5',
    end: 'three-musketeers-excerpt:prose:excerpt-work/c20/u5',
  })
  const resolved = await service.resolve(excerptEntry.id, 'the journey')
  assert.equal(resolved.address, 'three-musketeers-excerpt:prose:excerpt-work/c20')

  await service.tableOfContents(excerptEntry.id, 'robson-standard-ebooks-excerpt')
  assert.equal(assetReadCount, 9, 'a cache hit does not read any file in the edition again')

  // The book's setting comes from the installed edition's own subject headings.
  const { setting } = await service.setting(excerptEntry.id, 'excerpt-work')
  assert.deepEqual(setting, { ...packageMetadata.settingPeriod, editionId: 'robson-standard-ebooks-excerpt' })
  assert.equal(assetReadCount, 9, 'the setting is read from the edition already parsed')
})

test('SearchService indexes every paragraph in the multi-file excerpt', async () => {
  const corpusService = new CorpusService(fixtureStore)
  const searchService = new SearchService(corpusService, { listLists: async () => [] })
  const results = await searchService.search({ q: 'Chantilly' })
  assert.ok(results.total > 0)
  assert.ok(results.results.every((result) => result.corpusId === excerptEntry.id))
})

test('the validator parses the exact fixture files through the shared parser', async () => {
  const assets = new Map([
    ...fixtureIds.map((assetId) => [assetId, Buffer.from(fixtureText.get(assetId), 'utf8')]),
    ['endnotes', Buffer.from(endnotes, 'utf8')],
    ['package', Buffer.from(packageText, 'utf8')],
  ])
  const reviewed = {
    books: 7,
    firstBook: 'preface',
    lastBook: 'epilogue',
    units: 765,
    words: 23143,
    footnotes: 1,
    title: 'The Three Musketeers',
    author: 'Alexandre Dumas',
    translator: 'William Robson',
    samples: [['c20', 1, 'At two o’clock in the morning']],
  }
  assert.deepEqual(validateChapteredEdition(excerptEdition, assets, reviewed), { books: 7, units: 765, words: 23143, footnotes: 1 })

  const refused = (edition, changes, pattern) => assert.throws(() => validateChapteredEdition(edition, assets, { ...reviewed, ...changes }), pattern)
  refused(excerptEdition, { units: 766 }, /unit count/)
  refused(excerptEdition, { footnotes: 2 }, /footnote count/)
  refused(excerptEdition, { samples: [['c20', 1, 'At three o’clock']] }, /paragraph 1 is not the reviewed text/)
  refused(excerptEdition, { translator: 'Someone Else' }, /translator/)
  refused({ ...excerptEdition, spinePaths: [...fixturePaths].reverse() }, {}, /reviewed order/)
  assert.throws(
    () => validateChapteredEdition(excerptEdition, new Map([...assets].filter(([assetId]) => assetId !== 'c14' && assetId !== 'chapter-14')), reviewed),
    /chapter-14/,
  )
})

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

test('the installed complete work reads end to end', { skip: !authenticRoot }, async (context) => {
  const catalogResource = {
    id: 'three-musketeers',
    rights: 'Public domain in the United States',
    attribution: 'Standard Ebooks',
    sourceName: 'Standard Ebooks production repository',
  }
  releaseResourceCatalog.push(catalogResource)
  try {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => {
        throw new Error('Authentic chaptered-prose tests must not use the network.')
      },
    })
    await store.initialize()
    const installed = await store.getResource('three-musketeers')
    if (!installed?.state?.activeVersion) {
      context.skip('The Three Musketeers resource is not installed in the authentic data root.')
      return
    }
    const service = new CorpusService(store)
    const toc = await service.tableOfContents('historical-literature', 'robson-standard-ebooks')
    assert.equal(toc.books.length, 69)
    const passage = await service.passage(
      'historical-literature',
      ['robson-standard-ebooks'],
      'historical-literature:prose:three-musketeers/c20/u1',
    )
    assert.match(passage.editions[0].units[0].text, /^At two o’clock/u)
  } finally {
    releaseResourceCatalog.splice(releaseResourceCatalog.indexOf(catalogResource), 1)
  }
})

// The reader strips the corpus prefix before asking for a friendly label, so the bare address
// body must resolve exactly as the canonical address does.
test('a bare address body resolves like its canonical address', () => {
  assert.deepEqual(
    musketeersAdapter.resolveQuery('three-musketeers/c20/u4', tocIndex),
    musketeersAdapter.resolveQuery('historical-literature:prose:three-musketeers/c20/u4', tocIndex),
  )
  assert.equal(musketeersAdapter.resolveQuery('three-musketeers/c20/u4', tocIndex).displayAddress, 'Chapter 20, paragraph 4')
  assert.equal(musketeersAdapter.resolveQuery('three-musketeers/c20/u4-u9', tocIndex).displayAddress, 'Chapter 20, paragraphs 4–9')
  assert.equal(musketeersAdapter.resolveQuery('preface', tocIndex).ok, true)
})
