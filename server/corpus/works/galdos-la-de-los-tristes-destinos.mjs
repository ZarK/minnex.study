// La de los tristes destinos: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_LA_DE_LOS_TRISTES_DESTINOS_PAGES,
  TRANSCLUDED_PAGES as GALDOS_LA_DE_LOS_TRISTES_DESTINOS_TRANSCLUDED,
  ASSETS as GALDOS_LA_DE_LOS_TRISTES_DESTINOS_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LA_DE_LOS_TRISTES_DESTINOS_DOWNLOAD_BYTES,
} from '../sources/galdos-la-de-los-tristes-destinos-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-de-los-tristes-destinos',
  title: 'La de los tristes destinos',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1907,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 40 },
  editions: [{
    id: 'spanish-wikisource-la-de-los-tristes-destinos',
    resourceId: 'galdos-la-de-los-tristes-destinos',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'La de los tristes destinos',
    pageTitles: GALDOS_LA_DE_LOS_TRISTES_DESTINOS_PAGES,
    transcludedPages: GALDOS_LA_DE_LOS_TRISTES_DESTINOS_TRANSCLUDED,
    assetIds: GALDOS_LA_DE_LOS_TRISTES_DESTINOS_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(38),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-de-los-tristes-destinos',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 40 }, region: 'Europe', setting: 'Spain', startYear: 1867, endYear: 1868 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La de los tristes destinos',
  summary: 'The revolution of 1868 and the fall of Isabella II. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/La_de_los_tristes_destinos',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'La de los tristes destinos by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '38 chapters in 799 paragraphs and 87,454 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_DE_LOS_TRISTES_DESTINOS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La de los tristes destinos reading', 'La de los tristes destinos search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-de-los-tristes-destinos',
    editionId: 'spanish-wikisource-la-de-los-tristes-destinos',
    books: 38,
    firstBook: 'c1',
    lastBook: 'c38',
    units: 799,
    words: 87_454,
    footnotes: 0,
    divisionsSha256: '3c47f98f53a4aa31017ea31c6de85a586bff6b60cdffa7aff368ae598f06196b',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Madrid, 1866.- Mañana de Julio seca y lu'],
      ['c20', 1, '«Ausente tú, yo no sabía qué hacer... So'],
      ['c38', 18, 'Madrid, Enero a Mayo de 1907.'],
    ],
  },
  assets: GALDOS_LA_DE_LOS_TRISTES_DESTINOS_ASSETS,
}
