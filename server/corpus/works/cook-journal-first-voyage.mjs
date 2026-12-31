// Captain Cook's Journal during his First Voyage: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/cook-journal-first-voyage-source.mjs'

// The plain text is read, which holds the list of the persons who sailed as text; the ebook's
// HTML file shows that list as a picture only.
//
// The editor's notes stand in the text itself, as "(* … )" after the sentence, and a star marks
// the word each explains: every paragraph holds as many stars as notes. Each note is read as a
// note of its paragraph, and its star leaves the text. One note runs over several paragraphs: the
// letter Cook sent to the Admiralty from Batavia. The stars that mark islands in Tupia's lists
// stand at the head of their lines and stay, as does the "(*)" that explains them.
const WITHIN = '(?:(?!\\n\\s*\\n)[^()])'
const NOTE = new RegExp(`\\(\\*(?!\\))\\s*((?:${WITHIN}|\\((?:${WITHIN}|\\(${WITHIN}*\\))*\\))*)\\)`, 'gu')
const REWRITES = [
  [/\(\* (The following letter to the Secretary of the Admiralty[\s\S]*?he truly might have, as\ndiscoveries\.)\)/u, '[Footnote: $1]'],
  [NOTE, '[Footnote: $1]'],
  [/(?<=[^\s(*])\*(?![*)])/gu, ''],
  // A table is typed a row to the line, its columns parted by colons, under a line for each
  // column's heading. Each row and each heading is a line of its own; the rules drawn between
  // rows are left out.
  [/^-{10,}\n/gmu, ''],
  [/(?<=^COLUMN \d+: [^\n]*(?:\n(?!COLUMN )[^\n]+)?)\n(?=COLUMN \d+: )/gmu, '\n\n'],
  [/(?<=^[^\n]* : [^\n]*\.)\n(?=[^\n]* : )/gmu, '\n\n'],
  // The title the journal carries is typed over three lines.
  [/^(A JOURNAL OF THE PROCEEDINGS OF HIS MAJESTY'S BARK ENDEAVOUR, ON A VOYAGE)\n(ROUND THE WORLD, BY)\n(LIEUTENANT JAMES COOK, COMMANDER, COMMENCING THE 25TH OF MAY, 1768\.)$/mu, '$1 $2 $3'],
]

const SECTIONS = [
  { pattern: /^PREFACE\.$/u, path: () => 'preface', title: (match) => match[0] },
  // The list of contents and of the plates, which the text does not hold.
  { pattern: /^CONTENTS\.$/u, skip: true, through: /^Elliott Stock, 62, Paternoster Row\.\]$/u },
  { pattern: /^SKETCH OF CAPTAIN COOK'S LIFE\.$/u, path: () => 'sketch-of-captain-cook-s-life', title: (match) => match[0] },
  { pattern: /^PERSONS WHO LEFT ENGLAND IN H\.M\.S\. ENDEAVOUR, 26TH AUGUST, 1768\.$/u, path: () => 'persons-who-left-england', title: (match) => match[0] },
  // The journal's own title, with Cook's explanation of how he kept it.
  { pattern: /^A JOURNAL OF THE PROCEEDINGS OF HIS MAJESTY'S BARK ENDEAVOUR, ON A VOYAGE ROUND THE WORLD, BY LIEUTENANT JAMES COOK, COMMANDER, COMMENCING THE 25TH OF MAY, 1768\.$/u, path: () => 'journal', title: (match) => match[0] },
  { pattern: /^CHAPTER (\d+)\. (.+)\.$/u, path: (match) => `c${match[1]}`, title: (match) => match[0] },
  // Spelled so in the book.
  { pattern: /^POSTCRIPT\.$/u, path: () => 'postcript', title: (match) => match[0] },
  // The index points at printed pages.
  { pattern: /^INDEX\.$/u, skip: true },
]

export const WORK = {
  id: 'cook-journal-first-voyage',
  title: 'Captain Cook’s Journal during his First Voyage round the World',
  authors: ['James Cook'],
  originalLanguage: 'eng',
  firstPublished: 1893,
  editions: [{
    id: 'gutenberg-cook-journal-first-voyage',
    resourceId: 'cook-journal-first-voyage',
    label: 'W. J. L. Wharton’s transcription, 1893 (Project Gutenberg 8106)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ASSETS.map((asset) => asset.id),
    rewrites: REWRITES,
    bracketedNotes: [{ opens: /\[Footnote: / }],
    // The head of each pair of pages ("[September 1768. Plymouth to Madeira.]"), typed between paragraphs.
    leaveOut: /^\[[^\]]+\]$/u,
    sections: SECTIONS,
    spinePaths: [
      'preface', 'sketch-of-captain-cook-s-life', 'persons-who-left-england', 'journal', 'c1', 'c2', 'c3', 'c4', 'c5',
      'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'postcript',
    ],
  }],
}

export const RESOURCE = {
  id: 'cook-journal-first-voyage',
  shelf: { author: 'James Cook', region: 'Oceania', setting: 'The Pacific, Tahiti, New Zealand and the east coast of Australia', startYear: 1768, endYear: 1771 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Captain Cook’s Journal during his First Voyage round the World',
  summary: 'James Cook’s own journal of the voyage of the Endeavour, 1768 to 1771: the transit of Venus at Tahiti, the circuit of New Zealand, the east coast of Australia and the passage home by Batavia, printed from the manuscript by Captain W. J. L. Wharton with his notes and a sketch of Cook’s life.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/8106',
  reviewedVersion: 'eBook #8106, file 8106.txt, read on 2026-12-14',
  publishedVersion: 'eBook #8106, file 8106.txt, read on 2026-12-14',
  rights: 'Public domain: James Cook died in 1779 and the editor, W. J. L. Wharton, in 1905; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Captain Cook’s Journal during his First Voyage round the World made in H.M. Bark “Endeavour” 1768–71, a literal transcription of the original manuscripts, edited by Captain W. J. L. Wharton (Elliot Stock, 1893); electronic text from Project Gutenberg.',
  scope: 'The editor’s preface and sketch of Cook’s life, the list of the persons who sailed, and the journal in its 11 chapters with the postscript: 16 divisions in 1,895 paragraphs and 219,869 words, with the editor’s 434 notes. The index and the lists of contents and plates are left out',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Captain Cook’s Journal reading', 'Captain Cook’s Journal search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'cook-journal-first-voyage',
    editionId: 'gutenberg-cook-journal-first-voyage',
    books: 16,
    firstBook: 'preface',
    lastBook: 'postcript',
    units: 1895,
    words: 219_869,
    footnotes: 434,
    divisionsSha256: '90e7d54b27dcd503658c1f443036877788b2e6a0503c764dae22ecd54b62e989',
    title: 'Captain Cook\'s Journal During the First Voyage Round the World',
    author: 'James Cook',
    samples: [
      ['preface', 1, 'STRANGE it must appear that the account '],
      ['c5', 1, 'MONDAY, 9th October. Gentle breezes and '],
      ['postcript', 2, 'Now I am upon the Subject of discoveries'],
    ],
  },
  assets: ASSETS,
}
