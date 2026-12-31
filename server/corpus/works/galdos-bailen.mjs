// Bailén: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_BAILEN_ASSETS, DOWNLOAD_BYTES as GALDOS_BAILEN_DOWNLOAD_BYTES } from '../sources/galdos-bailen-source.mjs'
import { GALDOS_SECTIONS, GALDOS_LEAVE_OUT, GALDOS_CHARACTERS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-bailen',
  title: 'Bailén',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1873,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 4 },
  editions: [{
    id: 'spanish-gutenberg-bailen',
    resourceId: 'galdos-bailen',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_BAILEN_ASSETS[0].id,
    assetIds: [GALDOS_BAILEN_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(34),
  }],
}

export const RESOURCE = {
  id: 'galdos-bailen',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 4 }, region: 'Europe', setting: 'Spain', startYear: 1808, endYear: 1808 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Bailén',
  summary: 'The summer of 1808 and the Spanish victory at Bailén. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/14311',
  reviewedVersion: 'eBook #14311 as read on 2026-10-31',
  publishedVersion: 'eBook #14311 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Bailén by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '34 chapters in 880 paragraphs and 62,900 words, with 3 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_BAILEN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Bailén reading', 'Bailén search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-bailen',
    editionId: 'spanish-gutenberg-bailen',
    books: 34,
    firstBook: 'c1',
    lastBook: 'c34',
    units: 880,
    words: 62_900,
    footnotes: 3,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, '—Me hacen ustedes reír con su sencilla i'],
      ['c18', 1, 'Se nos acampó en un alto a espaldas de M'],
      ['c34', 10, 'Octubre-noviembre de 1878.'],
    ],
  },
  assets: GALDOS_BAILEN_ASSETS,
}
