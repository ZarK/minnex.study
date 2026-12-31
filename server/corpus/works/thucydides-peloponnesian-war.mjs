// History of the Peloponnesian War: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as THUCYDIDES_PELOPONNESIAN_WAR_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as THUCYDIDES_PELOPONNESIAN_WAR_SOURCE_REPOSITORY,
  SOURCE_COMMIT as THUCYDIDES_PELOPONNESIAN_WAR_SOURCE_COMMIT,
  DOWNLOAD_BYTES as THUCYDIDES_PELOPONNESIAN_WAR_DOWNLOAD_BYTES,
  ASSETS as THUCYDIDES_PELOPONNESIAN_WAR_ASSETS,
} from '../sources/thucydides-peloponnesian-war-source.mjs'
import { bookByBookEdition, divisionRun } from './shared/classical.mjs'

// The edition numbers its 26 chapters straight through the 8 books: each chapter file stands
// under the book file before it. The plans at the end are pictures and hold no text to read.
const TEXT_IDS = THUCYDIDES_PELOPONNESIAN_WAR_TEXT_ASSET_IDS.filter((id) => id !== 'plans')
const BOOK_IDS = TEXT_IDS.filter((id) => id.startsWith('book-'))
const CHAPTER_PATHS = {}
let book = null
for (const id of TEXT_IDS) {
  if (id.startsWith('book-')) book = `b${id.slice('book-'.length)}`
  else if (id.startsWith('chapter-')) CHAPTER_PATHS[id] = `${book}/c${id.slice('chapter-'.length)}`
}
const READ_ASSETS = THUCYDIDES_PELOPONNESIAN_WAR_ASSETS.filter((asset) => asset.id !== 'plans')

export const WORK = {
  id: 'thucydides-peloponnesian-war',
  title: 'History of the Peloponnesian War',
  originalTitle: 'Ἱστορίαι',
  authors: ['Thucydides'],
  originalLanguage: 'grc',
  firstPublished: -400,
  editions: [bookByBookEdition({
    id: 'crawley-standard-ebooks-thucydides',
    resourceId: 'thucydides-peloponnesian-war',
    label: 'Crawley translation (Standard Ebooks)',
    textAssetIds: TEXT_IDS,
    dividerAssetIds: BOOK_IDS,
    paths: CHAPTER_PATHS,
    headingArguments: true,
    endnotes: false,
    spinePaths: [
      'dedication', ...divisionRun('b1/c', 1, 5), ...divisionRun('b2/c', 6, 8), ...divisionRun('b3/c', 9, 11), ...divisionRun('b4/c', 12, 14),
      ...divisionRun('b5/c', 15, 17), ...divisionRun('b6/c', 18, 20), ...divisionRun('b7/c', 21, 23), ...divisionRun('b8/c', 24, 26),
    ],
  })],
}

export const RESOURCE = {
  id: 'thucydides-peloponnesian-war',
  shelf: { author: 'Thucydides', region: 'Europe', setting: 'Greece, the Aegean and Sicily', startYear: -435, endYear: -411 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'History of the Peloponnesian War',
  summary: 'Thucydides’s history of the war between Athens and Sparta, from its causes to the year 411 BCE where he breaks off, complete in Richard Crawley’s translation of 1874.',
  sourceName: 'Standard Ebooks',
  sourceUrl: THUCYDIDES_PELOPONNESIAN_WAR_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${THUCYDIDES_PELOPONNESIAN_WAR_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${THUCYDIDES_PELOPONNESIAN_WAR_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Thucydides wrote about 400 BCE and Richard Crawley died in 1893, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'History of the Peloponnesian War by Thucydides, translated by Richard Crawley; produced by Standard Ebooks.',
  scope: 'The dedication and all 8 books in 26 chapters, each with its summary, in 1,037 paragraphs and 204,422 words. The five battle plans at the end of the edition are pictures and are not included',
  estimatedDownloadBytes: READ_ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['History of the Peloponnesian War reading', 'History of the Peloponnesian War search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'thucydides-peloponnesian-war',
    editionId: 'crawley-standard-ebooks-thucydides',
    books: 27,
    firstBook: 'dedication',
    lastBook: 'b8/c26',
    units: 1037,
    words: 204422,
    footnotes: 0,
    divisionsSha256: 'c4a65a592787afee9a3726b8dd69d1947ff4f2023c090fbc37dce406df2017cd',
    title: 'History of the Peloponnesian War',
    author: 'Thucydides',
    translator: 'Richard Crawley',
    samples: [
      ['dedication', 1, 'With Permission to Connop Thirlwall Hist'],
      ['b4/c13', 1, 'Seventh and eighth years of the war⁠—End'],
      ['b8/c26', 32, '[When the winter after this summer is ov'],
    ],
  },
  assets: READ_ASSETS,
}
