// History of the Conquest of Mexico: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_1 } from '../sources/prescott-conquest-of-mexico-v1-source.mjs'
import { ASSETS as PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_2 } from '../sources/prescott-conquest-of-mexico-v2-source.mjs'
import { ASSETS as PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_3 } from '../sources/prescott-conquest-of-mexico-v3-source.mjs'
import { ASSETS as PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_4 } from '../sources/prescott-conquest-of-mexico-v4-source.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const PRESCOTT_CONQUEST_OF_MEXICO_ASSETS = volumeAssets(PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_1, PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_2, PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_3, PRESCOTT_CONQUEST_OF_MEXICO_VOLUME_4)
const PRESCOTT_CONQUEST_OF_MEXICO_DOWNLOAD_BYTES = PRESCOTT_CONQUEST_OF_MEXICO_ASSETS.reduce((total, asset) => total + asset.bytes, 0)
export const WORK = {
  id: 'prescott-conquest-of-mexico',
  title: 'History of the Conquest of Mexico',
  authors: ['William Hickling Prescott'],
  originalLanguage: 'eng',
  firstPublished: 1843,
  editions: [{
    id: 'munro-gutenberg-prescott-conquest-of-mexico',
    resourceId: 'prescott-conquest-of-mexico',
    label: 'Montezuma edition (Lippincott 1904), 4 vols',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I' },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II' },
      { assetId: 'volume-3', part: 'v3', title: 'Volume III' },
      { assetId: 'volume-4', part: 'v4', title: 'Volume IV' },
    ],
    assetIds: PRESCOTT_CONQUEST_OF_MEXICO_ASSETS.map((asset) => asset.id),
    // The title set again over the text of each volume is no division.
    headingLevels: [[/^(?:HISTORY OF THE )?CONQUEST OF MEXICO$/iu, 9]],
    divisionLevels: [2, 3, 4],
    leaveOutDivisions: ['GENERAL CONTENTS', 'CONTENTS OF VOL. I', 'CONTENTS OF VOL. II', 'CONTENTS OF VOL. III', 'CONTENTS OF VOL. IV', 'LIST OF ILLUSTRATIONS', 'INDEX'],
    spinePaths: [
      'v1/introductory-note-by-the-editor', 'v1/editor-s-preface', 'v1/preface', 'v1/b1/opening', 'v1/b1/c1', 'v1/b1/c2', 'v1/b1/c3', 'v1/b1/c4',
      'v1/b1/c5', 'v1/b1/c6', 'v1/b1/origin-of-the-mexican-civilization-preliminary/opening',
      'v1/b1/origin-of-the-mexican-civilization-preliminary/origin-of-the-mexican-civilization-analogies', 'v1/b2/c1', 'v1/b2/c2', 'v1/b2/c3',
      'v1/b2/c4', 'v1/b2/c5', 'v2/b2/opening', 'v2/b2/c6', 'v2/b2/c7', 'v2/b2/c8', 'v2/b3/c1', 'v2/b3/c2', 'v2/b3/c3', 'v2/b3/c4', 'v2/b3/c5',
      'v2/b3/c6', 'v2/b3/c7', 'v2/b3/c8', 'v2/b3/c9', 'v2/b4/c1', 'v2/b4/c2', 'v2/b4/c3', 'v2/b4/c4', 'v3/b4/opening', 'v3/b4/c5', 'v3/b4/c6',
      'v3/b4/c7', 'v3/b4/c8', 'v3/b5/c1', 'v3/b5/c2', 'v3/b5/c3', 'v3/b5/c4', 'v3/b5/c5', 'v3/b5/c6', 'v3/b5/c7', 'v3/b6/c1', 'v3/b6/c2', 'v3/b6/c3',
      'v3/b6/c4', 'v4/b6/opening', 'v4/b6/c5', 'v4/b6/c6', 'v4/b6/c7', 'v4/b6/c8', 'v4/b7/c1', 'v4/b7/c2', 'v4/b7/c3', 'v4/b7/c4', 'v4/b7/c5',
      'v4/appendix-original-documents/no-see-vol-i-p', 'v4/appendix-original-documents/no-ii-see-vol-i-p',
      'v4/appendix-original-documents/no-iv-see-vol-i-p', 'v4/appendix-original-documents/no-v-see-vol-i-p',
      'v4/appendix-original-documents/no-vi-see-vol-i-p', 'v4/appendix-original-documents/no-vii-see-vol-ii-p',
      'v4/appendix-original-documents/no-viii-see-vol-ii-p', 'v4/appendix-original-documents/no-ix-see-vol-ii-p',
      'v4/appendix-original-documents/no-x-see-vol-ii-p', 'v4/appendix-original-documents/no-xi-see-vol-iii-p',
      'v4/appendix-original-documents/no-xii-see-vol-iii-p', 'v4/appendix-original-documents/no-xiii-see-vol-iii-p',
      'v4/appendix-original-documents/no-xiv-see-vol-iv-p', 'v4/appendix-original-documents/no-xvi-see-vol-iv-p',
    ],
  }],
}

export const RESOURCE = {
  id: 'prescott-conquest-of-mexico',
  shelf: { author: 'William Hickling Prescott', region: 'North America', setting: 'Mexico', startYear: 1517, endYear: 1547 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'History of the Conquest of Mexico',
  summary: 'Prescott’s history of the Aztec world and its conquest by Cortés, in seven books with the appendix of original documents, as W. H. Munro edited it with John Foster Kirk’s notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/59755',
  reviewedVersion: 'eBooks #59755, #59820, #59830 and #59832 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #59755, #59820, #59830 and #59832 as HTML, read on 2026-12-14',
  rights: 'Public domain: William H. Prescott died in 1859, John Foster Kirk in 1904 and the editor Wilfred Harold Munro in 1934; the Project Gutenberg license applies to the ebook file.',
  attribution: 'History of the Conquest of Mexico by William H. Prescott, edited by Wilfred Harold Munro, with the notes of John Foster Kirk (1904); electronic text from Project Gutenberg.',
  scope: 'Seven books and the appendix in four volumes in 2,213 paragraphs and 325,022 words, with 1,741 notes',
  estimatedDownloadBytes: PRESCOTT_CONQUEST_OF_MEXICO_DOWNLOAD_BYTES,
  requiredDiskBytes: 10_000_000,
  dependentCapabilities: ['History of the Conquest of Mexico reading', 'History of the Conquest of Mexico search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'prescott-conquest-of-mexico',
    editionId: 'munro-gutenberg-prescott-conquest-of-mexico',
    books: 74,
    firstBook: 'v1/introductory-note-by-the-editor',
    lastBook: 'v4/appendix-original-documents/no-xvi-see-vol-iv-p',
    units: 2213,
    words: 325_022,
    footnotes: 1741,
    divisionsSha256: 'fd740216ce199b467a7aeb1ce44ceb99fb08107714bb2c0d410e19ff846ff831',
    title: 'History of the Conquest of Mexico; vol. 1/4',
    author: 'William H. Prescott',
    samples: [
      ['v1/introductory-note-by-the-editor', 1, 'WILLIAM HICKLING PRESCOTT was born in Sa'],
      ['v3/b4/c7', 1, 'CORTÉS DESCENDS FROM THE TABLE-LAND—NEGO'],
      ['v4/appendix-original-documents/no-xvi-see-vol-iv-p', 5, 'The bones of Cortés were secretly remove'],
    ],
  },
  assets: PRESCOTT_CONQUEST_OF_MEXICO_ASSETS,
}
