// Luchana: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LUCHANA_ASSETS, DOWNLOAD_BYTES as GALDOS_LUCHANA_DOWNLOAD_BYTES } from '../sources/galdos-luchana-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-luchana',
  title: 'Luchana',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1899,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 24 },
  editions: [{
    id: 'spanish-gutenberg-luchana',
    resourceId: 'galdos-luchana',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LUCHANA_ASSETS[0].id,
    assetIds: [GALDOS_LUCHANA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(40),
  }],
}

export const RESOURCE = {
  id: 'galdos-luchana',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 24 }, region: 'Europe', setting: 'Spain', startYear: 1836, endYear: 1836 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Luchana',
  summary: 'The siege of Bilbao and the battle of Luchana. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/76572',
  reviewedVersion: 'eBook #76572 as read on 2026-10-31',
  publishedVersion: 'eBook #76572 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Luchana by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '40 chapters in 1,376 paragraphs and 93,204 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LUCHANA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Luchana reading', 'Luchana search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-luchana',
    editionId: 'spanish-gutenberg-luchana',
    books: 40,
    firstBook: 'c1',
    lastBook: 'c40',
    units: 1376,
    words: 93_204,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, '«En mi carta de ayer —decía la señora in'],
      ['c21', 1, 'No le fue muy fácil a la hermosa doncell'],
      ['c40', 42, 'Santander (San Quintín), enero-febrero d'],
    ],
  },
  assets: GALDOS_LUCHANA_ASSETS,
}
