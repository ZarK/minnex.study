// The Song of Roland: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as SONG_OF_ROLAND_ASSETS, DOWNLOAD_BYTES as SONG_OF_ROLAND_DOWNLOAD_BYTES } from '../sources/song-of-roland-source.mjs'
import { chapterRange } from './shared/headings.mjs'

// The poem has no divisions but its laisses, each under its number: "CXLII". Counted, not read:
// the file gives five numbers twice and so skips five others.
const ROLAND_SECTIONS = [
  { pattern: /^([IVXLC]+)$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[1], lines: true },
]

export const WORK = {
  id: 'song-of-roland',
  title: 'The Song of Roland',
  originalTitle: 'La Chanson de Roland',
  authors: ['Anonymous'],
  originalLanguage: 'fro',
  firstPublished: 1100,
  editions: [{
    id: 'scott-moncrieff-gutenberg-song-of-roland',
    resourceId: 'song-of-roland',
    label: 'Scott Moncrieff translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: ROLAND_SECTIONS,
    spinePaths: chapterRange(291),
  }],
}

export const RESOURCE = {
  id: 'song-of-roland',
  shelf: { author: 'Anonymous', region: 'Europe', setting: 'Spain, the pass of Roncevaux and France', startYear: 778, endYear: 778 },
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Song of Roland',
  summary: 'The Old French epic of Roland’s last stand in the pass of Roncevaux and Charlemagne’s vengeance, in C. K. Scott Moncrieff’s English verse of 1919.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/391',
  reviewedVersion: 'eBook #391 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #391 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is medieval, and C. K. Scott Moncrieff died in 1930; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Song of Roland, translated by C. K. Scott Moncrieff (1919); electronic text by Douglas B. Killings and R. J. Maley, from Project Gutenberg.',
  scope: 'The whole poem of the Oxford text, 291 laisses, each a division of its own under the number the file prints (it gives five numbers twice), in 32,054 words',
  estimatedDownloadBytes: SONG_OF_ROLAND_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['The Song of Roland reading', 'The Song of Roland search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'song-of-roland',
    editionId: 'scott-moncrieff-gutenberg-song-of-roland',
    books: 291,
    firstBook: 'c1',
    lastBook: 'c291',
    units: 292,
    words: 32_054,
    footnotes: 0,
    divisionsSha256: 'abc25d4d0143e0728a0b92661eccb56bccaa5c38cc021cd091652902fb4e6c23',
    title: 'The Song of Roland',
    author: 'Anonymous',
    translator: 'C. K. (Charles Kenneth) Moncrieff',
    samples: [
      ['c1', 1, 'Charles the King, our Lord and Sovereign'],
      ['c146', 1, 'Oliver feels that he to die is bound,\nHo'],
      ['c291', 2, 'SO ENDS THE TALE WHICH TUROLD HATH CONCE'],
    ],
  },
  assets: SONG_OF_ROLAND_ASSETS,
}
