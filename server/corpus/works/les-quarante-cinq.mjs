// Les Quarante-Cinq: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as LES_QUARANTE_CINQ_1_ASSETS, DOWNLOAD_BYTES as LES_QUARANTE_CINQ_1_DOWNLOAD_BYTES } from '../sources/les-quarante-cinq-1-source.mjs'
import { ASSETS as LES_QUARANTE_CINQ_2_ASSETS, DOWNLOAD_BYTES as LES_QUARANTE_CINQ_2_DOWNLOAD_BYTES } from '../sources/les-quarante-cinq-2-source.mjs'
import { ASSETS as LES_QUARANTE_CINQ_3_ASSETS, DOWNLOAD_BYTES as LES_QUARANTE_CINQ_3_DOWNLOAD_BYTES } from '../sources/les-quarante-cinq-3-source.mjs'
import { DUMAS_LEAVE_OUT, DUMAS_CHARACTERS, DUMAS_NUMBERED_CHAPTERS, DUMAS_TABLE } from './shared/dumas-french.mjs'
import { chapterRange } from './shared/headings.mjs'

// Counted through the tomes, as the printing misnumbers chapters 36, 43, 45, 64 and 87.
const QUARANTE_CINQ_TOMES = { v1: 0, v2: 31, v3: 63 }
const QUARANTE_CINQ_SECTIONS = [
  { ...DUMAS_NUMBERED_CHAPTERS, title: (_match, part, count) => `Chapitre ${QUARANTE_CINQ_TOMES[part] + count}` },
  DUMAS_TABLE,
]

export const WORK = {
  id: 'les-quarante-cinq',
  title: 'Les Quarante-Cinq',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1847,
  series: { id: 'dumas-valois', title: 'The Valois Romances', position: 3 },
  editions: [{
    id: 'french-gutenberg-les-quarante-cinq',
    resourceId: 'les-quarante-cinq',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    volumes: [
      { assetId: LES_QUARANTE_CINQ_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
      { assetId: LES_QUARANTE_CINQ_2_ASSETS[0].id, part: 'v2', title: 'Tome 2' },
      { assetId: LES_QUARANTE_CINQ_3_ASSETS[0].id, part: 'v3', title: 'Tome 3' },
    ],
    assetIds: [LES_QUARANTE_CINQ_1_ASSETS[0].id, LES_QUARANTE_CINQ_2_ASSETS[0].id, LES_QUARANTE_CINQ_3_ASSETS[0].id],
    sections: QUARANTE_CINQ_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: [...chapterRange(31, 'v1/'), ...chapterRange(32, 'v2/'), ...chapterRange(28, 'v3/')],
  }],
}

export const RESOURCE = {
  id: 'les-quarante-cinq',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-valois', title: 'The Valois Romances', position: 3 }, region: 'Europe', setting: 'France and Flanders', startYear: 1585, endYear: 1586 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Les Quarante-Cinq',
  summary: 'Henri III’s forty-five guardsmen and the struggle with the Guises, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7770',
  reviewedVersion: 'eBooks #7770, #7771, #7772 as read on 2026-10-31',
  publishedVersion: 'eBooks #7770, #7771, #7772 as read on 2026-10-31',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Les Quarante-Cinq by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The three parts, 91 chapters in 12,043 paragraphs and 241,860 words, with 1 note, in French',
  estimatedDownloadBytes: LES_QUARANTE_CINQ_1_DOWNLOAD_BYTES + LES_QUARANTE_CINQ_2_DOWNLOAD_BYTES + LES_QUARANTE_CINQ_3_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Les Quarante-Cinq reading', 'Les Quarante-Cinq search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'les-quarante-cinq',
    editionId: 'french-gutenberg-les-quarante-cinq',
    books: 91,
    firstBook: 'v1/c1',
    lastBook: 'v3/c28',
    units: 12043,
    words: 241_860,
    footnotes: 1,
    title: 'Les Quarante-Cinq -- Tome 1',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['v1/c1', 1, 'Etiamsi omnes!'],
      ['v2/c15', 1, 'La reine habitait l\'autre aile du châtea'],
      ['v3/c28', 46, '(Il renversera le puissant du trône et f'],
    ],
  },
  assets: [...LES_QUARANTE_CINQ_1_ASSETS, ...LES_QUARANTE_CINQ_2_ASSETS, ...LES_QUARANTE_CINQ_3_ASSETS],
}
