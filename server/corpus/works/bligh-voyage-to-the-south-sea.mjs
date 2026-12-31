// A Voyage to the South Sea: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/bligh-voyage-to-the-south-sea-source.mjs'

export const WORK = {
  id: 'bligh-voyage-to-the-south-sea',
  title: 'A Voyage to the South Sea',
  authors: ['William Bligh'],
  originalLanguage: 'eng',
  firstPublished: 1792,
  editions: [{
    id: 'gutenberg-bligh-voyage-to-the-south-sea',
    resourceId: 'bligh-voyage-to-the-south-sea',
    label: 'George Nicol edition of 1792 (Project Gutenberg 15411)',
    language: 'eng',
    format: 'gutenberg-html',
    // The title page, the contents, the list of plates and the closing line of the ebook hold no reading text.
    textAssetId: ASSETS[0].id,
    columnLines: true,
    divisionLevels: [2],
    leaveOutDivisions: ['VOYAGE', 'SOUTH SEA,', 'HIS MAJESTY,', 'CONTENTS.', 'LIST OF THE PLATES.', 'The End'],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'advertisement', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14',
      'c15', 'c16', 'c17', 'c18', 'c19', 'c20',
    ],
  }],
}

export const RESOURCE = {
  id: 'bligh-voyage-to-the-south-sea',
  shelf: { author: 'William Bligh', region: 'Oceania', setting: 'Cape Horn, Tahiti, Tonga and the open-boat voyage to Timor', startYear: 1787, endYear: 1790 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A Voyage to the South Sea',
  summary: 'William Bligh’s own account of the voyage of the Bounty to Tahiti for breadfruit, the mutiny, and his voyage of 3,600 miles in the ship’s open boat to Timor.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/15411',
  reviewedVersion: 'eBook #15411 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #15411 as HTML, read on 2026-12-14',
  rights: 'Public domain: William Bligh died in 1817; the Project Gutenberg license applies to the ebook file.',
  attribution: 'A Voyage to the South Sea by William Bligh (George Nicol, 1792); electronic text from Project Gutenberg.',
  scope: 'The advertisement and 20 chapters in 1,101 paragraphs and 80,140 words',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['A Voyage to the South Sea reading', 'A Voyage to the South Sea search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'bligh-voyage-to-the-south-sea',
    editionId: 'gutenberg-bligh-voyage-to-the-south-sea',
    books: 21,
    firstBook: 'advertisement',
    lastBook: 'c20',
    units: 1101,
    words: 80_140,
    footnotes: 0,
    divisionsSha256: '3eac167ea113326da0541a7feaeba708d220f94a611792217cd0c6195b116d41',
    title: 'A Voyage to the South Sea',
    author: 'William Bligh',
    samples: [
      ['advertisement', 1, 'At the time I published the Narrative of'],
      ['c10', 1, 'The Ship\'s Cable cut in the Night. Cooln'],
      ['c20', 55, 'Those of my officers and people whom I l'],
    ],
  },
  assets: ASSETS,
}
