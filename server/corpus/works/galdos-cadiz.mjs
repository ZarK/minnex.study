// Cádiz: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_CADIZ_ASSETS, DOWNLOAD_BYTES as GALDOS_CADIZ_DOWNLOAD_BYTES } from '../sources/galdos-cadiz-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-cadiz',
  title: 'Cádiz',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1874,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 8 },
  editions: [{
    id: 'spanish-gutenberg-cadiz',
    resourceId: 'galdos-cadiz',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: GALDOS_CADIZ_ASSETS[0].id,
    assetIds: [GALDOS_CADIZ_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(35),
  }],
}

export const RESOURCE = {
  id: 'galdos-cadiz',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 8 }, region: 'Europe', setting: 'Spain', startYear: 1810, endYear: 1811 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Cádiz',
  summary: 'Besieged Cádiz and the Cortes that wrote Spain’s first constitution. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/21906',
  reviewedVersion: 'eBook #21906 as read on 2026-10-31',
  publishedVersion: 'eBook #21906 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Cádiz by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '35 chapters in 2,123 paragraphs and 75,519 words, in Spanish',
  estimatedDownloadBytes: GALDOS_CADIZ_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Cádiz reading', 'Cádiz search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-cadiz',
    editionId: 'spanish-gutenberg-cadiz',
    books: 35,
    firstBook: 'c1',
    lastBook: 'c35',
    units: 2123,
    words: 75_519,
    footnotes: 0,
    title: 'Cádiz',
    author: 'Benito Pérez Galdós',
    translator: '',
    samples: [
      ['c1', 1, 'En una mañana del mes de Febrero de 1810'],
      ['c18', 1, 'Ruidosos aplausos de abajo, y aplausos, '],
      ['c35', 65, 'Septiembre-Octubre, 1874.'],
    ],
  },
  assets: GALDOS_CADIZ_ASSETS,
}
