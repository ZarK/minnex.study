// Farthest North: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/farthest-north-source.mjs'

export const WORK = {
  id: 'farthest-north',
  title: 'Farthest North',
  authors: ['Fridtjof Nansen'],
  originalLanguage: 'nob',
  firstPublished: 1897,
  editions: [{
    id: 'gutenberg-farthest-north',
    resourceId: 'farthest-north',
    label: 'Harper and Brothers, New York 1897, in English (Project Gutenberg 30197 and 34120)',
    language: 'eng',
    format: 'gutenberg-html',
    // The English translation of 1897 names no translator. The contents, the lists of illustrations, the index, the
    // publisher’s list of other books and the colophon of the ebook are left out.
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I', divisionLevels: [2], divisionKindsNest: true, leaveOutDivisions: ['Contents of Vol. I.', 'Illustrations in Vol. I.', 'Colored Plates in Vol. I.', 'Contents of Vol. II.', 'Illustrations in Vol. II.', 'Colored Plates in Vol. II.', 'Farthest North', 'Colophon', 'Index', 'TRAVEL, EXPLORATION, and DESCRIPTION', 'A SELECT LIST OF BOOKS'] },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II', divisionLevels: [2], divisionKindsNest: true, leaveOutDivisions: ['Contents of Vol. I.', 'Illustrations in Vol. I.', 'Colored Plates in Vol. I.', 'Contents of Vol. II.', 'Illustrations in Vol. II.', 'Colored Plates in Vol. II.', 'Farthest North', 'Colophon', 'Index', 'TRAVEL, EXPLORATION, and DESCRIPTION', 'A SELECT LIST OF BOOKS'], outerDivisions: ['Conclusion'] },
    ],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/publisher-s-note', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v2/c1',
      'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9',
      'v2/appendix-report-of-captain-otto-sverdrup/c1', 'v2/appendix-report-of-captain-otto-sverdrup/c2',
      'v2/appendix-report-of-captain-otto-sverdrup/c3', 'v2/appendix-report-of-captain-otto-sverdrup/c4',
      'v2/appendix-report-of-captain-otto-sverdrup/c5', 'v2/conclusion',
    ],
  }],
}

export const RESOURCE = {
  id: 'farthest-north',
  shelf: { author: 'Fridtjof Nansen', region: 'Arctic', setting: 'The Arctic Ocean, from the New Siberian Islands to Franz Josef Land', startYear: 1893, endYear: 1896 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Farthest North',
  summary: 'Fridtjof Nansen’s account of the drift of the Fram across the Arctic Ocean and of his sledge journey with Hjalmar Johansen towards the Pole and back to Franz Josef Land, with Otto Sverdrup’s report on the ship’s last year in the ice.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/30197',
  reviewedVersion: 'eBooks #30197 and #34120 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #30197 and #34120 as HTML, read on 2026-12-14',
  rights: 'Public domain: Fridtjof Nansen and Otto Sverdrup both died in 1930, and the English translation of 1897 names no translator; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Farthest North by Fridtjof Nansen, with an appendix by Otto Sverdrup (Harper and Brothers, 1897); electronic text from Project Gutenberg.',
  scope: 'The publisher’s note, 17 chapters in two volumes, Sverdrup’s report in five chapters and the conclusion in 2,485 paragraphs and 283,709 words, with 167 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 9_000_000,
  dependentCapabilities: ['Farthest North reading', 'Farthest North search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'farthest-north',
    editionId: 'gutenberg-farthest-north',
    books: 24,
    firstBook: 'v1/publisher-s-note',
    lastBook: 'v2/conclusion',
    units: 2485,
    words: 283_709,
    footnotes: 167,
    divisionsSha256: '56d36a0ca1f5cd6f35a33faac060f8df2d2cc10786465118edfcb994f5544c14',
    title: 'Farthest North',
    author: 'Fridtjof Nansen',
    samples: [
      ['v1/publisher-s-note', 1, 'The Author had not originally contemplat'],
      ['v2/c4', 1, 'At last by midday on March 14th we final'],
      ['v2/conclusion', 45, '— · -43.2 · — · — · —'],
    ],
  },
  assets: ASSETS,
}
