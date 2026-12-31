// History of the Reign of Ferdinand and Isabella: the Work, its edition, and the catalog entry the Library offers it under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as FERDINAND_ISABELLA_VOLUME_1 } from '../sources/prescott-ferdinand-isabella-v1-source.mjs'
import { ASSETS as FERDINAND_ISABELLA_VOLUME_2 } from '../sources/prescott-ferdinand-isabella-v2-source.mjs'
import { ASSETS as FERDINAND_ISABELLA_VOLUME_3 } from '../sources/prescott-ferdinand-isabella-v3-source.mjs'
import { chapterRange } from './shared/headings.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const FERDINAND_ISABELLA_ASSETS = volumeAssets(FERDINAND_ISABELLA_VOLUME_1, FERDINAND_ISABELLA_VOLUME_2, FERDINAND_ISABELLA_VOLUME_3)
const FERDINAND_ISABELLA_DOWNLOAD_BYTES = FERDINAND_ISABELLA_ASSETS.reduce((total, asset) => total + asset.bytes, 0)

const PART_PATHS = { FIRST: 'p1', SECOND: 'p2' }
const PART_TITLES = { FIRST: 'Part First', SECOND: 'Part Second' }

// The chapters are numbered through each part, and a part runs on from one volume into the next:
// the second volume opens inside Part First and the third inside Part Second. Every chapter's
// notes stand under FOOTNOTES at its end and go back to the paragraphs that cite them.
const sectionsOpeningIn = (openPart) => [
  { pattern: /^FOOTNOTES$/u, asPrinted: true, notes: true, untilHeading: true },
  // The part a volume carries on is named over its first chapter; the part is already open.
  { pattern: /^PART (?:FIRST|SECOND)\. \[CONTINUED\.\]$/u, asPrinted: true, skip: true },
  { pattern: /^TO$/u, asPrinted: true, opensText: true, path: () => 'dedication', title: 'Dedication', lines: true },
  { pattern: /^PREFACE$/u, asPrinted: true, titled: true, path: (_match, _part, count) => (count === 1 ? 'preface-to-the-first-edition' : 'preface-to-the-third-english-edition'), title: 'Preface' },
  { pattern: /^INTRODUCTION\.$/u, asPrinted: true, part: 'introduction', partTitle: 'Introduction' },
  { pattern: /^SECTION (I{1,2})\.$/u, asPrinted: true, titled: true, wraps: true, path: (match) => `introduction/section-${romanNumeralValue(match[1])}`, title: (match) => `Section ${match[1]}` },
  { pattern: /^PART (FIRST|SECOND)\.$/u, asPrinted: true, part: (match) => PART_PATHS[match[1]], partTitle: (match) => PART_TITLES[match[1]], opening: true },
  { pattern: /^CHAPTER ([IVX]+)\.$/u, asPrinted: true, titled: true, wraps: true, path: (match, part) => `${part === 'p2' ? 'p2' : openPart}/c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${match[1]}` },
]

// Each volume's contents list repeats every heading of the volume; five blank lines part it from
// the text.
const CONTENTS_LIST = [/\nCONTENTS OF VOLUME I{1,3}\.\n[\s\S]*?\n\n\n\n\n/u, '\n\n\n\n\n']

// Marks and note numbers the transcription mistypes, by volume: a note set inside the one before
// it, a mark or a note numbered one off, a number typed with a stop, a colon or a wrong sign, a
// number parted from its note by a blank line, and a printer's signature left at a note's end.
const MARKS_PUT_RIGHT = [
  [
    [/(Commentarii, p\.\n218\.) (\[16\] See a register of these)/u, '$1\n\n$2'],
    [/\[24\] (L\. Marineo, Cosas Memorables, fol\. 154\.-Florez)/u, '[23] $1'],
    [/(\[21\] Reyes Católicos, MS\., cap, 43\.) Vol\. I\.\u009721\./u, '$1'],
  ],
  [
    [/(to follow the royal standard in these crusades\. )\[8\]/u, '$1[7]'],
  ],
  [
    [/(so that his honor had been saved\.\n)\[2\]/u, '$1[21]'],
    [/\[27\]: (This supply was owing)/u, '[27] $1'],
    [/\[8\] (Bernaldez, Reyes Católicos, MS\., cap\. 190\.)/u, '[7] $1'],
    [/\[31\.\]/u, '[31]'],
    [/\[±7\] (Chrónica del Gran Capitan)/u, '[17] $1'],
    [/\[133\]\n\n(  "Quien no vió á Sevilla)/u, '[133]\n$1'],
  ],
]

export const WORK = {
  id: 'prescott-ferdinand-isabella',
  title: 'History of the Reign of Ferdinand and Isabella, the Catholic',
  authors: ['William Hickling Prescott'],
  originalLanguage: 'eng',
  firstPublished: 1837,
  editions: [{
    id: 'gutenberg-prescott-ferdinand-isabella',
    resourceId: 'prescott-ferdinand-isabella',
    label: 'Three volumes, with the preface to the third English edition (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: 'volume-1', sections: sectionsOpeningIn('p1'), rewrites: [CONTENTS_LIST, ...MARKS_PUT_RIGHT[0]] },
      { assetId: 'volume-2', sections: sectionsOpeningIn('p1'), rewrites: [CONTENTS_LIST, ...MARKS_PUT_RIGHT[1]] },
      { assetId: 'volume-3', sections: sectionsOpeningIn('p2'), rewrites: [CONTENTS_LIST, ...MARKS_PUT_RIGHT[2]] },
    ],
    assetIds: FERDINAND_ISABELLA_ASSETS.map((asset) => asset.id),
    // Three chapters number two notes alike, and five notes have lost their marks: each of those
    // is kept with the note printed before it.
    repeatedNoteNumbers: true,
    strayNotes: true,
    // The plate of the genealogy, and the printer's line at a volume's end.
    leaveOut: /^(?:\[Illustration: [^\]]*\]|END OF VOL\. I{1,3}\.)$/u,
    spinePaths: [
      'dedication', 'preface-to-the-first-edition', 'preface-to-the-third-english-edition', 'introduction/section-1', 'introduction/section-2',
      'p1/opening', ...chapterRange(20, 'p1/'),
      'p2/opening', ...chapterRange(26, 'p2/'),
    ],
  }],
}

export const RESOURCE = {
  id: 'prescott-ferdinand-isabella',
  shelf: { author: 'William Hickling Prescott', region: 'Europe', setting: 'Spain, Granada, Italy and the New World', startYear: 1406, endYear: 1517 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'History of the Reign of Ferdinand and Isabella, the Catholic',
  summary: 'Prescott’s history of the reign that united Castile and Aragon: the conquest of Granada, the Inquisition, the expulsion of the Jews, the voyages of Columbus and the Italian wars of Gonsalvo de Cordova, with his notes on the Spanish sources.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/6918',
  reviewedVersion: 'eBooks #6918, #6967 and #6968 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #6918, #6967 and #6968 as plain text, read on 2026-12-14',
  rights: 'Public domain: William H. Prescott died in 1859; the Project Gutenberg license applies to the ebook files.',
  attribution: 'History of the Reign of Ferdinand and Isabella, the Catholic by William H. Prescott (three volumes); electronic text from Project Gutenberg.',
  scope: 'The three volumes: the dedication, both prefaces, the introduction in two sections, the 20 chapters of Part First and the 26 of Part Second, in 1,993 paragraphs and 311,906 words, with 2,094 notes on the paragraphs they gloss',
  estimatedDownloadBytes: FERDINAND_ISABELLA_DOWNLOAD_BYTES,
  requiredDiskBytes: 10_000_000,
  dependentCapabilities: ['History of the Reign of Ferdinand and Isabella reading', 'History of the Reign of Ferdinand and Isabella search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'prescott-ferdinand-isabella',
    editionId: 'gutenberg-prescott-ferdinand-isabella',
    books: 53,
    firstBook: 'dedication',
    lastBook: 'p2/c26',
    units: 1993,
    words: 311_906,
    footnotes: 2094,
    divisionsSha256: 'ac47a7c406a9bf3157cd97c0d28df5a0882212c4b4ff82dc4d83283e53550bac',
    title: 'History of the Reign of Ferdinand and Isabella V1',
    author: 'William H. Prescott',
    samples: [
      ['dedication', 1, 'TO\nTHE HONORABLE\nWILLIAM PRESCOTT, LL.D.'],
      ['p2/opening', 1, '1493-1517.'],
      ['p2/c26', 70, 'Thus it is, that the seed sown under a g'],
    ],
  },
  assets: FERDINAND_ISABELLA_ASSETS,
}
