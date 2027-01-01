// Builds the lineage pack: who held the highest offices of the realms the atlas trusts, when, and
// how they were related. It starts from the polities in the Wikidata realm facts table, finds each
// realm's head-of-state offices, takes every holder of those offices with their dates and the
// holder they replaced, and follows parents, spouses, children and houses a few steps out so a
// descent can run through people who never ruled. Every person is pinned to its Wikidata revision.
// Throttled, with backoff, as Wikidata asks of bulk readers. Wikidata is CC0 1.0.
//
//   node scripts/data/build-lineage-pack.mjs <wikidata-realms.json> <output.json.gz>
//   node scripts/data/build-lineage-pack.mjs --enrich <base-pack.json.gz> <output.json.gz> [--cache <cache.json>]
//   node scripts/data/build-lineage-pack.mjs --clean-labels <base-pack.json.gz> <output.json.gz>
//
// Answers are cached beside the output (or at --cache), so a stopped build continues where it was.

import fs from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const API = 'https://www.wikidata.org/w/api.php'
const SPARQL = 'https://query.wikidata.org/sparql'
const USER_AGENT = 'OfflineAtlasBuilder/1.0 (historical dataset builder)'
const BATCH = 50
const PAUSE_MS = 1200
const ENRICH_CONCURRENCY = 4
const REALM_BATCH = 120
const OFFICE_BATCH = 30
// How far family is followed from an office holder: their kin, and those people's parents.
const FAMILY_STEPS = 2
// An office applying to a realm counts when it descends from one of these: monarch, head of
// state, king, emperor, ruler.
const HEAD_OF_STATE_ROOTS = ['Q116', 'Q48352', 'Q12097', 'Q39018', 'Q1097498']

// Fallback language preference when an item lacks a clean English Wikidata label.
const ENGLISH_LABEL_LANGS = ['en', 'en-gb', 'en-us']
export const LABEL_FALLBACK_LANGS = [
  'en', 'en-gb', 'en-us', 'mul',
  'nb', 'nn', 'da', 'sv', 'fr', 'de', 'es', 'it', 'pt', 'nl',
  'pl', 'cs', 'ro', 'hu', 'tr', 'vi', 'id', 'la',
]
const PREFERRED_NON_ENGLISH_LANGS = LABEL_FALLBACK_LANGS.filter((lang) => !ENGLISH_LABEL_LANGS.includes(lang))

// Non-Latin scripts (Ethiopic, CJK, Arabic, Cyrillic, Greek, Devanagari, Hangul, Thai, Hebrew, etc.)
// and non-Latin combining marks (Hebrew niqqud, Arabic harakat), while allowing genuine Latin
// diacritics and Common/Inherited punctuation such as Hawaiian ʻokina (ʻ) or transliteration ʿ/ʾ.
const NON_LATIN_SCRIPT_RE = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u
const NON_LATIN_MARK_RE = /[\u0591-\u05C7\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/u

/** True when a label contains at least one Latin-script letter. */
export function hasLatinLetters(value) {
  return typeof value === 'string' && /\p{Script=Latin}/u.test(value)
}

/** True when a label uses Latin script without non-Latin script/mark contamination. */
export function isCleanLatinLabel(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed || /^Q\d+$/u.test(trimmed)) return false
  return hasLatinLetters(trimmed) && !NON_LATIN_SCRIPT_RE.test(trimmed) && !NON_LATIN_MARK_RE.test(trimmed)
}

function cleanEnwikiTitle(sitelinks) {
  const raw = typeof sitelinks === 'string'
    ? sitelinks
    : typeof sitelinks?.enwiki === 'string'
      ? sitelinks.enwiki
      : sitelinks?.enwiki?.title
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const stripped = trimmed.replace(/\s+\(disambiguation\)$/iu, '').trim()
  return stripped || trimmed
}

function isMajorityLatin(value) {
  if (!hasLatinLetters(value)) return false
  const latinCount = (value.match(/\p{Script=Latin}/gu) ?? []).length
  const totalLetters = (value.match(/\p{L}/gu) ?? []).length
  return totalLetters > 0 && latinCount * 2 >= totalLetters
}

/**
 * Picks the best human-readable Wikidata label:
 * 1. Clean Latin English label (`en`, `en-gb`, `en-us`), rejecting vandalized non-Latin `en` labels.
 * 2. Clean Latin `enwiki` sitelink title (stripping trailing ` (disambiguation)` if present).
 * 3. Clean Latin label from `mul` and preferred Latin-script languages, then any other Latin-script language.
 * 4. Honest native-script fallback only when no Latin-script label exists anywhere on Wikidata.
 */
export function pickLabel(labels, sitelinks = null) {
  const hasLabels = labels && typeof labels === 'object'
  const labelOf = (lang) => {
    if (!hasLabels) return null
    const raw = labels[lang]?.value
    return typeof raw === 'string' ? raw.trim() || null : null
  }

  // 1. Clean Latin English label.
  for (const lang of ENGLISH_LABEL_LANGS) {
    const value = labelOf(lang)
    if (value && isCleanLatinLabel(value)) return value
  }

  // 2. Clean Latin English Wikipedia sitelink title.
  const enwiki = cleanEnwikiTitle(sitelinks)
  if (enwiki && isCleanLatinLabel(enwiki)) return enwiki

  // Preserve pure-numeric/ASCII English labels confirmed by enwiki (e.g. "686") rather than
  // replacing them with a foreign-language gloss like "686 m.".
  const rawEn = labelOf('en')
  if (rawEn && !NON_LATIN_SCRIPT_RE.test(rawEn) && !NON_LATIN_MARK_RE.test(rawEn) && enwiki === rawEn) {
    return rawEn
  }

  if (!hasLabels) return enwiki ?? null

  // 3. Clean Latin label from mul and preferred Latin-script languages.
  for (const lang of PREFERRED_NON_ENGLISH_LANGS) {
    const value = labelOf(lang)
    if (value && isCleanLatinLabel(value)) return value
  }

  const entries = Object.entries(labels)
    .map(([lang, entry]) => [lang, typeof entry?.value === 'string' ? entry.value.trim() : ''])
    .filter(([, value]) => value.length > 0)
    .sort(([left], [right]) => left.localeCompare(right))

  const otherCleanLatin = entries.find(([, value]) => isCleanLatinLabel(value))
  if (otherCleanLatin) return otherCleanLatin[1]

  // 4. Majority-Latin scholarly transliteration (e.g. "Qongγor") before non-Latin scripts.
  for (const lang of LABEL_FALLBACK_LANGS) {
    const value = labelOf(lang)
    if (value && isMajorityLatin(value)) return value
  }
  const majorityLatin = entries.find(([, value]) => isMajorityLatin(value))
  if (majorityLatin) return majorityLatin[1]

  // 5. Honest native-script fallback when no Latin label exists anywhere on Wikidata.
  for (const lang of LABEL_FALLBACK_LANGS) {
    const value = labelOf(lang)
    if (value) return value
  }
  return entries[0]?.[1] ?? enwiki ?? null
}

// Offices Wikidata does not tie to the realm the atlas draws. Each was checked by hand.
export const REVIEWED_OFFICE_REALMS = [
  ['Q19546', 'Q170174'], // pope, Papal States
  ['Q1294765', 'Q20'], // Monarch of Norway, Norway
  ['Q1294765', 'Q2196956'], // Monarch of Norway, Kingdom of Norway (872–1397)
  ['Q1294765', 'Q62623'], // Monarch of Norway, Kalmar Union (1397–1523)
  ['Q1294765', 'Q62651'], // Monarch of Norway, Denmark–Norway (1536–1814)
  ['Q1294765', 'Q62589'], // Monarch of Norway, Union between Sweden and Norway (1814–1905)
  ['Q693614', 'Q55502'], // King of Jerusalem, Kingdom of Jerusalem
  ['Q191954', 'Q58326'], // President of the French Republic, French Second Republic (1848–1852)
  ['Q191954', 'Q70802'], // President of the French Republic, French Third Republic (1871–1940)
  ['Q191954', 'Q69829'], // President of the French Republic, French Fourth Republic (1946–1958)
  ['Q191954', 'Q200686'], // President of the French Republic, French Fifth Republic (1958–present)
  ['Q5373953', 'Q71092'], // Emperor of the French, Second French Empire (1852–1870)
  ['Q3439814', 'Q207162'], // King of the French, Bourbon Restoration / July Monarchy (1814–1848)
  ['Q3439814', 'Q70972'], // King of the French, Kingdom of France (1791–1792)
  ['Q25223', 'Q713750'], // President of Germany, West Germany (1949–1990)
  ['Q271148', 'Q172579'], // Monarch of Italy, Kingdom of Italy
  ['Q1268572', 'Q215443'], // Monarch of Sweden, Swedish Empire (1611–1721)
]

// Wikidata records some rulers under a second item for the same office. Their tenures join the
// office the realm's line is read from, and keep the title they were held under.
export const SAME_OFFICE = new Map([
  ['Q124088226', 'Q1294765'], // King of Norway, Monarch of Norway
  ['Q2874492', 'Q693614'], // Title of Godfrey of Bouillon, King of Jerusalem
  ['Q111513255', 'Q18810062'], // King of England (jure uxoris), Monarch of England
  ['Q124086099', 'Q18341329'], // King of Denmark, Monarch of Denmark
  ['Q115148541', 'Q1268572'], // King of Sweden, Monarch of Sweden
])

// Wikidata Q20 (Norway) records an imprecise 9th-century inception (+0900, precision 7),
// while Q2196956 (Kingdom of Norway 872–1397) attests exact unification in 872 CE.
export const REVIEWED_REALM_STARTS = new Map([
  ['Q20', 872],
])

// Offices under a ruler or non-sovereign civic, religious, ceremonial, or military posts rather
// than a realm's sovereign head of state. Uses Unicode letter boundaries so accented fallback
// labels match reliably without catching sovereign offices (Prime Minister, Supreme Director,
// Pope, Doge, Shogun, President, Monarch).
export const SUBORDINATE_RE = /(?:(?<!\p{L})(?:governors?|gouverneurs?|gobernador(?:es)?|consort|queens\s+of|banque|deputy|vice|viceroys?|lieutenant|generallöjtnant|elector|haseki|secretary|(?<!prime\s)minister|mayor|chancellor|rector|chamberlain|councillor|commissioner|prefecture|senator|magistrate|limmu|olympic\s+com+it+ee|archbishop|bishop|emeritus|military\s+region|grand\s+master\s+of\s+the\s+legion\s+of\s+honour|resident\s+general|generalresident|résident\s+supérieur|district\s+court|federación|federació|associació|commission\s+électorale|comité\s+permanent)(?!\p{L})|bank(?!\p{L}))/iu

// A title used across the world, not one realm's office: "king" says nothing about where.
const GENERIC_OFFICES = new Set(['Q12097', 'Q132050', 'Q43292', 'Q2747456', 'Q187878', 'Q116', 'Q39018', 'Q181888', 'Q48352', 'Q1097498', 'Q2285706', 'Q30461'])

// Non-parental kinship qualifiers (P1039) on Wikidata P22/P25/P40 statements that must never
// become biological/parental `parent-of` edges (e.g. Æthelstan -> Haakon the Good is fosterage
// Q2793701; formal dynastic adoptions like Julius Caesar -> Augustus stay intact while layout
// guards never infer spouses between same-sex parents).
export const NON_PARENTAL_KINSHIP_QIDS = new Set([
  'Q20747105', // foster father
  'Q2793701',  // foster child
  'Q20747106', // foster mother
  'Q110262878', // foster daughter
  'Q110262739', // foster son
  'Q2427941',  // foster parent
  'Q4346792',  // stepson
  'Q4838063',  // stepmother
  'Q3103421',  // stepchild
  'Q19822354', // stepdaughter
  'Q19756330', // granddaughter
  'Q28464773', // godparent
  'Q370955',   // godfather
  'Q1891519',  // godmother
  'Q2395679',  // godchild
])

// Adoptive kinship qualifiers (P1039 / P3831 / P2868) on Wikidata P22/P25/P40 statements.
// Kept as parent-of edges with `adopted: true` and listed in the child's `adoptedParentIds`
// so historical dynastic adoptions (Julius Caesar -> Augustus, Augustus -> Tiberius, etc.)
// remain clearly distinguished from biological birth.
export const ADOPTIVE_KINSHIP_QIDS = new Set([
  'Q61740757',  // adoptive father
  'Q61740758',  // adoptive mother
  'Q20746742',  // adoptive parent
  'Q20746725',  // adopted son
  'Q20746728',  // adopted daughter
  'Q25858158',  // adopted child
  'Q130320631', // adopted stepson
  'Q130320665', // adopted stepdaughter
  'Q130320689', // adopted stepchild
  'Q24175614',  // adopted son-in-law
  'Q180472',    // adoption
  'Q6933584',   // mukoyōshi
  'Q93835610',  // testamentary adoption
  'Q250358',    // adoption in ancient Rome
  'Q2317111',   // adoptio
  'Q3605835',   // adrogatio
  'Q9160304',   // arrogatio
  'Q15907733',  // Chinese adoption of children from near relatives
  'Q17050042',  // Japanese adult adoption
  'Q4685912',   // adult adoption
  'Q5965051',   // hānai
  'Q211346',    // adoptive parent (legacy/alias)
  'Q29051412',  // adopted child (legacy/alias)
  'Q11932752',  // adoption qualifier (legacy/alias)
])

const SEX_MALE_QID = 'Q6581097'
const SEX_FEMALE_QID = 'Q6581072'

/** Extracts factual binary sex ('m' | 'f') from Wikidata P21 QIDs; returns null if unknown, other, or conflicting. */
export function compactSexFromP21(qids) {
  const list = Array.isArray(qids) ? qids : []
  const hasMale = list.includes(SEX_MALE_QID)
  const hasFemale = list.includes(SEX_FEMALE_QID)
  if (hasMale && !hasFemale) return 'm'
  if (hasFemale && !hasMale) return 'f'
  return null
}

// Kings Wikidata records under no office of their realm at all: only "king", or nothing. These
// tenures are reviewed against English Wikipedia / historical sources and say so.
const REVIEWED_TENURES = [
  { person: 'Q213801', office: 'Q1294765', start: 995, end: 1000 }, // Olaf I of Norway
  { person: 'Q203647', office: 'Q1294765', start: 1046, end: 1066 }, // Harald III of Norway
  { person: 'Q51672', office: 'Q17988315', start: -36, end: -3 }, // Herod the Great, King of Judea (37–4 BCE; Wikidata P39 omits start date)
]

const isEarthPoint = (coord) => (
  coord
  && Number.isFinite(coord.longitude)
  && Number.isFinite(coord.latitude)
  && coord.longitude >= -180 && coord.longitude <= 180
  && coord.latitude >= -90 && coord.latitude <= 90
  && (!coord.globe || String(coord.globe).endsWith('/Q2'))
)

// The statements of an item that the pack reads, smaller than the raw claims.
// Captures P19 (birthplace) and P20 (deathplace) QIDs (plus optional Earth P625 coordinates on place items)
// alongside family/office claims while staying 100% backward-compatible with schemaVersion 1 packs.
export function digest(entity) {
  const statements = (property) => (entity.claims?.[property] ?? []).filter((statement) => statement.rank !== 'deprecated' && statement.mainsnak?.datavalue)
  const ranked = (property) => {
    const list = statements(property)
    const preferred = list.filter((statement) => statement.rank === 'preferred')
    return preferred.length > 0 ? preferred : list
  }
  const itemOf = (snak) => snak?.datavalue?.value?.id ?? null
  const timeOf = (snak) => (snak?.datavalue?.value?.time ? { time: snak.datavalue.value.time, precision: snak.datavalue.value.precision } : null)
  const qualifier = (statement, property) => statement.qualifiers?.[property]?.[0] ?? null
  const earliestTime = (statement, property) => {
    const times = (statement.qualifiers?.[property] ?? []).map(timeOf).filter((value) => year(value) !== null)
    return times.sort((left, right) => year(left) - year(right))[0] ?? timeOf(qualifier(statement, property))
  }
  const latestTime = (statement, property) => {
    const times = (statement.qualifiers?.[property] ?? []).map(timeOf).filter((value) => year(value) !== null)
    return times.sort((left, right) => year(right) - year(left))[0] ?? timeOf(qualifier(statement, property))
  }
  const hasNonParentalKinship = (statement) => (statement.qualifiers?.P1039 ?? [])
    .some((snak) => NON_PARENTAL_KINSHIP_QIDS.has(itemOf(snak)))
  const hasAdoptiveKinship = (statement) => ['P1039', 'P3831', 'P2868'].some((prop) => (
    (statement.qualifiers?.[prop] ?? []).some((snak) => ADOPTIVE_KINSHIP_QIDS.has(itemOf(snak)))
  ))
  const bestRankedTime = (property) => {
    const times = ranked(property)
      .map((statement) => timeOf(statement.mainsnak))
      .filter((value) => year(value) !== null)
    if (times.length === 0) return null
    return times.sort((left, right) => right.precision - left.precision)[0]
  }
  const coord = ranked('P625').map((statement) => statement.mainsnak?.datavalue?.value).find(isEarthPoint)
  const point = coord ? [coord.longitude, coord.latitude] : null
  const sex = compactSexFromP21(ranked('P21').map((statement) => itemOf(statement.mainsnak)).filter(Boolean))
  const fatherStatements = statements('P22').filter((statement) => !hasNonParentalKinship(statement))
  const motherStatements = statements('P25').filter((statement) => !hasNonParentalKinship(statement))
  const childStatements = statements('P40').filter((statement) => !hasNonParentalKinship(statement))
  const adoptedFathers = fatherStatements.filter(hasAdoptiveKinship).map((statement) => itemOf(statement.mainsnak)).filter(Boolean)
  const adoptedMothers = motherStatements.filter(hasAdoptiveKinship).map((statement) => itemOf(statement.mainsnak)).filter(Boolean)
  const adoptedChildren = childStatements.filter(hasAdoptiveKinship).map((statement) => itemOf(statement.mainsnak)).filter(Boolean)
  return {
    revision: entity.lastrevid,
    label: pickLabel(entity.labels, entity.sitelinks),
    enwiki: entity.sitelinks?.enwiki?.title ?? null,
    human: statements('P31').some((statement) => itemOf(statement.mainsnak) === 'Q5'),
    ...(sex ? { sex } : {}),
    born: bestRankedTime('P569'),
    died: bestRankedTime('P570'),
    birthplace: ranked('P19').map((statement) => itemOf(statement.mainsnak)).filter(Boolean)[0] ?? null,
    deathplace: ranked('P20').map((statement) => itemOf(statement.mainsnak)).filter(Boolean)[0] ?? null,
    ...(point ? { point } : {}),
    fathers: fatherStatements.map((statement) => itemOf(statement.mainsnak)).filter(Boolean),
    mothers: motherStatements.map((statement) => itemOf(statement.mainsnak)).filter(Boolean),
    children: childStatements.map((statement) => itemOf(statement.mainsnak)).filter(Boolean),
    ...(adoptedFathers.length ? { adoptedFathers } : {}),
    ...(adoptedMothers.length ? { adoptedMothers } : {}),
    ...(adoptedChildren.length ? { adoptedChildren } : {}),
    spouses: statements('P26').map((statement) => ({
      id: itemOf(statement.mainsnak),
      start: timeOf(qualifier(statement, 'P580')),
      end: timeOf(qualifier(statement, 'P582')),
    })).filter((spouse) => spouse.id),
    houses: statements('P53').map((statement) => itemOf(statement.mainsnak)).filter(Boolean),
    citizenship: statements('P27').map((statement) => itemOf(statement.mainsnak)).filter((qid) => /^Q\d+$/u.test(String(qid ?? ''))),
    jurisdictions: [...new Set(['P17', 'P1001', 'P1269'].flatMap((prop) => statements(prop).map((s) => itemOf(s.mainsnak))))].filter((qid) => /^Q\d+$/u.test(String(qid ?? ''))),
    positions: statements('P39').map((statement) => ({
      office: itemOf(statement.mainsnak),
      start: earliestTime(statement, 'P580'),
      end: latestTime(statement, 'P582'),
      replaces: itemOf(qualifier(statement, 'P1365')),
      replacedBy: itemOf(qualifier(statement, 'P1366')),
    })).filter((position) => position.office),
  }
}

export const year = (value) => {
  if (!value || value.precision < 7) return null
  const match = value.time.match(/^([+-])(\d+)-/u)
  if (!match) return null
  // Wikidata writes 1 BCE as -0001; the app's years are astronomical (1 BCE is 0).
  return match[1] === '-' ? 1 - Number(match[2]) : Number(match[2])
}
export const dateOf = (value) => (year(value) === null ? null : { year: year(value), precision: value.precision })

/** Collapses redundant and contained tenures of the same person and office, preserving succession pointers. */
export function dedupeTenures(tenures) {
  const datedHolders = new Set(tenures.filter((tenure) => tenure.start || tenure.end).map((tenure) => `${tenure.person}|${tenure.office}`))
  const dated = tenures
    .filter((tenure) => tenure.start || tenure.end || !datedHolders.has(`${tenure.person}|${tenure.office}`))
    .map((tenure) => ({ ...tenure }))

  const span = (tenure) => [tenure.start?.year ?? tenure.end?.year ?? null, tenure.end?.year ?? null]
  function within(inner, outer) {
    const [innerStart, innerEnd] = span(inner)
    const [outerStart, outerEnd] = span(outer)
    if (innerStart === null || outerStart === null || innerStart < outerStart) return false
    // A bounded tenure at the same start carries an end date an unbounded one lacks.
    if (outerEnd === null) return innerEnd === null && innerStart === outerStart
    return innerEnd === null ? innerStart === outerStart : innerEnd <= outerEnd
  }
  const prefer = (candidate, current) => {
    const candidateNative = !candidate.heldAs
    const currentNative = !current.heldAs
    if (candidateNative !== currentNative) return candidateNative
    return dated.indexOf(candidate) < dated.indexOf(current)
  }

  const byHolding = Map.groupBy(dated, (tenure) => `${tenure.person}|${tenure.office}`)
  const kept = dated.filter((tenure) => {
    const wider = byHolding.get(`${tenure.person}|${tenure.office}`).find(
      (other) => other !== tenure && within(tenure, other) && (!within(other, tenure) || prefer(other, tenure)),
    )
    if (!wider) return true
    wider.replaces ??= tenure.replaces
    wider.replacedBy ??= tenure.replacedBy
    return false
  })
  for (const tenure of kept) {
    if (tenure.replaces === undefined || tenure.replaces === null) delete tenure.replaces
    if (tenure.replacedBy === undefined || tenure.replacedBy === null) delete tenure.replacedBy
  }
  return kept
}

/** Applies pack hygiene (label fallbacks, subordinate flags, SAME_OFFICE merges, Norway realms, P19/P20 places, P21 sex, and P1039 non-parental edge filtering) to a pack. */
export function applyPackHygiene(basePack, { officeLabels = {}, personPlaces = {}, placeEntities = {}, personRevisions = {}, personSex = {}, droppedParentChildEdges = new Set() } = {}) {
  const realms = {}
  for (const [id, realm] of Object.entries(basePack.realms ?? {}).sort(([left], [right]) => left.localeCompare(right))) {
    const reviewedStart = REVIEWED_REALM_STARTS.get(id)
    const start = reviewedStart !== undefined
      ? (realm.start !== undefined ? Math.min(realm.start, reviewedStart) : reviewedStart)
      : realm.start
    realms[id] = { ...realm, ...(start !== undefined ? { start } : {}) }
  }

  const officeMap = new Map()
  for (const [id, office] of Object.entries(basePack.offices ?? {})) {
    const override = officeLabels[id]
    officeMap.set(id, {
      ...office,
      label: override?.label ?? office.label,
      revision: override?.revision ?? office.revision,
      realms: { ...(office.realms ?? {}) },
    })
  }
  for (const [officeId, realmId] of REVIEWED_OFFICE_REALMS) {
    const office = officeMap.get(officeId)
    if (office && !(realmId in office.realms)) office.realms[realmId] = 'reviewed'
  }
  for (const [src, dst] of SAME_OFFICE) {
    const srcOffice = officeMap.get(src)
    const dstOffice = officeMap.get(dst)
    if (srcOffice && dstOffice) {
      for (const [realmId, how] of Object.entries(srcOffice.realms)) {
        if (!(realmId in dstOffice.realms)) dstOffice.realms[realmId] = how
      }
    }
  }

  const remappedTenures = (basePack.tenures ?? []).map((tenure) => {
    const canonical = SAME_OFFICE.get(tenure.office)
    if (!canonical || !officeMap.has(canonical)) return { ...tenure }
    return { ...tenure, office: canonical, heldAs: tenure.heldAs ?? tenure.office }
  })
  const keptTenures = dedupeTenures(remappedTenures)
  const activeOffices = new Set(keptTenures.map((tenure) => tenure.office))

  const offices = {}
  for (const [id, office] of [...officeMap.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (SAME_OFFICE.has(id) || !activeOffices.has(id) || !/^Q\d+$/u.test(id)) continue
    const sortedRealms = Object.fromEntries(Object.entries(office.realms).sort(([left], [right]) => left.localeCompare(right)))
    if (Object.keys(sortedRealms).length === 0) continue
    offices[id] = {
      label: office.label,
      revision: office.revision,
      ...(SUBORDINATE_RE.test(office.label) ? { subordinate: true } : {}),
      realms: sortedRealms,
    }
  }

  const seenEdges = new Set()
  const edges = []
  for (const edge of basePack.edges ?? []) {
    if (edge.kind === 'parent-of' && droppedParentChildEdges.has(`${edge.subject}|${edge.object}`)) continue
    const mappedOffice = edge.office ? (SAME_OFFICE.get(edge.office) ?? edge.office) : undefined
    const normalized = mappedOffice ? { ...edge, office: mappedOffice } : { ...edge }
    const key = `${normalized.kind}|${normalized.subject}|${normalized.object}`
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    edges.push(normalized)
  }
  edges.sort((left, right) => `${left.kind}${left.subject}${left.object}`.localeCompare(`${right.kind}${right.subject}${right.object}`))

  const places = {}
  for (const [id, place] of Object.entries({ ...(basePack.places ?? {}), ...placeEntities }).sort(([left], [right]) => left.localeCompare(right))) {
    if (!place?.label) continue
    places[id] = {
      label: place.label,
      revision: place.revision ?? null,
      ...(Array.isArray(place.point) && place.point.length === 2 ? { point: place.point } : {}),
    }
  }

  const people = {}
  for (const [id, person] of Object.entries(basePack.people ?? {}).sort(([left], [right]) => left.localeCompare(right))) {
    const extra = personPlaces[id] ?? {}
    const bpId = extra.birthplace ?? person.birthplace?.id ?? null
    const dpId = extra.deathplace ?? person.deathplace?.id ?? null
    const birthplace = bpId && places[bpId]?.label ? { id: bpId, label: places[bpId].label } : null
    const deathplace = dpId && places[dpId]?.label ? { id: dpId, label: places[dpId].label } : null
    const revision = Number.isSafeInteger(personRevisions[id]) ? personRevisions[id] : person.revision
    const sex = personSex[id] === 'm' || personSex[id] === 'f'
      ? personSex[id]
      : (person.sex === 'm' || person.sex === 'f' ? person.sex : null)
    const record = {
      revision,
      label: person.label,
      ...(sex ? { sex } : {}),
      ...(person.enwiki ? { enwiki: person.enwiki } : {}),
      ...(person.born ? { born: person.born } : {}),
      ...(person.died ? { died: person.died } : {}),
      ...(birthplace ? { birthplace } : {}),
      ...(deathplace ? { deathplace } : {}),
      ...(person.houses?.length ? { houses: person.houses } : {}),
      ...(person.citizenOf?.length ? { citizenOf: person.citizenOf } : {}),
      ...(person.adoptedParentIds?.length ? { adoptedParentIds: [...new Set(person.adoptedParentIds)].sort() } : {}),
    }
    people[id] = record
  }

  const houses = basePack.houses ?? {}
  const validTenures = keptTenures
    .filter((t) => Boolean(people[t.person] && offices[t.office]) && !(t.start && t.end && t.end.year < t.start.year))
    .map((t) => {
      const next = { ...t }
      if (next.replaces && !people[next.replaces]) delete next.replaces
      if (next.replacedBy && !people[next.replacedBy]) delete next.replacedBy
      return next
    })
  const validEdges = edges.filter((e) => Boolean(people[e.subject] && people[e.object]))
  const validEdgeKeys = new Set(validEdges.filter((e) => e.kind === 'parent-of').map((e) => `${e.subject}|${e.object}`))
  for (const [id, person] of Object.entries(people)) {
    if (person.houses) {
      person.houses = person.houses.filter((h) => Boolean(houses[h]))
      if (person.houses.length === 0) delete person.houses
    }
    if (person.adoptedParentIds) {
      person.adoptedParentIds = person.adoptedParentIds.filter((pid) => validEdgeKeys.has(`${pid}|${id}`))
      if (person.adoptedParentIds.length === 0) delete person.adoptedParentIds
    }
  }

  // Keep only places actually referenced by at least one person in the pack.
  const usedPlaces = new Set()
  for (const person of Object.values(people)) {
    if (person.birthplace?.id) usedPlaces.add(person.birthplace.id)
    if (person.deathplace?.id) usedPlaces.add(person.deathplace.id)
  }
  const prunedPlaces = Object.fromEntries(Object.entries(places).filter(([id]) => usedPlaces.has(id)))

  return {
    schemaVersion: 1,
    source: 'Wikidata',
    license: 'CC0-1.0',
    builtAt: new Date().toISOString(),
    ...(basePack.realmFacts ? { realmFacts: basePack.realmFacts } : {}),
    realms,
    offices,
    houses,
    ...(Object.keys(prunedPlaces).length > 0 ? { places: prunedPlaces } : {}),
    people,
    tenures: validTenures,
    edges: validEdges,
  }
}

/** Coarse astronomical year interval covered by a Wikidata date precision. */
export function coarseDateBounds(date) {
  if (!date || typeof date.year !== 'number') return null
  const { year: y, precision } = date
  if (precision === 8) {
    if (y > 0) {
      const decade = Math.floor(y / 10) * 10
      return { min: decade, max: decade + 9 }
    }
    const bce = 1 - y
    const decade = Math.floor(bce / 10) * 10
    return { min: 1 - (decade + 9), max: Math.min(0, 1 - decade) }
  }
  if (precision === 7) {
    if (y > 0) {
      const century = Math.ceil(y / 100)
      return { min: (century - 1) * 100 + 1, max: century * 100 }
    }
    const century = Math.ceil((1 - y) / 100)
    return { min: 1 - century * 100, max: -((century - 1) * 100) || 0 }
  }
  return { min: y, max: y }
}

/** True when birth and death cannot overlap chronologically or exhibit a >200-year BCE/CE sign flip. */
export function isStrictImpossibleLife(born, died) {
  if (!born || !died) return false
  const b = coarseDateBounds(born)
  const d = coarseDateBounds(died)
  return d.max < b.min || d.min - b.max > 200
}

/**
 * Checks biological chronological plausibility of a non-adopted parent -> child pair.
 * Returns violation tags (empty when chronologically plausible):
 * - 'under13': parent under 13 at child's recorded birth year
 * - 'motherOver55': female parent over 55 at child's recorded birth year
 * - 'fatherOver85': male/unknown parent over 85 at child's recorded birth year
 * - 'afterMotherDeath': child born after female parent's recorded death year
 * - 'afterFatherDeath': child born >1 year after male/unknown parent's recorded death year
 */
export function parentChildChronologyViolations(parent, child) {
  if (!parent || !child) return []
  const violations = []
  if (parent.born && child.born) {
    const age = child.born.year - parent.born.year
    if (age < 13) violations.push('under13')
    if (parent.sex === 'f' && age > 55) violations.push('motherOver55')
    if (parent.sex !== 'f' && age > 85) violations.push('fatherOver85')
  }
  if (parent.died && child.born) {
    if (parent.sex === 'f' && child.born.year > parent.died.year) violations.push('afterMotherDeath')
    if (parent.sex !== 'f' && child.born.year > parent.died.year + 1) violations.push('afterFatherDeath')
  }
  return violations
}

function parseWikidataAuditTime(statement) {
  if (!statement?.time || !Number.isFinite(statement.precision) || statement.precision < 7) return null
  const match = String(statement.time).match(/^([+-]?)(\d+)-/u)
  if (!match) return null
  const rawY = (match[1] === '-' ? -1 : 1) * Number(match[2])
  // wbgetentities JSON encodes BCE without year 0 (-0063 = 63 BCE = astro -62) and carries `circa`.
  // Blazegraph SPARQL encodes precision >= 9 in ISO-8601 astro years (-0118 = 119 BCE) and precision 7/8 raw.
  const fromWb = 'circa' in statement
  const astroY = fromWb ? (rawY < 0 ? rawY + 1 : rawY) : (rawY < 0 && statement.precision < 9 ? rawY + 1 : rawY)
  return {
    year: astroY,
    precision: statement.precision,
    rank: statement.rank ?? 'normal',
    uncertain: Boolean(statement.earliest || statement.latest || (statement.circa?.length ?? 0) > 0),
  }
}

/**
 * Reconciles adoptive parentage and global biological parent-child chronological plausibility
 * across an entire lineage pack:
 * - Stage 0: Marks adoptive parent-of edges (`edge.adopted = true`, `person.adoptedParentIds`) and drops non-parental edges.
 * - Stage 1: Reconciles multi-statement / preferred-rank Wikidata P569/P570 dates and fixes strictly impossible lifespans.
 * - Stage 2: Prunes clearly bogus / reversed high-confidence biological parent-of edges (deprecated statements,
 *            severe duplicate same-sex contradictions, exact reversed generations, exact post-mortem births).
 * - Stage 3: Precision- and conflict-weighted clearing of remaining irreconcilable coarse/conflicting biological dates
 *            until zero biological parent-child chronology anomalies remain.
 */
export function reconcileLineagePack(basePack, { adoptiveParentChildEdges = new Set(), droppedParentChildEdges = new Set(), wikidataClaims = {} } = {}) {
  const adoptSet = adoptiveParentChildEdges instanceof Set ? adoptiveParentChildEdges : new Set(adoptiveParentChildEdges)
  const dropSet = droppedParentChildEdges instanceof Set ? droppedParentChildEdges : new Set(droppedParentChildEdges)

  // Deep-clone mutable people & edges.
  const people = {}
  for (const [id, person] of Object.entries(basePack.people ?? {})) {
    people[id] = {
      ...person,
      ...(person.born ? { born: { ...person.born } } : {}),
      ...(person.died ? { died: { ...person.died } } : {}),
    }
    delete people[id].adoptedParentIds
  }

  // Also absorb any adoptive P1039/P3831/P2868 markers present in wikidataClaims.
  for (const [qid, claim] of Object.entries(wikidataClaims)) {
    for (const st of [...(claim?.p22 ?? []), ...(claim?.p25 ?? [])]) {
      const qualifiers = [...(st.p1039 ?? []), ...(st.p3831 ?? []), ...(st.p2868 ?? [])]
      if (qualifiers.some((q) => ADOPTIVE_KINSHIP_QIDS.has(q))) adoptSet.add(`${st.id}|${qid}`)
      if ((st.p1039 ?? []).some((q) => NON_PARENTAL_KINSHIP_QIDS.has(q))) dropSet.add(`${st.id}|${qid}`)
    }
    for (const st of (claim?.p40 ?? [])) {
      const qualifiers = [...(st.p1039 ?? []), ...(st.p3831 ?? []), ...(st.p2868 ?? [])]
      if (qualifiers.some((q) => ADOPTIVE_KINSHIP_QIDS.has(q))) adoptSet.add(`${qid}|${st.id}`)
      if ((st.p1039 ?? []).some((q) => NON_PARENTAL_KINSHIP_QIDS.has(q))) dropSet.add(`${qid}|${st.id}`)
    }
  }

  const edges = []
  for (const edge of basePack.edges ?? []) {
    if (edge.kind === 'parent-of') {
      const key = `${edge.subject}|${edge.object}`
      if (dropSet.has(key)) continue
      const isAdopted = Boolean(edge.adopted || adoptSet.has(key))
      edges.push(isAdopted ? { ...edge, adopted: true } : { kind: edge.kind, subject: edge.subject, object: edge.object })
    } else {
      edges.push({ ...edge })
    }
  }

  const parentEdges = edges.filter((e) => e.kind === 'parent-of')
  const droppedMask = new WeakSet()

  const tenuresByPerson = new Map()
  for (const t of basePack.tenures ?? []) {
    if (!tenuresByPerson.has(t.person)) tenuresByPerson.set(t.person, [])
    tenuresByPerson.get(t.person).push(t)
  }

  const bioParentsOf = new Map()
  const bioChildrenOf = new Map()
  const rebuildBioAdj = () => {
    bioParentsOf.clear()
    bioChildrenOf.clear()
    for (const e of parentEdges) {
      if (e.adopted || droppedMask.has(e)) continue
      if (!bioParentsOf.has(e.object)) bioParentsOf.set(e.object, [])
      bioParentsOf.get(e.object).push(e.subject)
      if (!bioChildrenOf.has(e.subject)) bioChildrenOf.set(e.subject, [])
      bioChildrenOf.get(e.subject).push(e.object)
    }
  }
  rebuildBioAdj()

  // Measure baseline anomalies (after Stage 0 adoption tagging).
  const baseline = {
    adoptiveEdges: parentEdges.filter((e) => e.adopted).length,
    strictImpossibleLives: 0,
    bioViolatingEdges: 0,
    under13: 0,
    motherOver55: 0,
    fatherOver85: 0,
    afterMotherDeath: 0,
    afterFatherDeath: 0,
  }
  for (const p of Object.values(people)) {
    if (isStrictImpossibleLife(p.born, p.died)) baseline.strictImpossibleLives += 1
  }
  for (const e of parentEdges) {
    if (e.adopted) continue
    const v = parentChildChronologyViolations(people[e.subject], people[e.object])
    if (v.length > 0) {
      baseline.bioViolatingEdges += 1
      for (const tag of v) baseline[tag] += 1
    }
  }

  const personConflictScore = (id, born, died) => {
    const probe = { ...people[id], born, died }
    let score = 0
    if (isStrictImpossibleLife(born, died)) score += 10
    for (const t of (tenuresByPerson.get(id) ?? [])) {
      if (born && t.start && born.year > t.start.year) score += 4
      if (died && t.start && died.year < t.start.year - 1) score += 4
      if (died && t.end && died.year < t.end.year - 1) score += 3
    }
    for (const pid of (bioParentsOf.get(id) ?? [])) score += parentChildChronologyViolations(people[pid], probe).length * 2
    for (const cid of (bioChildrenOf.get(id) ?? [])) score += parentChildChronologyViolations(probe, people[cid]).length * 2
    return score
  }

  // Stage 1: Reconcile multi-statement / preferred-rank P569 & P570 from Wikidata claims.
  let reconciledBorn = 0
  let reconciledDied = 0
  let preferredUpgraded = 0
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = 0
    for (const [id, ent] of Object.entries(wikidataClaims)) {
      const p = people[id]
      if (!p) continue
      for (const [prop, field] of [['p569', 'born'], ['p570', 'died']]) {
        const candidates = (ent?.[prop] ?? []).map(parseWikidataAuditTime).filter(Boolean)
        if (candidates.length === 0) continue
        const curScore = personConflictScore(id, p.born, p.died)
        let best = null
        let bestScore = curScore
        for (const cand of candidates) {
          const cur = p[field]
          if (cur && cur.year === cand.year && cur.precision === cand.precision) continue
          const nextBorn = field === 'born' ? { year: cand.year, precision: cand.precision } : p.born
          const nextDied = field === 'died' ? { year: cand.year, precision: cand.precision } : p.died
          const s = personConflictScore(id, nextBorn, nextDied)
          if (s < bestScore) {
            bestScore = s
            best = cand
          } else if (s === bestScore && s === 0 && cand.rank === 'preferred' && (!cur || cand.precision > cur.precision)) {
            if (!best || cand.precision > best.precision) best = cand
          }
        }
        if (best) {
          p[field] = { year: best.year, precision: best.precision }
          if (curScore === 0) preferredUpgraded += 1
          else if (field === 'born') reconciledBorn += 1
          else reconciledDied += 1
          changed += 1
        }
      }
    }
    if (changed === 0) break
  }

  // Stage 1b: Resolve strictly impossible individual lifespans (born > died beyond precision bounds, or >200y sign flips).
  let fixedImpossibleLives = 0
  for (const [id, p] of Object.entries(people)) {
    if (!isStrictImpossibleLife(p.born, p.died)) continue
    const dropBornScore = personConflictScore(id, undefined, p.died)
    const dropDiedScore = personConflictScore(id, p.born, undefined)
    // A BCE/CE sign flip on ancient rulers typically leaves `born` in BCE and `died` accidentally positive CE.
    const likelySignFlipDied = p.born.year < -500 && p.died.year > 500
    if (likelySignFlipDied) {
      delete p.died
    } else if (p.born.precision < p.died.precision) {
      delete p.born
    } else if (p.died.precision < p.born.precision) {
      delete p.died
    } else if (dropBornScore <= dropDiedScore) {
      delete p.born
    } else {
      delete p.died
    }
    fixedImpossibleLives += 1
  }

  const hasUncertainDate = (id, prop) => {
    const ent = wikidataClaims[id]
    if (!ent) return false
    const field = prop === 'p569' ? people[id]?.born : people[id]?.died
    if (!field) return false
    return (ent[prop] ?? []).some((st) => {
      const parsed = parseWikidataAuditTime(st)
      return parsed && parsed.year === field.year && parsed.uncertain
    })
  }

  const fieldConflictCount = (id, field) => {
    const p = people[id]
    let count = 0
    if (field === 'born') {
      for (const pid of (bioParentsOf.get(id) ?? [])) {
        if (parentChildChronologyViolations(people[pid], p).length > 0) count += 1
      }
      for (const cid of (bioChildrenOf.get(id) ?? [])) {
        const v = parentChildChronologyViolations(p, people[cid])
        if (v.includes('under13') || v.includes('motherOver55') || v.includes('fatherOver85')) count += 1
      }
    } else {
      for (const cid of (bioChildrenOf.get(id) ?? [])) {
        const v = parentChildChronologyViolations(p, people[cid])
        if (v.includes('afterMotherDeath') || v.includes('afterFatherDeath')) count += 1
      }
    }
    return count
  }

  // Stage 2: Prune verified bogus / reversed high-confidence biological parent-of edges.
  const prunedBogusEdges = []
  for (const e of parentEdges) {
    if (e.adopted || droppedMask.has(e)) continue
    const par = people[e.subject]
    const chi = people[e.object]
    const v = parentChildChronologyViolations(par, chi)
    if (v.length === 0) continue

    const chiEnt = wikidataClaims[e.object]
    const parentProp = par.sex === 'f' ? 'p25' : 'p22'
    const stForEdge = (chiEnt?.[parentProp] ?? []).find((s) => s.id === e.subject)
    const isDeprecatedParent = stForEdge?.rank === 'deprecated'

    const sameSexPeers = (bioParentsOf.get(e.object) ?? []).filter((pid) => pid !== e.subject && par.sex && people[pid]?.sex === par.sex)
    const hasValidSameSexPeer = sameSexPeers.some((pid) => people[pid]?.born && chi.born && parentChildChronologyViolations(people[pid], chi).length === 0)
    const severeP9Duplicate = hasValidSameSexPeer && (
      (par.born?.precision >= 9 && chi.born?.precision >= 9 && (chi.born.year - par.born.year < 5 || chi.born.year - par.born.year > 95))
      || (par.died?.precision >= 9 && chi.born?.precision >= 9 && chi.born.year > par.died.year + 3)
    )

    const parBornV = fieldConflictCount(e.subject, 'born')
    const parDiedV = fieldConflictCount(e.subject, 'died')
    const chiBornV = fieldConflictCount(e.object, 'born')

    let reason = null
    if (isDeprecatedParent) {
      reason = 'deprecated-parent-statement'
    } else if (severeP9Duplicate) {
      reason = 'duplicate-same-sex-contradiction'
    } else {
      const reversedExact = par.born?.precision >= 10 && chi.born?.precision >= 10
        && chi.born.year < par.born.year
        && parBornV === 1 && chiBornV === 1
        && !hasUncertainDate(e.subject, 'p569') && !hasUncertainDate(e.object, 'p569')
      const bothFullExactUnder10 = par.born?.precision >= 10 && par.died?.precision >= 10
        && chi.born?.precision >= 10 && chi.died?.precision >= 10
        && chi.born.year - par.born.year < 10
        && parBornV === 1 && chiBornV === 1
        && !hasUncertainDate(e.subject, 'p569') && !hasUncertainDate(e.object, 'p569')
      const exactPostMortem = par.died?.precision >= 10 && chi.born?.precision >= 10
        && chi.born.year > par.died.year + 3
        && parDiedV === 1 && chiBornV === 1
        && ((par.born?.precision >= 9 && chi.died?.precision >= 10) || par.sex === 'f')
        && !hasUncertainDate(e.subject, 'p570') && !hasUncertainDate(e.object, 'p569')
      if (reversedExact) reason = 'exact-reversed-generation'
      else if (bothFullExactUnder10) reason = 'exact-full-lifespan-under10'
      else if (exactPostMortem) reason = 'exact-post-mortem'
    }

    if (reason) {
      droppedMask.add(e)
      prunedBogusEdges.push({ reason, subject: e.subject, object: e.object })
    }
  }
  rebuildBioAdj()

  // Stage 3: Fast incremental precision- & conflict-weighted clearing until 0 biological violations remain.
  const validCorroborations = (id, field) => {
    const p = people[id]
    let ok = 0
    if (field === 'born') {
      for (const pid of (bioParentsOf.get(id) ?? [])) {
        if (people[pid]?.born && p.born && parentChildChronologyViolations(people[pid], p).length === 0) ok += 1
      }
      for (const cid of (bioChildrenOf.get(id) ?? [])) {
        if (people[cid]?.born && p.born && parentChildChronologyViolations(p, people[cid]).length === 0) ok += 1
      }
      for (const t of (tenuresByPerson.get(id) ?? [])) {
        if (t.start && p.born && t.start.year >= p.born.year + 10 && t.start.year <= p.born.year + 95) ok += 2
      }
    } else {
      for (const cid of (bioChildrenOf.get(id) ?? [])) {
        if (people[cid]?.born && p.died && parentChildChronologyViolations(p, people[cid]).length === 0) ok += 1
      }
      for (const t of (tenuresByPerson.get(id) ?? [])) {
        if (t.end && p.died && Math.abs(p.died.year - t.end.year) <= 50 && p.died.year >= t.end.year - 1) ok += 2
      }
    }
    return ok
  }

  const clearPriority = (id, field) => {
    const p = people[id]
    const d = p?.[field]
    if (!d) return -1e9
    const conflicts = fieldConflictCount(id, field)
    if (conflicts === 0) return -1e9
    const precBonus = d.precision === 7 ? 1000 : d.precision === 8 ? 600 : d.precision === 9 ? 200 : d.precision === 10 ? 50 : 0
    const uncertainBonus = hasUncertainDate(id, field === 'born' ? 'p569' : 'p570') ? 80 : 0
    const corrob = validCorroborations(id, field)
    const rulerPenalty = (tenuresByPerson.get(id)?.length ?? 0) > 0 ? -60 : 0
    return precBonus + uncertainBonus + conflicts * 120 - corrob * 35 + rulerPenalty
  }

  // Track active violating edges incrementally so each iteration is fast O(violating) instead of O(94k).
  let activeViolating = parentEdges.filter((e) => !e.adopted && !droppedMask.has(e) && parentChildChronologyViolations(people[e.subject], people[e.object]).length > 0)
  let clearedBorn = 0
  let clearedDied = 0
  const clearedByPrecision = {}

  while (activeViolating.length > 0) {
    const candidates = new Set()
    for (const e of activeViolating) {
      const v = parentChildChronologyViolations(people[e.subject], people[e.object])
      if (v.includes('under13') || v.includes('motherOver55') || v.includes('fatherOver85')) {
        candidates.add(`${e.subject}|born`)
        candidates.add(`${e.object}|born`)
      }
      if (v.includes('afterMotherDeath') || v.includes('afterFatherDeath')) {
        candidates.add(`${e.subject}|died`)
        candidates.add(`${e.object}|born`)
      }
    }
    let bestKey = null
    let bestPri = -1e9
    for (const key of candidates) {
      const [id, field] = key.split('|')
      const pri = clearPriority(id, field)
      if (pri > bestPri || (pri === bestPri && key < bestKey)) {
        bestPri = pri
        bestKey = key
      }
    }
    if (!bestKey) break
    const [id, field] = bestKey.split('|')
    const old = people[id][field]
    const pKey = `${field}_p${old.precision}`
    clearedByPrecision[pKey] = (clearedByPrecision[pKey] ?? 0) + 1
    delete people[id][field]
    if (field === 'born') clearedBorn += 1
    else clearedDied += 1
    activeViolating = activeViolating.filter((e) => parentChildChronologyViolations(people[e.subject], people[e.object]).length > 0)
  }

  // Finalize edges and attach sorted `adoptedParentIds` on every adopted child record.
  const finalEdges = edges.filter((e) => !droppedMask.has(e))
  const adoptedParentsByChild = new Map()
  for (const e of finalEdges) {
    if (e.kind === 'parent-of' && e.adopted) {
      if (!adoptedParentsByChild.has(e.object)) adoptedParentsByChild.set(e.object, new Set())
      adoptedParentsByChild.get(e.object).add(e.subject)
    }
  }
  for (const [childId, parentSet] of adoptedParentsByChild) {
    if (people[childId]) people[childId].adoptedParentIds = [...parentSet].sort()
  }

  let remainingBioViolations = 0
  for (const e of finalEdges) {
    if (e.kind !== 'parent-of' || e.adopted) continue
    if (parentChildChronologyViolations(people[e.subject], people[e.object]).length > 0) remainingBioViolations += 1
  }
  let remainingImpossibleLives = 0
  for (const p of Object.values(people)) {
    if (isStrictImpossibleLife(p.born, p.died)) remainingImpossibleLives += 1
  }

  const nextPack = {
    ...basePack,
    builtAt: new Date().toISOString(),
    people,
    edges: finalEdges.sort((left, right) => `${left.kind}${left.subject}${left.object}`.localeCompare(`${right.kind}${right.subject}${right.object}`)),
  }

  return {
    pack: nextPack,
    report: {
      baseline,
      adoptiveEdgesMarked: finalEdges.filter((e) => e.kind === 'parent-of' && e.adopted).length,
      adoptedChildrenTagged: adoptedParentsByChild.size,
      reconciledBorn,
      reconciledDied,
      preferredUpgraded,
      fixedImpossibleLives,
      prunedBogusEdgesCount: prunedBogusEdges.length,
      prunedBogusEdges,
      clearedBorn,
      clearedDied,
      clearedByPrecision,
      remainingBioViolations,
      remainingImpossibleLives,
    },
  }
}

/** Builds one person record for the lineage pack, attaching optional birthplace (P19) and deathplace (P20) QID+label. */
export function buildPersonRecord(person, { houses = {}, places = {}, citizenOf = [] } = {}) {
  const placeRef = (qid) => {
    if (!qid) return null
    const known = places[qid]
    return known?.label ? { id: qid, label: known.label } : null
  }
  const birthplace = placeRef(person.birthplace ?? null)
  const deathplace = placeRef(person.deathplace ?? null)
  return {
    revision: person.revision,
    label: person.label,
    ...(person.sex === 'm' || person.sex === 'f' ? { sex: person.sex } : {}),
    ...(person.enwiki ? { enwiki: person.enwiki } : {}),
    ...(dateOf(person.born) ? { born: dateOf(person.born) } : {}),
    ...(dateOf(person.died) ? { died: dateOf(person.died) } : {}),
    ...(birthplace ? { birthplace } : {}),
    ...(deathplace ? { deathplace } : {}),
    ...((person.houses ?? []).some((house) => houses[house]) ? { houses: person.houses.filter((house) => houses[house]) } : {}),
    ...(citizenOf.length > 0 ? { citizenOf } : {}),
  }
}

function entityFor(json, id) {
  const direct = json.entities?.[id]
  if (direct && !('missing' in direct)) return direct
  for (const entity of Object.values(json.entities ?? {})) {
    if (entity && !('missing' in entity) && entity.redirects?.from === id) return entity
  }
  return null
}

function inBatches(ids, size) {
  const batches = []
  for (let index = 0; index < ids.length; index += size) batches.push(ids.slice(index, index + size))
  return batches
}

function parseCliArgs(argv) {
  const positional = []
  let enrich = false
  let cleanLabels = false
  let expand = false
  let cachePath = null
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--enrich') {
      enrich = true
    } else if (arg === '--clean-labels') {
      cleanLabels = true
    } else if (arg === '--expand') {
      expand = true
    } else if (arg === '--cache') {
      cachePath = argv[index + 1] ?? null
      index += 1
    } else {
      positional.push(arg)
    }
  }
  return { enrich, cleanLabels, expand, inputPath: positional[0], outputPath: positional[1], extraOutputPath: positional[2] ?? null, cachePath }
}

async function runPool(items, concurrency, fn) {
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await fn(items[index], index)
    }
  })
  await Promise.all(workers)
}

async function main() {
const { enrich, cleanLabels, expand, inputPath, outputPath, extraOutputPath, cachePath: explicitCachePath } = parseCliArgs(process.argv.slice(2))
if (!inputPath || !outputPath || (expand && !extraOutputPath)) {
  throw new Error('Usage: build-lineage-pack.mjs [--enrich|--clean-labels|--expand <realms.json> <base.json.gz> <out.json.gz>] <input> <output.json.gz> [--cache <cache.json>]')
}
const targetOutPath = expand ? extraOutputPath : outputPath
const cachePath = explicitCachePath ?? `${targetOutPath}.cache.json`
const cacheDir = resolve(cachePath, '..')
if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true })
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

async function getJson(url, init = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(25_000),
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...(init.headers ?? {}) },
    }).catch(() => null)
    if (response?.ok && (response.headers.get('content-type') ?? '').includes('json')) {
      const json = await response.json().catch(() => null)
      if (json && json?.error?.code !== 'maxlag') return json
    }
    if (attempt >= 8) throw new Error(`Wikidata failed (${response?.status}) for ${url.slice(0, 120)}`)
    const retryAfter = Number(response?.headers.get('retry-after'))
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(45_000, 3_000 * attempt))
  }
}

if (expand) {
  const QID_ONLY_RE = /^Q\d+$/u
  const EXPAND_DYNASTY_CLASSES = new Set(['Q164950', 'Q11876947', 'Q13417114', 'Q2061186', 'Q28171280', 'Q8432'])
  const SOVEREIGN_OFFICE_PREFIX_RE = /^(?:list of )?(?:high |great |grand |supreme )?(?:kings?|queens?|monarchs?|emperors?|empress(?:es)?|pharaohs?|sultans?|shahs?|shahanshahs?|caliphs?|khans?|khagans?|qaghans?|chanyus?|ilkhans?|tsars?|tsarinas?|princes?|princess(?:es)?|dukes?|archdukes?|grand dukes?|counts?|earls?|margraves?|marquess(?:es)?|landgraves?|doges?|shoguns?|huey tlatoani|tlatoani|sapa incas?|incas?|negus|mansa|oba|kabaka|lugals?|ensis?|mukarribs?|maharajas?|chhatrapatis?|nizams?|nawabs?|rajas?|rajahs?|amirs?|emirs?|imams?|presidents?|roman consuls?|suffetes?|shophets?|khedives?|deys?|beys?|rulers?|sovereigns?|head of state)\b/iu
  const SOVEREIGN_OFFICE_SUFFIX_RE = /\b(?:king|queen|monarch|emperor|empress|pharaoh|sultan|shah|shahanshah|caliph|khan|khagan|qaghan|chanyu|ilkhan|tsar|prince|duke|archduke|doge|shogun|tlatoani|inca|lugal|ensi|mukarrib|maharaja|chhatrapati|nizam|nawab|emir|imam|president|ruler|sovereign)s?$/iu
  const NON_SOVEREIGN_EXTRA_RE = /\b(?:counsel|ambassador|envoy|representative|delegate|speaker|judge|justice|general|admiral|colonel|captain|marshal|commander|cardinal|patriarch|abbot|abbess|rabbi|mufti|dean|provost|warden|sheriff|constable|treasurer|auditor|clerk|consul[-\s]general|proconsul|honorary|acting|consort|dowager|heir|crown prince|prince of wales|prince of asturias|dauphin|infante|princess royal|member of|assembly|parliament|senate|chamber|council|committee|federation|association|university|college|academy|company|corporation|party|club|society|church|diocese|archdiocese|voivodeship|province|department|county council|district)\b/iu
  const isSovereignOfficeLabel = (label) => (
    typeof label === 'string'
    && label.length > 0
    && !QID_ONLY_RE.test(label)
    && !SUBORDINATE_RE.test(label)
    && !NON_SOVEREIGN_EXTRA_RE.test(label)
    && (SOVEREIGN_OFFICE_PREFIX_RE.test(label) || SOVEREIGN_OFFICE_SUFFIX_RE.test(label))
  )

  const realmsData = JSON.parse(fs.readFileSync(inputPath, 'utf8'))
  const basePack = JSON.parse(gunzipSync(fs.readFileSync(outputPath)).toString('utf8'))
  const expCache = fs.existsSync(cachePath)
    ? JSON.parse(fs.readFileSync(cachePath, 'utf8'))
    : { sparql: {}, entities: {}, labels: {}, citizenship: {} }
  expCache.sparql ??= {}
  expCache.entities ??= {}
  expCache.labels ??= {}
  expCache.citizenship ??= {}
  const saveExpCache = () => {
    const tmp = `${cachePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(expCache))
    fs.renameSync(tmp, cachePath)
  }

  async function runSparql(query) {
    if (expCache.sparql[query]) return expCache.sparql[query]
    await sleep(900)
    const json = await getJson(SPARQL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' },
      body: new URLSearchParams({ query }).toString(),
    })
    const rows = (json.results?.bindings ?? []).map((row) => Object.fromEntries(
      Object.entries(row).map(([key, cell]) => [key, String(cell.value ?? '').replace('http://www.wikidata.org/entity/', '')]),
    ))
    expCache.sparql[query] = rows
    saveExpCache()
    return rows
  }

  async function loadEntities(ids) {
    const wanted = [...new Set(ids)].filter((id) => QID_ONLY_RE.test(id) && !(id in expCache.entities))
    const batches = inBatches(wanted, BATCH)
    let done = 0
    await runPool(batches, 2, async (batch) => {
      await sleep(250)
      const params = new URLSearchParams({
        action: 'wbgetentities',
        ids: batch.join('|'),
        props: 'info|claims|labels|sitelinks',
        languages: 'en|mul',
        sitefilter: 'enwiki',
        format: 'json',
        maxlag: '5',
      })
      const json = await getJson(`${API}?${params}`)
      if (!json.entities) throw new Error('Wikidata answered without entities.')
      for (const id of batch) {
        const entity = entityFor(json, id)
        expCache.entities[id] = entity?.claims ? digest(entity) : null
      }
      done += 1
      if (done % 25 === 0 || done === batches.length) {
        saveExpCache()
        console.log(`  entities: ${Math.min(done * BATCH, wanted.length)} / ${wanted.length}`)
      }
    })
    saveExpCache()
  }

  async function loadFallbackLabels(ids) {
    const unnamed = [...new Set(ids)].filter((id) => QID_ONLY_RE.test(id) && expCache.entities[id] && !isCleanLatinLabel(expCache.entities[id].label))
    const batches = inBatches(unnamed, BATCH)
    await runPool(batches, 2, async (batch) => {
      await sleep(250)
      const params = new URLSearchParams({
        action: 'wbgetentities',
        ids: batch.join('|'),
        props: 'labels|sitelinks',
        sitefilter: 'enwiki',
        format: 'json',
        maxlag: '5',
      })
      const key = params.toString()
      if (!expCache.labels[key]) {
        const json = await getJson(`${API}?${params}`)
        if (!json.entities) throw new Error('Wikidata answered without entities.')
        expCache.labels[key] = Object.fromEntries(batch.map((id) => {
          const entity = entityFor(json, id)
          return [id, pickLabel(entity?.labels, entity?.sitelinks)]
        }))
        saveExpCache()
      }
      for (const [id, label] of Object.entries(expCache.labels[key])) {
        if (label && expCache.entities[id]) expCache.entities[id].label = label
      }
    })
  }

  const yearNum = (value) => {
    const match = /^([+-]\d+)/u.exec(String(value?.time ?? ''))
    return match ? Number(match[1]) : null
  }
  const astroYear = (value) => {
    const y = yearNum(value)
    return y === null ? null : (y < 0 ? y + 1 : y)
  }
  const sparqlTimeToWd = (value, precision) => {
    if (!value) return null
    const prec = Number(precision)
    if (!Number.isFinite(prec) || prec < 7) return null
    const before = String(value).match(/^-(\d+)(.*)$/u)
    return {
      time: before ? `-${String(Number(before[1]) + 1).padStart(before[1].length, '0')}${before[2]}` : `+${value}`,
      precision: prec,
    }
  }

  // 1. Expand realms table with all polities, ruling/Egyptian dynasties, and ancient civilizations from wikidata-realms.
  const mergedRealms = { ...(basePack.realms ?? {}) }
  const targetEntities = Object.values(realmsData.entities ?? {}).filter((entity) => (
    entity
    && QID_ONLY_RE.test(entity.id)
    && !entity.missing
    && !entity.isHuman
    && (entity.isPolity || (entity.instanceOf ?? []).some((cls) => EXPAND_DYNASTY_CLASSES.has(cls)))
  ))
  const targetEntityById = new Map(targetEntities.map((e) => [e.id, e]))
  const newRealmIds = []
  for (const entity of targetEntities) {
    const starts = (entity.inception ?? []).map(astroYear).filter((y) => y !== null)
    const reviewedStart = REVIEWED_REALM_STARTS.get(entity.id)
    if (reviewedStart !== undefined) starts.push(reviewedStart)
    const ends = (entity.dissolved ?? []).map(astroYear).filter((y) => y !== null)
    if (!mergedRealms[entity.id]) {
      newRealmIds.push(entity.id)
      mergedRealms[entity.id] = {
        label: entity.label,
        ...(entity.aliases?.length ? { names: entity.aliases } : {}),
        ...(starts.length ? { start: Math.min(...starts) } : {}),
        ...(ends.length ? { end: Math.max(...ends) } : {}),
      }
    }
  }
  console.log(`Realms: ${Object.keys(basePack.realms).length} -> ${Object.keys(mergedRealms).length} (+${newRealmIds.length} newly indexed polities/dynasties)`)

  // 2. Generic Global Sovereign Office & Ruler Discovery (Rules G1, G2, G3, G4 — zero hard-coded regional ruler lists).
  const officeRealms = new Map()
  const realmsWithBaseOffice = new Set()
  const joinOffice = (office, realm, how) => {
    if (!QID_ONLY_RE.test(office) || !QID_ONLY_RE.test(realm)) return
    if (!officeRealms.has(office)) officeRealms.set(office, new Map())
    const cur = officeRealms.get(office).get(realm)
    // Preserve rank-0 relations over rank-1 'applies-to-jurisdiction'.
    if (!cur || (cur === 'applies-to-jurisdiction' && how !== 'applies-to-jurisdiction')) {
      officeRealms.get(office).set(realm, how)
    }
  }
  for (const [oid, off] of Object.entries(basePack.offices ?? {})) {
    for (const [rid, how] of Object.entries(off.realms ?? {})) {
      joinOffice(oid, rid, how)
      if (!SUBORDINATE_RE.test(off.label ?? '')) realmsWithBaseOffice.add(rid)
    }
  }
  const reviewedOfficeIds = new Set()
  for (const [office, realm] of REVIEWED_OFFICE_REALMS) {
    joinOffice(office, realm, 'reviewed')
    reviewedOfficeIds.add(office)
    realmsWithBaseOffice.add(realm)
  }

  const valsOf = (ids) => ids.map((id) => `wd:${id}`).join(' ')
  const allTargetIds = targetEntities.map((e) => e.id).sort()
  const realmsMissingBase = allTargetIds.filter((id) => !realmsWithBaseOffice.has(id))
  console.log(`Target realms without base sovereign office: ${realmsMissingBase.length} / ${allTargetIds.length}`)

  // Rule G1a: P1906 (office held by head of state) on newly added realms.
  for (const batch of inBatches(newRealmIds.sort(), 300)) {
    for (const row of await runSparql(`SELECT DISTINCT ?realm ?office WHERE { VALUES ?realm { ${valsOf(batch)} } ?realm wdt:P1906 ?office }`)) {
      joinOffice(row.office, row.realm, 'office-of-head-of-state')
    }
  }
  // Rule G1b: P1001 / P17 / P1269 sovereign offices on all target realms missing a base office.
  const g1Batches = inBatches(realmsMissingBase, 300)
  for (let i = 0; i < g1Batches.length; i += 1) {
    const batch = g1Batches[i]
    const qG1 = `SELECT DISTINCT ?realm ?office ?label WHERE { VALUES ?realm { ${valsOf(batch)} } ?office (wdt:P1001|wdt:P17|wdt:P1269) ?realm . FILTER EXISTS { [] wdt:P39 ?office } OPTIONAL { ?office rdfs:label ?label . FILTER(LANG(?label) = "en") } }`
    const rows = await runSparql(qG1)
    let kept = 0
    for (const row of rows) {
      if (GENERIC_OFFICES.has(row.office)) continue
      if (row.label && !isSovereignOfficeLabel(row.label)) continue
      joinOffice(row.office, row.realm, 'office-of-head-of-state')
      kept += 1
    }
    console.log(`  G1 (P1001/P17/P1269) batch ${i + 1}/${g1Batches.length}: +${kept} sovereign links (from ${rows.length})`)
  }

  // Rule G2: Direct P35 (head of state) statements on all target polities/dynasties.
  const directRealmTenures = []
  const g2Batches = inBatches(allTargetIds, 350)
  let p35Count = 0
  for (let i = 0; i < g2Batches.length; i += 1) {
    const batch = g2Batches[i]
    const qG2 = `SELECT ?realm ?person ?start ?startPrec ?end ?endPrec ?replaces ?replacedBy WHERE { VALUES ?realm { ${valsOf(batch)} } ?realm p:P35 ?st . ?st ps:P35 ?person . FILTER(isIRI(?person)) OPTIONAL { ?st pqv:P580 [ wikibase:timeValue ?start ; wikibase:timePrecision ?startPrec ] } OPTIONAL { ?st pqv:P582 [ wikibase:timeValue ?end ; wikibase:timePrecision ?endPrec ] } OPTIONAL { ?st pq:P1365 ?replaces . FILTER(isIRI(?replaces)) } OPTIONAL { ?st pq:P1366 ?replacedBy . FILTER(isIRI(?replacedBy)) } }`
    const rows = await runSparql(qG2)
    for (const row of rows) {
      if (!QID_ONLY_RE.test(row.realm) || !QID_ONLY_RE.test(row.person)) continue
      directRealmTenures.push({
        realm: row.realm,
        person: row.person,
        start: sparqlTimeToWd(row.start, row.startPrec),
        end: sparqlTimeToWd(row.end, row.endPrec),
        replaces: QID_ONLY_RE.test(row.replaces) ? row.replaces : null,
        replacedBy: QID_ONLY_RE.test(row.replacedBy) ? row.replacedBy : null,
      })
      p35Count += 1
    }
  }
  console.log(`  G2 (direct P35 head of state): ${p35Count} statements across polities`)

  // Rule G3: Qualified generic sovereign titles (?person p:P39 [ ps:P39 ?generic ; (pq:P642|pq:P1001|pq:P17) ?realm ]).
  const QUALIFIED_SOVEREIGN_GENERICS = ['Q116', 'Q12097', 'Q16511993', 'Q39018', 'Q37110', 'Q43292', 'Q187878', 'Q181888', 'Q184299', 'Q1097498', 'Q48352', 'Q30461', 'Q166382', 'Q2747456', 'Q193391', 'Q732717']
  const g3Batches = inBatches(realmsMissingBase, 350)
  let g3Count = 0
  for (let i = 0; i < g3Batches.length; i += 1) {
    const batch = g3Batches[i]
    const qG3 = `SELECT ?realm ?person ?start ?startPrec ?end ?endPrec ?replaces ?replacedBy WHERE { VALUES ?realm { ${valsOf(batch)} } VALUES ?generic { ${valsOf(QUALIFIED_SOVEREIGN_GENERICS)} } ?person p:P39 ?st . ?st ps:P39 ?generic ; (pq:P642|pq:P1001|pq:P17) ?realm . OPTIONAL { ?st pqv:P580 [ wikibase:timeValue ?start ; wikibase:timePrecision ?startPrec ] } OPTIONAL { ?st pqv:P582 [ wikibase:timeValue ?end ; wikibase:timePrecision ?endPrec ] } OPTIONAL { ?st pq:P1365 ?replaces . FILTER(isIRI(?replaces)) } OPTIONAL { ?st pq:P1366 ?replacedBy . FILTER(isIRI(?replacedBy)) } }`
    const rows = await runSparql(qG3)
    for (const row of rows) {
      if (!QID_ONLY_RE.test(row.realm) || !QID_ONLY_RE.test(row.person)) continue
      directRealmTenures.push({
        realm: row.realm,
        person: row.person,
        start: sparqlTimeToWd(row.start, row.startPrec),
        end: sparqlTimeToWd(row.end, row.endPrec),
        replaces: QID_ONLY_RE.test(row.replaces) ? row.replaces : null,
        replacedBy: QID_ONLY_RE.test(row.replacedBy) ? row.replacedBy : null,
      })
      g3Count += 1
    }
  }
  console.log(`  G3 (qualified generic sovereign P39): ${g3Count} statements`)

  // Rule G3b: Single-polity citizens holding a dated generic sovereign monarch/ruler P39 (e.g. Mansa Musa on Mali Empire Q184536).
  let g3bCount = 0
  for (let i = 0; i < g3Batches.length; i += 1) {
    const batch = g3Batches[i]
    const qG3b = `SELECT ?realm ?person ?start ?startPrec ?end ?endPrec ?replaces ?replacedBy WHERE { VALUES ?realm { ${valsOf(batch)} } ?person wdt:P27 ?realm ; p:P39 ?st . ?st ps:P39 ?generic ; pqv:P580 [ wikibase:timeValue ?start ; wikibase:timePrecision ?startPrec ] . FILTER(?generic IN (wd:Q116, wd:Q12097, wd:Q187878, wd:Q181888, wd:Q184299, wd:Q1097498)) OPTIONAL { ?st pqv:P582 [ wikibase:timeValue ?end ; wikibase:timePrecision ?endPrec ] } OPTIONAL { ?st pq:P1365 ?replaces . FILTER(isIRI(?replaces)) } OPTIONAL { ?st pq:P1366 ?replacedBy . FILTER(isIRI(?replacedBy)) } }`
    const rows = await runSparql(qG3b)
    for (const row of rows) {
      if (!QID_ONLY_RE.test(row.realm) || !QID_ONLY_RE.test(row.person)) continue
      directRealmTenures.push({
        realm: row.realm,
        person: row.person,
        singlePolityCitizenOnly: true,
        start: sparqlTimeToWd(row.start, row.startPrec),
        end: sparqlTimeToWd(row.end, row.endPrec),
        replaces: QID_ONLY_RE.test(row.replaces) ? row.replaces : null,
        replacedBy: QID_ONLY_RE.test(row.replacedBy) ? row.replacedBy : null,
      })
      g3bCount += 1
    }
    console.log(`  G3b batch ${i + 1}/${g3Batches.length}: +${rows.length}`)
  }
  console.log(`  G3b (single-polity citizen dated sovereign P39): ${g3bCount} candidate statements`)

  // Rule G4: Empirical sovereign office discovery via citizens (P27), dynasty members (P53), and P35 heads of state.
  const g4Candidates = []
  const g4Batches = inBatches(realmsMissingBase, 250)
  for (let i = 0; i < g4Batches.length; i += 1) {
    const batch = g4Batches[i]
    const qG4 = `SELECT ?realm ?office ?label (COUNT(DISTINCT ?person) AS ?holders) WHERE { VALUES ?realm { ${valsOf(batch)} } { ?person wdt:P27 ?realm } UNION { ?person wdt:P53 ?realm } UNION { ?realm wdt:P35 ?person } ?person wdt:P39 ?office . ?office rdfs:label ?label . FILTER(LANG(?label) = "en") } GROUP BY ?realm ?office ?label`
    const rows = await runSparql(qG4)
    for (const row of rows) {
      if (!QID_ONLY_RE.test(row.realm) || !QID_ONLY_RE.test(row.office) || GENERIC_OFFICES.has(row.office)) continue
      if (!isSovereignOfficeLabel(row.label)) continue
      g4Candidates.push({ realm: row.realm, office: row.office, label: row.label, holders: Number(row.holders) || 1 })
    }
    console.log(`  G4 (citizen/dynasty/P35 sovereign office) batch ${i + 1}/${g4Batches.length}: ${g4Candidates.length} cumulative candidates`)
  }

  for (const office of GENERIC_OFFICES) officeRealms.delete(office)
  for (const [office, same] of SAME_OFFICE) {
    for (const [realm, how] of officeRealms.get(office) ?? []) joinOffice(same, realm, how)
  }

  const allCandidateOffices = [...new Set([
    ...[...officeRealms.keys()].filter((oid) => !(oid in (basePack.offices ?? {})) && !SAME_OFFICE.has(oid)),
    ...g4Candidates.map((c) => c.office).filter((oid) => !SAME_OFFICE.has(oid)),
  ])].sort()
  console.log(`Loading ${allCandidateOffices.length} candidate office items...`)
  await loadEntities(allCandidateOffices)
  await loadFallbackLabels(allCandidateOffices)

  // Validate G4 office->realm links structurally before loading holders, then confirm temporal overlap after loading holders.
  const STOP_STEMS = new Set(['kingdom', 'empire', 'dynasty', 'republic', 'principality', 'duchy', 'county', 'sultanate', 'caliphate', 'khanate', 'emirate', 'state', 'states', 'united', 'ancient', 'early', 'middle', 'late', 'first', 'second', 'third', 'fourth', 'fifth', 'north', 'south', 'east', 'west', 'northern', 'southern', 'eastern', 'western', 'upper', 'lower', 'great', 'grand', 'house', 'monarch', 'king', 'queen', 'emperor', 'empress', 'sultan', 'prince', 'princess', 'duke', 'archduke', 'count', 'earl', 'margrave', 'marquess', 'landgrave', 'president', 'ruler', 'sovereign', 'head', 'pharaoh', 'shah', 'shahanshah', 'caliph', 'khan', 'khagan', 'qaghan', 'chanyu', 'ilkhan', 'tsar', 'tsarina', 'doge', 'shogun', 'tlatoani', 'inca', 'maharaja', 'chhatrapati', 'nizam', 'nawab', 'raja', 'rajah', 'emir', 'amir', 'imam', 'consul', 'lugal', 'ensi', 'mukarrib', 'negus', 'mansa', 'khedive'])
  const stemTokens = (text) => String(text ?? '')
    .normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((w) => w.length >= 4 && !STOP_STEMS.has(w))
    .map((w) => w.replace(/(?:ian|an|ese|ish|ic|ids|s)$/u, ''))
    .filter((w) => w.length >= 3)

  const isBareGenericTitle = (offEnt, label) => {
    const jurisdictions = offEnt?.jurisdictions ?? []
    return jurisdictions.length === 0 && stemTokens(label).length === 0
  }

  const pendingG4Pairs = []
  const g4OfficeIds = new Set()
  for (const cand of g4Candidates) {
    const mappedOffice = SAME_OFFICE.get(cand.office) ?? cand.office
    const offEnt = expCache.entities[mappedOffice]
    const label = offEnt?.label ?? basePack.offices?.[mappedOffice]?.label ?? cand.label
    if ((offEnt && (offEnt.human || offEnt.point)) || !isSovereignOfficeLabel(label)) continue
    if (isBareGenericTitle(offEnt, label)) continue
    const realmEnt = targetEntityById.get(cand.realm)
    if (!realmEnt) continue
    const rStems = new Set([realmEnt.label, ...(realmEnt.aliases ?? [])].flatMap(stemTokens))
    const oStems = new Set(stemTokens(label))
    const caps = new Set(realmEnt.capitals ?? [])
    const neighbours = new Set([
      ...(realmEnt.replaces ?? []), ...(realmEnt.replacedBy ?? []),
      ...(realmEnt.follows ?? []), ...(realmEnt.followedBy ?? []),
      ...(realmEnt.linkedPolities ?? []),
    ])
    const jurisdictions = offEnt?.jurisdictions ?? []
    const stemOverlap = [...oStems].some((s) => rStems.has(s))
      || jurisdictions.some((jid) => {
        const jEnt = realmsData.entities?.[jid]
        return jEnt && [jEnt.label, ...(jEnt.aliases ?? [])].flatMap(stemTokens).some((s) => rStems.has(s))
      })
    const directMatch = jurisdictions.some((jid) => jid === cand.realm || caps.has(jid) || neighbours.has(jid))
      || stemOverlap
    const isEgyptianDynasty = (realmEnt.instanceOf ?? []).includes('Q11876947')
    if (directMatch || ((realmEnt.isPolity || isEgyptianDynasty) && cand.holders >= 3)) {
      pendingG4Pairs.push({ office: mappedOffice, realm: cand.realm, directMatch, isPolityOrEgDyn: Boolean(realmEnt.isPolity || isEgyptianDynasty) })
      if (!(mappedOffice in (basePack.offices ?? {}))) g4OfficeIds.add(mappedOffice)
    }
  }

  const newOffices = [...new Set([
    ...[...officeRealms.keys()].filter((oid) => !(oid in (basePack.offices ?? {})) && !SAME_OFFICE.has(oid)),
    ...g4OfficeIds,
  ])].filter((oid) => {
    const ent = expCache.entities[oid]
    const label = ent?.label ?? ''
    if (!ent || ent.human || ent.point || !label || QID_ONLY_RE.test(label)) return false
    if (reviewedOfficeIds.has(oid)) return true
    if (isBareGenericTitle(ent, label)) return false
    return isSovereignOfficeLabel(label)
  }).sort()
  console.log(`Candidate sovereign new offices to fetch holders for: ${newOffices.length}`)

  // 3. Fetch P39 & P97 holders for newOffices + all direct G2/G3 people (for Roman consul Q40779, scope SPARQL to Republic era <= 0).
  const MAX_HOLDERS_PER_OFFICE = 750
  const holderIds = new Set(directRealmTenures.map((t) => t.person))
  for (const t of directRealmTenures) {
    if (t.replaces) holderIds.add(t.replaces)
    if (t.replacedBy) holderIds.add(t.replacedBy)
  }
  const titlesHeld = []
  const droppedMassOffices = new Set()
  const regularNewOffices = newOffices.filter((id) => id !== 'Q40779')
  for (const batch of inBatches(regularNewOffices, OFFICE_BATCH)) {
    const byOff = new Map()
    for (const row of await runSparql(`SELECT DISTINCT ?office ?person WHERE { VALUES ?office { ${valsOf(batch)} } ?person p:P39/ps:P39 ?office }`)) {
      if (!QID_ONLY_RE.test(row.office) || !QID_ONLY_RE.test(row.person)) continue
      if (!byOff.has(row.office)) byOff.set(row.office, [])
      byOff.get(row.office).push(row.person)
    }
    for (const [oid, peopleList] of byOff.entries()) {
      if (peopleList.length > MAX_HOLDERS_PER_OFFICE && !reviewedOfficeIds.has(oid)) {
        droppedMassOffices.add(oid)
        officeRealms.delete(oid)
        console.log(`  dropped non-sovereign mass office ${oid} (${expCache.entities[oid]?.label}): ${peopleList.length} holders`)
        continue
      }
      for (const pid of peopleList) holderIds.add(pid)
    }
    const keptBatch = batch.filter((oid) => !droppedMassOffices.has(oid))
    if (keptBatch.length > 0) {
      const q97 = `SELECT ?person ?office ?start ?startPrecision ?end ?endPrecision WHERE { VALUES ?office { ${valsOf(keptBatch)} } ?person p:P97 ?statement . ?statement ps:P97 ?office . OPTIONAL { ?statement pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision } OPTIONAL { ?statement pqv:P582 ?endValue . ?endValue wikibase:timeValue ?end ; wikibase:timePrecision ?endPrecision } }`
      for (const row of await runSparql(q97)) {
        if (!QID_ONLY_RE.test(row.person) || !QID_ONLY_RE.test(row.office) || droppedMassOffices.has(row.office)) continue
        holderIds.add(row.person)
        titlesHeld.push({ person: row.person, office: row.office, start: sparqlTimeToWd(row.start, row.startPrecision), end: sparqlTimeToWd(row.end, row.endPrecision), replaces: null, replacedBy: null })
      }
    }
  }
  if (newOffices.includes('Q40779')) {
    const qConsul = `SELECT DISTINCT ?person WHERE { ?person p:P39 ?st . ?st ps:P39 wd:Q40779 ; pq:P580 ?t . FILTER(YEAR(?t) <= 0) }`
    for (const row of await runSparql(qConsul)) {
      if (QID_ONLY_RE.test(row.person)) holderIds.add(row.person)
    }
  }
  console.log(`Total sovereign office/direct holders discovered: ${holderIds.size}`)

  // 4. Fetch holder entities + 2 steps of family for anyone not already in basePack.people.
  await loadEntities([...holderIds])
  const included = new Set(holderIds)
  let frontier = [...holderIds]
  for (let step = 1; step <= FAMILY_STEPS; step += 1) {
    const next = new Set()
    for (const id of frontier) {
      const person = expCache.entities[id]
      if (!person) continue
      const kin = step === 1
        ? [...person.fathers, ...person.mothers, ...person.children, ...person.spouses.map((s) => s.id)]
        : [...person.fathers, ...person.mothers]
      for (const rel of kin) {
        if (QID_ONLY_RE.test(rel) && !included.has(rel) && !(rel in (basePack.people ?? {}))) next.add(rel)
      }
    }
    await loadEntities([...next])
    for (const id of next) included.add(id)
    frontier = [...next]
    console.log(`  family step ${step}: +${next.size} people`)
  }

  await loadFallbackLabels([...included])
  const namedNew = [...included].filter((id) => expCache.entities[id]?.label && (expCache.entities[id].human || holderIds.has(id)))
  const houseIds = [...new Set(namedNew.flatMap((id) => expCache.entities[id].houses ?? []))].filter((id) => !(id in (basePack.houses ?? {})))
  const placeIds = [...new Set(namedNew.flatMap((id) => [expCache.entities[id].birthplace, expCache.entities[id].deathplace]).filter(Boolean))].filter((id) => !(id in (basePack.places ?? {})))
  await loadEntities([...houseIds, ...placeIds])
  await loadFallbackLabels([...houseIds, ...placeIds])
  saveExpCache()

  // 5. Merge houses, places, people, offices, tenures, and edges into basePack.
  const mergedHouses = { ...(basePack.houses ?? {}) }
  for (const id of houseIds) {
    const h = expCache.entities[id]
    if (h?.label) mergedHouses[id] = { label: h.label, revision: h.revision }
  }
  const mergedPlaces = { ...(basePack.places ?? {}) }
  for (const id of placeIds) {
    const pl = expCache.entities[id]
    if (pl?.label) {
      mergedPlaces[id] = {
        label: pl.label,
        revision: pl.revision,
        ...(pl.point ? { point: pl.point } : {}),
      }
    }
  }
  const mergedPeople = { ...(basePack.people ?? {}) }
  for (const id of namedNew) {
    const person = expCache.entities[id]
    const rawCit = [...(person.citizenship ?? []), ...(expCache.citizenship[id] ?? [])]
    const cit = [...new Set([...(mergedPeople[id]?.citizenOf ?? []), ...rawCit.filter((r) => mergedRealms[r])])]
    const built = buildPersonRecord(person, { houses: mergedHouses, places: mergedPlaces, citizenOf: cit })
    mergedPeople[id] = mergedPeople[id] ? { ...mergedPeople[id], ...built, ...(cit.length ? { citizenOf: cit } : {}) } : built
  }

  const allPeopleSet = new Set(Object.keys(mergedPeople))
  const mergedEdges = [...(basePack.edges ?? [])]
  const seenEdgeKeys = new Set(mergedEdges.map((e) => `${e.kind}|${e.subject}|${e.object}`))
  const addMergedEdge = (kind, subject, object, extra = {}) => {
    if (!allPeopleSet.has(subject) || !allPeopleSet.has(object) || subject === object) return
    const key = `${kind}|${subject}|${object}`
    if (seenEdgeKeys.has(key)) return
    seenEdgeKeys.add(key)
    mergedEdges.push({ kind, subject, object, ...extra })
  }

  const STRICT_NON_SOVEREIGN_RE = /\b(?:supreme court|court of appeal|constitutional court|tribunal|bishops'?\s+conference|city president|congress of new caledonia|iron-cap|young protector)\b/iu
  const acceptedOfficeSet = new Set([
    ...Object.keys(basePack.offices ?? {}),
    ...newOffices.filter((oid) => !droppedMassOffices.has(oid) && !STRICT_NON_SOVEREIGN_RE.test(expCache.entities[oid]?.label ?? '')),
  ])
  const titlesByPerson = Map.groupBy(titlesHeld, (t) => t.person)
  const mergedTenures = [...(basePack.tenures ?? [])]
  const seenTenureKeys = new Set(mergedTenures.map((t) => `${t.person}|${t.office}|${t.start?.year ?? ''}|${t.end?.year ?? ''}`))

  for (const id of namedNew) {
    const person = expCache.entities[id]
    for (const parent of [...person.fathers, ...person.mothers]) addMergedEdge('parent-of', parent, id)
    for (const child of person.children) {
      const own = expCache.entities[child]
      if (!(own?.fathers.length > 0 && own?.mothers.length > 0) || [...own.fathers, ...own.mothers].includes(id)) {
        addMergedEdge('parent-of', id, child)
      }
    }
    for (const spouse of person.spouses) {
      const [left, right] = [id, spouse.id].sort()
      const when = { ...(dateOf(spouse.start) ? { start: dateOf(spouse.start) } : {}), ...(dateOf(spouse.end) ? { end: dateOf(spouse.end) } : {}) }
      addMergedEdge('partner-of', left, right, when)
    }
    for (const position of [...person.positions, ...(titlesByPerson.get(id) ?? [])]) {
      const mapped = SAME_OFFICE.get(position.office) ?? position.office
      if (!acceptedOfficeSet.has(mapped)) continue
      const start = dateOf(position.start)
      const end = start && dateOf(position.end)?.year < start.year ? null : dateOf(position.end)
      if (mapped === 'Q40779' && (!start || start.year > -26)) continue
      const key = `${id}|${mapped}|${start?.year ?? ''}|${end?.year ?? ''}`
      if (seenTenureKeys.has(key)) continue
      seenTenureKeys.add(key)
      mergedTenures.push({
        person: id,
        office: mapped,
        ...(mapped !== position.office ? { heldAs: position.office } : {}),
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(position.replaces && allPeopleSet.has(position.replaces) ? { replaces: position.replaces } : {}),
        ...(position.replacedBy && allPeopleSet.has(position.replacedBy) ? { replacedBy: position.replacedBy } : {}),
      })
      if (position.replaces) addMergedEdge('succeeds', id, position.replaces, { office: mapped })
      if (position.replacedBy) addMergedEdge('succeeds', position.replacedBy, id, { office: mapped })
    }
  }

  // Confirm G4 pairs strictly by counting distinct dated holders whose tenures fall inside the realm's lifespan
  // (excluding boundary-only touch tStart === realm.end so successor-regime offices never leak backward).
  const tenuresByOffice = Map.groupBy(mergedTenures, (t) => t.office)
  let g4Accepted = 0
  for (const pair of pendingG4Pairs) {
    if (!acceptedOfficeSet.has(pair.office)) continue
    const realmRec = mergedRealms[pair.realm]
    if (!realmRec) continue
    const rStart = realmRec.start ?? Number.NEGATIVE_INFINITY
    const rEnd = realmRec.end ?? Number.POSITIVE_INFINITY
    const interiorEnd = Number.isFinite(rEnd) && Number.isFinite(rStart) && rEnd > rStart ? rEnd - 1 : rEnd
    const distinctInteriorHolders = new Set()
    for (const t of tenuresByOffice.get(pair.office) ?? []) {
      const ts = t.start?.year ?? t.end?.year ?? null
      const te = t.end?.year ?? ts
      if (ts === null) continue
      if (ts <= interiorEnd && te >= rStart - 20) distinctInteriorHolders.add(t.person)
    }
    if ((pair.directMatch && distinctInteriorHolders.size >= 1) || (pair.isPolityOrEgDyn && distinctInteriorHolders.size >= 3)) {
      joinOffice(pair.office, pair.realm, pair.directMatch ? 'office-of-head-of-state' : 'applies-to-jurisdiction')
      g4Accepted += 1
    }
  }
  // Demote multi-realm shared civilizational umbrella offices (>= 4 realms, e.g. Pharaoh, Emperor of China)
  // to 'applies-to-jurisdiction' (rank 1) so any dedicated realm-specific monarch office (rank 0, e.g. King of Kush) outranks them.
  for (const [oid, joins] of officeRealms.entries()) {
    if (oid in (basePack.offices ?? {}) || reviewedOfficeIds.has(oid)) continue
    if (joins.size >= 4) {
      for (const rid of joins.keys()) joins.set(rid, 'applies-to-jurisdiction')
    }
  }
  console.log(`  G4 temporally confirmed office->realm links: +${g4Accepted}`)

  // Prune sub-national/institutional "President of <X>" P17 matches whose P1001 jurisdiction is neither the realm
  // nor its capitals/neighbours and whose label shares zero stems with the realm (e.g. "president of Katowice" on Poland).
  for (const [oid, joins] of officeRealms.entries()) {
    if ((oid in (basePack.offices ?? {})) || reviewedOfficeIds.has(oid)) continue
    const offEnt = expCache.entities[oid]
    const label = offEnt?.label ?? ''
    if (!/^(?:list of )?presidents?\b/iu.test(label)) continue
    const jurisdictions = offEnt?.jurisdictions ?? []
    const oStems = new Set(stemTokens(label))
    for (const rid of [...joins.keys()]) {
      const realmEnt = targetEntityById.get(rid)
      if (!realmEnt) continue
      const rStems = new Set([realmEnt.label, ...(realmEnt.aliases ?? [])].flatMap(stemTokens))
      const stemMatch = [...oStems].some((s) => rStems.has(s))
      const allowedJurisdictions = new Set([
        rid,
        ...(realmEnt.capitals ?? []),
        ...(realmEnt.replaces ?? []),
        ...(realmEnt.replacedBy ?? []),
        ...(realmEnt.linkedPolities ?? []),
      ])
      const jurisdictionMatch = jurisdictions.length === 0 || jurisdictions.some((jid) => allowedJurisdictions.has(jid))
      if (!stemMatch && !jurisdictionMatch) joins.delete(rid)
    }
    if (joins.size === 0) {
      officeRealms.delete(oid)
      acceptedOfficeSet.delete(oid)
    }
  }

  // Attach direct G2 (P35) & G3 (qualified generic sovereign P39) tenures: merge into the realm's primary
  // sovereign office only when the person does not already hold an office of this realm and the realm does not
  // already have reviewed dated P39 sovereign office(s) (preventing multi-office constitutional regimes like
  // East Germany or the USSR from misattributing later heads of state to an earlier abolished office).
  const sovereignOfficesOfRealm = new Map()
  const primaryOfficeOfRealm = new Map()
  for (const [oid, joins] of officeRealms.entries()) {
    if (!acceptedOfficeSet.has(oid) || SAME_OFFICE.has(oid)) continue
    const label = basePack.offices?.[oid]?.label ?? expCache.entities[oid]?.label ?? ''
    if (SUBORDINATE_RE.test(label)) continue
    for (const [rid, how] of joins.entries()) {
      if (!sovereignOfficesOfRealm.has(rid)) sovereignOfficesOfRealm.set(rid, new Set())
      sovereignOfficesOfRealm.get(rid).add(oid)
      const cur = primaryOfficeOfRealm.get(rid)
      const rank = how === 'applies-to-jurisdiction' ? 1 : 0
      if (!cur || rank < cur.rank) primaryOfficeOfRealm.set(rid, { oid, rank })
    }
  }
  const datedTenuresByOffice = new Map()
  const existingOfficesByPerson = new Map()
  for (const t of mergedTenures) {
    if (!existingOfficesByPerson.has(t.person)) existingOfficesByPerson.set(t.person, new Set())
    existingOfficesByPerson.get(t.person).add(t.office)
    if (t.start || t.end) datedTenuresByOffice.set(t.office, (datedTenuresByOffice.get(t.office) ?? 0) + 1)
  }
  let synthesizedRealmOffices = 0
  let directTenuresAttached = 0
  for (const dt of directRealmTenures) {
    if (!allPeopleSet.has(dt.person) || !mergedRealms[dt.realm]) continue
    if (dt.singlePolityCitizenOnly) {
      const pCit = mergedPeople[dt.person]?.citizenOf ?? []
      if (pCit.length > 1 || (pCit.length === 1 && pCit[0] !== dt.realm)) continue
    }
    const realmOffs = sovereignOfficesOfRealm.get(dt.realm) ?? new Set()
    const personOffs = existingOfficesByPerson.get(dt.person)
    if (personOffs && [...realmOffs].some((oid) => personOffs.has(oid))) continue
    const datedRealmOffs = [...realmOffs].filter((oid) => (datedTenuresByOffice.get(oid) ?? 0) > 0)
    if (datedRealmOffs.length >= 2) continue
    const start = dateOf(dt.start)
    const end = start && dateOf(dt.end)?.year < start.year ? null : dateOf(dt.end)
    if (!start && !end) continue
    let targetOffice = primaryOfficeOfRealm.get(dt.realm)?.oid ?? null
    if (!targetOffice) {
      const realmEnt = targetEntityById.get(dt.realm)
      if (!realmEnt?.label || !Number.isSafeInteger(realmEnt.revision) || (dt.realm in (basePack.offices ?? {})) || acceptedOfficeSet.has(dt.realm)) continue
      targetOffice = dt.realm
      acceptedOfficeSet.add(targetOffice)
      expCache.entities[targetOffice] ??= { label: `Ruler of ${realmEnt.label}`, revision: realmEnt.revision }
      // Use clean sovereign office title without mutating person/place entities.
      primaryOfficeOfRealm.set(dt.realm, { oid: targetOffice, rank: 0, customLabel: `Ruler of ${realmEnt.label}`, customRevision: realmEnt.revision })
      sovereignOfficesOfRealm.set(dt.realm, new Set([targetOffice]))
      joinOffice(targetOffice, dt.realm, 'office-of-head-of-state')
      synthesizedRealmOffices += 1
    }
    const key = `${dt.person}|${targetOffice}|${start?.year ?? ''}|${end?.year ?? ''}`
    if (!seenTenureKeys.has(key)) {
      seenTenureKeys.add(key)
      mergedTenures.push({
        person: dt.person,
        office: targetOffice,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(dt.replaces && allPeopleSet.has(dt.replaces) ? { replaces: dt.replaces } : {}),
        ...(dt.replacedBy && allPeopleSet.has(dt.replacedBy) ? { replacedBy: dt.replacedBy } : {}),
      })
      directTenuresAttached += 1
    }
    if (dt.replaces) addMergedEdge('succeeds', dt.person, dt.replaces, { office: targetOffice })
    if (dt.replacedBy) addMergedEdge('succeeds', dt.replacedBy, dt.person, { office: targetOffice })
  }
  console.log(`  Synthesized realm-scoped sovereign offices: +${synthesizedRealmOffices} (${directTenuresAttached} direct G2/G3 tenures attached)`)

  for (const t of mergedTenures) {
    if (t.replaces && !allPeopleSet.has(t.replaces)) delete t.replaces
    if (t.replacedBy && !allPeopleSet.has(t.replacedBy)) delete t.replacedBy
  }

  const mergedOffices = {}
  for (const [oid, joins] of officeRealms.entries()) {
    if (!acceptedOfficeSet.has(oid) || SAME_OFFICE.has(oid)) continue
    const existing = basePack.offices?.[oid]
    const synth = primaryOfficeOfRealm.get(oid)
    const label = existing?.label ?? synth?.customLabel ?? expCache.entities[oid]?.label ?? oid
    const revision = existing?.revision ?? synth?.customRevision ?? expCache.entities[oid]?.revision ?? null
    mergedOffices[oid] = {
      label,
      revision,
      ...(SUBORDINATE_RE.test(label) ? { subordinate: true } : {}),
      realms: Object.fromEntries([...joins.entries()].sort(([a], [b]) => a.localeCompare(b))),
    }
  }

  const finalPack = applyPackHygiene({
    ...basePack,
    realms: mergedRealms,
    offices: mergedOffices,
    houses: mergedHouses,
    places: mergedPlaces,
    people: mergedPeople,
    tenures: mergedTenures,
    edges: mergedEdges,
  })
  const gz = gzipSync(`${JSON.stringify(finalPack)}\n`, { level: 9 })
  fs.writeFileSync(targetOutPath, gz)
  console.log(
    `Expanded ${targetOutPath} (${gz.length} bytes): ${Object.keys(finalPack.realms).length} realms, `
    + `${Object.keys(finalPack.offices).length} offices, ${Object.keys(finalPack.people).length} people, `
    + `${Object.keys(finalPack.places ?? {}).length} places, ${finalPack.tenures.length} tenures, ${finalPack.edges.length} edges`,
  )
  return
}

if (cleanLabels) {
  const pack = JSON.parse(gunzipSync(fs.readFileSync(inputPath)).toString('utf8'))
  const sections = ['people', 'offices', 'realms', 'houses', 'places']
  const flaggedBySection = new Map()
  const uniqueIds = new Set()
  for (const section of sections) {
    const ids = Object.entries(pack[section] ?? {})
      .filter(([id, entry]) => /^Q\d+$/u.test(id) && typeof entry?.label === 'string' && !isCleanLatinLabel(entry.label))
      .map(([id]) => id)
    flaggedBySection.set(section, ids)
    for (const id of ids) uniqueIds.add(id)
  }
  const toFetch = [...uniqueIds].sort()
  console.log(
    `Cleaning non-Latin labels across ${toFetch.length} unique QIDs (`
    + sections.map((section) => `${section}: ${flaggedBySection.get(section).length}`).join(', ')
    + ')...',
  )

  const fetched = new Map()
  const batches = inBatches(toFetch, BATCH)
  await runPool(batches, ENRICH_CONCURRENCY, async (batch) => {
    const params = new URLSearchParams({
      action: 'wbgetentities',
      ids: batch.join('|'),
      props: 'info|labels|sitelinks',
      sitefilter: 'enwiki',
      format: 'json',
      maxlag: '5',
    })
    const json = await getJson(`${API}?${params}`)
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      const entity = entityFor(json, id)
      if (entity) fetched.set(id, entity)
    }
  })

  const stats = {}
  const updatedPlaceLabels = new Map()
  for (const section of sections) {
    let checked = 0
    let resolvedCleanLatin = 0
    let changed = 0
    for (const id of flaggedBySection.get(section)) {
      checked += 1
      const entry = pack[section][id]
      const entity = fetched.get(id)
      const fallbackSitelinks = entry.enwiki ? { enwiki: { title: entry.enwiki } } : null
      const sitelinks = entity?.sitelinks?.enwiki?.title ? entity.sitelinks : fallbackSitelinks
      const nextLabel = pickLabel(entity?.labels, sitelinks)
      if (nextLabel && isCleanLatinLabel(nextLabel)) {
        resolvedCleanLatin += 1
        if (nextLabel !== entry.label) {
          entry.label = nextLabel
          changed += 1
          if (section === 'places') updatedPlaceLabels.set(id, nextLabel)
          if (section === 'offices') {
            if (SUBORDINATE_RE.test(nextLabel)) entry.subordinate = true
            else delete entry.subordinate
          }
          if (Number.isSafeInteger(entity?.lastrevid) && 'revision' in entry) {
            entry.revision = entity.lastrevid
          }
        }
      }
      if (section === 'people' && !entry.enwiki && entity?.sitelinks?.enwiki?.title) {
        entry.enwiki = entity.sitelinks.enwiki.title
      }
    }
    stats[section] = { checked, resolvedCleanLatin, changed, remainingNonLatin: checked - resolvedCleanLatin }
  }

  // Keep embedded person.birthplace.label / person.deathplace.label in sync with cleaned places.
  if (updatedPlaceLabels.size > 0) {
    for (const person of Object.values(pack.people ?? {})) {
      if (person.birthplace?.id && updatedPlaceLabels.has(person.birthplace.id)) {
        person.birthplace.label = updatedPlaceLabels.get(person.birthplace.id)
      }
      if (person.deathplace?.id && updatedPlaceLabels.has(person.deathplace.id)) {
        person.deathplace.label = updatedPlaceLabels.get(person.deathplace.id)
      }
    }
  }

  pack.builtAt = new Date().toISOString()
  const gz = gzipSync(`${JSON.stringify(pack)}\n`, { level: 9 })
  fs.writeFileSync(outputPath, gz)
  console.log(`Cleaned ${outputPath} (${gz.length} bytes):`, JSON.stringify(stats, null, 2))
  return
}

if (enrich) {
  const basePack = JSON.parse(gunzipSync(fs.readFileSync(inputPath)).toString('utf8'))
  const cache = fs.existsSync(cachePath)
    ? JSON.parse(fs.readFileSync(cachePath, 'utf8'))
    : { people: {}, places: {}, officeLabels: {} }
  cache.people ??= {}
  cache.places ??= {}
  cache.officeLabels ??= {}
  const saveCache = () => {
    const tmp = `${cachePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(cache))
    fs.renameSync(tmp, cachePath)
  }

  // 1. Fetch live P19 (birthplace) and P20 (deathplace) for every person in the pack.
  const personIds = Object.keys(basePack.people).sort()
  const wantedPeople = personIds.filter((id) => /^Q\d+$/u.test(id) && !(id in cache.people))
  console.log(`Enriching ${personIds.length} people (${wantedPeople.length} to fetch from Wikidata)...`)
  const peopleBatches = inBatches(wantedPeople, BATCH)
  let donePeopleBatches = 0
  await runPool(peopleBatches, ENRICH_CONCURRENCY, async (batch) => {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'info|claims', format: 'json', maxlag: '5' })
    const json = await getJson(`${API}?${params}`)
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      const entity = entityFor(json, id)
      if (!entity?.claims) {
        cache.people[id] = { r: null, b: null, d: null }
        continue
      }
      const parsed = digest(entity)
      cache.people[id] = { r: parsed.revision ?? null, b: parsed.birthplace, d: parsed.deathplace }
    }
    donePeopleBatches += 1
    if (donePeopleBatches % 50 === 0 || donePeopleBatches === peopleBatches.length) {
      saveCache()
      console.log(`  people: ${Math.min(donePeopleBatches * BATCH, wantedPeople.length)} / ${wantedPeople.length}`)
    }
  })
  saveCache()

  // 2. Fetch place labels (en) and Earth P625 coordinates for every referenced birthplace/deathplace.
  const placeIds = [...new Set(
    Object.values(cache.people).flatMap((entry) => [entry?.b, entry?.d]).filter((id) => typeof id === 'string' && /^Q\d+$/u.test(id)),
  )].sort()
  const wantedPlaces = placeIds.filter((id) => !(id in cache.places))
  console.log(`Resolving ${placeIds.length} distinct places (${wantedPlaces.length} to fetch)...`)
  const placeBatches = inBatches(wantedPlaces, BATCH)
  let donePlaceBatches = 0
  await runPool(placeBatches, ENRICH_CONCURRENCY, async (batch) => {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'info|claims|labels|sitelinks', languages: 'en|mul', sitefilter: 'enwiki', format: 'json', maxlag: '5' })
    const json = await getJson(`${API}?${params}`)
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      const entity = entityFor(json, id)
      if (!entity) {
        cache.places[id] = null
        continue
      }
      const parsed = digest(entity)
      cache.places[id] = {
        revision: parsed.revision ?? null,
        label: parsed.label,
        ...(parsed.point ? { point: parsed.point } : {}),
      }
    }
    donePlaceBatches += 1
    if (donePlaceBatches % 40 === 0 || donePlaceBatches === placeBatches.length) {
      saveCache()
      console.log(`  places: ${Math.min(donePlaceBatches * BATCH, wantedPlaces.length)} / ${wantedPlaces.length}`)
    }
  })
  saveCache()

  // 3. Fallback multilingual labels for any raw-QID office or any place lacking an English label.
  const rawOffices = Object.entries(basePack.offices)
    .filter(([, office]) => /^Q\d+$/u.test(office.label))
    .map(([id]) => id)
    .filter((id) => !(id in cache.officeLabels))
  const unnamedPlaces = placeIds.filter((id) => cache.places[id] && !cache.places[id].label && !cache.places[id].fallbackChecked)
  const fallbackIds = [...new Set([...rawOffices, ...unnamedPlaces])].sort()
  console.log(`Fetching fallback labels for ${rawOffices.length} raw-QID offices + ${unnamedPlaces.length} non-English places...`)
  const fallbackBatches = inBatches(fallbackIds, BATCH)
  let doneFallbackBatches = 0
  const rawOfficeSet = new Set(rawOffices)
  const unnamedPlaceSet = new Set(unnamedPlaces)
  await runPool(fallbackBatches, ENRICH_CONCURRENCY, async (batch) => {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'info|labels|sitelinks', sitefilter: 'enwiki', format: 'json', maxlag: '5' })
    const json = await getJson(`${API}?${params}`)
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      const entity = entityFor(json, id)
      const label = pickLabel(entity?.labels, entity?.sitelinks)
      if (rawOfficeSet.has(id)) {
        cache.officeLabels[id] = { label: label ?? id, revision: entity?.lastrevid ?? null }
      }
      if (unnamedPlaceSet.has(id) && cache.places[id]) {
        cache.places[id].label = label
        cache.places[id].fallbackChecked = true
      }
    }
    doneFallbackBatches += 1
    if (doneFallbackBatches % 20 === 0 || doneFallbackBatches === fallbackBatches.length) {
      saveCache()
    }
  })
  saveCache()

  const personPlaces = {}
  const personRevisions = {}
  for (const [id, entry] of Object.entries(cache.people)) {
    if (!entry) continue
    if (entry.b || entry.d) personPlaces[id] = { birthplace: entry.b, deathplace: entry.d }
    if (Number.isSafeInteger(entry.r)) personRevisions[id] = entry.r
  }
  const placeEntities = {}
  for (const [id, place] of Object.entries(cache.places)) {
    if (place?.label) {
      placeEntities[id] = {
        label: place.label,
        revision: place.revision ?? null,
        ...(place.point ? { point: place.point } : {}),
      }
    }
  }

  const pack = applyPackHygiene(basePack, {
    officeLabels: cache.officeLabels,
    personPlaces,
    placeEntities,
    personRevisions,
  })
  const gz = gzipSync(`${JSON.stringify(pack)}\n`, { level: 9 })
  fs.writeFileSync(outputPath, gz)
  const rawQidLeft = Object.values(pack.offices).filter((office) => /^Q\d+$/u.test(office.label)).length
  const withBirth = Object.values(pack.people).filter((person) => person.birthplace).length
  const withDeath = Object.values(pack.people).filter((person) => person.deathplace).length
  const withPoint = Object.values(pack.places ?? {}).filter((place) => place.point).length
  console.log(
    `Built ${outputPath} (${gz.length} bytes): ${Object.keys(pack.offices).length} offices (${rawQidLeft} raw QID), `
    + `${Object.keys(pack.people).length} people (${withBirth} birthplace, ${withDeath} deathplace), `
    + `${Object.keys(pack.places ?? {}).length} places (${withPoint} with coordinates), `
    + `${pack.tenures.length} tenures, ${pack.edges.length} edges`,
  )
  return
}

const realmsPath = inputPath
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : { sparql: {}, entities: {} }
const saveCache = () => fs.writeFileSync(cachePath, JSON.stringify(cache))

async function sparql(query) {
  if (cache.sparql[query]) return cache.sparql[query]
  await sleep(PAUSE_MS)
  const json = await getJson(SPARQL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' },
    body: new URLSearchParams({ query }).toString(),
  })
  const rows = json.results.bindings.map((row) => Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, cell.value.replace('http://www.wikidata.org/entity/', '')])))
  cache.sparql[query] = rows
  saveCache()
  return rows
}

const values = (ids) => ids.map((id) => `wd:${id}`).join(' ')

async function fetchEntities(ids) {
  const wanted = [...new Set(ids)].filter((id) => /^Q\d+$/u.test(id) && !(id in cache.entities))
  for (let index = 0; index < wanted.length; index += BATCH) {
    const batch = wanted.slice(index, index + BATCH)
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'info|claims|labels|sitelinks', languages: 'en|mul', sitefilter: 'enwiki', format: 'json', maxlag: '5' })
    const json = await getJson(`${API}?${params}`)
    // An error body is no answer about these items; nothing of it may reach the cache.
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      const entity = entityFor(json, id)
      cache.entities[id] = entity?.claims ? digest(entity) : null
    }
    if (index % (BATCH * 20) === 0) {
      saveCache()
      console.log(`  ${index + batch.length} of ${wanted.length} items`)
    }
    await sleep(PAUSE_MS)
  }
  saveCache()
}

async function fetchFallbackLabels(ids) {
  const unnamed = [...new Set(ids)].filter((id) => cache.entities[id] && !isCleanLatinLabel(cache.entities[id].label))
  for (const batch of inBatches(unnamed, BATCH)) {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'labels|sitelinks', sitefilter: 'enwiki', format: 'json', maxlag: '5' })
    const key = params.toString()
    if (!cache.labels?.[key]) {
      await sleep(PAUSE_MS)
      const json = await getJson(`${API}?${params}`)
      if (!json.entities) throw new Error('Wikidata answered without entities.')
      cache.labels = { ...cache.labels, [key]: Object.fromEntries(batch.map((id) => {
        const entity = entityFor(json, id)
        return [id, pickLabel(entity?.labels, entity?.sitelinks)]
      })) }
      saveCache()
    }
    for (const [id, label] of Object.entries(cache.labels[key])) if (label) cache.entities[id].label = label
  }
}

// The polities each office holder was a citizen of (P27), which tie a holder to a realm when the
// office itself does not: Emperor of China names no dynasty, but the Kangxi Emperor is of the Qing.
async function fetchCitizenship(ids) {
  cache.citizenship ??= {}
  const wanted = [...new Set(ids)].filter((id) => !(id in cache.citizenship))
  for (let index = 0; index < wanted.length; index += BATCH) {
    const batch = wanted.slice(index, index + BATCH)
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'claims', format: 'json' })
    const json = await getJson(`${API}?${params}`)
    if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
    for (const id of batch) {
      cache.citizenship[id] = (entityFor(json, id)?.claims?.P27 ?? [])
        .filter((statement) => statement.rank !== 'deprecated')
        .map((statement) => statement.mainsnak?.datavalue?.value?.id)
        .filter(Boolean)
    }
    if (index % (BATCH * 20) === 0) {
      saveCache()
      console.log(`  ${index + batch.length} of ${wanted.length} holders' citizenship`)
    }
    await sleep(PAUSE_MS)
  }
  saveCache()
}

const realms = JSON.parse(fs.readFileSync(realmsPath, 'utf8'))
const polityIds = Object.values(realms.entities).filter((entity) => entity.isPolity).map((entity) => entity.id).sort()

// Offices of each realm.
const officeRealms = new Map()
const joinOffice = (office, realm, how) => {
  if (!officeRealms.has(office)) officeRealms.set(office, new Map())
  if (!officeRealms.get(office).has(realm)) officeRealms.get(office).set(realm, how)
}
for (const batch of inBatches(polityIds, REALM_BATCH)) {
  for (const row of await sparql(`SELECT DISTINCT ?realm ?office WHERE { VALUES ?realm { ${values(batch)} } ?realm wdt:P1906 ?office }`)) {
    joinOffice(row.office, row.realm, 'office-of-head-of-state')
  }
  const applies = `SELECT DISTINCT ?realm ?office WHERE { VALUES ?realm { ${values(batch)} } VALUES ?root { ${values(HEAD_OF_STATE_ROOTS)} } ?office wdt:P1001 ?realm . ?office (wdt:P31|wdt:P279)/wdt:P279* ?root }`
  for (const row of await sparql(applies)) joinOffice(row.office, row.realm, 'applies-to-jurisdiction')
}
for (const [office, realm] of REVIEWED_OFFICE_REALMS) joinOffice(office, realm, 'reviewed')
for (const office of GENERIC_OFFICES) officeRealms.delete(office)
for (const [office, same] of SAME_OFFICE) {
  for (const [realm, how] of officeRealms.get(office) ?? []) joinOffice(same, realm, how)
  joinOffice(office, Object.keys(Object.fromEntries(officeRealms.get(same) ?? []))[0] ?? same, 'reviewed')
}
console.log(`${officeRealms.size} offices`)

// Everyone who held them.
const holderIds = new Set()
for (const batch of inBatches([...officeRealms.keys()].sort(), OFFICE_BATCH)) {
  for (const row of await sparql(`SELECT DISTINCT ?person WHERE { VALUES ?office { ${values(batch)} } ?person p:P39/ps:P39 ?office }`)) holderIds.add(row.person)
}
console.log(`${holderIds.size} holders`)

// Rulers Wikidata records by noble title rather than by position held, with that statement's dates.
const titlesHeld = []
for (const batch of inBatches([...officeRealms.keys()].sort(), OFFICE_BATCH)) {
  const query = `SELECT ?person ?office ?start ?startPrecision ?end ?endPrecision WHERE { VALUES ?office { ${values(batch)} } ?person p:P97 ?statement . ?statement ps:P97 ?office . OPTIONAL { ?statement pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision } OPTIONAL { ?statement pqv:P582 ?endValue . ?endValue wikibase:timeValue ?end ; wikibase:timePrecision ?endPrecision } }`
  for (const row of await sparql(query)) {
    holderIds.add(row.person)
    // The query service writes years astronomically (-0584 is 585 BCE); the entity API, which
    // year() reads, writes 585 BCE as -0585.
    const time = (value, precision) => {
      if (!value) return null
      const before = value.match(/^-(\d+)(.*)$/u)
      return { time: before ? `-${String(Number(before[1]) + 1).padStart(before[1].length, '0')}${before[2]}` : `+${value}`, precision: Number(precision) }
    }
    titlesHeld.push({ person: row.person, office: row.office, start: time(row.start, row.startPrecision), end: time(row.end, row.endPrecision), replaces: null, replacedBy: null })
  }
}
for (const { person } of REVIEWED_TENURES) holderIds.add(person)
console.log(`${holderIds.size} holders with noble titles`)

// Family, a few steps out from the holders.
await fetchEntities([...holderIds])
const included = new Set(holderIds)
let frontier = [...holderIds]
for (let step = 1; step <= FAMILY_STEPS; step += 1) {
  const next = new Set()
  for (const id of frontier) {
    const person = cache.entities[id]
    if (!person) continue
    const kin = step === 1
      ? [...person.fathers, ...person.mothers, ...person.children, ...person.spouses.map((spouse) => spouse.id)]
      : [...person.fathers, ...person.mothers]
    for (const relative of kin) if (!included.has(relative)) next.add(relative)
  }
  await fetchEntities([...next])
  for (const id of next) included.add(id)
  frontier = [...next]
  console.log(`family step ${step}: ${next.size} more people`)
}

// An office holder stays whatever Wikidata calls them: legendary emperors are not "human" items.
// An item without an English name takes its name from another language.
await fetchFallbackLabels([...included])
const named = [...included].filter((id) => cache.entities[id]?.label && (cache.entities[id].human || holderIds.has(id)))
const dropped = [...holderIds].filter((id) => !named.includes(id))
console.log(`${dropped.length} holders left out: no item or no name in any language (${dropped.slice(0, 10).join(' ')})`)
const people = new Set(named)
const houseIds = [...new Set(named.flatMap((id) => cache.entities[id].houses))]
const placeIds = [...new Set(named.flatMap((id) => [cache.entities[id].birthplace, cache.entities[id].deathplace]).filter(Boolean))]
await fetchEntities([...officeRealms.keys(), ...houseIds, ...placeIds])
await fetchFallbackLabels([...officeRealms.keys(), ...houseIds, ...placeIds])

const tenures = []
const edges = []
const seenEdges = new Set()
const addEdge = (kind, subject, object, extra = {}) => {
  if (!people.has(subject) || !people.has(object) || subject === object) return
  const key = `${kind}|${subject}|${object}`
  if (seenEdges.has(key)) return
  seenEdges.add(key)
  edges.push({ kind, subject, object, ...extra })
}

const titlesByPerson = Map.groupBy(titlesHeld, (title) => title.person)
const tenureKey = new Set()

for (const id of [...people].sort()) {
  const person = cache.entities[id]
  const adoptedParentSet = new Set([...(person.adoptedFathers ?? []), ...(person.adoptedMothers ?? [])])
  const adoptedChildSet = new Set(person.adoptedChildren ?? [])
  for (const parent of [...person.fathers, ...person.mothers]) {
    addEdge('parent-of', parent, id, adoptedParentSet.has(parent) ? { adopted: true } : {})
  }
  // A person's own father and mother outrank a parent's list of children, which can name someone
  // else's child: Harald Grenske's lists Harald Hardrada, whose own record says Sigurd Syr.
  for (const child of person.children) {
    const own = cache.entities[child]
    if (!(own?.fathers.length > 0 && own?.mothers.length > 0) || [...own.fathers, ...own.mothers].includes(id)) {
      const childAdoptedParents = new Set([...(own?.adoptedFathers ?? []), ...(own?.adoptedMothers ?? [])])
      addEdge('parent-of', id, child, (adoptedChildSet.has(child) || childAdoptedParents.has(id)) ? { adopted: true } : {})
    }
  }
  for (const spouse of person.spouses) {
    const [left, right] = [id, spouse.id].sort()
    const when = { ...(dateOf(spouse.start) ? { start: dateOf(spouse.start) } : {}), ...(dateOf(spouse.end) ? { end: dateOf(spouse.end) } : {}) }
    addEdge('partner-of', left, right, when)
  }
  for (const position of [...person.positions, ...(titlesByPerson.get(id) ?? [])]) {
    if (!officeRealms.has(position.office)) continue
    const office = SAME_OFFICE.get(position.office) ?? position.office
    const start = dateOf(position.start)
    // A statement that ends before it starts has one wrong date, and nothing says which.
    const end = start && dateOf(position.end)?.year < start.year ? null : dateOf(position.end)
    const key = `${id}|${office}|${start?.year ?? ''}|${end?.year ?? ''}`
    if (tenureKey.has(key)) continue
    tenureKey.add(key)
    tenures.push({
      person: id,
      office,
      ...(office !== position.office ? { heldAs: position.office } : {}),
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      ...(position.replaces ? { replaces: position.replaces } : {}),
      ...(position.replacedBy ? { replacedBy: position.replacedBy } : {}),
    })
    if (position.replaces) addEdge('succeeds', id, position.replaces, { office })
    if (position.replacedBy) addEdge('succeeds', position.replacedBy, id, { office })
  }
}

for (const { person, office, start, end } of REVIEWED_TENURES) {
  tenures.push({ person, office, start: { year: start, precision: 9 }, end: { year: end, precision: 9 }, reviewed: true })
}
const keptTenures = dedupeTenures(tenures)
console.log(`${tenures.length - keptTenures.length} statements merged into the reign they repeat`)

const offices = {}
for (const [office, joins] of [...officeRealms].sort(([left], [right]) => left.localeCompare(right))) {
  if (SAME_OFFICE.has(office) || !keptTenures.some((tenure) => tenure.office === office)) continue
  const label = cache.entities[office]?.label ?? office
  offices[office] = {
    label,
    revision: cache.entities[office]?.revision ?? null,
    ...(SUBORDINATE_RE.test(label) ? { subordinate: true } : {}),
    realms: Object.fromEntries([...joins].sort(([left], [right]) => left.localeCompare(right))),
  }
}
const houses = {}
for (const id of houseIds.sort()) {
  const house = cache.entities[id]
  if (house?.label) houses[id] = { label: house.label, revision: house.revision }
}
const places = {}
for (const id of placeIds.sort()) {
  const place = cache.entities[id]
  if (place?.label) {
    places[id] = {
      label: place.label,
      revision: place.revision,
      ...(place.point ? { point: place.point } : {}),
    }
  }
}
await fetchCitizenship(keptTenures.map((tenure) => tenure.person))

// The polities of the realm facts, by which a realm on the map is told from another of its name.
const yearOf = (value) => Number(value.time.match(/^([+-]\d+)/u)[1])
const astronomicalYear = (value) => (yearOf(value) < 0 ? yearOf(value) + 1 : yearOf(value))
const polities = Object.values(realms.entities).filter((entity) => entity.isPolity)
const realmRecords = {}
for (const entity of [...polities].sort((left, right) => left.id.localeCompare(right.id))) {
  const starts = (entity.inception ?? []).map(astronomicalYear)
  const reviewedStart = REVIEWED_REALM_STARTS.get(entity.id)
  if (reviewedStart !== undefined) starts.push(reviewedStart)
  const ends = (entity.dissolved ?? []).map(astronomicalYear)
  realmRecords[entity.id] = {
    label: entity.label,
    ...(entity.aliases?.length ? { names: entity.aliases } : {}),
    ...(starts.length ? { start: Math.min(...starts) } : {}),
    ...(ends.length ? { end: Math.max(...ends) } : {}),
  }
}
const citizenOf = (id) => (cache.citizenship[id] ?? []).filter((realm) => realmRecords[realm])

const peopleRecords = {}
for (const id of [...people].sort()) {
  const person = cache.entities[id]
  peopleRecords[id] = buildPersonRecord(person, { houses, places, citizenOf: citizenOf(id) })
}

const rawPack = {
  schemaVersion: 1,
  source: 'Wikidata',
  license: 'CC0-1.0',
  builtAt: new Date().toISOString(),
  realmFacts: realms.builtAt,
  realms: realmRecords,
  offices,
  houses,
  ...(Object.keys(places).length > 0 ? { places } : {}),
  people: peopleRecords,
  tenures: keptTenures,
  edges: edges.sort((left, right) => `${left.kind}${left.subject}${left.object}`.localeCompare(`${right.kind}${right.subject}${right.object}`)),
}
const { pack } = reconcileLineagePack(rawPack)
fs.writeFileSync(outputPath, gzipSync(`${JSON.stringify(pack)}\n`, { level: 9 }))
console.log(`${Object.keys(offices).length} offices, ${Object.keys(peopleRecords).length} people, ${Object.keys(places).length} places, ${keptTenures.length} tenures, ${pack.edges.length} edges`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
