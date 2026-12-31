// Mendizábal: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_MENDIZABAL_ASSETS, DOWNLOAD_BYTES as GALDOS_MENDIZABAL_DOWNLOAD_BYTES } from '../sources/galdos-mendizabal-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-mendizabal',
  title: 'Mendizábal',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1898,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 22 },
  editions: [{
    id: 'spanish-gutenberg-mendizabal',
    resourceId: 'galdos-mendizabal',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_MENDIZABAL_ASSETS[0].id,
    assetIds: [GALDOS_MENDIZABAL_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(33),
  }],
}

export const RESOURCE = {
  id: 'galdos-mendizabal',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 22 }, region: 'Europe', setting: 'Spain', startYear: 1835, endYear: 1836 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Mendizábal',
  summary: 'Madrid under the minister who sold the Church’s lands. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/75614',
  reviewedVersion: 'eBook #75614 as read on 2026-10-31',
  publishedVersion: 'eBook #75614 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Mendizábal by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '33 chapters in 1,439 paragraphs and 82,830 words, in Spanish',
  estimatedDownloadBytes: GALDOS_MENDIZABAL_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Mendizábal reading', 'Mendizábal search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-mendizabal',
    editionId: 'spanish-gutenberg-mendizabal',
    books: 33,
    firstBook: 'c1',
    lastBook: 'c33',
    units: 1439,
    words: 82_830,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Al anochecer de aquel día, el no sé cuán'],
      ['c17', 1, 'Exactísimos eran los informes de Edipo, '],
      ['c33', 50, 'Santander (San Quintín), agosto-septiemb'],
    ],
  },
  assets: GALDOS_MENDIZABAL_ASSETS,
}
