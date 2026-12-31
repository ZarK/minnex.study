// Narváez: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_NARVAEZ_PAGES,
  TRANSCLUDED_PAGES as GALDOS_NARVAEZ_TRANSCLUDED,
  ASSETS as GALDOS_NARVAEZ_ASSETS,
  DOWNLOAD_BYTES as GALDOS_NARVAEZ_DOWNLOAD_BYTES,
} from '../sources/galdos-narvaez-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-narvaez',
  title: 'Narváez',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1902,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 32 },
  editions: [{
    id: 'spanish-wikisource-narvaez',
    resourceId: 'galdos-narvaez',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Narváez',
    pageTitles: GALDOS_NARVAEZ_PAGES,
    transcludedPages: GALDOS_NARVAEZ_TRANSCLUDED,
    assetIds: GALDOS_NARVAEZ_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(32),
  }],
}

export const RESOURCE = {
  id: 'galdos-narvaez',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 32 }, region: 'Europe', setting: 'Spain', startYear: 1848, endYear: 1849 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Narváez',
  summary: 'The rule of General Narváez, in the memoirs of José Fajardo. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Narv%C3%A1ez',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Narváez by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '32 chapters in 720 paragraphs and 82,406 words, in Spanish',
  estimatedDownloadBytes: GALDOS_NARVAEZ_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Narváez reading', 'Narváez search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-narvaez',
    editionId: 'spanish-wikisource-narvaez',
    books: 32,
    firstBook: 'c1',
    lastBook: 'c32',
    units: 720,
    words: 82_406,
    footnotes: 0,
    divisionsSha256: '252cca30cddf28d70145de743b6ecd9dd826a5379d4d706e78b2828e68208802',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Atienza, Octubre.- Dirijo hacia ti mi ro'],
      ['c17', 1, '8 de Junio.- Obligado a reflejar en esto'],
      ['c32', 15, 'Santander (San Quintín), Julio-Agosto de'],
    ],
  },
  assets: GALDOS_NARVAEZ_ASSETS,
}
