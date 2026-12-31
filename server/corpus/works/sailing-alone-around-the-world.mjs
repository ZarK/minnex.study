// Sailing Alone Around the World: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/sailing-alone-around-the-world-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'sailing-alone-around-the-world',
  title: 'Sailing Alone Around the World',
  authors: ['Joshua Slocum'],
  originalLanguage: 'eng',
  firstPublished: 1900,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-sailing-alone-around-the-world',
    resourceId: 'sailing-alone-around-the-world',
    label: 'Century edition of 1900 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'sailing-alone-around-the-world',
  shelf: { author: 'Joshua Slocum', region: 'Oceans', setting: 'The Atlantic, the Strait of Magellan, the Pacific and the Indian Ocean', startYear: 1895, endYear: 1898 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Sailing Alone Around the World',
  summary: 'Joshua Slocum’s account of the first voyage round the world by one man alone, in the sloop Spray, from 1895 to 1898.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Joshua Slocum was lost at sea in 1909, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Sailing Alone Around the World by Joshua Slocum; produced by Standard Ebooks.',
  scope: 'The dedication, 21 chapters and the appendix in 540 paragraphs and 68,161 words, with 8 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Sailing Alone Around the World reading', 'Sailing Alone Around the World search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'sailing-alone-around-the-world',
    editionId: 'standard-ebooks-sailing-alone-around-the-world',
    books: 23,
    firstBook: 'dedication',
    lastBook: 'appendix',
    units: 540,
    words: 68_161,
    footnotes: 8,
    divisionsSha256: '951a6ff3ef059b2957da83b509badd2d98cb6748da592959fdb56a2bc8afe4c3',
    title: 'Sailing Alone Around the World',
    author: 'Joshua Slocum',
    samples: [
      ['dedication', 1, 'To the one who said: “The Spray will com'],
      ['c11', 1, 'The islanders at Juan Fernandez entertai'],
      ['appendix', 18, 'I may some day see reason to modify the '],
    ],
  },
  assets: ASSETS,
}
