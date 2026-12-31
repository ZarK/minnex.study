// Romola: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as ROMOLA_ASSETS,
  DOWNLOAD_BYTES as ROMOLA_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as ROMOLA_TEXT_ASSET_IDS,
  SOURCE_COMMIT as ROMOLA_SOURCE_COMMIT,
  SOURCE_REPOSITORY as ROMOLA_SOURCE_REPOSITORY,
} from '../sources/romola-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'romola',
  title: 'Romola',
  authors: ['George Eliot'],
  originalLanguage: 'eng',
  firstPublished: 1863,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-romola', resourceId: 'romola', label: 'Standard Ebooks', textAssetIds: ROMOLA_TEXT_ASSET_IDS, assets: ROMOLA_ASSETS })],
}

export const RESOURCE = {
  id: 'romola',
  shelf: { author: 'George Eliot', region: 'Europe', setting: 'Florence, Italy', startYear: 1492, endYear: 1498 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Romola',
  summary: 'George Eliot’s novel of Florence in the years of Savonarola, from the death of Lorenzo de’ Medici to 1498.',
  sourceName: 'Standard Ebooks',
  sourceUrl: ROMOLA_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${ROMOLA_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${ROMOLA_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: George Eliot died in 1880, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Romola by George Eliot; produced by Standard Ebooks.',
  scope: 'The proem, 72 chapters in three books and the epilogue in 2,722 paragraphs and 225,404 words, with 32 notes',
  estimatedDownloadBytes: ROMOLA_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Romola reading', 'Romola search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'romola',
    editionId: 'standard-ebooks-romola',
    books: 74,
    firstBook: 'preface',
    lastBook: 'epilogue',
    units: 2722,
    words: 225_404,
    footnotes: 32,
    divisionsSha256: '534249204d2aff75ade89d5c31172c310ad9bd3a6e0a3882833777e5331d5e0d',
    title: 'Romola',
    author: 'George Eliot',
    translator: '',
    samples: [
      ['preface', 1, 'More than three centuries and a half ago'],
      ['b2/c37', 1, 'Romola was waked by a tap at the door. T'],
      ['epilogue', 20, '“Never mind,” said Romola. “There are ma'],
    ],
  },
  assets: ROMOLA_ASSETS,
}
