// The Death of the Gods: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as DEATH_OF_THE_GODS_ASSETS, DOWNLOAD_BYTES as DEATH_OF_THE_GODS_DOWNLOAD_BYTES } from '../sources/death-of-the-gods-source.mjs'

export const WORK = {
  id: 'death-of-the-gods',
  title: 'The Death of the Gods',
  originalTitle: 'Смерть богов. Юлиан Отступник',
  authors: ['Dmitry Merezhkovsky'],
  originalLanguage: 'rus',
  firstPublished: 1895,
  series: { id: 'christ-and-antichrist', title: 'Christ and Antichrist', position: 1 },
  editions: [{
    id: 'trench-gutenberg-death-of-the-gods',
    resourceId: 'death-of-the-gods',
    label: 'Trench translation (Project Gutenberg 46492)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: DEATH_OF_THE_GODS_ASSETS[0].id,
    assetIds: [DEATH_OF_THE_GODS_ASSETS[0].id],
    // The two parts and their chapters are set in headings of one size.
    divisionKindsNest: true,
    // The file sets all its notes in one block.
    noteParagraphs: true,
    spinePaths: [
      'merejkowski', 'p1/c1', 'p1/c2', 'p1/c3', 'p1/c4', 'p1/c5', 'p1/c6', 'p1/c7', 'p1/c8', 'p1/c9', 'p1/c10',
      'p1/c11', 'p1/c12', 'p1/c13', 'p1/c14', 'p1/c15', 'p1/c16', 'p1/c17', 'p1/c18', 'p1/c19', 'p1/c20', 'p1/c21',
      'p1/c22', 'p1/c23', 'p2/c1', 'p2/c2', 'p2/c3', 'p2/c4', 'p2/c5', 'p2/c6', 'p2/c7', 'p2/c8', 'p2/c9',
      'p2/c10', 'p2/c11', 'p2/c12', 'p2/c13', 'p2/c14', 'p2/c15', 'p2/c16', 'p2/c17', 'p2/c18', 'p2/c19', 'p2/c20',
      'p2/c21',
    ],
  }],
}

export const RESOURCE = {
  id: 'death-of-the-gods',
  shelf: { author: 'Dmitry Merezhkovsky', series: { id: 'christ-and-antichrist', title: 'Christ and Antichrist', position: 1 }, region: 'Europe', setting: 'The Roman Empire under Julian', startYear: 351, endYear: 363 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Death of the Gods',
  summary: 'Dmitry Merezhkovsky’s novel of the emperor Julian the Apostate, the first part of his trilogy Christ and Antichrist. In Herbert Trench’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/46492',
  reviewedVersion: 'eBook #46492 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #46492 as HTML, read on 2026-12-14',
  rights: 'Public domain: Dmitry Merezhkovsky died in 1941 and the translator Herbert Trench in 1923; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Death of the Gods by Dmitry Merezhkovsky, translated by Herbert Trench (1901); electronic text from Project Gutenberg.',
  scope: 'A note on the author and two parts in 44 chapters, 2,991 paragraphs and 105,486 words, with 11 notes',
  estimatedDownloadBytes: DEATH_OF_THE_GODS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Death of the Gods reading', 'The Death of the Gods search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'death-of-the-gods',
    editionId: 'trench-gutenberg-death-of-the-gods',
    books: 45,
    firstBook: 'merejkowski',
    lastBook: 'p2/c21',
    units: 2991,
    words: 105_486,
    footnotes: 11,
    divisionsSha256: '474b90ada4dc7795150d43f94c9167fc103c4776cd4bf754fc27cd8550506f59',
    title: 'The Death of The Gods, by Dmitri Mérejkowski—a Project Gutenberg eBook.',
    samples: [
      ['merejkowski', 1, 'Dmitri Mérejkowski is perhaps the most i'],
      ['p1/c22', 1, 'The Emperor Constantius meantime was pas'],
      ['p2/c21', 47, 'THE END'],
    ],
  },
  assets: DEATH_OF_THE_GODS_ASSETS,
}
