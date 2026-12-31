// La batalla de los Arapiles: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as GALDOS_LA_BATALLA_DE_LOS_ARAPILES_ASSETS,
  DOWNLOAD_BYTES as GALDOS_LA_BATALLA_DE_LOS_ARAPILES_DOWNLOAD_BYTES,
} from '../sources/galdos-la-batalla-de-los-arapiles-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-batalla-de-los-arapiles',
  title: 'La batalla de los Arapiles',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1875,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 10 },
  editions: [{
    id: 'spanish-gutenberg-la-batalla-de-los-arapiles',
    resourceId: 'galdos-la-batalla-de-los-arapiles',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LA_BATALLA_DE_LOS_ARAPILES_ASSETS[0].id,
    assetIds: [GALDOS_LA_BATALLA_DE_LOS_ARAPILES_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(43),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-batalla-de-los-arapiles',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 10 }, region: 'Europe', setting: 'Spain', startYear: 1812, endYear: 1812 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La batalla de los Arapiles',
  summary: 'Wellington’s army and the battle of Salamanca. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67817',
  reviewedVersion: 'eBook #67817 as read on 2026-10-31',
  publishedVersion: 'eBook #67817 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La batalla de los Arapiles by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '43 chapters in 2,359 paragraphs and 89,452 words, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_BATALLA_DE_LOS_ARAPILES_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La batalla de los Arapiles reading', 'La batalla de los Arapiles search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-batalla-de-los-arapiles',
    editionId: 'spanish-gutenberg-la-batalla-de-los-arapiles',
    books: 43,
    firstBook: 'c1',
    lastBook: 'c43',
    units: 2359,
    words: 89_452,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Las siguientes cartas, supliendo ventajo'],
      ['c22', 1, 'Miss Fly, pretextando que la criada del '],
      ['c43', 9, 'Febrero-marzo de 1875.'],
    ],
  },
  assets: GALDOS_LA_BATALLA_DE_LOS_ARAPILES_ASSETS,
}
