// The Cattle-Raid of Cualnge: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TAIN_BO_CUALNGE_ASSETS, DOWNLOAD_BYTES as TAIN_BO_CUALNGE_DOWNLOAD_BYTES } from '../sources/tain-bo-cualnge-source.mjs'
import { readableHeading } from './shared/headings.mjs'
import { headingPath } from './shared/printed-headings.mjs'

// The episodes are named as the file prints them, some in capitals ("HERE ARE HIS BOYISH DEEDS")
// and some in italics ("_The Death of Fraech_"). The introduction opens under the same word as
// the contents list, so the book begins at the introduction's first line.
const TAIN_SECTIONS = [
  { pattern: /^The Cattle-Raid of Cualnge \[Note: Pronounce/u, path: () => 'introduction', title: 'Introduction', opensText: true },
  { pattern: /^((?:THIS IS|HERE (?:IS|ARE)|THE (?:MUSTER|VISION|MARCH)) [A-Z ,'-]+):?$/u, path: (match) => headingPath(match[1]), title: (match) => readableHeading(match[1]) },
  { pattern: /^_((?:The|This is the) [^_]+)_$/u, path: (match) => headingPath(match[1]), title: (match) => match[1] },
]

export const WORK = {
  id: 'tain-bo-cualnge',
  title: 'The Cattle-Raid of Cualnge',
  originalTitle: 'Táin Bó Cúailnge',
  authors: ['Anonymous'],
  originalLanguage: 'sga',
  firstPublished: 1100,
  editions: [{
    id: 'faraday-gutenberg-tain-bo-cualnge',
    resourceId: 'tain-bo-cualnge',
    label: 'Faraday translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: TAIN_SECTIONS,
    begins: /^The Cattle-Raid of Cualnge \[Note: Pronounce/u,
    leaveOut: /^\*+$/u,
    verseIndent: 5,
    spinePaths: [
      'introduction', 'this-is-the-cattle-raid-of-cualnge', 'this-is-the-story-in-order', 'here-are-his-boyish-deeds', 'the-death-of-fraech', 'the-death-of-orlam',
      'the-death-of-the-meic-garach', 'the-death-of-the-squirrel', 'the-death-of-lethan', 'the-death-of-lochu', 'this-is-the-harrying-of-cualnge', 'the-death-of-etarcomol',
      'the-death-of-nadcrantail', 'here-is-the-finding-of-the-bull-according-to-this-version', 'the-death-of-redg-the-satirist', 'the-meeting-of-cuchulainn-and-findabair', 'the-combat-of-munremar-and-curoi', 'the-death-of-the-boys',
      'the-woman-fight-of-rochad', 'the-death-of-cur', 'this-is-the-number-of-the-feats', 'the-death-of-ferbaeth', 'the-combat-of-larine-mac-nois', 'the-conversation-of-the-morrigan-with-cuchulainn',
      'the-death-of-loch-mac-emonis', 'the-healing-of-the-morrigan', 'this-is-the-combat-of-fer-diad-and-cuchulainn', 'this-is-the-long-warning-of-sualtaim', 'the-muster-of-the-ulstermen', 'the-vision-of-dubthach',
      'the-march-of-the-companies', 'the-muster-of-the-men-of-ireland-here',
    ],
  }],
}

export const RESOURCE = {
  id: 'tain-bo-cualnge',
  shelf: { author: 'Anonymous', region: 'Europe', setting: 'Ireland: Connacht, Ulster and Cooley', startYear: -50, endYear: 50 },
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Cattle-Raid of Cualnge (Táin Bó Cúailnge)',
  summary: 'The great raid of Medb and Ailill of Connacht on Ulster for the Brown Bull of Cooley, and Cuchulainn’s stand against them, from the oldest Irish text, in L. Winifred Faraday’s English of 1904.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/14391',
  reviewedVersion: 'eBook #14391 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #14391 as plain text, read on 2026-12-14',
  rights: 'Public domain: the tale is medieval, and L. Winifred Faraday died in 1948; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Cattle-Raid of Cualnge (Tain Bo Cuailnge), translated by L. Winifred Faraday (1904); electronic text from Project Gutenberg.',
  scope: 'The introduction and the whole first recension, from the Book of the Dun Cow with its continuation from the Yellow Book of Lecan, under the 32 headings the file prints, in 1,151 paragraphs and 41,091 words, with 114 notes',
  estimatedDownloadBytes: TAIN_BO_CUALNGE_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['The Cattle-Raid of Cualnge (Táin Bó Cúailnge) reading', 'The Cattle-Raid of Cualnge (Táin Bó Cúailnge) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tain-bo-cualnge',
    editionId: 'faraday-gutenberg-tain-bo-cualnge',
    books: 32,
    firstBook: 'introduction',
    lastBook: 'the-muster-of-the-men-of-ireland-here',
    units: 1151,
    words: 41_091,
    footnotes: 114,
    divisionsSha256: 'c2d34d31f1bc22b9cee7bea6ac4f57536c204a7c50cc8a2c312c5b6244282fef',
    title: '',
    samples: [
      ['introduction', 1, 'The Cattle-Raid of Cualnge is the chief '],
      ['the-combat-of-munremar-and-curoi', 1, 'When the hosts were there in the evening'],
      ['the-muster-of-the-men-of-ireland-here', 57, 'Ailill and Medb made peace with the Ulst'],
    ],
  },
  assets: TAIN_BO_CUALNGE_ASSETS,
}
