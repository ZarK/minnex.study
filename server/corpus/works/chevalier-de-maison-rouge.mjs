// Le Chevalier de Maison-Rouge: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as CHEVALIER_DE_MAISON_ROUGE_1_ASSETS,
  DOWNLOAD_BYTES as CHEVALIER_DE_MAISON_ROUGE_1_DOWNLOAD_BYTES,
} from '../sources/chevalier-de-maison-rouge-1-source.mjs'
import { DUMAS_NUMBERED_CHAPTERS, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'
import { chapterRange } from './shared/headings.mjs'

const DUMAS_BIBLIOGRAPHY = { pattern: /^Bibliographie--OEuvres complètes:$/u, skip: true }

export const WORK = {
  id: 'chevalier-de-maison-rouge',
  title: 'Le Chevalier de Maison-Rouge',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1845,
  series: { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 5 },
  editions: [{
    id: 'french-gutenberg-chevalier-de-maison-rouge',
    resourceId: 'chevalier-de-maison-rouge',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: CHEVALIER_DE_MAISON_ROUGE_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
    ],
    assetIds: [CHEVALIER_DE_MAISON_ROUGE_1_ASSETS[0].id],
    sections: [DUMAS_NUMBERED_CHAPTERS, DUMAS_BIBLIOGRAPHY],
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: chapterRange(56),
  }],
}

export const RESOURCE = {
  id: 'chevalier-de-maison-rouge',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 5 }, region: 'Europe', setting: 'Paris', startYear: 1793, endYear: 1793 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Le Chevalier de Maison-Rouge',
  summary: 'A plot to free Marie-Antoinette during the Terror, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18006',
  reviewedVersion: 'eBook #18006 as read on 2026-10-31',
  publishedVersion: 'eBook #18006 as read on 2026-10-31',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Le Chevalier de Maison-Rouge by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: '56 chapters in 5,576 paragraphs and 126,250 words, in French',
  estimatedDownloadBytes: CHEVALIER_DE_MAISON_ROUGE_1_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Le Chevalier de Maison-Rouge reading', 'Le Chevalier de Maison-Rouge search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'chevalier-de-maison-rouge',
    editionId: 'french-gutenberg-chevalier-de-maison-rouge',
    books: 56,
    firstBook: 'c1',
    lastBook: 'c56',
    units: 5576,
    words: 126_250,
    footnotes: 0,
    title: 'Le Chevalier de Maison-Rouge',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['c1', 1, 'C\'était pendant la soirée du 10 mars 179'],
      ['c29', 1, 'Comme il achevait en lui-même cette réfl'],
      ['c56', 96, 'Et la tête du généreux jeune homme tomba'],
    ],
  },
  assets: [...CHEVALIER_DE_MAISON_ROUGE_1_ASSETS],
}
