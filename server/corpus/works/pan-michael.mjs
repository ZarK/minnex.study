// Pan Michael: the Work, its edition, and the catalog entry the Library offers it under.

import { DOWNLOAD_BYTES as PAN_MICHAEL_DOWNLOAD_BYTES, ASSETS as PAN_MICHAEL_ASSETS } from '../sources/pan-michael-source.mjs'
import { CURTIN_SECTIONS, CURTIN_LEAVE_OUT, CURTIN_CHARACTERS } from './shared/curtin.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'pan-michael',
  title: 'Pan Michael',
  originalTitle: 'Pan Wołodyjowski',
  authors: ['Henryk Sienkiewicz'],
  originalLanguage: 'pol',
  firstPublished: 1888,
  series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 3 },
  editions: [{
    id: 'curtin-pan-michael',
    resourceId: 'pan-michael',
    label: 'Curtin translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: CURTIN_SECTIONS,
    leaveOut: CURTIN_LEAVE_OUT,
    characters: CURTIN_CHARACTERS,
    spinePaths: ['introduction', ...chapterRange(57), 'epilogue'],
  }],
}

export const RESOURCE = {
  id: 'pan-michael',
  shelf: { author: 'Henryk Sienkiewicz', series: { id: 'sienkiewicz-trilogy', title: 'The Trilogy', position: 3 }, region: 'Europe', setting: 'The Polish–Lithuanian Commonwealth', startYear: 1668, endYear: 1673 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Pan Michael',
  summary: 'The last novel of Henryk Sienkiewicz’s Trilogy, set in the Polish–Ottoman War, complete in Jeremiah Curtin’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37361',
  reviewedVersion: 'eBook #37361 as read on 2026-10-31',
  publishedVersion: 'eBook #37361 as read on 2026-10-31',
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and Jeremiah Curtin in 1906, so the text is free in the United States and Norway; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Pan Michael by Henryk Sienkiewicz, translated by Jeremiah Curtin; electronic text from Project Gutenberg.',
  scope: 'Curtin’s introduction, 57 chapters and the epilogue in 4,061 paragraphs and 203,336 words, with 31 notes',
  estimatedDownloadBytes: PAN_MICHAEL_DOWNLOAD_BYTES,
  requiredDiskBytes: 7_000_000,
  dependentCapabilities: ['Pan Michael reading', 'Pan Michael search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'pan-michael',
    editionId: 'curtin-pan-michael',
    books: 59,
    firstBook: 'introduction',
    lastBook: 'epilogue',
    units: 4061,
    words: 203_336,
    footnotes: 31,
    title: 'Pan Michael: an historical novel of Poland, the Ukraine, and',
    author: 'Henryk Sienkiewicz',
    translator: '',
    samples: [
      ['introduction', 1, 'The great struggle begun by the Cossacks'],
      ['c29', 1, 'All were silent, so great was the impres'],
      ['epilogue', 73, 'Here ends this series of books, written '],
    ],
  },
  assets: PAN_MICHAEL_ASSETS,
}
