// Amadeo I: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_AMADEO_I_PAGES,
  TRANSCLUDED_PAGES as GALDOS_AMADEO_I_TRANSCLUDED,
  ASSETS as GALDOS_AMADEO_I_ASSETS,
  DOWNLOAD_BYTES as GALDOS_AMADEO_I_DOWNLOAD_BYTES,
} from '../sources/galdos-amadeo-i-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-amadeo-i',
  title: 'Amadeo I',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1910,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 43 },
  editions: [{
    id: 'spanish-wikisource-amadeo-i',
    resourceId: 'galdos-amadeo-i',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Amadeo I',
    pageTitles: GALDOS_AMADEO_I_PAGES,
    transcludedPages: GALDOS_AMADEO_I_TRANSCLUDED,
    assetIds: GALDOS_AMADEO_I_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-amadeo-i',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 43 }, region: 'Europe', setting: 'Spain', startYear: 1871, endYear: 1873 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Amadeo I',
  summary: 'The short reign of Amadeo of Savoy. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Amadeo_I',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Amadeo I by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '28 chapters in 524 paragraphs and 73,117 words, in Spanish',
  estimatedDownloadBytes: GALDOS_AMADEO_I_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Amadeo I reading', 'Amadeo I search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-amadeo-i',
    editionId: 'spanish-wikisource-amadeo-i',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 524,
    words: 73_117,
    footnotes: 0,
    divisionsSha256: '40bea2b63145c4705f1f9f4a7fe6a23bb72be0545f0624d47a31d77fbbb1aae7',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'El 2 de Enero de 1871 vimos entrar en lo'],
      ['c15', 1, 'A poco de pasar de Burgos, envainó mi pa'],
      ['c28', 7, 'Santander-Madrid, Agosto-Octubre de 1910'],
    ],
  },
  assets: GALDOS_AMADEO_I_ASSETS,
}
