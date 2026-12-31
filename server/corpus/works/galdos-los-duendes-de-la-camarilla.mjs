// Los duendes de la camarilla: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_PAGES,
  TRANSCLUDED_PAGES as GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_TRANSCLUDED,
  ASSETS as GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_DOWNLOAD_BYTES,
} from '../sources/galdos-los-duendes-de-la-camarilla-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-los-duendes-de-la-camarilla',
  title: 'Los duendes de la camarilla',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1903,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 33 },
  editions: [{
    id: 'spanish-wikisource-los-duendes-de-la-camarilla',
    resourceId: 'galdos-los-duendes-de-la-camarilla',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'Los duendes de la camarilla',
    pageTitles: GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_PAGES,
    transcludedPages: GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_TRANSCLUDED,
    assetIds: GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(33),
  }],
}

export const RESOURCE = {
  id: 'galdos-los-duendes-de-la-camarilla',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 33 }, region: 'Europe', setting: 'Spain', startYear: 1850, endYear: 1852 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Los duendes de la camarilla',
  summary: 'The palace clique around Isabella II and the attempt on her life in 1852. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Los_duendes_de_la_camarilla',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'Los duendes de la camarilla by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '33 chapters in 771 paragraphs and 72,155 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Los duendes de la camarilla reading', 'Los duendes de la camarilla search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-los-duendes-de-la-camarilla',
    editionId: 'spanish-wikisource-los-duendes-de-la-camarilla',
    books: 33,
    firstBook: 'c1',
    lastBook: 'c33',
    units: 771,
    words: 72_155,
    footnotes: 0,
    divisionsSha256: '684c79c37aa0d0c2dbde178faeb8004ee7a70cb67b53510119b1f2a51188976c',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Medio siglo era por filo... poco menos. '],
      ['c17', 1, 'Con pena de abandonar su casa y el cuida'],
      ['c33', 16, 'Madrid, Febrero-Marzo de 1903.'],
    ],
  },
  assets: GALDOS_LOS_DUENDES_DE_LA_CAMARILLA_ASSETS,
}
