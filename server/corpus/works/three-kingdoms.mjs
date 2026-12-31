// Romance of the Three Kingdoms: the Work, its edition, and the catalog entry the Library offers it under.

import { DOWNLOAD_BYTES as THREE_KINGDOMS_DOWNLOAD_BYTES, ASSETS as THREE_KINGDOMS_ASSETS } from '../sources/three-kingdoms-source.mjs'
import { chapterRange, chineseNumber } from './shared/headings.mjs'

const THREE_KINGDOMS_SECTIONS = [
  { pattern: /^第([〇○零一二三四五六七八九十百]+)回：(.+)$/u, path: (match) => `c${chineseNumber(match[1])}`, title: (match) => match[0] },
]

export const WORK = {
  id: 'three-kingdoms',
  title: 'Romance of the Three Kingdoms',
  originalTitle: '三國演義',
  authors: ['Luo Guanzhong'],
  originalLanguage: 'zho',
  firstPublished: 1522,
  editions: [{
    id: 'chinese-gutenberg',
    resourceId: 'three-kingdoms',
    label: 'Chinese original (Project Gutenberg)',
    language: 'zho',
    format: 'gutenberg-text',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: THREE_KINGDOMS_SECTIONS,
    lineJoin: '',
    // A typist's initials left in chapter 23.
    characters: [[/\[陳怡妏\d*\]/gu, '']],
    spinePaths: chapterRange(120),
  }],
}

export const RESOURCE = {
  id: 'three-kingdoms',
  shelf: { author: 'Luo Guanzhong', region: 'Asia', setting: 'China', startYear: 184, endYear: 280 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'zho',
  languageName: 'Chinese',
  title: 'Romance of the Three Kingdoms',
  summary: 'Luo Guanzhong’s novel of the fall of the Han and the wars of Wei, Shu and Wu, in the original Chinese. No English text is included.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/23950',
  reviewedVersion: 'eBook #23950 as read on 2026-10-31',
  publishedVersion: 'eBook #23950 as read on 2026-10-31',
  rights: 'Public domain: the novel dates from the 14th century; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Romance of the Three Kingdoms (三國演義) attributed to Luo Guanzhong; electronic text from Project Gutenberg.',
  scope: '120 chapters in Chinese in 3,574 paragraphs',
  estimatedDownloadBytes: THREE_KINGDOMS_DOWNLOAD_BYTES,
  requiredDiskBytes: 7_000_000,
  dependentCapabilities: ['Romance of the Three Kingdoms reading', 'Romance of the Three Kingdoms search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'three-kingdoms',
    editionId: 'chinese-gutenberg',
    books: 120,
    firstBook: 'c1',
    lastBook: 'c120',
    units: 3574,
    words: 3_591,
    footnotes: 0,
    title: 'Romance of the Three Kingdoms',
    author: 'Guanzhong Luo',
    translator: '',
    samples: [
      ['c1', 1, '詞曰：'],
      ['c61', 1, '卻說龐統、法正二人，勸玄德就席間殺劉璋，西川唾手可得。玄德曰：「吾初入蜀中，恩信'],
      ['c120', 47, '高祖提劍入咸陽，炎炎紅日升扶桑。光武龍興成大統，金烏飛上天中央。哀哉獻帝紹海宇，'],
    ],
  },
  assets: THREE_KINGDOMS_ASSETS,
}
