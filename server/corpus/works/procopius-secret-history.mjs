// The Secret History: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as PROCOPIUS_SECRET_HISTORY_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as PROCOPIUS_SECRET_HISTORY_SOURCE_REPOSITORY,
  SOURCE_COMMIT as PROCOPIUS_SECRET_HISTORY_SOURCE_COMMIT,
  DOWNLOAD_BYTES as PROCOPIUS_SECRET_HISTORY_DOWNLOAD_BYTES,
  ASSETS as PROCOPIUS_SECRET_HISTORY_ASSETS,
} from '../sources/procopius-secret-history-source.mjs'
import { bookByBookEdition, divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'procopius-secret-history',
  title: 'The Secret History',
  originalTitle: 'Ἀνέκδοτα',
  authors: ['Procopius'],
  originalLanguage: 'grc',
  firstPublished: 550,
  editions: [bookByBookEdition({
    id: 'atwater-standard-ebooks-secret-history',
    resourceId: 'procopius-secret-history',
    label: 'Atwater translation (Standard Ebooks)',
    textAssetIds: PROCOPIUS_SECRET_HISTORY_TEXT_ASSET_IDS,
    spinePaths: [
      'introduction', 'foreword', ...divisionRun('c', 1, 30),
    ],
  })],
}

export const RESOURCE = {
  id: 'procopius-secret-history',
  shelf: { author: 'Procopius', region: 'Europe', setting: 'The Byzantine Empire and Constantinople', startYear: 527, endYear: 550 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Secret History',
  summary: 'Procopius’s unpublished account of Justinian, Theodora, Belisarius and Antonina, complete in Richard Atwater’s translation of 1927.',
  sourceName: 'Standard Ebooks',
  sourceUrl: PROCOPIUS_SECRET_HISTORY_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${PROCOPIUS_SECRET_HISTORY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${PROCOPIUS_SECRET_HISTORY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Procopius wrote about 550 and Richard Atwater, whose translation was published in 1927, died in 1948, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Secret History by Procopius, translated by Richard Atwater; produced by Standard Ebooks.',
  scope: 'The translator’s introduction, Procopius’s foreword and all 30 chapters in 392 paragraphs and 40,329 words, with 31 notes',
  estimatedDownloadBytes: PROCOPIUS_SECRET_HISTORY_DOWNLOAD_BYTES,
  requiredDiskBytes: 1_500_000,
  dependentCapabilities: ['The Secret History reading', 'The Secret History search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'procopius-secret-history',
    editionId: 'atwater-standard-ebooks-secret-history',
    books: 32,
    firstBook: 'introduction',
    lastBook: 'c30',
    units: 392,
    words: 40329,
    footnotes: 31,
    divisionsSha256: '97d5c4e01242cad8d2680f6f69c57be53f6f14387bcd0e4b79becca8ec037694',
    title: 'The Secret History',
    author: 'Procopius',
    translator: 'Richard Atwater',
    samples: [
      ['introduction', 1, 'Like most notables of the Roman Empire i'],
      ['c15', 1, 'Theodora too unceasingly hardened her he'],
      ['c30', 11, 'Those who were supposed to be in the imp'],
    ],
  },
  assets: PROCOPIUS_SECRET_HISTORY_ASSETS,
}
