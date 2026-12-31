// Germania: the Work, its edition, and the catalog entry the Library offers it under.

import { ASSETS as TACITUS_GERMANIA_ASSETS, DOWNLOAD_BYTES as TACITUS_GERMANIA_DOWNLOAD_BYTES } from '../sources/tacitus-germania-source.mjs'
import { chapterRange } from './shared/headings.mjs'

export const WORK = {
  id: 'tacitus-germania',
  title: 'Germania',
  originalTitle: 'De origine et situ Germanorum',
  authors: ['Tacitus'],
  originalLanguage: 'lat',
  firstPublished: 98,
  editions: [{
    id: 'latin-perseus-germania',
    resourceId: 'tacitus-germania',
    label: 'Latin text, ed. H. Furneaux (Perseus TEI)',
    language: 'lat',
    format: 'perseus-tei',
    textAssetId: TACITUS_GERMANIA_ASSETS[0].id,
    assetIds: [TACITUS_GERMANIA_ASSETS[0].id],
    spinePaths: chapterRange(46),
  }],
}

export const RESOURCE = {
  id: 'tacitus-germania',
  shelf: { author: 'Tacitus', region: 'Europe', setting: 'Germania and the Baltic', startYear: 98, endYear: 98 },
  kind: 'corpus',
  category: 'classical',
  language: 'lat',
  languageName: 'Latin',
  title: 'Germania',
  summary: 'Tacitus on the land and peoples of Germania, tribe by tribe, written about 98. In Latin, in Henry Furneaux’s Oxford text.',
  sourceName: 'Perseus Digital Library',
  sourceUrl: 'https://github.com/PerseusDL/canonical-latinLit/tree/master/data/phi1351/phi002',
  reviewedVersion: 'canonical-latinLit at commit e48283b',
  publishedVersion: 'canonical-latinLit at commit e48283b',
  rights: 'Public domain text: Tacitus wrote about 98 and Furneaux’s edition appeared in 1899 and 1900. The Perseus TEI markup is shared under the Creative Commons Attribution-ShareAlike 4.0 license.',
  attribution: 'Germania by Tacitus, edited by Henry Furneaux (Clarendon Press, 1899 to 1900); TEI text from the Perseus Digital Library, Tufts University, CC BY-SA 4.0.',
  scope: '46 chapters in 187 sections and 5,513 words, in Latin',
  estimatedDownloadBytes: TACITUS_GERMANIA_DOWNLOAD_BYTES,
  requiredDiskBytes: 500_000,
  dependentCapabilities: ['Germania reading', 'Germania search'],
  validator: {
    kind: 'chaptered-prose',
    workId: 'tacitus-germania',
    editionId: 'latin-perseus-germania',
    books: 46,
    firstBook: 'c1',
    lastBook: 'c46',
    units: 187,
    words: 5513,
    footnotes: 0,
    divisionsSha256: '3d452ef2f6bd848aab4e4ea933633e9b6f0e84bbe68bd77b43a1da78bdfea501',
    title: 'Germania',
    author: 'Cornelius Tacitus',
    samples: [
      ['c1', 1, 'Germania omnis a Gallis Raetisque et Pan'],
      ['c24', 1, 'Genus spectaculorum unum atque in omni c'],
      ['c46', 6, 'cetera iam fabulosa: Hellusios et Oxiona'],
    ],
  },
  assets: TACITUS_GERMANIA_ASSETS,
}
