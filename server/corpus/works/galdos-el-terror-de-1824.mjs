// El terror de 1824: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as GALDOS_EL_TERROR_DE_1824_ASSETS,
  DOWNLOAD_BYTES as GALDOS_EL_TERROR_DE_1824_DOWNLOAD_BYTES,
} from '../sources/galdos-el-terror-de-1824-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-el-terror-de-1824',
  title: 'El terror de 1824',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1877,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 17 },
  editions: [{
    id: 'spanish-gutenberg-el-terror-de-1824',
    resourceId: 'galdos-el-terror-de-1824',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_EL_TERROR_DE_1824_ASSETS[0].id,
    assetIds: [GALDOS_EL_TERROR_DE_1824_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(29),
  }],
}

export const RESOURCE = {
  id: 'galdos-el-terror-de-1824',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 17 }, region: 'Europe', setting: 'Spain', startYear: 1823, endYear: 1824 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'El terror de 1824',
  summary: 'The return of absolute rule under Ferdinand VII. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71861',
  reviewedVersion: 'eBook #71861 as read on 2026-10-31',
  publishedVersion: 'eBook #71861 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'El terror de 1824 by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '29 chapters in 1,615 paragraphs and 66,280 words, with 4 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_EL_TERROR_DE_1824_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['El terror de 1824 reading', 'El terror de 1824 search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-el-terror-de-1824',
    editionId: 'spanish-gutenberg-el-terror-de-1824',
    books: 29,
    firstBook: 'c1',
    lastBook: 'c29',
    units: 1615,
    words: 66_280,
    footnotes: 4,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'En la tarde del 2 de octubre de 1823 un '],
      ['c15', 1, 'Uno estaba en pie, colocado frente al ma'],
      ['c29', 2, 'Madrid, octubre de 1877.'],
    ],
  },
  assets: GALDOS_EL_TERROR_DE_1824_ASSETS,
}
