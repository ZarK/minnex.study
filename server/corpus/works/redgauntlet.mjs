// Redgauntlet: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as REDGAUNTLET_ASSETS,
  DOWNLOAD_BYTES as REDGAUNTLET_DOWNLOAD_BYTES,
} from '../sources/redgauntlet-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { capitalsAsTitle, standsAlone } from './shared/gutenberg-novels.mjs'

// Thirteen letters, then twenty-three chapters, each named for who writes or tells it.
const REDGAUNTLET_NAMED = /^(?:NARRAT|DARSIE LATIMER|LATIMER’S JOURNAL|ALAN FAIRFORD|ALEXANDER FAIRFORD|THE SAME TO THE SAME)/u
const REDGAUNTLET_SECTIONS = [
  standsAlone(/^INTRODUCTION$/u, 'introduction', 'Introduction'),
  { pattern: /^LETTER ([IVXLC]+)$/u, path: (match) => `letter-${romanNumeralValue(match[1])}`, title: (match) => `Letter ${match[1]}`, titled: capitalsAsTitle, titledWhen: REDGAUNTLET_NAMED },
  { pattern: /^CHAPTER ([IVXLC]+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, titled: capitalsAsTitle, titledWhen: REDGAUNTLET_NAMED },
  standsAlone(/^CONCLUSION, BY DR\. DRYASDUST$/u, 'conclusion', 'Conclusion, by Dr. Dryasdust'),
  standsAlone(/^NOTES$/u, 'notes', 'Notes'),
  standsAlone(/^GLOSSARY$/u, 'glossary', 'Glossary', { eachLine: true }),
]

export const WORK = {
  id: 'redgauntlet',
  title: 'Redgauntlet',
  originalTitle: 'Redgauntlet: A Tale of the Eighteenth Century',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1824,
  editions: [{
    id: 'gutenberg-redgauntlet',
    resourceId: 'redgauntlet',
    label: 'Project Gutenberg 2516',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: REDGAUNTLET_ASSETS[0].id,
    assetIds: [REDGAUNTLET_ASSETS[0].id],
    sections: REDGAUNTLET_SECTIONS,
    // The title above the first letter.
    leaveOut: /^REDGAUNTLET$/u,
    verseIndent: 5,
    spinePaths: [
      'introduction', 'letter-1', 'letter-2', 'letter-3', 'letter-4', 'letter-5', 'letter-6', 'letter-7', 'letter-8', 'letter-9', 'letter-10', 'letter-11',
      'letter-12', 'letter-13', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19',
      'c20', 'c21', 'c22', 'c23', 'conclusion', 'notes', 'glossary',
    ],
  }],
}

export const RESOURCE = {
  id: 'redgauntlet',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'Scotland and England', startYear: 1765, endYear: 1766 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Redgauntlet',
  summary: 'Walter Scott’s novel of a last Jacobite plot on the Solway in the 1760s, told in letters, a journal and narrative, with Scott’s introduction and notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/2516',
  reviewedVersion: 'eBook #2516 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #2516 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Redgauntlet by Walter Scott; electronic text from Project Gutenberg.',
  scope: 'Scott’s introduction, 13 letters, 23 chapters, the conclusion, his notes and the glossary in 3,093 paragraphs and 185,735 words',
  estimatedDownloadBytes: REDGAUNTLET_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Redgauntlet reading', 'Redgauntlet search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'redgauntlet',
    editionId: 'gutenberg-redgauntlet',
    books: 40,
    firstBook: 'introduction',
    lastBook: 'glossary',
    units: 3093,
    words: 185_735,
    footnotes: 0,
    divisionsSha256: '94541f1cb11a124f1202f080a1dbac7bac53e7c0d57961eff33d27b6ecd4f059',
    title: 'Redgauntlet',
    author: 'Sir Walter Scott',
    translator: '',
    samples: [
      ['introduction', 1, 'The Jacobite enthusiasm of the eighteent'],
      ['c7', 1, 'Sheet 2.'],
      ['glossary', 538, 'YILL, ale.'],
    ],
  },
  assets: REDGAUNTLET_ASSETS,
}
