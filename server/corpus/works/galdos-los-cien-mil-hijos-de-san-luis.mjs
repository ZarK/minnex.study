// Los cien mil hijos de San Luis: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_ASSETS, DOWNLOAD_BYTES as GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_DOWNLOAD_BYTES } from '../sources/galdos-los-cien-mil-hijos-de-san-luis-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

// The book opens under its own title with pages that stand before the first numbered chapter.
// The half-title prints the same line first, and the title page prints it indented.
const GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_SECTIONS = [{ pattern: /^LOS CIEN MIL HIJOS DE SAN LUIS$/u, asPrinted: true, printing: 2, path: () => 'introduccion', title: 'Los cien mil hijos de San Luis' }, ...GALDOS_SECTIONS]

export const WORK = {
  id: 'galdos-los-cien-mil-hijos-de-san-luis',
  title: 'Los cien mil hijos de San Luis',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1877,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 16 },
  editions: [{
    id: 'spanish-gutenberg-los-cien-mil-hijos-de-san-luis',
    resourceId: 'galdos-los-cien-mil-hijos-de-san-luis',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_ASSETS[0].id,
    assetIds: [GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_ASSETS[0].id],
    sections: GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: ['introduccion', ...chapterRange(36)],
  }],
}

export const RESOURCE = {
  id: 'galdos-los-cien-mil-hijos-de-san-luis',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 16 }, region: 'Europe', setting: 'Spain', startYear: 1823, endYear: 1823 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Los cien mil hijos de San Luis',
  summary: 'The French army that restored Ferdinand VII’s absolute rule in 1823. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71614',
  reviewedVersion: 'eBook #71614 as read on 2026-12-14',
  publishedVersion: 'eBook #71614 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Los cien mil hijos de San Luis by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: 'The opening pages and 36 chapters in 1,422 paragraphs and 55,742 words, with 4 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Los cien mil hijos de San Luis reading', 'Los cien mil hijos de San Luis search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-los-cien-mil-hijos-de-san-luis',
    editionId: 'spanish-gutenberg-los-cien-mil-hijos-de-san-luis',
    books: 37,
    firstBook: 'introduccion',
    lastBook: 'c36',
    units: 1422,
    words: 55_742,
    footnotes: 4,
    divisionsSha256: '8019ded04c98f05920204671fce82518d1320f02286ea7700abaeaf67165aa24',
    title: 'Los cien mil hijos de san Luis',
    author: 'Benito Pérez Galdós',
    translator: '',
    samples: [
      ['introduccion', 1, 'Para la composición de este libro cuenta'],
      ['c18', 1, 'Verdaderamente mi acción no pudo ser más'],
      ['c36', 50, 'Madrid, febrero de 1877.'],
    ],
  },
  assets: GALDOS_LOS_CIEN_MIL_HIJOS_DE_SAN_LUIS_ASSETS,
}
