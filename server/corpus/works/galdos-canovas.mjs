// Cánovas: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_CANOVAS_PAGES,
  TRANSCLUDED_PAGES as GALDOS_CANOVAS_TRANSCLUDED,
  ASSETS as GALDOS_CANOVAS_ASSETS,
  DOWNLOAD_BYTES as GALDOS_CANOVAS_DOWNLOAD_BYTES,
} from '../sources/galdos-canovas-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-canovas',
  title: 'Cánovas',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1912,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 46 },
  editions: [{
    id: 'spanish-wikisource-canovas',
    resourceId: 'galdos-canovas',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Cánovas',
    pageTitles: GALDOS_CANOVAS_PAGES,
    transcludedPages: GALDOS_CANOVAS_TRANSCLUDED,
    assetIds: GALDOS_CANOVAS_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-canovas',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 46 }, region: 'Europe', setting: 'Spain', startYear: 1875, endYear: 1880 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Cánovas',
  summary: 'The Bourbon restoration under Cánovas del Castillo. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/C%C3%A1novas',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Cánovas by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '28 chapters in 688 paragraphs and 64,352 words, in Spanish',
  estimatedDownloadBytes: GALDOS_CANOVAS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Cánovas reading', 'Cánovas search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-canovas',
    editionId: 'spanish-wikisource-canovas',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 688,
    words: 64_352,
    footnotes: 0,
    divisionsSha256: '8ddc671ca3ff1b91efdd7498a47bb7f93df033215d7f24e661b384ea36d694d2',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Los ociosos caballeros y damas aburridas'],
      ['c15', 1, 'Desde aquel día, que en mi mente quedó m'],
      ['c28', 7, 'Madrid-Santander.- Marzo-Agosto de 1912.'],
    ],
  },
  assets: GALDOS_CANOVAS_ASSETS,
}
