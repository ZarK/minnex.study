// La Revolución de Julio: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_LA_REVOLUCION_DE_JULIO_PAGES,
  TRANSCLUDED_PAGES as GALDOS_LA_REVOLUCION_DE_JULIO_TRANSCLUDED,
  ASSETS as GALDOS_LA_REVOLUCION_DE_JULIO_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LA_REVOLUCION_DE_JULIO_DOWNLOAD_BYTES,
} from '../sources/galdos-la-revolucion-de-julio-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-revolucion-de-julio',
  title: 'La Revolución de Julio',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1904,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 34 },
  editions: [{
    id: 'spanish-wikisource-la-revolucion-de-julio',
    resourceId: 'galdos-la-revolucion-de-julio',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'La Revolución de Julio',
    pageTitles: GALDOS_LA_REVOLUCION_DE_JULIO_PAGES,
    transcludedPages: GALDOS_LA_REVOLUCION_DE_JULIO_TRANSCLUDED,
    assetIds: GALDOS_LA_REVOLUCION_DE_JULIO_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(31),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-revolucion-de-julio',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 34 }, region: 'Europe', setting: 'Spain', startYear: 1852, endYear: 1854 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La Revolución de Julio',
  summary: 'The revolution of July 1854 in Madrid. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/La_Revoluci%C3%B3n_de_Julio',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'La Revolución de Julio by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '31 chapters in 636 paragraphs and 77,034 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_REVOLUCION_DE_JULIO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La Revolución de Julio reading', 'La Revolución de Julio search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-revolucion-de-julio',
    editionId: 'spanish-wikisource-la-revolucion-de-julio',
    books: 31,
    firstBook: 'c1',
    lastBook: 'c31',
    units: 636,
    words: 77_034,
    footnotes: 0,
    divisionsSha256: '276f4c2bb37a52666bd1b2ee62c12a221eee287b0414eda1ea25751c81a31551',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Madrid, 3 de Febrero de 1852.- En el mom'],
      ['c16', 1, 'Mi mujer y yo señalamos para la mañana d'],
      ['c31', 28, 'Santantder, Septiembre 1903.- Madrid, Ma'],
    ],
  },
  assets: GALDOS_LA_REVOLUCION_DE_JULIO_ASSETS,
}
