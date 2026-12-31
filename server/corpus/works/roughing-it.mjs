// Roughing It: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/roughing-it-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'roughing-it',
  title: 'Roughing It',
  authors: ['Mark Twain'],
  originalLanguage: 'eng',
  firstPublished: 1872,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-roughing-it',
    resourceId: 'roughing-it',
    label: 'First edition of 1872 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'roughing-it',
  shelf: { author: 'Mark Twain', region: 'North America', setting: 'Nevada, California and Hawaii', startYear: 1861, endYear: 1867 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Roughing It',
  summary: 'Mark Twain’s account of his years in the American West, from the stagecoach to Nevada and the silver mines to California and the Sandwich Islands.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Mark Twain died in 1910, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Roughing It by Mark Twain; produced by Standard Ebooks.',
  scope: 'The prefatory note, 79 chapters and three appendices in 1,709 paragraphs and 162,510 words, with 20 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Roughing It reading', 'Roughing It search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'roughing-it',
    editionId: 'standard-ebooks-roughing-it',
    books: 83,
    firstBook: 'prefatory',
    lastBook: 'appendix-c',
    units: 1709,
    words: 162_510,
    footnotes: 20,
    divisionsSha256: 'bbbcf9bcb2d5f4d1b8218936d0513d2d7793b8165ecb82b1fdba6d6e568d95a4',
    title: 'Roughing It',
    author: 'Mark Twain',
    samples: [
      ['prefatory', 1, 'This book is merely a personal narrative'],
      ['c41', 1, 'Captain Nye was very ill indeed, with sp'],
      ['appendix-c', 111, '[It does seem a pity that the Sheriff wa'],
    ],
  },
  assets: ASSETS,
}
