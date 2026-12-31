// Vergara: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_VERGARA_ASSETS, DOWNLOAD_BYTES as GALDOS_VERGARA_DOWNLOAD_BYTES } from '../sources/galdos-vergara-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-vergara',
  title: 'Vergara',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1899,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 27 },
  editions: [{
    id: 'spanish-gutenberg-vergara',
    resourceId: 'galdos-vergara',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_VERGARA_ASSETS[0].id,
    assetIds: [GALDOS_VERGARA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(38),
  }],
}

export const RESOURCE = {
  id: 'galdos-vergara',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 27 }, region: 'Europe', setting: 'Spain', startYear: 1837, endYear: 1839 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Vergara',
  summary: 'The end of the first Carlist War. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/79346',
  reviewedVersion: 'eBook #79346 as read on 2026-10-31',
  publishedVersion: 'eBook #79346 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Vergara by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '38 chapters in 999 paragraphs and 77,424 words, in Spanish',
  estimatedDownloadBytes: GALDOS_VERGARA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Vergara reading', 'Vergara search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-vergara',
    editionId: 'spanish-gutenberg-vergara',
    books: 38,
    firstBook: 'c1',
    lastBook: 'c38',
    units: 999,
    words: 77_424,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'De don Pedro Hillo a los señores de Malt'],
      ['c20', 1, 'Lo primero que hizo Echaide, después de '],
      ['c38', 16, 'Santander-Madrid, octubre-noviembre de 1'],
    ],
  },
  assets: GALDOS_VERGARA_ASSETS,
}
