// España sin rey: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_ESPANA_SIN_REY_PAGES,
  TRANSCLUDED_PAGES as GALDOS_ESPANA_SIN_REY_TRANSCLUDED,
  ASSETS as GALDOS_ESPANA_SIN_REY_ASSETS,
  DOWNLOAD_BYTES as GALDOS_ESPANA_SIN_REY_DOWNLOAD_BYTES,
} from '../sources/galdos-espana-sin-rey-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-espana-sin-rey',
  title: 'España sin rey',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1908,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 41 },
  editions: [{
    id: 'spanish-wikisource-espana-sin-rey',
    resourceId: 'galdos-espana-sin-rey',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'España sin rey',
    // The transcription leaves no space beside many of its italic and bold tags.
    spaceAtEmphasisTags: true,
    pageTitles: GALDOS_ESPANA_SIN_REY_PAGES,
    transcludedPages: GALDOS_ESPANA_SIN_REY_TRANSCLUDED,
    assetIds: GALDOS_ESPANA_SIN_REY_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(32),
  }],
}

export const RESOURCE = {
  id: 'galdos-espana-sin-rey',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 41 }, region: 'Europe', setting: 'Spain', startYear: 1869, endYear: 1870 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'España sin rey',
  summary: 'Spain after the revolution of 1868, in search of a king. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/Espa%C3%B1a_sin_rey',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'España sin rey by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '32 chapters in 733 paragraphs and 78,391 words, in Spanish',
  estimatedDownloadBytes: GALDOS_ESPANA_SIN_REY_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['España sin rey reading', 'España sin rey search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-espana-sin-rey',
    editionId: 'spanish-wikisource-espana-sin-rey',
    books: 32,
    firstBook: 'c1',
    lastBook: 'c32',
    units: 733,
    words: 78_391,
    footnotes: 0,
    divisionsSha256: '252cca30cddf28d70145de743b6ecd9dd826a5379d4d706e78b2828e68208802',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Faltome tiempo y espacio para referiros '],
      ['c17', 1, 'En la calle del Príncipe encontró don Pe'],
      ['c32', 22, 'Madrid, Oct., Nov., Dic. de 1907; Enero '],
    ],
  },
  assets: GALDOS_ESPANA_SIN_REY_ASSETS,
}
