// Ammianus Marcellinus: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as AMMIANUS_ROMAN_HISTORY_ASSETS, DOWNLOAD_BYTES as AMMIANUS_ROMAN_HISTORY_DOWNLOAD_BYTES } from '../sources/ammianus-roman-history-source.mjs'
import { divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'ammianus-roman-history',
  title: 'The Roman History of Ammianus Marcellinus',
  originalTitle: 'Res Gestae',
  authors: ['Ammianus Marcellinus'],
  originalLanguage: 'lat',
  firstPublished: 391,
  editions: [{
    id: 'yonge-gutenberg-ammianus',
    resourceId: 'ammianus-roman-history',
    label: 'Yonge translation (Bohn 1862)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: AMMIANUS_ROMAN_HISTORY_ASSETS[0].id,
    assetIds: [AMMIANUS_ROMAN_HISTORY_ASSETS[0].id],
    divisionLevels: [[1, 2, 3]],
    leaveOutDivisions: ['INDEX.'],
    spinePaths: [
      'preface', 'history-of-ammianus-marcellinus', ...divisionRun('b', 14, 31),
    ],
  }],
}

export const RESOURCE = {
  id: 'ammianus-roman-history',
  shelf: { author: 'Ammianus Marcellinus', region: 'Europe', setting: 'The Roman Empire, Gaul, the Danube and Persia', startYear: 353, endYear: 378 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Roman History of Ammianus Marcellinus',
  summary: 'The surviving books of Ammianus Marcellinus, a soldier’s history of the Roman Empire under Constantius, Julian, Jovian, Valentinian and Valens, in C. D. Yonge’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/28587',
  reviewedVersion: 'eBook #28587 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #28587 as HTML, read on 2026-12-14',
  rights: 'Public domain: Ammianus Marcellinus wrote about 390 and the translator C. D. Yonge died in 1891; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Roman History of Ammianus Marcellinus, translated by C. D. Yonge (Henry G. Bohn, 1862); electronic text from Project Gutenberg.',
  scope: 'The translator’s preface and the 18 surviving books, 14 to 31, in 3,051 paragraphs and 232,344 words, with 195 notes. The index, which points at pages, is left out',
  estimatedDownloadBytes: AMMIANUS_ROMAN_HISTORY_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Ammianus Marcellinus reading', 'Ammianus Marcellinus search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'ammianus-roman-history',
    editionId: 'yonge-gutenberg-ammianus',
    books: 20,
    firstBook: 'preface',
    lastBook: 'b31',
    units: 3051,
    words: 232344,
    footnotes: 195,
    divisionsSha256: '36c7bd507e57ba35334c6cdfc36deec4b66fb26d4d1cef164f3790decb7ddd3e',
    title: 'The Roman History of Ammianus Marcellinus',
    author: 'Ammianus Marcellinus',
    translator: 'C. D. Yonge',
    samples: [
      ['preface', 1, 'Of Ammianus Marcellinus, the writer of t'],
      ['b22', 1, 'ARGUMENT.'],
      ['b31', 228, '9. Thus have I, a Greek by birth, and fo'],
    ],
  },
  assets: AMMIANUS_ROMAN_HISTORY_ASSETS,
}
