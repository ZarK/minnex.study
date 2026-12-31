// Dio’s Roman History: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as CASSIUS_DIO_1_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_1_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-1-source.mjs'
import { ASSETS as CASSIUS_DIO_2_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_2_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-2-source.mjs'
import { ASSETS as CASSIUS_DIO_3_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_3_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-3-source.mjs'
import { ASSETS as CASSIUS_DIO_4_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_4_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-4-source.mjs'
import { ASSETS as CASSIUS_DIO_5_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_5_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-5-source.mjs'
import { ASSETS as CASSIUS_DIO_6_ASSETS, DOWNLOAD_BYTES as CASSIUS_DIO_6_DOWNLOAD_BYTES } from '../sources/cassius-dio-roman-history-6-source.mjs'
import { divisionRun, volumeAssets } from './shared/classical.mjs'

// The six volumes are pinned file by file; each is read under its own name.
const CASSIUS_DIO_VOLUMES = [
  ...volumeAssets(CASSIUS_DIO_1_ASSETS, 'volume-1'), ...volumeAssets(CASSIUS_DIO_2_ASSETS, 'volume-2'), ...volumeAssets(CASSIUS_DIO_3_ASSETS, 'volume-3'),
  ...volumeAssets(CASSIUS_DIO_4_ASSETS, 'volume-4'), ...volumeAssets(CASSIUS_DIO_5_ASSETS, 'volume-5'), ...volumeAssets(CASSIUS_DIO_6_ASSETS, 'volume-6'),
]

// The volumes were typed by different hands. What the page prints in its margin (the year, the
// fragment a passage rests on) stands in the files as "[Sidenote: …]" or, for a year, alone in
// brackets; a note under the page as "[Footnote: …]" where it is cited, or numbered.
const DIO_NOTES = [
  { opens: /\[Sidenote:\s*/u, margin: true },
  { opens: /\[(?=(?:B\. ?C\.|A\. ?D\.) ?\d)/u, margin: true },
  { opens: /\[Footnote:\s*/u },
]

// The chapter number, printed in the margin as "—12—", is typed "[-12-]" in three volumes and as
// a sidenote in two. It is read in the text, where the chapter begins, the same way in all.
const DIO_CHAPTER_MARKS = [
  [/[ \t]*\[-(\d+)-\][ \t]*/gu, ' —$1— '],
  [/[ \t]*\[Sidenote: ?--(\d+)---?\][ \t]*/gu, ' —$1— '],
]

// A book opens under the running title "DIO'S ROMAN HISTORY" and its number. The files misnumber
// some books (the fifth volume prints 73, 74, none, 76 and 77 for its last five, and the sixth
// opens with 77 again), so a book is numbered by its place in the volume, whose title page names
// the books it holds.
const bookFrom = (first) => ({ pattern: /^DIO'S ROMAN HISTORY(?: \d+)?$|^DIO'S$/u, path: (_match, _part, count) => `b${first + count - 1}` })
const NUMBERED_NOTES = { pattern: /^FOOTNOTES:$/u, notes: true }

// The first volume: the translator's front matter, Zonaras's epitome of Books 1 to 21 under its
// half-title, and the fragments of Books 22 to 35, each book under Boissevain's number.
const VOLUME_1_SECTIONS = [
  { pattern: /^VOLUME CONTENTS$/u, skip: true },
  { pattern: /^DEDICATION$/u, path: () => 'dedication', title: 'Dedication' },
  { pattern: /^CONCERNING THE TRANSLATION$/u, path: () => 'concerning-the-translation', title: 'Concerning the Translation' },
  { pattern: /^CONCERNING THE ORIGINAL\.$/u, path: () => 'concerning-the-original', title: 'Concerning the Original' },
  { pattern: /^A LIST OF THE MORE RECENT DISSERTATIONS ON CASSIUS DIO\.$/u, path: () => 'dissertations-on-cassius-dio', title: 'A List of the More Recent Dissertations on Cassius Dio' },
  { pattern: /^A LIST OF THE PRINCIPAL ARTICLES ON CASSIUS DIO$/u, path: () => 'articles-on-cassius-dio', title: 'A List of the Principal Articles on Cassius Dio' },
  { pattern: /^THE ORIGINAL ARRANGEMENT of DIO'S ROMAN HISTORY$/u, path: () => 'original-arrangement', title: 'The Original Arrangement of Dio’s Roman History' },
  { pattern: /^AN EPITOME$/u, part: 'epitome', partTitle: 'An Epitome of the Lost Books I–XXI of Dio as found in the Chronicon of Ioannes Zonaras' },
  { pattern: /^_\(BOOK (\d+), BOISSEVAIN\.?\)\.?_$/u, path: (match) => (Number(match[1]) <= 21 ? `epitome/b${match[1]}` : `b${match[1]}`) },
  { pattern: /^_\(REMAINS OF BOOKS 30-35, BOISSEVAIN\.\)_$/u, path: () => 'remains-of-books-30-35', title: 'Remains of Books 30–35' },
]

// Headings the first volume breaks over several lines, and its dedication, which has none.
const VOLUME_1_REWRITES = [
  [/^_To\s+My Friend Teacher and Inspirer\s+Mr\. Gildersleeve of Baltimore\s+Who Has Won to the Age of Greek Lore even as to the Youth of Greek\s+Life\s+I Offer a Redundant Tribute_$/mu, 'DEDICATION\n\nTo My Friend Teacher and Inspirer Mr. Gildersleeve of Baltimore Who Has Won to the Age of Greek Lore even as to the Youth of Greek Life I Offer a Redundant Tribute'],
  [/^A LIST OF THE MORE RECENT DISSERTATIONS\s+ON\s+CASSIUS DIO\.$/mu, 'A LIST OF THE MORE RECENT DISSERTATIONS ON CASSIUS DIO.'],
  [/^A LIST OF THE PRINCIPAL ARTICLES\s+ON\s+CASSIUS DIO$/mu, 'A LIST OF THE PRINCIPAL ARTICLES ON CASSIUS DIO'],
  [/^THE ORIGINAL ARRANGEMENT\s+of\s+DIO'S ROMAN HISTORY$/mu, 'THE ORIGINAL ARRANGEMENT of DIO\'S ROMAN HISTORY'],
]

export const WORK = {
  id: 'cassius-dio-roman-history',
  title: 'Roman History',
  originalTitle: 'Ῥωμαϊκὴ Ἱστορία',
  authors: ['Cassius Dio'],
  originalLanguage: 'grc',
  firstPublished: 229,
  editions: [{
    id: 'foster-gutenberg-dio',
    resourceId: 'cassius-dio-roman-history',
    label: 'Foster translation (Pafraets 1905–1906)',
    language: 'eng',
    format: 'gutenberg-text',
    assetIds: CASSIUS_DIO_VOLUMES.map((asset) => asset.id),
    bracketedNotes: DIO_NOTES,
    // The number under a book's running title, a running title broken over two lines, and the
    // printer's signature mark at the foot of a sheet.
    leaveOut: /^(?:ROMAN HISTORY|\d{2}|VOL\. \d\.?[—-]+\d)$/u,
    volumes: [
      { assetId: 'volume-1', encoding: 'latin1', sections: VOLUME_1_SECTIONS, rewrites: VOLUME_1_REWRITES },
      {
        assetId: 'volume-2',
        sections: [bookFrom(36), NUMBERED_NOTES],
        rewrites: [
          ...DIO_CHAPTER_MARKS,
          // A bracket typed as a parenthesis inside note 55.
          [/\(Greek: periplous\]/u, '[Greek: periplous]'],
          // Note marks typed with the wrong number: note 21 is on Sol and Luna, note 26 on the
          // name Solonium, and no note answers the second mark 25, which stands between 76 and 77.
          [/Luna,\[20\]/u, 'Luna,[21]'],
          [/Solonium\[27\]/u, 'Solonium[26]'],
          [/prevented\.\[25\] When they got to Campania/u, 'prevented. When they got to Campania'],
          // Marks typed with no space after them.
          [/Pompey\[13\]out/u, 'Pompey[13] out'],
          [/Salvito\)\[83\]and/u, 'Salvito)[83] and'],
        ],
      },
      { assetId: 'volume-3', sections: [bookFrom(45), NUMBERED_NOTES], rewrites: DIO_CHAPTER_MARKS },
      // Four numbered notes whose labels are typed wrongly, and a mark typed with no space after it.
      {
        assetId: 'volume-4',
        sections: [bookFrom(52)],
        rewrites: [...DIO_CHAPTER_MARKS, [/^\[Footnote: 2: /mu, '[Footnote 2: '], [/^\[Footnote: 10 Reading/mu, '[Footnote 10: Reading'], [/^\[Footnote:1 A reference/mu, '[Footnote 1: A reference'], [/^\[Footnotes 9: /mu, '[Footnote 9: '], [/aedile\[12\]in the consulship/u, 'aedile[12] in the consulship']],
      },
      { assetId: 'volume-5', encoding: 'latin1', sections: [bookFrom(61)], rewrites: DIO_CHAPTER_MARKS },
      // The sixth volume closes with the fragments of the books before the thirty-sixth.
      {
        assetId: 'volume-6',
        sections: [bookFrom(77), { pattern: /^PRESERVED FROM BOOKS PRECEDING No\. 36\.$/u, path: () => 'fragments', title: 'Fragments Preserved from Books Preceding No. 36' }],
        rewrites: [
          // Two notes whose closing bracket was not typed; each ends where the sentence it interrupts goes on.
          [/Compitalia \(III\. Non\. Ian\.\)\. \[Sidenote:--11--\]/u, 'Compitalia (III. Non. Ian.).] [Sidenote:--11--]'],
          [/chapter 25\)\. at Rome or were/u, 'chapter 25).] at Rome or were'],
          ...DIO_CHAPTER_MARKS,
          [/^PRESERVED FROM BOOKS\nPRECEDING No\. 36\.$/mu, 'PRESERVED FROM BOOKS PRECEDING No. 36.'],
        ],
      },
    ],
    // The epitome prints no heading for a third book: what it holds of it stands under the second.
    spinePaths: [
      'dedication', 'concerning-the-translation', 'concerning-the-original', 'dissertations-on-cassius-dio', 'articles-on-cassius-dio', 'original-arrangement',
      'epitome/b1', 'epitome/b2', ...divisionRun('epitome/b', 4, 21), ...divisionRun('b', 22, 29), 'remains-of-books-30-35', ...divisionRun('b', 36, 80), 'fragments',
    ],
  }],
}

export const RESOURCE = {
  id: 'cassius-dio-roman-history',
  shelf: { author: 'Cassius Dio', region: 'Europe', setting: 'Rome and the Roman Empire', startYear: -753, endYear: 229 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Dio’s Roman History',
  summary: 'Cassius Dio’s history of Rome from the landing of Aeneas to his own second consulship in 229, in Herbert Baldwin Foster’s translation: Books 36 to 80 as they have come down, and for the lost books before them the epitome of Zonaras and the fragments.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18047',
  reviewedVersion: 'eBooks #18047, #11607, #10162, #10883, #10890 and #12061 as text, read on 2026-12-14',
  publishedVersion: 'eBooks #18047, #11607, #10162, #10883, #10890 and #12061 as text, read on 2026-12-14',
  rights: 'Public domain: Cassius Dio died about 235 and the translator Herbert Baldwin Foster died in 1906; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Dio’s Rome, an historical narrative originally composed in Greek, now presented in English form by Herbert Baldwin Foster (Pafraets Book Company, 1905–1906), 6 volumes; electronic text from Project Gutenberg.',
  scope: 'All six volumes as one book: the translator’s dedication and introductions, his lists of writings on Dio and the plan of the whole history; the epitome of Books 1 to 21 by Zonaras and the fragments of Books 22 to 35; Books 36 to 80; and the fragments of the books before the thirty-sixth, in 81 divisions, 3,970 paragraphs and 576,072 words, with 685 notes and the 730 years and fragment numbers printed in the margins, each read as a note of the paragraph it stands beside. The chapter numbers of the margins stand in the text. A book whose number the file misprints is numbered by its place in its volume. Verses read as running text. The title pages and contents lists are left out, and the glossary of Latin terms and general index that the sixth volume names are not in the electronic text',
  estimatedDownloadBytes: CASSIUS_DIO_1_DOWNLOAD_BYTES + CASSIUS_DIO_2_DOWNLOAD_BYTES + CASSIUS_DIO_3_DOWNLOAD_BYTES + CASSIUS_DIO_4_DOWNLOAD_BYTES + CASSIUS_DIO_5_DOWNLOAD_BYTES + CASSIUS_DIO_6_DOWNLOAD_BYTES,
  requiredDiskBytes: 16_000_000,
  dependentCapabilities: ['Dio’s Roman History reading', 'Dio’s Roman History search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'cassius-dio-roman-history',
    editionId: 'foster-gutenberg-dio',
    books: 81,
    firstBook: 'dedication',
    lastBook: 'fragments',
    units: 3970,
    words: 576072,
    footnotes: 1415,
    divisionsSha256: '5b3be62e9556562a02ff65f56f70962b938627849a4e9a36b377c583d37141fa',
    title: 'Dio\'s Rome, Volume 1 (of 6)',
    author: 'Cassius Dio',
    samples: [
      ['dedication', 1, 'To My Friend Teacher and Inspirer Mr. Gi'],
      ['b41', 1, 'The following is contained in the Forty-'],
      ['fragments', 467, 'What age limit, pray, is imposed upon th'],
    ],
  },
  assets: CASSIUS_DIO_VOLUMES,
}
