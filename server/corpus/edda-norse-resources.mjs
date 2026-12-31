// Pinned strictly public-domain Norwegian Poetic Edda catalog resources and edition
// configurations:
//   - edda-poetic-nob: G. A. Gjessing (1899, d. 1921 — strictly PD worldwide)
//   - edda-poetic-nno: Ivar Mortensson-Egnund (2nd ed. 1928, d. 1934 — strictly PD
//                      worldwide; strictly excludes Erik Eggen's 1944 Atlemål, d. 1957)
//
// Shared by poetic-edda-adapter.mjs, resource-catalog.mjs, and validators.mjs so edition
// asset lists, canonical poem mappings, and validator expectations never drift apart.

import { parsePoeticEddaWiki } from './edda.mjs'
import {
  ASSETS as NOB_ASSETS,
  BOOK_SPECS as NOB_BOOK_SPECS,
  DOWNLOAD_BYTES as NOB_DOWNLOAD_BYTES,
  SOURCE_INDEX_REVISION as NOB_INDEX_REVISION,
  SOURCE_INDEX_URL as NOB_INDEX_URL,
  TEXT_ASSET_IDS as NOB_ASSET_IDS,
} from './sources/edda-poetic-nob-source.mjs'
import {
  ASSETS as NNO_ASSETS,
  BOOK_SPECS as NNO_BOOK_SPECS,
  DOWNLOAD_BYTES as NNO_DOWNLOAD_BYTES,
  SOURCE_INDEX_REVISION as NNO_INDEX_REVISION,
  SOURCE_INDEX_URL as NNO_INDEX_URL,
  TEXT_ASSET_IDS as NNO_ASSET_IDS,
} from './sources/edda-poetic-nno-source.mjs'

export const EDDA_NORSE_EDITIONS = [
  {
    id: 'gjessing-1899',
    resourceId: 'edda-poetic-nob',
    label: 'Gjessing translation (1899, Bokmål)',
    language: 'nob',
    assetIds: NOB_ASSET_IDS,
    bookSpecs: NOB_BOOK_SPECS,
    parse: (assets) => parsePoeticEddaWiki(assets, {
      editionId: 'gjessing-1899',
      language: 'nob',
      bookSpecs: NOB_BOOK_SPECS,
    }),
  },
  {
    id: 'mortensson-egnund-1928',
    resourceId: 'edda-poetic-nno',
    label: 'Mortensson-Egnund translation (1928, Nynorsk)',
    language: 'nno',
    assetIds: NNO_ASSET_IDS,
    bookSpecs: NNO_BOOK_SPECS,
    parse: (assets) => parsePoeticEddaWiki(assets, {
      editionId: 'mortensson-egnund-1928',
      language: 'nno',
      bookSpecs: NNO_BOOK_SPECS,
    }),
  },
]

export function findEddaNorseEdition(editionId) {
  return EDDA_NORSE_EDITIONS.find((edition) => edition.id === editionId) ?? null
}

const NOB_VERSION = `heimskringla.no rev ${NOB_INDEX_REVISION} (38 pinned poem revisions, 2026-12-28)`
const NNO_VERSION = `heimskringla.no rev ${NNO_INDEX_REVISION} (36 pinned poem revisions, 2026-12-28)`

export const EDDA_NORSE_RESOURCES = [
  {
    id: 'edda-poetic-nob',
    kind: 'corpus',
    category: 'myths-and-sagas',
    language: 'nob',
    languageName: 'Norwegian (Bokmål)',
    title: 'Den ældre Edda (Gjessing, 1899)',
    summary: 'The Poetic Edda in Norwegian Bokmål translated by G. A. Gjessing (1899), covering all 35 core Eddic poems plus Grottasöngr and Sólarljóð.',
    sourceName: 'heimskringla.no',
    sourceUrl: NOB_INDEX_URL,
    reviewedVersion: NOB_VERSION,
    publishedVersion: NOB_VERSION,
    rights: 'Public domain: the Eddic poems are medieval, and translator G. A. Gjessing (1835–1921) died more than 70 years ago; the 1899 Kristiania edition is public domain worldwide.',
    attribution: 'Den ældre Edda: Norrøne oldkvad fra vikingetiden, oversatte af G. A. Gjessing (H. Aschehoug & Co., Kristiania, 1899); digital text from heimskringla.no.',
    scope: '37 Eddic poems in 1,742 stanza and prose units with Gjessing’s 419 notes, in Norwegian Bokmål',
    estimatedDownloadBytes: NOB_DOWNLOAD_BYTES,
    requiredDiskBytes: 2_500_000,
    dependentCapabilities: ['Poetic Edda reading', 'Poetic Edda comparison', 'Poetic Edda search'],
    validator: {
      kind: 'edda-wiki',
      editionId: 'gjessing-1899',
      language: 'nob',
      books: 37,
      firstBook: 'voluspo',
      lastBook: 'solarljoth',
      units: 1742,
      notes: 419,
      minAttestedEntities: 80,
      bookSlugs: NOB_BOOK_SPECS.map((book) => book.slug),
      excludedBooks: [],
      samples: [
        ['voluspo', '1', 'Hør mig alle\nhelgede ætter;\nhøie og lave'],
        ['thrymskvitha', '1', 'Vred var Vingthor,\nhan vaagned op,\nog hamren'],
        ['hamthesmol', '1', 'Op kom i tun\nde angers verk,\nslegters tyngsler'],
      ],
    },
    assets: NOB_ASSETS,
  },
  {
    id: 'edda-poetic-nno',
    kind: 'corpus',
    category: 'myths-and-sagas',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    title: 'Edda-Kvæde (Mortensson-Egnund, 1928)',
    summary: 'The Poetic Edda in Norwegian Nynorsk translated by Ivar Mortensson-Egnund (1928), covering 34 core Eddic poems plus Grottasöngr (excluding 1944 Atlemål).',
    sourceName: 'heimskringla.no',
    sourceUrl: NNO_INDEX_URL,
    reviewedVersion: NNO_VERSION,
    publishedVersion: NNO_VERSION,
    rights: 'Public domain: the Eddic poems are medieval, and translator Ivar Mortensson-Egnund (1857–1934) died more than 70 years ago; the 1928 second edition is public domain worldwide. Erik Eggen’s 1944 Atlemål addition (d. 1957) is strictly excluded.',
    attribution: 'Edda-Kvæde: Norrøne fornsongar (2. utgåve, 1928), på nynorsk ved Ivar Mortensson-Egnund; digital text from heimskringla.no.',
    scope: '35 Eddic poems in 1,544 stanza and prose units in Norwegian Nynorsk (excluding Erik Eggen’s 1944 Atlemål)',
    estimatedDownloadBytes: NNO_DOWNLOAD_BYTES,
    requiredDiskBytes: 2_000_000,
    dependentCapabilities: ['Poetic Edda reading', 'Poetic Edda comparison', 'Poetic Edda search'],
    validator: {
      kind: 'edda-wiki',
      editionId: 'mortensson-egnund-1928',
      language: 'nno',
      books: 35,
      firstBook: 'voluspo',
      lastBook: 'grottasongr',
      units: 1544,
      notes: 0,
      minAttestedEntities: 80,
      bookSlugs: NNO_BOOK_SPECS.map((book) => book.slug),
      excludedBooks: ['atlamol'],
      samples: [
        ['voluspo', '1', 'Um ljod bed eg alle\nhelga lydar,\nstore og småe'],
        ['thrymskvitha', '1', 'Vreid var Vingtor\ndå han vakna\nog hamaren sin'],
        ['hamthesmol', '1', 'Inkje var det no,\ninkje i går,\nlange tider'],
      ],
    },
    assets: NNO_ASSETS,
  },
]
