// The Oregon Trail: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as OREGON_TRAIL_PARKMAN_ASSETS, DOWNLOAD_BYTES as OREGON_TRAIL_PARKMAN_DOWNLOAD_BYTES } from '../sources/oregon-trail-parkman-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'oregon-trail-parkman',
  title: 'The Oregon Trail',
  authors: ['Francis Parkman'],
  originalLanguage: 'eng',
  firstPublished: 1849,
  editions: [{
    id: 'gutenberg-oregon-trail-parkman',
    resourceId: 'oregon-trail-parkman',
    label: 'Project Gutenberg 1015',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: OREGON_TRAIL_PARKMAN_ASSETS[0].id,
    assetIds: [OREGON_TRAIL_PARKMAN_ASSETS[0].id],
    spinePaths: chapterRange(27),
  }],
}

export const RESOURCE = {
  id: 'oregon-trail-parkman',
  shelf: { author: 'Francis Parkman', region: 'North America', setting: 'Great Plains and Rocky Mountains', startYear: 1846, endYear: 1846 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The Oregon Trail',
  summary: 'Francis Parkman’s account of his summer of 1846 on the Great Plains and in the Rocky Mountains, among emigrants, trappers and an Oglala village.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/1015',
  reviewedVersion: 'eBook #1015 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #1015 as HTML, read on 2026-12-14',
  rights: 'Public domain: Francis Parkman died in 1893; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Oregon Trail by Francis Parkman; electronic text from Project Gutenberg.',
  scope: '27 chapters in 864 paragraphs and 128,286 words',
  estimatedDownloadBytes: OREGON_TRAIL_PARKMAN_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Oregon Trail reading', 'The Oregon Trail search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'oregon-trail-parkman',
    editionId: 'gutenberg-oregon-trail-parkman',
    books: 27,
    firstBook: 'c1',
    lastBook: 'c27',
    units: 864,
    words: 128_286,
    footnotes: 0,
    divisionsSha256: 'a7d06996247bd4a7261c6671c2ea33af0a1ca1ff540d13829f843c14e0bfbf9d',
    title: 'The Oregon Trail, by Francis Parkman, Jr.',
    samples: [
      ['c1', 1, 'Last spring, 1846, was a busy season in '],
      ['c14', 1, 'Such a narrative as this is hardly the p'],
      ['c27', 27, 'On the evening before our departure Henr'],
    ],
  },
  assets: OREGON_TRAIL_PARKMAN_ASSETS,
}
