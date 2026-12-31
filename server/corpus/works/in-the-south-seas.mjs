// In the South Seas: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as IN_THE_SOUTH_SEAS_ASSETS, DOWNLOAD_BYTES as IN_THE_SOUTH_SEAS_DOWNLOAD_BYTES } from '../sources/in-the-south-seas-source.mjs'

export const WORK = {
  id: 'in-the-south-seas',
  title: 'In the South Seas',
  authors: ['Robert Louis Stevenson'],
  originalLanguage: 'eng',
  firstPublished: 1896,
  editions: [{
    id: 'gutenberg-in-the-south-seas',
    resourceId: 'in-the-south-seas',
    label: 'Project Gutenberg 464 (Chatto & Windus 1908)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: IN_THE_SOUTH_SEAS_ASSETS[0].id,
    assetIds: [IN_THE_SOUTH_SEAS_ASSETS[0].id],
    leaveOutDivisions: [
      'CONTENTS',
    ],
    spinePaths: [
      'p1/c1', 'p1/c2', 'p1/c3', 'p1/c4', 'p1/c5', 'p1/c6', 'p1/c7', 'p1/c8', 'p1/c9', 'p1/c10', 'p1/c11', 'p1/c12', 'p1/c13', 'p1/c14', 'p1/c15',
      'p2/c1', 'p2/c2', 'p2/c3', 'p2/c4', 'p2/c5', 'p2/c6', 'p3/c1', 'p3/c2', 'p3/c3', 'p3/c4', 'p3/c5', 'p3/c6', 'p3/c7', 'p4/c1', 'p4/c2', 'p4/c3',
      'p4/c4', 'p4/c5', 'p4/c6', 'p4/c7',
    ],
  }],
}

export const RESOURCE = {
  id: 'in-the-south-seas',
  shelf: { author: 'Robert Louis Stevenson', region: 'Oceania', setting: 'Marquesas, Paumotus (Tuamotu) and Gilbert Islands', startYear: 1888, endYear: 1889 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'In the South Seas',
  summary: 'Robert Louis Stevenson’s account of his cruises of 1888 and 1889 among the Marquesas, the Paumotus and the Gilbert Islands, with the court of Tembinok’ of Apemama.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/464',
  reviewedVersion: 'eBook #464 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #464 as HTML, read on 2026-12-14',
  rights: 'Public domain: Robert Louis Stevenson died in 1894; the Project Gutenberg license applies to the ebook file.',
  attribution: 'In the South Seas by Robert Louis Stevenson; electronic text from Project Gutenberg.',
  scope: '4 parts of 35 chapters in 450 paragraphs and 101,079 words',
  estimatedDownloadBytes: IN_THE_SOUTH_SEAS_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_500_000,
  dependentCapabilities: ['In the South Seas reading', 'In the South Seas search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'in-the-south-seas',
    editionId: 'gutenberg-in-the-south-seas',
    books: 35,
    firstBook: 'p1/c1',
    lastBook: 'p4/c7',
    units: 450,
    words: 101_079,
    footnotes: 10,
    divisionsSha256: 'fc173ea3c7f7ab45c5d7c68cbe8d2214e1e27d3b4fbb81c08cc9ba14fa00d4f5',
    title: 'In the South Seas',
    author: 'Robert Louis Stevenson',
    samples: [
      ['p1/c1', 1, 'For nearly ten years my health had been '],
      ['p2/c3', 1, 'Never populous, it was yet by a chapter '],
      ['p4/c7', 11, 'BILLING AND SONS, LTD., PRINTERS, GUILDF'],
    ],
  },
  assets: IN_THE_SOUTH_SEAS_ASSETS,
}
