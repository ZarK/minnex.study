// La estafeta romántica: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as GALDOS_LA_ESTAFETA_ROMANTICA_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LA_ESTAFETA_ROMANTICA_DOWNLOAD_BYTES,
} from '../sources/galdos-la-estafeta-romantica-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-estafeta-romantica',
  title: 'La estafeta romántica',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1899,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 26 },
  editions: [{
    id: 'spanish-gutenberg-la-estafeta-romantica',
    resourceId: 'galdos-la-estafeta-romantica',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LA_ESTAFETA_ROMANTICA_ASSETS[0].id,
    assetIds: [GALDOS_LA_ESTAFETA_ROMANTICA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(40),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-estafeta-romantica',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 26 }, region: 'Europe', setting: 'Spain', startYear: 1837, endYear: 1837 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La estafeta romántica',
  summary: 'A novel in letters from the first Carlist War. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/78963',
  reviewedVersion: 'eBook #78963 as read on 2026-10-31',
  publishedVersion: 'eBook #78963 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La estafeta romántica by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '40 chapters in 418 paragraphs and 67,516 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_ESTAFETA_ROMANTICA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La estafeta romántica reading', 'La estafeta romántica search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-estafeta-romantica',
    editionId: 'spanish-gutenberg-la-estafeta-romantica',
    books: 40,
    firstBook: 'c1',
    lastBook: 'c40',
    units: 418,
    words: 67_516,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'De doña María Tirgo a doña Juana Teresa.'],
      ['c21', 1, 'De Fernando Calpena a don Pedro Hillo.'],
      ['c40', 10, 'Santander (San Quintín), julio-agosto de'],
    ],
  },
  assets: GALDOS_LA_ESTAFETA_ROMANTICA_ASSETS,
}
