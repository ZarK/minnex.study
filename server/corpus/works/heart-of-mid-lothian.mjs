// The Heart of Mid-Lothian: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as HEART_OF_MID_LOTHIAN_ASSETS,
  DOWNLOAD_BYTES as HEART_OF_MID_LOTHIAN_DOWNLOAD_BYTES,
} from '../sources/heart-of-mid-lothian-source.mjs'
import { ILLUSTRATIONS, ITALIC_MARKS, spelledNumber, standsAlone } from './shared/gutenberg-novels.mjs'

// The file prints í for every ’ and ë for every ‘ (the producer's HTML file of the same ebook has
// 3,674 ’ and 112 ‘ and neither letter), so the headings are matched as the file spells them.
// One chapter number is misspelled ("THIRTEETH").
const HEART_CHAPTER_NUMBER = (printed) => spelledNumber(printed) ?? (printed === 'THIRTEETH' ? 13 : null)
const HEART_OF_MID_LOTHIAN_SECTIONS = [
  standsAlone(/^EDITORíS INTRODUCTION TO THE HEART OF MID-LOTHIAN\.$/u, 'editors-introduction', 'Editor’s Introduction to The Heart of Mid-Lothian'),
  standsAlone(/^INTRODUCTION TO THE HEART OF MID-LOTHIAN--\(1830\)\.$/u, 'introduction', 'Introduction to The Heart of Mid-Lothian (1830)'),
  // Jedediah Cleishbotham's address to the reader follows the editor's introduction with no heading but its first line.
  standsAlone(/^TO THE BEST OF PATRONS,$/u, 'to-the-best-of-patrons', 'To the Best of Patrons'),
  standsAlone(/^POSTSCRIPT\.$/u, 'postscript', 'Postscript'),
  standsAlone(/^INTRODUCTORY$/u, 'introductory', 'Introductory'),
  // The first volume opens under the title above its first chapter, the second under its own.
  { pattern: /^THE HEART OF MIDLOTHIAN$/u, part: 'v1', partTitle: 'Volume I' },
  { pattern: /^THE HEART OF MID-LOTHIAN, Volume 2$/u, part: 'v2', partTitle: 'Volume II' },
  { pattern: /^CHAPTER ([A-Z]+(?:-[A-Z]+)?)\.?$/u, path: (match, part) => `${part}/c${HEART_CHAPTER_NUMBER(match[1])}` },
  standsAlone(/^LíENVOY,$/u, 'lenvoy', 'L’Envoy, by Jedediah Cleishbotham'),
  standsAlone(/^NOTES TO THE HEART OF MID-LOTHIAN\.$/u, 'notes', 'Notes to The Heart of Mid-Lothian'),
]
// The same í stands where the typist set one mark after an e for its accent, in the French and
// Latin words the book quotes. Those words take their letters back before the apostrophes do;
// the mark does not say acute or grave, so each is spelled as the word is.
const HEART_ACCENTS = [
  [/proteígeíe/gu, 'protégée'], [/Ceíleíbres/gu, 'Célèbres'], [/eíclaircissement/gu, 'éclaircissement'], [/enleívement/gu, 'enlèvement'],
  [/secreítaire/gu, 'secrétaire'], [/Meídecin/gu, 'Médecin'], [/Malgreí/gu, 'Malgré'], [/eítait/gu, 'était'], [/changeí(?= *$| +tout)/gu, 'changé'],
  [/Greíve/gu, 'Grève'], [/paveí/gu, 'pavé'], [/Angliceí/gu, 'Anglicè'],
]
const HEART_OF_MID_LOTHIAN_LEAVE_OUT = new RegExp(`^(?:BY JEDEDIAH CLEISHBOTHAM\\.|End of Vol\. 1\.|End of Volume 2)$|${ILLUSTRATIONS.source}`, 'u')

export const WORK = {
  id: 'heart-of-mid-lothian',
  title: 'The Heart of Mid-Lothian',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1818,
  editions: [{
    id: 'gutenberg-heart-of-mid-lothian',
    resourceId: 'heart-of-mid-lothian',
    label: 'Project Gutenberg 6944 (the edition with Andrew Lang’s introduction)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: HEART_OF_MID_LOTHIAN_ASSETS[0].id,
    assetIds: [HEART_OF_MID_LOTHIAN_ASSETS[0].id],
    sections: HEART_OF_MID_LOTHIAN_SECTIONS,
    leaveOut: HEART_OF_MID_LOTHIAN_LEAVE_OUT,
    starredNotes: true,
    verseIndent: 8,
    characters: [...HEART_ACCENTS, [/í/gu, '’'], [/ë/gu, '‘'], ...ITALIC_MARKS],
    spinePaths: [
      'editors-introduction', 'to-the-best-of-patrons', 'introduction', 'postscript', 'introductory', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6',
      'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16', 'v1/c17', 'v1/c18', 'v1/c19', 'v1/c20', 'v1/c21',
      'v1/c22', 'v1/c23', 'v2/c1', 'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13',
      'v2/c14', 'v2/c15', 'v2/c16', 'v2/c17', 'v2/c18', 'v2/c19', 'v2/c20', 'v2/c21', 'v2/c22', 'v2/c23', 'v2/c24', 'v2/c25', 'v2/c26', 'v2/c27', 'v2/c28',
      'lenvoy', 'notes',
    ],
  }],
}

export const RESOURCE = {
  id: 'heart-of-mid-lothian',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'Scotland and England', startYear: 1736, endYear: 1751 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Heart of Mid-Lothian',
  summary: 'Walter Scott’s novel of the Porteous riots of 1736 and Jeanie Deans’s walk from Edinburgh to London, with Scott’s introduction and notes and Andrew Lang’s introduction.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6944',
  reviewedVersion: 'eBook #6944 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #6944 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832 and the editor Andrew Lang in 1912; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Heart of Mid-Lothian by Walter Scott, with an introduction by Andrew Lang; electronic text from Project Gutenberg.',
  scope: 'The editor’s introduction, Jedediah Cleishbotham’s address, Scott’s introduction and postscript, the introductory chapter, 51 chapters in two volumes, the envoy and Scott’s notes in 3,151 paragraphs and 234,244 words, with 86 notes',
  estimatedDownloadBytes: HEART_OF_MID_LOTHIAN_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['The Heart of Mid-Lothian reading', 'The Heart of Mid-Lothian search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'heart-of-mid-lothian',
    editionId: 'gutenberg-heart-of-mid-lothian',
    books: 58,
    firstBook: 'editors-introduction',
    lastBook: 'notes',
    units: 3151,
    words: 234_244,
    footnotes: 86,
    divisionsSha256: '6372150c349d8ed226ced13500264ba99f142040d520b980c0c75fc907f41192',
    title: 'The Heart of Mid-Lothian',
    author: 'Sir Walter Scott',
    translator: '',
    samples: [
      ['editors-introduction', 1, 'SCOTT began to work on “The Heart of Mid'],
      ['v2/c2', 1, '‘Tis the voice of the sluggard, I’ve hea'],
      ['notes', 148, '[Mr. Mackinlay of Borrowstounness, a nat'],
    ],
  },
  assets: HEART_OF_MID_LOTHIAN_ASSETS,
}
