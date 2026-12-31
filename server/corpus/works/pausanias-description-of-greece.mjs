// Description of Greece: the Work, its editions, and the catalog entries the Library offers it under.

import { ASSETS as PAUSANIAS_DESCRIPTION_OF_GREECE_1_ASSETS, DOWNLOAD_BYTES as PAUSANIAS_DESCRIPTION_OF_GREECE_1_DOWNLOAD_BYTES } from '../sources/pausanias-description-of-greece-1-source.mjs'
import { ASSETS as PAUSANIAS_DESCRIPTION_OF_GREECE_2_ASSETS, DOWNLOAD_BYTES as PAUSANIAS_DESCRIPTION_OF_GREECE_2_DOWNLOAD_BYTES } from '../sources/pausanias-description-of-greece-2-source.mjs'
import { divisionRun, volumeAssets } from './shared/classical.mjs'
import { ASSETS as PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_ASSETS, DOWNLOAD_BYTES as PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_DOWNLOAD_BYTES, SOURCE_COMMIT as PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_SOURCE_COMMIT } from '../sources/pausanias-description-of-greece-greek-source.mjs'

// The volumes are pinned file by file; each is read under its own name.
const PAUSANIAS_DESCRIPTION_OF_GREECE_VOLUMES = [...volumeAssets(PAUSANIAS_DESCRIPTION_OF_GREECE_1_ASSETS, 'volume-1'), ...volumeAssets(PAUSANIAS_DESCRIPTION_OF_GREECE_2_ASSETS, 'volume-2')]

export const WORK = {
  id: 'pausanias-description-of-greece',
  title: 'Description of Greece',
  originalTitle: 'Ἑλλάδος περιήγησις',
  authors: ['Pausanias'],
  originalLanguage: 'grc',
  firstPublished: 175,
  editions: [{
    id: 'shilleto-gutenberg-pausanias',
    resourceId: 'pausanias-description-of-greece',
    label: 'Shilleto translation (Bohn 1886)',
    language: 'eng',
    format: 'gutenberg-html',
    assetIds: PAUSANIAS_DESCRIPTION_OF_GREECE_VOLUMES.map((asset) => asset.id),
    volumes: [
      { assetId: 'volume-1', leaveOutDivisions: ['CONTENTS.', 'INDEX', 'Transcriber’s Notes'] },
      { assetId: 'volume-2', divisionLevels: [2, 3], leaveOutDivisions: ['CONTENTS.', 'ERRATA.', 'PAUSANIAS.', 'INDEX.', 'Transcriber’s Notes'] },
    ],
    spinePaths: [
      'preface', ...divisionRun('b1/c', 1, 44), ...divisionRun('b2/c', 1, 38), ...divisionRun('b3/c', 1, 26), ...divisionRun('b4/c', 1, 36),
      ...divisionRun('b5/c', 1, 27), ...divisionRun('b6/c', 1, 26), ...divisionRun('b7/c', 1, 27), ...divisionRun('b8/c', 1, 54),
      ...divisionRun('b9/c', 1, 41), ...divisionRun('b10/c', 1, 38),
    ],
  }, {
    id: 'greek-perseus-pausanias',
    resourceId: 'pausanias-description-of-greece-greek',
    label: 'Greek text, ed. F. Spiro (Perseus TEI)',
    language: 'grc',
    format: 'perseus-tei',
    textAssetId: PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_ASSETS[0].id,
    assetIds: [PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_ASSETS[0].id],
    spinePaths: [
      ...divisionRun('b1/c', 1, 44), ...divisionRun('b2/c', 1, 38), ...divisionRun('b3/c', 1, 26), ...divisionRun('b4/c', 1, 36),
      ...divisionRun('b5/c', 1, 27), ...divisionRun('b6/c', 1, 26), ...divisionRun('b7/c', 1, 27), ...divisionRun('b8/c', 1, 54),
      ...divisionRun('b9/c', 1, 41), ...divisionRun('b10/c', 1, 38),
    ],
  }],
}

export const RESOURCES = [{
  id: 'pausanias-description-of-greece',
  shelf: { author: 'Pausanias', region: 'Europe', setting: 'Greece: Attica, the Peloponnese, Boeotia and Phocis', startYear: 150, endYear: 180 },
  kind: 'corpus',
  category: 'classical',
  language: 'eng',
  languageName: 'English',
  title: 'Description of Greece',
  summary: 'Pausanias’s traveller’s account of mainland Greece in the second century, its cities, temples, statues and the stories told about them, in A. R. Shilleto’s translation.',
  sourceName: 'Project Gutenberg',
  sourceUrl: 'https://www.gutenberg.org/ebooks/68946',
  reviewedVersion: 'eBooks #68946 and #68680 as HTML, read on 2026-12-14',
  publishedVersion: 'eBooks #68946 and #68680 as HTML, read on 2026-12-14',
  rights: 'Public domain: Pausanias wrote in the second century and the translator A. R. Shilleto died in 1894; the Project Gutenberg license applies to the ebook file.',
  attribution: 'Pausanias’ Description of Greece, translated by Arthur Richard Shilleto (George Bell and Sons, 1886), 2 volumes; electronic text from Project Gutenberg.',
  scope: 'Both volumes as one book: the preface and all 10 books in 358 divisions, 1,166 paragraphs and 262,511 words, with 237 notes. The indexes are left out',
  estimatedDownloadBytes: PAUSANIAS_DESCRIPTION_OF_GREECE_1_DOWNLOAD_BYTES + PAUSANIAS_DESCRIPTION_OF_GREECE_2_DOWNLOAD_BYTES,
  requiredDiskBytes: 8_000_000,
  dependentCapabilities: ['Description of Greece reading', 'Description of Greece search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'pausanias-description-of-greece',
    editionId: 'shilleto-gutenberg-pausanias',
    books: 358,
    firstBook: 'preface',
    lastBook: 'b10/c38',
    units: 1166,
    words: 262511,
    footnotes: 237,
    divisionsSha256: 'bfbe38db729c7f70e7a002610e685ff7cfda1a6db11b7d9fe779f9f57cf10376',
    title: 'Description of Greece, by Pausanias, Vol. I',
    samples: [
      ['preface', 1, 'Of Pausanias personally we know very lit'],
      ['b6/c8', 1, 'Who made the statue of Socrates of Pelle'],
      ['b10/c38', 4, 'Myonia is above Amphissa: and near the s'],
    ],
  },
  assets: PAUSANIAS_DESCRIPTION_OF_GREECE_VOLUMES,
}, {
  id: 'pausanias-description-of-greece-greek',
  shelf: { author: 'Pausanias', region: 'Europe', setting: 'Greece: Attica, the Peloponnese, Boeotia and Phocis', startYear: 150, endYear: 180 },
  kind: 'corpus',
  category: 'classical',
  language: 'grc',
  languageName: 'Ancient Greek',
  title: 'Description of Greece (Greek)',
  summary: 'The Greek text of Pausanias’s Description of Greece as Friedrich Spiro edited it, by book, chapter and section.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-greekLit/tree/master/data/tlg0525/tlg001',
  reviewedVersion: `canonical-greekLit at commit ${PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_SOURCE_COMMIT.slice(0, 7)}`,
  publishedVersion: `canonical-greekLit at commit ${PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_SOURCE_COMMIT.slice(0, 7)}`,
  rights: 'Public domain text: Pausanias wrote in the second century and Friedrich Spiro, whose edition appeared in 1903, died in 1940. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Graeciae descriptio by Pausanias, edited by F. Spiro (Teubner, 1903); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: 'All 10 books in 357 chapters, 3,170 sections and 217,621 words, in Greek. Words the editor brackets stand in square brackets',
  estimatedDownloadBytes: PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_DOWNLOAD_BYTES,
  requiredDiskBytes: 10_000_000,
  dependentCapabilities: ['Description of Greece in Greek reading', 'Description of Greece in Greek search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'pausanias-description-of-greece',
    editionId: 'greek-perseus-pausanias',
    books: 357,
    firstBook: 'b1/c1',
    lastBook: 'b10/c38',
    units: 3170,
    words: 217621,
    footnotes: 2,
    divisionsSha256: '5bc6e7f8ce756cc6f9cdf62f29c0b0a6ca258cded5918b465037da59c0979549',
    title: 'Ἑλλάδος Περιηγήσεως',
    author: 'Pausanias',
    samples: [
      ['b1/c1', 1, 'τῆς ἠπείρου τῆς Ἑλληνικῆς κατὰ νήσους τὰ'],
      ['b6/c8', 1, 'Σωκράτους δὲ Πελληνέως δρόμου νίκην ἐν π'],
      ['b10/c38', 13, 'τοῦ δὲ Ἀσκληπιοῦ τὸ ἱερὸν ἐρείπια ἦν, ἐξ'],
    ],
  },
  assets: PAUSANIAS_DESCRIPTION_OF_GREECE_GREEK_ASSETS,
}]
