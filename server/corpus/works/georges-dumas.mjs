// Georges: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as GEORGES_DUMAS_ASSETS,
  DOWNLOAD_BYTES as GEORGES_DUMAS_DOWNLOAD_BYTES,
} from '../sources/georges-dumas-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'

// Each chapter is named on the line of its number. The list of Dumas's works the file appends,
// drawn from a bibliography of 1935, is no part of the novel and is left out.
const GEORGES_SECTIONS = [
  { pattern: /^Table des matières$/u, skip: true, through: /^Bibliographie—Œuvres complètes$/u },
  { pattern: /^Chapitre ([IVXLC]+)—(.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapitre ${match[1]}: ${match[2].replace(/_/gu, '')}` },
  { pattern: /^Bibliographie—Œuvres complètes:$/u, skip: true },
]

export const WORK = {
  id: 'georges-dumas',
  title: 'Georges',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1843,
  editions: [{
    id: 'french-gutenberg-georges-dumas',
    resourceId: 'georges-dumas',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    textAssetId: GEORGES_DUMAS_ASSETS[0].id,
    assetIds: [GEORGES_DUMAS_ASSETS[0].id],
    encoding: 'utf8',
    sections: GEORGES_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30',
    ],
  }],
}

export const RESOURCE = {
  id: 'georges-dumas',
  shelf: { author: 'Alexandre Dumas', region: 'Africa', setting: 'Mauritius (Île de France)', startYear: 1810, endYear: 1824 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Georges',
  summary: 'Georges Munier, the son of a mulatto planter, returns to the Île de France and leads the slaves’ revolt of 1824, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18271',
  reviewedVersion: 'eBook #18271 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #18271 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Georges by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: '30 chapters in 2,720 paragraphs and 117,920 words, in French',
  estimatedDownloadBytes: GEORGES_DUMAS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Georges reading', 'Georges search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'georges-dumas',
    editionId: 'french-gutenberg-georges-dumas',
    books: 30,
    firstBook: 'c1',
    lastBook: 'c30',
    units: 2720,
    words: 117_920,
    footnotes: 0,
    divisionsSha256: 'c91a6db66c115746182a3b605f69c9b42d8ca3ab652f89a835eb03043e7bf175',
    title: 'Georges',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['c1', 1, 'Ne vous est-il pas arrivé quelquefois, p'],
      ['c16', 1, 'Pendant la nuit, l\'ouragan cessa; mais c'],
      ['c30', 168, '—Si je ne devais pas vivre avec toi, Sar'],
    ],
  },
  assets: GEORGES_DUMAS_ASSETS,
}
