// Jerusalem Delivered: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as JERUSALEM_DELIVERED_ASSETS, DOWNLOAD_BYTES as JERUSALEM_DELIVERED_DOWNLOAD_BYTES } from '../sources/jerusalem-delivered-source.mjs'
import { readableHeading } from './shared/headings.mjs'

// "FIRST BOOK" to "TWENTIETH BOOK", counted; each opens with its argument, and every stanza
// stands under its number.
const FAIRFAX_SECTIONS = [
  { pattern: /^[A-Z]+ BOOK$/u, path: (_match, _part, count) => `b${count}`, title: (match) => readableHeading(match[0]), lines: true },
]

export const WORK = {
  id: 'jerusalem-delivered',
  title: 'Jerusalem Delivered',
  originalTitle: 'Gerusalemme liberata',
  authors: ['Torquato Tasso'],
  originalLanguage: 'ita',
  firstPublished: 1581,
  editions: [{
    id: 'fairfax-gutenberg-jerusalem-delivered',
    resourceId: 'jerusalem-delivered',
    label: 'Fairfax translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: FAIRFAX_SECTIONS,
    spinePaths: Array.from({ length: 20 }, (_, index) => `b${index + 1}`),
  }],
}

export const RESOURCE = {
  id: 'jerusalem-delivered',
  shelf: { author: 'Torquato Tasso', region: 'Asia', setting: 'Jerusalem, Antioch and Egypt in the First Crusade', startYear: 1096, endYear: 1099 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Jerusalem Delivered',
  summary: 'Tasso’s epic of the First Crusade and the taking of Jerusalem by Godfrey of Bouillon, with Tancred, Clorinda, Rinaldo and Armida, in Edward Fairfax’s English verse of 1600.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/392',
  reviewedVersion: 'eBook #392 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #392 as plain text, read on 2026-12-14',
  rights: 'Public domain: Torquato Tasso died in 1595 and Edward Fairfax in 1635; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Jerusalem Delivered by Torquato Tasso, translated by Edward Fairfax (Godfrey of Bulloigne, 1600); electronic text from Project Gutenberg.',
  scope: 'The 20 books, each with its argument, in 1,935 stanzas and 126,895 words',
  estimatedDownloadBytes: JERUSALEM_DELIVERED_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Jerusalem Delivered reading', 'Jerusalem Delivered search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'jerusalem-delivered',
    editionId: 'fairfax-gutenberg-jerusalem-delivered',
    books: 20,
    firstBook: 'b1',
    lastBook: 'b20',
    units: 1935,
    words: 126_895,
    footnotes: 0,
    divisionsSha256: 'eda40cfd16022958a0681be373e6c68c24c3713bca66814c9686a9573a4ef150',
    title: 'Jerusalem Delivered',
    author: 'Torquato Tasso',
    translator: 'Edward Fairfax',
    samples: [
      ['b1', 1, 'THE ARGUMENT.\nGod sends his angel to Tor'],
      ['b11', 1, 'THE ARGUMENT.\nWith grave procession, son'],
      ['b20', 145, 'CXLIV\nThus conquered Godfrey, and as yet'],
    ],
  },
  assets: JERUSALEM_DELIVERED_ASSETS,
}
