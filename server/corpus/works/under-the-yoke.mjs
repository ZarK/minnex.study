// Under the Yoke: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as UNDER_THE_YOKE_ASSETS, DOWNLOAD_BYTES as UNDER_THE_YOKE_DOWNLOAD_BYTES } from '../sources/under-the-yoke-source.mjs'

export const WORK = {
  id: 'under-the-yoke',
  title: 'Under the Yoke',
  originalTitle: 'Под игото',
  authors: ['Ivan Vazov'],
  originalLanguage: 'bul',
  firstPublished: 1894,
  editions: [{
    id: 'bulgarian-chitanka-under-the-yoke',
    resourceId: 'under-the-yoke',
    label: 'Под игото (Chitanka)',
    language: 'bul',
    format: 'sfb',
    textAssetId: UNDER_THE_YOKE_ASSETS[0].id,
    assetIds: [UNDER_THE_YOKE_ASSETS[0].id],
    // Two notes of a later publisher, who is not named.
    leaveOutNotes: /\(Бележка от издателя\)|^Това лице, както и Хаджи Смион/u,
    spinePaths: [
      'p1/c1', 'p1/c2', 'p1/c3', 'p1/c4', 'p1/c5', 'p1/c6', 'p1/c7', 'p1/c8', 'p1/c9', 'p1/c10', 'p1/c11',
      'p1/c12', 'p1/c13', 'p1/c14', 'p1/c15', 'p1/c16', 'p1/c17', 'p1/c18', 'p1/c19', 'p1/c20', 'p1/c21', 'p1/c22',
      'p1/c23', 'p1/c24', 'p1/c25', 'p1/c26', 'p1/c27', 'p1/c28', 'p1/c29', 'p1/c30', 'p1/c31', 'p1/c32', 'p1/c33',
      'p1/c34', 'p1/c35', 'p2/c1', 'p2/c2', 'p2/c3', 'p2/c4', 'p2/c5', 'p2/c6', 'p2/c7', 'p2/c8', 'p2/c9',
      'p2/c10', 'p2/c11', 'p2/c12', 'p2/c13', 'p2/c14', 'p2/c15', 'p2/c16', 'p2/c17', 'p2/c18', 'p2/c19', 'p2/c20',
      'p2/c21', 'p2/c22', 'p2/c23', 'p2/c24', 'p2/c25', 'p2/c26', 'p2/c27', 'p2/c28', 'p2/c29', 'p2/c30', 'p2/c31',
      'p2/c32', 'p2/c33', 'p2/c34', 'p2/c35', 'p2/c36', 'p2/c37', 'p3/c1', 'p3/c2', 'p3/c3', 'p3/c4', 'p3/c5',
      'p3/c6', 'p3/c7', 'p3/c8', 'p3/c9', 'p3/c10', 'p3/c11', 'p3/c12', 'p3/c13', 'p3/c14', 'p3/c15', 'p3/c16',
    ],
  }],
}

export const RESOURCE = {
  id: 'under-the-yoke',
  shelf: { author: 'Ivan Vazov', region: 'Europe', setting: 'Bulgaria under Ottoman rule', startYear: 1875, endYear: 1876 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'bul',
  languageName: 'Bulgarian',
  title: 'Under the Yoke',
  summary: 'Ivan Vazov’s novel of a Bulgarian town on the eve of the April Uprising of 1876 and of its defeat. In the Bulgarian of the original.',
  sourceName: 'Chitanka (Моята библиотека)',
  sourceUrl: 'https://chitanka.info/text/3753-pod-igoto',
  reviewedVersion: 'Chitanka’s own text of the work (SFB, version 0.3), read on 2026-12-14',
  publishedVersion: 'Chitanka’s own text of the work (SFB, version 0.3), read on 2026-12-14',
  rights: 'Public domain: Ivan Vazov died in 1921, and Chitanka marks the text as public domain. Two notes added by a later publisher are left out.',
  attribution: 'Под игото (Under the Yoke) by Ivan Vazov; electronic text from Chitanka (chitanka.info), after Slovoto.',
  scope: 'Three parts in 88 chapters, 4,881 paragraphs and 126,530 words, in Bulgarian',
  estimatedDownloadBytes: UNDER_THE_YOKE_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Under the Yoke reading', 'Under the Yoke search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'under-the-yoke',
    editionId: 'bulgarian-chitanka-under-the-yoke',
    books: 88,
    firstBook: 'p1/c1',
    lastBook: 'p3/c16',
    units: 4881,
    words: 126_530,
    footnotes: 0,
    divisionsSha256: 'dc7931d68fc4d30eedd65ffd1401738ea55c3758ea15896093f60a51f4560671',
    title: 'Под игото',
    author: 'Иван Вазов',
    samples: [
      ['p1/c1', 1, 'Тая прохладна майска вечер чорбаджи Марк'],
      ['p2/c10', 1, 'Навън беше се стъмнило съвършено.'],
      ['p3/c16', 18, 'Одеса, 1888 г.'],
    ],
  },
  assets: UNDER_THE_YOKE_ASSETS,
}
