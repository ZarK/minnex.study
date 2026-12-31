// El Filibusterismo: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { DOWNLOAD_BYTES as REIGN_OF_GREED_DOWNLOAD_BYTES, ASSETS as REIGN_OF_GREED_ASSETS } from '../sources/reign-of-greed-source.mjs'
import { chapterRange, readableHeading } from './shared/headings.mjs'

const REIGN_OF_GREED_SECTIONS = [
  { pattern: /^TRANSLATOR’S INTRODUCTION$/u, path: () => 'translators-introduction', title: 'Translator’s Introduction' },
  { pattern: /^CONTENTS$/u, skip: true },
  { pattern: /^CHAPTER ([IVXLC]+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, titled: readableHeading },
  { pattern: /^GLOSSARY$/u, path: () => 'glossary' },
  { pattern: /^NOTES$/u, notes: true },
]

export const WORK = {
  id: 'el-filibusterismo',
  title: 'El Filibusterismo',
  originalTitle: 'El Filibusterismo',
  authors: ['José Rizal'],
  originalLanguage: 'spa',
  firstPublished: 1891,
  series: { id: 'rizal-novels', title: 'Rizal’s novels', position: 2 },
  editions: [{
    id: 'derbyshire-reign-of-greed',
    resourceId: 'el-filibusterismo',
    label: 'The Reign of Greed, Derbyshire translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: REIGN_OF_GREED_SECTIONS,
    spinePaths: ['translators-introduction', ...chapterRange(39), 'glossary'],
  }],
}

export const RESOURCE = {
  id: 'el-filibusterismo',
  shelf: { author: 'José Rizal', series: { id: 'rizal-novels', title: 'Rizal’s novels', position: 2 }, region: 'Asia', setting: 'The Spanish-colonial Philippines', startYear: 1880, endYear: 1891 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'El Filibusterismo',
  summary: 'José Rizal’s sequel to Noli Me Tangere, complete in Charles Derbyshire’s translation The Reign of Greed.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/10676',
  reviewedVersion: 'eBook #10676 as read on 2026-10-31',
  publishedVersion: 'eBook #10676 as read on 2026-10-31',
  rights: 'Public domain: José Rizal died in 1896 and Charles Derbyshire in 1933, so the text is free in the United States and Norway; the Project Gutenberg license applies to the ebook file.',
  attribution: 'El Filibusterismo by José Rizal, translated by Charles Derbyshire as The Reign of Greed; electronic text from Project Gutenberg.',
  scope: 'The translator’s introduction, 39 chapters and the glossary in 2,170 paragraphs and 111,895 words, with 77 notes',
  estimatedDownloadBytes: REIGN_OF_GREED_DOWNLOAD_BYTES,
  requiredDiskBytes: 7_000_000,
  dependentCapabilities: ['El Filibusterismo reading', 'El Filibusterismo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'el-filibusterismo',
    editionId: 'derbyshire-reign-of-greed',
    books: 41,
    firstBook: 'translators-introduction',
    lastBook: 'glossary',
    units: 2170,
    words: 111_895,
    footnotes: 77,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['translators-introduction', 1, 'El Filibusterismo, the second of José Ri'],
      ['c20', 1, 'True it was that Padre Irene had said: t'],
      ['glossary', 74, 'tulisan: Outlaw, bandit. Under the old r'],
    ],
  },
  assets: REIGN_OF_GREED_ASSETS,
}
