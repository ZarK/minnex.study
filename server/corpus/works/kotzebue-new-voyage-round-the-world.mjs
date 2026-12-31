// A New Voyage Round the World, in the Years 1823, 24, 25, and 26: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_ASSETS, DOWNLOAD_BYTES as KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_DOWNLOAD_BYTES } from '../sources/kotzebue-new-voyage-round-the-world-source.mjs'

export const WORK = {
  id: 'kotzebue-new-voyage-round-the-world',
  title: 'A New Voyage Round the World, in the Years 1823, 24, 25, and 26',
  originalTitle: 'Neue Reise um die Welt in den Jahren 1823, 24, 25 und 26',
  authors: ['Otto von Kotzebue'],
  originalLanguage: 'deu',
  firstPublished: 1830,
  editions: [{
    id: 'gutenberg-kotzebue-new-voyage-round-the-world',
    resourceId: 'kotzebue-new-voyage-round-the-world',
    label: 'Project Gutenberg 25693 and 25815 (Colburn and Bentley 1830)',
    language: 'eng',
    format: 'gutenberg-html',
    encoding: 'declared',
    volumes: [
      { assetId: KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_ASSETS[0].id, part: 'v1', title: 'Volume I' },
      { assetId: KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_ASSETS[1].id, part: 'v2', title: 'Volume II' },
    ],
    assetIds: KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_ASSETS.map((asset) => asset.id),
    leaveOutDivisions: [
      'CONTENTS OF THE FIRST VOLUME.',
      'CONTENTS OF THE SECOND VOLUME',
      'LIST OF PLATES.',
    ],
    spinePaths: [
      'v1/preface', 'v1/introduction', 'v1/voyage-to-brazil', 'v1/rio-janeiro', 'v1/doubling-of-cape-horn-and-residence', 'v1/dangerous-archipelago',
      'v1/o-tahaiti', 'v1/pitcairn-island', 'v1/navigators-islands', 'v1/radack-chain-of-islands', 'v2/kamtschatka', 'v2/new-archangel',
      'v2/california-and-the-russian-settlement-of', 'v2/sandwich-islands', 'v2/pescadores-the-rimski-korsakoff-the-eschscholtz',
      'v2/ladrones-and-the-philippine-islands', 'v2/st-helena', 'v2/review-of-the-zoological-collection-of',
    ],
  }],
}

export const RESOURCE = {
  id: 'kotzebue-new-voyage-round-the-world',
  shelf: { author: 'Otto von Kotzebue', region: 'World', setting: 'Brazil, Chile, Tahiti, Samoa, the Marshall Islands, Kamchatka, Sitka, California and Hawaii', startYear: 1823, endYear: 1826 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A New Voyage Round the World, in the Years 1823, 24, 25, and 26',
  summary: 'Otto von Kotzebue’s account of his voyage of 1823 to 1826 in the Russian sloop Predpriatie, by Brazil and Chile to Tahiti, Kamchatka, Russian America, California and Hawaii, with Eschscholtz’s review of the zoological collection. In the English translation of 1830.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/25693',
  reviewedVersion: 'eBooks #25693 and #25815 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #25693 and #25815 as HTML, read on 2026-12-14',
  rights: 'Public domain: Otto von Kotzebue died in 1846 and Johann Friedrich Eschscholtz, who wrote the zoological review, in 1831; the English translation of 1830 names no translator; the Project Gutenberg license applies to the ebook files.',
  attribution: 'A New Voyage Round the World by Otto von Kotzebue, in the English translation of 1830; electronic text from Project Gutenberg.',
  scope: '2 volumes: a preface, an introduction, 15 chapters and a review of the zoological collection in 1,057 paragraphs and 124,096 words',
  estimatedDownloadBytes: KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['A New Voyage Round the World, in the Years 1823, 24, 25, and 26 reading', 'A New Voyage Round the World, in the Years 1823, 24, 25, and 26 search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'kotzebue-new-voyage-round-the-world',
    editionId: 'gutenberg-kotzebue-new-voyage-round-the-world',
    books: 18,
    firstBook: 'v1/preface',
    lastBook: 'v2/review-of-the-zoological-collection-of',
    units: 1057,
    words: 124_096,
    footnotes: 10,
    divisionsSha256: '782704bb696d6000f6b8dce77f200e6e09f59a8ae6af892662aaa44e996ef3d6',
    title: 'A New Voyage Round the World in the Years 1823, 24, 25, and 26. Vol. 1',
    author: 'Otto von Kotzebue',
    samples: [
      ['v1/preface', 1, 'The flattering requisitions of those rea'],
      ['v1/radack-chain-of-islands', 1, 'On the 8th of April, at noon, we found o'],
      ['v2/review-of-the-zoological-collection-of', 72, 'LONDON: PRINTED BY SAMUEL BENTLEY, Dorse'],
    ],
  },
  assets: KOTZEBUE_NEW_VOYAGE_ROUND_THE_WORLD_ASSETS,
}
