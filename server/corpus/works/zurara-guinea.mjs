// The Chronicle of the Discovery and Conquest of Guinea: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/zurara-guinea-source.mjs'

// The files set every division as a centred paragraph: each chapter with its number and its
// argument, and the prefaces, the introductions and the appendix by their titles. Each becomes
// the heading it prints. The opening letter of a text is a picture named for its letter ("Letter
// H"), and a note printed on under the number of the note above it, a line of verse in it or a rule before it, stands in a paragraph of its own.
const DIVISION_LINE = /<p class="(?:center p4b|p4b center|p4 center|center p4a|center p4|center)">\s*((?:<span class='pagenum'><a [^>]*>[^<]*<\/a><\/span>\s*)?(?:CHAPTER [IVXLC]+\.?\s*<br ?\/?>(?:(?!<\/p>)[\s\S])*|THE AUTHOR'S PREFACE\.|EDITORS' PREFACE\.|THE LIFE AND WRITINGS OF AZURARA\.|PREFATORY NOTE\.|INTRODUCTION\.|APPENDIX\.|INDEX\.))<\/p>/gu
const REWRITES = [
  [DIVISION_LINE, '<h6>$1</h6>'],
  [/<div class="figleft">\s*<img[^>]*title="Letter ?([A-Z])"[^>]*>\s*<\/div>\s*<p([^>]*)>/gu, '<p$2>$1'],
  [/(?<=<p class="footnote[^"]*">(?:(?!<\/p>)[\s\S])*)<\/p>\s*(?:<hr[^>]*>\s*)?<p class="footnote[^"]*">(?!\s*<a (?:name|id)="footnote_)/gu, '<br /><br />'],
]
// The half-title before the chronicle and the printer's line after it are no lines of the text;
// the notes stand with the paragraphs that cite them, so the lines over them head nothing; the
// index of each volume points at printed pages.
const LEFT_OUT = { leaveOutDivisions: ['AZURARA\'S CHRONICLE', 'OF THE', 'DISCOVERY AND CONQUEST OF GUINEA.', 'LONDON: PRINTED AT THE BEDFORD PRESS, 20 AND 21, BEDFORDBURY, STRAND, W.C.', 'INDEX.'], leaveOutParagraphs: ['NOTES.', '[N.B.—The page references are to the Hakluyt Society\'s translation].'] }

export const WORK = {
  id: 'zurara-guinea',
  title: 'The Chronicle of the Discovery and Conquest of Guinea',
  originalTitle: 'Crónica dos feitos notáveis que se passaram na conquista de Guiné',
  authors: ['Gomes Eanes de Zurara'],
  originalLanguage: 'por',
  firstPublished: 1453,
  editions: [{
    id: 'gutenberg-zurara-guinea',
    resourceId: 'zurara-guinea',
    label: 'Beazley and Prestage translation, Hakluyt Society 1896–1899 (Project Gutenberg 35738 and 35764)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I', divisionLevels: [6], rewrites: REWRITES, ...LEFT_OUT },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II', divisionLevels: [6], rewrites: REWRITES, ...LEFT_OUT },
    ],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/editors-preface', 'v1/life-and-writings-of-azurara', 'v1/author-s-preface', 'v1/c1', 'v1/c2', 'v1/c3',
      'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14',
      'v1/c15', 'v1/c16', 'v1/c17', 'v1/c18', 'v1/c19', 'v1/c20', 'v1/c21', 'v1/c22', 'v1/c23', 'v1/c24', 'v1/c25',
      'v1/c26', 'v1/c27', 'v1/c28', 'v1/c29', 'v1/c30', 'v1/c31', 'v1/c32', 'v1/c33', 'v1/c34', 'v1/c35', 'v1/c36',
      'v1/c37', 'v1/c38', 'v1/c39', 'v1/c40', 'v2/prefatory-note', 'v2/introduction', 'v2/c41', 'v2/c42', 'v2/c43',
      'v2/c44', 'v2/c45', 'v2/c46', 'v2/c47', 'v2/c48', 'v2/c49', 'v2/c50', 'v2/c51', 'v2/c52', 'v2/c53', 'v2/c54',
      'v2/c55', 'v2/c56', 'v2/c57', 'v2/c58', 'v2/c59', 'v2/c60', 'v2/c61', 'v2/c62', 'v2/c63', 'v2/c64', 'v2/c65',
      'v2/c66', 'v2/c67', 'v2/c68', 'v2/c69', 'v2/c70', 'v2/c71', 'v2/c72', 'v2/c73', 'v2/c74', 'v2/c75', 'v2/c76',
      'v2/c77', 'v2/c78', 'v2/c79', 'v2/c80', 'v2/c81', 'v2/c82', 'v2/c83', 'v2/c84', 'v2/c85', 'v2/c86', 'v2/c87',
      'v2/c88', 'v2/c89', 'v2/c90', 'v2/c91', 'v2/c92', 'v2/c93', 'v2/c94', 'v2/c95', 'v2/c96', 'v2/c97',
      'v2/appendix',
    ],
  }],
}

export const RESOURCE = {
  id: 'zurara-guinea',
  shelf: { author: 'Gomes Eanes de Zurara', region: 'Africa', setting: 'Portugal, the Atlantic islands and the coast of West Africa', startYear: 1415, endYear: 1448 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'The Chronicle of the Discovery and Conquest of Guinea',
  summary: 'Zurara’s chronicle of the voyages Prince Henry the Navigator sent down the coast of West Africa, from the passing of Cape Bojador to 1448, with the first captives brought to Lagos. In the Hakluyt Society translation, with its introductions and notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/35738',
  reviewedVersion: 'eBooks #35738 and #35764 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #35738 and #35764 as HTML, read on 2026-12-14',
  rights: 'Public domain: Gomes Eanes de Zurara died in 1474, and the translators and editors Charles Raymond Beazley in 1955 and Edgar Prestage in 1951; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The Chronicle of the Discovery and Conquest of Guinea by Gomes Eannes de Azurara, translated by Charles Raymond Beazley and Edgar Prestage (Hakluyt Society, 1896–1899); electronic text from Project Gutenberg.',
  scope: 'The 97 chapters in two volumes, with the editors’ prefaces, introductions and appendix: 103 divisions in 774 paragraphs and 139,778 words, with 818 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['The Chronicle of the Discovery and Conquest of Guinea reading', 'The Chronicle of the Discovery and Conquest of Guinea search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'zurara-guinea',
    editionId: 'gutenberg-zurara-guinea',
    books: 103,
    firstBook: 'v1/editors-preface',
    lastBook: 'v2/appendix',
    units: 774,
    words: 139_778,
    footnotes: 818,
    divisionsSha256: '3fa150ca5e8f08a95f334b47827f4a33dda62d7a2ef0aad0daebbf3a0db59af2',
    title: 'The Chronicle of the Discovery and Conquest of Guinea',
    author: 'Gomes Eannes de Azurara',
    translator: 'Charles Raymond Beazley',
    samples: [
      ['v1/editors-preface', 1, 'The following translation of Azurara\'s C'],
      ['v2/c47', 1, 'The next day they took their course as t'],
      ['v2/appendix', 14, 'P. 106, line 16, instead of "course" rea'],
    ],
  },
  assets: ASSETS,
}
