// The Betrothed: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as I_PROMESSI_SPOSI_ASSETS,
  DOWNLOAD_BYTES as I_PROMESSI_SPOSI_DOWNLOAD_BYTES,
} from '../sources/i-promessi-sposi-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'

// Scherillo's study in ten numbered sections, then the novel: its introduction and 38 chapters.
// The notes stand under the paragraphs that cite them.
const PROMESSI_SPOSI_SECTIONS = [
  { pattern: /^GLI ANNI DI NOVIZIATO POETICO$/u, part: 'saggio', partTitle: 'Michele Scherillo: Gli anni di noviziato poetico di Alessandro Manzoni' },
  { pattern: /^INDICE DEI CAPITOLI DE(?:L SAGGIO|I PROMESSI SPOSI)$/u, skip: true },
  { pattern: /^([IVX]+)\.$/u, path: (match) => `saggio/c${romanNumeralValue(match[1])}`, title: (match) => match[1] },
  // The publisher's list of the other volumes, after the end of the novel.
  { pattern: /^OPERE DI ALESSANDRO MANZONI$/u, skip: true },
  { pattern: /^INTRODUZIONE$/u, path: () => 'introduzione', title: 'Introduzione' },
  { pattern: /^CAPITOLO (PRIMO|[IVXLC]+)\.$/u, path: (match) => `c${match[1] === 'PRIMO' ? 1 : romanNumeralValue(match[1])}`, title: (match) => `Capitolo ${match[1] === 'PRIMO' ? 'primo' : match[1]}` },
]

export const WORK = {
  id: 'i-promessi-sposi',
  title: 'The Betrothed',
  originalTitle: 'I promessi sposi',
  authors: ['Alessandro Manzoni'],
  originalLanguage: 'ita',
  firstPublished: 1827,
  editions: [{
    id: 'italian-gutenberg-i-promessi-sposi',
    resourceId: 'i-promessi-sposi',
    label: 'Italian original (Project Gutenberg, the Hoepli edition with Michele Scherillo’s study)',
    language: 'ita',
    format: 'gutenberg-text',
    textAssetId: I_PROMESSI_SPOSI_ASSETS[0].id,
    assetIds: [I_PROMESSI_SPOSI_ASSETS[0].id],
    encoding: 'utf8',
    sections: PROMESSI_SPOSI_SECTIONS,
    // The rest of the study's heading, the book's title above the introduction and the first chapter,
    // the plates and the word that ends the book.
    leaveOut: /^(?:DI|ALESSANDRO MANZONI|I PROMESSI SPOSI|FINE\.|\[Illustrazione[^\]]*\])$/u,
    verseIndent: 4,
    characters: [[/_+/gu, '']],
    spinePaths: [
      'saggio/c1', 'saggio/c2', 'saggio/c3', 'saggio/c4', 'saggio/c5', 'saggio/c6', 'saggio/c7', 'saggio/c8', 'saggio/c9', 'saggio/c10', 'introduzione',
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22',
      'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38',
    ],
  }],
}

export const RESOURCE = {
  id: 'i-promessi-sposi',
  shelf: { author: 'Alessandro Manzoni', region: 'Europe', setting: 'Lombardy, Italy', startYear: 1628, endYear: 1630 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'ita',
  languageName: 'Italian',
  title: 'I promessi sposi',
  summary: 'Alessandro Manzoni’s novel of Renzo and Lucia in Lombardy under Spanish rule, through the famine, the war and the plague of 1630, in the author’s own Italian, preceded by Michele Scherillo’s study of Manzoni’s years as a young poet.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/45334',
  reviewedVersion: 'eBook #45334 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #45334 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alessandro Manzoni died in 1873 and Michele Scherillo, who wrote the study, in 1930; the Project Gutenberg license applies to the ebook file.',
  attribution: 'I promessi sposi by Alessandro Manzoni, with a study by Michele Scherillo (Hoepli); electronic text from Project Gutenberg.',
  scope: 'Michele Scherillo’s study in ten sections, the introduction and 38 chapters in 2,964 paragraphs and 227,709 words, with 44 notes, in Italian',
  estimatedDownloadBytes: I_PROMESSI_SPOSI_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['I promessi sposi reading', 'I promessi sposi search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'i-promessi-sposi',
    editionId: 'italian-gutenberg-i-promessi-sposi',
    books: 49,
    firstBook: 'saggio/c1',
    lastBook: 'c38',
    units: 2964,
    words: 227_709,
    footnotes: 44,
    divisionsSha256: '8df68def38575984c149a9e1547f6f66c09f1b0826461f531bdeac10033bb578',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['saggio/c1', 1, 'Chiudendo il Discorso che prepose alla r'],
      ['c14', 1, 'La folla rimasta indietro cominciò a sba'],
      ['c38', 80, 'La quale, se non v\'è dispiaciuta affatto'],
    ],
  },
  assets: I_PROMESSI_SPOSI_ASSETS,
}
