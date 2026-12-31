// Romance of the Sui and Tang: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as SUI_TANG_YANYI_ASSETS, DOWNLOAD_BYTES as SUI_TANG_YANYI_DOWNLOAD_BYTES } from '../sources/sui-tang-yanyi-source.mjs'
import { chapterRange, chineseNumber } from './shared/headings.mjs'

// The Sui Tang chapters: "第一回　隋主起兵代陈　晋王树功夺嫡", the halves of the title apart.
const SUI_TANG_SECTIONS = [
  { pattern: /^第([〇○零一二三四五六七八九十百]+)回\u3000(.+)$/u, path: (match) => `c${chineseNumber(match[1])}`, title: (match) => match[0].replace(/\s+/gu, ' ') },
]

export const WORK = {
  id: 'sui-tang-yanyi',
  title: 'Romance of the Sui and Tang',
  originalTitle: '隋唐演義',
  authors: ['Chu Renhuo'],
  originalLanguage: 'zho',
  firstPublished: 1695,
  editions: [{
    id: 'chinese-gutenberg-sui-tang-yanyi',
    resourceId: 'sui-tang-yanyi',
    label: '隋唐演義 (Project Gutenberg, simplified characters)',
    language: 'zho',
    format: 'gutenberg-text',
    textAssetId: SUI_TANG_YANYI_ASSETS[0].id,
    assetIds: [SUI_TANG_YANYI_ASSETS[0].id],
    sections: SUI_TANG_SECTIONS,
    lineJoin: '',
    // Each prose paragraph is one line; the poems keep their lines.
    verseLines: true,
    spinePaths: chapterRange(100),
  }],
}

export const RESOURCE = {
  id: 'sui-tang-yanyi',
  shelf: { author: 'Chu Renhuo', region: 'Asia', setting: 'China', startYear: 581, endYear: 762 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'zho',
  languageName: 'Chinese',
  title: 'Romance of the Sui and Tang',
  summary: 'The fall of the Sui and the rise of the Tang, from 581 to the reign of Xuanzong, in a hundred chapters. In the Chinese of the original.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/23835',
  reviewedVersion: 'eBook #23835 as plain text, read on 2026-12-13',
  publishedVersion: 'eBook #23835 as plain text, read on 2026-12-13',
  rights: 'Public domain: Chu Renhuo’s novel was published in 1695; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Romance of the Sui and Tang (隋唐演義) by Chu Renhuo; electronic text from Project Gutenberg.',
  scope: '100 chapters in 2,564 paragraphs, in Chinese',
  estimatedDownloadBytes: SUI_TANG_YANYI_DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Romance of the Sui and Tang reading', 'Romance of the Sui and Tang search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'sui-tang-yanyi',
    editionId: 'chinese-gutenberg-sui-tang-yanyi',
    books: 100,
    firstBook: 'c1',
    lastBook: 'c100',
    units: 2564,
    words: 2892,
    footnotes: 0,
    divisionsSha256: 'f9f5c98b16f252fe8294013ead5b6932be01525e19a639b2ce7ed95812916e64',
    title: 'Suei Tang Yan Yi',
    author: 'Ren-Huo Chu',
    samples: [
      ['c1', 1, '诗曰：'],
      ['c51', 1, '词曰：'],
      ['c100', 30, '闲阅旧史细思量，似傀儡排场。古今帐簿分明载，还看取野史铺张。或演春秋，或编汉魏，'],
    ],
  },
  assets: SUI_TANG_YANYI_ASSETS,
}
