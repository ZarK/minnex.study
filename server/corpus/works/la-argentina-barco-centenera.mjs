// La Argentina, o la conquista del Río de la Plata: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as LA_ARGENTINA_BARCO_CENTENERA_ASSETS, DOWNLOAD_BYTES as LA_ARGENTINA_BARCO_CENTENERA_DOWNLOAD_BYTES } from '../sources/la-argentina-barco-centenera-source.mjs'
import { chapterRange, readableHeading } from './shared/headings.mjs'

// Angelis's printing of 1836: his preliminary discourse, the poet's dedication, and the 28 cantos
// numbered in words ("CANTO DECIMO-TERCIO."), counted. The notes of the whole book stand at its
// end and go back to the lines that cite them.
const ARGENTINA_SECTIONS = [
  { pattern: /^ARGENTINA DE BARCO CENTENERA\.$/u, path: () => 'discurso-preliminar', title: 'Discurso preliminar a la Argentina de Barco Centenera' },
  { pattern: /^AL MARQUES DE CASTEL RODRIGO,$/u, path: () => 'al-marques-de-castel-rodrigo', title: 'Al Marques de Castel Rodrigo' },
  { pattern: /^CANTO [A-Z-]+\.$/u, path: (_match, _part, count) => `c${count}`, title: (match) => readableHeading(match[0]), lines: true },
  { pattern: /^TABLA$/u, skip: true },
  { pattern: /^FE DE ERRATA DE LA ARGENTINA$/u, skip: true },
  { pattern: /^NOTAS:$/u, notes: true },
]

export const WORK = {
  id: 'la-argentina-barco-centenera',
  title: 'La Argentina, o la conquista del Río de la Plata',
  originalTitle: 'Argentina y conquista del Río de la Plata',
  authors: ['Martín del Barco Centenera'],
  originalLanguage: 'spa',
  firstPublished: 1602,
  editions: [{
    id: 'angelis-gutenberg-la-argentina',
    resourceId: 'la-argentina-barco-centenera',
    label: 'Angelis edition of the Spanish text (Project Gutenberg)',
    language: 'spa',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: ARGENTINA_SECTIONS,
    // The contents list repeats the headings: the book is read from its preliminary discourse.
    begins: /^A LA$/u,
    leaveOut: /^(?:A LA|LA ARGENTINA\.)$/u,
    // Italics that run over several lines are marked at their first and last line.
    characters: [[/^([ \t]*)_(?=\S)/gmu, '$1'], [/(?<=\S)_(?=[ \t]*$)/gmu, '']],
    spinePaths: ['discurso-preliminar', 'al-marques-de-castel-rodrigo', ...chapterRange(28)],
  }],
}

export const RESOURCE = {
  id: 'la-argentina-barco-centenera',
  shelf: { author: 'Martín del Barco Centenera', region: 'South America', setting: 'The Río de la Plata, Paraguay, Tucumán and Peru', startYear: 1535, endYear: 1594 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'spa',
  languageName: 'Spanish',
  title: 'La Argentina, o la conquista del Río de la Plata',
  summary: 'El poema histórico de Martín del Barco Centenera sobre la conquista del Río de la Plata, que dio su nombre a la Argentina, impreso en Lisboa en 1602; en la edición de Pedro de Angelis, Buenos Aires, 1836.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/25317',
  reviewedVersion: 'eBook #25317 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #25317 as plain text, read on 2026-12-14',
  rights: 'Public domain: Martín del Barco Centenera died about 1605 and the editor Pedro de Angelis in 1859; the Project Gutenberg license applies to the ebook file.',
  attribution: 'La Argentina, o la conquista del Río de la Plata, by Martín del Barco Centenera (1602), edited by Pedro de Angelis (Buenos Aires, 1836); electronic text from Project Gutenberg.',
  scope: 'Angelis’s preliminary discourse, the poet’s dedication and the 28 cantos, in 1,417 stanzas and paragraphs and 70,868 words, with 93 notes on the lines they gloss, in Spanish; the index of notable things and the list of errata already corrected are left out',
  estimatedDownloadBytes: LA_ARGENTINA_BARCO_CENTENERA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['La Argentina, o la conquista del Río de la Plata reading', 'La Argentina, o la conquista del Río de la Plata search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'la-argentina-barco-centenera',
    editionId: 'angelis-gutenberg-la-argentina',
    books: 30,
    firstBook: 'discurso-preliminar',
    lastBook: 'c28',
    units: 1417,
    words: 70_868,
    footnotes: 93,
    divisionsSha256: 'b1eef93c5bd692ef564286e0b9bb55765a878ac228677c32d8ce76077fd53676',
    title: 'La Argentina',
    author: 'Arcidiano D. Martin del Barco Centenera',
    samples: [
      ['discurso-preliminar', 1, 'Cuando salió á luz este poema sobre la c'],
      ['c14', 1, 'En este canto se cuenta la batalla que h'],
      ['c28', 37, 'Aquí quiero dejarlo, prometiendo\nEn otra'],
    ],
  },
  assets: LA_ARGENTINA_BARCO_CENTENERA_ASSETS,
}
