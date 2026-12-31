// Eothen: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as EOTHEN_ASSETS, DOWNLOAD_BYTES as EOTHEN_DOWNLOAD_BYTES } from '../sources/eothen-source.mjs'

export const WORK = {
  id: 'eothen',
  title: 'Eothen',
  authors: ['Alexander William Kinglake'],
  originalLanguage: 'eng',
  firstPublished: 1844,
  editions: [{
    id: 'gutenberg-eothen',
    resourceId: 'eothen',
    label: 'Project Gutenberg 282 (George Newnes 1898)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: EOTHEN_ASSETS[0].id,
    assetIds: [EOTHEN_ASSETS[0].id],
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'appendix-the-home-of-lady-hester',
    ],
  }],
}

export const RESOURCE = {
  id: 'eothen',
  shelf: { author: 'Alexander William Kinglake', region: 'Asia', setting: 'Ottoman Balkans, Levant, Cyprus and Egypt', startYear: 1834, endYear: 1835 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Eothen',
  summary: 'Alexander Kinglake’s journey of 1834 and 1835 from Belgrade through Constantinople, Cyprus, Palestine and the desert to Cairo in the plague, and back by Damascus.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/282',
  reviewedVersion: 'eBook #282 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #282 as HTML, read on 2026-12-14',
  rights: 'Public domain: Alexander William Kinglake died in 1891; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Eothen by Alexander William Kinglake; electronic text from Project Gutenberg.',
  scope: '29 chapters and an appendix in 526 paragraphs and 85,927 words',
  estimatedDownloadBytes: EOTHEN_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Eothen reading', 'Eothen search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'eothen',
    editionId: 'gutenberg-eothen',
    books: 30,
    firstBook: 'c1',
    lastBook: 'appendix-the-home-of-lady-hester',
    units: 526,
    words: 85_927,
    footnotes: 48,
    divisionsSha256: '487ae5150078356514e28df54ea3d98d9936f9158e99d7a049e878e4b8ff50fd',
    title: 'Eothen',
    author: 'A. W. Kinglake',
    samples: [
      ['c1', 1, 'At Semlin I still was encompassed by the'],
      ['c16', 1, 'The enthusiasm that had glowed, or seeme'],
      ['appendix-the-home-of-lady-hester', 9, 'Mr. Moore, our consul at Beyrout, hearin'],
    ],
  },
  assets: EOTHEN_ASSETS,
}
