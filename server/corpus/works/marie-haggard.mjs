// Marie: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MARIE_HAGGARD_ASSETS, DOWNLOAD_BYTES as MARIE_HAGGARD_DOWNLOAD_BYTES } from '../sources/marie-haggard-source.mjs'

export const WORK = {
  id: 'marie-haggard',
  title: 'Marie',
  authors: ['H. Rider Haggard'],
  originalLanguage: 'eng',
  firstPublished: 1912,
  editions: [{
    id: 'gutenberg-marie-haggard',
    resourceId: 'marie-haggard',
    label: 'Project Gutenberg 1690',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: MARIE_HAGGARD_ASSETS[0].id,
    assetIds: [MARIE_HAGGARD_ASSETS[0].id],
    spinePaths: [
      'dedication', 'preface', 'editor-s-note', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11',
      'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21',
    ],
  }],
}

export const RESOURCE = {
  id: 'marie-haggard',
  shelf: { author: 'H. Rider Haggard', region: 'Africa', setting: 'Cape Colony, the Great Trek and Natal', startYear: 1835, endYear: 1838 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Marie',
  summary: 'H. Rider Haggard’s novel of the young Allan Quatermain in the Great Trek, to the death of Piet Retief at Dingane’s kraal in 1838.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1690',
  reviewedVersion: 'eBook #1690 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #1690 as HTML, read on 2026-12-14',
  rights: 'Public domain: H. Rider Haggard died in 1925; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Marie by H. Rider Haggard; electronic text from Project Gutenberg.',
  scope: 'The dedication, preface, editor’s note and 21 chapters in 1,917 paragraphs and 103,823 words, with 3 notes',
  estimatedDownloadBytes: MARIE_HAGGARD_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Marie reading', 'Marie search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'marie-haggard',
    editionId: 'gutenberg-marie-haggard',
    books: 24,
    firstBook: 'dedication',
    lastBook: 'c21',
    units: 1917,
    words: 103_823,
    footnotes: 3,
    divisionsSha256: 'ce714911970e5fdcba43f4076d2b7c1dc09ddbc4621f759e43a67763fcbc8b7c',
    title: 'Marie',
    author: 'H. Rider Haggard',
    samples: [
      ['dedication', 1, 'Ditchingham, 1912.'],
      ['c10', 1, 'Now, when the Hottentot’s story was fini'],
      ['c21', 119, 'ALLAN QUATERMAIN.'],
    ],
  },
  assets: MARIE_HAGGARD_ASSETS,
}
