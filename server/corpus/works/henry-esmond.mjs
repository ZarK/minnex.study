// The History of Henry Esmond: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as HENRY_ESMOND_ASSETS,
  DOWNLOAD_BYTES as HENRY_ESMOND_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as HENRY_ESMOND_TEXT_ASSET_IDS,
  SOURCE_COMMIT as HENRY_ESMOND_SOURCE_COMMIT,
  SOURCE_REPOSITORY as HENRY_ESMOND_SOURCE_REPOSITORY,
} from '../sources/henry-esmond-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'henry-esmond',
  title: 'The History of Henry Esmond',
  originalTitle: 'The History of Henry Esmond, Esq.',
  authors: ['William Makepeace Thackeray'],
  originalLanguage: 'eng',
  firstPublished: 1852,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-henry-esmond', resourceId: 'henry-esmond', label: 'Standard Ebooks', textAssetIds: HENRY_ESMOND_TEXT_ASSET_IDS, assets: HENRY_ESMOND_ASSETS, openings: ['book-1'] })],
}

export const RESOURCE = {
  id: 'henry-esmond',
  shelf: { author: 'William Makepeace Thackeray', region: 'Europe', setting: 'England and the Low Countries', startYear: 1691, endYear: 1718 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The History of Henry Esmond',
  summary: 'Thackeray’s novel in the form of a memoir: a colonel in the service of Queen Anne, Marlborough’s wars and the Jacobite cause.',
  sourceName: 'Standard Ebooks',
  sourceUrl: HENRY_ESMOND_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${HENRY_ESMOND_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${HENRY_ESMOND_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: William Makepeace Thackeray died in 1863, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The History of Henry Esmond by William Makepeace Thackeray; produced by Standard Ebooks.',
  scope: 'The dedication, the preface and 42 chapters in three books, the first with its opening pages in 1,874 paragraphs and 186,755 words, with 14 notes',
  estimatedDownloadBytes: HENRY_ESMOND_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The History of Henry Esmond reading', 'The History of Henry Esmond search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'henry-esmond',
    editionId: 'standard-ebooks-henry-esmond',
    books: 45,
    firstBook: 'dedication',
    lastBook: 'b3/c13',
    units: 1874,
    words: 186_755,
    footnotes: 14,
    divisionsSha256: '8edc309ee460315004957c3aee90b77ee5286ea07d0cb10dc1a99d602b78ea42',
    title: 'The History of Henry Esmond',
    author: 'William Makepeace Thackeray',
    translator: '',
    samples: [
      ['dedication', 1, 'To the Right Honorable William Bingham, '],
      ['b2/c6', 1, 'There was scarce a score of persons in t'],
      ['b3/c13', 70, 'By the kindness of Mr. Addison, all dang'],
    ],
  },
  assets: HENRY_ESMOND_ASSETS,
}
