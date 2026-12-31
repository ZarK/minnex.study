// The Anabasis of Alexander: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as ARRIAN_ANABASIS_OF_ALEXANDER_ASSETS, DOWNLOAD_BYTES as ARRIAN_ANABASIS_OF_ALEXANDER_DOWNLOAD_BYTES } from '../sources/arrian-anabasis-of-alexander-source.mjs'
import { divisionRun } from './shared/classical.mjs'

export const WORK = {
  id: 'arrian-anabasis-of-alexander',
  title: 'The Anabasis of Alexander',
  originalTitle: 'Ἀλεξάνδρου Ἀνάβασις',
  authors: ['Arrian'],
  originalLanguage: 'grc',
  firstPublished: 145,
  editions: [{
    id: 'chinnock-gutenberg-arrian',
    resourceId: 'arrian-anabasis-of-alexander',
    label: 'Chinnock translation (Hodder and Stoughton 1884)',
    language: 'eng',
    format: 'gutenberg-html',
    textAssetId: ARRIAN_ANABASIS_OF_ALEXANDER_ASSETS[0].id,
    assetIds: [ARRIAN_ANABASIS_OF_ALEXANDER_ASSETS[0].id],
    spinePaths: [
      'preface', 'life-and-writings-of-arrian', 'arrian-s-preface', ...divisionRun('b1/c', 1, 29), ...divisionRun('b2/c', 1, 27),
      ...divisionRun('b3/c', 1, 30), ...divisionRun('b4/c', 1, 30), ...divisionRun('b5/c', 1, 29), ...divisionRun('b6/c', 1, 30),
      ...divisionRun('b7/c', 1, 30),
    ],
  }],
}

export const RESOURCE = {
  id: 'arrian-anabasis-of-alexander',
  starter: true,
  shelf: { author: 'Arrian', region: 'Asia', setting: 'Greece, Anatolia, the Levant, Egypt, Persia, Central Asia and India', startYear: -336, endYear: -323 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Anabasis of Alexander',
  summary: 'Arrian’s history of the wars and conquests of Alexander the Great, complete in E. J. Chinnock’s translation of 1884 with his commentary in the notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/46976',
  reviewedVersion: 'eBook #46976 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #46976 as HTML, read on 2026-12-14',
  rights: 'Public domain: Arrian wrote in the second century and the translator E. J. Chinnock died in 1911; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Anabasis of Alexander by Arrian, translated by E. J. Chinnock (Hodder and Stoughton, 1884); electronic text from Project Gutenberg.',
  scope: 'The translator’s preface and life of Arrian, Arrian’s preface and all 7 books in 205 chapters, in 505 paragraphs and 110,712 words, with 985 notes. The printed list of errata and the index of proper names, which point at pages, are left out',
  estimatedDownloadBytes: ARRIAN_ANABASIS_OF_ALEXANDER_DOWNLOAD_BYTES,
  requiredDiskBytes: 5_000_000,
  dependentCapabilities: ['The Anabasis of Alexander reading', 'The Anabasis of Alexander search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'arrian-anabasis-of-alexander',
    editionId: 'chinnock-gutenberg-arrian',
    books: 208,
    firstBook: 'preface',
    lastBook: 'b7/c30',
    units: 505,
    words: 110712,
    footnotes: 985,
    divisionsSha256: '5cd213b0b9e9f9d8535571a950a95c053a1c08cdfc03157834f76186648e637f',
    title: 'The Project Gutenberg eBook of Anabasis of Alexander, by Arrian.',
    samples: [
      ['preface', 1, 'When I began this Translation, more than'],
      ['b4/c16', 1, 'Subjugation of Sogdiana.—Revolt of Spita'],
      ['b7/c30', 3, 'The End of the History of Alexander’s De'],
    ],
  },
  assets: ARRIAN_ANABASIS_OF_ALEXANDER_ASSETS,
}
