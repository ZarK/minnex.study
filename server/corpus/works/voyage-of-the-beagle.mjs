// The Voyage of the Beagle: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS,
  SOURCE_REPOSITORY,
  SOURCE_COMMIT,
  ASSETS as PINNED_ASSETS,
} from '../sources/voyage-of-the-beagle-source.mjs'
import { standardEbooksNonfictionAssets, standardEbooksNonfictionEdition } from './shared/standard-ebooks-nonfiction.mjs'

// The frontispiece is a picture with its caption and holds no reading text.
const LEFT_OUT = ['frontispiece']
const ASSETS = standardEbooksNonfictionAssets(PINNED_ASSETS, LEFT_OUT)

export const WORK = {
  id: 'voyage-of-the-beagle',
  title: 'The Voyage of the Beagle',
  originalTitle: 'Journal of Researches into the Natural History and Geology of the Countries Visited during the Voyage of H.M.S. Beagle',
  authors: ['Charles Darwin'],
  originalLanguage: 'eng',
  firstPublished: 1839,
  editions: [standardEbooksNonfictionEdition({
    id: 'standard-ebooks-voyage-of-the-beagle',
    resourceId: 'voyage-of-the-beagle',
    label: 'Second edition of 1845 (Standard Ebooks)',
    textAssetIds: TEXT_ASSET_IDS,
    assets: ASSETS,
    leaveOut: LEFT_OUT,
  })],
}

export const RESOURCE = {
  id: 'voyage-of-the-beagle',
  shelf: { author: 'Charles Darwin', region: 'South America', setting: 'South America, the Galápagos, the Pacific and Australia', startYear: 1831, endYear: 1836 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Voyage of the Beagle',
  summary: 'Charles Darwin’s journal of the five years he sailed round the world as naturalist of HMS Beagle, in the text of the second edition of 1845.',
  sourceName: 'Standard Ebooks',
  sourceUrl: SOURCE_REPOSITORY,
  reviewedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Charles Darwin died in 1882, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'The Voyage of the Beagle by Charles Darwin; produced by Standard Ebooks.',
  scope: 'The dedication, the preface and 21 chapters in 904 paragraphs and 197,239 words, with 181 notes',
  estimatedDownloadBytes: ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['The Voyage of the Beagle reading', 'The Voyage of the Beagle search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'voyage-of-the-beagle',
    editionId: 'standard-ebooks-voyage-of-the-beagle',
    books: 23,
    firstBook: 'dedication',
    lastBook: 'c21',
    units: 904,
    words: 197_239,
    footnotes: 181,
    divisionsSha256: 'fa3ec6d6609b9a42d7a01c490f26a578c0d2746e8e43c0b87dacb2237d1f3950',
    title: 'The Voyage of the Beagle',
    author: 'Charles Darwin',
    samples: [
      ['dedication', 1, 'To Charles Lyell, Esq., F.R.S. This seco'],
      ['c10', 1, 'Tierra del Fuego, first arrival⁠—Good Su'],
      ['c21', 52, 'But I have too deeply enjoyed the voyage'],
    ],
  },
  assets: ASSETS,
}
