// Joseph Balsamo: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as JOSEPH_BALSAMO_PAGES,
  TRANSCLUDED_PAGES as JOSEPH_BALSAMO_TRANSCLUDED,
  INDEX_PAGES as JOSEPH_BALSAMO_INDEX,
  ASSETS as JOSEPH_BALSAMO_ASSETS,
  DOWNLOAD_BYTES as JOSEPH_BALSAMO_DOWNLOAD_BYTES,
} from '../sources/joseph-balsamo-source.mjs'
import { chapterRange } from './shared/headings.mjs'

const SERIES = { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 1 }

export const WORK = {
  id: 'joseph-balsamo',
  title: 'Joseph Balsamo',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1846,
  series: SERIES,
  editions: [{
    id: 'french-wikisource-joseph-balsamo',
    resourceId: 'joseph-balsamo',
    label: 'French original, the Michel Lévy edition of 1872 (Wikisource)',
    language: 'fra',
    format: 'wikisource-mainspace',
    wiki: 'fr',
    title: 'Joseph Balsamo',
    // The first chapter page of the introduction and of the novel opens with the part's heading.
    partHeadings: true,
    // The line that ends the book.
    leaveOutParagraphs: ['FIN DE JOSEPH BALSAMO.'],
    pageTitles: JOSEPH_BALSAMO_PAGES,
    transcludedPages: JOSEPH_BALSAMO_TRANSCLUDED,
    // The main page shows the contents its index page gives.
    indexPages: JOSEPH_BALSAMO_INDEX,
    assetIds: JOSEPH_BALSAMO_ASSETS.map((asset) => asset.id),
    spinePaths: [...chapterRange(3, 'introduction/'), ...chapterRange(164, 'joseph-balsamo/'), 'joseph-balsamo/epilogue'],
  }],
}

export const RESOURCE = {
  id: 'joseph-balsamo',
  shelf: { author: 'Alexandre Dumas', series: SERIES, region: 'Europe', setting: 'France', startYear: 1770, endYear: 1774 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Joseph Balsamo',
  summary: 'The first of the Marie-Antoinette romances: Joseph Balsamo, the future Cagliostro, at the court of Louis XV, from the arrival of the dauphine in 1770 to the death of the king in 1774. In Dumas’s own French.',
  sourceName: 'French Wikisource',
  sourceUrl: 'https://fr.wikisource.org/wiki/Joseph_Balsamo',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870 and the edition was printed in 1872, so the text is free in the United States and Norway, and the Wikisource transcription is free to reuse. The notes the transcribers added are not installed with the reading text.',
  attribution: 'Joseph Balsamo by Alexandre Dumas (Michel Lévy frères, Paris, 1872, five volumes); transcription from French Wikisource.',
  scope: 'The introduction in 3 chapters, 164 chapters and the epilogue in 21,679 paragraphs and 466,300 words, with Dumas’s 12 notes, in French; where the transcription marks a printer’s slip, the corrected word is read',
  estimatedDownloadBytes: JOSEPH_BALSAMO_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['Joseph Balsamo reading', 'Joseph Balsamo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'joseph-balsamo',
    editionId: 'french-wikisource-joseph-balsamo',
    books: 168,
    firstBook: 'introduction/c1',
    lastBook: 'joseph-balsamo/epilogue',
    units: 21679,
    words: 466_300,
    footnotes: 12,
    divisionsSha256: '2c6b830ab9c9ee4a0e14e85fa0338dda803ea985b60efd38688edfa26bb678a9',
    samples: [
      ['introduction/c1', 1, 'Sur la rive gauche du Rhin, à quelques l'],
      ['joseph-balsamo/c82', 1, 'Une longue file de carrosses encombrait '],
      ['joseph-balsamo/epilogue', 102, '— Demain, elle sera exilée, dit le vieil'],
    ],
  },
  assets: JOSEPH_BALSAMO_ASSETS,
}
