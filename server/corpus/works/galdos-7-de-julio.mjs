// 7 de julio: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_7_DE_JULIO_ASSETS, DOWNLOAD_BYTES as GALDOS_7_DE_JULIO_DOWNLOAD_BYTES } from '../sources/galdos-7-de-julio-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-7-de-julio',
  title: '7 de julio',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1876,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 15 },
  editions: [{
    id: 'spanish-gutenberg-7-de-julio',
    resourceId: 'galdos-7-de-julio',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_7_DE_JULIO_ASSETS[0].id,
    assetIds: [GALDOS_7_DE_JULIO_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-7-de-julio',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 15 }, region: 'Europe', setting: 'Spain', startYear: 1822, endYear: 1822 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: '7 de julio',
  summary: 'The Royal Guard’s rising in Madrid in 1822. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71413',
  reviewedVersion: 'eBook #71413 as read on 2026-10-31',
  publishedVersion: 'eBook #71413 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: '7 de julio by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '28 chapters in 1,707 paragraphs and 50,697 words, with 16 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_7_DE_JULIO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['7 de julio reading', '7 de julio search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-7-de-julio',
    editionId: 'spanish-gutenberg-7-de-julio',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 1707,
    words: 50_697,
    footnotes: 16,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Parece que no ha pasado el tiempo. Todo '],
      ['c15', 1, 'Dentro de Palacio, y en la reducida esfe'],
      ['c28', 53, 'Octubre-noviembre de 1876.'],
    ],
  },
  assets: GALDOS_7_DE_JULIO_ASSETS,
}
