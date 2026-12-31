// Sallust: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as SALLUST_CATILINE_JUGURTHA_ASSETS, DOWNLOAD_BYTES as SALLUST_CATILINE_JUGURTHA_DOWNLOAD_BYTES } from '../sources/sallust-catiline-jugurtha-source.mjs'

// The notes to the Conspiracy stand after it and those to the Jugurthine War at the end, each
// numbered from 1; every note joins the paragraph that cites it.
const SALLUST_SECTIONS = [
  { pattern: /^CONSPIRACY OF CATILINE\.$/u, path: () => 'conspiracy-of-catiline', title: 'Conspiracy of Catiline' },
  { pattern: /^NOTES\.$|^NOTES FOR THE JUGURTHINE WAR$/u, notes: true },
  { pattern: /^CHRONOLOGY OF THE CONSPIRACY OF CATILINE\.$/u, endsNotes: true },
  { pattern: /^EXTRACTED FROM DE BROSSES\.$/u, path: () => 'chronology', title: 'Chronology of the Conspiracy of Catiline, extracted from De Brosses' },
  { pattern: /^THE JUGURTHINE WAR$/u, path: () => 'jugurthine-war', title: 'The Jugurthine War' },
]

export const WORK = {
  id: 'sallust-catiline-jugurtha',
  title: 'Conspiracy of Catiline and the Jugurthine War',
  originalTitle: 'De Catilinae coniuratione; Bellum Iugurthinum',
  authors: ['Sallust'],
  originalLanguage: 'lat',
  firstPublished: -41,
  editions: [{
    id: 'watson-gutenberg-sallust',
    resourceId: 'sallust-catiline-jugurtha',
    label: 'Watson translation (1852)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: SALLUST_CATILINE_JUGURTHA_ASSETS[0].id,
    assetIds: [SALLUST_CATILINE_JUGURTHA_ASSETS[0].id],
    encoding: 'latin1',
    sections: SALLUST_SECTIONS,
    // The transcription numbers a few marks wrongly; a note no mark cites stays with the note before it.
    strayNotes: true,
    spinePaths: ['conspiracy-of-catiline', 'chronology', 'jugurthine-war'],
  }],
}

export const RESOURCE = {
  id: 'sallust-catiline-jugurtha',
  shelf: { author: 'Sallust', region: 'Europe', setting: 'Rome and Numidia in North Africa', startYear: -112, endYear: -62 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Conspiracy of Catiline and the Jugurthine War',
  summary: 'Sallust’s two histories: the conspiracy of Catiline against the Roman Republic in 63 BCE, and the war against Jugurtha, king of Numidia, in J. S. Watson’s translation with his notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/7990',
  reviewedVersion: 'eBook #7990, file 7990-8.txt, read on 2026-12-14',
  publishedVersion: 'eBook #7990, file 7990-8.txt, read on 2026-12-14',
  rights: 'Public domain: Sallust died about 35 BCE and the translator J. S. Watson died in 1884; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Sallust’s Conspiracy of Catiline and the Jugurthine War, literally translated with explanatory notes by the Rev. John Selby Watson (1852); electronic text from Project Gutenberg.',
  scope: 'Both histories whole, each with its argument, and the chronology of the conspiracy, in 385 paragraphs and 56,785 words, with 632 notes',
  estimatedDownloadBytes: SALLUST_CATILINE_JUGURTHA_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Sallust reading', 'Sallust search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'sallust-catiline-jugurtha',
    editionId: 'watson-gutenberg-sallust',
    books: 3,
    firstBook: 'conspiracy-of-catiline',
    lastBook: 'jugurthine-war',
    units: 385,
    words: 56785,
    footnotes: 632,
    divisionsSha256: '13abf81d8f55cfc6e7b33b29e6645cdad5c3b7a0c2ae2f4f552994c8832b3ff6',
    title: 'Conspiracy of Catiline and The Jurgurthine War',
    author: 'Sallust',
    samples: [
      ['conspiracy-of-catiline', 1, 'THE ARGUMENT.'],
      ['chronology', 1, 'A.U.C 685.—COSS. L. CAECILIUS METELLUS, '],
      ['jugurthine-war', 238, 'CXIV. At this period war was carried on '],
    ],
  },
  assets: SALLUST_CATILINE_JUGURTHA_ASSETS,
}
