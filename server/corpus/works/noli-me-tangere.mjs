// Noli Me Tangere: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { DOWNLOAD_BYTES as SOCIAL_CANCER_DOWNLOAD_BYTES, ASSETS as SOCIAL_CANCER_ASSETS } from '../sources/social-cancer-source.mjs'

const SOCIAL_CANCER_SECTIONS = [
  { pattern: /^TRANSLATOR'S INTRODUCTION$/u, path: () => 'translators-introduction', title: 'Translator’s Introduction' },
  { pattern: /^CONTENTS$/u, skip: true },
  { pattern: /^AUTHOR'S DEDICATION$/u, path: () => 'dedication', title: 'Author’s Dedication' },
  { pattern: /^CHAPTER ([IVXLC]+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, titled: true },
  { pattern: /^EPILOGUE$/u, path: () => 'epilogue' },
  { pattern: /^GLOSSARY$/u, path: () => 'glossary' },
  { pattern: /^NOTES$/u, notes: true },
]

export const WORK = {
  id: 'noli-me-tangere',
  title: 'Noli Me Tangere',
  authors: ['José Rizal'],
  originalLanguage: 'spa',
  firstPublished: 1887,
  series: { id: 'rizal-novels', title: 'Rizal’s novels', position: 1 },
  editions: [{
    id: 'derbyshire-social-cancer',
    resourceId: 'noli-me-tangere',
    label: 'The Social Cancer, Derbyshire translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: SOCIAL_CANCER_SECTIONS,
    spinePaths: ['translators-introduction', 'dedication', ...Array.from({ length: 63 }, (_, index) => `c${index + 1}`), 'epilogue', 'glossary'],
  }],
}

export const RESOURCE = {
  id: 'noli-me-tangere',
  shelf: { author: 'José Rizal', series: { id: 'rizal-novels', title: 'Rizal’s novels', position: 1 }, region: 'Asia', setting: 'The Spanish-colonial Philippines', startYear: 1880, endYear: 1887 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Noli Me Tangere',
  summary: 'José Rizal’s novel of the Spanish-colonial Philippines, complete in Charles Derbyshire’s translation The Social Cancer.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6737',
  reviewedVersion: 'eBook #6737, 8-bit text as read on 2026-10-31',
  publishedVersion: 'eBook #6737, 8-bit text as read on 2026-10-31',
  rights: 'Public domain: José Rizal died in 1896 and Charles Derbyshire in 1933, and the translation was published in 1912, so the text is free in the United States and under life-plus-70 terms.',
  attribution: 'Noli Me Tangere by José Rizal, translated by Charles Derbyshire as The Social Cancer; electronic text from Project Gutenberg, produced by Jeroen Hellingman.',
  scope: 'The translator’s introduction, the author’s dedication, 63 chapters, the epilogue, and the glossary in 3,460 paragraphs and 167,917 words, with 173 footnotes',
  estimatedDownloadBytes: SOCIAL_CANCER_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Noli Me Tangere reading', 'Noli Me Tangere search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'noli-me-tangere',
    editionId: 'derbyshire-social-cancer',
    books: 67,
    firstBook: 'translators-introduction',
    lastBook: 'glossary',
    units: 3460,
    words: 167_917,
    footnotes: 173,
    title: 'The Social Cancer',
    author: 'José Rizal',
    translator: 'Charles Derbyshire',
    samples: [
      ['translators-introduction', 1, 'I'],
      ['c32', 35, '"Go on!" said the alcalde, shoving him f'],
      ['glossary', 110, 'zacate: Native grass used for feeding li'],
    ],
  },
  assets: SOCIAL_CANCER_ASSETS,
}
