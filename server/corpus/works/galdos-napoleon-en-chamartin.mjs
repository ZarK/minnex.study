// Napoleón en Chamartín: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_NAPOLEON_EN_CHAMARTIN_ASSETS, DOWNLOAD_BYTES as GALDOS_NAPOLEON_EN_CHAMARTIN_DOWNLOAD_BYTES } from '../sources/galdos-napoleon-en-chamartin-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-napoleon-en-chamartin',
  title: 'Napoleón en Chamartín',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1874,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 5 },
  editions: [{
    id: 'spanish-gutenberg-napoleon-en-chamartin',
    resourceId: 'galdos-napoleon-en-chamartin',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_NAPOLEON_EN_CHAMARTIN_ASSETS[0].id,
    assetIds: [GALDOS_NAPOLEON_EN_CHAMARTIN_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(30),
  }],
}

export const RESOURCE = {
  id: 'galdos-napoleon-en-chamartin',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 5 }, region: 'Europe', setting: 'Spain', startYear: 1808, endYear: 1808 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Napoleón en Chamartín',
  summary: 'Napoleon before Madrid and the city’s surrender in December 1808. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67360',
  reviewedVersion: 'eBook #67360 as read on 2026-12-14',
  publishedVersion: 'eBook #67360 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Napoleón en Chamartín by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '30 chapters in 1,496 paragraphs and 76,944 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_NAPOLEON_EN_CHAMARTIN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Napoleón en Chamartín reading', 'Napoleón en Chamartín search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-napoleon-en-chamartin',
    editionId: 'spanish-gutenberg-napoleon-en-chamartin',
    books: 30,
    firstBook: 'c1',
    lastBook: 'c30',
    units: 1496,
    words: 76_944,
    footnotes: 3,
    divisionsSha256: 'ece91372cc04ec5baebe03876b3162fe56c1af7376bfd34f9afe7f4238b72499',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'El Sr. D. Diego Hipólito Félix de Cantal'],
      ['c16', 1, 'El Cuerpo de voluntarios a que yo perten'],
      ['c30', 15, 'Enero de 1874.'],
    ],
  },
  assets: GALDOS_NAPOLEON_EN_CHAMARTIN_ASSETS,
}
