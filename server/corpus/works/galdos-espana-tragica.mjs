// España trágica: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_ESPANA_TRAGICA_PAGES,
  TRANSCLUDED_PAGES as GALDOS_ESPANA_TRAGICA_TRANSCLUDED,
  ASSETS as GALDOS_ESPANA_TRAGICA_ASSETS,
  DOWNLOAD_BYTES as GALDOS_ESPANA_TRAGICA_DOWNLOAD_BYTES,
} from '../sources/galdos-espana-tragica-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-espana-tragica',
  title: 'España trágica',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1909,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 42 },
  editions: [{
    id: 'spanish-wikisource-espana-tragica',
    resourceId: 'galdos-espana-tragica',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'España trágica',
    // The transcription leaves no space beside many of its italic and bold tags.
    spaceAtEmphasisTags: true,
    pageTitles: GALDOS_ESPANA_TRAGICA_PAGES,
    transcludedPages: GALDOS_ESPANA_TRAGICA_TRANSCLUDED,
    assetIds: GALDOS_ESPANA_TRAGICA_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(31),
  }],
}

export const RESOURCE = {
  id: 'galdos-espana-tragica',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 42 }, region: 'Europe', setting: 'Spain', startYear: 1870, endYear: 1870 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'España trágica',
  summary: 'The year 1870 and the assassination of General Prim. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Espa%C3%B1a_tr%C3%A1gica',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'España trágica by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '31 chapters in 680 paragraphs and 76,226 words, in Spanish',
  estimatedDownloadBytes: GALDOS_ESPANA_TRAGICA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['España trágica reading', 'España trágica search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-espana-tragica',
    editionId: 'spanish-wikisource-espana-tragica',
    books: 31,
    firstBook: 'c1',
    lastBook: 'c31',
    units: 680,
    words: 76_226,
    footnotes: 0,
    divisionsSha256: '276f4c2bb37a52666bd1b2ee62c12a221eee287b0414eda1ea25751c81a31551',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, '«1.º de Enero.- Ha sonado la última camp'],
      ['c16', 1, 'Al tener que referir el cómo y cuándo re'],
      ['c31', 6, 'Madrid, Marzo de 1909.'],
    ],
  },
  assets: GALDOS_ESPANA_TRAGICA_ASSETS,
}
