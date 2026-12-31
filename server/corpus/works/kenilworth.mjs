// Kenilworth: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as KENILWORTH_ASSETS,
  DOWNLOAD_BYTES as KENILWORTH_DOWNLOAD_BYTES,
} from '../sources/kenilworth-source.mjs'
import { romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

const KENILWORTH_SECTIONS = [
  // The contents list repeats every heading of the book.
  { pattern: /^Contents$/u, skip: true, through: /^NOTES\.$/u },
  standsAlone(/^INTRODUCTION$/u, 'introduction', 'Introduction'),
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u),
  standsAlone(/^NOTES\.$/u, 'notes', 'Notes'),
]

export const WORK = {
  id: 'kenilworth',
  title: 'Kenilworth',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1821,
  editions: [{
    id: 'gutenberg-kenilworth',
    resourceId: 'kenilworth',
    label: 'Project Gutenberg 1606',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: KENILWORTH_ASSETS[0].id,
    assetIds: [KENILWORTH_ASSETS[0].id],
    sections: KENILWORTH_SECTIONS,
    // The title above the first chapter.
    leaveOut: /^KENILWORTH$/u,
    verseIndent: 5,
    spinePaths: [
      'introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20',
      'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41',
      'notes',
    ],
  }],
}

export const RESOURCE = {
  id: 'kenilworth',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'England', startYear: 1575, endYear: 1575 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Kenilworth',
  summary: 'Walter Scott’s novel of Elizabeth I, the Earl of Leicester and Amy Robsart, around the revels at Kenilworth Castle in 1575, with Scott’s introduction and notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1606',
  reviewedVersion: 'eBook #1606 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #1606 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Kenilworth by Walter Scott; electronic text from Project Gutenberg.',
  scope: 'Scott’s introduction, 41 chapters and his notes in 3,035 paragraphs and 186,475 words',
  estimatedDownloadBytes: KENILWORTH_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Kenilworth reading', 'Kenilworth search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kenilworth',
    editionId: 'gutenberg-kenilworth',
    books: 43,
    firstBook: 'introduction',
    lastBook: 'notes',
    units: 3035,
    words: 186_475,
    footnotes: 0,
    divisionsSha256: '72dd5af08ced4f580ddab5fd87d7df0720994131566193b7e8028322fc1884bc',
    title: 'Kenilworth',
    author: 'Sir Walter Scott',
    translator: '',
    samples: [
      ['introduction', 1, 'A certain degree of success, real or sup'],
      ['c21', 1, 'Vaulting ambition, that o\'erleaps itself'],
      ['notes', 80, 'Here lies a valiant warriour,\nWho never '],
    ],
  },
  assets: KENILWORTH_ASSETS,
}
