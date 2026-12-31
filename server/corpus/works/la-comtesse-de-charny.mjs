// La Comtesse de Charny: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as LA_COMTESSE_DE_CHARNY_PAGES,
  TRANSCLUDED_PAGES as LA_COMTESSE_DE_CHARNY_TRANSCLUDED,
  ASSETS as LA_COMTESSE_DE_CHARNY_ASSETS,
  DOWNLOAD_BYTES as LA_COMTESSE_DE_CHARNY_DOWNLOAD_BYTES,
} from '../sources/la-comtesse-de-charny-source.mjs'
import { chapterRange } from './shared/headings.mjs'

const SERIES = { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 4 }

export const WORK = {
  id: 'la-comtesse-de-charny',
  title: 'La Comtesse de Charny',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1852,
  series: SERIES,
  editions: [{
    id: 'french-wikisource-la-comtesse-de-charny',
    resourceId: 'la-comtesse-de-charny',
    label: 'French original, the Dufour, Mulat et Boulanger edition of 1858 (Wikisource)',
    language: 'fra',
    format: 'wikisource-mainspace',
    wiki: 'fr',
    title: 'La Comtesse de Charny',
    // Each part has a page of its own, and its chapters stand under it by their titles.
    nestedContents: true,
    // The half-title each volume prints over its first chapter, and the line that ends each volume.
    leaveOutParagraphs: ['MÉMOIRES D’UN MÉDECIN', 'LA', 'COMTESSE DE CHARNY', 'INTRODUCTION', 'FIN DU TOME PREMIER.', 'FIN DU TOME DEUXIÈME.'],
    pageTitles: LA_COMTESSE_DE_CHARNY_PAGES,
    transcludedPages: LA_COMTESSE_DE_CHARNY_TRANSCLUDED,
    assetIds: LA_COMTESSE_DE_CHARNY_ASSETS.map((asset) => asset.id),
    // The first part prints no chapter XXXVI: its numbers run from XXXV to XXXVII.
    spinePaths: ['introduction', ...chapterRange(86, 'p1/').filter((path) => path !== 'p1/c36'), ...chapterRange(96, 'p2/'), ...chapterRange(4, 'epilogue/')],
  }],
}

export const RESOURCE = {
  id: 'la-comtesse-de-charny',
  shelf: { author: 'Alexandre Dumas', series: SERIES, region: 'Europe', setting: 'France', startYear: 1789, endYear: 1794 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'La Comtesse de Charny',
  summary: 'The Revolution from the October days of 1789 to the death of Louis XVI, with the flight to Varennes at its centre. In Dumas’s own French.',
  sourceName: 'French Wikisource',
  sourceUrl: 'https://fr.wikisource.org/wiki/La_Comtesse_de_Charny',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870 and the edition was printed in 1858, so the text is free in the United States and Norway, and the Wikisource transcription is free to reuse. The pictures of the illustrated edition and the legends under them are not installed.',
  attribution: 'La Comtesse de Charny by Alexandre Dumas (Dufour, Mulat et Boulanger, Paris, 1858, two volumes); transcription from French Wikisource.',
  scope: 'The introduction, two parts of 85 and 96 chapters and the epilogue of 4 in 13,496 paragraphs and 499,593 words, with Dumas’s 17 notes, in French; where the transcription marks a printer’s slip, the corrected word is read',
  estimatedDownloadBytes: LA_COMTESSE_DE_CHARNY_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['La Comtesse de Charny reading', 'La Comtesse de Charny search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'la-comtesse-de-charny',
    editionId: 'french-wikisource-la-comtesse-de-charny',
    books: 186,
    firstBook: 'introduction',
    lastBook: 'epilogue/c4',
    units: 13496,
    words: 499_593,
    footnotes: 17,
    divisionsSha256: '4b62f48678d0b2780243c3425ed07d9d38bfb326b361ee7d26285dec16b67447',
    samples: [
      ['introduction', 1, 'Ceux de nos excellents lecteurs qui se s'],
      ['p2/c8', 1, 'La chambre était pleine de gardes nation'],
      ['epilogue/c4', 60, '— Oh ! toi aussi, toi aussi, cher Pitou,'],
    ],
  },
  assets: LA_COMTESSE_DE_CHARNY_ASSETS,
}
