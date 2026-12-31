// The First Voyage Round the World, by Magellan: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS, DOWNLOAD_BYTES } from '../sources/pigafetta-first-voyage-round-the-world-source.mjs'

export const WORK = {
  id: 'pigafetta-first-voyage-round-the-world',
  title: 'The First Voyage Round the World, by Magellan',
  authors: ['Antonio Pigafetta'],
  originalLanguage: 'ita',
  firstPublished: 1874,
  editions: [{
    id: 'gutenberg-pigafetta-first-voyage-round-the-world',
    resourceId: 'pigafetta-first-voyage-round-the-world',
    label: 'Translated and edited by Lord Stanley of Alderley, Hakluyt Society 1874 (Project Gutenberg 74723)',
    language: 'eng',
    format: 'gutenberg-html',
    // The Hakluyt Society volume: Pigafetta’s account with the other accounts and documents of the voyage that Stanley
    // translated beside it. The title page, the list of the Society’s council, the contents, the list of plates and the
    // index are left out; the errata are kept. The three documents Stanley quotes in his introduction, his remarks on
    // the books of the Milan edition and the title of Ramusio’s discourse before the letter of Maximilian are set as
    // headings in the file and are lines of the text. The French title of Pigafetta’s account, printed on the page
    // before it, opens it. Pigafetta’s chapters are headed “CHAPTER.” with no number, as the manuscript has them.
    // Stanley left one passage of the account out of his translation and says so where it stood (“Here follows an
    // account of a custom, for a description of which see De Morga’s Philippine Islands, p. 304.”).
    textAssetId: ASSETS[0].id,
    leaveOutDivisions: ['CONTENTS.', 'PLATES AND MAPS.', 'INDEX.'],
    outerDivisions: ['ERRATA.', 'EXTRACTS FROM A DERROTERO OR LOG-BOOK OF THE VOYAGE OF FERNANDO DE MAGALLANES IN SEARCH OF THE STRAIT, FROM THE CAPE OF ST. AUGUSTIN. FRANCISCO ALBO, 1519.', 'No. II.', 'No. III.', 'No. IV.', 'No. V.'],
    textHeadings: ['Council held by Alfonso d’Albuquerque with the Captains with respect to going to Goa.', 'Letter of Alvaro da Costa, giving an Account to the King Dom Manuel of what passed with the King of Castile, to dissuade him from the discovery which he determined to order the execution of, by Fernan de Magalhaes.', 'Letter from Sebastian Alvarez, Factor of Dom Manuel, to the King, dated Seville, July 18, 1519.', '(In the Milan Edition here begins Book II.)', '(Here follows an account of a custom, for a description of which see De Morga’s Philippine Islands, p. 304.)', 'DISCOURSE OF M. GIOVANNI BATTISTA RAMUSIO UPON THE VOYAGE MADE BY THE SPANIARDS ROUND THE WORLD.'],
    openingLines: ['NAVIGATION ET DESCOUUREMENT DE LA INDIE SUPÉRIEURE FAICTE PAR MOY ANTHOYNE PIGAPHETA, VINCENTIN, CHEVALLIER DE RHODES.'],
    assetIds: ASSETS.map((asset) => asset.id),
    spinePaths: [
      'introduction-and-life-of-magellan', 'chronology-of-the-first-voyage-round',
      'navigation-and-voyage-which-fernando-de', 'narrative-of-a-portuguese-companion-of',
      'anthony-pigapheta-patrician-of-vicenza-and/opening', 'anthony-pigapheta-patrician-of-vicenza-and/c1',
      'anthony-pigapheta-patrician-of-vicenza-and/c2', 'anthony-pigapheta-patrician-of-vicenza-and/c3',
      'anthony-pigapheta-patrician-of-vicenza-and/b3', 'anthony-pigapheta-patrician-of-vicenza-and/b4',
      'treatise-of-navigation-of-the-chevalier/opening', 'treatise-of-navigation-of-the-chevalier/of-latitude',
      'treatise-of-navigation-of-the-chevalier/of-longitude',
      'treatise-of-navigation-of-the-chevalier/direction-of-the-ship',
      'treatise-of-navigation-of-the-chevalier/direction-of-the-winds', 'names-of-the-first-circumnavigators',
      'order-of-the-day-of-magellan', 'letter-from-maximilianus-transylvanus-to-the',
      'extracts-from-a-derrotero-or-log', 'account-of-what-happened-to-the', 'account-of-the-mutiny-in-port',
      'cost-of-magellan-s-fleet', 'appendix-no-i', 'no-ii', 'no-iii', 'no-iv', 'no-v', 'errata',
    ],
  }],
}

export const RESOURCE = {
  id: 'pigafetta-first-voyage-round-the-world',
  shelf: { author: 'Antonio Pigafetta', region: 'Oceans', setting: 'The Atlantic, Patagonia, the Pacific, the Philippines and the Moluccas', startYear: 1519, endYear: 1522 },
  kind: 'corpus',
  category: 'travels-and-expeditions',
  language: 'eng',
  languageName: 'English',
  title: 'The First Voyage Round the World, by Magellan',
  summary: 'Antonio Pigafetta’s account of Magellan’s voyage, the first round the world, with the other accounts of those who sailed or wrote at the time: the Genoese pilot, Maximilian of Transylvania, the log-book of Francisco Albo and documents from the Portuguese and Spanish archives.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/74723',
  reviewedVersion: 'eBook #74723 as HTML, read on 2026-12-14',
  publishedVersion: 'eBook #74723 as HTML, read on 2026-12-14',
  rights: 'Public domain: Antonio Pigafetta died about 1534, and the translator and editor Lord Stanley of Alderley in 1903; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The First Voyage Round the World, by Magellan, translated from the accounts of Pigafetta and other contemporary writers by Lord Stanley of Alderley (Hakluyt Society, 1874); electronic text from Project Gutenberg.',
  scope: 'The introduction and life of Magellan, the chronology, Pigafetta’s account and his treatise of navigation, eight other accounts and documents, the five documents of the appendix in their own languages and the errata in 1,068 paragraphs and 103,327 words, with 482 notes',
  estimatedDownloadBytes: DOWNLOAD_BYTES,
  requiredDiskBytes: 4_000_000,
  dependentCapabilities: ['The First Voyage Round the World, by Magellan reading', 'The First Voyage Round the World, by Magellan search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'pigafetta-first-voyage-round-the-world',
    editionId: 'gutenberg-pigafetta-first-voyage-round-the-world',
    books: 28,
    firstBook: 'introduction-and-life-of-magellan',
    lastBook: 'errata',
    units: 1068,
    words: 103_327,
    footnotes: 483,
    divisionsSha256: '9d139aed9130c714b4f5fb4641f0fee26075dfd56c288de2869cafb587c7d230',
    title: 'Magellan | Project Gutenberg',
    samples: [
      ['introduction-and-life-of-magellan', 1, '——Teucer Salamina patremque\nQuum fugeret'],
      ['treatise-of-navigation-of-the-chevalier/direction-of-the-winds', 1, '“The rose of the winds, divided into 360'],
      ['errata', 4, 'T. RICHARDS, PRINTER, 37, GREAT QUEEN ST'],
    ],
  },
  assets: ASSETS,
}
