// Halil the Pedlar: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as HALIL_THE_PEDLAR_ASSETS, DOWNLOAD_BYTES as HALIL_THE_PEDLAR_DOWNLOAD_BYTES } from '../sources/halil-the-pedlar-source.mjs'

export const WORK = {
  id: 'halil-the-pedlar',
  title: 'Halil the Pedlar',
  originalTitle: 'A fehér rózsa',
  authors: ['Mór Jókai'],
  originalLanguage: 'hun',
  firstPublished: 1854,
  editions: [{
    id: 'bain-gutenberg-halil-the-pedlar',
    resourceId: 'halil-the-pedlar',
    label: 'Bain translation (Project Gutenberg 17597)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: HALIL_THE_PEDLAR_ASSETS[0].id,
    assetIds: [HALIL_THE_PEDLAR_ASSETS[0].id],
    encoding: 'declared',
    // The title pages stand before the introduction, and the publisher's list of other books after the end.
    readFrom: 'INTRODUCTION.',
    readUntil: 'THE END.',
    spinePaths: [
      'introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13',
    ],
  }],
}

export const RESOURCE = {
  id: 'halil-the-pedlar',
  shelf: { author: 'Mór Jókai', region: 'Europe', setting: 'Istanbul, Ottoman Empire', startYear: 1730, endYear: 1730 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Halil the Pedlar',
  summary: 'Mór Jókai’s tale of the Janissary Halil Patrona and the rising of 1730 that dethroned Sultan Ahmed III. In R. Nisbet Bain’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/17597',
  reviewedVersion: 'eBook #17597 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #17597 as HTML, read on 2026-12-14',
  rights: 'Public domain: Mór Jókai died in 1904 and the translator R. Nisbet Bain in 1909; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Halil the Pedlar: A Tale of Old Stambul by Mór Jókai, translated by R. Nisbet Bain (1901); electronic text from Project Gutenberg.',
  scope: 'The translator’s introduction and 13 chapters in 1,289 paragraphs and 57,873 words, with 18 notes',
  estimatedDownloadBytes: HALIL_THE_PEDLAR_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Halil the Pedlar reading', 'Halil the Pedlar search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'halil-the-pedlar',
    editionId: 'bain-gutenberg-halil-the-pedlar',
    books: 14,
    firstBook: 'introduction',
    lastBook: 'c13',
    units: 1289,
    words: 57_873,
    footnotes: 18,
    divisionsSha256: '9b9964fb17ab296306e9476dd1369a197ddb46682eba28dba58c0d31112d7d0f',
    title: 'Halil the Pedlar',
    author: 'Mór Jókai',
    samples: [
      ['introduction', 1, 'On September 28th, 1730, a rebellion bur'],
      ['c7', 1, 'It is not every day that one can see bud'],
      ['c13', 27, 'And the son knows very well that his fat'],
    ],
  },
  assets: HALIL_THE_PEDLAR_ASSETS,
}
