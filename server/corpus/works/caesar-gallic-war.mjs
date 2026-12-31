// Caesar’s Gallic War: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as CAESAR_GALLIC_WAR_ASSETS, DOWNLOAD_BYTES as CAESAR_GALLIC_WAR_DOWNLOAD_BYTES } from '../sources/caesar-gallic-war-source.mjs'
import { romanNumber } from './shared/classical.mjs'

// The volume prints the Gallic War and then the Civil War. This Work is the Gallic War: the
// stretch headed "THE CIVIL WAR" is left out, in the contents list and in the text, and so is the
// index, which covers both.
const GALLIC_WAR_SECTIONS = [
  { pattern: /^INTRODUCTION$/u, path: () => 'introduction', title: 'Introduction' },
  { pattern: /^THE CIVIL WAR$/u, leaveOutUntil: /^(?:THE WAR IN GAUL|INDEX)$/u },
  { pattern: /^(?:CONTENTS|THE WAR IN GAUL|INDEX)$/u, skip: true },
  { pattern: /^BOOK ([IVX]+)$/u, path: (match) => `b${romanNumber(match[1])}` },
]

export const WORK = {
  id: 'caesar-gallic-war',
  title: 'Commentaries on the Gallic War',
  originalTitle: 'Commentarii de Bello Gallico',
  authors: ['Julius Caesar', 'Aulus Hirtius'],
  originalLanguage: 'lat',
  firstPublished: -50,
  editions: [{
    id: 'mcdevitte-bohn-gutenberg-gallic-war',
    resourceId: 'caesar-gallic-war',
    label: 'McDevitte and Bohn translation (Everyman 1915)',
    language: 'eng',
    format: 'gutenberg-text',
    textAssetId: CAESAR_GALLIC_WAR_ASSETS[0].id,
    assetIds: [CAESAR_GALLIC_WAR_ASSETS[0].id],
    sections: GALLIC_WAR_SECTIONS,
    spinePaths: ['introduction', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'],
  }],
}

export const RESOURCE = {
  id: 'caesar-gallic-war',
  shelf: { author: 'Julius Caesar', region: 'Europe', setting: 'Gaul, Britain and Germania', startYear: -58, endYear: -50 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Commentaries on the Gallic War',
  summary: 'Caesar’s own account of his eight years of war in Gaul, with the eighth book that Aulus Hirtius added, in the translation of W. A. McDevitte and W. S. Bohn with Thomas De Quincey’s introduction.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/10657',
  reviewedVersion: 'eBook #10657, file 10657-0.txt, read on 2026-12-14',
  publishedVersion: 'eBook #10657, file 10657-0.txt, read on 2026-12-14',
  rights: 'Public domain: Julius Caesar died in 44 BCE and Aulus Hirtius in 43 BCE, the translators W. A. McDevitte and W. S. Bohn died in 1909 and 1868, and Thomas De Quincey, who wrote the introduction, died in 1859; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The War in Gaul from “De Bello Gallico” and Other Commentaries of Caius Julius Caesar, translated by W. A. McDevitte and W. S. Bohn, with an introduction by Thomas De Quincey (J. M. Dent, 1915); electronic text from Project Gutenberg.',
  scope: 'The introduction and all 8 books of the Gallic War in 429 paragraphs and 91,701 words. The Civil War, printed in the same volume, is not part of this Work, and the index of both is left out',
  estimatedDownloadBytes: CAESAR_GALLIC_WAR_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Caesar’s Gallic War reading', 'Caesar’s Gallic War search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'caesar-gallic-war',
    editionId: 'mcdevitte-bohn-gutenberg-gallic-war',
    books: 9,
    firstBook: 'introduction',
    lastBook: 'b8',
    units: 429,
    words: 91701,
    footnotes: 0,
    divisionsSha256: 'c8531adfb8ef3c94732b88c84aff9a6ae777b208012b8c111dfba5a2ff6b5d28',
    samples: [
      ['introduction', 1, 'BY THOMAS DE QUINCEY'],
      ['b4', 1, 'I.-The following winter (this was the ye'],
      ['b8', 58, 'LV.—He himself set out for Italy; where '],
    ],
  },
  assets: CAESAR_GALLIC_WAR_ASSETS,
}
