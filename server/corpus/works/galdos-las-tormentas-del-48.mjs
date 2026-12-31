// Las tormentas del 48: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_LAS_TORMENTAS_DEL_48_PAGES,
  TRANSCLUDED_PAGES as GALDOS_LAS_TORMENTAS_DEL_48_TRANSCLUDED,
  ASSETS as GALDOS_LAS_TORMENTAS_DEL_48_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LAS_TORMENTAS_DEL_48_DOWNLOAD_BYTES,
} from '../sources/galdos-las-tormentas-del-48-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-las-tormentas-del-48',
  title: 'Las tormentas del 48',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1902,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 31 },
  editions: [{
    id: 'spanish-wikisource-las-tormentas-del-48',
    resourceId: 'galdos-las-tormentas-del-48',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Las tormentas del 48',
    pageTitles: GALDOS_LAS_TORMENTAS_DEL_48_PAGES,
    transcludedPages: GALDOS_LAS_TORMENTAS_DEL_48_TRANSCLUDED,
    assetIds: GALDOS_LAS_TORMENTAS_DEL_48_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(31),
  }],
}

export const RESOURCE = {
  id: 'galdos-las-tormentas-del-48',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 31 }, region: 'Europe', setting: 'Spain', startYear: 1847, endYear: 1848 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Las tormentas del 48',
  summary: 'Madrid in the year of Europe’s revolutions, in the memoirs of José Fajardo. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Las_tormentas_del_48',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Las tormentas del 48 by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '31 chapters in 620 paragraphs and 73,395 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LAS_TORMENTAS_DEL_48_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Las tormentas del 48 reading', 'Las tormentas del 48 search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-las-tormentas-del-48',
    editionId: 'spanish-wikisource-las-tormentas-del-48',
    books: 31,
    firstBook: 'c1',
    lastBook: 'c31',
    units: 620,
    words: 73_395,
    footnotes: 0,
    divisionsSha256: '276f4c2bb37a52666bd1b2ee62c12a221eee287b0414eda1ea25751c81a31551',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Vive Dios, que no dejo pasar este día si'],
      ['c16', 1, '12 de Abril.- Hace días deserté de la ca'],
      ['c31', 7, 'Madrid, Marzo-Abril de 1902.'],
    ],
  },
  assets: GALDOS_LAS_TORMENTAS_DEL_48_ASSETS,
}
