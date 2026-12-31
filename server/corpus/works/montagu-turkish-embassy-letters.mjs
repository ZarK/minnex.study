// Lady Mary Wortley Montagu's letters from her travels: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/montagu-turkish-embassy-letters-source.mjs'
import { romanNumber } from './shared/classical.mjs'

// The transcription is plain text. Its marks are put right before the text is read:
const VERSE = '         '
const REWRITES = [
  // "(sic)" after a word spelled as in 1790 is the transcriber's, not the book's.
  [/ ?\(sic\)/gu, ''],
  // The underscores that mark italics.
  [/_/gu, ''],
  // The Turkish verses in the thirtieth letter are typed a numbered verse to the paragraph, the number at
  // the margin; the love-letter in Letter XL is typed in two columns from the margin. Both are
  // set in as the book's other verse is, so that their lines stay lines.
  [/^(?=[123]\. \S[^\n]*\n {4}\S)/gmu, VERSE],
  [/^ {4}(?=\S)/gmu, `${VERSE}    `],
  [/^(?=[A-Z][A-Za-z ]{1,10},? {3,}\S[^\n]*\n(?:[A-Z][a-z ]+, {3,}| {12,})\S)/gmu, VERSE],
  [/(?<=^ {9}[A-Z][A-Za-z ]{1,10},? {3,}\S[^\n]*\n)(?=[A-Z][a-z ]+, {3,}\S)/gmu, VERSE],
  // The heading of the last piece is typed over three lines, and that of each set of verses
  // over three paragraphs.
  [/^CONCERNING\n\n(Monsieur de la ROCHEFOUCAULT'S Maxim--"That marriage is sometimes)\n("convenient but never delightful\.")$/mu, 'CONCERNING $1 $2'],
  [/^VERSES\n\n(Written in the Chiask, at Pera, overlooking Constantinople, December)\n(26th, 1718\.)\n\n(By Lady MARY WORTLEY MONTAGUE\.)$/mu, 'VERSES $1 $2 $3'],
  [/^VERSES\n\n(TO THE Lady MARY WORTLEY MONTAGUE,)\n\n(By Mr POPE\.)$/mu, 'VERSES $1 $2'],
  [/^PREFACE,\n\nBY A L A D Y\.\n\nWRITTEN IN 1724\.$/mu, 'PREFACE, BY A LADY. WRITTEN IN 1724.'],
]

// The letters are headed "LETTER 1.", "LET. II", "L E T. XI.": one heading typed several ways.
const SECTIONS = [
  { pattern: /^PREFACE, BY A LADY\. WRITTEN IN 1724\.$/u, path: () => 'preface', title: 'Preface, by a Lady. Written in 1724' },
  { pattern: /^ADVERTISEMENT OF THE EDITOR$/u, path: () => 'advertisement-of-the-editor', title: 'Advertisement of the Editor' },
  { pattern: /^(?:LETTER|LET\.|L E T\.) +(1|[IVXL]+)\.?$/u, path: (match) => `c${match[1] === '1' ? 1 : romanNumber(match[1])}`, title: (match) => `Letter ${match[1] === '1' ? 'I' : match[1]}` },
  { pattern: /^CONCERNING Monsieur de la ROCHEFOUCAULT'S Maxim--"That marriage is sometimes "convenient but never delightful\."$/u, path: () => 'concerning-rochefoucault-s-maxim', title: 'Concerning Monsieur de la Rochefoucault’s Maxim, “That marriage is sometimes convenient but never delightful”' },
  { pattern: /^VERSES Written in the Chiask, at Pera, overlooking Constantinople, December 26th, 1718\. By Lady MARY WORTLEY MONTAGUE\.$/u, path: () => 'verses-written-in-the-chiask-at-pera', title: 'Verses written in the Chiask, at Pera, overlooking Constantinople, December 26th, 1718. By Lady Mary Wortley Montague', lines: true },
  { pattern: /^VERSES TO THE Lady MARY WORTLEY MONTAGUE, By Mr POPE\.$/u, path: () => 'verses-to-the-lady-mary-wortley-montague', title: 'Verses to the Lady Mary Wortley Montague, by Mr Pope', lines: true },
  { pattern: /^A SUMMARY OF THE CONTENTS\.$/u, path: () => 'summary-of-the-contents', title: 'A Summary of the Contents', lines: false },
]

export const WORK = {
  id: 'montagu-turkish-embassy-letters',
  title: 'Letters of Lady Mary Wortley Montagu Written during Her Travels in Europe, Asia and Africa',
  authors: ['Lady Mary Wortley Montagu'],
  originalLanguage: 'eng',
  firstPublished: 1763,
  editions: [{
    id: 'gutenberg-montagu-turkish-embassy-letters',
    resourceId: 'montagu-turkish-embassy-letters',
    label: 'Thomas Martin, 1790 (Project Gutenberg 17520)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ASSETS.map((asset) => asset.id),
    rewrites: REWRITES,
    bracketedNotes: [{ opens: /\[Footnote:\s+/ }],
    // Verse and inscriptions are set in from the margin.
    verseIndent: 6,
    leaveOut: /^F I N I S\.$/u,
    sections: SECTIONS,
    spinePaths: [
      'preface', 'advertisement-of-the-editor', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11',
      'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27',
      'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42', 'c43',
      'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51', 'c52', 'c53', 'c54', 'c55', 'c56', 'c57', 'c58',
      'concerning-rochefoucault-s-maxim', 'verses-written-in-the-chiask-at-pera',
      'verses-to-the-lady-mary-wortley-montague', 'summary-of-the-contents',
    ],
  }],
}

export const RESOURCE = {
  id: 'montagu-turkish-embassy-letters',
  shelf: { author: 'Lady Mary Wortley Montagu', region: 'Europe', setting: 'Vienna, the Balkans, Adrianople, Constantinople and Tunis', startYear: 1716, endYear: 1718 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Letters of Lady Mary Wortley Montagu Written during Her Travels in Europe, Asia and Africa',
  summary: 'The letters Lady Mary Wortley Montagu wrote on her journey with the English embassy to the Ottoman court, 1716 to 1718: Holland, Germany and Vienna, the road through Hungary and Serbia, Adrianople and Constantinople, and home by Tunis, Genoa and Paris.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/17520',
  reviewedVersion: 'eBook #17520, file 17520.txt, read on 2026-12-14',
  publishedVersion: 'eBook #17520, file 17520.txt, read on 2026-12-14',
  rights: 'Public domain: Lady Mary Wortley Montagu died in 1762, Mary Astell, who wrote the preface, in 1731, and Alexander Pope, whose verses to her close the volume, in 1744; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Letters of the Right Honourable Lady M—y W—y M—e, written during her travels in Europe, Asia, and Africa, a new edition, complete in one volume (London: Thomas Martin, 1790); electronic text from Project Gutenberg.',
  scope: 'The preface, the editor’s advertisement, the 58 letters, the piece on Rochefoucault’s maxim, the two sets of verses and the summary of the contents: 64 divisions in 501 paragraphs and 74,787 words, with 8 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Lady Mary Wortley Montagu’s Letters reading', 'Lady Mary Wortley Montagu’s Letters search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'montagu-turkish-embassy-letters',
    editionId: 'gutenberg-montagu-turkish-embassy-letters',
    books: 64,
    firstBook: 'preface',
    lastBook: 'summary-of-the-contents',
    units: 501,
    words: 74_787,
    footnotes: 8,
    divisionsSha256: '1787cc2ce53904cd9e0fdcfc306b7e422e068b7cf8a7ae701dc5513d5335d5e7',
    title: 'Letters of the Right Honourable Lady M--y W--y M--e',
    author: 'Lady Mary Wortley Montague',
    samples: [
      ['preface', 1, 'I WAS going, like common editors, to adv'],
      ['c31', 1, 'TO MRS S. C.'],
      ['summary-of-the-contents', 61, 'Verses to Lady Mary Wortley Montague. By'],
    ],
  },
  assets: ASSETS,
}
