// Syria: The Desert and the Sown: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as SYRIA_DESERT_AND_THE_SOWN_ASSETS, DOWNLOAD_BYTES as SYRIA_DESERT_AND_THE_SOWN_DOWNLOAD_BYTES } from '../sources/syria-desert-and-the-sown-source.mjs'

export const WORK = {
  id: 'syria-desert-and-the-sown',
  title: 'Syria: The Desert and the Sown',
  authors: ['Gertrude Lowthian Bell'],
  originalLanguage: 'eng',
  firstPublished: 1907,
  editions: [{
    id: 'gutenberg-syria-desert-and-the-sown',
    resourceId: 'syria-desert-and-the-sown',
    label: 'Project Gutenberg 63731 (E. P. Dutton 1907)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: SYRIA_DESERT_AND_THE_SOWN_ASSETS[0].id,
    assetIds: [SYRIA_DESERT_AND_THE_SOWN_ASSETS[0].id],
    leaveOutDivisions: [
      'E.P. DUTTON AND COMPANY: 1907',
    ],
    spinePaths: [
      'preface', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14',
    ],
  }],
}

export const RESOURCE = {
  id: 'syria-desert-and-the-sown',
  shelf: { author: 'Gertrude Lowthian Bell', region: 'Asia', setting: 'Palestine, the Hauran, Damascus, northern Syria and Antioch', startYear: 1905, endYear: 1905 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Syria: The Desert and the Sown',
  summary: 'Gertrude Bell’s ride of 1905 from Jerusalem through the Jebel Druze, Damascus, Homs, Aleppo and the dead cities of northern Syria to Antioch.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/63731',
  reviewedVersion: 'eBook #63731 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #63731 as HTML, read on 2026-12-14',
  rights: 'Public domain: Gertrude Lowthian Bell died in 1926; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Syria: The Desert and the Sown by Gertrude Lowthian Bell; electronic text from Project Gutenberg.',
  scope: 'A preface and 14 chapters in 604 paragraphs and 88,697 words',
  estimatedDownloadBytes: SYRIA_DESERT_AND_THE_SOWN_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['Syria: The Desert and the Sown reading', 'Syria: The Desert and the Sown search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'syria-desert-and-the-sown',
    editionId: 'gutenberg-syria-desert-and-the-sown',
    books: 15,
    firstBook: 'preface',
    lastBook: 'c14',
    units: 604,
    words: 88_697,
    footnotes: 17,
    divisionsSha256: '2e4dbc3a742499620f8fa6ec6d5d9e699b1e31c1870ad4e5a71d1d133e97e329',
    title: 'The Project Gutenberg eBook of Syria, The Desert and the Sown, by Gertrude Bell.',
    samples: [
      ['preface', 1, 'Those who venture to add a new volume to'],
      ['c7', 1, 'When I had come to Damascus five years b'],
      ['c14', 39, '"Please God!" said I.'],
    ],
  },
  assets: SYRIA_DESERT_AND_THE_SOWN_ASSETS,
}
