// The Lake Regions of Central Africa: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as BURTON_LAKE_REGIONS_CENTRAL_AFRICA_ASSETS, DOWNLOAD_BYTES as BURTON_LAKE_REGIONS_CENTRAL_AFRICA_DOWNLOAD_BYTES } from '../sources/burton-lake-regions-central-africa-source.mjs'

export const WORK = {
  id: 'burton-lake-regions-central-africa',
  title: 'The Lake Regions of Central Africa',
  authors: ['Richard Francis Burton'],
  originalLanguage: 'eng',
  firstPublished: 1860,
  editions: [{
    id: 'gutenberg-burton-lake-regions-central-africa',
    resourceId: 'burton-lake-regions-central-africa',
    label: 'Project Gutenberg 66812 and 66813 (Longman 1860)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: BURTON_LAKE_REGIONS_CENTRAL_AFRICA_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: BURTON_LAKE_REGIONS_CENTRAL_AFRICA_ASSETS[1].id, part: 'v2', title: 'Volume II', divisionLevels: [2, 3, 4] },
    ],
    assetIds: BURTON_LAKE_REGIONS_CENTRAL_AFRICA_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: [
      'CONTENTS OF THE FIRST VOLUME.',
      'LIST OF ILLUSTRATIONS IN THE FIRST VOLUME.',
      'CONTENTS OF THE SECOND VOLUME.',
      'LIST OF ILLUSTRATIONS IN THE SECOND VOLUME.',
      'INDEX.',
      'Transcriber’s Notes',
    ],
    keepDivisions: [
      'LIST STASIMETRIC AND HYPSOMETRIC. NAMES OF KHAMBI OR STAGES MADE BY THE EAST AFRICAN EXPEDITION, AND HEIGHTS OF THE SEVERAL CRUCIAL STATIONS.',
    ],
    spinePaths: [
      'v1/preface', 'v1/dates-of-journeying', 'v1/list-stasimetric-and-hypsometric-names-of/c1', 'v1/list-stasimetric-and-hypsometric-names-of/c2',
      'v1/list-stasimetric-and-hypsometric-names-of/c3', 'v1/list-stasimetric-and-hypsometric-names-of/c4',
      'v1/list-stasimetric-and-hypsometric-names-of/c5', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10',
      'v1/c11', 'v2/c12', 'v2/c13', 'v2/c14', 'v2/c15', 'v2/c16/opening', 'v2/c16/northern-kingdoms-karagwah-uganda-and-unyoro', 'v2/c17', 'v2/c18',
      'v2/c19', 'v2/conclusion', 'v2/appendices/appendix-i-commerce-imports-and-exports', 'v2/appendices/appendix-ii/c1',
      'v2/appendices/appendix-ii/c2',
    ],
  }],
}

export const RESOURCE = {
  id: 'burton-lake-regions-central-africa',
  shelf: { author: 'Richard Francis Burton', region: 'Africa', setting: 'Zanzibar, Unyamwezi and Lake Tanganyika', startYear: 1857, endYear: 1859 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Lake Regions of Central Africa',
  summary: 'Richard Burton’s account of the East African Expedition of 1857 to 1859, from Zanzibar through Ugogo and Unyamwezi to Lake Tanganyika and back, with the geography and peoples of each region.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/66812',
  reviewedVersion: 'eBooks #66812 and #66813 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #66812 and #66813 as HTML, read on 2026-12-14',
  rights: 'Public domain: Richard Francis Burton died in 1890; the Project Gutenberg license applies to the ebook files.',
  attribution: 'The Lake Regions of Central Africa by Richard Francis Burton; electronic text from Project Gutenberg.',
  scope: '2 volumes: a preface, 19 chapters, a conclusion and 2 appendixes in 1,514 paragraphs and 254,735 words',
  estimatedDownloadBytes: BURTON_LAKE_REGIONS_CENTRAL_AFRICA_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_500_000,
  dependentCapabilities: ['The Lake Regions of Central Africa reading', 'The Lake Regions of Central Africa search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'burton-lake-regions-central-africa',
    editionId: 'gutenberg-burton-lake-regions-central-africa',
    books: 31,
    firstBook: 'v1/preface',
    lastBook: 'v2/appendices/appendix-ii/c2',
    units: 1514,
    words: 254_706,
    footnotes: 28,
    divisionsSha256: '2d9cdbc4f809554477ef39d026d94b58b54697afcb48daf17404dd38715e0384',
    title: 'The Lake Regions of Central Africa Vol. I, by Richard F. Burton--A Project Gutenberg eBook.',
    samples: [
      ['v1/preface', 1, 'I had intended this record of personal a'],
      ['v1/c9', 1, 'The third division of the country visite'],
      ['v2/appendices/appendix-ii/c2', 57, '“The Under Secretary of State for India.'],
    ],
  },
  assets: BURTON_LAKE_REGIONS_CENTRAL_AFRICA_ASSETS,
}
