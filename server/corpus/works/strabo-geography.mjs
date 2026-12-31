// The Geography of Strabo: the Work, its editions, and the catalog entries the Library offers it under.

import { ASSETS as STRABO_GEOGRAPHY_1_ASSETS, DOWNLOAD_BYTES as STRABO_GEOGRAPHY_1_DOWNLOAD_BYTES } from '../sources/strabo-geography-1-source.mjs'
import { ASSETS as STRABO_GEOGRAPHY_2_ASSETS, DOWNLOAD_BYTES as STRABO_GEOGRAPHY_2_DOWNLOAD_BYTES } from '../sources/strabo-geography-2-source.mjs'
import { ASSETS as STRABO_GEOGRAPHY_3_ASSETS, DOWNLOAD_BYTES as STRABO_GEOGRAPHY_3_DOWNLOAD_BYTES } from '../sources/strabo-geography-3-source.mjs'
import { divisionRun, volumeAssets } from './shared/classical.mjs'
import { ASSETS as STRABO_GEOGRAPHY_GREEK_ASSETS, DOWNLOAD_BYTES as STRABO_GEOGRAPHY_GREEK_DOWNLOAD_BYTES, SOURCE_COMMIT as STRABO_GEOGRAPHY_GREEK_SOURCE_COMMIT } from '../sources/strabo-geography-greek-source.mjs'

// The volumes are pinned file by file; each is read under its own name.
const STRABO_GEOGRAPHY_VOLUMES = [...volumeAssets(STRABO_GEOGRAPHY_1_ASSETS, 'volume-1'), ...volumeAssets(STRABO_GEOGRAPHY_2_ASSETS, 'volume-2'), ...volumeAssets(STRABO_GEOGRAPHY_3_ASSETS, 'volume-3')]

export const WORK = {
  id: 'strabo-geography',
  title: 'The Geography of Strabo',
  originalTitle: 'Γεωγραφικά',
  authors: ['Strabo'],
  originalLanguage: 'grc',
  firstPublished: 20,
  editions: [{
    id: 'hamilton-falconer-gutenberg-strabo',
    resourceId: 'strabo-geography',
    label: 'Hamilton and Falconer translation (Bohn 1854 to 1857)',
    language: 'eng',
    format: 'gutenberg-html',
    assetIds: STRABO_GEOGRAPHY_VOLUMES.map((asset) => asset.id),
    volumes: [
      { assetId: 'volume-1', leaveOutDivisions: ['STRABO’S GEOGRAPHY.', 'FOOTNOTES: '] },
      { assetId: 'volume-2', leaveOutDivisions: ['FOOTNOTES: '] },
      { assetId: 'volume-3', leaveOutDivisions: ['STRABO’S GEOGRAPHY.', 'FOOTNOTES: ', 'INDEX.', 'LIST OF MODERN SPELLINGS OF THE TURKISH PLACE NAMES'] },
    ],
    nestKinds: true,
    spinePaths: [
      'notice', 'b1/introduction/opening', ...divisionRun('b1/introduction/c', 1, 4), 'b2/opening', ...divisionRun('b2/c', 1, 5),
      ...divisionRun('b3/c', 1, 5), 'b4/opening', ...divisionRun('b4/c', 1, 6), 'b5/opening', ...divisionRun('b5/c', 1, 4), 'b6/opening',
      ...divisionRun('b6/c', 1, 4), 'b7/opening', ...divisionRun('b7/c', 1, 7), 'fragments', 'b8/opening', ...divisionRun('b8/c', 1, 8), 'b9/opening',
      ...divisionRun('b9/c', 1, 5), 'b10/opening', ...divisionRun('b10/c', 1, 5), 'b11/opening', ...divisionRun('b11/c', 1, 14), 'b12/opening',
      ...divisionRun('b12/c', 1, 8), 'b13/opening', ...divisionRun('b13/c', 1, 4), 'preface', 'b14/opening', ...divisionRun('b14/c', 1, 6), 'b15/opening',
      ...divisionRun('b15/c', 1, 3), 'b16/opening', ...divisionRun('b16/c', 1, 4), 'b17/opening', ...divisionRun('b17/c', 1, 3),
    ],
  }, {
    id: 'greek-perseus-strabo',
    resourceId: 'strabo-geography-greek',
    label: 'Greek text, ed. A. Meineke (Perseus TEI)',
    language: 'grc',
    format: 'perseus-tei',
    textAssetId: STRABO_GEOGRAPHY_GREEK_ASSETS[0].id,
    assetIds: [STRABO_GEOGRAPHY_GREEK_ASSETS[0].id],
    spinePaths: [
      ...divisionRun('b1/c', 1, 4), ...divisionRun('b2/c', 1, 5), ...divisionRun('b3/c', 1, 5), ...divisionRun('b4/c', 1, 6), ...divisionRun('b5/c', 1, 4),
      ...divisionRun('b6/c', 1, 4), ...divisionRun('b7/c', 1, 8), ...divisionRun('b8/c', 1, 8), ...divisionRun('b9/c', 1, 5), ...divisionRun('b10/c', 1, 5),
      ...divisionRun('b11/c', 1, 14), ...divisionRun('b12/c', 1, 8), ...divisionRun('b13/c', 1, 4), ...divisionRun('b14/c', 1, 6),
      ...divisionRun('b15/c', 1, 3), ...divisionRun('b16/c', 1, 4), ...divisionRun('b17/c', 1, 3),
    ],
  }],
}

export const RESOURCES = [{
  id: 'strabo-geography',
  shelf: { author: 'Strabo', region: 'Europe', setting: 'The known world, from Iberia to India', startYear: -30, endYear: 23 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'The Geography of Strabo',
  summary: 'Strabo’s description of the whole world known to the Greeks and Romans, land by land from Spain to India and Africa, in the translation of H. C. Hamilton and W. Falconer with their notes.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/44884',
  reviewedVersion: 'eBooks #44884, #44885 and #44886 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #44884, #44885 and #44886 as HTML, read on 2026-12-14',
  rights: 'Public domain: Strabo died about 24, and the translators H. C. Hamilton and W. Falconer died in 1895 and 1885; the Project Gutenberg license applies to the ebook file.',
  attribution: 'The Geography of Strabo, translated by H. C. Hamilton and W. Falconer (Henry G. Bohn, 1854 to 1857), 3 volumes; electronic text from Project Gutenberg.',
  scope: 'All three volumes as one book: the 17 books in 114 divisions, 4,679 paragraphs and 394,730 words, with 5,512 notes. The index is left out',
  estimatedDownloadBytes: STRABO_GEOGRAPHY_1_DOWNLOAD_BYTES + STRABO_GEOGRAPHY_2_DOWNLOAD_BYTES + STRABO_GEOGRAPHY_3_DOWNLOAD_BYTES,
  requiredDiskBytes: 20_000_000,
  dependentCapabilities: ['The Geography of Strabo reading', 'The Geography of Strabo search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'strabo-geography',
    editionId: 'hamilton-falconer-gutenberg-strabo',
    books: 114,
    firstBook: 'notice',
    lastBook: 'b17/c3',
    units: 4679,
    words: 394730,
    footnotes: 5512,
    divisionsSha256: 'c36c95e76130acf398a90eda718923b7174740e5047bc9bf3c6fcc4bc095b534',
    title: 'The Project Gutenberg eBook of The Geography of Strabo Vol. I., translated by H. C. Hamilton.',
    samples: [
      ['notice', 1, 'The present translation of Strabo, the g'],
      ['b9/c5', 1, '1. The sea-coast, extending from Thermop'],
      ['b17/c3', 57, 'Cæsar possesses other provinces, to the '],
    ],
  },
  assets: STRABO_GEOGRAPHY_VOLUMES,
}, {
  id: 'strabo-geography-greek',
  shelf: { author: 'Strabo', region: 'Europe', setting: 'The known world, from Iberia to India', startYear: -30, endYear: 23 },
  kind: 'corpus',
  category: 'classical',
  language: 'grc',
  languageName: 'Ancient Greek',
  title: 'The Geography of Strabo (Greek)',
  summary: 'The Greek text of Strabo’s Geography as August Meineke edited it, by book, chapter and section.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-greekLit/tree/master/data/tlg0099/tlg001',
  reviewedVersion: `canonical-greekLit at commit ${STRABO_GEOGRAPHY_GREEK_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-greekLit at commit ${STRABO_GEOGRAPHY_GREEK_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Strabo died about 24 and August Meineke, whose edition was printed in 1877, died in 1870. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Geographica by Strabo, edited by A. Meineke (Teubner, 1877); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'All 17 books in 96 chapters, 1,580 sections and 285,619 words, in Greek. Words the editor brackets stand in square brackets',
  estimatedDownloadBytes: STRABO_GEOGRAPHY_GREEK_DOWNLOAD_BYTES,
  requiredDiskBytes: 12_000_000,
  dependentCapabilities: ['The Geography of Strabo in Greek reading', 'The Geography of Strabo in Greek search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'strabo-geography',
    editionId: 'greek-perseus-strabo',
    books: 96,
    firstBook: 'b1/c1',
    lastBook: 'b17/c3',
    units: 1580,
    words: 285619,
    footnotes: 267,
    divisionsSha256: 'e819df582a480ab0a24ed5304a9f55558601f0deb1b251bbd015a3ef9d0ed4ba',
    title: 'Γεωγραφικά',
    author: 'Strabo',
    samples: [
      ['b1/c1', 1, 'τῆς τοῦ φιλοσόφου πραγματείας εἶναι νομί'],
      ['b9/c5', 1, 'ἔστι δʼ αὐτῆς πρὸς θαλάττῃ μὲν ἡ ἀπὸ Θερ'],
      ['b17/c3', 25, 'αἱ δʼ ἐπαρχίαι διῄρηνται ἄλλοτε μὲν ἄλλω'],
    ],
  },
  assets: STRABO_GEOGRAPHY_GREEK_ASSETS,
}]
