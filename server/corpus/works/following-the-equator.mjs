// Following the Equator: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as FOLLOWING_THE_EQUATOR_ASSETS, DOWNLOAD_BYTES as FOLLOWING_THE_EQUATOR_DOWNLOAD_BYTES } from '../sources/following-the-equator-source.mjs'

export const WORK = {
  id: 'following-the-equator',
  title: 'Following the Equator',
  authors: ['Mark Twain'],
  originalLanguage: 'eng',
  firstPublished: 1897,
  editions: [{
    id: 'gutenberg-following-the-equator',
    resourceId: 'following-the-equator',
    label: 'Project Gutenberg 2895',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: FOLLOWING_THE_EQUATOR_ASSETS[0].id,
    assetIds: [FOLLOWING_THE_EQUATOR_ASSETS[0].id],
    divisionLevels: [2],
    leaveOutDivisions: [
      'MARK TWAIN',
      'CONTENTS',
    ],
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42',
      'c43', 'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51', 'c52', 'c53', 'c54', 'c55', 'c56', 'c57', 'c58', 'c59', 'c60', 'c61', 'c62',
      'c63', 'c64', 'c65', 'c66', 'c67', 'c68', 'c69', 'conclusion',
    ],
  }],
}

export const RESOURCE = {
  id: 'following-the-equator',
  shelf: { author: 'Mark Twain', region: 'World', setting: 'Pacific, Australia, New Zealand, India and South Africa', startYear: 1895, endYear: 1896 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Following the Equator',
  summary: 'Mark Twain’s account of his lecture tour round the world in 1895 and 1896, by way of Hawaii, Fiji, Australia, New Zealand, Ceylon, India, Mauritius and South Africa.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/2895',
  reviewedVersion: 'eBook #2895 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #2895 as HTML, read on 2026-12-14',
  rights: 'Public domain: Mark Twain died in 1910; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Following the Equator by Mark Twain; electronic text from Project Gutenberg.',
  scope: '69 chapters and a conclusion in 2,270 paragraphs and 184,879 words',
  estimatedDownloadBytes: FOLLOWING_THE_EQUATOR_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Following the Equator reading', 'Following the Equator search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'following-the-equator',
    editionId: 'gutenberg-following-the-equator',
    books: 70,
    firstBook: 'c1',
    lastBook: 'conclusion',
    units: 2270,
    words: 184_879,
    footnotes: 0,
    divisionsSha256: '3da6a0fa4701c85fffdae5fd313f8f8a11ab67da8042e1dd3f9a42d2cb23a546',
    title: 'FOLLOWING THE EQUATOR, COMPLETE | Project Gutenberg',
    samples: [
      ['c1', 1, 'A man may have no bad habits and have wo'],
      ['c36', 1, 'There are several good protections again'],
      ['conclusion', 10, 'Our trip around the earth ended at the S'],
    ],
  },
  assets: FOLLOWING_THE_EQUATOR_ASSETS,
}
