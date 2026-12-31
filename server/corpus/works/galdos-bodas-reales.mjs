// Bodas reales: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_BODAS_REALES_PAGES,
  TRANSCLUDED_PAGES as GALDOS_BODAS_REALES_TRANSCLUDED,
  ASSETS as GALDOS_BODAS_REALES_ASSETS,
  DOWNLOAD_BYTES as GALDOS_BODAS_REALES_DOWNLOAD_BYTES,
} from '../sources/galdos-bodas-reales-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-bodas-reales',
  title: 'Bodas reales',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1900,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 30 },
  editions: [{
    id: 'spanish-wikisource-bodas-reales',
    resourceId: 'galdos-bodas-reales',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Bodas reales',
    pageTitles: GALDOS_BODAS_REALES_PAGES,
    transcludedPages: GALDOS_BODAS_REALES_TRANSCLUDED,
    assetIds: GALDOS_BODAS_REALES_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(35),
  }],
}

export const RESOURCE = {
  id: 'galdos-bodas-reales',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 30 }, region: 'Europe', setting: 'Spain', startYear: 1843, endYear: 1846 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Bodas reales',
  summary: 'The fall of Espartero and the marriages of Isabella II and her sister in 1846. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Bodas_reales',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Bodas reales by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '35 chapters in 489 paragraphs and 74,446 words, in Spanish',
  estimatedDownloadBytes: GALDOS_BODAS_REALES_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Bodas reales reading', 'Bodas reales search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-bodas-reales',
    editionId: 'spanish-wikisource-bodas-reales',
    books: 35,
    firstBook: 'c1',
    lastBook: 'c35',
    units: 489,
    words: 74_446,
    footnotes: 0,
    divisionsSha256: 'af7fb2945f4e749a13a3aeda1b3bab69d8ce648ebe5fcbf8c885c0458d892924',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Si la Historia, menos desmemoriada que e'],
      ['c18', 1, 'Con instintivo saber psicológico pensaba'],
      ['c35', 12, 'Santander (San Quintín), Septiembre-Octu'],
    ],
  },
  assets: GALDOS_BODAS_REALES_ASSETS,
}
