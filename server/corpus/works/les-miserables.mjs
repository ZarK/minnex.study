// Les Misérables: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as LES_MISERABLES_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as LES_MISERABLES_SOURCE_REPOSITORY,
  SOURCE_COMMIT as LES_MISERABLES_SOURCE_COMMIT,
  DOWNLOAD_BYTES as LES_MISERABLES_DOWNLOAD_BYTES,
  ASSETS as LES_MISERABLES_ASSETS,
} from '../sources/les-miserables-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'les-miserables',
  title: 'Les Misérables',
  originalTitle: 'Les Misérables',
  authors: ['Victor Hugo'],
  originalLanguage: 'fra',
  firstPublished: 1862,
  editions: [standardEbooksEdition({ id: 'hapgood-standard-ebooks', resourceId: 'les-miserables', label: 'Hapgood translation (Standard Ebooks)', textAssetIds: LES_MISERABLES_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'les-miserables',
  shelf: { author: 'Victor Hugo', region: 'Europe', setting: 'France', startYear: 1815, endYear: 1832 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Les Misérables',
  summary: 'Victor Hugo’s novel of France from Waterloo to the June Rebellion, complete in Isabel F. Hapgood’s translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: LES_MISERABLES_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${LES_MISERABLES_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  publishedVersion: `commit ${LES_MISERABLES_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  rights: 'Public domain: Victor Hugo died in 1885 and Isabel F. Hapgood in 1928, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Les Misérables by Victor Hugo, translated by Isabel F. Hapgood; produced by Standard Ebooks.',
  scope: 'The preface and five volumes in 365 chapters in 13,007 paragraphs and 555,705 words, with 115 notes',
  estimatedDownloadBytes: LES_MISERABLES_DOWNLOAD_BYTES,
  requiredDiskBytes: 13_000_000,
  dependentCapabilities: ['Les Misérables reading', 'Les Misérables search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'les-miserables',
    editionId: 'hapgood-standard-ebooks',
    books: 366,
    firstBook: 'preface',
    lastBook: 'v5/b9/c6',
    units: 13007,
    words: 555_705,
    footnotes: 115,
    title: 'Les Misérables',
    author: 'Victor Hugo',
    translator: 'Isabel F. Hapgood',
    samples: [
      ['preface', 1, 'So long as there shall exist, by virtue '],
      ['v3/b5/c2', 1, 'It is the same with wretchedness as with'],
      ['v5/b9/c6', 5, 'Il dort. Quoique le sort fût pour lui bi'],
    ],
  },
  assets: LES_MISERABLES_ASSETS,
}
