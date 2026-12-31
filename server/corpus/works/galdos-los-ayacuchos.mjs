// Los Ayacuchos: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_LOS_AYACUCHOS_PAGES,
  TRANSCLUDED_PAGES as GALDOS_LOS_AYACUCHOS_TRANSCLUDED,
  ASSETS as GALDOS_LOS_AYACUCHOS_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LOS_AYACUCHOS_DOWNLOAD_BYTES,
} from '../sources/galdos-los-ayacuchos-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-los-ayacuchos',
  title: 'Los Ayacuchos',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1900,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 29 },
  editions: [{
    id: 'spanish-wikisource-los-ayacuchos',
    resourceId: 'galdos-los-ayacuchos',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Los Ayacuchos',
    pageTitles: GALDOS_LOS_AYACUCHOS_PAGES,
    transcludedPages: GALDOS_LOS_AYACUCHOS_TRANSCLUDED,
    assetIds: GALDOS_LOS_AYACUCHOS_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(38),
  }],
}

export const RESOURCE = {
  id: 'galdos-los-ayacuchos',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 29 }, region: 'Europe', setting: 'Spain', startYear: 1841, endYear: 1843 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Los Ayacuchos',
  summary: 'Espartero’s regency and the bombardment of Barcelona, told largely in letters. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Los_Ayacuchos',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Los Ayacuchos by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '38 chapters in 618 paragraphs and 75,525 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LOS_AYACUCHOS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Los Ayacuchos reading', 'Los Ayacuchos search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-los-ayacuchos',
    editionId: 'spanish-wikisource-los-ayacuchos',
    books: 38,
    firstBook: 'c1',
    lastBook: 'c38',
    units: 618,
    words: 75_525,
    footnotes: 0,
    divisionsSha256: '97ab79d0c55c867e83428c353a7602bcc421a987a9c4a4622b914fa5bc6f4fe4',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'In diebus illis (Octubre de 1841) había '],
      ['c20', 1, '(Del mismo a Demetria)'],
      ['c38', 24, 'Madrid, Mayo-Junio de 1900.'],
    ],
  },
  assets: GALDOS_LOS_AYACUCHOS_ASSETS,
}
