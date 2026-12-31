// Robbery Under Arms: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as ROBBERY_UNDER_ARMS_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as ROBBERY_UNDER_ARMS_SOURCE_REPOSITORY,
  SOURCE_COMMIT as ROBBERY_UNDER_ARMS_SOURCE_COMMIT,
  DOWNLOAD_BYTES as ROBBERY_UNDER_ARMS_DOWNLOAD_BYTES,
  ASSETS as ROBBERY_UNDER_ARMS_ASSETS,
} from '../sources/robbery-under-arms-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'robbery-under-arms',
  title: 'Robbery Under Arms',
  authors: ['Rolf Boldrewood'],
  originalLanguage: 'eng',
  firstPublished: 1888,
  editions: [standardEbooksEdition({ id: 'restored-standard-ebooks', resourceId: 'robbery-under-arms', label: 'Restored serial text (Standard Ebooks)', textAssetIds: ROBBERY_UNDER_ARMS_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'robbery-under-arms',
  shelf: { author: 'Rolf Boldrewood', region: 'Oceania', setting: 'The Australian colonies and goldfields', startYear: 1850, endYear: 1859 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Robbery Under Arms',
  summary: 'Rolf Boldrewood’s novel of bushrangers on the Australian goldfields, in the restored text of the original serial.',
  sourceName: 'Standard Ebooks',
  sourceUrl: ROBBERY_UNDER_ARMS_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${ROBBERY_UNDER_ARMS_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  publishedVersion: `commit ${ROBBERY_UNDER_ARMS_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  rights: 'Public domain: Rolf Boldrewood died in 1915, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Robbery Under Arms by Rolf Boldrewood; produced by Standard Ebooks.',
  scope: 'The preface and 57 chapters in 3,309 paragraphs and 235,725 words, with 3 notes',
  estimatedDownloadBytes: ROBBERY_UNDER_ARMS_DOWNLOAD_BYTES,
  requiredDiskBytes: 8_000_000,
  dependentCapabilities: ['Robbery Under Arms reading', 'Robbery Under Arms search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'robbery-under-arms',
    editionId: 'restored-standard-ebooks',
    books: 58,
    firstBook: 'preface',
    lastBook: 'c57',
    units: 3309,
    words: 235_725,
    footnotes: 3,
    title: 'Robbery Under Arms',
    author: 'Rolf Boldrewood',
    translator: '',
    samples: [
      ['preface', 1, 'I dedicate this “ower true tale” of the '],
      ['c29', 1, 'This meeting with Kate Morrison put the '],
      ['c57', 78, 'It freshens me up to think of making a s'],
    ],
  },
  assets: ROBBERY_UNDER_ARMS_ASSETS,
}
