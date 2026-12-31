// The White Company: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as THE_WHITE_COMPANY_ASSETS,
  DOWNLOAD_BYTES as THE_WHITE_COMPANY_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as THE_WHITE_COMPANY_TEXT_ASSET_IDS,
  SOURCE_COMMIT as THE_WHITE_COMPANY_SOURCE_COMMIT,
  SOURCE_REPOSITORY as THE_WHITE_COMPANY_SOURCE_REPOSITORY,
} from '../sources/the-white-company-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'the-white-company',
  title: 'The White Company',
  authors: ['Arthur Conan Doyle'],
  originalLanguage: 'eng',
  firstPublished: 1891,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-the-white-company', resourceId: 'the-white-company', label: 'Standard Ebooks', textAssetIds: THE_WHITE_COMPANY_TEXT_ASSET_IDS, assets: THE_WHITE_COMPANY_ASSETS })],
}

export const RESOURCE = {
  id: 'the-white-company',
  shelf: { author: 'Arthur Conan Doyle', region: 'Europe', setting: 'England, France and Spain', startYear: 1366, endYear: 1367 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The White Company',
  summary: 'Arthur Conan Doyle’s novel of English archers in the Hundred Years’ War and the Black Prince’s campaign in Spain.',
  sourceName: 'Standard Ebooks',
  sourceUrl: THE_WHITE_COMPANY_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${THE_WHITE_COMPANY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${THE_WHITE_COMPANY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Arthur Conan Doyle died in 1930, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The White Company by Arthur Conan Doyle; produced by Standard Ebooks.',
  scope: 'The dedication and 38 chapters in 2,454 paragraphs and 150,336 words',
  estimatedDownloadBytes: THE_WHITE_COMPANY_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The White Company reading', 'The White Company search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-white-company',
    editionId: 'standard-ebooks-the-white-company',
    books: 39,
    firstBook: 'dedication',
    lastBook: 'c38',
    units: 2454,
    words: 150_336,
    footnotes: 0,
    divisionsSha256: '375030ff63c97759fe674794e4ba3312517fbf41b6b3566ce9bf48e87851a138',
    title: 'The White Company',
    author: 'Arthur Conan Doyle',
    translator: '',
    samples: [
      ['dedication', 1, 'To the hope of the future The reunion of'],
      ['c19', 1, 'The prince’s reception-room, although of'],
      ['c38', 38, 'As to John, he took unto himself a villa'],
    ],
  },
  assets: THE_WHITE_COMPANY_ASSETS,
}
