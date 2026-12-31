// Memorias de un cortesano de 1815: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_ASSETS, DOWNLOAD_BYTES as GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_DOWNLOAD_BYTES } from '../sources/galdos-memorias-de-un-cortesano-de-1815-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-memorias-de-un-cortesano-de-1815',
  title: 'Memorias de un cortesano de 1815',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1875,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 12 },
  editions: [{
    id: 'spanish-gutenberg-memorias-de-un-cortesano-de-1815',
    resourceId: 'galdos-memorias-de-un-cortesano-de-1815',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_ASSETS[0].id,
    assetIds: [GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(26),
  }],
}

export const RESOURCE = {
  id: 'galdos-memorias-de-un-cortesano-de-1815',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 12 }, region: 'Europe', setting: 'Spain', startYear: 1814, endYear: 1815 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Memorias de un cortesano de 1815',
  summary: 'The court of Ferdinand VII after his return, told by a place-seeker. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/70868',
  reviewedVersion: 'eBook #70868 as read on 2026-12-14',
  publishedVersion: 'eBook #70868 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Memorias de un cortesano de 1815 by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '26 chapters in 1,336 paragraphs and 50,865 words, with 5 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Memorias de un cortesano de 1815 reading', 'Memorias de un cortesano de 1815 search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-memorias-de-un-cortesano-de-1815',
    editionId: 'spanish-gutenberg-memorias-de-un-cortesano-de-1815',
    books: 26,
    firstBook: 'c1',
    lastBook: 'c26',
    units: 1336,
    words: 50_865,
    footnotes: 5,
    divisionsSha256: '3b2829af54393577872070911dd65372290d43699179812bdb82db4bb6141c07',
    title: 'Memorias de un cortesano de 1815',
    author: 'Benito Pérez Galdós',
    translator: '',
    samples: [
      ['c1', 1, 'En el nombre del Padre, del Hijo y del E'],
      ['c14', 1, 'Dirigime a casa de las señoras de Porreñ'],
      ['c26', 84, 'Madrid.—Octubre de 1865.'],
    ],
  },
  assets: GALDOS_MEMORIAS_DE_UN_CORTESANO_DE_1815_ASSETS,
}
