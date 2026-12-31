// Ninety-Three: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as QUATREVINGT_TREIZE_ASSETS,
  DOWNLOAD_BYTES as QUATREVINGT_TREIZE_DOWNLOAD_BYTES,
} from '../sources/quatrevingt-treize-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { readableFrenchHeading } from './shared/dumas-french.mjs'

// Three parts, each of books that are named under their number and number their own chapters.
// A book with no chapters of its own (the first) is read as the book's opening.
const HUGO_ORDINALS = ['PREMIER', 'DEUXIÈME', 'TROISIÈME', 'QUATRIÈME', 'CINQUIÈME', 'SIXIÈME', 'SEPTIÈME']
const hugoOrdinal = (printed) => HUGO_ORDINALS.indexOf(printed.replace('PREMIÈRE', 'PREMIER').replace('TROISIEME', 'TROISIÈME').replace('CINQUIEME', 'CINQUIÈME').replace('SIXIEME', 'SIXIÈME')) + 1
const hugoHeading = (printed) => `${printed[0]}${printed.slice(1).toLowerCase()}`
const QUATREVINGT_TREIZE_SECTIONS = [
  { pattern: /^(PREMIÈRE|DEUXIÈME|TROISIÈME) PARTIE$/u, part: (match) => `p${hugoOrdinal(match[1])}`, partTitle: (match) => hugoHeading(match[0]), titled: readableFrenchHeading },
  { pattern: /^LIVRE (PREMIER|DEUXIÈME|TROISIÈME|TROISIEME|QUATRIÈME|CINQUIÈME|CINQUIEME|SIXIÈME|SIXIEME|SEPTIÈME)$/u, part: (match, _count, part) => `${part.split('/')[0]}/b${hugoOrdinal(match[1])}`, partTitle: (match) => hugoHeading(match[0].replace('IEME', 'IÈME')), titled: readableFrenchHeading, wraps: true, opening: true },
  { pattern: /^([IVXLC]+)\.\s+([^\p{Ll}]+)$/u, path: (match, part) => `${part}/c${romanNumeralValue(match[1])}`, title: (match) => `${match[1]}. ${match[2]}`, wraps: true, finishTitle: (title) => title.replace(/^([IVXLC]+)\. (.+)$/u, (_all, number, name) => `${number}. ${readableFrenchHeading(name)}`) },
]

export const WORK = {
  id: 'quatrevingt-treize',
  title: 'Ninety-Three',
  originalTitle: 'Quatrevingt-treize',
  authors: ['Victor Hugo'],
  originalLanguage: 'fra',
  firstPublished: 1874,
  editions: [{
    id: 'french-gutenberg-quatrevingt-treize',
    resourceId: 'quatrevingt-treize',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    // The file calls itself ISO-8859-1 and carries œ as Windows-1252 does.
    encoding: 'windows-1252',
    textAssetId: QUATREVINGT_TREIZE_ASSETS[0].id,
    assetIds: [QUATREVINGT_TREIZE_ASSETS[0].id],
    sections: QUATREVINGT_TREIZE_SECTIONS,
    leaveOut: /^FIN\.?$/u,
    verseIndent: 4,
    characters: [[/_+/gu, '']],
    spinePaths: [
      'p1/b1/opening', 'p1/b2/c1', 'p1/b2/c2', 'p1/b2/c3', 'p1/b2/c4', 'p1/b2/c5', 'p1/b2/c6', 'p1/b2/c7', 'p1/b2/c8', 'p1/b2/c9', 'p1/b2/c10', 'p1/b3/c1',
      'p1/b3/c2', 'p1/b4/c1', 'p1/b4/c2', 'p1/b4/c3', 'p1/b4/c4', 'p1/b4/c5', 'p1/b4/c6', 'p1/b4/c7', 'p2/b1/c1', 'p2/b1/c2', 'p2/b1/c3', 'p2/b2/c1',
      'p2/b2/c2', 'p2/b2/c3', 'p2/b3/c1', 'p2/b3/c2', 'p3/b1/c1', 'p3/b1/c2', 'p3/b1/c3', 'p3/b1/c4', 'p3/b1/c5', 'p3/b1/c6', 'p3/b1/c7', 'p3/b2/c1',
      'p3/b2/c2', 'p3/b2/c3', 'p3/b2/c4', 'p3/b2/c5', 'p3/b2/c6', 'p3/b2/c7', 'p3/b2/c8', 'p3/b2/c9', 'p3/b2/c10', 'p3/b2/c11', 'p3/b2/c12', 'p3/b2/c13',
      'p3/b2/c14', 'p3/b3/opening', 'p3/b4/c1', 'p3/b4/c2', 'p3/b4/c3', 'p3/b4/c4', 'p3/b4/c5', 'p3/b4/c6', 'p3/b4/c7', 'p3/b4/c8', 'p3/b4/c9',
      'p3/b4/c10', 'p3/b4/c11', 'p3/b4/c12', 'p3/b4/c13', 'p3/b4/c14', 'p3/b4/c15', 'p3/b5/c1', 'p3/b5/c2', 'p3/b5/c3', 'p3/b6/c1', 'p3/b6/c2', 'p3/b6/c3',
      'p3/b7/c1', 'p3/b7/c2', 'p3/b7/c3', 'p3/b7/c4', 'p3/b7/c5', 'p3/b7/c6',
    ],
  }],
}

export const RESOURCE = {
  id: 'quatrevingt-treize',
  shelf: { author: 'Victor Hugo', region: 'Europe', setting: 'Brittany, the Vendée and Paris, France', startYear: 1793, endYear: 1793 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Quatrevingt-treize',
  summary: 'The war in the Vendée and the Convention in Paris in 1793: the marquis de Lantenac, his grand-nephew Gauvain and the priest Cimourdain, in Victor Hugo’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/9645',
  reviewedVersion: 'eBook #9645 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #9645 as plain text, read on 2026-12-14',
  rights: 'Public domain: Victor Hugo died in 1885; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Quatrevingt-treize by Victor Hugo; electronic text from Project Gutenberg.',
  scope: '75 chapters in the seventeen books of the three parts in 4,172 paragraphs and 112,435 words, with 2 notes, in French',
  estimatedDownloadBytes: QUATREVINGT_TREIZE_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Quatrevingt-treize reading', 'Quatrevingt-treize search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'quatrevingt-treize',
    editionId: 'french-gutenberg-quatrevingt-treize',
    books: 77,
    firstBook: 'p1/b1/opening',
    lastBook: 'p3/b7/c6',
    units: 4172,
    words: 112_435,
    footnotes: 2,
    divisionsSha256: '9eec8ad84bc543fd89754ade003745037e05db5732b781e8f36c71fb0e8d4d71',
    title: 'Quatrevingt-Treize',
    author: 'Victor Hugo',
    translator: '',
    samples: [
      ['p1/b1/opening', 1, 'Dans les derniers jours de mai 1793, un '],
      ['p3/b2/c4', 1, 'La victoire était complète.'],
      ['p3/b7/c6', 64, 'Et ces deux âmes, soeurs tragiques, s\'en'],
    ],
  },
  assets: QUATREVINGT_TREIZE_ASSETS,
}
