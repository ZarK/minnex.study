// Westward Ho!: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as WESTWARD_HO_ASSETS,
  DOWNLOAD_BYTES as WESTWARD_HO_DOWNLOAD_BYTES,
} from '../sources/westward-ho-source.mjs'
import { capitalsAsTitle, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// The dedication opens the book under no heading but its first line; every chapter is named in
// capitals under its number.
const WESTWARD_HO_SECTIONS = [
  standsAlone(/^TO$/u, 'dedication', 'Dedication'),
  { pattern: /^CONTENTS$/u, skip: true, through: /^XXXIII\. HOW AMYAS LET THE APPLE FALL$/u },
  romanChapters(/^CHAPTER ([IVXLC]+)$/u, { titled: capitalsAsTitle, wraps: true }),
]

export const WORK = {
  id: 'westward-ho',
  title: 'Westward Ho!',
  authors: ['Charles Kingsley'],
  originalLanguage: 'eng',
  firstPublished: 1855,
  editions: [{
    id: 'gutenberg-westward-ho',
    resourceId: 'westward-ho',
    label: 'Project Gutenberg 1860',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: WESTWARD_HO_ASSETS[0].id,
    assetIds: [WESTWARD_HO_ASSETS[0].id],
    sections: WESTWARD_HO_SECTIONS,
    // The book's title, printed again above the first chapter.
    leaveOut: /^WESTWARD HO!$/u,
    verseIndent: 5,
    starredNotes: true,
    spinePaths: [
      'dedication', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20',
      'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33',
    ],
  }],
}

export const RESOURCE = {
  id: 'westward-ho',
  shelf: { author: 'Charles Kingsley', region: 'Europe', setting: 'Devon, England, and the Spanish Main', startYear: 1575, endYear: 1588 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Westward Ho!',
  summary: 'Charles Kingsley’s novel of Amyas Leigh of Bideford and the Elizabethan seamen, from Drake’s voyage round the world to the Armada of 1588.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1860',
  reviewedVersion: 'eBook #1860 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #1860 as plain text, read on 2026-12-14',
  rights: 'Public domain: Charles Kingsley died in 1875; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Westward Ho! by Charles Kingsley; electronic text from Project Gutenberg.',
  scope: 'The dedication and 33 chapters in 4,931 paragraphs and 251,022 words, with 11 notes',
  estimatedDownloadBytes: WESTWARD_HO_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Westward Ho! reading', 'Westward Ho! search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'westward-ho',
    editionId: 'gutenberg-westward-ho',
    books: 34,
    firstBook: 'dedication',
    lastBook: 'c33',
    units: 4931,
    words: 251_022,
    footnotes: 11,
    divisionsSha256: 'a06cbc78d9823155e006c6204426c3d910c5d5d2fd2a3788b030763b2e640f87',
    title: 'Westward Ho!',
    author: 'Charles Kingsley',
    translator: '',
    samples: [
      ['dedication', 1, 'THE RAJAH SIR JAMES BROOKE, K.C.B.'],
      ['c17', 1, '“The sun\'s rim dips; the stars rush out;'],
      ['c33', 48, 'From that hour Ayacanora\'s power of song'],
    ],
  },
  assets: WESTWARD_HO_ASSETS,
}
