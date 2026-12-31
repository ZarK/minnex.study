// The Anabasis of Xenophon: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as XENOPHON_ANABASIS_ASSETS, DOWNLOAD_BYTES as XENOPHON_ANABASIS_DOWNLOAD_BYTES, SOURCE_COMMIT as XENOPHON_ANABASIS_SOURCE_COMMIT } from '../sources/xenophon-anabasis-source.mjs'
import { divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'xenophon-anabasis',
  title: 'Anabasis',
  originalTitle: 'Κύρου Ἀνάβασις',
  authors: ['Xenophon'],
  originalLanguage: 'grc',
  firstPublished: -370,
  editions: [{
    id: 'brownson-perseus-anabasis',
    resourceId: 'xenophon-anabasis',
    label: 'Brownson translation (Perseus TEI)',
    language: 'eng',
    format: 'perseus-tei',
    textAssetId: XENOPHON_ANABASIS_ASSETS[0].id,
    assetIds: [XENOPHON_ANABASIS_ASSETS[0].id],
    spinePaths: [
      ...divisionRun('b1/c', 1, 10), ...divisionRun('b2/c', 1, 6), ...divisionRun('b3/c', 1, 5), ...divisionRun('b4/c', 1, 8), ...divisionRun('b5/c', 1, 8),
      ...divisionRun('b6/c', 1, 6), ...divisionRun('b7/c', 1, 8),
    ],
  }],
}

export const RESOURCE = {
  id: 'xenophon-anabasis',
  shelf: { author: 'Xenophon', region: 'Asia', setting: 'Anatolia, Mesopotamia, Armenia and the Black Sea', startYear: -401, endYear: -399 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Anabasis',
  summary: 'Xenophon’s account of the march of the Ten Thousand Greeks into Persia with Cyrus the Younger and back to the sea, complete in Carleton L. Brownson’s translation of 1922.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-greekLit/tree/master/data/tlg0032/tlg006',
  reviewedVersion: `canonical-greekLit at commit ${XENOPHON_ANABASIS_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-greekLit at commit ${XENOPHON_ANABASIS_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Xenophon wrote in the fourth century BCE and Carleton L. Brownson, whose translation appeared in the Loeb Classical Library in 1921 and 1922, died in 1948, so the text is free in the United States and Norway. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Anabasis by Xenophon, translated by Carleton L. Brownson (Harvard University Press and William Heinemann, 1921 to 1922); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'All 7 books in 51 chapters, 1,469 sections and 89,023 words, with 316 notes',
  estimatedDownloadBytes: XENOPHON_ANABASIS_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Anabasis of Xenophon reading', 'The Anabasis of Xenophon search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'xenophon-anabasis',
    editionId: 'brownson-perseus-anabasis',
    books: 51,
    firstBook: 'b1/c1',
    lastBook: 'b7/c8',
    units: 1469,
    words: 89023,
    footnotes: 316,
    divisionsSha256: 'db6ab4fce6b946ca9a3def5a8181f57db2177c2044e7e7401aa20cae703a4f83',
    title: 'Anabasis',
    author: 'Xenophon',
    samples: [
      ['b1/c1', 1, 'Darius and Parysatis had two sons born t'],
      ['b4/c5', 1, 'On the next day it seemed that they must'],
      ['b7/c8', 26, 'The length of the entire journey, upward'],
    ],
  },
  assets: XENOPHON_ANABASIS_ASSETS,
}
