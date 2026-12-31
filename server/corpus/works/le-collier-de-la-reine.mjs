// Le Collier de la Reine: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import {
  ASSETS as LE_COLLIER_DE_LA_REINE_1_ASSETS,
  DOWNLOAD_BYTES as LE_COLLIER_DE_LA_REINE_1_DOWNLOAD_BYTES,
} from '../sources/le-collier-de-la-reine-1-source.mjs'
import {
  ASSETS as LE_COLLIER_DE_LA_REINE_2_ASSETS,
  DOWNLOAD_BYTES as LE_COLLIER_DE_LA_REINE_2_DOWNLOAD_BYTES,
} from '../sources/le-collier-de-la-reine-2-source.mjs'
import { DUMAS_LEAVE_OUT, DUMAS_CHARACTERS, readableFrenchHeading, DUMAS_NAMED_CHAPTERS } from './shared/dumas-french.mjs'
import { chapterRange } from './shared/headings.mjs'

// Le Collier opens with a foreword and a two-chapter prologue, printed as chapters of their own.
const COLLIER_SECTIONS = [
  { pattern: /^Avant-propos$/u, path: (_match, part) => `${part}/avant-propos`, title: 'Avant-propos' },
  { pattern: /^Prologue--([IVX]+)$/u, path: (match, part) => `${part}/prologue-${romanNumeralValue(match[1])}`, title: (match) => `Prologue ${match[1]}`, titled: readableFrenchHeading, wraps: true },
  DUMAS_NAMED_CHAPTERS,
]

export const WORK = {
  id: 'le-collier-de-la-reine',
  title: 'Le Collier de la Reine',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1849,
  series: { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 2 },
  editions: [{
    id: 'french-gutenberg-le-collier-de-la-reine',
    resourceId: 'le-collier-de-la-reine',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: LE_COLLIER_DE_LA_REINE_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
      { assetId: LE_COLLIER_DE_LA_REINE_2_ASSETS[0].id, part: 'v2', title: 'Tome 2' },
    ],
    assetIds: [LE_COLLIER_DE_LA_REINE_1_ASSETS[0].id, LE_COLLIER_DE_LA_REINE_2_ASSETS[0].id],
    sections: COLLIER_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: ['v1/avant-propos', 'v1/prologue-1', 'v1/prologue-2', ...chapterRange(47, 'v1/'), ...chapterRange(51, 'v2/')],
  }],
}

export const RESOURCE = {
  id: 'le-collier-de-la-reine',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 2 }, region: 'Europe', setting: 'France', startYear: 1784, endYear: 1786 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Le Collier de la Reine',
  summary: 'The diamond necklace affair at the court of Marie-Antoinette, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18199',
  reviewedVersion: 'eBooks #18199, #18200 as read on 2026-10-31',
  publishedVersion: 'eBooks #18199, #18200 as read on 2026-10-31',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Le Collier de la Reine by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The foreword, the prologue and 98 chapters in 12,191 paragraphs and 244,462 words, with 13 notes, in French',
  estimatedDownloadBytes: LE_COLLIER_DE_LA_REINE_1_DOWNLOAD_BYTES + LE_COLLIER_DE_LA_REINE_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Le Collier de la Reine reading', 'Le Collier de la Reine search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'le-collier-de-la-reine',
    editionId: 'french-gutenberg-le-collier-de-la-reine',
    books: 101,
    firstBook: 'v1/avant-propos',
    lastBook: 'v2/c51',
    units: 12191,
    words: 244_462,
    footnotes: 13,
    title: 'Le Collier de la Reine, Tome I',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['v1/avant-propos', 1, 'Et d\'abord, à propos même du titre que n'],
      ['v2/c1', 1, 'Maîtresse d\'un pareil secret, riche d\'un'],
      ['v2/c51', 110, 'Puis, il lança vers les cieux un regard '],
    ],
  },
  assets: [...LE_COLLIER_DE_LA_REINE_1_ASSETS, ...LE_COLLIER_DE_LA_REINE_2_ASSETS],
}
