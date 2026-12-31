// The Malay Archipelago: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MALAY_ARCHIPELAGO_ASSETS, DOWNLOAD_BYTES as MALAY_ARCHIPELAGO_DOWNLOAD_BYTES } from '../sources/malay-archipelago-source.mjs'

export const WORK = {
  id: 'malay-archipelago',
  title: 'The Malay Archipelago',
  authors: ['Alfred Russel Wallace'],
  originalLanguage: 'eng',
  firstPublished: 1869,
  editions: [{
    id: 'gutenberg-malay-archipelago',
    resourceId: 'malay-archipelago',
    label: 'Project Gutenberg 2530 and 2539',
    language: 'eng',
    format: 'gutenberg-html',
    encoding: 'declared',
    volumes: [
      { assetId: MALAY_ARCHIPELAGO_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: MALAY_ARCHIPELAGO_ASSETS[1].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: MALAY_ARCHIPELAGO_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: [
      'By Alfred Russel Wallace',
      'by Alfred R. Wallace',
    ],
    spinePaths: [
      'v1/malay-archipelago-volume-i-of-ii/preface', 'v1/malay-archipelago/c1', 'v1/malay-archipelago/c2', 'v1/malay-archipelago/c3',
      'v1/malay-archipelago/c4', 'v1/malay-archipelago/c5', 'v1/malay-archipelago/c6', 'v1/malay-archipelago/c7', 'v1/malay-archipelago/c8',
      'v1/malay-archipelago/c9', 'v1/malay-archipelago/c10', 'v1/malay-archipelago/c11', 'v1/malay-archipelago/c12', 'v1/malay-archipelago/c13',
      'v1/malay-archipelago/c14', 'v1/malay-archipelago/c15', 'v1/malay-archipelago/c16', 'v1/malay-archipelago/c17', 'v1/malay-archipelago/c18',
      'v1/malay-archipelago/c19', 'v1/malay-archipelago/c20', 'v2/c21', 'v2/c22', 'v2/c23', 'v2/c24', 'v2/c25', 'v2/c26', 'v2/c27', 'v2/c28',
      'v2/c29', 'v2/c30', 'v2/c31', 'v2/c32', 'v2/c33', 'v2/c34', 'v2/c35', 'v2/c36', 'v2/c37', 'v2/c38', 'v2/c39', 'v2/c40',
    ],
  }],
}

export const RESOURCE = {
  id: 'malay-archipelago',
  shelf: { author: 'Alfred Russel Wallace', region: 'Asia', setting: 'Malay Peninsula, Borneo, Java, Celebes, the Moluccas and New Guinea', startYear: 1854, endYear: 1862 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Malay Archipelago',
  summary: 'Alfred Russel Wallace’s eight years of travel and collecting from Singapore to New Guinea, island by island, with the orangutan, the birds of paradise and the natural history of each group.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/2530',
  reviewedVersion: 'eBooks #2530 and #2539 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #2530 and #2539 as HTML, read on 2026-12-14',
  rights: 'Public domain: Alfred Russel Wallace died in 1913; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The Malay Archipelago by Alfred Russel Wallace; electronic text from Project Gutenberg.',
  scope: '2 volumes: a preface and 40 chapters in 1,126 paragraphs and 223,144 words',
  estimatedDownloadBytes: MALAY_ARCHIPELAGO_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_500_000,
  dependentCapabilities: ['The Malay Archipelago reading', 'The Malay Archipelago search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'malay-archipelago',
    editionId: 'gutenberg-malay-archipelago',
    books: 41,
    firstBook: 'v1/malay-archipelago-volume-i-of-ii/preface',
    lastBook: 'v2/c40',
    units: 1126,
    words: 223_144,
    footnotes: 0,
    divisionsSha256: 'aa99fcbc817b1febb474a0975226801c159d31b3af8d3455163313f221d586b6',
    title: 'The Malay Archipelago',
    author: 'Alfred Russell Wallace',
    samples: [
      ['v1/malay-archipelago-volume-i-of-ii/preface', 1, 'My readers will naturally ask why I have'],
      ['v1/malay-archipelago/c20', 1, 'TWENTY hours from Banda brought us to Am'],
      ['v2/c40', 45, 'THOSE who believe that our social condit'],
    ],
  },
  assets: MALAY_ARCHIPELAGO_ASSETS,
}
