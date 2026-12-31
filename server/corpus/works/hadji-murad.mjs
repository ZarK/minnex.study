// Hadji Murád: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as HADJI_MURAD_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as HADJI_MURAD_SOURCE_REPOSITORY,
  SOURCE_COMMIT as HADJI_MURAD_SOURCE_COMMIT,
  DOWNLOAD_BYTES as HADJI_MURAD_DOWNLOAD_BYTES,
  ASSETS as HADJI_MURAD_ASSETS,
} from '../sources/hadji-murad-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'hadji-murad',
  title: 'Hadji Murád',
  originalTitle: 'Хаджи-Мурат',
  authors: ['Leo Tolstoy'],
  originalLanguage: 'rus',
  firstPublished: 1912,
  editions: [standardEbooksEdition({ id: 'standard-ebooks-hadji-murad', resourceId: 'hadji-murad', label: 'Maude translation (Standard Ebooks)', textAssetIds: HADJI_MURAD_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'hadji-murad',
  shelf: { author: 'Leo Tolstoy', region: 'Asia', setting: 'The Caucasus, Tiflis and St Petersburg', startYear: 1851, endYear: 1852 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Hadji Murád',
  summary: 'Leo Tolstoy’s short novel of the Avar leader Hadji Murád, who went over to the Russians in the Caucasian War. In Aylmer Maude’s translation, with his preface.',
  sourceName: 'Standard Ebooks',
  sourceUrl: HADJI_MURAD_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${HADJI_MURAD_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${HADJI_MURAD_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Leo Tolstoy died in 1910 and Aylmer Maude in 1938, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0. Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'Hadji Murád by Leo Tolstoy, translated by Aylmer Maude; produced by Standard Ebooks.',
  scope: 'Maude’s preface and 25 chapters in 1,111 paragraphs and 48,156 words, with 44 notes',
  estimatedDownloadBytes: HADJI_MURAD_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Hadji Murád reading', 'Hadji Murád search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'hadji-murad',
    editionId: 'standard-ebooks-hadji-murad',
    books: 26,
    firstBook: 'preface',
    lastBook: 'c25',
    units: 1111,
    words: 48_156,
    footnotes: 44,
    divisionsSha256: 'e2e346f2e6d2d14bc1ded15f59c83a34fa9797bca0135b4d24addb1228c00b82',
    title: 'Hadji Murád',
    author: 'Leo Tolstoy',
    translator: 'Aylmer Maude',
    samples: [
      ['preface', 1, '“I am writing to you specially to say ho'],
      ['c13', 1, 'When Lóris-Mélikov entered the drawing r'],
      ['c25', 55, 'It was of this death that I was reminded'],
    ],
  },
  assets: HADJI_MURAD_ASSETS,
}
