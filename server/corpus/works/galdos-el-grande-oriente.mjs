// El Grande Oriente: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_EL_GRANDE_ORIENTE_ASSETS, DOWNLOAD_BYTES as GALDOS_EL_GRANDE_ORIENTE_DOWNLOAD_BYTES } from '../sources/galdos-el-grande-oriente-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-el-grande-oriente',
  title: 'El Grande Oriente',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1876,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 14 },
  editions: [{
    id: 'spanish-gutenberg-el-grande-oriente',
    resourceId: 'galdos-el-grande-oriente',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_EL_GRANDE_ORIENTE_ASSETS[0].id,
    assetIds: [GALDOS_EL_GRANDE_ORIENTE_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-el-grande-oriente',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 14 }, region: 'Europe', setting: 'Spain', startYear: 1821, endYear: 1821 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'El Grande Oriente',
  summary: 'Masonic lodges and secret societies in the Madrid of 1821. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71250',
  reviewedVersion: 'eBook #71250 as read on 2026-12-14',
  publishedVersion: 'eBook #71250 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'El Grande Oriente by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '28 chapters in 1,596 paragraphs and 63,656 words, with 10 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_EL_GRANDE_ORIENTE_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['El Grande Oriente reading', 'El Grande Oriente search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-el-grande-oriente',
    editionId: 'spanish-gutenberg-el-grande-oriente',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 1596,
    words: 63_656,
    footnotes: 10,
    divisionsSha256: '8ddc671ca3ff1b91efdd7498a47bb7f93df033215d7f24e661b384ea36d694d2',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Sí; era en la calle de Coloreros, en esa'],
      ['c15', 1, 'Durante gran parte del día, se ocupó Sal'],
      ['c28', 35, 'Madrid, junio de 1876.'],
    ],
  },
  assets: GALDOS_EL_GRANDE_ORIENTE_ASSETS,
}
