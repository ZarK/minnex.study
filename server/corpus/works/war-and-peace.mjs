// War and Peace: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as WAR_AND_PEACE_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as WAR_AND_PEACE_SOURCE_REPOSITORY,
  SOURCE_COMMIT as WAR_AND_PEACE_SOURCE_COMMIT,
  DOWNLOAD_BYTES as WAR_AND_PEACE_DOWNLOAD_BYTES,
  ASSETS as WAR_AND_PEACE_ASSETS,
} from '../sources/war-and-peace-source.mjs'

// Standard Ebooks files War and Peace by book, part and chapter ("chapter-1-2-3"); its two
// epilogues are parts of one Epilogue division ("epilogue-1-3").
function warAndPeacePath(assetId) {
  const parts = assetId.split('-')
  const [kind, ...numbers] = parts
  if (kind === 'book') return `b${numbers[0]}`
  if (kind === 'part') return `b${numbers[0]}/p${numbers[1]}`
  if (kind === 'chapter') return `b${numbers[0]}/p${numbers[1]}/c${numbers[2]}`
  if (kind === 'epilogue') return ['epilogue', ...numbers.map((number, index) => `${'pc'[index]}${number}`)].join('/')
  return null
}

const WAR_AND_PEACE_DIVIDERS = WAR_AND_PEACE_TEXT_ASSET_IDS.filter((id) => /^(?:book-\d+|part-\d+-\d+|epilogue|epilogue-\d+)$/u.test(id))

export const WORK = {
  id: 'war-and-peace',
  title: 'War and Peace',
  originalTitle: 'Война и мир',
  authors: ['Leo Tolstoy'],
  originalLanguage: 'rus',
  firstPublished: 1869,
  editions: [{
    id: 'maude-standard-ebooks',
    resourceId: 'war-and-peace',
    label: 'Maude translation (Standard Ebooks)',
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds: WAR_AND_PEACE_TEXT_ASSET_IDS,
    dividerAssetIds: WAR_AND_PEACE_DIVIDERS,
    endnotesAssetId: 'endnotes',
    packageAssetId: 'package',
    assetIds: [...WAR_AND_PEACE_TEXT_ASSET_IDS, 'endnotes', 'package'],
    divisionPath: warAndPeacePath,
    spinePaths: WAR_AND_PEACE_TEXT_ASSET_IDS.filter((id) => !WAR_AND_PEACE_DIVIDERS.includes(id)).map(warAndPeacePath),
  }],
}

export const RESOURCE = {
  id: 'war-and-peace',
  shelf: { author: 'Leo Tolstoy', region: 'Europe', setting: 'Russia and Europe', startYear: 1805, endYear: 1820 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'War and Peace',
  summary: 'Leo Tolstoy’s novel of Russia in the Napoleonic Wars, 1805–1820, complete in Louise and Aylmer Maude’s translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: WAR_AND_PEACE_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${WAR_AND_PEACE_SOURCE_COMMIT.slice(0, 12)} (2026-10-30)`,
  publishedVersion: `commit ${WAR_AND_PEACE_SOURCE_COMMIT.slice(0, 12)} (2026-10-30)`,
  rights: 'Public domain: Leo Tolstoy died in 1910, Louise Maude in 1939 and Aylmer Maude in 1938, so the text is free in the United States and under life-plus-70 terms. Standard Ebooks dedicates its own production work to the public domain (CC0). Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'War and Peace by Leo Tolstoy, translated by Louise and Aylmer Maude; produced by Standard Ebooks.',
  scope: 'Four books, their 15 parts, and both epilogues in 364 chapters, 11,230 paragraphs and 562,250 words, with 137 endnotes',
  estimatedDownloadBytes: WAR_AND_PEACE_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['War and Peace reading', 'War and Peace search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'war-and-peace',
    editionId: 'maude-standard-ebooks',
    books: 364,
    firstBook: 'b1/p1/c1',
    lastBook: 'epilogue/p2/c12',
    units: 11230,
    words: 562_250,
    footnotes: 137,
    title: 'War and Peace',
    author: 'Leo Tolstoy',
    translator: 'Louise Maude',
    samples: [
      ['b1/p1/c1', 1, '“Well, Prince, so Genoa and Lucca are no'],
      ['b3/p1/c17', 6, 'But the happy day came, and on that memo'],
      ['epilogue/p2/c12', 13, 'In the first case it was necessary to re'],
    ],
  },
  assets: WAR_AND_PEACE_ASSETS,
}
