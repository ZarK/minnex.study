// Narrative of a Journey to the Shores of the Polar Sea, in the Years 1819-20-21-22: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/franklin-journey-polar-sea-source.mjs'

export const WORK = {
  id: 'franklin-journey-polar-sea',
  title: 'Narrative of a Journey to the Shores of the Polar Sea, in the Years 1819-20-21-22',
  authors: ['John Franklin'],
  originalLanguage: 'eng',
  firstPublished: 1823,
  editions: [{
    id: 'gutenberg-franklin-journey-polar-sea',
    resourceId: 'franklin-journey-polar-sea',
    label: 'Third edition, John Murray 1824 (Project Gutenberg 18979 and 18985)',
    language: 'eng',
    format: 'gutenberg-html',
    // The title pages, the dedication to Earl Bathurst, which is set as a display page, the contents and the notes of the
    // ebook’s transcriber hold no reading text of the narrative and are left out.
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I', divisionLevels: [2, 3], leaveOutDivisions: ['Transcriber\'s notes:', 'NARRATIVE OF A JOURNEY', 'THE YEARS 1819-20-21-22.', 'JOHN FRANKLIN, Capt. R.N., F.R.S., M.W.S.,', 'THIRD EDITION.', 'TWO VOLS.—VOL. I.', 'TWO VOLS.—VOL. II.', 'LONDON: JOHN MURRAY, ALBEMARLE-STREET.', 'MDCCCXXIV.', 'LONDON: JOHN MURRAY, ALBEMARLE-STREET. MDCCCXXIV.', 'THE EARL BATHURST, K.G.,', 'NARRATIVE OF A JOURNEY OF DISCOVERY TO THE NORTHERN COAST OF AMERICA,', 'THE AUTHOR.', 'CONTENTS', 'THE FIRST VOLUME.', 'THE SECOND VOLUME.', 'JOURNEY TO THE SHORES', 'Transcriber\'s corrections and comments:'] },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II', divisionLevels: [2, 3], leaveOutDivisions: ['Transcriber\'s notes:', 'NARRATIVE OF A JOURNEY', 'THE YEARS 1819-20-21-22.', 'JOHN FRANKLIN, Capt. R.N., F.R.S., M.W.S.,', 'THIRD EDITION.', 'TWO VOLS.—VOL. I.', 'TWO VOLS.—VOL. II.', 'LONDON: JOHN MURRAY, ALBEMARLE-STREET.', 'MDCCCXXIV.', 'LONDON: JOHN MURRAY, ALBEMARLE-STREET. MDCCCXXIV.', 'THE EARL BATHURST, K.G.,', 'NARRATIVE OF A JOURNEY OF DISCOVERY TO THE NORTHERN COAST OF AMERICA,', 'THE AUTHOR.', 'CONTENTS', 'THE FIRST VOLUME.', 'THE SECOND VOLUME.', 'JOURNEY TO THE SHORES', 'Transcriber\'s corrections and comments:'] },
    ],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/introduction', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v2/c8', 'v2/c9', 'v2/c10',
      'v2/c11', 'v2/c12',
    ],
  }],
}

export const RESOURCE = {
  id: 'franklin-journey-polar-sea',
  shelf: { author: 'John Franklin', region: 'Arctic', setting: 'Rupert’s Land, the Coppermine River and the Arctic coast of North America', startYear: 1819, endYear: 1822 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Narrative of a Journey to the Shores of the Polar Sea',
  summary: 'John Franklin’s account of the overland expedition from Hudson Bay to the Arctic coast and down the Coppermine River, and of the starving march back across the Barren Grounds, with the narratives of Richardson, Back and Hood.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/18979',
  reviewedVersion: 'eBooks #18979 and #18985 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #18979 and #18985 as HTML, read on 2026-12-14',
  rights: 'Public domain: John Franklin died in 1847, John Richardson in 1865, George Back in 1878 and Robert Hood in 1821; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Narrative of a Journey to the Shores of the Polar Sea, in the Years 1819-20-21-22, by John Franklin (third edition, 1824); electronic text from Project Gutenberg.',
  scope: 'The introduction and 12 chapters in two volumes in 1,135 paragraphs and 169,857 words, with 35 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Narrative of a Journey to the Shores of the Polar Sea reading', 'Narrative of a Journey to the Shores of the Polar Sea search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'franklin-journey-polar-sea',
    editionId: 'gutenberg-franklin-journey-polar-sea',
    books: 13,
    firstBook: 'v1/introduction',
    lastBook: 'v2/c12',
    units: 1135,
    words: 169_857,
    footnotes: 38,
    divisionsSha256: '31ba529293acd5a1bd4df9a1976a8d207ef0b7e4ca257a4cdb20310da8a2259f',
    title: 'Narrative of a Journey to the Shores of the Polar Sea, in the Years 1819-20-21-22, Volume 1',
    author: 'John Franklin',
    samples: [
      ['v1/introduction', 1, 'His Majesty\'s Government having determin'],
      ['v1/c6', 1, 'Mr. Hood\'s journey to the Basquiau Hill—'],
      ['v2/c12', 195, 'Northumberland-court.'],
    ],
  },
  assets: ASSETS,
}
