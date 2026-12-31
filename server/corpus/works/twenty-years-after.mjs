// Twenty Years After: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as TWENTY_YEARS_AFTER_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as TWENTY_YEARS_AFTER_SOURCE_REPOSITORY,
  SOURCE_COMMIT as TWENTY_YEARS_AFTER_SOURCE_COMMIT,
  DOWNLOAD_BYTES as TWENTY_YEARS_AFTER_DOWNLOAD_BYTES,
  ASSETS as TWENTY_YEARS_AFTER_ASSETS,
} from '../sources/twenty-years-after-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'twenty-years-after',
  title: 'Twenty Years After',
  originalTitle: 'Vingt Ans après',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1845,
  series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 2 },
  editions: [standardEbooksEdition({ id: 'estes-lauriat-standard-ebooks', resourceId: 'twenty-years-after', label: 'Estes and Lauriat translation (Standard Ebooks)', textAssetIds: TWENTY_YEARS_AFTER_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'twenty-years-after',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 2 }, region: 'Europe', setting: 'France and England', startYear: 1648, endYear: 1649 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Twenty Years After',
  summary: 'Alexandre Dumas’s sequel to The Three Musketeers, set in the Fronde and the English Civil War, in the Estes and Lauriat translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: TWENTY_YEARS_AFTER_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${TWENTY_YEARS_AFTER_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  publishedVersion: `commit ${TWENTY_YEARS_AFTER_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  rights: 'Public domain: Alexandre Dumas died in 1870 and this anonymous translation is more than 70 years old, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Twenty Years After by Alexandre Dumas, anonymous translation published by Estes and Lauriat; produced by Standard Ebooks.',
  scope: '90 chapters in 9,985 paragraphs and 240,648 words, with 6 notes',
  estimatedDownloadBytes: TWENTY_YEARS_AFTER_DOWNLOAD_BYTES,
  requiredDiskBytes: 8_000_000,
  dependentCapabilities: ['Twenty Years After reading', 'Twenty Years After search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'twenty-years-after',
    editionId: 'estes-lauriat-standard-ebooks',
    books: 90,
    firstBook: 'c1',
    lastBook: 'c90',
    units: 9985,
    words: 240_648,
    footnotes: 6,
    title: 'Twenty Years After',
    author: 'Alexandre Dumas',
    translator: 'Estes and Lauriat',
    samples: [
      ['c1', 1, 'In a splendid chamber of the Palais Roya'],
      ['c46', 1, 'At a quarter to six o’clock, Monsieur de'],
      ['c90', 31, '“Madeleine,” said the Gascon, “give me y'],
    ],
  },
  assets: TWENTY_YEARS_AFTER_ASSETS,
}
