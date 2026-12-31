// Juan Martín el Empecinado: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as GALDOS_JUAN_MARTIN_EL_EMPECINADO_ASSETS,
  DOWNLOAD_BYTES as GALDOS_JUAN_MARTIN_EL_EMPECINADO_DOWNLOAD_BYTES,
} from '../sources/galdos-juan-martin-el-empecinado-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-juan-martin-el-empecinado',
  title: 'Juan Martín el Empecinado',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1874,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 9 },
  editions: [{
    id: 'spanish-gutenberg-juan-martin-el-empecinado',
    resourceId: 'galdos-juan-martin-el-empecinado',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_JUAN_MARTIN_EL_EMPECINADO_ASSETS[0].id,
    assetIds: [GALDOS_JUAN_MARTIN_EL_EMPECINADO_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(30),
  }],
}

export const RESOURCE = {
  id: 'galdos-juan-martin-el-empecinado',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 9 }, region: 'Europe', setting: 'Spain', startYear: 1811, endYear: 1812 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Juan Martín el Empecinado',
  summary: 'The guerrilla war against Napoleon’s armies. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67705',
  reviewedVersion: 'eBook #67705 as read on 2026-10-31',
  publishedVersion: 'eBook #67705 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Juan Martín el Empecinado by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '30 chapters in 1,526 paragraphs and 63,365 words, in Spanish',
  estimatedDownloadBytes: GALDOS_JUAN_MARTIN_EL_EMPECINADO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Juan Martín el Empecinado reading', 'Juan Martín el Empecinado search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-juan-martin-el-empecinado',
    editionId: 'spanish-gutenberg-juan-martin-el-empecinado',
    books: 30,
    firstBook: 'c1',
    lastBook: 'c30',
    units: 1526,
    words: 63_365,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Anteriormente he contado a ustedes las h'],
      ['c16', 1, 'Al llegar al pueblo, la mayor parte de l'],
      ['c30', 25, 'Diciembre de 1874.'],
    ],
  },
  assets: GALDOS_JUAN_MARTIN_EL_EMPECINADO_ASSETS,
}
