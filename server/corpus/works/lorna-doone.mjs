// Lorna Doone: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as LORNA_DOONE_ASSETS,
  DOWNLOAD_BYTES as LORNA_DOONE_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as LORNA_DOONE_TEXT_ASSET_IDS,
  SOURCE_COMMIT as LORNA_DOONE_SOURCE_COMMIT,
  SOURCE_REPOSITORY as LORNA_DOONE_SOURCE_REPOSITORY,
} from '../sources/lorna-doone-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'lorna-doone',
  title: 'Lorna Doone',
  originalTitle: 'Lorna Doone: A Romance of Exmoor',
  authors: ['R. D. Blackmore'],
  originalLanguage: 'eng',
  firstPublished: 1869,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-lorna-doone', resourceId: 'lorna-doone', label: 'Standard Ebooks', textAssetIds: LORNA_DOONE_TEXT_ASSET_IDS, assets: LORNA_DOONE_ASSETS })],
}

export const RESOURCE = {
  id: 'lorna-doone',
  shelf: { author: 'R. D. Blackmore', region: 'Europe', setting: 'Exmoor, England', startYear: 1673, endYear: 1688 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Lorna Doone',
  summary: 'R. D. Blackmore’s romance of Exmoor in the time of Monmouth’s rebellion.',
  sourceName: 'Standard Ebooks',
  sourceUrl: LORNA_DOONE_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${LORNA_DOONE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${LORNA_DOONE_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: R. D. Blackmore died in 1900, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Lorna Doone by R. D. Blackmore; produced by Standard Ebooks.',
  scope: '75 chapters in 3,300 paragraphs and 270,760 words, with 14 notes',
  estimatedDownloadBytes: LORNA_DOONE_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Lorna Doone reading', 'Lorna Doone search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'lorna-doone',
    editionId: 'standard-ebooks-lorna-doone',
    books: 75,
    firstBook: 'c1',
    lastBook: 'c75',
    units: 3300,
    words: 270_760,
    footnotes: 14,
    divisionsSha256: '01b022d7cff659ef28e58c7cb812de6b4e531ca0d430ce1fa882a040494c45f2',
    title: 'Lorna Doone',
    author: 'R. D. Blackmore',
    translator: '',
    samples: [
      ['c1', 1, 'If anybody cares to read a simple tale t'],
      ['c38', 1, 'John Fry had now six shillings a week of'],
      ['c75', 59, 'Of Lorna, of my lifelong darling, of my '],
    ],
  },
  assets: LORNA_DOONE_ASSETS,
}
