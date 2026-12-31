// La Reine Margot: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as LA_REINE_MARGOT_1_ASSETS, DOWNLOAD_BYTES as LA_REINE_MARGOT_1_DOWNLOAD_BYTES } from '../sources/la-reine-margot-1-source.mjs'
import { ASSETS as LA_REINE_MARGOT_2_ASSETS, DOWNLOAD_BYTES as LA_REINE_MARGOT_2_DOWNLOAD_BYTES } from '../sources/la-reine-margot-2-source.mjs'
import { DUMAS_NUMBERED_CHAPTERS, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS } from './shared/dumas-french.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'la-reine-margot',
  title: 'La Reine Margot',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1845,
  series: { id: 'dumas-valois', title: 'The Valois Romances', position: 1 },
  editions: [{
    id: 'french-gutenberg-la-reine-margot',
    resourceId: 'la-reine-margot',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'utf8',
    volumes: [
      { assetId: LA_REINE_MARGOT_1_ASSETS[0].id, part: 'v1', title: 'Tome 1' },
      { assetId: LA_REINE_MARGOT_2_ASSETS[0].id, part: 'v2', title: 'Tome 2' },
    ],
    assetIds: [LA_REINE_MARGOT_1_ASSETS[0].id, LA_REINE_MARGOT_2_ASSETS[0].id],
    sections: [DUMAS_NUMBERED_CHAPTERS],
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    // The first tome prints the French of its two Latin passages after its last chapter.
    lateNotes: [[/— Qui est à ma portière\?.*Avec un inconnu\./u, /Cum ignoto/u], [/Je suis seule; entrez, mon cher\./u, /Sola sum/u]],
    spinePaths: [...chapterRange(31, 'v1/'), ...chapterRange(35, 'v2/')],
  }],
}

export const RESOURCE = {
  id: 'la-reine-margot',
  shelf: { author: 'Alexandre Dumas', series: { id: 'dumas-valois', title: 'The Valois Romances', position: 1 }, region: 'Europe', setting: 'France', startYear: 1572, endYear: 1575 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'La Reine Margot',
  summary: 'The Saint Bartholomew’s Day massacre and the court of Charles IX, in Dumas’s own French.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/13856',
  reviewedVersion: 'eBooks #13856, #13857 as read on 2026-10-31',
  publishedVersion: 'eBooks #13856, #13857 as read on 2026-10-31',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook files.',
  attribution: 'La Reine Margot by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: 'The two parts, 66 chapters in 8,270 paragraphs and 206,741 words, with 8 notes, in French',
  estimatedDownloadBytes: LA_REINE_MARGOT_1_DOWNLOAD_BYTES + LA_REINE_MARGOT_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['La Reine Margot reading', 'La Reine Margot search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'la-reine-margot',
    editionId: 'french-gutenberg-la-reine-margot',
    books: 66,
    firstBook: 'v1/c1',
    lastBook: 'v2/c35',
    units: 8270,
    words: 206_741,
    footnotes: 8,
    title: '',
    author: '',
    translator: '',
    samples: [
      ['v1/c1', 1, 'Le lundi, dix-huitième jour du mois d\'ao'],
      ['v2/c3', 1, 'Comme l\'avait dit le duc aux jeunes gens'],
      ['v2/c35', 137, 'Henri poussa un soupir et disparut dans '],
    ],
  },
  assets: [...LA_REINE_MARGOT_1_ASSETS, ...LA_REINE_MARGOT_2_ASSETS],
}
