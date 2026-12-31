// Ekkehard: A Tale of the Tenth Century: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as EKKEHARD_1_ASSETS,
  DOWNLOAD_BYTES as EKKEHARD_1_DOWNLOAD_BYTES,
} from '../sources/ekkehard-1-source.mjs'
import {
  ASSETS as EKKEHARD_2_ASSETS,
  DOWNLOAD_BYTES as EKKEHARD_2_DOWNLOAD_BYTES,
} from '../sources/ekkehard-2-source.mjs'
import { ITALIC_MARKS, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// Two volumes whose 25 chapters are numbered through, each chapter named under its number. The
// footnotes are collected at the end of each volume.
const EKKEHARD_SECTIONS = [
  standsAlone(/^TO HER DEAR FRIEND$/u, 'dedication', 'Dedication'),
  { pattern: /^CONTENTS$/u, skip: true },
  standsAlone(/^PREFACE$/u, 'preface-of-the-translator', 'Preface of the Translator'),
  standsAlone(/^THE AUTHOR'S PREFACE\.$/u, 'authors-preface', 'The Author’s Preface'),
  // The book's title above each volume's first chapter.
  { pattern: /^EKKEHARD\.$/u, skip: true },
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u, { titled: (printed) => printed.replace(/\.$/u, '') }),
  { pattern: /^FOOTNOTES:$/u, notes: true },
  { pattern: /^(?:PRINTING OFFICE OF THE PUBLISHER\.|THE END\.)$/u, endsNotes: true },
]

export const WORK = {
  id: 'ekkehard',
  title: 'Ekkehard: A Tale of the Tenth Century',
  originalTitle: 'Ekkehard',
  authors: ['Joseph Victor von Scheffel'],
  originalLanguage: 'deu',
  firstPublished: 1855,
  editions: [{
    id: 'gutenberg-ekkehard',
    resourceId: 'ekkehard',
    label: 'Project Gutenberg 35846 and 35847 (Sofie Delffs’s translation)',
    language: 'eng',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: EKKEHARD_1_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: EKKEHARD_2_ASSETS[0].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: [EKKEHARD_1_ASSETS[0].id, EKKEHARD_2_ASSETS[0].id],
    sections: EKKEHARD_SECTIONS,
    // The rest of the translator's preface heading.
    leaveOut: /^OF THE TRANSLATOR\.$/u,
    verseIndent: 3,
    // The file writes the ligature as "[oe]", as its own note says, and marks italics with underlines.
    characters: [[/\[oe\]/gu, 'œ'], [/\[OE\]/gu, 'Œ'], ...ITALIC_MARKS],
    spinePaths: [
      'dedication', 'preface-of-the-translator', 'authors-preface', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9',
      'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v2/c15', 'v2/c16', 'v2/c17', 'v2/c18', 'v2/c19', 'v2/c20', 'v2/c21', 'v2/c22', 'v2/c23', 'v2/c24',
      'v2/c25',
    ],
  }],
}

export const RESOURCE = {
  id: 'ekkehard',
  shelf: { author: 'Joseph Victor von Scheffel', region: 'Europe', setting: 'Lake Constance: the Hohentwiel and St. Gallen', startYear: 920, endYear: 955 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Ekkehard: A Tale of the Tenth Century',
  summary: 'Joseph Victor von Scheffel’s novel of the monk Ekkehard of St. Gallen and Hadwig, Duchess of Suabia, in Sofie Delffs’s English translation of 1872 in two volumes. The translator left out most of the author’s notes, as her own note says.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/35846',
  reviewedVersion: 'eBooks #35846, #35847 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #35846, #35847 as plain text, read on 2026-12-14',
  rights: 'Public domain: Joseph Victor von Scheffel died in 1886 and the translator Sofie Delffs in 1911; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Ekkehard by Joseph Victor von Scheffel, translated from the German by Sofie Delffs; electronic text from Project Gutenberg.',
  scope: 'The translator’s dedication and preface, the author’s preface and 25 chapters in two volumes in 2,629 paragraphs and 153,454 words, with 15 notes',
  estimatedDownloadBytes: EKKEHARD_1_DOWNLOAD_BYTES + EKKEHARD_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Ekkehard: A Tale of the Tenth Century reading', 'Ekkehard: A Tale of the Tenth Century search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ekkehard',
    editionId: 'gutenberg-ekkehard',
    books: 28,
    firstBook: 'dedication',
    lastBook: 'v2/c25',
    units: 2629,
    words: 153_454,
    footnotes: 15,
    divisionsSha256: 'e9de31f8e2a4816d789b6c763eedaffe6ee42287efebbeeda4c820beba140e16',
    title: 'Ekkehard. Vol. I (of II)',
    author: 'Joseph Victor Scheffel',
    translator: 'Sofie Delffs',
    samples: [
      ['dedication', 1, 'MRS. EMILY CHAMIER'],
      ['v1/c12', 1, '"The old man is right," said Dame Hadwig'],
      ['v2/c25', 91, 'And if he has succeeded in calling up al'],
    ],
  },
  assets: [...EKKEHARD_1_ASSETS, ...EKKEHARD_2_ASSETS],
}
