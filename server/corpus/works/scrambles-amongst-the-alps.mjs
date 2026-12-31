// Scrambles Amongst the Alps in the Years 1860–69: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/scrambles-amongst-the-alps-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

// The frontispiece and the sheet of maps are pictures with their captions and hold no reading text.
const LEFT_OUT = ['frontispiece', 'maps']
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'scrambles-amongst-the-alps',
  title: 'Scrambles Amongst the Alps in the Years 1860–69',
  authors: ['Edward Whymper'],
  originalLanguage: 'eng',
  firstPublished: 1871,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-scrambles-amongst-the-alps',
    resourceId: 'scrambles-amongst-the-alps',
    label: 'Fifth edition of 1900 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'scrambles-amongst-the-alps',
  shelf: { author: 'Edward Whymper', region: 'Europe', setting: 'The Alps: the Matterhorn, Dauphiné and Mont Blanc', startYear: 1860, endYear: 1869 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Scrambles Amongst the Alps in the Years 1860–69',
  summary: 'Edward Whymper’s account of his climbs in the Alps from 1860 to 1869, to the first ascent of the Matterhorn and the accident on the way down, in the text of the fifth edition.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Edward Whymper died in 1911, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Scrambles Amongst the Alps in the Years 1860–69 by Edward Whymper; produced by Standard Ebooks.',
  scope: 'The two prefaces, the epigraph, 22 chapters and eight appendices in 1,306 paragraphs and 137,980 words, with 434 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Scrambles Amongst the Alps in the Years 1860–69 reading', 'Scrambles Amongst the Alps in the Years 1860–69 search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'scrambles-amongst-the-alps',
    editionId: 'standard-ebooks-scrambles-amongst-the-alps',
    books: 33,
    firstBook: 'preface-1',
    lastBook: 'appendix-h',
    units: 1306,
    words: 137_980,
    footnotes: 434,
    divisionsSha256: '216421b613387ef3146e3755e1725581a80ff06a5e9c89a66027d1b9b1a770f6',
    title: 'Scrambles Amongst the Alps in the Years 1860–69',
    author: 'Edward Whymper',
    samples: [
      ['preface-1', 1, 'In the year 1860, shortly before leaving'],
      ['c14', 1, '“God help thee, Trav’ller, on thy journe'],
      ['appendix-h', 2, 'Only one of all the pinnacles that I saw'],
    ],
  },
  assets: ASSETS,
}
