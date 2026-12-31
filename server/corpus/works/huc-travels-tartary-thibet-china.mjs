// Travels in Tartary, Thibet, and China: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as HUC_TRAVELS_TARTARY_THIBET_CHINA_ASSETS, DOWNLOAD_BYTES as HUC_TRAVELS_TARTARY_THIBET_CHINA_DOWNLOAD_BYTES } from '../sources/huc-travels-tartary-thibet-china-source.mjs'

export const WORK = {
  id: 'huc-travels-tartary-thibet-china',
  title: 'Travels in Tartary, Thibet, and China',
  originalTitle: 'Souvenirs d’un voyage dans la Tartarie, le Thibet et la Chine',
  authors: ['Évariste Régis Huc'],
  originalLanguage: 'fra',
  firstPublished: 1850,
  editions: [{
    id: 'hazlitt-gutenberg-huc-travels-tartary-thibet-china',
    resourceId: 'huc-travels-tartary-thibet-china',
    label: 'Hazlitt translation (Project Gutenberg 32747 and 33269)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: HUC_TRAVELS_TARTARY_THIBET_CHINA_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: HUC_TRAVELS_TARTARY_THIBET_CHINA_ASSETS[1].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: HUC_TRAVELS_TARTARY_THIBET_CHINA_ASSETS.map((asset) => asset.id),
    divisionLevels: [2],
    leaveOutDivisions: [
      'CONTENTS OF VOLUME I.',
      'CONTENTS OF VOLUME II.',
      'LIST OF ILLUSTRATIONS.',
    ],
    spinePaths: [
      'v1/preface', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v2/c1', 'v2/c2',
      'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6', 'v2/c7', 'v2/c8', 'v2/c9', 'v2/postscript',
    ],
  }],
}

export const RESOURCE = {
  id: 'huc-travels-tartary-thibet-china',
  shelf: { author: 'Évariste Régis Huc', region: 'Asia', setting: 'Mongolia, Kokonor, Lhasa and western China', startYear: 1844, endYear: 1846 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Travels in Tartary, Thibet, and China',
  summary: 'The Lazarist missionary Évariste Huc’s journey of 1844 to 1846 with Joseph Gabet from the Mongolian steppe by Kokonor to Lhasa, and their return under escort across China. In William Hazlitt’s English translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/32747',
  reviewedVersion: 'eBooks #32747 and #33269 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #32747 and #33269 as HTML, read on 2026-12-14',
  rights: 'Public domain: Évariste Régis Huc died in 1860 and the translator William Hazlitt in 1893; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Travels in Tartary, Thibet, and China by Évariste Régis Huc, translated by William Hazlitt; electronic text from Project Gutenberg.',
  scope: '2 volumes: a preface, 21 chapters and a postscript in 1,496 paragraphs and 245,500 words',
  estimatedDownloadBytes: HUC_TRAVELS_TARTARY_THIBET_CHINA_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Travels in Tartary, Thibet, and China reading', 'Travels in Tartary, Thibet, and China search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'huc-travels-tartary-thibet-china',
    editionId: 'hazlitt-gutenberg-huc-travels-tartary-thibet-china',
    books: 23,
    firstBook: 'v1/preface',
    lastBook: 'v2/postscript',
    units: 1496,
    words: 245_500,
    footnotes: 40,
    divisionsSha256: '4411e471ac078c9753c6338d5186e7714cadef89015b02f40f162b9fdb2b70fa',
    title: 'Travels in Tartary, Thibet, and China',
    author: 'Evariste Regis Huc',
    samples: [
      ['v1/preface', 1, 'The Pope having, about the year 1844, be'],
      ['v1/c11', 1, 'Sketch of the Tartar Nations.'],
      ['v2/postscript', 2, 'Our entrance into China, for the purpose'],
    ],
  },
  assets: HUC_TRAVELS_TARTARY_THIBET_CHINA_ASSETS,
}
