// Kudrun: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as KUDRUN_ASSETS, DOWNLOAD_BYTES as KUDRUN_DOWNLOAD_BYTES } from '../sources/kudrun-source.mjs'
import { chapterRange, readableHeading } from './shared/headings.mjs'

// "Tale the First." with its name in capitals on the next line; the tales are numbered in words.
// The contents list holds the translator's summary of each tale and is read as she prints it.
const GUDRUN_SECTIONS = [
  { pattern: /^Preface\.$/u, path: () => 'preface', title: 'Preface' },
  { pattern: /^Contents\.$/u, path: () => 'contents', title: 'Contents', lines: true },
  { pattern: /^Names of Persons\.$/u, path: () => 'names-of-persons', title: 'Names of Persons', lines: true },
  { pattern: /^Names of Places\.$/u, path: () => 'names-of-places', title: 'Names of Places', lines: true },
  { pattern: /^(Tale the [A-Z][A-Za-z-]+)\.$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[1], titled: readableHeading, lines: true },
  { pattern: /^Transcriber’s Notes$/u, skip: true },
]

export const WORK = {
  id: 'kudrun',
  title: 'Kudrun',
  originalTitle: 'Kudrun',
  authors: ['Anonymous'],
  originalLanguage: 'gmh',
  firstPublished: 1250,
  editions: [{
    id: 'nichols-gutenberg-kudrun',
    resourceId: 'kudrun',
    label: 'Gudrun, Nichols translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: GUDRUN_SECTIONS,
    // The strophe's number stands on a line of its own above it.
    characters: [[/^\[\d{1,4}\]\n/u, '']],
    spinePaths: ['preface', 'contents', 'names-of-persons', 'names-of-places', ...chapterRange(32)],
  }],
}

export const RESOURCE = {
  id: 'kudrun',
  shelf: { author: 'Anonymous', region: 'Europe', setting: 'The North Sea coasts, Ireland and Normandy', startYear: 700, endYear: 900 },
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'Kudrun (Gudrun: A Mediaeval Epic)',
  summary: 'The thirteenth-century German epic of Hagen, Hilde and Gudrun, carried off to Normandy and won back by battle, in Mary Pickering Nichols’s English verse of 1889.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/46109',
  reviewedVersion: 'eBook #46109 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #46109 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is medieval, and Mary Pickering Nichols died in 1915; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Gudrun: A Mediaeval Epic, translated by Mary Pickering Nichols (1889); electronic text from Project Gutenberg.',
  scope: 'The preface, the contents with the summary of each tale, the lists of persons and places and the 32 tales, in 1,721 strophes and paragraphs and 81,025 words',
  estimatedDownloadBytes: KUDRUN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Kudrun (Gudrun: A Mediaeval Epic) reading', 'Kudrun (Gudrun: A Mediaeval Epic) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kudrun',
    editionId: 'nichols-gutenberg-kudrun',
    books: 36,
    firstBook: 'preface',
    lastBook: 'c32',
    units: 1721,
    words: 81_025,
    footnotes: 0,
    divisionsSha256: '06499dea8099c54327076cb88a7f884133d00da4a6215d38fea9c4649c77406b',
    title: '',
    samples: [
      ['preface', 1, 'The epic poem of Gu-drun is one of the m'],
      ['c15', 1, 'Now at Hartmut’s bidding heralds quickly'],
      ['c32', 10, 'Ortwin then and Herwic each to the other'],
    ],
  },
  assets: KUDRUN_ASSETS,
}
