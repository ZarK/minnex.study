// Travels in Nubia: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as BURCKHARDT_TRAVELS_IN_NUBIA_ASSETS, DOWNLOAD_BYTES as BURCKHARDT_TRAVELS_IN_NUBIA_DOWNLOAD_BYTES } from '../sources/burckhardt-travels-in-nubia-source.mjs'

export const WORK = {
  id: 'burckhardt-travels-in-nubia',
  title: 'Travels in Nubia',
  authors: ['John Lewis Burckhardt'],
  originalLanguage: 'eng',
  firstPublished: 1819,
  editions: [{
    id: 'gutenberg-burckhardt-travels-in-nubia',
    resourceId: 'burckhardt-travels-in-nubia',
    label: 'Project Gutenberg 71129 (John Murray 1819)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: BURCKHARDT_TRAVELS_IN_NUBIA_ASSETS[0].id,
    assetIds: [BURCKHARDT_TRAVELS_IN_NUBIA_ASSETS[0].id],
    // The printer's line and the publisher's list of other books close the volume as plain lines.
    outermostDivisions: [
      'London: Printed by W. Bulmer and Co. Cleveland Row, St. James’s.',
      'VOYAGES AND TRAVELS, &c. PUBLISHED BY JOHN MURRAY, BOOKSELLER to the ADMIRALTY and to the BOARD of LONGITUDE.',
    ],
    leaveOutDivisions: [
      'CONTENTS.',
      'London: Printed by W. Bulmer and Co. Cleveland Row, St. James’s.',
      'VOYAGES AND TRAVELS, &c. PUBLISHED BY JOHN MURRAY, BOOKSELLER to the ADMIRALTY and to the BOARD of LONGITUDE.',
    ],
    spinePaths: [
      'memoir-c', 'journey-along-the-banks-of-the/from-assouan-to-mahass-on-the', 'journey-along-the-banks-of-the/return-from-dar-el-mahass-to',
      'journey-along-the-banks-of-the/vocabulary-of-the-kensy-and-nouba', 'journey-along-the-banks-of-the/vocabulary-of-the-dialect-of-the',
      'description-of-a-journey-from-upper/opening', 'description-of-a-journey-from-upper/journey-from-berber-to-shendy',
      'description-of-a-journey-from-upper/journey-from-shendy-to-taka', 'description-of-a-journey-from-upper/journey-from-taka-to-souakin',
      'description-of-a-journey-from-upper/passage-from-souakin-to-djidda', 'appendix-no-i', 'appendix-no-ii/opening',
      'appendix-no-ii/vocabularies-of-the-borgo-and-bornou', 'appendix-no-iii/opening', 'appendix-no-iii/notes/opening',
      'appendix-no-iii/notes/recapitulation-of-the-chronological-dates',
    ],
  }],
}

export const RESOURCE = {
  id: 'burckhardt-travels-in-nubia',
  shelf: { author: 'John Lewis Burckhardt', region: 'Africa', setting: 'Upper Egypt, Nubia, Shendi and Suakin', startYear: 1813, endYear: 1814 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Travels in Nubia',
  summary: 'John Lewis Burckhardt’s two journeys of 1813 and 1814, up the Nile to Mahass and across the Nubian desert to Berber, Shendi and Suakin, with the memoir of his life and his notes on the countries south of Egypt.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71129',
  reviewedVersion: 'eBook #71129 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #71129 as HTML, read on 2026-12-14',
  rights: 'Public domain: John Lewis Burckhardt died in 1817, and William Martin Leake, who edited the volume and wrote the memoir, in 1860; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Travels in Nubia by John Lewis Burckhardt; electronic text from Project Gutenberg.',
  scope: 'A memoir of the author, two journeys in 7 parts with 3 vocabularies, and 3 appendixes in 1,757 paragraphs and 228,285 words',
  estimatedDownloadBytes: BURCKHARDT_TRAVELS_IN_NUBIA_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Travels in Nubia reading', 'Travels in Nubia search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'burckhardt-travels-in-nubia',
    editionId: 'gutenberg-burckhardt-travels-in-nubia',
    books: 16,
    firstBook: 'memoir-c',
    lastBook: 'appendix-no-iii/notes/recapitulation-of-the-chronological-dates',
    units: 1757,
    words: 228_285,
    footnotes: 410,
    divisionsSha256: '5bfa1865d692ac5b485e43b5bd7de7d359ec5414f96114e440714ebac7e968ee',
    title: 'Travels in Nubia | Project Gutenberg',
    samples: [
      ['memoir-c', 1, 'John Lewis Burckhardt was of an eminent '],
      ['description-of-a-journey-from-upper/journey-from-taka-to-souakin', 1, 'June 15th.—Just as we started a violent '],
      ['appendix-no-iii/notes/recapitulation-of-the-chronological-dates', 30, '578. · El Bernys Ernat (البرنيس ارناط), '],
    ],
  },
  assets: BURCKHARDT_TRAVELS_IN_NUBIA_ASSETS,
}
