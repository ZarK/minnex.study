// Travels into North America: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS, DOWNLOAD_BYTES as KALM_TRAVELS_INTO_NORTH_AMERICA_DOWNLOAD_BYTES } from '../sources/kalm-travels-into-north-america-source.mjs'

export const WORK = {
  id: 'kalm-travels-into-north-america',
  title: 'Travels into North America',
  originalTitle: 'En resa til Norra America',
  authors: ['Pehr Kalm'],
  originalLanguage: 'swe',
  firstPublished: 1770,
  editions: [{
    id: 'forster-gutenberg-kalm-travels-into-north-america',
    resourceId: 'kalm-travels-into-north-america',
    label: 'Forster translation (Project Gutenberg 71849, 72103 and 72737)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS[1].id, part: 'v2', title: 'Volume II' },
      { assetId: KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS[2].id, part: 'v3', title: 'Volume III' },
    ],
    assetIds: KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS.map((asset) => asset.id),
    divisionLevels: [2],
    leaveOutDivisions: [
      'Colophon',
      'INDEX.',
      'LIST OF SUBSCRIBERS.',
    ],
    spinePaths: [
      'v1/preface', 'v1/peter-kalm-s-travels', 'v1/advertisement', 'v2/peter-kalm-s-travels', 'v2/meteorological-observations',
      'v2/meteorological-observations-2', 'v3/preface-of-the-editor', 'v3/peter-kalm-s-travels',
    ],
  }],
}

export const RESOURCE = {
  id: 'kalm-travels-into-north-america',
  shelf: { author: 'Pehr Kalm', region: 'North America', setting: 'Pennsylvania, New Jersey, New York and Canada', startYear: 1748, endYear: 1751 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Travels into North America',
  summary: 'The journal of Pehr Kalm, a pupil of Linnaeus sent by the Swedish Academy of Sciences, through Pennsylvania, New Jersey, New York and Canada from 1748: plants, animals, farming, towns and the customs of the colonists. In Johann Reinhold Forster’s English translation of 1770 and 1771.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/71849',
  reviewedVersion: 'eBooks #71849 and #72103 and #72737 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #71849 and #72103 and #72737 as HTML, read on 2026-12-14',
  rights: 'Public domain: Pehr Kalm died in 1779 and the translator Johann Reinhold Forster in 1798; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Travels into North America by Pehr Kalm, translated by Johann Reinhold Forster; electronic text from Project Gutenberg.',
  scope: '3 volumes: the journal, with the prefaces, and the weather tables in 2,727 paragraphs and 231,148 words',
  estimatedDownloadBytes: KALM_TRAVELS_INTO_NORTH_AMERICA_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Travels into North America reading', 'Travels into North America search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kalm-travels-into-north-america',
    editionId: 'forster-gutenberg-kalm-travels-into-north-america',
    books: 8,
    firstBook: 'v1/preface',
    lastBook: 'v3/peter-kalm-s-travels',
    units: 2727,
    words: 231_148,
    footnotes: 269,
    divisionsSha256: '8f6e761d505c4939d7717d0c107576a7d313f0d327507fa3efc43b4ad2a1e86a',
    title: 'Travels into North America (Volume 1 of 3)',
    author: 'Pehr Kalm (1716–1779)',
    samples: [
      ['v1/preface', 1, 'The present Volume of Professor Kalm’s T'],
      ['v2/meteorological-observations', 1, 'ADVERTISEMENT.'],
      ['v3/peter-kalm-s-travels', 516, 'End of the Third Volume.'],
    ],
  },
  assets: KALM_TRAVELS_INTO_NORTH_AMERICA_ASSETS,
}
