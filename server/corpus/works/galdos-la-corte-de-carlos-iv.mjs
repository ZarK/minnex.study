// La corte de Carlos IV: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LA_CORTE_DE_CARLOS_IV_ASSETS, DOWNLOAD_BYTES as GALDOS_LA_CORTE_DE_CARLOS_IV_DOWNLOAD_BYTES } from '../sources/galdos-la-corte-de-carlos-iv-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-la-corte-de-carlos-iv',
  title: 'La corte de Carlos IV',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1873,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 2 },
  editions: [{
    id: 'spanish-gutenberg-la-corte-de-carlos-iv',
    resourceId: 'galdos-la-corte-de-carlos-iv',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LA_CORTE_DE_CARLOS_IV_ASSETS[0].id,
    assetIds: [GALDOS_LA_CORTE_DE_CARLOS_IV_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(28),
  }],
}

export const RESOURCE = {
  id: 'galdos-la-corte-de-carlos-iv',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 2 }, region: 'Europe', setting: 'Spain', startYear: 1807, endYear: 1808 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La corte de Carlos IV',
  summary: 'The court of Charles IV and the Escorial conspiracy of 1807. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67155',
  reviewedVersion: 'eBook #67155 as read on 2026-12-14',
  publishedVersion: 'eBook #67155 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La corte de Carlos IV by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '28 chapters in 1,435 paragraphs and 69,512 words, with 2 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_LA_CORTE_DE_CARLOS_IV_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La corte de Carlos IV reading', 'La corte de Carlos IV search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-la-corte-de-carlos-iv',
    editionId: 'spanish-gutenberg-la-corte-de-carlos-iv',
    books: 28,
    firstBook: 'c1',
    lastBook: 'c28',
    units: 1435,
    words: 69_512,
    footnotes: 2,
    divisionsSha256: '8ddc671ca3ff1b91efdd7498a47bb7f93df033215d7f24e661b384ea36d694d2',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Sin oficio ni beneficio, sin parientes n'],
      ['c15', 1, 'Al siguiente día, 30 de octubre, ocurrie'],
      ['c28', 24, 'Madrid.—abril-mayo de 1873'],
    ],
  },
  assets: GALDOS_LA_CORTE_DE_CARLOS_IV_ASSETS,
}
