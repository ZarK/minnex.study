// Aita Tettauen: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_AITA_TETTAUEN_PAGES,
  TRANSCLUDED_PAGES as GALDOS_AITA_TETTAUEN_TRANSCLUDED,
  ASSETS as GALDOS_AITA_TETTAUEN_ASSETS,
  DOWNLOAD_BYTES as GALDOS_AITA_TETTAUEN_DOWNLOAD_BYTES,
} from '../sources/galdos-aita-tettauen-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-aita-tettauen',
  title: 'Aita Tettauen',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1905,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 36 },
  editions: [{
    id: 'spanish-wikisource-aita-tettauen',
    resourceId: 'galdos-aita-tettauen',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Aita Tettauen',
    pageTitles: GALDOS_AITA_TETTAUEN_PAGES,
    transcludedPages: GALDOS_AITA_TETTAUEN_TRANSCLUDED,
    assetIds: GALDOS_AITA_TETTAUEN_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(34),
  }],
}

export const RESOURCE = {
  id: 'galdos-aita-tettauen',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 36 }, region: 'Africa', setting: 'Morocco and Spain', startYear: 1859, endYear: 1860 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Aita Tettauen',
  summary: 'The African War of 1859–1860 and the taking of Tetuán. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Aita_Tettauen',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Aita Tettauen by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '34 chapters in four parts, in 579 paragraphs and 78,374 words, in Spanish',
  estimatedDownloadBytes: GALDOS_AITA_TETTAUEN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Aita Tettauen reading', 'Aita Tettauen search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-aita-tettauen',
    editionId: 'spanish-wikisource-aita-tettauen',
    books: 34,
    firstBook: 'c1',
    lastBook: 'c34',
    units: 579,
    words: 78_374,
    footnotes: 0,
    divisionsSha256: '575322da0e5e56ea9af8ddc6105660ad9b14d4073219556be04c0c6f9a89c065',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Madrid, Octubre-Noviembre de 1859'],
      ['c18', 1, 'Paseando con don Toro Godo una tarde por'],
      ['c34', 9, 'Madrid, Octubre-Noviembre-Diciembre de 1'],
    ],
  },
  assets: GALDOS_AITA_TETTAUEN_ASSETS,
}
