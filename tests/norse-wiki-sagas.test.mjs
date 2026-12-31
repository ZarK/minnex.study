// Verification for the 10 strictly public-domain Norwegian (Bokmål / Nynorsk) and Old Norse
// heimskringla.no wiki saga editions across 8 Viking saga Works, plus the heimskringla-wiki
// parser capabilities they rely on (Roman chapters, trailing notes/commentary sections, HTML
// endnote lists, Danish Fodnoter headings, Hauksbók italic-bearing bold rubrics, folio markers,
// and opening chapters before the first rubric).

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import {
  chapteredDivisionDigest,
  parseChapteredEdition,
  strayControlCharacters,
} from '../server/corpus/chaptered-prose.mjs'
import { listEditionsByResource } from '../server/corpus/corpus-registry.mjs'
import { HISTORICAL_LITERATURE_CORPUS_ID, HISTORICAL_LITERATURE_WORKS, historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { describeResourcePlacement } from '../server/resource-categories.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'
import { editionTextLanguage } from '../src/domain/text-direction.ts'

const EXPECTED_EDITIONS = [
  {
    workId: 'eyrbyggja-saga',
    resourceId: 'eyrbyggja-saga-nno',
    editionId: 'sverdrup-1912-eyrbyggja-nno',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    revid: '27327',
    sourceUrl: 'https://heimskringla.no/wiki/Soga_um_%C3%98yrbyggjerne',
    books: 65,
    firstBook: 'c1',
    lastBook: 'notar',
    diedYears: ['1938'],
  },
  {
    workId: 'gunnlaugs-saga',
    resourceId: 'gunnlaugs-saga-nob',
    editionId: 'kent-1928-gunnlaugs-nob',
    language: 'nob',
    languageName: 'Norwegian (Bokmål)',
    revid: '47211',
    sourceUrl: 'https://heimskringla.no/wiki/Sagaen_om_Gunlaug_Ormstunge',
    books: 27,
    firstBook: 'c1',
    lastBook: 'noter',
    diedYears: ['1938'],
  },
  {
    workId: 'gunnlaugs-saga',
    resourceId: 'gunnlaugs-saga-nno',
    editionId: 'skard-1902-gunnlaugs-nno',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    revid: '47212',
    sourceUrl: 'https://heimskringla.no/wiki/Soga_um_Gunnlaug_Ormstunga',
    books: 14,
    firstBook: 'c1',
    lastBook: 'notar',
    diedYears: ['1927'],
  },
  {
    workId: 'havardar-saga',
    resourceId: 'havardar-saga-nno',
    editionId: 'skard-1907-havardar-nno',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    revid: '27398',
    sourceUrl: 'https://heimskringla.no/wiki/Soga_um_H%C3%A5vard_Isfjording',
    books: 24,
    firstBook: 'c1',
    lastBook: 'c24',
    diedYears: ['1927'],
  },
  {
    workId: 'haensna-thoris-saga',
    resourceId: 'haensna-thoris-saga-nno',
    editionId: 'braasten-1909-haensna-thoris-nno',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    revid: '30774',
    sourceUrl: 'https://heimskringla.no/wiki/Soga_um_H%C3%B8nse-Tore',
    books: 21,
    firstBook: 'c1',
    lastBook: 'notar',
    diedYears: ['1924'],
  },
  {
    workId: 'bandamanna-saga',
    resourceId: 'bandamanna-saga-nno',
    editionId: 'indrebo-1920-bandamanna-nno',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    revid: '32636',
    sourceUrl: 'https://heimskringla.no/wiki/Soga_um_Ofeig_den_sl%C3%B8ge',
    books: 12,
    firstBook: 'c1',
    lastBook: 'c12',
    diedYears: ['1942'],
  },
  {
    workId: 'bandamanna-saga',
    resourceId: 'bandamanna-saga-non',
    editionId: 'indrebo-1920-bandamanna-non',
    language: 'non',
    languageName: 'Old Norse',
    revid: '37263',
    sourceUrl: 'https://heimskringla.no/wiki/Bandamanna_saga_(Indreb%C3%B8)',
    books: 13,
    firstBook: 'c1',
    lastBook: 'merknader',
    diedYears: ['1942'],
  },
  {
    workId: 'grettis-saga',
    resourceId: 'grettis-saga-non',
    editionId: 'magnusson-thordarson-1859-grettis-non',
    language: 'non',
    languageName: 'Old Norse',
    revid: '35933',
    sourceUrl: 'https://heimskringla.no/wiki/Grettis_saga',
    books: 95,
    firstBook: 'c1',
    lastBook: 'c95',
    diedYears: ['1878', '1861'],
  },
  {
    workId: 'faereyinga-saga',
    resourceId: 'faereyinga-saga-non',
    editionId: 'vigfusson-unger-1860-faereyinga-non',
    language: 'non',
    languageName: 'Old Norse',
    revid: '71171',
    sourceUrl: 'https://heimskringla.no/wiki/F%C3%A6reyinga_saga_(Flateyjarb%C3%B3k)',
    books: 56,
    firstBook: 'thaattr-thraandar-ok-sigmundar/opening',
    lastBook: 'thaattr-fra-thrandi-ok-fraendum-hans/leifr-redr-nu-einn-daudi-thrandar',
    diedYears: ['1889', '1897'],
  },
  {
    workId: 'eiriks-saga-rauda',
    resourceId: 'eiriks-saga-rauda-non',
    editionId: 'jonsson-1892-eiriks-saga-rauda-non',
    language: 'non',
    languageName: 'Old Norse',
    revid: '57149',
    sourceUrl: 'https://heimskringla.no/wiki/Eir%C3%ADks_saga_rau%C3%B0a_(Hauksb%C3%B3k)',
    books: 10,
    firstBook: 'upphaf',
    lastBook: 'aettartala-fra-kallsefni-ok-gvdridi-konv',
    diedYears: ['1934', '1899'],
  },
]

const apiPayload = (content, title = 'Test') => Buffer.from(JSON.stringify({
  batchcomplete: true,
  query: {
    pages: [{
      pageid: 1,
      ns: 0,
      title,
      revisions: [{ slots: { main: { contentmodel: 'wikitext', contentformat: 'text/x-wiki', content } } }],
    }],
  },
}))

test('all 10 new heimskringla.no saga editions pass catalog metadata, pin, rights, and adapter address contracts', () => {
  assert.equal(EXPECTED_EDITIONS.length, 10)
  const adapter = buildChapteredProseAdapter({
    corpusId: HISTORICAL_LITERATURE_CORPUS_ID,
    label: 'Historical literature',
    works: HISTORICAL_LITERATURE_WORKS,
  })

  for (const expected of EXPECTED_EDITIONS) {
    const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === expected.workId)
    assert.ok(work, `work ${expected.workId} exists`)
    const edition = historicalLiteratureEdition(expected.workId, expected.editionId)
    assert.ok(edition, `edition ${expected.editionId} exists on ${expected.workId}`)
    assert.equal(edition.resourceId, expected.resourceId)
    assert.equal(edition.language, expected.language)
    assert.equal(edition.format, 'heimskringla-wiki')
    assert.equal(edition.textAssetId, 'text')
    assert.deepEqual(edition.assetIds, ['text'])
    assert.equal(edition.spinePaths.length, expected.books, `${expected.resourceId} spinePaths length`)
    assert.equal(edition.spinePaths[0], expected.firstBook)
    assert.equal(edition.spinePaths.at(-1), expected.lastBook)

    const resource = findResourceDefinition(expected.resourceId)
    assert.ok(resource, `catalog exposes ${expected.resourceId}`)
    assert.equal(resource.kind, 'corpus')
    assert.equal(resource.language, expected.language)
    assert.equal(resource.languageName, expected.languageName)
    assert.equal(resource.sourceName, 'heimskringla.no')
    assert.equal(resource.sourceUrl, expected.sourceUrl)
    assert.equal(resource.reviewedVersion, resource.publishedVersion)
    assert.ok(resource.reviewedVersion.includes(expected.revid), `${expected.resourceId} version names rev ${expected.revid}`)
    assert.match(resource.rights, /^Public domain/u, expected.resourceId)
    assert.doesNotMatch(resource.rights, /non-?commercial|by-nc/iu, expected.resourceId)
    assert.equal(Boolean(resource.nonCommercial), false, expected.resourceId)
    for (const year of expected.diedYears) {
      assert.ok(resource.rights.includes(year), `${expected.resourceId} rights record death year ${year}`)
    }
    assert.ok(resource.summary.length > 0 && resource.summary.length <= 160, `${expected.resourceId} concise summary`)

    assert.equal(resource.assets.length, 1, `${expected.resourceId} has one pinned API asset`)
    const [asset] = resource.assets
    assert.equal(asset.id, 'text')
    assert.equal(asset.immutableRevision, expected.revid)
    const url = new URL(asset.url)
    assert.equal(url.protocol, 'https:')
    assert.equal(url.hostname, 'heimskringla.no')
    assert.equal(url.pathname, '/api.php')
    assert.equal(url.searchParams.get('action'), 'query')
    assert.equal(url.searchParams.get('revids'), expected.revid)
    assert.equal(url.searchParams.get('prop'), 'revisions')
    assert.equal(url.searchParams.get('rvprop'), 'content')
    assert.equal(url.searchParams.get('rvslots'), 'main')
    assert.equal(url.searchParams.get('format'), 'json')
    assert.equal(url.searchParams.get('formatversion'), '2')
    assert.match(asset.sha256, /^[0-9a-f]{64}$/u)
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 50_000, `${expected.resourceId} bytes`)
    assert.equal(resource.estimatedDownloadBytes, asset.bytes)
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes)

    const { validator } = resource
    assert.equal(validator.kind, 'chaptered-prose')
    assert.equal(validator.workId, expected.workId)
    assert.equal(validator.editionId, expected.editionId)
    assert.equal(validator.books, expected.books)
    assert.equal(validator.firstBook, expected.firstBook)
    assert.equal(validator.lastBook, expected.lastBook)
    assert.ok(validator.units > 0 && validator.words > 7_000)
    assert.match(validator.divisionsSha256, /^[0-9a-f]{64}$/u)
    assert.equal(validator.samples.length, 3)
    assert.equal(validator.samples[0][0], expected.firstBook)
    assert.equal(validator.samples[2][0], expected.lastBook)
    for (const [slug, unitNumber, opening] of validator.samples) {
      assert.ok(edition.spinePaths.includes(slug), `${expected.resourceId} sample ${slug} in spinePaths`)
      assert.ok(Number.isInteger(unitNumber) && unitNumber >= 1)
      assert.ok(typeof opening === 'string' && opening.length >= 5)
    }

    const baseResource = findResourceDefinition(expected.workId)
    assert.equal(
      describeResourcePlacement(resource).category.id,
      describeResourcePlacement(baseResource).category.id,
      `${expected.resourceId} shares shelf category with ${expected.workId}`,
    )

    for (const path of edition.spinePaths) {
      assert.ok(
        adapter.parseAddress(`${HISTORICAL_LITERATURE_CORPUS_ID}:prose:${expected.workId}/${path}`),
        `${expected.resourceId}: ${path}`,
      )
    }
  }
})

test('existing English, Bokmål, and Icelandic editions on all 8 works remain untouched and corpus registry indexes every new edition', () => {
  const expectedByWork = {
    'eyrbyggja-saga': ['eyrbyggja-saga', 'eyrbyggja-saga-isl', 'eyrbyggja-saga-nno'],
    'gunnlaugs-saga': ['gunnlaugs-saga', 'gunnlaugs-saga-isl', 'gunnlaugs-saga-nob', 'gunnlaugs-saga-nno'],
    'havardar-saga': ['havardar-saga', 'havardar-saga-isl', 'havardar-saga-nno'],
    'haensna-thoris-saga': ['haensna-thoris-saga', 'haensna-thoris-saga-isl', 'haensna-thoris-saga-nno'],
    'bandamanna-saga': ['bandamanna-saga', 'bandamanna-saga-isl', 'bandamanna-saga-nno', 'bandamanna-saga-non'],
    'grettis-saga': ['grettis-saga', 'grettis-saga-isl', 'grettis-saga-non'],
    'faereyinga-saga': ['faereyinga-saga', 'faereyinga-saga-nob', 'faereyinga-saga-isl', 'faereyinga-saga-non'],
    'eiriks-saga-rauda': ['eiriks-saga-rauda', 'eiriks-saga-rauda-nob', 'eiriks-saga-rauda-isl', 'eiriks-saga-rauda-non'],
  }

  for (const [workId, resourceIds] of Object.entries(expectedByWork)) {
    const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === workId)
    assert.ok(work, workId)
    assert.deepEqual(work.editions.map((edition) => edition.resourceId), resourceIds, workId)
    assert.equal(work.editions[0].language, 'eng', `${workId} keeps English first`)
  }

  const byResource = listEditionsByResource(releaseResourceCatalog)
  for (const expected of EXPECTED_EDITIONS) {
    const editions = byResource.get(expected.resourceId)
    assert.ok(Array.isArray(editions) && editions.length === 1, `${expected.resourceId} registered`)
    assert.equal(editions[0].id, expected.editionId)
    assert.equal(editions[0].workId, expected.workId)
    assert.equal(editions[0].language, expected.language)
    assert.equal(editions[0].languageName, expected.languageName)
  }

  assert.deepEqual(editionTextLanguage('nob'), { lang: 'nb', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('nno'), { lang: 'nn', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('non'), { lang: 'non', dir: 'ltr' })
})

test('heimskringla-wiki handles Roman chapters, HTML <ol> endnotes, Bruker note filtering, and excludes pre-chapter introductions', () => {
  const gunnlaugNno = `<center>'''[[Islandske ættesagaer]]'''
<big>'''Soga um Gunnlaug Ormstunga'''</big>
ved Matias Skard, 1902</center>

<center>'''Innleiding.'''</center>

Denne innleidinga frå 1930 skal ikkje takast med.

<center>'''I.'''</center>

Det var ein mann heitte Torstein.

<center>'''II.'''</center>

:I hirdi er ein
:som til ilt er mein.

<center>Med di endar denne soga.</center>

'''Notar:'''

1. Et slægtled er forsvundet i oversættelsen. ([[Bruker:Jesper|jl]])

2. Godord kalla dei embættet aat goden.`

  const edition = {
    id: 'test-roman',
    language: 'nno',
    format: 'heimskringla-wiki',
    wikiMode: 'numbered',
    chapterLabel: 'Kapittel',
    romanChapters: true,
    trailingSections: [{ pattern: /^'''Notar:'''$/u, slug: 'notar', title: 'Notar' }],
    textAssetId: 'text',
    assetIds: ['text'],
    title: 'Soga um Gunnlaug Ormstunga',
    author: 'Anonymous',
    translator: 'Matias Skard',
    spinePaths: ['c1', 'c2', 'notar'],
  }

  const parsed = parseChapteredEdition(edition, new Map([['text', apiPayload(gunnlaugNno)]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['c1', 'c2', 'notar'])
  assert.equal(parsed.books[0].units[0].text, 'Det var ein mann heitte Torstein.')
  assert.equal(parsed.books[1].units[0].paragraphStyle, 'verse')
  assert.equal(parsed.books[1].units[1].text, 'Med di endar denne soga.')
  assert.deepEqual(parsed.books[2].units.map((unit) => unit.text), ['2. Godord kalla dei embættet aat goden.'])
  assert.deepEqual(strayControlCharacters(parsed), [])

  const haensnaOl = `<center>'''1.'''</center>

Odd heitte ein mann.

'''Notar:'''

<ol start="1">
<li>Paa Kjallarnes.</li>
<li>I Skagafjorden.</li>
</ol>`

  const parsedOl = parseChapteredEdition({
    id: 'test-ol',
    language: 'nno',
    format: 'heimskringla-wiki',
    wikiMode: 'numbered',
    chapterLabel: 'Kapittel',
    trailingSections: [{ pattern: /^'''Notar:'''$/u, slug: 'notar', title: 'Notar' }],
    textAssetId: 'text',
    assetIds: ['text'],
  }, new Map([['text', apiPayload(haensnaOl)]]))
  assert.deepEqual(parsedOl.books.map((book) => book.slug), ['c1', 'notar'])
  assert.deepEqual(parsedOl.books[1].units.map((unit) => unit.text), ['1. Paa Kjallarnes.', '2. I Skagafjorden.'])
})

test('heimskringla-wiki keeps trailing Merknader separate from numbered chapters and drops Danish Fodnoter headings', () => {
  const bandamannaNon = `===Fyreord===
Nynorsk innleiing.

===Bandamanna saga===
'''1.'''
Ófeigr hét maðr.<ref>''hdskr.:'' ofeigr.</ref>

'''2.'''
Nú kemr hann í Hrútafj&#491;rð.

----

===Merknader===

'''Kap 1.'''

Ofeig ór Skard.

'''Tekstbrigde'''

Nokre feilar er retta.

===Fotnotar===
<references />`

  const edition = {
    id: 'test-bandamanna-non',
    language: 'non',
    format: 'heimskringla-wiki',
    wikiMode: 'numbered',
    chapterLabel: 'Kapittel',
    trailingSections: [{ pattern: /^===\s*Merknader\s*===$/u, slug: 'merknader', title: 'Merknader' }],
    textAssetId: 'text',
    assetIds: ['text'],
    title: 'Bandamanna saga',
    author: 'Anonymous',
    translator: '',
    spinePaths: ['c1', 'c2', 'merknader'],
  }

  const parsed = parseChapteredEdition(edition, new Map([['text', apiPayload(bandamannaNon)]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['c1', 'c2', 'merknader'])
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['hdskr.: ofeigr.'])
  assert.equal(parsed.books[1].units[0].text, 'Nú kemr hann í Hrútafjǫrð.')
  assert.deepEqual(parsed.books[2].units.map((unit) => unit.text), ['Kap 1.', 'Ofeig ór Skard.', 'Tekstbrigde', 'Nokre feilar er retta.'])

  const grettisNon = `'''1.''' Önundr hèt maðr.<ref>tilf. C.</ref>

----

'''Fodnoter'''
<references />`

  const parsedGrettis = parseChapteredEdition({
    id: 'test-grettis-non',
    language: 'non',
    format: 'heimskringla-wiki',
    wikiMode: 'numbered',
    chapterLabel: 'Kapittel',
    textAssetId: 'text',
    assetIds: ['text'],
  }, new Map([['text', apiPayload(grettisNon)]]))
  assert.deepEqual(parsedGrettis.books.map((book) => book.slug), ['c1'])
  assert.deepEqual(parsedGrettis.books[0].units.map((unit) => unit.text), ['Önundr hèt maðr.'])
  assert.deepEqual(parsedGrettis.books[0].units[0].footnotes, ['tilf. C.'])
})

test('heimskringla-wiki parses Hauksbók opening chapter, italic-bearing bold rubrics, folio markers, and colon verse footnotes cleanly', () => {
  const hauksbok = `<div class="toccolours"><center>Noen spesialtegn vises ikke på iPhone/iPad.</center></div>

<center><big>'''[[Hauksbók]]'''</big>
København 1892-1896</center>

<ref>''Overskriften er ulæselig.''</ref> Olafr het herkonvngr |<ref>93b</ref> ok var hinn fysta vetr.

'''Eirikr ravdi fan''n'' Gr&#42829;nl''an''d'''

Þorvalldr hett madr.<ref>''Verset bör skrives:''<br>
::Hafa kváðu mik meiðar
::malmþings, es komk hingat.</ref>

'''Þorstein Eiriks svn feck Gvðriðar.<ref>''Punktum er tilf.''</ref> aftrgongv''r'''

Nv er fra þvi at segia.

'''Noter:'''
<references />`

  const edition = {
    id: 'test-hauksbok',
    language: 'non',
    format: 'heimskringla-wiki',
    wikiMode: 'wiki-headings',
    boldSubheadings: true,
    openingTitle: 'Upphaf',
    stripPipePageMarkers: true,
    textAssetId: 'text',
    assetIds: ['text'],
    title: 'Eiríks saga rauða',
    author: 'Anonymous',
    translator: '',
    spinePaths: [
      'upphaf',
      'eirikr-ravdi-fann-gr-nland',
      'thorstein-eiriks-svn-feck-gvdridar-aftrgongvr',
    ],
  }

  const assets = new Map([['text', apiPayload(hauksbok)]])
  const parsed = parseChapteredEdition(edition, assets)
  assert.deepEqual(parsed.books.map((book) => book.slug), edition.spinePaths)
  assert.equal(parsed.books[0].title, 'Upphaf')
  assert.equal(parsed.books[0].units[0].text, 'Olafr het herkonvngr ok var hinn fysta vetr.')
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['Overskriften er ulæselig.'])
  assert.equal(parsed.books[1].title, 'Eirikr ravdi fann Grꝍnland')
  assert.deepEqual(parsed.books[1].units[0].footnotes, ['Verset bör skrives: Hafa kváðu mik meiðar malmþings, es komk hingat.'])
  assert.equal(parsed.books[2].title, 'Þorstein Eiriks svn feck Gvðriðar. aftrgongvr')
  assert.deepEqual(parsed.books[2].units[0].footnotes, ['Punktum er tilf.'])
  assert.deepEqual(strayControlCharacters(parsed), [])

  const validated = validateChapteredEdition(edition, assets, {
    books: 3,
    firstBook: 'upphaf',
    lastBook: 'thorstein-eiriks-svn-feck-gvdridar-aftrgongvr',
    units: 3,
    words: 17,
    footnotes: 3,
    divisionsSha256: chapteredDivisionDigest(parsed),
    title: 'Eiríks saga rauða',
    author: 'Anonymous',
    translator: '',
    samples: [
      ['upphaf', 1, 'Olafr het herkonvngr ok var hinn fysta v'],
      ['eirikr-ravdi-fann-gr-nland', 1, 'Þorvalldr hett madr.'],
      ['thorstein-eiriks-svn-feck-gvdridar-aftrgongvr', 1, 'Nv er fra þvi at segia.'],
    ],
  })
  assert.deepEqual(validated, { books: 3, units: 3, words: 17, footnotes: 3 })
})
