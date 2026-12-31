// Mhudi: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MHUDI_ASSETS, CHAPTERS as MHUDI_PAGE_RANGES, DOWNLOAD_BYTES as MHUDI_DOWNLOAD_BYTES } from '../sources/mhudi-source.mjs'

// The preface sits before the first chapter in the scan; each chapter's title is read from its page.
const MHUDI_DIVISIONS = [{ path: 'preface', fromPage: 9, toPage: 10 }, ...MHUDI_PAGE_RANGES]

export const WORK = {
  id: 'mhudi',
  title: 'Mhudi',
  authors: ['Solomon Tshekisho Plaatje'],
  originalLanguage: 'eng',
  firstPublished: 1930,
  editions: [{
    id: 'first-edition-wikisource',
    resourceId: 'mhudi',
    label: '1930 first edition (Wikisource)',
    language: 'eng',
    format: 'wikisource-pages',
    assetIds: MHUDI_ASSETS.map((asset) => asset.id),
    chapters: MHUDI_DIVISIONS,
    spinePaths: MHUDI_DIVISIONS.map((division) => division.path),
  }],
}

export const RESOURCE = {
  id: 'mhudi',
  shelf: { author: 'Solomon Tshekisho Plaatje', region: 'Africa', setting: 'Southern Africa', startYear: 1830, endYear: 1839 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Mhudi',
  summary: 'Solomon Tshekisho Plaatje’s novel of the Barolong and the Matabele in the 1830s, the first novel in English by a Black South African.',
  sourceName: 'English Wikisource',
  sourceUrl: 'https://en.wikisource.org/wiki/Mhudi',
  reviewedVersion: 'transcription pages at their revisions of 2026-10-31',
  publishedVersion: 'transcription pages at their revisions of 2026-10-31',
  rights: 'Public domain: Solomon Tshekisho Plaatje died in 1932, so the text is free under life-plus-70 terms, and the 1930 first edition has been free in the United States since 1 January 2026.',
  attribution: 'Mhudi by Solomon Tshekisho Plaatje, first edition of 1930; transcription from English Wikisource.',
  scope: 'The author’s preface and 24 chapters in 848 paragraphs and 63,757 words, with 40 footnotes',
  estimatedDownloadBytes: MHUDI_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Mhudi reading', 'Mhudi search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'mhudi',
    editionId: 'first-edition-wikisource',
    books: 25,
    firstBook: 'preface',
    lastBook: 'c24',
    units: 848,
    words: 63_757,
    footnotes: 40,
    samples: [
      ['preface', 1, 'South African literature has hitherto be'],
      ['c12', 19, '“Nomsindo, my daughter, I have great new'],
      ['c24', 34, 'Finis'],
    ],
  },
  assets: MHUDI_ASSETS,
}
