// The Histories of Polybius: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as POLYBIUS_HISTORIES_1_ASSETS, DOWNLOAD_BYTES as POLYBIUS_HISTORIES_1_DOWNLOAD_BYTES } from '../sources/polybius-histories-1-source.mjs'
import { ASSETS as POLYBIUS_HISTORIES_2_ASSETS, DOWNLOAD_BYTES as POLYBIUS_HISTORIES_2_DOWNLOAD_BYTES } from '../sources/polybius-histories-2-source.mjs'
import { divisionRun, volumeAssets } from './shared/classical.mjs'

// The volumes are pinned file by file; each is read under its own name.
const POLYBIUS_HISTORIES_VOLUMES = [...volumeAssets(POLYBIUS_HISTORIES_1_ASSETS, 'volume-1'), ...volumeAssets(POLYBIUS_HISTORIES_2_ASSETS, 'volume-2')]

// A note of volume 2 shows a family tree, set as a table among the notes after the words that
// introduce it: each row of the tree is a line of that note with its names apart (" · "), the
// lines of the drawing and the empty cells are left out, and the notes' own heading is no division.
const treeRow = (row) => row.match(/<td[^>]*>[\s\S]*?<\/td>/gu)
  ?.map((cell) => cell.replace(/<[^>]*>/gu, ' ').replace(/&nbsp;|&#160;/gu, ' ').replace(/\s+/gu, ' ').trim())
  .filter((cell) => cell !== '' && !/^[\u2500-\u257f\s]+$/u.test(cell.replace(/&#(\d+);/gu, (_whole, code) => String.fromCodePoint(Number(code)))))
  .join(' · ') ?? ''
export const PEDIGREE_NOTE = [/(<a name="Footnote_196" id="Footnote_196"><\/a>(?:(?!<\/p>)[\s\S])*)<\/p><\/div>\s*<table[^>]*summary="pedigree"[^>]*>([\s\S]*?)<\/table>/u, (_whole, note, rows) => `${note}<br /><br />${(rows.match(/<tr>[\s\S]*?<\/tr>/gu) ?? []).map(treeRow).filter(Boolean).join(' / ')}</p></div>`]

// The last page of volume 2's notes says how they cite; it ends the book's text, ahead of the notes' heading.
export const REFERENCES_NOTE = [/<h2>FOOTNOTES:<\/h2>/u, '<p><i>The references are to Books and Chapters, except where the volume and page of this translation are indicated by vol. &mdash; p. &mdash;; Fr. indicates the minor fragments at the end of vol. ii.</i></p>\n\n<h2>FOOTNOTES:</h2>']

export const WORK = {
  id: 'polybius-histories',
  title: 'The Histories',
  originalTitle: 'Ἱστορίαι',
  authors: ['Polybius'],
  originalLanguage: 'grc',
  firstPublished: -140,
  editions: [{
    id: 'shuckburgh-gutenberg-polybius',
    resourceId: 'polybius-histories',
    label: 'Shuckburgh translation (Macmillan 1889)',
    language: 'eng',
    format: 'gutenberg-html',
    assetIds: POLYBIUS_HISTORIES_VOLUMES.map((asset) => asset.id),
    volumes: [
      { assetId: 'volume-1', leaveOutDivisions: ['CONTENTS', 'THE HISTORIES OF POLYBIUS', 'FOOTNOTES: '] },
      { assetId: 'volume-2', leaveOutDivisions: ['THE HISTORIES OF POLYBIUS', 'FOOTNOTES:', 'INDEX.'], rewrites: [PEDIGREE_NOTE, REFERENCES_NOTE] },
    ],
    spinePaths: [
      'preface', 'introduction/c1', 'introduction/sources-of-polybius-s-history', 'introduction/achaean-league', ...divisionRun('b', 1, 5), 'b6/preface',
      'b6/on-the-roman-army', 'b6/roman-republic-compared-with-others', 'b6/recapitulation-and-conclusion', 'b7/capua-and-petelia',
      'b7/hieronymus-of-syracuse', 'b7/treaty-between-hannibal-and-king-philip', 'b7/messene-and-philip-v-in-b', 'b7/war-of-antiochus-with-achaeus',
      'b8/necessity-of-caution-in-dealing-with', 'b8/siege-of-syracuse', 'b8/philip-takes-lissus-in-illyria-b', 'b8/capture-of-achaeus-at-sardis',
      'b8/gallic-king-cauarus', 'b8/antiochus-the-great-at-armosata', 'b8/hannibalian-war-tarentum', 'b8/fall-of-syracuse-b-c', 'b9/extract-from-the-preface',
      'b9/hannibalian-war', 'b9/tarentum', 'b9/spoils-of-syracuse', 'b9/spain', 'b9/on-the-art-of-commanding-armies', 'b9/computation-of-the-size-of-cities',
      'b9/hannibalian-war-b-c', 'b9/character-of-hannibal', 'b9/agrigentum', 'b9/greece', 'b9/investment-of-echinus-by-philip', 'b9/asia',
      'b9/embassy-from-rome-to-ptolemy', 'b10/hannibalian-war-the-recovery-of-tarentum', 'b10/publius-cornelius-scipio-africanus-in-spain',
      'b10/philopoemen-of-megalopolis', 'b10/philip-v', 'b10/hannibalian-war', 'b10/scipio-in-spain', 'b10/affairs-in-greece',
      'b10/antiochus-in-parthia-b-c-see', 'b11/opening', 'b11/philopoemen-in-the-peloponnese', 'b11/ability-of-hannibal-see-livy',
      'b11/scipio-in-spain-after-the-battle', 'b11/scipio-on-the-expulsion-of-the', 'b11/scipio-s-visit-to-syphax-king', 'b11/mutiny-in-spain',
      'b11/antiochus-in-bactria-see', 'b12/criticism-of-timaeus', 'b12/criticism-on-ephorus-and-callisthenes', 'b12/general-remarks-on-timaeus-as-an',
      'b13/aetolians', 'b13/philip-s-treacherous-conduct-b-c', 'b13/nabis-tyrant-of-sparta-b-c', 'b13/antiochus-in-arabia-b-c', 'b14/preface',
      'b14/ptolemy-philopator-b-c', 'b15/opening', 'b15/egypt', 'b15/death-of-agathocles-and-his-family', 'b15/antiochus',
      'b16/philip-v-wages-war-with-attalus', 'b16/great-sea-fight-off-chios-between', 'b16/indecisive-battle-of-chios-was-followed',
      'b16/philip-s-operations-in-caria-b', 'b16/affairs-in-greece', 'b16/digression-on-the-merits-of-the', 'b16/egypt', 'b16/war-in-coele-syria',
      'b16/italy-livy', 'b16/war-between-rome-and-philip-v', 'b16/peloponnese-war-with-nabis', 'b16/coele-syria', 'b18/war-with-philip',
      'b18/end-of-the-first-macedonian-war', 'b18/asia', 'b18/italy', 'b18/greece', 'b18/asia-2', 'b18/egypt', 'b19', 'b20', 'b21/opening', 'b21/asia',
      'b21/war-with-the-gauls-of-asia', 'b21/cephallenia', 'b22/contents', 'b22/egypt-under-ptolemy-epiphanes-after-the',
      'b22/meeting-of-the-achaean-league-parliament', 'b23/opening', 'b23/fall-of-philopoemen', ...divisionRun('b', 24, 26), 'b27/opening',
      'b27/war-with-perseus', ...divisionRun('b', 28, 39), 'conclusion-of-the-history', 'p1/opening', ...divisionRun('p1/p1/c', 1, 25),
      ...divisionRun('p1/p1/c', 103, 105), ...divisionRun('p1/p1/c', 26, 30), ...divisionRun('p1/p2/c', 31, 110), 'c2', 'appendix-i',
      'appendix-ii-the-kings-of-egypt', 'appendix-iii/opening', ...divisionRun('appendix-iii/c', 1, 4), 'appendix-iii/c11', 'appendix-iii/c34',
      'appendix-iii/c35',
    ],
  }],
}

export const RESOURCE = {
  id: 'polybius-histories',
  shelf: { author: 'Polybius', region: 'Europe', setting: 'The Mediterranean: Rome, Carthage, Greece and Spain', startYear: -264, endYear: -146 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Histories of Polybius',
  summary: 'Polybius’s history of how Rome came to rule the Mediterranean, from the first war with Carthage to the fall of Carthage and Corinth: the five complete books and all the fragments of the rest, in Evelyn S. Shuckburgh’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/44125',
  reviewedVersion: 'eBooks #44125 and #44126 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #44125 and #44126 as HTML, read on 2026-12-14',
  rights: 'Public domain: Polybius died about 118 BCE, the translator Evelyn S. Shuckburgh died in 1906, and Friedrich Hultsch, whose Greek text he translated, died in 1906; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Histories of Polybius, translated from the text of F. Hultsch by Evelyn S. Shuckburgh (Macmillan, 1889), 2 volumes; electronic text from Project Gutenberg.',
  scope: 'Both volumes as one book: the preface and introduction, books 1 to 39 (book 17 is lost), the shorter fragments and the three appendices, in 242 divisions, 2,455 paragraphs and 434,290 words, with 622 notes and the 2,113 notes printed in the margins, each read as a note of the paragraph it stands beside. The pedigree printed with one note is read as lines of that note, and the page that says how the notes cite stays at the end of the text. The index is left out',
  estimatedDownloadBytes: POLYBIUS_HISTORIES_1_DOWNLOAD_BYTES + POLYBIUS_HISTORIES_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['The Histories of Polybius reading', 'The Histories of Polybius search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'polybius-histories',
    editionId: 'shuckburgh-gutenberg-polybius',
    books: 242,
    firstBook: 'preface',
    lastBook: 'appendix-iii/c35',
    units: 2455,
    words: 434290,
    footnotes: 2735,
    divisionsSha256: '5767a9fa0c27cd194b56bda20f6af5a0e7071eeaebc8372059a2ff8feeb14889',
    title: 'The Project Gutenberg eBook of The Histories Of Polybius Vol. I., by Evelyn S. Shuckburgh, M.A.',
    samples: [
      ['preface', 1, 'This is the first English translation of'],
      ['p1/p1/c4', 1, 'Among the Romans women are forbidden to '],
      ['appendix-iii/c35', 1, 'Schweighaeuser in his note on this passa'],
    ],
  },
  assets: POLYBIUS_HISTORIES_VOLUMES,
}
