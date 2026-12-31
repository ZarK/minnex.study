// Through the Dark Continent: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as THROUGH_THE_DARK_CONTINENT_ASSETS, DOWNLOAD_BYTES as THROUGH_THE_DARK_CONTINENT_DOWNLOAD_BYTES } from '../sources/through-the-dark-continent-source.mjs'

export const WORK = {
  id: 'through-the-dark-continent',
  title: 'Through the Dark Continent',
  authors: ['Henry M. Stanley'],
  originalLanguage: 'eng',
  firstPublished: 1878,
  editions: [{
    id: 'gutenberg-through-the-dark-continent',
    resourceId: 'through-the-dark-continent',
    label: 'Project Gutenberg 75926 and 76825 (Newnes 1899)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: THROUGH_THE_DARK_CONTINENT_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: THROUGH_THE_DARK_CONTINENT_ASSETS[1].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: THROUGH_THE_DARK_CONTINENT_ASSETS.map((asset) => asset.id),
    divisionLevels: [2],
    leaveOutDivisions: [
      'CONTENTS.',
      'LIST OF ILLUSTRATIONS.',
      'INDEX.',
    ],
    outermostDivisions: ['EXPLANATION. Part I.', 'EXPLANATION. Part II.'],
    spinePaths: [
      'v1/original-preface', 'v1/preface-to-the-edition-of', 'v1/explanation-part-i', 'v1/explanation-part-ii', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4',
      'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16', 'v1/c17', 'v1/c18', 'v2/c1',
      'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/c16',
      'v2/conclusion', 'v2/appendix',
    ],
  }],
}

export const RESOURCE = {
  id: 'through-the-dark-continent',
  shelf: { author: 'Henry M. Stanley', region: 'Africa', setting: 'Lake Victoria, Lake Tanganyika and the Congo River', startYear: 1874, endYear: 1877 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Through the Dark Continent',
  summary: 'Henry Stanley’s account of the expedition of 1874 to 1877 that sailed round Lake Victoria and Lake Tanganyika and followed the Lualaba and the Congo down to the Atlantic. The edition of 1899, with the author’s new preface.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/75926',
  reviewedVersion: 'eBooks #75926 and #76825 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #75926 and #76825 as HTML, read on 2026-12-14',
  rights: 'Public domain: Henry M. Stanley died in 1904; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Through the Dark Continent by Henry M. Stanley; electronic text from Project Gutenberg.',
  scope: '2 volumes: 2 prefaces, an explanation in 2 parts, 34 chapters, a conclusion and an appendix in 5,195 paragraphs and 318,492 words',
  estimatedDownloadBytes: THROUGH_THE_DARK_CONTINENT_DOWNLOAD_BYTES,
  requiredDiskBytes: 7_000_000,
  dependentCapabilities: ['Through the Dark Continent reading', 'Through the Dark Continent search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'through-the-dark-continent',
    editionId: 'gutenberg-through-the-dark-continent',
    books: 40,
    firstBook: 'v1/original-preface',
    lastBook: 'v2/appendix',
    units: 5195,
    words: 318_492,
    footnotes: 62,
    divisionsSha256: '1b1040c624ddd7013713f2532ef1acb18ed6df66eab6f807c5ebc24dbb601a7a',
    title: 'Through the Dark Continent Volume 1 (of 2)| Project Gutenberg',
    samples: [
      ['v1/original-preface', 1, 'Before these volumes pass irrevocably ou'],
      ['v1/c17', 1, 'Kafurro and its magnates—Lake Windermere'],
      ['v2/appendix', 1126, 'little river S. of Hilly Ridge'],
    ],
  },
  assets: THROUGH_THE_DARK_CONTINENT_ASSETS,
}
