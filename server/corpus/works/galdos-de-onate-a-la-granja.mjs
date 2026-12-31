// De Oñate a La Granja: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_DE_ONATE_A_LA_GRANJA_ASSETS, DOWNLOAD_BYTES as GALDOS_DE_ONATE_A_LA_GRANJA_DOWNLOAD_BYTES } from '../sources/galdos-de-onate-a-la-granja-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-de-onate-a-la-granja',
  title: 'De Oñate a La Granja',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1898,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 23 },
  editions: [{
    id: 'spanish-gutenberg-de-onate-a-la-granja',
    resourceId: 'galdos-de-onate-a-la-granja',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_DE_ONATE_A_LA_GRANJA_ASSETS[0].id,
    assetIds: [GALDOS_DE_ONATE_A_LA_GRANJA_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(34),
  }],
}

export const RESOURCE = {
  id: 'galdos-de-onate-a-la-granja',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 23 }, region: 'Europe', setting: 'Spain', startYear: 1836, endYear: 1836 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'De Oñate a La Granja',
  summary: 'The Carlist court at Oñate and the sergeants’ mutiny at La Granja in 1836. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/76264',
  reviewedVersion: 'eBook #76264 as read on 2026-12-14',
  publishedVersion: 'eBook #76264 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'De Oñate a La Granja by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '34 chapters in 1,218 paragraphs and 79,966 words, in Spanish',
  estimatedDownloadBytes: GALDOS_DE_ONATE_A_LA_GRANJA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['De Oñate a La Granja reading', 'De Oñate a La Granja search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-de-onate-a-la-granja',
    editionId: 'spanish-gutenberg-de-onate-a-la-granja',
    books: 34,
    firstBook: 'c1',
    lastBook: 'c34',
    units: 1218,
    words: 79_966,
    footnotes: 0,
    divisionsSha256: 'bb39daf009c412c85f2eb539b30caa6ae4c1d5ad1c498a50a260e859081c34e9',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Debemos dar crédito a los cronistas que '],
      ['c18', 1, '—Eso fue lo convenido y lo cumplo lealme'],
      ['c34', 23, 'Santander (San Quintín), octubre-noviemb'],
    ],
  },
  assets: GALDOS_DE_ONATE_A_LA_GRANJA_ASSETS,
}
