// Verification for the 20 strictly public-domain sagadb.org EPUB editions
// (4 Norwegian + 16 Modern Icelandic) added across 16 existing Viking saga Works.

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import {
  chapteredDivisionDigest,
  chapteredProseStructure,
  parseChapteredEdition,
  printedDivisionLabels,
} from '../server/corpus/chaptered-prose.mjs'
import { listEditionsByResource } from '../server/corpus/corpus-registry.mjs'
import { HISTORICAL_LITERATURE_WORKS, historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { describeResourcePlacement } from '../server/resource-categories.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'
import { editionTextLanguage } from '../src/domain/text-direction.ts'

const EXPECTED_EDITIONS = [
  // 4 Norwegian (2 Nynorsk + 2 Bokmål)
  { workId: 'njals-saga', resourceId: 'njals-saga-nno', editionId: 'aasmundstad-sagadb-njals-saga', language: 'nno', languageName: 'Norwegian (Nynorsk)', slug: 'brennu-njals_saga', ext: 'no', books: 159, translatorDied: '1925' },
  { workId: 'laxdaela-saga', resourceId: 'laxdaela-saga-nno', editionId: 'frich-sagadb-laxdaela-saga', language: 'nno', languageName: 'Norwegian (Nynorsk)', slug: 'laxdaela_saga', ext: 'no', books: 78, translatorDied: '1927' },
  { workId: 'faereyinga-saga', resourceId: 'faereyinga-saga-nob', editionId: 'bugge-sagadb-faereyinga-saga', language: 'nob', languageName: 'Norwegian (Bokmål)', slug: 'faereyinga_saga', ext: 'no', books: 56, translatorDied: '1929' },
  { workId: 'eiriks-saga-rauda', resourceId: 'eiriks-saga-rauda-nob', editionId: 'storm-sagadb-eiriks-saga-rauda', language: 'nob', languageName: 'Norwegian (Bokmål)', slug: 'eiriks_saga_rauda', ext: 'no', books: 14, translatorDied: '1903' },
  // 16 Modern Icelandic
  { workId: 'njals-saga', resourceId: 'njals-saga-isl', editionId: 'sagadb-isl-njals-saga', language: 'isl', languageName: 'Icelandic', slug: 'brennu-njals_saga', ext: 'is', books: 159 },
  { workId: 'laxdaela-saga', resourceId: 'laxdaela-saga-isl', editionId: 'sagadb-isl-laxdaela-saga', language: 'isl', languageName: 'Icelandic', slug: 'laxdaela_saga', ext: 'is', books: 88 },
  { workId: 'faereyinga-saga', resourceId: 'faereyinga-saga-isl', editionId: 'sagadb-isl-faereyinga-saga', language: 'isl', languageName: 'Icelandic', slug: 'faereyinga_saga', ext: 'is', books: 59 },
  { workId: 'eiriks-saga-rauda', resourceId: 'eiriks-saga-rauda-isl', editionId: 'sagadb-isl-eiriks-saga-rauda', language: 'isl', languageName: 'Icelandic', slug: 'eiriks_saga_rauda', ext: 'is', books: 14 },
  { workId: 'egils-saga', resourceId: 'egils-saga-isl', editionId: 'sagadb-isl-egils-saga', language: 'isl', languageName: 'Icelandic', slug: 'egils_saga', ext: 'is', books: 90 },
  { workId: 'eyrbyggja-saga', resourceId: 'eyrbyggja-saga-isl', editionId: 'sagadb-isl-eyrbyggja-saga', language: 'isl', languageName: 'Icelandic', slug: 'eyrbyggja_saga', ext: 'is', books: 66 },
  { workId: 'grettis-saga', resourceId: 'grettis-saga-isl', editionId: 'sagadb-isl-grettis-saga', language: 'isl', languageName: 'Icelandic', slug: 'grettis_saga', ext: 'is', books: 93 },
  { workId: 'gisla-saga', resourceId: 'gisla-saga-isl', editionId: 'sagadb-isl-gisla-saga', language: 'isl', languageName: 'Icelandic', slug: 'gisla_saga_surssonar', ext: 'is', books: 38 },
  { workId: 'gunnlaugs-saga', resourceId: 'gunnlaugs-saga-isl', editionId: 'sagadb-isl-gunnlaugs-saga', language: 'isl', languageName: 'Icelandic', slug: 'gunnlaugs_saga_ormstungu', ext: 'is', books: 13 },
  { workId: 'viga-glums-saga', resourceId: 'viga-glums-saga-isl', editionId: 'sagadb-isl-viga-glums-saga', language: 'isl', languageName: 'Icelandic', slug: 'viga-glums_saga', ext: 'is', books: 28 },
  { workId: 'kormaks-saga', resourceId: 'kormaks-saga-isl', editionId: 'sagadb-isl-kormaks-saga', language: 'isl', languageName: 'Icelandic', slug: 'kormaks_saga', ext: 'is', books: 27 },
  { workId: 'heidarviga-saga', resourceId: 'heidarviga-saga-isl', editionId: 'sagadb-isl-heidarviga-saga', language: 'isl', languageName: 'Icelandic', slug: 'heidarviga_saga', ext: 'is', books: 44 },
  { workId: 'havardar-saga', resourceId: 'havardar-saga-isl', editionId: 'sagadb-isl-havardar-saga', language: 'isl', languageName: 'Icelandic', slug: 'havardar_saga_isfirdings', ext: 'is', books: 24 },
  { workId: 'viglundar-saga', resourceId: 'viglundar-saga-isl', editionId: 'sagadb-isl-viglundar-saga', language: 'isl', languageName: 'Icelandic', slug: 'viglundar_saga', ext: 'is', books: 23 },
  { workId: 'haensna-thoris-saga', resourceId: 'haensna-thoris-saga-isl', editionId: 'sagadb-isl-haensna-thoris-saga', language: 'isl', languageName: 'Icelandic', slug: 'haensna-thoris_saga', ext: 'is', books: 17 },
  { workId: 'bandamanna-saga', resourceId: 'bandamanna-saga-isl', editionId: 'sagadb-isl-bandamanna-saga', language: 'isl', languageName: 'Icelandic', slug: 'bandamanna_saga', ext: 'is', books: 12 },
]

const EXISTING_BASE_RESOURCES = [
  'njals-saga', 'njals-saga-fra', 'laxdaela-saga', 'faereyinga-saga', 'eiriks-saga-rauda',
  'egils-saga', 'eyrbyggja-saga', 'grettis-saga', 'gisla-saga', 'gunnlaugs-saga',
  'viga-glums-saga', 'kormaks-saga', 'heidarviga-saga', 'havardar-saga', 'viglundar-saga',
  'haensna-thoris-saga', 'bandamanna-saga',
]

// Minimal stored (method 0) ZIP builder for synthetic sagadb-style EPUB tests without network access.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function buildStoredZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    locals.push(local, nameBytes, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + data.length
  }
  const centralDir = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDir, eocd])
}

function buildSagadbEpub({ title, chapters }) {
  const manifestItems = chapters
    .map((chapter) => `<item id="ch${chapter.number}" href="${chapter.number}.xhtml" media-type="application/xhtml+xml" />`)
    .join('\n')
  const spineItems = chapters
    .map((chapter) => `<itemref idref="ch${chapter.number}" />`)
    .join('\n')
  const navPoints = chapters
    .map((chapter, index) => `<navPoint id="np-${chapter.number}" playOrder="${index + 1}"><navLabel><text>Chapter ${chapter.number}</text></navLabel><content src="${chapter.number}.xhtml"/></navPoint>`)
    .join('\n')
  const files = [
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['OPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>Anonymous</dc:creator><dc:rights>This text is in the public domain</dc:rights></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${manifestItems}</manifest><spine toc="ncx">${spineItems}</spine></package>`],
    ['OPS/toc.ncx', `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${navPoints}</navMap></ncx>`],
    ...chapters.map((chapter) => [
      `OPS/${chapter.number}.xhtml`,
      `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h2 id="${chapter.number}">${chapter.heading}</h2>${chapter.paragraphs.map((text) => `<p>${text}</p>`).join('')}</body></html>`,
    ]),
  ]
  return buildStoredZip(files)
}

test('all 20 strictly public-domain sagadb.org EPUB editions are wired cleanly with verified pins', () => {
  assert.equal(EXPECTED_EDITIONS.length, 20)
  assert.equal(EXPECTED_EDITIONS.filter((entry) => entry.ext === 'no').length, 4)
  assert.equal(EXPECTED_EDITIONS.filter((entry) => entry.ext === 'is').length, 16)

  for (const expected of EXPECTED_EDITIONS) {
    const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === expected.workId)
    assert.ok(work, `work ${expected.workId} exists`)
    const edition = historicalLiteratureEdition(expected.workId, expected.editionId)
    assert.ok(edition, `edition ${expected.editionId} exists on ${expected.workId}`)
    assert.equal(edition.resourceId, expected.resourceId)
    assert.equal(edition.language, expected.language)
    assert.equal(edition.format, 'epub')
    assert.equal(edition.textAssetId, 'epub')
    assert.deepEqual(edition.assetIds, ['epub'])
    assert.deepEqual(edition.divisionLevels, [2])
    assert.equal(edition.spinePaths.length, expected.books, `${expected.resourceId} spinePaths length`)

    const resource = findResourceDefinition(expected.resourceId)
    assert.ok(resource, `catalog resource ${expected.resourceId} exists`)
    assert.equal(resource.kind, 'corpus')
    assert.equal(resource.language, expected.language)
    assert.equal(resource.languageName, expected.languageName)
    assert.equal(resource.sourceName, 'Icelandic Saga Database')
    assert.equal(resource.sourceUrl, `https://sagadb.org/${expected.slug}.${expected.ext}`)
    assert.equal(resource.reviewedVersion, resource.publishedVersion)
    assert.equal(Boolean(resource.nonCommercial), false, `${expected.resourceId} is public domain`)
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes, `${expected.resourceId} requiredDiskBytes >= download`)

    // Strictly PD: NEVER include sagadb.org's copyrighted .on.epub files.
    assert.equal(resource.assets.length, 1, `${expected.resourceId} has one EPUB asset`)
    const [asset] = resource.assets
    assert.equal(asset.id, 'epub')
    assert.equal(asset.url, `https://sagadb.org/files/epub/${expected.slug}.${expected.ext}.epub`)
    assert.doesNotMatch(asset.url, /\.on\.epub$/u)
    assert.match(asset.sha256, /^[0-9a-f]{64}$/u)
    assert.ok(asset.bytes > 20_000, `${expected.resourceId} bytes > 20 KB`)
    assert.equal(resource.estimatedDownloadBytes, asset.bytes)

    if (expected.translatorDied) {
      assert.ok(resource.rights.includes(expected.translatorDied), `${expected.resourceId} rights record translator death year ${expected.translatorDied}`)
    } else {
      assert.match(resource.rights, /pre-1903 public-domain editions/u, `${expected.resourceId} rights record pre-1903 PD derivation`)
    }

    // Validator pin integrity.
    const { validator } = resource
    assert.equal(validator.kind, 'chaptered-prose')
    assert.equal(validator.workId, expected.workId)
    assert.equal(validator.editionId, expected.editionId)
    assert.equal(validator.books, expected.books)
    assert.equal(validator.firstBook, edition.spinePaths[0])
    assert.equal(validator.lastBook, edition.spinePaths.at(-1))
    assert.ok(validator.units > 0 && validator.words > 5_000, `${expected.resourceId} has real unit & word counts`)
    assert.equal(validator.footnotes, 0)
    assert.match(validator.divisionsSha256, /^[0-9a-f]{64}$/u)
    assert.ok(validator.title.length > 0 && validator.author === 'Anonymous')
    assert.equal(validator.samples.length, 3)
    assert.equal(validator.samples[0][0], validator.firstBook)
    assert.equal(validator.samples[2][0], validator.lastBook)
    for (const [slug, unitNumber, opening] of validator.samples) {
      assert.ok(edition.spinePaths.includes(slug), `${expected.resourceId} sample ${slug} is in spinePaths`)
      assert.ok(Number.isInteger(unitNumber) && unitNumber >= 1)
      assert.ok(typeof opening === 'string' && opening.length >= 5)
    }

    // Same shelf category as the base English resource.
    const baseResource = findResourceDefinition(expected.workId)
    assert.equal(
      describeResourcePlacement(resource).category.id,
      describeResourcePlacement(baseResource).category.id,
      `${expected.resourceId} shares shelf with ${expected.workId}`,
    )
  }
})

test('zero sagadb.org Old Norse (.on.epub) files exist anywhere in the catalog and existing editions remain untouched', () => {
  const forbidden = releaseResourceCatalog.flatMap((resource) => resource.assets
    .filter((asset) => typeof asset.url === 'string' && /sagadb\.org.*\.on\.epub/iu.test(asset.url))
    .map((asset) => `${resource.id}:${asset.url}`))
  assert.deepEqual(forbidden, [])

  for (const id of EXISTING_BASE_RESOURCES) {
    const resource = findResourceDefinition(id)
    assert.ok(resource, `existing resource ${id} stays present`)
  }
  // English remains editions[0] on all 16 works, and French stays editions[1] on Njáls saga.
  const workIds = [...new Set(EXPECTED_EDITIONS.map((entry) => entry.workId))]
  assert.equal(workIds.length, 16)
  for (const workId of workIds) {
    const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === workId)
    assert.equal(work.editions[0].resourceId, workId, `${workId} keeps primary English edition first`)
    assert.equal(work.editions[0].language, 'eng')
  }
  const njal = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === 'njals-saga')
  assert.deepEqual(njal.editions.map((edition) => edition.resourceId), ['njals-saga', 'njals-saga-fra', 'njals-saga-nno', 'njals-saga-isl'])
  for (const id of ['njals-saga', 'njals-saga-fra', 'njals-saga-nno', 'njals-saga-isl']) {
    assert.equal(describeResourcePlacement(findResourceDefinition(id)).work?.id, 'njals-saga', `${id} belongs to njals-saga work`)
  }
})

test('corpus registry and BCP 47 language helpers recognize every new Norwegian and Icelandic edition', () => {
  const byResource = listEditionsByResource(releaseResourceCatalog)
  for (const expected of EXPECTED_EDITIONS) {
    const editions = byResource.get(expected.resourceId)
    assert.ok(Array.isArray(editions) && editions.length === 1, `${expected.resourceId} exposes 1 edition`)
    assert.equal(editions[0].id, expected.editionId)
    assert.equal(editions[0].workId, expected.workId)
    assert.equal(editions[0].language, expected.language)
    assert.equal(editions[0].languageName, expected.languageName)
  }
  assert.deepEqual(editionTextLanguage('nob'), { lang: 'nb', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('nno'), { lang: 'nn', dir: 'ltr' })
  assert.deepEqual(editionTextLanguage('isl'), { lang: 'is', dir: 'ltr' })
})

test('sagadb-style Norwegian and Icelandic EPUBs parse with native printed chapter labels, skip empty chapters, and validate cleanly', () => {
  const norwegianEpub = buildSagadbEpub({
    title: 'Færøingernes saga',
    chapters: [
      { number: 1, heading: 'Kapittel 1', paragraphs: ['Der var engang en mand ved navn Grim Kamban.'] },
      { number: 2, heading: 'Kapittel 2', paragraphs: [] },
      { number: 3, heading: 'Kapittel 3', paragraphs: ['Trond i Gata var en stor høvding paa Færøerne.'] },
    ],
  })
  const icelandicEpub = buildSagadbEpub({
    title: 'Færeyinga saga',
    chapters: [
      { number: 1, heading: '1. kafli', paragraphs: ['Maður er nefndur Grímur kamban; hann byggði fyrstur manna Færeyjar.'] },
      { number: 2, heading: '2. kafli', paragraphs: ['Brestir og Beinir hétu bræður tveir.'] },
      { number: 3, heading: '3. kafli', paragraphs: ['Þrándur í Götu var mikill höfðingi í Færeyjum.'] },
    ],
  })

  const nobEdition = {
    id: 'test-nob',
    label: 'Bugge translation',
    language: 'nob',
    format: 'epub',
    textAssetId: 'epub',
    assetIds: ['epub'],
    divisionLevels: [2],
    spinePaths: ['c1', 'c3'],
  }
  const islEdition = {
    id: 'test-isl',
    label: 'Modern Icelandic text',
    language: 'isl',
    format: 'epub',
    textAssetId: 'epub',
    assetIds: ['epub'],
    divisionLevels: [2],
    spinePaths: ['c1', 'c2', 'c3'],
  }

  const parsedNob = parseChapteredEdition(nobEdition, new Map([['epub', norwegianEpub]]))
  const parsedIsl = parseChapteredEdition(islEdition, new Map([['epub', icelandicEpub]]))

  assert.deepEqual(parsedNob.books.map((book) => [book.slug, book.title]), [
    ['c1', 'Kapittel 1'],
    ['c3', 'Kapittel 3'],
  ])
  assert.deepEqual(parsedIsl.books.map((book) => [book.slug, book.title]), [
    ['c1', '1. kafli'],
    ['c2', '2. kafli'],
    ['c3', '3. kafli'],
  ])
  assert.equal(printedDivisionLabels(parsedNob).get('c1'), 'Kapittel 1')
  assert.equal(printedDivisionLabels(parsedIsl).get('c1'), '1. kafli')

  const nobStruct = chapteredProseStructure(parsedNob)
  assert.deepEqual(validateChapteredEdition(nobEdition, new Map([['epub', norwegianEpub]]), {
    books: 2,
    firstBook: 'c1',
    lastBook: 'c3',
    units: nobStruct.units,
    words: nobStruct.words,
    footnotes: 0,
    divisionsSha256: chapteredDivisionDigest(parsedNob),
    title: 'Færøingernes saga',
    author: 'Anonymous',
    samples: [
      ['c1', 1, 'Der var engang en mand'],
      ['c3', 1, 'Trond i Gata var en stor'],
    ],
  }), { books: 2, units: nobStruct.units, words: nobStruct.words, footnotes: 0 })

  const adapter = buildChapteredProseAdapter({
    corpusId: 'test-sagas',
    label: 'Test sagas',
    works: [{
      id: 'faereyinga-saga',
      title: 'Færeyinga saga',
      authors: ['Anonymous'],
      originalLanguage: 'non',
      editions: [nobEdition, islEdition],
    }],
  })
  const nobRead = adapter.parseEdition([{ assetId: 'epub', bytes: norwegianEpub }], { workId: 'faereyinga-saga', id: 'test-nob' })
  const islRead = adapter.parseEdition([{ assetId: 'epub', bytes: icelandicEpub }], { workId: 'faereyinga-saga', id: 'test-isl' })
  assert.equal(adapter.describeScope({ work: 'faereyinga-saga', book: 'c1' }, undefined, nobRead), 'Kapittel 1')
  assert.equal(adapter.describeScope({ work: 'faereyinga-saga', book: 'c1' }, undefined, islRead), '1. kafli')
  assert.equal(adapter.describeScope({ work: 'faereyinga-saga', book: 'c3' }, undefined, nobRead), 'Kapittel 3')
  assert.equal(adapter.describeScope({ work: 'faereyinga-saga', book: 'c3' }, undefined, islRead), '3. kafli')
})
