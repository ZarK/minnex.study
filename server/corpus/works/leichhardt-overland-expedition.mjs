// Journal of an Overland Expedition in Australia: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as LEICHHARDT_OVERLAND_EXPEDITION_ASSETS, DOWNLOAD_BYTES as LEICHHARDT_OVERLAND_EXPEDITION_DOWNLOAD_BYTES } from '../sources/leichhardt-overland-expedition-source.mjs'

export const WORK = {
  id: 'leichhardt-overland-expedition',
  title: 'Journal of an Overland Expedition in Australia',
  authors: ['Ludwig Leichhardt'],
  originalLanguage: 'eng',
  firstPublished: 1847,
  editions: [{
    id: 'gutenberg-leichhardt-overland-expedition',
    resourceId: 'leichhardt-overland-expedition',
    label: 'Project Gutenberg 5005',
    language: 'eng',
    format: 'gutenberg-html',
    encoding: 'declared',
    textAssetId: LEICHHARDT_OVERLAND_EXPEDITION_ASSETS[0].id,
    assetIds: [LEICHHARDT_OVERLAND_EXPEDITION_ASSETS[0].id],
    leaveOutDivisions: [
      'LUDWIG LEICHHARDT (1813-1848)',
      'CONTENTS',
    ],
    spinePaths: [
      'preface', 'introduction', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'appendix',
    ],
  }],
}

export const RESOURCE = {
  id: 'leichhardt-overland-expedition',
  shelf: { author: 'Ludwig Leichhardt', region: 'Oceania', setting: 'Queensland, the Gulf of Carpentaria and Arnhem Land', startYear: 1844, endYear: 1845 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Journal of an Overland Expedition in Australia',
  summary: 'Ludwig Leichhardt’s journal of his overland expedition of 1844 and 1845 from Moreton Bay across the north of Australia to Port Essington.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/5005',
  reviewedVersion: 'eBook #5005 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #5005 as HTML, read on 2026-12-14',
  rights: 'Public domain: Ludwig Leichhardt died in 1848; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Journal of an Overland Expedition in Australia by Ludwig Leichhardt; electronic text from Project Gutenberg.',
  scope: 'A preface, an introduction, 15 chapters and an appendix in 977 paragraphs and 137,464 words',
  estimatedDownloadBytes: LEICHHARDT_OVERLAND_EXPEDITION_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Journal of an Overland Expedition in Australia reading', 'Journal of an Overland Expedition in Australia search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'leichhardt-overland-expedition',
    editionId: 'gutenberg-leichhardt-overland-expedition',
    books: 18,
    firstBook: 'preface',
    lastBook: 'appendix',
    units: 977,
    words: 137_464,
    footnotes: 0,
    divisionsSha256: '7340b0c78b6a295f6534ae64f4fafd253ed909094e3ad81943f6ffd5a561e298',
    title: 'Journal of an Overland Expedition in Australia',
    author: 'Ludwig Leichhardt',
    samples: [
      ['preface', 1, 'In preparing this volume for the press, '],
      ['c8', 1, 'BROWN AND CHARLEY QUARREL NIGHT WATCH RO'],
      ['appendix', 19, 'The End'],
    ],
  },
  assets: LEICHHARDT_OVERLAND_EXPEDITION_ASSETS,
}
