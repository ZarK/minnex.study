// A Voyage Round the World: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/bougainville-voyage-round-the-world-source.mjs'

export const WORK = {
  id: 'bougainville-voyage-round-the-world',
  title: 'A Voyage Round the World',
  authors: ['Louis-Antoine de Bougainville'],
  originalLanguage: 'fra',
  firstPublished: 1771,
  editions: [{
    id: 'gutenberg-bougainville-voyage-round-the-world',
    resourceId: 'bougainville-voyage-round-the-world',
    label: 'Translated by John Reinhold Forster, London 1772 (Project Gutenberg 73429)',
    language: 'eng',
    format: 'gutenberg-html',
    // The notes this printing sets in its margins stand before their paragraphs, as lines.
    marginLines: true,
    // The title page and the translator’s dedication to James West stand together under the book’s title, as the
    // file sets them. The notes printed in the margin stand before their paragraphs. The file corrects the text as the
    // book’s errata say. The note of the ebook’s transcriber and the label it sets over the notes are left out. Three of
    // the translator’s notes are notes on the author’s notes and follow them. Each corrected word is set twice in the
    // file, once for each kind of reader; the second is left out.
    textAssetId: ASSETS[0].id,
    divisionLevels: [1, 2, 3],
    outerDivisions: ['THE TRANSLATOR’s PREFACE.', 'INTRODUCTION.', 'PART the FIRST.', 'PART the SECOND.', 'VOCABULARY OF THE LANGUAGE OF TAI TI ISLAND.', 'ERRATA.'],
    leaveOutClasses: ['tnotes', 'epubonly'],
    leaveOutParagraphs: ['Foonotes'],
    wholeNotes: true,
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'voyage-round-the-world', 'translator-s-preface', 'introduction', 'p1/opening', 'p1/c1', 'p1/c2', 'p1/c3',
      'p1/c4', 'p1/c5', 'p1/c6', 'p1/c7', 'p1/c8', 'p1/c9', 'p2/opening', 'p2/c1', 'p2/c2', 'p2/c3', 'p2/c4',
      'p2/c5', 'p2/c6', 'p2/c7', 'p2/c8', 'p2/c9', 'vocabulary-of-the-language-of-tai', 'errata',
    ],
  }],
}

export const RESOURCE = {
  id: 'bougainville-voyage-round-the-world',
  shelf: { author: 'Louis-Antoine de Bougainville', region: 'Oceans', setting: 'The South Atlantic, the Strait of Magellan, Tahiti, the Pacific and the East Indies', startYear: 1766, endYear: 1769 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'A Voyage Round the World',
  summary: 'Bougainville’s account of the first French voyage round the world, in the frigate La Boudeuse and the store-ship L’Étoile: the Falklands and Paraguay, the Strait of Magellan, Tahiti and the islands of the Pacific, the Moluccas and Batavia; in Forster’s English of 1772, with his notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/73429',
  reviewedVersion: 'eBook #73429 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #73429 as HTML, read on 2026-12-14',
  rights: 'Public domain: Louis-Antoine de Bougainville died in 1811 and the translator John Reinhold Forster in 1798; the Project Gutenberg license applies to the ebook file.',
  attribution: 'A Voyage Round the World by Louis-Antoine de Bougainville, translated by John Reinhold Forster (London, 1772); electronic text from Project Gutenberg.',
  scope: 'The title page and dedication, the translator’s preface, the introduction, two parts of nine chapters each, the Tahitian vocabulary and the errata in 1,567 paragraphs and 118,947 words, with 136 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['A Voyage Round the World reading', 'A Voyage Round the World search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'bougainville-voyage-round-the-world',
    editionId: 'gutenberg-bougainville-voyage-round-the-world',
    books: 25,
    firstBook: 'voyage-round-the-world',
    lastBook: 'errata',
    units: 1567,
    words: 118_947,
    footnotes: 136,
    divisionsSha256: '637d9137ca354b794feb56dc0d44d70a7d05c42c9fb62eb6b05ade93cbbf4eb2',
    title: 'A Voyage Round the World | Project Gutenberg',
    samples: [
      ['voyage-round-the-world', 1, 'Performed by Order of'],
      ['p1/c9', 1, 'The run from the isle of Elizabeth, thro'],
      ['errata', 1, 'Page 2, line last, for main-yards, read '],
    ],
  },
  assets: ASSETS,
}
