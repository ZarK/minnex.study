// Travels in the Interior Districts of Africa: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/mungo-park-travels-source.mjs'

export const WORK = {
  id: 'mungo-park-travels',
  title: 'Travels in the Interior Districts of Africa',
  authors: ['Mungo Park'],
  originalLanguage: 'eng',
  firstPublished: 1799,
  editions: [{
    id: 'gutenberg-mungo-park-travels',
    resourceId: 'mungo-park-travels',
    label: 'First edition of 1799 (Project Gutenberg 74976)',
    language: 'eng',
    format: 'gutenberg-html',
    // The contents and the directions for placing the plates hold no reading text.
    textAssetId: ASSETS[0].id,
    leaveOutDivisions: ['CONTENTS.', 'DIRECTIONS FOR PLACING THE PLATES.'],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'preface', 'errata', 'subscribers-names', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11',
      'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19', 'c20', 'c21', 'c22', 'c23', 'c24', 'c25', 'c26',
      'vocabulary-of-the-mandingo-language', 'appendix/opening', 'appendix/c1', 'appendix/c2', 'appendix/c3',
      'appendix/c4', 'appendix/c5/opening', 'appendix/c5/remarks-on-the-positions-of-the', 'appendix/c6/opening',
      'appendix/c6/c1', 'appendix/c6/c2', 'appendix/c6/c3', 'appendix/c7', 'postscript', 'negro-song-from-mr-park-s',
    ],
  }],
}

export const RESOURCE = {
  id: 'mungo-park-travels',
  shelf: { author: 'Mungo Park', region: 'Africa', setting: 'West Africa, from the Gambia to the Niger', startYear: 1795, endYear: 1797 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Travels in the Interior Districts of Africa',
  summary: 'Mungo Park’s account of his journey alone from the Gambia to the Niger in 1795 to 1797, with his Mandingo vocabulary and Major Rennell’s geographical illustrations.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/74976',
  reviewedVersion: 'eBook #74976 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #74976 as HTML, read on 2026-12-14',
  rights: 'Public domain: Mungo Park died in 1806 and James Rennell, who wrote the appendix, in 1830; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Travels in the Interior Districts of Africa by Mungo Park, with geographical illustrations by Major Rennell (1799); electronic text from Project Gutenberg.',
  scope: 'The preface, the errata, the subscribers’ names, 26 chapters, the Mandingo vocabulary, Rennell’s appendix in seven chapters, the postscript and the song in 1,716 paragraphs and 132,175 words, with 200 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Travels in the Interior Districts of Africa reading', 'Travels in the Interior Districts of Africa search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'mungo-park-travels',
    editionId: 'gutenberg-mungo-park-travels',
    books: 44,
    firstBook: 'preface',
    lastBook: 'negro-song-from-mr-park-s',
    units: 1716,
    words: 132_175,
    footnotes: 200,
    divisionsSha256: '1fa0831e7311f153438340d75ccd6f00c1e8976789edae5d6c08eb724b1ad9a0',
    title: 'Travels in the interior districts of Africa | Project Gutenberg',
    samples: [
      ['preface', 1, 'The following Journal, drawn up from ori'],
      ['c20', 1, 'Of the Climate and Seasons. — Winds. — V'],
      ['negro-song-from-mr-park-s', 22, 'Remembrance of the Negro’s care.'],
    ],
  },
  assets: ASSETS,
}
