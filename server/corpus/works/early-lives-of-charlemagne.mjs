// Early Lives of Charlemagne by Eginhard and the Monk of St Gall: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as EARLY_LIVES_OF_CHARLEMAGNE_ASSETS,
  DOWNLOAD_BYTES as EARLY_LIVES_OF_CHARLEMAGNE_DOWNLOAD_BYTES,
} from '../sources/early-lives-of-charlemagne-source.mjs'

export const WORK = {
  id: 'early-lives-of-charlemagne',
  title: 'Early Lives of Charlemagne by Eginhard and the Monk of St Gall',
  originalTitle: 'Vita Karoli Magni; Gesta Karoli Magni',
  authors: ['Einhard', 'Notker the Stammerer'],
  originalLanguage: 'lat',
  firstPublished: 1905,
  editions: [{
    id: 'grant-gutenberg-early-lives-of-charlemagne',
    resourceId: 'early-lives-of-charlemagne',
    label: 'Grant translation (De La More Press 1905)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: EARLY_LIVES_OF_CHARLEMAGNE_ASSETS[0].id,
    assetIds: [EARLY_LIVES_OF_CHARLEMAGNE_ASSETS[0].id],
    spinePaths: [
      'introduction',
      'life-of-charlemagne-by-eginhard/prologue-of-walafrid',
      'life-of-charlemagne-by-eginhard/life-of-the-emperor-charles-written',
      'life-of-charlemagne-by-eginhard/p1',
      'life-of-charlemagne-by-eginhard/p2',
      'life-of-charlemagne-by-the-monk/b1',
      'life-of-charlemagne-by-the-monk/b2',
    ],
  }],
}

export const RESOURCE = {
  id: 'early-lives-of-charlemagne',
  shelf: { author: 'Einhard; Notker the Stammerer', region: 'Europe', setting: 'Frankish Empire', startYear: 742, endYear: 814 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'Early Lives of Charlemagne',
  summary: 'Einhard’s life of Charlemagne, written by a man of his court, and the Monk of St Gall’s book of stories about him, in A. J. Grant’s English with his notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/48870',
  reviewedVersion: 'eBook #48870 as HTML, read on 2026-12-13',
  publishedVersion: 'eBook #48870 as HTML, read on 2026-12-13',
  rights: 'Public domain: Einhard and Notker wrote in the ninth century and the translator A. J. Grant died in 1948; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Early Lives of Charlemagne by Eginhard and the Monk of St Gall, translated by A. J. Grant (1905); electronic text from Project Gutenberg.',
  scope: 'The introduction, Einhard’s life in four parts and the Monk’s two books, in 235 paragraphs and 38,348 words, with 93 notes',
  estimatedDownloadBytes: EARLY_LIVES_OF_CHARLEMAGNE_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Early Lives of Charlemagne reading', 'Early Lives of Charlemagne search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'early-lives-of-charlemagne',
    editionId: 'grant-gutenberg-early-lives-of-charlemagne',
    books: 7,
    firstBook: 'introduction',
    lastBook: 'life-of-charlemagne-by-the-monk/b2',
    units: 235,
    words: 38_348,
    footnotes: 93,
    divisionsSha256: 'a339018ae27f3c411ee5b88361d8150fd3bea1521bb8fde9701ee67d936493de',
    title: 'Early Lives of Charlemagne',
    samples: [
      ['introduction', 1, 'The two “Lives” contrasted.—This volume '],
      ['life-of-charlemagne-by-eginhard/p1', 1, '5. Of all the wars that he waged that in'],
      ['life-of-charlemagne-by-the-monk/b2', 61, '[Here the MS. ends, and the further adve'],
    ],
  },
  assets: EARLY_LIVES_OF_CHARLEMAGNE_ASSETS,
}
