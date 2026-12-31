// Hypatia: the Work, its edition, and the catalog entry the Library offers it under.

import {
  ASSETS as HYPATIA_ASSETS,
  DOWNLOAD_BYTES as HYPATIA_DOWNLOAD_BYTES,
  TEXT_ASSET_IDS as HYPATIA_TEXT_ASSET_IDS,
  SOURCE_COMMIT as HYPATIA_SOURCE_COMMIT,
  SOURCE_REPOSITORY as HYPATIA_SOURCE_REPOSITORY,
} from '../sources/hypatia-source.mjs'
import { standardEbooksNovelEdition } from './shared/standard-ebooks-novel.mjs'

export const WORK = {
  id: 'hypatia',
  title: 'Hypatia',
  originalTitle: 'Hypatia; or, New Foes with an Old Face',
  authors: ['Charles Kingsley'],
  originalLanguage: 'eng',
  firstPublished: 1853,
  editions: [standardEbooksNovelEdition({ id: 'standard-ebooks-hypatia', resourceId: 'hypatia', label: 'Standard Ebooks', textAssetIds: HYPATIA_TEXT_ASSET_IDS, assets: HYPATIA_ASSETS })],
}

export const RESOURCE = {
  id: 'hypatia',
  shelf: { author: 'Charles Kingsley', region: 'Africa', setting: 'Alexandria, Egypt', startYear: 412, endYear: 415 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Hypatia',
  summary: 'Charles Kingsley’s novel of Alexandria in the fifth century: the philosopher Hypatia, the patriarch Cyril and a young monk from the desert.',
  sourceName: 'Standard Ebooks',
  sourceUrl: HYPATIA_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${HYPATIA_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${HYPATIA_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Charles Kingsley died in 1875, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0.',
  attribution: 'Hypatia by Charles Kingsley; produced by Standard Ebooks.',
  scope: 'The dedication, the preface and 30 chapters in 3,303 paragraphs and 166,993 words, with 6 notes',
  estimatedDownloadBytes: HYPATIA_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['Hypatia reading', 'Hypatia search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'hypatia',
    editionId: 'standard-ebooks-hypatia',
    books: 32,
    firstBook: 'dedication',
    lastBook: 'c30',
    units: 3303,
    words: 166_993,
    footnotes: 6,
    divisionsSha256: '1ad080b437908e608af97286f298328106cc23fad5cc2ca4cff86d390ef5121e',
    title: 'Hypatia',
    author: 'Charles Kingsley',
    translator: '',
    samples: [
      ['dedication', 1, 'To My Father and My Mother'],
      ['c15', 1, 'Hypatia had always avoided carefully dis'],
      ['c30', 91, 'And now, readers, farewell. I have shown'],
    ],
  },
  assets: HYPATIA_ASSETS,
}
