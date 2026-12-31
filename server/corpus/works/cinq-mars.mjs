// Cinq-Mars: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as CINQ_MARS_ASSETS,
  DOWNLOAD_BYTES as CINQ_MARS_DOWNLOAD_BYTES,
} from '../sources/cinq-mars-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ITALIC_MARKS, capitalsAsTitle, standsAlone } from './shared/gutenberg-novels.mjs'

// Twenty-six chapters numbered through, in the six books the file divides them into.
const CINQ_MARS_SECTIONS = [
  standsAlone(/^ALFRED DE VIGNY$/u, 'alfred-de-vigny', 'Alfred de Vigny'),
  standsAlone(/^PREFACE$/u, 'preface', 'Preface'),
  standsAlone(/^TRUTH IN ART$/u, 'truth-in-art', 'Truth in Art'),
  { pattern: /^BOOK ([1-6])\.?$/u, part: (match) => `b${match[1]}`, partTitle: (match) => `Book ${match[1]}` },
  { pattern: /^CHAPTER ([IVXLC]+)\. (.+)$/u, path: (match, part) => `${part}/c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${romanNumeralValue(match[1])}: ${capitalsAsTitle(match[2])}` },
  // The list of sayings the maker of the ebook drew from the book is no part of it.
  { pattern: /^ETEXT EDITOR’S BOOKMARKS:$/u, skip: true },
]

export const WORK = {
  id: 'cinq-mars',
  title: 'Cinq-Mars',
  originalTitle: 'Cinq-Mars, ou une conjuration sous Louis XIII',
  authors: ['Alfred de Vigny'],
  originalLanguage: 'fra',
  firstPublished: 1826,
  editions: [{
    id: 'gutenberg-cinq-mars',
    resourceId: 'cinq-mars',
    label: 'Project Gutenberg 3953 (an unsigned English translation)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: CINQ_MARS_ASSETS[0].id,
    assetIds: [CINQ_MARS_ASSETS[0].id],
    sections: CINQ_MARS_SECTIONS,
    // The book's title above the first book, and a note the maker of the ebook added under his initials.
    leaveOut: /^(?:CINQ-MARS|\[Torture \[‘Question’\) was regulated .+ D\.W\.\])$/u,
    verseIndent: 5,
    characters: ITALIC_MARKS,
    spinePaths: [
      'alfred-de-vigny', 'preface', 'truth-in-art', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8', 'b3/c9', 'b3/c10', 'b3/c11',
      'b3/c12', 'b3/c13', 'b4/c14', 'b4/c15', 'b4/c16', 'b4/c17', 'b5/c18', 'b5/c19', 'b5/c20', 'b5/c21', 'b6/c22', 'b6/c23', 'b6/c24', 'b6/c25', 'b6/c26',
    ],
  }],
}

export const RESOURCE = {
  id: 'cinq-mars',
  shelf: { author: 'Alfred de Vigny', region: 'Europe', setting: 'France', startYear: 1639, endYear: 1642 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Cinq-Mars',
  summary: 'Alfred de Vigny’s novel of the conspiracy of Cinq-Mars against Richelieu under Louis XIII, in an unsigned English translation, with the notices by Charles de Mazade and Gaston Boissier and the author’s essay on truth in art.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/3953',
  reviewedVersion: 'eBook #3953 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #3953 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alfred de Vigny died in 1863, Charles de Mazade in 1893 and Gaston Boissier in 1908; the translation names no translator and was published more than seventy years ago and before 1931. The Project Gutenberg license applies to the ebook file.',
  attribution: 'Cinq-Mars by Alfred de Vigny, in an unsigned English translation with notices by Charles de Mazade and Gaston Boissier; electronic text from Project Gutenberg.',
  scope: 'The notices by Charles de Mazade and Gaston Boissier, the author’s essay on truth in art and 26 chapters in six books in 2,621 paragraphs and 133,380 words',
  estimatedDownloadBytes: CINQ_MARS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Cinq-Mars reading', 'Cinq-Mars search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'cinq-mars',
    editionId: 'gutenberg-cinq-mars',
    books: 29,
    firstBook: 'alfred-de-vigny',
    lastBook: 'b6/c26',
    units: 2621,
    words: 133_380,
    footnotes: 0,
    divisionsSha256: 'f2727e40fae567fd0afc6c8464917d34353eaabb7b9d3ef2d9deaac550444124',
    title: 'Cinq-Mars, Complete',
    author: 'Alfred de Vigny',
    translator: '',
    samples: [
      ['alfred-de-vigny', 1, 'The reputation of Alfred de Vigny has en'],
      ['b3/c12', 1, 'O coward conscience, how dost thou affli'],
      ['b6/c26', 77, '“These are the secrets of the future,” s'],
    ],
  },
  assets: CINQ_MARS_ASSETS,
}
