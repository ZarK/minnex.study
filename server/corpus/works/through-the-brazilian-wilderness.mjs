// Through the Brazilian Wilderness: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/through-the-brazilian-wilderness-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

// The two frontispieces are pictures with their captions and hold no reading text.
const LEFT_OUT = ['frontispiece-1', 'frontispiece-2']
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'through-the-brazilian-wilderness',
  title: 'Through the Brazilian Wilderness',
  authors: ['Theodore Roosevelt'],
  originalLanguage: 'eng',
  firstPublished: 1914,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-through-the-brazilian-wilderness',
    resourceId: 'through-the-brazilian-wilderness',
    label: 'Scribner edition of 1914 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'through-the-brazilian-wilderness',
  shelf: { author: 'Theodore Roosevelt', region: 'South America', setting: 'Paraguay, Brazil and the River of Doubt', startYear: 1913, endYear: 1914 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Through the Brazilian Wilderness',
  summary: 'Theodore Roosevelt’s account of the Roosevelt-Rondon expedition of 1913 and 1914 across Brazil and down the unmapped River of Doubt.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Theodore Roosevelt died in 1919, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Through the Brazilian Wilderness by Theodore Roosevelt; produced by Standard Ebooks.',
  scope: 'The dedication, the preface, 10 chapters and three appendices in 602 paragraphs and 111,961 words, with 5 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Through the Brazilian Wilderness reading', 'Through the Brazilian Wilderness search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'through-the-brazilian-wilderness',
    editionId: 'standard-ebooks-through-the-brazilian-wilderness',
    books: 15,
    firstBook: 'dedication',
    lastBook: 'appendix-c',
    units: 602,
    words: 111_961,
    footnotes: 5,
    divisionsSha256: '9ca828906827ef348bf9416c64ad1acf02d07005694b423f936f7321bdc67b04',
    title: 'Through the Brazilian Wilderness',
    author: 'Theodore Roosevelt',
    samples: [
      ['dedication', 1, 'To H. E. Lauro Müller Secretary of Forei'],
      ['c6', 1, 'We were now in the land of the bloodsuck'],
      ['appendix-c', 9, 'Theodore Roosevelt.'],
    ],
  },
  assets: ASSETS,
}
