// A Lady’s Life in the Rocky Mountains: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as BIRD_LADYS_LIFE_ASSETS, DOWNLOAD_BYTES as BIRD_LADYS_LIFE_DOWNLOAD_BYTES } from '../sources/bird-ladys-life-rocky-mountains-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'bird-ladys-life-rocky-mountains',
  title: 'A Lady’s Life in the Rocky Mountains',
  authors: ['Isabella L. Bird'],
  originalLanguage: 'eng',
  firstPublished: 1879,
  editions: [{
    id: 'gutenberg-bird-ladys-life-rocky-mountains',
    resourceId: 'bird-ladys-life-rocky-mountains',
    label: 'Project Gutenberg 755',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: BIRD_LADYS_LIFE_ASSETS[0].id,
    assetIds: [BIRD_LADYS_LIFE_ASSETS[0].id],
    spinePaths: chapterRange(17),
  }],
}

export const RESOURCE = {
  id: 'bird-ladys-life-rocky-mountains',
  shelf: { author: 'Isabella L. Bird', region: 'North America', setting: 'Colorado Rockies and Lake Tahoe', startYear: 1873, endYear: 1873 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A Lady’s Life in the Rocky Mountains',
  summary: 'Isabella Bird’s letters from her ride through the Colorado Rockies in the autumn and winter of 1873.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/755',
  reviewedVersion: 'eBook #755 as HTML, read on 2026-12-13',
  publishedVersion: 'eBook #755 as HTML, read on 2026-12-13',
  rights: 'Public domain: Isabella L. Bird died in 1904; the Project Gutenberg license applies to the ebook file.',
  attribution: 'A Lady’s Life in the Rocky Mountains by Isabella L. Bird; electronic text from Project Gutenberg.',
  scope: '17 letters in 369 paragraphs and 72,017 words, with 21 notes',
  estimatedDownloadBytes: BIRD_LADYS_LIFE_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['A Lady’s Life in the Rocky Mountains reading', 'A Lady’s Life in the Rocky Mountains search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'bird-ladys-life-rocky-mountains',
    editionId: 'gutenberg-bird-ladys-life-rocky-mountains',
    books: 17,
    firstBook: 'c1',
    lastBook: 'c17',
    units: 369,
    words: 72_017,
    footnotes: 21,
    divisionsSha256: '45e6fc7595b68b19056790e398b33b186f73372217e6d5633ae9292bc8878a76',
    title: 'A Lady\'s Life in the Rocky Mountains',
    author: 'Isabella L. Bird',
    samples: [
      ['c1', 1, 'Lake Tahoe—Morning in San Francisco—Dust'],
      ['c9', 1, '"Please Ma\'ams"—A desperado—A cattle hun'],
      ['c17', 15, 'I. L. B.'],
    ],
  },
  assets: BIRD_LADYS_LIFE_ASSETS,
}
