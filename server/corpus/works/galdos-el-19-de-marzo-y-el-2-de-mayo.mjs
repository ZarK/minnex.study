// El 19 de marzo y el 2 de mayo: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_ASSETS, DOWNLOAD_BYTES as GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_DOWNLOAD_BYTES } from '../sources/galdos-el-19-de-marzo-y-el-2-de-mayo-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-el-19-de-marzo-y-el-2-de-mayo',
  title: 'El 19 de marzo y el 2 de mayo',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1873,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 3 },
  editions: [{
    id: 'spanish-gutenberg-el-19-de-marzo-y-el-2-de-mayo',
    resourceId: 'galdos-el-19-de-marzo-y-el-2-de-mayo',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_ASSETS[0].id,
    assetIds: [GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(34),
  }],
}

export const RESOURCE = {
  id: 'galdos-el-19-de-marzo-y-el-2-de-mayo',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 3 }, region: 'Europe', setting: 'Spain', startYear: 1808, endYear: 1808 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'El 19 de marzo y el 2 de mayo',
  summary: 'The mutiny of Aranjuez and the Madrid rising of 2 May 1808. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67189',
  reviewedVersion: 'eBook #67189 as read on 2026-12-14',
  publishedVersion: 'eBook #67189 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'El 19 de marzo y el 2 de mayo by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '34 chapters in 1,192 paragraphs and 68,056 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['El 19 de marzo y el 2 de mayo reading', 'El 19 de marzo y el 2 de mayo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-el-19-de-marzo-y-el-2-de-mayo',
    editionId: 'spanish-gutenberg-el-19-de-marzo-y-el-2-de-mayo',
    books: 34,
    firstBook: 'c1',
    lastBook: 'c34',
    units: 1192,
    words: 68_056,
    footnotes: 3,
    divisionsSha256: 'bb39daf009c412c85f2eb539b30caa6ae4c1d5ad1c498a50a260e859081c34e9',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'En marzo de 1808, y cuando habían transc'],
      ['c18', 1, 'Aquella noche vino a la tertulia de la t'],
      ['c34', 4, 'Madrid, julio de 1873.'],
    ],
  },
  assets: GALDOS_EL_19_DE_MARZO_Y_EL_2_DE_MAYO_ASSETS,
}
