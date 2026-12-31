// The Prairie: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as THE_PRAIRIE_ASSETS, DOWNLOAD_BYTES as THE_PRAIRIE_DOWNLOAD_BYTES } from '../sources/the-prairie-source.mjs'

export const WORK = {
  id: 'the-prairie',
  title: 'The Prairie',
  authors: ['James Fenimore Cooper'],
  originalLanguage: 'eng',
  firstPublished: 1827,
  series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 5 },
  editions: [{
    id: 'gutenberg-the-prairie',
    resourceId: 'the-prairie',
    label: 'Project Gutenberg 6450',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: THE_PRAIRIE_ASSETS[0].id,
    assetIds: [THE_PRAIRIE_ASSETS[0].id],
    // The chapters are the second-level headings; the book's title stands again above the first.
    divisionLevels: [2],
    leaveOutDivisions: ['THE PRAIRIE'],
    spinePaths: [
      'introduction', 'author-s-introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11',
      'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26',
      'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-prairie',
  shelf: { author: 'James Fenimore Cooper', series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 5 }, region: 'North America', setting: 'The Great Plains of the Louisiana Purchase', startYear: 1804, endYear: 1805 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Prairie',
  summary: 'James Fenimore Cooper’s tale of the old trapper Natty Bumppo on the Great Plains just after the Louisiana Purchase, the last of the Leatherstocking Tales in the order of the story.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6450',
  reviewedVersion: 'eBook #6450 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #6450 as HTML, read on 2026-12-14',
  rights: 'Public domain: James Fenimore Cooper died in 1851 and Ernest Rhys, who wrote the introduction of 1907, in 1946; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Prairie by James Fenimore Cooper, with an introduction by Ernest Rhys; electronic text from Project Gutenberg.',
  scope: 'Ernest Rhys’s introduction, the author’s introduction and 34 chapters in 2,268 paragraphs and 166,469 words, with 18 notes',
  estimatedDownloadBytes: THE_PRAIRIE_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Prairie reading', 'The Prairie search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-prairie',
    editionId: 'gutenberg-the-prairie',
    books: 36,
    firstBook: 'introduction',
    lastBook: 'c34',
    units: 2268,
    words: 166_469,
    footnotes: 18,
    divisionsSha256: 'd109e1e97549061d0b7535caa1e636fae64cbdb867b47c56fb72e139f789ffa0',
    title: 'The Prairie',
    author: 'James Fenimore Cooper',
    samples: [
      ['introduction', 1, '“The Prairie” was the third in order of '],
      ['c17', 1, 'Approach the chamber, and destroy your s'],
      ['c34', 56, 'The grave was made beneath the shade of '],
    ],
  },
  assets: THE_PRAIRIE_ASSETS,
}
