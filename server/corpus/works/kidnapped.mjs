// Kidnapped: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as KIDNAPPED_ASSETS,
  DOWNLOAD_BYTES as KIDNAPPED_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as KIDNAPPED_TEXT_ASSET_IDS,
  SOURCE_COMMIT as KIDNAPPED_SOURCE_COMMIT,
  SOURCE_REPOSITORY as KIDNAPPED_SOURCE_REPOSITORY,
} from '../sources/kidnapped-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'kidnapped',
  title: 'Kidnapped',
  authors: ['Robert Louis Stevenson'],
  originalLanguage: 'eng',
  firstPublished: 1886,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-kidnapped', resourceId: 'kidnapped', label: 'Standard Ebooks', textAssetIds: KIDNAPPED_TEXT_ASSET_IDS, assets: KIDNAPPED_ASSETS })],
}

export const RESOURCE = {
  id: 'kidnapped',
  shelf: { author: 'Robert Louis Stevenson', region: 'Europe', setting: 'Scotland', startYear: 1751, endYear: 1752 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Kidnapped',
  summary: 'Robert Louis Stevenson’s novel of David Balfour and Alan Breck in the Highlands after the rising of 1745, around the Appin murder of 1752.',
  sourceName: 'Standard Ebooks',
  sourceUrl: KIDNAPPED_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${KIDNAPPED_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${KIDNAPPED_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Robert Louis Stevenson died in 1894, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Kidnapped by Robert Louis Stevenson; produced by Standard Ebooks.',
  scope: 'The dedication, 30 chapters and the afterword in 1,468 paragraphs and 80,257 words, with 36 notes',
  estimatedDownloadBytes: KIDNAPPED_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Kidnapped reading', 'Kidnapped search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kidnapped',
    editionId: 'standard-ebooks-kidnapped',
    books: 32,
    firstBook: 'dedication',
    lastBook: 'afterword',
    units: 1468,
    words: 80_257,
    footnotes: 36,
    divisionsSha256: '9511cfabd078869fb78d30ef92c5862b1cb832ae4cb1c31c26deb1ac365c058e',
    title: 'Kidnapped',
    author: 'Robert Louis Stevenson',
    translator: '',
    samples: [
      ['dedication', 1, 'My Dear Charles Baxter:'],
      ['c16', 1, 'There is a regular ferry from Torosay to'],
      ['afterword', 1, 'Just there, with his hand upon his fortu'],
    ],
  },
  assets: KIDNAPPED_ASSETS,
}
