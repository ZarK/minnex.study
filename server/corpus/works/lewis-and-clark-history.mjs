// History of the Expedition under the Command of Captains Lewis and Clark: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/lewis-and-clark-history-source.mjs'

export const WORK = {
  id: 'lewis-and-clark-history',
  title: 'History of the Expedition under the Command of Captains Lewis and Clark',
  authors: ['Meriwether Lewis', 'William Clark', 'Nicholas Biddle'],
  originalLanguage: 'eng',
  firstPublished: 1814,
  editions: [{
    id: 'gutenberg-lewis-and-clark-history',
    resourceId: 'lewis-and-clark-history',
    label: 'Bradford and Inskeep edition of 1814 (Project Gutenberg 16565 and 52442)',
    language: 'eng',
    format: 'gutenberg-html',
    // The title page and the contents of each volume hold no reading text. The first chapter is set smaller than
    // the rest, under the running title. The distances and the count of the western nations are tables of the book.
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I', divisionLevels: [2, 3], outerDivisions: ['CHAP. I.'], leaveOutDivisions: ['OF', 'CAPTAINS LEWIS AND CLARK,', 'THE SOURCES OF THE MISSOURI,', 'ACROSS THE ROCKY MOUNTAINS', 'RIVER COLUMBIA TO THE PACIFIC OCEAN.', 'CONTENTS.', 'VOL. I.'] },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II', divisionLevels: [2, 3], leaveOutDivisions: ['CONTENTS'], tableDivisions: ['A summary statement of the rivers, creeks, and most remarkable places, their distances from each other, &c. their distances from the Mississippi, ascending the Missouri, across the Rocky mountains, and down the Columbia to the Pacific ocean, as was explored in the years 1804, 5, and 6, by captains Lewis and Clarke.', 'ESTIMATE OF THE WESTERN INDIANS.'] },
    ],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/preface', 'v1/life-of-captain-lewis', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7',
      'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16', 'v1/c17', 'v2/c1',
      'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13',
      'v2/c14', 'v2/c15', 'v2/c16', 'v2/c17', 'v2/c18', 'v2/c19', 'v2/appendix/opening',
      'v2/appendix/time-to-which-licenses-shall-extend', 'v2/appendix/summary-statement-of-the-rivers-creeks',
      'v2/appendix/estimate-of-the-western-indians', 'v2/appendix/thermometrical-observations-showing-also-the',
    ],
  }],
}

export const RESOURCE = {
  id: 'lewis-and-clark-history',
  shelf: { author: 'Meriwether Lewis; William Clark', region: 'North America', setting: 'The Missouri, the Rocky Mountains and the Columbia to the Pacific', startYear: 1804, endYear: 1806 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'History of the Expedition of Lewis and Clark',
  summary: 'The first published account of the Lewis and Clark expedition up the Missouri and over the Rocky Mountains to the Pacific, written from the captains’ journals by Nicholas Biddle and seen through the press by Paul Allen, with Jefferson’s life of Lewis.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/16565',
  reviewedVersion: 'eBooks #16565 and #52442 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #16565 and #52442 as HTML, read on 2026-12-14',
  rights: 'Public domain: Meriwether Lewis died in 1809, William Clark in 1838, Nicholas Biddle in 1844, Paul Allen in 1826 and Thomas Jefferson, who wrote the life of Lewis, in 1826; the Project Gutenberg license applies to the ebook files.',
  attribution: 'History of the Expedition under the Command of Captains Lewis and Clark, by Meriwether Lewis and William Clark, prepared for the press by Paul Allen (1814); electronic text from Project Gutenberg.',
  scope: 'The preface, the life of Captain Lewis, 36 chapters in two volumes and the appendix in 2,968 paragraphs and 365,618 words, with 4 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 11_000_000,
  dependentCapabilities: ['History of the Expedition of Lewis and Clark reading', 'History of the Expedition of Lewis and Clark search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'lewis-and-clark-history',
    editionId: 'gutenberg-lewis-and-clark-history',
    books: 43,
    firstBook: 'v1/preface',
    lastBook: 'v2/appendix/thermometrical-observations-showing-also-the',
    units: 2968,
    words: 365_618,
    footnotes: 4,
    divisionsSha256: '6d60b269dd21fe414f753bd8c328c35e94fa3f4de66d98fdca702a272ee82e28',
    title: 'History of the Expedition under the Command of Captains Lewis and Clark, Vol. I.',
    author: 'Meriwether Lewis and William Clark',
    samples: [
      ['v1/preface', 1, 'In presenting these volumes to the publi'],
      ['v2/c3', 1, 'First appearance of tide water in the Co'],
      ['v2/appendix/thermometrical-observations-showing-also-the', 1089, 'August · 22 · The rains which have falle'],
    ],
  },
  assets: ASSETS,
}
