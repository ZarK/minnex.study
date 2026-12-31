// Paa ski over Grønland: the Work, its edition, and the catalog entry the Library offers it under.

import {
  UNPROOFREAD_PAGES as PAA_SKI_UNPROOFREAD,
  ASSETS as PAA_SKI_ASSETS,
  DOWNLOAD_BYTES as PAA_SKI_DOWNLOAD_BYTES,
} from '../sources/paa-ski-over-gronland-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'paa-ski-over-gronland',
  title: 'Paa ski over Grønland',
  authors: ['Fridtjof Nansen'],
  originalLanguage: 'nob',
  firstPublished: 1890,
  editions: [{
    id: 'runeberg-paa-ski-over-gronland',
    resourceId: 'paa-ski-over-gronland',
    label: '1890 Aschehoug edition (Project Runeberg)',
    language: 'nob',
    format: 'runeberg',
    indexAssetId: 'index',
    // The title pages and the list of plates hold no reading text.
    leaveOutDivisions: ['Tittel og innhold', 'Planscher'],
    unproofreadPages: PAA_SKI_UNPROOFREAD,
    assetIds: PAA_SKI_ASSETS.map((asset) => asset.id),
    spinePaths: [
      'fortale',
      ...chapterRange(29),
      ...chapterRange(3, 'tillaeg-ekspeditionens-videnskabelige-udbytte/'),
      ...[
        'indlandsisens-udbredelse',
        'isdaekkets-form-og-maegtighed',
        'hvor-tyk-er-den-gronlandske-indlandsis',
        'indlandsisens-overflade',
        'meteorologiske-iagttagelser',
        'hvilke-krafter-hindrer-indlandsisen-fra-at',
        'dannelsen-af-drumlins-og-aaser',
        'lufttryk',
      ].map((name) => `tillaeg-ekspeditionens-videnskabelige-udbytte/${name}`),
    ],
  }],
}

export const RESOURCE = {
  id: 'paa-ski-over-gronland',
  shelf: { author: 'Fridtjof Nansen', region: 'Europe', setting: 'Norway, Iceland and the Greenland ice sheet', startYear: 1888, endYear: 1889 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'nob',
  languageName: 'Norwegian',
  title: 'Paa ski over Grønland',
  summary: 'Fridtjof Nansen’s own account of the first crossing of the Greenland ice sheet, on skis, in 1888. In the Norwegian of the 1890 first edition.',
  sourceName: 'Project Runeberg',
  sourceUrl: 'https://runeberg.org/paaski/',
  reviewedVersion: 'pages as read on 2026-12-13',
  publishedVersion: 'pages as read on 2026-12-13',
  rights: 'Public domain: Fridtjof Nansen died in 1930 and the book’s illustrators all died before 1955; Project Runeberg’s transcription is free to copy.',
  attribution: 'Paa ski over Grønland by Fridtjof Nansen (Aschehoug, 1890); transcription from Project Runeberg.',
  scope: 'The preface, 29 chapters and the appendix in 1,830 paragraphs and 177,360 words, in Norwegian',
  estimatedDownloadBytes: PAA_SKI_DOWNLOAD_BYTES,
  requiredDiskBytes: 30_000_000,
  dependentCapabilities: ['Paa ski over Grønland reading', 'Paa ski over Grønland search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'paa-ski-over-gronland',
    editionId: 'runeberg-paa-ski-over-gronland',
    books: 41,
    firstBook: 'fortale',
    lastBook: 'tillaeg-ekspeditionens-videnskabelige-udbytte/lufttryk',
    units: 1830,
    words: 177_360,
    footnotes: 0,
    divisionsSha256: 'afe9e1833236954e3fc316619498a5cb898bf10f8f50f29ab88e1b2bf4080e1e',
    samples: [
      ['fortale', 1, 'Jeg kan ikke lade denne bog gaa ud i ver'],
      ['c20', 1, 'Da det led mod midten af september, haab'],
      ['tillaeg-ekspeditionens-videnskabelige-udbytte/lufttryk', 2, 'Dette er, hvad jeg for øieblikket tror a'],
    ],
  },
  assets: PAA_SKI_ASSETS,
}
