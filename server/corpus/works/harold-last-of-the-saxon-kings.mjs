// Harold, the Last of the Saxon Kings: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as HAROLD_LAST_OF_THE_SAXON_KINGS_ASSETS,
  DOWNLOAD_BYTES as HAROLD_LAST_OF_THE_SAXON_KINGS_DOWNLOAD_BYTES,
} from '../sources/harold-last-of-the-saxon-kings-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ITALIC_MARKS, capitalsAsTitle, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// Twelve books, each named under its number and numbering its own chapters. The author's long
// notes follow the last book; the footnotes are collected at the end of the file.
const HAROLD_SECTIONS = [
  standsAlone(/^DEDICATORY EPISTLE$/u, 'dedicatory-epistle', 'Dedicatory Epistle', { titled: capitalsAsTitle }),
  standsAlone(/^PREFACE TO THE THIRD EDITION\.$/u, 'preface', 'Preface to the Third Edition'),
  { pattern: /^CONTENTS$/u, skip: true },
  { pattern: /^BOOK ([IVXLC]+)\.$/u, part: (match) => `b${romanNumeralValue(match[1])}`, partTitle: (match) => `Book ${match[1]}`, titled: capitalsAsTitle, wraps: true },
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u),
  standsAlone(/^NOTES$/u, 'notes', 'Notes'),
  { pattern: /^FOOTNOTES$/u, notes: true },
  { pattern: /^THE END\.$/u, endsNotes: true },
]

export const WORK = {
  id: 'harold-last-of-the-saxon-kings',
  title: 'Harold, the Last of the Saxon Kings',
  authors: ['Edward Bulwer-Lytton'],
  originalLanguage: 'eng',
  firstPublished: 1848,
  editions: [{
    id: 'gutenberg-harold-last-of-the-saxon-kings',
    resourceId: 'harold-last-of-the-saxon-kings',
    label: 'Project Gutenberg 7684',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: HAROLD_LAST_OF_THE_SAXON_KINGS_ASSETS[0].id,
    assetIds: [HAROLD_LAST_OF_THE_SAXON_KINGS_ASSETS[0].id],
    sections: HAROLD_SECTIONS,
    // The title above the first book.
    leaveOut: /^(?:HAROLD, THE LAST OF THE SAXON KINGS|by Edward Bulwer Lytton)$/u,
    verseIndent: 5,
    // Notes 193 and 194 are set with no blank line between them; note 298 is cited nowhere.
    everyCollectedNote: true,
    characters: ITALIC_MARKS,
    spinePaths: [
      'dedicatory-epistle', 'preface', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b2/c1', 'b2/c2', 'b2/c3', 'b3/c1', 'b3/c2', 'b3/c3', 'b3/c4', 'b3/c5',
      'b4/c1', 'b4/c2', 'b4/c3', 'b4/c4', 'b4/c5', 'b4/c6', 'b4/c7', 'b5/c1', 'b5/c2', 'b5/c3', 'b5/c4', 'b5/c5', 'b5/c6', 'b5/c7', 'b6/c1', 'b6/c2',
      'b6/c3', 'b6/c4', 'b6/c5', 'b6/c6', 'b6/c7', 'b7/c1', 'b7/c2', 'b7/c3', 'b7/c4', 'b7/c5', 'b8/c1', 'b8/c2', 'b8/c3', 'b8/c4', 'b8/c5', 'b8/c6',
      'b9/c1', 'b9/c2', 'b9/c3', 'b9/c4', 'b9/c5', 'b9/c6', 'b9/c7', 'b10/c1', 'b10/c2', 'b10/c3', 'b10/c4', 'b10/c5', 'b10/c6', 'b10/c7', 'b10/c8',
      'b10/c9', 'b10/c10', 'b11/c1', 'b11/c2', 'b11/c3', 'b11/c4', 'b11/c5', 'b11/c6', 'b11/c7', 'b11/c8', 'b11/c9', 'b11/c10', 'b11/c11', 'b11/c12',
      'b12/c1', 'b12/c2', 'b12/c3', 'b12/c4', 'b12/c5', 'b12/c6', 'b12/c7', 'b12/c8', 'b12/c9', 'notes',
    ],
  }],
}

export const RESOURCE = {
  id: 'harold-last-of-the-saxon-kings',
  shelf: { author: 'Edward Bulwer-Lytton', region: 'Europe', setting: 'England and Normandy', startYear: 1052, endYear: 1066 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Harold, the Last of the Saxon Kings',
  summary: 'Edward Bulwer-Lytton’s novel of Harold Godwinson, from the court of Edward the Confessor to the field of Hastings, with the author’s notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7684',
  reviewedVersion: 'eBook #7684 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #7684 as plain text, read on 2026-12-14',
  rights: 'Public domain: Edward Bulwer-Lytton died in 1873; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Harold, the Last of the Saxon Kings by Edward Bulwer-Lytton; electronic text from Project Gutenberg.',
  scope: 'The dedicatory epistle, the preface, 83 chapters in twelve books and the author’s notes, with the 299 footnotes in 2,862 paragraphs and 188,983 words, with 299 notes',
  estimatedDownloadBytes: HAROLD_LAST_OF_THE_SAXON_KINGS_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Harold, the Last of the Saxon Kings reading', 'Harold, the Last of the Saxon Kings search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'harold-last-of-the-saxon-kings',
    editionId: 'gutenberg-harold-last-of-the-saxon-kings',
    books: 86,
    firstBook: 'dedicatory-epistle',
    lastBook: 'notes',
    units: 2862,
    words: 188_983,
    footnotes: 299,
    divisionsSha256: '4f6632690aee5e0b5123ca7ac3f4b290cb361b51d1cd4545923354a6fe5f2945',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['dedicatory-epistle', 1, 'I dedicate to you, my dear friend, a wor'],
      ['b8/c3', 1, 'Trusting, for the time, to the success o'],
      ['notes', 97, 'The story of Osgood and Ailred, the chil'],
    ],
  },
  assets: HAROLD_LAST_OF_THE_SAXON_KINGS_ASSETS,
}
