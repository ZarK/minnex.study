// The Innocents Abroad: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/innocents-abroad-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'innocents-abroad',
  title: 'The Innocents Abroad',
  authors: ['Mark Twain'],
  originalLanguage: 'eng',
  firstPublished: 1869,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-innocents-abroad',
    resourceId: 'innocents-abroad',
    label: 'First edition of 1869 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'innocents-abroad',
  shelf: { author: 'Mark Twain', region: 'Europe', setting: 'The Mediterranean, Europe, the Holy Land and Egypt', startYear: 1867, endYear: 1867 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Innocents Abroad',
  summary: 'Mark Twain’s account of the 1867 pleasure cruise of the steamer Quaker City to Europe, the Holy Land and Egypt.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Mark Twain died in 1910, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Innocents Abroad by Mark Twain; produced by Standard Ebooks.',
  scope: 'The dedication, the preface, 61 chapters and the conclusion in 1,964 paragraphs and 192,156 words, with 15 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['The Innocents Abroad reading', 'The Innocents Abroad search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'innocents-abroad',
    editionId: 'standard-ebooks-innocents-abroad',
    books: 64,
    firstBook: 'dedication',
    lastBook: 'afterword',
    units: 1964,
    words: 192_156,
    footnotes: 15,
    divisionsSha256: '99585dfcaebf4df59a893c9098f74220d17796668a3f2eb5e7e7e82fa1c17e73',
    title: 'The Innocents Abroad',
    author: 'Mark Twain',
    samples: [
      ['dedication', 1, 'To My Most Patient Reader and Most Chari'],
      ['c31', 1, 'The buried city of Pompeii⁠—How dwelling'],
      ['afterword', 7, 'We shall remember Constantinople and the'],
    ],
  },
  assets: ASSETS,
}
