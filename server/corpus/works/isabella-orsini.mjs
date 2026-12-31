// Isabella Orsini: the Work, its editions, and the catalog entries the Library offers it under.

import {
  ASSETS as ISABELLA_ORSINI_ASSETS,
  DOWNLOAD_BYTES as ISABELLA_ORSINI_DOWNLOAD_BYTES,
} from '../sources/isabella-orsini-source.mjs'
import {
  ASSETS as ISABELLA_ORSINI_ENGLISH_ASSETS,
  DOWNLOAD_BYTES as ISABELLA_ORSINI_ENGLISH_DOWNLOAD_BYTES,
} from '../sources/isabella-orsini-english-source.mjs'
import { ILLUSTRATIONS, ITALIC_MARKS, capitalsAsTitle, romanChapters, standsAlone } from './shared/gutenberg-novels.mjs'

// Nine chapters numbered in words, each named in capitals under its number.
// The chapter names as the book's own contents list spells them; the headings print them in capitals.
const ORSINI_TITLES = ['La colpa', 'L’amore', 'Il cavaliere Lionardo Salviati', 'L’omicidio', 'Pasquino', 'Il figlio', 'La gelosia', 'La confessione', 'La morte']
const orsiniTitle = (printed) => {
  const title = ORSINI_TITLES.find((listed) => `${listed.toUpperCase()}.` === printed)
  if (!title) throw new Error(`The contents list does not name ${printed}`)
  return title
}
// The English translation: the translator's dedication, the author's letter to him, and the nine chapters.
const ORSINI_ENGLISH_SECTIONS = [
  standsAlone(/^TO$/u, 'dedication', 'Dedication'),
  { pattern: /^CONTENTS\.$/u, skip: true, through: /^CHAPTER IX\.$/u },
  standsAlone(/^LETTER\.$/u, 'letter', 'Letter'),
  romanChapters(/^CHAPTER ([IVXLC]+)\.$/u, { titled: capitalsAsTitle }),
  // The publisher's list of new books is no part of the book.
  { pattern: /^NEW BOOKS$/u, skip: true },
]
const ORSINI_SECTIONS = [
  { pattern: /^AL MARCHESE$/u, path: () => 'dedica', title: 'Al marchese Gino Capponi' },
  { pattern: /^INDICE$/u, skip: true },
  { pattern: /^CAPITOLO ([A-Z]+)\.$/u, path: (_match, _part, count) => `c${count}`, title: (match) => `Capitolo ${match[1].toLowerCase()}`, titled: orsiniTitle },
  // The note of the ebook's makers is no part of the book.
  { pattern: /^Nota del Trascrittore$/u, skip: true },
]

export const WORK = {
  id: 'isabella-orsini',
  title: 'Isabella Orsini',
  originalTitle: 'Isabella Orsini, duchessa di Bracciano',
  authors: ['Francesco Domenico Guerrazzi'],
  originalLanguage: 'ita',
  firstPublished: 1844,
  editions: [{
    id: 'italian-gutenberg-isabella-orsini',
    resourceId: 'isabella-orsini',
    label: 'Italian original (Project Gutenberg, the Le Monnier edition of 1880)',
    language: 'ita',
    format: 'gutenberg-text',
    textAssetId: ISABELLA_ORSINI_ASSETS[0].id,
    assetIds: [ISABELLA_ORSINI_ASSETS[0].id],
    encoding: 'utf8',
    sections: ORSINI_SECTIONS,
    // The name the dedication is addressed to, which the title above it gives, the rules and the word that ends the book.
    leaveOut: /^(?:\*GINO CAPPONI\.\*|—+|FINE\.)$/u,
    verseIndent: 4,
    characters: [[/_+/gu, '']],
    spinePaths: ['dedica', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'],
  }, {
    id: 'english-gutenberg-isabella-orsini',
    resourceId: 'isabella-orsini-english',
    label: 'Luigi Monti translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: ISABELLA_ORSINI_ENGLISH_ASSETS[0].id,
    assetIds: [ISABELLA_ORSINI_ENGLISH_ASSETS[0].id],
    sections: ORSINI_ENGLISH_SECTIONS,
    // The book's title above the first chapter, the plates and the words that end the book.
    leaveOut: new RegExp(`^(?:ISABELLA ORSINI\\.|THE END\\.)$|${ILLUSTRATIONS.source}`, 'u'),
    verseIndent: 4,
    characters: ITALIC_MARKS,
    spinePaths: ['dedication', 'letter', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'],
  }],
}

export const RESOURCES = [{
  id: 'isabella-orsini',
  shelf: { author: 'Francesco Domenico Guerrazzi', region: 'Europe', setting: 'Florence, Italy', startYear: 1576, endYear: 1576 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'ita',
  languageName: 'Italian',
  title: 'Isabella Orsini, duchessa di Bracciano',
  summary: 'Francesco Domenico Guerrazzi’s tale of Isabella de’ Medici, Duchess of Bracciano, and her death at her husband’s hand in 1576, in the author’s own Italian.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/38298',
  reviewedVersion: 'eBook #38298 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #38298 as plain text, read on 2026-12-14',
  rights: 'Public domain: Francesco Domenico Guerrazzi died in 1873; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Isabella Orsini, duchessa di Bracciano by Francesco Domenico Guerrazzi; electronic text from Project Gutenberg.',
  scope: 'The dedication and 9 chapters, each with its notes at its end as the book prints them in 1,471 paragraphs and 102,679 words, in Italian',
  estimatedDownloadBytes: ISABELLA_ORSINI_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Isabella Orsini, duchessa di Bracciano reading', 'Isabella Orsini, duchessa di Bracciano search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'isabella-orsini',
    editionId: 'italian-gutenberg-isabella-orsini',
    books: 10,
    firstBook: 'dedica',
    lastBook: 'c9',
    units: 1471,
    words: 102_679,
    footnotes: 0,
    divisionsSha256: 'ae407f23b41f2fcf72a32fd42717763ea927dfa8c726af7f3eddbf3de1170f35',
    title: 'Isabella Orsini, duchessa di Bracciano',
    author: 'Francesco Domenico Guerrazzi',
    translator: '',
    samples: [
      ['dedica', 1, 'Col desiderio di porre l’onorato tuo nom'],
      ['c5', 1, 'DON LOPEZ'],
      ['c9', 331, 'Al Magco M. Giannozzo da Ceparello nostr'],
    ],
  },
  assets: ISABELLA_ORSINI_ASSETS,
}, {
  id: 'isabella-orsini-english',
  shelf: { author: 'Francesco Domenico Guerrazzi', region: 'Europe', setting: 'Florence, Italy', startYear: 1576, endYear: 1576 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Isabella Orsini',
  summary: 'Francesco Domenico Guerrazzi’s tale of Isabella de’ Medici, Duchess of Bracciano, and her death at her husband’s hand in 1576, in Luigi Monti’s English translation of 1859, with the author’s letter to the translator.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/46967',
  reviewedVersion: 'eBook #46967 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #46967 as plain text, read on 2026-12-14',
  rights: 'Public domain: Francesco Domenico Guerrazzi died in 1873 and the translator Luigi Monti in 1914; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Isabella Orsini by Francesco Domenico Guerrazzi, translated by Luigi Monti; electronic text from Project Gutenberg.',
  scope: 'The translator’s dedication, the author’s letter and 9 chapters in 1,313 paragraphs and 88,067 words, with 55 notes',
  estimatedDownloadBytes: ISABELLA_ORSINI_ENGLISH_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Isabella Orsini reading', 'Isabella Orsini search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'isabella-orsini',
    editionId: 'english-gutenberg-isabella-orsini',
    books: 11,
    firstBook: 'dedication',
    lastBook: 'c9',
    units: 1313,
    words: 88_067,
    footnotes: 55,
    divisionsSha256: '4dc071ac50c858f67deb6a74a2a0681869e713299d1ab539ebf866b7f87ffd8b',
    title: '',
    author: '',
    translator: '',
    samples: [
      ['dedication', 1, 'CORNELIUS C. FELTON, LL.D.,'],
      ['c4', 1, 'FRANZ. Voi volete farmi morire di languo'],
      ['c9', 313, '"The Grand-Duke, determined, however, to'],
    ],
  },
  assets: ISABELLA_ORSINI_ENGLISH_ASSETS,
}]
