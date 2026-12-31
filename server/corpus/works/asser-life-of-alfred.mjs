// Asser’s Life of King Alfred: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as ASSER_LIFE_OF_ALFRED_ASSETS, DOWNLOAD_BYTES as ASSER_LIFE_OF_ALFRED_DOWNLOAD_BYTES } from '../sources/asser-life-of-alfred-source.mjs'
export const WORK = {
  id: 'asser-life-of-alfred',
  title: 'Asser’s Life of King Alfred',
  originalTitle: 'De rebus gestis Ælfredi',
  authors: ['Asser'],
  originalLanguage: 'lat',
  firstPublished: 1906,
  editions: [{
    id: 'cook-gutenberg-asser-life-of-alfred',
    resourceId: 'asser-life-of-alfred',
    label: 'Cook translation (Ginn 1906)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: ASSER_LIFE_OF_ALFRED_ASSETS[0].id,
    assetIds: [ASSER_LIFE_OF_ALFRED_ASSETS[0].id],
    spinePaths: [
      'preface', 'asser-s-life-of-king-alfred', 'appendix-i-alfred-s-preface-to', 'appendix-ii-letter-from-fulco-archbishop',
    ],
  }],
}

export const RESOURCE = {
  id: 'asser-life-of-alfred',
  shelf: { author: 'Asser', region: 'Europe', setting: 'England', startYear: 849, endYear: 893 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'Asser’s Life of King Alfred',
  summary: 'The life of Alfred the Great written in 893 by Asser, a Welsh bishop of his court, in Albert S. Cook’s English from Stevenson’s edition, with his notes and two appendices.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/63384',
  reviewedVersion: 'eBook #63384 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #63384 as HTML, read on 2026-12-14',
  rights: 'Public domain: Asser died about 909 and the translator Albert S. Cook in 1927; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Asser’s Life of King Alfred, translated from the text of Stevenson’s edition by Albert S. Cook (1906); electronic text from Project Gutenberg.',
  scope: 'The preface, the Life and two appendices in 134 paragraphs and 21,024 words, with 296 notes',
  estimatedDownloadBytes: ASSER_LIFE_OF_ALFRED_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Asser’s Life of King Alfred reading', 'Asser’s Life of King Alfred search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'asser-life-of-alfred',
    editionId: 'cook-gutenberg-asser-life-of-alfred',
    books: 4,
    firstBook: 'preface',
    lastBook: 'appendix-ii-letter-from-fulco-archbishop',
    units: 134,
    words: 21_024,
    footnotes: 296,
    divisionsSha256: '7ca5e60c438d4ae65ecc01187fcf067faa48ad00eed16232d20c69faabfef03a',
    title: 'Asser\'s Life of King Alfred, by Albert S. Cook—A Project Gutenberg eBook',
    samples: [
      ['preface', 1, 'The issue of Stevenson’s long and eagerl'],
      ['appendix-i-alfred-s-preface-to', 1, 'King Alfred bids greet Bishop Wærferth w'],
      ['appendix-ii-letter-from-fulco-archbishop', 10, 'May you, most illustrious, most religiou'],
    ],
  },
  assets: ASSER_LIFE_OF_ALFRED_ASSETS,
}
