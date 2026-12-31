// Taras Bulba: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TARAS_BULBA_ASSETS, DOWNLOAD_BYTES as TARAS_BULBA_DOWNLOAD_BYTES } from '../sources/taras-bulba-source.mjs'

export const WORK = {
  id: 'taras-bulba',
  title: 'Taras Bulba',
  originalTitle: 'Тарас Бульба',
  authors: ['Nikolai Gogol'],
  originalLanguage: 'rus',
  firstPublished: 1835,
  editions: [{
    id: 'gutenberg-taras-bulba',
    resourceId: 'taras-bulba',
    label: 'Everyman’s Library translation (Project Gutenberg 1197)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: TARAS_BULBA_ASSETS[0].id,
    assetIds: [TARAS_BULBA_ASSETS[0].id],
    // The file is a volume of tales with a later introduction: the Work is the tale between these headings.
    readFrom: 'TARAS BULBA',
    readUntil: 'ST. JOHN’S EVE',
    spinePaths: [
      'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12',
    ],
  }],
}

export const RESOURCE = {
  id: 'taras-bulba',
  shelf: { author: 'Nikolai Gogol', region: 'Europe', setting: 'Ukraine and Poland', startYear: 1620, endYear: 1640 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Taras Bulba',
  summary: 'Nikolai Gogol’s tale of the old Zaporozhian Cossack Taras Bulba and his two sons at war with Poland, in the revised version of 1842.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1197',
  reviewedVersion: 'eBook #1197 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #1197 as HTML, read on 2026-12-14',
  rights: 'Public domain: Nikolai Gogol died in 1852; the English translation was issued in Everyman’s Library without a translator’s name, so it is free in the United States and, as an anonymous work published more than seventy years ago, in Norway. The Project Gutenberg license applies to the ebook file. The introduction by John Cournos and the other tales in the file are not read.',
  attribution: 'Taras Bulba by Nikolai Gogol, in the translation of Everyman’s Library; electronic text from Project Gutenberg.',
  scope: '12 chapters in 564 paragraphs and 46,424 words',
  estimatedDownloadBytes: TARAS_BULBA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Taras Bulba reading', 'Taras Bulba search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'taras-bulba',
    editionId: 'gutenberg-taras-bulba',
    books: 12,
    firstBook: 'c1',
    lastBook: 'c12',
    units: 564,
    words: 46_424,
    footnotes: 0,
    divisionsSha256: 'cc02a2aa0e641074cc2f8470f183dd9ddad508f69b8be4e38a273eec7616b596',
    title: 'Taras Bulba and Other Tales, by Nikolai Vasilievich Gogol',
    samples: [
      ['c1', 1, '“Turn round, my boy! How ridiculous you '],
      ['c7', 1, 'Noise and movement were rife in the Zapo'],
      ['c12', 21, 'Broad is the river Dniester, and in it a'],
    ],
  },
  assets: TARAS_BULBA_ASSETS,
}
