// The Last Days of Pompeii: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as LAST_DAYS_OF_POMPEII_ASSETS,
  DOWNLOAD_BYTES as LAST_DAYS_OF_POMPEII_DOWNLOAD_BYTES,
} from '../sources/last-days-of-pompeii-source.mjs'
import { capitalsAsTitle, romanChapters } from './shared/gutenberg-novels.mjs'

// Five books, each numbering its own chapters; every chapter is named in capitals under its number.
const POMPEII_BOOKS = ['FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH']
const POMPEII_SECTIONS = [
  { pattern: /^BOOK THE (FIRST|SECOND|THIRD|FOURTH|FIFTH)$/u, part: (match) => `b${POMPEII_BOOKS.indexOf(match[1]) + 1}`, partTitle: (match) => `Book the ${capitalsAsTitle(match[1])}` },
  romanChapters(/^Chapter ([IVXLC]+)\.?$/u, { titled: capitalsAsTitle, wraps: true }),
  { pattern: /^Chapter The Last$/u, path: (_match, part) => `${part}/chapter-the-last`, title: 'Chapter the Last', titled: capitalsAsTitle, wraps: true },
]

export const WORK = {
  id: 'last-days-of-pompeii',
  title: 'The Last Days of Pompeii',
  authors: ['Edward Bulwer-Lytton'],
  originalLanguage: 'eng',
  firstPublished: 1834,
  editions: [{
    id: 'gutenberg-last-days-of-pompeii',
    resourceId: 'last-days-of-pompeii',
    label: 'Project Gutenberg 1565',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: LAST_DAYS_OF_POMPEII_ASSETS[0].id,
    assetIds: [LAST_DAYS_OF_POMPEII_ASSETS[0].id],
    sections: POMPEII_SECTIONS,
    verseIndent: 5,
    spinePaths: [
      'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6', 'b1/c7', 'b1/c8', 'b2/c1', 'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8',
      'b2/c9', 'b3/c1', 'b3/c2', 'b3/c3', 'b3/c4', 'b3/c5', 'b3/c6', 'b3/c7', 'b3/c8', 'b3/c9', 'b3/c10', 'b3/c11', 'b4/c1', 'b4/c2', 'b4/c3', 'b4/c4',
      'b4/c5', 'b4/c6', 'b4/c7', 'b4/c8', 'b4/c9', 'b4/c10', 'b4/c11', 'b4/c12', 'b4/c13', 'b4/c14', 'b4/c15', 'b4/c16', 'b4/c17', 'b5/c1', 'b5/c2',
      'b5/c3', 'b5/c4', 'b5/c5', 'b5/c6', 'b5/c7', 'b5/c8', 'b5/c9', 'b5/c10', 'b5/chapter-the-last',
    ],
  }],
}

export const RESOURCE = {
  id: 'last-days-of-pompeii',
  shelf: { author: 'Edward Bulwer-Lytton', region: 'Europe', setting: 'Pompeii, Italy', startYear: 79, endYear: 79 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Last Days of Pompeii',
  summary: 'Edward Bulwer-Lytton’s novel of Pompeii in its last days, to the eruption of Vesuvius in AD 79.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1565',
  reviewedVersion: 'eBook #1565 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #1565 as plain text, read on 2026-12-14',
  rights: 'Public domain: Edward Bulwer-Lytton died in 1873; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Last Days of Pompeii by Edward Bulwer-Lytton; electronic text from Project Gutenberg.',
  scope: '56 chapters in five books in 2,930 paragraphs and 148,395 words',
  estimatedDownloadBytes: LAST_DAYS_OF_POMPEII_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Last Days of Pompeii reading', 'The Last Days of Pompeii search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'last-days-of-pompeii',
    editionId: 'gutenberg-last-days-of-pompeii',
    books: 56,
    firstBook: 'b1/c1',
    lastBook: 'b5/chapter-the-last',
    units: 2930,
    words: 148_395,
    footnotes: 0,
    divisionsSha256: 'c9e4dc97d230b53aa049467ef6fbe6e2e9df58151101aa1821f3a51487895c2c',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['b1/c1', 1, '\'HO, Diomed, well met! Do you sup with G'],
      ['b4/c1', 1, 'WHOEVER regards the early history of Chr'],
      ['b5/chapter-the-last', 9, 'Viewing the various witnesses of a socia'],
    ],
  },
  assets: LAST_DAYS_OF_POMPEII_ASSETS,
}
