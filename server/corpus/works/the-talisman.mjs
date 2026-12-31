// The Talisman: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as THE_TALISMAN_ASSETS,
  DOWNLOAD_BYTES as THE_TALISMAN_DOWNLOAD_BYTES,
} from '../sources/the-talisman-source.mjs'
import { romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

const TALISMAN_SECTIONS = [
  standsAlone(/^INTRODUCTION TO THE TALISMAN\.$/u, 'introduction', 'Introduction to The Talisman'),
  standsAlone(/^APPENDIX TO INTRODUCTION\.$/u, 'appendix-to-introduction', 'Appendix to Introduction'),
  romanChapters(/^CHAPTER ([IVXLC]+)\.?$/u),
]

export const WORK = {
  id: 'the-talisman',
  title: 'The Talisman',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1825,
  editions: [{
    id: 'gutenberg-the-talisman',
    resourceId: 'the-talisman',
    label: 'Project Gutenberg 1377',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: THE_TALISMAN_ASSETS[0].id,
    assetIds: [THE_TALISMAN_ASSETS[0].id],
    sections: TALISMAN_SECTIONS,
    // The series title above the first chapter.
    leaveOut: /^TALES OF THE CRUSADERS\. TALE II\.—THE TALISMAN\.$/u,
    verseIndent: 5,
    spinePaths: [
      'introduction', 'appendix-to-introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16',
      'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-talisman',
  shelf: { author: 'Walter Scott', region: 'Asia', setting: 'The Levant in the Third Crusade', startYear: 1191, endYear: 1192 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Talisman',
  summary: 'Walter Scott’s tale of the Third Crusade: Richard the Lionheart, Saladin and a Scottish knight in the camp before Jerusalem, with Scott’s introduction and its appendix.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1377',
  reviewedVersion: 'eBook #1377 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #1377 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Talisman by Walter Scott; electronic text from Project Gutenberg.',
  scope: 'Scott’s introduction, its appendix and 28 chapters in 1,826 paragraphs and 128,626 words',
  estimatedDownloadBytes: THE_TALISMAN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Talisman reading', 'The Talisman search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-talisman',
    editionId: 'gutenberg-the-talisman',
    books: 30,
    firstBook: 'introduction',
    lastBook: 'c28',
    units: 1826,
    words: 128_626,
    footnotes: 0,
    divisionsSha256: '06da4de5ac299004d218d04b8cade7b8233419bea97bc3022701471e1bcb9734',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['introduction', 1, 'The “Betrothed” did not greatly please o'],
      ['c14', 1, 'All my long arrear of honour lost,\nHeap\''],
      ['c28', 118, 'Our Story closes here, as the terms on w'],
    ],
  },
  assets: THE_TALISMAN_ASSETS,
}
