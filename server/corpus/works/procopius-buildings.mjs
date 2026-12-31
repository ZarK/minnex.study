// The Buildings of Justinian: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as PROCOPIUS_BUILDINGS_ASSETS, DOWNLOAD_BYTES as PROCOPIUS_BUILDINGS_DOWNLOAD_BYTES } from '../sources/procopius-buildings-source.mjs'

export const WORK = {
  id: 'procopius-buildings',
  title: 'Of the Buildings of Justinian',
  originalTitle: 'Περὶ κτισμάτων',
  authors: ['Procopius'],
  originalLanguage: 'grc',
  firstPublished: 560,
  editions: [{
    id: 'stewart-gutenberg-buildings',
    resourceId: 'procopius-buildings',
    label: 'Stewart translation (Palestine Pilgrims’ Text Society 1888)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: PROCOPIUS_BUILDINGS_ASSETS[0].id,
    assetIds: [PROCOPIUS_BUILDINGS_ASSETS[0].id],
    divisionLevels: [[2, 3]],
    leaveOutDivisions: ['Transcriber’s Notes', 'CONTENTS.', 'LIST OF PLATES.', 'INDEX.'],
    spinePaths: ['preface', 'introduction', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'appendix-i', 'appendix-ii'],
  }],
}

export const RESOURCE = {
  id: 'procopius-buildings',
  shelf: { author: 'Procopius', region: 'Europe', setting: 'The Byzantine Empire: Constantinople, the Balkans, Mesopotamia, Palestine and North Africa', startYear: 527, endYear: 560 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Of the Buildings of Justinian',
  summary: 'Procopius’s account of the churches, fortresses, aqueducts and cities that the emperor Justinian built across his empire, in Aubrey Stewart’s translation with notes by C. W. Wilson and Hayter Lewis.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/65404',
  reviewedVersion: 'eBook #65404 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #65404 as HTML, read on 2026-12-14',
  rights: 'Public domain: Procopius wrote about 560, the translator Aubrey Stewart died in 1918, and the annotators C. W. Wilson and T. Hayter Lewis died in 1905 and 1898; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Of the Buildings of Justinian by Procopius, translated by Aubrey Stewart and annotated by C. W. Wilson and Hayter Lewis (Palestine Pilgrims’ Text Society, 1888); electronic text from Project Gutenberg.',
  scope: 'The preface, Procopius’s introduction, all 6 books and the two appendices in 267 paragraphs and 45,386 words, with 129 notes. The list of plates and the index are left out',
  estimatedDownloadBytes: PROCOPIUS_BUILDINGS_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['The Buildings of Justinian reading', 'The Buildings of Justinian search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'procopius-buildings',
    editionId: 'stewart-gutenberg-buildings',
    books: 10,
    firstBook: 'preface',
    lastBook: 'appendix-ii',
    units: 267,
    words: 45386,
    footnotes: 129,
    divisionsSha256: 'afb830794b8cf05f3a693412f8ab54bd00835913f6585881d391ffd46371f1a4',
    title: 'The Project Gutenberg eBook of The Buildings of Justinian, by Procopius.',
    samples: [
      ['preface', 1, 'Procopius was born at Cæsarea in Palesti'],
      ['b4', 1, 'I. I count it a toilsome and perilous ta'],
      ['appendix-ii', 5, 'The question is much more difficult to d'],
    ],
  },
  assets: PROCOPIUS_BUILDINGS_ASSETS,
}
