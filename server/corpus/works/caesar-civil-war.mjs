// Commentaries on the Civil War: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as CAESAR_CIVIL_WAR_ASSETS, DOWNLOAD_BYTES as CAESAR_CIVIL_WAR_DOWNLOAD_BYTES, SOURCE_COMMIT as CAESAR_CIVIL_WAR_SOURCE_COMMIT } from '../sources/caesar-civil-war-source.mjs'

export const WORK = {
  id: 'caesar-civil-war',
  title: 'Commentaries on the Civil War',
  originalTitle: 'Commentarii de Bello Civili',
  authors: ['Julius Caesar'],
  originalLanguage: 'lat',
  firstPublished: -46,
  editions: [{
    id: 'peskett-perseus-civil-war',
    resourceId: 'caesar-civil-war',
    label: 'Peskett translation (Perseus TEI)',
    language: 'eng',
    format: 'perseus-tei',
    textAssetId: CAESAR_CIVIL_WAR_ASSETS[0].id,
    assetIds: [CAESAR_CIVIL_WAR_ASSETS[0].id],
    spinePaths: ['b1', 'b2', 'b3'],
  }],
}

export const RESOURCE = {
  id: 'caesar-civil-war',
  shelf: { author: 'Julius Caesar', region: 'Europe', setting: 'Italy, Spain, Greece and Egypt', startYear: -49, endYear: -48 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Commentaries on the Civil War',
  summary: 'Caesar’s own account of his war against Pompey and the Senate in 49 and 48 BCE, complete in A. G. Peskett’s translation of 1914.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-latinLit/tree/master/data/phi0448/phi002',
  reviewedVersion: `canonical-latinLit at commit ${CAESAR_CIVIL_WAR_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-latinLit at commit ${CAESAR_CIVIL_WAR_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Julius Caesar died in 44 BCE and A. G. Peskett, whose translation appeared in the Loeb Classical Library in 1914, died in 1931, so the text is free in the United States and Norway. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Commentaries on the Civil War by Julius Caesar, translated by A. G. Peskett (William Heinemann and G. P. Putnam’s Sons, 1914); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'All 3 books in 243 chapters and 53,077 words',
  estimatedDownloadBytes: CAESAR_CIVIL_WAR_DOWNLOAD_BYTES,
  requiredDiskBytes: 1_500_000,
  dependentCapabilities: ['Commentaries on the Civil War reading', 'Commentaries on the Civil War search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'caesar-civil-war',
    editionId: 'peskett-perseus-civil-war',
    books: 3,
    firstBook: 'b1',
    lastBook: 'b3',
    units: 243,
    words: 53077,
    footnotes: 0,
    divisionsSha256: '1be049a5fd6735a8b77f60ca61d559171c797d09c4391cf1887a4e68b2848816',
    title: 'The Civil Wars',
    author: 'Julius Caesar',
    samples: [
      ['b1', 1, 'When Caesar’s dispatch had been handed t'],
      ['b2', 1, 'WHILE this is going on in Spain, the leg'],
      ['b3', 112, 'On the island there is a tower called Ph'],
    ],
  },
  assets: CAESAR_CIVIL_WAR_ASSETS,
}
