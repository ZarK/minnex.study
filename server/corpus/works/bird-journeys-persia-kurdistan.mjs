// Journeys in Persia and Kurdistan: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/bird-journeys-persia-kurdistan-source.mjs'

// The files mark no headings: each letter, each of the notes between letters and each appendix
// opens with a centred paragraph of the class "letter", and the preface and the glossary with a
// centred paragraph in large letters. Each becomes the heading it prints. A letter that goes on
// after a break ("LETTER I (Continued)") is still that letter, and its line stays a line of the
// text. Letter XIV is printed in two parts with the notes on the Bakhtiari country between them:
// both lines stay in the letter, which so reads whole under its own number.
// A couplet is set a paragraph to the line; its lines are the lines of one stanza.
const VERSE_LINES = [/(?<=<div class="poem">(?:(?!<\/div>)[\s\S])*)<\/p>\s*<p[^>]*>/gu, '<br />']
// A printed note goes on in paragraphs of its own that carry no number: each is read on in the
// note above it.
const NOTE_JOIN = [/(?<=<p class="footnote[^"]*">(?:(?!<\/p>)[\s\S])*)<\/p>\s*<p class="footnote[^"]*">(?!\s*<a (?:name|id)="Footnote_)/gu, '<br /><br />']
// A table of freight rates is printed in the notes after the note it belongs to, and three more
// paragraphs without a number follow it: its rows become lines of that note.
const NOTE_TABLE = [/<\/p>\s*<table class="footnote i10" summary="freight">([\s\S]*?)<\/table>/u, (_whole, rows) => `<br /><br />${rows.replace(/<col[^>]*>|<\/tr>/gu, '').replace(/<tr>/gu, '<br />').replace(/<\/td>\s*<td[^>]*>/gu, ' ').replace(/<\/?td[^>]*>/gu, '')}</p>`]
// The rewrites of the notes, as the tests read them.
export const NOTE_REWRITES = [NOTE_TABLE, NOTE_JOIN]
const REWRITES_VOLUME_1 = [
  [/<p class="letter">(NOTES ON THE "BAKHTIARI COUNTRY" OR(?:(?!<\/p>)[\s\S])*)<\/p>/u, '<p class="center">$1</p>'],
  [/(?<=LURI-BUZURG[\s\S]*)<p class="letter">LETTER XIV<\/p>/u, '<p class="center">LETTER XIV</p>'],
  [/<p class="letter">((?:(?!<\/p>|<i>Continued<\/i>)[\s\S])*)<\/p>/gu, '<h2>$1</h2>'],
  [/<p class="center (?:b15 p6|p6 b15)">(PREFACE|GLOSSARY|LIST OF ILLUSTRATIONS)<\/p>/gu, '<h2>$1</h2>'],
  VERSE_LINES,
  NOTE_TABLE,
  NOTE_JOIN,
]
const REWRITES_VOLUME_2 = [
  [/<p class="letter">((?:(?!<\/p>|<i>Continued<\/i>)[\s\S])*)<\/p>/gu, '<h2>$1</h2>'],
  [/<p class="center b15 p6">(LIST OF ILLUSTRATIONS)<\/p>/u, '<h2>$1</h2>'],
  VERSE_LINES,
  NOTE_JOIN,
]
// The lists of the plates and the index point at printed pages; the line that ends a volume and
// the printer's line are no lines of the letters.
const LEFT_OUT = { leaveOutDivisions: ['LIST OF ILLUSTRATIONS', 'INDEX'], leaveOutParagraphs: ['Printed by R. & R. Clark, Edinburgh.'] }

export const WORK = {
  id: 'bird-journeys-persia-kurdistan',
  title: 'Journeys in Persia and Kurdistan',
  authors: ['Isabella L. Bird'],
  originalLanguage: 'eng',
  firstPublished: 1891,
  editions: [{
    id: 'gutenberg-bird-journeys-persia-kurdistan',
    resourceId: 'bird-journeys-persia-kurdistan',
    label: 'John Murray, 1891 (Project Gutenberg 38827 and 38828)',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I', divisionLevels: [2], rewrites: REWRITES_VOLUME_1, ...LEFT_OUT, leaveOutParagraphs: ['END OF VOL. I', ...LEFT_OUT.leaveOutParagraphs] },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II', divisionLevels: [2], rewrites: REWRITES_VOLUME_2, ...LEFT_OUT, leaveOutParagraphs: [] },
    ],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'v1/preface', 'v1/glossary', 'v1/c1', 'v1/c2', 'v1/c3', 'v1/c4', 'v1/c5', 'v1/c6', 'v1/c7', 'v1/c8',
      'v1/notes-on-tihran', 'v1/c9', 'v1/c10', 'v1/c11', 'v1/c12', 'v1/c13', 'v1/c14', 'v1/c15', 'v2/c16', 'v2/c17',
      'v2/c18', 'v2/c19', 'v2/c20', 'v2/c21', 'v2/c22', 'v2/c23', 'v2/c24', 'v2/c25', 'v2/c26',
      'v2/notes-on-protestant-missions-in-urmi', 'v2/c27', 'v2/farewell-impressions-of-persia', 'v2/c28', 'v2/c29',
      'v2/c30', 'v2/c31', 'v2/c32', 'v2/c33', 'v2/c34', 'v2/c35', 'v2/appendix-a',
      'v2/appendix-b-itineraries-with-approximate',
    ],
  }],
}

export const RESOURCE = {
  id: 'bird-journeys-persia-kurdistan',
  shelf: { author: 'Isabella L. Bird', region: 'Asia', setting: 'Persia, the Bakhtiari country, Kurdistan and eastern Turkey', startYear: 1890, endYear: 1890 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'Journeys in Persia and Kurdistan',
  summary: 'Isabella Bird’s letters from her ride in 1890 from Baghdad to Tihran in winter, through the Bakhtiari country in summer, and on through Kurdistan and Armenia to the Black Sea, with her notes on the country and the missions.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/38827',
  reviewedVersion: 'eBooks #38827 and #38828 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #38827 and #38828 as HTML, read on 2026-12-14',
  rights: 'Public domain: Isabella L. Bird (Mrs. Bishop) died in 1904; the Project Gutenberg license applies to the ebook files.',
  attribution: 'Journeys in Persia and Kurdistan by Mrs. Bishop (Isabella L. Bird), two volumes (John Murray, 1891); electronic text from Project Gutenberg.',
  scope: 'The 35 letters in two volumes, with the preface, the glossary, the notes between the letters and the two appendices: 42 divisions in 2,318 paragraphs and 234,326 words, with 115 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 6_000_000,
  dependentCapabilities: ['Journeys in Persia and Kurdistan reading', 'Journeys in Persia and Kurdistan search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'bird-journeys-persia-kurdistan',
    editionId: 'gutenberg-bird-journeys-persia-kurdistan',
    books: 42,
    firstBook: 'v1/preface',
    lastBook: 'v2/appendix-b-itineraries-with-approximate',
    units: 2318,
    words: 234_326,
    footnotes: 115,
    divisionsSha256: '4138db763d6aa87fbe5fcbb08de0520cd6614f3eba32aade62e6e957df8935c5',
    title: 'Journeys in Persia and Kurdistan, Volume I (of 2)',
    author: 'Isabella L. Bird',
    samples: [
      ['v1/preface', 1, 'The letters of which these volumes are c'],
      ['v2/c19', 1, 'Camp Shuturun, July 25.'],
      ['v2/appendix-b-itineraries-with-approximate', 141, '199 Miles by Measurement.'],
    ],
  },
  assets: ASSETS,
}
