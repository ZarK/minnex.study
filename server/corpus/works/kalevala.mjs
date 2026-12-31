// Kalevala: the Work, its editions, and the catalog entries the Library offers them under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as KALEVALA_ASSETS, DOWNLOAD_BYTES as KALEVALA_DOWNLOAD_BYTES } from '../sources/kalevala-source.mjs'
import { ASSETS as KALEVALA_FIN_ASSETS, DOWNLOAD_BYTES as KALEVALA_FIN_DOWNLOAD_BYTES } from '../sources/kalevala-fin-source.mjs'
import { chapterRange, readableHeading } from './shared/headings.mjs'

// Crawford: the headings stand at the margin (the contents list sets the same words in from it),
// and a rune's name is on the line under its number.
const CRAWFORD_SECTIONS = [
  { pattern: /^PREFACE$/u, asPrinted: true, path: () => 'preface', title: 'Preface' },
  { pattern: /^PROEM$/u, asPrinted: true, path: () => 'proem', title: 'Proem', lines: true },
  // The second volume opens here; the runes are numbered through both.
  { pattern: /^BOOK II$/u, asPrinted: true, skip: true },
  { pattern: /^RUNE ([IVXL]+)\.$/u, asPrinted: true, path: (match) => `c${romanNumeralValue(match[1])}`, title: (match) => `Rune ${match[1]}`, titled: (name) => readableHeading(name.replace(/—/gu, ' — ')).replace(/ — /gu, '—'), lines: true },
  { pattern: /^EPILOGUE$/u, asPrinted: true, path: () => 'epilogue', title: 'Epilogue', lines: true },
  { pattern: /^GLOSSARY$/u, asPrinted: true, path: () => 'glossary', title: 'Glossary', lines: true },
]

// The Finnish text numbers its fifty poems in words: "Ensimmäinen runo".
const KALEVALA_FINNISH_SECTIONS = [
  { pattern: /^\p{L}+ runo$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[0], lines: true },
]

export const WORK = {
  id: 'kalevala',
  title: 'Kalevala',
  originalTitle: 'Kalevala',
  authors: ['Elias Lönnrot'],
  originalLanguage: 'fin',
  firstPublished: 1849,
  editions: [{
    id: 'crawford-gutenberg-kalevala',
    resourceId: 'kalevala',
    label: 'Crawford translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: CRAWFORD_SECTIONS,
    leaveOut: /^THE END\.?$/u,
    verseIndent: 4,
    spinePaths: ['preface', 'proem', ...chapterRange(50), 'epilogue', 'glossary'],
  }, {
    id: 'lonnrot-gutenberg-kalevala',
    resourceId: 'kalevala-fin',
    label: 'Kalevala, vuoden 1849 teksti (Project Gutenberg)',
    language: 'fin',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: KALEVALA_FINNISH_SECTIONS,
    spinePaths: chapterRange(50),
  }],
}

const SHELF = { author: 'Elias Lönnrot', region: 'Europe', setting: 'Finland and Karelia', startYear: 800, endYear: 1200 }

export const RESOURCES = [{
  id: 'kalevala',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Kalevala',
  summary: 'The Finnish national epic that Elias Lönnrot made from the songs of the rune singers: Wainamoinen, Ilmarinen, Lemminkainen and the Sampo, in John Martin Crawford’s English verse of 1888.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/5186',
  reviewedVersion: 'eBook #5186 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #5186 as plain text, read on 2026-12-14',
  rights: 'Public domain: Elias Lönnrot died in 1884 and John Martin Crawford in 1916; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Kalevala by Elias Lönnrot, translated by John Martin Crawford (1888); electronic text from Project Gutenberg.',
  scope: 'Crawford’s preface, the proem, the 50 runes, the epilogue and the glossary, in 1,531 passages of verse and paragraphs and 136,949 words',
  estimatedDownloadBytes: KALEVALA_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Kalevala reading', 'The Kalevala search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kalevala',
    editionId: 'crawford-gutenberg-kalevala',
    books: 54,
    firstBook: 'preface',
    lastBook: 'glossary',
    units: 1531,
    words: 136_949,
    footnotes: 0,
    divisionsSha256: '3d5136e051256d96422ec10216ce2e05aed55ae1e482b661c69d8d981394f786',
    title: '',
    samples: [
      ['preface', 1, 'The following translation was undertaken'],
      ['c26', 1, 'Ahti, living on the island,\nNear the Kau'],
      ['glossary', 1, 'Aär’nï (Är’nï). The guardian of hidden t'],
    ],
  },
  assets: KALEVALA_ASSETS,
}, {
  id: 'kalevala-fin',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'fin',
  languageName: 'Finnish',
  title: 'Kalevala (suomeksi)',
  summary: 'Kalevala Elias Lönnrotin vuoden 1849 laitoksena, viisikymmentä runoa.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7000',
  reviewedVersion: 'eBook #7000 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #7000 as plain text, read on 2026-12-14',
  rights: 'Public domain: Elias Lönnrot died in 1884 and the text is that of 1849; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Kalevala by Elias Lönnrot (1849); electronic text from Project Gutenberg.',
  scope: 'The 50 poems of the 1849 Kalevala, in 55 passages of verse and 67,340 words, in Finnish',
  estimatedDownloadBytes: KALEVALA_FIN_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Kalevala (suomeksi) reading', 'Kalevala (suomeksi) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kalevala',
    editionId: 'lonnrot-gutenberg-kalevala',
    books: 50,
    firstBook: 'c1',
    lastBook: 'c50',
    units: 55,
    words: 67_340,
    footnotes: 0,
    divisionsSha256: '70274cecfc930ede4aebcc8ffa294c231f6f029ca424a64a531c84a788920e72',
    title: 'The Kalevala',
    author: 'Elias Lönnrot',
    samples: [
      ['c1', 1, 'Mieleni minun tekevi,\naivoni ajattelevi\n'],
      ['c26', 1, 'Ahti oli saarella asuva,\nKaukoniemen kai'],
      ['c50', 2, 'Suuni jo sulkea pitäisi,\nkiinni kieleni '],
    ],
  },
  assets: KALEVALA_FIN_ASSETS,
}]
