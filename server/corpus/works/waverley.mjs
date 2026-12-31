// Waverley: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as WAVERLEY_ASSETS,
  DOWNLOAD_BYTES as WAVERLEY_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as WAVERLEY_TEXT_ASSET_IDS,
  SOURCE_COMMIT as WAVERLEY_SOURCE_COMMIT,
  SOURCE_REPOSITORY as WAVERLEY_SOURCE_REPOSITORY,
} from '../sources/waverley-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'waverley',
  title: 'Waverley',
  originalTitle: 'Waverley; or, ’Tis Sixty Years Since',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1814,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-waverley', resourceId: 'waverley', label: 'Standard Ebooks', textAssetIds: WAVERLEY_TEXT_ASSET_IDS, assets: WAVERLEY_ASSETS })],
}

export const RESOURCE = {
  id: 'waverley',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'Scotland', startYear: 1745, endYear: 1746 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Waverley',
  summary: 'Walter Scott’s first novel: a young English officer among the Highland clans in the Jacobite rising of 1745, with Scott’s prefaces and Andrew Lang’s introduction and notes.',
  sourceName: 'Standard Ebooks',
  sourceUrl: WAVERLEY_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${WAVERLEY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${WAVERLEY_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Walter Scott died in 1832 and the editor Andrew Lang in 1912, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Waverley by Walter Scott, with an introduction and notes by Andrew Lang; produced by Standard Ebooks.',
  scope: 'Scott’s dedication, introduction and preface, the editor’s introduction, the epigraph, 72 chapters in two parts and the glossary in 2,346 paragraphs and 176,825 words, with 123 notes',
  estimatedDownloadBytes: WAVERLEY_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Waverley reading', 'Waverley search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'waverley',
    editionId: 'standard-ebooks-waverley',
    books: 78,
    firstBook: 'dedication',
    lastBook: 'glossary',
    units: 2346,
    words: 176_825,
    footnotes: 123,
    divisionsSha256: '6899524cac8fc353430dfe1094006c4ffefbacac4eb576c1edc69180505353f0',
    title: 'Waverley',
    author: 'Walter Scott',
    translator: '',
    samples: [
      ['dedication', 1, 'To the King’s Most Gracious Majesty'],
      ['p2/c6', 1, 'On hearing the unwelcome sound of the dr'],
      ['glossary', 405, 'Yate: Gate.'],
    ],
  },
  assets: WAVERLEY_ASSETS,
}
