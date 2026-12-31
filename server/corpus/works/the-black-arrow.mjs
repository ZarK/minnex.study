// The Black Arrow: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as THE_BLACK_ARROW_ASSETS,
  DOWNLOAD_BYTES as THE_BLACK_ARROW_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as THE_BLACK_ARROW_TEXT_ASSET_IDS,
  SOURCE_COMMIT as THE_BLACK_ARROW_SOURCE_COMMIT,
  SOURCE_REPOSITORY as THE_BLACK_ARROW_SOURCE_REPOSITORY,
} from '../sources/the-black-arrow-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'the-black-arrow',
  title: 'The Black Arrow',
  originalTitle: 'The Black Arrow: A Tale of the Two Roses',
  authors: ['Robert Louis Stevenson'],
  originalLanguage: 'eng',
  firstPublished: 1888,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-the-black-arrow', resourceId: 'the-black-arrow', label: 'Standard Ebooks', textAssetIds: THE_BLACK_ARROW_TEXT_ASSET_IDS, assets: THE_BLACK_ARROW_ASSETS })],
}

export const RESOURCE = {
  id: 'the-black-arrow',
  shelf: { author: 'Robert Louis Stevenson', region: 'Europe', setting: 'England', startYear: 1460, endYear: 1471 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Black Arrow',
  summary: 'Robert Louis Stevenson’s tale of the Wars of the Roses.',
  sourceName: 'Standard Ebooks',
  sourceUrl: THE_BLACK_ARROW_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${THE_BLACK_ARROW_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${THE_BLACK_ARROW_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Robert Louis Stevenson died in 1894, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Black Arrow by Robert Louis Stevenson; produced by Standard Ebooks.',
  scope: 'The prologue and 32 chapters in five books in 1,936 paragraphs and 78,977 words, with 3 notes',
  estimatedDownloadBytes: THE_BLACK_ARROW_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['The Black Arrow reading', 'The Black Arrow search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-black-arrow',
    editionId: 'standard-ebooks-the-black-arrow',
    books: 33,
    firstBook: 'prologue',
    lastBook: 'b5/c8',
    units: 1936,
    words: 78_977,
    footnotes: 3,
    divisionsSha256: '722133c86d1bec1982de38db87d4e42d45c4c197f27d104e750657beea006084',
    title: 'The Black Arrow',
    author: 'Robert Louis Stevenson',
    translator: '',
    samples: [
      ['prologue', 1, 'On a certain afternoon, in the late spri'],
      ['b3/c4', 1, 'An hour thereafter, Dick was back at the'],
      ['b5/c8', 24, 'Two old men in the meanwhile enjoyed pen'],
    ],
  },
  assets: THE_BLACK_ARROW_ASSETS,
}
