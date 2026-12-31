// Rob Roy: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as ROB_ROY_ASSETS,
  DOWNLOAD_BYTES as ROB_ROY_DOWNLOAD_BYTES,
} from '../sources/rob-roy-source.mjs'
import { ILLUSTRATIONS, ITALIC_MARKS, spelledChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// The two volumes number their chapters apart, in words; Scott's own introduction, its appendix and
// his notes, and Andrew Lang's introduction, stand outside them.
const ROB_ROY_SECTIONS = [
  standsAlone(/^ADVERTISEMENT TO THE FIRST EDITION$/u, 'advertisement', 'Advertisement to the First Edition'),
  standsAlone(/^INTRODUCTION---\(1829\)$/u, 'introduction', 'Introduction (1829)'),
  standsAlone(/^APPENDIX TO INTRODUCTION\.$/u, 'appendix-to-introduction', 'Appendix to Introduction'),
  standsAlone(/^EDITOR'S INTRODUCTION TO ROB ROY$/u, 'editors-introduction', 'Editor’s Introduction to Rob Roy'),
  { pattern: /^VOLUME (ONE|TWO)$/u, part: (match) => (match[1] === 'ONE' ? 'v1' : 'v2'), partTitle: (match) => (match[1] === 'ONE' ? 'Volume One' : 'Volume Two') },
  spelledChapters(),
  standsAlone(/^POSTSCRIPT\.$/u, 'postscript', 'Postscript'),
  standsAlone(/^NOTES TO ROB ROY\.$/u, 'notes', 'Notes to Rob Roy'),
]
// The running title above each volume and the plates.
const ROB_ROY_LEAVE_OUT = new RegExp(`^(?:ROB ROY|By Sir Walter Scott|END OF VOLUME ONE\\.)$|${ILLUSTRATIONS.source}`, 'u')

export const WORK = {
  id: 'rob-roy',
  title: 'Rob Roy',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1817,
  editions: [{
    id: 'gutenberg-rob-roy',
    resourceId: 'rob-roy',
    label: 'Project Gutenberg 7025 (the edition with Andrew Lang’s introduction)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: ROB_ROY_ASSETS[0].id,
    assetIds: [ROB_ROY_ASSETS[0].id],
    sections: ROB_ROY_SECTIONS,
    leaveOut: ROB_ROY_LEAVE_OUT,
    starredNotes: true,
    verseIndent: 8,
    characters: ITALIC_MARKS,
    spinePaths: [
      'advertisement', 'introduction', 'appendix-to-introduction', 'editors-introduction', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7',
      'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16', 'v1/c17', 'v2/c1', 'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5',
      'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/c16', 'v2/c17', 'v2/c18', 'v2/c19', 'v2/c20',
      'v2/c21', 'v2/c22', 'postscript', 'notes',
    ],
  }],
}

export const RESOURCE = {
  id: 'rob-roy',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'Scotland and England', startYear: 1715, endYear: 1715 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Rob Roy',
  summary: 'Walter Scott’s novel of the Jacobite rising of 1715 and the outlaw Rob Roy MacGregor, with Scott’s introduction and notes and Andrew Lang’s introduction.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7025',
  reviewedVersion: 'eBook #7025 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #7025 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832 and the editor Andrew Lang in 1912; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Rob Roy by Walter Scott, with an introduction by Andrew Lang; electronic text from Project Gutenberg.',
  scope: 'Scott’s advertisement, introduction and its appendix, the editor’s introduction, 39 chapters in two volumes, the postscript and Scott’s notes in 2,363 paragraphs and 190,130 words, with 74 notes',
  estimatedDownloadBytes: ROB_ROY_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Rob Roy reading', 'Rob Roy search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'rob-roy',
    editionId: 'gutenberg-rob-roy',
    books: 45,
    firstBook: 'advertisement',
    lastBook: 'notes',
    units: 2363,
    words: 190_130,
    footnotes: 74,
    divisionsSha256: '58843d2bd14b9e2a200e88568e403b644f183b29ee038263a0d5e65ee92d9dfd',
    title: 'Rob Roy, Complete, Illustrated',
    author: 'Sir Walter Scott',
    translator: '',
    samples: [
      ['advertisement', 1, 'When the Editor of the following volumes'],
      ['v2/c2', 1, 'Where longs to fall yon rifted spire,\nAs'],
      ['notes', 28, 'I do not know how this might stand in Mr'],
    ],
  },
  assets: ROB_ROY_ASSETS,
}
