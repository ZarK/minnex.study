// Ettore Fieramosca: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as ETTORE_FIERAMOSCA_ASSETS,
  DOWNLOAD_BYTES as ETTORE_FIERAMOSCA_DOWNLOAD_BYTES,
} from '../sources/ettore-fieramosca-source.mjs'

// Nineteen chapters numbered in words and the conclusion; the author's notes stand under the
// chapters and go back to the paragraphs that cite them.
const FIERAMOSCA_SECTIONS = [
  { pattern: /^CAPITOLO ([A-Z]+)\.$/u, path: (_match, _part, count) => `c${count}`, title: (match) => `Capitolo ${match[1].toLowerCase()}` },
  { pattern: /^CONCLUSIONE\.$/u, path: () => 'conclusione', title: 'Conclusione' },
  { pattern: /^INDICE$/u, skip: true },
]

export const WORK = {
  id: 'ettore-fieramosca',
  title: 'Ettore Fieramosca',
  originalTitle: 'Ettore Fieramosca, ossia La disfida di Barletta',
  authors: ['Massimo d’Azeglio'],
  originalLanguage: 'ita',
  firstPublished: 1833,
  editions: [{
    id: 'italian-gutenberg-ettore-fieramosca',
    resourceId: 'ettore-fieramosca',
    label: 'Italian original (Project Gutenberg, the Le Monnier edition of 1850)',
    language: 'ita',
    format: 'gutenberg-text',
    textAssetId: ETTORE_FIERAMOSCA_ASSETS[0].id,
    assetIds: [ETTORE_FIERAMOSCA_ASSETS[0].id],
    encoding: 'utf8',
    sections: FIERAMOSCA_SECTIONS,
    // The heading over a chapter's notes, the word that ends the book and the printer's line.
    leaveOut: /^(?:NOTE:|FINE\.|BASTIA\.—TIPOGRAFIA FABIANI\.)$/u,
    verseIndent: 6,
    characters: [[/_+/gu, '']],
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'conclusione',
    ],
  }],
}

export const RESOURCE = {
  id: 'ettore-fieramosca',
  shelf: { author: 'Massimo d’Azeglio', region: 'Europe', setting: 'Barletta, Italy', startYear: 1503, endYear: 1503 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'ita',
  languageName: 'Italian',
  title: 'Ettore Fieramosca',
  summary: 'Massimo d’Azeglio’s novel of the challenge of Barletta in 1503, when thirteen Italian knights fought thirteen French, in the author’s own Italian, with his notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/44797',
  reviewedVersion: 'eBook #44797 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #44797 as plain text, read on 2026-12-14',
  rights: 'Public domain: Massimo d’Azeglio died in 1866; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Ettore Fieramosca by Massimo d’Azeglio; electronic text from Project Gutenberg.',
  scope: '19 chapters and the conclusion in 1,154 paragraphs and 87,441 words, with 13 notes, in Italian',
  estimatedDownloadBytes: ETTORE_FIERAMOSCA_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Ettore Fieramosca reading', 'Ettore Fieramosca search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ettore-fieramosca',
    editionId: 'italian-gutenberg-ettore-fieramosca',
    books: 20,
    firstBook: 'c1',
    lastBook: 'conclusione',
    units: 1154,
    words: 87_441,
    footnotes: 13,
    divisionsSha256: 'f5c6d051dd43749a2ae7cbfe208608bb9f01f3e04dfc686877fba6a41aa70299',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Al cadere d\'una bella giornata d\'aprile '],
      ['c11', 1, 'La cattura di Pietraccio e della madre e'],
      ['conclusione', 45, 'Ci sia permesso aggiungere che ora, per '],
    ],
  },
  assets: ETTORE_FIERAMOSCA_ASSETS,
}
