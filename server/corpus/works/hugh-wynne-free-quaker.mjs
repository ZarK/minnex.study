// Hugh Wynne, Free Quaker: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as HUGH_WYNNE_FREE_QUAKER_ASSETS, DOWNLOAD_BYTES as HUGH_WYNNE_FREE_QUAKER_DOWNLOAD_BYTES } from '../sources/hugh-wynne-free-quaker-source.mjs'

export const WORK = {
  id: 'hugh-wynne-free-quaker',
  title: 'Hugh Wynne, Free Quaker',
  authors: ['S. Weir Mitchell'],
  originalLanguage: 'eng',
  firstPublished: 1896,
  editions: [{
    id: 'gutenberg-hugh-wynne-free-quaker',
    resourceId: 'hugh-wynne-free-quaker',
    label: 'Project Gutenberg 6485',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: HUGH_WYNNE_FREE_QUAKER_ASSETS[0].id,
    assetIds: [HUGH_WYNNE_FREE_QUAKER_ASSETS[0].id],
    // The chapters are the second-level headings; a smaller heading inside one is a line of its text.
    divisionLevels: [2],
    leaveOutDivisions: ['FREE QUAKER', 'By S. Weir Mitchell, M.D., LL.D.'],
    // The captions of the plates the file does not carry, and the transcriber's notes on them.
    leaveOut: /^\{(?:Transcriber’s Note|Illustration):/u,
    spinePaths: [
      'preface-to-nineteenth-edition', 'introductory', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10',
      'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25',
      'c26', 'c27', 'c28', 'c29', 'c30', 'c31',
    ],
  }],
}

export const RESOURCE = {
  id: 'hugh-wynne-free-quaker',
  shelf: { author: 'S. Weir Mitchell', region: 'North America', setting: 'Philadelphia in the American Revolution', startYear: 1753, endYear: 1783 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Hugh Wynne, Free Quaker',
  summary: 'S. Weir Mitchell’s novel of a Philadelphia Quaker’s son who joins Washington’s army, from his boyhood to the peace of 1783.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6485',
  reviewedVersion: 'eBook #6485 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #6485 as HTML, read on 2026-12-14',
  rights: 'Public domain: S. Weir Mitchell died in 1914; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Hugh Wynne, Free Quaker by S. Weir Mitchell; electronic text from Project Gutenberg.',
  scope: 'The preface to the nineteenth edition, the introductory and 31 chapters in 2,647 paragraphs and 152,085 words; the author’s two notes stand in the text in braces, as the file sets them',
  estimatedDownloadBytes: HUGH_WYNNE_FREE_QUAKER_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Hugh Wynne, Free Quaker reading', 'Hugh Wynne, Free Quaker search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'hugh-wynne-free-quaker',
    editionId: 'gutenberg-hugh-wynne-free-quaker',
    books: 33,
    firstBook: 'preface-to-nineteenth-edition',
    lastBook: 'c31',
    units: 2647,
    words: 152_085,
    footnotes: 0,
    divisionsSha256: '9279d60f0960cf9ff5ed240cfb72314245453216ab36f60eb62aae798b7238eb',
    title: 'Hugh Wynne, Free Quaker',
    author: 'S. Weir Mitchell',
    samples: [
      ['preface-to-nineteenth-edition', 1, 'Since Hugh Wynne was published in book f'],
      ['c15', 1, 'My personal difficulties were not made m'],
      ['c31', 13, 'THE END.'],
    ],
  },
  assets: HUGH_WYNNE_FREE_QUAKER_ASSETS,
}
