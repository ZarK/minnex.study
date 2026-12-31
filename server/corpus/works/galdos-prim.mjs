// Prim: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_PRIM_PAGES,
  TRANSCLUDED_PAGES as GALDOS_PRIM_TRANSCLUDED,
  ASSETS as GALDOS_PRIM_ASSETS,
  DOWNLOAD_BYTES as GALDOS_PRIM_DOWNLOAD_BYTES,
} from '../sources/galdos-prim-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-prim',
  title: 'Prim',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1906,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 39 },
  editions: [{
    id: 'spanish-wikisource-prim',
    resourceId: 'galdos-prim',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Prim',
    pageTitles: GALDOS_PRIM_PAGES,
    transcludedPages: GALDOS_PRIM_TRANSCLUDED,
    assetIds: GALDOS_PRIM_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(33),
  }],
}

export const RESOURCE = {
  id: 'galdos-prim',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 39 }, region: 'Europe', setting: 'Spain', startYear: 1866, endYear: 1867 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Prim',
  summary: 'General Prim’s conspiracies against Isabella II and the San Gil barracks rising of 1866. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Prim',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Prim by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '33 chapters in 619 paragraphs and 78,702 words, in Spanish',
  estimatedDownloadBytes: GALDOS_PRIM_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Prim reading', 'Prim search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-prim',
    editionId: 'spanish-wikisource-prim',
    books: 33,
    firstBook: 'c1',
    lastBook: 'c33',
    units: 619,
    words: 78_702,
    footnotes: 0,
    divisionsSha256: '98e542007f13b27b53302dcb427ea4000f82f15b6ca59820cf3c6c95bc12aaf2',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'El primogénito de Santiago Ibero y de Gr'],
      ['c17', 1, 'Y he aquí que el buen Leal, que a todo a'],
      ['c33', 17, 'Santander-Madrid, Julio a Octubre de 190'],
    ],
  },
  assets: GALDOS_PRIM_ASSETS,
}
