// Nada the Lily: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as NADA_THE_LILY_ASSETS, DOWNLOAD_BYTES as NADA_THE_LILY_DOWNLOAD_BYTES } from '../sources/nada-the-lily-source.mjs'

export const WORK = {
  id: 'nada-the-lily',
  title: 'Nada the Lily',
  authors: ['H. Rider Haggard'],
  originalLanguage: 'eng',
  firstPublished: 1892,
  editions: [{
    id: 'gutenberg-nada-the-lily',
    resourceId: 'nada-the-lily',
    label: 'Project Gutenberg 1207',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: NADA_THE_LILY_ASSETS[0].id,
    assetIds: [NADA_THE_LILY_ASSETS[0].id],
    spinePaths: [
      'dedication', 'preface', 'introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11',
      'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26',
      'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36',
    ],
  }],
}

export const RESOURCE = {
  id: 'nada-the-lily',
  shelf: { author: 'H. Rider Haggard', region: 'Africa', setting: 'Zululand', startYear: 1816, endYear: 1840 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Nada the Lily',
  summary: 'H. Rider Haggard’s tale of the Zulu kingdom under Shaka and Dingane, told by the old witch-doctor Mopo.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1207',
  reviewedVersion: 'eBook #1207 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #1207 as HTML, read on 2026-12-14',
  rights: 'Public domain: H. Rider Haggard died in 1925; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Nada the Lily by H. Rider Haggard; electronic text from Project Gutenberg.',
  scope: 'The dedication, preface, introduction and 36 chapters in 1,845 paragraphs and 116,206 words, with 16 notes',
  estimatedDownloadBytes: NADA_THE_LILY_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Nada the Lily reading', 'Nada the Lily search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'nada-the-lily',
    editionId: 'gutenberg-nada-the-lily',
    books: 39,
    firstBook: 'dedication',
    lastBook: 'c36',
    units: 1845,
    words: 116_206,
    footnotes: 16,
    divisionsSha256: 'd022a8dded31ad96d3844e9c60d5faac88643372c207d2d161c18caef19a9db5',
    title: 'The Project Gutenberg eBook of Nada the Lily, by H. Rider Haggard',
    samples: [
      ['dedication', 1, 'Sompseu:'],
      ['c17', 1, 'Now, when Umslopogaas and Jikiza the Unc'],
      ['c36', 7, 'Suddenly the old man ceased, his head fe'],
    ],
  },
  assets: NADA_THE_LILY_ASSETS,
}
