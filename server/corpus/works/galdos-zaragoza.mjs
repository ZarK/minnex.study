// Zaragoza: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_ZARAGOZA_ASSETS, DOWNLOAD_BYTES as GALDOS_ZARAGOZA_DOWNLOAD_BYTES } from '../sources/galdos-zaragoza-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-zaragoza',
  title: 'Zaragoza',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1874,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 6 },
  editions: [{
    id: 'spanish-gutenberg-zaragoza',
    resourceId: 'galdos-zaragoza',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_ZARAGOZA_ASSETS[0].id,
    assetIds: [GALDOS_ZARAGOZA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(31),
  }],
}

export const RESOURCE = {
  id: 'galdos-zaragoza',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 6 }, region: 'Europe', setting: 'Spain', startYear: 1808, endYear: 1809 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Zaragoza',
  summary: 'The second siege of Zaragoza. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/49433',
  reviewedVersion: 'eBook #49433 as read on 2026-10-31',
  publishedVersion: 'eBook #49433 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Zaragoza by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '31 chapters in 1,060 paragraphs and 65,287 words, with 4 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_ZARAGOZA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Zaragoza reading', 'Zaragoza search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-zaragoza',
    editionId: 'spanish-gutenberg-zaragoza',
    books: 31,
    firstBook: 'c1',
    lastBook: 'c31',
    units: 1060,
    words: 65_287,
    footnotes: 4,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Me parece que fué al anochecer del 18 cu'],
      ['c16', 1, 'Mientras esto decían observé el rostro d'],
      ['c31', 31, 'Marzo-Abril de 1874.'],
    ],
  },
  assets: GALDOS_ZARAGOZA_ASSETS,
}
