// The Lusiads: the Work, its editions, and the catalog entries the Library offers them under.

import { romanNumeralValue } from '../chaptered-prose.mjs'
import { ASSETS as LUSIADS_1_ASSETS, DOWNLOAD_BYTES as LUSIADS_1_DOWNLOAD_BYTES } from '../sources/lusiads-1-source.mjs'
import { ASSETS as LUSIADS_2_ASSETS, DOWNLOAD_BYTES as LUSIADS_2_DOWNLOAD_BYTES } from '../sources/lusiads-2-source.mjs'
import { ASSETS as LUSIADS_POR_ASSETS, DOWNLOAD_BYTES as LUSIADS_POR_DOWNLOAD_BYTES } from '../sources/lusiads-por-source.mjs'
import { chapterRange } from './shared/headings.mjs'

// Burton's two volumes. Each canto is headed twice, once over its arguments and once over its
// stanzas; its footnotes stand at its end, and go back to the stanzas that cite them.
const BURTON_SECTIONS = [
  { pattern: /^(?:CANTO [IVX]+\. ENDNOTES|REJECTED STANZAS ENDNOTES)\.$/u, asPrinted: true, notes: true, untilHeading: true },
  { pattern: /^(?:THE END\.|WYMAN AND SONS, PRINTERS,.*|TRANSCRIBER’S NOTES)$/u, endsNotes: true },
  { pattern: /^CONTENTS\.$/u, asPrinted: true, skip: true },
  { pattern: /^  To$/u, asPrinted: true, path: (_match, part) => `${part}/dedication`, title: 'Dedication', lines: true },
  { pattern: /^  TO MY MASTER$/u, asPrinted: true, path: (_match, part) => `${part}/to-my-master-camoens`, title: 'To My Master Camoens', lines: true },
  { pattern: /^EDITOR’S PREFACE\.$/u, asPrinted: true, path: (_match, part) => `${part}/editors-preface`, title: 'Editor’s Preface' },
  { pattern: /^PREFACE\.$/u, asPrinted: true, path: (_match, part) => `${part}/preface`, title: 'Preface' },
  { pattern: /^NOTE\.$/u, asPrinted: true, path: (_match, part) => (part === 'v1' ? 'v1/note' : 'v2/rejected-stanzas-note'), title: (_match, part) => (part === 'v1' ? 'Note' : 'The Rejected Stanzas: Note'), lines: (_match, part) => part === 'v1' },
  { pattern: /^CANTO ([IVX]+)\.$/u, asPrinted: true, path: (match, part, count) => `${part}/c${romanNumeralValue(match[1])}${count % 2 === 1 ? '-argument' : ''}`, title: (match, _part, count) => `Canto ${match[1]}${count % 2 === 1 ? ': Argument' : ''}`, lines: true },
  // The heading of the rejected stanzas and its Portuguese under it are in the titles below.
  { pattern: /^THE REJECTED STANZAS\.$/u, asPrinted: true, skip: true },
  { pattern: /^ESTANCIAS DESPREZADAS\.$/u, asPrinted: true, path: () => 'v2/estancias-desprezadas', title: 'Estancias Desprezadas', lines: true },
  { pattern: /^MANUSCRIPT NO\. (1|II)\.$/u, asPrinted: true, path: (_match, _part, count) => `v2/rejected-stanzas-manuscript-${count}`, title: (match) => `The Rejected Stanzas: Manuscript No. ${match[1]}`, lines: true },
]

const PORTUGUESE_CANTOS = [
  { pattern: /^Canto (?:Primeiro|Segundo|Terceiro|Quarto|Quinto|Sexto|Sétimo|Oitavo|Nono|Décimo)$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[0], lines: true },
]

export const WORK = {
  id: 'lusiads',
  title: 'The Lusiads',
  originalTitle: 'Os Lusíadas',
  authors: ['Luís de Camões'],
  originalLanguage: 'por',
  firstPublished: 1572,
  editions: [{
    id: 'burton-gutenberg-lusiads',
    resourceId: 'lusiads',
    label: 'Burton translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    printedLabels: true,
    volumes: [
    { assetId: LUSIADS_1_ASSETS[0].id, part: 'v1', title: 'Volume I' },
    { assetId: LUSIADS_2_ASSETS[0].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: [LUSIADS_1_ASSETS[0].id, LUSIADS_2_ASSETS[0].id],
    sections: BURTON_SECTIONS,
    leaveOut: /^(?:CAMOENS:|Os Lusiadas|\(The Lusiads\)\.)$/u,
    // Italics that run over several lines of verse are marked at their first and last line; and one
    // note, 132, is cited twice in its stanza, as 132a and 132b.
    characters: [[/^([ \t]*)_(?=\S)/gmu, '$1'], [/(?<=\S)_(?=[ \t]*$)/gmu, ''], [/\[132a\]/u, '[132]'], [/\[132b\]/u, '']],
    spinePaths: [
      'v1/dedication', 'v1/to-my-master-camoens', 'v1/editors-preface', 'v1/preface', 'v1/note', 'v1/c1-argument',
      'v1/c1', 'v1/c2-argument', 'v1/c2', 'v1/c3-argument', 'v1/c3', 'v1/c4-argument',
      'v1/c4', 'v1/c5-argument', 'v1/c5', 'v1/c6-argument', 'v1/c6', 'v2/c7-argument',
      'v2/c7', 'v2/c8-argument', 'v2/c8', 'v2/c9-argument', 'v2/c9', 'v2/c10-argument',
      'v2/c10', 'v2/rejected-stanzas-note', 'v2/estancias-desprezadas', 'v2/rejected-stanzas-manuscript-1', 'v2/rejected-stanzas-manuscript-2',
    ],
  }, {
    id: 'portuguese-gutenberg-lusiads',
    resourceId: 'lusiads-por',
    label: 'Os Lusíadas, Portuguese original (Project Gutenberg)',
    language: 'por',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: PORTUGUESE_CANTOS,
    // The typist's closing rule and line.
    leaveOut: /^(?:[—-]+oOo[—-]+|Final de Os Lusíadas)$/u,
    spinePaths: chapterRange(10),
  }],
}

const SHELF = { author: 'Luís de Camões', region: 'Asia', setting: 'Portugal, the coasts of Africa, the Indian Ocean and Calicut', startYear: 1497, endYear: 1499 }

export const RESOURCES = [{
  id: 'lusiads',
  shelf: SHELF,
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Lusiads',
  summary: 'Camões’s epic of Vasco da Gama’s voyage round Africa to India, with the history of Portugal told on the way, in Richard Francis Burton’s English verse of 1880, edited by Isabel Burton.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/77660',
  reviewedVersion: 'eBooks #77660, #77661 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #77660, #77661 as plain text, read on 2026-12-14',
  rights: 'Public domain: Luís de Camões died in 1580, Richard Francis Burton in 1890 and Isabel Burton in 1896; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Os Lusiadas (The Lusiads) by Luís de Camões, Englished by Richard Francis Burton, edited by Isabel Burton (two volumes, 1880); electronic text from Project Gutenberg.',
  scope: 'The two volumes: the dedication, the prefaces, the ten cantos, each with its arguments, and the rejected stanzas, in 1,480 stanzas and paragraphs and 80,198 words, with 283 notes on the stanzas they gloss',
  estimatedDownloadBytes: LUSIADS_1_DOWNLOAD_BYTES + LUSIADS_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Lusiads reading', 'The Lusiads search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'lusiads',
    editionId: 'burton-gutenberg-lusiads',
    books: 29,
    firstBook: 'v1/dedication',
    lastBook: 'v2/rejected-stanzas-manuscript-2',
    units: 1480,
    words: 80_198,
    footnotes: 283,
    divisionsSha256: '4f7cac57337ed4061151ad72c2a851e2eb94717d6cf41260f627be6104aed558',
    title: '',
    samples: [
      ['v1/dedication', 1, 'H. I. M.\nDOM PEDRO DE ALCANTARA,\n(D. PED'],
      ['v1/c5', 1, '“Such words that agèd Sire of honoured m'],
      ['v2/rejected-stanzas-manuscript-2', 82, 'FINIS.'],
    ],
  },
  assets: [...LUSIADS_1_ASSETS, ...LUSIADS_2_ASSETS],
}, {
  id: 'lusiads-por',
  shelf: SHELF,
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'por',
  languageName: 'Portuguese',
  title: 'Os Lusíadas',
  summary: 'Os Lusíadas in Camões’s Portuguese: the ten cantos of Vasco da Gama’s voyage to India.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/3333',
  reviewedVersion: 'eBook #3333 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #3333 as plain text, read on 2026-12-14',
  rights: 'Public domain: Luís de Camões died in 1580; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Os Lusíadas by Luís de Camões (1572); electronic text from Project Gutenberg.',
  scope: 'The ten cantos, each stanza under its number, in 1,102 stanzas and 56,341 words, in Portuguese',
  estimatedDownloadBytes: LUSIADS_POR_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Os Lusíadas reading', 'Os Lusíadas search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'lusiads',
    editionId: 'portuguese-gutenberg-lusiads',
    books: 10,
    firstBook: 'c1',
    lastBook: 'c10',
    units: 1102,
    words: 56_341,
    footnotes: 0,
    divisionsSha256: 'a3d16e8df7096770398ee06c58fa7d07f2b81400f68d649e1ebb26c95b480593',
    title: '',
    samples: [
      ['c1', 1, '1\nAs armas e os barões assinalados,\nQue '],
      ['c6', 1, '1\nNão sabia em que modo festejasse\nO Rei'],
      ['c10', 156, '156\nOu fazendo que, mais que a de Medusa'],
    ],
  },
  assets: LUSIADS_POR_ASSETS,
}]
