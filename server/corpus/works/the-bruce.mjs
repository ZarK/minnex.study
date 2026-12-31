// The Bruce: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as THE_BRUCE_ASSETS, DOWNLOAD_BYTES as THE_BRUCE_DOWNLOAD_BYTES } from '../sources/the-bruce-source.mjs'
import { readableHeading } from './shared/headings.mjs'

// Mackenzie heads the poem's twenty books and, further on, his notes to them with the same
// "BOOK I." to "BOOK XX.": the first twenty headings are the poem, set line by line.
const BRUCE_SECTIONS = [
  { pattern: /^PREFACE$/u, asPrinted: true, path: () => 'preface', title: 'Preface' },
  { pattern: /^CONTENTS$/u, asPrinted: true, skip: true },
  { pattern: /^INTRODUCTION$/u, asPrinted: true, path: () => 'introduction', title: 'Introduction' },
  { pattern: /^BOOK ([IVXL]+)\.?$/u, asPrinted: true, path: (match, _part, count) => (count <= 20 ? `b${romanNumeralValue(match[1])}` : `notes-to-book-${romanNumeralValue(match[1])}`), title: (match, _part, count) => (count <= 20 ? `Book ${match[1]}` : `Notes to Book ${match[1]}`), lines: (_match, _part, count) => count <= 20 },
  { pattern: /^NOTES$/u, asPrinted: true, path: () => 'notes', title: 'Notes' },
  { pattern: /^APPENDIX ([A-H])$/u, asPrinted: true, path: (match) => `appendix-${match[1].toLowerCase()}`, title: (match) => `Appendix ${match[1]}`, titled: readableHeading },
  { pattern: /^GLOSSARY$/u, asPrinted: true, path: () => 'glossary', title: 'Glossary' },
  { pattern: /^LIST OF PRINCIPAL WORKS IN REFERENCES$/u, asPrinted: true, path: () => 'list-of-principal-works', title: 'List of Principal Works in References' },
  // What the transcriber changed in the file is not Mackenzie's book.
  { pattern: /^Transcriber's Note$/u, asPrinted: true, skip: true },
]

export const WORK = {
  id: 'the-bruce',
  title: 'The Bruce',
  originalTitle: 'The Brus',
  authors: ['John Barbour'],
  originalLanguage: 'sco',
  firstPublished: 1375,
  editions: [{
    id: 'mackenzie-gutenberg-the-bruce',
    resourceId: 'the-bruce',
    label: 'Mackenzie edition of the Middle Scots text (Project Gutenberg)',
    language: 'sco',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: BRUCE_SECTIONS,
    // The year in the margin and the heading over the page stand in the file as one bracketed line.
    characters: [[/^\[Sidenote: ([^\]]+)\] _([^_]+)_\]$/gmu, '$1. $2']],
    leaveOut: /^(?:THE BRUCE|APPENDICES|THE END|BILLING AND SONS, LTD\., PRINTERS, GUILDFORD|\[Illustration.*)$/u,
    spinePaths: [
      'preface', 'introduction', 'b1', 'b2', 'b3', 'b4',
      'b5', 'b6', 'b7', 'b8', 'b9', 'b10',
      'b11', 'b12', 'b13', 'b14', 'b15', 'b16',
      'b17', 'b18', 'b19', 'b20', 'notes', 'notes-to-book-1',
      'notes-to-book-2', 'notes-to-book-3', 'notes-to-book-4', 'notes-to-book-5', 'notes-to-book-6', 'notes-to-book-7',
      'notes-to-book-8', 'notes-to-book-9', 'notes-to-book-10', 'notes-to-book-11', 'notes-to-book-12', 'notes-to-book-13',
      'notes-to-book-14', 'notes-to-book-15', 'notes-to-book-16', 'notes-to-book-17', 'notes-to-book-18', 'notes-to-book-19',
      'notes-to-book-20', 'appendix-a', 'appendix-b', 'appendix-c', 'appendix-d', 'appendix-e',
      'appendix-f', 'appendix-g', 'appendix-h', 'glossary', 'list-of-principal-works',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-bruce',
  shelf: { author: 'John Barbour', region: 'Europe', setting: 'Scotland, England and Ireland in the Wars of Independence', startYear: 1286, endYear: 1332 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'sco',
  languageName: 'Scots',
  title: 'The Bruce',
  summary: 'John Barbour’s poem of Robert the Bruce and James Douglas and the war that freed Scotland, written about 1375, in the Scots he wrote it in; W. M. Mackenzie’s edition of 1909 with his introduction, notes, appendices and glossary.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/44292',
  reviewedVersion: 'eBook #44292 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #44292 as plain text, read on 2026-12-14',
  rights: 'Public domain: John Barbour died in 1395 and the editor W. M. Mackenzie in 1952; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Bruce by John Barbour, edited by W. M. Mackenzie (1909); electronic text from Project Gutenberg.',
  scope: 'The preface, the introduction, the poem’s 20 books with the readings, the line count and the years the edition prints beside them and the headings over its pages, the notes to each book, the appendices, the glossary and the list of works, in 3,890 passages and paragraphs and 175,760 words, with 187 notes',
  estimatedDownloadBytes: THE_BRUCE_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['The Bruce reading', 'The Bruce search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-bruce',
    editionId: 'mackenzie-gutenberg-the-bruce',
    books: 53,
    firstBook: 'preface',
    lastBook: 'list-of-principal-works',
    units: 3890,
    words: 175_760,
    footnotes: 187,
    divisionsSha256: 'cacda46fadb1d421db294d31cdf0201479fede73046f98f81ded586ff0289d65',
    title: '',
    samples: [
      ['preface', 1, '1. MSS. AND EDITIONS.'],
      ['notes-to-book-4', 1, '10-12 off na degree ... Nothir of the ky'],
      ['list-of-principal-works', 82, 'WRIGHT, THOMAS: Political Songs of Engla'],
    ],
  },
  assets: THE_BRUCE_ASSETS,
}
