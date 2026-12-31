// Annals and Antiquities of Rajasthan: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TOD_ANNALS_OF_RAJASTHAN_VOLUME_1 } from '../sources/tod-annals-of-rajasthan-v1-source.mjs'
import { ASSETS as TOD_ANNALS_OF_RAJASTHAN_VOLUME_2 } from '../sources/tod-annals-of-rajasthan-v2-source.mjs'
import { ASSETS as TOD_ANNALS_OF_RAJASTHAN_VOLUME_3 } from '../sources/tod-annals-of-rajasthan-v3-source.mjs'
import { volumeAssets } from './shared/volumes.mjs'

const TOD_ANNALS_OF_RAJASTHAN_ASSETS = volumeAssets(TOD_ANNALS_OF_RAJASTHAN_VOLUME_1, TOD_ANNALS_OF_RAJASTHAN_VOLUME_2, TOD_ANNALS_OF_RAJASTHAN_VOLUME_3)
const TOD_ANNALS_OF_RAJASTHAN_DOWNLOAD_BYTES = TOD_ANNALS_OF_RAJASTHAN_ASSETS.reduce((total, asset) => total + asset.bytes, 0)
export const WORK = {
  id: 'tod-annals-of-rajasthan',
  title: 'Annals and Antiquities of Rajasthan',
  authors: ['James Tod'],
  originalLanguage: 'eng',
  firstPublished: 1829,
  editions: [{
    id: 'crooke-gutenberg-tod-annals-of-rajasthan',
    resourceId: 'tod-annals-of-rajasthan',
    label: 'Crooke edition (Oxford 1920), 3 vols',
    language: 'eng',
    format: 'gutenberg-html',
    volumes: [
      { assetId: 'volume-1', part: 'v1', title: 'Volume I' },
      { assetId: 'volume-2', part: 'v2', title: 'Volume II' },
      { assetId: 'volume-3', part: 'v3', title: 'Volume III' },
    ],
    assetIds: TOD_ANNALS_OF_RAJASTHAN_ASSETS.map((asset) => asset.id),
    // Its tables of revenue and population are short lines that close on numbers.
    listsAreText: true,
    // The side headings of the paragraphs stay in the text.
    divisionLevels: [2, 3],
    leaveOutDivisions: ['CONTENTS', 'ILLUSTRATIONS', 'INDEX'],
    spinePaths: [
      'v1/preface', 'v1/introduction/opening', 'v1/introduction/pedigree-of-the-tod-family', 'v1/bibliography',
      'v1/author-s-introduction-to-the-first', 'v1/author-s-introduction-to-the-second', 'v1/b1', 'v1/b2/c1', 'v1/b2/c2', 'v1/b2/c3', 'v1/b2/c4',
      'v1/b2/c5', 'v1/b2/c6', 'v1/b2/c7', 'v1/b2/c8', 'v1/b3/c1', 'v1/b3/c2', 'v1/b3/c3', 'v1/b3/c4', 'v1/b3/c5', 'v1/b3/appendix', 'v1/b4/c1',
      'v1/b4/c2', 'v1/b4/c3', 'v1/b4/c4', 'v1/b4/c5', 'v1/b4/c6', 'v1/b4/c7', 'v1/b4/c8', 'v1/b4/c9', 'v1/b4/c10', 'v1/b4/c11', 'v1/b4/c12',
      'v1/b4/c13', 'v1/b4/c14', 'v1/b4/c15', 'v1/b4/c16', 'v1/b4/c17', 'v1/b4/c18', 'v2/b4/c19', 'v2/b4/c20', 'v2/b4/appendix', 'v2/b4/c21',
      'v2/b4/c22', 'v2/b4/c23', 'v2/b4/c24', 'v2/personal-narrative-of-the-author/c25', 'v2/personal-narrative-of-the-author/c26',
      'v2/personal-narrative-of-the-author/c27', 'v2/personal-narrative-of-the-author/c28', 'v2/personal-narrative-of-the-author/c29',
      'v2/personal-narrative-of-the-author/c30', 'v2/personal-narrative-of-the-author/appendix', 'v2/b5/c1', 'v2/b5/c2', 'v2/b5/c3', 'v2/b5/c4',
      'v2/b5/c5', 'v2/b5/c6', 'v2/b5/c7', 'v2/b5/c8', 'v2/b5/c9', 'v2/b5/c10', 'v2/b5/c11', 'v2/b5/c12', 'v2/b5/c13', 'v2/b5/c14', 'v2/b5/c15',
      'v2/b5/c16', 'v2/b6/c1', 'v2/b6/c2', 'v2/b6/c3', 'v2/b7/c1', 'v2/b7/c2', 'v2/b7/c3', 'v2/b7/c5', 'v2/b7/c6', 'v2/b7/c7', 'v3/b8/c1', 'v3/b8/c2',
      'v3/b9/c1', 'v3/b9/c2', 'v3/b9/c3', 'v3/b9/c4', 'v3/b9/shaikhawat-federation-chapter', 'v3/b9/c6', 'v3/b9/c7', 'v3/b9/c8', 'v3/b10/c1',
      'v3/b10/c2', 'v3/b10/c3', 'v3/b10/c4', 'v3/b10/kotah-chapter', 'v3/b10/c6', 'v3/b10/c7', 'v3/b10/c8', 'v3/b10/c9', 'v3/b10/c10', 'v3/b10/c11',
      'v3/b11/c1', 'v3/b11/c2', 'v3/b11/c3', 'v3/b11/c4', 'v3/b11/c5', 'v3/b11/c6', 'v3/b11/c7', 'v3/b11/c8', 'v3/b11/c9', 'v3/b11/c10', 'v3/b11/c11',
      'v3/b11/c12', 'v3/b11/c13', 'v3/b11/c14', 'v3/b11/c15', 'v3/appendix/no-i', 'v3/appendix/no-ii', 'v3/appendix/no-iii', 'v3/appendix/no-iv',
      'v3/appendix/no-v', 'v3/appendix/no-vi', 'v3/appendix/no-vii',
    ],
  }],
}

export const RESOURCE = {
  id: 'tod-annals-of-rajasthan',
  shelf: { author: 'James Tod', region: 'Asia', setting: 'India (Rajputana)', startYear: 700, endYear: 1820 },
  kind: 'corpus',
  category: 'histories-and-chronicles',
  language: 'eng',
  languageName: 'English',
  title: 'Annals and Antiquities of Rajasthan',
  summary: 'James Tod’s annals of the Rajput states, Mewar, Marwar, Bikaner, Jaisalmer, Amber and Haravati, with his personal narrative of travel among them, as William Crooke edited it in 1920.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/57374',
  reviewedVersion: 'eBooks #57374 to #57376 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #57374 to #57376 as HTML, read on 2026-12-14',
  rights: 'Public domain: James Tod died in 1835 and the editor William Crooke in 1923; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Annals and Antiquities of Rajasthan by James Tod, edited by William Crooke (1920); electronic text from Project Gutenberg.',
  scope: 'The introductions, the books of annals and the personal narrative in three volumes in 7,083 paragraphs and 621,067 words, with 3,884 notes',
  estimatedDownloadBytes: TOD_ANNALS_OF_RAJASTHAN_DOWNLOAD_BYTES,
  requiredDiskBytes: 18_000_000,
  dependentCapabilities: ['Annals and Antiquities of Rajasthan reading', 'Annals and Antiquities of Rajasthan search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tod-annals-of-rajasthan',
    editionId: 'crooke-gutenberg-tod-annals-of-rajasthan',
    books: 121,
    firstBook: 'v1/preface',
    lastBook: 'v3/appendix/no-vii',
    units: 7083,
    words: 621_067,
    footnotes: 3884,
    divisionsSha256: '65199df96c05c8c35515e2795396eff07d5b21400a639783d438a2f0cb114788',
    title: 'Annals and Antiquities of Rajasthan, v. 1 of 3',
    author: 'James Tod',
    samples: [
      ['v1/preface', 1, 'No one can undertake with a light heart '],
      ['v2/b5/c8', 1, 'Ajīt Singh produced to the Rāthors, A.D.'],
      ['v3/appendix/no-vii', 9, 'Done at Boondee, this tenth day of Febru'],
    ],
  },
  assets: TOD_ANNALS_OF_RAJASTHAN_ASSETS,
}
