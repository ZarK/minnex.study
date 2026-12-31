// Ivanhoe: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as IVANHOE_ASSETS,
  DOWNLOAD_BYTES as IVANHOE_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as IVANHOE_TEXT_ASSET_IDS,
  SOURCE_COMMIT as IVANHOE_SOURCE_COMMIT,
  SOURCE_REPOSITORY as IVANHOE_SOURCE_REPOSITORY,
} from '../sources/ivanhoe-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'ivanhoe',
  title: 'Ivanhoe',
  originalTitle: 'Ivanhoe: A Romance',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1819,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-ivanhoe', resourceId: 'ivanhoe', label: 'Standard Ebooks', textAssetIds: IVANHOE_TEXT_ASSET_IDS, assets: IVANHOE_ASSETS })],
}

export const RESOURCE = {
  id: 'ivanhoe',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'England', startYear: 1194, endYear: 1194 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Ivanhoe',
  summary: 'Walter Scott’s romance of Saxons and Normans in the England of Richard I, with his introduction and notes.',
  sourceName: 'Standard Ebooks',
  sourceUrl: IVANHOE_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${IVANHOE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${IVANHOE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Walter Scott died in 1832, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Ivanhoe by Walter Scott; produced by Standard Ebooks.',
  scope: 'The introduction, the dedicatory epistle and 44 chapters in 2,931 paragraphs and 183,275 words, with 60 notes',
  estimatedDownloadBytes: IVANHOE_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Ivanhoe reading', 'Ivanhoe search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ivanhoe',
    editionId: 'standard-ebooks-ivanhoe',
    books: 47,
    firstBook: 'epigraph',
    lastBook: 'c44',
    units: 2931,
    words: 183_275,
    footnotes: 60,
    divisionsSha256: '902c58e8ff58540b38e4805a7ab9be5c237727f380aeebcb5443207f7e93bd35',
    title: 'Ivanhoe',
    author: 'Walter Scott',
    translator: '',
    samples: [
      ['epigraph', 1, 'Now fitted the halter, now traversed the'],
      ['c21', 1, 'Alas, how many hours and years have past'],
      ['c44', 81, 'His fate was destined to a foreign stran'],
    ],
  },
  assets: IVANHOE_ASSETS,
}
