// Montes de Oca: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_MONTES_DE_OCA_PAGES,
  TRANSCLUDED_PAGES as GALDOS_MONTES_DE_OCA_TRANSCLUDED,
  ASSETS as GALDOS_MONTES_DE_OCA_ASSETS,
  DOWNLOAD_BYTES as GALDOS_MONTES_DE_OCA_DOWNLOAD_BYTES,
} from '../sources/galdos-montes-de-oca-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-montes-de-oca',
  title: 'Montes de Oca',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1900,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 28 },
  editions: [{
    id: 'spanish-wikisource-montes-de-oca',
    resourceId: 'galdos-montes-de-oca',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Montes de Oca',
    pageTitles: GALDOS_MONTES_DE_OCA_PAGES,
    transcludedPages: GALDOS_MONTES_DE_OCA_TRANSCLUDED,
    assetIds: GALDOS_MONTES_DE_OCA_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(30),
  }],
}

export const RESOURCE = {
  id: 'galdos-montes-de-oca',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 28 }, region: 'Europe', setting: 'Spain', startYear: 1841, endYear: 1841 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Montes de Oca',
  summary: 'The rising of October 1841 and the execution of Manuel Montes de Oca. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Montes_de_Oca',
  reviewedVersion: 'pages at their revisions of 2026-12-13',
  publishedVersion: 'pages at their revisions of 2026-12-13',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Montes de Oca by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '30 chapters in 764 paragraphs and 61,334 words, in Spanish',
  estimatedDownloadBytes: GALDOS_MONTES_DE_OCA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Montes de Oca reading', 'Montes de Oca search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-montes-de-oca',
    editionId: 'spanish-wikisource-montes-de-oca',
    books: 30,
    firstBook: 'c1',
    lastBook: 'c30',
    units: 764,
    words: 61_334,
    footnotes: 0,
    divisionsSha256: 'ece91372cc04ec5baebe03876b3162fe56c1af7376bfd34f9afe7f4238b72499',
    samples: [
      ['c1', 1, 'En los cuarenta andaba el siglo cuando s'],
      ['c16', 1, 'Obediente quizás a estímulos de su conci'],
      ['c30', 14, 'Madrid, Marzo-Abril de 1900.'],
    ],
  },
  assets: GALDOS_MONTES_DE_OCA_ASSETS,
}
