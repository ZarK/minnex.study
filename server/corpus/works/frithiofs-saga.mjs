// Friðþjófs saga: the Work, its editions in English and Norwegian Bokmål, and the catalog entries
// the Library offers them under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as FRITHIOFS_SAGA_ASSETS, DOWNLOAD_BYTES as FRITHIOFS_SAGA_DOWNLOAD_BYTES } from '../sources/frithiofs-saga-source.mjs'
import { ASSETS as FRITHIOFS_SAGA_NOB_ASSETS, DOWNLOAD_BYTES as FRITHIOFS_SAGA_NOB_DOWNLOAD_BYTES } from '../sources/frithiofs-saga-nob-source.mjs'
import { chapterRange } from './shared/headings.mjs'

const FRITHIOF_SECTIONS = [
  { pattern: /^CHAPTER ([IVXLC]+)\.\s+(.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${romanNumeralValue(match[1])}: ${match[2]}`, wraps: true },
]

export const WORK = {
  id: 'frithiofs-saga',
  title: 'Friðþjófs saga',
  originalTitle: 'Friðþjófs saga ins frœkna',
  authors: ['Anonymous'],
  originalLanguage: 'non',
  firstPublished: 1300,
  editions: [{
    id: 'magnusson-morris-gutenberg-frithiofs-saga',
    resourceId: 'frithiofs-saga',
    label: 'Magnússon and Morris translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: FRITHIOF_SECTIONS,
    // The file's own title lines and its transcriber's note.
    leaveOut: /^(?:Translated From The Icelandic By|1875$|\[Transcriber)/u,
    verseIndent: 5,
    spinePaths: chapterRange(15),
  }, {
    id: 'bugge-1901-frithiofs-nob',
    resourceId: 'frithiofs-saga-nob',
    label: 'Sagaen om Fridtjov den frøkne, Alexander Bugge translation (1901, heimskringla.no)',
    language: 'nob',
    format: 'heimskringla-wiki',
    wikiMode: 'single',
    slug: 'saga',
    divisionTitle: 'Sagaen om Fridtjov den frøkne',
    trailingSections: [{ pattern: /^'''Anmerkninger:'''$/u, slug: 'anmerkninger', title: 'Anmerkninger' }],
    textAssetId: 'text',
    assetIds: ['text'],
    title: 'Sagaen om Fridtjov den frøkne',
    author: 'Anonymous',
    translator: 'Alexander Bugge',
    spinePaths: ['saga', 'anmerkninger'],
  }],
}

const SHELF = { author: 'Anonymous', region: 'Europe', setting: 'Sogn in Norway, and Orkney', startYear: 750, endYear: 800 }

export const RESOURCES = [{
  id: 'frithiofs-saga',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'Friðþjófs saga (The Story of Frithiof the Bold)',
  summary: 'The legendary saga of Frithiof of Sogn and his love for Ingibiorg, King Beli’s daughter, in Eiríkr Magnússon and William Morris’s English of 1875.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/24420',
  reviewedVersion: 'eBook #24420 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #24420 as plain text, read on 2026-12-14',
  rights: 'Public domain: the saga is medieval and its years on the shelf are those tradition gives a legend, and William Morris died in 1896 and Eiríkr Magnússon in 1913; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Story of Frithiof the Bold, translated by Eiríkr Magnússon and William Morris (Three Northern Love Stories, 1875); electronic text from Project Gutenberg.',
  scope: 'The saga in 15 chapters, in 278 paragraphs and 9,007 words',
  estimatedDownloadBytes: FRITHIOFS_SAGA_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Friðþjófs saga (The Story of Frithiof the Bold) reading', 'Friðþjófs saga (The Story of Frithiof the Bold) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'frithiofs-saga',
    editionId: 'magnusson-morris-gutenberg-frithiofs-saga',
    books: 15,
    firstBook: 'c1',
    lastBook: 'c15',
    units: 278,
    words: 9007,
    footnotes: 0,
    divisionsSha256: 'bb4c66cf5c50726c6f5b929f9cf6afb484f886895c77b0840ab7731b1eb01868',
    title: 'The Story Of Frithiof The Bold',
    author: 'Anonymous',
    translator: 'Eirikr Magnusson and William Morris',
    samples: [
      ['c1', 1, 'Thus beginneth the tale, telling how tha'],
      ['c8', 1, 'Now shall it be told of what came to pas'],
      ['c15', 7, 'AND SO HERE ENDETH THE STORY OF FRITHIOF'],
    ],
  },
  assets: FRITHIOFS_SAGA_ASSETS,
}, {
  id: 'frithiofs-saga-nob',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'nob',
  languageName: 'Norwegian (Bokmål)',
  title: 'Sagaen om Fridtjov den frøkne (Bokmål)',
  summary: 'The legendary saga of Frithiof of Sogn and Ingebjørg, translated into Norwegian by Alexander Bugge in 1901.',
  sourceName: 'heimskringla.no',
  sourceUrl: 'https://heimskringla.no/wiki/Sagaen_om_Fridtjov_den_fr%C3%B8kne',
  reviewedVersion: 'heimskringla.no MediaWiki revision 80258 as read on 2026-12-28',
  publishedVersion: 'heimskringla.no MediaWiki revision 80258 as read on 2026-12-28',
  rights: 'Public domain: the saga is medieval and Alexander Bugge died in 1929; the 1901 edition is free under life-plus-70 and US pre-1931 public-domain terms.',
  attribution: 'Sagaen om Fridtjov den frøkne, oversat af Alexander Bugge (H. Aschehoug & Co., Kristiania, 1901); electronic text from heimskringla.no.',
  scope: 'The complete saga and Bugge’s explanatory endnotes in 2 divisions, 116 paragraphs and stanzas, and 8,557 words, with 8 notes, in Norwegian Bokmål/Riksmål',
  estimatedDownloadBytes: FRITHIOFS_SAGA_NOB_DOWNLOAD_BYTES,
  requiredDiskBytes: 1_000_000,
  dependentCapabilities: ['Sagaen om Fridtjov den frøkne (Bokmål) reading', 'Sagaen om Fridtjov den frøkne (Bokmål) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'frithiofs-saga',
    editionId: 'bugge-1901-frithiofs-nob',
    books: 2,
    firstBook: 'saga',
    lastBook: 'anmerkninger',
    units: 116,
    words: 8557,
    footnotes: 8,
    divisionsSha256: '70bb702459aedbb1f7e3240b6db55f61eaff998846ac6eafc7a66f7313fe2c2f',
    title: 'Sagaen om Fridtjov den frøkne',
    author: 'Anonymous',
    translator: 'Alexander Bugge',
    samples: [
      ['saga', 1, 'Der var engang en konge, som hed Bele. H'],
      ['saga', 40, 'Hil dig Ellide,\nil over bølgen,\nbryd tro'],
      ['anmerkninger', 1, 'Til side 3.'],
    ],
  },
  assets: FRITHIOFS_SAGA_NOB_ASSETS,
}]
