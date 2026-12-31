// The Histories of Tacitus: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TACITUS_HISTORIES_ASSETS, DOWNLOAD_BYTES as TACITUS_HISTORIES_DOWNLOAD_BYTES, SOURCE_COMMIT as TACITUS_HISTORIES_SOURCE_COMMIT } from '../sources/tacitus-histories-source.mjs'

export const WORK = {
  id: 'tacitus-histories',
  title: 'The Histories',
  originalTitle: 'Historiae',
  authors: ['Tacitus'],
  originalLanguage: 'lat',
  firstPublished: 105,
  editions: [{
    id: 'latin-perseus-tacitus-histories',
    resourceId: 'tacitus-histories',
    label: 'Latin text, ed. C. D. Fisher (Perseus TEI)',
    language: 'lat',
    format: 'perseus-tei',
    textAssetId: TACITUS_HISTORIES_ASSETS[0].id,
    assetIds: [TACITUS_HISTORIES_ASSETS[0].id],
    spinePaths: ['b1', 'b2', 'b3', 'b4', 'b5'],
  }],
}

export const RESOURCE = {
  id: 'tacitus-histories',
  shelf: { author: 'Tacitus', region: 'Europe', setting: 'The Roman Empire: Italy, Gaul, Germania and Judaea', startYear: 69, endYear: 70 },
  kind: 'corpus',
  category: 'classical',
  language: 'lat',
  languageName: 'Latin',
  title: 'The Histories',
  summary: 'Tacitus’s history of the year of the four emperors and the rise of the Flavians: the five books that survive. In Latin, in C. D. Fisher’s Oxford text.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-latinLit/tree/master/data/phi1351/phi004',
  reviewedVersion: `canonical-latinLit at commit ${TACITUS_HISTORIES_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-latinLit at commit ${TACITUS_HISTORIES_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Tacitus wrote about 105 and C. D. Fisher, whose edition appeared in 1911, died in 1916. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'The Histories by Tacitus, edited by C. D. Fisher (Clarendon Press, 1911); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'The 5 surviving books in 389 chapters and 51,437 words, in Latin. Words the editor brackets stand in square brackets',
  estimatedDownloadBytes: TACITUS_HISTORIES_DOWNLOAD_BYTES,
  requiredDiskBytes: 1_500_000,
  dependentCapabilities: ['The Histories of Tacitus reading', 'The Histories of Tacitus search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tacitus-histories',
    editionId: 'latin-perseus-tacitus-histories',
    books: 5,
    firstBook: 'b1',
    lastBook: 'b5',
    units: 389,
    words: 51437,
    footnotes: 0,
    divisionsSha256: 'fac46640c4e9c4a8bdcc3e13fb53bc2991dae861ba8161611352137ac47c6745',
    title: 'Historiae',
    author: 'Cornelius Tacitus',
    samples: [
      ['b1', 1, 'Initium mihi operis Servius Galba iterum'],
      ['b3', 1, 'Meliore fato fideque partium Flavianarum'],
      ['b5', 26, 'Non fefellit Civilem ea inclinatio et pr'],
    ],
  },
  assets: TACITUS_HISTORIES_ASSETS,
}
