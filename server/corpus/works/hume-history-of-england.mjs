// The History of England: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as HUME_PART_A } from '../sources/hume-history-of-england-v1-source.mjs'
import { ASSETS as HUME_PART_B } from '../sources/hume-history-of-england-v2-source.mjs'
import { ASSETS as HUME_PART_C } from '../sources/hume-history-of-england-v3-source.mjs'
import { ASSETS as HUME_PART_D } from '../sources/hume-history-of-england-v4-source.mjs'
import { ASSETS as HUME_PART_E } from '../sources/hume-history-of-england-v5-source.mjs'
import { ASSETS as HUME_PART_F } from '../sources/hume-history-of-england-v6-source.mjs'
import { chapterRange } from './shared/headings.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const HUME_ASSETS = volumeAssets(HUME_PART_A, HUME_PART_B, HUME_PART_C, HUME_PART_D, HUME_PART_E, HUME_PART_F)
const HUME_DOWNLOAD_BYTES = HUME_ASSETS.reduce((total, asset) => total + asset.bytes, 0)

// The seventy-one chapters are numbered through the six files the transcription parts the volume
// into. The notes of a page stand under the paragraph the page ends in, behind the page's stars;
// the long notes lettered A, B, C stand at the end of each file under NOTES.
const HUME_SECTIONS = [
  { pattern: /^NOTES\.?$/u, asPrinted: true, notes: true },
  { pattern: /^THE LIFE OF DAVID HUME, ESQ\.$/u, asPrinted: true, path: () => 'life-of-david-hume', title: 'The Life of David Hume, Esq., Written by Himself' },
  { pattern: /^LETTER FROM ADAM SMITH, LL\. D\. TO WILLL?IAM STRAHAN, ESQ\.$/u, asPrinted: true, path: () => 'letter-from-adam-smith', title: 'Letter from Adam Smith, LL. D. to William Strahan, Esq.' },
  // The title set again over the first chapter.
  { pattern: /^HISTORY OF ENGLAND\.$/u, asPrinted: true, skip: true },
  { pattern: /^CHAPTER ([IVXL]+)\.?$/u, asPrinted: true, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${match[1]}` },
  { pattern: /^APPENDIX (I{1,3})\.?$/u, asPrinted: true, titled: true, titledWhen: /^[A-Z][A-Z ,.-]+$/u, path: (match) => `appendix-${romanNumeralValue(match[1])}`, title: (match) => `Appendix ${match[1]}` },
  { pattern: /^APPENDIX TO THE REIGN OF JAMES I\.\[\*\]$/u, asPrinted: true, path: () => 'appendix-to-the-reign-of-james-i', title: 'Appendix to the Reign of James I.' },
]

// Three chapter headings the plain-text files misplace. The heading of Chapter II stands one
// paragraph early, over the last paragraph of Chapter I. Chapter XXI has lost its heading, which
// the same ebook's HTML file prints over the second "HENRY VI.". And the heading of Chapter XXIII
// is typed a second time over the portrait of Richard III, in the middle of that chapter.
const HEADINGS_PUT_RIGHT = [
  [/(CHAPTER II\.\n\n)(The Saxons, from the first introduction of Christianity among them, had\n[\s\S]*?second council of Nice\.\n)/u, '$2\n\n\n\n$1'],
  [/\n(HENRY VI\.\n\n\{1450\.\} A WEAK prince)/u, '\nCHAPTER XXI.\n\n$1'],
  [/\nCHAPTER XXIII\.(\n\n\[Illustration: 1_301_richard3\.jpg)/u, '$1'],
]

// Notes the typist ran together or signed in a way of his own: two notes typed as one paragraph,
// a note typed on the last line of its paragraph, a mark typed without its brackets, and the
// tenth, eleventh and twelfth notes of a page signed "*0:", "*1:" and "*2:".
const NOTES_PUT_RIGHT = [
  [/(\[\* Hist\. Eliensis, lib\. ii\. cap 40\])\n( +\[\*\* Hist\. Rames\.)/u, '$1\n\n$2'],
  [/\[\*0: (Madox, Hist\. of the Exch\. p\. 325\.)/u, '[********** $1'],
  [/\[\*1: (Madox, Hist\. of the Exch\. p\. 326)/u, '[*********** $1'],
  [/\[\*2: (Madox, Hist\. of the Exch\. p 326)/u, '[************ $1'],
  [/( +\*\* M\. Paris, p\. 210\.) (\* Trivet, p\. 174)/u, '$1\n\n     $2'],
  [/( +\*\* St\. Remi, chap, 58\.) (\* T\. Livii, p\. 13)/u, '$1\n\n     $2'],
  [/(the queen died two days after\.)\*\*/u, '$1[**]'],
  [/(omitted\.\[\*\*\]) (\* Mem\. Cranm\. p\. 234\.)/u, '$1\n\n     $2'],
  // A note typed "Footnonte" or ": " after its star, and a caption of a picture left open.
  [/\[Footnonte (\*+) /gu, '[$1 '],
  [/^( +)\*: (Cotton, p\. 609\.)/mu, '$1* $2'],
  [/(\[Illustration: 1_272_joan_d’arc\.jpg JOAN D’ARC)\n/u, '$1]\n'],
  // The long notes F of the second part and L of the third: the second note 5 is the sixth, and the
  // transcription lost the twelfth mark, which stands where the monasteries the note speaks of are named.
  [/^\[Footnote 5: (NOTE F, p\. 105)/mu, '[Footnote 6: $1'],
  [/(learned by the example of the lesser monasteries) (that nothing)/u, '$1 [12] $2'],
  // The notes of Appendix I that its typist set under a later paragraph, lettered where the marks are,
  // are set in the paragraph of their mark.
  [/(families\.)\[A\]([\s\S]*?)\n     \[A\] (Roger Hoveden[\s\S]*?)\n\n/u, '$1[Note A: $3]$2\n'],
  [/(legislature\.)\[B\]([\s\S]*?)\n     \[B\] (Brady[\s\S]*?)\n\n/u, '$1[Note B: $3]$2\n'],
  [/(slave\.)\[A\]([\s\S]*?)\n     \[A\] (LL\. Edw\. Conf[\s\S]*?)\n/u, '$1[Note A: $3]$2'],
  [/(of the times\.)\[B\]([\s\S]*?)\n     \[B\] (Dissert\. Epist[\s\S]*?)\n\n/u, '$1[Note B: $3]$2\n'],
  [/(the slaves\.)\[A\]([\s\S]*?)\n     \[A\] (Nithard[\s\S]*?)\n\n/u, '$1[Note A: $3]$2\n'],
  // The nine notes of Appendix I's first page are numbered "[1:" to "[9:" where its marks are stars (one to nine), and a number would take the place of the same mark in Chapters I to III.
  [/^( +)\[([1-9]): /gmu, (_whole, indent, number) => `${indent}[${'*'.repeat(Number(number))} `],
]

const CHAPTERS = chapterRange(71)

export const WORK = {
  id: 'hume-history-of-england',
  title: 'The History of England',
  authors: ['David Hume'],
  originalLanguage: 'eng',
  firstPublished: 1754,
  editions: [{
    id: 'virtue-gutenberg-hume-history-of-england',
    resourceId: 'hume-history-of-england',
    label: 'Virtue edition (1860), in six parts (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    volumes: [
      { assetId: 'volume-1' },
      { assetId: 'volume-2' },
      { assetId: 'volume-3' },
      { assetId: 'volume-4' },
      { assetId: 'volume-5' },
      { assetId: 'volume-6' },
    ],
    assetIds: HUME_ASSETS.map((asset) => asset.id),
    sections: HUME_SECTIONS,
    notesUnderParagraphs: true,
    // The year printed in the margin is typed in braces in the text, and twice as a sidenote.
    rewrites: [...HEADINGS_PUT_RIGHT, ...NOTES_PUT_RIGHT, [/\{(\d{3,4}\.?)\}/gu, '[Sidenote: $1]']],
    bracketedNotes: [{ opens: /\[Sidenote: /u, margin: true }, { opens: /\[Note [AB]: /u }],
    // The tables of contemporary monarchs and the verses keep their lines.
    verseIndent: 5,
    leaveOut: /^\[Illustration: [^\]]*\]$/u,
    spinePaths: [
      'life-of-david-hume', 'letter-from-adam-smith',
      'c1', 'c2', 'c3', 'appendix-1', ...CHAPTERS.slice(3, 11), 'appendix-2', ...CHAPTERS.slice(11, 44), 'appendix-3',
      ...CHAPTERS.slice(44, 49), 'appendix-to-the-reign-of-james-i', ...CHAPTERS.slice(49),
    ],
  }],
}

export const RESOURCE = {
  id: 'hume-history-of-england',
  shelf: { author: 'David Hume', region: 'Europe', setting: 'England', startYear: -55, endYear: 1688 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'The History of England',
  summary: 'Hume’s history of England from Cæsar’s invasion to the Revolution of 1688, in seventy-one chapters with the four appendices on government and manners, his own life and Adam Smith’s letter on his death.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/19211',
  reviewedVersion: 'eBooks #19211 to #19216 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #19211 to #19216 as plain text, read on 2026-12-14',
  rights: 'Public domain: David Hume died in 1776 and Adam Smith, whose letter on his death is printed with his life, in 1790; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The History of England from the Invasion of Julius Cæsar to the End of the Reign of James the Second by David Hume (James S. Virtue, 1860); electronic text from Project Gutenberg.',
  scope: 'Hume’s life, Adam Smith’s letter, the 71 chapters and the four appendices, in 6,150 paragraphs and 1,109,885 words, with 5,979 notes: the notes of each page on the paragraphs that cite them, the years of the margin, and the 142 long notes from the ends of the parts. The transcription prints no note for 34 of the marks in the text, which keep their stars.',
  estimatedDownloadBytes: HUME_DOWNLOAD_BYTES,
  requiredDiskBytes: 24_000_000,
  dependentCapabilities: ['The History of England reading', 'The History of England search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'hume-history-of-england',
    editionId: 'virtue-gutenberg-hume-history-of-england',
    books: 77,
    firstBook: 'life-of-david-hume',
    lastBook: 'c71',
    units: 6150,
    words: 1_109_885,
    footnotes: 5979,
    divisionsSha256: '5054f3b00c38d68482dbf21a2b3ee5127f2d8bc68d73966c4a8cc33389be1343',
    title: 'The History of England in Three Volumes, Vol.I., Part A.',
    author: 'David Hume',
    samples: [
      ['life-of-david-hume', 1, 'WRITTEN BY HIMSELF.'],
      ['c35', 1, 'EDWARD VI.'],
      ['c71', 116, 'Dryden is an instance of a negligence of'],
    ],
  },
  assets: HUME_ASSETS,
}
