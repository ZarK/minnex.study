// The Wallace: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as THE_WALLACE_ASSETS, DOWNLOAD_BYTES as THE_WALLACE_DOWNLOAD_BYTES } from '../sources/the-wallace-source.mjs'
import { readableHeading } from './shared/headings.mjs'
import { headingPath } from './shared/printed-headings.mjs'

// Jamieson's edition: the poem's books are numbered in Scots words ("BUKE FEYRD."), and his notes
// follow book by book.
const WALLACE_SECTIONS = [
  { pattern: /^PRELIMINARY REMARKS,$/u, asPrinted: true, path: () => 'preliminary-remarks', title: 'Preliminary Remarks' },
  { pattern: /^ARGUMENTS$/u, asPrinted: true, path: () => 'arguments', title: 'Arguments of the Different Books' },
  { pattern: /^BUKE [A-Z]+\.$/u, asPrinted: true, path: (_match, _part, count) => `b${count}`, title: (match) => readableHeading(match[0]), lines: true },
  { pattern: /^NOTES ON WALLACE\.$/u, asPrinted: true, part: 'notes', partTitle: 'Notes on Wallace' },
  { pattern: /^NOTES (?:ON|TO) THE [A-Z]+ BOOK\.$/u, asPrinted: true, path: (_match, part, count) => `${part}/b${count}`, title: (match) => readableHeading(match[0]) },
  { pattern: /^(ADDRESS TO CARTLANE CRAIGS|ADDITIONAL NOTE TO BOOK (?:FIFTH|SIXTH|NINTH)|EXPLANATION OF THE VIGNETTE IN THE TITLE-PAGE OF THIS VOLUME)\.$/u, asPrinted: true, path: (match) => headingPath(match[1]), title: (match) => readableHeading(match[1]) },
  // "A / GLOSSARY / TO / THE BRUCE AND WALLACE." is the glossary's title, set over four lines; the
  // printer's line and the publisher's list of other books follow its last word.
  { pattern: /^A$/u, asPrinted: true, before: /^GLOSSARY$/u, skip: true },
  { pattern: /^_THE BRUCE_ AND _WALLACE_\.$/u, asPrinted: true, path: () => 'glossary', title: 'A Glossary to The Bruce and Wallace', lines: false },
  { pattern: /^Printed by Robert Anderson, 22 Ann Street, Glasgow\.$/u, asPrinted: true, skip: true },
]

export const WORK = {
  id: 'the-wallace',
  title: 'The Wallace',
  originalTitle: 'The Actis and Deidis of the Illuster and Vailzeand Campioun Schir William Wallace',
  authors: ['Blind Hary'],
  originalLanguage: 'sco',
  firstPublished: 1477,
  editions: [{
    id: 'jamieson-gutenberg-the-wallace',
    resourceId: 'the-wallace',
    label: 'Jamieson edition of the Middle Scots text (Project Gutenberg)',
    language: 'sco',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: WALLACE_SECTIONS,
    leaveOut: /^(?:WALLACE\.|\[Illustration.*)$/u,
    verseIndent: 2,
    spinePaths: [
      'preliminary-remarks', 'arguments', 'b1', 'b2', 'b3', 'b4',
      'b5', 'b6', 'b7', 'b8', 'b9', 'b10',
      'b11', 'notes/b1', 'notes/b2', 'notes/b3', 'notes/b4', 'notes/b5',
      'notes/b6', 'notes/b7', 'notes/b8', 'notes/b9', 'notes/b10', 'notes/b11',
      'address-to-cartlane-craigs', 'additional-note-to-book-fifth', 'additional-note-to-book-sixth', 'additional-note-to-book-ninth', 'explanation-of-the-vignette-in-the-title-page-of-this-volume',
      'glossary',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-wallace',
  shelf: { author: 'Blind Hary', region: 'Europe', setting: 'Scotland, England and France', startYear: 1286, endYear: 1305 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'sco',
  languageName: 'Scots',
  title: 'The Wallace',
  summary: 'Blind Hary’s poem of the deeds of Sir William Wallace, written about 1477, in the Scots of its manuscript of 1488; John Jamieson’s edition of 1820 with his remarks and notes and his glossary to The Bruce and Wallace.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/49580',
  reviewedVersion: 'eBook #49580 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #49580 as plain text, read on 2026-12-14',
  rights: 'Public domain: Blind Hary died about 1492 and the editor John Jamieson in 1838; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Wallace by Blind Hary (Henry the Minstrel), edited by John Jamieson (1820); electronic text from Project Gutenberg.',
  scope: 'Jamieson’s preliminary remarks, the arguments, the poem’s books with the line count the edition prints beside them, his notes book by book, the pieces after them and his glossary to The Bruce and Wallace, in 2,514 passages and paragraphs and 132,302 words',
  estimatedDownloadBytes: THE_WALLACE_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Wallace reading', 'The Wallace search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-wallace',
    editionId: 'jamieson-gutenberg-the-wallace',
    books: 30,
    firstBook: 'preliminary-remarks',
    lastBook: 'glossary',
    units: 2514,
    words: 132_302,
    footnotes: 0,
    divisionsSha256: 'df4c6be10e2e4823db5c788fec21e8e96846e8b4456a30e156f64d321c5e7d07',
    title: '',
    samples: [
      ['preliminary-remarks', 1, 'CHIEFLY REGARDING'],
      ['notes/b3', 1, 'And fra the tyme that he of presoune fou'],
      ['glossary', 1844, 'Yumenry, armed peasantry.'],
    ],
  },
  assets: THE_WALLACE_ASSETS,
}
