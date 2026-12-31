// Barnaby Rudge: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as BARNABY_RUDGE_ASSETS,
  DOWNLOAD_BYTES as BARNABY_RUDGE_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as BARNABY_RUDGE_TEXT_ASSET_IDS,
  SOURCE_COMMIT as BARNABY_RUDGE_SOURCE_COMMIT,
  SOURCE_REPOSITORY as BARNABY_RUDGE_SOURCE_REPOSITORY,
} from '../sources/barnaby-rudge-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'barnaby-rudge',
  title: 'Barnaby Rudge',
  originalTitle: 'Barnaby Rudge: A Tale of the Riots of ’Eighty',
  authors: ['Charles Dickens'],
  originalLanguage: 'eng',
  firstPublished: 1841,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-barnaby-rudge', resourceId: 'barnaby-rudge', label: 'Standard Ebooks', textAssetIds: BARNABY_RUDGE_TEXT_ASSET_IDS, assets: BARNABY_RUDGE_ASSETS })],
}

export const RESOURCE = {
  id: 'barnaby-rudge',
  shelf: { author: 'Charles Dickens', region: 'Europe', setting: 'London, England', startYear: 1775, endYear: 1780 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Barnaby Rudge',
  summary: 'Charles Dickens’s novel of the Gordon Riots of 1780 in London.',
  sourceName: 'Standard Ebooks',
  sourceUrl: BARNABY_RUDGE_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${BARNABY_RUDGE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${BARNABY_RUDGE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Charles Dickens died in 1870, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Barnaby Rudge by Charles Dickens; produced by Standard Ebooks.',
  scope: 'The preface and 82 chapters in 4,609 paragraphs and 252,993 words',
  estimatedDownloadBytes: BARNABY_RUDGE_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Barnaby Rudge reading', 'Barnaby Rudge search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'barnaby-rudge',
    editionId: 'standard-ebooks-barnaby-rudge',
    books: 83,
    firstBook: 'preface',
    lastBook: 'c82',
    units: 4609,
    words: 252_993,
    footnotes: 0,
    divisionsSha256: 'd3a60f7788a6dcd90ec2a19047cf3f1acbabea82055a624324dcf70ea78648fb',
    title: 'Barnaby Rudge',
    author: 'Charles Dickens',
    translator: '',
    samples: [
      ['preface', 1, 'The late Mr. Waterton having, some time '],
      ['c41', 1, 'From the workshop of the Golden Key, the'],
      ['c82', 21, 'From that period (although he was suppos'],
    ],
  },
  assets: BARNABY_RUDGE_ASSETS,
}
