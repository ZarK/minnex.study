// La campaña del Maestrazgo: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_ASSETS, DOWNLOAD_BYTES as GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_DOWNLOAD_BYTES } from '../sources/galdos-la-campana-del-maestrazgo-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-campana-del-maestrazgo',
  title: 'La campaña del Maestrazgo',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1899,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 25 },
  editions: [{
    id: 'spanish-gutenberg-la-campana-del-maestrazgo',
    resourceId: 'galdos-la-campana-del-maestrazgo',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_ASSETS[0].id,
    assetIds: [GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(31),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-campana-del-maestrazgo',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 25 }, region: 'Europe', setting: 'Spain', startYear: 1837, endYear: 1838 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La campaña del Maestrazgo',
  summary: 'Cabrera’s Carlist war in the Maestrazgo. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/78775',
  reviewedVersion: 'eBook #78775 as read on 2026-12-14',
  publishedVersion: 'eBook #78775 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La campaña del Maestrazgo by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '31 chapters in 1,089 paragraphs and 72,931 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La campaña del Maestrazgo reading', 'La campaña del Maestrazgo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-campana-del-maestrazgo',
    editionId: 'spanish-gutenberg-la-campana-del-maestrazgo',
    books: 31,
    firstBook: 'c1',
    lastBook: 'c31',
    units: 1089,
    words: 72_931,
    footnotes: 0,
    divisionsSha256: '466f656b0f1e11c61f69445166ef8e4d3fd4a5aa3880a94e690437fb3d7df7e6',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'En la derecha margen del Ebro y a cinco '],
      ['c16', 1, '—Sí, era tiempo... Yo me lo tenía muy bi'],
      ['c31', 56, 'Santander (San Quintín), abril-mayo de 1'],
    ],
  },
  assets: GALDOS_LA_CAMPANA_DEL_MAESTRAZGO_ASSETS,
}
