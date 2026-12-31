// The Three Musketeers: the Work, its edition, and the catalog entry the Library offers it under.

import { annotateThreeMusketeers } from '../three-musketeers-names.mjs'
import {
  THREE_MUSKETEERS_TEXT_ASSET_IDS,
  THREE_MUSKETEERS_ENDNOTES_ASSET_ID,
  THREE_MUSKETEERS_ASSETS,
  THREE_MUSKETEERS_SOURCE_REPOSITORY,
  THREE_MUSKETEERS_SOURCE_COMMIT,
  THREE_MUSKETEERS_DOWNLOAD_BYTES,
} from '../three-musketeers-source.mjs'

function threeMusketeersPath(assetId) {
  const chapter = assetId.match(/^chapter-(\d+)$/u)
  return chapter ? `c${chapter[1]}` : assetId
}

export const WORK = {
  id: 'three-musketeers',
  title: 'The Three Musketeers',
  originalTitle: 'Les Trois Mousquetaires',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1844,
  series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 1 },
  editions: [{
    id: 'robson-standard-ebooks',
    resourceId: 'three-musketeers',
    label: 'Robson translation (Standard Ebooks)',
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds: THREE_MUSKETEERS_TEXT_ASSET_IDS,
    endnotesAssetId: THREE_MUSKETEERS_ENDNOTES_ASSET_ID,
    packageAssetId: THREE_MUSKETEERS_ASSETS.find((asset) => asset.id === 'package').id,
    assetIds: [...THREE_MUSKETEERS_TEXT_ASSET_IDS, THREE_MUSKETEERS_ENDNOTES_ASSET_ID, 'package'],
    divisionPath: threeMusketeersPath,
    spinePaths: THREE_MUSKETEERS_TEXT_ASSET_IDS.map(threeMusketeersPath),
    // Marks the reviewed names of people and places in the reading text.
    annotate: annotateThreeMusketeers,
  }],
}

export const RESOURCE = {
  id: 'three-musketeers',
  starter: true,
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-dartagnan', title: 'The d’Artagnan Romances', position: 1 }, region: 'Europe', setting: 'France and England', startYear: 1625, endYear: 1628 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Three Musketeers',
  summary: 'Alexandre Dumas’s novel of France and England in 1625–1628, complete in William Robson’s translation, with the people and real places it names.',
  sourceName: 'Standard Ebooks',
  sourceUrl: THREE_MUSKETEERS_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${THREE_MUSKETEERS_SOURCE_COMMIT.slice(0, 12)} (2026-09-07)`,
  publishedVersion: `commit ${THREE_MUSKETEERS_SOURCE_COMMIT.slice(0, 12)} (2026-09-07)`,
  rights: 'Public domain: Alexandre Dumas died in 1870 and the translator William Robson in 1863, so the text is free in the United States and under life-plus-70 terms. Standard Ebooks dedicates its own production work to the public domain (CC0). Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'The Three Musketeers by Alexandre Dumas, translated by William Robson; transcribed for Project Gutenberg by John P. Roberts III and Roger Labbe; produced by Standard Ebooks.',
  scope: 'The author’s preface, 67 chapters, and the epilogue in 8,123 paragraphs and 228,614 words, with 7 endnotes; 62 reviewed names of people and places',
  estimatedDownloadBytes: THREE_MUSKETEERS_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Three Musketeers reading', 'Three Musketeers search', 'Three Musketeers names, places, and journey'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'three-musketeers',
    editionId: 'robson-standard-ebooks',
    books: 69,
    firstBook: 'preface',
    lastBook: 'epilogue',
    units: 8123,
    words: 228_614,
    footnotes: 7,
    title: 'The Three Musketeers',
    author: 'Alexandre Dumas',
    translator: 'William Robson',
    samples: [
      ['preface', 1, 'A short time ago, while making researche'],
      ['c34', 54, '“The devil! my dear Aramis,” said d’Arta'],
      ['epilogue', 14, 'M. Bonacieux lived on very quietly, whol'],
    ],
  },
  assets: THREE_MUSKETEERS_ASSETS,
}
