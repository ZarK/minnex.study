// Hellenica: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as XENOPHON_HELLENICA_ASSETS, DOWNLOAD_BYTES as XENOPHON_HELLENICA_DOWNLOAD_BYTES, SOURCE_COMMIT as XENOPHON_HELLENICA_SOURCE_COMMIT } from '../sources/xenophon-hellenica-source.mjs'
import { divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'xenophon-hellenica',
  title: 'Hellenica',
  originalTitle: 'Ἑλληνικά',
  authors: ['Xenophon'],
  originalLanguage: 'grc',
  firstPublished: -360,
  editions: [{
    id: 'brownson-perseus-hellenica',
    resourceId: 'xenophon-hellenica',
    label: 'Brownson translation (Perseus TEI)',
    language: 'eng',
    format: 'perseus-tei',
    textAssetId: XENOPHON_HELLENICA_ASSETS[0].id,
    assetIds: [XENOPHON_HELLENICA_ASSETS[0].id],
    spinePaths: [
      ...divisionRun('b1/c', 1, 7), ...divisionRun('b2/c', 1, 4), ...divisionRun('b3/c', 1, 5), ...divisionRun('b4/c', 1, 8), ...divisionRun('b5/c', 1, 4),
      ...divisionRun('b6/c', 1, 5), ...divisionRun('b7/c', 1, 5),
    ],
  }],
}

export const RESOURCE = {
  id: 'xenophon-hellenica',
  shelf: { author: 'Xenophon', region: 'Europe', setting: 'Greece, the Aegean and Asia Minor', startYear: -411, endYear: -362 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Hellenica',
  summary: 'Xenophon’s history of Greece from 411 BCE, where Thucydides breaks off, to the battle of Mantinea in 362 BCE, complete in Carleton L. Brownson’s translation.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-greekLit/tree/master/data/tlg0032/tlg001',
  reviewedVersion: `canonical-greekLit at commit ${XENOPHON_HELLENICA_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-greekLit at commit ${XENOPHON_HELLENICA_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Xenophon wrote in the fourth century BCE and Carleton L. Brownson, whose translation appeared in the Loeb Classical Library in 1918 and 1921, died in 1948, so the text is free in the United States and Norway. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Hellenica by Xenophon, translated by Carleton L. Brownson (Harvard University Press and William Heinemann, 1918 to 1921); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'All 7 books in 38 chapters, 1,146 sections and 100,885 words, with 695 notes',
  estimatedDownloadBytes: XENOPHON_HELLENICA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Hellenica reading', 'Hellenica search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'xenophon-hellenica',
    editionId: 'brownson-perseus-hellenica',
    books: 38,
    firstBook: 'b1/c1',
    lastBook: 'b7/c5',
    units: 1146,
    words: 100885,
    footnotes: 695,
    divisionsSha256: '9fed929b9d8496c19caef8c8ad8ed838688a6ab2a935ae18bc50b193512592a7',
    title: 'Hellenica',
    author: 'Xenophon',
    samples: [
      ['b1/c1', 1, 'After this, not many days later, Thymoch'],
      ['b4/c4', 1, 'After this the various contingents of th'],
      ['b7/c5', 27, 'neither was found to be any better off, '],
    ],
  },
  assets: XENOPHON_HELLENICA_ASSETS,
}
