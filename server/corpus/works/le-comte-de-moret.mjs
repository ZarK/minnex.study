// Le Comte de Moret: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as LE_COMTE_DE_MORET_ASSETS,
  DOWNLOAD_BYTES as LE_COMTE_DE_MORET_DOWNLOAD_BYTES,
} from '../sources/le-comte-de-moret-source.mjs'
import { romanNumeralValue } from '../chaptered-prose.mjs'
import { DUMAS_TABLE, DUMAS_LEAVE_OUT, DUMAS_CHARACTERS, readableFrenchHeading } from './shared/dumas-french.mjs'

// Four volumes, each numbering its own chapters and naming them in capitals under the number.
const MORET_VOLUMES = { PREMIER: ['v1', 'Premier volume'], DEUXIÈME: ['v2', 'Deuxième volume'], TROISIÈME: ['v3', 'Troisième volume'], QUATRIÈME: ['v4', 'Quatrième volume'] }
const MORET_SECTIONS = [
  { pattern: /^(PREMIER|DEUXIÈME|TROISIÈME|QUATRIÈME) VOLUME\.$/u, part: (match) => MORET_VOLUMES[match[1]][0], partTitle: (match) => MORET_VOLUMES[match[1]][1] },
  { pattern: /^CHAPITRE (Ier|[IVXLC]+)\.$/u, path: (match, part) => `${part}/c${match[1] === 'Ier' ? 1 : romanNumeralValue(match[1])}`, title: (match) => `Chapitre ${match[1] === 'Ier' ? 'I' : match[1]}`, titled: readableFrenchHeading, wraps: true },
  DUMAS_TABLE,
]

export const WORK = {
  id: 'le-comte-de-moret',
  title: 'Le Comte de Moret',
  authors: ['Alexandre Dumas'],
  originalLanguage: 'fra',
  firstPublished: 1866,
  editions: [{
    id: 'french-gutenberg-le-comte-de-moret',
    resourceId: 'le-comte-de-moret',
    label: 'French original (Project Gutenberg)',
    language: 'fra',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: LE_COMTE_DE_MORET_ASSETS[0].id,
    assetIds: [LE_COMTE_DE_MORET_ASSETS[0].id],
    encoding: 'latin1',
    sections: MORET_SECTIONS,
    leaveOut: DUMAS_LEAVE_OUT,
    characters: DUMAS_CHARACTERS,
    spinePaths: [
      'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v2/c1', 'v2/c2',
      'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/c10', 'v2/c11', 'v2/c12', 'v2/c13', 'v2/c14', 'v3/c1', 'v3/c2', 'v3/c3', 'v3/c4',
      'v3/c5', 'v3/c6', 'v3/c7', 'v3/c8', 'v3/c9', 'v3/c10', 'v3/c11', 'v3/c12', 'v3/c13', 'v3/c14', 'v3/c15', 'v3/c16', 'v3/c17', 'v3/c18', 'v3/c19',
      'v3/c20', 'v3/c21', 'v4/c1', 'v4/c2', 'v4/c3', 'v4/c4', 'v4/c5', 'v4/c6', 'v4/c7', 'v4/c8', 'v4/c9', 'v4/c10', 'v4/c11', 'v4/c12', 'v4/c13',
      'v4/c14', 'v4/c15', 'v4/c16', 'v4/c17', 'v4/c18', 'v4/c19', 'v4/c20', 'v4/c21', 'v4/c22', 'v4/c23', 'v4/c24',
    ],
  }],
}

export const RESOURCE = {
  id: 'le-comte-de-moret',
  shelf: { author: 'Alexandre Dumas', region: 'Europe', setting: 'France, Savoy and Piedmont', startYear: 1628, endYear: 1632 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'fra',
  languageName: 'French',
  title: 'Le Comte de Moret',
  summary: 'Antoine de Bourbon, Count of Moret and natural son of Henri IV, at the court of Louis XIII and Richelieu, in Dumas’s own French as H. de Mareil printed it in New York in 1866.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37771',
  reviewedVersion: 'eBook #37771 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #37771 as plain text, read on 2026-12-14',
  rights: 'Public domain: Alexandre Dumas died in 1870; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Le Comte de Moret by Alexandre Dumas; electronic text from Project Gutenberg.',
  scope: '73 chapters in four volumes in 7,254 paragraphs and 203,089 words, in French',
  estimatedDownloadBytes: LE_COMTE_DE_MORET_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Le Comte de Moret reading', 'Le Comte de Moret search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'le-comte-de-moret',
    editionId: 'french-gutenberg-le-comte-de-moret',
    books: 73,
    firstBook: 'v1/c1',
    lastBook: 'v4/c24',
    units: 7254,
    words: 203_089,
    footnotes: 0,
    divisionsSha256: 'f7a5e3067647a1685d96af50856bf60658fc3ed835686e3f2575817fa0b3ca06',
    title: 'Le comte de Moret',
    author: 'Alexandre Dumas',
    translator: '',
    samples: [
      ['v1/c1', 1, 'Le voyageur qui, pour ses affaires ou po'],
      ['v3/c9', 1, 'Tandis que toutes ces basses intrigues s'],
      ['v4/c24', 105, 'S\'en apercevait-elle seulement alors, ou'],
    ],
  },
  assets: LE_COMTE_DE_MORET_ASSETS,
}
