// The Deluge: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as DELUGE_FIRST_ASSETS, DOWNLOAD_BYTES as THE_DELUGE_FIRST_DOWNLOAD_BYTES } from '../sources/the-deluge-1-source.mjs'
import { ASSETS as DELUGE_SECOND_ASSETS, DOWNLOAD_BYTES as THE_DELUGE_SECOND_DOWNLOAD_BYTES } from '../sources/the-deluge-2-source.mjs'
import { CURTIN_SECTIONS, CURTIN_LEAVE_OUT, CURTIN_CHARACTERS } from './shared/curtin.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'the-deluge',
  title: 'The Deluge',
  originalTitle: 'Potop',
  authors: ['Henryk Sienkiewicz'],
  originalLanguage: 'pol',
  firstPublished: 1886,
  series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 2 },
  editions: [{
    id: 'curtin-the-deluge',
    resourceId: 'the-deluge',
    label: 'Curtin translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    volumes: [
      { assetId: DELUGE_FIRST_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: DELUGE_SECOND_ASSETS[0].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: [DELUGE_FIRST_ASSETS[0].id, DELUGE_SECOND_ASSETS[0].id],
    sections: CURTIN_SECTIONS,
    leaveOut: CURTIN_LEAVE_OUT,
    characters: CURTIN_CHARACTERS,
    spinePaths: ['v1/introduction', 'v1/notes', ...chapterRange(41, 'v1/'), ...chapterRange(56, 'v2/')],
  }],
}

export const RESOURCE = {
  id: 'the-deluge',
  shelf: { author: 'Henryk Sienkiewicz', series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 2 }, region: 'Europe', setting: 'The Polish–Lithuanian Commonwealth', startYear: 1655, endYear: 1657 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Deluge',
  summary: 'The second novel of Henryk Sienkiewicz’s Trilogy, set in the Swedish invasion of Poland, complete in Jeremiah Curtin’s two volumes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37198',
  reviewedVersion: 'eBook #37198 and #37308 as read on 2026-10-31',
  publishedVersion: 'eBook #37198 and #37308 as read on 2026-10-31',
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and Jeremiah Curtin in 1906, so the text is free in the United States and Norway; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The Deluge by Henryk Sienkiewicz, translated by Jeremiah Curtin; electronic text from Project Gutenberg.',
  scope: 'Curtin’s introduction and notes and both volumes in 97 chapters in 12,867 paragraphs and 484,420 words, with 40 notes',
  estimatedDownloadBytes: THE_DELUGE_FIRST_DOWNLOAD_BYTES + THE_DELUGE_SECOND_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['The Deluge reading', 'The Deluge search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-deluge',
    editionId: 'curtin-the-deluge',
    books: 99,
    firstBook: 'v1/introduction',
    lastBook: 'v2/c56',
    units: 12867,
    words: 484_420,
    footnotes: 40,
    title: 'The Deluge, Vol. I. (of 2)',
    author: 'Henryk Sienkiewicz',
    translator: 'Jeremiah Curtin',
    samples: [
      ['v1/introduction', 1, 'The wars described in THE DELUGE are the'],
      ['v2/c7', 1, 'This war of extermination was just begin'],
      ['v2/c56', 123, 'Pan Andrei not long after his marriage s'],
    ],
  },
  assets: [...DELUGE_FIRST_ASSETS, ...DELUGE_SECOND_ASSETS],
}
