// Un faccioso más y algunos frailes menos: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_ASSETS, DOWNLOAD_BYTES as GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_DOWNLOAD_BYTES } from '../sources/galdos-un-faccioso-mas-y-algunos-frailes-menos-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

// Behind the last chapter and its date the file prints, under no heading, the words Galdós wrote
// in November 1885 to close the illustrated edition of the first two series.
const GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_SECTIONS = [...GALDOS_SECTIONS, { pattern: /^En el breve Prólogo impreso a la cabeza de la presente edición/u, opensText: true, path: () => 'epilogo', title: 'Epílogo' }]

export const WORK = {
  id: 'galdos-un-faccioso-mas-y-algunos-frailes-menos',
  title: 'Un faccioso más y algunos frailes menos',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1879,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 20 },
  editions: [{
    id: 'spanish-gutenberg-un-faccioso-mas-y-algunos-frailes-menos',
    resourceId: 'galdos-un-faccioso-mas-y-algunos-frailes-menos',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_ASSETS[0].id,
    assetIds: [GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_ASSETS[0].id],
    sections: GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: [...chapterRange(31), 'epilogo'],
  }],
}

export const RESOURCE = {
  id: 'galdos-un-faccioso-mas-y-algunos-frailes-menos',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 20 }, region: 'Europe', setting: 'Spain', startYear: 1833, endYear: 1834 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Un faccioso más y algunos frailes menos',
  summary: 'The death of Ferdinand VII, the first Carlist rising and the killing of the friars in Madrid in 1834. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/17443',
  reviewedVersion: 'eBook #17443 as read on 2026-12-14',
  publishedVersion: 'eBook #17443 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Un faccioso más y algunos frailes menos by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '31 chapters and the author’s closing words in 1,342 paragraphs and 79,093 words, in Spanish',
  estimatedDownloadBytes: GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Un faccioso más y algunos frailes menos reading', 'Un faccioso más y algunos frailes menos search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-un-faccioso-mas-y-algunos-frailes-menos',
    editionId: 'spanish-gutenberg-un-faccioso-mas-y-algunos-frailes-menos',
    books: 32,
    firstBook: 'c1',
    lastBook: 'epilogo',
    units: 1342,
    words: 79_093,
    footnotes: 0,
    divisionsSha256: 'ee3bdb935e142f678992e4fd9fd4c7fd0f93c80889281e1e0e6b6ea1eea14178',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'El 16 de Octubre de aquel año (y los lec'],
      ['c17', 1, 'La mañana del 29 y cuando nadie sospecha'],
      ['epilogo', 18, 'Madrid.—Noviembre de 1885'],
    ],
  },
  assets: GALDOS_UN_FACCIOSO_MAS_Y_ALGUNOS_FRAILES_MENOS_ASSETS,
}
