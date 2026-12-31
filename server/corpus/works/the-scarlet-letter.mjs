// The Scarlet Letter: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as THE_SCARLET_LETTER_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as THE_SCARLET_LETTER_SOURCE_REPOSITORY,
  SOURCE_COMMIT as THE_SCARLET_LETTER_SOURCE_COMMIT,
  DOWNLOAD_BYTES as THE_SCARLET_LETTER_DOWNLOAD_BYTES,
  ASSETS as THE_SCARLET_LETTER_ASSETS,
} from '../sources/the-scarlet-letter-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'the-scarlet-letter',
  title: 'The Scarlet Letter',
  authors: ['Nathaniel Hawthorne'],
  originalLanguage: 'eng',
  firstPublished: 1850,
  editions: [standardEbooksEdition({ id: 'standard-ebooks-the-scarlet-letter', resourceId: 'the-scarlet-letter', label: 'Standard Ebooks', textAssetIds: THE_SCARLET_LETTER_TEXT_ASSET_IDS })],
}

export const RESOURCE = {
  id: 'the-scarlet-letter',
  shelf: { author: 'Nathaniel Hawthorne', region: 'North America', setting: 'Boston, Massachusetts Bay Colony', startYear: 1642, endYear: 1649 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Scarlet Letter',
  summary: 'Nathaniel Hawthorne’s romance of Hester Prynne in Puritan Boston, with the introductory sketch “The Customhouse” and the preface to the second edition.',
  sourceName: 'Standard Ebooks',
  sourceUrl: THE_SCARLET_LETTER_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${THE_SCARLET_LETTER_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${THE_SCARLET_LETTER_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Nathaniel Hawthorne died in 1864, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0. Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'The Scarlet Letter by Nathaniel Hawthorne; produced by Standard Ebooks.',
  scope: 'The preface to the second edition, the introductory sketch “The Customhouse” and 24 chapters in 749 paragraphs and 83,002 words, with 1 note',
  estimatedDownloadBytes: THE_SCARLET_LETTER_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Scarlet Letter reading', 'The Scarlet Letter search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-scarlet-letter',
    editionId: 'standard-ebooks-the-scarlet-letter',
    books: 26,
    firstBook: 'preface',
    lastBook: 'c24',
    units: 749,
    words: 83_002,
    footnotes: 1,
    divisionsSha256: 'f5324c6e6c30c772aa504fe01ed2fb2e262161ca3bf2cd3cf9631c20a86529a3',
    title: 'The Scarlet Letter',
    author: 'Nathaniel Hawthorne',
    samples: [
      ['preface', 1, 'Much to the author’s surprise, and (if h'],
      ['c12', 1, 'Walking in the shadow of a dream, as it '],
      ['c24', 13, '“On a field, sable, the letter A, gules.'],
    ],
  },
  assets: THE_SCARLET_LETTER_ASSETS,
}
