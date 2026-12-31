// An Egyptian Princess: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as AN_EGYPTIAN_PRINCESS_ASSETS,
  DOWNLOAD_BYTES as AN_EGYPTIAN_PRINCESS_DOWNLOAD_BYTES,
} from '../sources/an-egyptian-princess-source.mjs'
import { romanChapters } from './shared/gutenberg-novels.mjs'

// Two books of sixteen chapters each, preceded by four German-edition prefaces (paratext).
// Ebers's scholarly notes stand in brackets under the paragraphs they explain (or inline
// between dashes) and are lifted into unit.footnotes[].
const EGYPTIAN_PRINCESS_PREFACES = { SECOND: 'Second', FOURTH: 'Fourth', FIFTH: 'Fifth', NINTH: 'Ninth' }
const EGYPTIAN_PRINCESS_SECTIONS = [
  { pattern: /^PREFACE TO THE (SECOND|FOURTH|FIFTH|NINTH) GERMAN EDITION\.?$/u, path: (match) => `preface-to-the-${match[1].toLowerCase()}-german-edition`, title: (match) => `Preface to the ${EGYPTIAN_PRINCESS_PREFACES[match[1]]} German Edition`, paratext: true },
  { pattern: /^BOOK ([12])\.$/u, part: (match) => `b${match[1]}`, partTitle: (match) => `Book ${match[1]}` },
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u),
  // The list of sayings the maker of the ebook drew from the book is no part of it.
  { pattern: /^ETEXT EDITOR’S BOOKMARKS:$/u, skip: true },
]

export const WORK = {
  id: 'an-egyptian-princess',
  title: 'An Egyptian Princess',
  originalTitle: 'Eine ägyptische Königstochter',
  authors: ['Georg Ebers'],
  originalLanguage: 'deu',
  firstPublished: 1864,
  editions: [{
    id: 'gutenberg-an-egyptian-princess',
    resourceId: 'an-egyptian-princess',
    label: 'Project Gutenberg 5460 (Eleanor Grove’s translation)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: AN_EGYPTIAN_PRINCESS_ASSETS[0].id,
    assetIds: [AN_EGYPTIAN_PRINCESS_ASSETS[0].id],
    sections: EGYPTIAN_PRINCESS_SECTIONS,
    // Drop the ebook maker's bracketed note (under initials D.W.) before lifting Ebers's notes.
    rewrites: [
      [/\n[ \t]*\[See the parallel in the history of 2000 years later[\s\S]*?D\.W\.\][ \t]*(?=\n|$)/u, ''],
    ],
    // Standalone bracketed scholarly notes attach as footnotes to the preceding paragraph;
    // inline "--[...]--" glosses attach as footnotes to the paragraph they stand in.
    bracketedNotes: [
      'standalone-brackets',
      { opens: /(?:--|—)\[/u, closes: /\](?:--|—)?/u },
    ],
    // The book's title above the first book, and the ebook maker's note if encountered directly.
    leaveOut: /^(?:AN EGYPTIAN PRINCESS\.|By Georg Ebers|\[See the parallel in the history of 2000 years later .+ D\.W\.\])$/u,
    verseIndent: 5,
    spinePaths: [
      'preface-to-the-second-german-edition', 'preface-to-the-fourth-german-edition', 'preface-to-the-fifth-german-edition',
      'preface-to-the-ninth-german-edition', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6', 'b1/c7', 'b1/c8', 'b1/c9', 'b1/c10', 'b1/c11', 'b1/c12',
      'b1/c13', 'b1/c14', 'b1/c15', 'b1/c16', 'b2/c1', 'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8', 'b2/c9', 'b2/c10', 'b2/c11',
      'b2/c12', 'b2/c13', 'b2/c14', 'b2/c15', 'b2/c16',
    ],
  }],
}

export const RESOURCE = {
  id: 'an-egyptian-princess',
  shelf: { author: 'Georg Ebers', region: 'Africa', setting: 'Egypt and Persia', startYear: -527, endYear: -524 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'An Egyptian Princess',
  summary: 'Georg Ebers’s novel of Nitetis, sent from the court of Amasis of Egypt to Cambyses of Persia, in Eleanor Grove’s English translation, with the author’s prefaces and notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/5460',
  reviewedVersion: 'eBook #5460 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #5460 as plain text, read on 2026-12-14',
  rights: 'Public domain: Georg Ebers died in 1898 and the translator Eleanor Grove in 1905; the Project Gutenberg license applies to the ebook file.',
  attribution: 'An Egyptian Princess by Georg Ebers, translated from the German by Eleanor Grove; electronic text from Project Gutenberg.',
  scope: 'Four prefaces and 32 chapters in two books, in 2,980 paragraphs (175,505 words) with 165 author’s notes',
  estimatedDownloadBytes: AN_EGYPTIAN_PRINCESS_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['An Egyptian Princess reading', 'An Egyptian Princess search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'an-egyptian-princess',
    editionId: 'gutenberg-an-egyptian-princess',
    books: 36,
    firstBook: 'preface-to-the-second-german-edition',
    lastBook: 'b2/c16',
    units: 2980,
    words: 175_505,
    footnotes: 165,
    divisionsSha256: '2c53dbb08777d237658b338e5457565f2cf54a44b683d5a6c72cee59fa60e0eb',
    title: 'An Egyptian Princess, Complete',
    author: 'Georg Ebers',
    translator: '',
    samples: [
      ['preface-to-the-second-german-edition', 1, 'Aut prodesse volunt ant delectare poetae'],
      ['b1/c15', 1, 'During these events Nitetis had been sit'],
      ['b2/c16', 58, 'King.'],
    ],
  },
  assets: AN_EGYPTIAN_PRINCESS_ASSETS,
}
