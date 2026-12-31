// Quo Vadis: the Work, its two editions, and the catalog entries the Library offers them under.

import {
  TEXT_ASSET_IDS as QUO_VADIS_TEXT_ASSET_IDS,
  SOURCE_REPOSITORY as QUO_VADIS_SOURCE_REPOSITORY,
  SOURCE_COMMIT as QUO_VADIS_SOURCE_COMMIT,
  DOWNLOAD_BYTES as QUO_VADIS_DOWNLOAD_BYTES,
  ASSETS as QUO_VADIS_ASSETS,
} from '../sources/quo-vadis-source.mjs'
import {
  PAGE_TITLES as QUO_VADIS_POLISH_PAGES,
  TRANSCLUDED_PAGES as QUO_VADIS_POLISH_SCANS,
  INDEX_PAGES as QUO_VADIS_POLISH_INDEX,
  DOWNLOAD_BYTES as QUO_VADIS_POLISH_DOWNLOAD_BYTES,
  ASSETS as QUO_VADIS_POLISH_ASSETS,
} from '../sources/quo-vadis-polish-source.mjs'
import { standardEbooksEdition } from './shared/standard-ebooks.mjs'

const chapters = (volume, count) => Array.from({ length: count }, (_unused, index) => `${volume}/c${index + 1}`)

export const WORK = {
  id: 'quo-vadis',
  title: 'Quo Vadis',
  originalTitle: 'Quo vadis',
  authors: ['Henryk Sienkiewicz'],
  originalLanguage: 'pol',
  firstPublished: 1896,
  editions: [
    standardEbooksEdition({ id: 'standard-ebooks-quo-vadis', resourceId: 'quo-vadis', label: 'Curtin translation (Standard Ebooks)', textAssetIds: QUO_VADIS_TEXT_ASSET_IDS }),
    {
      id: 'polish-wikisource-quo-vadis',
      resourceId: 'quo-vadis-polish',
      label: 'Polish original, 1896 (Wikisource)',
      language: 'pol',
      format: 'wikisource-mainspace',
      wiki: 'pl',
      title: 'Quo vadis',
      // Each volume's page lists its chapters, and each chapter reads its scans in the order the index lists them.
      nestedContents: true,
      pageTitles: QUO_VADIS_POLISH_PAGES,
      transcludedPages: QUO_VADIS_POLISH_SCANS,
      indexPages: QUO_VADIS_POLISH_INDEX,
      assetIds: QUO_VADIS_POLISH_ASSETS.map((asset) => asset.id),
      spinePaths: [...chapters('tom-i', 22), ...chapters('tom-ii', 21), ...chapters('tom-iii', 31), 'tom-iii/epilog'],
    },
  ],
}

const ENGLISH = {
  id: 'quo-vadis',
  shelf: { author: 'Henryk Sienkiewicz', region: 'Europe', setting: 'Rome under Nero', startYear: 63, endYear: 68 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'eng',
  languageName: 'English',
  title: 'Quo Vadis',
  summary: 'Henryk Sienkiewicz’s novel of Nero’s Rome, the great fire and the first Christians, complete in Jeremiah Curtin’s translation.',
  sourceName: 'Standard Ebooks',
  sourceUrl: QUO_VADIS_SOURCE_REPOSITORY,
  reviewedVersion: `commit ${QUO_VADIS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  publishedVersion: `commit ${QUO_VADIS_SOURCE_COMMIT.slice(0, 12)} (2026-12-14)`,
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and Jeremiah Curtin in 1906, so the text is free in the United States and Norway; Standard Ebooks releases its edition under CC0. Only the text, its endnotes, and the package metadata are installed; the cover art is not.',
  attribution: 'Quo Vadis by Henryk Sienkiewicz, translated by Jeremiah Curtin (1896); produced by Standard Ebooks.',
  scope: 'Curtin’s dedication and introductory, 73 chapters and the epilogue in 3,714 paragraphs and 208,048 words, with 26 notes',
  estimatedDownloadBytes: QUO_VADIS_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['Quo Vadis reading', 'Quo Vadis search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'quo-vadis',
    editionId: 'standard-ebooks-quo-vadis',
    books: 76,
    firstBook: 'dedication',
    lastBook: 'epilogue',
    units: 3714,
    words: 208_048,
    footnotes: 26,
    divisionsSha256: '73ad65fe5388b7eaa9e7982fdc4b3983a6198e4b23e845da787badf556580bde',
    title: 'Quo Vadis',
    author: 'Henryk Sienkiewicz',
    translator: 'Jeremiah Curtin',
    samples: [
      ['dedication', 1, 'To Auguste Comte, Of San Francisco, Cal.'],
      ['c37', 1, 'Vinicius to Lygia:'],
      ['epilogue', 29, 'Near the ancient Porta Capena stands to '],
    ],
  },
  assets: QUO_VADIS_ASSETS,
}

const POLISH = {
  id: 'quo-vadis-polish',
  shelf: { author: 'Henryk Sienkiewicz', region: 'Europe', setting: 'Rome under Nero', startYear: 63, endYear: 68 },
  kind: 'corpus',
  category: 'historical-novels',
  language: 'pol',
  languageName: 'Polish',
  title: 'Quo vadis',
  summary: 'Henryk Sienkiewicz’s novel of Nero’s Rome, the great fire and the first Christians, in his own Polish as the first book edition of 1896 prints it.',
  sourceName: 'Polish Wikisource',
  sourceUrl: 'https://pl.wikisource.org/wiki/Quo_vadis',
  reviewedVersion: 'pages at their revisions of 2026-12-14',
  publishedVersion: 'pages at their revisions of 2026-12-14',
  rights: 'Public domain: Henryk Sienkiewicz died in 1916 and the edition was printed in 1896, so the text is free in the United States and Norway, and the Wikisource transcription is free to reuse. The notes the transcribers added are not installed with the reading text.',
  attribution: 'Quo vadis by Henryk Sienkiewicz (Gebethner i Wolff, Warsaw, 1896); transcription from Polish Wikisource.',
  scope: 'Three volumes: 74 chapters and the epilogue in 4,232 paragraphs and 171,078 words, with Sienkiewicz’s 17 notes, in Polish, from 907 proofread scans; where the transcription marks a printer’s slip, the corrected word is read',
  estimatedDownloadBytes: QUO_VADIS_POLISH_DOWNLOAD_BYTES,
  requiredDiskBytes: 8_000_000,
  dependentCapabilities: ['Quo vadis in Polish reading', 'Quo vadis in Polish search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'quo-vadis',
    editionId: 'polish-wikisource-quo-vadis',
    books: 75,
    firstBook: 'tom-i/c1',
    lastBook: 'tom-iii/epilog',
    units: 4232,
    words: 171_078,
    footnotes: 17,
    divisionsSha256: 'fe84d0d9015e0cd73474a4bcbd61accae618ce92909b0eb86188c51eb766a57d',
    samples: [
      ['tom-i/c1', 1, 'Petroniusz obudził się zaledwie koło poł'],
      ['tom-ii/c16', 1, 'Viniciusz do Lygii:'],
      ['tom-iii/epilog', 34, 'KONIEC TOMU TRZECIEGO I OSTATNIEGO.'],
    ],
  },
  assets: QUO_VADIS_POLISH_ASSETS,
}

export const RESOURCES = [ENGLISH, POLISH]

