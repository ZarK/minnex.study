// Prose (Younger) Edda corpus adapter: Rasmus Bjorn Anderson's 1880 translation
// (Project Gutenberg #18947) parsed by server/corpus/edda.mjs, with the shared Edda
// address grammar and contract functions built by edda-adapter-core.mjs.
//
// Address grammar (scheme segment `section`):
//   book     prose-edda:section:gylfe
//   section  prose-edda:section:gylfe.45      (Anderson's own running section numbers)
//   range    prose-edda:section:gylfe.1-gylfe.5
//
// Unnumbered parts (the Afterwords and each Extract from the Poetical Diction) are
// addressed by paragraph ordinal instead -- the source prints no numbering there.

import { buildEddaAdapter } from './edda-adapter-core.mjs'
import { PROSE_BOOKS, foldEddaName, parseProseEdda } from './edda.mjs'

// Common alternative names a reader will type, folded onto Anderson's own titles.
const QUERY_ALIASES = {
  foreword: ['prologue', 'formali'],
  gylfe: ['gylfaginning', 'the fooling of gylfe', 'gylfi'],
  brage: ['bragaroedur', 'brages talk', 'brages speech'],
  'thor-and-hrungner': ['hrungnir'],
  'thors-journey-to-geirrods': ['geirrod'],
  'aegers-feast': ['aegirs feast'],
  'niflungs-and-gjukungs': ['niflungs', 'gjukungs'],
  grottesong: ['grottasongr', 'grotte song'],
  'rolf-krake': ['hrolf kraki'],
}

const core = buildEddaAdapter({
  corpusId: 'prose-edda',
  scheme: 'section',
  label: 'Prose Edda',
  books: PROSE_BOOKS,
  parse: parseProseEdda,
  edition: {
    id: 'anderson-1880',
    label: 'Anderson translation (1880)',
    language: 'eng',
    assetId: 'prose',
  },
  aliases: QUERY_ALIASES,
  fold: foldEddaName,
})

export const corpusId = core.corpusId
export const scheme = core.scheme
export const label = core.label
export const editionsMetadata = core.editionsMetadata
export const parseEdition = core.parseEdition
export const tableOfContents = core.tableOfContents
export const parseAddress = core.parseAddress
export const toCanonicalAddress = core.toCanonicalAddress
export const describeScope = core.describeScope
export const expandScope = core.expandScope
export const navigationContext = core.navigationContext
export const readAllUnits = core.readAllUnits
export const resolveQuery = core.resolveQuery
export const addressSortKey = core.addressSortKey
export const listEntities = core.listEntities
export const findBook = core.findBook
export const passageUnits = core.passageUnits
export const decorateEddaUnits = core.decorateUnits
export const alignment = core.alignment
export const unitAddress = core.unitAddress
export const unitDisplayAddress = core.unitDisplayAddress
