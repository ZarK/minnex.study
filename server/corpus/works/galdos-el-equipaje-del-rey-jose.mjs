// El equipaje del rey José: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_ASSETS, DOWNLOAD_BYTES as GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_DOWNLOAD_BYTES } from '../sources/galdos-el-equipaje-del-rey-jose-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-el-equipaje-del-rey-jose',
  title: 'El equipaje del rey José',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1875,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 11 },
  editions: [{
    id: 'spanish-gutenberg-el-equipaje-del-rey-jose',
    resourceId: 'galdos-el-equipaje-del-rey-jose',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_ASSETS[0].id,
    assetIds: [GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-el-equipaje-del-rey-jose',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 11 }, region: 'Europe', setting: 'Spain', startYear: 1813, endYear: 1813 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'El equipaje del rey José',
  summary: 'King Joseph’s retreat from Madrid and the battle of Vitoria. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/69578',
  reviewedVersion: 'eBook #69578 as read on 2026-12-14',
  publishedVersion: 'eBook #69578 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'El equipaje del rey José by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '28 chapters in 1,356 paragraphs and 60,311 words, with 2 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['El equipaje del rey José reading', 'El equipaje del rey José search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-el-equipaje-del-rey-jose',
    editionId: 'spanish-gutenberg-el-equipaje-del-rey-jose',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 1356,
    words: 60_311,
    footnotes: 2,
    divisionsSha256: '8ddc671ca3ff1b91efdd7498a47bb7f93df033215d7f24e661b384ea36d694d2',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'El 17 de marzo de 1813 salieron de Palac'],
      ['c15', 1, '—Señor cura —dijo Garrote—, ahora que no'],
      ['c28', 76, 'Madrid.—Junio-julio de 1875.'],
    ],
  },
  assets: GALDOS_EL_EQUIPAJE_DEL_REY_JOSE_ASSETS,
}
