// In Northern Mists: Arctic Exploration in Early Times: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as IN_NORTHERN_MISTS_ASSETS, DOWNLOAD_BYTES as IN_NORTHERN_MISTS_DOWNLOAD_BYTES } from '../sources/in-northern-mists-source.mjs'

export const WORK = {
  id: 'in-northern-mists',
  title: 'In Northern Mists: Arctic Exploration in Early Times',
  originalTitle: 'Nord i tåkeheimen',
  authors: ['Fridtjof Nansen'],
  originalLanguage: 'nob',
  firstPublished: 1911,
  editions: [{
    id: 'chater-gutenberg-in-northern-mists',
    resourceId: 'in-northern-mists',
    label: 'Chater translation (Project Gutenberg 40633 and 40634)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: IN_NORTHERN_MISTS_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: IN_NORTHERN_MISTS_ASSETS[1].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: IN_NORTHERN_MISTS_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: [
      'CONTENTS',
      'INDEX',
    ],
    outermostDivisions: ['CONTENTS', 'INDEX'],
    keepDivisions: [
      'LIST OF THE MORE IMPORTANT WORKS REFERRED TO',
    ],
    spinePaths: [
      'v1/preface', 'v1/introduction', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v2/c9', 'v2/c10', 'v2/c11',
      'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/conclusion', 'v2/list-of-the-more-important-works',
    ],
  }],
}

export const RESOURCE = {
  id: 'in-northern-mists',
  shelf: { author: 'Fridtjof Nansen', region: 'Europe', setting: 'The North Atlantic and the Arctic, from Pytheas to the Norse voyages to Greenland and Wineland', startYear: -330, endYear: 1500 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'In Northern Mists: Arctic Exploration in Early Times',
  summary: 'Fridtjof Nansen’s history of what was known of the north from antiquity to the close of the Middle Ages: Pytheas and Thule, the Norse settlement of Iceland and Greenland, the Wineland voyages, and the maps and sagas that record them. In Arthur G. Chater’s English translation of 1911.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/40633',
  reviewedVersion: 'eBooks #40633 and #40634 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #40633 and #40634 as HTML, read on 2026-12-14',
  rights: 'Public domain: Fridtjof Nansen died in 1930 and the translator Arthur G. Chater in 1951; the Project Gutenberg license applies to the ebook files.',
  attribution: 'In Northern Mists by Fridtjof Nansen, translated by Arthur G. Chater; electronic text from Project Gutenberg.',
  scope: '2 volumes: a preface, an introduction, 15 chapters, a conclusion and the list of works referred to in 2,509 paragraphs and 242,637 words',
  estimatedDownloadBytes: IN_NORTHERN_MISTS_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['In Northern Mists: Arctic Exploration in Early Times reading', 'In Northern Mists: Arctic Exploration in Early Times search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'in-northern-mists',
    editionId: 'chater-gutenberg-in-northern-mists',
    books: 20,
    firstBook: 'v1/preface',
    lastBook: 'v2/list-of-the-more-important-works',
    units: 2509,
    words: 242_637,
    footnotes: 749,
    divisionsSha256: 'd8859656c1caab2bf4f5da65061755c976467c791886a4a8f23510b6c057ee50',
    title: 'In Northern Mists, by Fridtjof Nansen—A Project Gutenberg eBook',
    samples: [
      ['v1/preface', 1, 'This book owes its existence in the firs'],
      ['v1/c9', 1, 'WINELAND THE GOOD, THE FORTUNATE ISLES, '],
      ['v2/list-of-the-more-important-works', 339, '1909 ZIMMER (H.): Über direkte Handelsve'],
    ],
  },
  assets: IN_NORTHERN_MISTS_ASSETS,
}
