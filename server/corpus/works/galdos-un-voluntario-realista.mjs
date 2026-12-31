// Un voluntario realista: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_UN_VOLUNTARIO_REALISTA_ASSETS, DOWNLOAD_BYTES as GALDOS_UN_VOLUNTARIO_REALISTA_DOWNLOAD_BYTES } from '../sources/galdos-un-voluntario-realista-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-un-voluntario-realista',
  title: 'Un voluntario realista',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1878,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 18 },
  editions: [{
    id: 'spanish-gutenberg-un-voluntario-realista',
    resourceId: 'galdos-un-voluntario-realista',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_UN_VOLUNTARIO_REALISTA_ASSETS[0].id,
    assetIds: [GALDOS_UN_VOLUNTARIO_REALISTA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(32),
  }],
}

export const RESOURCE = {
  id: 'galdos-un-voluntario-realista',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 18 }, region: 'Europe', setting: 'Spain', startYear: 1826, endYear: 1827 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Un voluntario realista',
  summary: 'The royalist revolt of the Aggrieved in Catalonia in 1827. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/72090',
  reviewedVersion: 'eBook #72090 as read on 2026-12-14',
  publishedVersion: 'eBook #72090 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Un voluntario realista by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '32 chapters in 1,539 paragraphs and 66,020 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_UN_VOLUNTARIO_REALISTA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Un voluntario realista reading', 'Un voluntario realista search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-un-voluntario-realista',
    editionId: 'spanish-gutenberg-un-voluntario-realista',
    books: 32,
    firstBook: 'c1',
    lastBook: 'c32',
    units: 1539,
    words: 66_020,
    footnotes: 3,
    divisionsSha256: '33857657e96f066d880c77cb34dff7e5cf23c1a3c4d8744e65b8483a2e0ff7cf',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'La ciudad de Solsona, que ya no es obisp'],
      ['c17', 1, 'Conviene apartar los ojos por ahora de l'],
      ['c32', 4, 'Madrid, febrero-marzo de 1878.'],
    ],
  },
  assets: GALDOS_UN_VOLUNTARIO_REALISTA_ASSETS,
}
