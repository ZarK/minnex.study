// The Fair God: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as THE_FAIR_GOD_ASSETS, DOWNLOAD_BYTES as THE_FAIR_GOD_DOWNLOAD_BYTES } from '../sources/the-fair-god-source.mjs'

export const WORK = {
  id: 'the-fair-god',
  title: 'The Fair God',
  authors: ['Lew Wallace'],
  originalLanguage: 'eng',
  firstPublished: 1873,
  editions: [{
    id: 'gutenberg-the-fair-god',
    resourceId: 'the-fair-god',
    label: 'Project Gutenberg 43340',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: THE_FAIR_GOD_ASSETS[0].id,
    assetIds: [THE_FAIR_GOD_ASSETS[0].id],
    // The file sets all its notes in one block.
    noteParagraphs: true,
    spinePaths: [
      'note-by-the-author', 'introductory', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6', 'b1/c7', 'b1/c8',
      'b1/c9', 'b1/c10', 'b1/c11', 'b1/c12', 'b1/c13', 'b2/c1', 'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6',
      'b2/c7', 'b2/c8', 'b2/c9', 'b2/c10', 'b2/c11', 'b3/c1', 'b3/c2', 'b3/c3', 'b3/c4', 'b4/c1', 'b4/c2', 'b4/c3',
      'b4/c4', 'b4/c5', 'b4/c6', 'b4/c7', 'b4/c8', 'b5/c1', 'b5/c2', 'b5/c3', 'b5/c4', 'b5/c5', 'b5/c6', 'b5/c7',
      'b5/c8', 'b5/c9', 'b5/c10', 'b5/c11', 'b6/c1', 'b6/c2', 'b6/c3', 'b6/c4', 'b6/c5', 'b6/c6', 'b6/c7', 'b6/c8',
      'b6/c9', 'b6/c10', 'b6/c11', 'b7/c1', 'b7/c2', 'b7/c3', 'b7/c4', 'b7/c5', 'b7/c6', 'b7/c7', 'b7/c8', 'b7/c9',
      'b7/c10', 'b7/c11', 'b7/c12', 'b7/c13', 'b7/c14', 'b7/c15', 'b7/c16', 'b7/c17', 'b7/c18',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-fair-god',
  shelf: { author: 'Lew Wallace', region: 'North America', setting: 'Tenochtitlan, Mexico', startYear: 1519, endYear: 1520 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Fair God',
  summary: 'Lew Wallace’s novel of the Spanish conquest of Mexico, from the coming of Cortés to the Noche Triste, told from the side of the Aztecs.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/43340',
  reviewedVersion: 'eBook #43340 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #43340 as HTML, read on 2026-12-14',
  rights: 'Public domain: Lew Wallace died in 1905; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Fair God; or, The Last of the ’Tzins by Lew Wallace; electronic text from Project Gutenberg.',
  scope: 'The author’s note, the introductory and seven books in 76 chapters, 4,268 paragraphs and 176,440 words, with 53 notes',
  estimatedDownloadBytes: THE_FAIR_GOD_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Fair God reading', 'The Fair God search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-fair-god',
    editionId: 'gutenberg-the-fair-god',
    books: 78,
    firstBook: 'note-by-the-author',
    lastBook: 'b7/c18',
    units: 4268,
    words: 176_440,
    footnotes: 53,
    divisionsSha256: '4bd5ccd3613d37d0153d53853ccd44f1128563b44978dbaf1f0666381b154632',
    title: 'The Fair God: or the Last of the \'Tzins, by Lew Wallace: a Project Gutenberg eBook.',
    samples: [
      ['note-by-the-author', 1, 'A personal experience, though ever so pl'],
      ['b5/c2', 1, '“It is done!” said the ’tzin, in a whisp'],
      ['b7/c18', 134, 'The translator has nothing to add to the'],
    ],
  },
  assets: THE_FAIR_GOD_ASSETS,
}
