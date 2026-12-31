// The Fall of Troy: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as QUINTUS_FALL_OF_TROY_ASSETS, DOWNLOAD_BYTES as QUINTUS_FALL_OF_TROY_DOWNLOAD_BYTES } from '../sources/quintus-fall-of-troy-source.mjs'
import { divisionRun, romanNumber } from './shared/classical.mjs'

const FALL_OF_TROY_SECTIONS = [
  { pattern: /^INTRODUCTION$/u, path: () => 'introduction', title: 'Introduction' },
  { pattern: /^BOOK ([IVX]+)[:.]?$/u, path: (match) => `b${romanNumber(match[1])}`, titled: true, wraps: true },
]

export const WORK = {
  id: 'quintus-fall-of-troy',
  title: 'The Fall of Troy',
  originalTitle: 'Τὰ μεθ᾽ Ὅμηρον',
  authors: ['Quintus Smyrnaeus'],
  originalLanguage: 'grc',
  firstPublished: 350,
  editions: [{
    id: 'way-gutenberg-fall-of-troy',
    resourceId: 'quintus-fall-of-troy',
    label: 'Way translation (Loeb 1913)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: QUINTUS_FALL_OF_TROY_ASSETS[0].id,
    assetIds: [QUINTUS_FALL_OF_TROY_ASSETS[0].id],
    sections: FALL_OF_TROY_SECTIONS,
    // The poem's lines are set in from the margin; the introduction's prose is not.
    verseIndent: 2,
    spinePaths: [
      'introduction', ...divisionRun('b', 1, 14),
    ],
  }],
}

export const RESOURCE = {
  id: 'quintus-fall-of-troy',
  shelf: { author: 'Quintus Smyrnaeus', region: 'Asia', setting: 'Troy, the Troad and the Aegean', startYear: -1184, endYear: -1184 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Fall of Troy',
  summary: 'The epic that carries the tale of Troy on from where the Iliad ends: the deaths of Penthesileia, Memnon and Achilles, the wooden horse and the sack of the city, in A. S. Way’s verse translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/658',
  reviewedVersion: 'eBook #658, file 658.txt, read on 2026-12-14',
  publishedVersion: 'eBook #658, file 658.txt, read on 2026-12-14',
  rights: 'Public domain: Quintus Smyrnaeus wrote in the third or fourth century and the translator A. S. Way died in 1930; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Fall of Troy by Quintus Smyrnaeus, translated by Arthur S. Way (William Heinemann, 1913); electronic text from Project Gutenberg.',
  scope: 'The introduction and all 14 books in 486 verse paragraphs and 78,561 words',
  estimatedDownloadBytes: QUINTUS_FALL_OF_TROY_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['The Fall of Troy reading', 'The Fall of Troy search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'quintus-fall-of-troy',
    editionId: 'way-gutenberg-fall-of-troy',
    books: 15,
    firstBook: 'introduction',
    lastBook: 'b14',
    units: 486,
    words: 78561,
    footnotes: 0,
    divisionsSha256: 'e47232061bc8a2680a92f2c1fadce103d0975941889cc4dd7b5237e9567d9460',
    title: 'The Fall of Troy',
    author: 'Smyrnaeus Quintus',
    translator: 'Arthur Sanders Way',
    samples: [
      ['introduction', 1, 'Homer\'s "Iliad" begins towards the close'],
      ['b7', 1, 'When heaven hid his stars, and Dawn awok'],
      ['b14', 38, 'But Earth-shaker\'s jealousy now\nBurned a'],
    ],
  },
  assets: QUINTUS_FALL_OF_TROY_ASSETS,
}
