// Slave of the Huns: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as A_LATHATATLAN_EMBER_ASSETS, DOWNLOAD_BYTES as A_LATHATATLAN_EMBER_DOWNLOAD_BYTES } from '../sources/a-lathatatlan-ember-source.mjs'

export const WORK = {
  id: 'a-lathatatlan-ember',
  title: 'Slave of the Huns',
  originalTitle: 'A láthatatlan ember',
  authors: ['Géza Gárdonyi'],
  originalLanguage: 'hun',
  firstPublished: 1902,
  editions: [{
    id: 'hungarian-gutenberg-a-lathatatlan-ember',
    resourceId: 'a-lathatatlan-ember',
    label: 'A láthatatlan ember (Project Gutenberg 57477)',
    language: 'hun',
    format: 'gutenberg-html',
    textAssetId: A_LATHATATLAN_EMBER_ASSETS[0].id,
    assetIds: [A_LATHATATLAN_EMBER_ASSETS[0].id],
    // The file sets all its notes in one block.
    noteParagraphs: true,
    spinePaths: [
      'gardonyi-geza', 'eloszo-a-mely-utoszonak-is-olvashato', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8',
      'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23',
      'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38',
      'c39', 'c40', 'c41', 'c42', 'c43', 'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51', 'c52', 'c53',
      'c54', 'c55', 'c56', 'c57', 'c58', 'c59', 'c60', 'c61', 'c62', 'c63', 'c64', 'c70', 'c71',
    ],
  }],
}

export const RESOURCE = {
  id: 'a-lathatatlan-ember',
  shelf: { author: 'Géza Gárdonyi', region: 'Europe', setting: 'Constantinople and Attila’s court on the Pannonian plain', startYear: 448, endYear: 453 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'hun',
  languageName: 'Hungarian',
  title: 'Slave of the Huns',
  summary: 'Géza Gárdonyi’s novel of a Greek slave at the court of Attila, from Priscus’s embassy to the king’s death. In the Hungarian of the original, with Aladár Schöpflin’s introduction.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/57477',
  reviewedVersion: 'eBook #57477 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #57477 as HTML, read on 2026-12-14',
  rights: 'Public domain: Géza Gárdonyi died in 1922, Kálmán Mikszáth, who edited the series, in 1910, and Aladár Schöpflin, who wrote the introduction, in 1950; the Project Gutenberg license applies to the ebook file.',
  attribution: 'A láthatatlan ember by Géza Gárdonyi, with an introduction by Aladár Schöpflin; electronic text from Project Gutenberg.',
  scope: 'Schöpflin’s introduction, the foreword and 66 chapters, numbered I to LXXI as printed, in 3,788 paragraphs and 74,520 words, in Hungarian, with 3 notes',
  estimatedDownloadBytes: A_LATHATATLAN_EMBER_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Slave of the Huns reading', 'Slave of the Huns search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'a-lathatatlan-ember',
    editionId: 'hungarian-gutenberg-a-lathatatlan-ember',
    books: 68,
    firstBook: 'gardonyi-geza',
    lastBook: 'c71',
    units: 3788,
    words: 74_520,
    footnotes: 3,
    divisionsSha256: '992ac13a2fc2cafd1837892723e6126ed724c1e1458f7039954fd69beb726a5f',
    title: 'A láthatatlan ember',
    author: 'Géza Gárdonyi',
    samples: [
      ['gardonyi-geza', 1, 'A kilenczvenes évek elején a tehetséges '],
      ['c33', 1, 'Egy esős napon, a mikor nem gyakoroltunk'],
      ['c71', 49, 'VÉGE.'],
    ],
  },
  assets: A_LATHATATLAN_EMBER_ASSETS,
}
