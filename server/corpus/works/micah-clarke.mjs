// Micah Clarke: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as MICAH_CLARKE_ASSETS,
  DOWNLOAD_BYTES as MICAH_CLARKE_DOWNLOAD_BYTES,
} from '../sources/micah-clarke-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ITALIC_MARKS, standsAlone } from './shared/gutenberg-novels.mjs'

// Thirty-six chapters, each named on its own heading line, and the author's appendix of notes.
const MICAH_CLARKE_SECTIONS = [
  { pattern: /^CONTENTS$/u, skip: true, through: /^APPENDIX$/u },
  { pattern: /^Chapter ([IVXLC]+)\. (.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${romanNumeralValue(match[1])}: ${match[2]}`, wraps: true },
  standsAlone(/^APPENDIX$/u, 'appendix', 'Appendix'),
]

export const WORK = {
  id: 'micah-clarke',
  title: 'Micah Clarke',
  authors: ['Arthur Conan Doyle'],
  originalLanguage: 'eng',
  firstPublished: 1889,
  editions: [{
    id: 'gutenberg-micah-clarke',
    resourceId: 'micah-clarke',
    label: 'Project Gutenberg 9504',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: MICAH_CLARKE_ASSETS[0].id,
    assetIds: [MICAH_CLARKE_ASSETS[0].id],
    sections: MICAH_CLARKE_SECTIONS,
    leaveOut: /^THE END$/u,
    verseIndent: 3,
    characters: ITALIC_MARKS,
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'appendix',
    ],
  }],
}

export const RESOURCE = {
  id: 'micah-clarke',
  shelf: { author: 'Arthur Conan Doyle', region: 'Europe', setting: 'Hampshire and Somerset, England', startYear: 1685, endYear: 1685 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Micah Clarke',
  summary: 'Arthur Conan Doyle’s novel of Monmouth’s rising of 1685, told by Micah Clarke of Havant to his grandchildren, with the author’s appendix of notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/9504',
  reviewedVersion: 'eBook #9504 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #9504 as plain text, read on 2026-12-14',
  rights: 'Public domain: Arthur Conan Doyle died in 1930; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Micah Clarke by Arthur Conan Doyle; electronic text from Project Gutenberg.',
  scope: '36 chapters and the author’s appendix of notes in 2,439 paragraphs and 177,558 words',
  estimatedDownloadBytes: MICAH_CLARKE_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Micah Clarke reading', 'Micah Clarke search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'micah-clarke',
    editionId: 'gutenberg-micah-clarke',
    books: 37,
    firstBook: 'c1',
    lastBook: 'appendix',
    units: 2439,
    words: 177_558,
    footnotes: 0,
    divisionsSha256: '6a2941fa5b87d078e19eeb9f3b22d2a676b00d9fe8f476f3c8c37b07a6e60516',
    title: 'Micah Clarke',
    author: 'Arthur Conan Doyle',
    translator: '',
    samples: [
      ['c1', 1, 'It may be, my dear grandchildren, that a'],
      ['c19', 1, 'Decimus Saxon refused to avail himself o'],
      ['appendix', 45, '‘Madam,—I would not take the boldness of'],
    ],
  },
  assets: MICAH_CLARKE_ASSETS,
}
