// Letters Written during a Short Residence in Sweden, Norway, and Denmark: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/wollstonecraft-letters-scandinavia-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'wollstonecraft-letters-scandinavia',
  title: 'Letters Written during a Short Residence in Sweden, Norway, and Denmark',
  authors: ['Mary Wollstonecraft'],
  originalLanguage: 'eng',
  firstPublished: 1796,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-wollstonecraft-letters-scandinavia',
    resourceId: 'wollstonecraft-letters-scandinavia',
    label: 'Cassell edition with Henry Morley’s introduction (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'wollstonecraft-letters-scandinavia',
  shelf: { author: 'Mary Wollstonecraft', region: 'Europe', setting: 'Sweden, Norway and Denmark', startYear: 1795, endYear: 1795 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Letters Written during a Short Residence in Sweden, Norway, and Denmark',
  summary: 'Mary Wollstonecraft’s twenty-five letters from her journey through Sweden, Norway and Denmark in the summer of 1795, with Henry Morley’s introduction.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Mary Wollstonecraft died in 1797 and Henry Morley, who wrote the introduction, in 1894, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Letters Written during a Short Residence in Sweden, Norway, and Denmark by Mary Wollstonecraft, with an introduction by Henry Morley; produced by Standard Ebooks.',
  scope: 'The introduction, 25 letters and the appendix in 514 paragraphs and 50,281 words',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Letters Written during a Short Residence in Sweden, Norway, and Denmark reading', 'Letters Written during a Short Residence in Sweden, Norway, and Denmark search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'wollstonecraft-letters-scandinavia',
    editionId: 'standard-ebooks-wollstonecraft-letters-scandinavia',
    books: 27,
    firstBook: 'introduction',
    lastBook: 'appendix',
    units: 514,
    words: 50_281,
    footnotes: 0,
    divisionsSha256: 'b9cf4a204189bc02bdcffdd07ebfd8b4216141470ec6ae938d2f2612b1a4172a',
    title: 'Letters Written During a Short Residence in Sweden, Norway, and Denmark',
    author: 'Mary Wollstonecraft',
    samples: [
      ['introduction', 1, 'Mary Wollstonecraft was born on the 27th'],
      ['c13', 1, 'I left Tonsberg yesterday, the 22nd of A'],
      ['appendix', 3, 'An ardent affection for the human race m'],
    ],
  },
  assets: ASSETS,
}
