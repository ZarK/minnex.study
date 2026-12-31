// The Annals of Tacitus: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TACITUS_ANNALS_ASSETS, DOWNLOAD_BYTES as TACITUS_ANNALS_DOWNLOAD_BYTES, SOURCE_COMMIT as TACITUS_ANNALS_SOURCE_COMMIT } from '../sources/tacitus-annals-source.mjs'

export const WORK = {
  id: 'tacitus-annals',
  title: 'The Annals',
  originalTitle: 'Ab excessu divi Augusti',
  authors: ['Tacitus'],
  originalLanguage: 'lat',
  firstPublished: 116,
  editions: [{
    id: 'latin-perseus-annals',
    resourceId: 'tacitus-annals',
    label: 'Latin text, ed. C. D. Fisher (Perseus TEI)',
    language: 'lat',
    format: 'perseus-tei',
    textAssetId: TACITUS_ANNALS_ASSETS[0].id,
    assetIds: [TACITUS_ANNALS_ASSETS[0].id],
    spinePaths: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b11', 'b12', 'b13', 'b14', 'b15', 'b16'],
  }],
}

export const RESOURCE = {
  id: 'tacitus-annals',
  shelf: { author: 'Tacitus', region: 'Europe', setting: 'The Roman Empire: Rome, Germania, Britain and Armenia', startYear: 14, endYear: 66 },
  kind: 'corpus',
  category: 'classical',
  language: 'lat',
  languageName: 'Latin',
  title: 'The Annals',
  summary: 'Tacitus’s history of Rome under Tiberius, Claudius and Nero: the surviving books, 1 to 6 and 11 to 16. In Latin, in C. D. Fisher’s Oxford text.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-latinLit/tree/master/data/phi1351/phi005',
  reviewedVersion: `canonical-latinLit at commit ${TACITUS_ANNALS_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-latinLit at commit ${TACITUS_ANNALS_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Tacitus wrote about 116 and C. D. Fisher, whose edition appeared in 1906, died in 1916. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'The Annals by Tacitus, edited by C. D. Fisher (Clarendon Press, 1906); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'The 12 surviving books, 1 to 6 and 11 to 16, in 721 chapters and 88,855 words, in Latin. Words the editor brackets stand in square brackets',
  estimatedDownloadBytes: TACITUS_ANNALS_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_500_000,
  dependentCapabilities: ['The Annals of Tacitus reading', 'The Annals of Tacitus search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tacitus-annals',
    editionId: 'latin-perseus-annals',
    books: 12,
    firstBook: 'b1',
    lastBook: 'b16',
    units: 721,
    words: 88855,
    footnotes: 1,
    divisionsSha256: '5fcfb1ff18f408ab73d5f72640fa1c66c7e58aa8200e807d34039ffa03bfbb12',
    title: 'Annales',
    author: 'Cornelius Tacitus',
    samples: [
      ['b1', 1, 'Vrbem Romam a principio reges habuere; l'],
      ['b11', 1, '… nam Valerium Asiaticum, bis consulem, '],
      ['b16', 35, 'Tum progressus in porticum illic a quaes'],
    ],
  },
  assets: TACITUS_ANNALS_ASSETS,
}
