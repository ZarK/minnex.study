// ’Midst the Wild Carpathians: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as MIDST_THE_WILD_CARPATHIANS_ASSETS, DOWNLOAD_BYTES as MIDST_THE_WILD_CARPATHIANS_DOWNLOAD_BYTES } from '../sources/midst-the-wild-carpathians-source.mjs'

export const WORK = {
  id: 'midst-the-wild-carpathians',
  title: '’Midst the Wild Carpathians',
  originalTitle: 'Erdély aranykora',
  authors: ['Mór Jókai'],
  originalLanguage: 'hun',
  firstPublished: 1852,
  editions: [{
    id: 'bain-gutenberg-midst-the-wild-carpathians',
    resourceId: 'midst-the-wild-carpathians',
    label: 'Bain translation (Project Gutenberg 37339)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: MIDST_THE_WILD_CARPATHIANS_ASSETS[0].id,
    assetIds: [MIDST_THE_WILD_CARPATHIANS_ASSETS[0].id],
    encoding: 'declared',
    // The two books and their chapters are set in headings of one size.
    divisionKindsNest: true,
    // The publisher's list of other books and the transcriber's corrections follow the end.
    readUntil: 'THE END.',
    spinePaths: [
      'introduction', 'b1/c1', 'b1/c2', 'b1/c3', 'b1/c4', 'b1/c5', 'b1/c6', 'b1/c7', 'b1/c8', 'b1/c9', 'b2/c1',
      'b2/c2', 'b2/c3', 'b2/c4', 'b2/c5', 'b2/c6', 'b2/c7', 'b2/c8', 'b2/c9', 'b2/c10',
    ],
  }],
}

export const RESOURCE = {
  id: 'midst-the-wild-carpathians',
  shelf: { author: 'Mór Jókai', region: 'Europe', setting: 'Transylvania', startYear: 1661, endYear: 1674 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: '’Midst the Wild Carpathians',
  summary: 'Mór Jókai’s novel of Transylvania under Prince Michael Apafi, between the Turks and the Habsburgs, to the fall of Dénes Bánffy. In R. Nisbet Bain’s translation from the first Hungarian edition.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/37339',
  reviewedVersion: 'eBook #37339 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #37339 as HTML, read on 2026-12-14',
  rights: 'Public domain: Mór Jókai died in 1904 and the translator R. Nisbet Bain in 1909; the Project Gutenberg license applies to the ebook file.',
  attribution: '’Midst the Wild Carpathians by Mór Jókai, translated by R. Nisbet Bain (1894); electronic text from Project Gutenberg.',
  scope: 'The translator’s introduction and two books in 19 chapters, 2,394 paragraphs and 97,071 words, with 59 notes',
  estimatedDownloadBytes: MIDST_THE_WILD_CARPATHIANS_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['’Midst the Wild Carpathians reading', '’Midst the Wild Carpathians search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'midst-the-wild-carpathians',
    editionId: 'bain-gutenberg-midst-the-wild-carpathians',
    books: 20,
    firstBook: 'introduction',
    lastBook: 'b2/c10',
    units: 2394,
    words: 97_071,
    footnotes: 59,
    divisionsSha256: '316896a8f74883262e4dbde0c6c64779d9c5b764788f205eb118fe9a03729aa3',
    title: '\'Midst the Wild Carpathians',
    author: 'Mór Jókai',
    translator: 'R. Nisbet Bain',
    samples: [
      ['introduction', 1, 'Hungarians regard Az Érdély arány kora a'],
      ['b2/c1', 1, 'Clement the Clerk stuck his pen behind h'],
      ['b2/c10', 85, 'But the chronicles say that whenever dan'],
    ],
  },
  assets: MIDST_THE_WILD_CARPATHIANS_ASSETS,
}
