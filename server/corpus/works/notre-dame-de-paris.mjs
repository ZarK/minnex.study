// Notre-Dame de Paris: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as NOTRE_DAME_DE_PARIS_HAPGOOD_ASSETS,
  DOWNLOAD_BYTES as NOTRE_DAME_DE_PARIS_HAPGOOD_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as NOTRE_DAME_DE_PARIS_HAPGOOD_TEXT_ASSET_IDS,
  SOURCE_COMMIT as NOTRE_DAME_DE_PARIS_HAPGOOD_SOURCE_COMMIT,
  SOURCE_REPOSITORY as NOTRE_DAME_DE_PARIS_HAPGOOD_SOURCE_REPOSITORY,
} from '../sources/notre-dame-de-paris-hapgood-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'notre-dame-de-paris',
  title: 'Notre-Dame de Paris',
  authors: ['Victor Hugo'],
  originalLanguage: 'fra',
  firstPublished: 1831,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-notre-dame-de-paris', resourceId: 'notre-dame-de-paris', label: 'Isabel F. Hapgood translation (Standard Ebooks)', textAssetIds: NOTRE_DAME_DE_PARIS_HAPGOOD_TEXT_ASSET_IDS, assets: NOTRE_DAME_DE_PARIS_HAPGOOD_ASSETS })],
}

export const RESOURCE = {
  id: 'notre-dame-de-paris',
  shelf: { author: 'Victor Hugo', region: 'Europe', setting: 'Paris, France', startYear: 1482, endYear: 1482 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Notre-Dame de Paris',
  summary: 'Victor Hugo’s novel of the cathedral of Paris in 1482, of Quasimodo, Esmeralda and the archdeacon Claude Frollo, in Isabel F. Hapgood’s English translation of 1888.',
  sourceName: 'Standard Ebooks',
  sourceUrl: NOTRE_DAME_DE_PARIS_HAPGOOD_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${NOTRE_DAME_DE_PARIS_HAPGOOD_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${NOTRE_DAME_DE_PARIS_HAPGOOD_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Victor Hugo died in 1885 and the translator Isabel F. Hapgood in 1928, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Notre-Dame de Paris by Victor Hugo, translated by Isabel F. Hapgood; produced by Standard Ebooks.',
  scope: 'The preface, the note added to the edition of 1832 and 59 chapters in eleven books in 3,956 paragraphs and 182,523 words, with 69 notes',
  estimatedDownloadBytes: NOTRE_DAME_DE_PARIS_HAPGOOD_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Notre-Dame de Paris reading', 'Notre-Dame de Paris search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'notre-dame-de-paris',
    editionId: 'standard-ebooks-notre-dame-de-paris',
    books: 61,
    firstBook: 'preface',
    lastBook: 'note',
    units: 3956,
    words: 182_523,
    footnotes: 69,
    divisionsSha256: '1d6d3db7f8532cf9cbfcd583f7b9f8e36eb21f83946497f8fa1b211adcced80c',
    title: 'Notre-Dame de Paris',
    author: 'Victor Hugo',
    translator: 'Isabel F. Hapgood',
    samples: [
      ['preface', 1, 'A few years ago, while visiting or, rath'],
      ['b7/c2', 1, 'The priest whom the young girls had obse'],
      ['note', 12, 'Paris, October 20, 1832.'],
    ],
  },
  assets: NOTRE_DAME_DE_PARIS_HAPGOOD_ASSETS,
}
