// Agricola: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TACITUS_AGRICOLA_ASSETS, DOWNLOAD_BYTES as TACITUS_AGRICOLA_DOWNLOAD_BYTES, SOURCE_COMMIT as TACITUS_AGRICOLA_SOURCE_COMMIT } from '../sources/tacitus-agricola-source.mjs'
import { divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'tacitus-agricola',
  title: 'Agricola',
  originalTitle: 'De vita et moribus Iulii Agricolae',
  authors: ['Tacitus'],
  originalLanguage: 'lat',
  firstPublished: 98,
  editions: [{
    id: 'latin-perseus-agricola',
    resourceId: 'tacitus-agricola',
    label: 'Latin text, ed. H. Furneaux (Perseus TEI)',
    language: 'lat',
    format: 'perseus-tei',
    textAssetId: TACITUS_AGRICOLA_ASSETS[0].id,
    assetIds: [TACITUS_AGRICOLA_ASSETS[0].id],
    spinePaths: [
      ...divisionRun('c', 1, 46),
    ],
  }],
}

export const RESOURCE = {
  id: 'tacitus-agricola',
  shelf: { author: 'Tacitus', region: 'Europe', setting: 'Roman Britain and Caledonia', startYear: 40, endYear: 93 },
  kind: 'corpus',
  category: 'classical',
  language: 'lat',
  languageName: 'Latin',
  title: 'Agricola',
  summary: 'Tacitus’s life of his father-in-law Agricola, governor of Britain, with his account of the island and its peoples. In Latin, in Henry Furneaux’s Oxford text.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-latinLit/tree/master/data/phi1351/phi001',
  reviewedVersion: `canonical-latinLit at commit ${TACITUS_AGRICOLA_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-latinLit at commit ${TACITUS_AGRICOLA_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Tacitus wrote about 98 and Furneaux’s edition appeared in 1899 and 1900. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Agricola by Tacitus, edited by Henry Furneaux (Clarendon Press, 1899 to 1900); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: '46 chapters in 213 sections and 6,734 words, in Latin. Words the editor brackets stand in square brackets',
  estimatedDownloadBytes: TACITUS_AGRICOLA_DOWNLOAD_BYTES,
  requiredDiskBytes: 500_000,
  dependentCapabilities: ['Agricola reading', 'Agricola search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tacitus-agricola',
    editionId: 'latin-perseus-agricola',
    books: 46,
    firstBook: 'c1',
    lastBook: 'c46',
    units: 213,
    words: 6734,
    footnotes: 0,
    divisionsSha256: '3d452ef2f6bd848aab4e4ea933633e9b6f0e84bbe68bd77b43a1da78bdfea501',
    title: 'Vita Agricolae',
    author: 'Cornelius Tacitus',
    samples: [
      ['c1', 1, 'Clarorum virorum facta moresque posteris'],
      ['c24', 1, 'Quinto expeditionum anno nave prima tran'],
      ['c46', 4, 'quidquid ex Agricola amavimus, quidquid '],
    ],
  },
  assets: TACITUS_AGRICOLA_ASSETS,
}
