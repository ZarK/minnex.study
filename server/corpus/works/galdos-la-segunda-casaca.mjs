// La segunda casaca: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LA_SEGUNDA_CASACA_ASSETS, DOWNLOAD_BYTES as GALDOS_LA_SEGUNDA_CASACA_DOWNLOAD_BYTES } from '../sources/galdos-la-segunda-casaca-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-segunda-casaca',
  title: 'La segunda casaca',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1876,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 13 },
  editions: [{
    id: 'spanish-gutenberg-la-segunda-casaca',
    resourceId: 'galdos-la-segunda-casaca',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LA_SEGUNDA_CASACA_ASSETS[0].id,
    assetIds: [GALDOS_LA_SEGUNDA_CASACA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(29),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-segunda-casaca',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 13 }, region: 'Europe', setting: 'Spain', startYear: 1815, endYear: 1821 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La segunda casaca',
  summary: 'The conspiracies against Ferdinand VII and the revolution of 1820. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71055',
  reviewedVersion: 'eBook #71055 as read on 2026-12-14',
  publishedVersion: 'eBook #71055 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La segunda casaca by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '29 chapters in 1,695 paragraphs and 65,063 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_SEGUNDA_CASACA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La segunda casaca reading', 'La segunda casaca search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-segunda-casaca',
    editionId: 'spanish-gutenberg-la-segunda-casaca',
    books: 29,
    firstBook: 'c1',
    lastBook: 'c29',
    units: 1695,
    words: 65_063,
    footnotes: 3,
    divisionsSha256: '2b082e864489c236044e9b42e3a0a089fb49f2802891852d83c95ad9c23aab08',
    title: 'La segunda casaca',
    author: 'B. Pérez Galdós',
    translator: '',
    samples: [
      ['c1', 1, '¡Qué infames eran los liberales de mi ti'],
      ['c15', 1, '—¿Duermen todos en la casa? —me dijo Mon'],
      ['c29', 66, 'Madrid, enero de 1876.'],
    ],
  },
  assets: GALDOS_LA_SEGUNDA_CASACA_ASSETS,
}
