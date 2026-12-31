// Los apostólicos: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GALDOS_LOS_APOSTOLICOS_ASSETS, DOWNLOAD_BYTES as GALDOS_LOS_APOSTOLICOS_DOWNLOAD_BYTES } from '../sources/galdos-los-apostolicos-source.mjs'
import { GALDOS_LEAVE_OUT, GALDOS_CHARACTERS, GALDOS_SECTIONS } from './shared/galdos.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'galdos-los-apostolicos',
  title: 'Los apostólicos',
  authors: ['Benito Pérez Galdós'],
  originalLanguage: 'spa',
  firstPublished: 1879,
  series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 19 },
  editions: [{
    id: 'spanish-gutenberg-los-apostolicos',
    resourceId: 'galdos-los-apostolicos',
    label: 'Spanish original (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    textAssetId: GALDOS_LOS_APOSTOLICOS_ASSETS[0].id,
    assetIds: [GALDOS_LOS_APOSTOLICOS_ASSETS[0].id],
    sections: GALDOS_SECTIONS,
    leaveOut: GALDOS_LEAVE_OUT,
    characters: GALDOS_CHARACTERS,
    spinePaths: chapterRange(35),
  }],
}

export const RESOURCE = {
  id: 'galdos-los-apostolicos',
  shelf: { author: 'Benito Pérez Galdós', series: { id: 'galdos-episodios', title: 'Episodios nacionales', position: 19 }, region: 'Europe', setting: 'Spain', startYear: 1829, endYear: 1832 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'spa',
  languageName: 'Spanish',
  title: 'Los apostólicos',
  summary: 'The last years of Ferdinand VII and the quarrel over who would succeed him. In Galdós’s own Spanish.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/72373',
  reviewedVersion: 'eBook #72373 as read on 2026-12-14',
  publishedVersion: 'eBook #72373 as read on 2026-12-14',
  rights: 'Public domain: Benito Pérez Galdós died in 1920; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Los apostólicos by Benito Pérez Galdós; electronic text from Project Gutenberg.',
  scope: '35 chapters in 1,235 paragraphs and 76,281 words, with 2 notes, in Spanish',
  estimatedDownloadBytes: GALDOS_LOS_APOSTOLICOS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Los apostólicos reading', 'Los apostólicos search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'galdos-los-apostolicos',
    editionId: 'spanish-gutenberg-los-apostolicos',
    books: 35,
    firstBook: 'c1',
    lastBook: 'c35',
    units: 1235,
    words: 76_281,
    footnotes: 2,
    divisionsSha256: '19a8367e431bf3043b536742a1ab00573fdd952fb528effc901e920ad009bf38',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['c1', 1, 'Tradiciones fielmente conservadas, y cie'],
      ['c18', 1, 'Veamos ahora lo que pasó aquella noche. '],
      ['c35', 4, 'Madrid. — Mayo-junio de 1879.'],
    ],
  },
  assets: GALDOS_LOS_APOSTOLICOS_ASSETS,
}
