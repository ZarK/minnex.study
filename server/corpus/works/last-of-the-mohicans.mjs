// The Last of the Mohicans: the Work, its edition, and the catalog entry the Library offers it under.

import {
  TEXT_ASSET_IDS as LAST_OF_THE_MOHICANS_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as LAST_OF_THE_MOHICANS_SOURCE_REPOSITORY,
  SOURCE_COMMIT as LAST_OF_THE_MOHICANS_SOURCE_COMMIT,
  DOWNLOAD_BYTES as LAST_OF_THE_MOHICANS_DOWNLOAD_BYTES,
  ASSETS as LAST_OF_THE_MOHICANS_ASSETS,
} from '../sources/last-of-the-mohicans-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

export const WORK = {
  id: 'last-of-the-mohicans',
  title: 'The Last of the Mohicans',
  authors: ['James Fenimore Cooper'],
  originalLanguage: 'eng',
  firstPublished: 1826,
  series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 2 },
  editions: [{
    ...standardEbooksEdition({ id: 'standard-ebooks-last-of-the-mohicans', resourceId: 'last-of-the-mohicans', label: 'Standard Ebooks', textAssetIds: LAST_OF_THE_MOHICANS_TEXT_ASSET_IDS }),
    // Each chapter opens with lines of verse and their author's name, set in its heading.
    headerText: true,
  }],
}

export const RESOURCE = {
  id: 'last-of-the-mohicans',
  shelf: { author: 'James Fenimore Cooper', series: { id: 'leatherstocking-tales', title: 'The Leatherstocking Tales', position: 2 }, region: 'North America', setting: 'The Hudson valley and Lake George', startYear: 1757, endYear: 1757 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'The Last of the Mohicans',
  summary: 'James Fenimore Cooper’s tale of Hawkeye, Chingachgook and Uncas at the siege of Fort William Henry in 1757, the second of the Leatherstocking Tales in the order of the story.',
  sourceName: 'Standard Ebooks',
  sourceUrl: LAST_OF_THE_MOHICANS_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${LAST_OF_THE_MOHICANS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${LAST_OF_THE_MOHICANS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: James Fenimore Cooper died in 1851, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0. Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'The Last of the Mohicans by James Fenimore Cooper; produced by Standard Ebooks.',
  scope: 'The author’s introduction and 33 chapters in 2,167 paragraphs and 146,736 words, with 26 notes',
  estimatedDownloadBytes: LAST_OF_THE_MOHICANS_DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The Last of the Mohicans reading', 'The Last of the Mohicans search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'last-of-the-mohicans',
    editionId: 'standard-ebooks-last-of-the-mohicans',
    books: 34,
    firstBook: 'introduction',
    lastBook: 'c33',
    units: 2167,
    words: 146_736,
    footnotes: 26,
    divisionsSha256: 'a4586a412b408ee0e5b3968d8347b00a84e769cde205478c8ac7e920e20d6db8',
    title: 'The Last of the Mohicans',
    author: 'James Fenimore Cooper',
    samples: [
      ['introduction', 1, 'It is believed that the scene of this ta'],
      ['c17', 1, 'Weave we the woof. The thread is spun. /'],
      ['c33', 49, '“It is enough,” he said. “Go, children o'],
    ],
  },
  assets: LAST_OF_THE_MOHICANS_ASSETS,
}
