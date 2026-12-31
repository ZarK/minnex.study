// Beowulf: the Work, its editions, and the catalog entries the Library offers them under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as BEOWULF_ASSETS, DOWNLOAD_BYTES as BEOWULF_DOWNLOAD_BYTES } from '../sources/beowulf-source.mjs'
import { ASSETS as BEOWULF_ANG_ASSETS, DOWNLOAD_BYTES as BEOWULF_ANG_DOWNLOAD_BYTES } from '../sources/beowulf-ang-source.mjs'
import { chapterRange } from './shared/headings.mjs'

// Gummere: the prelude and 41 numbered parts, each number alone on its line; his notes stand
// at the end of the file under the marks the verse carries ("{12a}").
const GUMMERE_SECTIONS = [
  { pattern: /^PRELUDE OF THE FOUNDER OF THE DANISH HOUSE$/u, path: () => 'prelude', title: 'Prelude of the Founder of the Danish House', lines: true },
  { pattern: /^([IVXL]+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => match[1], lines: true },
  { pattern: /^Footnotes:$/u, path: () => 'footnotes', title: 'Footnotes' },
]

// Harrison and Sharp, in the file that gives their fourth edition as printed (the other file of
// it is a present-day revision): "XII. GRENDEL'S RAID." heads each part of the Old English text,
// and the heading of part XXXI runs over two lines.
const HARRISON_SHARP_SECTIONS = [
  { pattern: /^PREFACE TO THE FOURTH EDITION\.$/u, path: () => 'preface-to-the-fourth-edition', title: 'Preface to the Fourth Edition' },
  { pattern: /^NOTE TO THE THIRD EDITION\.$/u, path: () => 'note-to-the-third-edition', title: 'Note to the Third Edition' },
  { pattern: /^NOTE TO THE SECOND REVISED EDITION\.$/u, path: () => 'note-to-the-second-revised-edition', title: 'Note to the Second Revised Edition' },
  { pattern: /^ARGUMENT\.$/u, path: () => 'argument', title: 'Argument' },
  { pattern: /^([IVXL]+)\. (\P{Ll}+)$/u, asPrinted: true, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `${match[1]}. ${match[2]}`, lines: true, wraps: true },
  { pattern: /^APPENDIX$/u, skip: true },
  // The fragment's heading carries the editors' note to it, so the heading stays as the first line
  // of its division with that note under it.
  { pattern: /^THE ATTACK IN FINNSBURG\. \[Footnote: See v\. 1069 _seqq\._\]$/u, path: () => 'attack-in-finnsburg', title: 'The Attack in Finnsburg', lines: true, opensText: true },
  { pattern: /^LIST OF NAMES; NOTES; AND GLOSSARY\.$/u, skip: true },
  // Two lists carry this heading: the grammar's abbreviations and, further on, the scholars the
  // notes cite by a letter.
  { pattern: /^ABBREVIATIONS\.?$/u, path: (_match, _part, count) => (count === 1 ? 'abbreviations' : 'abbreviations-in-the-notes'), title: 'Abbreviations', lines: true },
  { pattern: /^LIST OF NAMES\.$/u, path: () => 'list-of-names', title: 'List of Names' },
  { pattern: /^NOTES\.$/u, path: () => 'notes', title: 'Notes' },
  { pattern: /^NOTES TO THE FIGHT AT FINNSBURG\.$/u, path: () => 'notes-to-the-fight-at-finnsburg', title: 'Notes to the Fight at Finnsburg' },
  { pattern: /^ADDENDA\.$/u, path: () => 'addenda', title: 'Addenda' },
  { pattern: /^GLOSSARY$/u, skip: true },
  { pattern: /^GLOSSARY TO FINNSBURH\.$/u, skip: true },
  { pattern: /^CORRECTIONS MADE TO THE SOURCE TEXT:$/u, skip: true },
]

export const WORK = {
  id: 'beowulf',
  title: 'Beowulf',
  originalTitle: 'Bēowulf',
  authors: ['Anonymous'],
  originalLanguage: 'ang',
  firstPublished: 1000,
  editions: [{
    id: 'gummere-gutenberg-beowulf',
    resourceId: 'beowulf',
    label: 'Gummere translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: GUMMERE_SECTIONS,
    spinePaths: ['prelude', ...chapterRange(41), 'footnotes'],
  }, {
    id: 'harrison-sharp-gutenberg-beowulf',
    resourceId: 'beowulf-ang',
    label: 'Beówulf, Old English text of Harrison and Sharp as printed (Project Gutenberg)',
    language: 'ang',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: HARRISON_SHARP_SECTIONS,
    characters: [[/\[Footnote: See v\. 1069 _seqq\._\]/u, '[Note: See v. 1069 seqq.]']],
    begins: /^PREFACE TO THE FOURTH EDITION\.$/u,
    spinePaths: ['preface-to-the-fourth-edition', 'note-to-the-third-edition', 'note-to-the-second-revised-edition', 'argument', ...chapterRange(43), 'attack-in-finnsburg', 'abbreviations', 'list-of-names', 'abbreviations-in-the-notes', 'notes', 'notes-to-the-fight-at-finnsburg', 'addenda'],
  }],
}

const SHELF = { author: 'Anonymous', region: 'Europe', setting: 'Denmark and the land of the Geats', startYear: 500, endYear: 550 }

export const RESOURCES = [{
  id: 'beowulf',
  starter: true,
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'Beowulf',
  summary: 'The Old English epic of Beowulf the Geat, who kills Grendel and Grendel’s mother for the Danes and dies fighting a dragon, in Francis B. Gummere’s English verse of 1909.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/981',
  reviewedVersion: 'eBook #981 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #981 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is early medieval, and Francis B. Gummere died in 1919; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Beowulf, translated by Francis B. Gummere (1909); electronic text from Project Gutenberg.',
  scope: 'The whole poem as this text divides it, a prelude and 41 numbered parts, with the translator’s notes at the end under the marks the verse carries, in 187 passages of verse and notes and 26,059 words',
  estimatedDownloadBytes: BEOWULF_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Beowulf reading', 'Beowulf search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'beowulf',
    editionId: 'gummere-gutenberg-beowulf',
    books: 43,
    firstBook: 'prelude',
    lastBook: 'footnotes',
    units: 187,
    words: 26_059,
    footnotes: 0,
    divisionsSha256: '10a232f17412521eb00da48bac9217c444ea8d3ffefb68844083bff3455f88c7',
    title: '',
    samples: [
      ['prelude', 1, 'LO, praise of the prowess of people-king'],
      ['c21', 1, 'BEOWULF spake, bairn of Ecgtheow:\n"Sorro'],
      ['footnotes', 123, '{41a} Nothing is said of Beowulf\'s wife '],
    ],
  },
  assets: BEOWULF_ASSETS,
}, {
  id: 'beowulf-ang',
  starter: true,
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'ang',
  languageName: 'Old English',
  title: 'Bēowulf (Old English)',
  summary: 'Beowulf in Old English, with the fragment of the fight at Finnsburg, as James A. Harrison and Robert Sharp edited it on the basis of Heyne’s text and printed it in their fourth edition of 1894, with the accents that edition marks its vowels with; with their notes and list of names.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/9700',
  reviewedVersion: 'eBook #9700 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #9700 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is early medieval, and Moritz Heyne died in 1906, James A. Harrison in 1911 and Robert Sharp in 1932; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Beówulf and The Fight at Finnsburh, edited by James A. Harrison and Robert Sharp on the basis of M. Heyne (fourth edition, 1894); electronic text from Project Gutenberg.',
  scope: 'The editors’ prefaces, the argument, the poem in its 43 parts with the line count the edition prints at every fifth line, the Finnsburg fragment, the two lists of abbreviations, the list of names, the notes and the addenda, in 834 passages and paragraphs and 41,589 words, with 1 note, in Old English with English apparatus; the glossary, a dictionary of the poem’s words, is left out',
  estimatedDownloadBytes: BEOWULF_ANG_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Bēowulf (Old English) reading', 'Bēowulf (Old English) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'beowulf',
    editionId: 'harrison-sharp-gutenberg-beowulf',
    books: 54,
    firstBook: 'preface-to-the-fourth-edition',
    lastBook: 'addenda',
    units: 834,
    words: 41_589,
    footnotes: 1,
    divisionsSha256: 'efc489f181fa811d37742b3dd018aafd9cdf814a46a860b9e9a6bec24c8b84d4',
    title: 'Beowulf',
    author: 'Unknown',
    samples: [
      ['preface-to-the-fourth-edition', 1, 'The favor with which the successive edit'],
      ['c24', 1, 'Geseah þâ on searwum sige-eádig bil,\neal'],
      ['addenda', 8, 'l. 3070. H.-So. begins a new line with s'],
    ],
  },
  assets: BEOWULF_ANG_ASSETS,
}]
