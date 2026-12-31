// De Kerels van Vlaanderen: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as DE_KERELS_VAN_VLAANDEREN_ASSETS,
  DOWNLOAD_BYTES as DE_KERELS_VAN_VLAANDEREN_DOWNLOAD_BYTES,
} from '../sources/de-kerels-van-vlaanderen-source.mjs'

// Twenty-seven chapters under their numbers; the author's notes stand under each chapter and go
// back to the paragraphs that cite them.
const KERELS_SECTIONS = [
  { pattern: /^([IVXLC]+)\.?$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[1] },
]

export const WORK = {
  id: 'de-kerels-van-vlaanderen',
  title: 'De Kerels van Vlaanderen',
  authors: ['Hendrik Conscience'],
  originalLanguage: 'nld',
  firstPublished: 1871,
  editions: [{
    id: 'dutch-gutenberg-de-kerels-van-vlaanderen',
    resourceId: 'de-kerels-van-vlaanderen',
    label: 'Dutch original (Project Gutenberg)',
    language: 'nld',
    format: 'gutenberg-text',
    textAssetId: DE_KERELS_VAN_VLAANDEREN_ASSETS[0].id,
    assetIds: [DE_KERELS_VAN_VLAANDEREN_ASSETS[0].id],
    encoding: 'utf8',
    sections: KERELS_SECTIONS,
    // The heading over each chapter's notes, the plates, and the word that ends the book.
    leaveOut: /^(?:VOETNOTEN:|EINDE\.|\[Illustratie[^\]]*\]?)$/u,
    notesOverParagraphs: true,
    characters: [[/_+/gu, '']],
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27',
    ],
  }],
}

export const RESOURCE = {
  id: 'de-kerels-van-vlaanderen',
  shelf: { author: 'Hendrik Conscience', region: 'Europe', setting: 'Bruges, Flanders', startYear: 1127, endYear: 1128 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'nld',
  languageName: 'Dutch',
  title: 'De Kerels van Vlaanderen',
  summary: 'Hendrik Conscience’s novel of the free Kerels of Flanders and the murder of Count Charles the Good at Bruges in 1127, in the author’s own Dutch, with his notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/13625',
  reviewedVersion: 'eBook #13625 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #13625 as plain text, read on 2026-12-14',
  rights: 'Public domain: Hendrik Conscience died in 1883; the Project Gutenberg license applies to the ebook file.',
  attribution: 'De Kerels van Vlaanderen by Hendrik Conscience; electronic text from Project Gutenberg.',
  scope: '27 chapters in 4,731 paragraphs and 165,485 words, with 100 notes, in Dutch',
  estimatedDownloadBytes: DE_KERELS_VAN_VLAANDEREN_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['De Kerels van Vlaanderen reading', 'De Kerels van Vlaanderen search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'de-kerels-van-vlaanderen',
    editionId: 'dutch-gutenberg-de-kerels-van-vlaanderen',
    books: 27,
    firstBook: 'c1',
    lastBook: 'c27',
    units: 4731,
    words: 165_485,
    footnotes: 100,
    divisionsSha256: '45c01c2bd5624263d6685631164ce3f424b5e673ed6080a2d3dbe746aa8cbcb0',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Op eenen herfstmorgen van het jaar 1126 '],
      ['c14', 1, 'Robrecht Sneloghe lag nog te bed. De ont'],
      ['c27', 260, 'Zijn wij niet de zonen, de rechtstreeksc'],
    ],
  },
  assets: DE_KERELS_VAN_VLAANDEREN_ASSETS,
}
