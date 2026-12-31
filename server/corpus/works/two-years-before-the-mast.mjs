// Two Years Before the Mast: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/two-years-before-the-mast-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'two-years-before-the-mast',
  title: 'Two Years Before the Mast',
  authors: ['Richard Henry Dana Jr.'],
  originalLanguage: 'eng',
  firstPublished: 1840,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-two-years-before-the-mast',
    resourceId: 'two-years-before-the-mast',
    label: 'Author’s edition of 1869 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'two-years-before-the-mast',
  shelf: { author: 'Richard Henry Dana Jr.', region: 'North America', setting: 'Cape Horn and the coast of California', startYear: 1834, endYear: 1836 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Two Years Before the Mast',
  summary: 'Richard Henry Dana’s account of his two years as a common sailor on the voyage from Boston round Cape Horn to California and back, with the chapter he added twenty-four years after.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Richard Henry Dana Jr. died in 1882 and Homer Eaton Keyes, whose notes the edition carries, in 1938, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Two Years Before the Mast by Richard Henry Dana Jr., with notes by Homer Eaton Keyes; produced by Standard Ebooks.',
  scope: 'The epigraph, the preface, 36 chapters, the concluding chapter and “Twenty-Four Years After” in 854 paragraphs and 163,958 words, with 282 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Two Years Before the Mast reading', 'Two Years Before the Mast search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'two-years-before-the-mast',
    editionId: 'standard-ebooks-two-years-before-the-mast',
    books: 40,
    firstBook: 'epigraph',
    lastBook: 'c38',
    units: 854,
    words: 163_958,
    footnotes: 282,
    divisionsSha256: 'b3e5c9f60b63fd20b41df0a5daeca54d058f42d023b7870a0c580e98e6984c4a',
    title: 'Two Years Before the Mast',
    author: 'Richard Henry Dana Jr.',
    samples: [
      ['epigraph', 1, '⸺⁠Crowded in the rank and narrow ship⁠— '],
      ['c19', 1, 'The Sandwich Islanders⁠—Hide curing⁠—Woo'],
      ['c38', 88, 'Boston, May 6, 1869.'],
    ],
  },
  assets: ASSETS,
}
