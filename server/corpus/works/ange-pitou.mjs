// Ange Pitou: the Work, its edition, and the catalog entry the Library offers it under.

import {
  PAGE_TITLES as ANGE_PITOU_PAGES,
  TRANSCLUDED_PAGES as ANGE_PITOU_TRANSCLUDED,
  INDEX_PAGES as ANGE_PITOU_INDEX,
  ASSETS as ANGE_PITOU_ASSETS,
  DOWNLOAD_BYTES as ANGE_PITOU_DOWNLOAD_BYTES,
} from '../sources/ange-pitou-source.mjs'
import { chapterRange } from './shared/headings.mjs'

const SERIES = { id: 'dumas-marie-antoinette', title: 'The Marie-Antoinette Romances', position: 3 }

export const WORK = {
  id: 'ange-pitou',
  title: 'Ange Pitou',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1851,
  series: SERIES,
  editions: [{
    id: 'french-wikisource-ange-pitou',
    resourceId: 'ange-pitou',
    label: 'French original, the Legrand et Crouzet edition of 1880 (Wikisource)',
    language: 'fra',
    format: 'wikisource-mainspace',
    wiki: 'fr',
    title: 'Ange Pitou',
    // The line that ends the book.
    leaveOutParagraphs: ['fin d’ange pitou'],
    pageTitles: ANGE_PITOU_PAGES,
    transcludedPages: ANGE_PITOU_TRANSCLUDED,
    // The main page shows the contents its index page gives.
    indexPages: ANGE_PITOU_INDEX,
    assetIds: ANGE_PITOU_ASSETS.map((asset) => asset.id),
    spinePaths: chapterRange(70),
  }],
}

export const RESOURCE = {
  id: 'ange-pitou',
  shelf: { author: 'Alexandre Dumas', series: SERIES, region: 'Europe', setting: 'Villers-Cotterêts and Paris, France', startYear: 1789, endYear: 1789 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Ange Pitou',
  summary: 'The taking of the Bastille and the first months of the Revolution, seen from Villers-Cotterêts and Paris. In Dumas’s own French.',
  sourceName: 'French Wikisource',
  sourceUrl: 'https://fr.wikisource.org/wiki/Ange_Pitou',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870 and the edition was printed in 1880, so the text is free in the United States and Norway, and the Wikisource transcription is free to reuse. The pictures of the illustrated edition and the legends under them are not installed.',
  attribution: 'Ange Pitou by Alexandre Dumas (Legrand et Crouzet, Paris, 1880); transcription from French Wikisource.',
  scope: '70 chapters in 5,624 paragraphs and 210,415 words, with Dumas’s 5 notes, in French; where the transcription marks a printer’s slip, the corrected word is read',
  estimatedDownloadBytes: ANGE_PITOU_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Ange Pitou reading', 'Ange Pitou search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ange-pitou',
    editionId: 'french-wikisource-ange-pitou',
    books: 70,
    firstBook: 'c1',
    lastBook: 'c70',
    units: 5624,
    words: 210_415,
    footnotes: 5,
    divisionsSha256: 'ee6057e27022d287299f5bbd61162f5615acdf9356b882f92c11a9c042bddb07',
    samples: [
      ['c1', 1, 'À la frontière de la Picardie et du Sois'],
      ['c36', 1, 'En sortant de chez la reine, le roi se t'],
      ['c70', 79, 'Et il s’assit tremblant, pâle, glacé, av'],
    ],
  },
  assets: ANGE_PITOU_ASSETS,
}
