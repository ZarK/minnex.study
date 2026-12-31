// Kransen: the Work, its edition, and the catalog entry the Library offers it under. The text was
// made by Minnex from the National Library of Norway's scan of the 1920 first edition; its measured
// character error rate stands in the header of the text and in the entry.

import { ASSETS as KRANSEN_ASSETS, DOWNLOAD_BYTES as KRANSEN_DOWNLOAD_BYTES } from '../sources/kransen-source.mjs'

const SERIES = { id: 'undset-kristin-lavransdatter', title: 'Kristin Lavransdatter', position: 1 }

// What was measured on the checked pages, as the text's header states it.
export const KRANSEN_ERROR_RATE = '0 errors in 20361 characters on 14 pages checked word by word against the scan'

export const WORK = {
  id: 'kransen',
  title: 'Kransen',
  authors: ['Sigrid Undset'],
  originalLanguage: 'nob',
  firstPublished: 1920,
  series: SERIES,
  editions: [{
    id: 'aschehoug-1920-nb-scan',
    resourceId: 'kransen',
    label: '1920 Aschehoug first edition (text made from the National Library of Norway scan)',
    language: 'nob',
    format: 'produced-text',
    textAssetId: 'text',
    assetIds: KRANSEN_ASSETS.map((asset) => asset.id),
    // The first chapter of the first part is printed under the part's title with no number of its own.
    spinePaths: [
      'p1/opening', 'p1/c2', 'p1/c3', 'p1/c4', 'p1/c5', 'p1/c6', 'p1/c7',
      'p2/c1', 'p2/c2', 'p2/c3', 'p2/c4', 'p2/c5', 'p2/c6', 'p2/c7', 'p2/c8',
      'p3/c1', 'p3/c2', 'p3/c3', 'p3/c4', 'p3/c5', 'p3/c6', 'p3/c7', 'p3/c8',
    ],
  }],
}

export const RESOURCE = {
  id: 'kransen',
  shelf: { author: 'Sigrid Undset', series: SERIES, region: 'Europe', setting: 'Norway', startYear: 1306, endYear: 1320 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'nob',
  languageName: 'Norwegian',
  title: 'Kransen',
  summary: `Sigrid Undset’s novel of Kristin’s childhood and youth in fourteenth-century Norway, the first part of Kristin Lavransdatter. In the Norwegian of the 1920 first edition. The text was made by Minnex from the scan of the book at the National Library of Norway, and its measured character error rate is ${KRANSEN_ERROR_RATE}.`,
  sourceName: 'National Library of Norway',
  sourceUrl: 'https://www.nb.no/items/01a7b519975f12c1d19bc7c40e8d2954',
  reviewedVersion: 'text made from the scan of 2026-12-15',
  publishedVersion: 'text made from the scan of 2026-12-15',
  rights: 'Public domain: Sigrid Undset died in 1949, so the text is free under life-plus-70 terms, and the 1920 first edition has been free in the United States since 1 January 2016. The National Library of Norway records the scan as public domain, open to everyone.',
  attribution: 'Kransen by Sigrid Undset (H. Aschehoug & Co., Kristiania, 1920); the text was made by Minnex from the scan of the National Library of Norway.',
  scope: `The three parts in 23 chapters, 2,253 paragraphs and 101,235 words, in Norwegian. The text was made from the scan: ${KRANSEN_ERROR_RATE}.`,
  estimatedDownloadBytes: KRANSEN_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Kransen reading', 'Kransen search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kransen',
    editionId: 'aschehoug-1920-nb-scan',
    books: 23,
    firstBook: 'p1/opening',
    lastBook: 'p3/c8',
    units: 2253,
    words: 101_235,
    footnotes: 0,
    divisionsSha256: 'aff2c4cc948a5d77f7b201822ed7724464dea4f117b6407c3e1c71bbe53b67ed',
    title: 'Kransen',
    author: 'Sigrid Undset',
    translator: '',
    characterErrorRate: KRANSEN_ERROR_RATE,
    samples: [
      ['p1/opening', 1, 'Ved skiftet efter Ivar unge Gjesling paa'],
      ['p2/c5', 1, 'I Nonneseter gik dagene som før. Kristin'],
      ['p3/c8', 206, 'Da hun vilde ta hans haand og kysse den,'],
    ],
  },
  assets: KRANSEN_ASSETS,
}
