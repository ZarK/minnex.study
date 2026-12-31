// A Negro Explorer at the North Pole: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/negro-explorer-at-the-north-pole-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

const LEFT_OUT = []
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'negro-explorer-at-the-north-pole',
  title: 'A Negro Explorer at the North Pole',
  authors: ['Matthew A. Henson'],
  originalLanguage: 'eng',
  firstPublished: 1912,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-negro-explorer-at-the-north-pole',
    resourceId: 'negro-explorer-at-the-north-pole',
    label: 'Stokes edition of 1912 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'negro-explorer-at-the-north-pole',
  shelf: { author: 'Matthew A. Henson', region: 'Arctic', setting: 'Greenland, Ellesmere Island and the Arctic Ocean', startYear: 1891, endYear: 1909 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A Negro Explorer at the North Pole',
  summary: 'Matthew Henson’s own account of his years in the Arctic with Robert Peary and of the journey to the North Pole in 1909, with Peary’s foreword and Booker T. Washington’s introduction.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Matthew A. Henson died in 1955, Robert Peary in 1920 and Booker T. Washington in 1915, and the book was published in the United States in 1912, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'A Negro Explorer at the North Pole by Matthew A. Henson, with a foreword by Robert E. Peary and an introduction by Booker T. Washington; produced by Standard Ebooks.',
  scope: 'The foreword, the introduction, 21 chapters and two appendices in 637 paragraphs and 37,950 words',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['A Negro Explorer at the North Pole reading', 'A Negro Explorer at the North Pole search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'negro-explorer-at-the-north-pole',
    editionId: 'standard-ebooks-negro-explorer-at-the-north-pole',
    books: 25,
    firstBook: 'foreword',
    lastBook: 'appendix-2',
    units: 637,
    words: 37_950,
    footnotes: 0,
    divisionsSha256: '7153e1621b44016ec6fde57177de7c6081a45e215f2455d64c750891114125e3',
    title: 'A Negro Explorer at the North Pole',
    author: 'Matthew Henson',
    samples: [
      ['foreword', 1, 'Friends of Arctic exploration and discov'],
      ['c11', 1, 'Fighting up the polar sea⁠—Held up by th'],
      ['appendix-2', 220, 'Total · 218'],
    ],
  },
  assets: ASSETS,
}
