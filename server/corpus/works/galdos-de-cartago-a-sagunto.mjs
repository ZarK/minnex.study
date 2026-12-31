// De Cartago a Sagunto: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as GALDOS_DE_CARTAGO_A_SAGUNTO_PAGES,
  TRANSCLUDED_PAGES as GALDOS_DE_CARTAGO_A_SAGUNTO_TRANSCLUDED,
  ASSETS as GALDOS_DE_CARTAGO_A_SAGUNTO_ASSETS,
  DOWNLOAD_BYTES as GALDOS_DE_CARTAGO_A_SAGUNTO_DOWNLOAD_BYTES,
} from '../sources/galdos-de-cartago-a-sagunto-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-de-cartago-a-sagunto',
  title: 'De Cartago a Sagunto',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1911,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 45 },
  editions: [{
    id: 'spanish-wikisource-de-cartago-a-sagunto',
    resourceId: 'galdos-de-cartago-a-sagunto',
    label: 'Spanish original (Wikisource)',
    language: 'spa',
    format: 'wikisource-mainspace',
    wiki: 'es',
    title: 'De Cartago a Sagunto',
    // The transcription leaves no space beside many of its italic and bold tags.
    spaceAtEmphasisTags: true,
    pageTitles: GALDOS_DE_CARTAGO_A_SAGUNTO_PAGES,
    transcludedPages: GALDOS_DE_CARTAGO_A_SAGUNTO_TRANSCLUDED,
    assetIds: GALDOS_DE_CARTAGO_A_SAGUNTO_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-de-cartago-a-sagunto',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 45 }, region: 'Europe', setting: 'Spain', startYear: 1873, endYear: 1874 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'De Cartago a Sagunto',
  summary: 'The First Republic, the Cartagena canton and the restoration proclaimed at Sagunto. In Galdós’s own Spanish.',
  sourceName: 'Spanish Wikisource',
  sourceUrl: 'https://es.wikisource.org/wiki/De_Cartago_a_Sagunto',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920, and the Wikisource transcription is free to reuse.',
  attribution: 'De Cartago a Sagunto by Benito Pérez Galdós; transcription from Spanish Wikisource.',
  scope: '28 chapters in 740 paragraphs and 68,082 words, in Spanish',
  estimatedDownloadBytes: GALDOS_DE_CARTAGO_A_SAGUNTO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['De Cartago a Sagunto reading', 'De Cartago a Sagunto search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-de-cartago-a-sagunto',
    editionId: 'spanish-wikisource-de-cartago-a-sagunto',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 740,
    words: 68_080,
    footnotes: 0,
    divisionsSha256: '40bea2b63145c4705f1f9f4a7fe6a23bb72be0545f0624d47a31d77fbbb1aae7',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Arriba otra vez, arriba, Tito pequeñín d'],
      ['c15', 1, 'Defendiéndome del frío con mi gabán y la'],
      ['c28', 7, 'Santander-Madrid.-Agosto-Noviembre de 19'],
    ],
  },
  assets: GALDOS_DE_CARTAGO_A_SAGUNTO_ASSETS,
}
