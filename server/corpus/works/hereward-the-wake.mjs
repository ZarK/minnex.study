// Hereward the Wake: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as HEREWARD_THE_WAKE_ASSETS,
  DOWNLOAD_BYTES as HEREWARD_THE_WAKE_DOWNLOAD_BYTES,
} from '../sources/hereward-the-wake-source.mjs'
import { ITALIC_MARKS, capitalsAsTitle, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// The prelude and 43 chapters, each named in capitals under its number. The author's footnotes
// stand in the running text in brackets.
const HEREWARD_SECTIONS = [
  { pattern: /^CONTENTS\.$/u, skip: true },
  standsAlone(/^PRELUDE\.$/u, 'prelude', 'Prelude'),
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u, { titled: capitalsAsTitle, wraps: true }),
]

export const WORK = {
  id: 'hereward-the-wake',
  title: 'Hereward the Wake',
  authors: ['Charles Kingsley'],
  originalLanguage: 'eng',
  firstPublished: 1866,
  editions: [{
    id: 'gutenberg-hereward-the-wake',
    resourceId: 'hereward-the-wake',
    label: 'Project Gutenberg 7815',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: HEREWARD_THE_WAKE_ASSETS[0].id,
    assetIds: [HEREWARD_THE_WAKE_ASSETS[0].id],
    sections: HEREWARD_SECTIONS,
    // The book's title above the prelude, and the scribe's word that ends the book.
    leaveOut: /^(?:HEREWARD, THE LAST OF THE ENGLISH\.|EXPLICIT\.)$/u,
    verseIndent: 3,
    notesOverParagraphs: true,
    characters: [[/\[Footnote: /gu, '[Note: '], ...ITALIC_MARKS],
    spinePaths: [
      'prelude', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21',
      'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42',
      'c43',
    ],
  }],
}

export const RESOURCE = {
  id: 'hereward-the-wake',
  shelf: { author: 'Charles Kingsley', region: 'Europe', setting: 'The Fens, England, and Flanders', startYear: 1050, endYear: 1072 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Hereward, the Last of the English',
  summary: 'Charles Kingsley’s novel of Hereward, the outlaw of the Fens who held the Isle of Ely against William the Conqueror, under the title this edition prints: Hereward, the Last of the English.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7815',
  reviewedVersion: 'eBook #7815 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #7815 as plain text, read on 2026-12-14',
  rights: 'Public domain: Charles Kingsley died in 1875; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Hereward, the Last of the English by Charles Kingsley; electronic text from Project Gutenberg.',
  scope: 'The prelude and 43 chapters, with the author’s 45 footnotes in 4,236 paragraphs and 163,105 words, with 45 notes',
  estimatedDownloadBytes: HEREWARD_THE_WAKE_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Hereward, the Last of the English reading', 'Hereward, the Last of the English search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'hereward-the-wake',
    editionId: 'gutenberg-hereward-the-wake',
    books: 44,
    firstBook: 'prelude',
    lastBook: 'c43',
    units: 4236,
    words: 163_105,
    footnotes: 45,
    divisionsSha256: 'aa1efd513c904d5789ba2768d25208a40dcfddb559c55e35f1be7df821babf7e',
    title: 'Hereward, The Last of the English',
    author: 'Charles Kingsley',
    translator: '',
    samples: [
      ['prelude', 1, 'The heroic deeds of Highlanders, both in'],
      ['c22', 1, 'So Hereward fought the Viscount of Pinkn'],
      ['c43', 27, '“Not so. We will write,—‘Here lies the l'],
    ],
  },
  assets: HEREWARD_THE_WAKE_ASSETS,
}
