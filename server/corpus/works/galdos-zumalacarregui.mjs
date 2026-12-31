// Zumalacárregui: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_ZUMALACARREGUI_ASSETS, DOWNLOAD_BYTES as GALDOS_ZUMALACARREGUI_DOWNLOAD_BYTES } from '../sources/galdos-zumalacarregui-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

// Zumalacárregui opens with Galdós's own preface, unheaded, under the title page's date.
const ZUMALACARREGUI_SECTIONS = [{ pattern: /^1924$/u, path: () => 'prologo', title: 'Prólogo' }, ...GALDOS_SECTIONS]

export const WORK = {
  id: 'galdos-zumalacarregui',
  title: 'Zumalacárregui',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1898,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 21 },
  editions: [{
    id: 'spanish-gutenberg-zumalacarregui',
    resourceId: 'galdos-zumalacarregui',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_ZUMALACARREGUI_ASSETS[0].id,
    assetIds: [GALDOS_ZUMALACARREGUI_ASSETS[0].id],
    sections: ZUMALACARREGUI_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: ['prologo', ...chapterRange(33)],
  }],
}

export const RESOURCE = {
  id: 'galdos-zumalacarregui',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 21 }, region: 'Europe', setting: 'Spain', startYear: 1834, endYear: 1835 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Zumalacárregui',
  summary: 'The Carlist general in the first Carlist War. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/74881',
  reviewedVersion: 'eBook #74881 as read on 2026-10-31',
  publishedVersion: 'eBook #74881 as read on 2026-10-31',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Zumalacárregui by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: 'The preface and 33 chapters in 1,076 paragraphs and 70,874 words, in Spanish',
  estimatedDownloadBytes: GALDOS_ZUMALACARREGUI_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Zumalacárregui reading', 'Zumalacárregui search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-zumalacarregui',
    editionId: 'spanish-gutenberg-zumalacarregui',
    books: 34,
    firstBook: 'prologo',
    lastBook: 'c33',
    units: 1076,
    words: 70_874,
    footnotes: 0,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['prologo', 1, 'Al terminar con Un faccioso más y alguno'],
      ['c17', 1, 'Hecho esto, salió corriendo por encima d'],
      ['c33', 26, 'Madrid, abril-mayo de 1898.'],
    ],
  },
  assets: GALDOS_ZUMALACARREGUI_ASSETS,
}
