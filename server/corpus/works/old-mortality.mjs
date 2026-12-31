// Old Mortality: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as OLD_MORTALITY_ASSETS,
  DOWNLOAD_BYTES as OLD_MORTALITY_DOWNLOAD_BYTES,
} from '../sources/old-mortality-source.mjs'
import { ILLUSTRATIONS, ITALIC_MARKS, capitalsAsTitle, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// The two volumes number their chapters apart; the introductions, the conclusion, the peroration and
// the glossary stand outside them.
const OLD_MORTALITY_SECTIONS = [
  standsAlone(/^EDITOR’S INTRODUCTION TO OLD MORTALITY\.$/u, 'editors-introduction', 'Editor’s Introduction to Old Mortality'),
  standsAlone(/^INTRODUCTION TO THE TALES OF MY LANDLORD\.$/u, 'introduction-to-the-tales-of-my-landlord', 'Introduction to the Tales of My Landlord'),
  standsAlone(/^INTRODUCTION TO OLD MORTALITY\.$/u, 'introduction', 'Introduction to Old Mortality'),
  { pattern: /^VOLUME (I|II)\.$/u, part: (match) => `v${match[1].length}`, partTitle: (match) => `Volume ${match[1]}` },
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u, { titled: capitalsAsTitle, titledWhen: /^Preliminary\.$/u }),
  standsAlone(/^CONCLUSION\.$/u, 'conclusion', 'Conclusion'),
  standsAlone(/^PERORATION\.$/u, 'peroration', 'Peroration'),
  standsAlone(/^GLOSSARY\.$/u, 'glossary', 'Glossary', { eachLine: true }),
]
// The running title above the second volume, the plates and the printer's last line.
const OLD_MORTALITY_LEAVE_OUT = new RegExp(`^(?:OLD MORTALITY|By Walter Scott|THE END\\.)$|${ILLUSTRATIONS.source}`, 'u')

export const WORK = {
  id: 'old-mortality',
  title: 'Old Mortality',
  authors: ['Walter Scott'],
  originalLanguage: 'eng',
  firstPublished: 1816,
  editions: [{
    id: 'gutenberg-old-mortality',
    resourceId: 'old-mortality',
    label: 'Project Gutenberg 6941 (the edition with Andrew Lang’s introduction)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: OLD_MORTALITY_ASSETS[0].id,
    assetIds: [OLD_MORTALITY_ASSETS[0].id],
    sections: OLD_MORTALITY_SECTIONS,
    leaveOut: OLD_MORTALITY_LEAVE_OUT,
    verseIndent: 8,
    characters: ITALIC_MARKS,
    spinePaths: [
      'editors-introduction', 'introduction-to-the-tales-of-my-landlord', 'introduction', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7',
      'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16', 'v1/c17', 'v1/c18', 'v1/c19', 'v1/c20', 'v1/c21', 'v2/c1',
      'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/c16',
      'v2/c17', 'v2/c18', 'v2/c19', 'v2/c20', 'v2/c21', 'v2/c22', 'v2/c23', 'conclusion', 'peroration', 'glossary',
    ],
  }],
}

export const RESOURCE = {
  id: 'old-mortality',
  shelf: { author: 'Walter Scott', region: 'Europe', setting: 'Scotland', startYear: 1679, endYear: 1689 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Old Mortality',
  summary: 'Walter Scott’s novel of the Covenanters’ rising of 1679, from Drumclog and Bothwell Bridge to the Revolution, with Scott’s introductions and Andrew Lang’s.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6941',
  reviewedVersion: 'eBook #6941 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #6941 as plain text, read on 2026-12-14',
  rights: 'Public domain: Walter Scott died in 1832 and the editor Andrew Lang in 1912; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Old Mortality by Walter Scott, with an introduction by Andrew Lang; electronic text from Project Gutenberg.',
  scope: 'The editor’s introduction, Scott’s two introductions, 44 chapters in two volumes, the conclusion, the peroration and the glossary in 2,802 paragraphs and 177,909 words, with 31 notes',
  estimatedDownloadBytes: OLD_MORTALITY_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Old Mortality reading', 'Old Mortality search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'old-mortality',
    editionId: 'gutenberg-old-mortality',
    books: 50,
    firstBook: 'editors-introduction',
    lastBook: 'glossary',
    units: 2802,
    words: 177_909,
    footnotes: 31,
    divisionsSha256: '50352e44f7c4978ed1f126a4b46b96e7eee55211954f3fe488fec165ff86d9dc',
    title: 'Old Mortality',
    author: 'Sir Walter Scott',
    translator: '',
    samples: [
      ['editors-introduction', 1, 'The origin of “Old Mortality,” perhaps t'],
      ['v2/c2', 1, 'Got with much ease—now merrily to horse.'],
      ['glossary', 334, 'yoked.'],
    ],
  },
  assets: OLD_MORTALITY_ASSETS,
}
