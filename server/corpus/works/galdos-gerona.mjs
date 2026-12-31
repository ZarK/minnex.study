// Gerona: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_GERONA_ASSETS, DOWNLOAD_BYTES as GALDOS_GERONA_DOWNLOAD_BYTES } from '../sources/galdos-gerona-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

// The book opens under its own title with pages that stand before the first numbered chapter.
// The half-title prints the same line first, and the title page prints it indented.
const GALDOS_GERONA_SECTIONS = [{ pattern: /^GERONA$/u, asPrinted: true, printing: 2, path: () => 'introduccion', title: 'Gerona' }, ...GALDOS_SECTIONS]

export const WORK = {
  id: 'galdos-gerona',
  title: 'Gerona',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1874,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 7 },
  editions: [{
    id: 'spanish-gutenberg-gerona',
    resourceId: 'galdos-gerona',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_GERONA_ASSETS[0].id,
    assetIds: [GALDOS_GERONA_ASSETS[0].id],
    sections: GALDOS_GERONA_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: ['introduccion', ...chapterRange(28)],
  }],
}

export const RESOURCE = {
  id: 'galdos-gerona',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 7 }, region: 'Europe', setting: 'Spain', startYear: 1809, endYear: 1809 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Gerona',
  summary: 'The siege of Gerona in 1809. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/67415',
  reviewedVersion: 'eBook #67415 as read on 2026-12-14',
  publishedVersion: 'eBook #67415 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Gerona by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: 'The opening pages and 28 chapters in 888 paragraphs and 61,413 words, with 5 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_GERONA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Gerona reading', 'Gerona search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-gerona',
    editionId: 'spanish-gutenberg-gerona',
    books: 29,
    firstBook: 'introduccion',
    lastBook: 'c28',
    units: 888,
    words: 61_413,
    footnotes: 5,
    divisionsSha256: 'eee6ecd16d987a62a98552dc8f745915390a315107296f8bcda747c79856fda9',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['introduccion', 1, 'En el invierno de 1809 a 1810 las cosas '],
      ['c14', 1, 'Casi juntamente conmigo entró Badoret, q'],
      ['c28', 31, 'Junio de 1874.'],
    ],
  },
  assets: GALDOS_GERONA_ASSETS,
}
