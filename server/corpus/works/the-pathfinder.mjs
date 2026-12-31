// The Pathfinder: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as THE_PATHFINDER_ASSETS, DOWNLOAD_BYTES as THE_PATHFINDER_DOWNLOAD_BYTES } from '../sources/the-pathfinder-source.mjs'

export const WORK = {
  id: 'the-pathfinder',
  title: 'The Pathfinder',
  authors: ['James Fenimore Cooper'],
  originalLanguage: 'eng',
  firstPublished: 1840,
  series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 3 },
  editions: [{
    id: 'gutenberg-the-pathfinder',
    resourceId: 'the-pathfinder',
    label: 'Project Gutenberg 1880',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: THE_PATHFINDER_ASSETS[0].id,
    assetIds: [THE_PATHFINDER_ASSETS[0].id],
    // The chapters are the second-level headings; the book's title stands twice above them.
    divisionLevels: [2],
    leaveOutDivisions: ['THE PATHFINDER.', 'By James Fenimore Cooper'],
    // Each chapter opens with lines of verse, set as preformatted text.
    preformattedVerse: true,
    spinePaths: [
      'preface', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15',
      'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30',
    ],
  }],
}

export const RESOURCE = {
  id: 'the-pathfinder',
  shelf: { author: 'James Fenimore Cooper', series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 3 }, region: 'North America', setting: 'Oswego and Lake Ontario', startYear: 1759, endYear: 1759 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Pathfinder',
  summary: 'James Fenimore Cooper’s tale of Natty Bumppo on Lake Ontario in the French and Indian War, the third of the Leatherstocking Tales in the order of the story.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1880',
  reviewedVersion: 'eBook #1880 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #1880 as HTML, read on 2026-12-14',
  rights: 'Public domain: James Fenimore Cooper died in 1851; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Pathfinder; or, The Inland Sea by James Fenimore Cooper; electronic text from Project Gutenberg.',
  scope: 'The preface and 30 chapters in 2,894 paragraphs and 177,217 words',
  estimatedDownloadBytes: THE_PATHFINDER_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Pathfinder reading', 'The Pathfinder search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'the-pathfinder',
    editionId: 'gutenberg-the-pathfinder',
    books: 31,
    firstBook: 'preface',
    lastBook: 'c30',
    units: 2894,
    words: 177_217,
    footnotes: 0,
    divisionsSha256: '080942d5d6aba4a8a9317872b73fc0a1bdaafaa1916cb8ab5a884b0f24a0b401',
    title: 'The Pathfinder',
    author: 'James Fenimore Cooper',
    samples: [
      ['preface', 1, 'The plan of this tale suggested itself t'],
      ['c15', 1, 'What pearl is it that rich men cannot bu'],
      ['c30', 40, 'Lundie lived to marry his ancient love, '],
    ],
  },
  assets: THE_PATHFINDER_ASSETS,
}
