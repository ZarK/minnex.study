// The Chevalier d'Harmental: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as CHEVALIER_D_HARMENTAL_ASSETS,
  DOWNLOAD_BYTES as CHEVALIER_D_HARMENTAL_DOWNLOAD_BYTES,
} from '../sources/chevalier-d-harmental-source.mjs'
import { DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'

// The file heads each chapter with its number alone ("Chapitre 12") and names none of them, and
// the chapters read under those headings. Its contents list repeats them down to the entry for
// the list of Dumas's works it appends; that list, drawn from a bibliography of 1935, is no part
// of the novel and is left out.
const HARMENTAL_SECTIONS = [
  { pattern: /^Table des matières$/u, skip: true, through: /^Bibliographie--OEuvres complètes\.$/u },
  { pattern: /^Chapitre (\d+)$/u, path: (match) => `c${match[1]}`, title: (match) => `Chapitre ${match[1]}` },
  { pattern: /^Post-Scriptum$/u, path: () => 'post-scriptum', title: 'Post-Scriptum' },
  { pattern: /^Bibliographie--OEuvres complètes$/u, skip: true },
]

export const WORK = {
  id: 'chevalier-d-harmental',
  title: 'The Chevalier d’Harmental',
  originalTitle: 'Le Chevalier d’Harmental',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1842,
  editions: [{
    id: 'french-gutenberg-chevalier-d-harmental',
    resourceId: 'chevalier-d-harmental',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    // The file calls itself ISO-8859-1.
    encoding: 'windows-1252',
    textAssetId: CHEVALIER_D_HARMENTAL_ASSETS[0].id,
    assetIds: [CHEVALIER_D_HARMENTAL_ASSETS[0].id],
    sections: HARMENTAL_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    verseIndent: 10,
    characters: DUMAS_CHARACTERS,
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42', 'c43', 'c44',
      'c45', 'c46', 'c47', 'c48', 'post-scriptum',
    ],
  }],
}

export const RESOURCE = {
  id: 'chevalier-d-harmental',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'Paris, France', startYear: 1718, endYear: 1718 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Le Chevalier d’Harmental',
  summary: 'The Cellamare conspiracy of 1718 against the Regent of France: the chevalier Raoul d’Harmental, Bathilde and the copyist Buvat, in Dumas’s own French. This edition numbers its chapters and prints no names for them.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18028',
  reviewedVersion: 'eBook #18028 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #18028 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870 and Auguste Maquet, who worked on the book with him, in 1888; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Le Chevalier d’Harmental by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: '48 chapters and the postscript in 4,213 paragraphs and 160,625 words, in French; the chapters are headed by number only',
  estimatedDownloadBytes: CHEVALIER_D_HARMENTAL_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Le Chevalier d’Harmental reading', 'Le Chevalier d’Harmental search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'chevalier-d-harmental',
    editionId: 'french-gutenberg-chevalier-d-harmental',
    books: 49,
    firstBook: 'c1',
    lastBook: 'post-scriptum',
    units: 4213,
    words: 160_625,
    footnotes: 0,
    divisionsSha256: '01aa431967967c3b0baa37bd02298fe3f0e1609ba53638703d1d7125fba77212',
    title: 'Le chevalier d\'Harmental',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['c1', 1, 'Le 22 mars de l\'an de grâce 1718, jour d'],
      ['c25', 1, 'Au jour et à l\'heure dits, c\'est-à-dire '],
      ['post-scriptum', 16, 'Au reste, sa maison avait, dans cette ca'],
    ],
  },
  assets: CHEVALIER_D_HARMENTAL_ASSETS,
}
