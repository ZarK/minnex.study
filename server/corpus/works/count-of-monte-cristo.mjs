// The Count of Monte Cristo: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as MONTE_CRISTO_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as MONTE_CRISTO_SOURCE_REPOSITORY,
  SOURCE_COMMIT as MONTE_CRISTO_SOURCE_COMMIT,
  DOWNLOAD_BYTES as MONTE_CRISTO_DOWNLOAD_BYTES,
  ASSETS as MONTE_CRISTO_ASSETS,
} from '../sources/monte-cristo-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'count-of-monte-cristo',
  title: 'The Count of Monte Cristo',
  originalTitle: 'Le Comte de Monte-Cristo',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1844,
  editions: [standardEbooksEdition({ id: 'chapman-hall-standard-ebooks', resourceId: 'count-of-monte-cristo', label: 'Chapman & Hall translation (Standard Ebooks)', textAssetIds: MONTE_CRISTO_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'count-of-monte-cristo',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'France, Italy and the Mediterranean', startYear: 1815, endYear: 1838 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Count of Monte Cristo',
  summary: 'Alexandre Dumas’s novel of betrayal and revenge, complete in the 1846 Chapman & Hall translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: MONTE_CRISTO_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${MONTE_CRISTO_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  publishedVersion: `commit ${MONTE_CRISTO_SOURCE_COMMIT.slice(0, 12)} (2026-10-31)`,
  rights: 'Public domain: Alexandre Dumas died in 1870 and this anonymous translation was published in 1846, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Count of Monte Cristo by Alexandre Dumas, anonymous translation published by Chapman & Hall; produced by Standard Ebooks.',
  scope: '117 chapters in 14,389 paragraphs and 459,360 words, with 33 notes',
  estimatedDownloadBytes: MONTE_CRISTO_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['The Count of Monte Cristo reading', 'The Count of Monte Cristo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'count-of-monte-cristo',
    editionId: 'chapman-hall-standard-ebooks',
    books: 117,
    firstBook: 'c1',
    lastBook: 'c117',
    units: 14389,
    words: 459_360,
    footnotes: 33,
    title: 'The Count of Monte Cristo',
    author: 'Alexandre Dumas',
    translator: 'Chapman and Hall',
    samples: [
      ['c1', 1, 'On the 24th of February, 1815, the looko'],
      ['c59', 1, 'As soon as Barrois had left the room, No'],
      ['c117', 149, '“ ‘Wait and hope (Fac et spera)!’ ”'],
    ],
  },
  assets: MONTE_CRISTO_ASSETS,
}
