// La Dame de Monsoreau: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as LA_DAME_DE_MONSOREAU_1_ASSETS, DOWNLOAD_BYTES as LA_DAME_DE_MONSOREAU_1_DOWNLOAD_BYTES } from '../sources/la-dame-de-monsoreau-1-source.mjs'
import { ASSETS as LA_DAME_DE_MONSOREAU_2_ASSETS, DOWNLOAD_BYTES as LA_DAME_DE_MONSOREAU_2_DOWNLOAD_BYTES } from '../sources/la-dame-de-monsoreau-2-source.mjs'
import { ASSETS as LA_DAME_DE_MONSOREAU_3_ASSETS, DOWNLOAD_BYTES as LA_DAME_DE_MONSOREAU_3_DOWNLOAD_BYTES } from '../sources/la-dame-de-monsoreau-3-source.mjs'
import { DUMAS_NAMED_CHAPTERS, DUMAS_TABLE, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'la-dame-de-monsoreau',
  title: 'La Dame de Monsoreau',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1846,
  series: { id: 'dumas-valois', title: 'The Valois Romances', position: 2 },
  editions: [{
    id: 'french-gutenberg-la-dame-de-monsoreau',
    resourceId: 'la-dame-de-monsoreau',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: LA_DAME_DE_MONSOREAU_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
      { assetId: LA_DAME_DE_MONSOREAU_2_ASSETS[0].id, part: 'v2', title: 'Tome 2' },
      { assetId: LA_DAME_DE_MONSOREAU_3_ASSETS[0].id, part: 'v3', title: 'Tome 3' },
    ],
    assetIds: [LA_DAME_DE_MONSOREAU_1_ASSETS[0].id, LA_DAME_DE_MONSOREAU_2_ASSETS[0].id, LA_DAME_DE_MONSOREAU_3_ASSETS[0].id],
    sections: [{ ...DUMAS_NAMED_CHAPTERS, titledWhen: /^[\p{Lu}'’ ]{3,}/u }, DUMAS_TABLE],
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: [...chapterRange(25, 'v1/'), ...chapterRange(34, 'v2/'), ...chapterRange(38, 'v3/')],
  }],
}

export const RESOURCE = {
  id: 'la-dame-de-monsoreau',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-valois', title: 'The Valois Romances', position: 2 }, region: 'Europe', setting: 'France', startYear: 1578, endYear: 1579 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'La Dame de Monsoreau',
  summary: 'Bussy d’Amboise and the jester Chicot at the court of Henri III, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/9637',
  reviewedVersion: 'eBooks #9637, #9638, #9639 as read on 2026-10-31',
  publishedVersion: 'eBooks #9637, #9638, #9639 as read on 2026-10-31',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'La Dame de Monsoreau by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The three parts, 97 chapters in 12,937 paragraphs and 266,147 words, with 5 notes, in French',
  estimatedDownloadBytes: LA_DAME_DE_MONSOREAU_1_DOWNLOAD_BYTES + LA_DAME_DE_MONSOREAU_2_DOWNLOAD_BYTES + LA_DAME_DE_MONSOREAU_3_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['La Dame de Monsoreau reading', 'La Dame de Monsoreau search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'la-dame-de-monsoreau',
    editionId: 'french-gutenberg-la-dame-de-monsoreau',
    books: 97,
    firstBook: 'v1/c1',
    lastBook: 'v3/c38',
    units: 12937,
    words: 266_147,
    footnotes: 5,
    title: 'La dame de Monsoreau v.1',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['v1/c1', 1, 'Le dimanche gras de l\'année 1578, après '],
      ['v2/c24', 1, 'Messieurs, dit le roi au milieu du plus '],
      ['v3/c38', 107, '—Amen! dit Chicot, voilà de pauvres diab'],
    ],
  },
  assets: [...LA_DAME_DE_MONSOREAU_1_ASSETS, ...LA_DAME_DE_MONSOREAU_2_ASSETS, ...LA_DAME_DE_MONSOREAU_3_ASSETS],
}
