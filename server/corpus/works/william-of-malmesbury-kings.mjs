// Chronicle of the Kings of England: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as WILLIAM_OF_MALMESBURY_KINGS_ASSETS, DOWNLOAD_BYTES as WILLIAM_OF_MALMESBURY_KINGS_DOWNLOAD_BYTES } from '../sources/william-of-malmesbury-kings-source.mjs'
export const WORK = {
  id: 'william-of-malmesbury-kings',
  title: 'Chronicle of the Kings of England',
  originalTitle: 'Gesta Regum Anglorum',
  authors: ['William of Malmesbury'],
  originalLanguage: 'lat',
  firstPublished: 1847,
  editions: [{
    id: 'sharpe-gutenberg-william-of-malmesbury-kings',
    resourceId: 'william-of-malmesbury-kings',
    label: 'Sharpe translation, Giles edition (Bohn 1847)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: WILLIAM_OF_MALMESBURY_KINGS_ASSETS[0].id,
    assetIds: [WILLIAM_OF_MALMESBURY_KINGS_ASSETS[0].id],
    // Books III and V name their one chapter in a smaller heading than the other books do.
    headingLevels: [[/^Of (?:William|Henry) the First/u, 3]],
    divisionLevels: [2, 3],
    leaveOutDivisions: ['INDEX.'],
    // The ebook sets the running head of every printed page ("[A.D. 1066.] BATTLE OF HASTINGS.")
    // between the paragraphs, as its transcriber's note says; they are not the chronicle's text.
    leaveOutClasses: ['sidenote'],
    spinePaths: [
      'editor-s-preface', 'translator-s-preface', 'author-s-epistle-to-robert-earl', 'preface', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6',
      'b2/prologue', 'b2/c1', 'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8', 'b2/c9', 'b2/c10', 'b2/c11', 'b2/c12', 'b2/c13',
      'b3/preface', 'b3/of-william-the-first-a-d', 'b4/preface', 'b4/c1', 'b4/c2', 'b5/preface', 'b5/of-henry-the-first-a-d',
      'modern-history/preface-addressed-to-robert-earl-of', 'modern-history/b1', 'modern-history/b2', 'modern-history/b3',
    ],
  }],
}

export const RESOURCE = {
  id: 'william-of-malmesbury-kings',
  shelf: { author: 'William of Malmesbury', region: 'Europe', setting: 'England', startYear: 449, endYear: 1142 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'Chronicle of the Kings of England',
  summary: 'William of Malmesbury’s history of the kings of England from the coming of the Saxons to 1120, with his Modern History to 1142, in John Sharpe’s English as J. A. Giles edited it.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/50778',
  reviewedVersion: 'eBook #50778 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #50778 as HTML, read on 2026-12-14',
  rights: 'Public domain: William of Malmesbury died about 1143, the translator John Sharpe in 1859 and the editor J. A. Giles in 1884; the Project Gutenberg license applies to the ebook file.',
  attribution: 'William of Malmesbury’s Chronicle of the Kings of England, translated by John Sharpe and edited by J. A. Giles (1847); electronic text from Project Gutenberg.',
  scope: 'The five books of the Kings and the three of the Modern History, with the prefaces in 651 paragraphs and 199,953 words, with 571 notes',
  estimatedDownloadBytes: WILLIAM_OF_MALMESBURY_KINGS_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Chronicle of the Kings of England reading', 'Chronicle of the Kings of England search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'william-of-malmesbury-kings',
    editionId: 'sharpe-gutenberg-william-of-malmesbury-kings',
    books: 35,
    firstBook: 'editor-s-preface',
    lastBook: 'modern-history/b3',
    units: 651,
    words: 199_953,
    footnotes: 571,
    divisionsSha256: 'f00d21288f69ab4d7f0a2c7bbf5657ca919802e7eb2490bb610f3d26046ecad2',
    title: 'The Project Gutenberg eBook of William of Malmesbury\'s Chronicle of the Kings of England, by J. A. Giles,.',
    samples: [
      ['editor-s-preface', 1, '“William of Malmesbury,” according to ar'],
      ['b2/c7', 1, 'In the year of our Lord’s incarnation 94'],
      ['modern-history/b3', 36, 'I would very willingly subjoin the manne'],
    ],
  },
  assets: WILLIAM_OF_MALMESBURY_KINGS_ASSETS,
}
