// The Nibelungenlied: the Work, its editions, and the catalog entries the Library offers them under.

import { ASSETS as NIBELUNGENLIED_ASSETS, DOWNLOAD_BYTES as NIBELUNGENLIED_DOWNLOAD_BYTES } from '../sources/nibelungenlied-source.mjs'
import { ASSETS as NIBELUNGENLIED_DEU_ASSETS, DOWNLOAD_BYTES as NIBELUNGENLIED_DEU_DOWNLOAD_BYTES } from '../sources/nibelungenlied-deu-source.mjs'
import { chapterRange } from './shared/headings.mjs'

// Armour: two books, and the adventures numbered in words through both ("Twentieth Adventure"
// opens Book II), each with its name on the line below.
const ARMOUR_SECTIONS = [
  { pattern: /^Book I$/u, part: 'b1', partTitle: 'Book I' },
  { pattern: /^Book II$/u, part: 'b2', partTitle: 'Book II' },
  { pattern: /^[A-Z][a-z]+(?:-[A-Za-z]+)? Adventure$/u, path: (_match, part, count) => `${part}/c${count}`, title: (match) => match[0], titled: true },
]

// Simrock: every adventure is verse, each strophe closing its first line with its number.
const SIMROCK_SECTIONS = [
  { pattern: /^Vorrede\.$/u, path: () => 'vorrede', title: 'Vorrede' },
  { pattern: /^Einleitung\.$/u, path: () => 'einleitung', title: 'Einleitung', lines: true },
  { pattern: /^(\p{L}+ Abenteuer)\.$/u, path: (_match, _part, count) => `c${count}`, title: (match) => match[1], titled: (name) => name.replace(/\.$/u, ''), lines: true },
]

export const WORK = {
  id: 'nibelungenlied',
  title: 'The Nibelungenlied',
  originalTitle: 'Das Nibelungenlied',
  authors: ['Anonymous'],
  originalLanguage: 'gmh',
  firstPublished: 1200,
  editions: [{
    id: 'armour-gutenberg-nibelungenlied',
    resourceId: 'nibelungenlied',
    label: 'The Fall of the Nibelungs, Armour translation (Project Gutenberg)',
    language: 'eng',
    format: 'gutenberg-text',
    // Its divisions are not chapters: they are labelled as printed.
    printedLabels: true,
    textAssetId: 'text',
    assetIds: ['text'],
    sections: ARMOUR_SECTIONS,
    spinePaths: [...chapterRange(19, 'b1/'), ...chapterRange(39, 'b2/').slice(19)],
  }, {
    id: 'simrock-gutenberg-nibelungenlied',
    resourceId: 'nibelungenlied-deu',
    label: 'Das Nibelungenlied, übersetzt von Simrock (Project Gutenberg)',
    language: 'deu',
    format: 'gutenberg-text',
    encoding: 'latin1',
    textAssetId: 'text',
    assetIds: ['text'],
    sections: SIMROCK_SECTIONS,
    leaveOut: /^Das Nibelungenlied\.$/u,
    // The strophe's number at the end of its first line is the margin's, not the verse's.
    characters: [[/^([^\n]*\S) \d{1,4}(?=\n|$)/u, '$1']],
    spinePaths: ['vorrede', 'einleitung', ...chapterRange(39)],
  }],
}

const SHELF = { author: 'Anonymous', region: 'Europe', setting: 'Worms, the Rhine, the Danube and Hungary', startYear: 430, endYear: 453 }

export const RESOURCES = [{
  id: 'nibelungenlied',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'eng',
  languageName: 'English',
  title: 'The Nibelungenlied (The Fall of the Nibelungs)',
  summary: 'Siegfried’s wooing and murder and Kriemhild’s revenge at Etzel’s court, the Middle High German epic of about 1200, in Margaret Armour’s English prose of 1897.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/3636',
  reviewedVersion: 'eBook #3636 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #3636 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is medieval, and Margaret Armour died in 1943; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Fall of the Nibelungs, translated by Margaret Armour (1897); electronic text from Project Gutenberg.',
  scope: 'The whole poem in prose, 39 adventures in two books, in 1,695 paragraphs and 76,260 words',
  estimatedDownloadBytes: NIBELUNGENLIED_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['The Nibelungenlied (The Fall of the Nibelungs) reading', 'The Nibelungenlied (The Fall of the Nibelungs) search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'nibelungenlied',
    editionId: 'armour-gutenberg-nibelungenlied',
    books: 39,
    firstBook: 'b1/c1',
    lastBook: 'b2/c39',
    units: 1695,
    words: 76_260,
    footnotes: 0,
    divisionsSha256: '3d1a19ab1ed6802b77ddd772c7fb6896a40a64b8dd802c99fefa7345a4cd1f1d',
    title: 'The Fall of the Nibelungs',
    author: 'Unknown',
    translator: 'Margaret Armour',
    samples: [
      ['b1/c1', 1, 'In old tales they tell us many wonders o'],
      ['b2/c20', 1, 'It was in the days when Queen Helca died'],
      ['b2/c39', 41, 'I WILL TELL YOU NO MORE. LET THE DEAD LI'],
    ],
  },
  assets: NIBELUNGENLIED_ASSETS,
}, {
  id: 'nibelungenlied-deu',
  shelf: SHELF,
  kind: 'corpus',
  category: 'myths-and-sagas',
  language: 'deu',
  languageName: 'German',
  title: 'Das Nibelungenlied',
  summary: 'Das Nibelungenlied in Karl Simrocks neuhochdeutscher Übertragung, Strophe für Strophe, mit seiner Vorrede von 1868.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/14915',
  reviewedVersion: 'eBook #14915 as plain text, read on 2026-12-14',
  publishedVersion: 'eBook #14915 as plain text, read on 2026-12-14',
  rights: 'Public domain: the poem is medieval, and Karl Simrock died in 1876; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Das Nibelungenlied, übersetzt von Karl Simrock (edition with the preface of 1868); electronic text from Project Gutenberg.',
  scope: 'Simrock’s preface, his introduction in verse and the 39 adventures, in 2,652 strophes and paragraphs and 95,375 words, in modern German',
  estimatedDownloadBytes: NIBELUNGENLIED_DEU_DOWNLOAD_BYTES,
  requiredDiskBytes: 3_000_000,
  dependentCapabilities: ['Das Nibelungenlied reading', 'Das Nibelungenlied search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'nibelungenlied',
    editionId: 'simrock-gutenberg-nibelungenlied',
    books: 41,
    firstBook: 'vorrede',
    lastBook: 'c39',
    units: 2652,
    words: 95_375,
    footnotes: 0,
    divisionsSha256: 'c32f544c2f949ebba3cad9a08b91341ee86d214ab3b0275fbac98194ccf3d6cc',
    title: 'Das Nibelungenlied',
    author: 'Unknown',
    samples: [
      ['vorrede', 1, 'Den Vorwurf, der meinen Uebersetzungen a'],
      ['c19', 1, 'Als die edle Kriemhild so verwitwet ward'],
      ['c39', 64, 'Ich kann euch nicht bescheiden was seith'],
    ],
  },
  assets: NIBELUNGENLIED_DEU_ASSETS,
}]
