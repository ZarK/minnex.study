// Uarda: A Romance of Ancient Egypt: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as UARDA_ASSETS,
  DOWNLOAD_BYTES as UARDA_DOWNLOAD_BYTES,
} from '../sources/uarda-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { standsAlone } from './shared/gutenberg-novels.mjs'

// The author's notes stand in brackets under the paragraphs they explain, and are kept there.
// The first chapter is numbered "1.", the rest in Roman numerals.
const UARDA_SECTIONS = [
  standsAlone(/^DEDICATION\.$/u, 'dedication', 'Dedication'),
  standsAlone(/^PREFACE\.$/u, 'preface', 'Preface'),
  standsAlone(/^PREFACE TO THE FIFTH GERMAN EDITION\.$/u, 'preface-to-the-fifth-german-edition', 'Preface to the Fifth German Edition'),
  { pattern: /^CHAPTER (1|[IVXLC]+)\.?$/u, path: (match) => `c${match[1] === '1' ? 1 : romanNumeralValue(match[1])}` },
  // The list of sayings the maker of the ebook drew from the book is no part of it.
  { pattern: /^ETEXT EDITOR’S BOOKMARKS:$/u, skip: true },
]

export const WORK = {
  id: 'uarda',
  title: 'Uarda: A Romance of Ancient Egypt',
  originalTitle: 'Uarda',
  authors: ['Georg Ebers'],
  originalLanguage: 'deu',
  firstPublished: 1877,
  editions: [{
    id: 'gutenberg-uarda',
    resourceId: 'uarda',
    label: 'Project Gutenberg 5449 (Clara Bell’s translation)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: UARDA_ASSETS[0].id,
    assetIds: [UARDA_ASSETS[0].id],
    sections: UARDA_SECTIONS,
    // The book's title above the first chapter.
    leaveOut: /^U A R D A\.$/u,
    verseIndent: 5,
    // A query the maker of the ebook set in the text under his initials, and the end mark the file
    // runs on to the last paragraph.
    characters: [[/\(her\? D\.W\.\) /gu, ''], [/ THE END\.$/u, '']],
    spinePaths: [
      'dedication', 'preface', 'preface-to-the-fifth-german-edition', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13',
      'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34',
      'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42', 'c43', 'c44', 'c45', 'c46', 'c47',
    ],
  }],
}

export const RESOURCE = {
  id: 'uarda',
  shelf: { author: 'Georg Ebers', region: 'Africa', setting: 'Thebes, Egypt', startYear: -1279, endYear: -1279 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Uarda: A Romance of Ancient Egypt',
  summary: 'Georg Ebers’s novel of Thebes under Rameses II, in Clara Bell’s English translation, with the author’s dedication, prefaces and notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/5449',
  reviewedVersion: 'eBook #5449 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #5449 as plain text, read on 2026-12-14',
  rights: 'Public domain: Georg Ebers died in 1898 and the translator Clara Bell in 1927; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Uarda by Georg Ebers, translated from the German by Clara Bell; electronic text from Project Gutenberg.',
  scope: 'The dedication, two prefaces and 47 chapters, with the author’s notes in brackets under the paragraphs they explain in 3,977 paragraphs and 184,222 words',
  estimatedDownloadBytes: UARDA_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Uarda: A Romance of Ancient Egypt reading', 'Uarda: A Romance of Ancient Egypt search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'uarda',
    editionId: 'gutenberg-uarda',
    books: 50,
    firstBook: 'dedication',
    lastBook: 'c47',
    units: 3977,
    words: 184_222,
    footnotes: 0,
    divisionsSha256: '8aab5fddb3a54e5e1bb0bcf9c729bd000d78b5d0dedab72f44e56a2fd0dfeeee',
    title: 'Uarda, Complete',
    author: 'Georg Ebers',
    translator: '',
    samples: [
      ['dedication', 1, 'Thou knowest well from what this book ar'],
      ['c23', 1, 'The news of the end of the sacred ram of'],
      ['c47', 18, 'A year after the burning of the pavilion'],
    ],
  },
  assets: UARDA_ASSETS,
}
