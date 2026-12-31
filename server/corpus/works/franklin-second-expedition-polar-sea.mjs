// Narrative of a Second Expedition to the Shores of the Polar Sea, in the Years 1825, 1826, and 1827: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/franklin-second-expedition-polar-sea-source.mjs'

export const WORK = {
  id: 'franklin-second-expedition-polar-sea',
  title: 'Narrative of a Second Expedition to the Shores of the Polar Sea, in the Years 1825, 1826, and 1827',
  authors: ['John Franklin', 'John Richardson'],
  originalLanguage: 'eng',
  firstPublished: 1828,
  editions: [{
    id: 'gutenberg-franklin-second-expedition-polar-sea',
    resourceId: 'franklin-second-expedition-polar-sea',
    label: 'Carey, Lea and Carey, Philadelphia 1828 (Project Gutenberg 33467)',
    language: 'eng',
    format: 'gutenberg-html',
    // The notes this printing sets in its margins stand before their paragraphs, as lines.
    marginLines: true,
    encoding: 'declared',
    // The title page, the dedication to Earl Bathurst, which is set as a display page, the contents, the half-title
    // before the first chapter and the notes of the ebook’s transcriber are left out. The note on the natural history
    // collections is printed under the contents with no heading; it is kept under a title the Library gives it.
    // Richardson’s narrative holds four chapters numbered from one, between Franklin’s fifth and sixth; the running
    // heading printed over each of them, and over Franklin’s sixth, opens the chapter. This printing holds one
    // appendix, Richardson’s topographical and geological notices.
    textAssetId: ASSETS[0].id,
    divisionLevels: [2],
    outerDivisions: ['TRANSCRIBER\'S NOTES:', 'CHAPTER VI.'],
    leaveOutDivisions: ['BY JOHN FRANKLIN,', 'Philadelphia:', 'CONTENTS.', 'SECOND JOURNEY TO THE SHORES', 'OF', 'THE POLAR SEA.', 'TRANSCRIBER\'S NOTES:'],
    leaveOutParagraphs: ['Topographical and Geological Notices, by Dr. Richardson, R.N. · 263'],
    untitledDivisions: [{ opensWith: 'An account of the objects of Natural History', title: 'Note on the natural history collections' }],
    partDivisions: ['DR. RICHARDSON\'S NARRATIVE'],
    openingLines: ['OF THE PROCEEDINGS OF THE EASTERN DETACHMENT OF THE EXPEDITION.', 'CONTINUATION OF THE PROCEEDINGS OF THE EASTERN DETACHMENT.', 'PROCEEDINGS OF THE EASTERN DETACHMENT CONCLUDED.', 'CAPTAIN FRANKLIN\'S NARRATIVE RESUMED.'],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'note-on-the-natural-history-collections', 'introductory-chapter', 'official-instructions', 'c1', 'c2', 'c3',
      'c4', 'c5', 'dr-richardson-s-narrative/c1', 'dr-richardson-s-narrative/c2', 'dr-richardson-s-narrative/c3',
      'dr-richardson-s-narrative/c4', 'c6', 'appendix',
    ],
  }],
}

export const RESOURCE = {
  id: 'franklin-second-expedition-polar-sea',
  shelf: { author: 'John Franklin; John Richardson', region: 'Arctic', setting: 'The Mackenzie River, Great Bear Lake and the Arctic coast of North America', startYear: 1825, endYear: 1827 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Narrative of a Second Expedition to the Shores of the Polar Sea',
  summary: 'John Franklin’s account of his second overland expedition, down the Mackenzie and west along the Arctic coast, with John Richardson’s narrative of the eastern party to the Coppermine and his geological notices.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/33467',
  reviewedVersion: 'eBook #33467 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #33467 as HTML, read on 2026-12-14',
  rights: 'Public domain: John Franklin died in 1847 and John Richardson in 1865; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Narrative of a Second Expedition to the Shores of the Polar Sea, in the Years 1825, 1826, and 1827, by John Franklin and John Richardson (Philadelphia, 1828); electronic text from Project Gutenberg.',
  scope: 'The note on the natural history collections, the introductory chapter, the official instructions, Franklin’s six chapters, Richardson’s narrative in four chapters between the fifth and the sixth, and the appendix in 1,164 paragraphs and 129,531 words, with 45 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Narrative of a Second Expedition to the Shores of the Polar Sea reading', 'Narrative of a Second Expedition to the Shores of the Polar Sea search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'franklin-second-expedition-polar-sea',
    editionId: 'gutenberg-franklin-second-expedition-polar-sea',
    books: 14,
    firstBook: 'note-on-the-natural-history-collections',
    lastBook: 'appendix',
    units: 1164,
    words: 129_531,
    footnotes: 45,
    divisionsSha256: '9d577875308dc81c0171a9e5aa67c5ed0ef7f03bc5ec9fbde0b83e0123d1958b',
    title: 'Narrative of a Second Expedition to the Shores of the Polar Sea',
    author: 'John Franklin',
    samples: [
      ['note-on-the-natural-history-collections', 1, 'An account of the objects of Natural His'],
      ['c5', 1, 'Commence Return to the Mackenzie—Delayed'],
      ['appendix', 175, 'THE END.'],
    ],
  },
  assets: ASSETS,
}
