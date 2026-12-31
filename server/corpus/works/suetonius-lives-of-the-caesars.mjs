// The Lives of the Caesars: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as SUETONIUS_LIVES_OF_THE_CAESARS_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as SUETONIUS_LIVES_OF_THE_CAESARS_SOURCE_REPOSITORY,
  SOURCE_COMMIT as SUETONIUS_LIVES_OF_THE_CAESARS_SOURCE_COMMIT,
  DOWNLOAD_BYTES as SUETONIUS_LIVES_OF_THE_CAESARS_DOWNLOAD_BYTES,
  ASSETS as SUETONIUS_LIVES_OF_THE_CAESARS_ASSETS,
} from '../sources/suetonius-lives-of-the-caesars-source.mjs'
import { bookByBookEdition } from './shared/classical.mjs'

// Books 7 and 8 each hold three lives, set as sections of one file.
const LIFE_PATHS = {
  'book-7-1': 'b7/galba', 'book-7-2': 'b7/otho', 'book-7-3': 'b7/vitellius',
  'book-8-1': 'b8/vespasian', 'book-8-2': 'b8/titus', 'book-8-3': 'b8/domitian',
}

export const WORK = {
  id: 'suetonius-lives-of-the-caesars',
  title: 'The Lives of the Caesars',
  originalTitle: 'De vita Caesarum',
  authors: ['Suetonius'],
  originalLanguage: 'lat',
  firstPublished: 121,
  editions: [bookByBookEdition({
    id: 'rolfe-standard-ebooks-suetonius',
    resourceId: 'suetonius-lives-of-the-caesars',
    label: 'Rolfe translation (Standard Ebooks)',
    textAssetIds: SUETONIUS_LIVES_OF_THE_CAESARS_TEXT_ASSET_IDS,
    paths: LIFE_PATHS,
    spinePaths: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7/galba', 'b7/otho', 'b7/vitellius', 'b8/vespasian', 'b8/titus', 'b8/domitian'],
  })],
}

export const RESOURCE = {
  id: 'suetonius-lives-of-the-caesars',
  shelf: { author: 'Suetonius', region: 'Europe', setting: 'Rome and the Roman Empire', startYear: -100, endYear: 96 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Lives of the Caesars',
  summary: 'Suetonius’s twelve lives, from Julius Caesar to Domitian, complete in J. C. Rolfe’s translation of 1914.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SUETONIUS_LIVES_OF_THE_CAESARS_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SUETONIUS_LIVES_OF_THE_CAESARS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SUETONIUS_LIVES_OF_THE_CAESARS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Suetonius wrote about 121 and J. C. Rolfe, whose translation was published in 1914, died in 1943, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Lives of the Caesars by Suetonius, translated by J. C. Rolfe; produced by Standard Ebooks.',
  scope: 'All 8 books with their 12 lives in 830 paragraphs and 124,254 words, with 968 notes',
  estimatedDownloadBytes: SUETONIUS_LIVES_OF_THE_CAESARS_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Lives of the Caesars reading', 'The Lives of the Caesars search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'suetonius-lives-of-the-caesars',
    editionId: 'rolfe-standard-ebooks-suetonius',
    books: 12,
    firstBook: 'b1',
    lastBook: 'b8/domitian',
    units: 830,
    words: 124254,
    footnotes: 968,
    divisionsSha256: '69936a9e554512fce040b33b076b55f3dc26d8822f7a6248f29051d41c84df86',
    title: 'The Lives of the Caesars',
    author: 'Suetonius',
    translator: 'J. C. Rolfe',
    samples: [
      ['b1', 1, 'In the course of his sixteenth year he l'],
      ['b7/galba', 1, 'The race of the Caesars ended with Nero.'],
      ['b8/domitian', 49, 'Domitian himself, it is said, dreamed th'],
    ],
  },
  assets: SUETONIUS_LIVES_OF_THE_CAESARS_ASSETS,
}
