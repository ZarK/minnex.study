// Salammbo: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as SALAMMBO_ASSETS,
  DOWNLOAD_BYTES as SALAMMBO_DOWNLOAD_BYTES,
} from '../sources/salammbo-source.mjs'
import { DUMAS_NUMBERED_CHAPTERS } from './shared/dumas-french.mjs'

// Fifteen chapters, each named in capitals under its number, then the publisher's glossary and
// the appendix of letters.
const SALAMMBO_SECTIONS = [
  // A chapter's number stands at the margin; the volume number of the title page and the letters
  // of the glossary are set in from it.
  { ...DUMAS_NUMBERED_CHAPTERS, asPrinted: true },
  { pattern: /^GLOSSAIRE ALPHABÉTIQUE$/u, path: () => 'glossaire', title: 'Glossaire alphabétique des mots peu connus cités dans l’ouvrage' },
  { pattern: /^APPENDICE$/u, path: () => 'appendice', title: 'Appendice' },
  { pattern: /^TABLE$/u, skip: true },
]

export const WORK = {
  id: 'salammbo',
  title: 'Salammbo',
  originalTitle: 'Salammbô',
  authors: ['Gustave Flaubert'],
  originalLanguage: 'fra',
  firstPublished: 1862,
  editions: [{
    id: 'french-gutenberg-salammbo',
    resourceId: 'salammbo',
    label: 'French original (Project Gutenberg, the Quantin edition of 1885)',
    language: 'fra',
    format: 'gutenberg-text',
    textAssetId: SALAMMBO_ASSETS[0].id,
    assetIds: [SALAMMBO_ASSETS[0].id],
    encoding: 'utf8',
    sections: SALAMMBO_SECTIONS,
    // The rest of the glossary's heading, and the word that ends the novel.
    leaveOut: /^(?:DES MOTS PEU CONNUS CITÉS DANS L'OUVRAGE|FIN\.)$/u,
    characters: [[/_+/gu, '']],
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'glossaire', 'appendice',
    ],
  }],
}

export const RESOURCE = {
  id: 'salammbo',
  shelf: { author: 'Gustave Flaubert', region: 'Africa', setting: 'Carthage', startYear: -240, endYear: -237 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Salammbô',
  summary: 'The revolt of the mercenaries against Carthage after the first Punic war, and Salammbô, daughter of Hamilcar, in Flaubert’s own French, with the glossary of the 1885 edition and the letters Flaubert, Sainte-Beuve and Frœhner exchanged about the book.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/48881',
  reviewedVersion: 'eBook #48881 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #48881 as plain text, read on 2026-12-14',
  rights: 'Public domain: Gustave Flaubert died in 1880, Charles-Augustin Sainte-Beuve in 1869 and Guillaume Frœhner in 1925; the unsigned glossary was published in 1885. The Project Gutenberg license applies to the ebook file.',
  attribution: 'Salammbô by Gustave Flaubert, in the edition A. Quantin published in 1885; electronic text from Project Gutenberg.',
  scope: '15 chapters, the glossary and the appendix of letters in 2,170 paragraphs and 106,608 words, with 3 notes, in French',
  estimatedDownloadBytes: SALAMMBO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Salammbô reading', 'Salammbô search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'salammbo',
    editionId: 'french-gutenberg-salammbo',
    books: 17,
    firstBook: 'c1',
    lastBook: 'appendice',
    units: 2170,
    words: 106_608,
    footnotes: 3,
    divisionsSha256: '5d5016c5db9ccdba90f88e0de4a3922264c0a40e0a87a91256b2ba41797c03e0',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'C\'était à Mégara, faubourg de Carthage, '],
      ['c9', 1, 'Il avait pensé que les Mercenaires l\'att'],
      ['appendice', 103, '(L\'Opinion Nationale, 4 février 1863.)'],
    ],
  },
  assets: SALAMMBO_ASSETS,
}
