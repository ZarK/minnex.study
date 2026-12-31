// The Aeneid: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as AENEID_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as AENEID_SOURCE_REPOSITORY,
  SOURCE_COMMIT as AENEID_SOURCE_COMMIT,
  DOWNLOAD_BYTES as AENEID_DOWNLOAD_BYTES,
  ASSETS as AENEID_ASSETS,
} from '../sources/aeneid-source.mjs'
import { bookByBookEdition } from './shared/classical.mjs'

export const WORK = {
  id: 'aeneid',
  title: 'The Aeneid',
  originalTitle: 'Aeneis',
  authors: ['Virgil'],
  originalLanguage: 'lat',
  firstPublished: -19,
  editions: [bookByBookEdition({
    id: 'dryden-standard-ebooks-aeneid',
    resourceId: 'aeneid',
    label: 'Dryden translation (Standard Ebooks)',
    textAssetIds: AENEID_TEXT_ASSET_IDS,
    endnotes: false,
    headingArguments: true,
    spinePaths: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11', 'b12'],
  })],
}

export const RESOURCE = {
  id: 'aeneid',
  shelf: { author: 'Virgil', region: 'Europe', setting: 'Troy, Carthage, Sicily and Latium', startYear: -1184, endYear: -1175 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Aeneid',
  summary: 'Virgil’s poem of Aeneas, from the fall of Troy to the war in Latium, complete in John Dryden’s couplets of 1697.',
  sourceName: 'Standard Ebooks',
  sourceUrl: AENEID_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${AENEID_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${AENEID_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Virgil died in 19 BCE and John Dryden in 1700, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Aeneid by Virgil, translated by John Dryden; produced by Standard Ebooks.',
  scope: 'All 12 books, each with its argument, in 546 verse paragraphs and 107,463 words',
  estimatedDownloadBytes: AENEID_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Aeneid reading', 'The Aeneid search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'aeneid',
    editionId: 'dryden-standard-ebooks-aeneid',
    books: 12,
    firstBook: 'b1',
    lastBook: 'b12',
    units: 546,
    words: 107463,
    footnotes: 0,
    divisionsSha256: '67306944e8d5752918b65e4876dc331d43c0bf81efee3cf26b745ce47a025dcd',
    title: 'The Aeneid',
    author: 'Virgil',
    translator: 'John Dryden',
    samples: [
      ['b1', 1, 'The Trojans, after a seven years’ voyage'],
      ['b7', 1, 'King Latinus entertains Aeneas, and prom'],
      ['b12', 81, 'In deep suspense the Trojan seem’d to st'],
    ],
  },
  assets: AENEID_ASSETS,
}
