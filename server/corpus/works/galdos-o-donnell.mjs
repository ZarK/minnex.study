// O'Donnell: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_O_DONNELL_PAGES,
  TRANSCLUDED_PAGES as GALDOS_O_DONNELL_TRANSCLUDED,
  ASSETS as GALDOS_O_DONNELL_ASSETS,
  DOWNLOAD_BYTES as GALDOS_O_DONNELL_DOWNLOAD_BYTES,
} from '../sources/galdos-o-donnell-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-o-donnell',
  title: "O'Donnell",
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1904,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 35 },
  editions: [{
    id: 'spanish-wikisource-o-donnell',
    resourceId: 'galdos-o-donnell',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: "O'Donnell",
    pageTitles: GALDOS_O_DONNELL_PAGES,
    transcludedPages: GALDOS_O_DONNELL_TRANSCLUDED,
    assetIds: GALDOS_O_DONNELL_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(32),
  }],
}

export const RESOURCE = {
  id: 'galdos-o-donnell',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 35 }, region: 'Europe', setting: 'Spain', startYear: 1855, endYear: 1858 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: "O'Donnell",
  summary: 'The progressive two years and General O’Donnell’s Liberal Union. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/O%27Donnell',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: "O'Donnell by Benito Pérez Galdós; transcription from Spanish Wikisource.",
  scope: '32 chapters in 678 paragraphs and 78,605 words, in Spanish',
  estimatedDownloadBytes: GALDOS_O_DONNELL_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ["O'Donnell reading", "O'Donnell search"],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-o-donnell',
    editionId: 'spanish-wikisource-o-donnell',
    books: 32,
    firstBook: 'c1',
    lastBook: 'c32',
    units: 678,
    words: 78_605,
    footnotes: 0,
    divisionsSha256: '252cca30cddf28d70145de743b6ecd9dd826a5379d4d706e78b2828e68208802',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, "El nombre de O'Donnell al frente de este"],
      ['c17', 1, 'Eligió con exquisita cautela y previsión'],
      ['c32', 24, 'Madrid, Abril-Mayo de 1904.'],
    ],
  },
  assets: GALDOS_O_DONNELL_ASSETS,
}
