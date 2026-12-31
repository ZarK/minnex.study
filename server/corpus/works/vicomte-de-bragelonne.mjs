// The Vicomte de Bragelonne: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as VICOMTE_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as VICOMTE_SOURCE_REPOSITORY,
  SOURCE_COMMIT as VICOMTE_SOURCE_COMMIT,
  DOWNLOAD_BYTES as VICOMTE_DOWNLOAD_BYTES,
  ASSETS as VICOMTE_ASSETS,
} from '../sources/vicomte-de-bragelonne-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'vicomte-de-bragelonne',
  title: 'The Vicomte de Bragelonne',
  originalTitle: 'Le Vicomte de Bragelonne',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1847,
  series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 3 },
  editions: [standardEbooksEdition({ id: 'routledge-standard-ebooks', resourceId: 'vicomte-de-bragelonne', label: 'George Routledge and Co. translation (Standard Ebooks)', textAssetIds: VICOMTE_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'vicomte-de-bragelonne',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 3 }, region: 'Europe', setting: 'France and England', startYear: 1660, endYear: 1673 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Vicomte de Bragelonne',
  summary: 'The last of the d’Artagnan Romances, complete with Louise de la Vallière and The Man in the Iron Mask, in the George Routledge translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: VICOMTE_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${VICOMTE_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  publishedVersion: `commit ${VICOMTE_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  rights: 'Public domain: Alexandre Dumas died in 1870 and this anonymous translation is more than 70 years old, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Vicomte de Bragelonne by Alexandre Dumas, anonymous translation published by George Routledge and Co.; produced by Standard Ebooks.',
  scope: '267 chapters with an introductory note, an epilogue and the death of d’Artagnan in 24,200 paragraphs and 708,151 words, with 32 notes',
  estimatedDownloadBytes: VICOMTE_DOWNLOAD_BYTES,
  requiredDiskBytes: 16_000_000,
  dependentCapabilities: ['The Vicomte de Bragelonne reading', 'The Vicomte de Bragelonne search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'vicomte-de-bragelonne',
    editionId: 'routledge-standard-ebooks',
    books: 270,
    firstBook: 'introduction',
    lastBook: 'the-death-of-dartagnan',
    units: 24200,
    words: 708_151,
    footnotes: 32,
    title: 'The Vicomte de Bragelonne',
    author: 'Alexandre Dumas',
    translator: 'George Routledge and Co.',
    samples: [
      ['introduction', 1, 'The Vicomte de Bragelonne, the longest a'],
      ['c135', 1, 'While La Vallière and the king were ming'],
      ['the-death-of-dartagnan', 22, 'Of the four valiant men whose history we'],
    ],
  },
  assets: VICOMTE_ASSETS,
}
