// Völsunga Saga: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { DOWNLOAD_BYTES as VOLSUNGA_DOWNLOAD_BYTES, ASSETS as VOLSUNGA_ASSETS } from '../sources/volsunga-source.mjs'
import { chapterRange } from './shared/headings.mjs'

const VOLSUNGA_LAYS = [
  ['second-lay-of-helgi', /^PART OF THE SECOND LAY OF HELGI HUNDINGS-BANE(?: \(1\))?$/u, 'Part of the Second Lay of Helgi Hundings-Bane'],
  ['lay-of-sigrdrifa', /^PART OF THE LAY OF SIGRDRIFA(?: \(1\))?$/u, 'Part of the Lay of Sigrdrifa'],
  ['short-lay-of-sigurd', /^THE LAY CALLED THE SHORT LAY OF SIGURD\.$/u, 'The Lay Called the Short Lay of Sigurd'],
  ['hell-ride-of-brynhild', /^THE HELL-RIDE OF BRYNHILD\.$/u, 'The Hell-Ride of Brynhild'],
  ['fragments-of-brynhild', /^FRAGMENTS OF THE LAY OF BRYNHILD$/u, 'Fragments of the Lay of Brynhild'],
  ['second-lay-of-gudrun', /^THE SECOND OR ANCIENT LAY OF GUDRUN\.$/u, 'The Second or Ancient Lay of Gudrun'],
  ['song-of-atli', /^THE SONG OF ATLI\.$/u, 'The Song of Atli'],
  ['whetting-of-gudrun', /^THE WHETTING OF GUDRUN\.$/u, 'The Whetting of Gudrun'],
  ['lay-of-hamdir', /^THE LAY OF HAMDIR$/u, 'The Lay of Hamdir'],
  ['lament-of-oddrun', /^THE LAMENT OF ODDRUN\.$/u, 'The Lament of Oddrun'],
]

const VOLSUNGA_SECTIONS = [
  { pattern: /^INTRODUCTION$/u, path: () => 'introduction', title: 'Introduction' },
  { pattern: /^TRANSLATORS' PREFACE\.$/u, path: () => 'translators-preface', title: 'Translators’ Preface' },
  { pattern: /^CHAPTER ([IVXLC]+)\. (.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `${romanNumeralValue(match[1])}. ${match[2].replace(/\.$/u, '')}`, wraps: true },
  { pattern: /^APPENDIX: EXCERPTS FROM THE POETIC EDDA\.$/u, part: 'appendix', partTitle: 'Appendix: Excerpts from the Poetic Edda' },
  ...VOLSUNGA_LAYS.map(([slug, pattern, title]) => ({ pattern, path: (_match, part) => `${part}/${slug}`, title })),
]

export const WORK = {
  id: 'volsunga-saga',
  title: 'Völsunga Saga',
  authors: ['Anonymous'],
  originalLanguage: 'non',
  firstPublished: 1270,
  editions: [{
    id: 'morris-magnusson-gutenberg',
    resourceId: 'volsunga-saga',
    label: 'Morris and Magnússon translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: VOLSUNGA_SECTIONS,
    leaveOut: /^THE STORY OF THE VOLSUNGS AND NIBLUNGS\.$/u,
    chapterNotes: 'ENDNOTE',
    verseIndent: 5,
    spinePaths: ['introduction', 'translators-preface', ...chapterRange(43), ...VOLSUNGA_LAYS.map(([slug]) => `appendix/${slug}`)],
  }],
}

export const RESOURCE = {
  id: 'volsunga-saga',
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'Völsunga Saga',
  summary: 'The saga of Sigurd and the Volsungs, with excerpts from the Poetic Edda, in William Morris and Eiríkr Magnússon’s English.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1152',
  reviewedVersion: 'eBook #1152 as read on 2026-10-31',
  publishedVersion: 'eBook #1152 as read on 2026-10-31',
  rights: 'Public domain: the saga is medieval, and William Morris died in 1896, Eiríkr Magnússon in 1913 and H. Halliday Sparling in 1924; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Story of the Volsungs, translated by William Morris and Eiríkr Magnússon, with an introduction by H. Halliday Sparling; electronic text and added notes by Douglas B. Killings, from Project Gutenberg.',
  scope: 'The introduction, the translators’ preface, 43 chapters and 10 excerpts from the Poetic Edda in 1,204 paragraphs and 55,032 words, with 66 notes',
  estimatedDownloadBytes: VOLSUNGA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Völsunga Saga reading', 'Völsunga Saga search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'volsunga-saga',
    editionId: 'morris-magnusson-gutenberg',
    books: 55,
    firstBook: 'introduction',
    lastBook: 'appendix/lament-of-oddrun',
    units: 1204,
    words: 55_032,
    footnotes: 66,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['introduction', 1, 'It would seem fitting for a Northern fol'],
      ['c26', 1, 'Now Sigurd goes his ways with all that g'],
      ['appendix/lament-of-oddrun', 36, '"Thou hast sat and hearkened'],
    ],
  },
  assets: VOLSUNGA_ASSETS,
}
