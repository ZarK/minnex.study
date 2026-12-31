// A Tale of Two Cities: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as A_TALE_OF_TWO_CITIES_ASSETS,
  DOWNLOAD_BYTES as A_TALE_OF_TWO_CITIES_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as A_TALE_OF_TWO_CITIES_TEXT_ASSET_IDS,
  SOURCE_COMMIT as A_TALE_OF_TWO_CITIES_SOURCE_COMMIT,
  SOURCE_REPOSITORY as A_TALE_OF_TWO_CITIES_SOURCE_REPOSITORY,
} from '../sources/a-tale-of-two-cities-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'a-tale-of-two-cities',
  title: 'A Tale of Two Cities',
  authors: ['Charles Dickens'],
  originalLanguage: 'eng',
  firstPublished: 1859,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-a-tale-of-two-cities', resourceId: 'a-tale-of-two-cities', label: 'Standard Ebooks', textAssetIds: A_TALE_OF_TWO_CITIES_TEXT_ASSET_IDS, assets: A_TALE_OF_TWO_CITIES_ASSETS })],
}

export const RESOURCE = {
  id: 'a-tale-of-two-cities',
  shelf: { author: 'Charles Dickens', region: 'Europe', setting: 'France and England', startYear: 1775, endYear: 1793 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'A Tale of Two Cities',
  summary: 'Charles Dickens’s novel of London and Paris before and during the French Revolution.',
  sourceName: 'Standard Ebooks',
  sourceUrl: A_TALE_OF_TWO_CITIES_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${A_TALE_OF_TWO_CITIES_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${A_TALE_OF_TWO_CITIES_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Charles Dickens died in 1870, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'A Tale of Two Cities by Charles Dickens; produced by Standard Ebooks.',
  scope: 'The preface and 45 chapters in three books in 3,258 paragraphs and 135,573 words',
  estimatedDownloadBytes: A_TALE_OF_TWO_CITIES_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['A Tale of Two Cities reading', 'A Tale of Two Cities search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'a-tale-of-two-cities',
    editionId: 'standard-ebooks-a-tale-of-two-cities',
    books: 46,
    firstBook: 'preface',
    lastBook: 'b3/c15',
    units: 3258,
    words: 135_573,
    footnotes: 0,
    divisionsSha256: '25a783ba6ff31276b89c9d394fc362f49919f09509387175c1ad58bcc0299606',
    title: 'A Tale of Two Cities',
    author: 'Charles Dickens',
    translator: '',
    samples: [
      ['preface', 1, 'When I was acting‚ with my children and '],
      ['b2/c17', 1, 'Never did the sun go down with a brighte'],
      ['b3/c15', 50, '“It is a far, far better thing that I do'],
    ],
  },
  assets: A_TALE_OF_TWO_CITIES_ASSETS,
}
