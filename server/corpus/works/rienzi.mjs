// Rienzi, the Last of the Roman Tribunes: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as RIENZI_ASSETS,
  DOWNLOAD_BYTES as RIENZI_DOWNLOAD_BYTES,
} from '../sources/rienzi-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ITALIC_MARKS, capitalsAsTitle, standsAlone } from './shared/gutenberg-novels.mjs'

// Ten books, each opening with a motto and numbering its own chapters ("Chapter 3.II.").
const RIENZI_NUMBER = (printed) => (printed === '1' ? 1 : romanNumeralValue(printed))
const RIENZI_DASHES = (title) => title.replace(/--/gu, '—')
const RIENZI_SECTIONS = [
  standsAlone(/^Dedication of Rienzi\.$/u, 'dedication', 'Dedication of Rienzi'),
  standsAlone(/^Dedication,$/u, 'dedication-of-1840', 'Dedication', { titled: (printed) => printed.replace(/\.$/u, '') }),
  standsAlone(/^Preface$/u, 'preface', 'Preface to the First Edition of Rienzi'),
  standsAlone(/^Preface to the Present Edition, 1848\.$/u, 'preface-of-1848', 'Preface to the Present Edition, 1848'),
  { pattern: /^BOOK ([IVXLC]+)\. (?:-- )?(.+?)\.?$/u, part: (match) => `b${romanNumeralValue(match[1])}`, partTitle: (match) => `Book ${match[1]}: ${capitalsAsTitle(match[2])}`, opening: true },
  // The first chapter of the sixth book is numbered "6.1.".
  { pattern: /^Chapter \d+\.([IVXLC]+|1)\. (.+)$/u, path: (match, part) => `${part}/c${RIENZI_NUMBER(match[1])}`, title: (match) => `Chapter ${RIENZI_NUMBER(match[1])}: ${match[2]}`, wraps: true, finishTitle: RIENZI_DASHES },
  { pattern: /^Chapter The Last\. (.+)$/u, path: (_match, part) => `${part}/chapter-the-last`, title: (match) => `Chapter the Last: ${match[1]}`, wraps: true, finishTitle: RIENZI_DASHES },
  { pattern: /^Appendix (I|II)\. (.+)$/u, path: (match) => `appendix-${match[1].length}`, title: (match) => `Appendix ${match[1]}: ${match[2]}`, wraps: true, finishTitle: (title) => RIENZI_DASHES(title).replace(/,$/u, '') },
]

export const WORK = {
  id: 'rienzi',
  title: 'Rienzi, the Last of the Roman Tribunes',
  authors: ['Edward Bulwer-Lytton'],
  originalLanguage: 'eng',
  firstPublished: 1835,
  editions: [{
    id: 'gutenberg-rienzi',
    resourceId: 'rienzi',
    label: 'Project Gutenberg 1396',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: RIENZI_ASSETS[0].id,
    assetIds: [RIENZI_ASSETS[0].id],
    sections: RIENZI_SECTIONS,
    // The rest of the first preface's heading, which the file sets on lines of their own.
    leaveOut: /^(?:to|The First Edition of Rienzi\.)$/u,
    verseIndent: 5,
    characters: ITALIC_MARKS,
    spinePaths: [
      'dedication', 'dedication-of-1840', 'preface', 'preface-of-1848', 'b1/opening', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6', 'b1/c7',
      'b1/c8', 'b1/c9', 'b1/c10', 'b1/c11', 'b1/c12', 'b2/opening', 'b2/c1', 'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8', 'b3/opening',
      'b3/c1', 'b3/c2', 'b3/c3', 'b4/opening', 'b4/c1', 'b4/c2', 'b4/c3', 'b4/c4', 'b4/c5', 'b4/c6', 'b4/c7', 'b5/opening', 'b5/c1', 'b5/c2', 'b5/c3',
      'b5/c4', 'b5/c5', 'b5/c6', 'b5/c7', 'b6/opening', 'b6/c1', 'b6/c2', 'b6/c3', 'b6/c4', 'b6/c5', 'b7/opening', 'b7/c1', 'b7/c2', 'b7/c3', 'b7/c4',
      'b7/c5', 'b7/c6', 'b7/c7', 'b7/c8', 'b7/c9', 'b8/opening', 'b8/c1', 'b8/c2', 'b8/c3', 'b9/opening', 'b9/c1', 'b9/c2', 'b9/c3', 'b9/c4', 'b9/c5',
      'b9/c6', 'b10/opening', 'b10/c1', 'b10/c2', 'b10/c3', 'b10/c4', 'b10/c5', 'b10/c6', 'b10/c7', 'b10/c8', 'b10/chapter-the-last', 'appendix-1',
      'appendix-2',
    ],
  }],
}

export const RESOURCE = {
  id: 'rienzi',
  shelf: { author: 'Edward Bulwer-Lytton', region: 'Europe', setting: 'Rome, Italy', startYear: 1347, endYear: 1354 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Rienzi, the Last of the Roman Tribunes',
  summary: 'Edward Bulwer-Lytton’s novel of Cola di Rienzi, tribune of Rome, from his rise in 1347 to his death in 1354, with the author’s prefaces and appendices.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1396',
  reviewedVersion: 'eBook #1396 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #1396 as plain text, read on 2026-12-14',
  rights: 'Public domain: Edward Bulwer-Lytton died in 1873; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Rienzi, the Last of the Roman Tribunes by Edward Bulwer-Lytton; electronic text from Project Gutenberg.',
  scope: 'The two dedications, the two prefaces, 69 chapters in ten books, each book with its motto, and the two appendices in 2,988 paragraphs and 179,933 words',
  estimatedDownloadBytes: RIENZI_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Rienzi, the Last of the Roman Tribunes reading', 'Rienzi, the Last of the Roman Tribunes search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'rienzi',
    editionId: 'gutenberg-rienzi',
    books: 85,
    firstBook: 'dedication',
    lastBook: 'appendix-2',
    units: 2988,
    words: 179_933,
    footnotes: 0,
    divisionsSha256: 'c8a152390d76a3e6f77a4ae27072990e663c8ef3c17420e9a6614dbc8b58b554',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['dedication', 1, 'To Alessandro Manzoni, as to the Genius '],
      ['b5/c4', 1, 'The rapid and busy march of state events'],
      ['appendix-2', 18, 'I must be pardoned for this criticism, w'],
    ],
  },
  assets: RIENZI_ASSETS,
}
