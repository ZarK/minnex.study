// The History of England from the Accession of James II: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MACAULAY_HISTORY_OF_ENGLAND_VOLUME_1 } from '../sources/macaulay-history-of-england-v1-source.mjs'
import { ASSETS as MACAULAY_HISTORY_OF_ENGLAND_VOLUME_2 } from '../sources/macaulay-history-of-england-v2-source.mjs'
import { ASSETS as MACAULAY_HISTORY_OF_ENGLAND_VOLUME_3 } from '../sources/macaulay-history-of-england-v3-source.mjs'
import { ASSETS as MACAULAY_HISTORY_OF_ENGLAND_VOLUME_4 } from '../sources/macaulay-history-of-england-v4-source.mjs'
import { ASSETS as MACAULAY_HISTORY_OF_ENGLAND_VOLUME_5 } from '../sources/macaulay-history-of-england-v5-source.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const MACAULAY_HISTORY_OF_ENGLAND_ASSETS = volumeAssets(MACAULAY_HISTORY_OF_ENGLAND_VOLUME_1, MACAULAY_HISTORY_OF_ENGLAND_VOLUME_2, MACAULAY_HISTORY_OF_ENGLAND_VOLUME_3, MACAULAY_HISTORY_OF_ENGLAND_VOLUME_4, MACAULAY_HISTORY_OF_ENGLAND_VOLUME_5)
const MACAULAY_HISTORY_OF_ENGLAND_DOWNLOAD_BYTES = MACAULAY_HISTORY_OF_ENGLAND_ASSETS.reduce((total, asset) => total + asset.bytes, 0)
export const WORK = {
  id: 'macaulay-history-of-england',
  title: 'The History of England from the Accession of James II',
  authors: ['Thomas Babington Macaulay'],
  originalLanguage: 'eng',
  firstPublished: 1848,
  editions: [{
    id: 'gutenberg-macaulay-history-of-england',
    resourceId: 'macaulay-history-of-england',
    label: 'Porter & Coates, 5 vols',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I' },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II' },
      { assetId: 'volume-3', part: 'v3', title: 'Volume III' },
      { assetId: 'volume-4', part: 'v4', title: 'Volume IV' },
      { assetId: 'volume-5', part: 'v5', title: 'Volume V' },
    ],
    assetIds: MACAULAY_HISTORY_OF_ENGLAND_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: ['DETAILED CONTENTS'],
    spinePaths: [
      'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v3/c11', 'v3/c12', 'v3/c13', 'v3/c14', 'v3/c15',
      'v3/c16', 'v4/c17', 'v4/c18', 'v4/c19', 'v4/c20', 'v4/c21', 'v4/c22', 'v5/preface-to-the-fifth-volume', 'v5/c23', 'v5/c24', 'v5/c25',
    ],
  }],
}

export const RESOURCE = {
  id: 'macaulay-history-of-england',
  shelf: { author: 'Thomas Babington Macaulay', region: 'Europe', setting: 'England, Scotland and Ireland', startYear: 1685, endYear: 1702 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'The History of England from the Accession of James II',
  summary: 'Macaulay’s history of England from the accession of James II in 1685 through the Revolution to the death of William III, in 25 chapters; the fifth volume was printed after his death.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1468',
  reviewedVersion: 'eBooks #1468, #2439, #2612, #2613 and #2614 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #1468, #2439, #2612, #2613 and #2614 as HTML, read on 2026-12-14',
  rights: 'Public domain: Thomas Babington Macaulay died in 1859 and Lady Trevelyan, who saw the fifth volume through the press, in 1873; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The History of England from the Accession of James II by Thomas Babington Macaulay; electronic text from Project Gutenberg.',
  scope: '25 chapters in five volumes in 3,765 paragraphs and 977,420 words, with 2,811 notes',
  estimatedDownloadBytes: MACAULAY_HISTORY_OF_ENGLAND_DOWNLOAD_BYTES,
  requiredDiskBytes: 20_000_000,
  dependentCapabilities: ['The History of England from the Accession of James II reading', 'The History of England from the Accession of James II search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'macaulay-history-of-england',
    editionId: 'gutenberg-macaulay-history-of-england',
    books: 26,
    firstBook: 'v1/c1',
    lastBook: 'v5/c25',
    units: 3765,
    words: 977_420,
    footnotes: 2811,
    divisionsSha256: '46512fee2413d5b3cdc0f57742656f12d6a07298a6cfee3fcc3b2276537f3ec2',
    title: 'The History of England from the Accession of James II., Volume 1/5 | Project Gutenberg',
    samples: [
      ['v1/c1', 1, 'I PURPOSE to write the history of Englan'],
      ['v3/c14', 1, 'Disputes in the English Parliament—The A'],
      ['v5/c25', 76, 'When his remains were laid out, it was f'],
    ],
  },
  assets: MACAULAY_HISTORY_OF_ENGLAND_ASSETS,
}
