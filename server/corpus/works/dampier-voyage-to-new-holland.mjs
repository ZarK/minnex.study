// A Voyage to New Holland: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as DAMPIER_VOYAGE_TO_NEW_HOLLAND_ASSETS, DOWNLOAD_BYTES as DAMPIER_VOYAGE_TO_NEW_HOLLAND_DOWNLOAD_BYTES } from '../sources/dampier-voyage-to-new-holland-source.mjs'

export const WORK = {
  id: 'dampier-voyage-to-new-holland',
  title: 'A Voyage to New Holland',
  authors: ['William Dampier'],
  originalLanguage: 'eng',
  firstPublished: 1703,
  editions: [{
    id: 'gutenberg-dampier-voyage-to-new-holland',
    resourceId: 'dampier-voyage-to-new-holland',
    label: 'Project Gutenberg 15675 and 15685 (third edition, 1729)',
    language: 'eng',
    format: 'gutenberg-html',
    encoding: 'declared',
    volumes: [
      { assetId: DAMPIER_VOYAGE_TO_NEW_HOLLAND_ASSETS[0].id, part: 'v1', title: 'A Voyage to New Holland, etc. in the Year 1699' },
      { assetId: DAMPIER_VOYAGE_TO_NEW_HOLLAND_ASSETS[1].id, part: 'v2', title: 'A Continuation of a Voyage to New Holland, etc. in the Year 1699', divisionLevels: [3, 4] },
    ],
    assetIds: DAMPIER_VOYAGE_TO_NEW_HOLLAND_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: [
      'IN THE YEAR 1699.',
      'BY CAPTAIN WILLIAM DAMPIER.',
      'CONTENTS.',
      'MAPS AND ILLUSTRATIONS.',
      'INDEX.',
    ],
    spinePaths: [
      'v1/dedication', 'v1/preface', 'v1/voyage-to-terra-australis/c1', 'v1/voyage-to-terra-australis/c2', 'v1/voyage-to-terra-australis/c3',
      'v1/account-of-several-plants-collected-in/opening', 'v1/account-of-several-plants-collected-in/account-of-some-fishes-that-are', 'v2/c1',
      'v2/c2', 'v2/c3', 'v2/c4', 'v2/c5', 'v2/c6',
    ],
  }],
}

export const RESOURCE = {
  id: 'dampier-voyage-to-new-holland',
  shelf: { author: 'William Dampier', region: 'Oceania', setting: 'Brazil, Shark Bay and the west of Australia, Timor, New Guinea and New Britain', startYear: 1699, endYear: 1701 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A Voyage to New Holland',
  summary: 'William Dampier’s account of his voyage of 1699 to 1701 in the Roebuck by Brazil to the west coast of New Holland, Timor, New Guinea and New Britain, and the loss of the ship at Ascension. Both parts, from the third edition of 1729.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/15675',
  reviewedVersion: 'eBooks #15675 and #15685 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #15675 and #15685 as HTML, read on 2026-12-14',
  rights: 'Public domain: William Dampier died in 1715; the Project Gutenberg license applies to the ebook files.',
  attribution: 'A Voyage to New Holland by William Dampier; electronic text from Project Gutenberg.',
  scope: '2 parts of 3 and 6 chapters, with the dedication, the preface and the accounts of plants and fishes, in 643 paragraphs and 81,588 words',
  estimatedDownloadBytes: DAMPIER_VOYAGE_TO_NEW_HOLLAND_DOWNLOAD_BYTES,
  requiredDiskBytes: 2_000_000,
  dependentCapabilities: ['A Voyage to New Holland reading', 'A Voyage to New Holland search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'dampier-voyage-to-new-holland',
    editionId: 'gutenberg-dampier-voyage-to-new-holland',
    books: 13,
    firstBook: 'v1/dedication',
    lastBook: 'v2/c6',
    units: 643,
    words: 81_588,
    footnotes: 0,
    divisionsSha256: 'da8d4ff739f0049680871b38d0ee158a4971869c6e4ab493b82288d5c3d8c48e',
    title: 'A Voyage to New Holland',
    author: 'William Dampier',
    samples: [
      ['v1/dedication', 1, 'To the Right Honourable Thomas, Earl of '],
      ['v1/account-of-several-plants-collected-in/account-of-some-fishes-that-are', 1, 'Plate 3 Figure 5. This is a fish of the '],
      ['v2/c6', 23, 'We sailed from Ascension the 8th; and co'],
    ],
  },
  assets: DAMPIER_VOYAGE_TO_NEW_HOLLAND_ASSETS,
}
