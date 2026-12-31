// The Mabinogion: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MABINOGION_ASSETS, DOWNLOAD_BYTES as MABINOGION_DOWNLOAD_BYTES } from '../sources/mabinogion-source.mjs'
import { readableHeading } from './shared/headings.mjs'
import { headingPath } from './shared/printed-headings.mjs'

// The tales in the order Lady Charlotte Guest prints them. A tale's heading can run on to a
// second line ("OR THE TWRCH TRWYTH", "HERE IS THE SECOND PORTION OF THE MABINOGI").
const MABINOGION_TALES = ['The Lady of the Fountain', 'Peredur the Son of Evrawc', 'Geraint the Son of Erbin', 'Kilhwch and Olwen', 'The Dream of Rhonabwy', 'Pwyll Prince of Dyved', 'Branwen the Daughter of Llyr', 'Manawyddan the Son of Llyr', 'Math the Son of Mathonwy', 'The Dream of Maxen Wledig', 'Here Is the Story of Lludd and Llevelys', 'Taliesin']

const MABINOGION_SECTIONS = [
  { pattern: /^INTRODUCTION$/u, path: () => 'introduction', title: 'Introduction' },
  ...MABINOGION_TALES.map((tale) => ({ pattern: new RegExp(`^${tale.toUpperCase()}$`, 'u'), path: () => headingPath(tale), title: tale, titled: readableHeading, titledWhen: /^(?:OR THE$|(?:HERE|THIS) IS THE )/u, wraps: true })),
  { pattern: /^FOOTNOTES$/u, path: () => 'footnotes', title: 'Footnotes' },
]

export const WORK = {
  id: 'mabinogion',
  title: 'The Mabinogion',
  originalTitle: 'Mabinogion',
  authors: ['Anonymous'],
  originalLanguage: 'cym',
  firstPublished: 1350,
  editions: [{
    id: 'guest-gutenberg-mabinogion',
    resourceId: 'mabinogion',
    label: 'Lady Charlotte Guest translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: MABINOGION_SECTIONS,
    verseIndent: 3,
    spinePaths: ['introduction', ...MABINOGION_TALES.map(headingPath), 'footnotes'],
  }],
}

export const RESOURCE = {
  id: 'mabinogion',
  shelf: { author: 'Anonymous', region: 'Europe', setting: 'Wales and Britain', startYear: 380, endYear: 1160 },
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Mabinogion',
  summary: 'The Four Branches of the Mabinogi, the native tales, the three Arthurian romances and Taliesin, from the medieval Welsh, in Lady Charlotte Guest’s English.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/5160',
  reviewedVersion: 'eBook #5160 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #5160 as plain text, read on 2026-12-14',
  rights: 'Public domain: the tales are medieval, and Lady Charlotte Guest died in 1895; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Mabinogion, translated by Lady Charlotte Guest (1838–1849); electronic text from Project Gutenberg.',
  scope: 'Guest’s introduction, the twelve tales and Taliesin’s part with them as she orders them, and the footnotes the file prints at its end, in 731 paragraphs and 107,347 words; the Welsh texts and the long notes of the first edition are not in this file',
  estimatedDownloadBytes: MABINOGION_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Mabinogion reading', 'The Mabinogion search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'mabinogion',
    editionId: 'guest-gutenberg-mabinogion',
    books: 14,
    firstBook: 'introduction',
    lastBook: 'footnotes',
    units: 731,
    words: 107_347,
    footnotes: 0,
    divisionsSha256: 'e8b899871c3e6739ce5fab18e8529811bd27210ae2f55a4ad6112a5051a767e9',
    title: 'The Mabinogion',
    author: 'Lady Charlotte Guest',
    samples: [
      ['introduction', 1, 'Whilst engaged on the Translations conta'],
      ['branwen-the-daughter-of-llyr', 1, 'Bendigeid Vran, the son of Llyr, was the'],
      ['footnotes', 7, '{7} The mention of Gwyddno Garanhir inst'],
    ],
  },
  assets: MABINOGION_ASSETS,
}
