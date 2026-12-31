// The History of the Decline and Fall of the Roman Empire: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_1 } from '../sources/gibbon-decline-and-fall-v1-source.mjs'
import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_2 } from '../sources/gibbon-decline-and-fall-v2-source.mjs'
import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_3 } from '../sources/gibbon-decline-and-fall-v3-source.mjs'
import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_4 } from '../sources/gibbon-decline-and-fall-v4-source.mjs'
import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_5 } from '../sources/gibbon-decline-and-fall-v5-source.mjs'
import { ASSETS as GIBBON_DECLINE_AND_FALL_VOLUME_6 } from '../sources/gibbon-decline-and-fall-v6-source.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const GIBBON_DECLINE_AND_FALL_ASSETS = volumeAssets(GIBBON_DECLINE_AND_FALL_VOLUME_1, GIBBON_DECLINE_AND_FALL_VOLUME_2, GIBBON_DECLINE_AND_FALL_VOLUME_3, GIBBON_DECLINE_AND_FALL_VOLUME_4, GIBBON_DECLINE_AND_FALL_VOLUME_5, GIBBON_DECLINE_AND_FALL_VOLUME_6)
const GIBBON_DECLINE_AND_FALL_DOWNLOAD_BYTES = GIBBON_DECLINE_AND_FALL_ASSETS.reduce((total, asset) => total + asset.bytes, 0)
export const WORK = {
  id: 'gibbon-decline-and-fall',
  title: 'The History of the Decline and Fall of the Roman Empire',
  authors: ['Edward Gibbon'],
  originalLanguage: 'eng',
  firstPublished: 1776,
  editions: [{
    id: 'milman-gutenberg-gibbon-decline-and-fall',
    resourceId: 'gibbon-decline-and-fall',
    label: 'With Milman’s notes (1845), 6 vols',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I' },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II' },
      { assetId: 'volume-3', part: 'v3', title: 'Volume III' },
      { assetId: 'volume-4', part: 'v4', title: 'Volume IV' },
      { assetId: 'volume-5', part: 'v5', title: 'Volume V' },
      { assetId: 'volume-6', part: 'v6', title: 'Volume VI' },
    ],
    assetIds: GIBBON_DECLINE_AND_FALL_ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/preface-by-the-editor', 'v1/preface-of-the-author', 'v1/preface-to-the-first-volume', 'v1/preface-to-the-fourth-volume-of', 'v1/c1',
      'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v1/c16',
      'v1/c17', 'v1/c18', 'v1/c19', 'v1/c20', 'v1/c21', 'v1/c22', 'v1/c23', 'v1/c24', 'v1/c25', 'v1/c26', 'v1/c27', 'v1/c28', 'v1/c29', 'v1/c30',
      'v1/c31', 'v1/c32', 'v1/c33', 'v1/c34', 'v1/c35', 'v1/c36', 'v1/c37', 'v1/c38', 'v1/c39', 'v1/c40', 'v1/c41', 'v1/c42', 'v1/c43', 'v1/c44',
      'v1/c45', 'v1/c46', 'v1/c47', 'v1/c48', 'v1/c49', 'v1/c50', 'v1/c51', 'v1/c52', 'v2/c16', 'v2/c17', 'v2/c18', 'v2/c19', 'v2/c20', 'v2/c21',
      'v2/c22', 'v2/c23', 'v2/c24', 'v2/c25', 'v2/c26', 'v2/c27', 'v2/c28', 'v2/c29', 'v2/c30', 'v2/c31', 'v2/c32', 'v2/c33', 'v2/c34', 'v2/c35',
      'v2/c36', 'v2/c37', 'v2/c38', 'v2/c39', 'v2/c40', 'v2/c41', 'v2/c42', 'v2/c43', 'v2/c44', 'v2/c45', 'v2/c46', 'v2/c47', 'v2/c48', 'v2/c49',
      'v2/c50', 'v2/c51', 'v2/c52', 'v2/c53', 'v2/c54', 'v2/c55', 'v2/c56', 'v2/c57', 'v2/c58', 'v2/c59', 'v2/c60', 'v2/c61', 'v2/c62', 'v2/c63',
      'v2/c64', 'v2/c65', 'v2/c66', 'v2/c67', 'v2/c68', 'v2/c69', 'v2/c70', 'v2/c71', 'v2/c72', 'v2/c73', 'v2/c74', 'v3/c27', 'v3/c28', 'v3/c29',
      'v3/c30', 'v3/c31', 'v3/c32', 'v3/c33', 'v3/c34', 'v3/c35', 'v3/c36', 'v3/c37', 'v3/c38', 'v3/c39', 'v3/c40', 'v3/c41', 'v3/c42', 'v3/c43',
      'v3/c44', 'v3/c45', 'v3/c46', 'v3/c47', 'v3/c48', 'v3/c49', 'v3/c50', 'v3/c51', 'v3/c52', 'v3/c53', 'v3/c54', 'v3/c55', 'v3/c56', 'v3/c57',
      'v3/c58', 'v3/c59', 'v3/c60', 'v3/c61', 'v3/c62', 'v3/c63', 'v3/c64', 'v3/c65', 'v3/c66', 'v3/c67', 'v3/c68', 'v3/c69', 'v3/c70', 'v3/c71',
      'v3/c72', 'v3/c73', 'v3/c74', 'v4/c39', 'v4/c40', 'v4/c41', 'v4/c42', 'v4/c43', 'v4/c44', 'v4/c45', 'v4/c46', 'v4/c47', 'v4/c48', 'v4/c49',
      'v4/c50', 'v4/c51', 'v4/c52', 'v4/c53', 'v4/c54', 'v4/c55', 'v4/c56', 'v4/c57', 'v4/c58', 'v4/c59', 'v4/c60', 'v4/c61', 'v4/c62', 'v4/c63',
      'v4/c64', 'v4/c65', 'v4/c66', 'v4/c67', 'v4/c68', 'v4/c69', 'v4/c70', 'v4/c71', 'v4/c72', 'v4/c73', 'v4/c74', 'v4/c75', 'v4/c76', 'v4/c77',
      'v4/c78', 'v4/c79', 'v4/c80', 'v4/c81', 'v4/c82', 'v4/c83', 'v4/c84', 'v4/c85', 'v5/c49', 'v5/c50', 'v5/c51', 'v5/c52', 'v5/c53', 'v5/c54',
      'v5/c55', 'v5/c56', 'v5/c57', 'v5/c58', 'v5/c59', 'v5/c60', 'v5/c61', 'v5/c62', 'v5/c63', 'v5/c64', 'v5/c65', 'v5/c66', 'v5/c67', 'v5/c68',
      'v5/c69', 'v5/c70', 'v5/c71', 'v5/c72', 'v5/c73', 'v5/c74', 'v5/c75', 'v5/c76', 'v5/c77', 'v5/c78', 'v5/c79', 'v5/c80', 'v5/c81', 'v5/c82',
      'v5/c83', 'v5/c84', 'v5/c85', 'v5/c86', 'v5/c87', 'v5/c88', 'v5/c89', 'v5/c90', 'v5/c91', 'v5/c92', 'v5/c93', 'v5/c94', 'v5/c95', 'v5/c96',
      'v6/c59', 'v6/c60', 'v6/c61', 'v6/c62', 'v6/c63', 'v6/c64', 'v6/c65', 'v6/c66', 'v6/c67', 'v6/c68', 'v6/c69', 'v6/c70', 'v6/c71', 'v6/c72',
      'v6/c73', 'v6/c74', 'v6/c75', 'v6/c76', 'v6/c77', 'v6/c78', 'v6/c79', 'v6/c80', 'v6/c81', 'v6/c82', 'v6/c83', 'v6/c84', 'v6/c85', 'v6/c86',
      'v6/c87', 'v6/c88', 'v6/c89', 'v6/c90', 'v6/c91', 'v6/c92', 'v6/c93', 'v6/c94', 'v6/c95', 'v6/c96', 'v6/c97', 'v6/c98', 'v6/c99', 'v6/c100',
    ],
  }],
}

export const RESOURCE = {
  id: 'gibbon-decline-and-fall',
  shelf: { author: 'Edward Gibbon', region: 'Europe', setting: 'The Roman Empire, Byzantium and the Mediterranean', startYear: 98, endYear: 1453 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'The Decline and Fall of the Roman Empire',
  summary: 'Edward Gibbon’s history of Rome from the age of the Antonines to the fall of Constantinople in 1453, in 71 chapters, with his notes and those of H. H. Milman.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/731',
  reviewedVersion: 'eBooks #731 to #736 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #731 to #736 as HTML, read on 2026-12-14',
  rights: 'Public domain: Edward Gibbon died in 1794 and the editor H. H. Milman in 1868; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The History of the Decline and Fall of the Roman Empire by Edward Gibbon, with notes by the Rev. H. H. Milman (1845); electronic text from Project Gutenberg.',
  scope: 'The prefaces and 71 chapters in six volumes, each chapter in the parts the ebook sets it in, in 2,573 paragraphs and 1,085,139 words, with 8,547 notes',
  estimatedDownloadBytes: GIBBON_DECLINE_AND_FALL_DOWNLOAD_BYTES,
  requiredDiskBytes: 33_000_000,
  dependentCapabilities: ['The Decline and Fall of the Roman Empire reading', 'The Decline and Fall of the Roman Empire search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'gibbon-decline-and-fall',
    editionId: 'milman-gutenberg-gibbon-decline-and-fall',
    books: 300,
    firstBook: 'v1/preface-by-the-editor',
    lastBook: 'v6/c100',
    units: 2573,
    words: 1_085_139,
    footnotes: 8547,
    divisionsSha256: '15869dd4238426176e3aaff4a651715cba7c29da6f11d4db6f91595b2bd6caa3',
    title: 'The History of The Decline and Fall of the Roman Empire',
    author: 'Edward Gibbon',
    samples: [
      ['v1/preface-by-the-editor', 1, 'The great work of Gibbon is indispensabl'],
      ['v3/c62', 1, 'Without the help of a personal interview'],
      ['v6/c100', 7, 'Lausanne, June 27 1787'],
    ],
  },
  assets: GIBBON_DECLINE_AND_FALL_ASSETS,
}
