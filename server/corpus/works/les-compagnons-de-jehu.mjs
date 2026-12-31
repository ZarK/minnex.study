// The Companions of Jehu: the Work, its editions, and the catalog entries the Library offers it under.

import {
  ASSETS as LES_COMPAGNONS_DE_JEHU_ASSETS,
  DOWNLOAD_BYTES as LES_COMPAGNONS_DE_JEHU_DOWNLOAD_BYTES,
} from '../sources/les-compagnons-de-jehu-source.mjs'
import {
  ASSETS as LES_COMPAGNONS_DE_JEHU_ENGLISH_ASSETS,
  DOWNLOAD_BYTES as LES_COMPAGNONS_DE_JEHU_ENGLISH_DOWNLOAD_BYTES,
} from '../sources/les-compagnons-de-jehu-english-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { readableFrenchHeading, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'
import { ITALIC_MARKS, capitalsAsTitle, standsAlone } from './shared/gutenberg-novels.mjs'

// The French file names each chapter on the line of its number ("IV -- LE DUEL"), and prints the
// author's word to the reader after the conclusion.
const JEHU_FRENCH_SECTIONS = [
  { pattern: /^Table des matières$/u, skip: true, through: /^UN MOT AU LECTEUR$/u },
  { pattern: /^PROLOGUE$/u, path: () => 'prologue', title: 'Prologue', titled: readableFrenchHeading },
  { pattern: /^([IVXLC]+)(?: --|:) (.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapitre ${match[1]}: ${readableFrenchHeading(match[2].replace(/--/gu, '-'))}` },
  { pattern: /^CONCLUSION$/u, path: () => 'conclusion', title: 'Conclusion' },
  { pattern: /^UN MOT AU LECTEUR$/u, path: () => 'un-mot-au-lecteur', title: 'Un mot au lecteur' },
]
// The French words of three English chapter titles keep their small letters.
const JEHU_ENGLISH_TITLE = (printed) => capitalsAsTitle(printed).replace(/ D’Hôte$/u, ' d’Hôte').replace(/ De La /u, ' de la ')
const JEHU_ENGLISH_SECTIONS = [
  { pattern: /^CONTENTS$/u, skip: true },
  standsAlone(/^AN INTRODUCTORY WORD TO THE READER$/u, 'introductory-word', 'An Introductory Word to the Reader'),
  standsAlone(/^PROLOGUE\. THE CITY OF AVIGNON$/u, 'prologue', 'Prologue: The City of Avignon'),
  { pattern: /^CHAPTER ([IVXLC]+)\. (.+)$/u, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Chapter ${romanNumeralValue(match[1])}: ${JEHU_ENGLISH_TITLE(match[2])}` },
]

export const WORK = {
  id: 'les-compagnons-de-jehu',
  title: 'The Companions of Jehu',
  originalTitle: 'Les Compagnons de Jéhu',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1857,
  editions: [{
    id: 'french-gutenberg-les-compagnons-de-jehu',
    resourceId: 'les-compagnons-de-jehu',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    textAssetId: LES_COMPAGNONS_DE_JEHU_ASSETS[0].id,
    assetIds: [LES_COMPAGNONS_DE_JEHU_ASSETS[0].id],
    encoding: 'utf8',
    sections: JEHU_FRENCH_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: [
      'prologue', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21',
      'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42',
      'c43', 'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51', 'c52', 'c53', 'c54', 'c55', 'conclusion', 'un-mot-au-lecteur',
    ],
  }, {
    id: 'english-gutenberg-les-compagnons-de-jehu',
    resourceId: 'les-compagnons-de-jehu-english',
    label: 'P. F. Collier and Son translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: LES_COMPAGNONS_DE_JEHU_ENGLISH_ASSETS[0].id,
    assetIds: [LES_COMPAGNONS_DE_JEHU_ENGLISH_ASSETS[0].id],
    sections: JEHU_ENGLISH_SECTIONS,
    leaveOut: /^THE END$/u,
    verseIndent: 3,
    // The translation's two footnotes stand in the text in brackets.
    characters: [[/\[Footnote: /gu, '[Note: '], ...ITALIC_MARKS],
    spinePaths: [
      'introductory-word', 'prologue', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18',
      'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26', 'c27', 'c28', 'c29', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37', 'c38', 'c39',
      'c40', 'c41', 'c42', 'c43', 'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51', 'c52', 'c53', 'c54', 'c55', 'c56',
    ],
  }],
}

export const RESOURCES = [{
  id: 'les-compagnons-de-jehu',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'France and Italy', startYear: 1799, endYear: 1800 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Les Compagnons de Jéhu',
  summary: 'The royalist highwaymen of the Companions of Jehu and Roland de Montrevel, aide-de-camp to Bonaparte, from the 18 Brumaire to Marengo, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/13819',
  reviewedVersion: 'eBook #13819 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #13819 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Les Compagnons de Jéhu by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The prologue, 55 chapters, the conclusion and the author’s word to the reader, which this file prints last in 9,066 paragraphs and 194,747 words, in French',
  estimatedDownloadBytes: LES_COMPAGNONS_DE_JEHU_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Les Compagnons de Jéhu reading', 'Les Compagnons de Jéhu search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'les-compagnons-de-jehu',
    editionId: 'french-gutenberg-les-compagnons-de-jehu',
    books: 58,
    firstBook: 'prologue',
    lastBook: 'un-mot-au-lecteur',
    units: 9066,
    words: 194_747,
    footnotes: 0,
    divisionsSha256: '470f0d5f3988883a26ced8084b0dc1491682c79c58efeee704838c68d9815d05',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['prologue', 1, 'Nous ne savons si le prologue que nous a'],
      ['c29', 1, 'À l’heure à peu près où Roland entrait à'],
      ['un-mot-au-lecteur', 381, 'Alex. Dumas.'],
    ],
  },
  assets: LES_COMPAGNONS_DE_JEHU_ASSETS,
}, {
  id: 'les-compagnons-de-jehu-english',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'France and Italy', startYear: 1799, endYear: 1800 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Companions of Jehu',
  summary: 'The royalist highwaymen of the Companions of Jehu and Roland de Montrevel, aide-de-camp to Bonaparte, in the unsigned English translation P. F. Collier and Son published in 1902.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7079',
  reviewedVersion: 'eBook #7079 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #7079 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870; the translation names no translator and was published in 1902. The Project Gutenberg license applies to the ebook file.',
  attribution: 'The Companions of Jehu by Alexandre Dumas, in the translation published by P. F. Collier and Son in 1902; electronic text from Project Gutenberg.',
  scope: 'The introductory word, the prologue and 56 chapters in 6,576 paragraphs and 185,427 words, with 2 notes',
  estimatedDownloadBytes: LES_COMPAGNONS_DE_JEHU_ENGLISH_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Companions of Jehu reading', 'The Companions of Jehu search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'les-compagnons-de-jehu',
    editionId: 'english-gutenberg-les-compagnons-de-jehu',
    books: 58,
    firstBook: 'introductory-word',
    lastBook: 'c56',
    units: 6576,
    words: 185_427,
    footnotes: 2,
    divisionsSha256: 'c9718670f9271c0a6e2a985fb575c1be699a18c8a90bbc2fe770ff669d7250ab',
    title: 'The Companions of Jehu',
    author: 'Alexandre Dumas, père',
    translator: '',
    samples: [
      ['introductory-word', 1, 'Just about a year ago my old friend, Jul'],
      ['c28', 1, 'Let us leave our four hunters on their w'],
      ['c56', 107, 'None ever knew why he had pursued death '],
    ],
  },
  assets: LES_COMPAGNONS_DE_JEHU_ENGLISH_ASSETS,
}]
