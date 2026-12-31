// On the Field of Glory: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as ON_THE_FIELD_OF_GLORY_ASSETS, DOWNLOAD_BYTES as ON_THE_FIELD_OF_GLORY_DOWNLOAD_BYTES } from '../sources/on-the-field-of-glory-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { chapterRange } from './shared/headings.mjs'

// The headings of this printing, centred on their lines; its notes stand together after the last chapter.
const ON_THE_FIELD_OF_GLORY_SECTIONS = [
  { pattern: /^INTRODUCTORY$/u, path: () => 'introductory', title: 'Introductory' },
  { pattern: /^CHAPTER ([IVXLC]+)$/u, path: (match) => `c${romanNumeralValue(match[1])}` },
  { pattern: /^FOOTNOTES:$/u, notes: true },
  // The publisher's list of the author's other books follows the notes.
  { pattern: /^_THE ZAGLOBA ROMANCES_$/u, endsNotes: true },
]

export const WORK = {
  id: 'on-the-field-of-glory',
  title: 'On the Field of Glory',
  originalTitle: 'Na polu chwały',
  authors: ['Henryk Sienkiewicz'],
  originalLanguage: 'pol',
  firstPublished: 1906,
  editions: [{
    id: 'curtin-on-the-field-of-glory',
    resourceId: 'on-the-field-of-glory',
    label: 'Curtin translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: ON_THE_FIELD_OF_GLORY_ASSETS[0].id,
    assetIds: [ON_THE_FIELD_OF_GLORY_ASSETS[0].id],
    encoding: 'latin1',
    sections: ON_THE_FIELD_OF_GLORY_SECTIONS,
    // The book's title, set again above the first chapter.
    leaveOut: /^ON THE FIELD OF GLORY$/u,
    characters: [[/\[oe\]/gu, 'œ']],
    // Songs and letters are set in from the margin.
    verseIndent: 10,
    spinePaths: ['introductory', ...chapterRange(28)],
  }],
}

export const RESOURCE = {
  id: 'on-the-field-of-glory',
  shelf: { author: 'Henryk Sienkiewicz', region: 'Europe', setting: 'Poland on the eve of the relief of Vienna', startYear: 1682, endYear: 1683 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'On the Field of Glory',
  summary: 'Henryk Sienkiewicz’s last historical novel, set among the Polish gentry in the winter and spring before King John Sobieski’s march to Vienna. In Jeremiah Curtin’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37406',
  reviewedVersion: 'eBook #37406 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #37406 as plain text, read on 2026-12-14',
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and Jeremiah Curtin in 1906, so the text is free in the United States and Norway; the Project Gutenberg license applies to the ebook file.',
  attribution: 'On the Field of Glory by Henryk Sienkiewicz, translated by Jeremiah Curtin (1906); electronic text from Project Gutenberg.',
  scope: 'Curtin’s introductory and 28 chapters in 2,592 paragraphs and 96,545 words, with 8 notes',
  estimatedDownloadBytes: ON_THE_FIELD_OF_GLORY_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['On the Field of Glory reading', 'On the Field of Glory search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'on-the-field-of-glory',
    editionId: 'curtin-on-the-field-of-glory',
    books: 29,
    firstBook: 'introductory',
    lastBook: 'c28',
    units: 2592,
    words: 96_545,
    footnotes: 8,
    divisionsSha256: '27ac9a3fc6e47e8046dc1db305f7068e97922a6827a1d8ad5edc5634b1dcf351',
    title: 'On the Field of Glory',
    author: 'Henryk Sienkiewicz',
    translator: 'Jeremiah Curtin',
    samples: [
      ['introductory', 1, 'The book before us gives pictures of Pol'],
      ['c14', 1, 'Martsian had determined indeed to tell P'],
      ['c28', 19, '"For thee, O dear country,\nFor you, O wh'],
    ],
  },
  assets: ON_THE_FIELD_OF_GLORY_ASSETS,
}
