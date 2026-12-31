// Ben-Hur: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as BEN_HUR_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as BEN_HUR_SOURCE_REPOSITORY,
  SOURCE_COMMIT as BEN_HUR_SOURCE_COMMIT,
  DOWNLOAD_BYTES as BEN_HUR_DOWNLOAD_BYTES,
  ASSETS as BEN_HUR_ASSETS,
} from '../sources/ben-hur-source.mjs'

// Standard Ebooks files Ben-Hur by book and chapter ("chapter-3-2"). A book's own page carries the
// lines of verse the book opens with, read as its opening; the first book has none and is a
// divider alone.
function benHurPath(assetId) {
  const [kind, ...numbers] = assetId.split('-')
  if (kind === 'book') return numbers[0] === '1' ? 'b1' : `b${numbers[0]}/opening`
  if (kind === 'chapter') return `b${numbers[0]}/c${numbers[1]}`
  return assetId
}

const BEN_HUR_DIVIDERS = ['book-1']

export const WORK = {
  id: 'ben-hur',
  title: 'Ben-Hur',
  authors: ['Lew Wallace'],
  originalLanguage: 'eng',
  firstPublished: 1880,
  editions: [{
    id: 'standard-ebooks-ben-hur',
    resourceId: 'ben-hur',
    label: 'Standard Ebooks',
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds: BEN_HUR_TEXT_ASSET_IDS,
    dividerAssetIds: BEN_HUR_DIVIDERS,
    endnotesAssetId: 'endnotes',
    packageAssetId: 'package',
    assetIds: [...BEN_HUR_TEXT_ASSET_IDS, 'endnotes', 'package'],
    divisionPath: benHurPath,
    headerText: true,
    spinePaths: BEN_HUR_TEXT_ASSET_IDS.filter((id) => !BEN_HUR_DIVIDERS.includes(id)).map(benHurPath),
  }],
}

export const RESOURCE = {
  id: 'ben-hur',
  shelf: { author: 'Lew Wallace', region: 'Asia', setting: 'Judea, Antioch and the Roman Mediterranean', startYear: -3, endYear: 33 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Ben-Hur',
  summary: 'Lew Wallace’s tale of the Jewish prince Judah Ben-Hur, from the birth of Christ to the Crucifixion, in eight books.',
  sourceName: 'Standard Ebooks',
  sourceUrl: BEN_HUR_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${BEN_HUR_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${BEN_HUR_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Lew Wallace died in 1905, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0. Only the text, its endnotes, and the package metadata are installed; the cover art and the illustrations are not.',
  attribution: 'Ben-Hur: A Tale of the Christ by Lew Wallace; produced by Standard Ebooks.',
  scope: 'The epigraph and eight books in 81 chapters, 4,780 paragraphs and 197,422 words, with 3 notes',
  estimatedDownloadBytes: BEN_HUR_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Ben-Hur reading', 'Ben-Hur search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ben-hur',
    editionId: 'standard-ebooks-ben-hur',
    books: 89,
    firstBook: 'epigraph',
    lastBook: 'b8/c10',
    units: 4780,
    words: 197_422,
    footnotes: 3,
    divisionsSha256: 'aa3b014af8f5dde5fb67c7c9464a8fb94f47c883d84e73d8fe99a8b5ac3362bd',
    title: 'Ben Hur',
    author: 'Lew Wallace',
    samples: [
      ['epigraph', 1, '“But this repetition of the old story is'],
      ['b4/c14', 1, 'If the reader will return now to the rep'],
      ['b8/c10', 167, 'If any of my readers, visiting Rome, wil'],
    ],
  },
  assets: BEN_HUR_ASSETS,
}
