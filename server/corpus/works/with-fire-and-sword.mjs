// With Fire and Sword: the Work, its edition, and the catalog entry the Library offers it under.

import { DOWNLOAD_BYTES as WITH_FIRE_AND_SWORD_DOWNLOAD_BYTES, ASSETS as WITH_FIRE_AND_SWORD_ASSETS } from '../sources/with-fire-and-sword-source.mjs'
import { CURTIN_SECTIONS, CURTIN_LEAVE_OUT, CURTIN_CHARACTERS } from './shared/curtin.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'with-fire-and-sword',
  title: 'With Fire and Sword',
  originalTitle: 'Ogniem i mieczem',
  authors: ['Henryk Sienkiewicz'],
  originalLanguage: 'pol',
  firstPublished: 1884,
  series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 1 },
  editions: [{
    id: 'curtin-with-fire-and-sword',
    resourceId: 'with-fire-and-sword',
    label: 'Curtin translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: CURTIN_SECTIONS,
    leaveOut: CURTIN_LEAVE_OUT,
    characters: CURTIN_CHARACTERS,
    spinePaths: ['introduction', ...chapterRange(63), 'epilogue', 'notes'],
  }],
}

export const RESOURCE = {
  id: 'with-fire-and-sword',
  shelf: { author: 'Henryk Sienkiewicz', series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 1 }, region: 'Europe', setting: 'The Polish–Lithuanian Commonwealth and Ukraine', startYear: 1648, endYear: 1651 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'With Fire and Sword',
  summary: 'The first novel of Henryk Sienkiewicz’s Trilogy, set in the Khmelnytsky Uprising, complete in Jeremiah Curtin’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37027',
  reviewedVersion: 'eBook #37027 as read on 2026-10-31',
  publishedVersion: 'eBook #37027 as read on 2026-10-31',
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and Jeremiah Curtin in 1906, so the text is free in the United States and Norway; the Project Gutenberg license applies to the ebook file.',
  attribution: 'With Fire and Sword by Henryk Sienkiewicz, translated by Jeremiah Curtin; electronic text from Project Gutenberg.',
  scope: 'Curtin’s introduction, 63 chapters, the epilogue and his notes in 7,037 paragraphs and 305,594 words, with 21 notes',
  estimatedDownloadBytes: WITH_FIRE_AND_SWORD_DOWNLOAD_BYTES,
  requiredDiskBytes: 9_000_000,
  dependentCapabilities: ['With Fire and Sword reading', 'With Fire and Sword search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'with-fire-and-sword',
    editionId: 'curtin-with-fire-and-sword',
    books: 66,
    firstBook: 'introduction',
    lastBook: 'notes',
    units: 7037,
    words: 305_594,
    footnotes: 21,
    title: 'With Fire and Sword',
    author: 'Henryk Sienkiewicz',
    translator: 'Jeremiah Curtin',
    samples: [
      ['introduction', 1, 'The history of the origin and career of '],
      ['c33', 1, 'Pan Yan rode at the head of the prince\'s'],
      ['notes', 35, 'Voevoda, governor and commander of troop'],
    ],
  },
  assets: WITH_FIRE_AND_SWORD_ASSETS,
}
