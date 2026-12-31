// Trafalgar: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_TRAFALGAR_ASSETS, DOWNLOAD_BYTES as GALDOS_TRAFALGAR_DOWNLOAD_BYTES } from '../sources/galdos-trafalgar-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-trafalgar',
  title: 'Trafalgar',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1873,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 1 },
  editions: [{
    id: 'spanish-gutenberg-trafalgar',
    resourceId: 'galdos-trafalgar',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_TRAFALGAR_ASSETS[0].id,
    assetIds: [GALDOS_TRAFALGAR_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(17),
  }],
}

export const RESOURCE = {
  id: 'galdos-trafalgar',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 1 }, region: 'Europe', setting: 'Spain', startYear: 1805, endYear: 1805 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Trafalgar',
  summary: 'The battle of Trafalgar, seen by a boy from Cádiz. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/16961',
  reviewedVersion: 'eBook #16961 as read on 2026-10-31',
  publishedVersion: 'eBook #16961 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Trafalgar by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '17 chapters in 657 paragraphs and 51,115 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_TRAFALGAR_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Trafalgar reading', 'Trafalgar search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-trafalgar',
    editionId: 'spanish-gutenberg-trafalgar',
    books: 17,
    firstBook: 'c1',
    lastBook: 'c17',
    units: 657,
    words: 51_115,
    footnotes: 3,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Se me permitirá que antes de referir el '],
      ['c9', 1, 'Octubre era el mes, y 18 el día. De esta'],
      ['c17', 28, 'Madrid, enero-febrero 1873.'],
    ],
  },
  assets: GALDOS_TRAFALGAR_ASSETS,
}
