// La San-Felice: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as LA_SAN_FELICE_1_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_1_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-1-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_2_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_2_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-2-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_3_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_3_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-3-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_4_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_4_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-4-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_5_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_5_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-5-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_6_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_6_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-6-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_7_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_7_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-7-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_8_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_8_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-8-source.mjs'
import {
  ASSETS as LA_SAN_FELICE_9_ASSETS,
  DOWNLOAD_BYTES as LA_SAN_FELICE_9_DOWNLOAD_BYTES,
} from '../sources/la-san-felice-9-source.mjs'
import { DUMAS_NUMBERED_CHAPTERS, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'

// Nine tomes. Each restarts the path of its chapters and keeps the printed number in the title;
// the seventh tome's title page and the note of the ebook's makers under it are left out.
const SAN_FELICE_SECTIONS = [
  { pattern: /^\[LA SAN-FELICE 7\/9\]$/u, skip: true, through: /^A propos de cette version électronique\.$/u },
  { pattern: /^AVANT-PROPOS$/u, path: () => 'avant-propos', title: 'Avant-propos' },
  // A chapter's name stands in capitals under its number. Chapter CI of the sixth tome has none
  // there and goes straight on to its text; the tome's table names it "CI.--La tempête".
  {
    ...DUMAS_NUMBERED_CHAPTERS,
    titledWhen: /^[^\p{L}]*\p{Lu}[^\p{L}]*\p{Lu}/u,
    title: (match, part) => (part === 'v6' && match[1] === 'CI' ? 'Chapitre CI: La Tempête' : `Chapitre ${match[1]}`),
  },
  // The note that ends the book is set in the middle of the line; the table names it again at the margin.
  { pattern: /^ {20,}NOTE$/u, asPrinted: true, path: (_match, part) => `${part}/note`, title: 'Note' },
  { pattern: /^TABLE$/u, skip: true },
]

export const WORK = {
  id: 'la-san-felice',
  title: 'La San-Felice',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1864,
  editions: [{
    id: 'french-gutenberg-la-san-felice',
    resourceId: 'la-san-felice',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: LA_SAN_FELICE_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
      { assetId: LA_SAN_FELICE_2_ASSETS[0].id, part: 'v2', title: 'Tome 2' },
      { assetId: LA_SAN_FELICE_3_ASSETS[0].id, part: 'v3', title: 'Tome 3' },
      { assetId: LA_SAN_FELICE_4_ASSETS[0].id, part: 'v4', title: 'Tome 4' },
      { assetId: LA_SAN_FELICE_5_ASSETS[0].id, part: 'v5', title: 'Tome 5' },
      { assetId: LA_SAN_FELICE_6_ASSETS[0].id, part: 'v6', title: 'Tome 6' },
      { assetId: LA_SAN_FELICE_7_ASSETS[0].id, part: 'v7', title: 'Tome 7' },
      { assetId: LA_SAN_FELICE_8_ASSETS[0].id, part: 'v8', title: 'Tome 8' },
      { assetId: LA_SAN_FELICE_9_ASSETS[0].id, part: 'v9', title: 'Tome 9' },
    ],
    assetIds: [LA_SAN_FELICE_1_ASSETS[0].id, LA_SAN_FELICE_2_ASSETS[0].id, LA_SAN_FELICE_3_ASSETS[0].id, LA_SAN_FELICE_4_ASSETS[0].id, LA_SAN_FELICE_5_ASSETS[0].id, LA_SAN_FELICE_6_ASSETS[0].id, LA_SAN_FELICE_7_ASSETS[0].id, LA_SAN_FELICE_8_ASSETS[0].id, LA_SAN_FELICE_9_ASSETS[0].id],
    encoding: 'latin1',
    sections: SAN_FELICE_SECTIONS,
    // The titles above a tome's first chapter, and the lines that end a tome.
    leaveOut: new RegExp(`^(?:LA SAN-FELICE|EMMA LYONNA|_+)$|${DUMAS_LEAVE_OUT.source}`, 'u'),
    characters: DUMAS_CHARACTERS,
    spinePaths: [
      'avant-propos', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14',
      'v1/c15', 'v1/c16', 'v1/c17', 'v1/c18', 'v2/c1', 'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11',
      'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/c16', 'v2/c17', 'v2/c18', 'v3/c1', 'v3/c2', 'v3/c3', 'v3/c4', 'v3/c5', 'v3/c6', 'v3/c7', 'v3/c8',
      'v3/c9', 'v3/c10', 'v3/c11', 'v3/c12', 'v3/c13', 'v3/c14', 'v3/c15', 'v3/c16', 'v3/c17', 'v3/c18', 'v3/c19', 'v4/c1', 'v4/c2', 'v4/c3', 'v4/c4',
      'v4/c5', 'v4/c6', 'v4/c7', 'v4/c8', 'v4/c9', 'v4/c10', 'v4/c11', 'v4/c12', 'v4/c13', 'v4/c14', 'v4/c15', 'v4/c16', 'v4/c17', 'v4/c18', 'v4/c19',
      'v4/c20', 'v5/c1', 'v5/c2', 'v5/c3', 'v5/c4', 'v5/c5', 'v5/c6', 'v5/c7', 'v5/c8', 'v5/c9', 'v5/c10', 'v5/c11', 'v5/c12', 'v5/c13', 'v5/c14',
      'v5/c15', 'v5/c16', 'v5/c17', 'v5/c18', 'v5/c19', 'v5/c20', 'v5/c21', 'v5/c22', 'v5/c23', 'v5/c24', 'v6/c1', 'v6/c2', 'v6/c3', 'v6/c4', 'v6/c5',
      'v6/c6', 'v6/c7', 'v6/c8', 'v6/c9', 'v6/c10', 'v6/c11', 'v6/c12', 'v6/c13', 'v6/c14', 'v6/c15', 'v6/c16', 'v6/c17', 'v6/c18', 'v6/c19', 'v6/c20',
      'v7/c1', 'v7/c2', 'v7/c3', 'v7/c4', 'v7/c5', 'v7/c6', 'v7/c7', 'v7/c8', 'v7/c9', 'v7/c10', 'v7/c11', 'v7/c12', 'v7/c13', 'v7/c14', 'v7/c15',
      'v7/c16', 'v7/c17', 'v7/c18', 'v7/c19', 'v7/c20', 'v7/c21', 'v8/c1', 'v8/c2', 'v8/c3', 'v8/c4', 'v8/c5', 'v8/c6', 'v8/c7', 'v8/c8', 'v8/c9',
      'v8/c10', 'v8/c11', 'v8/c12', 'v8/c13', 'v8/c14', 'v8/c15', 'v8/c16', 'v8/c17', 'v8/c18', 'v8/c19', 'v9/c1', 'v9/c2', 'v9/c3', 'v9/c4', 'v9/c5',
      'v9/c6', 'v9/c7', 'v9/c8', 'v9/c9', 'v9/c10', 'v9/c11', 'v9/c12', 'v9/c13', 'v9/c14', 'v9/c15', 'v9/c16', 'v9/c17', 'v9/c18', 'v9/c19', 'v9/c20',
      'v9/c21', 'v9/c22', 'v9/c23', 'v9/note',
    ],
  }],
}

export const RESOURCE = {
  id: 'la-san-felice',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'Naples, Italy', startYear: 1798, endYear: 1800 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'La San-Felice',
  summary: 'Luisa San-Felice and the Parthenopean Republic of 1799, from Nelson’s arrival at Naples to the Bourbon restoration, in Dumas’s own French. The first six tomes follow the edition of 1864 and 1865; the last three follow the 1876 edition, where they are tomes 3 to 5 of Emma Lyonna.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/17693',
  reviewedVersion: 'eBooks #17693, #18401, #18402, #18586, #18773, #18826, #58427, #21017, #21191 as plain text, read on 2026-12-14',
  publishedVersion: 'eBooks #17693, #18401, #18402, #18586, #18773, #18826, #58427, #21017, #21191 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'La San-Felice by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The foreword, 182 chapters in nine tomes and the closing note in 17,524 paragraphs and 545,373 words, with 47 notes, in French',
  estimatedDownloadBytes: LA_SAN_FELICE_1_DOWNLOAD_BYTES + LA_SAN_FELICE_2_DOWNLOAD_BYTES + LA_SAN_FELICE_3_DOWNLOAD_BYTES + LA_SAN_FELICE_4_DOWNLOAD_BYTES + LA_SAN_FELICE_5_DOWNLOAD_BYTES + LA_SAN_FELICE_6_DOWNLOAD_BYTES + LA_SAN_FELICE_7_DOWNLOAD_BYTES + LA_SAN_FELICE_8_DOWNLOAD_BYTES + LA_SAN_FELICE_9_DOWNLOAD_BYTES,
  requiredDiskBytes: 11_000_000,
  dependentCapabilities: ['La San-Felice reading', 'La San-Felice search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'la-san-felice',
    editionId: 'french-gutenberg-la-san-felice',
    books: 184,
    firstBook: 'avant-propos',
    lastBook: 'v9/note',
    units: 17_524,
    words: 545_373,
    footnotes: 47,
    divisionsSha256: '5afea35985431ecf70d4f79eacea36bc2767135dd1d3140be4e4fb94cb9b7a02',
    title: 'La San-Felice, Tome I',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['avant-propos', 1, 'Les événements que je vais raconter sont'],
      ['v5/c17', 1, 'L\'ordre n\'eût point été donné par le gén'],
      ['v9/note', 29, '»Saint-Gratien, 15 septembre 1864.»'],
    ],
  },
  assets: [...LA_SAN_FELICE_1_ASSETS, ...LA_SAN_FELICE_2_ASSETS, ...LA_SAN_FELICE_3_ASSETS, ...LA_SAN_FELICE_4_ASSETS, ...LA_SAN_FELICE_5_ASSETS, ...LA_SAN_FELICE_6_ASSETS, ...LA_SAN_FELICE_7_ASSETS, ...LA_SAN_FELICE_8_ASSETS, ...LA_SAN_FELICE_9_ASSETS],
}
