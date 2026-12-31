// Kormáks saga: the Work, its editions in English and Icelandic, and the catalog entries the Library offers them under.

import { ASSETS as KORMAKS_SAGA_ASSETS, DOWNLOAD_BYTES as KORMAKS_SAGA_DOWNLOAD_BYTES } from '../sources/kormaks-saga-source.mjs'
import { ASSETS as KORMAKS_SAGA_ISL_ASSETS, DOWNLOAD_BYTES as KORMAKS_SAGA_ISL_DOWNLOAD_BYTES } from '../sources/kormaks-saga-isl-source.mjs'
import { chapterRange } from './shared/headings.mjs'

// "CHAPTER TWENTY-SIX. How Cormac Saved Steingerd Once More From Pirates;" with the rest of the
// name on the next line. The numbers are spelled out, so the chapters are counted.
const KORMAK_SECTIONS = [
  { pattern: /^CHAPTER [A-Z-]+\. (.+)$/u, path: (_match, _part, count) => `c${count}`, title: (match, _part, count) => `Chapter ${count}: ${match[1]}`, wraps: true },
]

export const WORK = {
  id: 'kormaks-saga',
  title: 'Kormáks saga',
  originalTitle: 'Kormáks saga',
  authors: ['Anonymous'],
  originalLanguage: 'non',
  firstPublished: 1250,
  editions: [{
    id: 'collingwood-stefansson-gutenberg-kormaks-saga',
    resourceId: 'kormaks-saga',
    label: 'Collingwood and Stefánsson translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: KORMAK_SECTIONS,
    verseIndent: 3,
    spinePaths: chapterRange(27),
  }, {
    id: 'sagadb-isl-kormaks-saga',
    resourceId: 'kormaks-saga-isl',
    label: 'Modern Icelandic text (Icelandic Saga Database)',
    language: 'isl',
    format: 'epub',
    textAssetId: 'epub',
    assetIds: ['epub'],
    // The divisions are the Icelandic chapter headings the file prints; its table of contents labels them in English.
    divisionLevels: [2],
    spinePaths: chapterRange(27),
  }],
}

const SHELF = { author: 'Anonymous', region: 'Europe', setting: 'Iceland, Norway and Ireland', startYear: 930, endYear: 970 }

export const RESOURCES = [{
  id: 'kormaks-saga',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'Kormáks saga (The Life and Death of Cormac the Skald)',
  summary: 'The saga of the poet Kormak and his love for Steingerd, with his verses, in W. G. Collingwood and Jón Stefánsson’s English of 1902.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/265',
  reviewedVersion: 'eBook #265 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #265 as plain text, read on 2026-12-14',
  rights: 'Public domain: the saga is medieval, and W. G. Collingwood died in 1932 and Jón Stefánsson in 1952; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Life and Death of Cormac the Skald, translated by W. G. Collingwood and Jón Stefánsson (1902); electronic text by Douglas B. Killings, from Project Gutenberg.',
  scope: 'The saga in 27 chapters, in 463 paragraphs and 17,825 words; the file holds the saga alone, without the translators’ introduction',
  estimatedDownloadBytes: KORMAKS_SAGA_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Kormáks saga (The Life and Death of Cormac the Skald) reading', 'Kormáks saga (The Life and Death of Cormac the Skald) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kormaks-saga',
    editionId: 'collingwood-stefansson-gutenberg-kormaks-saga',
    books: 27,
    firstBook: 'c1',
    lastBook: 'c27',
    units: 463,
    words: 17_825,
    footnotes: 0,
    divisionsSha256: '319ce51b164d9e0c6f5fe8cd9e2e369a88943dea9458e96816ac43603d9a4d0d',
    title: 'The Life and Death of Cormac the Skald',
    author: 'Unknown',
    translator: 'W.G. Collingwood and J. Stefansson',
    samples: [
      ['c1', 1, 'Harald Fairhair was king of Norway when '],
      ['c14', 1, 'Afterwards, in the spring, Thorkel Tooth'],
      ['c27', 14, 'And so ends the story.'],
    ],
  },
  assets: KORMAKS_SAGA_ASSETS,
}, {
  id: 'kormaks-saga-isl',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'isl',
  languageName: 'Icelandic',
  title: 'Kormáks saga (Íslenska)',
  summary: 'Kormáks saga með nútímastafsetningu á íslensku — sagan af skáldinu Kormáki og Steingerði.',
  sourceName: 'Icelandic Saga Database',
  sourceUrl: 'https://sagadb.org/kormaks_saga.is',
  reviewedVersion: 'EPUB file as read on 2026-12-28',
  publishedVersion: 'EPUB file as read on 2026-12-28',
  rights: 'Public domain: the saga is medieval, and this modern-spelling Icelandic text derives from pre-1903 public-domain editions via Netútgáfan; the Icelandic Saga Database gives its saga texts as public domain.',
  attribution: 'Kormáks saga (modern Icelandic spelling); electronic text from the Icelandic Saga Database (sagadb.org).',
  scope: 'The saga in 27 chapters, in 558 paragraphs and 12,956 words, in Icelandic',
  estimatedDownloadBytes: KORMAKS_SAGA_ISL_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Kormáks saga (Íslenska) reading', 'Kormáks saga (Íslenska) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kormaks-saga',
    editionId: 'sagadb-isl-kormaks-saga',
    books: 27,
    firstBook: 'c1',
    lastBook: 'c27',
    units: 558,
    words: 12_956,
    footnotes: 0,
    divisionsSha256: 'e051d3345dbf0da007725d9efa12691efb7bffb3e90a9c0db64fc6cd846c1736',
    title: 'Kormáks saga',
    author: 'Anonymous',
    samples: [
      ['c1', 1, 'Haraldur konungur hinn hárfagri réð fyri'],
      ['c14', 1, 'Eftir um vorið fór Þorkell tanngnjóstur '],
      ['c27', 14, 'Og lýkur þar sögu þessi.'],
    ],
  },
  assets: KORMAKS_SAGA_ISL_ASSETS,
}]
