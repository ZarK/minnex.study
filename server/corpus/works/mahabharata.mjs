// The Mahabharata: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as MAHABHARATA_VOLUME_1 } from '../sources/mahabharata-v1-source.mjs'
import { ASSETS as MAHABHARATA_VOLUME_2 } from '../sources/mahabharata-v2-source.mjs'
import { ASSETS as MAHABHARATA_VOLUME_3 } from '../sources/mahabharata-v3-source.mjs'
import { ASSETS as MAHABHARATA_VOLUME_4 } from '../sources/mahabharata-v4-source.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const MAHABHARATA_ASSETS = volumeAssets(MAHABHARATA_VOLUME_1, MAHABHARATA_VOLUME_2, MAHABHARATA_VOLUME_3, MAHABHARATA_VOLUME_4)
const MAHABHARATA_DOWNLOAD_BYTES = MAHABHARATA_ASSETS.reduce((total, asset) => total + asset.bytes, 0)

// The eighteen books, each a parva, numbered through the four volumes. A book's sections are
// printed "SECTION I", "SECTION II" and so on, or only as the number on a line of its own (books
// 8 to 11 and 16 to 18); the numbers start again in every book.
const BOOKS = [
  'Adi Parva', 'Sabha Parva', 'Vana Parva', 'Virata Parva', 'Udyoga Parva', 'Bhishma Parva', 'Drona Parva', 'Karna Parva', 'Shalya Parva',
  'Sauptika Parva', 'Stri Parva', 'Santi Parva', 'Anusasana Parva', 'Aswamedha Parva', 'Asramavasika Parva', 'Mausala Parva', 'Mahaprasthanika Parva', 'Svargarohanika Parva',
]

// A section is read from its number; the transcription prints two numbers over one section once
// ("SECTION XXXIV-XXXV"), which takes the first number's place.
const sectionPath = (match, part) => `${part}/s${romanNumeralValue(match[1])}`
const sectionTitle = (match) => `Section ${match[1]}`

// A book's notes stand under FOOTNOTES at its end, numbered "1. text" where the text cites "[1]";
// the notes of the books of the third volume are printed in one list at the end of its last book,
// numbered through them. Each is set in brackets, as the reader takes a note's number.
const NOTES_NUMBERED = [/\nFOOTNOTES\n([\s\S]*?)(?=\n\n\n\n\n|$)/gu, (_whole, notes) => `\nFOOTNOTES\n${notes.replace(/(^\n?|\n\n)(\d+)\. /gu, '$1[$2] ')}`]

// The sections each book prints: its last number, and the numbers the transcription has none of
// (the ebook prints no section 64 or 177 in the first book, for one).
const SECTIONS_PRINTED = [
  [236, [64, 177]], [80, [67]], [313, []], [72, []], [199, []], [124, []], [203, [54, 55, 105, 137, 151, 182, 189]], [96, []], [65, []],
  [18, []], [27, []], [365, [35, 364]], [168, []], [92, []], [39, []], [8, []], [3, []], [6, []],
]
const SPINE = ['b1/preface', ...SECTIONS_PRINTED.flatMap(([last, missing], book) => Array.from({ length: last }, (_, index) => index + 1)
  .filter((number) => !missing.includes(number)).map((number) => `b${book + 1}/s${number}`))]

// What each book prints before its text: the title page, the translator, the scanner's credit.
const TITLE_PAGE = [/\n(?:The Mahabharata\n\nof\n\nKrishna-Dwaipayana Vyasa\n\n)?(BOOK \d+\n)[\s\S]*?(?=\n(?:THE MAHABHARATA|SECTION I|1|TRANSLATOR'S PREFACE)\n)/gu, '\n$1']

export const WORK = {
  id: 'mahabharata',
  title: 'The Mahabharata',
  authors: ['Vyasa'],
  originalLanguage: 'san',
  firstPublished: -400,
  editions: [{
    id: 'ganguli-gutenberg-mahabharata',
    resourceId: 'mahabharata',
    label: 'Kisari Mohan Ganguli, 1883 to 1896, in four volumes (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    volumes: [{ assetId: 'volume-1' }, { assetId: 'volume-2' }, { assetId: 'volume-3' }, { assetId: 'volume-4' }],
    assetIds: MAHABHARATA_ASSETS.map((asset) => asset.id),
    sections: [
      { pattern: /^FOOTNOTES$/u, asPrinted: true, notes: true, untilHeading: true },
      { pattern: /^BOOK (\d+)$/u, asPrinted: true, part: (match) => `b${match[1]}`, partTitle: (match) => `Book ${match[1]}: ${BOOKS[Number(match[1]) - 1]}`, opening: true },
      { pattern: /^TRANSLATOR'S PREFACE$/u, asPrinted: true, path: (_match, part) => `${part}/preface`, title: 'Translator’s preface' },
      { pattern: /^SECTION ([IVXLC]+)(?:-[IVXLC]+)?$/u, asPrinted: true, path: sectionPath, title: (match) => `Section ${match[0].slice('SECTION '.length)}` },
      { pattern: /^(\d{1,3})$/u, asPrinted: true, path: (match, part) => `${part}/s${Number(match[1])}`, title: (match) => `Section ${match[1]}` },
    ],
    rewrites: [TITLE_PAGE, NOTES_NUMBERED],
    // The book's name over its first section, and the printer's line at the end of a book.
    leaveOut: /^(?:THE MAHABHARATA|[A-Z][A-Za-z -]+ PARVA|PART I|END OF [A-Z ]+ PARVA|The End of .+)$/u,
    spinePaths: SPINE,
  }],
}

export const RESOURCE = {
  id: 'mahabharata',
  shelf: { author: 'Vyasa', region: 'Asia', setting: 'India', startYear: -1001, endYear: -901 },
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Mahabharata',
  summary: 'The great Sanskrit epic of the war of the Kurus and the Pandavas, in Kisari Mohan Ganguli’s English prose: eighteen books, with the Bhagavad Gita in the sixth and the teachings of Bhishma in the twelfth.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/15474',
  reviewedVersion: 'eBooks #15474 to #15477 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #15474 to #15477 as plain text, read on 2026-12-14',
  rights: 'Public domain: the epic is ancient and Kisari Mohan Ganguli died in 1908; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The Mahabharata of Krishna-Dwaipayana Vyasa, translated into English prose by Kisari Mohan Ganguli (1883 to 1896); electronic text from Project Gutenberg.',
  scope: 'All eighteen books and the translator\u2019s preface, in 2,103 divisions of 7,865 paragraphs and 2,402,525 words, each book in the sections the ebook prints, with 3,820 of the translator\u2019s notes on the paragraphs they gloss. The title pages and the scanners\u2019 credits are left out',
  estimatedDownloadBytes: MAHABHARATA_DOWNLOAD_BYTES,
  requiredDiskBytes: 40_000_000,
  dependentCapabilities: ['The Mahabharata reading', 'The Mahabharata search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'mahabharata',
    editionId: 'ganguli-gutenberg-mahabharata',
    books: 2103,
    firstBook: 'b1/preface',
    lastBook: 'b18/s6',
    units: 7865,
    words: 2_402_525,
    footnotes: 3820,
    divisionsSha256: 'c608f8f601e9f9374082c132d434cb472120ce2c69816123d0e4d18493927d07',
    title: 'The Mahabharata of Krishna-Dwaipayana Vyasa, Volume 1',
    author: '',
    translator: 'Kisari Mohan Ganguli',
    samples: [
      ['b1/preface', 1, 'The object of a translator should ever b'],
      ['b7/s30', 1, '"Sanjaya said, \'Vrikodara, however, coul'],
      ['b18/s6', 39, 'The Eighteen parvas of the Mahabharata a'],
    ],
  },
  assets: MAHABHARATA_ASSETS,
}
