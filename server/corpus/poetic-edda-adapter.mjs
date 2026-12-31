// Poetic (Elder) Edda corpus adapter: Henry Adams Bellows's 1923 translation
// (Project Gutenberg #73533) parsed by server/corpus/edda.mjs, with the shared Edda
// address grammar and contract functions built by edda-adapter-core.mjs.
//
// Address grammar (scheme segment `stanza`):
//   book    poetic-edda:stanza:voluspo
//   stanza  poetic-edda:stanza:voluspo.32
//   prose   poetic-edda:stanza:reginsmol.p9     (the prose passage after stanza 9)
//   range   poetic-edda:stanza:voluspo.1-voluspo.10

import { buildEddaAdapter } from './edda-adapter-core.mjs'
import { POETIC_ALL_BOOKS, foldEddaName, parsePoeticEdda } from './edda.mjs'
import { EDDA_NORSE_EDITIONS } from './edda-norse-resources.mjs'

// Common modern English, Old Norse, Norwegian Bokmål, and Norwegian Nynorsk spellings
// a reader will type, folded onto the canonical Eddic poem slugs.
const QUERY_ALIASES = {
  voluspo: ['voluspa', 'völuspá', 'voluspå', 'volvens spaadom', 'volvens spådom'],
  hovamol: ['havamal', 'hávamál', 'håvamål', 'den hoies ord', 'den høies ord'],
  vafthruthnismol: ['vafthrudnismal', 'vavthrudnesord', 'vavtrudnesmal', 'vavtrudnesmål'],
  grimnismol: ['grimnismal', 'grimnesord', 'grimnesmal', 'grimnesmål'],
  skirnismol: ['skirnismal', 'skirnesord', 'skirnesmal', 'skirnesmål'],
  harbarthsljoth: ['harbardsljod', 'hårbardsljod', 'haarbardskvad'],
  hymiskvitha: ['hymiskvida', 'hymeskvade', 'hymeskvæde'],
  lokasenna: ['loketraette', 'loketrætte', 'loketretta'],
  thrymskvitha: ['thrymskvida', 'trymskvida', 'thrymskvade', 'thrymskvæde'],
  alvissmol: ['alvissmal', 'alvisord', 'allvismal', 'allvismål'],
  'baldrs-draumar': ['balders dromme', 'balders drømme', 'balders draumar', 'vegtamskvida', 'vegtamskvaede'],
  rigsthula: ['rigsmal', 'rigssagn', 'rigstula'],
  hyndluljoth: ['hyndluljod', 'hyndlukvad', 'hyndleljod'],
  svipdagsmol: ['svipdagsmal', 'svipdagsmål', 'grogaldr', 'grogalder', 'fjolsvinnsmal', 'fjolsvinnsord'],
  volundarkvitha: ['volundarkvida', 'volundskvaede', 'valundskvaede'],
  'helgakvitha-hjorvarthssonar': ['helge hjorvardsson', 'helge hjordvardsson'],
  'helgakvitha-hundingsbana-i': ['helge hundingsbane i', 'fyrste kvaedet um helge hundingsbane'],
  'helgakvitha-hundingsbana-ii': ['helge hundingsbane ii', 'volsungekvaede'],
  'fra-dautha-sinfjotla': ['om sinfjotles dod', 'um sinfjotles daude'],
  gripisspo: ['gripisspa', 'gripes spaadom', 'gripes spadom', 'gripes spådom'],
  reginsmol: ['reginsmal', 'reginsmål', 'regensord'],
  fafnismol: ['fafnismal', 'favnesmal', 'fåvnesmål', 'faavnesord'],
  sigrdrifumol: ['sigrdrifumal', 'sigrdrivsord', 'sigerdrivemal', 'sigerdrivemål'],
  brot: ['brot av sigurdskvida', 'det storre sigurdskvaede'],
  'guthrunarkvitha-i': ['gudrunarkvida i', 'gudrunskvaede i', 'den fyrste gudrunkvida'],
  'sigurtharkvitha-en-skamma': ['det korte sigurdskvaede', 'den stutte sigurdskvida'],
  'helreith-brynhildar': ['brynhilds helferd', 'brynhild pa helferd', 'brynhild på helferd'],
  'drap-niflunga': ['nivlungernes drab', 'nivlungane vert drepne'],
  'guthrunarkvitha-ii': ['gudrunarkvida ii', 'det gamle gudrunskvaede ii', 'den forne gudrunkvida'],
  'guthrunarkvitha-iii': ['gudrunarkvida iii', 'gudrunskvaede iii', 'den tridje gudrunkvida'],
  oddrunargratr: ['oddrunsgraad', 'oddrungraten', 'oddrungråten'],
  atlakvitha: ['atlakvida', 'atlekvaede', 'atlekvida'],
  atlamol: ['atlamal', 'gronlandske atleord'],
  guthrunarhvot: ['gudrunarhvot', 'gudruns egging', 'gudrun eggjar'],
  hamthesmol: ['hamdismal', 'hamdesord', 'hamdesmal', 'hamdesmål'],
  grottasongr: ['grottasong', 'grottasöngr', 'grottesang', 'grottesongen'],
  solarljoth: ['solarljod', 'sólarljóð', 'solkvad'],
}

const core = buildEddaAdapter({
  corpusId: 'poetic-edda',
  scheme: 'stanza',
  label: 'Poetic Edda',
  books: POETIC_ALL_BOOKS,
  parse: parsePoeticEdda,
  editions: [
    {
      id: 'bellows-1923',
      resourceId: 'edda-editions',
      label: 'Bellows translation (1923)',
      language: 'eng',
      assetId: 'poetic',
      parse: (bytes) => parsePoeticEdda(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes ?? '')),
    },
    ...EDDA_NORSE_EDITIONS,
  ],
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
